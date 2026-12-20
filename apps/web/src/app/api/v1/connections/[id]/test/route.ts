import { probeTcpConnection } from '@/server/infrastructure/connectivity';
import {
  getConnectionByIdScoped,
  recordConnectionTestResult,
} from '@/server/modules/connections/repository';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'connection:test');
    const { id: rawId } = await context.params;
    const id = parsePositiveIntId(rawId, 'connection id');
    const scope = assertTenantScope(actor);

    const conn = await getConnectionByIdScoped(id, scope);
    if (!conn) {
      throw new NotFoundError(`Connection #${id} not found.`);
    }

    const probe = await probeTcpConnection(
      conn.host,
      conn.port,
      Math.min((conn.timeoutSeconds || 5) * 1000, 5000),
    );
    await recordConnectionTestResult({
      connectionId: conn.id,
      tenantId: conn.tenantId,
      status: probe.status,
      latencyMs: probe.latencyMs,
      message: probe.message,
    });
    await writeAuditLog({
      tenantId: conn.tenantId,
      actorEmail: actor.email,
      action: 'CONNECTION_TESTED',
      resourceType: 'connection',
      resourceId: conn.code,
      summary: `Connectivity probe: ${probe.status} — ${probe.message}`,
    });

    return jsonOk({ result: probe });
  } catch (err) {
    return handleRouteError(err);
  }
}
