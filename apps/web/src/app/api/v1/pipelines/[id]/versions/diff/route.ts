import { diffPipelineVersions, summarizeVersionDiff } from '@legacy/shared/lib/pipeline-phase3';
import {
  getPipelineByIdScoped,
  listPipelineVersionsScoped,
} from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const { id: rawId } = await context.params;
    const pipelineId = parsePositiveIntId(rawId, 'pipeline id');
    const url = new URL(request.url);
    const baseVersion = parsePositiveIntId(url.searchParams.get('base'), 'base');
    const targetVersion = parsePositiveIntId(url.searchParams.get('target'), 'target');

    const scope = assertTenantScope(actor);
    const pipeline = await getPipelineByIdScoped(pipelineId, scope);
    if (!pipeline) {
      throw new NotFoundError(`Pipeline #${pipelineId} not found.`);
    }

    const versions = await listPipelineVersionsScoped(scope, pipelineId);
    const left = versions.find((v) => v.versionNumber === baseVersion);
    const right = versions.find((v) => v.versionNumber === targetVersion);
    if (!left || !right) {
      throw new NotFoundError('One or both requested versions were not found for this pipeline.');
    }

    const diffs = diffPipelineVersions(left.definitionJson, right.definitionJson);
    return jsonOk({
      pipelineId,
      baseVersion: left.versionNumber,
      targetVersion: right.versionNumber,
      summary: summarizeVersionDiff(diffs),
      diffs,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
