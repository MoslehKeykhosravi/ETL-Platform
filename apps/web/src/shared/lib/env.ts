/**
 * Server-only safe environment presence checks and canonical service URL resolvers.
 * Canonical names (with backward-compatible aliases):
 * - ETL_WORKER_API_URL (alias: ETL_WORKER_URL)
 * - AIRFLOW_API_URL (aliases: AIRFLOW_BASE_URL, AIRFLOW_URL)
 *
 * Never returns raw credential values, passwords, tokens, or encryption keys.
 */
export function isEnvPresent(key: string): boolean {
  const value = process.env[key];
  return typeof value === 'string' && value.trim().length > 0;
}

export function resolveWorkerApiUrlFromEnv(): {
  url: string | null;
  sourceVar: 'ETL_WORKER_API_URL' | 'ETL_WORKER_URL' | null;
} {
  const canonical = process.env['ETL_WORKER_API_URL']?.trim();
  if (canonical) {
    return { url: canonical.replace(/\/+$/, ''), sourceVar: 'ETL_WORKER_API_URL' };
  }
  const alias = process.env['ETL_WORKER_URL']?.trim();
  if (alias) {
    return { url: alias.replace(/\/+$/, ''), sourceVar: 'ETL_WORKER_URL' };
  }
  return { url: null, sourceVar: null };
}

export function resolveAirflowApiUrlFromEnv(): {
  url: string | null;
  sourceVar: 'AIRFLOW_API_URL' | 'AIRFLOW_BASE_URL' | 'AIRFLOW_URL' | null;
} {
  const canonical = process.env['AIRFLOW_API_URL']?.trim();
  if (canonical) {
    return { url: canonical.replace(/\/+$/, ''), sourceVar: 'AIRFLOW_API_URL' };
  }
  const baseAlias = process.env['AIRFLOW_BASE_URL']?.trim();
  if (baseAlias) {
    return { url: baseAlias.replace(/\/+$/, ''), sourceVar: 'AIRFLOW_BASE_URL' };
  }
  const legacyAlias = process.env['AIRFLOW_URL']?.trim();
  if (legacyAlias) {
    return { url: legacyAlias.replace(/\/+$/, ''), sourceVar: 'AIRFLOW_URL' };
  }
  return { url: null, sourceVar: null };
}

export function getEnvReadiness() {
  const postgresConfigured =
    isEnvPresent('SQL_HOST') &&
    isEnvPresent('SQL_USER') &&
    isEnvPresent('SQL_PASSWORD') &&
    isEnvPresent('SQL_DB_NAME');

  const worker = resolveWorkerApiUrlFromEnv();
  const airflow = resolveAirflowApiUrlFromEnv();

  const clickhouseConfigured =
    isEnvPresent('CLICKHOUSE_HOST') || isEnvPresent('CLICKHOUSE_URL');
  const redisConfigured = isEnvPresent('REDIS_URL') || isEnvPresent('REDIS_HOST');
  const parquetConfigured = isEnvPresent('PARQUET_STORAGE_ROOT');
  const secretEncryptionKeyConfigured = isEnvPresent('SECRET_ENCRYPTION_KEY');
  const credentialEnvelopeKeyConfigured = isEnvPresent('CREDENTIAL_ENVELOPE_KEY');
  const workerTokensRegistryConfigured = isEnvPresent('ETL_WORKER_TOKENS_JSON');
  const workerApiTokenConfigured = isEnvPresent('ETL_WORKER_API_TOKEN');
  const legacySharedWorkerTokenEnabled =
    process.env['ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN'] === 'true';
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
    workerConfigured: Boolean(worker.url),
    workerEnvVar: worker.sourceVar,
    clickhouseConfigured,
    airflowConfigured: Boolean(airflow.url),
    airflowEnvVar: airflow.sourceVar,
    redisConfigured,
    parquetConfigured,
    secretEncryptionKeyConfigured,
    credentialEnvelopeKeyConfigured,
    workerTokensRegistryConfigured,
    workerApiTokenConfigured,
    legacySharedWorkerTokenEnabled,
    firebaseAdminConfigured,
    otelConfigured,
    otelServiceName,
    hstsEnabled,
  };
}
