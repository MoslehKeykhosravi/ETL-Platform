import { useEffect, useRef } from 'react';
import { Loader2, Trash2 } from 'lucide-react';

export type DynamicDeleteSelectionState = 'none' | 'single' | 'multiple' | 'all';

export function resolveDeleteSelectionState(
  selectedCount: number,
  eligibleCount: number,
): DynamicDeleteSelectionState {
  if (selectedCount <= 0 || eligibleCount <= 0) return 'none';
  if (selectedCount === 1) return 'single';
  if (selectedCount >= eligibleCount) return 'all';
  return 'multiple';
}

interface DynamicLogDeleteButtonProps {
  selectedCount: number;
  eligibleCount: number;
  loading?: boolean;
  disabled?: boolean;
  onClick: (state: DynamicDeleteSelectionState) => void;
  className?: string;
}

export function DynamicLogDeleteButton({
  selectedCount,
  eligibleCount,
  loading = false,
  disabled = false,
  onClick,
  className = '',
}: DynamicLogDeleteButtonProps) {
  const state = resolveDeleteSelectionState(selectedCount, eligibleCount);
  const isDisabled = disabled || loading || state === 'none';

  const label = loading
    ? 'Deleting logs'
    : state === 'none'
      ? 'Select logs to delete'
      : state === 'single'
        ? 'Delete selected log'
        : state === 'all'
          ? 'Delete all selected logs'
          : 'Delete selected logs';

  const toneClass = isDisabled
    ? 'text-ink-subtle bg-surface border-line opacity-40 cursor-not-allowed'
    : 'text-rose-600 dark:text-rose-400 bg-rose-50/75 dark:bg-rose-500/10 border-rose-200/90 dark:border-rose-500/30 hover:bg-rose-100/90 dark:hover:bg-rose-500/20 hover:border-rose-300 dark:hover:border-rose-400/50 cursor-pointer';

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={isDisabled}
      onClick={() => {
        if (!isDisabled) onClick(state);
      }}
      className={`h-[var(--gradian-control-h)] w-[var(--gradian-control-h)] rounded-full inline-flex items-center justify-center border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/35 ${toneClass} ${className}`}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.8} />
      ) : (
        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.7} />
      )}
    </button>
  );
}

interface SelectAllCheckboxProps {
  checked: boolean;
  indeterminate: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onChange: () => void;
}

export function SelectAllCheckbox({
  checked,
  indeterminate,
  disabled = false,
  ariaLabel,
  onChange,
}: SelectAllCheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate && !checked;
  }, [indeterminate, checked]);

  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={ariaLabel}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className="rounded border-line text-violet-600 focus:ring-violet-500/40 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
    />
  );
}
