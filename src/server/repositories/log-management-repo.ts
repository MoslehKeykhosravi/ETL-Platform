import { and, desc, eq, inArray, isNull, lt, type SQL } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  applicationLogs,
  auditLogs,
  executionLogs,
  platformSettings,
  protectedAuditEvents,
} from '../../db/schema.ts';
import {
  DEFAULT_LOG_RETENTION_DAYS,
  computeRetentionCutoff,
  isProtectedAuditRecord,
  isWithinRetentionWindow,
  normalizeRetentionDays,
  type LogSource,
} from '../domain/log-management.ts';
import { buildTenantScopeCondition, type TenantScopeFilter } from '../middleware/tenant-scope.ts';
import type {
  AuditLogDTO,
  AuditLogStatsDTO,
  LogEntryDTO,
  LogStatsDTO,
  ProtectedAuditEventDTO,
} from '../../shared/types/platform.ts';

export interface DeletionActorContext {
  userId: number;
  email: string;
  role: string;
  clientIp?: string | null;
  userAgent?: string | null;
}

export interface LogDeletionResult {
  deletedCount: number;
  skippedProtectedCount: number;
  skippedRetentionCount: number;
  retentionDays: number;
  protectedAuditEventId: number | null;
}

async function getConfiguredRetentionDays(): Promise<number> {
  try {
    const [row] = await db
      .select({ valueJson: platformSettings.valueJson })
      .from(platformSettings)
      .where(eq(platformSettings.settingKey, 'etl_defaults'))
      .limit(1);
    return normalizeRetentionDays(row?.valueJson?.logRetentionDays, DEFAULT_LOG_RETENTION_DAYS);
  } catch {
    return DEFAULT_LOG_RETENTION_DAYS;
  }
}

function toProtectedAuditDTO(row: typeof protectedAuditEvents.$inferSelect): ProtectedAuditEventDTO {
  return {
    id: row.id,
    timestamp: row.timestamp.toISOString(),
    actorUserId: row.actorUserId,
    actorEmail: row.actorEmail,
    actorRole: row.actorRole,
    action: row.action,
    logCategory: row.logCategory as ProtectedAuditEventDTO['logCategory'],
    scopeType: row.scopeType as ProtectedAuditEventDTO['scopeType'],
    tenantId: row.tenantId,
    serviceName: row.serviceName,
    affectedCount: row.affectedCount,
    skippedProtectedCount: row.skippedProtectedCount,
    skippedRetentionCount: row.skippedRetentionCount,
    affectedIdsSample: Array.isArray(row.affectedIdsSample) ? row.affectedIdsSample : [],
    filtersJson: row.filtersJson ?? {},
    reason: row.reason,
    clientIp: row.clientIp,
    userAgent: row.userAgent,
    metadata: row.metadata ?? {},
  };
}

export async function listProtectedAuditEvents(
  tenantId?: number,
  scope?: TenantScopeFilter,
): Promise<ProtectedAuditEventDTO[]> {
  const scopeClause = scope
    ? buildTenantScopeCondition(protectedAuditEvents.tenantId, scope, tenantId)
    : tenantId
      ? eq(protectedAuditEvents.tenantId, tenantId)
      : undefined;
  const rows = await db
    .select()
    .from(protectedAuditEvents)
    .where(scopeClause)
    .orderBy(desc(protectedAuditEvents.timestamp))
    .limit(200);
  return rows.map(toProtectedAuditDTO);
}

export async function listAuditLogsWithStats(
  tenantId?: number,
  scope?: TenantScopeFilter,
): Promise<{ events: AuditLogDTO[]; stats: AuditLogStatsDTO }> {
  const retentionDays = await getConfiguredRetentionDays();
  const now = new Date();
  const scopeClause = scope
    ? buildTenantScopeCondition(auditLogs.tenantId, scope, tenantId)
    : tenantId
      ? eq(auditLogs.tenantId, tenantId)
      : undefined;

  const rows = await db
    .select()
    .from(auditLogs)
    .where(scopeClause)
    .orderBy(desc(auditLogs.timestamp))
    .limit(250);

  let protectedCount = 0;
  let withinRetentionCount = 0;
  let eligibleDefaultCount = 0;
  let eligibleWithOverrideCount = 0;

  const events: AuditLogDTO[] = rows.map((row) => {
    const isProtected = isProtectedAuditRecord({ action: row.action, resourceType: row.resourceType });
    const withinRetention = isWithinRetentionWindow(row.timestamp, retentionDays, now);
    if (isProtected) {
      protectedCount += 1;
    } else {
      eligibleWithOverrideCount += 1;
      if (withinRetention) withinRetentionCount += 1;
      else eligibleDefaultCount += 1;
    }
    return {
      ...row,
      timestamp: row.timestamp.toISOString(),
      isProtected,
      withinRetention,
    };
  });

  return {
    events,
    stats: {
      total: events.length,
      protectedCount,
      withinRetentionCount,
      eligibleDefaultCount,
      eligibleWithOverrideCount,
      retentionDays,
    },
  };
}

export async function listStructuredLogsWithStats(params: {
  level?: string;
  source?: LogSource;
  serviceName?: string;
  tenantId?: number;
  scope?: TenantScopeFilter;
}): Promise<{ logs: LogEntryDTO[]; stats: LogStatsDTO }> {
  const retentionDays = await getConfiguredRetentionDays();
  const now = new Date();
  const wantApp = !params.source || params.source === 'application_logs';
  const wantExec = !params.source || params.source === 'execution_logs';

  const execConds: SQL[] = [];
  const appConds: SQL[] = [];

  if (params.level) {
    execConds.push(eq(executionLogs.logLevel, params.level));
    appConds.push(eq(applicationLogs.logLevel, params.level));
  }
  if (params.serviceName) {
    appConds.push(eq(applicationLogs.serviceName, params.serviceName));
  }

  const execScope = params.scope
    ? buildTenantScopeCondition(executionLogs.tenantId, params.scope, params.tenantId)
    : params.tenantId
      ? eq(executionLogs.tenantId, params.tenantId)
      : undefined;
  const appScope = params.scope
    ? buildTenantScopeCondition(applicationLogs.tenantId, params.scope, params.tenantId)
    : params.tenantId
      ? eq(applicationLogs.tenantId, params.tenantId)
      : undefined;

  if (execScope) execConds.push(execScope);
  if (appScope) appConds.push(appScope);

  const includeExecByService = !params.serviceName || params.serviceName === 'etl-engine';

  const [execRows, appRows] = await Promise.all([
    wantExec && includeExecByService
      ? db
          .select()
          .from(executionLogs)
          .where(execConds.length > 0 ? and(...execConds) : undefined)
          .orderBy(desc(executionLogs.timestamp))
          .limit(150)
      : Promise.resolve([]),
    wantApp
      ? db
          .select()
          .from(applicationLogs)
          .where(appConds.length > 0 ? and(...appConds) : undefined)
          .orderBy(desc(applicationLogs.timestamp))
          .limit(150)
      : Promise.resolve([]),
  ]);

  const serviceSet = new Set<string>();
  const byLevel: Record<string, number> = {};
  let withinRetentionCount = 0;

  const combined: LogEntryDTO[] = [
    ...execRows.map((r) => {
      const withinRetention = isWithinRetentionWindow(r.timestamp, retentionDays, now);
      if (withinRetention) withinRetentionCount += 1;
      serviceSet.add('etl-engine');
      byLevel[r.logLevel] = (byLevel[r.logLevel] ?? 0) + 1;
      return {
        ...r,
        source: 'execution_logs' as const,
        logLevel: r.logLevel as LogEntryDTO['logLevel'],
        timestamp: r.timestamp.toISOString(),
        serviceName: 'etl-engine',
        withinRetention,
      };
    }),
    ...appRows.map((r) => {
      const withinRetention = isWithinRetentionWindow(r.timestamp, retentionDays, now);
      if (withinRetention) withinRetentionCount += 1;
      const svc = r.serviceName || 'control-plane';
      serviceSet.add(svc);
      byLevel[r.logLevel] = (byLevel[r.logLevel] ?? 0) + 1;
      return {
        ...r,
        source: 'application_logs' as const,
        logLevel: r.logLevel as LogEntryDTO['logLevel'],
        timestamp: r.timestamp.toISOString(),
        serviceName: svc,
        withinRetention,
      };
    }),
  ].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));

  const trimmed = combined.slice(0, 200);
  return {
    logs: trimmed,
    stats: {
      total: combined.length,
      applicationCount: appRows.length,
      executionCount: execRows.length,
      withinRetentionCount,
      eligibleDefaultCount: Math.max(0, combined.length - withinRetentionCount),
      retentionDays,
      services: [...serviceSet].sort(),
      byLevel,
    },
  };
}

export async function deleteSingleAuditLog(params: {
  id: number;
  actor: DeletionActorContext;
  reason: string;
  overrideRetention: boolean;
}): Promise<{ status: 'deleted'; result: LogDeletionResult } | { status: 'not_found' | 'protected' | 'retention_locked'; message: string; retentionDays?: number }> {
  const retentionDays = await getConfiguredRetentionDays();
  const now = new Date();

  return db.transaction(async (tx) => {
    const [target] = await tx.select().from(auditLogs).where(eq(auditLogs.id, params.id)).limit(1);
    if (!target) {
      return { status: 'not_found' as const, message: `Audit log #${params.id} was not found.` };
    }
    if (isProtectedAuditRecord({ action: target.action, resourceType: target.resourceType })) {
      return {
        status: 'protected' as const,
        message: `Audit event "${target.action}" (#${params.id}) is protected and cannot be deleted.`,
      };
    }
    if (!params.overrideRetention && isWithinRetentionWindow(target.timestamp, retentionDays, now)) {
      return {
        status: 'retention_locked' as const,
        retentionDays,
        message: `Audit event #${params.id} is inside the ${retentionDays}-day retention window. Confirm retention override with a documented reason to delete it.`,
      };
    }

    const deleted = await tx.delete(auditLogs).where(eq(auditLogs.id, params.id)).returning({ id: auditLogs.id });
    if (deleted.length === 0) {
      return { status: 'not_found' as const, message: `Audit log #${params.id} was not found.` };
    }

    const [trail] = await tx
      .insert(protectedAuditEvents)
      .values({
        actorUserId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'AUDIT_LOG_DELETED',
        logCategory: 'audit_logs',
        scopeType: 'single',
        tenantId: target.tenantId,
        affectedCount: 1,
        skippedProtectedCount: 0,
        skippedRetentionCount: 0,
        affectedIdsSample: [target.id],
        filtersJson: {
          id: target.id,
          deletedAction: target.action,
          deletedResource: `${target.resourceType}:${target.resourceId}`,
          overrideRetention: params.overrideRetention,
        },
        reason: params.reason,
        clientIp: params.actor.clientIp ?? null,
        userAgent: params.actor.userAgent ?? null,
        metadata: {
          deletedActorEmail: target.actorEmail,
          deletedTimestamp: target.timestamp.toISOString(),
          retentionDays,
        },
      })
      .returning({ id: protectedAuditEvents.id });

    return {
      status: 'deleted' as const,
      result: {
        deletedCount: 1,
        skippedProtectedCount: 0,
        skippedRetentionCount: 0,
        retentionDays,
        protectedAuditEventId: trail?.id ?? null,
      },
    };
  });
}

export async function deleteBulkAuditLogs(params: {
  ids: number[];
  actor: DeletionActorContext;
  reason: string;
  overrideRetention: boolean;
  tenantId?: number;
}): Promise<LogDeletionResult> {
  const uniqueIds = [...new Set(params.ids)];
  const retentionDays = await getConfiguredRetentionDays();
  const now = new Date();

  return db.transaction(async (tx) => {
    const conds: SQL[] = [inArray(auditLogs.id, uniqueIds)];
    if (params.tenantId !== undefined) conds.push(eq(auditLogs.tenantId, params.tenantId));

    const targets = await tx
      .select()
      .from(auditLogs)
      .where(and(...conds));

    const eligibleIds: number[] = [];
    let skippedProtectedCount = 0;
    let skippedRetentionCount = 0;

    for (const row of targets) {
      if (isProtectedAuditRecord({ action: row.action, resourceType: row.resourceType })) {
        skippedProtectedCount += 1;
        continue;
      }
      if (!params.overrideRetention && isWithinRetentionWindow(row.timestamp, retentionDays, now)) {
        skippedRetentionCount += 1;
        continue;
      }
      eligibleIds.push(row.id);
    }

    let deletedCount = 0;
    if (eligibleIds.length > 0) {
      const deleted = await tx
        .delete(auditLogs)
        .where(inArray(auditLogs.id, eligibleIds))
        .returning({ id: auditLogs.id });
      deletedCount = deleted.length;
    }

    let protectedAuditEventId: number | null = null;
    if (deletedCount > 0) {
      const [trail] = await tx
        .insert(protectedAuditEvents)
        .values({
          actorUserId: params.actor.userId,
          actorEmail: params.actor.email,
          actorRole: params.actor.role,
          action: 'AUDIT_LOGS_BULK_DELETED',
          logCategory: 'audit_logs',
          scopeType: 'bulk',
          tenantId: params.tenantId ?? null,
          affectedCount: deletedCount,
          skippedProtectedCount,
          skippedRetentionCount,
          affectedIdsSample: eligibleIds.slice(0, 50),
          filtersJson: {
            requestedCount: uniqueIds.length,
            tenantId: params.tenantId ?? 'all',
            overrideRetention: params.overrideRetention,
          },
          reason: params.reason,
          clientIp: params.actor.clientIp ?? null,
          userAgent: params.actor.userAgent ?? null,
          metadata: { retentionDays },
        })
        .returning({ id: protectedAuditEvents.id });
      protectedAuditEventId = trail?.id ?? null;
    }

    return {
      deletedCount,
      skippedProtectedCount,
      skippedRetentionCount,
      retentionDays,
      protectedAuditEventId,
    };
  });
}

export async function clearAuditLogs(params: {
  actor: DeletionActorContext;
  reason: string;
  overrideRetention: boolean;
  tenantId?: number | null;
  globalOnly?: boolean;
  action?: string;
  resourceType?: string;
  beforeDate?: Date;
}): Promise<LogDeletionResult> {
  const retentionDays = await getConfiguredRetentionDays();
  const now = new Date();

  return db.transaction(async (tx) => {
    const conds: SQL[] = [];
    if (params.globalOnly) conds.push(isNull(auditLogs.tenantId));
    else if (typeof params.tenantId === 'number') conds.push(eq(auditLogs.tenantId, params.tenantId));
    if (params.action) conds.push(eq(auditLogs.action, params.action));
    if (params.resourceType) conds.push(eq(auditLogs.resourceType, params.resourceType));
    if (params.beforeDate) conds.push(lt(auditLogs.timestamp, params.beforeDate));

    const targets = await tx
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        resourceType: auditLogs.resourceType,
        timestamp: auditLogs.timestamp,
      })
      .from(auditLogs)
      .where(conds.length > 0 ? and(...conds) : undefined);

    const eligibleIds: number[] = [];
    let skippedProtectedCount = 0;
    let skippedRetentionCount = 0;

    for (const row of targets) {
      if (isProtectedAuditRecord({ action: row.action, resourceType: row.resourceType })) {
        skippedProtectedCount += 1;
        continue;
      }
      if (!params.overrideRetention && isWithinRetentionWindow(row.timestamp, retentionDays, now)) {
        skippedRetentionCount += 1;
        continue;
      }
      eligibleIds.push(row.id);
    }

    let deletedCount = 0;
    for (let i = 0; i < eligibleIds.length; i += 500) {
      const chunk = eligibleIds.slice(i, i + 500);
      const deleted = await tx
        .delete(auditLogs)
        .where(inArray(auditLogs.id, chunk))
        .returning({ id: auditLogs.id });
      deletedCount += deleted.length;
    }

    let protectedAuditEventId: number | null = null;
    if (deletedCount > 0) {
      const [trail] = await tx
        .insert(protectedAuditEvents)
        .values({
          actorUserId: params.actor.userId,
          actorEmail: params.actor.email,
          actorRole: params.actor.role,
          action: 'AUDIT_LOGS_CLEARED',
          logCategory: 'audit_logs',
          scopeType: 'all_scoped',
          tenantId: typeof params.tenantId === 'number' ? params.tenantId : null,
          affectedCount: deletedCount,
          skippedProtectedCount,
          skippedRetentionCount,
          affectedIdsSample: eligibleIds.slice(0, 50),
          filtersJson: {
            tenantId: params.globalOnly ? 'global' : (params.tenantId ?? 'all'),
            action: params.action ?? null,
            resourceType: params.resourceType ?? null,
            beforeDate: params.beforeDate?.toISOString() ?? null,
            overrideRetention: params.overrideRetention,
          },
          reason: params.reason,
          clientIp: params.actor.clientIp ?? null,
          userAgent: params.actor.userAgent ?? null,
          metadata: { retentionDays },
        })
        .returning({ id: protectedAuditEvents.id });
      protectedAuditEventId = trail?.id ?? null;
    }

    return {
      deletedCount,
      skippedProtectedCount,
      skippedRetentionCount,
      retentionDays,
      protectedAuditEventId,
    };
  });
}

export async function deleteSingleStructuredLog(params: {
  source: LogSource;
  id: number;
  actor: DeletionActorContext;
  reason: string;
  overrideRetention: boolean;
}): Promise<{ status: 'deleted'; result: LogDeletionResult } | { status: 'not_found' | 'retention_locked'; message: string; retentionDays?: number }> {
  const retentionDays = await getConfiguredRetentionDays();
  const now = new Date();

  return db.transaction(async (tx) => {
    const isApp = params.source === 'application_logs';
    const [target] = isApp
      ? await tx.select().from(applicationLogs).where(eq(applicationLogs.id, params.id)).limit(1)
      : await tx.select().from(executionLogs).where(eq(executionLogs.id, params.id)).limit(1);

    if (!target) {
      return { status: 'not_found' as const, message: `Log entry ${params.source}#${params.id} was not found.` };
    }
    if (!params.overrideRetention && isWithinRetentionWindow(target.timestamp, retentionDays, now)) {
      return {
        status: 'retention_locked' as const,
        retentionDays,
        message: `Log entry #${params.id} is inside the ${retentionDays}-day retention window. Confirm retention override with a reason to delete it.`,
      };
    }

    const deleted = isApp
      ? await tx.delete(applicationLogs).where(eq(applicationLogs.id, params.id)).returning({ id: applicationLogs.id })
      : await tx.delete(executionLogs).where(eq(executionLogs.id, params.id)).returning({ id: executionLogs.id });
    if (deleted.length === 0) {
      return { status: 'not_found' as const, message: `Log entry ${params.source}#${params.id} was not found.` };
    }

    const serviceName = isApp ? (target as typeof applicationLogs.$inferSelect).serviceName : 'etl-engine';
    const [trail] = await tx
      .insert(protectedAuditEvents)
      .values({
        actorUserId: params.actor.userId,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: isApp ? 'APPLICATION_LOG_DELETED' : 'EXECUTION_LOG_DELETED',
        logCategory: params.source,
        scopeType: 'single',
        tenantId: target.tenantId,
        serviceName,
        affectedCount: 1,
        skippedProtectedCount: 0,
        skippedRetentionCount: 0,
        affectedIdsSample: [target.id],
        filtersJson: {
          source: params.source,
          id: target.id,
          logLevel: target.logLevel,
          eventCode: target.eventCode,
          overrideRetention: params.overrideRetention,
        },
        reason: params.reason,
        clientIp: params.actor.clientIp ?? null,
        userAgent: params.actor.userAgent ?? null,
        metadata: {
          deletedTimestamp: target.timestamp.toISOString(),
          retentionDays,
        },
      })
      .returning({ id: protectedAuditEvents.id });

    return {
      status: 'deleted' as const,
      result: {
        deletedCount: 1,
        skippedProtectedCount: 0,
        skippedRetentionCount: 0,
        retentionDays,
        protectedAuditEventId: trail?.id ?? null,
      },
    };
  });
}

export async function deleteBulkStructuredLogs(params: {
  items: Array<{ source: LogSource; id: number }>;
  actor: DeletionActorContext;
  reason: string;
  overrideRetention: boolean;
  tenantId?: number;
}): Promise<LogDeletionResult> {
  const retentionDays = await getConfiguredRetentionDays();
  const now = new Date();
  const appIds = [...new Set(params.items.filter((i) => i.source === 'application_logs').map((i) => i.id))];
  const execIds = [...new Set(params.items.filter((i) => i.source === 'execution_logs').map((i) => i.id))];

  return db.transaction(async (tx) => {
    let deletedCount = 0;
    let skippedRetentionCount = 0;
    const deletedSample: number[] = [];
    const services = new Set<string>();

    if (appIds.length > 0) {
      const conds: SQL[] = [inArray(applicationLogs.id, appIds)];
      if (params.tenantId !== undefined) conds.push(eq(applicationLogs.tenantId, params.tenantId));
      const rows = await tx.select().from(applicationLogs).where(and(...conds));
      const eligible: number[] = [];
      for (const r of rows) {
        if (!params.overrideRetention && isWithinRetentionWindow(r.timestamp, retentionDays, now)) {
          skippedRetentionCount += 1;
          continue;
        }
        eligible.push(r.id);
        services.add(r.serviceName || 'control-plane');
      }
      if (eligible.length > 0) {
        const deleted = await tx.delete(applicationLogs).where(inArray(applicationLogs.id, eligible)).returning({ id: applicationLogs.id });
        deletedCount += deleted.length;
        deletedSample.push(...deleted.map((d) => d.id));
      }
    }

    if (execIds.length > 0) {
      const conds: SQL[] = [inArray(executionLogs.id, execIds)];
      if (params.tenantId !== undefined) conds.push(eq(executionLogs.tenantId, params.tenantId));
      const rows = await tx.select().from(executionLogs).where(and(...conds));
      const eligible: number[] = [];
      for (const r of rows) {
        if (!params.overrideRetention && isWithinRetentionWindow(r.timestamp, retentionDays, now)) {
          skippedRetentionCount += 1;
          continue;
        }
        eligible.push(r.id);
        services.add('etl-engine');
      }
      if (eligible.length > 0) {
        const deleted = await tx.delete(executionLogs).where(inArray(executionLogs.id, eligible)).returning({ id: executionLogs.id });
        deletedCount += deleted.length;
        deletedSample.push(...deleted.map((d) => d.id));
      }
    }

    const logCategory: ProtectedAuditEventDTO['logCategory'] =
      appIds.length > 0 && execIds.length > 0
        ? 'mixed_logs'
        : appIds.length > 0
          ? 'application_logs'
          : 'execution_logs';

    let protectedAuditEventId: number | null = null;
    if (deletedCount > 0) {
      const [trail] = await tx
        .insert(protectedAuditEvents)
        .values({
          actorUserId: params.actor.userId,
          actorEmail: params.actor.email,
          actorRole: params.actor.role,
          action: 'LOGS_BULK_DELETED',
          logCategory,
          scopeType: 'bulk',
          tenantId: params.tenantId ?? null,
          serviceName: services.size === 1 ? [...services][0] : null,
          affectedCount: deletedCount,
          skippedProtectedCount: 0,
          skippedRetentionCount,
          affectedIdsSample: deletedSample.slice(0, 50),
          filtersJson: {
            requestedApplicationIds: appIds.length,
            requestedExecutionIds: execIds.length,
            tenantId: params.tenantId ?? 'all',
            overrideRetention: params.overrideRetention,
          },
          reason: params.reason,
          clientIp: params.actor.clientIp ?? null,
          userAgent: params.actor.userAgent ?? null,
          metadata: { retentionDays, services: [...services] },
        })
        .returning({ id: protectedAuditEvents.id });
      protectedAuditEventId = trail?.id ?? null;
    }

    return {
      deletedCount,
      skippedProtectedCount: 0,
      skippedRetentionCount,
      retentionDays,
      protectedAuditEventId,
    };
  });
}

export async function clearStructuredLogs(params: {
  source: LogSource | 'all';
  actor: DeletionActorContext;
  reason: string;
  overrideRetention: boolean;
  tenantId?: number | null;
  globalOnly?: boolean;
  serviceName?: string;
  level?: string;
  beforeDate?: Date;
}): Promise<LogDeletionResult> {
  const retentionDays = await getConfiguredRetentionDays();
  const cutoff = computeRetentionCutoff(retentionDays);
  const effectiveBefore = !params.overrideRetention
    ? params.beforeDate && params.beforeDate.getTime() < cutoff.getTime()
      ? params.beforeDate
      : cutoff
    : params.beforeDate;

  return db.transaction(async (tx) => {
    let deletedCount = 0;
    let skippedRetentionCount = 0;
    const deletedSample: number[] = [];

    const deleteApp = params.source === 'all' || params.source === 'application_logs';
    const deleteExec =
      (params.source === 'all' || params.source === 'execution_logs') &&
      (!params.serviceName || params.serviceName === 'etl-engine');

    if (deleteApp) {
      const baseConds: SQL[] = [];
      if (params.globalOnly) baseConds.push(isNull(applicationLogs.tenantId));
      else if (typeof params.tenantId === 'number') baseConds.push(eq(applicationLogs.tenantId, params.tenantId));
      if (params.serviceName) baseConds.push(eq(applicationLogs.serviceName, params.serviceName));
      if (params.level) baseConds.push(eq(applicationLogs.logLevel, params.level));
      if (params.beforeDate) baseConds.push(lt(applicationLogs.timestamp, params.beforeDate));

      const allMatching = await tx
        .select({ id: applicationLogs.id, timestamp: applicationLogs.timestamp })
        .from(applicationLogs)
        .where(baseConds.length > 0 ? and(...baseConds) : undefined);

      const eligible = allMatching
        .filter((r) => !effectiveBefore || r.timestamp.getTime() < effectiveBefore.getTime())
        .map((r) => r.id);
      skippedRetentionCount += allMatching.length - eligible.length;

      for (let i = 0; i < eligible.length; i += 500) {
        const deleted = await tx
          .delete(applicationLogs)
          .where(inArray(applicationLogs.id, eligible.slice(i, i + 500)))
          .returning({ id: applicationLogs.id });
        deletedCount += deleted.length;
        if (deletedSample.length < 50) deletedSample.push(...deleted.map((d) => d.id));
      }
    }

    if (deleteExec) {
      const baseConds: SQL[] = [];
      if (params.globalOnly) baseConds.push(isNull(executionLogs.tenantId));
      else if (typeof params.tenantId === 'number') baseConds.push(eq(executionLogs.tenantId, params.tenantId));
      if (params.level) baseConds.push(eq(executionLogs.logLevel, params.level));
      if (params.beforeDate) baseConds.push(lt(executionLogs.timestamp, params.beforeDate));

      const allMatching = await tx
        .select({ id: executionLogs.id, timestamp: executionLogs.timestamp })
        .from(executionLogs)
        .where(baseConds.length > 0 ? and(...baseConds) : undefined);

      const eligible = allMatching
        .filter((r) => !effectiveBefore || r.timestamp.getTime() < effectiveBefore.getTime())
        .map((r) => r.id);
      skippedRetentionCount += allMatching.length - eligible.length;

      for (let i = 0; i < eligible.length; i += 500) {
        const deleted = await tx
          .delete(executionLogs)
          .where(inArray(executionLogs.id, eligible.slice(i, i + 500)))
          .returning({ id: executionLogs.id });
        deletedCount += deleted.length;
        if (deletedSample.length < 50) deletedSample.push(...deleted.map((d) => d.id));
      }
    }

    const logCategory: ProtectedAuditEventDTO['logCategory'] =
      params.source === 'all' ? 'mixed_logs' : params.source;

    let protectedAuditEventId: number | null = null;
    if (deletedCount > 0) {
      const [trail] = await tx
        .insert(protectedAuditEvents)
        .values({
          actorUserId: params.actor.userId,
          actorEmail: params.actor.email,
          actorRole: params.actor.role,
          action: 'LOGS_CLEARED',
          logCategory,
          scopeType: 'all_scoped',
          tenantId: typeof params.tenantId === 'number' ? params.tenantId : null,
          serviceName: params.serviceName ?? null,
          affectedCount: deletedCount,
          skippedProtectedCount: 0,
          skippedRetentionCount,
          affectedIdsSample: deletedSample.slice(0, 50),
          filtersJson: {
            source: params.source,
            tenantId: params.globalOnly ? 'global' : (params.tenantId ?? 'all'),
            serviceName: params.serviceName ?? null,
            level: params.level ?? null,
            beforeDate: params.beforeDate?.toISOString() ?? null,
            overrideRetention: params.overrideRetention,
          },
          reason: params.reason,
          clientIp: params.actor.clientIp ?? null,
          userAgent: params.actor.userAgent ?? null,
          metadata: { retentionDays },
        })
        .returning({ id: protectedAuditEvents.id });
      protectedAuditEventId = trail?.id ?? null;
    }

    return {
      deletedCount,
      skippedProtectedCount: 0,
      skippedRetentionCount,
      retentionDays,
      protectedAuditEventId,
    };
  });
}
