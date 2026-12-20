import { listLogsForActor } from '@/server/modules/monitoring/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const tenantId = parseOptionalTenantIdParam(request);
    const level = new URL(request.url).searchParams.get('level') ?? undefined;
    const logs = await listLogsForActor(actor, { tenantId, level });
    return jsonOk({ logs });
  } catch (err) {
    return handleRouteError(err);
  }
}
