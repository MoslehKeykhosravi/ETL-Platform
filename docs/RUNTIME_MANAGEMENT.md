# Runtime & Driver Version Management

Accessible under **Administration → Runtime & Components** (`src/features/runtime/RuntimeComponentsPage.tsx`).

## Tracked Packages
- **SQL Extraction Drivers**: `adbc-driver-manager` (+ related database drivers), `pyodbc`
- **Transformation Engines**: `polars`, `pyarrow`, `pandas`
- **Dedicated DuckDB Runtime**: `duckdb`

## Dynamic Inspection (Zero Hardcoded Versions)
- **Installed versions**: Read live via `importlib.metadata` (`src/server/infrastructure/runtime-inspector.ts` using safe `execFile` without shell interpolation, and `etl_engine/app/runtime/registry.py`).
- **Latest releases**: Queried live from PyPI's JSON API (`https://pypi.org/pypi/<pkg>/json`) through an HTTPS-only SSRF allowlist (`src/server/infrastructure/pypi-client.ts`) with a 15-minute cache and honest offline error handling.

## DuckDB Upgrade Safety Policy
- Automatic production upgrades are **disabled**.
- Clicking **Approve Upgrade** records an auditable target pin in `runtime_update_history`.
- Admins apply the pinned version in the worker image/environment, restart the Python Data Plane worker, and can record rollbacks at any time.
- Detected updates surface inside the **Update Notification Center** (`runtime_notifications`) and **Monitoring & Logs → Runtime Updates**.
