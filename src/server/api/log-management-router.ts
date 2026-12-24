import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AuthRequest } from '../../middleware/auth.ts';
import { authorize, type AuthorizedActor } from '../middleware/access.ts';
import { canAccessTenant } from '../middleware/tenant-scope.ts';
import {
  MAX_BULK_DELETE_IDS,
  parseBeforeDate,
  validateDeletionReason,
  type LogSource,
} from '../domain/log-management.ts';
import {
  clearAuditLogs,
  clearStructuredLogs,
  deleteBulkAuditLogs,
  deleteBulkStructuredLogs,
  deleteSingleAuditLog,
  deleteSingleStructuredLog,
  listAuditLogsWithStats,
  listProtectedAuditEvents,
  listStructuredLogsWithStats,
  type DeletionActorContext,
} from '../repositories/log-management-repo.ts';

export const logManagementRouter = Router();

const LOG_SOURCE_ENUM = z.enum(['application_logs', 'execution_logs']);
const LOG_LEVEL_ENUM = z.enum(['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']);

function sendErr(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

function parseOptionalTenantId(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return n > 0 ? n : undefined;
  }
  return undefined;
}

function parsePositiveInt(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function actorContext(req: AuthRequest, actor: AuthorizedActor): DeletionActorContext {
  const forwarded = req.headers['x-forwarded-for'];
  const clientIp =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim().slice(0, 64) || null
      : (req.ip?.slice(0, 64) ?? null);
  const uaHeader = req.headers['user-agent'];
  const userAgent = typeof uaHeader === 'string' ? uaHeader.slice(0, 240) : null;
  return {
    userId: actor.user.id,
    email: actor.user.email || actor.user.username,
    role: actor.role,
    clientIp,
    userAgent,
  };
}

function parseDeleteMeta(req: AuthRequest): { ok: true; reason: string; overrideRetention: boolean } | { ok: false; error: string } {
  const rawReason = req.body?.reason ?? req.query?.reason;
  const validated = validateDeletionReason(rawReason);
  if (!validated.ok) return validated;
  const rawOverride = req.body?.overrideRetention ?? req.query?.overrideRetention;
  const overrideRetention = rawOverride === true || rawOverride === 'true';
  return { ok: true, reason: validated.reason, overrideRetention };
}

/* -------------------------------------------------------------------------- */
/* Protected Deletion Audit Trail (Read-Only, Append-Only)                    */
/* -------------------------------------------------------------------------- */

logManagementRouter.get('/protected-audit', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalTenantId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }
    const events = await listProtectedAuditEvents(tenantId, actor.tenantScope);
    res.json({ events });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load protected audit trail.');
  }
});

/* -------------------------------------------------------------------------- */
/* Security & Audit Logs (audit_logs)                                         */
/* -------------------------------------------------------------------------- */

logManagementRouter.get('/audit', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalTenantId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }
    const { events, stats } = await listAuditLogsWithStats(tenantId, actor.tenantScope);
    res.json({ events, stats });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load audit history.');
  }
});

logManagementRouter.delete('/audit/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:delete');
    if (!actor) return;
    if (actor.tenantScope.mode !== 'all') {
      sendErr(res, 403, 'Only authorized platform administrators can delete audit logs.');
      return;
    }
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendErr(res, 400, 'Invalid audit log ID.');
      return;
    }
    const meta = parseDeleteMeta(req);
    if (!meta.ok) {
      sendErr(res, 400, meta.error);
      return;
    }
    const outcome = await deleteSingleAuditLog({
      id,
      actor: actorContext(req, actor),
      reason: meta.reason,
      overrideRetention: meta.overrideRetention,
    });
    if (outcome.status !== 'deleted') {
      const code = outcome.status === 'not_found' ? 404 : outcome.status === 'protected' ? 403 : 409;
      sendErr(res, code, outcome.message);
      return;
    }
    res.json({ ok: true, ...outcome.result });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to delete audit log.');
  }
});

logManagementRouter.post('/audit/delete-bulk', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:delete');
    if (!actor) return;
    if (actor.tenantScope.mode !== 'all') {
      sendErr(res, 403, 'Only authorized platform administrators can delete audit logs.');
      return;
    }
    const schema = z.object({
      ids: z.array(z.number().int().positive()).min(1).max(MAX_BULK_DELETE_IDS),
      reason: z.string(),
      overrideRetention: z.boolean().optional().default(false),
      tenantId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, `Provide 1 to ${MAX_BULK_DELETE_IDS} valid audit log IDs and a deletion reason.`);
      return;
    }
    const reasonCheck = validateDeletionReason(parsed.data.reason);
    if (!reasonCheck.ok) {
      sendErr(res, 400, reasonCheck.error);
      return;
    }
    const result = await deleteBulkAuditLogs({
      ids: parsed.data.ids,
      actor: actorContext(req, actor),
      reason: reasonCheck.reason,
      overrideRetention: parsed.data.overrideRetention,
      tenantId: parsed.data.tenantId,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to bulk-delete audit logs.');
  }
});

logManagementRouter.post('/audit/delete-all', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:delete');
    if (!actor) return;
    if (actor.tenantScope.mode !== 'all') {
      sendErr(res, 403, 'Only authorized platform administrators can clear audit logs.');
      return;
    }
    const schema = z.object({
      confirm: z.literal('DELETE'),
      reason: z.string(),
      overrideRetention: z.boolean().optional().default(false),
      tenantId: z.number().int().positive().nullable().optional(),
      globalOnly: z.boolean().optional().default(false),
      action: z.string().trim().max(120).optional(),
      resourceType: z.string().trim().max(80).optional(),
      beforeDate: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, 'Confirmation token "DELETE" and valid scope parameters are required.');
      return;
    }
    const reasonCheck = validateDeletionReason(parsed.data.reason);
    if (!reasonCheck.ok) {
      sendErr(res, 400, reasonCheck.error);
      return;
    }
    const beforeDate = parseBeforeDate(parsed.data.beforeDate);
    if (parsed.data.beforeDate && !beforeDate) {
      sendErr(res, 400, 'Invalid beforeDate filter.');
      return;
    }
    const result = await clearAuditLogs({
      actor: actorContext(req, actor),
      reason: reasonCheck.reason,
      overrideRetention: parsed.data.overrideRetention,
      tenantId: parsed.data.tenantId,
      globalOnly: parsed.data.globalOnly,
      action: parsed.data.action || undefined,
      resourceType: parsed.data.resourceType || undefined,
      beforeDate,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to clear audit logs.');
  }
});

/* -------------------------------------------------------------------------- */
/* Structured Application & Execution Logs (Infrastructure / Observability)   */
/* -------------------------------------------------------------------------- */

logManagementRouter.get('/logs', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'logs:read');
    if (!actor) return;
    const tenantId = parseOptionalTenantId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }
    const levelRaw = typeof req.query.level === 'string' && req.query.level !== 'ALL' ? req.query.level : undefined;
    const levelCheck = levelRaw ? LOG_LEVEL_ENUM.safeParse(levelRaw) : null;
    const sourceRaw = typeof req.query.source === 'string' && req.query.source !== 'all' ? req.query.source : undefined;
    const sourceCheck = sourceRaw ? LOG_SOURCE_ENUM.safeParse(sourceRaw) : null;
    const serviceName =
      typeof req.query.serviceName === 'string' && req.query.serviceName.trim() && req.query.serviceName !== 'all'
        ? req.query.serviceName.trim().slice(0, 100)
        : undefined;

    const { logs, stats } = await listStructuredLogsWithStats({
      level: levelCheck?.success ? levelCheck.data : undefined,
      source: sourceCheck?.success ? sourceCheck.data : undefined,
      serviceName,
      tenantId,
      scope: actor.tenantScope,
    });
    res.json({ logs, stats });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load logs.');
  }
});

logManagementRouter.delete('/logs/:source/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'logs:delete');
    if (!actor) return;
    if (actor.tenantScope.mode !== 'all') {
      sendErr(res, 403, 'Only authorized platform administrators can delete structured logs.');
      return;
    }
    const sourceCheck = LOG_SOURCE_ENUM.safeParse(req.params.source);
    if (!sourceCheck.success) {
      sendErr(res, 400, 'Invalid log source. Expected application_logs or execution_logs.');
      return;
    }
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      sendErr(res, 400, 'Invalid log ID.');
      return;
    }
    const meta = parseDeleteMeta(req);
    if (!meta.ok) {
      sendErr(res, 400, meta.error);
      return;
    }
    const outcome = await deleteSingleStructuredLog({
      source: sourceCheck.data as LogSource,
      id,
      actor: actorContext(req, actor),
      reason: meta.reason,
      overrideRetention: meta.overrideRetention,
    });
    if (outcome.status !== 'deleted') {
      const code = outcome.status === 'not_found' ? 404 : 409;
      sendErr(res, code, outcome.message);
      return;
    }
    res.json({ ok: true, ...outcome.result });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to delete log entry.');
  }
});

logManagementRouter.post('/logs/delete-bulk', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'logs:delete');
    if (!actor) return;
    if (actor.tenantScope.mode !== 'all') {
      sendErr(res, 403, 'Only authorized platform administrators can delete structured logs.');
      return;
    }
    const schema = z.object({
      items: z
        .array(
          z.object({
            source: LOG_SOURCE_ENUM,
            id: z.number().int().positive(),
          }),
        )
        .min(1)
        .max(MAX_BULK_DELETE_IDS),
      reason: z.string(),
      overrideRetention: z.boolean().optional().default(false),
      tenantId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, `Provide 1 to ${MAX_BULK_DELETE_IDS} valid log items and a deletion reason.`);
      return;
    }
    const reasonCheck = validateDeletionReason(parsed.data.reason);
    if (!reasonCheck.ok) {
      sendErr(res, 400, reasonCheck.error);
      return;
    }
    const result = await deleteBulkStructuredLogs({
      items: parsed.data.items,
      actor: actorContext(req, actor),
      reason: reasonCheck.reason,
      overrideRetention: parsed.data.overrideRetention,
      tenantId: parsed.data.tenantId,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to bulk-delete structured logs.');
  }
});

logManagementRouter.post('/logs/delete-all', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'logs:delete');
    if (!actor) return;
    if (actor.tenantScope.mode !== 'all') {
      sendErr(res, 403, 'Only authorized platform administrators can clear structured logs.');
      return;
    }
    const schema = z.object({
      confirm: z.literal('DELETE'),
      source: z.enum(['all', 'application_logs', 'execution_logs']).default('all'),
      serviceName: z.string().trim().max(100).optional(),
      level: LOG_LEVEL_ENUM.optional(),
      tenantId: z.number().int().positive().nullable().optional(),
      globalOnly: z.boolean().optional().default(false),
      beforeDate: z.string().optional(),
      overrideRetention: z.boolean().optional().default(false),
      reason: z.string(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, 'Confirmation token "DELETE" and valid scope parameters are required.');
      return;
    }
    const reasonCheck = validateDeletionReason(parsed.data.reason);
    if (!reasonCheck.ok) {
      sendErr(res, 400, reasonCheck.error);
      return;
    }
    const beforeDate = parseBeforeDate(parsed.data.beforeDate);
    if (parsed.data.beforeDate && !beforeDate) {
      sendErr(res, 400, 'Invalid beforeDate filter.');
      return;
    }
    const result = await clearStructuredLogs({
      source: parsed.data.source,
      actor: actorContext(req, actor),
      reason: reasonCheck.reason,
      overrideRetention: parsed.data.overrideRetention,
      tenantId: parsed.data.tenantId,
      globalOnly: parsed.data.globalOnly,
      serviceName: parsed.data.serviceName || undefined,
      level: parsed.data.level,
      beforeDate,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to clear structured logs.');
  }
});
