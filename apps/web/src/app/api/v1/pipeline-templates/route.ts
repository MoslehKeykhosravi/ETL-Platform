import { PIPELINE_TEMPLATES } from '@legacy/shared/lib/pipeline-phase3';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    return jsonOk({ templates: PIPELINE_TEMPLATES });
  } catch (err) {
    return handleRouteError(err);
  }
}
