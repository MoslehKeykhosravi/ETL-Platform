import { cancelExecutionForActor } from '@/server/modules/executions/service';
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
    const executionId = parsePositiveIntId(id, 'execution id');
    const body = (await parseJsonBody(request).catch(() => ({}))) as { reason?: unknown };
    const reason = typeof body?.reason === 'string' ? body.reason : undefined;
    const execution = await cancelExecutionForActor(actor, executionId, reason);
    return jsonOk({ execution });
  } catch (err) {
    return handleRouteError(err);
  }
}
