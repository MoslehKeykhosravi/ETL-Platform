import { parseSqlColumnLineage } from '@legacy/shared/lib/phase5-governance';
import { parseLineageSchema } from '@legacy/shared/lib/validation';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { BadRequestError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const parsed = parseLineageSchema.parse(await parseJsonBody(request));
    const result = parseSqlColumnLineage(
      parsed.sql,
      parsed.targetTable,
      parsed.fallbackSourceTable,
    );
    if (result.error) {
      throw new BadRequestError(result.error);
    }
    return jsonOk(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
