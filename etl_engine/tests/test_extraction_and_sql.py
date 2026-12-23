import unittest

from app.connectors.clickhouse import build_load_plan
from urllib.parse import parse_qs, urlparse

from app.connectors.sqlserver_adbc import (
    SqlServerAdbcConfig,
    SqlServerAdbcConnector,
    _bind_mssql_parameters,
    build_sqlserver_adbc_uri,
)
from app.exceptions import DependencyUnavailableError, PermanentConfigurationError
from app.extraction.strategies import (
    build_extraction_plan,
    compute_adaptive_batch_size,
    compute_overlap_start,
)
from app.security import assert_read_only_select, quote_clickhouse_identifier, quote_sqlserver_identifier
from app.transformation.polars_runner import TransformStep, apply_transforms_python, validate_transform_steps


class _FakeCursor:
    def __init__(self, rows, description):
        self._rows = rows
        self.description = description
        self.last_sql = None
        self.last_params = None

    def execute(self, sql, parameters=None):
        self.last_sql = sql
        self.last_params = parameters

    def fetchall(self):
        return self._rows

    def fetchmany(self, size):
        batch = self._rows[:size]
        self._rows = self._rows[size:]
        return batch

    def close(self):
        pass


class _FakeConn:
    def __init__(self, cursor):
        self._cursor = cursor
        self.closed = False

    def cursor(self):
        return self._cursor

    def close(self):
        self.closed = True


class _FakeDbApi:
    def __init__(self, conn):
        self._conn = conn
        self.connected_uri = None

    def connect(self, uri):
        self.connected_uri = uri
        return self._conn


class TestExtractionAndSql(unittest.TestCase):
    def test_identifier_quoting_and_injection_guards(self):
        self.assertEqual(quote_sqlserver_identifier("erp.dbo.orders"), "[erp].[dbo].[orders]")
        self.assertEqual(quote_clickhouse_identifier("analytics.orders"), "`analytics`.`orders`")
        with self.assertRaises(PermanentConfigurationError):
            quote_sqlserver_identifier("dbo.orders; DROP TABLE users")
        with self.assertRaises(PermanentConfigurationError):
            assert_read_only_select("DELETE FROM dbo.orders")
        with self.assertRaises(PermanentConfigurationError):
            assert_read_only_select("SELECT * FROM dbo.orders; SELECT 1")
        self.assertEqual(assert_read_only_select("SELECT id FROM dbo.orders;"), "SELECT id FROM dbo.orders")

    def test_watermark_overlap_and_composite_plan(self):
        shifted = compute_overlap_start("2026-12-20T01:00:00Z", 15)
        self.assertEqual(shifted, "2026-12-20T00:45:00Z")

        plan = build_extraction_plan(
            strategy="watermark",
            source_table="dbo.batches",
            watermark_column="updated_at",
            watermark_before="2026-12-20T01:00:00Z",
            watermark_end="2026-12-20T02:00:00Z",
            overlap_minutes=15,
        )
        self.assertIn("[updated_at] >= ?", plan.query)
        self.assertEqual(plan.params[0], "2026-12-20T00:45:00Z")
        self.assertEqual(plan.params[1], "2026-12-20T02:00:00Z")

        comp = build_extraction_plan(
            strategy="composite_watermark",
            source_table="dbo.batches",
            watermark_column="updated_at",
            primary_key_column="batch_id",
            watermark_before="2026-12-20T01:00:00Z",
            key_range_start=100,
            overlap_minutes=0,
        )
        self.assertIn("([updated_at] > ? OR ([updated_at] = ? AND [batch_id] > ?))", comp.query)
        self.assertEqual(comp.params, ("2026-12-20T01:00:00Z", "2026-12-20T01:00:00Z", 100))

    def test_key_range_and_time_window_plans(self):
        kr = build_extraction_plan(
            strategy="key_range",
            source_table="dbo.events",
            primary_key_column="event_id",
            key_range_start=10,
            key_range_end=500,
        )
        self.assertEqual(kr.params, (10, 500))
        tw = build_extraction_plan(
            strategy="time_window",
            source_table="dbo.events",
            partition_column="event_ts",
            window_start="2026-11-01T00:00:00Z",
            window_end="2026-12-01T00:00:00Z",
        )
        self.assertIn("[event_ts] >= ? AND [event_ts] < ?", tw.query)

    def test_adaptive_batch_size_respects_memory_budget(self):
        sized = compute_adaptive_batch_size(500000, avg_row_bytes=4096, memory_budget_mb=128)
        self.assertLess(sized, 500000)
        self.assertGreaterEqual(sized, 2000)

    def test_clickhouse_atomic_load_plans(self):
        rep = build_load_plan(
            qualified_table="analytics.orders",
            strategy="truncate_reload",
            execution_code="EXE-101",
        )
        self.assertTrue(any("EXCHANGE TABLES" in stmt for stmt in rep.post_statements))

        part = build_load_plan(
            qualified_table="analytics.orders",
            strategy="time_window_replace",
            execution_code="EXE-102",
            partition_column="order_date",
            window_start="2026-11-01T00:00:00Z",
            window_end="2026-12-01T00:00:00Z",
        )
        self.assertTrue(any("REPLACE PARTITION '202611'" in stmt for stmt in part.post_statements))

        upsert = build_load_plan(
            qualified_table="analytics.orders",
            strategy="upsert",
            execution_code="EXE-103",
        )
        self.assertTrue(upsert.requires_replacing_merge_tree)

    def test_sqlserver_adbc_rewrites_qmark_placeholders_to_named_parameters(self):
        sql, params = _bind_mssql_parameters(
            "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?",
            ["dbo", "Orders"],
        )
        self.assertEqual(
            sql,
            "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @p1 AND TABLE_NAME = @p2",
        )
        self.assertEqual(params, ("dbo", "Orders"))
        untouched, empty = _bind_mssql_parameters("SELECT 1", None)
        self.assertEqual(untouched, "SELECT 1")
        self.assertIsNone(empty)

    def test_sqlserver_adbc_uri_supports_named_instance_and_reserved_password_chars(self):
        uri = build_sqlserver_adbc_uri(
            host=r"cg-bi-dev\gradian",
            port=1433,
            database="master",
            username="biuser",
            password="p@ss:word",
            ssl_enabled=True,
            timeout_seconds=30,
        )
        self.assertNotIn("\\", uri)
        parsed = urlparse(uri)
        self.assertEqual(parsed.scheme, "sqlserver")
        self.assertEqual(parsed.hostname, "cg-bi-dev")
        self.assertEqual(parsed.port, 1433)
        self.assertEqual(parsed.path, "/gradian")
        query = parse_qs(parsed.query)
        self.assertEqual(query.get("database"), ["master"])
        self.assertEqual(query.get("encrypt"), ["true"])
        self.assertEqual(query.get("TrustServerCertificate"), ["true"])
        self.assertNotIn("p@ss:word", uri)
        self.assertIn("p%40ss%3Aword", uri)

    def test_sqlserver_adbc_connector_with_fake_driver_and_missing_env(self):
        cursor = _FakeCursor([(1, "alpha"), (2, "beta")], [("id",), ("name",)])
        fake_db = _FakeDbApi(_FakeConn(cursor))
        connector = SqlServerAdbcConnector(
            SqlServerAdbcConfig(uri_env="TEST_MSSQL_URI"),
            dbapi_module=fake_db,
            env_getter=lambda key: "sqlserver://example/db" if key == "TEST_MSSQL_URI" else None,
        )
        batches = list(connector.stream_batches("SELECT id, name FROM dbo.items", batch_size=1))
        self.assertEqual(len(batches), 2)
        self.assertEqual(batches[0][0]["name"], "alpha")
        connector.disconnect()

        # Missing env raises PermanentConfigurationError without leaking secrets.
        unconfigured = SqlServerAdbcConnector(
            SqlServerAdbcConfig(uri_env="MISSING_URI"),
            dbapi_module=fake_db,
            env_getter=lambda _k: None,
        )
        with self.assertRaises(PermanentConfigurationError):
            unconfigured.connect()

        # When no stub is injected, missing drivers raise DependencyUnavailableError.
        # A prepared runtime with the MSSQL ADBC driver installed must attempt a real
        # connection and fail closed without leaking the URI.
        no_driver = SqlServerAdbcConnector(
            SqlServerAdbcConfig(uri_env="TEST_MSSQL_URI"),
            env_getter=lambda _k: "sqlserver://example/db",
        )
        try:
            no_driver._load_dbapi()
            driver_available = True
        except DependencyUnavailableError:
            driver_available = False
        if driver_available:
            with self.assertRaises(PermanentConfigurationError) as ctx:
                no_driver.connect()
            self.assertNotIn("sqlserver://example/db", str(ctx.exception))
        else:
            with self.assertRaises(DependencyUnavailableError):
                no_driver.connect()

    def test_declarative_transform_validation_and_quarantine(self):
        with self.assertRaises(PermanentConfigurationError):
            validate_transform_steps([TransformStep(op="eval_python")])

        rows = [
            {"id": "1", "code": " ab ", "temp": 22.5},
            {"id": "2", "code": " ab ", "temp": 25.0},
            {"id": "3", "code": None, "temp": 21.0},
            {"id": "4", "code": "cd", "temp": 120.0},
        ]
        result = apply_transforms_python(
            rows,
            [
                TransformStep(op="trim", columns=["code"]),
                TransformStep(op="upper", columns=["code"]),
                TransformStep(op="not_null_filter", column="code"),
                TransformStep(op="range_filter", column="temp", min_value=15.0, max_value=30.0),
                TransformStep(op="cast", mapping={"id": "int"}),
                TransformStep(op="deduplicate", subset=["code"], keep="last"),
            ],
        )
        self.assertEqual(result.rejected_rows, 2)
        self.assertEqual(result.valid_rows, 1)
        self.assertEqual(result.valid_batch[0]["id"], 2)
        self.assertEqual(result.valid_batch[0]["code"], "AB")


if __name__ == "__main__":
    unittest.main()
