import {
  createConnectionForActor,
  listConnectionsForActor,
} from '@/server/modules/connections/service';
import { requireActor } from '@/server/security/auth-service';
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parseOptionalTenantIdParam,
} from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const tenantId = parseOptionalTenantIdParam(request);
    const connections = await listConnectionsForActor(actor, tenantId);
    return jsonOk({ connections });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = await parseJsonBody(request);
    const connection = await createConnectionForActor(actor, body);
    return jsonOk({ connection }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
