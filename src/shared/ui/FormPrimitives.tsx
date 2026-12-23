import React from 'react';
import { Inbox } from 'lucide-react';

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  action?: React.ReactNode;
}

/**
 * Gradian-aligned centered empty state matching the Dashboards empty view
 * (00:45–00:51): muted geometric icon tile, crisp heading, short caption.
 */
export function EmptyState({ title, description, icon: Icon = Inbox, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-6 text-center">
      <div className="w-11 h-11 rounded-2xl bg-surface-muted border border-line/70 flex items-center justify-center text-ink-subtle mb-3.5">
        <Icon className="w-5 h-5" strokeWidth={1.5} aria-hidden="true" />
      </div>
      <h3 className="text-[length:var(--gradian-fs-card-title)] font-semibold tracking-tight text-ink">{title}</h3>
      <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted max-w-sm mt-1 leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: React.ReactNode;
}

export function Field({ label, htmlFor, hint, children }: FieldProps) {
  return (
    <div className="space-y-1">
      <label
        htmlFor={htmlFor}
        className="block text-[length:var(--gradian-fs-label)] font-medium text-ink-secondary"
      >
        {label}
      </label>
      {children}
      {hint && <p className="text-[length:var(--gradian-fs-badge)] text-ink-muted">{hint}</p>}
    </div>
  );
}

export const inputClass =
  'w-full min-h-[var(--gradian-control-h)] rounded-[var(--gradian-radius-control)] border border-line bg-surface-subtle px-3 py-1.5 text-[length:var(--gradian-fs-input)] text-ink placeholder:text-ink-subtle transition-colors duration-150 focus:outline-none focus:bg-surface focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 disabled:opacity-50 disabled:cursor-not-allowed';
