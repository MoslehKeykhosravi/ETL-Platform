import { listPluginsRegistry } from '@/server/modules/enterprise/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const plugins = await listPluginsRegistry();
    return jsonOk({ plugins });
  } catch (err) {
    return handleRouteError(err);
  }
}
