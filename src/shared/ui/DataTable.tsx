import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Download,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react';
import { SelectDropdown } from './SelectDropdown';
import { TableFilterButton, type TableFilterButtonProps } from './TableFilter';

/* -------------------------------------------------------------------------- */
/* Segmented Tabs                                                             */
/* -------------------------------------------------------------------------- */

export interface TabOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

interface SegmentedTabsProps<T extends string = string> {
  options: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}

export function SegmentedTabs<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel = 'View tabs',
  className = '',
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-full bg-surface-muted border border-line/80 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`inline-flex items-center gap-1.5 h-7.5 px-3 rounded-full text-[length:var(--gradian-fs-btn-sm)] font-medium whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer ${
              active
                ? 'bg-surface text-ink shadow-[0_1px_4px_rgba(16,17,22,0.09)] dark:bg-[#232838] dark:text-white'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={`text-[length:var(--gradian-fs-badge)] font-semibold tabular-nums px-1.5 py-0.5 rounded-full ${
                  active
                    ? 'bg-accent-soft text-accent-ink'
                    : 'bg-line/70 text-ink-muted'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Table Toolbar (matches Gradian Dashboards / Apps directory toolbar)        */
/* -------------------------------------------------------------------------- */

interface TableToolbarProps {
  title?: string;
  subtitle?: string;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  viewMode?: 'grid' | 'list';
  onViewModeChange?: (mode: 'grid' | 'list') => void;
  tableFilter?: TableFilterButtonProps;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function TableToolbar({
  title,
  subtitle,
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search records...',
  viewMode,
  onViewModeChange,
  tableFilter,
  filters,
  actions,
  className = '',
}: TableToolbarProps) {
  return (
    <div
      className={`bg-surface border border-line/85 rounded-[var(--gradian-radius-card)] soft-surface-card px-5 py-3.5 flex flex-col gap-3 ${className}`}
    >
      {(title || subtitle || (actions && !onSearchChange && !filters && !onViewModeChange)) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h3 className="text-[13px] font-semibold tracking-tight text-ink truncate">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-xs text-ink-muted mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          {actions && !onSearchChange && !filters && !onViewModeChange && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
          )}
        </div>
      )}

      {(onSearchChange || filters || tableFilter || onViewModeChange || (actions && (onSearchChange || filters || tableFilter || onViewModeChange))) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-[220px] lg:flex-nowrap">
            {onSearchChange && (
              <div className="relative flex-1 min-w-[160px] max-w-sm">
                <Search
                  className="w-4 h-4 text-ink-subtle absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchValue ?? ''}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  className="w-full h-[var(--gradian-control-h)] rounded-full border border-line bg-surface-subtle ps-9 pe-8 text-[length:var(--gradian-fs-input)] text-ink placeholder:text-ink-subtle transition-colors focus:outline-none focus:bg-surface focus:border-violet-400 dark:focus:border-violet-500/70 focus:ring-2 focus:ring-violet-500/18"
                />
                {searchValue && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => onSearchChange('')}
                    className="absolute end-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center text-ink-subtle hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer"
                  >
                    <X className="w-3 h-3" strokeWidth={2} />
                  </button>
                )}
              </div>
            )}
            {filters}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 ms-auto">
          {actions && (onSearchChange || filters || tableFilter || onViewModeChange) && (
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
          )}
          {tableFilter && <TableFilterButton {...tableFilter} />}
          {onViewModeChange && (
            <div className="inline-flex items-center gap-1 p-1 rounded-[var(--gradian-radius-control)] bg-surface-muted border border-line/80 shrink-0">
              <button
                type="button"
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                onClick={() => onViewModeChange('grid')}
                className={`w-8 h-8 rounded-[9px] flex items-center justify-center transition-all duration-150 cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-violet-600 text-white shadow-[var(--gradian-shadow-primary)]'
                    : 'text-ink-muted hover:text-ink hover:bg-surface/70'
                }`}
              >
                <LayoutGrid className="w-4 h-4" strokeWidth={1.7} />
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                onClick={() => onViewModeChange('list')}
                className={`w-8 h-8 rounded-[9px] flex items-center justify-center transition-all duration-150 cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-violet-600 text-white shadow-[var(--gradian-shadow-primary)]'
                    : 'text-ink-muted hover:text-ink hover:bg-surface/70'
                }`}
              >
                <List className="w-4 h-4" strokeWidth={1.7} />
              </button>
            </div>
          )}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Unified Gradian Table Primitives                                           */
/* -------------------------------------------------------------------------- */

export type SortDirection = 'asc' | 'desc' | null;

export function TableScroll({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain ${className}`}>
      {children}
    </div>
  );
}

export function TableContainer({
  children,
  toolbar,
  footer,
  className = '',
}: {
  children: React.ReactNode;
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`w-full min-w-0 max-w-full bg-surface border border-line/85 rounded-[var(--gradian-radius-card)] soft-surface-card isolate ${className}`}
    >
      {toolbar && (
        <div className="relative z-20 w-full min-w-0 border-b border-line-subtle bg-surface rounded-t-[var(--gradian-radius-card)] px-4 sm:px-5 py-3.5">
          {toolbar}
        </div>
      )}
      <div className="w-full min-w-0 p-3 sm:p-4">
        <div className="w-full min-w-0 overflow-hidden rounded-[16px] border border-line/80 bg-surface">
          {footer && <div className="w-full min-w-0 border-b border-line-subtle">{footer}</div>}
          <TableScroll>{children}</TableScroll>
        </div>
      </div>
    </div>
  );
}

export function Table({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <table
      className={`meridian-data-table w-full min-w-0 text-[length:var(--gradian-fs-table-body)] border-separate border-spacing-0 ${className}`}
    >
      {children}
    </table>
  );
}

export function TableState({
  colSpan,
  children,
}: {
  colSpan: number;
  children: React.ReactNode;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-5 py-10 text-center text-xs text-ink-muted">
        {children}
      </td>
    </tr>
  );
}

export function TableIdCell({
  id,
  prefix = '#',
  className = '',
}: {
  id: string | number | null | undefined;
  prefix?: string;
  className?: string;
}) {
  const display = id === null || id === undefined || id === '' ? '—' : `${prefix}${id}`;
  return (
    <TableCell
      mono
      className={`whitespace-nowrap text-ink-muted font-medium tabular-nums w-[76px] ${className}`}
    >
      <span title={String(id ?? '')}>{display}</span>
    </TableCell>
  );
}

export function TableHead({ children }: { children: React.ReactNode }) {
  return (
    <thead className="bg-surface-subtle text-[length:var(--gradian-fs-table-head)] font-semibold uppercase tracking-[0.04em] text-ink-muted">
      {children}
    </thead>
  );
}

interface TableHeaderCellProps {
  children: React.ReactNode;
  align?: 'start' | 'center' | 'end';
  sortDir?: SortDirection;
  onSort?: () => void;
  className?: string;
}

export function TableHeaderCell({
  children,
  align: _align = 'center',
  sortDir = null,
  onSort,
  className = '',
}: TableHeaderCellProps) {
  return (
    <th
      className={`h-[var(--gradian-table-head-h)] px-3 first:ps-4 last:pe-4 whitespace-nowrap select-none border-b border-line border-e border-line-subtle/70 last:border-e-0 text-center ${className}`}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className="w-full inline-flex items-center justify-center gap-1.5 hover:text-ink transition-colors cursor-pointer group"
        >
          <span className="truncate">{children}</span>
          {sortDir === 'asc' ? (
            <ArrowUp className="w-3 h-3 text-violet-600 dark:text-violet-400 shrink-0" strokeWidth={2} />
          ) : sortDir === 'desc' ? (
            <ArrowDown className="w-3 h-3 text-violet-600 dark:text-violet-400 shrink-0" strokeWidth={2} />
          ) : (
            <ChevronsUpDown className="w-3 h-3 text-ink-subtle/75 group-hover:text-ink-muted shrink-0" strokeWidth={1.65} />
          )}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function TableBody({ children }: { children: React.ReactNode }) {
  return <tbody>{children}</tbody>;
}

interface TableRowProps extends React.HTMLAttributes<HTMLTableRowElement> {
  selected?: boolean;
  interactive?: boolean;
}

export function TableRow({
  selected = false,
  interactive = false,
  className = '',
  ...props
}: TableRowProps) {
  return (
    <tr
      className={`h-[var(--gradian-table-row-h)] transition-colors duration-150 ${
        selected
          ? 'bg-accent-soft/75'
          : 'hover:bg-surface-hover'
      } ${interactive ? 'cursor-pointer' : ''} ${className}`}
      {...props}
    />
  );
}

export function TableCell({
  children,
  align: _align = 'center',
  mono = false,
  className = '',
}: {
  children: React.ReactNode;
  align?: 'start' | 'center' | 'end';
  mono?: boolean;
  className?: string;
}) {
  return (
    <td
      className={`px-3 first:ps-4 last:pe-4 py-3 text-ink-secondary border-b border-line-subtle border-e border-line-subtle/50 last:border-e-0 align-middle text-center ${
        mono ? 'font-mono text-[length:var(--gradian-fs-meta)] tabular-nums' : ''
      } ${className}`}
    >
      {children}
    </td>
  );
}

/* -------------------------------------------------------------------------- */
/* Row Action Icon Button                                                     */
/* -------------------------------------------------------------------------- */

interface ActionIconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: 'neutral' | 'accent' | 'danger' | 'primary';
  label: string;
  size?: 'sm' | 'md';
}

export function ActionIconButton({
  tone = 'neutral',
  label,
  size: _size,
  className = '',
  type = 'button',
  ...props
}: ActionIconButtonProps) {
  const toneClass =
    tone === 'danger'
      ? 'text-ink-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
      : tone === 'accent' || tone === 'primary'
        ? 'text-ink-muted hover:text-violet-700 dark:hover:text-violet-300 hover:bg-accent-soft'
        : 'text-ink-muted hover:text-ink hover:bg-surface-muted';

  return (
    <button
      type={type}
      title={label}
      aria-label={label}
      className={`w-8 h-8 rounded-[10px] inline-flex items-center justify-center transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${toneClass} ${className}`}
      {...props}
    />
  );
}

export function AddActionGlyph({
  icon: Icon,
  className = '',
}: {
  icon: LucideIcon;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1 shrink-0 ${className}`} aria-hidden="true">
      <Plus className="w-3.5 h-3.5" strokeWidth={1.9} />
      <Icon className="w-3.5 h-3.5" strokeWidth={1.7} />
    </span>
  );
}

export function RefreshIconButton({
  label = 'Refresh',
  onClick,
  spinning = false,
  disabled,
  className = '',
}: {
  label?: string;
  onClick?: () => void;
  spinning?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`h-[var(--gradian-control-h)] w-[var(--gradian-control-h)] rounded-full inline-flex items-center justify-center text-ink-secondary bg-surface border border-line hover:text-ink hover:bg-surface-muted hover:border-line-strong transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${className}`}
    >
      <RefreshCw className={`w-3.5 h-3.5 ${spinning ? 'animate-spin' : ''}`} strokeWidth={1.7} />
    </button>
  );
}

export function AddActionButton({
  icon,
  label,
  onClick,
  disabled,
  className = '',
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`h-[var(--gradian-control-h)] min-w-[var(--gradian-control-h)] px-2.5 rounded-full inline-flex items-center justify-center text-ink-secondary bg-surface border border-line hover:text-ink hover:bg-surface-muted hover:border-line-strong transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${className}`}
    >
      <AddActionGlyph icon={icon} />
    </button>
  );
}

export function EditSessionActions({
  onApply,
  onCancel,
  saving = false,
  disabled = false,
  applyLabel = 'Apply',
  cancelLabel = 'Cancel',
  className = '',
  form,
}: {
  onApply?: () => void;
  onCancel: () => void;
  saving?: boolean;
  disabled?: boolean;
  applyLabel?: string;
  cancelLabel?: string;
  className?: string;
  form?: string;
}) {
  return (
    <div className={`flex w-full flex-wrap items-center justify-end gap-2 ${className}`}>
      <button
        type="button"
        onClick={onCancel}
        disabled={saving}
        className="h-[var(--gradian-control-h-sm)] px-3 rounded-full border border-line bg-surface text-[length:var(--gradian-fs-btn-sm)] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
      >
        {cancelLabel}
      </button>
      <button
        type={onApply ? 'button' : 'submit'}
        form={form}
        onClick={onApply}
        disabled={saving || disabled}
        className="h-[var(--gradian-control-h-sm)] px-3 rounded-full border border-transparent bg-violet-600 text-white text-[length:var(--gradian-fs-btn-sm)] font-medium hover:bg-violet-700 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
      >
        {saving ? 'Saving...' : applyLabel}
      </button>
    </div>
  );
}

export function TableEntityGrid({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 ${className}`}>
      {children}
    </div>
  );
}

export function TableEntityGridCard({
  title,
  subtitle,
  status,
  meta,
  actions,
  onClick,
  selected = false,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  status?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  onClick?: () => void;
  selected?: boolean;
}) {
  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (!onClick) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      className={`rounded-2xl border bg-surface p-4 space-y-3.5 flex flex-col justify-between transition-all ${
        selected
          ? 'border-violet-400 dark:border-violet-500/55 shadow-[0_10px_24px_-12px_rgba(124,58,237,0.18)]'
          : 'border-line/85 hover:border-violet-300 dark:hover:border-violet-500/45 hover:shadow-[0_10px_24px_-12px_rgba(124,58,237,0.18)]'
      } ${onClick ? 'cursor-pointer' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-ink truncate">{title}</div>
          {subtitle ? <div className="text-[11px] text-ink-muted mt-0.5 truncate">{subtitle}</div> : null}
        </div>
        {status}
      </div>
      {meta ? <div className="text-xs border-t border-line-subtle pt-3 space-y-1.5">{meta}</div> : null}
      {actions ? (
        <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-line-subtle" onClick={(e) => e.stopPropagation()}>
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export function TableEditRow({
  colSpan,
  children,
}: {
  colSpan: number;
  children: React.ReactNode;
}) {
  return (
    <tr className="bg-surface-subtle/70">
      <td
        colSpan={colSpan}
        data-table-edit-row="true"
        className="px-4 sm:px-5 py-4 border-b border-line-subtle text-start"
      >
        {children}
      </td>
    </tr>
  );
}

export const tableInputClass =
  'w-full min-w-0 h-8 rounded-[10px] border border-line bg-surface px-2.5 text-[length:var(--gradian-fs-input)] text-ink placeholder:text-ink-subtle focus:outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-500/18';

/* -------------------------------------------------------------------------- */
/* Unified Pagination Bar                                                     */
/* -------------------------------------------------------------------------- */

interface TablePaginationProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  onExport?: () => void;
  exportLabel?: string;
}

export function TableExportBar({
  onExport,
  summary,
  exportLabel = 'Export displayed rows',
}: {
  onExport: () => void;
  summary?: React.ReactNode;
  exportLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-3 sm:px-4 py-2.5 bg-surface-subtle/60 text-[length:var(--gradian-fs-meta)] text-ink-muted">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          title={exportLabel}
          aria-label={exportLabel}
          onClick={onExport}
          className="w-7 h-7 rounded-full border border-line bg-surface flex items-center justify-center text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" strokeWidth={1.7} />
        </button>
        {summary}
      </div>
    </div>
  );
}

export function TablePagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
  onExport,
  exportLabel = 'Export displayed rows',
}: TablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  const visiblePages: number[] = [];
  const rangeStart = Math.max(1, safePage - 1);
  const rangeEnd = Math.min(totalPages, safePage + 1);
  for (let p = rangeStart; p <= rangeEnd; p += 1) visiblePages.push(p);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-3 sm:px-4 py-2.5 bg-surface-subtle/60 text-[length:var(--gradian-fs-meta)] text-ink-muted">
      <div className="flex items-center gap-2.5">
        {onExport && (
          <button
            type="button"
            title={exportLabel}
            aria-label={exportLabel}
            onClick={onExport}
            className="w-7 h-7 rounded-full border border-line bg-surface flex items-center justify-center text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        )}
        {onPageSizeChange && (
          <div className="inline-flex items-center gap-1.5">
            <span>Rows:</span>
            <SelectDropdown
              size="sm"
              ariaLabel="Rows per page"
              value={String(pageSize)}
              onChange={(val) => onPageSizeChange(Number(val))}
              options={pageSizeOptions.map((n) => ({ value: String(n), label: String(n) }))}
            />
          </div>
        )}
        <span className="tabular-nums">
          {start}–{end} of {totalItems}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
          className="w-7 h-7 rounded-full border border-line bg-surface flex items-center justify-center text-ink-secondary hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5 rtl:rotate-180" strokeWidth={1.7} />
        </button>

        {visiblePages.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPageChange(p)}
            aria-current={p === safePage ? 'page' : undefined}
            className={`min-w-7 h-7 px-2 rounded-full text-[length:var(--gradian-fs-meta)] font-medium tabular-nums transition-colors cursor-pointer ${
              p === safePage
                ? 'bg-accent-soft text-accent-ink font-semibold'
                : 'border border-transparent text-ink-secondary hover:bg-surface-muted'
            }`}
          >
            {p}
          </button>
        ))}

        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
          className="w-7 h-7 rounded-full border border-line bg-surface flex items-center justify-center text-ink-secondary hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180" strokeWidth={1.7} />
        </button>
      </div>
    </div>
  );
}
