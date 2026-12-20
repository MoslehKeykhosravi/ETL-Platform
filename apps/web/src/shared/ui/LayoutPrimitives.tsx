import type { ReactNode } from 'react';

export function Panel({
  title,
  description,
  actions,
  children,
  className = '',
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={[
        'overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900',
        className,
      ].join(' ')}
    >
      {(title || description || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            {title && (
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
            )}
            {description && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function KpiCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6 dark:border-slate-800">
      <div className="min-w-[260px] flex-1 max-w-2xl space-y-1.5">
        {eyebrow && (
          <div className="font-mono text-xs font-medium tracking-wider text-indigo-600 uppercase dark:text-indigo-400">
            {eyebrow}
          </div>
        )}
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {title}
        </h1>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">{description}</p>
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatusLabel({ status }: { status: string }) {
  const s = status.toLowerCase();
  const color =
    s === 'active' ||
    s === 'healthy' ||
    s === 'connected' ||
    s === 'succeeded' ||
    s === 'published' ||
    s === 'scheduled' ||
    s === 'approved'
      ? 'text-emerald-700 dark:text-emerald-400'
      : s === 'failed' ||
          s === 'error' ||
          s === 'breaking' ||
          s === 'blocked' ||
          s === 'suspended' ||
          s === 'timed_out'
        ? 'text-rose-700 dark:text-rose-400'
        : s === 'warning' ||
            s === 'queued' ||
            s === 'pending' ||
            s === 'running' ||
            s === 'open' ||
            s === 'untested'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-slate-600 dark:text-slate-400';

  const label = status.replaceAll('_', ' ');
  return (
    <span className={`whitespace-nowrap font-mono text-xs font-medium capitalize ${color}`}>
      {label}
    </span>
  );
}
