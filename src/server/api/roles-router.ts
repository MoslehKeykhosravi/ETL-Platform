import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { accessRoles } from '../../db/schema.ts';
import type { AuthRequest } from '../../middleware/auth.ts';
import { PERMISSIONS, platformPermissions } from '../domain/permissions.ts';
import { authorize, type AuthorizedActor } from '../middleware/access.ts';
import { listUsers, writeAuditLog } from '../repositories/platform-repo.ts';

export const rolesRouter = Router();
const roleInput = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(''),
  permissions: z.array(z.string()).max(PERMISSIONS.length),
}).strict();

function protectedHandler(
  handle: (req: AuthRequest, res: Response, actor: AuthorizedActor) => Promise<unknown>,
  action: 'user:manage' | 'role:manage' = 'role:manage',
) {
  return async (req: AuthRequest, res: Response) => {
    try {
      const actor = await authorize(req, res, action);
      if (actor) await handle(req, res, actor);
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause;
      if (cause?.code === '23503') return res.status(409).json({ error: 'Remove all account and tenant assignments first.' });
      if (cause?.code === '23505') return res.status(409).json({ error: 'A role with this name already exists.' });
      res.status(500).json({ error: 'Could not complete the role operation.' });
    }
  };
}

const ALL_PERMISSION_IDS = PERMISSIONS.map(p => p.id);

rolesRouter.get('/roles/options', protectedHandler(async (_req, res, actor) => {
  res.json({
    roles: [...actor.catalog.values()]
      .filter(r => actor.canGrant(r.id))
      .map(r => (r.id === 'platform_admin' ? { ...r, permissions: ALL_PERMISSION_IDS } : r)),
  });
}, 'user:manage'));

rolesRouter.get('/roles', protectedHandler(async (_req, res, actor) => {
  const accounts = await listUsers(actor.tenantScope);
  const roles = [...actor.catalog.values()].map(role => ({
    ...role,
    permissions: role.id === 'platform_admin' ? ALL_PERMISSION_IDS : role.permissions,
    members: accounts.flatMap(u => {
      const member = { userId: u.id, username: u.username, displayName: u.displayName };
      return [
        ...(u.role === role.id ? [{ ...member, tenantId: null, tenantName: null }] : []),
        ...u.memberships.filter(m => m.role === role.id).map(m => ({ ...member, tenantId: m.tenantId, tenantName: m.tenantName })),
      ];
    }),
  }));
  res.json({ roles, permissions: PERMISSIONS });
}));

const saveRole = protectedHandler(async (req, res, actor) => {
  const creating = req.method === 'POST';
  const id = creating ? `custom_${randomUUID()}` : req.params.id;
  if (!creating && !actor.catalog.has(id)) return res.status(404).json({ error: 'Role not found.' });
  const parsed = roleInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const permissions = [...new Set(parsed.data.permissions)];
  if (id === 'platform_admin') {
    return res.status(403).json({
      error: 'The built-in Administrator role is protected and always retains all application permissions.',
    });
  }
  if (permissions.some(p => !PERMISSIONS.some(def => def.id === p) || platformPermissions.has(p))) {
    return res.status(400).json({ error: 'Unknown or platform-only permission.' });
  }
  const data = { ...parsed.data, permissions };
  const [role] = creating
    ? await db.insert(accessRoles).values({ ...data, id }).returning()
    : await db.update(accessRoles).set(data).where(eq(accessRoles.id, id)).returning();
  if (!role) return res.status(404).json({ error: 'Role not found.' });
  await writeAuditLog({
    actorEmail: actor.user.email || actor.user.username, resourceType: 'role', resourceId: id,
    action: creating ? 'ROLE_CREATED' : 'ROLE_UPDATED', summary: `${role.name}: ${permissions.join(', ') || 'no permissions'}`,
  });
  res.status(creating ? 201 : 200).json({ role });
});
rolesRouter.post('/roles', saveRole);
rolesRouter.put('/roles/:id', saveRole);

rolesRouter.delete('/roles/:id', protectedHandler(async (req, res, actor) => {
  const role = actor.catalog.get(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found.' });
  if (role.system) return res.status(409).json({ error: 'Built-in roles cannot be deleted.' });
  // Foreign keys also protect concurrent assignments between the check and delete.
  const [deleted] = await db.delete(accessRoles).where(and(
    eq(accessRoles.id, role.id), eq(accessRoles.system, false),
    sql`NOT EXISTS (SELECT 1 FROM users WHERE role = ${role.id})`,
    sql`NOT EXISTS (SELECT 1 FROM tenant_users WHERE role = ${role.id})`,
  )).returning();
  if (!deleted) return res.status(409).json({ error: 'Remove all account and tenant assignments first.' });
  await writeAuditLog({
    actorEmail: actor.user.email || actor.user.username, resourceType: 'role', resourceId: role.id,
    action: 'ROLE_DELETED', summary: `Deleted role ${role.name}.`,
  });
  res.json({ deleted: true });
}));
