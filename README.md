# Meridian ETL Platform

Meridian is a local ETL control plane plus a Python data-plane worker. Use this guide to start a development stack quickly.

## Prerequisites

- Node.js `22.12+` and npm `10+`
- Python `3.11+`
- Docker Desktop with Compose v2
- Git

## Compose files

Use the root file for day-to-day work. The other files stay separate because they serve different environments.

| File | Purpose |
| --- | --- |
| `docker-compose.yml` | Main platform stack. Optional Airflow starts with `--profile airflow`. |
| `docker-compose.staging.yml` | Isolated staging validation with SQL Server and replica services. |
| `etl_engine/docker-compose.yml` | Standalone Python worker plus ClickHouse. |
| `docker-compose.override.yml` | Local machine override, such as a Windows Redis port remap. Keep this file uncommitted. |

## 1. Configure environment

```powershell
Copy-Item .env.example .env
```

Put real values only in `.env`. That file is gitignored. Do not commit secrets, tokens, or encryption keys.

Fill `.env` from `.env.example`. Generate 64-character hex keys with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

For this local preview, set at least:

- `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`
- `SECRET_ENCRYPTION_KEY` and `CREDENTIAL_ENVELOPE_KEY`
- `SESSION_SECRET`
- `ETL_WORKER_API_URL=http://127.0.0.1:8090`
- matching worker token values for `ETL_WORKER_TOKEN`, `ETL_WORKER_API_TOKEN`, and `ETL_WORKER_TOKENS_JSON`
- `CLICKHOUSE_HOST=127.0.0.1` and `CLICKHOUSE_PORT=8123`
- `REDIS_HOST`, `REDIS_PORT`, and `REDIS_URL`
- `PARQUET_STORAGE_ROOT=./data`
- `ETL_ENV=development` and `NODE_ENV=development`

## 2. Install dependencies

```powershell
npm install

cd etl_engine
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[all-connectors]"
cd ..
```

SQL Server sources also need Microsoft ODBC Driver 18.

## 3. Start infrastructure

```powershell
docker compose up -d postgres clickhouse redis
```

On some Windows machines Hyper-V reserves TCP `6379`. If Redis fails to bind, publish it on `16379` and set `REDIS_PORT=16379` plus `REDIS_URL=redis://127.0.0.1:16379` in `.env`.

Create a local `docker-compose.override.yml` for that remap:

```yaml
services:
  redis:
    ports: !override
      - "127.0.0.1:16379:6379"
```

Optional Airflow UI on `http://127.0.0.1:8088`:

```powershell
docker compose --profile airflow up -d
```

## 4. Apply database migrations

```powershell
npx tsx scripts/apply-migrations.ts
```

## 5. Start the Python worker

The worker reads process environment variables and does not load `.env` by itself. In a second terminal:

```powershell
Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*#' -or $_ -match '^\s*$') { return }
  $parts = $_.Split('=', 2)
  if ($parts.Count -lt 2) { return }
  Set-Item -Path ("Env:" + $parts[0].Trim()) -Value $parts[1].Trim().Trim('"')
}
New-Item -ItemType Directory -Force -Path .\data\checkpoints | Out-Null
$env:PARQUET_STORAGE_ROOT = (Resolve-Path .\data).Path
$env:ETL_CHECKPOINT_DIR = Join-Path $env:PARQUET_STORAGE_ROOT 'checkpoints'
$env:CLICKHOUSE_HOST = '127.0.0.1'
$env:CLICKHOUSE_PORT = '8123'
$env:ETL_ENV = 'development'
cd etl_engine
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8090
```

Confirm the worker is up:

```powershell
curl.exe --noproxy "*" http://127.0.0.1:8090/health
```

## 6. Start the control plane

In a third terminal:

```powershell
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Confirm the API is up:

```powershell
curl.exe --noproxy "*" http://127.0.0.1:3000/api/v1/health
```

## 7. Sign in and run a pipeline

1. Sign in with the local administrator account. On a fresh database, complete the first-run admin setup on the login page.
2. Create or open a pipeline in the designer.
3. Run the pipeline and watch the Executions page.

The control plane must be able to reach the worker at `ETL_WORKER_API_URL`. If a run fails with `Failed to reach ETL worker API: fetch failed`, start the worker on port `8090` and retry.

## Useful local ports

| Service | URL / port |
| --- | --- |
| Control plane | `http://localhost:3000` |
| ETL worker | `http://127.0.0.1:8090` |
| PostgreSQL | `127.0.0.1:5432` |
| ClickHouse HTTP | `127.0.0.1:8123` |
| Redis | `127.0.0.1:6379` or `16379` |
| Airflow | `http://127.0.0.1:8088` |

## More documentation

- Architecture index: `docs/SYSTEM_ARCHITECTURE.md`
- Deployment: `docs/DEPLOYMENT_GUIDE.md`
- Python worker: `etl_engine/README.md`
- Database migrations: `drizzle/README.md`
