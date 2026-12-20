import { getDriftPollState } from '@/server/modules/governance/store';
import { listSchemaChangesScoped } from '@/server/modules/quality/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:read');
    const tenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, tenantId);

    const [changes, pollState] = await Promise.all([
      listSchemaChangesScoped(scope),
      getDriftPollState(),
    ]);

    return jsonOk({
      pollState,
      summary: {
        total: changes.length,
        open: changes.filter((c) => c.resolutionStatus === 'open').length,
        blocked: changes.filter((c) => c.resolutionStatus === 'blocked').length,
        breaking: changes.filter((c) => c.severity === 'breaking' && c.resolutionStatus !== 'approved').length,
      },
      schemaChanges: changes,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
