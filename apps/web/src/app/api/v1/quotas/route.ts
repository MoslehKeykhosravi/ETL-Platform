import { z } from 'zod';
import { listQuotasScoped, upsertTenantQuota } from '@/server/modules/enterprise/repository';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody, parseOptionalTenantIdParam } from '@/server/security/http';

const upsertQuotaSchema = z.object({
  tenantId: z.number().int().positive(),
  maxConcurrentPipelines: z.number().int().min(1).max(100),
  maxConcurrentNodes: z.number().int().min(1).max(200),
  workerCount: z.number().int().min(1).max(64),
  memoryLimitMb: z.number().int().min(256).max(1048576),
  cpuLimitCores: z.number().int().min(1).max(256),
  tempDiskLimitGb: z.number().int().min(1).max(10000),
  maxBatchSize: z.number().int().min(100).max(5000000),
  maxRetries: z.number().int().min(0).max(10),
  executionTimeoutSeconds: z.number().int().min(30).max(86400),
  backpressureQueueMax: z.number().int().min(1).max(256),
});

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:read');
    const requestedTenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, requestedTenantId);
    const quotas = await listQuotasScoped(scope);
    return jsonOk({ quotas });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');
    const input = upsertQuotaSchema.parse(await parseJsonBody(request));
    const quota = await upsertTenantQuota({ ...input, updatedBy: actor.email });
    await writeAuditLog({
      tenantId: input.tenantId,
      actorEmail: actor.email,
      action: 'quota.updated',
      resourceType: 'tenant_resource_quota',
      resourceId: String(input.tenantId),
      summary: `Updated resource quota for tenant #${input.tenantId}.`,
    });
    return jsonOk({ quota });
  } catch (err) {
    return handleRouteError(err);
  }
}
