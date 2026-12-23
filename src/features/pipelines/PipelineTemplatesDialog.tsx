import { useState } from 'react';
import { ArrowRight, Layers, Sparkles } from 'lucide-react';
import { PIPELINE_TEMPLATES, type PipelineTemplate } from '../../shared/lib/pipeline-phase3';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';

interface PipelineTemplatesDialogProps {
  open: boolean;
  onClose: () => void;
  onSelectTemplate: (template: PipelineTemplate) => void;
}

const CATEGORIES = ['All', 'Incremental', 'Warehouse Fact', 'Master Data', 'Compliance / CDC', 'Lakehouse'] as const;

export function PipelineTemplatesDialog({
  open,
  onClose,
  onSelectTemplate,
}: PipelineTemplatesDialogProps) {
  const [category, setCategory] = useState<string>('All');

  const filtered =
    category === 'All'
      ? PIPELINE_TEMPLATES
      : PIPELINE_TEMPLATES.filter((tpl) => tpl.category === category);

  return (
    <Dialog
      open={open}
      title="Pipeline Templates"
      description="Pre-configured metadata blueprints aligned with SQL Server ADBC extraction, Parquet staging, and ClickHouse loading semantics."
      onClose={onClose}
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                category === cat
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((tpl) => (
            <div
              key={tpl.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-violet-400/70 dark:hover:border-violet-600/70 transition-colors"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Layers className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {tpl.name}
                    </p>
                    <p className="text-[11px] font-medium text-violet-700 dark:text-violet-300 mt-0.5">
                      {tpl.category}
                    </p>
                    </div>
                  </div>
                  <Sparkles className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {tpl.summary}
                </p>

                <div className="space-y-1 font-mono text-[11px] py-2 border-y border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1.5 text-slate-700 dark:text-slate-300">
                    <span>{tpl.extractionStrategy.replace(/_/g, ' ')}</span>
                    <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                    <span>{tpl.loadStrategy.replace(/_/g, ' ')}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {tpl.batchSize.toLocaleString()} rows/batch · {tpl.parallelism} parallel worker{tpl.parallelism === 1 ? '' : 's'}
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tpl.operationalNote}
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 mt-3 border-t border-slate-100 dark:border-slate-800">
                <span className="font-mono text-[10px] text-slate-400 truncate">
                  {tpl.scheduleCron || 'On-demand / Manual'}
                </span>
                <Button size="sm" variant="primary" onClick={() => onSelectTemplate(tpl)}>
                  <Sparkles className="w-3.5 h-3.5" />
                  Use Template
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
