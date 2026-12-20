import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  applicationLogs,
  auditLogs,
  connections,
  getDb,
  getLogDb,
  pipelineExecutions,
  pipelines,
  qualityRules,
  schemaChanges,
  tenants,
} from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';

export async function writeAuditLog(params: {
  tenantId?: number | null;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId: string;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  const db = getDb();
  await db.insert(auditLogs).values({
    tenantId: params.tenantId ?? null,
    actorEmail: params.actorEmail,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    summary: params.summary,
    metadata: params.metadata ?? {},
  });
}

export async function listAuditLogsScoped(scope: TenantScopeFilter, limit = 100) {
  const db = getDb();
  const safeLimit = Math.min(Math.max(limit, 1), 500);

  if (scope.mode === 'all') {
    return db.select().from(auditLogs).orderBy(desc(auditLogs.timestamp)).limit(safeLimit);
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select()
    .from(auditLogs)
    .where(inArray(auditLogs.tenantId, [...scope.tenantIds]))
    .orderBy(desc(auditLogs.timestamp))
    .limit(safeLimit);
}

export async function listApplicationLogsScoped(
  scope: TenantScopeFilter,
  options?: { level?: string; limit?: number },
) {
  const db = getLogDb();
  const safeLimit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
  const levelFilter = options?.level?.trim().toUpperCase();

  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    return [];
  }

  const conditions = [];
  if (scope.mode === 'ids') {
    conditions.push(inArray(applicationLogs.tenantId, [...scope.tenantIds]));
  }
  if (levelFilter && ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'].includes(levelFilter)) {
    conditions.push(eq(applicationLogs.logLevel, levelFilter));
  }

  return db
    .select()
    .from(applicationLogs)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(applicationLogs.timestamp))
    .limit(safeLimit);
}

/**
 * Pure freshness calculator replacing legacy hardcoded `18`.
 * Returns elapsed minutes since the most recent succeeded execution `finishedAt`,
 * or `null` when no succeeded timestamp is available.
 */
export function computeRealFreshnessMinutes(
  executions: readonly { status: string; finishedAt: Date | null }[],
  now: Date = new Date(),
): number | null {
  let latestMs: number | null = null;
  for (const row of executions) {
    if (row.status === 'succeeded' && row.finishedAt instanceof Date) {
      const ts = row.finishedAt.getTime();
      if (Number.isFinite(ts) && (latestMs === null || ts > latestMs)) {
        latestMs = ts;
      }
    }
  }
  if (latestMs === null) {
    return null;
  }
  return Math.max(0, Math.round((now.getTime() - latestMs) / 60000));
}

export async function getDashboardSummaryScoped(scope: TenantScopeFilter) {
  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    return {
      totalTenants: 0,
      activePipelines: 0,
      totalPipelines: 0,
      healthyConnections: 0,
      totalConnections: 0,
      executions24h: 0,
      succeeded24h: 0,
      failed24h: 0,
      rowsLoaded24h: 0,
      qualityRulesEnabled: 0,
      openSchemaChanges: 0,
      avgFreshnessMinutes: null,
    };
  }

  const db = getDb();
  const tenantIds = scope.mode === 'ids' ? [...scope.tenantIds] : null;
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [tenantRows, pipelineRows, connectionRows, execRows, qualityRows, driftRows] =
    await Promise.all([
      tenantIds
        ? db.select({ id: tenants.id }).from(tenants).where(inArray(tenants.id, tenantIds))
        : db.select({ id: tenants.id }).from(tenants),
      tenantIds
        ? db.select({ status: pipelines.status }).from(pipelines).where(inArray(pipelines.tenantId, tenantIds))
        : db.select({ status: pipelines.status }).from(pipelines),
      tenantIds
        ? db.select({ status: connections.status }).from(connections).where(inArray(connections.tenantId, tenantIds))
        : db.select({ status: connections.status }).from(connections),
      tenantIds
        ? db
            .select({
              status: pipelineExecutions.status,
              rowsLoaded: pipelineExecutions.rowsLoaded,
              startedAt: pipelineExecutions.startedAt,
              finishedAt: pipelineExecutions.finishedAt,
            })
            .from(pipelineExecutions)
            .where(inArray(pipelineExecutions.tenantId, tenantIds))
            .orderBy(desc(pipelineExecutions.startedAt))
            .limit(500)
        : db
            .select({
              status: pipelineExecutions.status,
              rowsLoaded: pipelineExecutions.rowsLoaded,
              startedAt: pipelineExecutions.startedAt,
              finishedAt: pipelineExecutions.finishedAt,
            })
            .from(pipelineExecutions)
            .orderBy(desc(pipelineExecutions.startedAt))
            .limit(500),
      tenantIds
        ? db.select({ enabled: qualityRules.enabled }).from(qualityRules).where(inArray(qualityRules.tenantId, tenantIds))
        : db.select({ enabled: qualityRules.enabled }).from(qualityRules),
      tenantIds
        ? db
            .select({ resolutionStatus: schemaChanges.resolutionStatus })
            .from(schemaChanges)
            .where(inArray(schemaChanges.tenantId, tenantIds))
        : db.select({ resolutionStatus: schemaChanges.resolutionStatus }).from(schemaChanges),
    ]);

  const recent = execRows.filter((row) => row.startedAt >= since24h);
  const succeeded24h = recent.filter((row) => row.status === 'succeeded').length;
  const failed24h = recent.filter((row) => row.status === 'failed' || row.status === 'timed_out').length;
  const rowsLoaded24h = recent.reduce((acc, row) => acc + Number(row.rowsLoaded ?? 0), 0);

  return {
    totalTenants: tenantRows.length,
    activePipelines: pipelineRows.filter((p) => p.status === 'published' || p.status === 'scheduled').length,
    totalPipelines: pipelineRows.length,
    healthyConnections: connectionRows.filter((c) => c.status === 'healthy').length,
    totalConnections: connectionRows.length,
    executions24h: recent.length,
    succeeded24h,
    failed24h,
    rowsLoaded24h,
    qualityRulesEnabled: qualityRows.filter((q) => q.enabled).length,
    openSchemaChanges: driftRows.filter((d) => d.resolutionStatus === 'open').length,
    avgFreshnessMinutes: computeRealFreshnessMinutes(execRows),
  };
}
