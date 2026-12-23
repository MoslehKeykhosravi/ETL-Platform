import { Router, type Response } from 'express';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { connections, pipelineExecutions, pipelines } from '../../db/schema.ts';
import {
  canAccessTenant,
} from '../middleware/tenant-scope.ts';
import {
  correctQuarantinedRecordSchema,
  reprocessQuarantinedRecordSchema,
  runtimeApproveSchema,
  runtimeRollbackSchema,
  runtimeUpdateCheckSchema,
  savePipelineGraphSchema,
  savePipelineScheduleSchema,
  updateConnectionSchema,
  updateNotificationSchema,
  updateScheduleStatusSchema,
} from '../../shared/lib/validation.ts';
import { authorize } from '../middleware/access.ts';
import { COMPONENT_REGISTRY, RUNTIME_PACKAGES, isUpdateAvailable } from '../domain/component-registry.ts';
import { autoLayoutGraph, compileExecutionPlan, validatePipelineGraph, type PipelineEdgeDef, type PipelineNodeDef } from '../domain/dag-engine.ts';
import { validateScheduleConfig } from '../domain/schedule-logic.ts';
import { writeAuditLog } from '../repositories/platform-repo.ts';
import { SecretConfigurationError } from '../infrastructure/crypto.ts';
import {
  cancelExecutionRecord,
  deletePipelineSchedule,
  deleteQueuedExecution,
  correctQuarantinedRecord,
  getConnectionDependencies,
  getDataQualityReports,
  getLatestRuntimeChecksMap,
  getPipelineGraph,
  getPipelineSchedule,
  getPipelineScheduleById,
  getQuarantinedRecordById,
  listNodeExecutions,
  listPipelineSchedules,
  listQuarantinedRecords,
  listRegistryComponents,
  listRuntimeHistory,
  listRuntimeNotifications,
  recordRuntimeCheck,
  recordRuntimeHistory,
  reprocessQuarantinedRecord,
  savePipelineGraph,
  savePipelineSchedule,
  updateConnectionRecord,
  updatePipelineScheduleEnabled,
  updateRuntimeNotificationStatus,
  upsertRuntimeNotification,
} from '../repositories/enterprise-repo.ts';
import { setAirflowDagPaused } from '../infrastructure/airflow-client.ts';
import { fetchPypiPackageMetadata } from '../infrastructure/pypi-client.ts';
import { inspectLocalPythonRuntime } from '../infrastructure/runtime-inspector.ts';
import { applyApprovedRuntimeUpgrade } from '../infrastructure/runtime-upgrade.ts';
import { runtimeComponentDisplayName } from '../../shared/lib/runtime-display.ts';
import { probeTcpConnection } from '../infrastructure/connectivity.ts';
import type { RuntimeNotificationDTO, RuntimePackageStatusDTO } from '../../shared/types/enterprise.ts';

export const enterpriseRouter = Router();
// Defense-in-depth: guarantee authentication even if mounted independently.
enterpriseRouter.use(requireAuth);

function sendError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

function parseOptionalId(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}


function denyTenant(res: Response) {
  sendError(res, 403, 'Forbidden: You do not have access to this tenant.');
}

// ---------- Connection Edit & Dependencies ----------

enterpriseRouter.get('/connections/:id/dependencies', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'connection:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid connection id.');
      return;
    }
    const [conn] = await db
      .select({ id: connections.id, tenantId: connections.tenantId })
      .from(connections)
      .where(eq(connections.id, id))
      .limit(1);
    if (!conn) {
      sendError(res, 404, 'Connection not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, conn.tenantId)) {
      denyTenant(res);
      return;
    }
    const dependencies = await getConnectionDependencies(id, conn.tenantId);
    res.json({ connectionId: id, dependencies });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load connection dependencies.');
  }
});

enterpriseRouter.patch('/connections/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'connection:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid connection id.');
      return;
    }
    const [existingConn] = await db
      .select({ id: connections.id, tenantId: connections.tenantId })
      .from(connections)
      .where(eq(connections.id, id))
      .limit(1);
    if (!existingConn) {
      sendError(res, 404, 'Connection not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, existingConn.tenantId)) {
      denyTenant(res);
      return;
    }
    const parsed = updateConnectionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid connection update payload.');
      return;
    }

    const actorLabel = actor.user.username || actor.user.email;
    const updated = await updateConnectionRecord(id, parsed.data, actorLabel);
    if (!updated) {
      sendError(res, 404, 'Connection not found.');
      return;
    }

    await writeAuditLog({
      tenantId: updated.tenantId,
      actorEmail: actorLabel,
      action: 'CONNECTION_UPDATED',
      resourceType: 'connection',
      resourceId: updated.code,
      summary: `Updated connection ${updated.name} (secret ${parsed.data.password ? 'rotated' : parsed.data.clearPassword ? 'cleared' : 'preserved'}).`,
    });

    res.json({ connection: updated });
  } catch (error) {
    if (error instanceof SecretConfigurationError) {
      sendError(res, 503, error.message);
      return;
    }
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update connection.');
  }
});

enterpriseRouter.post('/connections/test-draft', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'connection:test');
    if (!actor) return;
    const type = String(req.body?.type ?? '');
    const host = String(req.body?.host ?? '').trim();
    const port = Number(req.body?.port ?? 0);
    const timeoutMs = Math.min(Number(req.body?.timeoutSeconds ?? 10) * 1000, 5000);

    if (['duckdb', 'parquet', 'csv', 'json', 'excel'].includes(type)) {
      res.json({
        result: {
          reachable: true,
          status: 'healthy',
          latencyMs: 1,
          message: `Embedded/file connector (${type}) endpoint validated. File accessibility is verified by the Python Data Plane worker.`,
        },
      });
      return;
    }

    const probe = await probeTcpConnection(host, port, timeoutMs);
    res.json({ result: probe });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Connection test failed.');
  }
});

// ---------- Component Registry ----------

enterpriseRouter.get('/components', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'pipeline:read');
    if (!actor) return;
    const components = await listRegistryComponents();
    res.json({ components, total: components.length });
  } catch {
    res.json({ components: COMPONENT_REGISTRY, total: COMPONENT_REGISTRY.length });
  }
});

// ---------- Runtime & Driver Version Management ----------

async function buildRuntimePackageStatuses(forcePyPi = false): Promise<{
  pythonVersion: string | null;
  packages: RuntimePackageStatusDTO[];
  inspectionError: string | null;
}> {
  const [inspection, latestChecks] = await Promise.all([
    inspectLocalPythonRuntime(forcePyPi),
    getLatestRuntimeChecksMap(),
  ]);

  const packages: RuntimePackageStatusDTO[] = await Promise.all(
    RUNTIME_PACKAGES.map(async (pkg) => {
      const installedVersion = inspection.packages[pkg.pypiPackage] ?? null;
      const savedCheck = latestChecks.get(pkg.id);

      let latestVersion = savedCheck?.latestVersion ?? null;
      let releaseDate = savedCheck?.releaseDate ?? null;
      let releaseSummary = savedCheck?.releaseSummary ?? null;
      let availableVersions = savedCheck?.availableVersions ?? [];
      let lastCheckedAt = savedCheck?.checkedAt ? savedCheck.checkedAt.toISOString() : null;
      let lastCheckError = savedCheck?.checkError ?? null;

      if (forcePyPi) {
        const meta = await fetchPypiPackageMetadata(pkg.pypiPackage, { forceRefresh: true });
        latestVersion = meta.latestVersion;
        releaseDate = meta.releaseDate;
        releaseSummary = meta.releaseSummary;
        availableVersions = meta.availableVersions;
        lastCheckedAt = meta.fetchedAt;
        lastCheckError = meta.error;
        const updateAvail = isUpdateAvailable(installedVersion, latestVersion);
        await recordRuntimeCheck({
          componentId: pkg.id,
          packageName: pkg.pypiPackage,
          installedVersion,
          latestVersion,
          availableVersions,
          releaseDate,
          releaseSummary,
          updateAvailable: updateAvail,
          checkError: lastCheckError,
        });
        if (latestVersion && (updateAvail || !installedVersion)) {
          await upsertRuntimeNotification({
            componentId: pkg.id,
            packageName: pkg.pypiPackage,
            installedVersion,
            latestVersion,
            releaseDate,
            releaseNotes: releaseSummary ?? `${pkg.displayName} ${latestVersion} is published on PyPI.`,
            isSecurityUpdate: meta.isSecurityUpdate,
          });
        }
      }

      const updateAvailable = isUpdateAvailable(installedVersion, latestVersion);
      const installationStatus: RuntimePackageStatusDTO['installationStatus'] = inspection.error
        ? 'unavailable'
        : installedVersion
          ? 'installed'
          : 'not_installed';

      const compatibilityStatus: RuntimePackageStatusDTO['compatibilityStatus'] = updateAvailable
        ? 'upgrade_available'
        : installationStatus === 'not_installed'
          ? 'attention'
          : 'compatible';

      return {
        id: pkg.id,
        displayName: pkg.displayName,
        group: pkg.group,
        description: pkg.description,
        pypiPackage: pkg.pypiPackage,
        relatedPackages: pkg.relatedPackages,
        installedVersion,
        latestVersion,
        installationStatus,
        compatibilityStatus,
        updateAvailable,
        releaseDate,
        releaseSummary,
        availableVersions,
        officialPackageUrl: pkg.officialPackageUrl,
        documentationUrl: pkg.documentationUrl,
        compatibilityNote: pkg.compatibilityNote,
        supportsRollback: pkg.supportsRollback,
        lastCheckedAt,
        lastCheckError,
      };
    }),
  );

  await reconcileCurrentRuntimeNotifications(packages);

  return {
    pythonVersion: inspection.pythonVersion,
    packages,
    inspectionError: inspection.error,
  };
}

function withRuntimeDisplayName<T extends { componentId: string; packageName: string }>(
  notification: T,
): T & { displayName: string } {
  return {
    ...notification,
    displayName: runtimeComponentDisplayName(notification.componentId || notification.packageName),
  };
}

async function reconcileCurrentRuntimeNotifications(packages: RuntimePackageStatusDTO[]): Promise<void> {
  const notifications = await listRuntimeNotifications().catch(() => []);
  for (const notification of notifications) {
    const pkg = packages.find((item) => item.id === notification.componentId);
    if (!pkg?.installedVersion || !pkg.latestVersion) continue;
    const staleInstall = !notification.installedVersion || notification.installedVersion !== pkg.installedVersion;
    if (!staleInstall) continue;
    if (pkg.installedVersion === pkg.latestVersion || pkg.installedVersion === notification.latestVersion) {
      const nextStatus = notification.status === 'unread' ? 'reviewed' : (notification.status as 'approved' | 'dismissed' | 'reviewed' | 'unread');
      await updateRuntimeNotificationStatus(notification.id, nextStatus, pkg.installedVersion).catch(() => undefined);
    }
  }
}

enterpriseRouter.get('/runtime/packages', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'runtime:read');
    if (!actor) return;
    const data = await buildRuntimePackageStatuses(false);
    const history = await listRuntimeHistory();
    res.json({ ...data, history });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load runtime packages.');
  }
});

enterpriseRouter.post('/runtime/check-updates', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'settings:manage');
    if (!actor) return;
    const parsed = runtimeUpdateCheckSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendError(res, 400, 'Invalid update check payload.');
      return;
    }

    const data = await buildRuntimePackageStatuses(true);
    await recordRuntimeHistory({
      componentId: 'all_runtime',
      packageName: 'runtime_bundle',
      action: 'check',
      fromVersion: null,
      toVersion: null,
      status: 'succeeded',
      message: `Checked PyPI metadata for ${data.packages.length} runtime packages.`,
      actorEmail: actor.user.email,
    });
    res.json(data);
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to check runtime updates.');
  }
});

enterpriseRouter.get('/runtime/duckdb', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'runtime:read');
    if (!actor) return;
    const data = await buildRuntimePackageStatuses(false);
    const duckdbPkg = data.packages.find((p) => p.id === 'duckdb') ?? null;
    const history = await listRuntimeHistory('duckdb');
    res.json({
      pythonVersion: data.pythonVersion,
      duckdb: duckdbPkg,
      history,
      safetyPolicy: {
        autoUpgradeEnabled: false,
        requiresAdminApproval: true,
        supportsRollback: true,
        restartRequiredAfterInstall: true,
      },
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load DuckDB runtime status.');
  }
});

enterpriseRouter.post('/runtime/updates/:id/approve', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'settings:manage');
    if (!actor) return;
    const componentId = String(req.params.id ?? '').trim();
    const pkg = RUNTIME_PACKAGES.find((p) => p.id === componentId);
    if (!pkg) {
      sendError(res, 404, 'Runtime component not found.');
      return;
    }
    const parsed = runtimeApproveSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid upgrade approval payload.');
      return;
    }
    const inspection = await inspectLocalPythonRuntime(true);
    const fromVersion = inspection.packages[pkg.pypiPackage] ?? null;
    if (fromVersion && fromVersion === parsed.data.targetVersion) {
      sendError(res, 409, `${pkg.displayName} is already up to date at ${fromVersion}.`);
      return;
    }

    const applied = await applyApprovedRuntimeUpgrade(pkg.pypiPackage, parsed.data.targetVersion);
    const entry = await recordRuntimeHistory({
      componentId: pkg.id,
      packageName: pkg.pypiPackage,
      action: applied.ok ? 'approve_upgrade' : 'failed',
      fromVersion: applied.fromVersion ?? fromVersion,
      toVersion: parsed.data.targetVersion,
      status: applied.ok ? 'succeeded' : 'failed',
      message: `${applied.message}${parsed.data.note ? ` Note: ${parsed.data.note}` : ''}`,
      actorEmail: actor.user.email,
    });

    await writeAuditLog({
      tenantId: null,
      actorEmail: actor.user.email,
      action: applied.ok ? 'RUNTIME_UPGRADE_APPLIED' : 'RUNTIME_UPGRADE_FAILED',
      resourceType: 'runtime_package',
      resourceId: pkg.pypiPackage,
      summary: `${applied.ok ? 'Applied' : 'Failed'} ${pkg.displayName} upgrade target ${parsed.data.targetVersion} (from ${fromVersion ?? 'not installed'}).`,
    });

    if (!applied.ok) {
      sendError(res, 500, applied.message);
      return;
    }

    const notifications = await listRuntimeNotifications();
    for (const notification of notifications) {
      if (notification.componentId === pkg.id && notification.status === 'unread') {
        await updateRuntimeNotificationStatus(notification.id, 'approved').catch(() => undefined);
      }
    }

    res.json({ historyEntry: entry, installedVersion: applied.installedVersion, restartRequired: true });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to approve runtime upgrade.');
  }
});

enterpriseRouter.post('/runtime/updates/:id/rollback', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'settings:manage');
    if (!actor) return;
    const componentId = String(req.params.id ?? '').trim();
    const pkg = RUNTIME_PACKAGES.find((p) => p.id === componentId);
    if (!pkg) {
      sendError(res, 404, 'Runtime component not found.');
      return;
    }
    if (!pkg.supportsRollback) {
      sendError(res, 409, `${pkg.displayName} does not support rollback.`);
      return;
    }
    const parsed = runtimeRollbackSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendError(res, 400, 'Invalid rollback payload.');
      return;
    }
    const inspection = await inspectLocalPythonRuntime(true);
    const installedVersion = inspection.packages[pkg.pypiPackage] ?? null;
    const history = await listRuntimeHistory(pkg.id);
    const previousTarget = parsed.data.targetVersion
      ?? history.find((entry) => entry.fromVersion && entry.fromVersion !== installedVersion)?.fromVersion
      ?? null;
    if (!previousTarget) {
      sendError(res, 409, `No previous installed version is recorded for ${pkg.displayName}.`);
      return;
    }
    if (installedVersion && previousTarget === installedVersion) {
      sendError(res, 409, `${pkg.displayName} is already at ${installedVersion}.`);
      return;
    }

    const applied = await applyApprovedRuntimeUpgrade(pkg.pypiPackage, previousTarget);
    const entry = await recordRuntimeHistory({
      componentId: pkg.id,
      packageName: pkg.pypiPackage,
      action: 'rollback',
      fromVersion: applied.fromVersion ?? installedVersion,
      toVersion: previousTarget,
      status: applied.ok ? 'rolled_back' : 'failed',
      message: `${applied.message}${parsed.data.note ? ` Note: ${parsed.data.note}` : ''}`,
      actorEmail: actor.user.email,
    });
    await writeAuditLog({
      tenantId: null,
      actorEmail: actor.user.email,
      action: applied.ok ? 'RUNTIME_ROLLBACK_APPLIED' : 'RUNTIME_ROLLBACK_FAILED',
      resourceType: 'runtime_package',
      resourceId: pkg.pypiPackage,
      summary: `${applied.ok ? 'Restored' : 'Failed to restore'} ${pkg.displayName} to ${previousTarget} (from ${installedVersion ?? 'not installed'}).`,
    });
    if (!applied.ok) {
      sendError(res, 500, applied.message);
      return;
    }
    res.json({ historyEntry: entry, installedVersion: applied.installedVersion, restartRequired: true });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to roll back the runtime package.');
  }
});

enterpriseRouter.get('/runtime/release-check', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'runtime:read');
    if (!actor) return;
    const currentVersion = process.env.MERIDIAN_APP_VERSION?.trim() || '0.0.0';
    const repo = process.env.MERIDIAN_RELEASE_REPO?.trim() || 'MoslehKeykhosravi/ETL-Platform';
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Meridian-ETL-Platform',
      ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
    };
    try {
      const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 404) {
        res.json({
          source: 'github',
          repository: repo,
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          releaseName: null,
          releaseNotes: null,
          publishedAt: null,
          htmlUrl: `https://github.com/${repo}/releases`,
          error: 'No GitHub release is published for this repository yet.',
        });
        return;
      }
      if (!response.ok) {
        res.json({
          source: 'github',
          repository: repo,
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          releaseName: null,
          releaseNotes: null,
          publishedAt: null,
          htmlUrl: `https://github.com/${repo}/releases`,
          error: `GitHub Releases returned HTTP ${response.status}.`,
        });
        return;
      }
      const release = await response.json() as {
        tag_name?: string;
        name?: string;
        body?: string;
        published_at?: string;
        html_url?: string;
      };
      const latestVersion = (release.tag_name ?? '').replace(/^v/i, '') || null;
      const updateAvailable = isUpdateAvailable(currentVersion, latestVersion);
      res.json({
        source: 'github',
        repository: repo,
        currentVersion,
        latestVersion,
        updateAvailable,
        releaseName: release.name ?? latestVersion,
        releaseNotes: release.body ?? null,
        publishedAt: release.published_at ?? null,
        htmlUrl: release.html_url ?? `https://github.com/${repo}/releases`,
        error: null,
      });
    } catch (error) {
      res.json({
        source: 'github',
        repository: repo,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseName: null,
        releaseNotes: null,
        publishedAt: null,
        htmlUrl: `https://github.com/${repo}/releases`,
        error: error instanceof Error ? error.message : 'GitHub Releases could not be reached.',
      });
    }
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to check application releases.');
  }
});

enterpriseRouter.get('/runtime/notifications', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'runtime:read');
    if (!actor) return;
    const data = await buildRuntimePackageStatuses(false);
    const notifications = (await listRuntimeNotifications()).map((notification) => {
      const pkg = data.packages.find((item) => item.id === notification.componentId);
      return withRuntimeDisplayName({
        ...notification,
        installedVersion: pkg?.installedVersion ?? notification.installedVersion,
      });
    }) as RuntimeNotificationDTO[];
    res.json({ notifications, packages: data.packages });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load runtime notifications.');
  }
});

enterpriseRouter.patch('/runtime/notifications/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'settings:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid notification id.');
      return;
    }
    const parsed = updateNotificationSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid notification status.');
      return;
    }
    const updated = await updateRuntimeNotificationStatus(id, parsed.data.status);
    if (!updated) {
      sendError(res, 404, 'Notification not found.');
      return;
    }
    res.json({ notification: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update notification.');
  }
});

// ---------- Visual Pipeline Designer Graphs ----------

enterpriseRouter.get('/pipelines/:id/graph', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'pipeline:read');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.id);
    if (!pipelineId) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const [pipe] = await db
      .select({ id: pipelines.id, tenantId: pipelines.tenantId })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const graph = await getPipelineGraph(pipelineId);
    res.json({ graph });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load pipeline graph.');
  }
});

enterpriseRouter.put('/pipelines/:id/graph', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'pipeline:write');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.id);
    if (!pipelineId) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const [pipe] = await db
      .select({ id: pipelines.id, tenantId: pipelines.tenantId })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const parsed = savePipelineGraphSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid pipeline graph payload.');
      return;
    }

    const result = await savePipelineGraph({
      pipelineId,
      nodes: parsed.data.nodes as PipelineNodeDef[],
      edges: parsed.data.edges as PipelineEdgeDef[],
      viewport: parsed.data.viewport,
      actorEmail: actor.user.email,
    });
    if (!result) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }

    await writeAuditLog({
      tenantId: result.graph.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_GRAPH_SAVED',
      resourceType: 'pipeline',
      resourceId: String(pipelineId),
      summary: `Saved DAG graph v${result.graph.versionNumber} (${parsed.data.nodes.length} nodes, ${parsed.data.edges.length} edges).`,
    });

    res.json(result);
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to save pipeline graph.');
  }
});

enterpriseRouter.post('/pipelines/:id/graph/validate', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'pipeline:read');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.id);
    if (!pipelineId) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const [pipe] = await db
      .select({ id: pipelines.id, tenantId: pipelines.tenantId })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const parsed = savePipelineGraphSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid graph payload.');
      return;
    }
    const nodes = parsed.data.nodes as PipelineNodeDef[];
    const edges = parsed.data.edges as PipelineEdgeDef[];
    const validation = validatePipelineGraph({ nodes, edges });
    const executionPlan = validation.valid ? compileExecutionPlan({ nodes, edges }) : null;
    res.json({ validation, executionPlan });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to validate graph.');
  }
});

enterpriseRouter.post('/pipelines/:id/graph/auto-layout', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'pipeline:read');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.id);
    if (!pipelineId) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const [pipe] = await db
      .select({ id: pipelines.id, tenantId: pipelines.tenantId })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const parsed = savePipelineGraphSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid graph payload.');
      return;
    }
    const nodes = autoLayoutGraph({
      nodes: parsed.data.nodes as PipelineNodeDef[],
      edges: parsed.data.edges as PipelineEdgeDef[],
    });
    res.json({ nodes });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to auto-layout graph.');
  }
});

// ---------- Pipeline Schedules ----------

enterpriseRouter.get('/schedules', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'schedule:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const schedules = await listPipelineSchedules(tenantId, actor.tenantScope);
    res.json({ schedules });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list schedules.');
  }
});

enterpriseRouter.get('/schedules/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'schedule:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid schedule id.');
      return;
    }
    const schedule = await getPipelineScheduleById(id);
    if (!schedule) {
      sendError(res, 404, 'Schedule not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, schedule.tenantId)) {
      denyTenant(res);
      return;
    }
    res.json({ schedule });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load schedule.');
  }
});

enterpriseRouter.patch('/schedules/:id/status', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'schedule:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid schedule id.');
      return;
    }
    const parsed = updateScheduleStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'enabled boolean is required.');
      return;
    }
    const existing = await getPipelineScheduleById(id);
    if (!existing) {
      sendError(res, 404, 'Schedule not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, existing.tenantId)) {
      denyTenant(res);
      return;
    }
    const updated = await updatePipelineScheduleEnabled(id, parsed.data.enabled, actor.user.email);
    if (!updated) {
      sendError(res, 404, 'Schedule not found.');
      return;
    }

    let airflowSync: { configured: boolean; ok: boolean; message: string } = {
      configured: false,
      ok: false,
      message: 'No Airflow DAG ID assigned.',
    };
    if (updated.airflowDagId) {
      const af = await setAirflowDagPaused(updated.airflowDagId, !updated.enabled);
      airflowSync = {
        configured: af.status !== 'not_configured',
        ok: af.ok,
        message: af.message,
      };
    }

    await writeAuditLog({
      tenantId: updated.tenantId,
      actorEmail: actor.user.email,
      action: updated.enabled ? 'SCHEDULE_ENABLED' : 'SCHEDULE_DISABLED',
      resourceType: 'schedule',
      resourceId: String(id),
      summary: `${updated.enabled ? 'Enabled' : 'Disabled'} schedule for pipeline ${updated.pipelineName ?? updated.pipelineId}.`,
    });

    res.json({ schedule: updated, airflowSync });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update schedule status.');
  }
});

enterpriseRouter.get('/pipelines/:id/schedule', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'schedule:read');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.id);
    if (!pipelineId) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const [pipe] = await db
      .select({ id: pipelines.id, tenantId: pipelines.tenantId })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const schedule = await getPipelineSchedule(pipelineId);
    res.json({ schedule });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load pipeline schedule.');
  }
});

enterpriseRouter.put('/pipelines/:id/schedule', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'schedule:write');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.id);
    if (!pipelineId) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const [pipe] = await db
      .select({ id: pipelines.id, tenantId: pipelines.tenantId })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const parsed = savePipelineScheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid schedule configuration.');
      return;
    }

    const validation = validateScheduleConfig(parsed.data);
    if (!validation.valid) {
      sendError(res, 400, validation.errors[0] ?? 'Invalid schedule configuration.');
      return;
    }

    const saved = await savePipelineSchedule(pipelineId, parsed.data, actor.user.email);
    if (!saved) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }

    await writeAuditLog({
      tenantId: saved.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_SCHEDULE_UPDATED',
      resourceType: 'pipeline',
      resourceId: String(pipelineId),
      summary: `Updated schedule (${saved.mode}, enabled=${saved.enabled}, cron=${saved.cronExpression ?? 'none'}, tz=${saved.timezone}).`,
    });

    res.json({ schedule: saved });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to save pipeline schedule.');
  }
});

enterpriseRouter.delete('/schedules/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'schedule:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid schedule id.');
      return;
    }
    const existing = await getPipelineScheduleById(id);
    if (!existing) {
      sendError(res, 404, 'Schedule not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, existing.tenantId)) {
      denyTenant(res);
      return;
    }

    const deleted = await deletePipelineSchedule(id);
    if (!deleted) {
      sendError(res, 404, 'Schedule not found.');
      return;
    }

    if (existing.airflowDagId) {
      await setAirflowDagPaused(existing.airflowDagId, true);
    }

    await writeAuditLog({
      tenantId: existing.tenantId,
      actorEmail: actor.user.email,
      action: 'SCHEDULE_DELETED',
      resourceType: 'schedule',
      resourceId: String(id),
      summary: `Removed schedule for pipeline ${existing.pipelineName ?? existing.pipelineId}.`,
    });

    res.json({ deletedId: id });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to delete schedule.');
  }
});

// ---------- Node-Level Executions & Cancel ----------

enterpriseRouter.get('/executions/:id/nodes', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'execution:read');
    if (!actor) return;
    const executionId = parseOptionalId(req.params.id);
    if (!executionId) {
      sendError(res, 400, 'Invalid execution id.');
      return;
    }
    const [exec] = await db
      .select({ id: pipelineExecutions.id, tenantId: pipelineExecutions.tenantId })
      .from(pipelineExecutions)
      .where(eq(pipelineExecutions.id, executionId))
      .limit(1);
    if (!exec) {
      sendError(res, 404, 'Execution not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, exec.tenantId)) {
      denyTenant(res);
      return;
    }
    const nodes = await listNodeExecutions(executionId);
    res.json({ executionId, nodes });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load node executions.');
  }
});

enterpriseRouter.post('/executions/:id/cancel', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'execution:cancel');
    if (!actor) return;
    const executionId = parseOptionalId(req.params.id);
    if (!executionId) {
      sendError(res, 400, 'Invalid execution id.');
      return;
    }
    const [exec] = await db
      .select({ id: pipelineExecutions.id, tenantId: pipelineExecutions.tenantId })
      .from(pipelineExecutions)
      .where(eq(pipelineExecutions.id, executionId))
      .limit(1);
    if (!exec) {
      sendError(res, 404, 'Execution not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, exec.tenantId)) {
      denyTenant(res);
      return;
    }
    const updated = await cancelExecutionRecord(executionId, actor.user.email);
    if (!updated) {
      sendError(res, 404, 'Execution not found.');
      return;
    }
    await writeAuditLog({
      tenantId: updated.tenantId,
      actorEmail: actor.user.email,
      action: 'EXECUTION_CANCELLED',
      resourceType: 'execution',
      resourceId: updated.executionCode,
      summary: `Requested cancellation of execution ${updated.executionCode}.`,
    });
    res.json({ execution: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to cancel execution.');
  }
});

enterpriseRouter.delete('/executions/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'execution:cancel');
    if (!actor) return;
    const executionId = parseOptionalId(req.params.id);
    if (!executionId) {
      sendError(res, 400, 'Invalid execution id.');
      return;
    }
    const [exec] = await db
      .select({
        id: pipelineExecutions.id,
        tenantId: pipelineExecutions.tenantId,
        executionCode: pipelineExecutions.executionCode,
        status: pipelineExecutions.status,
      })
      .from(pipelineExecutions)
      .where(eq(pipelineExecutions.id, executionId))
      .limit(1);
    if (!exec) {
      sendError(res, 404, 'Execution not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, exec.tenantId)) {
      denyTenant(res);
      return;
    }

    const result = await deleteQueuedExecution(executionId);
    if (!result.ok && result.reason === 'not_found') {
      sendError(res, 404, 'Execution not found.');
      return;
    }
    if (!result.ok) {
      sendError(res, 409, `Only queued executions can be removed. Current status is "${result.status}".`);
      return;
    }

    await writeAuditLog({
      tenantId: exec.tenantId,
      actorEmail: actor.user.email,
      action: 'EXECUTION_REMOVED',
      resourceType: 'execution',
      resourceId: exec.executionCode,
      summary: `Removed queued execution ${exec.executionCode}.`,
    });
    res.json({ deletedId: executionId });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to remove execution.');
  }
});

// ---------- Data Quality Quarantine & Idempotent Targeted Reprocessing ----------

enterpriseRouter.get('/data-quality/quarantine', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const records = await listQuarantinedRecords({
      tenantId,
      scope: actor.tenantScope,
      pipelineId: parseOptionalId(req.query.pipelineId),
      status: typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined,
      errorCode: typeof req.query.errorCode === 'string' && req.query.errorCode ? req.query.errorCode : undefined,
      search: typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined,
    });
    res.json({ records, total: records.length });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load quarantined records.');
  }
});

enterpriseRouter.get('/data-quality/quarantine/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid quarantine record id.');
      return;
    }
    const record = await getQuarantinedRecordById(id);
    if (!record) {
      sendError(res, 404, 'Quarantined record not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, record.tenantId)) {
      denyTenant(res);
      return;
    }
    res.json({ record });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load quarantined record.');
  }
});

enterpriseRouter.post('/data-quality/quarantine/:id/correct', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid quarantine record id.');
      return;
    }
    const existingRecord = await getQuarantinedRecordById(id);
    if (!existingRecord) {
      sendError(res, 404, 'Quarantined record not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, existingRecord.tenantId)) {
      denyTenant(res);
      return;
    }
    const parsed = correctQuarantinedRecordSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid correction payload.');
      return;
    }
    const result = await correctQuarantinedRecord(
      id,
      parsed.data.correctedPayload,
      parsed.data.note,
      actor.user.email,
      parsed.data.markStatus,
    );
    if (!result) {
      sendError(res, 404, 'Quarantined record not found.');
      return;
    }
    await writeAuditLog({
      tenantId: result.record!.tenantId,
      actorEmail: actor.user.email,
      action: 'QUARANTINE_RECORD_CORRECTED',
      resourceType: 'quarantined_record',
      resourceId: String(id),
      summary: `Corrected fields (${result.diff.map((d) => d.field).join(', ') || 'none'}) on record ${result.record!.businessKey}. Original payload preserved.`,
    });
    res.json(result);
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to save correction.');
  }
});

enterpriseRouter.post('/data-quality/quarantine/:id/reprocess', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid quarantine record id.');
      return;
    }
    const existingRecord = await getQuarantinedRecordById(id);
    if (!existingRecord) {
      sendError(res, 404, 'Quarantined record not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, existingRecord.tenantId)) {
      denyTenant(res);
      return;
    }
    const parsed = reprocessQuarantinedRecordSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendError(res, 400, 'Invalid reprocessing options.');
      return;
    }
    const result = await reprocessQuarantinedRecord(id, parsed.data.strategy, actor.user.email);
    if (!result) {
      sendError(res, 404, 'Quarantined record not found.');
      return;
    }
    await writeAuditLog({
      tenantId: result.record!.tenantId,
      actorEmail: actor.user.email,
      action: result.ok ? 'QUARANTINE_RECORD_REPROCESSED' : 'QUARANTINE_REPROCESS_BLOCKED',
      resourceType: 'quarantined_record',
      resourceId: String(id),
      summary: result.ok
        ? `Idempotent ${parsed.data.strategy} reprocessing succeeded for ${result.record!.businessKey} without full source extraction.`
        : `Reprocessing did not apply for ${result.record!.businessKey}: ${result.reason}`,
    });
    res.status(result.ok ? 200 : 409).json(result);
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to reprocess record.');
  }
});

enterpriseRouter.get('/data-quality/reports', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const report = await getDataQualityReports(tenantId, actor.tenantScope);
    res.json({ report });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load data quality report.');
  }
});
