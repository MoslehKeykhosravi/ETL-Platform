import type { ServiceHealthItem } from '../../shared/types/platform.ts';

export interface WorkerExecutionSubmitPayload {
  executionCode: string;
  tenantId: number;
  pipelineId: number;
  pipelineVersionNumber: number;
  extractionStrategy: string;
  loadStrategy: string;
  sourceTable: string;
  destinationTable: string;
  batchSize: number;
  parallelism: number;
  windowStart?: string;
  windowEnd?: string;
}

export interface WorkerSubmissionResult {
  dispatched: boolean;
  status: 'queued' | 'not_configured' | 'error';
  workerId: string | null;
  message: string;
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
        'Python ETL Worker API is not configured (ETL_WORKER_API_URL is unset). Execution request was persisted in PostgreSQL as queued without simulated execution.',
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
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/v1/executions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        dispatched: false,
        status: 'error',
        workerId: null,
        message: `Worker API rejected submission with HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as { worker_id?: string };
    return {
      dispatched: true,
      status: 'queued',
      workerId: data.worker_id ?? 'worker-pool',
      message: 'Dispatched to Python FastAPI ETL worker.',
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
