import React from 'react';

interface PanelProps {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function Panel({ title, subtitle, action, children, className = '' }: PanelProps) {
  return (
    <section
      className={`min-w-0 max-w-full bg-surface border border-line/85 rounded-[var(--gradian-radius-card)] soft-surface-card overflow-hidden isolate ${className}`}
    >
      {(title || action) && (
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-line-subtle">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[length:var(--gradian-fs-card-title)] font-semibold tracking-tight text-ink truncate">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

interface PanelHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}

export function PanelHeader({ title, subtitle, action }: PanelHeaderProps) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-line-subtle">
      <div className="min-w-0">
        <h2 className="text-[length:var(--gradian-fs-card-title)] font-semibold tracking-tight text-ink truncate">
          {title}
        </h2>
        {subtitle && (
          <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted mt-0.5 truncate">{subtitle}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
