export type WorkerHealth = 'online' | 'stale' | 'offline';
export type AlertChannelType = 'slack' | 'teams' | 'email' | 'webhook';
export type AlertEventType =
  | 'execution_failed'
  | 'schema_drift_breaking'
  | 'sla_breach'
  | 'worker_offline'
  | 'quality_rule_failed';

export interface WorkerHeartbeatDTO {
  workerId: string;
  hostname: string;
  version: string;
  queue: string;
  activeJobs: number;
  cpuPercent: number;
  memoryMb: number;
  capabilities: string[];
  lastHeartbeatAt: string;
  health: WorkerHealth;
}

export interface AlertChannelDTO {
  id: string;
  name: string;
  channelType: AlertChannelType;
  targetMasked: string;
  enabled: boolean;
  events: AlertEventType[];
  lastStatus: 'untested' | 'delivered' | 'failed' | 'not_configured';
  lastMessage: string | null;
  lastSentAt: string | null;
  createdAt: string;
}

export interface RemoteAirflowDag {
  dagId: string;
  isPaused: boolean;
  scheduleInterval: string | null;
  nextDagrun: string | null;
  lastRunState: string | null;
}

export interface AirflowDagSyncRow {
  pipelineId: number;
  pipelineCode: string;
  pipelineName: string;
  tenantName?: string;
  dagId: string;
  expectedSchedule: string | null;
  remoteSchedule: string | null;
  isPaused: boolean | null;
  lastRunState: string | null;
  syncStatus:
    | 'synced'
    | 'paused_in_airflow'
    | 'missing_in_airflow'
    | 'schedule_mismatch'
    | 'not_configured';
}

export function classifyWorkerHealth(
  lastHeartbeatIso: string,
  nowMs = Date.now(),
  staleAfterSeconds = 90,
  offlineAfterSeconds = 300,
): WorkerHealth {
  const ts = Date.parse(lastHeartbeatIso);
  if (Number.isNaN(ts)) return 'offline';
  const ageSec = (nowMs - ts) / 1000;
  if (ageSec <= staleAfterSeconds) return 'online';
  if (ageSec <= offlineAfterSeconds) return 'stale';
  return 'offline';
}

export function buildDagId(pipelineCode: string, tenantCode?: string): string {
  const sanitize = (raw: string) =>
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  const pipe = sanitize(pipelineCode) || 'pipeline';
  const tenant = tenantCode ? sanitize(tenantCode) : '';
  return tenant ? `meridian_${tenant}_${pipe}` : `meridian_${pipe}`;
}

export function reconcileAirflowDags(
  pipelines: Array<{
    id: number;
    code: string;
    name: string;
    tenantName?: string;
    scheduleCron: string | null;
  }>,
  remoteDags: RemoteAirflowDag[] | null,
): AirflowDagSyncRow[] {
  const dagMap = new Map<string, RemoteAirflowDag>();
  if (remoteDags) {
    for (const dag of remoteDags) {
      dagMap.set(dag.dagId.toLowerCase(), dag);
    }
  }

  return pipelines
    .filter((p) => Boolean(p.scheduleCron))
    .map((p) => {
      const dagId = buildDagId(p.code);
      if (remoteDags === null) {
        return {
          pipelineId: p.id,
          pipelineCode: p.code,
          pipelineName: p.name,
          tenantName: p.tenantName,
          dagId,
          expectedSchedule: p.scheduleCron,
          remoteSchedule: null,
          isPaused: null,
          lastRunState: null,
          syncStatus: 'not_configured',
        };
      }

      const matched =
        dagMap.get(dagId.toLowerCase()) ??
        remoteDags.find((d) => d.dagId.toLowerCase().includes(p.code.toLowerCase()));

      if (!matched) {
        return {
          pipelineId: p.id,
          pipelineCode: p.code,
          pipelineName: p.name,
          tenantName: p.tenantName,
          dagId,
          expectedSchedule: p.scheduleCron,
          remoteSchedule: null,
          isPaused: null,
          lastRunState: null,
          syncStatus: 'missing_in_airflow',
        };
      }

      const normalizedExpected = (p.scheduleCron ?? '').trim();
      const normalizedRemote = (matched.scheduleInterval ?? '').trim();
      const scheduleMatches = !normalizedRemote || normalizedExpected === normalizedRemote;

      let syncStatus: AirflowDagSyncRow['syncStatus'] = 'synced';
      if (!scheduleMatches) {
        syncStatus = 'schedule_mismatch';
      } else if (matched.isPaused) {
        syncStatus = 'paused_in_airflow';
      }

      return {
        pipelineId: p.id,
        pipelineCode: p.code,
        pipelineName: p.name,
        tenantName: p.tenantName,
        dagId: matched.dagId,
        expectedSchedule: p.scheduleCron,
        remoteSchedule: matched.scheduleInterval,
        isPaused: matched.isPaused,
        lastRunState: matched.lastRunState,
        syncStatus,
      };
    });
}

const BLOCKED_WEBHOOK_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
]);

const PRIVATE_IP_RE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|169\.254\.|0\.)/;

export function validateAlertTarget(
  channelType: AlertChannelType,
  rawTarget: string,
): { valid: boolean; reason?: string } {
  const target = rawTarget.trim();
  if (!target) {
    return { valid: false, reason: 'Target URL or email address is required.' };
  }
  if (channelType === 'email') {
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRe.test(target)) {
      return { valid: false, reason: 'Enter a valid email recipient address.' };
    }
    return { valid: true };
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return { valid: false, reason: 'Enter a valid HTTPS webhook URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Webhook URLs must use HTTPS.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_WEBHOOK_HOSTS.has(host) || PRIVATE_IP_RE.test(host)) {
    return { valid: false, reason: 'Private, loopback, and cloud metadata webhook hosts are blocked.' };
  }

  return { valid: true };
}

export function maskAlertTarget(channelType: AlertChannelType, rawTarget: string): string {
  const trimmed = rawTarget.trim();
  if (channelType === 'email') {
    const [local, domain] = trimmed.split('@');
    if (!local || !domain) return '***';
    const prefix = local.slice(0, 2);
    return `${prefix}${'*'.repeat(Math.max(2, Math.min(5, local.length - 2)))}@${domain}`;
  }
  try {
    const parsed = new URL(trimmed);
    const tail = parsed.pathname.slice(-4);
    return `${parsed.protocol}//${parsed.hostname}/***${tail.length === 4 ? tail : ''}`;
  } catch {
    return 'https://***';
  }
}

export function formatAlertPayload(
  channelType: AlertChannelType,
  alert: {
    event: AlertEventType | 'test_notification';
    severity: 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
    title: string;
    message: string;
    resource?: string;
    timestamp?: string;
  },
): Record<string, unknown> {
  const ts = alert.timestamp ?? new Date().toISOString();
  if (channelType === 'slack') {
    return {
      text: `[${alert.severity}] ${alert.title}: ${alert.message}`,
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: `${alert.severity} · ${alert.title}` },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `${alert.message}${alert.resource ? `\n*Resource:* \`${alert.resource}\`` : ''}`,
          },
        },
        {
          type: 'context',
          elements: [{ type: 'mrkdwn', text: `Event: \`${alert.event}\` · ${ts}` }],
        },
      ],
    };
  }
  if (channelType === 'teams') {
    const color =
      alert.severity === 'CRITICAL' || alert.severity === 'ERROR'
        ? 'DC2626'
        : alert.severity === 'WARNING'
          ? 'D97706'
          : '6D28D9';
    return {
      '@type': 'MessageCard',
      '@context': 'https://schema.org/extensions',
      themeColor: color,
      summary: `${alert.severity}: ${alert.title}`,
      sections: [
        {
          activityTitle: `${alert.severity} · ${alert.title}`,
          activitySubtitle: `${alert.event} · ${ts}`,
          text: alert.message,
          facts: alert.resource ? [{ name: 'Resource', value: alert.resource }] : [],
        },
      ],
    };
  }
  return {
    source: 'meridian-dataops',
    event: alert.event,
    severity: alert.severity,
    title: alert.title,
    message: alert.message,
    resource: alert.resource ?? null,
    timestamp: ts,
  };
}
