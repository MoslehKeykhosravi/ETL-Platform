"""Unit tests for Phase 6 CDC log readers, offset store, and batch compaction."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.cdc.log_reader import (
    CdcChangeEvent,
    CdcOffsetStore,
    PostgresLogicalCdcReader,
    SqlServerCdcLogReader,
    compact_cdc_batch,
    compare_lsn,
)


class TestCdcLogReader(unittest.TestCase):
    def test_compare_lsn_pg_and_hex(self) -> None:
        self.assertEqual(compare_lsn("0/16B3748", "0/16B3750"), -1)
        self.assertEqual(compare_lsn("0/16B3750", "0/16B3750"), 0)
        self.assertEqual(compare_lsn("1/00000010", "0/FFFFFFFF"), 1)
        self.assertEqual(compare_lsn("0x000000000000000A", "0x000000000000000F"), -1)
        with self.assertRaises(ValueError):
            compare_lsn("0/10", "0x10")

    def test_offset_store_persists_and_blocks_regression(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = CdcOffsetStore(Path(tmp) / "offsets.json")
            self.assertIsNone(store.get("orders_pg"))
            store.commit("orders_pg", "0/1000")
            self.assertEqual(store.get("orders_pg"), "0/1000")
            store.commit("orders_pg", "0/2000")
            self.assertEqual(store.get("orders_pg"), "0/2000")
            with self.assertRaises(ValueError):
                store.commit("orders_pg", "0/1500")

    def test_sql_server_cdc_query_plan_and_decode(self) -> None:
        reader = SqlServerCdcLogReader(
            capture_instance="dbo_orders",
            primary_key_column="order_id",
            query_runner=lambda _sql, _params: [
                {
                    "__$start_lsn": "0x00000001000000020001",
                    "__$seqval": "0x01",
                    "__$operation": 2,
                    "__$tran_end_time": "2026-12-20T00:00:00Z",
                    "order_id": 101,
                    "amount": 50.0,
                },
                {
                    "__$start_lsn": "0x00000001000000020002",
                    "__$seqval": "0x02",
                    "__$operation": 1,
                    "__$tran_end_time": "2026-12-20T00:01:00Z",
                    "order_id": 102,
                    "amount": 25.0,
                },
            ],
        )
        sql, params = reader.build_poll_query(None, "0x00000001000000020009", limit=500)
        self.assertIn("[cdc].[fn_cdc_get_all_changes_dbo_orders]", sql)
        self.assertEqual(params[1], "0x00000001000000020009")

        events = reader.read_changes(None, "0x00000001000000020009")
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0].operation, "insert")
        self.assertEqual(events[0].after["order_id"], 101)
        self.assertEqual(events[1].operation, "delete")
        self.assertIsNone(events[1].after)
        self.assertEqual(events[1].before["order_id"], 102)

    def test_sql_server_cdc_rejects_injection_identifier(self) -> None:
        with self.assertRaises(ValueError):
            SqlServerCdcLogReader(capture_instance="orders; DROP TABLE x", primary_key_column="id")

    def test_unconfigured_readers_raise_honest_runtime_error(self) -> None:
        mssql = SqlServerCdcLogReader(capture_instance="dbo_orders", primary_key_column="id")
        with self.assertRaises(RuntimeError):
            mssql.read_changes(None, "0x01")
        pg = PostgresLogicalCdcReader(slot_name="meridian_slot")
        with self.assertRaises(RuntimeError):
            pg.poll_slot()

    def test_postgres_wal2json_decode_and_compaction_preserves_tombstone(self) -> None:
        reader = PostgresLogicalCdcReader(slot_name="meridian_slot")
        batch_1 = reader.decode_wal2json_message(
            {
                "xid": 42,
                "change": [
                    {
                        "kind": "insert",
                        "schema": "public",
                        "table": "shipments",
                        "columnnames": ["shipment_id", "status"],
                        "columnvalues": ["S-1", "packed"],
                    },
                    {
                        "kind": "update",
                        "schema": "public",
                        "table": "shipments",
                        "columnnames": ["shipment_id", "status"],
                        "columnvalues": ["S-2", "in_transit"],
                    },
                ],
            },
            lsn="0/100",
            timestamp="2026-12-20T01:00:00Z",
            primary_key_column="shipment_id",
        )
        batch_2 = reader.decode_wal2json_message(
            {
                "xid": 43,
                "change": [
                    {
                        "kind": "delete",
                        "schema": "public",
                        "table": "shipments",
                        "oldkeys": {"keynames": ["shipment_id"], "keyvalues": ["S-1"]},
                    }
                ],
            },
            lsn="0/200",
            timestamp="2026-12-20T01:02:00Z",
            primary_key_column="shipment_id",
        )
        compacted = compact_cdc_batch(batch_1 + batch_2, "shipment_id")
        by_pk = {e.primary_key: e for e in compacted}
        self.assertEqual(len(by_pk), 2)
        self.assertEqual(by_pk["S-1"].operation, "delete")
        self.assertEqual(by_pk["S-1"].lsn, "0/200")
        self.assertIsNone(by_pk["S-1"].after)
        self.assertEqual(by_pk["S-2"].operation, "update_after")
        self.assertEqual(by_pk["S-2"].after["status"], "in_transit")

    def test_compaction_skips_update_before(self) -> None:
        events = [
            CdcChangeEvent(
                operation="update_before",
                table="public.orders",
                lsn="0/10",
                timestamp="2026-12-20T00:00:00Z",
                primary_key="1",
                before={"order_id": "1", "qty": 1},
            ),
            CdcChangeEvent(
                operation="update_after",
                table="public.orders",
                lsn="0/10",
                timestamp="2026-12-20T00:00:00Z",
                primary_key="1",
                after={"order_id": "1", "qty": 2},
            ),
        ]
        compacted = compact_cdc_batch(events, "order_id")
        self.assertEqual(len(compacted), 1)
        self.assertEqual(compacted[0].operation, "update_after")
        self.assertEqual(compacted[0].after["qty"], 2)


if __name__ == "__main__":
    unittest.main()
