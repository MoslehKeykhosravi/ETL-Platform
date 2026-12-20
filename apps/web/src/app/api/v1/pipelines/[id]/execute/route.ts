import { triggerExecutionForActor } from '@/server/modules/executions/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const pipelineId = parsePositiveIntId(id, 'pipeline id');
    const result = await triggerExecutionForActor(actor, pipelineId);
    return jsonOk(result, 202);
  } catch (err) {
    return handleRouteError(err);
  }
}
