import { z } from 'zod';
import { recordQuarantineCorrectionScoped } from '@/server/modules/enterprise/repository';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const correctionSchema = z.object({
  correctedPayload: z.record(z.string(), z.unknown()),
  note: z.string().max(500).default(''),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:write');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const recordId = parsePositiveIntId(id, 'quarantinedRecordId');
    const input = correctionSchema.parse(await parseJsonBody(request));
    const result = await recordQuarantineCorrectionScoped({
      recordId,
      scope,
      correctedPayload: input.correctedPayload,
      note: input.note,
      actorEmail: actor.email,
    });
    await writeAuditLog({
      tenantId: result.record.tenantId,
      actorEmail: actor.email,
      action: 'quarantine.corrected',
      resourceType: 'quarantined_record',
      resourceId: String(recordId),
      summary: `Saved correction for quarantined record #${recordId}.`,
    });
    return jsonOk(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
