import { listPipelineVersionsForActor } from '@/server/modules/pipelines/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const rawPipelineId = new URL(request.url).searchParams.get('pipelineId');
    const pipelineId = rawPipelineId ? parsePositiveIntId(rawPipelineId, 'pipelineId') : undefined;
    const versions = await listPipelineVersionsForActor(actor, pipelineId);
    return jsonOk({ versions });
  } catch (err) {
    return handleRouteError(err);
  }
}
