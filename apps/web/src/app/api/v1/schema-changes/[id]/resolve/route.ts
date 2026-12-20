import { resolveSchemaChangeForActor } from '@/server/modules/quality/service';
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
    const changeId = parsePositiveIntId(id, 'schema change id');
    const body = await parseJsonBody(request);
    const schemaChange = await resolveSchemaChangeForActor(actor, changeId, body);
    return jsonOk({ schemaChange });
  } catch (err) {
    return handleRouteError(err);
  }
}
