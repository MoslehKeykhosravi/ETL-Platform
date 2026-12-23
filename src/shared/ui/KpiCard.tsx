import type { ComponentType } from 'react';
import { ChevronRight } from 'lucide-react';
import { SEMANTIC_TONES, type SemanticTone } from './semantic-colors';

interface KpiCardProps {
  label: string;
  value: string;
  detail?: string;
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
  tone?: SemanticTone;
  glow?: 'none' | 'amber' | 'violet';
  onClick?: () => void;
}

export function KpiCard({
  label,
  value,
  detail,
  icon: Icon,
  tone = 'violet',
  glow = 'none',
  onClick,
}: KpiCardProps) {
  const Wrapper = onClick ? 'button' : 'div';
  const glowClass =
    glow === 'amber'
      ? 'gradian-card-glow-amber'
      : glow === 'violet'
        ? 'gradian-card-glow-violet'
        : 'bg-surface';
  const semantic = SEMANTIC_TONES[tone];

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`group text-start w-full min-w-0 ${glowClass} border border-line/85 rounded-[var(--gradian-radius-card)] p-4 soft-surface-card transition-all duration-150 ${
        onClick
          ? 'cursor-pointer hover:-translate-y-0.5 hover:border-[var(--gradian-primary-border)] hover:shadow-[var(--gradian-shadow-card-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35'
          : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {Icon && (
            <span
              className={`w-9 h-9 rounded-full inline-flex items-center justify-center shrink-0 transition-[transform,box-shadow,filter] duration-200 ease-out group-hover:scale-110 group-hover:-translate-y-0.5 group-hover:brightness-110 group-hover:shadow-[0_10px_18px_-12px_rgba(16,17,22,0.45)] ${semantic.iconCircle}`}
              aria-hidden="true"
            >
              <Icon className={`w-4.5 h-4.5 ${semantic.iconColor}`} strokeWidth={1.8} />
            </span>
          )}
          <div className="min-w-0">
            <p className="text-[length:var(--gradian-fs-table-head)] font-semibold uppercase tracking-[0.05em] text-ink-muted truncate">
              {label}
            </p>
            <p className="mt-1 text-[21px] font-semibold tracking-tight text-ink tabular-nums font-mono leading-none">
              {value}
            </p>
          </div>
        </div>
        {onClick && (
          <ChevronRight
            className="w-3.5 h-3.5 mt-1 text-ink-subtle group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors shrink-0 rtl:rotate-180"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )}
      </div>
      {detail && (
        <p className="mt-2.5 text-[length:var(--gradian-fs-meta)] text-ink-muted truncate">{detail}</p>
      )}
    </Wrapper>
  );
}
