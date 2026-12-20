import {
  createPipelineForActor,
  listPipelinesForActor,
} from '@/server/modules/pipelines/service';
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
    const pipelines = await listPipelinesForActor(actor, tenantId);
    return jsonOk({ pipelines });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    const body = await parseJsonBody(request);
    const pipeline = await createPipelineForActor(actor, body);
    return jsonOk({ pipeline }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
