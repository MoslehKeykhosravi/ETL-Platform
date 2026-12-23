import { Check, Loader2, X } from 'lucide-react';

interface InlineEditActionsProps {
  onSave?: () => void;
  onCancel: () => void;
  saving?: boolean;
  disabled?: boolean;
  saveType?: 'button' | 'submit';
  saveLabel?: string;
  cancelLabel?: string;
  className?: string;
}

/**
 * Compact icon-only Save / Cancel action pair for inline form editing,
 * aligned with the Meridian sidebar lucide-react stroke style.
 */
export function InlineEditActions({
  onSave,
  onCancel,
  saving = false,
  disabled = false,
  saveType = 'button',
  saveLabel = 'Save changes',
  cancelLabel = 'Cancel editing',
  className = '',
}: InlineEditActionsProps) {
  return (
    <div className={`inline-flex items-center gap-1 shrink-0 ${className}`}>
      <button
        type={saveType}
        onClick={saveType === 'button' ? onSave : undefined}
        disabled={saving || disabled}
        title={saveLabel}
        aria-label={saveLabel}
        className="w-7 h-7 rounded-[var(--gradian-radius-sm)] inline-flex items-center justify-center text-emerald-700 dark:text-emerald-400 bg-emerald-50/80 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 hover:border-emerald-300 dark:hover:border-emerald-400/50 transition-colors duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/35"
      >
        {saving ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Check className="w-3.5 h-3.5" strokeWidth={1.9} aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={saving}
        title={cancelLabel}
        aria-label={cancelLabel}
        className="w-7 h-7 rounded-[var(--gradian-radius-sm)] inline-flex items-center justify-center text-ink-muted bg-surface-muted border border-line hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:border-rose-200 dark:hover:border-rose-900/60 transition-colors duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
      >
        <X className="w-3.5 h-3.5" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </div>
  );
}
