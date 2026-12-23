#!/usr/bin/env bash
set -euo pipefail

# End-to-end Meridian staging validation script.
# Requires Docker Engine + Docker Compose v2 and a populated `.env.staging` file.

COMPOSE="docker compose -f docker-compose.staging.yml"
ENV_FILE="${ENV_FILE:-.env.staging}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Copy .env.example and supply isolated staging credentials." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

cleanup() {
  if [[ "${KEEP_STACK:-false}" != "true" ]]; then
    $COMPOSE --env-file "$ENV_FILE" down -v --remove-orphans || true
  fi
}
trap cleanup EXIT

echo "==> 1. Validate Compose config & build images"
$COMPOSE --env-file "$ENV_FILE" config --quiet
$COMPOSE --env-file "$ENV_FILE" build

echo "==> 2. Start infrastructure & wait for health"
$COMPOSE --env-file "$ENV_FILE" up -d postgres redis clickhouse sqlserver otel-collector
$COMPOSE --env-file "$ENV_FILE" ps

echo "==> 3. Run blank PostgreSQL 16 migrations twice (idempotency)"
$COMPOSE --env-file "$ENV_FILE" up -d web-1 web-2
$COMPOSE --env-file "$ENV_FILE" exec -T web-1 npx tsx scripts/apply-migrations.ts
$COMPOSE --env-file "$ENV_FILE" exec -T web-1 npx tsx scripts/apply-migrations.ts

echo "==> 4. Seed SQL Server 2022 staging source database"
$COMPOSE --env-file "$ENV_FILE" exec -T sqlserver \
  /opt/mssql-tools18/bin/sqlcmd -S 127.0.0.1 -U sa -P "$MSSQL_SA_PASSWORD" -C \
  -i /dev/stdin < scripts/init-sqlserver-staging.sql

echo "==> 5. Start two Python workers & verify native drivers"
$COMPOSE --env-file "$ENV_FILE" up -d etl-worker-1 etl-worker-2
$COMPOSE --env-file "$ENV_FILE" exec -T etl-worker-1 python -c \
  "import fastapi, uvicorn, polars, pyarrow, duckdb, adbc_driver_manager, clickhouse_connect, cryptography; print('Drivers OK:', polars.__version__, pyarrow.__version__)"

echo "==> 6. Verify live health on both control-plane replicas (expect status=ok, rateLimitMode=redis_distributed)"
curl -sf http://127.0.0.1:3001/api/v1/health | tee /dev/stderr | grep -q '"status":"ok"'
curl -sf http://127.0.0.1:3002/api/v1/health | tee /dev/stderr | grep -q '"redis_distributed"'

echo "==> 7. Run live Redis distributed rate limit, PostgreSQL recovery & visual pipeline tests"
REDIS_URL="redis://:${REDIS_PASSWORD}@127.0.0.1:6379" \
  npx tsx --tsconfig apps/web/tsconfig.json --test scripts/integration-redis-ratelimit.test.ts

SQL_HOST=127.0.0.1 SQL_PORT=5432 \
  npx tsx --tsconfig apps/web/tsconfig.json --test --test-concurrency=1 \
  scripts/integration-postgres.test.ts scripts/integration-recovery-isolation.test.ts

npx tsx --tsconfig apps/web/tsconfig.json scripts/verify-cross-runtime-encryption.ts
npx tsx --tsconfig apps/web/tsconfig.json scripts/verify-visual-pipeline.ts

echo "==> 8. Run real SQL Server -> Parquet -> Polars -> ClickHouse E2E benchmarks"
for ROWS in 1000 100000 1000000; do
  echo "--- Benchmark: $ROWS rows ---"
  PYTHONPATH=etl_engine \
    CLICKHOUSE_HOST=127.0.0.1 CLICKHOUSE_PORT=8123 \
    CLICKHOUSE_USER="${CLICKHOUSE_USER:-meridian}" CLICKHOUSE_PASSWORD="$CLICKHOUSE_PASSWORD" \
    CLICKHOUSE_DATABASE="${CLICKHOUSE_DATABASE:-meridian_staging}" \
    IT_DATASET_ROWS="$ROWS" \
    python3 -m unittest etl_engine/tests/integration_sqlserver_parquet_clickhouse.py -v
done

echo "==> 9. Restart recovery check (Redis + web replicas + workers)"
$COMPOSE --env-file "$ENV_FILE" restart redis web-1 web-2 etl-worker-1 etl-worker-2
sleep 10
curl -sf http://127.0.0.1:3001/api/v1/health | grep -q '"status":"ok"'
curl -sf http://127.0.0.1:3002/api/v1/health | grep -q '"status":"ok"'

echo "==> Staging validation PASSED."
