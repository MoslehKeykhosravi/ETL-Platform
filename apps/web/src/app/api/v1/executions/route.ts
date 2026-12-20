import { listExecutionsForActor } from '@/server/modules/executions/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const tenantId = parseOptionalTenantIdParam(request);
    const executions = await listExecutionsForActor(actor, { tenantId });
    return jsonOk({ executions });
  } catch (err) {
    return handleRouteError(err);
  }
}
