import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  LayoutGrid,
  List,
  Search,
  X,
} from 'lucide-react';
import { SelectDropdown } from './SelectDropdown';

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
  filters,
  actions,
  className = '',
}: TableToolbarProps) {
  return (
    <div
      className={`bg-surface border border-line/85 rounded-[var(--gradian-radius-card)] soft-surface-card px-5 py-3.5 flex flex-col gap-3 ${className}`}
    >
      {(title || subtitle || actions) && (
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
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}

      {(onSearchChange || filters || onViewModeChange) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-[220px]">
            {onSearchChange && (
              <div className="relative flex-1 min-w-[200px] max-w-md">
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
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Unified Gradian Table Primitives                                           */
/* -------------------------------------------------------------------------- */

export type SortDirection = 'asc' | 'desc' | null;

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
      className={`w-full min-w-0 max-w-full bg-surface border border-line/85 rounded-[var(--gradian-radius-card)] soft-surface-card overflow-hidden ${className}`}
    >
      {toolbar && (
        <div className="w-full min-w-0 border-b border-line-subtle bg-surface px-4 py-3">
          {toolbar}
        </div>
      )}
      <div className="w-full min-w-0 overflow-x-auto">{children}</div>
      {footer && <div className="w-full min-w-0">{footer}</div>}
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
    <table className={`w-full min-w-0 text-[length:var(--gradian-fs-table-body)] border-collapse ${className}`}>
      {children}
    </table>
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
    <thead className="bg-surface-subtle border-b border-line text-[length:var(--gradian-fs-table-head)] font-semibold uppercase tracking-[0.04em] text-ink-muted">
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
  align = 'start',
  sortDir = null,
  onSort,
  className = '',
}: TableHeaderCellProps) {
  const alignClass =
    align === 'end' ? 'text-end' : align === 'center' ? 'text-center' : 'text-start';
  const flexAlign =
    align === 'end' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start';

  return (
    <th
      className={`h-[var(--gradian-table-head-h)] px-3.5 first:ps-4 last:pe-4 whitespace-nowrap select-none border-e border-line-subtle/80 last:border-e-0 ${alignClass} ${className}`}
    >
      {onSort ? (
        <button
          type="button"
          onClick={onSort}
          className={`w-full inline-flex items-center gap-1.5 ${flexAlign} hover:text-ink transition-colors cursor-pointer group`}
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
  return <tbody className="divide-y divide-line-subtle">{children}</tbody>;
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
  align = 'start',
  mono = false,
  className = '',
}: {
  children: React.ReactNode;
  align?: 'start' | 'center' | 'end';
  mono?: boolean;
  className?: string;
}) {
  const alignClass =
    align === 'end' ? 'text-end' : align === 'center' ? 'text-center' : 'text-start';
  return (
    <td
      className={`px-3.5 first:ps-4 last:pe-4 py-2.5 text-ink-secondary border-e border-line-subtle/60 last:border-e-0 align-middle ${alignClass} ${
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
  tone?: 'neutral' | 'accent' | 'danger';
  label: string;
}

export function ActionIconButton({
  tone = 'neutral',
  label,
  className = '',
  type = 'button',
  ...props
}: ActionIconButtonProps) {
  const toneClass =
    tone === 'danger'
      ? 'text-ink-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
      : tone === 'accent'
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
}

export function TablePagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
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
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-line-subtle bg-surface-subtle/60 text-[length:var(--gradian-fs-meta)] text-ink-muted">
      <div className="flex items-center gap-2.5">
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
