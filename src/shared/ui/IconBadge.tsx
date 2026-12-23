import type { ComponentType, ReactNode } from 'react';
import { SEMANTIC_TONES, type SemanticTone } from './semantic-colors';

export type IconBadgeSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZE_CLASS: Record<IconBadgeSize, { box: string; icon: string }> = {
  xs: { box: 'w-6 h-6', icon: 'w-3 h-3' },
  sm: { box: 'w-7 h-7', icon: 'w-3.5 h-3.5' },
  md: { box: 'w-8 h-8', icon: 'w-4 h-4' },
  lg: { box: 'w-10 h-10', icon: 'w-[18px] h-[18px]' },
};

interface IconBadgeProps {
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
  tone?: SemanticTone;
  size?: IconBadgeSize;
  className?: string;
  children?: ReactNode;
  title?: string;
  onDark?: boolean;
  interactive?: boolean;
}

const DARK_TONE_CLASS: Record<SemanticTone, { circle: string; icon: string }> = {
  violet: { circle: 'bg-violet-500/18 border border-violet-500/30', icon: 'text-violet-300' },
  blue: { circle: 'bg-blue-500/18 border border-blue-500/30', icon: 'text-blue-300' },
  green: { circle: 'bg-emerald-500/18 border border-emerald-500/30', icon: 'text-emerald-300' },
  red: { circle: 'bg-rose-500/18 border border-rose-500/30', icon: 'text-rose-300' },
  orange: { circle: 'bg-orange-500/18 border border-orange-500/30', icon: 'text-orange-300' },
  cyan: { circle: 'bg-cyan-500/18 border border-cyan-500/30', icon: 'text-cyan-300' },
  amber: { circle: 'bg-amber-500/18 border border-amber-500/30', icon: 'text-amber-300' },
  indigo: { circle: 'bg-indigo-500/18 border border-indigo-500/30', icon: 'text-indigo-300' },
  teal: { circle: 'bg-teal-500/18 border border-teal-500/30', icon: 'text-teal-300' },
  sky: { circle: 'bg-sky-500/18 border border-sky-500/30', icon: 'text-sky-300' },
  slate: { circle: 'bg-slate-500/18 border border-slate-500/30', icon: 'text-slate-300' },
};

/**
 * Colorful circular icon treatment for timeline nodes and overview shortcuts.
 */
export function IconBadge({
  icon: Icon,
  tone = 'violet',
  size = 'md',
  className = '',
  children,
  title,
  onDark = false,
  interactive = false,
}: IconBadgeProps) {
  const semantic = SEMANTIC_TONES[tone];
  const darkTone = DARK_TONE_CLASS[tone];
  const dim = SIZE_CLASS[size];
  const circleClass = onDark ? darkTone.circle : semantic.iconCircle;
  const iconClass = onDark ? darkTone.icon : semantic.iconColor;
  const shadowClass = onDark
    ? 'shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
    : 'shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]';
  const hoverClass = interactive
    ? 'transition-[transform,box-shadow,filter] duration-200 ease-out hover:scale-110 hover:-translate-y-0.5 hover:brightness-110 hover:shadow-[0_10px_18px_-12px_rgba(16,17,22,0.45)]'
    : '';

  return (
    <span
      title={title}
      aria-hidden={title ? undefined : true}
      className={`inline-flex items-center justify-center rounded-full shrink-0 ${shadowClass} ${dim.box} ${circleClass} ${hoverClass} ${className}`}
    >
      {children ?? (Icon ? <Icon className={`${dim.icon} ${iconClass}`} strokeWidth={1.75} /> : null)}
    </span>
  );
}
