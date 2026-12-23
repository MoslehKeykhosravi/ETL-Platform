import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bookmark,
  Building2,
  ChevronRight,
  Clock,
  Database,
  Download,
  FolderSearch,
  GitBranch,
  RotateCcw,
  BadgeCheck,
  Upload,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Area,
  AreaChart,
} from 'recharts';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatCompactNumber, formatDateTime, formatDuration, formatNumber } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import type { DashboardSummaryDTO, ExecutionDTO, PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TableContainer,
  TablePagination,
  TableRow,
  TableScroll,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { IconBadge } from '../../shared/ui/IconBadge';
import { KpiCard } from '../../shared/ui/KpiCard';
import { Panel } from '../../shared/ui/Panel';
import { SelectDropdown } from '../../shared/ui/SelectDropdown';
import { SEMANTIC_TONES } from '../../shared/ui/semantic-colors';
import { Skeleton } from '../../shared/ui/Skeleton';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function DashboardPage() {
  const {
    t,
    locale,
    navigate,
    infrastructure,
    theme,
    user,
    profile,
    isPlatformAdmin,
    accessibleTenants,
    activeTenantId,
    setActiveTenantId,
  } = useApp();

  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>('all');
  const [liveSummary, setLiveSummary] = useState<DashboardSummaryDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
    apiRequest<{ pipelines: PipelineDTO[] }>(`/pipelines${tenantQuery}`)
      .then((res) => {
        if (!active) return;
        setPipelines(res.pipelines ?? []);
        setSelectedPipelineId((prev) => {
          if (prev === 'all') return 'all';
          return res.pipelines.some((p) => String(p.id) === prev) ? prev : 'all';
        });
      })
      .catch(() => {
        if (active) setPipelines([]);
      });
    return () => {
      active = false;
    };
  }, [activeTenantId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (typeof activeTenantId === 'number') params.set('tenantId', String(activeTenantId));
    if (selectedPipelineId !== 'all') params.set('pipelineId', selectedPipelineId);
    const query = params.toString() ? `?${params.toString()}` : '';

    apiRequest<DashboardSummaryDTO>(`/dashboard/summary${query}`)
      .then((data) => {
        if (!active) return;
        setLiveSummary(data);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeTenantId, selectedPipelineId]);

  const kpis = liveSummary?.kpis ?? {
    totalTenants: 0,
    activeTenants: 0,
    totalConnections: 0,
    healthyConnections: 0,
    totalPipelines: 0,
    activePipelines: 0,
    runningExecutions: 0,
    succeededExecutions: 0,
    failedExecutions: 0,
    queuedExecutions: 0,
    recordsExtracted: 0,
    recordsLoaded: 0,
    recordsRejected: 0,
    avgDurationMs: 0,
    avgFreshnessMinutes: null,
  };

  const trends = useMemo(() => liveSummary?.trends ?? [], [liveSummary?.trends]);
  const hasTrendData = trends.some(
    (pt) => pt.succeeded > 0 || pt.failed > 0 || pt.extracted > 0 || pt.loaded > 0,
  );

  const recentExecutions = liveSummary?.recentExecutions ?? [];
  const recentExecutionsTable = useTableState<
    ExecutionDTO,
    'id' | 'execution' | 'pipeline' | 'status' | 'rows' | 'duration'
  >({
    rows: recentExecutions,
    searchText: (exe) =>
      `${exe.id} ${exe.executionCode} ${exe.pipelineName ?? ''} ${exe.pipelineCode ?? ''} ${exe.pipelineId} ${exe.status}`,
    sortValue: (exe, key) => {
      if (key === 'id') return exe.id;
      if (key === 'execution') return exe.executionCode;
      if (key === 'pipeline') return exe.pipelineName ?? exe.pipelineCode ?? String(exe.pipelineId);
      if (key === 'status') return exe.status;
      if (key === 'rows') return exe.rowsLoaded;
      return exe.durationMs ?? 0;
    },
    initialSort: 'id',
    initialDir: 'desc',
  });
  const recentChanges = liveSummary?.recentSchemaChanges ?? [];
  const recentAudit = liveSummary?.recentAudit ?? [];
  const infraRows = liveSummary?.infrastructure ?? infrastructure;

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1D2230' : '#E2E8F0';
  const tooltipBg = theme === 'dark' ? '#0F1118' : '#FFFFFF';
  const tooltipBorder = theme === 'dark' ? '#262D40' : '#E2E8F0';

  const canFilterTenant = isPlatformAdmin || accessibleTenants.length > 1;
  const hasActiveFilter =
    (isPlatformAdmin && activeTenantId !== 'all') || selectedPipelineId !== 'all';

  const rawName = profile?.displayName || profile?.username || user?.username || 'Operator';
  const firstName = rawName.trim().split(/\s+/)[0] || rawName;
  const activeTenantLabel =
    activeTenantId === 'all' && isPlatformAdmin
      ? 'All Tenants'
      : accessibleTenants.find((item) => item.id === activeTenantId)?.name ?? 'Workspace';
  const totalRuns =
    kpis.succeededExecutions +
    kpis.failedExecutions +
    kpis.queuedExecutions +
    kpis.runningExecutions;
  const showInitialSkeleton = loading && !liveSummary;

  return (
    <div className="space-y-5">
      {/* Dark Obsidian Welcome Hero Banner */}
      <section className="dashboard-hero-obsidian rounded-[28px] p-6 sm:p-8 text-white soft-surface-card border border-white/[0.06] overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 xl:col-span-8 space-y-5 min-w-0">
            <div className="space-y-2">
              <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-white/55 tabular-nums">
                {locale === 'fa' ? 'فضای کاری شما' : 'YOUR WORKSPACE'}
                {kpis.totalPipelines > 0
                  ? ` · ${formatNumber(kpis.totalPipelines, locale)} ${locale === 'fa' ? 'پایپ‌لاین' : 'pipelines'}`
                  : ''}
                {kpis.totalConnections > 0
                  ? ` · ${formatNumber(kpis.totalConnections, locale)} ${locale === 'fa' ? 'اتصال' : 'connections'}`
                  : ''}
              </p>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white leading-tight">
                {locale === 'fa' ? `خوش آمدید، ${firstName}` : `Welcome back, ${firstName}`}
              </h2>
              <p className="text-xs sm:text-sm text-white/65 max-w-xl leading-relaxed">
                {t.dashboard.subtitle}
              </p>
            </div>

            {/* Translucent Dark Quick-Action Pill Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('pipelines')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/18 border border-white/12 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <IconBadge icon={GitBranch} tone="green" size="xs" onDark interactive />
                <span>{t.nav.pipelines}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('connections')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/18 border border-white/12 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <IconBadge icon={Database} tone="violet" size="xs" onDark interactive />
                <span>{t.nav.connections}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('catalog')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/18 border border-white/12 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <IconBadge icon={FolderSearch} tone="cyan" size="xs" onDark interactive />
                <span>{t.nav.catalog}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('executions')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/18 border border-white/12 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <IconBadge icon={Activity} tone="amber" size="xs" onDark interactive />
                <span>{t.nav.executions}</span>
              </button>
            </div>
          </div>

          {/* Right Frosted Inset Snapshot Panel (real PostgreSQL data) */}
          <div className="lg:col-span-5 xl:col-span-4">
            <div className="rounded-2xl bg-white/[0.06] backdrop-blur-md border border-white/10 p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-white/55">
                  {locale === 'fa' ? 'وضعیت زنده' : 'Live Snapshot'}
                </span>
                <span className="text-[11px] font-medium text-white/80 truncate max-w-[140px]">
                  {activeTenantLabel}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-black/25 border border-white/[0.06] p-3">
                  <p className="text-[11px] text-white/55">Healthy Links</p>
                  <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-white">
                    {formatNumber(kpis.healthyConnections, locale)}
                    <span className="text-xs font-normal text-white/45">
                      /{formatNumber(kpis.totalConnections, locale)}
                    </span>
                  </p>
                </div>
                <div className="rounded-xl bg-black/25 border border-white/[0.06] p-3">
                  <p className="text-[11px] text-white/55">Active Runs</p>
                  <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-white">
                    {formatNumber(kpis.runningExecutions, locale)}
                    <span className="text-xs font-normal text-white/45">
                      {' '}of {formatNumber(totalRuns, locale)}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1 border-t border-white/[0.08] text-white/70">
                <span className="tabular-nums">
                  {formatNumber(kpis.succeededExecutions, locale)} succeeded ·{' '}
                  {formatNumber(kpis.failedExecutions, locale)} failed
                </span>
                <span className="font-mono text-white/50 text-[11px]">
                  {formatDuration(kpis.avgDurationMs)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Gradian Workspace Row (Active Executions amber-glow card + Shortcuts card) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <button
          type="button"
          onClick={() => navigate('executions')}
          className="lg:col-span-4 gradian-card-glow-amber border border-line/85 rounded-[var(--gradian-radius-card)] p-5 soft-surface-card soft-surface-card-hover text-start flex flex-col justify-between gap-4 cursor-pointer group hover:border-amber-300/80 dark:hover:border-amber-500/40"
        >
          <div className={`w-10 h-10 rounded-full flex items-center justify-center transition-[transform,box-shadow] duration-200 ease-out group-hover:scale-110 group-hover:-translate-y-0.5 group-hover:shadow-[0_10px_18px_-12px_rgba(16,17,22,0.45)] ${SEMANTIC_TONES.amber.iconCircle} ${SEMANTIC_TONES.amber.iconColor}`}>
            <Activity className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
              {locale === 'fa' ? 'اجراهای فعال' : 'ACTIVE RUNS'}
            </p>
            <div className="flex items-end justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span className="text-[36px] font-light tracking-tight text-ink tabular-nums leading-none">
                  {formatNumber(kpis.runningExecutions + kpis.queuedExecutions, locale)}
                </span>
                <span className="text-xs text-ink-muted">
                  {locale === 'fa' ? 'در حال پردازش' : 'in queue / running'}
                </span>
              </div>
              <ChevronRight
                className="w-4 h-4 text-ink-subtle group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors shrink-0 rtl:rotate-180"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            </div>
          </div>
        </button>

        <div className="lg:col-span-8 bg-surface border border-line/85 rounded-[var(--gradian-radius-card)] p-5 soft-surface-card flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Bookmark className="w-4 h-4 text-ink-muted" strokeWidth={1.7} aria-hidden="true" />
              <div className="leading-tight">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                  {locale === 'fa' ? 'میانبرها' : 'SHORTCUTS'}
                </p>
                <p className="text-[13.5px] font-semibold text-ink">
                  {locale === 'fa' ? 'دسترسی سریع ماژول‌ها' : 'Workspace Bookmarks'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              { id: 'pipelines' as const, label: t.nav.pipelines, meta: `${formatNumber(kpis.totalPipelines, locale)} total`, icon: GitBranch, tone: SEMANTIC_TONES.violet },
              { id: 'connections' as const, label: t.nav.connections, meta: `${formatNumber(kpis.healthyConnections, locale)} healthy`, icon: Database, tone: SEMANTIC_TONES.blue },
              { id: 'quality' as const, label: t.nav.quality, meta: `${formatCompactNumber(kpis.recordsRejected, locale)} rejected`, icon: BadgeCheck, tone: SEMANTIC_TONES.teal },
              { id: 'catalog' as const, label: t.nav.catalog, meta: `${formatNumber(recentChanges.length, locale)} drift items`, icon: FolderSearch, tone: SEMANTIC_TONES.cyan },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[14px] border border-line-subtle bg-surface-subtle hover:bg-surface-hover hover:border-[var(--gradian-primary-border)] transition-all duration-150 cursor-pointer group text-start"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-[transform,box-shadow] duration-200 ease-out group-hover:scale-110 group-hover:-translate-y-0.5 group-hover:shadow-[0_10px_18px_-12px_rgba(16,17,22,0.45)] ${item.tone.iconCircle}`}>
                      <Icon className={`w-4 h-4 ${item.tone.iconColor}`} strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 leading-tight">
                      <p className="text-[13px] font-medium text-ink truncate">{item.label}</p>
                      <p className="text-[11px] text-ink-muted tabular-nums truncate mt-0.5">{item.meta}</p>
                    </div>
                  </div>
                  <ChevronRight
                    className="w-3.5 h-3.5 text-ink-subtle group-hover:text-violet-600 dark:group-hover:text-violet-400 shrink-0 transition-colors rtl:rotate-180"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Compact Filter Toolbar with Custom Gradian Popover Dropdowns */}
      <div className="bg-surface border border-line/85 rounded-[var(--gradian-radius-card)] soft-surface-card px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[13.5px] font-semibold tracking-tight text-ink">
            {t.dashboard.title}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canFilterTenant && (
            <SelectDropdown
              size="sm"
              ariaLabel="Filter dashboard by tenant"
              value={activeTenantId === 'all' ? 'all' : String(activeTenantId ?? 'all')}
              onChange={(val) => {
                setActiveTenantId(val === 'all' ? 'all' : Number(val));
                setSelectedPipelineId('all');
              }}
              options={[
                ...(isPlatformAdmin ? [{ value: 'all', label: 'All Tenants' }] : []),
                ...accessibleTenants.map((tenant) => ({
                  value: String(tenant.id),
                  label: tenant.name,
                })),
              ]}
              className="min-w-[160px]"
            />
          )}
          <SelectDropdown
            size="sm"
            ariaLabel="Filter dashboard by pipeline"
            value={selectedPipelineId}
            onChange={(val) => setSelectedPipelineId(val)}
            options={[
              { value: 'all', label: 'All Pipelines' },
              ...pipelines.map((p) => ({ value: String(p.id), label: p.name })),
            ]}
            className="min-w-[170px]"
          />
          {hasActiveFilter && (
            <Button
              size="sm"
              variant="outlineAccent"
              onClick={() => {
                if (isPlatformAdmin) setActiveTenantId('all');
                setSelectedPipelineId('all');
              }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {showInitialSkeleton ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Loading metrics">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-[#0F1118] border border-slate-200/75 dark:border-[#1D2230] rounded-[20px] p-4.5 space-y-3 soft-surface-card"
            >
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-7 w-16" />
              <Skeleton className="h-3 w-32" />
            </div>
          ))}
        </div>
      ) : (
        <div className={`grid grid-cols-2 lg:grid-cols-4 gap-4 ${loading ? 'opacity-70 transition-opacity' : ''}`}>
          <KpiCard
            label={t.dashboard.kpiTenants}
            value={formatNumber(kpis.totalTenants, locale)}
            detail={`${formatNumber(kpis.activeTenants, locale)} active`}
            icon={Building2}
            tone="indigo"
            onClick={() => navigate('tenants')}
          />
          <KpiCard
            label={t.dashboard.kpiConnections}
            value={formatNumber(kpis.totalConnections, locale)}
            detail={`${formatNumber(kpis.healthyConnections, locale)} healthy`}
            icon={Database}
            tone="blue"
            onClick={() => navigate('connections')}
          />
          <KpiCard
            label={t.dashboard.kpiPipelines}
            value={formatNumber(kpis.totalPipelines, locale)}
            detail={`${formatNumber(kpis.activePipelines, locale)} published / scheduled`}
            icon={GitBranch}
            tone="violet"
            onClick={() => navigate('pipelines')}
          />
          <KpiCard
            label={t.dashboard.kpiExecutions}
            value={formatNumber(totalRuns, locale)}
            detail={`${kpis.succeededExecutions} ok · ${kpis.failedExecutions} failed · ${kpis.queuedExecutions} queued`}
            icon={Activity}
            tone="green"
            onClick={() => navigate('executions')}
          />
          <KpiCard
            label={t.dashboard.kpiExtracted}
            value={formatCompactNumber(kpis.recordsExtracted, locale)}
            detail={`${formatNumber(kpis.recordsExtracted, locale)} rows`}
            icon={Download}
            tone="sky"
            onClick={() => navigate('executions')}
          />
          <KpiCard
            label={t.dashboard.kpiLoaded}
            value={formatCompactNumber(kpis.recordsLoaded, locale)}
            detail={`${formatNumber(kpis.recordsLoaded, locale)} rows`}
            icon={Upload}
            tone="teal"
            onClick={() => navigate('executions')}
          />
          <KpiCard
            label={t.dashboard.kpiRejected}
            value={formatCompactNumber(kpis.recordsRejected, locale)}
            detail="Quarantined by quality rules"
            icon={AlertTriangle}
            tone="red"
            onClick={() => navigate('quality')}
          />
          <KpiCard
            label={t.dashboard.kpiDuration}
            value={formatDuration(kpis.avgDurationMs)}
            detail={kpis.avgFreshnessMinutes ? `~${kpis.avgFreshnessMinutes}m freshness` : 'Awaiting worker runs'}
            icon={Clock}
            tone="cyan"
            onClick={() => navigate('monitoring')}
          />
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel
          title={t.dashboard.trendsTitle}
          subtitle="Aggregated 7-day execution outcomes from PostgreSQL"
          action={
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-violet-700" aria-hidden="true" />
                OK
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-600" aria-hidden="true" />
                Failed
              </span>
            </div>
          }
        >
          <div className="p-5 h-64 flex items-center justify-center" dir="ltr">
            {hasTrendData ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trends}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="bucket" tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      border: `1px solid ${tooltipBorder}`,
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="succeeded" name="Succeeded" fill="#7C3AED" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="failed" name="Failed" fill="#E11D48" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-slate-500 text-center">
                No execution outcomes recorded in the last 7 days for this filter.
              </p>
            )}
          </div>
        </Panel>

        <Panel
          title={t.dashboard.throughputTitle}
          subtitle="Live extracted vs. loaded rows from PostgreSQL"
          action={
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-violet-700" aria-hidden="true" />
                Extracted
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-emerald-600" aria-hidden="true" />
                Loaded
              </span>
            </div>
          }
        >
          <div className="p-5 h-64 flex items-center justify-center" dir="ltr">
            {hasTrendData ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trends}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="bucket" tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      border: `1px solid ${tooltipBorder}`,
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="extracted"
                    name="Extracted Rows"
                    stroke="#7C3AED"
                    fill="#7C3AED"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="loaded"
                    name="Loaded Rows"
                    stroke="#06B6D4"
                    fill="none"
                    strokeDasharray="5 4"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-slate-500 text-center">
                No row volume metrics recorded in the last 7 days for this filter.
              </p>
            )}
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Panel title={t.dashboard.recentExecutions} className="xl:col-span-2">
          <TableContainer
            className="!border-0 !shadow-none !bg-transparent"
            toolbar={
              <TableToolbar
                className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0 !px-5 !pt-4 !pb-0"
                searchValue={recentExecutionsTable.search}
                onSearchChange={recentExecutionsTable.onSearchChange}
                searchPlaceholder="Search recent executions..."
              />
            }
            footer={
              recentExecutions.length > 0 ? (
                <TablePagination
                  page={recentExecutionsTable.page}
                  pageSize={recentExecutionsTable.pageSize}
                  totalItems={recentExecutionsTable.filtered.length}
                  onPageChange={recentExecutionsTable.setPage}
                  onPageSizeChange={recentExecutionsTable.setPageSize}
                  exportLabel="Export displayed executions"
                  onExport={() =>
                    downloadTableCsv(
                      'dashboard-recent-executions',
                      ['ID', 'Execution', 'Pipeline', 'Status', 'Rows Loaded', 'Duration'],
                      recentExecutionsTable.pageRows.map((exe) => [
                        exe.id,
                        exe.executionCode,
                        exe.pipelineName ?? exe.pipelineCode ?? `#${exe.pipelineId}`,
                        exe.status,
                        exe.rowsLoaded,
                        exe.durationMs,
                      ]),
                    )
                  }
                />
              ) : undefined
            }
          >
            <TableScroll>
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell
                      className="w-[76px]"
                      sortDir={recentExecutionsTable.sortKey === 'id' ? recentExecutionsTable.sortDir : null}
                      onSort={() => recentExecutionsTable.toggleSort('id')}
                    >
                      ID
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={recentExecutionsTable.sortKey === 'execution' ? recentExecutionsTable.sortDir : null}
                      onSort={() => recentExecutionsTable.toggleSort('execution')}
                    >
                      Execution
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={recentExecutionsTable.sortKey === 'pipeline' ? recentExecutionsTable.sortDir : null}
                      onSort={() => recentExecutionsTable.toggleSort('pipeline')}
                    >
                      Pipeline
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={recentExecutionsTable.sortKey === 'status' ? recentExecutionsTable.sortDir : null}
                      onSort={() => recentExecutionsTable.toggleSort('status')}
                    >
                      Status
                    </TableHeaderCell>
                    <TableHeaderCell
                      align="end"
                      sortDir={recentExecutionsTable.sortKey === 'rows' ? recentExecutionsTable.sortDir : null}
                      onSort={() => recentExecutionsTable.toggleSort('rows')}
                    >
                      Rows Loaded
                    </TableHeaderCell>
                    <TableHeaderCell
                      align="end"
                      sortDir={recentExecutionsTable.sortKey === 'duration' ? recentExecutionsTable.sortDir : null}
                      onSort={() => recentExecutionsTable.toggleSort('duration')}
                    >
                      Duration
                    </TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {recentExecutions.length === 0 ? (
                    <TableState colSpan={6}>
                      No executions recorded in PostgreSQL yet for this filter.
                    </TableState>
                  ) : recentExecutionsTable.pageRows.length === 0 ? (
                    <TableState colSpan={6}>No executions match this search.</TableState>
                  ) : (
                    recentExecutionsTable.pageRows.map((exe) => (
                      <TableRow
                        key={exe.id}
                        interactive
                        onClick={() => navigate('executions')}
                      >
                        <TableIdCell id={exe.id} />
                        <TableCell mono className="text-ink whitespace-nowrap">
                          {exe.executionCode}
                        </TableCell>
                        <TableCell className="truncate max-w-[200px]">
                          {exe.pipelineName ?? exe.pipelineCode ?? `#${exe.pipelineId}`}
                        </TableCell>
                        <TableCell>
                          <StatusLabel status={exe.status} />
                        </TableCell>
                        <TableCell align="end" mono>
                          {formatNumber(exe.rowsLoaded, locale)}
                        </TableCell>
                        <TableCell align="end" mono className="text-ink-muted">
                          {formatDuration(exe.durationMs)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableScroll>
          </TableContainer>
        </Panel>

        <Panel
          title={t.dashboard.infraTitle}
          subtitle="Live control-plane service probes"
          action={
            <button
              type="button"
              onClick={() => navigate('infrastructure')}
              className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
            >
              Details
            </button>
          }
        >
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {infraRows.map((svc) => (
              <li key={svc.id} className="px-5 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {svc.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {svc.plane}
                  </p>
                </div>
                <StatusLabel status={svc.status} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title={t.dashboard.schemaDrift}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {recentChanges.length === 0 ? (
              <li className="px-5 py-8 text-center text-xs text-slate-500">
                No schema changes detected yet.
              </li>
            ) : (
              recentChanges.map((change) => (
                <li key={change.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 font-mono truncate">
                      {change.schemaName}.{change.tableName}
                      {change.columnName ? `.${change.columnName}` : ''}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {change.changeType.replace(/_/g, ' ')}
                      {change.previousDefinition && ` · ${change.previousDefinition} → ${change.newDefinition}`}
                    </p>
                  </div>
                  <StatusLabel status={change.severity} />
                </li>
              ))
            )}
          </ul>
        </Panel>

        <Panel title={t.dashboard.recentAudit}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {recentAudit.length === 0 ? (
              <li className="px-5 py-8 text-center text-xs text-slate-500">
                No audit events logged yet.
              </li>
            ) : (
              recentAudit.map((evt) => (
                <li key={evt.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {evt.action.replace(/_/g, ' ')}
                    </span>
                    <span className="text-slate-400 tabular-nums shrink-0">
                      {formatDateTime(evt.timestamp, locale)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {evt.actorEmail} · {evt.summary}
                  </p>
                </li>
              ))
            )}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
