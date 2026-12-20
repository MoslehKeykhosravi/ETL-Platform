import { rollbackPipelineForActor } from '@/server/modules/pipelines/service';
import { requireActor } from '@/server/security/auth-service';
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parsePositiveIntId,
} from '@/server/security/http';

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
    const body = await parseJsonBody(request);
    const result = await rollbackPipelineForActor(actor, pipelineId, body);
    return jsonOk(result, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
