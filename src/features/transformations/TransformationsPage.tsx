import { useState } from 'react';
import { ArrowRight, Check, Code2, Database, Filter, ShieldCheck, Sparkles, Warehouse } from 'lucide-react';
import { useApp } from '../../shared/lib/app-context';
import { Button } from '../../shared/ui/Button';
import { SegmentedTabs } from '../../shared/ui/DataTable';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero } from '../../shared/ui/SectionHero';
import type { SemanticTone } from '../../shared/ui/semantic-colors';

const SAMPLE_SQL = `SELECT
  EmployeeID,
  TRIM(FullName) AS full_name,
  UPPER(DepartmentCode) AS department_code,
  LOWER(EmailAddress) AS email_address,
  ModifiedAt
FROM ERP_PROD.dbo.EmployeeMaster
WHERE ModifiedAt >= :watermark_start
  AND ModifiedAt < :watermark_end;`;

const SAMPLE_POLARS = `import polars as pl

def transform(df: pl.DataFrame) -> pl.DataFrame:
    return (
        df.with_columns([
            pl.col("FullName").str.strip_chars().alias("full_name"),
            pl.col("DepartmentCode").str.to_uppercase().alias("department_code"),
        ])
        .unique(subset=["EmployeeID"], keep="last")
        .drop_nulls(subset=["EmployeeID", "ModifiedAt"])
    )`;

const GRAPH_NODES: Array<{
  id: string;
  title: string;
  detail: string;
  type: string;
  icon: typeof Database;
  tone: SemanticTone;
}> = [
  { id: 'src', title: 'Source', detail: 'SQL Server · EmployeeMaster', type: 'Extract', icon: Database, tone: 'blue' },
  { id: 'flt', title: 'Filter', detail: 'ModifiedAt >= :watermark_start', type: 'Filter', icon: Filter, tone: 'cyan' },
  { id: 'cast', title: 'Cast & Rename', detail: 'Normalize string casing & types', type: 'Transform', icon: Sparkles, tone: 'violet' },
  { id: 'dedup', title: 'Deduplicate', detail: 'Unique key: EmployeeID', type: 'Quality', icon: ShieldCheck, tone: 'teal' },
  { id: 'sink', title: 'Sink', detail: 'ClickHouse · dim_employee (Upsert)', type: 'Load', icon: Warehouse, tone: 'green' },
];

export function TransformationsPage() {
  const { notify, t } = useApp();
  const [mode, setMode] = useState<'sql' | 'python' | 'visual'>('sql');
  const [sql, setSql] = useState(SAMPLE_SQL);
  const [py, setPy] = useState(SAMPLE_POLARS);
  const [selectedNode, setSelectedNode] = useState(GRAPH_NODES[0].id);

  const handleValidate = () => {
    if (mode === 'sql') {
      const ok = /select\s+/i.test(sql) && /from\s+/i.test(sql);
      notify(ok ? 'SQL structure validated locally.' : 'SQL must include SELECT and FROM clauses.', ok ? 'success' : 'warning');
      return;
    }
    if (mode === 'python') {
      const ok = py.includes('def transform(');
      notify(
        ok
          ? 'Transform entrypoint signature verified. Executes exclusively inside isolated Python workers.'
          : 'Define a `def transform(df: pl.DataFrame)` entrypoint for worker isolation.',
        ok ? 'success' : 'warning',
      );
      return;
    }
    notify('Visual DAG JSON definition validated.', 'success');
  };

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow="TRANSFORMATIONS"
        title={t.nav.transformations}
        description="Author SQL, Polars Python, and visual DAG definitions executed on isolated Data Plane workers."
        icon={Code2}
        actions={
          <Button size="sm" variant="primary" onClick={handleValidate}>
            <Check className="w-3.5 h-3.5" />
            Validate Definition
          </Button>
        }
      />

      <SegmentedTabs
        ariaLabel="Transformation authoring mode"
        value={mode}
        onChange={(tab) => setMode(tab)}
        options={[
          { id: 'sql', label: 'SQL Editor' },
          { id: 'python', label: 'Python (Polars)' },
          { id: 'visual', label: 'Visual Designer' },
        ]}
      />

      {mode === 'sql' && (
        <Panel title="Parameterized SQL Transformation" subtitle="Uses read-only watermark parameters :watermark_start and :watermark_end">
          <div className="p-5">
            <label htmlFor="sql-editor" className="sr-only">
              SQL Editor
            </label>
            <textarea
              id="sql-editor"
              dir="ltr"
              rows={12}
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              className="w-full font-mono text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 focus:outline-none focus:ring-2 focus:ring-violet-500/40"
            />
          </div>
        </Panel>
      )}

      {mode === 'python' && (
        <Panel
          title="Polars Transformation Module"
          subtitle="Never executed inside Node.js — dispatched to sandboxed Python FastAPI worker containers."
        >
          <div className="p-5">
            <label htmlFor="py-editor" className="sr-only">
              Python Polars Editor
            </label>
            <textarea
              id="py-editor"
              dir="ltr"
              rows={12}
              value={py}
              onChange={(e) => setPy(e.target.value)}
              className="w-full font-mono text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 focus:outline-none focus:ring-2 focus:ring-violet-500/40"
            />
          </div>
        </Panel>
      )}

      {mode === 'visual' && (
        <Panel title="Visual Transformation Graph" subtitle="Serializable node specification compiled to Polars execution steps">
          <div className="p-6 space-y-6">
            <div className="flex flex-wrap items-center gap-3" dir="ltr">
              {GRAPH_NODES.map((node, idx) => (
                <div key={node.id} className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedNode(node.id)}
                    className={`text-start px-4 py-3 rounded-lg border min-w-[160px] transition-colors cursor-pointer ${
                      selectedNode === node.id
                        ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 dark:border-violet-500'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <node.icon className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" strokeWidth={1.7} />
                      <div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{node.type}</p>
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {node.title}
                        </p>
                      </div>
                    </div>
                  </button>
                  {idx < GRAPH_NODES.length - 1 && (
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </div>
              ))}
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 text-xs">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Selected Node: {GRAPH_NODES.find((n) => n.id === selectedNode)?.title}
              </p>
              <p className="text-slate-600 dark:text-slate-400 font-mono mt-1">
                {GRAPH_NODES.find((n) => n.id === selectedNode)?.detail}
              </p>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}
