/**
 * Server-only safe environment presence checks.
 * Never returns raw credential values, passwords, tokens, or encryption keys.
 */
export function isEnvPresent(key: string): boolean {
  const value = process.env[key];
  return typeof value === 'string' && value.trim().length > 0;
}

export function getEnvReadiness() {
  const postgresConfigured =
    isEnvPresent('SQL_HOST') &&
    isEnvPresent('SQL_USER') &&
    isEnvPresent('SQL_PASSWORD') &&
    isEnvPresent('SQL_DB_NAME');

  const workerConfigured =
    isEnvPresent('ETL_WORKER_API_URL') || isEnvPresent('ETL_WORKER_URL');
  const clickhouseConfigured =
    isEnvPresent('CLICKHOUSE_HOST') || isEnvPresent('CLICKHOUSE_URL');
  const airflowConfigured =
    isEnvPresent('AIRFLOW_API_URL') ||
    isEnvPresent('AIRFLOW_BASE_URL') ||
    isEnvPresent('AIRFLOW_URL');
  const redisConfigured = isEnvPresent('REDIS_URL') || isEnvPresent('REDIS_HOST');
  const parquetConfigured = isEnvPresent('PARQUET_STORAGE_ROOT');
  const secretEncryptionKeyConfigured = isEnvPresent('SECRET_ENCRYPTION_KEY');
  const workerApiTokenConfigured = isEnvPresent('ETL_WORKER_API_TOKEN');
  const firebaseAdminConfigured =
    isEnvPresent('FIREBASE_PROJECT_ID') ||
    isEnvPresent('GOOGLE_CLOUD_PROJECT') ||
    isEnvPresent('GCLOUD_PROJECT');
  const otelConfigured =
    isEnvPresent('OTEL_EXPORTER_OTLP_ENDPOINT') ||
    isEnvPresent('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT');
  const otelServiceName =
    process.env.OTEL_SERVICE_NAME?.trim() || 'meridian-dataops-control-plane';
  const hstsEnabled = process.env.DISABLE_HSTS !== 'true';

  return {
    postgresConfigured,
    workerConfigured,
    clickhouseConfigured,
    airflowConfigured,
    redisConfigured,
    parquetConfigured,
    secretEncryptionKeyConfigured,
    workerApiTokenConfigured,
    firebaseAdminConfigured,
    otelConfigured,
    otelServiceName,
    hstsEnabled,
  };
}
