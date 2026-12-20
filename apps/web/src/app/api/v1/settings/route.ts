import { listSettingsForActor } from '@/server/modules/settings/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const settings = await listSettingsForActor(actor);
    return jsonOk({ settings });
  } catch (err) {
    return handleRouteError(err);
  }
}
