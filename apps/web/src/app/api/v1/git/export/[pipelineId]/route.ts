import crypto from 'node:crypto';
import { buildPipelineGitManifest } from '@legacy/shared/lib/phase6-release';
import { getGitRepositoryScoped } from '@/server/modules/governance/tenant-repo';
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
  context: { params: Promise<{ pipelineId: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const { pipelineId: rawId } = await context.params;
    const pipelineId = parsePositiveIntId(rawId, 'pipelineId');
    const scope = assertTenantScope(actor);

    const [pipeline, versionRows] = await Promise.all([
      getPipelineByIdScoped(pipelineId, scope),
      listPipelineVersionsScoped(scope, pipelineId),
    ]);
    if (!pipeline) {
      throw new NotFoundError(`Pipeline #${pipelineId} not found.`);
    }
    const gitConfig = await getGitRepositoryScoped(pipeline.tenantId);

    const latestVersion = versionRows[0]?.versionNumber ?? pipeline.currentVersion ?? 1;
    const exported = buildPipelineGitManifest(
      {
        name: pipeline.name,
        description: pipeline.description,
        environment: pipeline.environment,
        extractionMode: pipeline.extractionStrategy,
        sourceTable: pipeline.sourceTable,
        targetTable: pipeline.destinationTable,
        scheduleCron: pipeline.scheduleCron,
        watermarkColumn: pipeline.watermarkColumn,
        configJson: (versionRows[0]?.definitionJson as Record<string, unknown> | undefined) ?? {},
      },
      latestVersion,
      gitConfig.rootPath || 'pipelines',
    );
    const sha256 = crypto.createHash('sha256').update(exported.content, 'utf8').digest('hex');

    return jsonOk({
      filePath: exported.filePath,
      checksum: sha256,
      fnvChecksum: exported.checksum,
      content: exported.content,
      manifest: exported.manifest,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
