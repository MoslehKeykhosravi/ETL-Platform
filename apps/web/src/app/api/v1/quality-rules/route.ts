import {
  createQualityRuleForActor,
  listQualityRulesForActor,
} from '@/server/modules/quality/service';
import { requireActor } from '@/server/security/auth-service';
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parseOptionalTenantIdParam,
} from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const tenantId = parseOptionalTenantIdParam(request);
    const rules = await listQualityRulesForActor(actor, tenantId);
    return jsonOk({ rules });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = await parseJsonBody(request);
    const rule = await createQualityRuleForActor(actor, body);
    return jsonOk({ rule }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
