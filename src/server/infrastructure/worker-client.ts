import type { ServiceHealthItem } from '../../shared/types/platform.ts';

export interface WorkerSourceObjectPayload {
  nodeId: string;
  label: string;
  componentId: string;
  sourceType: string;
  connectionId: number | null;
  database: string;
  schema: string;
  table: string;
  objectType: 'table' | 'view' | 'stored_procedure';
  driver: string | null;
  extractionMode: string;
  selectedColumns: string[];
  parameters?: Array<Record<string, unknown> | { name: string; dataType: string; direction: string; valueMode: string }>;
  advancedSettings: Record<string, unknown>;
}

export interface WorkerExecutionSubmitPayload {
  executionCode: string;
  tenantId: number;
  pipelineId: number;
  pipelineCode?: string;
  pipelineVersionNumber: number;
  extractionStrategy: string;
  loadStrategy: string;
  sourceTable: string;
  destinationTable: string;
  batchSize: number;
  parallelism: number;
  windowStart?: string;
  windowEnd?: string;
  sourceObjects?: WorkerSourceObjectPayload[];
  executionPlan?: {
    stages: string[][];
    steps: Array<Record<string, unknown>>;
  };
  dag?: {
    nodes: Array<Record<string, unknown>>;
    edges: Array<Record<string, unknown>>;
    executionPlan?: Record<string, unknown>;
  } | null;
  watermarkColumn?: string | null;
  primaryKeyColumn?: string | null;
  sourceCredentialEnvelope?: Record<string, unknown> | null;
  destinationCredentialEnvelope?: Record<string, unknown> | null;
  callbackUrl?: string | null;
  traceId?: string;
}

export interface WorkerSubmissionResult {
  dispatched: boolean;
  status: 'running' | 'queued' | 'not_configured' | 'error';
  workerId: string | null;
  message: string;
}

export interface WorkerExecutionStatus {
  executionCode: string;
  workerId: string;
  status: string;
  stage: string;
  rowsExtracted: number;
  rowsLoaded: number;
  rowsRejected: number;
  errorMessage: string | null;
}

function resolveLegacyWorkerUrl(): string | null {
  const url = (process.env['ETL_WORKER_API_URL'] ?? process.env['ETL_WORKER_URL'])?.trim();
  return url ? url.replace(/\/+$/, '') : null;
}

export function getWorkerIntegrationStatus(): ServiceHealthItem {
  const url = resolveLegacyWorkerUrl();
  if (!url) {
    return {
      id: 'etl-worker',
      name: 'Python ETL Worker (FastAPI)',
      plane: 'Data Plane',
      status: 'not_configured',
      detail: 'ETL_WORKER_API_URL (alias: ETL_WORKER_URL) is unset. Deploy /etl_engine separately and configure the URL.',
      configuredVia: 'ETL_WORKER_API_URL (alias: ETL_WORKER_URL)',
    };
  }
  return {
    id: 'etl-worker',
    name: 'Python ETL Worker (FastAPI)',
    plane: 'Data Plane',
    status: 'connected',
    detail: 'Endpoint configured; execution requests will dispatch over REST contract.',
    configuredVia: 'ETL_WORKER_API_URL (alias: ETL_WORKER_URL)',
  };
}

export async function submitExecutionToWorker(
  payload: WorkerExecutionSubmitPayload,
): Promise<WorkerSubmissionResult> {
  const baseUrl = resolveLegacyWorkerUrl();
  if (!baseUrl) {
    return {
      dispatched: false,
      status: 'not_configured',
      workerId: null,
      message:
        'Python ETL Worker API is not configured (ETL_WORKER_API_URL is unset). The run cannot start until the worker URL is configured.',
    };
  }

  const token = process.env['ETL_WORKER_API_TOKEN']?.trim();
  if (!token) {
    return {
      dispatched: false,
      status: 'error',
      workerId: null,
      message: 'Refusing to dispatch to ETL worker without ETL_WORKER_API_TOKEN configured.',
    };
  }

  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/v2/executions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        schemaVersion: '2.0',
        ...payload,
      }),
    });
    if (!res.ok) {
      const errorText = (await res.text().catch(() => '')).slice(0, 240);
      return {
        dispatched: false,
        status: 'error',
        workerId: null,
        message: `Worker API rejected submission with HTTP ${res.status}${errorText ? `: ${errorText}` : '.'}`,
      };
    }
    const data = (await res.json()) as { worker_id?: string };
    return {
      dispatched: true,
      status: 'running',
      workerId: data.worker_id ?? 'worker-pool',
      message: 'Started immediately on the Python FastAPI ETL worker.',
    };
  } catch (err) {
    return {
      dispatched: false,
      status: 'error',
      workerId: null,
      message: `Failed to reach ETL worker API: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function fetchWorkerExecutionStatus(
  executionCode: string,
): Promise<WorkerExecutionStatus | null> {
  const baseUrl = resolveLegacyWorkerUrl();
  const token = process.env['ETL_WORKER_API_TOKEN']?.trim();
  if (!baseUrl || !token) return null;

  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/v1/executions/${encodeURIComponent(executionCode)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      executionCode?: string;
      workerId?: string;
      status?: string;
      stage?: string;
      rowsExtracted?: number;
      rowsLoaded?: number;
      rowsRejected?: number;
      errorMessage?: string | null;
    };
    if (!data.executionCode || !data.status) return null;
    return {
      executionCode: data.executionCode,
      workerId: data.workerId ?? 'worker-pool',
      status: data.status,
      stage: data.stage ?? data.status,
      rowsExtracted: data.rowsExtracted ?? 0,
      rowsLoaded: data.rowsLoaded ?? 0,
      rowsRejected: data.rowsRejected ?? 0,
      errorMessage: data.errorMessage ?? null,
    };
  } catch {
    return null;
  }
}

export function validateCustomSqlReadOnly(sql: string): { valid: boolean; reason?: string } {
  const raw = sql.trim();
  if (!raw) return { valid: false, reason: 'Custom SQL query is empty.' };
  // Strip trailing semicolon only; reject stacked statements
  const stripped = raw.replace(/;\s*$/, '').trim();
  if (stripped.includes(';')) {
    return { valid: false, reason: 'Multiple SQL statements are not allowed.' };
  }
  if (/(--|\/\*|\*\/)/.test(stripped)) {
    return { valid: false, reason: 'SQL comments are not permitted in custom queries.' };
  }
  if (!/^(select|with)\b/i.test(stripped)) {
    return { valid: false, reason: 'Only read-only SELECT queries are permitted.' };
  }
  const forbidden = /\b(insert|update|delete|drop|alter|create|truncate|merge|grant|revoke|exec|execute|xp_|sp_|into\s+#|openrowset|opendatasource|bulk\s+insert|shutdown)\b/i;
  if (forbidden.test(stripped)) {
    return { valid: false, reason: 'Write, DDL, or privileged SQL keywords are blocked.' };
  }
  return { valid: true };
}

export interface WorkerDiscoveryConnection {
  tenantId: number;
  connectionId: number;
  connectorType: string;
  host: string;
  port: number;
  databaseName: string;
  username: string;
  password?: string | null;
  sslEnabled: boolean;
  timeoutSeconds: number;
}

export interface WorkerCallResult<T> {
  ok: boolean;
  configured: boolean;
  data?: T;
  error?: string;
}

async function postWorkerDiscovery<T>(
  path: string,
  payload: Record<string, unknown>,
): Promise<WorkerCallResult<T>> {
  const baseUrl = resolveLegacyWorkerUrl();
  if (!baseUrl) {
    return {
      ok: false,
      configured: false,
      error:
        'Live metadata discovery requires the Python ETL Worker (ETL_WORKER_API_URL is not configured). Configure the worker URL and database driver to browse live SQL Server databases and objects.',
    };
  }
  const token = process.env['ETL_WORKER_API_TOKEN']?.trim();
  if (!token) {
    return {
      ok: false,
      configured: false,
      error: 'Refusing to contact ETL worker without ETL_WORKER_API_TOKEN configured.',
    };
  }

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const detail = typeof body.detail === 'string' ? body.detail : typeof body.error === 'string' ? body.error : `Worker returned HTTP ${res.status}.`;
      return { ok: false, configured: true, error: detail };
    }
    return { ok: true, configured: true, data: body as unknown as T };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: `Failed to reach ETL worker API: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export function discoverDatabasesFromWorker(conn: WorkerDiscoveryConnection) {
  return postWorkerDiscovery<{ databases: string[] }>('/v2/connections/discover/databases', {
    tenantId: conn.tenantId,
    connectionId: conn.connectionId,
    connectorType: conn.connectorType,
    host: conn.host,
    port: conn.port,
    databaseName: conn.databaseName,
    username: conn.username,
    password: conn.password ?? null,
    sslEnabled: conn.sslEnabled,
    timeoutSeconds: conn.timeoutSeconds,
  });
}

export function discoverSchemasFromWorker(
  conn: WorkerDiscoveryConnection,
  opts: { database: string },
) {
  return postWorkerDiscovery<{ schemas: string[] }>('/v2/connections/discover/schemas', {
    tenantId: conn.tenantId,
    connectionId: conn.connectionId,
    connectorType: conn.connectorType,
    host: conn.host,
    port: conn.port,
    databaseName: opts.database,
    username: conn.username,
    password: conn.password ?? null,
    sslEnabled: conn.sslEnabled,
    timeoutSeconds: conn.timeoutSeconds,
  });
}

export interface DiscoveredObjectDTO {
  objectId: string;
  schema: string;
  name: string;
  type: 'table' | 'view' | 'stored_procedure';
  rowCountEstimate?: number | null;
}

export function discoverObjectsFromWorker(
  conn: WorkerDiscoveryConnection,
  opts: { database: string; objectType?: 'all' | 'table' | 'view' | 'stored_procedure'; search?: string },
) {
  return postWorkerDiscovery<{ objects: DiscoveredObjectDTO[] }>('/v2/connections/discover/objects', {
    tenantId: conn.tenantId,
    connectionId: conn.connectionId,
    connectorType: conn.connectorType,
    host: conn.host,
    port: conn.port,
    databaseName: opts.database,
    username: conn.username,
    password: conn.password ?? null,
    sslEnabled: conn.sslEnabled,
    timeoutSeconds: conn.timeoutSeconds,
    objectType: opts.objectType ?? 'all',
    search: opts.search ?? '',
  });
}

export interface DiscoveredProcedureParamDTO {
  name: string;
  ordinal: number;
  dataType: string;
  maxLength: number | null;
  precision: number | null;
  scale: number | null;
  nullable: boolean;
  hasDefault: boolean;
  defaultValue: string | null;
  direction: 'IN' | 'OUT' | 'INOUT';
}

export function discoverProcedureParametersFromWorker(
  conn: WorkerDiscoveryConnection,
  opts: { database: string; schema: string; procedure: string },
) {
  return postWorkerDiscovery<{ parameters: DiscoveredProcedureParamDTO[] }>(
    '/v2/connections/discover/parameters',
    {
      tenantId: conn.tenantId,
      connectionId: conn.connectionId,
      connectorType: conn.connectorType,
      host: conn.host,
      port: conn.port,
      databaseName: opts.database,
      schema: opts.schema,
      procedure: opts.procedure,
      username: conn.username,
      password: conn.password ?? null,
      sslEnabled: conn.sslEnabled,
      timeoutSeconds: conn.timeoutSeconds,
    },
  );
}

export function executeStoredProcedureFromWorker(
  conn: WorkerDiscoveryConnection,
  opts: {
    database: string;
    schema: string;
    procedure: string;
    parameters: Array<{ name: string; value: unknown; dataType?: string; direction?: string }>;
    limit?: number;
  },
) {
  return postWorkerDiscovery<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    rowCount: number;
    resultSetCount: number;
    additionalResultSetsDropped: number;
    outputParameters: Record<string, unknown>;
    notes?: string[];
  }>('/v2/connections/execute/procedure', {
    tenantId: conn.tenantId,
    connectionId: conn.connectionId,
    connectorType: conn.connectorType,
    host: conn.host,
    port: conn.port,
    databaseName: opts.database,
    schema: opts.schema,
    procedure: opts.procedure,
    parameters: opts.parameters,
    limit: Math.min(Math.max(opts.limit ?? 50, 1), 200),
    username: conn.username,
    password: conn.password ?? null,
    sslEnabled: conn.sslEnabled,
    timeoutSeconds: conn.timeoutSeconds,
  });
}

export interface DiscoveredColumnDTO {
  name: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
  ordinalPosition: number;
}

export function discoverColumnsFromWorker(
  conn: WorkerDiscoveryConnection,
  opts: { database: string; schema: string; table: string },
) {
  return postWorkerDiscovery<{ columns: DiscoveredColumnDTO[] }>('/v2/connections/discover/columns', {
    tenantId: conn.tenantId,
    connectionId: conn.connectionId,
    connectorType: conn.connectorType,
    host: conn.host,
    port: conn.port,
    databaseName: opts.database,
    schema: opts.schema,
    table: opts.table,
    username: conn.username,
    password: conn.password ?? null,
    sslEnabled: conn.sslEnabled,
    timeoutSeconds: conn.timeoutSeconds,
  });
}

export function previewDataFromWorker(
  conn: WorkerDiscoveryConnection,
  opts: {
    database?: string;
    schema?: string;
    table?: string;
    columns?: string[];
    customSql?: string;
    limit?: number;
  },
) {
  return postWorkerDiscovery<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    rowCount: number;
  }>('/v2/connections/preview', {
    tenantId: conn.tenantId,
    connectionId: conn.connectionId,
    connectorType: conn.connectorType,
    host: conn.host,
    port: conn.port,
    databaseName: opts.database ?? conn.databaseName,
    schema: opts.schema ?? 'dbo',
    table: opts.table ?? '',
    columns: opts.columns ?? [],
    customSql: opts.customSql ?? '',
    limit: Math.min(Math.max(opts.limit ?? 25, 1), 200),
    username: conn.username,
    password: conn.password ?? null,
    sslEnabled: conn.sslEnabled,
    timeoutSeconds: conn.timeoutSeconds,
  });
}
