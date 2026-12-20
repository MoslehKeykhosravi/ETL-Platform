import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, GitBranch, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_GIT_CONFIG, DEMO_PIPELINES, DEMO_VERSIONS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import {
  buildPipelineGitManifest,
  validateGitRepositoryConfig,
  type GitConfigDTO,
} from '../../shared/lib/phase6-release';
import type { PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function GitIntegrationSection({ pipelines }: { pipelines: PipelineDTO[] }) {
  const { isLiveMode, locale, notify } = useApp();
  const [config, setConfig] = useState<GitConfigDTO>(DEMO_GIT_CONFIG);
  const [provider, setProvider] = useState<GitConfigDTO['provider']>(DEMO_GIT_CONFIG.provider);
  const [repoUrl, setRepoUrl] = useState(DEMO_GIT_CONFIG.repoUrl);
  const [branch, setBranch] = useState(DEMO_GIT_CONFIG.branch);
  const [rootPath, setRootPath] = useState(DEMO_GIT_CONFIG.rootPath);
  const [token, setToken] = useState('');
  const [autoSyncOnPublish, setAutoSyncOnPublish] = useState(DEMO_GIT_CONFIG.autoSyncOnPublish);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const availablePipelines = pipelines.length > 0 ? pipelines : DEMO_PIPELINES;
  const [exportPipelineId, setExportPipelineId] = useState<number>(availablePipelines[0]?.id ?? 1);
  const [manifestData, setManifestData] = useState<{
    filePath: string;
    checksum: string;
    content: string;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    if (!isLiveMode) {
      setConfig(DEMO_GIT_CONFIG);
      return;
    }
    try {
      const res = await apiRequest<{ config: GitConfigDTO }>('/git/config');
      setConfig(res.config);
      setProvider(res.config.provider);
      setRepoUrl(res.config.repoUrl);
      setBranch(res.config.branch);
      setRootPath(res.config.rootPath);
      setAutoSyncOnPublish(res.config.autoSyncOnPublish);
    } catch {
      setConfig(DEMO_GIT_CONFIG);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const localPreview = useMemo(() => {
    const pipe = availablePipelines.find((p) => p.id === exportPipelineId) ?? availablePipelines[0];
    if (!pipe) return null;
    const latestVer = DEMO_VERSIONS.find((v) => v.pipelineId === pipe.id);
    return buildPipelineGitManifest(
      {
        name: pipe.name,
        description: pipe.description,
        environment: pipe.environment,
        extractionMode: pipe.extractionStrategy,
        sourceTable: pipe.sourceTable,
        targetTable: pipe.destinationTable,
        scheduleCron: pipe.scheduleCron,
        watermarkColumn: pipe.watermarkColumn,
        configJson: (latestVer?.definitionJson as Record<string, unknown> | undefined) ?? {},
      },
      pipe.currentVersion ?? 1,
      rootPath || 'pipelines',
    );
  }, [availablePipelines, exportPipelineId, rootPath]);

  const handlePreviewManifest = async () => {
    if (!isLiveMode) {
      if (localPreview) {
        setManifestData({
          filePath: localPreview.filePath,
          checksum: localPreview.checksum,
          content: localPreview.content,
        });
      }
      return;
    }
    try {
      const res = await apiRequest<{ filePath: string; checksum: string; content: string }>(
        `/git/export/${exportPipelineId}`,
      );
      setManifestData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate manifest.', 'error');
    }
  };

  useEffect(() => {
    if (!isLiveMode && localPreview) {
      setManifestData({
        filePath: localPreview.filePath,
        checksum: localPreview.checksum,
        content: localPreview.content,
      });
    }
  }, [isLiveMode, localPreview]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const check = validateGitRepositoryConfig({ repoUrl, branch, rootPath });
    if (!check.valid) {
      setFormError(check.reason);
      return;
    }
    if (!isLiveMode) {
      notify('Preview mode: Sign in with Google to save Git repository configuration and encrypt PATs.', 'warning');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ config: GitConfigDTO }>('/git/config', {
        method: 'PUT',
        body: JSON.stringify({
          provider,
          repoUrl: check.normalized.repoUrl,
          branch: check.normalized.branch,
          rootPath: check.normalized.rootPath,
          token: token.trim() || undefined,
          autoSyncOnPublish,
        }),
      });
      setConfig(res.config);
      setToken('');
      notify('GitOps repository settings saved securely.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save Git configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearToken = async () => {
    if (!isLiveMode) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ config: GitConfigDTO }>('/git/config', {
        method: 'PUT',
        body: JSON.stringify({
          provider,
          repoUrl,
          branch,
          rootPath,
          clearToken: true,
          autoSyncOnPublish,
        }),
      });
      setConfig(res.config);
      notify('Stored Git access token cleared.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to clear token.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    if (!isLiveMode) {
      notify('Preview mode: Sign in to run Git repository sync validation.', 'warning');
      return;
    }
    setSyncing(true);
    try {
      const res = await apiRequest<{ configured: boolean; status: string; message: string; config: GitConfigDTO }>(
        '/git/sync',
        { method: 'POST' },
      );
      setConfig(res.config);
      notify(res.message, res.configured ? 'info' : 'warning');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Git sync check failed.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleDownload = () => {
    if (!manifestData) return;
    const blob = new Blob([manifestData.content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = manifestData.filePath.split('/').pop() ?? 'pipeline-manifest.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      <div className="xl:col-span-6 space-y-4">
        <Panel
          title="Git Repository Configuration"
          subtitle="HTTPS-only GitOps target with AES-256-GCM encrypted personal access token storage."
          action={
            <Button variant="secondary" onClick={handleSync} disabled={syncing}>
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Test / Sync
            </Button>
          }
        >
          <form onSubmit={handleSave} className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <GitBranch className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span>Sync Status</span>
              </div>
              <StatusLabel status={config.lastSyncStatus} />
            </div>

            {config.lastSyncMessage && (
              <p className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                {config.lastSyncMessage}
                {config.lastSyncAt && (
                  <span className="block text-[11px] text-slate-400 mt-1">
                    Last checked {formatDateTime(config.lastSyncAt, locale)}
                  </span>
                )}
              </p>
            )}

            {formError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Git Provider">
                <select
                  className={inputClass}
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as GitConfigDTO['provider'])}
                >
                  <option value="github">GitHub</option>
                  <option value="gitlab">GitLab</option>
                  <option value="azure_devops">Azure DevOps</option>
                  <option value="generic">Generic HTTPS Git</option>
                </select>
              </Field>
              <Field label="Target Branch">
                <input
                  required
                  className={`${inputClass} font-mono`}
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                />
              </Field>
            </div>

            <Field label="Repository URL (HTTPS)">
              <input
                required
                className={`${inputClass} font-mono`}
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/org/dataops-pipelines"
              />
            </Field>

            <Field label="Manifests Folder Path">
              <input
                className={`${inputClass} font-mono`}
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder="pipelines"
              />
            </Field>

            <Field
              label={
                config.hasToken
                  ? `Access Token (Stored: ${config.tokenPreview})`
                  : 'Personal Access Token (Write-only, encrypted at rest)'
              }
            >
              <div className="flex gap-2">
                <input
                  type="password"
                  autoComplete="new-password"
                  className={`${inputClass} font-mono flex-1`}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={config.hasToken ? 'Enter new token to rotate' : 'ghp_...'}
                />
                {config.hasToken && (
                  <Button type="button" variant="secondary" onClick={handleClearToken} disabled={saving}>
                    Clear
                  </Button>
                )}
              </div>
            </Field>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSyncOnPublish}
                onChange={(e) => setAutoSyncOnPublish(e.target.checked)}
                className="rounded border-slate-300"
              />
              Queue manifest export check automatically when publishing a pipeline version
            </label>

            <div className="flex items-center justify-between pt-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                Secrets are redacted from exported manifests
              </span>
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Configuration'}
              </Button>
            </div>
          </form>
        </Panel>
      </div>

      <div className="xl:col-span-6">
        <Panel
          title="GitOps Pipeline Manifest"
          subtitle="Deterministic, secret-redacted JSON specification ready for commit."
          action={
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={handlePreviewManifest}>
                Generate
              </Button>
              <Button variant="secondary" onClick={handleDownload} disabled={!manifestData}>
                <Download className="w-3.5 h-3.5" />
                Download
              </Button>
            </div>
          }
        >
          <div className="p-5 space-y-4">
            <Field label="Pipeline to Export">
              <select
                className={inputClass}
                value={exportPipelineId}
                onChange={(e) => setExportPipelineId(Number(e.target.value))}
              >
                {availablePipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code} · v{p.currentVersion})
                  </option>
                ))}
              </select>
            </Field>

            {manifestData ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                  <span className="break-all">{manifestData.filePath}</span>
                  <span className="whitespace-nowrap">checksum: {manifestData.checksum.slice(0, 16)}</span>
                </div>
                <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4 text-[11px] leading-relaxed font-mono whitespace-pre-wrap break-words overflow-x-auto max-h-[380px]">
                  {manifestData.content}
                </pre>
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-8 text-center">
                Select a pipeline and click Generate to inspect its GitOps manifest.
              </p>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
