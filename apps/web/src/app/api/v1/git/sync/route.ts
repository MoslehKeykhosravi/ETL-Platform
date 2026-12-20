import { validateGitRepositoryConfig } from '@legacy/shared/lib/phase6-release';
import {
  getGitConfig,
  getGitTokenForSync,
  updateGitSyncStatus,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');

    const config = await getGitConfig();
    if (!config.configured || !config.repoUrl) {
      return jsonOk({
        configured: false,
        status: 'not_configured',
        message: 'Git repository is not configured. Save an HTTPS repository URL first.',
        config,
      });
    }

    const token = await getGitTokenForSync();
    if (!token) {
      const msg = 'No encrypted Git access token stored. Add a personal access token to verify remote sync.';
      const updated = await updateGitSyncStatus('not_configured', msg, null, actor.email);
      return jsonOk({ configured: false, status: 'not_configured', message: msg, config: updated });
    }

    const validation = validateGitRepositoryConfig({
      repoUrl: config.repoUrl,
      branch: config.branch,
      rootPath: config.rootPath,
    });
    if (!validation.valid) {
      const updated = await updateGitSyncStatus('failed', validation.reason, null, actor.email);
      return jsonOk(
        { configured: true, status: 'failed', message: validation.reason, config: updated },
        400,
      );
    }

    const probeMsg = `Repository target validated (${config.repoUrl}#${config.branch}). Remote push requires Git provider API bridge credentials.`;
    const updated = await updateGitSyncStatus('warning', probeMsg, null, actor.email);
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'GIT_SYNC_CHECKED',
      resourceType: 'git_repository',
      resourceId: config.provider,
      summary: probeMsg,
    });
    return jsonOk({ configured: true, status: 'warning', message: probeMsg, config: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
