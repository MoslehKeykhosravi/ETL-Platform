import React from 'react';
import { IconBadge } from './IconBadge';
import type { SemanticTone } from './semantic-colors';

export interface SectionCount {
  count: number;
  label: string;
  tone?: SemanticTone;
}

interface SectionHeroProps {
  eyebrow: string;
  title: string;
  description: string;
  countLabel?: string;
  counts?: SectionCount[];
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

const COUNT_TONES: SemanticTone[] = ['violet', 'blue', 'cyan', 'green', 'amber'];

/**
 * Returns a timeline count label only when at least one statistic is greater than zero.
 * Zero-value counters and leftover separators are omitted.
 */
export function visibleCountLabel(
  entries: Array<{ count: number; singular: string; plural?: string }>,
): string | undefined {
  const parts = entries
    .filter((entry) => entry.count > 0)
    .map((entry) => {
      const label = entry.count === 1 ? entry.singular : (entry.plural ?? `${entry.singular}s`);
      return `${entry.count} ${label}`;
    });
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function visibleCounts(
  entries: Array<{ count: number; singular: string; plural?: string; tone?: SemanticTone }>,
): SectionCount[] | undefined {
  const counts = entries
    .filter((entry) => entry.count > 0)
    .map((entry, index) => ({
      count: entry.count,
      label: entry.count === 1 ? entry.singular : (entry.plural ?? `${entry.singular}s`),
      tone: entry.tone ?? COUNT_TONES[index % COUNT_TONES.length],
    }));
  return counts.length > 0 ? counts : undefined;
}

function countsFromLabel(countLabel?: string): SectionCount[] | undefined {
  if (!countLabel) return undefined;
  const counts = countLabel.split('·').flatMap((part, index) => {
    const match = part.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) return [];
    return [{ count: Number(match[1]), label: match[2], tone: COUNT_TONES[index % COUNT_TONES.length] }];
  });
  return counts.length > 0 ? counts : undefined;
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
  counts,
  icon: Icon,
  actions,
  children,
}: SectionHeroProps) {
  const badges = counts ?? countsFromLabel(countLabel);

  return (
    <section className="gradian-section-banner rounded-[var(--gradian-radius-hero)] px-5 py-4 sm:px-6 sm:py-5 text-white soft-surface-card border border-white/[0.06] overflow-hidden min-h-[132px]">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-[length:var(--gradian-fs-badge)] font-medium uppercase tracking-[0.16em] text-white/60">
            {Icon && <Icon className="w-3.5 h-3.5 text-violet-300 shrink-0" strokeWidth={1.65} aria-hidden="true" />}
            <span className="truncate">{eyebrow}</span>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            {badges?.map((badge) => (
              <IconBadge
                key={`${badge.label}-${badge.count}`}
                tone={badge.tone ?? 'violet'}
                size="sm"
                onDark
                title={`${badge.count} ${badge.label}`}
                className="tabular-nums"
              >
                <span className="text-[11px] font-semibold text-white">{badge.count > 99 ? '99+' : badge.count}</span>
              </IconBadge>
            ))}
            <h2 className="text-lg sm:text-[length:var(--gradian-fs-hero)] font-semibold tracking-tight text-white leading-tight truncate">
              {title}
            </h2>
          </div>
          <p className="text-[length:var(--gradian-fs-body)] text-white/65 max-w-2xl leading-relaxed">
            {description}
          </p>
          {children && <div className="pt-3">{children}</div>}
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
