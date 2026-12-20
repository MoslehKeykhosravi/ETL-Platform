import { buildBackfillWindows } from '@legacy/shared/lib/pipeline-phase3';
import { backfillPipelineSchema } from '@legacy/shared/lib/validation';
import { queueExecutionRecord } from '@/server/modules/executions/repository';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { getPipelineByIdScoped } from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parsePositiveIntId,
} from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'execution:trigger');
    const { id: rawId } = await context.params;
    const pipelineId = parsePositiveIntId(rawId, 'pipeline id');
    const body = await parseJsonBody(request);
    const parsed = backfillPipelineSchema.parse(body);

    const plan = buildBackfillWindows({
      windowStart: parsed.windowStart,
      windowEnd: parsed.windowEnd,
      granularity: parsed.granularity,
    });
    if (!plan.valid) {
      throw new BadRequestError(plan.error ?? 'Invalid backfill time window.');
    }

    const scope = assertTenantScope(actor);
    const pipeline = await getPipelineByIdScoped(pipelineId, scope);
    if (!pipeline) {
      throw new NotFoundError(`Pipeline #${pipelineId} not found.`);
    }

    const workerConfigured = Boolean(
      (process.env['ETL_WORKER_URL'] ?? process.env['ETL_WORKER_API_URL'])?.trim(),
    );
    const queuedExecutions = [];
    for (const _chunk of plan.chunks) {
      const queued = await queueExecutionRecord({
        pipelineId,
        scope,
        triggerType: 'backfill',
        triggerUser: actor.email,
      });
      if (queued.execution) {
        queuedExecutions.push(queued.execution);
      }
    }

    await writeAuditLog({
      tenantId: pipeline.tenantId,
      actorEmail: actor.email,
      action: 'PIPELINE_BACKFILL_QUEUED',
      resourceType: 'pipeline',
      resourceId: pipeline.code,
      summary: `Queued ${queuedExecutions.length} ${parsed.granularity} backfill window(s) from ${plan.chunks[0]?.windowStart} to ${plan.chunks[plan.chunks.length - 1]?.windowEnd}.`,
      metadata: {
        chunks: queuedExecutions.length,
        granularity: parsed.granularity,
        replaceExistingWindow: parsed.replaceExistingWindow,
        partitionColumn: parsed.partitionColumn ?? null,
      },
    });

    return jsonOk(
      {
        count: queuedExecutions.length,
        dispatchedCount: 0,
        workerConfigured,
        windows: plan.chunks,
        executions: queuedExecutions,
        message: workerConfigured
          ? `Persisted ${queuedExecutions.length} backfill window(s) awaiting external Python ETL worker pickup.`
          : `Persisted ${queuedExecutions.length} backfill window(s) in PostgreSQL queue (ETL_WORKER_URL unset).`,
      },
      202,
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
