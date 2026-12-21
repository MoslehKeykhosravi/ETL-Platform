import { z } from 'zod';
import { updateConnectionScoped } from '@/server/modules/connections/repository';
import { deleteConnectionForActor } from '@/server/modules/connections/service';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const updateConnectionSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  role: z.enum(['source', 'destination', 'both']).optional(),
  host: z.string().min(1).max(255).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  databaseName: z.string().max(255).optional(),
  defaultSchema: z.string().max(255).optional(),
  username: z.string().max(255).optional(),
  password: z.string().max(1024).optional(),
  clearPassword: z.boolean().optional(),
  sslEnabled: z.boolean().optional(),
  timeoutSeconds: z.number().int().min(1).max(300).optional(),
  poolSize: z.number().int().min(1).max(100).optional(),
  environment: z.string().max(64).optional(),
  owner: z.string().max(120).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'connection:write');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const connectionId = parsePositiveIntId(id, 'connection id');
    const input = updateConnectionSchema.parse(await parseJsonBody(request));
    const connection = await updateConnectionScoped(connectionId, scope, {
      ...input,
      updatedBy: actor.email,
    });
    await writeAuditLog({
      tenantId: connection.tenantId,
      actorEmail: actor.email,
      action: 'connection.updated',
      resourceType: 'connection',
      resourceId: String(connection.id),
      summary: `Updated connection ${connection.code}.`,
    });
    return jsonOk({ connection });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const connectionId = parsePositiveIntId(id, 'connection id');
    const deleted = await deleteConnectionForActor(actor, connectionId);
    return jsonOk({ deleted });
  } catch (err) {
    return handleRouteError(err);
  }
}
