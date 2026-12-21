import { z } from 'zod';
import { decideSchemaEvolutionScoped } from '@/server/modules/enterprise/repository';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const decisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  mappingsJson: z.record(z.string(), z.string()).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:publish');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const evolutionId = parsePositiveIntId(id, 'schemaEvolutionId');
    const input = decisionSchema.parse(await parseJsonBody(request));
    const version = await decideSchemaEvolutionScoped({
      id: evolutionId,
      scope,
      decision: input.decision,
      mappingsJson: input.mappingsJson,
      actorEmail: actor.email,
    });
    await writeAuditLog({
      tenantId: version.tenantId,
      actorEmail: actor.email,
      action: `schema_evolution.${input.decision}`,
      resourceType: 'schema_evolution_version',
      resourceId: String(version.id),
      summary: `Schema evolution #${version.id} (${version.datasetName} v${version.schemaVersion}) marked ${input.decision}.`,
    });
    return jsonOk({ version });
  } catch (err) {
    return handleRouteError(err);
  }
}
