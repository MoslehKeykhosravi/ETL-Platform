import type { LucideIcon } from 'lucide-react';
import { SEMANTIC_TONES, type SemanticTone } from './semantic-colors';

export function CountBadge({
  icon: Icon,
  count,
  tone,
  label,
}: {
  icon: LucideIcon;
  count: number;
  tone: SemanticTone;
  label: string;
}) {
  const displayCount = Number.isFinite(count) ? Math.max(0, count) : 0;
  const semantic = SEMANTIC_TONES[tone];
  return (
    <span
      title={`${label}: ${displayCount}`}
      className={`inline-flex items-center gap-1 h-6 px-2 rounded-full border text-[11px] font-semibold tabular-nums ${semantic.softBadge}`}
    >
      <Icon className="w-3 h-3" strokeWidth={1.8} aria-hidden="true" />
      {displayCount}
    </span>
  );
}
