import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Filter,
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';

export type FilterColumnType = 'text' | 'select' | 'number' | 'date' | 'boolean';

export interface TableFilterValueOption {
  value: string;
  label: string;
  count: number;
}

export interface TableFilterColumn<T = unknown> {
  id: string;
  label: string;
  type: FilterColumnType;
  /** Distinct values extracted directly from real table rows (with counts). */
  distinctValues: TableFilterValueOption[];
  options?: Array<{ value: string; label: string }>;
  accessor: (row: T) => string | number | boolean | null | undefined;
}

export interface TableFilterRule {
  id: string;
  columnId: string;
  operator: 'in' | 'contains' | 'equals' | 'gt' | 'lt' | 'after' | 'before';
  /** Single value for backward compatibility or range/text operators. */
  value: string;
  /** Multi-selected distinct values (used with operator `in`). */
  values?: string[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const MAX_VISIBLE_VALUES = 60;

function normalizeFilterCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'boolean') return raw ? 'true' : 'false';
  return String(raw).trim();
}

function formatFilterValueLabel(rawValue: string, type: FilterColumnType): string {
  if (type === 'boolean') {
    if (rawValue === 'true') return 'True';
    if (rawValue === 'false') return 'False';
  }
  if (type === 'select') {
    return rawValue.replace(/_/g, ' ');
  }
  return rawValue;
}

function getRuleSelectedValues(rule: TableFilterRule): string[] {
  if (Array.isArray(rule.values) && rule.values.length > 0) return rule.values;
  if (rule.value.trim()) return [rule.value.trim()];
  return [];
}

/**
 * Automatically infers column filter types and extracts real distinct values (with row counts)
 * directly from the current table rows. No hardcoded filter values are used.
 */
export function buildFilterColumns<T>(
  rows: T[],
  definitions: Array<{
    id: string;
    label: string;
    type?: FilterColumnType;
    options?: Array<{ value: string; label: string }>;
    accessor: (row: T) => string | number | boolean | null | undefined;
  }>,
): TableFilterColumn<T>[] {
  return definitions.map((def) => {
    const counts = new Map<string, number>();
    const sample: Array<string | number | boolean> = [];

    for (const row of rows) {
      const raw = def.accessor(row);
      if (raw === null || raw === undefined) continue;
      const normalized = normalizeFilterCell(raw);
      if (!normalized) continue;
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
      if (sample.length < 30) sample.push(raw);
    }

    let inferredType: FilterColumnType = def.type ?? 'text';
    if (!def.type && sample.length > 0) {
      if (sample.every((v) => typeof v === 'boolean')) {
        inferredType = 'boolean';
      } else if (
        sample.every(
          (v) =>
            typeof v === 'number' ||
            (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())),
        )
      ) {
        inferredType = 'number';
      } else if (sample.every((v) => typeof v === 'string' && DATE_RE.test(v.trim()))) {
        inferredType = 'date';
      } else if (counts.size >= 1 && counts.size <= 16 && sample.every((v) => String(v).length <= 48)) {
        inferredType = 'select';
      }
    }

    const optionLabelMap = new Map(
      (def.options ?? []).map((opt) => [opt.value, opt.label]),
    );

    const distinctValues: TableFilterValueOption[] = Array.from(counts.entries())
      .map(([value, count]) => ({
        value,
        label: optionLabelMap.get(value) ?? formatFilterValueLabel(value, inferredType),
        count,
      }))
      .sort((a, b) => {
        if (inferredType === 'number') {
          const na = Number(a.value);
          const nb = Number(b.value);
          if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        }
        if (inferredType === 'date') {
          return b.value.localeCompare(a.value);
        }
        return a.label.localeCompare(b.label);
      });

    return {
      id: def.id,
      label: def.label,
      type: inferredType,
      distinctValues,
      options: def.options,
      accessor: def.accessor,
    };
  });
}

/**
 * Evaluates active filter rules against a single row.
 * Uses AND semantics across columns and OR semantics across selected values within a column.
 */
export function matchesTableFilters<T>(
  row: T,
  rules: TableFilterRule[],
  columns: TableFilterColumn<T>[],
): boolean {
  if (rules.length === 0) return true;
  const colMap = new Map(columns.map((c) => [c.id, c]));

  return rules.every((rule) => {
    const col = colMap.get(rule.columnId);
    if (!col) return true;
    const selectedValues = getRuleSelectedValues(rule);
    if (selectedValues.length === 0) return true;

    const cellRaw = col.accessor(row);
    const cellNormalized = normalizeFilterCell(cellRaw);
    if (!cellNormalized) return false;

    if (rule.operator === 'in' || selectedValues.length > 1) {
      const targetSet = new Set(selectedValues.map((v) => v.toLowerCase()));
      return targetSet.has(cellNormalized.toLowerCase());
    }

    const single = selectedValues[0]!;
    if (col.type === 'number' && (rule.operator === 'gt' || rule.operator === 'lt')) {
      const numCell = Number(cellRaw);
      const numFilter = Number(single);
      if (Number.isNaN(numCell) || Number.isNaN(numFilter)) return false;
      return rule.operator === 'gt' ? numCell >= numFilter : numCell <= numFilter;
    }

    if (col.type === 'date' && (rule.operator === 'after' || rule.operator === 'before')) {
      const dCell = Date.parse(cellNormalized);
      const dFilter = Date.parse(single);
      if (Number.isNaN(dCell) || Number.isNaN(dFilter)) return false;
      return rule.operator === 'before' ? dCell <= dFilter + 86_400_000 - 1 : dCell >= dFilter;
    }

    const strCell = cellNormalized.toLowerCase();
    const strFilter = single.toLowerCase();
    if (rule.operator === 'equals') return strCell === strFilter;
    return strCell.includes(strFilter);
  });
}

/**
 * Reusable hook to manage multi-column, multi-value table filter state.
 */
export function useTableFilters<T>(
  rows: T[],
  definitions: Array<{
    id: string;
    label: string;
    type?: FilterColumnType;
    options?: Array<{ value: string; label: string }>;
    accessor: (row: T) => string | number | boolean | null | undefined;
  }>,
) {
  const [rules, setRules] = useState<TableFilterRule[]>([]);

  const columns = useMemo(() => buildFilterColumns(rows, definitions), [rows, definitions]);

  const filteredRows = useMemo(
    () => rows.filter((row) => matchesTableFilters(row, rules, columns)),
    [rows, rules, columns],
  );

  const activeCount = useMemo(
    () => rules.reduce((sum, r) => sum + (getRuleSelectedValues(r).length > 0 ? 1 : 0), 0),
    [rules],
  );

  return {
    columns,
    rules,
    setRules,
    activeCount,
    filteredRows,
    clearFilters: () => setRules([]),
  };
}

export interface TableFilterButtonProps {
  columns: TableFilterColumn<any>[];
  rules: TableFilterRule[];
  onChange: (rules: TableFilterRule[]) => void;
  tooltip?: string;
  loading?: boolean;
  error?: string | null;
}

/**
 * Global icon-only Filter button placed directly to the left of the Show/display control.
 * Opens a compact two-pane popup where users pick a column, browse real distinct values
 * from that column (with search for large datasets), multi-select values, inspect active
 * chips (e.g. `Status: Active, Pending`), remove individual values, and Apply or Clear.
 */
export function TableFilterButton({
  columns,
  rules,
  onChange,
  tooltip = 'Filter',
  loading = false,
  error = null,
}: TableFilterButtonProps) {
  const [open, setOpen] = useState(false);
  const [activeColumnId, setActiveColumnId] = useState<string>(columns[0]?.id ?? '');
  const [valueSearch, setValueSearch] = useState('');
  const [draftMap, setDraftMap] = useState<Record<string, string[]>>({});
  const containerRef = useRef<HTMLDivElement>(null);

  const buildDraftMapFromRules = (sourceRules: TableFilterRule[]): Record<string, string[]> => {
    const map: Record<string, string[]> = {};
    for (const rule of sourceRules) {
      const vals = getRuleSelectedValues(rule);
      if (vals.length === 0) continue;
      map[rule.columnId] = Array.from(new Set([...(map[rule.columnId] ?? []), ...vals]));
    }
    return map;
  };

  useEffect(() => {
    if (!open) return;
    setDraftMap(buildDraftMapFromRules(rules));
    setValueSearch('');
    setActiveColumnId((prev) =>
      columns.some((c) => c.id === prev) ? prev : (columns[0]?.id ?? ''),
    );
  }, [open, rules, columns]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const appliedSummary = useMemo(() => {
    const entries: Array<{ columnId: string; label: string; values: string[] }> = [];
    for (const col of columns) {
      const vals = draftMap[col.id];
      if (vals && vals.length > 0) {
        entries.push({ columnId: col.id, label: col.label, values: vals });
      }
    }
    return entries;
  }, [columns, draftMap]);

  const activeFilterCount = useMemo(
    () => rules.filter((r) => getRuleSelectedValues(r).length > 0).length,
    [rules],
  );

  const selectedColumn = useMemo(
    () => columns.find((c) => c.id === activeColumnId) ?? columns[0] ?? null,
    [columns, activeColumnId],
  );

  const filteredValues = useMemo(() => {
    if (!selectedColumn) return [];
    const q = valueSearch.trim().toLowerCase();
    const list = selectedColumn.distinctValues;
    if (!q) return list;
    return list.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q),
    );
  }, [selectedColumn, valueSearch]);

  const visibleValues = filteredValues.slice(0, MAX_VISIBLE_VALUES);
  const selectedForActiveCol = selectedColumn ? (draftMap[selectedColumn.id] ?? []) : [];

  const toggleValue = (columnId: string, val: string) => {
    setDraftMap((prev) => {
      const current = prev[columnId] ?? [];
      const exists = current.includes(val);
      const next = exists ? current.filter((v) => v !== val) : [...current, val];
      if (next.length === 0) {
        const copy = { ...prev };
        delete copy[columnId];
        return copy;
      }
      return { ...prev, [columnId]: next };
    });
  };

  const removeSingleValue = (columnId: string, val: string) => {
    setDraftMap((prev) => {
      const next = (prev[columnId] ?? []).filter((v) => v !== val);
      if (next.length === 0) {
        const copy = { ...prev };
        delete copy[columnId];
        return copy;
      }
      return { ...prev, [columnId]: next };
    });
  };

  const clearColumn = (columnId: string) => {
    setDraftMap((prev) => {
      const copy = { ...prev };
      delete copy[columnId];
      return copy;
    });
  };

  const selectAllVisible = () => {
    if (!selectedColumn || visibleValues.length === 0) return;
    setDraftMap((prev) => ({
      ...prev,
      [selectedColumn.id]: Array.from(
        new Set([...(prev[selectedColumn.id] ?? []), ...visibleValues.map((v) => v.value)]),
      ),
    }));
  };

  const handleApply = () => {
    const nextRules: TableFilterRule[] = Object.entries(draftMap)
      .filter(([, vals]) => vals.length > 0)
      .map(([columnId, vals]) => ({
        id: `flt_${columnId}`,
        columnId,
        operator: 'in',
        value: vals[0] ?? '',
        values: vals,
      }));
    onChange(nextRules);
    setOpen(false);
  };

  const handleClearAll = () => {
    setDraftMap({});
    onChange([]);
    setOpen(false);
  };

  const getValueLabel = (columnId: string, rawVal: string) => {
    const col = columns.find((c) => c.id === columnId);
    const match = col?.distinctValues.find((d) => d.value === rawVal);
    return match?.label ?? rawVal.replace(/_/g, ' ');
  };

  if (columns.length === 0) return null;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        title={activeFilterCount > 0 ? `${tooltip} (${activeFilterCount} active)` : tooltip}
        aria-label={activeFilterCount > 0 ? `${tooltip} (${activeFilterCount} active)` : tooltip}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`relative h-[var(--gradian-control-h)] w-[var(--gradian-control-h)] rounded-full inline-flex items-center justify-center border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${
          open || activeFilterCount > 0
            ? 'bg-accent-soft border-[var(--gradian-primary-border)] text-accent-ink'
            : 'bg-surface border-line text-ink-secondary hover:text-ink hover:bg-surface-muted hover:border-line-strong'
        }`}
      >
        <Filter className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
        {activeFilterCount > 0 && (
          <sup
            className="absolute -top-0.5 -end-0.5 min-w-4 h-4 px-1 rounded-full bg-violet-600 text-white text-[9px] font-semibold tabular-nums flex items-center justify-center ring-2 ring-surface"
            aria-hidden="true"
          >
            {activeFilterCount}
          </sup>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Filter table"
          className="absolute top-full mt-2 end-0 w-[340px] sm:w-[468px] max-w-[calc(100vw-2rem)] z-[var(--gradian-z-modal)] rounded-[var(--gradian-radius-popover)] border border-line bg-surface shadow-[var(--gradian-shadow-popover)] p-3 space-y-2.5 meridian-popover-enter"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-line-subtle">
            <div className="flex items-center gap-2 min-w-0">
              <Filter className="w-3.5 h-3.5 text-accent-ink shrink-0" strokeWidth={1.8} />
              <span className="text-xs font-semibold text-ink">Filter by Column Values</span>
              {appliedSummary.length > 0 && (
                <span className="text-[10.5px] text-accent-ink font-medium tabular-nums">
                  · {appliedSummary.length}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close filter popup"
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-muted cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Active Selected Values Summary */}
          {appliedSummary.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-surface-subtle/80 border border-line-subtle px-2 py-1.5 max-h-24 overflow-y-auto">
              {appliedSummary.map((entry) => (
                <div
                  key={entry.columnId}
                  className="inline-flex flex-wrap items-center gap-1 text-[10.5px] bg-accent-soft/80 border border-[var(--gradian-primary-border)]/50 rounded-md px-1.5 py-0.5 text-accent-ink"
                >
                  <span className="font-semibold">{entry.label}:</span>
                  {entry.values.map((val, idx) => (
                    <span key={val} className="inline-flex items-center gap-0.5">
                      <span className="max-w-[110px] truncate">{getValueLabel(entry.columnId, val)}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${getValueLabel(entry.columnId, val)} from ${entry.label}`}
                        onClick={() => removeSingleValue(entry.columnId, val)}
                        className="hover:text-rose-600 cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                      {idx < entry.values.length - 1 && <span className="opacity-50">,</span>}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Two-pane Column + Value Picker */}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-ink-muted">
              <Loader2 className="w-4 h-4 animate-spin text-accent-ink" />
              Loading filter values...
            </div>
          ) : error ? (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-[152px_minmax(0,1fr)] gap-2.5 min-h-[210px] max-h-[280px]">
              {/* Left: Available Columns */}
              <div className="border border-line-subtle rounded-lg overflow-y-auto bg-surface-subtle/40 divide-y divide-line-subtle max-h-[120px] sm:max-h-[270px]">
                {columns.map((col) => {
                  const isActive = col.id === selectedColumn?.id;
                  const count = draftMap[col.id]?.length ?? 0;
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => {
                        setActiveColumnId(col.id);
                        setValueSearch('');
                      }}
                      className={`w-full flex items-center justify-between gap-1.5 px-2.5 py-2 text-start text-[11.5px] transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-accent-soft text-accent-ink font-semibold'
                          : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                      }`}
                    >
                      <span className="truncate">{col.label}</span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {count > 0 && (
                          <span className="min-w-4 h-4 px-1 rounded-full bg-violet-600 text-white text-[9.5px] font-semibold tabular-nums inline-flex items-center justify-center">
                            {count}
                          </span>
                        )}
                        <ChevronRight className={`w-3 h-3 opacity-60 ${isActive ? 'text-accent-ink' : ''}`} />
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Right: Searchable Distinct Values */}
              <div className="flex flex-col border border-line-subtle rounded-lg overflow-hidden bg-surface min-h-[160px] max-h-[270px]">
                <div className="p-1.5 border-b border-line-subtle flex items-center gap-1.5 bg-surface-subtle/40">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3 h-3 text-ink-subtle absolute start-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={valueSearch}
                      onChange={(e) => setValueSearch(e.target.value)}
                      placeholder={`Search ${selectedColumn?.label ?? 'values'}...`}
                      aria-label={`Search ${selectedColumn?.label ?? 'column'} values`}
                      className="w-full h-7 ps-6 pe-2 rounded-md border border-line bg-surface text-[11px] text-ink placeholder:text-ink-subtle focus:outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-500/20"
                    />
                  </div>
                  {visibleValues.length > 0 && (
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      className="text-[10.5px] font-medium text-accent-ink hover:underline cursor-pointer px-1 whitespace-nowrap"
                    >
                      All
                    </button>
                  )}
                  {selectedForActiveCol.length > 0 && selectedColumn && (
                    <button
                      type="button"
                      onClick={() => clearColumn(selectedColumn.id)}
                      className="text-[10.5px] text-ink-muted hover:text-ink hover:underline cursor-pointer px-1 whitespace-nowrap"
                    >
                      None
                    </button>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-line-subtle/60 p-1">
                  {!selectedColumn || selectedColumn.distinctValues.length === 0 ? (
                    <p className="text-[11px] text-ink-muted text-center py-8 px-2">
                      No values available in this column.
                    </p>
                  ) : visibleValues.length === 0 ? (
                    <p className="text-[11px] text-ink-muted text-center py-8 px-2">
                      No values match “{valueSearch}”.
                    </p>
                  ) : (
                    visibleValues.map((opt) => {
                      const checked = selectedForActiveCol.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={checked}
                          onClick={() => toggleValue(selectedColumn.id, opt.value)}
                          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-start text-[11.5px] transition-colors cursor-pointer ${
                            checked
                              ? 'bg-accent-soft/80 text-ink font-medium'
                              : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded-[4px] border inline-flex items-center justify-center shrink-0 transition-colors ${
                              checked
                                ? 'bg-violet-600 border-violet-600 text-white'
                                : 'border-line-strong bg-surface'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5" strokeWidth={2.5} />}
                          </span>
                          <span className="truncate flex-1" title={opt.label}>
                            {opt.label}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-ink-subtle shrink-0">
                            {opt.count}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {filteredValues.length > MAX_VISIBLE_VALUES && (
                  <div className="px-2 py-1 border-t border-line-subtle bg-surface-subtle/50 text-[10px] text-ink-muted">
                    Showing {MAX_VISIBLE_VALUES} of {filteredValues.length} values — refine search to narrow.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-line-subtle">
            <span className="text-[10.5px] text-ink-muted tabular-nums">
              {appliedSummary.length === 0
                ? 'Select values to filter'
                : `${appliedSummary.reduce((n, e) => n + e.values.length, 0)} value(s) selected`}
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-line text-[11.5px] font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Clear
              </button>
              <button
                type="button"
                onClick={handleApply}
                className="h-7 px-3 rounded-full bg-violet-600 text-white text-[11.5px] font-medium hover:bg-violet-700 cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
