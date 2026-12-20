import { retryExecutionForActor } from '@/server/modules/executions/service';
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
    const executionId = parsePositiveIntId(id, 'execution id');
    const result = await retryExecutionForActor(actor, executionId);
    return jsonOk(result, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
