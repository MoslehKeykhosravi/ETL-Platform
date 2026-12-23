import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileCode2,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useTableState } from '../../shared/lib/use-table-state';
import { Button } from '../../shared/ui/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Panel } from '../../shared/ui/Panel';
import { inputClass } from '../../shared/ui/FormPrimitives';
import { PipelinePreviewCard } from './PipelinePreviewCard';
import type {
  AiConnectionSummaryDTO,
  CreatedPipelineResponseDTO,
  DestinationSpec,
  SourceOverrideInput,
  SqlAnalyzeResponseDTO,
} from './types';

const SAMPLE_COMPLEX_VIEW = `CREATE OR ALTER VIEW dbo.vw_EnterpriseSalesAnalytics AS
WITH ActiveCustomers AS (
    SELECT
        C.CustomerID,
        UPPER(LTRIM(RTRIM(C.CustomerName))) AS CustomerName,
        COALESCE(C.Segment, 'Standard') AS Segment,
        C.RegionID
    FROM dbo.Customers C
    WHERE C.IsActive = 1 AND C.DeletedAt IS NULL
),
OrderTotals AS (
    SELECT
        O.OrderID,
        O.CustomerID,
        O.OrderDate,
        O.CurrencyCode,
        SUM(OD.Quantity * OD.UnitPrice * (1 - COALESCE(OD.DiscountPct, 0))) AS NetLineAmount,
        COUNT(DISTINCT OD.ProductID) AS DistinctProducts
    FROM dbo.Orders O
    INNER JOIN dbo.OrderDetails OD
        ON O.OrderID = OD.OrderID
    LEFT JOIN dbo.Products P
        ON OD.ProductID = P.ProductID
    WHERE O.Status IN ('Completed', 'Shipped')
    GROUP BY O.OrderID, O.CustomerID, O.OrderDate, O.CurrencyCode
    HAVING SUM(OD.Quantity * OD.UnitPrice) > 0
)
SELECT
    AC.CustomerID,
    AC.CustomerName,
    AC.Segment,
    R.RegionName,
    OT.OrderID,
    CAST(OT.OrderDate AS DATE) AS OrderDate,
    OT.NetLineAmount,
    OT.DistinctProducts,
    CASE
        WHEN OT.NetLineAmount >= 10000 THEN 'Enterprise'
        WHEN OT.NetLineAmount >= 2500 THEN 'Mid-Market'
        ELSE 'SMB'
    END AS DealTier,
    ROW_NUMBER() OVER (PARTITION BY AC.CustomerID ORDER BY OT.OrderDate DESC) AS CustomerOrderRank
FROM ActiveCustomers AC
INNER JOIN OrderTotals OT
    ON AC.CustomerID = OT.CustomerID
LEFT JOIN dbo.Regions R
    ON AC.RegionID = R.RegionID;`;

type InputMode = 'paste' | 'upload' | 'connection';
type ResultTab = 'dag' | 'sources' | 'lineage' | 'compatibility' | 'validation';

interface SqlReverseEngineerPanelProps {
  connections: AiConnectionSummaryDTO[];
  tenantId?: number;
  initialSql?: string;
  onConsumeInitialSql?: () => void;
  onModifyWithAi?: (prompt: string) => void;
  onOpenInDesigner: (pipelineId: number) => void;
}

export function SqlReverseEngineerPanel({
  connections,
  tenantId,
  initialSql,
  onConsumeInitialSql,
  onModifyWithAi,
  onOpenInDesigner,
}: SqlReverseEngineerPanelProps) {
  const { locale, notify, can } = useApp();
  const canCreatePipeline = can('pipeline:create') && can('connection:read');
  const isFa = locale === 'fa';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>('paste');
  const [sqlText, setSqlText] = useState('');
  const [pipelineName, setPipelineName] = useState('');
  const [destConnectionId, setDestConnectionId] = useState<string>('');
  const [destTable, setDestTable] = useState('');
  const [destWriteMode, setDestWriteMode] = useState<'replace' | 'append' | 'truncate_reload' | 'upsert'>('replace');

  // Connection view picker state
  const [viewConnId, setViewConnId] = useState<string>('');
  const [databases, setDatabases] = useState<string[]>([]);
  const [selectedDb, setSelectedDb] = useState<string>('');
  const [viewsList, setViewsList] = useState<Array<{ objectId: string; schema: string; name: string }>>([]);
  const [loadingViews, setLoadingViews] = useState(false);

  // Analysis & creation state
  const [analyzing, setAnalyzing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<SqlAnalyzeResponseDTO | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [createdPipeline, setCreatedPipeline] = useState<CreatedPipelineResponseDTO['pipeline'] | null>(null);
  const [activeTab, setActiveTab] = useState<ResultTab>('dag');
  const [selectedLineageCol, setSelectedLineageCol] = useState<string | null>(null);

  const sqlServerConnections = useMemo(
    () => connections.filter((c) => c.type === 'sqlserver' || c.role === 'source' || c.role === 'both'),
    [connections],
  );
  const destinationConnections = useMemo(
    () => connections.filter((c) => c.role === 'destination' || c.role === 'both'),
    [connections],
  );

  const sourceRows = useMemo(
    () => (result ? result.analysis.sources.filter((s) => s.kind === 'table_or_view') : []),
    [result],
  );
  const lineageRows = useMemo(() => result?.analysis.lineage ?? [], [result]);
  const compatibilityRows = useMemo(() => result?.analysis.compatibility ?? [], [result]);

  const mappedConnectionLabel = (rawName: string, resolvedConnectionId?: number | null) => {
    const overrideVal = overrides[rawName] ?? (resolvedConnectionId ? String(resolvedConnectionId) : '');
    if (!overrideVal) return isFa ? 'انتخاب نشده' : 'Unmapped';
    const conn = connections.find((c) => String(c.id) === overrideVal);
    return conn ? `${conn.name} (${conn.type})` : overrideVal;
  };

  const sourcesTable = useTableState<
    (typeof sourceRows)[number],
    'id' | 'rawName' | 'alias' | 'status' | 'connection' | 'columns'
  >({
    rows: sourceRows,
    searchText: (src) =>
      `${src.rawName} ${src.alias} ${src.resolutionStatus} ${src.referencedColumns.join(' ')} ${mappedConnectionLabel(src.rawName, src.resolvedConnectionId)}`,
    sortValue: (src, key) => {
      if (key === 'id') return sourceRows.indexOf(src);
      if (key === 'rawName') return src.rawName;
      if (key === 'alias') return src.alias || '';
      if (key === 'status') return src.resolutionStatus;
      if (key === 'connection') return mappedConnectionLabel(src.rawName, src.resolvedConnectionId);
      return src.referencedColumns.join(', ');
    },
    initialSort: 'rawName',
  });

  const lineageTable = useTableState<
    (typeof lineageRows)[number],
    'id' | 'output' | 'sources' | 'operations'
  >({
    rows: lineageRows,
    searchText: (entry) =>
      `${entry.outputColumn} ${entry.sourceObjects.join(' ')} ${entry.operations.join(' ')} ${entry.sourceColumns.join(' ')}`,
    sortValue: (entry, key) => {
      if (key === 'id') return lineageRows.indexOf(entry);
      if (key === 'output') return entry.outputColumn;
      if (key === 'sources') return entry.sourceObjects.join(', ');
      return entry.operations.join(' ');
    },
    initialSort: 'output',
  });

  const compatibilityTable = useTableState<
    (typeof compatibilityRows)[number],
    'id' | 'operation' | 'category' | 'status' | 'component' | 'detail'
  >({
    rows: compatibilityRows,
    searchText: (item) =>
      `${item.operation} ${item.category} ${item.status} ${item.mappedComponentId} ${item.detail} ${item.reason ?? ''}`,
    sortValue: (item, key) => {
      if (key === 'id') return compatibilityRows.indexOf(item);
      if (key === 'operation') return item.operation;
      if (key === 'category') return item.category;
      if (key === 'status') return item.status;
      if (key === 'component') return item.mappedComponentId || '';
      return `${item.detail} ${item.reason ?? ''}`;
    },
    initialSort: 'operation',
  });

  const buildDestinationSpec = (): DestinationSpec | null => {
    if (!destConnectionId || !destTable.trim()) return null;
    const conn = connections.find((c) => String(c.id) === destConnectionId);
    if (!conn) return null;
    return {
      connectionId: conn.id,
      connectionType: conn.type,
      database: conn.databaseName || '',
      schema: conn.defaultSchema || undefined,
      table: destTable.trim(),
      writeMode: destWriteMode,
    };
  };

  const runAnalysis = async (sqlToAnalyze: string, customOverrides?: Record<string, string>) => {
    const trimmed = sqlToAnalyze.trim();
    if (!trimmed) {
      notify(isFa ? 'ابتدا تعریف SQL ویو را وارد کنید.' : 'Enter or upload a SQL view definition first.', 'warning');
      return;
    }
    setAnalyzing(true);
    setCreatedPipeline(null);
    try {
      const ovMap = customOverrides ?? overrides;
      const overrideList: SourceOverrideInput[] = Object.entries(ovMap)
        .filter(([, cid]) => Number(cid) > 0)
        .map(([rawName, cid]) => ({ rawName, connectionId: Number(cid) }));

      const res = await apiRequest<SqlAnalyzeResponseDTO>('/ai/sql/analyze', {
        method: 'POST',
        body: JSON.stringify({
          sql: trimmed,
          tenantId,
          pipelineName: pipelineName.trim() || undefined,
          overrides: overrideList.length > 0 ? overrideList : undefined,
          destination: buildDestinationSpec(),
        }),
      });
      setResult(res);
      if (!pipelineName.trim() && res.analysis.viewHeader?.viewName) {
        setPipelineName(res.analysis.viewHeader.viewName);
      }
      setSelectedLineageCol(res.analysis.lineage[0]?.outputColumn ?? null);
      setActiveTab('dag');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'SQL analysis failed.', 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    if (initialSql && initialSql.trim()) {
      setSqlText(initialSql);
      setInputMode('paste');
      onConsumeInitialSql?.();
      void runAnalysis(initialSql);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSql]);

  const loadDatabasesForConnection = async (cid: string) => {
    setViewConnId(cid);
    setDatabases([]);
    setSelectedDb('');
    setViewsList([]);
    if (!cid) return;
    setLoadingViews(true);
    try {
      const res = await apiRequest<{ databases: string[] }>(`/connections/${cid}/databases`);
      const dbs = res.databases ?? [];
      setDatabases(dbs);
      if (dbs[0]) {
        setSelectedDb(dbs[0]);
        await loadViewsForDb(cid, dbs[0]);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to list databases.', 'error');
    } finally {
      setLoadingViews(false);
    }
  };

  const loadViewsForDb = async (cid: string, db: string) => {
    if (!cid || !db) return;
    setLoadingViews(true);
    try {
      const res = await apiRequest<{
        objects?: Array<{ objectId: string; schema: string; name: string; type?: string }>;
      }>(`/connections/${cid}/objects?database=${encodeURIComponent(db)}&type=view`);
      setViewsList((res.objects ?? []).map((o) => ({ objectId: o.objectId, schema: o.schema, name: o.name })));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to list views.', 'error');
    } finally {
      setLoadingViews(false);
    }
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setSqlText(text);
      if (!pipelineName.trim()) {
        setPipelineName(file.name.replace(/\.sql$/i, ''));
      }
      notify(
        isFa ? `فایل ${file.name} بارگذاری شد.` : `Loaded ${file.name} (${text.length.toLocaleString()} chars).`,
        'success',
      );
    };
    reader.readAsText(file);
  };

  const handleCreatePipeline = async () => {
    if (!result) return;
    if (!tenantId) {
      notify(
        isFa ? 'برای ایجاد پایپ‌لاین، یک تننت فعال انتخاب کنید.' : 'Select an active tenant before creating the pipeline.',
        'warning',
      );
      return;
    }
    setCreating(true);
    try {
      const name =
        pipelineName.trim() ||
        result.analysis.viewHeader?.viewName ||
        `SQL_View_Pipeline_${Date.now().toString(36).slice(-4)}`;
      const res = await apiRequest<CreatedPipelineResponseDTO>('/ai/pipelines/create', {
        method: 'POST',
        body: JSON.stringify({
          tenantId,
          name,
          description: `Reverse-engineered from SQL view (${result.analysis.summary.totalSources} sources, ${result.analysis.summary.joinsCount} joins).`,
          environment: 'development',
          graph: result.generated.graph,
          tags: ['meridian-ai', 'sql-reverse-engineered'],
        }),
      });
      setCreatedPipeline(res.pipeline);
      notify(
        isFa
          ? `پایپ‌لاین «${res.pipeline.name}» ایجاد شد.`
          : `Pipeline "${res.pipeline.name}" (${res.pipeline.code}) created as draft.`,
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create pipeline.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const activeLineageEntry = useMemo(() => {
    if (!result || !selectedLineageCol) return null;
    return result.analysis.lineage.find((l) => l.outputColumn === selectedLineageCol) ?? null;
  }, [result, selectedLineageCol]);

  return (
    <div className="space-y-4">
      {/* Input Studio Panel */}
      <Panel
        title={isFa ? 'مهندسی معکوس ویو SQL Server به پایپ‌لاین' : 'SQL Server View → Visual Pipeline'}
        subtitle={
          isFa
            ? 'تجزیه قطعی SQL به کامپوننت‌های واقعی Meridian با ردیابی Lineage ستون‌به‌ستون'
            : 'Deterministic T-SQL decomposition into real Meridian DAG components with column-level lineage'
        }
        action={
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setInputMode('paste');
              setSqlText(SAMPLE_COMPLEX_VIEW);
              setPipelineName('vw_EnterpriseSalesAnalytics');
            }}
          >
            <FileCode2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            {isFa ? 'نمونه ویو پیچیده' : 'Load sample view'}
          </Button>
        }
      >
        <div className="p-4 space-y-4">
          {/* Mode selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-full border border-line bg-surface-subtle p-0.5">
              {(
                [
                  { id: 'paste', label: isFa ? 'درج SQL' : 'Paste SQL', icon: FileCode2 },
                  { id: 'upload', label: isFa ? 'آپلود فایل .sql' : 'Upload .sql', icon: Upload },
                  { id: 'connection', label: isFa ? 'انتخاب از اتصال' : 'Pick from connection', icon: Database },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = inputMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInputMode(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-obsidian text-[var(--gradian-obsidian-fg)]'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                className={`${inputClass} !h-8 w-52`}
                placeholder={isFa ? 'نام پایپ‌لاین (اختیاری)' : 'Pipeline name (optional)'}
                value={pipelineName}
                onChange={(e) => setPipelineName(e.target.value)}
              />
            </div>
          </div>

          {inputMode === 'upload' && (
            <div className="rounded-[var(--gradian-radius-sm)] border border-dashed border-line-strong bg-surface-subtle p-6 text-center space-y-2">
              <Upload className="w-6 h-6 text-accent-ink mx-auto" strokeWidth={1.6} />
              <p className="text-[13px] font-medium text-ink">
                {isFa ? 'یک فایل .sql انتخاب کنید' : 'Select a .sql view definition file'}
              </p>
              <p className="text-[11px] text-ink-muted">
                {isFa
                  ? 'محتوا به‌صورت محلی خوانده شده و توسط موتور تجزیه قطعی بررسی می‌شود.'
                  : 'Content is loaded into the analyzer and validated before DAG generation.'}
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".sql,.txt"
                className="hidden"
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
              <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                {isFa ? 'انتخاب فایل' : 'Browse .sql file'}
              </Button>
            </div>
          )}

          {inputMode === 'connection' && (
            <div className="rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle p-3.5 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <select
                  aria-label="Source connection"
                  className={inputClass}
                  value={viewConnId}
                  onChange={(e) => void loadDatabasesForConnection(e.target.value)}
                >
                  <option value="">{isFa ? 'انتخاب اتصال...' : 'Select connection...'}</option>
                  {sqlServerConnections.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} ({c.type})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Database"
                  className={inputClass}
                  value={selectedDb}
                  disabled={!viewConnId || databases.length === 0}
                  onChange={(e) => {
                    setSelectedDb(e.target.value);
                    void loadViewsForDb(viewConnId, e.target.value);
                  }}
                >
                  <option value="">{isFa ? 'انتخاب دیتابیس...' : 'Select database...'}</option>
                  {databases.map((db) => (
                    <option key={db} value={db}>
                      {db}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Catalog view"
                  className={inputClass}
                  disabled={loadingViews || viewsList.length === 0}
                  defaultValue=""
                  onChange={(e) => {
                    const objId = e.target.value;
                    const found = viewsList.find((v) => v.objectId === objId);
                    if (found) {
                      setPipelineName(found.name);
                      if (!sqlText.trim()) {
                        setSqlText(
                          `-- Selected catalog view: ${found.schema}.${found.name}\n-- Live SQL DDL extraction requires a connected Python Data Plane worker.\n-- Paste the CREATE VIEW definition below to decompose its internal logic.\nSELECT *\nFROM ${found.schema}.${found.name};`,
                        );
                      }
                    }
                  }}
                >
                  <option value="">
                    {loadingViews
                      ? isFa
                        ? 'در حال بارگذاری...'
                        : 'Loading views...'
                      : viewsList.length === 0
                        ? isFa
                          ? 'ویویی یافت نشد'
                          : 'No views discovered'
                        : isFa
                          ? 'انتخاب ویو...'
                          : 'Select view...'}
                  </option>
                  {viewsList.map((v) => (
                    <option key={v.objectId} value={v.objectId}>
                      {v.schema}.{v.name}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-[11px] text-ink-muted">
                {isFa
                  ? 'نکته: دریافت خودکار متن DDL ویو نیازمند Worker فعال است؛ در غیر این صورت می‌توانید متن CREATE VIEW را در کادر پایین درج کنید.'
                  : 'Note: Reading live view DDL definitions directly from SQL Server requires an active Python worker; you can paste the view SQL below anytime.'}
              </p>
            </div>
          )}

          {/* SQL Editor textarea */}
          <div className="space-y-1.5">
            <textarea
              dir="ltr"
              rows={9}
              className="w-full rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle/60 px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-ink placeholder:text-ink-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
              placeholder={
                'CREATE OR ALTER VIEW dbo.vw_SalesSummary AS\nSELECT C.CustomerID, C.CustomerName, SUM(O.TotalAmount) AS TotalSales\nFROM dbo.Customers C\nINNER JOIN dbo.Orders O ON C.CustomerID = O.CustomerID\nGROUP BY C.CustomerID, C.CustomerName;'
              }
              value={sqlText}
              onChange={(e) => setSqlText(e.target.value)}
            />
          </div>

          {/* Optional destination + Analyze button */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-ink-muted whitespace-nowrap">
                {isFa ? 'مقصد (اختیاری):' : 'Destination (optional):'}
              </span>
              <select
                aria-label="Destination connection"
                className={`${inputClass} !h-8 w-44`}
                value={destConnectionId}
                onChange={(e) => setDestConnectionId(e.target.value)}
              >
                <option value="">{isFa ? 'مرحله Staging (Parquet)' : 'Parquet staging only'}</option>
                {destinationConnections.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
              {destConnectionId && (
                <>
                  <input
                    type="text"
                    className={`${inputClass} !h-8 w-40`}
                    placeholder={isFa ? 'نام جدول مقصد' : 'Target table'}
                    value={destTable}
                    onChange={(e) => setDestTable(e.target.value)}
                  />
                  <select
                    aria-label="Write mode"
                    className={`${inputClass} !h-8 w-36`}
                    value={destWriteMode}
                    onChange={(e) => setDestWriteMode(e.target.value as typeof destWriteMode)}
                  >
                    <option value="replace">replace</option>
                    <option value="append">append</option>
                    <option value="truncate_reload">truncate_reload</option>
                    <option value="upsert">upsert</option>
                  </select>
                </>
              )}
            </div>

            <Button
              variant="primary"
              disabled={analyzing || !sqlText.trim()}
              onClick={() => void runAnalysis(sqlText)}
            >
              {analyzing ? (
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Play className="w-4 h-4" strokeWidth={1.75} />
              )}
              {isFa ? 'تحلیل و تبدیل به DAG' : 'Analyze & Build DAG'}
            </Button>
          </div>
        </div>
      </Panel>

      {/* Analysis Output */}
      {result && (
        <div className="space-y-4">
          {/* Summary metrics strip (flat single-elevation row) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
            {[
              { label: isFa ? 'منابع' : 'Sources', value: result.analysis.summary.totalSources },
              { label: isFa ? 'Joinها' : 'Joins', value: result.analysis.summary.joinsCount },
              { label: isFa ? 'CTEها' : 'CTEs', value: result.analysis.summary.ctesCount },
              { label: isFa ? 'فیلترها' : 'Filters', value: result.analysis.summary.filtersCount },
              { label: isFa ? 'ستون خروجی' : 'Output cols', value: result.analysis.lineage.length },
              { label: isFa ? 'نود DAG' : 'DAG nodes', value: result.generated.graph.nodes.length },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-[var(--gradian-radius-sm)] border border-line bg-surface px-3.5 py-2.5"
              >
                <div className="text-[11px] text-ink-muted">{stat.label}</div>
                <div className="mt-0.5 text-lg font-semibold text-ink tabular-nums">{stat.value}</div>
              </div>
            ))}
          </div>

          {/* Tabs */}
          <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2">
            {(
              [
                { id: 'dag', label: isFa ? 'پیش‌نمایش پایپ‌لاین' : 'Pipeline DAG' },
                {
                  id: 'sources',
                  label: `${isFa ? 'منابع' : 'Sources'} (${sourceRows.length})`,
                },
                {
                  id: 'lineage',
                  label: `${isFa ? 'Lineage ستون‌ها' : 'Column Lineage'} (${result.analysis.lineage.length})`,
                },
                {
                  id: 'compatibility',
                  label: `${isFa ? 'سازگاری' : 'Compatibility'} (${result.analysis.compatibility.length})`,
                },
                {
                  id: 'validation',
                  label: isFa ? 'اعتبارسنجی ۴ سطحی' : '4-Level Validation',
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === t.id
                    ? 'bg-accent-soft text-accent-ink'
                    : 'text-ink-muted hover:text-ink hover:bg-surface-muted'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === 'dag' && (
            <PipelinePreviewCard
              title={pipelineName.trim() || result.analysis.viewHeader?.viewName || 'Generated SQL Pipeline'}
              description={
                result.analysis.summary.unsupportedCount > 0
                  ? `${result.analysis.summary.unsupportedCount} unsupported SQL construct(s) flagged — isolated and documented in Compatibility tab.`
                  : result.analysis.summary.unresolvedSources > 0
                    ? `${result.analysis.summary.unresolvedSources} source object(s) need connection mapping in the Sources tab.`
                    : 'All detected SQL operations decomposed into native Meridian components.'
              }
              graph={result.generated.graph}
              validation={result.generated.dagValidation}
              warnings={result.analysis.warnings}
              equivalenceClaim={result.generated.equivalenceClaim}
              locale={locale}
              creating={creating}
              createdPipeline={createdPipeline}
              onCreatePipeline={canCreatePipeline ? () => void handleCreatePipeline() : undefined}
              onModifyWithAi={
                onModifyWithAi
                  ? () =>
                      onModifyWithAi(
                        `Review this decomposed SQL view pipeline (${result.analysis.summary.totalSources} sources, ${result.analysis.summary.joinsCount} joins, ${result.generated.graph.nodes.length} nodes) and suggest optimizations or missing indexes.`,
                      )
                  : undefined
              }
              onOpenInDesigner={onOpenInDesigner}
            />
          )}

          {activeTab === 'sources' && (
            <Panel
              title={isFa ? 'تشخیص و اتصال منابع SQL' : 'Source Object Resolution'}
              subtitle={
                isFa
                  ? 'جداول و ویوهای شناسایی‌شده را به اتصالات مجاز متصل و دوباره تحلیل کنید.'
                  : 'Map unresolved or ambiguous source objects to authorized connections and re-analyze.'
              }
              action={
                <Button size="sm" variant="secondary" disabled={analyzing} onClick={() => void runAnalysis(sqlText, overrides)}>
                  <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                  {isFa ? 'تحلیل مجدد' : 'Re-analyze'}
                </Button>
              }
            >
              <TableContainer
                toolbar={
                  <TableToolbar
                    className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                    searchValue={sourcesTable.search}
                    onSearchChange={sourcesTable.onSearchChange}
                    searchPlaceholder={isFa ? 'جستجوی منابع SQL...' : 'Search SQL source objects...'}
                  />
                }
                footer={
                  <TablePagination
                    page={sourcesTable.page}
                    pageSize={sourcesTable.pageSize}
                    totalItems={sourcesTable.filtered.length}
                    onPageChange={sourcesTable.setPage}
                    onPageSizeChange={sourcesTable.setPageSize}
                    exportLabel={isFa ? 'خروجی منابع نمایش‌داده‌شده' : 'Export displayed SQL sources'}
                    onExport={() =>
                      downloadTableCsv(
                        'sql-reverse-source-objects',
                        ['ID', 'SQL Object', 'Alias', 'Status', 'Mapped Connection', 'Referenced Columns'],
                        sourcesTable.pageRows.map((src, idx) => [
                          idx + 1,
                          src.rawName,
                          src.alias || '',
                          src.resolutionStatus,
                          mappedConnectionLabel(src.rawName, src.resolvedConnectionId),
                          src.referencedColumns.length > 0 ? src.referencedColumns.join(', ') : '*',
                        ]),
                      )
                    }
                  />
                }
              >
                <Table className="text-[12px]">
                  <TableHead>
                    <tr>
                      <TableHeaderCell
                        className="w-[56px]"
                        sortDir={sourcesTable.sortKey === 'id' ? sourcesTable.sortDir : null}
                        onSort={() => sourcesTable.toggleSort('id')}
                      >
                        ID
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={sourcesTable.sortKey === 'rawName' ? sourcesTable.sortDir : null}
                        onSort={() => sourcesTable.toggleSort('rawName')}
                      >
                        {isFa ? 'شیء SQL' : 'SQL Object'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={sourcesTable.sortKey === 'alias' ? sourcesTable.sortDir : null}
                        onSort={() => sourcesTable.toggleSort('alias')}
                      >
                        {isFa ? 'Alias' : 'Alias'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={sourcesTable.sortKey === 'status' ? sourcesTable.sortDir : null}
                        onSort={() => sourcesTable.toggleSort('status')}
                      >
                        {isFa ? 'وضعیت' : 'Status'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={sourcesTable.sortKey === 'connection' ? sourcesTable.sortDir : null}
                        onSort={() => sourcesTable.toggleSort('connection')}
                      >
                        {isFa ? 'اتصال مجاز' : 'Mapped Connection'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={sourcesTable.sortKey === 'columns' ? sourcesTable.sortDir : null}
                        onSort={() => sourcesTable.toggleSort('columns')}
                      >
                        {isFa ? 'ستون‌ها' : 'Referenced Columns'}
                      </TableHeaderCell>
                    </tr>
                  </TableHead>
                  <TableBody>
                    {sourcesTable.pageRows.length === 0 ? (
                      <TableState colSpan={6}>{isFa ? 'منبعی یافت نشد.' : 'No SQL sources match this search.'}</TableState>
                    ) : (
                      sourcesTable.pageRows.map((src, idx) => {
                        const overrideVal =
                          overrides[src.rawName] ?? (src.resolvedConnectionId ? String(src.resolvedConnectionId) : '');
                        const displayId = (sourcesTable.page - 1) * sourcesTable.pageSize + idx + 1;
                        return (
                          <TableRow key={src.id}>
                            <TableIdCell id={displayId} />
                            <TableCell mono className="text-ink whitespace-nowrap">
                              {src.rawName}
                            </TableCell>
                            <TableCell mono className="text-ink-muted">
                              {src.alias || '—'}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <span
                                className={
                                  src.resolutionStatus === 'resolved'
                                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                    : src.resolutionStatus === 'ambiguous'
                                      ? 'text-amber-600 dark:text-amber-400 font-medium'
                                      : 'text-rose-600 dark:text-rose-400 font-medium'
                                }
                              >
                                {src.resolutionStatus}
                              </span>
                            </TableCell>
                            <TableCell>
                              <select
                                aria-label={`Connection for ${src.rawName}`}
                                className={`${inputClass} !h-7 w-48 text-[11px]`}
                                value={overrideVal}
                                onChange={(e) =>
                                  setOverrides((prev) => ({
                                    ...prev,
                                    [src.rawName]: e.target.value,
                                  }))
                                }
                              >
                                <option value="">{isFa ? 'انتخاب نشده' : 'Unmapped'}</option>
                                {connections.map((c) => (
                                  <option key={c.id} value={String(c.id)}>
                                    {c.name} ({c.type})
                                  </option>
                                ))}
                              </select>
                            </TableCell>
                            <TableCell mono className="text-[11px] text-ink-muted max-w-[280px] truncate">
                              <span title={src.referencedColumns.join(', ')}>
                                {src.referencedColumns.length > 0 ? src.referencedColumns.join(', ') : '*'}
                              </span>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            </Panel>
          )}

          {activeTab === 'lineage' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Panel className="lg:col-span-2" title={isFa ? 'جدول Lineage ستون‌ها' : 'Column-Level Lineage'}>
                <TableContainer
                  className="max-h-[420px]"
                  toolbar={
                    <TableToolbar
                      className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                      searchValue={lineageTable.search}
                      onSearchChange={lineageTable.onSearchChange}
                      searchPlaceholder={
                        isFa ? 'جستجوی ستون خروجی یا منبع...' : 'Filter output column, source table, or operation...'
                      }
                    />
                  }
                  footer={
                    <TablePagination
                      page={lineageTable.page}
                      pageSize={lineageTable.pageSize}
                      totalItems={lineageTable.filtered.length}
                      onPageChange={lineageTable.setPage}
                      onPageSizeChange={lineageTable.setPageSize}
                      exportLabel={isFa ? 'خروجی lineage نمایش‌داده‌شده' : 'Export displayed column lineage'}
                      onExport={() =>
                        downloadTableCsv(
                          'sql-reverse-column-lineage',
                          ['ID', 'Output Column', 'Source Objects', 'Operations'],
                          lineageTable.pageRows.map((entry, idx) => [
                            idx + 1,
                            entry.outputColumn,
                            entry.sourceObjects.length > 0 ? entry.sourceObjects.join(', ') : 'literal',
                            entry.operations.join(' · '),
                          ]),
                        )
                      }
                    />
                  }
                >
                  <Table className="text-[12px]">
                    <TableHead>
                      <tr>
                        <TableHeaderCell
                          className="w-[56px]"
                          sortDir={lineageTable.sortKey === 'id' ? lineageTable.sortDir : null}
                          onSort={() => lineageTable.toggleSort('id')}
                        >
                          ID
                        </TableHeaderCell>
                        <TableHeaderCell
                          sortDir={lineageTable.sortKey === 'output' ? lineageTable.sortDir : null}
                          onSort={() => lineageTable.toggleSort('output')}
                        >
                          {isFa ? 'ستون خروجی' : 'Output Column'}
                        </TableHeaderCell>
                        <TableHeaderCell
                          sortDir={lineageTable.sortKey === 'sources' ? lineageTable.sortDir : null}
                          onSort={() => lineageTable.toggleSort('sources')}
                        >
                          {isFa ? 'منابع' : 'Source Objects'}
                        </TableHeaderCell>
                        <TableHeaderCell
                          sortDir={lineageTable.sortKey === 'operations' ? lineageTable.sortDir : null}
                          onSort={() => lineageTable.toggleSort('operations')}
                        >
                          {isFa ? 'عملیات' : 'Operations'}
                        </TableHeaderCell>
                      </tr>
                    </TableHead>
                    <TableBody>
                      {lineageTable.pageRows.length === 0 ? (
                        <TableState colSpan={4}>{isFa ? 'رکوردی یافت نشد.' : 'No lineage rows match this search.'}</TableState>
                      ) : (
                        lineageTable.pageRows.map((entry, idx) => {
                          const selected = selectedLineageCol === entry.outputColumn;
                          const displayId = (lineageTable.page - 1) * lineageTable.pageSize + idx + 1;
                          return (
                            <TableRow
                              key={entry.outputColumn}
                              interactive
                              selected={selected}
                              onClick={() => setSelectedLineageCol(entry.outputColumn)}
                            >
                              <TableIdCell id={displayId} />
                              <TableCell mono className="font-semibold text-ink whitespace-nowrap">
                                {entry.outputColumn}
                              </TableCell>
                              <TableCell mono className="text-[11px] text-ink-muted">
                                {entry.sourceObjects.length > 0 ? entry.sourceObjects.join(', ') : 'literal'}
                              </TableCell>
                              <TableCell className="text-[11px] text-ink-secondary">
                                {entry.operations.join(' · ')}
                              </TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Panel>

              <Panel title={isFa ? 'جزئیات زنجیره تبدیل' : 'Transformation Chain'}>
                <div className="p-4 text-[12px] space-y-3">
                  {activeLineageEntry ? (
                    <>
                      <div>
                        <div className="text-[11px] text-ink-subtle">{isFa ? 'ستون خروجی' : 'Output column'}</div>
                        <div className="font-mono font-semibold text-ink text-[13px] mt-0.5">
                          {activeLineageEntry.outputColumn}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-subtle">{isFa ? 'عبارت SQL' : 'SQL expression'}</div>
                        <pre dir="ltr" className="mt-1 rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle p-2 font-mono text-[11px] text-ink overflow-x-auto whitespace-pre-wrap">
                          {activeLineageEntry.expression}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-subtle">{isFa ? 'مراحل' : 'Lineage steps'}</div>
                        <ol className="mt-1.5 space-y-1.5">
                          {activeLineageEntry.steps.map((step, idx) => (
                            <li key={idx} className="flex items-start gap-2 text-[11px] text-ink-secondary">
                              <GitBranch className="w-3.5 h-3.5 text-accent-ink shrink-0 mt-0.5" strokeWidth={1.75} />
                              <span>{step}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                      {activeLineageEntry.joinDependencies.length > 0 && (
                        <div>
                          <div className="text-[11px] text-ink-subtle">{isFa ? 'وابستگی Join' : 'Join dependencies'}</div>
                          <div className="mt-1 text-[11px] text-ink-muted font-mono">
                            {activeLineageEntry.joinDependencies.join(', ')}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-ink-muted">
                      {isFa ? 'برای مشاهده جزئیات، یک ستون انتخاب کنید.' : 'Click an output column to inspect its lineage chain.'}
                    </p>
                  )}
                </div>
              </Panel>
            </div>
          )}

          {activeTab === 'compatibility' && (
            <Panel
              title={isFa ? 'گزارش سازگاری SQL با کامپوننت‌های Meridian' : 'SQL Compatibility Report'}
              subtitle={`${result.analysis.summary.fullySupportedCount} full · ${result.analysis.summary.partiallySupportedCount} partial · ${result.analysis.summary.unsupportedCount} unsupported`}
            >
              <TableContainer
                toolbar={
                  <TableToolbar
                    className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                    searchValue={compatibilityTable.search}
                    onSearchChange={compatibilityTable.onSearchChange}
                    searchPlaceholder={isFa ? 'جستجوی عملیات یا کامپوننت...' : 'Search operations or mapped components...'}
                  />
                }
                footer={
                  <TablePagination
                    page={compatibilityTable.page}
                    pageSize={compatibilityTable.pageSize}
                    totalItems={compatibilityTable.filtered.length}
                    onPageChange={compatibilityTable.setPage}
                    onPageSizeChange={compatibilityTable.setPageSize}
                    exportLabel={isFa ? 'خروجی سازگاری نمایش‌داده‌شده' : 'Export displayed compatibility report'}
                    onExport={() =>
                      downloadTableCsv(
                        'sql-reverse-compatibility',
                        ['ID', 'Operation', 'Category', 'Support', 'Mapped Component', 'Detail'],
                        compatibilityTable.pageRows.map((item, idx) => [
                          idx + 1,
                          item.operation,
                          item.category,
                          item.status.replace('_', ' '),
                          item.mappedComponentId || '',
                          `${item.detail}${item.reason ? ` — ${item.reason}` : ''}`,
                        ]),
                      )
                    }
                  />
                }
              >
                <Table className="text-[12px]">
                  <TableHead>
                    <tr>
                      <TableHeaderCell
                        className="w-[56px]"
                        sortDir={compatibilityTable.sortKey === 'id' ? compatibilityTable.sortDir : null}
                        onSort={() => compatibilityTable.toggleSort('id')}
                      >
                        ID
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={compatibilityTable.sortKey === 'operation' ? compatibilityTable.sortDir : null}
                        onSort={() => compatibilityTable.toggleSort('operation')}
                      >
                        {isFa ? 'عملیات' : 'Operation'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={compatibilityTable.sortKey === 'category' ? compatibilityTable.sortDir : null}
                        onSort={() => compatibilityTable.toggleSort('category')}
                      >
                        {isFa ? 'دسته' : 'Category'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={compatibilityTable.sortKey === 'status' ? compatibilityTable.sortDir : null}
                        onSort={() => compatibilityTable.toggleSort('status')}
                      >
                        {isFa ? 'وضعیت' : 'Support'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={compatibilityTable.sortKey === 'component' ? compatibilityTable.sortDir : null}
                        onSort={() => compatibilityTable.toggleSort('component')}
                      >
                        {isFa ? 'کامپوننت' : 'Mapped Component'}
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={compatibilityTable.sortKey === 'detail' ? compatibilityTable.sortDir : null}
                        onSort={() => compatibilityTable.toggleSort('detail')}
                      >
                        {isFa ? 'جزئیات' : 'Detail'}
                      </TableHeaderCell>
                    </tr>
                  </TableHead>
                  <TableBody>
                    {compatibilityTable.pageRows.length === 0 ? (
                      <TableState colSpan={6}>{isFa ? 'رکوردی یافت نشد.' : 'No compatibility rows match this search.'}</TableState>
                    ) : (
                      compatibilityTable.pageRows.map((item, idx) => {
                        const displayId = (compatibilityTable.page - 1) * compatibilityTable.pageSize + idx + 1;
                        return (
                          <TableRow key={`${item.operation}-${idx}`}>
                            <TableIdCell id={displayId} />
                            <TableCell className="font-medium text-ink whitespace-nowrap">{item.operation}</TableCell>
                            <TableCell className="text-ink-muted whitespace-nowrap">{item.category}</TableCell>
                            <TableCell className="whitespace-nowrap">
                              <span
                                className={
                                  item.status === 'fully_supported'
                                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                    : item.status === 'partially_supported'
                                      ? 'text-amber-600 dark:text-amber-400 font-medium'
                                      : 'text-rose-600 dark:text-rose-400 font-medium'
                                }
                              >
                                {item.status.replace('_', ' ')}
                              </span>
                            </TableCell>
                            <TableCell mono className="text-[11px] text-accent-ink whitespace-nowrap">
                              {item.mappedComponentId || '—'}
                            </TableCell>
                            <TableCell className="text-ink-muted">
                              {item.detail}
                              {item.reason ? ` — ${item.reason}` : ''}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            </Panel>
          )}

          {activeTab === 'validation' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[
                {
                  title: isFa ? 'سطح ۱ · اعتبارسنجی ساختاری DAG' : 'Level 1 · Structural DAG',
                  passed: result.generated.fourLevelValidation.level1Structural.passed,
                  checks: result.generated.fourLevelValidation.level1Structural.checks,
                },
                {
                  title: isFa ? 'سطح ۲ · اعتبارسنجی اسکیما' : 'Level 2 · Schema Alignment',
                  passed: result.generated.fourLevelValidation.level2Schema.passed,
                  checks: result.generated.fourLevelValidation.level2Schema.checks,
                },
                {
                  title: isFa ? 'سطح ۳ · هم‌ارزی معنایی' : 'Level 3 · Semantic Equivalence',
                  passed: result.generated.fourLevelValidation.level3Semantic.passed,
                  checks: result.generated.fourLevelValidation.level3Semantic.checks,
                },
              ].map((level) => (
                <Panel key={level.title} title={level.title}>
                  <ul className="p-4 space-y-2 text-[12px]">
                    {level.checks.map((chk, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        {chk.status === 'passed' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" strokeWidth={1.75} />
                        ) : chk.status === 'warning' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" strokeWidth={1.75} />
                        ) : (
                          <ShieldCheck className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" strokeWidth={1.75} />
                        )}
                        <div>
                          <div className="font-medium text-ink">{chk.name}</div>
                          <div className="text-[11px] text-ink-muted">{chk.detail}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Panel>
              ))}

              <Panel title={isFa ? 'سطح ۴ · برنامه مقایسه خروجی' : 'Level 4 · Result Comparison Plan'}>
                <div className="p-4 space-y-2 text-[12px]">
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                    {isFa
                      ? 'اجرا نشده — نیازمند Python Data Plane Worker فعال برای مقایسه داده واقعی.'
                      : 'Not executed — live row-by-row comparison requires an active Python worker.'}
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-ink-secondary text-[11px]">
                    {result.generated.fourLevelValidation.level4ResultComparison.plan.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>
              </Panel>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
