import { Router, type Response } from 'express';
import { z } from 'zod';
import { type AuthRequest } from '../../middleware/auth.ts';
import { resolveTenantScopeForUser } from '../middleware/tenant-scope.ts';
import {
  ALLOWED_ENTITY_TYPES,
  ALLOWED_TAG_COLORS,
  assignTagToEntity,
  createTag,
  deleteTag,
  getEntityTagsMap,
  listTags,
  unassignTagFromEntity,
  updateTag,
} from '../repositories/tags-repo.ts';
import {
  upsertUserFromToken,
  listAuditLogs,
  listConnections,
  listExecutions,
  listPipelines,
} from '../repositories/platform-repo.ts';
import { listRuntimeNotifications } from '../repositories/enterprise-repo.ts';
import type {
  NotificationFeedItemDTO,
  TagEntityType,
  UserRole,
} from '../../shared/types/platform.ts';

export const tagsAndNotificationsRouter = Router();

const createTagSchema = z.object({
  name: z.string().trim().min(1, 'Tag name is required.').max(48),
  color: z.string().trim().default('violet').refine((c) => ALLOWED_TAG_COLORS.has(c), 'Invalid tag color.'),
  description: z.string().trim().max(240).optional().nullable(),
  tenantId: z.number().int().positive().optional().nullable(),
});

const updateTagSchema = z.object({
  name: z.string().trim().min(1).max(48).optional(),
  color: z.string().trim().refine((c) => ALLOWED_TAG_COLORS.has(c), 'Invalid tag color.').optional(),
  description: z.string().trim().max(240).optional().nullable(),
});

const assignTagSchema = z.object({
  tagId: z.number().int().positive(),
  entityType: z.enum(ALLOWED_ENTITY_TYPES as [TagEntityType, ...TagEntityType[]]),
  entityId: z.number().int().positive(),
  tenantId: z.number().int().positive().optional().nullable(),
});

function sendErr(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

tagsAndNotificationsRouter.get('/tags', async (req: AuthRequest, res) => {
  try {
    const rawTenant = typeof req.query.tenantId === 'string' ? Number(req.query.tenantId) : undefined;
    const tenantId = rawTenant && Number.isInteger(rawTenant) && rawTenant > 0 ? rawTenant : null;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const items = await listTags({ tenantId, search });
    res.json({ tags: items });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load tags.');
  }
});

tagsAndNotificationsRouter.post('/tags', async (req: AuthRequest, res) => {
  try {
    const parsed = createTagSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid tag payload.');
      return;
    }
    const created = await createTag({
      tenantId: parsed.data.tenantId ?? null,
      name: parsed.data.name,
      color: parsed.data.color,
      description: parsed.data.description ?? null,
      createdBy: req.user?.email ?? req.user?.username ?? null,
    });
    res.status(201).json({ tag: created });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to create tag.');
  }
});

tagsAndNotificationsRouter.patch('/tags/:id', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      sendErr(res, 400, 'Invalid tag id.');
      return;
    }
    const parsed = updateTagSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid tag update.');
      return;
    }
    const updated = await updateTag(id, parsed.data);
    if (!updated) {
      sendErr(res, 404, 'Tag not found.');
      return;
    }
    res.json({ tag: updated });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to update tag.');
  }
});

tagsAndNotificationsRouter.delete('/tags/:id', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      sendErr(res, 400, 'Invalid tag id.');
      return;
    }
    const removed = await deleteTag(id);
    if (!removed) {
      sendErr(res, 404, 'Tag not found.');
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to delete tag.');
  }
});

tagsAndNotificationsRouter.get('/tags/assignments', async (req: AuthRequest, res) => {
  try {
    const entityType = String(req.query.entityType ?? '').trim() as TagEntityType;
    if (!ALLOWED_ENTITY_TYPES.includes(entityType)) {
      sendErr(res, 400, `entityType must be one of: ${ALLOWED_ENTITY_TYPES.join(', ')}`);
      return;
    }
    const idsParam = typeof req.query.entityIds === 'string' ? req.query.entityIds : '';
    const entityIds = idsParam
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    const map = await getEntityTagsMap(entityType, entityIds.length > 0 ? entityIds : undefined);
    res.json({ entityType, assignments: map });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to fetch tag assignments.');
  }
});

tagsAndNotificationsRouter.post('/tags/assignments', async (req: AuthRequest, res) => {
  try {
    const parsed = assignTagSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid tag assignment.');
      return;
    }
    const ok = await assignTagToEntity({
      tagId: parsed.data.tagId,
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
      tenantId: parsed.data.tenantId ?? null,
      createdBy: req.user?.email ?? req.user?.username ?? null,
    });
    if (!ok) {
      sendErr(res, 404, 'Tag not found.');
      return;
    }
    res.status(201).json({ assigned: true });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to assign tag.');
  }
});

tagsAndNotificationsRouter.delete('/tags/assignments', async (req: AuthRequest, res) => {
  try {
    const tagId = Number(req.query.tagId ?? req.body?.tagId);
    const entityType = String(req.query.entityType ?? req.body?.entityType ?? '') as TagEntityType;
    const entityId = Number(req.query.entityId ?? req.body?.entityId);
    if (
      !Number.isInteger(tagId) ||
      tagId <= 0 ||
      !Number.isInteger(entityId) ||
      entityId <= 0 ||
      !ALLOWED_ENTITY_TYPES.includes(entityType)
    ) {
      sendErr(res, 400, 'tagId, entityType, and entityId are required.');
      return;
    }
    await unassignTagFromEntity({ tagId, entityType, entityId });
    res.json({ removed: true });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to remove tag.');
  }
});

/* -------------------------------------------------------------------------- */
/* Unified Categorized Notifications Feed                                     */
/* -------------------------------------------------------------------------- */

const readStateByUser = new Map<string, Set<string>>();

function getReadSet(userKey: string): Set<string> {
  let set = readStateByUser.get(userKey);
  if (!set) {
    set = new Set<string>();
    readStateByUser.set(userKey, set);
  }
  return set;
}

tagsAndNotificationsRouter.get('/notifications/feed', async (req: AuthRequest, res) => {
  try {
    const userKey = req.user?.email || req.user?.username || 'anonymous';
    const readSet = getReadSet(userKey);
    const rawTenant = typeof req.query.tenantId === 'string' ? Number(req.query.tenantId) : undefined;
    const tenantFilter = rawTenant && Number.isInteger(rawTenant) && rawTenant > 0 ? rawTenant : undefined;

    let scope;
    if (req.user) {
      const dbUser = await upsertUserFromToken({
        uid: req.user.uid,
        username: req.user.username,
        email: req.user.email,
        displayName: req.user.name || req.user.username,
      }).catch(() => null);
      if (dbUser) {
        scope = await resolveTenantScopeForUser(dbUser.id, dbUser.role as UserRole).catch(() => undefined);
      }
    }

    const [executions, connections, pipelines, runtimeAlerts, audits] = await Promise.all([
      listExecutions(tenantFilter, scope).catch(() => []),
      listConnections(tenantFilter, scope).catch(() => []),
      listPipelines(tenantFilter, scope).catch(() => []),
      listRuntimeNotifications().catch(() => []),
      listAuditLogs(tenantFilter, scope).catch(() => []),
    ]);

    const feed: NotificationFeedItemDTO[] = [];

    for (const ex of executions.slice(0, 20)) {
      if (ex.status === 'failed' || ex.status === 'timed_out') {
        const id = `exec-fail-${ex.id}`;
        feed.push({
          id,
          category: 'execution_failure',
          severity: ex.status === 'timed_out' ? 'warning' : 'error',
          title: `Execution ${ex.executionCode} ${ex.status === 'timed_out' ? 'timed out' : 'failed'}`,
          message: ex.errorMessage || `Pipeline ${ex.pipelineName ?? ex.pipelineId} stopped at stage ${ex.currentStage}.`,
          resourceType: 'execution',
          resourceId: ex.id,
          route: 'executions',
          timestamp: ex.finishedAt || ex.startedAt,
          read: readSet.has(id),
        });
      }
    }

    for (const conn of connections) {
      if (conn.status === 'error' || conn.status === 'warning') {
        const id = `conn-issue-${conn.id}-${conn.status}`;
        feed.push({
          id,
          category: 'connection_issue',
          severity: conn.status === 'error' ? 'error' : 'warning',
          title: `${conn.name} (${conn.type}) ${conn.status === 'error' ? 'unreachable' : 'degraded'}`,
          message: conn.lastTestMessage || `Connection health check reported ${conn.status}.`,
          resourceType: 'connection',
          resourceId: conn.id,
          route: 'connections',
          timestamp: conn.lastTestedAt || conn.updatedAt,
          read: readSet.has(id),
        });
      }
    }

    for (const p of pipelines.slice(0, 12)) {
      if (p.scheduleCron && p.status === 'scheduled') {
        const id = `sched-${p.id}-${p.scheduleCron}`;
        feed.push({
          id,
          category: 'schedule',
          severity: 'info',
          title: `Schedule active: ${p.name}`,
          message: `Cron ${p.scheduleCron} is configured in ${p.environment}.`,
          resourceType: 'schedule',
          resourceId: p.id,
          route: 'schedules',
          timestamp: p.updatedAt,
          read: readSet.has(id),
        });
      }
    }

    for (const al of runtimeAlerts.slice(0, 15)) {
      const id = `sys-${al.id}`;
      feed.push({
        id,
        category: 'system_alert',
        severity: al.isSecurityUpdate ? 'warning' : 'info',
        title: `${al.packageName} ${al.latestVersion} available`,
        message: al.releaseNotes || `Component ${al.componentId} has an update ready (${al.installedVersion ?? 'unknown'} → ${al.latestVersion}).`,
        resourceType: 'runtime_update',
        resourceId: al.id,
        route: 'runtime',
        timestamp: al.createdAt || new Date().toISOString(),
        read: al.status === 'resolved' || al.status === 'dismissed' || readSet.has(id),
      });
    }

    for (const au of audits.slice(0, 12)) {
      if (/PIPELINE_/.test(au.action)) {
        const id = `pipe-evt-${au.id}`;
        feed.push({
          id,
          category: 'pipeline_event',
          severity: 'info',
          title: au.action.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()),
          message: au.summary,
          resourceType: 'pipeline',
          resourceId: au.resourceId,
          route: 'pipelines',
          timestamp: au.timestamp,
          read: readSet.has(id),
        });
      }
    }

    feed.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    const trimmed = feed.slice(0, 40);
    const unreadCount = trimmed.filter((i) => !i.read).length;
    res.json({ items: trimmed, unreadCount });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load notifications feed.');
  }
});

tagsAndNotificationsRouter.patch('/notifications/feed/:id/read', (req: AuthRequest, res) => {
  const userKey = req.user?.email || req.user?.username || 'anonymous';
  const id = String(req.params.id ?? '').trim();
  if (id) getReadSet(userKey).add(id);
  res.json({ ok: true, id });
});

tagsAndNotificationsRouter.post('/notifications/feed/mark-all-read', async (req: AuthRequest, res) => {
  const userKey = req.user?.email || req.user?.username || 'anonymous';
  const set = getReadSet(userKey);
  const bodyIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  for (const id of bodyIds) {
    if (typeof id === 'string') set.add(id);
  }
  const [executions, connections, pipelines, runtimeAlerts, audits] = await Promise.all([
    listExecutions().catch(() => []),
    listConnections().catch(() => []),
    listPipelines().catch(() => []),
    listRuntimeNotifications().catch(() => []),
    listAuditLogs().catch(() => []),
  ]);
  for (const ex of executions.slice(0, 20)) set.add(`exec-fail-${ex.id}`);
  for (const conn of connections) set.add(`conn-issue-${conn.id}-${conn.status}`);
  for (const p of pipelines.slice(0, 12)) set.add(`sched-${p.id}-${p.scheduleCron}`);
  for (const al of runtimeAlerts.slice(0, 15)) set.add(`sys-${al.id}`);
  for (const au of audits.slice(0, 12)) set.add(`pipe-evt-${au.id}`);
  res.json({ ok: true });
});
