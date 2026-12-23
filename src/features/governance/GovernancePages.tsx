import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, GitBranch, Send, Trash2 } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_ALERT_CHANNELS, DEMO_PIPELINES, DEMO_VERSIONS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import { ContractsSection } from './ContractsSection';
import { GitIntegrationSection } from './GitIntegrationSection';
import { LineageSection } from './LineageSection';
import { PromotionsSection } from './PromotionsSection';
import {
  maskAlertTarget,
  validateAlertTarget,
  type AlertChannelDTO,
  type AlertChannelType,
  type AlertEventType,
} from '../../shared/lib/phase4-ops';
import type { NotificationFeedItemDTO, PipelineDTO, PipelineVersionDTO } from '../../shared/types/platform';
import { notifyNotificationsChanged } from '../../shared/lib/notification-events';
import { useTableState } from '../../shared/lib/use-table-state';
import { Button } from '../../shared/ui/Button';
import {
  ActionIconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEntityGrid,
  TableEntityGridCard,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TableRow,
  AddActionButton,
  RefreshIconButton,
  TableExportBar,
  TablePagination,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { VersionDiffViewer } from '../pipelines/VersionDiffViewer';

const ALERT_EVENT_OPTIONS: Array<{ value: AlertEventType; label: string }> = [
  { value: 'execution_failed', label: 'Execution Failed' },
  { value: 'schema_drift_breaking', label: 'Breaking Schema Drift' },
  { value: 'sla_breach', label: 'SLA Breach' },
  { value: 'worker_offline', label: 'Worker Offline' },
  { value: 'quality_rule_failed', label: 'Quality Rule Failed' },
];

export function NotificationsPage() {
  const { isLiveMode, locale, notify, t, can, navigate, activeTenantId } = useApp();
  const canManageAlerts = can('alerts:manage');
  const [feed, setFeed] = useState<NotificationFeedItemDTO[]>([]);
  const [inboxLoading, setInboxLoading] = useState(true);
  const [channels, setChannels] = useState<AlertChannelDTO[]>(() =>
    isLiveMode ? [] : DEMO_ALERT_CHANNELS,
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [form, setForm] = useState<{
    name: string;
    channelType: AlertChannelType;
    target: string;
    events: AlertEventType[];
  }>({
    name: '',
    channelType: 'slack',
    target: '',
    events: ['execution_failed', 'schema_drift_breaking'],
  });
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canManageAlerts) {
      setChannels([]);
      return;
    }
    if (!isLiveMode) {
      setChannels(DEMO_ALERT_CHANNELS);
      return;
    }
    try {
      const res = await apiRequest<{ channels: AlertChannelDTO[] }>('/alerts/channels');
      setChannels(res.channels);
    } catch {
      setChannels([]);
    }
  }, [canManageAlerts, isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleEvent = (evt: AlertEventType) => {
    setForm((prev) => ({
      ...prev,
      events: prev.events.includes(evt) ? prev.events.filter((e) => e !== evt) : [...prev.events, evt],
    }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (form.name.trim().length < 2) {
      setFormError('Enter a descriptive channel name (at least 2 characters).');
      return;
    }
    const targetCheck = validateAlertTarget(form.channelType, form.target);
    if (!targetCheck.valid) {
      setFormError(targetCheck.reason ?? 'Invalid target.');
      return;
    }
    if (form.events.length === 0) {
      setFormError('Select at least one alert event subscription.');
      return;
    }

    if (!isLiveMode) {
      const localChannel: AlertChannelDTO = {
        id: `ach_preview_${Date.now()}`,
        name: form.name.trim(),
        channelType: form.channelType,
        targetMasked: maskAlertTarget(form.channelType, form.target),
        enabled: true,
        events: form.events,
        lastStatus: 'untested',
        lastMessage: 'Preview only — sign in with Google to encrypt and persist in PostgreSQL.',
        lastSentAt: null,
        createdAt: new Date().toISOString(),
      };
      setChannels((prev) => [localChannel, ...prev]);
      setDialogOpen(false);
      setForm({ name: '', channelType: 'slack', target: '', events: ['execution_failed', 'schema_drift_breaking'] });
      notify('Added channel in preview mode. Sign in to encrypt and store in PostgreSQL.', 'warning');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ channel: AlertChannelDTO }>('/alerts/channels', {
        method: 'POST',
        body: JSON.stringify({ ...form, enabled: true }),
      });
      setChannels((prev) => [res.channel, ...prev]);
      setDialogOpen(false);
      setForm({ name: '', channelType: 'slack', target: '', events: ['execution_failed', 'schema_drift_breaking'] });
      notify(`Encrypted and saved ${res.channel.channelType} channel "${res.channel.name}".`, 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create alert channel.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (ch: AlertChannelDTO) => {
    if (!isLiveMode) {
      notify('Preview mode: Sign in with Google to send a live test notification.', 'warning');
      return;
    }
    setTestingId(ch.id);
    try {
      const res = await apiRequest<{
        channel: AlertChannelDTO | null;
        delivery: { ok: boolean; status: AlertChannelDTO['lastStatus']; message: string };
      }>(`/alerts/channels/${encodeURIComponent(ch.id)}/test`, { method: 'POST' });
      if (res.channel) {
        setChannels((prev) => prev.map((item) => (item.id === ch.id ? res.channel! : item)));
      }
      notify(res.delivery.message, res.delivery.ok ? 'success' : 'warning');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Test notification failed.', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (ch: AlertChannelDTO) => {
    if (!isLiveMode) {
      setChannels((prev) => prev.filter((item) => item.id !== ch.id));
      notify(`Removed "${ch.name}" from preview.`, 'info');
      return;
    }
    try {
      await apiRequest(`/alerts/channels/${encodeURIComponent(ch.id)}`, { method: 'DELETE' });
      setChannels((prev) => prev.filter((item) => item.id !== ch.id));
      notify(`Deleted alert channel "${ch.name}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete alert channel.', 'error');
    }
  };

  const loadInbox = useCallback(async () => {
    if (!isLiveMode) {
      setFeed([]);
      setInboxLoading(false);
      return;
    }
    setInboxLoading(true);
    try {
      const qs = typeof activeTenantId === 'number' ? `?tenantId=${encodeURIComponent(String(activeTenantId))}` : '';
      const feedRes = await apiRequest<{ items: NotificationFeedItemDTO[] }>(`/notifications/feed${qs}`);
      setFeed(feedRes.items ?? []);
    } catch {
      setFeed([]);
    } finally {
      setInboxLoading(false);
    }
  }, [activeTenantId, isLiveMode]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  const unreadCount = feed.filter((item) => !item.read).length;
  const channelTable = useTableState({
    rows: channels,
    searchText: (row) => `${row.id} ${row.name} ${row.channelType} ${row.targetMasked} ${row.events.join(' ')}`,
    sortValue: (row, key) => {
      if (key === 'id') return row.id;
      if (key === 'name') return row.name;
      if (key === 'type') return row.channelType;
      if (key === 'target') return row.targetMasked;
      if (key === 'delivery') return row.lastSentAt ?? row.lastStatus;
      return row.events.join(', ');
    },
    initialSort: 'name',
  });

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="ALERTING & DELIVERY"
        title={t.nav.notifications}
        description="Notification history, runtime update alerts, and outbound delivery channels in one place."
        counts={unreadCount > 0 ? [{ count: unreadCount, label: 'unread', tone: 'amber' }] : undefined}
        icon={Bell}
      />

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Notification History"
            subtitle="Execution, connection, schedule, and runtime alerts for this workspace."
            actions={<RefreshIconButton label="Refresh notifications" onClick={() => void loadInbox()} />}
          />
        }
      >
        {inboxLoading ? (
          <p className="px-4 py-8 text-center text-xs text-ink-muted">Loading notification history…</p>
        ) : feed.length === 0 ? (
          <EmptyState title="No notifications" description="New alerts will appear here as the workspace runs." icon={Bell} />
        ) : (
          <div className="divide-y divide-line-subtle">
            {feed.map((item) => (
              <div key={item.id} className={`px-4 py-3 flex flex-wrap items-start justify-between gap-3 ${item.read ? '' : 'bg-accent-soft/40'}`}>
                <button
                  type="button"
                  onClick={() => {
                    void apiRequest(`/notifications/feed/${encodeURIComponent(item.id)}/read`, { method: 'PATCH' }).then(() => {
                      void loadInbox();
                      notifyNotificationsChanged();
                    });
                    if (item.route) navigate(item.route as Parameters<typeof navigate>[0]);
                  }}
                  className="min-w-0 flex-1 text-start hover:bg-surface-hover cursor-pointer"
                >
                  <p className="text-sm font-medium text-ink">{item.title}</p>
                  <p className="text-xs text-ink-muted mt-0.5">{item.message}</p>
                  <p className="text-[10px] font-mono text-ink-subtle mt-1">{formatDateTime(item.timestamp, locale)}</p>
                </button>
                {item.resourceType === 'runtime_update' && !item.read && can('settings:manage') && item.resourceId != null && (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="secondary" onClick={() => void apiRequest(`/runtime/notifications/${item.resourceId}`, { method: 'PATCH', body: JSON.stringify({ status: 'reviewed' }) }).then(() => { void loadInbox(); notifyNotificationsChanged(); })}>
                      Review
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void apiRequest(`/runtime/notifications/${item.resourceId}`, { method: 'PATCH', body: JSON.stringify({ status: 'dismissed' }) }).then(() => { void loadInbox(); notifyNotificationsChanged(); })}>
                      Dismiss
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </TableContainer>

      {canManageAlerts && (
      <>
      <SectionHero
        eyebrow="DELIVERY CHANNELS"
        title="Alert Channels"
        description="Encrypted webhook targets for Slack, Microsoft Teams, email relay, and custom HTTPS alert receivers."
        counts={channels.length > 0 ? [{ count: channels.length, label: channels.length === 1 ? 'channel' : 'channels', tone: 'violet' }] : undefined}
        icon={Bell}
      />

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Configured Alert Channels"
            searchValue={channelTable.search}
            onSearchChange={channelTable.onSearchChange}
            searchPlaceholder="Search channels..."
            viewMode={viewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={
              <>
                <AddActionButton icon={Bell} label="Add Channel" onClick={() => setDialogOpen(true)} />
                <RefreshIconButton label="Refresh alert channels" onClick={() => void load()} />
              </>
            }
          />
        }
        footer={
          channelTable.filtered.length > 0 ? (
            <TablePagination
              page={channelTable.page}
              pageSize={channelTable.pageSize}
              totalItems={channelTable.filtered.length}
              onPageChange={channelTable.setPage}
              onPageSizeChange={channelTable.setPageSize}
              exportLabel="Export displayed alert channels"
              onExport={() =>
                downloadTableCsv(
                  'alert-channels',
                  ['ID', 'Channel', 'Type', 'Target', 'Events'],
                  channelTable.pageRows.map((ch) => [ch.id, ch.name, ch.channelType, ch.targetMasked, ch.events.join('; ')]),
                )
              }
            />
          ) : undefined
        }
      >
        {channels.length === 0 ? (
          <EmptyState
            title="No outbound alert channels configured"
            description="Add a Slack, Teams, email, or HTTPS webhook receiver to route Meridian alerts."
            icon={Bell}
            action={
              <AddActionButton icon={Bell} label="Add Channel" onClick={() => setDialogOpen(true)} />
            }
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {channelTable.pageRows.map((ch) => (
              <TableEntityGridCard
                key={ch.id}
                title={ch.name}
                subtitle={`${ch.id} · ${ch.channelType}`}
                meta={
                  <>
                    <p className="font-mono text-ink-muted truncate">{ch.targetMasked}</p>
                    <p className="text-ink-muted truncate">{ch.events.join(', ')}</p>
                  </>
                }
              />
            ))}
          </TableEntityGrid>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[120px]" sortDir={channelTable.sortKey === 'id' ? channelTable.sortDir : null} onSort={() => channelTable.toggleSort('id')}>ID</TableHeaderCell>
                <TableHeaderCell sortDir={channelTable.sortKey === 'name' ? channelTable.sortDir : null} onSort={() => channelTable.toggleSort('name')}>Channel</TableHeaderCell>
                <TableHeaderCell sortDir={channelTable.sortKey === 'type' ? channelTable.sortDir : null} onSort={() => channelTable.toggleSort('type')}>Type</TableHeaderCell>
                <TableHeaderCell sortDir={channelTable.sortKey === 'target' ? channelTable.sortDir : null} onSort={() => channelTable.toggleSort('target')}>Target (Masked)</TableHeaderCell>
                <TableHeaderCell sortDir={channelTable.sortKey === 'events' ? channelTable.sortDir : null} onSort={() => channelTable.toggleSort('events')}>Subscribed Events</TableHeaderCell>
                <TableHeaderCell sortDir={channelTable.sortKey === 'delivery' ? channelTable.sortDir : null} onSort={() => channelTable.toggleSort('delivery')}>Last Delivery</TableHeaderCell>
                <TableHeaderCell align="end">Actions</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {channelTable.pageRows.length === 0 ? (
                <TableState colSpan={7}>No alert channels match this search.</TableState>
              ) : channelTable.pageRows.map((ch) => (
                <TableRow key={ch.id}>
                  <TableIdCell id={ch.id} prefix="" className="w-[120px] max-w-[140px] truncate" />
                  <TableCell className="max-w-[220px]">
                    <p className="text-xs font-medium text-ink truncate" title={ch.name}>{ch.name}</p>
                    {ch.lastMessage && (
                      <p className="text-[11px] text-ink-muted mt-0.5 truncate" title={ch.lastMessage}>{ch.lastMessage}</p>
                    )}
                  </TableCell>
                  <TableCell className="text-xs uppercase font-medium text-ink-secondary whitespace-nowrap">
                    {ch.channelType}
                  </TableCell>
                  <TableCell mono className="text-xs text-ink-secondary max-w-[200px] truncate">
                    <span title={ch.targetMasked}>{ch.targetMasked}</span>
                  </TableCell>
                  <TableCell mono className="text-[11px] text-ink-muted max-w-[220px] truncate">
                    <span title={ch.events.join(', ')}>{ch.events.join(', ')}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusLabel status={ch.lastStatus} />
                    {ch.lastSentAt && (
                      <p className="text-[11px] tabular-nums text-ink-subtle mt-0.5">
                        {formatDateTime(ch.lastSentAt, locale)}
                      </p>
                    )}
                  </TableCell>
                  <TableCell align="end" className="whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <ActionIconButton
                        label={testingId === ch.id ? 'Sending test' : `Send test to ${ch.name}`}
                        disabled={testingId === ch.id}
                        onClick={() => handleTest(ch)}
                      >
                        <Send className="w-3.5 h-3.5" strokeWidth={1.65} />
                      </ActionIconButton>
                      <ActionIconButton
                        tone="danger"
                        label={`Remove ${ch.name}`}
                        onClick={() => handleDelete(ch)}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
                      </ActionIconButton>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      <Panel title="Built-In & Relay Delivery Requirements">
        <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          <li className="px-5 py-3.5 flex items-center justify-between gap-4">
            <div>
              <p className="font-medium text-slate-900 dark:text-slate-100">In-App Notifications</p>
              <p className="text-slate-500 mt-0.5">Active inside the Control Plane toast stream.</p>
            </div>
            <StatusLabel status="connected" />
          </li>
          <li className="px-5 py-3.5 flex items-center justify-between gap-4">
            <div>
              <p className="font-medium text-slate-900 dark:text-slate-100">Email Relay Webhook</p>
              <p className="text-slate-500 mt-0.5">
                Configure <span className="font-mono">SMTP_WEBHOOK_URL</span> in server environment to dispatch outbound emails.
              </p>
            </div>
            <StatusLabel status="not_configured" />
          </li>
        </ul>
      </Panel>

      <Dialog
        open={dialogOpen}
        title="Add Alert Channel"
        description="Webhook URLs and email recipients are encrypted at rest with AES-256-GCM and never returned in plaintext."
        onClose={() => setDialogOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          <Field label="Channel Name" htmlFor="alert-name">
            <input
              id="alert-name"
              className={inputClass}
              placeholder="e.g. Meridian Slack Incidents"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="Channel Type" htmlFor="alert-type">
            <select
              id="alert-type"
              className={inputClass}
              value={form.channelType}
              onChange={(e) => setForm({ ...form, channelType: e.target.value as AlertChannelType })}
            >
              <option value="slack">Slack Incoming Webhook</option>
              <option value="teams">Microsoft Teams Webhook</option>
              <option value="email">Email Recipient (via SMTP_WEBHOOK_URL)</option>
              <option value="webhook">Custom HTTPS Webhook</option>
            </select>
          </Field>
          <Field
            label={form.channelType === 'email' ? 'Recipient Email Address' : 'HTTPS Webhook URL'}
            htmlFor="alert-target"
          >
            <input
              id="alert-target"
              type={form.channelType === 'email' ? 'email' : 'url'}
              className={inputClass}
              placeholder={
                form.channelType === 'email'
                  ? 'oncall@company.example'
                  : 'https://hooks.slack.com/services/...'
              }
              value={form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
            />
          </Field>
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Event Subscriptions</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ALERT_EVENT_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={form.events.includes(opt.value)}
                    onChange={() => toggleEvent(opt.value)}
                    className="rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? 'Encrypting...' : 'Save Channel'}
            </Button>
          </div>
        </form>
      </Dialog>
      </>
      )}
    </div>
  );
}

export function LineagePage() {
  return <LineageSection />;
}

export function ContractsPage() {
  return <ContractsSection />;
}

export function VersionControlPage() {
  const { isLiveMode, locale, notify, t, can } = useApp();
  const canPublish = can('pipeline:publish');
  const canManageGit = can('settings:manage');
  const [activeTab, setActiveTab] = useState<'diff' | 'git' | 'promotions'>('diff');
  const [versions, setVersions] = useState<PipelineVersionDTO[]>(() =>
    isLiveMode ? [] : DEMO_VERSIONS,
  );
  const [pipelines, setPipelines] = useState<PipelineDTO[]>(() =>
    isLiveMode ? [] : DEMO_PIPELINES,
  );
  const [selectedPipelineId, setSelectedPipelineId] = useState<number>(() =>
    isLiveMode ? 0 : (DEMO_PIPELINES[0]?.id ?? 1),
  );
  const [restoring, setRestoring] = useState(false);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');

  const load = () => {
    if (!isLiveMode) {
      setVersions(DEMO_VERSIONS);
      setPipelines(DEMO_PIPELINES);
      return;
    }
    Promise.all([
      apiRequest<{ versions: PipelineVersionDTO[] }>('/pipeline-versions'),
      apiRequest<{ pipelines: PipelineDTO[] }>('/pipelines'),
    ])
      .then(([vRes, pRes]) => {
        setVersions(vRes.versions);
        setPipelines(pRes.pipelines);
        if (pRes.pipelines[0] && !pRes.pipelines.some((p) => p.id === selectedPipelineId)) {
          setSelectedPipelineId(pRes.pipelines[0].id);
        }
      })
      .catch(() => {
        setVersions([]);
        setPipelines([]);
      });
  };

  useEffect(() => {
    load();
  }, [isLiveMode]);

  const pipelineMap = useMemo(() => new Map(pipelines.map((p) => [p.id, p])), [pipelines]);
  const versionTable = useTableState({
    rows: versions,
    searchText: (row) => {
      const pipe = pipelineMap.get(row.pipelineId);
      return `${row.id} ${pipe?.code ?? ''} ${row.versionNumber} ${row.lifecycleState} ${row.changeSummary}`;
    },
    sortValue: (row, key) => {
      if (key === 'id') return row.id;
      if (key === 'pipeline') return `${pipelineMap.get(row.pipelineId)?.code ?? ''} ${row.versionNumber}`;
      if (key === 'lifecycle') return row.lifecycleState;
      if (key === 'summary') return row.changeSummary;
      return row.publishedAt ?? row.createdAt;
    },
    initialSort: 'id',
    initialDir: 'desc',
  });
  const activePipeline = pipelineMap.get(selectedPipelineId);
  const activeVersions = useMemo(
    () => versions.filter((v) => v.pipelineId === selectedPipelineId),
    [versions, selectedPipelineId],
  );

  const handleRestore = async (versionNumber: number) => {
    if (!activePipeline) return;
    if (!isLiveMode) {
      notify(
        `Preview mode: Sign in with Google to restore ${activePipeline.code} from v${versionNumber}.`,
        'warning',
      );
      return;
    }
    setRestoring(true);
    try {
      const res = await apiRequest<{ version: PipelineVersionDTO }>(
        `/pipelines/${activePipeline.id}/rollback`,
        {
          method: 'POST',
          body: JSON.stringify({
            sourceVersionNumber: versionNumber,
            changeSummary: `Restored from v${versionNumber} in Version Control.`,
          }),
        },
      );
      notify(`Created immutable version v${res.version.versionNumber} for ${activePipeline.code}.`, 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to restore version.', 'error');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow="Change Governance"
        title={t.nav.versions}
        description="Immutable pipeline snapshots, GitOps repository sync, and gated environment promotions."
        countLabel={visibleCountLabel([{ count: versions.length, singular: 'snapshot' }])}
        icon={GitBranch}
        actions={
          activeTab === 'diff' && pipelines.length > 0 ? (
            <select
              aria-label="Select pipeline to compare versions"
              value={selectedPipelineId}
              onChange={(e) => setSelectedPipelineId(Number(e.target.value))}
              className="h-[38px] rounded-[var(--gradian-radius-control)] border border-white/15 bg-white/10 backdrop-blur-sm px-3 text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-violet-400/50"
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#14151B] text-white">
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-surface-muted border border-line/80 rounded-full w-fit">
        {[
          { id: 'diff', label: 'Version Diff' },
          ...(canManageGit ? [{ id: 'git', label: 'Git Integration' }] : []),
          { id: 'promotions', label: 'Promotion Approvals' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as 'diff' | 'git' | 'promotions')}
            className={`h-8 px-3.5 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap transition-all duration-150 ${
              activeTab === tab.id
                ? 'bg-surface text-ink shadow-[0_1px_4px_rgba(16,17,22,0.09)] dark:bg-[#232838] dark:text-white'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'git' ? (
        <GitIntegrationSection pipelines={pipelines} />
      ) : activeTab === 'promotions' ? (
        <PromotionsSection pipelines={pipelines} onPromoted={load} />
      ) : (
        <>
          <Panel title={activePipeline ? `Version Diff · ${activePipeline.code}` : 'Version Diff'}>
            <div className="p-5">
              <VersionDiffViewer
                versions={activeVersions}
                pipelineCode={activePipeline?.code}
                onRestoreVersion={canPublish ? handleRestore : undefined}
                restoring={restoring}
              />
            </div>
          </Panel>

          <TableContainer
            toolbar={
              <TableToolbar
                className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                title="Immutable Snapshot Ledger"
                subtitle="Published and draft pipeline version history."
                searchValue={versionTable.search}
                onSearchChange={versionTable.onSearchChange}
                searchPlaceholder="Search versions..."
                viewMode={viewMode === 'grid' ? 'grid' : 'list'}
                onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
              />
            }
            footer={
              versionTable.filtered.length > 0 ? (
                <TablePagination
                  page={versionTable.page}
                  pageSize={versionTable.pageSize}
                  totalItems={versionTable.filtered.length}
                  onPageChange={versionTable.setPage}
                  onPageSizeChange={versionTable.setPageSize}
                  exportLabel="Export displayed versions"
                  onExport={() =>
                    downloadTableCsv(
                      'pipeline-versions',
                      ['ID', 'Pipeline', 'Version', 'Lifecycle', 'Summary', 'Published'],
                      versionTable.pageRows.map((v) => [
                        v.id,
                        pipelineMap.get(v.pipelineId)?.code ?? v.pipelineId,
                        v.versionNumber,
                        v.lifecycleState,
                        v.changeSummary,
                        v.publishedAt ?? v.createdAt,
                      ]),
                    )
                  }
                />
              ) : undefined
            }
          >
            {versions.length === 0 ? (
              <EmptyState
                title="No pipeline versions recorded"
                description="Save or publish a pipeline to create immutable snapshot records."
                icon={GitBranch}
              />
            ) : viewMode === 'grid' ? (
              <TableEntityGrid>
                {versionTable.pageRows.map((v) => {
                  const pipe = pipelineMap.get(v.pipelineId);
                  return (
                    <TableEntityGridCard
                      key={v.id}
                      selected={v.pipelineId === selectedPipelineId}
                      onClick={() => setSelectedPipelineId(v.pipelineId)}
                      title={`${pipe?.code ?? `Pipeline #${v.pipelineId}`} · v${v.versionNumber}`}
                      subtitle={`#${v.id}`}
                      status={<StatusLabel status={v.lifecycleState} />}
                      meta={
                        <>
                          <p className="text-ink-secondary truncate" title={v.changeSummary}>{v.changeSummary}</p>
                          <p className="font-mono text-ink-muted">{formatDateTime(v.publishedAt ?? v.createdAt, locale)}</p>
                        </>
                      }
                    />
                  );
                })}
              </TableEntityGrid>
            ) : (
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell className="w-[76px]" sortDir={versionTable.sortKey === 'id' ? versionTable.sortDir : null} onSort={() => versionTable.toggleSort('id')}>ID</TableHeaderCell>
                    <TableHeaderCell sortDir={versionTable.sortKey === 'pipeline' ? versionTable.sortDir : null} onSort={() => versionTable.toggleSort('pipeline')}>Pipeline / Version</TableHeaderCell>
                    <TableHeaderCell sortDir={versionTable.sortKey === 'lifecycle' ? versionTable.sortDir : null} onSort={() => versionTable.toggleSort('lifecycle')}>Lifecycle</TableHeaderCell>
                    <TableHeaderCell sortDir={versionTable.sortKey === 'summary' ? versionTable.sortDir : null} onSort={() => versionTable.toggleSort('summary')}>Summary</TableHeaderCell>
                    <TableHeaderCell align="end" sortDir={versionTable.sortKey === 'published' ? versionTable.sortDir : null} onSort={() => versionTable.toggleSort('published')}>Published</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {versionTable.pageRows.length === 0 ? (
                    <TableState colSpan={5}>No versions match this search.</TableState>
                  ) : versionTable.pageRows.map((v) => {
                    const pipe = pipelineMap.get(v.pipelineId);
                    return (
                      <TableRow
                        key={v.id}
                        interactive
                        selected={v.pipelineId === selectedPipelineId}
                        onClick={() => setSelectedPipelineId(v.pipelineId)}
                      >
                        <TableIdCell id={v.id} />
                        <TableCell mono className="text-ink whitespace-nowrap">
                          {pipe?.code ?? `Pipeline #${v.pipelineId}`} · v{v.versionNumber}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <StatusLabel status={v.lifecycleState} />
                        </TableCell>
                        <TableCell className="text-xs text-ink-secondary max-w-[360px] truncate">
                          <span title={v.changeSummary}>{v.changeSummary}</span>
                        </TableCell>
                        <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                          {formatDateTime(v.publishedAt ?? v.createdAt, locale)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </TableContainer>
        </>
      )}
    </div>
  );
}
