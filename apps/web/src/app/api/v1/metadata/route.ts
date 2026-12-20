import {
  listMetadataForActor,
  listSchemaChangesForActor,
} from '@/server/modules/quality/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const tenantId = parseOptionalTenantIdParam(request);
    const [assets, schemaChanges] = await Promise.all([
      listMetadataForActor(actor, tenantId),
      listSchemaChangesForActor(actor, tenantId),
    ]);
    return jsonOk({ assets, schemaChanges });
  } catch (err) {
    return handleRouteError(err);
  }
}
