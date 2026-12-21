import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Eye, Trash2, X } from 'lucide-react';
import {
  getComponentById,
  type ComponentConfigField,
} from '../../server/domain/component-registry';
import type { ConnectionDTO } from '../../shared/types/platform';
import type { GraphValidationIssue } from '../../server/domain/dag-engine';
import { Button } from '../../shared/ui/Button';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import type { DesignerFlowNode } from './designer-nodes';

type PanelTab = 'general' | 'specific' | 'io' | 'advanced' | 'validation' | 'preview';

interface NodeConfigPanelProps {
  node: DesignerFlowNode;
  connections: ConnectionDTO[];
  issues: GraphValidationIssue[];
  onClose: () => void;
  onUpdateNode: (nodeId: string, patch: { label?: string; disabled?: boolean; config?: Record<string, unknown> }) => void;
  onDuplicate: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
}

const TABS: Array<{ id: PanelTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'specific', label: 'Config' },
  { id: 'io', label: 'I/O' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'validation', label: 'Validate' },
  { id: 'preview', label: 'Preview' },
];

export function NodeConfigPanel({
  node,
  connections,
  issues,
  onClose,
  onUpdateNode,
  onDuplicate,
  onDelete,
}: NodeConfigPanelProps) {
  const [tab, setTab] = useState<PanelTab>('specific');
  const def = getComponentById(node.data.componentId);
  const nodeIssues = issues.filter((i) => i.nodeId === node.id);

  const setConfigKey = (key: string, value: unknown) => {
    onUpdateNode(node.id, {
      config: {
        ...node.data.config,
        [key]: value,
      },
    });
  };

  const renderField = (field: ComponentConfigField) => {
    const val = node.data.config[field.key] ?? field.defaultValue ?? '';

    if (field.type === 'connection') {
      const compatible = def?.connectionType
        ? connections.filter((c) => c.type === def.connectionType || c.role === 'both')
        : connections;
      return (
        <Field key={field.key} label={`${field.label}${field.required ? ' *' : ''}`} htmlFor={`cfg-${field.key}`} hint={field.helpText}>
          <select
            id={`cfg-${field.key}`}
            className={inputClass}
            value={String(val)}
            onChange={(e) => setConfigKey(field.key, e.target.value)}
          >
            <option value="">Select saved connection...</option>
            {(compatible.length > 0 ? compatible : connections).map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </Field>
      );
    }

    if (field.type === 'boolean') {
      return (
        <label key={field.key} className="flex items-start gap-2.5 py-1 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(val)}
            onChange={(e) => setConfigKey(field.key, e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-violet-700 focus:ring-violet-600"
          />
          <span>
            <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">{field.label}</span>
            {field.helpText && <span className="block text-[11px] text-slate-500">{field.helpText}</span>}
          </span>
        </label>
      );
    }

    if (field.type === 'select') {
      return (
        <Field key={field.key} label={`${field.label}${field.required ? ' *' : ''}`} htmlFor={`cfg-${field.key}`} hint={field.helpText}>
          <select
            id={`cfg-${field.key}`}
            className={inputClass}
            value={String(val)}
            onChange={(e) => setConfigKey(field.key, e.target.value)}
          >
            {(field.options ?? []).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </Field>
      );
    }

    if (field.type === 'sql' || field.type === 'python' || field.type === 'textarea' || field.type === 'json') {
      return (
        <Field key={field.key} label={`${field.label}${field.required ? ' *' : ''}`} htmlFor={`cfg-${field.key}`} hint={field.helpText}>
          <textarea
            id={`cfg-${field.key}`}
            rows={field.type === 'sql' || field.type === 'python' ? 6 : 3}
            dir="ltr"
            className={`${inputClass} font-mono text-xs leading-relaxed`}
            value={String(val)}
            onChange={(e) => setConfigKey(field.key, e.target.value)}
            placeholder={field.placeholder}
          />
        </Field>
      );
    }

    return (
      <Field key={field.key} label={`${field.label}${field.required ? ' *' : ''}`} htmlFor={`cfg-${field.key}`} hint={field.helpText}>
        <input
          id={`cfg-${field.key}`}
          type={field.type === 'number' ? 'number' : 'text'}
          dir="ltr"
          className={`${inputClass} ${field.type === 'number' ? 'font-mono tabular-nums' : ''}`}
          value={String(val)}
          onChange={(e) =>
            setConfigKey(field.key, field.type === 'number' ? Number(e.target.value) : e.target.value)
          }
          placeholder={field.placeholder}
        />
      </Field>
    );
  };

  const fields = def?.configFields ?? [];
  const specificFields = fields.filter((f) => !f.group || f.group === 'specific');
  const ioFields = fields.filter((f) => f.group === 'input' || f.group === 'output');
  const advancedFields = fields.filter((f) => f.group === 'advanced');

  return (
    <aside className="w-full lg:w-[340px] shrink-0 border-s border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {node.data.label}
          </p>
          <p className="text-[11px] font-mono text-slate-500 truncate">{def?.name ?? node.data.componentId}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="Duplicate node"
            onClick={() => onDuplicate(node.id)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Delete node"
            onClick={() => onDelete(node.id)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Close panel"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-1.5 pt-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-0.5 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-1.5 py-1.5 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
              tab === t.id
                ? 'border-violet-700 text-violet-700 dark:text-violet-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {t.label}
            {t.id === 'validation' && nodeIssues.length > 0 && (
              <span className="ms-0.5 text-red-600 font-mono">({nodeIssues.length})</span>
            )}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {tab === 'general' && (
          <>
            <Field label="Node Label" htmlFor="node-label">
              <input
                id="node-label"
                className={inputClass}
                value={node.data.label}
                onChange={(e) => onUpdateNode(node.id, { label: e.target.value })}
              />
            </Field>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(node.data.disabled)}
                onChange={(e) => onUpdateNode(node.id, { disabled: e.target.checked })}
                className="rounded border-slate-300 text-violet-700"
              />
              <span className="text-slate-700 dark:text-slate-300">Disable this node during execution</span>
            </label>
            {def && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 bg-slate-50 dark:bg-slate-950">
                <p className="font-medium text-slate-800 dark:text-slate-200">{def.name}</p>
                <p className="text-slate-500">{def.shortDescription}</p>
                {def.supportedDrivers && def.supportedDrivers.length > 0 && (
                  <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    Drivers: {def.supportedDrivers.join(', ')}
                  </p>
                )}
                <p className="text-[11px] text-slate-500">Compatibility: {def.compatibilityRequirements}</p>
              </div>
            )}
          </>
        )}

        {tab === 'specific' && (
          <>
            {specificFields.length === 0 ? (
              <p className="text-slate-500">No component-specific parameters defined.</p>
            ) : (
              specificFields.map(renderField)
            )}
            {def?.category === 'destinations' && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <Field label="Output Strategy" htmlFor="cfg-strategy">
                  <select
                    id="cfg-strategy"
                    className={inputClass}
                    value={String(node.data.config.outputStrategy ?? 'file_parquet')}
                    onChange={(e) => setConfigKey('outputStrategy', e.target.value)}
                  >
                    <option value="file_parquet">Strategy A — File-Based Parquet Processing (Recommended)</option>
                    <option value="direct_warehouse">Strategy B — Direct Warehouse Loading</option>
                  </select>
                </Field>
              </div>
            )}
          </>
        )}

        {tab === 'io' && (
          <>
            {ioFields.length > 0 ? (
              ioFields.map(renderField)
            ) : (
              <div className="space-y-2 text-slate-500">
                <p>
                  Inputs accepted: <span className="font-mono text-slate-800 dark:text-slate-200">{def?.inputs.min ?? 0}–{def?.inputs.max ?? 1}</span>
                </p>
                <p>
                  Outputs produced: <span className="font-mono text-slate-800 dark:text-slate-200">{def?.outputs.min ?? 0}–{def?.outputs.max ?? 1}</span>
                </p>
                <p className="text-[11px]">
                  Schema propagation runs automatically during topological validation on the backend.
                </p>
              </div>
            )}
          </>
        )}

        {tab === 'advanced' && (
          <>
            {advancedFields.length > 0 ? advancedFields.map(renderField) : (
              <>
                <Field label="Retry Count" htmlFor="cfg-retries">
                  <input
                    id="cfg-retries"
                    type="number"
                    min={0}
                    max={5}
                    className={`${inputClass} font-mono tabular-nums`}
                    value={Number(node.data.config.retries ?? 1)}
                    onChange={(e) => setConfigKey('retries', Number(e.target.value))}
                  />
                </Field>
                <Field label="Timeout (seconds)" htmlFor="cfg-timeout">
                  <input
                    id="cfg-timeout"
                    type="number"
                    min={10}
                    max={3600}
                    className={`${inputClass} font-mono tabular-nums`}
                    value={Number(node.data.config.timeoutSeconds ?? 300)}
                    onChange={(e) => setConfigKey('timeoutSeconds', Number(e.target.value))}
                  />
                </Field>
              </>
            )}
            {def?.id === 'code_python' && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                Custom Python runs inside an isolated worker subprocess with AST validation and timeout limits — never inside the API server process.
              </p>
            )}
          </>
        )}

        {tab === 'validation' && (
          <div className="space-y-2">
            {nodeIssues.length === 0 ? (
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>No validation issues detected on this node.</span>
              </div>
            ) : (
              nodeIssues.map((issue, idx) => (
                <div
                  key={`${issue.code}-${idx}`}
                  className={`rounded-lg border p-2.5 text-[11px] flex items-start gap-2 ${
                    issue.severity === 'error'
                      ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                      : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-mono font-semibold">{issue.code}</p>
                    <p>{issue.message}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'preview' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1.5">
              <p className="font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" />
                Configuration Snapshot
              </p>
              <pre dir="ltr" className="font-mono text-[10px] text-slate-600 dark:text-slate-400 overflow-x-auto whitespace-pre-wrap">
                {JSON.stringify(node.data.config, null, 2)}
              </pre>
            </div>
            <p className="text-[11px] text-slate-500">
              Live row sampling executes through the Python Data Plane worker when connected to an active source.
            </p>
          </div>
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex justify-end">
        <Button size="sm" variant="secondary" onClick={onClose}>
          Done
        </Button>
      </div>
    </aside>
  );
}
