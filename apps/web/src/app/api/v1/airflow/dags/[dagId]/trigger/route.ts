import { triggerAirflowDag } from '@/server/infrastructure/airflow-client';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';
import { BadRequestError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ dagId: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'execution:trigger');
    const { dagId: rawDagId } = await context.params;
    const dagId = rawDagId.replace(/[^a-zA-Z0-9_.-]/g, '');
    if (!dagId) {
      throw new BadRequestError('Invalid DAG identifier.');
    }

    const result = await triggerAirflowDag(dagId, { triggeredBy: actor.email });
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'AIRFLOW_DAG_TRIGGERED',
      resourceType: 'airflow_dag',
      resourceId: dagId,
      summary: result.message,
    });
    const configured = result.status !== 'not_configured';
    return jsonOk({ ...result, configured }, result.ok ? 202 : configured ? 502 : 200);
  } catch (err) {
    return handleRouteError(err);
  }
}
