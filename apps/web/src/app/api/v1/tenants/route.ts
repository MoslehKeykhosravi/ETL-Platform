import { createTenantForActor, listTenantsForActor } from '@/server/modules/tenants/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const tenants = await listTenantsForActor(actor);
    return jsonOk({ tenants });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = await parseJsonBody(request);
    const tenant = await createTenantForActor(actor, body);
    return jsonOk({ tenant }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
