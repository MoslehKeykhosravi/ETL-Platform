import { updateSettingForActor } from '@/server/modules/settings/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(
  request: Request,
  context: { params: Promise<{ key: string }> },
) {
  try {
    const actor = await requireActor(request);
    const { key } = await context.params;
    const body = await parseJsonBody(request);
    const setting = await updateSettingForActor(actor, key, body);
    return jsonOk({ setting });
  } catch (err) {
    return handleRouteError(err);
  }
}
