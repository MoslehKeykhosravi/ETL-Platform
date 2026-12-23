from __future__ import annotations

import importlib.metadata
import platform
from typing import Any

TRACKED_PACKAGES = (
    "duckdb",
    "polars",
    "pyarrow",
    "pandas",
    "pyodbc",
    "psycopg",
    "pymysql",
    "clickhouse-connect",
    "openpyxl",
    "adbc-driver-manager",
    "adbc-driver-postgresql",
    "adbc-driver-sqlite",
)


def inspect_installed_runtime() -> dict[str, Any]:
    """Read live installed versions using importlib.metadata. Never returns hardcoded versions."""
    packages: dict[str, str | None] = {}
    for pkg in TRACKED_PACKAGES:
        try:
            packages[pkg] = importlib.metadata.version(pkg)
        except importlib.metadata.PackageNotFoundError:
            packages[pkg] = None
        except Exception:
            packages[pkg] = None

    return {
        "python_version": platform.python_version(),
        "packages": packages,
        "duckdb_installed": packages.get("duckdb") is not None,
    }
