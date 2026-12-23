import { Loader2 } from 'lucide-react';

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
 * Apply / Cancel actions for an in-place editing session.
 */
export function InlineEditActions({
  onSave,
  onCancel,
  saving = false,
  disabled = false,
  saveType = 'button',
  saveLabel = 'Apply',
  cancelLabel = 'Cancel',
  className = '',
}: InlineEditActionsProps) {
  return (
    <div className={`inline-flex items-center gap-2 shrink-0 ${className}`}>
      <button
        type="button"
        onClick={onCancel}
        disabled={saving}
        className="h-[var(--gradian-control-h-sm)] px-3 rounded-full border border-line bg-surface text-[length:var(--gradian-fs-btn-sm)] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
      >
        {cancelLabel}
      </button>
      <button
        type={saveType}
        onClick={saveType === 'button' ? onSave : undefined}
        disabled={saving || disabled}
        className="h-[var(--gradian-control-h-sm)] px-3 rounded-full border border-transparent bg-violet-600 text-white text-[length:var(--gradian-fs-btn-sm)] font-medium hover:bg-violet-700 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
      >
        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" /> : null}
        {saving ? 'Saving...' : saveLabel}
      </button>
    </div>
  );
}
