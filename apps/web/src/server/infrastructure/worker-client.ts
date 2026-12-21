export interface WorkerDagSnapshotPayload {
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
  executionPlan: Record<string, unknown>;
}

export interface WorkerLimitsPayload {
  maxWorkers: number;
  memoryLimitMb: number;
  maxBatchSize: number;
  executionTimeoutSeconds: number;
  backpressureQueueMax: number;
}

export interface ExecutionSpecV2Payload {
  schemaVersion: '2.0';
  executionCode: string;
  tenantId: number;
  pipelineId: number;
  pipelineVersionNumber: number;
  extractionStrategy: string;
  loadStrategy: string;
  sourceTable: string;
  destinationTable: string;
  watermarkColumn?: string | null;
  primaryKeyColumn?: string | null;
  batchSize: number;
  parallelism: number;
  dag?: WorkerDagSnapshotPayload | null;
  limits?: WorkerLimitsPayload | null;
  callbackUrl?: string | null;
  traceId?: string | null;
}

export interface WorkerDispatchOutcome {
  dispatched: boolean;
  dispatchStatus:
    | 'dispatched'
    | 'worker_not_configured'
    | 'misconfigured_missing_token'
    | 'dispatch_failed';
  workerId: string | null;
  detail: string;
}

export function resolveWorkerApiUrl(): string | null {
  const url = (process.env['ETL_WORKER_API_URL'] ?? process.env['ETL_WORKER_URL'])?.trim();
  return url ? url.replace(/\/+$/, '') : null;
}

export function resolveWorkerApiToken(): string | null {
  const token = process.env['ETL_WORKER_API_TOKEN']?.trim();
  return token ? token : null;
}

/**
 * Dispatches a versioned ExecutionSpecV2 payload to the decoupled Python ETL Data Plane.
 * Fails closed when the worker URL is set without ETL_WORKER_API_TOKEN so no unauthenticated
 * execution request ever leaves the control plane.
 */
export async function dispatchExecutionToWorker(
  payload: ExecutionSpecV2Payload,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<WorkerDispatchOutcome> {
  const baseUrl = resolveWorkerApiUrl();
  if (!baseUrl) {
    return {
      dispatched: false,
      dispatchStatus: 'worker_not_configured',
      workerId: null,
      detail: 'ETL_WORKER_API_URL is unset. Execution persisted in PostgreSQL as queued without simulated execution.',
    };
  }

  const token = resolveWorkerApiToken();
  if (!token) {
    return {
      dispatched: false,
      dispatchStatus: 'misconfigured_missing_token',
      workerId: null,
      detail: 'Refusing to dispatch to ETL worker without ETL_WORKER_API_TOKEN configured.',
    };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 10000;

  try {
    const response = await fetchFn(`${baseUrl}/v2/executions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(payload.traceId ? { traceparent: payload.traceId } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const errorText = (await response.text().catch(() => '')).slice(0, 240);
      return {
        dispatched: false,
        dispatchStatus: 'dispatch_failed',
        workerId: null,
        detail: `ETL worker returned HTTP ${response.status}${errorText ? `: ${errorText}` : ''}`,
      };
    }

    const body = (await response.json().catch(() => ({}))) as { worker_id?: unknown };
    const workerId = typeof body.worker_id === 'string' ? body.worker_id : null;
    return {
      dispatched: true,
      dispatchStatus: 'dispatched',
      workerId,
      detail: `Execution accepted by Python ETL worker${workerId ? ` (${workerId})` : ''}.`,
    };
  } catch (err) {
    return {
      dispatched: false,
      dispatchStatus: 'dispatch_failed',
      workerId: null,
      detail: `ETL worker unreachable: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function dispatchCancelToWorker(
  executionCode: string,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<{ ok: boolean; detail: string }> {
  const baseUrl = resolveWorkerApiUrl();
  const token = resolveWorkerApiToken();
  if (!baseUrl || !token) {
    return { ok: false, detail: 'Worker URL or token not configured; cancelled in control plane only.' };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const response = await fetchFn(`${baseUrl}/v1/executions/${encodeURIComponent(executionCode)}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(options?.timeoutMs ?? 5000),
    });
    return {
      ok: response.ok,
      detail: response.ok
        ? 'Cancel signal delivered to Python ETL worker.'
        : `Worker cancel returned HTTP ${response.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      detail: `Failed to send cancel signal: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function dispatchQuarantineReprocessToWorker(
  payload: {
    quarantinedRecordId: number;
    tenantId: number;
    pipelineId: number;
    destinationTable: string;
    businessKey: string;
    strategy: 'insert' | 'upsert_merge' | 'blocked';
    idempotencyKey: string;
    correctedPayload: Record<string, unknown>;
  },
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<{
  status: 'accepted' | 'worker_not_configured' | 'misconfigured_missing_token' | 'failed';
  detail: string;
}> {
  const baseUrl = resolveWorkerApiUrl();
  if (!baseUrl) {
    return {
      status: 'worker_not_configured',
      detail:
        'ETL_WORKER_API_URL is unset. Correction was saved in PostgreSQL, but destination write requires a live Python ETL worker.',
    };
  }
  const token = resolveWorkerApiToken();
  if (!token) {
    return {
      status: 'misconfigured_missing_token',
      detail: 'Refusing to dispatch quarantine reprocessing without ETL_WORKER_API_TOKEN configured.',
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${baseUrl}/v2/quarantine/reprocess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(options?.timeoutMs ?? 10000),
    });
    if (!res.ok) {
      const msg = (await res.text().catch(() => '')).slice(0, 240);
      return { status: 'failed', detail: `Worker returned HTTP ${res.status}${msg ? `: ${msg}` : ''}` };
    }
    return { status: 'accepted', detail: 'Correction dispatched to Python ETL worker for idempotent destination write.' };
  } catch (err) {
    return {
      status: 'failed',
      detail: `Failed to reach ETL worker for reprocessing: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function fetchWorkerRuntimeInfo(options?: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{
  status: 'connected' | 'worker_not_configured' | 'misconfigured_missing_token' | 'unreachable';
  runtime: Record<string, unknown> | null;
  detail: string;
}> {
  const baseUrl = resolveWorkerApiUrl();
  if (!baseUrl) {
    return {
      status: 'worker_not_configured',
      runtime: null,
      detail: 'ETL_WORKER_API_URL is unset. Worker runtime inspection requires a deployed Python ETL worker.',
    };
  }
  const token = resolveWorkerApiToken();
  if (!token) {
    return {
      status: 'misconfigured_missing_token',
      runtime: null,
      detail: 'Refusing to query worker runtime info without ETL_WORKER_API_TOKEN configured.',
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${baseUrl}/v2/runtime/info`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(options?.timeoutMs ?? 5000),
    });
    if (!res.ok) {
      return { status: 'unreachable', runtime: null, detail: `Worker runtime info returned HTTP ${res.status}.` };
    }
    const runtime = (await res.json()) as Record<string, unknown>;
    return { status: 'connected', runtime, detail: 'Live runtime metadata retrieved from Python ETL worker.' };
  } catch (err) {
    return {
      status: 'unreachable',
      runtime: null,
      detail: `Worker unreachable: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function testConnectionViaWorker(
  payload: {
    connectorType: string;
    host: string;
    port: number;
    databaseName?: string;
    username?: string;
    sslEnabled?: boolean;
  },
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<{
  attempted: boolean;
  status: 'healthy' | 'warning' | 'error' | 'worker_not_configured';
  detail: string;
  driver?: string | null;
}> {
  const baseUrl = resolveWorkerApiUrl();
  const token = resolveWorkerApiToken();
  if (!baseUrl || !token) {
    return {
      attempted: false,
      status: 'worker_not_configured',
      detail: 'Worker URL or token unset; fell back to TCP handshake probe.',
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${baseUrl}/v2/connections/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(options?.timeoutMs ?? 8000),
    });
    if (!res.ok) {
      return { attempted: true, status: 'error', detail: `Worker connection test returned HTTP ${res.status}.` };
    }
    const data = (await res.json()) as { status?: string; message?: string; driver?: string | null };
    const status = data.status === 'healthy' ? 'healthy' : data.status === 'warning' ? 'warning' : 'error';
    return {
      attempted: true,
      status,
      detail: data.message ?? 'Worker connection test completed.',
      driver: data.driver ?? null,
    };
  } catch (err) {
    return {
      attempted: true,
      status: 'error',
      detail: `Worker connection test failed: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}
