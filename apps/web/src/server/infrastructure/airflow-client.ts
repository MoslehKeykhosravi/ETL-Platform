import type { RemoteAirflowDag } from '@legacy/shared/lib/phase4-ops';

function getAirflowConfig() {
  const url = (process.env['AIRFLOW_BASE_URL'] ?? process.env['AIRFLOW_API_URL'])?.trim();
  const token = process.env['AIRFLOW_API_TOKEN']?.trim();
  const user = process.env['AIRFLOW_API_USER']?.trim();
  const password = process.env['AIRFLOW_API_PASSWORD']?.trim();
  return { url: url ? url.replace(/\/$/, '') : '', token, user, password };
}

function buildAuthHeaders(): Record<string, string> {
  const { token, user, password } = getAirflowConfig();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  } else if (user && password) {
    headers['Authorization'] = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  }
  return headers;
}

export async function fetchAirflowDags(): Promise<{
  configured: boolean;
  ok: boolean;
  dags: RemoteAirflowDag[] | null;
  message: string;
}> {
  const { url } = getAirflowConfig();
  if (!url) {
    return {
      configured: false,
      ok: false,
      dags: null,
      message: 'Apache Airflow is not configured (AIRFLOW_API_URL is unset). Showing PostgreSQL schedules only.',
    };
  }

  try {
    const res = await fetch(`${url}/api/v1/dags?limit=100`, {
      method: 'GET',
      headers: buildAuthHeaders(),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        configured: true,
        ok: false,
        dags: null,
        message: `Airflow REST API returned HTTP ${res.status}.`,
      };
    }
    const body = (await res.json()) as {
      dags?: Array<{
        dag_id?: string;
        is_paused?: boolean;
        schedule_interval?: { value?: string } | string | null;
        next_dagrun?: string | null;
      }>;
    };
    const dags: RemoteAirflowDag[] = (body.dags ?? []).map((d) => ({
      dagId: String(d.dag_id ?? ''),
      isPaused: Boolean(d.is_paused),
      scheduleInterval:
        typeof d.schedule_interval === 'string'
          ? d.schedule_interval
          : d.schedule_interval?.value ?? null,
      nextDagrun: d.next_dagrun ?? null,
      lastRunState: null,
    }));
    return {
      configured: true,
      ok: true,
      dags,
      message: `Synchronized ${dags.length} DAG(s) from Apache Airflow.`,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      dags: null,
      message: `Failed to reach Airflow REST API: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function triggerAirflowDag(
  dagId: string,
  conf: Record<string, unknown> = {},
): Promise<{ ok: boolean; status: 'triggered' | 'not_configured' | 'error'; message: string; dagRunId?: string }> {
  const { url } = getAirflowConfig();
  if (!url) {
    return {
      ok: false,
      status: 'not_configured',
      message: 'Apache Airflow is not configured (AIRFLOW_API_URL is unset).',
    };
  }
  const safeDagId = encodeURIComponent(dagId);
  try {
    const res = await fetch(`${url}/api/v1/dags/${safeDagId}/dagRuns`, {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: JSON.stringify({ conf }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 'error',
        message: `Airflow rejected DAG trigger with HTTP ${res.status}.`,
      };
    }
    const body = (await res.json()) as { dag_run_id?: string };
    return {
      ok: true,
      status: 'triggered',
      dagRunId: body.dag_run_id,
      message: `Triggered Airflow DAG run ${body.dag_run_id ?? dagId}.`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: `Failed to trigger Airflow DAG: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function setAirflowDagPaused(
  dagId: string,
  isPaused: boolean,
): Promise<{ ok: boolean; status: 'updated' | 'not_configured' | 'error'; message: string }> {
  const { url } = getAirflowConfig();
  if (!url) {
    return {
      ok: false,
      status: 'not_configured',
      message: 'Apache Airflow is not configured (AIRFLOW_API_URL is unset).',
    };
  }
  const safeDagId = encodeURIComponent(dagId);
  try {
    const res = await fetch(`${url}/api/v1/dags/${safeDagId}`, {
      method: 'PATCH',
      headers: buildAuthHeaders(),
      body: JSON.stringify({ is_paused: isPaused }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 'error',
        message: `Airflow rejected DAG pause toggle with HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      status: 'updated',
      message: `DAG ${dagId} is now ${isPaused ? 'paused' : 'active'} in Apache Airflow.`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: `Failed to update Airflow DAG state: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}
