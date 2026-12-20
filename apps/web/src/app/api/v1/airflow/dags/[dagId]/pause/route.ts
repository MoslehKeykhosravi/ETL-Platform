import { z } from 'zod';
import { setAirflowDagPaused } from '@/server/infrastructure/airflow-client';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { BadRequestError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const pauseSchema = z.object({ isPaused: z.boolean() });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ dagId: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:publish');
    const { dagId: rawDagId } = await context.params;
    const dagId = rawDagId.replace(/[^a-zA-Z0-9_.-]/g, '');
    if (!dagId) {
      throw new BadRequestError('Invalid DAG identifier.');
    }
    const parsed = pauseSchema.parse(await parseJsonBody(request));

    const result = await setAirflowDagPaused(dagId, parsed.isPaused);
    await writeAuditLog({
      actorEmail: actor.email,
      action: parsed.isPaused ? 'AIRFLOW_DAG_PAUSED' : 'AIRFLOW_DAG_RESUMED',
      resourceType: 'airflow_dag',
      resourceId: dagId,
      summary: result.message,
    });
    const configured = result.status !== 'not_configured';
    return jsonOk({ ...result, configured }, result.ok ? 200 : configured ? 502 : 200);
  } catch (err) {
    return handleRouteError(err);
  }
}
