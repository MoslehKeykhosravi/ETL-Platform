import React from 'react';

interface SectionHeroProps {
  eyebrow: string;
  title: string;
  description: string;
  countLabel?: string;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  actions?: React.ReactNode;
}

/**
 * Compact obsidian section banner modeled after the Cinnagen Gradian
 * workspace module headers (e.g. Dashboards view 00:41–00:51).
 */
export function SectionHero({
  eyebrow,
  title,
  description,
  countLabel,
  icon: Icon,
  actions,
}: SectionHeroProps) {
  return (
    <section className="gradian-section-banner rounded-[var(--gradian-radius-hero)] px-5 py-4 sm:px-6 sm:py-5 text-white soft-surface-card border border-white/[0.06] overflow-hidden">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-[length:var(--gradian-fs-badge)] font-medium uppercase tracking-[0.16em] text-white/60">
            {Icon && <Icon className="w-3.5 h-3.5 text-violet-300 shrink-0" strokeWidth={1.65} aria-hidden="true" />}
            <span className="truncate">{eyebrow}</span>
          </div>
          <h2 className="text-lg sm:text-[length:var(--gradian-fs-hero)] font-semibold tracking-tight text-white leading-tight truncate">
            {title}
          </h2>
          <p className="text-[length:var(--gradian-fs-body)] text-white/65 max-w-2xl leading-relaxed">
            {description}
          </p>
          {countLabel && (
            <div className="pt-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] border border-white/[0.12] px-2.5 py-0.5 text-[length:var(--gradian-fs-badge)] font-medium text-white/90 tabular-nums">
                {countLabel}
              </span>
            </div>
          )}
        </div>

        {actions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {actions}
          </div>
        )}
      </div>
    </section>
  );
}
