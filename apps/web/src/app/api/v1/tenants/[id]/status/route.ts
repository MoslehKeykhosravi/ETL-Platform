import { updateTenantStatusForActor } from '@/server/modules/tenants/service';
import { requireActor } from '@/server/security/auth-service';
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parsePositiveIntId,
} from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const tenantId = parsePositiveIntId(id, 'tenant id');
    const body = (await parseJsonBody(request)) as { status?: unknown };
    const tenant = await updateTenantStatusForActor(actor, tenantId, body?.status);
    return jsonOk({ tenant });
  } catch (err) {
    return handleRouteError(err);
  }
}
