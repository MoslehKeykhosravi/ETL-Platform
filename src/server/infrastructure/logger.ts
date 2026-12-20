import { logDb, isPostgresConfigured } from '../../db/index.ts';
import { applicationLogs } from '../../db/schema.ts';

interface PendingAppLog {
  tenantId?: number | null;
  userId?: number | null;
  serviceName?: string;
  moduleName: string;
  logLevel: 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
  eventCode: string;
  message: string;
  correlationId?: string | null;
  metadata?: Record<string, unknown>;
}

const buffer: PendingAppLog[] = [];
const MAX_BATCH = 50;
let flushTimer: NodeJS.Timeout | null = null;

async function flushLogs(): Promise<void> {
  if (buffer.length === 0 || !isPostgresConfigured()) return;
  const batch = buffer.splice(0, MAX_BATCH);
  try {
    await logDb.insert(applicationLogs).values(
      batch.map((entry) => ({
        tenantId: entry.tenantId ?? null,
        userId: entry.userId ?? null,
        serviceName: entry.serviceName ?? 'control-plane',
        moduleName: entry.moduleName,
        logLevel: entry.logLevel,
        eventCode: entry.eventCode,
        message: entry.message,
        correlationId: entry.correlationId ?? null,
        metadata: entry.metadata ?? {},
      })),
    );
  } catch (err) {
    console.error('Structured log batch flush failed:', err instanceof Error ? err.message : 'unknown');
  }
}

export function logStructured(entry: PendingAppLog): void {
  const jsonLine = JSON.stringify({
    timestamp: new Date().toISOString(),
    service: entry.serviceName ?? 'control-plane',
    module: entry.moduleName,
    level: entry.logLevel,
    event: entry.eventCode,
    message: entry.message,
    correlation_id: entry.correlationId ?? undefined,
  });
  if (entry.logLevel === 'ERROR' || entry.logLevel === 'CRITICAL') {
    console.error(jsonLine);
  } else {
    console.log(jsonLine);
  }

  buffer.push(entry);
  if (buffer.length >= MAX_BATCH) {
    void flushLogs();
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushLogs();
    }, 3000);
    flushTimer.unref?.();
  }
}
