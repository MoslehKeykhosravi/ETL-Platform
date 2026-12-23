import { useState } from 'react';
import {
  AlertTriangle,
  FunctionSquare,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  ParameterValueMode,
  StoredProcedureParameterBinding,
  StoredProcedureParameterDTO,
} from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { inputClass } from '../../shared/ui/FormPrimitives';
import type { DesignerFlowNode } from './designer-nodes';

interface StoredProcedureParamsEditorProps {
  schema: string;
  procedure: string;
  discoveredParams: StoredProcedureParameterDTO[];
  bindings: StoredProcedureParameterBinding[];
  upstreamNodes: DesignerFlowNode[];
  loading: boolean;
  notice: string | null;
  validationErrors: Array<{ parameter: string; message: string }>;
  onRefresh: () => void;
  onChangeBindings: (next: StoredProcedureParameterBinding[]) => void;
}

const COMMON_SQL_TYPES = [
  'int',
  'bigint',
  'decimal(18,2)',
  'float',
  'bit',
  'date',
  'datetime2',
  'nvarchar(100)',
  'varchar(255)',
  'uniqueidentifier',
];

function classifySqlType(sqlType: string): 'integer' | 'decimal' | 'boolean' | 'date' | 'datetime' | 'text' {
  const base = sqlType.toLowerCase().split('(')[0].trim();
  if (['int', 'integer', 'bigint', 'smallint', 'tinyint'].includes(base)) return 'integer';
  if (['decimal', 'numeric', 'float', 'real', 'money', 'smallmoney', 'double'].includes(base)) return 'decimal';
  if (['bit', 'boolean', 'bool'].includes(base)) return 'boolean';
  if (base === 'date') return 'date';
  if (['datetime', 'datetime2', 'smalldatetime', 'timestamp', 'datetimeoffset'].includes(base)) return 'datetime';
  return 'text';
}

export function StoredProcedureParamsEditor({
  schema,
  procedure,
  discoveredParams,
  bindings,
  upstreamNodes,
  loading,
  notice,
  validationErrors,
  onRefresh,
  onChangeBindings,
}: StoredProcedureParamsEditorProps) {
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('nvarchar(100)');
  const [newDirection, setNewDirection] = useState<'IN' | 'OUT' | 'INOUT'>('IN');
  const [newNullable, setNewNullable] = useState(true);

  const errorMap = new Map<string, string>();
  for (const err of validationErrors) {
    errorMap.set(err.parameter.toLowerCase(), err.message);
  }

  const metaMap = new Map<string, StoredProcedureParameterDTO>();
  for (const p of discoveredParams) {
    metaMap.set(p.name.toLowerCase(), p);
  }

  const updateBinding = (idx: number, patch: Partial<StoredProcedureParameterBinding>) => {
    onChangeBindings(bindings.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  };

  const removeBinding = (idx: number) => {
    onChangeBindings(bindings.filter((_, i) => i !== idx));
  };

  const handleAddManual = () => {
    const raw = newName.trim();
    if (!raw) return;
    const normalized = raw.startsWith('@') ? raw : `@${raw}`;
    if (bindings.some((b) => b.name.toLowerCase() === normalized.toLowerCase())) return;
    onChangeBindings([
      ...bindings,
      {
        name: normalized,
        dataType: newType,
        direction: newDirection,
        nullable: newNullable,
        hasDefault: false,
        valueMode: 'constant',
        constantValue: '',
      },
    ]);
    setNewName('');
  };

  const qualName = `${schema ? `[${schema}].` : ''}[${procedure}]`;

  return (
    <section className="space-y-3 pt-4 border-t border-line-subtle">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <FunctionSquare className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
          <h3 className="text-xs font-semibold text-ink">
            D. Stored Procedure Parameters ({bindings.length})
          </h3>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex items-center gap-1 text-[11px] text-violet-700 dark:text-violet-400 hover:underline disabled:opacity-40 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Discover
        </button>
      </div>

      <div className="rounded-lg border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
        <p className="font-mono font-semibold text-[11px] truncate" title={`EXEC ${qualName}`}>
          EXEC {qualName}
        </p>
        <p className="leading-relaxed">
          All parameters are bound strictly via parameterized driver calls (<span className="font-mono">?</span>) — never string-interpolated. Primary result sets are captured directly; secondary result sets and output parameters are reported explicitly by the worker when returned.
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-6 text-[11px] text-ink-muted">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Discovering parameters from sys.parameters...
        </div>
      ) : bindings.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-[11px] text-ink-muted">
          No parameters discovered for this procedure. If this procedure accepts parameters, add them below or configure the ETL worker to inspect <span className="font-mono">sys.parameters</span>.
        </div>
      ) : (
        <div className="space-y-2.5">
          {bindings.map((param, idx) => {
            const meta = metaMap.get(param.name.toLowerCase());
            const errMsg = errorMap.get(param.name.toLowerCase());
            const kind = classifySqlType(param.dataType);
            const isOutputOnly = param.direction === 'OUT';
            const isRequired = !param.nullable && !param.hasDefault && !isOutputOnly;

            return (
              <div
                key={`${param.name}-${idx}`}
                className={`rounded-lg border bg-surface p-2.5 space-y-2 ${
                  errMsg
                    ? 'border-rose-300 dark:border-rose-500/60 bg-rose-50/30 dark:bg-rose-950/15'
                    : 'border-line'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[11px] font-semibold text-ink">
                        {param.name}
                      </span>
                      {isRequired && (
                        <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                          Required
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-ink-muted">
                        {param.dataType}
                        {meta?.maxLength && meta.maxLength > 0 && !param.dataType.includes('(')
                          ? `(${meta.maxLength})`
                          : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[10px] text-ink-subtle">
                      <span>{param.direction}</span>
                      <span>{param.nullable ? 'Nullable' : 'Not null'}</span>
                      {param.hasDefault && <span>Default: {meta?.defaultValue ?? 'defined'}</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${param.name}`}
                    onClick={() => removeBinding(idx)}
                    className="p-1 rounded text-ink-subtle hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>

                {isOutputOnly ? (
                  <p className="text-[11px] text-ink-muted italic">
                    Output-only parameter — returned by SQL Server after execution.
                  </p>
                ) : (
                  <>
                    {/* Mode Switcher */}
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-surface-muted border border-line/80 w-full">
                      {(['constant', 'dynamic', 'variable'] as ParameterValueMode[]).map((mode) => {
                        const active = param.valueMode === mode;
                        const label =
                          mode === 'constant'
                            ? 'Constant'
                            : mode === 'dynamic'
                              ? 'Dynamic'
                              : 'Variable';
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => updateBinding(idx, { valueMode: mode })}
                            className={`flex-1 px-2 py-1 text-[10px] font-medium rounded transition-colors cursor-pointer ${
                              active
                                ? 'bg-surface text-ink shadow-xs'
                                : 'text-ink-muted hover:text-ink'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>

                    {param.valueMode === 'constant' && (
                      <div className="space-y-1.5">
                        {kind === 'boolean' ? (
                          <select
                            aria-label={`${param.name} value`}
                            className={`${inputClass} py-1.5 text-xs font-mono`}
                            value={
                              param.constantValue === null || param.constantValue === undefined
                                ? ''
                                : String(param.constantValue)
                            }
                            onChange={(e) => {
                              const v = e.target.value;
                              updateBinding(idx, {
                                constantValue: v === '' ? null : v === 'true',
                              });
                            }}
                          >
                            <option value="">{param.nullable ? 'NULL' : 'Select boolean...'}</option>
                            <option value="true">true (1)</option>
                            <option value="false">false (0)</option>
                          </select>
                        ) : kind === 'integer' ? (
                          <input
                            type="number"
                            step={1}
                            dir="ltr"
                            aria-label={`${param.name} value`}
                            className={`${inputClass} py-1.5 text-xs font-mono tabular-nums`}
                            value={param.constantValue === null || param.constantValue === undefined ? '' : String(param.constantValue)}
                            onChange={(e) =>
                              updateBinding(idx, {
                                constantValue: e.target.value === '' ? null : Number.parseInt(e.target.value, 10),
                              })
                            }
                            placeholder={param.nullable ? 'NULL or integer...' : 'e.g. 42'}
                          />
                        ) : kind === 'decimal' ? (
                          <input
                            type="number"
                            step="any"
                            dir="ltr"
                            aria-label={`${param.name} value`}
                            className={`${inputClass} py-1.5 text-xs font-mono tabular-nums`}
                            value={param.constantValue === null || param.constantValue === undefined ? '' : String(param.constantValue)}
                            onChange={(e) =>
                              updateBinding(idx, {
                                constantValue: e.target.value === '' ? null : Number.parseFloat(e.target.value),
                              })
                            }
                            placeholder={param.nullable ? 'NULL or decimal...' : 'e.g. 125.50'}
                          />
                        ) : kind === 'date' ? (
                          <input
                            type="date"
                            dir="ltr"
                            aria-label={`${param.name} value`}
                            className={`${inputClass} py-1.5 text-xs font-mono`}
                            value={param.constantValue ? String(param.constantValue).slice(0, 10) : ''}
                            onChange={(e) =>
                              updateBinding(idx, {
                                constantValue: e.target.value || null,
                              })
                            }
                          />
                        ) : kind === 'datetime' ? (
                          <input
                            type="datetime-local"
                            dir="ltr"
                            aria-label={`${param.name} value`}
                            className={`${inputClass} py-1.5 text-xs font-mono`}
                            value={param.constantValue ? String(param.constantValue).slice(0, 16) : ''}
                            onChange={(e) =>
                              updateBinding(idx, {
                                constantValue: e.target.value || null,
                              })
                            }
                          />
                        ) : (
                          <input
                            type="text"
                            dir="ltr"
                            aria-label={`${param.name} value`}
                            className={`${inputClass} py-1.5 text-xs font-mono`}
                            value={param.constantValue === null || param.constantValue === undefined ? '' : String(param.constantValue)}
                            onChange={(e) => updateBinding(idx, { constantValue: e.target.value })}
                            placeholder={param.nullable ? 'NULL or string value...' : `Enter ${param.dataType}...`}
                          />
                        )}
                      </div>
                    )}

                    {param.valueMode === 'dynamic' && (
                      <div className="grid grid-cols-1 gap-1.5">
                        <select
                          aria-label={`${param.name} upstream node`}
                          className={`${inputClass} py-1.5 text-xs`}
                          value={param.upstreamNodeId ?? ''}
                          onChange={(e) => updateBinding(idx, { upstreamNodeId: e.target.value })}
                        >
                          <option value="">Select upstream component...</option>
                          {upstreamNodes.map((un) => (
                            <option key={un.id} value={un.id}>
                              {un.data.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          dir="ltr"
                          aria-label={`${param.name} upstream field`}
                          className={`${inputClass} py-1.5 text-xs font-mono`}
                          value={param.upstreamOutputField ?? ''}
                          onChange={(e) => updateBinding(idx, { upstreamOutputField: e.target.value })}
                          placeholder="Output field (e.g. max_date)"
                        />
                      </div>
                    )}

                    {param.valueMode === 'variable' && (
                      <input
                        type="text"
                        dir="ltr"
                        aria-label={`${param.name} variable name`}
                        className={`${inputClass} py-1.5 text-xs font-mono`}
                        value={param.variableName ?? ''}
                        onChange={(e) => updateBinding(idx, { variableName: e.target.value })}
                        placeholder="Pipeline variable (e.g. run_date)"
                      />
                    )}
                  </>
                )}

                {errMsg && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-400 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    {errMsg}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Manual parameter entry fallback */}
      <div className="rounded-lg border border-line bg-surface-subtle/60 p-2.5 space-y-2">
        <p className="text-[11px] font-medium text-ink-secondary">
          Add parameter definition
        </p>
        <div className="grid grid-cols-[1fr_72px] gap-1.5">
          <input
            type="text"
            dir="ltr"
            placeholder="@ParamName"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className={`${inputClass} py-1.5 text-xs font-mono`}
          />
          <select
            aria-label="Parameter direction"
            value={newDirection}
            onChange={(e) => setNewDirection(e.target.value as 'IN' | 'OUT' | 'INOUT')}
            className={`${inputClass} py-1.5 text-xs`}
          >
            <option value="IN">IN</option>
            <option value="INOUT">INOUT</option>
            <option value="OUT">OUT</option>
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Parameter SQL type"
            value={newType}
            onChange={(e) => setNewType(e.target.value)}
            className={`${inputClass} py-1.5 text-xs font-mono flex-1`}
          >
            {COMMON_SQL_TYPES.map((dt) => (
              <option key={dt} value={dt}>
                {dt}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1 text-[10px] text-ink-muted whitespace-nowrap cursor-pointer">
            <input
              type="checkbox"
              checked={newNullable}
              onChange={(e) => setNewNullable(e.target.checked)}
              className="rounded border-line text-violet-700"
            />
            Null
          </label>
          <Button
            size="sm"
            variant="secondary"
            disabled={!newName.trim()}
            onClick={handleAddManual}
          >
            <Plus className="w-3 h-3" />
            Add
          </Button>
        </div>
      </div>
    </section>
  );
}
