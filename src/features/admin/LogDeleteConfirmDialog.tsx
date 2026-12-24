import { useEffect, useState } from 'react';
import { AlertTriangle, LockKeyhole, ShieldAlert, Trash2 } from 'lucide-react';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';

export type LogDeleteMode = 'single' | 'bulk' | 'all_scoped';

export interface LogDeleteConfirmPayload {
  reason: string;
  overrideRetention: boolean;
  beforeDate?: string;
}

interface LogDeleteConfirmDialogProps {
  open: boolean;
  mode: LogDeleteMode;
  title: string;
  categoryLabel: string;
  scopeSummary: string;
  affectedCount: number;
  protectedPreservedCount?: number;
  retentionCount?: number;
  retentionDays: number;
  allowBeforeDateFilter?: boolean;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (payload: LogDeleteConfirmPayload) => void | Promise<void>;
}

const MIN_REASON_LEN = 8;

export function LogDeleteConfirmDialog({
  open,
  mode,
  title,
  categoryLabel,
  scopeSummary,
  affectedCount,
  protectedPreservedCount = 0,
  retentionCount = 0,
  retentionDays,
  allowBeforeDateFilter = false,
  submitting = false,
  onClose,
  onConfirm,
}: LogDeleteConfirmDialogProps) {
  const [reason, setReason] = useState('');
  const [overrideRetention, setOverrideRetention] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [beforeDate, setBeforeDate] = useState('');

  useEffect(() => {
    if (open) {
      setReason('');
      setOverrideRetention(false);
      setConfirmText('');
      setBeforeDate('');
    }
  }, [open]);

  const needsConfirmToken = mode === 'all_scoped';
  const hasRetentionImpact = retentionCount > 0;
  const reasonValid = reason.trim().length >= MIN_REASON_LEN;
  const tokenValid = !needsConfirmToken || confirmText.trim().toUpperCase() === 'DELETE';
  const canProceed =
    reasonValid &&
    tokenValid &&
    !submitting &&
    (mode === 'single' ? !hasRetentionImpact || overrideRetention : true);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canProceed) return;
    await onConfirm({
      reason: reason.trim(),
      overrideRetention,
      beforeDate: beforeDate.trim() || undefined,
    });
  };

  return (
    <Dialog
      open={open}
      title={title}
      description="This action permanently removes matching records and logs an immutable entry in the Protected Deletion Trail."
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/35 p-3.5 flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" strokeWidth={1.85} />
          <div className="space-y-1 leading-relaxed">
            <p className="font-semibold">Confirm destructive log deletion</p>
            <p>
              Category: <span className="font-mono font-medium">{categoryLabel}</span>
            </p>
            <p>
              Scope: <span className="font-medium">{scopeSummary}</span>
            </p>
            <p>
              Matching records:{' '}
              <span className="font-mono font-semibold tabular-nums">{affectedCount}</span>
              {mode === 'all_scoped' && beforeDate ? ' (filtered further by cutoff date below)' : ''}
            </p>
          </div>
        </div>

        {protectedPreservedCount > 0 && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
            <LockKeyhole className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" strokeWidth={1.8} />
            <p className="leading-relaxed">
              <span className="font-semibold tabular-nums">{protectedPreservedCount}</span>{' '}
              protected audit record{protectedPreservedCount === 1 ? '' : 's'} (deletion history &
              platform initialization events) will automatically be preserved and cannot be deleted.
            </p>
          </div>
        )}

        {allowBeforeDateFilter && mode === 'all_scoped' && (
          <Field
            label="Delete Only Records Older Than (optional)"
            htmlFor="log-delete-before-date"
            hint="Leave blank to apply to the full selected scope."
          >
            <input
              id="log-delete-before-date"
              type="date"
              className={inputClass}
              value={beforeDate}
              onChange={(e) => setBeforeDate(e.target.value)}
            />
          </Field>
        )}

        {hasRetentionImpact && (
          <label className="flex items-start gap-2.5 rounded-xl border border-line bg-surface-subtle px-3.5 py-3 text-xs text-ink-secondary cursor-pointer hover:border-[var(--gradian-primary-border)] transition-colors">
            <input
              type="checkbox"
              checked={overrideRetention}
              onChange={(e) => setOverrideRetention(e.target.checked)}
              className="mt-0.5 rounded border-line text-rose-600 focus:ring-rose-500/40"
            />
            <span className="leading-relaxed">
              <span className="font-semibold text-ink">
                Override {retentionDays}-day retention safeguard
              </span>{' '}
              — <span className="font-mono tabular-nums">{retentionCount}</span> record
              {retentionCount === 1 ? ' is' : 's are'} inside the active retention window.{' '}
              {mode === 'single'
                ? 'Check this box to proceed.'
                : 'Leave unchecked to keep recent records and delete only expired ones.'}
            </span>
          </label>
        )}

        <Field
          label="Deletion Reason (required)"
          htmlFor="log-delete-reason"
          hint={`Minimum ${MIN_REASON_LEN} characters. Permanently recorded in the Protected Deletion Trail.`}
        >
          <textarea
            id="log-delete-reason"
            required
            rows={2}
            maxLength={500}
            className={`${inputClass} py-2 resize-none`}
            placeholder="e.g. Scheduled cleanup of resolved staging logs after incident ticket INC-4021."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>

        {needsConfirmToken && (
          <Field
            label="Type DELETE to confirm"
            htmlFor="log-delete-confirm-token"
            hint="Prevents accidental clearing of logs across the selected scope."
          >
            <input
              id="log-delete-confirm-token"
              type="text"
              autoComplete="off"
              className={`${inputClass} font-mono`}
              placeholder="DELETE"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
            />
          </Field>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-line-subtle">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
            <ShieldAlert className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" strokeWidth={1.75} />
            Recorded immutably
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" type="button" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button variant="danger" type="submit" disabled={!canProceed}>
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.8} />
              {submitting
                ? 'Deleting...'
                : mode === 'single'
                  ? 'Delete Record'
                  : mode === 'bulk'
                    ? `Delete ${affectedCount} Selected`
                    : 'Delete All Logs'}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
