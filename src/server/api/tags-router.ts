import { Router, type Response } from 'express';
import { z } from 'zod';
import { type AuthRequest } from '../../middleware/auth.ts';
import { authorize } from '../middleware/access.ts';
import { canAccessTenant, type TenantScopeFilter } from '../middleware/tenant-scope.ts';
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
  listAuditLogs,
  listConnections,
  listExecutions,
  listPipelines,
} from '../repositories/platform-repo.ts';
import { listRuntimeNotifications } from '../repositories/enterprise-repo.ts';
import {
  loadNotificationReadSet,
  persistNotificationReadSet,
  sanitizeNotificationId,
} from '../infrastructure/notification-read-store.ts';
import { runtimeComponentDisplayName } from '../../shared/lib/runtime-display.ts';
import { inspectLocalPythonRuntime } from '../infrastructure/runtime-inspector.ts';
import { RUNTIME_PACKAGES } from '../domain/component-registry.ts';
import type {
  NotificationFeedItemDTO,
  TagEntityType,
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

function tagVisible(scope: TenantScopeFilter, tenantId: number | null | undefined) {
  return tenantId == null || canAccessTenant(scope, tenantId);
}

tagsAndNotificationsRouter.get('/tags', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'workspace:read');
    if (!actor) return;
    const rawTenant = typeof req.query.tenantId === 'string' ? Number(req.query.tenantId) : undefined;
    const tenantId = rawTenant && Number.isInteger(rawTenant) && rawTenant > 0 ? rawTenant : null;
    if (tenantId && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const items = (await listTags({ tenantId, search })).filter((tag) => tagVisible(actor.tenantScope, tag.tenantId));
    res.json({ tags: items });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load tags.');
  }
});

tagsAndNotificationsRouter.post('/tags', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'tags:write');
    if (!actor) return;
    const parsed = createTagSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid tag payload.');
      return;
    }
    const tenantId = parsed.data.tenantId ?? null;
    if (tenantId == null && actor.tenantScope.mode !== 'all') {
      sendErr(res, 403, 'Only a platform administrator can create a shared tag.');
      return;
    }
    if (tenantId != null && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }
    const created = await createTag({
      tenantId,
      name: parsed.data.name,
      color: parsed.data.color,
      description: parsed.data.description ?? null,
      createdBy: actor.user.email || actor.user.username,
    });
    res.status(201).json({ tag: created });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to create tag.');
  }
});

tagsAndNotificationsRouter.patch('/tags/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'tags:write');
    if (!actor) return;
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
    const existing = (await listTags({})).find((tag) => tag.id === id);
    if (!existing || !tagVisible(actor.tenantScope, existing.tenantId) || (existing.tenantId == null && actor.tenantScope.mode !== 'all')) {
      sendErr(res, 404, 'Tag not found.');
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
    const actor = await authorize(req, res, 'tags:write');
    if (!actor) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      sendErr(res, 400, 'Invalid tag id.');
      return;
    }
    const existing = (await listTags({})).find((tag) => tag.id === id);
    if (!existing || !tagVisible(actor.tenantScope, existing.tenantId) || (existing.tenantId == null && actor.tenantScope.mode !== 'all')) {
      sendErr(res, 404, 'Tag not found.');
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
    const actor = await authorize(req, res, 'workspace:read');
    if (!actor) return;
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
    const actor = await authorize(req, res, 'tags:write');
    if (!actor) return;
    const parsed = assignTagSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid tag assignment.');
      return;
    }
    if (parsed.data.tenantId != null && !canAccessTenant(actor.tenantScope, parsed.data.tenantId)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }
    const tag = (await listTags({})).find((item) => item.id === parsed.data.tagId);
    if (!tag || !tagVisible(actor.tenantScope, tag.tenantId)) {
      sendErr(res, 404, 'Tag not found.');
      return;
    }
    const ok = await assignTagToEntity({
      tagId: parsed.data.tagId,
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
      tenantId: parsed.data.tenantId ?? null,
      createdBy: actor.user.email || actor.user.username,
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
    const actor = await authorize(req, res, 'tags:write');
    if (!actor) return;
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
    const tag = (await listTags({})).find((item) => item.id === tagId);
    if (!tag || !tagVisible(actor.tenantScope, tag.tenantId)) {
      sendErr(res, 404, 'Tag not found.');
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

async function buildNotificationFeed(
  actor: NonNullable<Awaited<ReturnType<typeof authorize>>>,
  tenantFilter: number | undefined,
  readSet: Set<string>,
): Promise<NotificationFeedItemDTO[]> {
  const executionScope = actor.scopeFor('execution:read');
  const connectionScope = actor.scopeFor('connection:read');
  const pipelineScope = actor.scopeFor('pipeline:read');
  const auditScope = actor.scopeFor('pipeline:read');
  const runtimeScope = actor.scopeFor('runtime:read');
  const [executions, connections, pipelines, runtimeAlerts, audits, inspection] = await Promise.all([
    executionScope ? listExecutions(tenantFilter, executionScope).catch(() => []) : Promise.resolve([]),
    connectionScope ? listConnections(tenantFilter, connectionScope).catch(() => []) : Promise.resolve([]),
    pipelineScope ? listPipelines(tenantFilter, pipelineScope).catch(() => []) : Promise.resolve([]),
    runtimeScope ? listRuntimeNotifications().catch(() => []) : Promise.resolve([]),
    auditScope ? listAuditLogs(tenantFilter, auditScope).catch(() => []) : Promise.resolve([]),
    runtimeScope ? inspectLocalPythonRuntime(false).catch(() => null) : Promise.resolve(null),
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
    const displayName = runtimeComponentDisplayName(al.componentId || al.packageName);
    const pkg = RUNTIME_PACKAGES.find((item) => item.id === al.componentId);
    const liveInstalled = pkg && inspection ? inspection.packages[pkg.pypiPackage] ?? null : null;
    const installed = liveInstalled ?? al.installedVersion ?? 'not installed';
    const id = `sys-${al.id}-${al.latestVersion}`;
    feed.push({
      id,
      category: 'system_alert',
      severity: al.isSecurityUpdate ? 'warning' : 'info',
      title: installed === al.latestVersion ? `${displayName} ${installed}` : `${displayName} ${installed} → ${al.latestVersion}`,
      message:
        installed === al.latestVersion
          ? `${displayName} is up to date at ${installed}.`
          : `${displayName} has an update ready (${installed} → ${al.latestVersion}).`,
      resourceType: 'runtime_update',
      resourceId: al.id,
      route: 'runtime',
      timestamp: al.createdAt || new Date().toISOString(),
      read: al.status !== 'unread' || readSet.has(id),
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
  return feed.slice(0, 40);
}

tagsAndNotificationsRouter.get('/notifications/feed', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'workspace:read');
    if (!actor) return;
    const userKey = actor.user.email || actor.user.username || 'anonymous';
    const readSet = await loadNotificationReadSet(userKey);
    const rawTenant = typeof req.query.tenantId === 'string' ? Number(req.query.tenantId) : undefined;
    const tenantFilter = rawTenant && Number.isInteger(rawTenant) && rawTenant > 0 ? rawTenant : undefined;
    if (tenantFilter && !canAccessTenant(actor.tenantScope, tenantFilter)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }

    const trimmed = await buildNotificationFeed(actor, tenantFilter, readSet);
    const unreadCount = trimmed.filter((i) => !i.read).length;
    res.json({ items: trimmed, unreadCount, totalCount: trimmed.length });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load notifications feed.');
  }
});

tagsAndNotificationsRouter.patch('/notifications/feed/:id/read', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'workspace:read');
    if (!actor) return;
    const userKey = actor.user.email || actor.user.username || 'anonymous';
    const id = sanitizeNotificationId(req.params.id);
    if (!id) {
      sendErr(res, 400, 'Invalid notification ID.');
      return;
    }
    const rawTenant = typeof req.query.tenantId === 'string'
      ? Number(req.query.tenantId)
      : typeof req.body?.tenantId === 'number'
        ? req.body.tenantId
        : undefined;
    const tenantFilter = rawTenant && Number.isInteger(rawTenant) && rawTenant > 0 ? rawTenant : undefined;
    if (tenantFilter && !canAccessTenant(actor.tenantScope, tenantFilter)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }

    const readSet = await loadNotificationReadSet(userKey);
    readSet.add(id);
    await persistNotificationReadSet(userKey, readSet);

    const updatedFeed = await buildNotificationFeed(actor, tenantFilter, readSet);
    const unreadCount = updatedFeed.filter((item) => !item.read).length;
    res.json({ ok: true, id, unreadCount });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to mark notification as read.');
  }
});

tagsAndNotificationsRouter.post('/notifications/feed/mark-all-read', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'workspace:read');
    if (!actor) return;
    const userKey = actor.user.email || actor.user.username || 'anonymous';
    const rawTenant = typeof req.body?.tenantId === 'number'
      ? req.body.tenantId
      : typeof req.query.tenantId === 'string'
        ? Number(req.query.tenantId)
        : undefined;
    const tenantFilter = rawTenant && Number.isInteger(rawTenant) && rawTenant > 0 ? rawTenant : undefined;
    if (tenantFilter && !canAccessTenant(actor.tenantScope, tenantFilter)) {
      sendErr(res, 403, 'Forbidden: You do not have access to this tenant.');
      return;
    }

    const readSet = await loadNotificationReadSet(userKey);
    const currentFeed = await buildNotificationFeed(actor, tenantFilter, readSet);
    const allowedIds = new Set(currentFeed.map((item) => item.id));
    let markedReadCount = 0;

    // Mark every currently unread notification in the actor's accessible scope as read without deleting any record.
    for (const item of currentFeed) {
      if (!readSet.has(item.id)) {
        readSet.add(item.id);
        if (!item.read) markedReadCount += 1;
      }
    }

    // Also allow client-provided IDs only if they belong to the actor's visible feed.
    const bodyIds = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 200) : [];
    for (const rawId of bodyIds) {
      const id = sanitizeNotificationId(rawId);
      if (id && allowedIds.has(id) && !readSet.has(id)) {
        readSet.add(id);
        markedReadCount += 1;
      }
    }

    await persistNotificationReadSet(userKey, readSet);
    const updatedFeed = await buildNotificationFeed(actor, tenantFilter, readSet);
    const unreadCount = updatedFeed.filter((item) => !item.read).length;
    res.json({ ok: true, markedReadCount, unreadCount });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to mark notifications as read.');
  }
});
