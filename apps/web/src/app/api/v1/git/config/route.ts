import { validateGitRepositoryConfig } from '@legacy/shared/lib/phase6-release';
import { saveGitConfigSchema } from '@legacy/shared/lib/validation';
import { getGitConfig, saveGitConfig } from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { BadRequestError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:read');
    const config = await getGitConfig();
    return jsonOk({ config });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');
    const parsed = saveGitConfigSchema.parse(await parseJsonBody(request));
    const check = validateGitRepositoryConfig({
      repoUrl: parsed.repoUrl,
      branch: parsed.branch,
      rootPath: parsed.rootPath,
    });
    if (!check.valid) {
      throw new BadRequestError(check.reason);
    }

    const saved = await saveGitConfig(
      {
        provider: parsed.provider,
        repoUrl: check.normalized.repoUrl,
        branch: check.normalized.branch,
        rootPath: check.normalized.rootPath,
        token: parsed.token,
        clearToken: parsed.clearToken,
        autoSyncOnPublish: parsed.autoSyncOnPublish,
      },
      actor.email,
    );
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'GIT_CONFIG_UPDATED',
      resourceType: 'git_repository',
      resourceId: saved.provider,
      summary: `Updated GitOps repository target ${saved.repoUrl} (branch ${saved.branch}, path ${saved.rootPath}).`,
    });
    return jsonOk({ config: saved });
  } catch (err) {
    return handleRouteError(err);
  }
}
