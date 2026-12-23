'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  FileCode2,
  GanttChart,
  Link2,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import {
  CANVAS_BOUNDS,
  DESIGNER_BLUEPRINTS,
  clampNodePosition,
  cloneBlueprintGraph,
  compileGraphToPipelinePayload,
  validatePipelineGraph,
  type DesignerNode,
  type DesignerNodeKind,
  type PipelineGraph,
} from '@/shared/lib/pipeline-designer';
import type { TenantDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';
import { useUiPreferences } from '@/widgets/shell/UiPreferencesProvider';

const NODE_WIDTH = 176;
const NODE_HEIGHT = 76;

const NODE_META: Record<
  DesignerNodeKind,
  {
    titleEn: string;
    titleFa: string;
    icon: typeof Database;
    accentClass: string;
    defaultLabel: string;
    defaultConfig: Record<string, string | number | boolean>;
  }
> = {
  source: {
    titleEn: 'Source',
    titleFa: 'منبع داده',
    icon: Database,
    accentClass: 'text-sky-600 dark:text-sky-400',
    defaultLabel: 'Source Table',
    defaultConfig: { table: 'dbo.NewSourceTable', engine: 'sqlserver' },
  },
  extract: {
    titleEn: 'Extract',
    titleFa: 'استخراج',
    icon: Download,
    accentClass: 'text-indigo-600 dark:text-indigo-400',
    defaultLabel: 'Extract Step',
    defaultConfig: {
      strategy: 'watermark',
      watermarkColumn: 'updated_at',
      primaryKeyColumn: 'id',
      batchSize: 50000,
      parallelism: 2,
    },
  },
  transform: {
    titleEn: 'Transform',
    titleFa: 'تبدیل',
    icon: Sparkles,
    accentClass: 'text-violet-600 dark:text-violet-400',
    defaultLabel: 'Polars Transform',
    defaultConfig: { operation: 'deduplicate_by_pk', engine: 'polars' },
  },
  timeline: {
    titleEn: 'Timeline',
    titleFa: 'خط زمانی',
    icon: GanttChart,
    accentClass: 'text-violet-600 dark:text-violet-400',
    defaultLabel: 'Timeline',
    defaultConfig: {
      dateColumn: '',
      sortOrder: 'asc',
      interval: 'none',
      groupByInterval: false,
      startDate: '',
      endDate: '',
      nullHandling: 'last',
    },
  },
  quality_gate: {
    titleEn: 'Quality Gate',
    titleFa: 'گیت کیفیت',
    icon: ShieldCheck,
    accentClass: 'text-emerald-600 dark:text-emerald-400',
    defaultLabel: 'Quality Check',
    defaultConfig: { rule: 'not_null(id)', onFailure: 'block_pipeline' },
  },
  destination: {
    titleEn: 'Destination',
    titleFa: 'مقصد',
    icon: UploadCloud,
    accentClass: 'text-amber-600 dark:text-amber-400',
    defaultLabel: 'ClickHouse Target',
    defaultConfig: { table: 'analytics.target_table', loadStrategy: 'upsert' },
  },
  schedule: {
    titleEn: 'Schedule',
    titleFa: 'زمان‌بندی',
    icon: Clock,
    accentClass: 'text-slate-600 dark:text-slate-300',
    defaultLabel: 'Cron Trigger',
    defaultConfig: { cron: '0 * * * *', orchestrator: 'airflow' },
  },
};

const PALETTE_ORDER: DesignerNodeKind[] = [
  'source',
  'extract',
  'transform',
  'timeline',
  'quality_gate',
  'destination',
  'schedule',
];

function summarizeNode(node: DesignerNode): string {
  switch (node.kind) {
    case 'source':
      return String(node.config['table'] ?? 'Select table');
    case 'extract':
      return `${String(node.config['strategy'] ?? 'full')} · ${Number(node.config['batchSize'] ?? 50000).toLocaleString()} rows`;
    case 'transform':
      return `${String(node.config['engine'] ?? 'polars')} · ${String(node.config['operation'] ?? 'transform')}`;
    case 'timeline': {
      const col = String(node.config['dateColumn'] ?? '').trim();
      if (!col) return 'Select date column';
      const order = String(node.config['sortOrder'] ?? 'asc');
      const interval = String(node.config['interval'] ?? 'none');
      return interval !== 'none'
        ? `${col} · ${order} · ${interval}${node.config['groupByInterval'] ? ' (grouped)' : ''}`
        : `${col} · ${order}`;
    }
    case 'quality_gate':
      return String(node.config['rule'] ?? 'Validation rule');
    case 'destination':
      return `${String(node.config['loadStrategy'] ?? 'append')} → ${String(node.config['table'] ?? '')}`;
    case 'schedule':
      return String(node.config['cron'] ?? 'Manual');
  }
}

export function PipelineDesignerView() {
  const { firebaseUser } = useAuth();
  const { locale } = useUiPreferences();
  const isFa = locale === 'fa';

  const [activeBlueprint, setActiveBlueprint] = useState(DESIGNER_BLUEPRINTS[0]!.id);
  const [graph, setGraph] = useState<PipelineGraph>(() =>
    cloneBlueprintGraph(DESIGNER_BLUEPRINTS[0]!.id),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>('src-1');
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [showJson, setShowJson] = useState(false);

  const [tenants, setTenants] = useState<TenantDto[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    nodeId: string;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    if (!firebaseUser) {
      setTenants([]);
      return;
    }
    let active = true;
    void apiRequest<{ tenants: TenantDto[] }>('/tenants')
      .then((res) => {
        if (!active) return;
        setTenants(res.tenants);
        if (res.tenants[0]) {
          setTenantId((prev) => prev || String(res.tenants[0]!.id));
        }
      })
      .catch(() => {
        // Non-blocking: designer still works locally before saving.
      });
    return () => {
      active = false;
    };
  }, [firebaseUser]);

  const diagnostics = useMemo(() => validatePipelineGraph(graph), [graph]);
  const errorCount = diagnostics.filter((d) => d.level === 'error').length;
  const warningCount = diagnostics.filter((d) => d.level === 'warning').length;
  const compiled = useMemo(() => compileGraphToPipelinePayload(graph), [graph]);
  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph.nodes, selectedNodeId],
  );

  const handleLoadBlueprint = (blueprintId: string) => {
    const next = cloneBlueprintGraph(blueprintId);
    setActiveBlueprint(blueprintId);
    setGraph(next);
    setSelectedNodeId(next.nodes[0]?.id ?? null);
    setConnectingFromId(null);
    setNotice(null);
    setError(null);
  };

  const handleAddNode = (kind: DesignerNodeKind) => {
    const meta = NODE_META[kind];
    const id = `${kind}-${Date.now().toString(36).slice(-4)}`;
    const offset = (graph.nodes.length % 5) * 32;
    const pos = clampNodePosition(140 + offset, 110 + offset);
    const nextNode: DesignerNode = {
      id,
      kind,
      label: meta.defaultLabel,
      x: pos.x,
      y: pos.y,
      config: { ...meta.defaultConfig },
    };
    setGraph((prev) => ({ ...prev, nodes: [...prev.nodes, nextNode] }));
    setSelectedNodeId(id);
    setNotice(null);
  };

  const handleRemoveNode = (nodeId: string) => {
    setGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
      edges: prev.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
    }));
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(null);
    }
    if (connectingFromId === nodeId) {
      setConnectingFromId(null);
    }
  };

  const handleRemoveEdge = (edgeId: string) => {
    setGraph((prev) => ({
      ...prev,
      edges: prev.edges.filter((e) => e.id !== edgeId),
    }));
  };

  const handleNodeClick = (nodeId: string) => {
    if (connectingFromId && connectingFromId !== nodeId) {
      const exists = graph.edges.some((e) => e.from === connectingFromId && e.to === nodeId);
      if (!exists) {
        const edgeId = `e-${Date.now().toString(36).slice(-5)}`;
        setGraph((prev) => ({
          ...prev,
          edges: [...prev.edges, { id: edgeId, from: connectingFromId, to: nodeId }],
        }));
      }
      setConnectingFromId(null);
      setSelectedNodeId(nodeId);
      return;
    }
    setSelectedNodeId(nodeId);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>, node: DesignerNode) => {
    if (connectingFromId) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      originX: node.x,
      originY: node.y,
    };
    setSelectedNodeId(node.id);
  };

  const handlePointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const clamped = clampNodePosition(drag.originX + dx, drag.originY + dy);
    setGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === drag.nodeId ? { ...n, x: clamped.x, y: clamped.y } : n,
      ),
    }));
  }, []);

  const handlePointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  const updateSelectedNodeConfig = (key: string, value: string | number | boolean) => {
    if (!selectedNodeId) return;
    setGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === selectedNodeId ? { ...n, config: { ...n.config, [key]: value } } : n,
      ),
    }));
  };

  const updateSelectedNodeLabel = (label: string) => {
    if (!selectedNodeId) return;
    setGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === selectedNodeId ? { ...n, label } : n)),
    }));
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(compiled, null, 2));
      setNotice(isFa ? 'تعریف JSON پایپ‌لاین کپی شد.' : 'Compiled pipeline JSON copied to clipboard.');
    } catch {
      setError('Clipboard access denied by browser.');
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify({ ...compiled, graph }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${compiled.code.toLowerCase() || 'pipeline'}-definition.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setNotice(isFa ? 'فایل JSON دانلود شد.' : 'Downloaded pipeline definition manifest.');
  };

  const handleSaveDraft = async () => {
    setError(null);
    setNotice(null);
    if (!firebaseUser) {
      setError(
        isFa
          ? 'برای ذخیره پیش‌نویس در سرور ابتدا وارد حساب شوید.'
          : 'Sign in first to save this pipeline draft to PostgreSQL.',
      );
      return;
    }
    if (!tenantId) {
      setError(
        isFa
          ? 'یک مستأجر (Tenant) برای ذخیره انتخاب کنید.'
          : 'Select a target tenant workspace before saving.',
      );
      return;
    }
    if (errorCount > 0) {
      setError(
        isFa
          ? 'لطفاً ابتدا خطاهای اعتبارسنجی گراف را برطرف کنید.'
          : 'Resolve all validation errors before saving draft.',
      );
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ pipeline: { id: number; code: string; currentVersion: number } }>(
        '/pipelines',
        {
          method: 'POST',
          body: JSON.stringify({
            tenantId: Number.parseInt(tenantId, 10),
            ...compiled,
          }),
        },
      );
      if (res.pipeline.id) {
        await apiRequest(`/pipelines/${res.pipeline.id}/graph`, {
          method: 'PUT',
          body: JSON.stringify({
            nodesJson: graph.nodes.map((n) => ({ ...n })),
            edgesJson: graph.edges.map((e) => ({ ...e })),
            validationJson: { errorCount, warningCount, diagnostics },
          }),
        });
      }
      setNotice(`Saved draft ${res.pipeline.code} (v${res.pipeline.currentVersion}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save pipeline draft.');
    } finally {
      setSaving(false);
    }
  };

  const edgePaths = useMemo(() => {
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    return graph.edges
      .map((edge) => {
        const from = byId.get(edge.from);
        const to = byId.get(edge.to);
        if (!from || !to) return null;
        const startX = from.x + NODE_WIDTH;
        const startY = from.y + NODE_HEIGHT / 2;
        const endX = to.x;
        const endY = to.y + NODE_HEIGHT / 2;
        const dx = Math.max(48, Math.abs(endX - startX) * 0.5);
        const d = `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`;
        return { edge, d, midX: (startX + endX) / 2, midY: (startY + endY) / 2 };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [graph.edges, graph.nodes]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={isFa ? 'یکپارچه‌سازی' : 'Integration'}
        title={isFa ? 'طراح بصری پایپ‌لاین' : 'Visual Pipeline Designer'}
        description={
          isFa
            ? 'گراف مراحل ETL را به صورت تعاملی طراحی و اعتبارسنجی کنید و خروجی را به‌عنوان پیش‌نویس در کنترل‌پلین ذخیره نمایید.'
            : 'Compose, validate, and export DAG pipeline metadata interactively, then save directly as a draft via /api/v1/pipelines.'
        }
        actions={
          <>
            <Link
              href="/pipelines"
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {isFa ? 'فهرست پایپ‌لاین‌ها' : 'Pipelines'}
            </Link>
            <Button onClick={() => setShowJson((prev) => !prev)}>
              <FileCode2 className="h-3.5 w-3.5" />
              {showJson ? (isFa ? 'بستن JSON' : 'Hide JSON') : 'JSON Manifest'}
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSaveDraft()}
              disabled={saving || errorCount > 0}
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? (isFa ? 'در حال ذخیره…' : 'Saving…') : isFa ? 'ذخیره پیش‌نویس' : 'Save Draft'}
            </Button>
          </>
        }
      />

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          {notice}
        </div>
      )}

      {/* Top Metadata & Blueprint Strip */}
      <Panel>
        <div className="grid gap-4 p-5 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="designer-code" className={LABEL_CLASS}>
                  {isFa ? 'کد پایپ‌لاین' : 'Pipeline Code'}
                </label>
                <input
                  id="designer-code"
                  value={graph.code}
                  onChange={(e) => setGraph((prev) => ({ ...prev, code: e.target.value }))}
                  className={`${INPUT_CLASS} font-mono uppercase`}
                />
              </div>
              <div>
                <label htmlFor="designer-name" className={LABEL_CLASS}>
                  {isFa ? 'نام' : 'Pipeline Name'}
                </label>
                <input
                  id="designer-name"
                  value={graph.name}
                  onChange={(e) => setGraph((prev) => ({ ...prev, name: e.target.value }))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label htmlFor="designer-env" className={LABEL_CLASS}>
                  {isFa ? 'محیط' : 'Environment'}
                </label>
                <select
                  id="designer-env"
                  value={graph.environment}
                  onChange={(e) =>
                    setGraph((prev) => ({
                      ...prev,
                      environment: e.target.value as PipelineGraph['environment'],
                    }))
                  }
                  className={SELECT_CLASS}
                >
                  <option value="development">development</option>
                  <option value="test">test</option>
                  <option value="staging">staging</option>
                  <option value="production">production</option>
                </select>
              </div>
            </div>
            {firebaseUser && tenants.length > 0 && (
              <div className="max-w-xs">
                <label htmlFor="designer-tenant" className={LABEL_CLASS}>
                  {isFa ? 'فضای کاری مقصد' : 'Target Tenant'}
                </label>
                <select
                  id="designer-tenant"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  className={SELECT_CLASS}
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} — {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="space-y-2 lg:col-span-5">
            <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {isFa ? 'الگوهای آماده' : 'Starter Blueprints'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DESIGNER_BLUEPRINTS.map((bp) => {
                const active = activeBlueprint === bp.id;
                return (
                  <button
                    key={bp.id}
                    type="button"
                    onClick={() => handleLoadBlueprint(bp.id)}
                    className={[
                      'whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700',
                    ].join(' ')}
                  >
                    {isFa ? bp.titleFa : bp.titleEn}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="tabular-nums">
                {graph.nodes.length} {isFa ? 'گره' : 'nodes'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {graph.edges.length} {isFa ? 'اتصال' : 'edges'}
              </span>
              <span aria-hidden="true">·</span>
              {errorCount === 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {isFa ? 'معتبر' : 'Valid DAG'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-medium text-rose-700 dark:text-rose-400">
                  <AlertCircle className="h-3.5 w-3.5" />
                  {errorCount} {isFa ? 'خطا' : errorCount === 1 ? 'error' : 'errors'}
                </span>
              )}
              {warningCount > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {warningCount} {isFa ? 'هشدار' : warningCount === 1 ? 'warning' : 'warnings'}
                </span>
              )}
            </div>
          </div>
        </div>
      </Panel>

      {/* Main Full-Width Canvas */}
      <Panel
        title={isFa ? 'بوم طراحی گراف' : 'DAG Flow Canvas'}
        description={
          connectingFromId
            ? isFa
              ? 'روی گره مقصد کلیک کنید تا اتصال برقرار شود.'
              : 'Click a destination node to finish connecting the edge.'
            : isFa
              ? 'گره‌ها را بکشید یا انتخاب کنید تا تنظیمات آن‌ها را ویرایش نمایید.'
              : 'Drag nodes to reposition, or select a node to configure strategy and link edges.'
        }
      >
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
          <span className="me-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            {isFa ? 'افزودن گره:' : 'Add node:'}
          </span>
          {PALETTE_ORDER.map((kind) => {
            const meta = NODE_META[kind];
            const Icon = meta.icon;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => handleAddNode(kind)}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                title={`Add ${meta.titleEn} node`}
              >
                <Plus className="h-3 w-3 text-slate-400" />
                <Icon className={`h-3.5 w-3.5 ${meta.accentClass}`} />
                <span>{isFa ? meta.titleFa : meta.titleEn}</span>
              </button>
            );
          })}
        </div>

        <div className="overflow-x-auto bg-slate-50/60 p-4 dark:bg-slate-950/60" dir="ltr">
          <div
            ref={canvasRef}
            data-testid="pipeline-designer-canvas"
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative h-[360px] min-w-[1056px] w-full select-none rounded-md border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            style={{
              backgroundImage:
                'radial-gradient(rgba(148, 163, 184, 0.28) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
            }}
          >
            <svg
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="dag-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" className="fill-slate-400 dark:fill-slate-500" />
                </marker>
              </defs>
              {edgePaths.map(({ edge, d }) => (
                <path
                  key={edge.id}
                  d={d}
                  fill="none"
                  strokeWidth="2"
                  markerEnd="url(#dag-arrow)"
                  className="stroke-slate-400 dark:stroke-slate-500"
                />
              ))}
            </svg>

            {graph.nodes.map((node) => {
              const meta = NODE_META[node.kind];
              const Icon = meta.icon;
              const isSelected = selectedNodeId === node.id;
              const isConnectSource = connectingFromId === node.id;
              const hasIssue = diagnostics.some((d) => d.nodeId === node.id);

              return (
                <button
                  key={node.id}
                  type="button"
                  onPointerDown={(e) => handlePointerDown(e, node)}
                  onClick={() => handleNodeClick(node.id)}
                  style={{
                    transform: `translate(${node.x}px, ${node.y}px)`,
                    width: NODE_WIDTH,
                    height: NODE_HEIGHT,
                  }}
                  className={[
                    'absolute left-0 top-0 flex cursor-grab flex-col justify-between rounded-md border bg-white px-3 py-2.5 text-left transition-shadow active:cursor-grabbing dark:bg-slate-900',
                    isSelected
                      ? 'border-indigo-600 shadow-sm ring-2 ring-indigo-500/20 dark:border-indigo-400'
                      : isConnectSource
                        ? 'border-amber-500 ring-2 ring-amber-500/20'
                        : hasIssue
                          ? 'border-rose-400 dark:border-rose-700'
                          : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600',
                  ].join(' ')}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${meta.accentClass}`} />
                      <span className="truncate">{meta.titleEn}</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">{node.id}</span>
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {node.label}
                    </div>
                    <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {summarizeNode(node)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </Panel>

      {showJson && (
        <Panel
          title={isFa ? 'خروجی JSON کامپایل‌شده' : 'Compiled Pipeline Definition'}
          description="Matches the POST /api/v1/pipelines contract."
          actions={
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void handleCopyJson()}>
                <Copy className="h-3.5 w-3.5" />
                Copy
              </Button>
              <Button size="sm" onClick={handleDownloadJson}>
                <Download className="h-3.5 w-3.5" />
                Download
              </Button>
            </div>
          }
        >
          <pre
            dir="ltr"
            className="max-h-72 overflow-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100"
          >
            {JSON.stringify({ ...compiled, graph }, null, 2)}
          </pre>
        </Panel>
      )}

      {/* Inspector & Validation Diagnostics Row */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <Panel
            title={isFa ? 'بازرس گره' : 'Node Inspector'}
            description={
              selectedNode
                ? `${NODE_META[selectedNode.kind].titleEn} · ${selectedNode.id}`
                : isFa
                  ? 'یک گره را روی بوم انتخاب کنید.'
                  : 'Select a node on the canvas to configure it.'
            }
            actions={
              selectedNode ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    onClick={() =>
                      setConnectingFromId((prev) =>
                        prev === selectedNode.id ? null : selectedNode.id,
                      )
                    }
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {connectingFromId === selectedNode.id
                      ? isFa
                        ? 'لغو'
                        : 'Cancel'
                      : isFa
                        ? 'اتصال'
                        : 'Link'}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => handleRemoveNode(selectedNode.id)}
                    aria-label={`Remove node ${selectedNode.label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ) : null
            }
          >
            {selectedNode ? (
              <div className="space-y-4 p-5">
                <div>
                  <label htmlFor="node-label-input" className={LABEL_CLASS}>
                    {isFa ? 'عنوان نمایشی' : 'Label'}
                  </label>
                  <input
                    id="node-label-input"
                    value={selectedNode.label}
                    onChange={(e) => updateSelectedNodeLabel(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>

                {selectedNode.kind === 'source' && (
                  <>
                    <div>
                      <label htmlFor="node-src-table" className={LABEL_CLASS}>
                        Source Table
                      </label>
                      <input
                        id="node-src-table"
                        value={String(selectedNode.config['table'] ?? '')}
                        onChange={(e) => updateSelectedNodeConfig('table', e.target.value)}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label htmlFor="node-src-engine" className={LABEL_CLASS}>
                        Source Engine
                      </label>
                      <select
                        id="node-src-engine"
                        value={String(selectedNode.config['engine'] ?? 'sqlserver')}
                        onChange={(e) => updateSelectedNodeConfig('engine', e.target.value)}
                        className={SELECT_CLASS}
                      >
                        <option value="sqlserver">sqlserver</option>
                        <option value="postgresql">postgresql</option>
                        <option value="mysql">mysql</option>
                        <option value="oracle">oracle</option>
                      </select>
                    </div>
                  </>
                )}

                {selectedNode.kind === 'extract' && (
                  <>
                    <div>
                      <label htmlFor="node-ext-strategy" className={LABEL_CLASS}>
                        Extraction Strategy
                      </label>
                      <select
                        id="node-ext-strategy"
                        value={String(selectedNode.config['strategy'] ?? 'watermark')}
                        onChange={(e) => updateSelectedNodeConfig('strategy', e.target.value)}
                        className={SELECT_CLASS}
                      >
                        <option value="watermark">watermark</option>
                        <option value="composite_watermark">composite_watermark</option>
                        <option value="full">full</option>
                        <option value="time_window">time_window</option>
                        <option value="key_range">key_range</option>
                        <option value="cdc">cdc</option>
                        <option value="snapshot">snapshot</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="node-ext-watermark" className={LABEL_CLASS}>
                          Watermark Column
                        </label>
                        <input
                          id="node-ext-watermark"
                          value={String(selectedNode.config['watermarkColumn'] ?? '')}
                          onChange={(e) =>
                            updateSelectedNodeConfig('watermarkColumn', e.target.value)
                          }
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                      <div>
                        <label htmlFor="node-ext-pk" className={LABEL_CLASS}>
                          Primary Key
                        </label>
                        <input
                          id="node-ext-pk"
                          value={String(selectedNode.config['primaryKeyColumn'] ?? '')}
                          onChange={(e) =>
                            updateSelectedNodeConfig('primaryKeyColumn', e.target.value)
                          }
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="node-ext-batch" className={LABEL_CLASS}>
                          Batch Size
                        </label>
                        <input
                          id="node-ext-batch"
                          type="number"
                          min={1000}
                          max={1000000}
                          step={1000}
                          value={Number(selectedNode.config['batchSize'] ?? 50000)}
                          onChange={(e) =>
                            updateSelectedNodeConfig('batchSize', Number(e.target.value))
                          }
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </div>
                      <div>
                        <label htmlFor="node-ext-parallel" className={LABEL_CLASS}>
                          Parallelism
                        </label>
                        <input
                          id="node-ext-parallel"
                          type="number"
                          min={1}
                          max={32}
                          value={Number(selectedNode.config['parallelism'] ?? 2)}
                          onChange={(e) =>
                            updateSelectedNodeConfig('parallelism', Number(e.target.value))
                          }
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </div>
                    </div>
                  </>
                )}

                {selectedNode.kind === 'transform' && (
                  <>
                    <div>
                      <label htmlFor="node-trn-engine" className={LABEL_CLASS}>
                        Engine
                      </label>
                      <select
                        id="node-trn-engine"
                        value={String(selectedNode.config['engine'] ?? 'polars')}
                        onChange={(e) => updateSelectedNodeConfig('engine', e.target.value)}
                        className={SELECT_CLASS}
                      >
                        <option value="polars">polars</option>
                        <option value="pyarrow">pyarrow</option>
                        <option value="sql">sql</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="node-trn-op" className={LABEL_CLASS}>
                        Operation
                      </label>
                      <input
                        id="node-trn-op"
                        value={String(selectedNode.config['operation'] ?? '')}
                        onChange={(e) => updateSelectedNodeConfig('operation', e.target.value)}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                  </>
                )}

                {selectedNode.kind === 'timeline' && (
                  <>
                    <div>
                      <label htmlFor="node-tl-date-col" className={LABEL_CLASS}>
                        Date / Time Column
                      </label>
                      <input
                        id="node-tl-date-col"
                        value={String(selectedNode.config['dateColumn'] ?? '')}
                        onChange={(e) => updateSelectedNodeConfig('dateColumn', e.target.value)}
                        placeholder="created_at"
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="node-tl-order" className={LABEL_CLASS}>
                          Chronological Order
                        </label>
                        <select
                          id="node-tl-order"
                          value={String(selectedNode.config['sortOrder'] ?? 'asc')}
                          onChange={(e) => updateSelectedNodeConfig('sortOrder', e.target.value)}
                          className={SELECT_CLASS}
                        >
                          <option value="asc">asc (oldest first)</option>
                          <option value="desc">desc (newest first)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="node-tl-interval" className={LABEL_CLASS}>
                          Time Interval
                        </label>
                        <select
                          id="node-tl-interval"
                          value={String(selectedNode.config['interval'] ?? 'none')}
                          onChange={(e) => updateSelectedNodeConfig('interval', e.target.value)}
                          className={SELECT_CLASS}
                        >
                          <option value="none">none</option>
                          <option value="minute">minute</option>
                          <option value="hour">hour</option>
                          <option value="day">day</option>
                          <option value="week">week</option>
                          <option value="month">month</option>
                          <option value="quarter">quarter</option>
                          <option value="year">year</option>
                        </select>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedNode.config['groupByInterval'])}
                        onChange={(e) =>
                          updateSelectedNodeConfig('groupByInterval', e.target.checked)
                        }
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-700"
                      />
                      <span>Group records by selected time interval</span>
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="node-tl-start" className={LABEL_CLASS}>
                          Start Date (inclusive)
                        </label>
                        <input
                          id="node-tl-start"
                          value={String(selectedNode.config['startDate'] ?? '')}
                          onChange={(e) => updateSelectedNodeConfig('startDate', e.target.value)}
                          placeholder="2026-01-01"
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                      <div>
                        <label htmlFor="node-tl-end" className={LABEL_CLASS}>
                          End Date (inclusive)
                        </label>
                        <input
                          id="node-tl-end"
                          value={String(selectedNode.config['endDate'] ?? '')}
                          onChange={(e) => updateSelectedNodeConfig('endDate', e.target.value)}
                          placeholder="2026-12-31"
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="node-tl-nulls" className={LABEL_CLASS}>
                        Null / Invalid Date Handling
                      </label>
                      <select
                        id="node-tl-nulls"
                        value={String(selectedNode.config['nullHandling'] ?? 'last')}
                        onChange={(e) => updateSelectedNodeConfig('nullHandling', e.target.value)}
                        className={SELECT_CLASS}
                      >
                        <option value="last">last (keep and place last)</option>
                        <option value="first">first (keep and place first)</option>
                        <option value="drop">drop (exclude records)</option>
                        <option value="quarantine">quarantine (route to rejected)</option>
                      </select>
                    </div>
                  </>
                )}

                {selectedNode.kind === 'quality_gate' && (
                  <>
                    <div>
                      <label htmlFor="node-dq-rule" className={LABEL_CLASS}>
                        Rule Expression
                      </label>
                      <input
                        id="node-dq-rule"
                        value={String(selectedNode.config['rule'] ?? '')}
                        onChange={(e) => updateSelectedNodeConfig('rule', e.target.value)}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label htmlFor="node-dq-action" className={LABEL_CLASS}>
                        On Failure
                      </label>
                      <select
                        id="node-dq-action"
                        value={String(selectedNode.config['onFailure'] ?? 'block_pipeline')}
                        onChange={(e) => updateSelectedNodeConfig('onFailure', e.target.value)}
                        className={SELECT_CLASS}
                      >
                        <option value="block_pipeline">block_pipeline</option>
                        <option value="quarantine">quarantine</option>
                        <option value="warn">warn</option>
                      </select>
                    </div>
                  </>
                )}

                {selectedNode.kind === 'destination' && (
                  <>
                    <div>
                      <label htmlFor="node-dst-table" className={LABEL_CLASS}>
                        Destination Table
                      </label>
                      <input
                        id="node-dst-table"
                        value={String(selectedNode.config['table'] ?? '')}
                        onChange={(e) => updateSelectedNodeConfig('table', e.target.value)}
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label htmlFor="node-dst-load" className={LABEL_CLASS}>
                        Load Strategy
                      </label>
                      <select
                        id="node-dst-load"
                        value={String(selectedNode.config['loadStrategy'] ?? 'upsert')}
                        onChange={(e) => updateSelectedNodeConfig('loadStrategy', e.target.value)}
                        className={SELECT_CLASS}
                      >
                        <option value="upsert">upsert</option>
                        <option value="merge">merge</option>
                        <option value="append">append</option>
                        <option value="replace">replace</option>
                        <option value="partition_replace">partition_replace</option>
                        <option value="scd2">scd2</option>
                      </select>
                    </div>
                  </>
                )}

                {selectedNode.kind === 'schedule' && (
                  <div>
                    <label htmlFor="node-sch-cron" className={LABEL_CLASS}>
                      Cron Expression (UTC)
                    </label>
                    <input
                      id="node-sch-cron"
                      value={String(selectedNode.config['cron'] ?? '')}
                      onChange={(e) => updateSelectedNodeConfig('cron', e.target.value)}
                      placeholder="0 * * * *"
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </div>
                )}

                <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                  <div className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                    Connected Edges
                  </div>
                  <div className="space-y-1.5">
                    {graph.edges
                      .filter((e) => e.from === selectedNode.id || e.to === selectedNode.id)
                      .map((edge) => (
                        <div
                          key={edge.id}
                          className="flex items-center justify-between rounded-md border border-slate-200 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:text-slate-300"
                        >
                          <span>
                            {edge.from} → {edge.to}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveEdge(edge.id)}
                            aria-label={`Delete edge ${edge.from} to ${edge.to}`}
                            className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    {graph.edges.every(
                      (e) => e.from !== selectedNode.id && e.to !== selectedNode.id,
                    ) && (
                      <div className="text-xs text-slate-400">No edges attached to this node.</div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
                Click any node on the canvas to edit its table, strategy, batch size, or links.
              </div>
            )}
          </Panel>
        </div>

        <div className="lg:col-span-5">
          <Panel
            title={isFa ? 'اعتبارسنجی گراف' : 'Validation Diagnostics'}
            description={
              errorCount === 0
                ? 'Ready to export or save as draft.'
                : 'Fix blocking errors before saving.'
            }
          >
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {diagnostics.length === 0 ? (
                <div className="flex items-center gap-2 px-5 py-4 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  All graph rules, cycle checks, and strategy constraints passed.
                </div>
              ) : (
                diagnostics.map((item, idx) => (
                  <div
                    key={`${item.code}-${item.nodeId ?? idx}`}
                    className="flex items-start gap-2.5 px-5 py-3 text-xs"
                  >
                    {item.level === 'error' ? (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {item.message}
                      </div>
                      {item.nodeId && (
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(item.nodeId!)}
                          className="mt-0.5 font-mono text-[11px] text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Focus {item.nodeId}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
