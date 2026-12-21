import { z } from 'zod';
import { getPipelineGraphScoped, savePipelineGraphScoped } from '@/server/modules/enterprise/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const saveGraphSchema = z.object({
  nodesJson: z.array(z.record(z.string(), z.unknown())),
  edgesJson: z.array(z.record(z.string(), z.unknown())),
  viewportJson: z.record(z.string(), z.unknown()).optional(),
  executionPlanJson: z.record(z.string(), z.unknown()).optional(),
  validationJson: z.record(z.string(), z.unknown()).optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const pipelineId = parsePositiveIntId(id, 'pipelineId');
    const graph = await getPipelineGraphScoped(pipelineId, scope);
    return jsonOk({ graph });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:write');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const pipelineId = parsePositiveIntId(id, 'pipelineId');
    const input = saveGraphSchema.parse(await parseJsonBody(request));
    const graph = await savePipelineGraphScoped({
      pipelineId,
      scope,
      actorEmail: actor.email,
      ...input,
    });
    return jsonOk({ graph });
  } catch (err) {
    return handleRouteError(err);
  }
}
