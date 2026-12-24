import { useEffect, useState, type ComponentType } from 'react';

export type WorkflowNodeTone =
  | 'blue'
  | 'cyan'
  | 'violet'
  | 'indigo'
  | 'teal'
  | 'green'
  | 'amber'
  | 'sky'
  | 'rose';

export interface WorkflowStage {
  id: string;
  title: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  tone: WorkflowNodeTone;
  status?: 'idle' | 'active' | 'done' | 'error';
}

const TONE_STYLE: Record<
  WorkflowNodeTone,
  {
    bg: string;
    icon: string;
    doneBg: string;
    glow: string;
    ring: string;
    from: string;
    to: string;
  }
> = {
  blue: {
    bg: 'bg-gradient-to-br from-blue-500/32 via-blue-500/18 to-cyan-500/14',
    doneBg: 'bg-gradient-to-br from-blue-500/20 via-blue-500/10 to-cyan-500/8',
    icon: 'text-blue-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(59,130,246,0.55)]',
    ring: 'ring-blue-400/65',
    from: '#60a5fa',
    to: '#22d3ee',
  },
  cyan: {
    bg: 'bg-gradient-to-br from-cyan-500/32 via-teal-500/18 to-sky-500/14',
    doneBg: 'bg-gradient-to-br from-cyan-500/20 via-teal-500/10 to-sky-500/8',
    icon: 'text-cyan-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(34,211,238,0.55)]',
    ring: 'ring-cyan-400/65',
    from: '#22d3ee',
    to: '#a78bfa',
  },
  sky: {
    bg: 'bg-gradient-to-br from-sky-500/32 via-blue-500/18 to-indigo-500/14',
    doneBg: 'bg-gradient-to-br from-sky-500/20 via-blue-500/10 to-indigo-500/8',
    icon: 'text-sky-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(56,189,248,0.55)]',
    ring: 'ring-sky-400/65',
    from: '#38bdf8',
    to: '#6366f1',
  },
  violet: {
    bg: 'bg-gradient-to-br from-violet-500/34 via-purple-500/20 to-fuchsia-500/14',
    doneBg: 'bg-gradient-to-br from-violet-500/22 via-purple-500/12 to-fuchsia-500/8',
    icon: 'text-violet-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(167,139,250,0.6)]',
    ring: 'ring-violet-400/70',
    from: '#a78bfa',
    to: '#818cf8',
  },
  indigo: {
    bg: 'bg-gradient-to-br from-indigo-500/34 via-violet-500/20 to-blue-500/14',
    doneBg: 'bg-gradient-to-br from-indigo-500/22 via-violet-500/12 to-blue-500/8',
    icon: 'text-indigo-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(129,140,248,0.58)]',
    ring: 'ring-indigo-400/65',
    from: '#818cf8',
    to: '#2dd4bf',
  },
  teal: {
    bg: 'bg-gradient-to-br from-teal-500/32 via-emerald-500/18 to-cyan-500/14',
    doneBg: 'bg-gradient-to-br from-teal-500/20 via-emerald-500/10 to-cyan-500/8',
    icon: 'text-teal-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(45,212,191,0.55)]',
    ring: 'ring-teal-400/65',
    from: '#2dd4bf',
    to: '#34d399',
  },
  green: {
    bg: 'bg-gradient-to-br from-emerald-500/32 via-teal-500/18 to-green-500/14',
    doneBg: 'bg-gradient-to-br from-emerald-500/20 via-teal-500/10 to-green-500/8',
    icon: 'text-emerald-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(52,211,153,0.58)]',
    ring: 'ring-emerald-400/65',
    from: '#34d399',
    to: '#10b981',
  },
  amber: {
    bg: 'bg-gradient-to-br from-amber-500/32 via-orange-500/18 to-yellow-500/14',
    doneBg: 'bg-gradient-to-br from-amber-500/20 via-orange-500/10 to-yellow-500/8',
    icon: 'text-amber-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(251,191,36,0.52)]',
    ring: 'ring-amber-400/65',
    from: '#fbbf24',
    to: '#a78bfa',
  },
  rose: {
    bg: 'bg-gradient-to-br from-rose-500/32 via-red-500/18 to-pink-500/14',
    doneBg: 'bg-gradient-to-br from-rose-500/20 via-red-500/10 to-pink-500/8',
    icon: 'text-rose-300',
    glow: 'shadow-[0_0_16px_-2px_rgba(251,113,133,0.55)]',
    ring: 'ring-rose-400/65',
    from: '#fb7185',
    to: '#a78bfa',
  },
};

const LIGHT_TONE_STYLE: Record<WorkflowNodeTone, { bg: string; doneBg: string; icon: string }> = {
  blue: { bg: 'bg-gradient-to-br from-blue-100 to-cyan-50', doneBg: 'bg-blue-50', icon: 'text-blue-600 dark:text-blue-300' },
  cyan: { bg: 'bg-gradient-to-br from-cyan-100 to-sky-50', doneBg: 'bg-cyan-50', icon: 'text-cyan-600 dark:text-cyan-300' },
  sky: { bg: 'bg-gradient-to-br from-sky-100 to-indigo-50', doneBg: 'bg-sky-50', icon: 'text-sky-600 dark:text-sky-300' },
  violet: { bg: 'bg-gradient-to-br from-violet-100 to-fuchsia-50', doneBg: 'bg-violet-50', icon: 'text-violet-600 dark:text-violet-300' },
  indigo: { bg: 'bg-gradient-to-br from-indigo-100 to-violet-50', doneBg: 'bg-indigo-50', icon: 'text-indigo-600 dark:text-indigo-300' },
  teal: { bg: 'bg-gradient-to-br from-teal-100 to-emerald-50', doneBg: 'bg-teal-50', icon: 'text-teal-600 dark:text-teal-300' },
  green: { bg: 'bg-gradient-to-br from-emerald-100 to-teal-50', doneBg: 'bg-emerald-50', icon: 'text-emerald-600 dark:text-emerald-300' },
  amber: { bg: 'bg-gradient-to-br from-amber-100 to-orange-50', doneBg: 'bg-amber-50', icon: 'text-amber-600 dark:text-amber-300' },
  rose: { bg: 'bg-gradient-to-br from-rose-100 to-pink-50', doneBg: 'bg-rose-50', icon: 'text-rose-600 dark:text-rose-300' },
};

/**
 * Realistic sequential workflow animation:
 * 1. Only the currently active node is colorful; previous and upcoming nodes remain monochrome.
 * 2. A glowing particle launches from the active node and travels smoothly along
 *    the connecting line toward the next node.
 * 3. The connecting line illuminates progressively, strictly following the particle's position.
 * 4. The next node activates (monochrome -> colorful with subtle glow) ONLY when the particle arrives,
 *    while previously completed connecting lines remain colorful.
 * Respects `prefers-reduced-motion`.
 */
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function AnimatedWorkflow({
  stages,
  onDark = true,
  stepIntervalMs = 1550,
  className = '',
  ariaLabel = 'Workflow pipeline',
  compact = false,
}: {
  stages: WorkflowStage[];
  onDark?: boolean;
  stepIntervalMs?: number;
  className?: string;
  ariaLabel?: string;
  compact?: boolean;
}) {
  const [flow, setFlow] = useState<{
    activeIndex: number;
    phase: 'init' | 'hold' | 'travel' | 'reset';
    progress: number; // 0..1 along connector from activeIndex -> activeIndex + 1
  }>({ activeIndex: -1, phase: 'init', progress: 0 });
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handle = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    mq.addEventListener('change', handle);
    return () => mq.removeEventListener('change', handle);
  }, []);

  useEffect(() => {
    if (reducedMotion || stages.length === 0) return;

    const count = stages.length;
    const initMs = 520;
    const holdMs = Math.max(1050, Math.round(stepIntervalMs * 0.68));
    const travelMs = Math.max(820, Math.round(stepIntervalMs * 0.56));
    const finalHoldMs = 1150;
    const resetMs = 540;

    let frameId = 0;
    let activeIdx = -1;
    let phase: 'init' | 'hold' | 'travel' | 'reset' = 'init';
    let phaseStart = performance.now();

    const tick = (now: number) => {
      const elapsed = now - phaseStart;

      if (phase === 'init') {
        if (elapsed >= initMs) {
          activeIdx = 0;
          phase = 'hold';
          phaseStart = now;
          setFlow({ activeIndex: 0, phase: 'hold', progress: 0 });
        }
      } else if (phase === 'hold') {
        const isLast = activeIdx >= count - 1;
        const duration = isLast ? finalHoldMs : holdMs;
        if (elapsed >= duration) {
          if (isLast) {
            activeIdx = -1;
            phase = 'reset';
            phaseStart = now;
            setFlow({ activeIndex: -1, phase: 'reset', progress: 0 });
          } else {
            phase = 'travel';
            phaseStart = now;
            setFlow({ activeIndex: activeIdx, phase: 'travel', progress: 0 });
          }
        }
      } else if (phase === 'travel') {
        const raw = Math.min(1, elapsed / travelMs);
        const eased = easeInOutCubic(raw);
        if (raw >= 1) {
          activeIdx += 1;
          phase = 'hold';
          phaseStart = now;
          setFlow({ activeIndex: activeIdx, phase: 'hold', progress: 0 });
        } else {
          setFlow({ activeIndex: activeIdx, phase: 'travel', progress: eased });
        }
      } else {
        // Neutral monochrome pause before restarting from stage 0
        if (elapsed >= resetMs) {
          activeIdx = 0;
          phase = 'hold';
          phaseStart = now;
          setFlow({ activeIndex: 0, phase: 'hold', progress: 0 });
        }
      }

      frameId = window.requestAnimationFrame(tick);
    };

    setFlow({ activeIndex: -1, phase: 'init', progress: 0 });
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [reducedMotion, stages.length, stepIntervalMs]);

  const activeIndex = reducedMotion
    ? Math.max(0, stages.findIndex((s) => s.status === 'active'))
    : flow.activeIndex;

  return (
    <div
      className={`relative z-10 w-full overflow-visible pt-2.5 pb-1.5 px-1 ${className}`}
      role="region"
      aria-label={ariaLabel}
    >
      <ol className="flex items-start justify-start w-full gap-0">
        {stages.map((stage, index) => {
          const Icon = stage.icon;
          const style = TONE_STYLE[stage.tone];
          const lightStyle = LIGHT_TONE_STYLE[stage.tone];

          // Strictly ONE colorful active workflow icon at a time.
          // As soon as the arrow starts traveling, the previous icon immediately returns to monochrome.
          // The next icon becomes colorful only upon arrival (phase === 'hold').
          const isActive = reducedMotion
            ? activeIndex >= 0 && index === activeIndex
            : flow.phase === 'hold' && activeIndex >= 0 && index === activeIndex;
          const isArriving = isActive && !reducedMotion;

          const nextStage = stages[index + 1];
          const nextStyle = nextStage ? TONE_STYLE[nextStage.tone] : style;

          // Connecting line states:
          // - Only the currently traveling line fills progressively behind the particle.
          // - Upon arrival at the next node, the line and arrow immediately return to neutral monochrome.
          // - Upcoming lines remain strictly neutral monochrome until their movement starts.
          const isLineTraveling =
            !reducedMotion &&
            flow.phase === 'travel' &&
            activeIndex >= 0 &&
            index === activeIndex;
          const rawFill = isLineTraveling ? flow.progress * 100 : 0;
          const lineFillPercent = Math.max(0, Math.min(100, rawFill));

          const nodeDim = compact ? 'w-7 h-7' : 'w-8 h-8';
          const iconDim = compact ? 'w-3 h-3' : 'w-3.5 h-3.5';
          const colClass = compact ? 'w-[54px] sm:w-[64px]' : 'w-[60px] sm:w-[72px]';
          // Cap connector length to ~50% of full stretched span while preserving clear separation from icons and halos.
          const lineClass = compact
            ? 'flex-1 min-w-[20px] -mx-0.5'
            : 'flex-1 min-w-[20px] -mx-1';
          const lineOffset = compact ? 'mt-[13px]' : 'mt-[15px]';

          const neutralNodeClass = onDark
            ? 'bg-white/[0.06] border border-white/15 scale-100'
            : 'bg-surface-muted border border-line dark:bg-white/[0.06] dark:border-white/12 scale-100';

          const neutralIconClass = onDark
            ? 'text-white/45'
            : 'text-ink-subtle dark:text-white/45';

          const activeNodeClass = onDark
            ? `${style.bg} border border-transparent ring-[1.5px] ${style.ring} ${style.glow}`
            : `${lightStyle.bg} dark:${style.bg} border border-transparent ring-[1.5px] ${style.ring} shadow-sm`;

          const arrivalClass = isArriving
            ? index === 0
              ? 'workflow-node-arrive-first'
              : 'workflow-node-arrive'
            : '';

          const nodeStateClass = isActive ? activeNodeClass : neutralNodeClass;
          const iconStateClass = isActive
            ? `${onDark ? style.icon : lightStyle.icon}`
            : `${neutralIconClass}`;

          const arrowLit = isLineTraveling && flow.progress >= 0.92 && flow.progress < 1;

          return (
            <li
              key={stage.id}
              className={`flex items-start min-w-0 ${
                index < stages.length - 1
                  ? compact
                    ? 'flex-1 max-w-[106px]'
                    : 'flex-1 max-w-[132px]'
                  : 'shrink-0'
              }`}
            >
              <div className={`flex flex-col items-center shrink-0 ${colClass} px-0.5`}>
                <div className="relative flex items-center justify-center">
                  {/* Soft ambient glow halo strictly for the active node */}
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute -inset-1.5 rounded-full transition-opacity duration-200 ease-out ${
                      isActive ? 'opacity-90' : 'opacity-0'
                    }`}
                    style={{
                      background: `radial-gradient(circle, ${style.from}60 0%, ${style.to}00 72%)`,
                    }}
                  />
                  <span
                    className={`relative z-10 inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 transition-colors duration-150 ease-out ${nodeDim} ${nodeStateClass} ${arrivalClass}`}
                  >
                    <Icon
                      className={`block shrink-0 ${iconDim} transition-colors duration-150 ease-out ${iconStateClass}`}
                      strokeWidth={isActive ? 1.9 : 1.65}
                      aria-hidden="true"
                    />
                  </span>
                </div>
                <span
                  className={`mt-2 text-center font-medium leading-tight transition-colors duration-300 text-balance ${
                    compact ? 'text-[10px]' : 'text-[10.5px]'
                  } ${
                    onDark
                      ? isActive
                        ? 'text-white'
                        : 'text-white/50'
                      : isActive
                        ? 'text-ink'
                        : 'text-ink-subtle'
                  }`}
                >
                  {stage.title}
                </span>
              </div>

              {index < stages.length - 1 && (
                <div
                  className={`relative ${lineOffset} ${lineClass} h-[3px] flex items-center`}
                  aria-hidden="true"
                >
                  {/* Base neutral monochrome track */}
                  <span
                    className={`absolute inset-0 rounded-full ${
                      onDark ? 'bg-white/15' : 'bg-line dark:bg-white/15'
                    }`}
                  />
                  {/* Progressive colored segment mounted strictly while the particle is traveling */}
                  {lineFillPercent > 0 && (
                    <span className="absolute inset-0 rounded-full overflow-hidden">
                      <span
                        className="absolute inset-y-0 start-0 rounded-full"
                        style={{
                          width: `${lineFillPercent}%`,
                          background: `linear-gradient(90deg, ${style.from}, ${nextStyle.to})`,
                        }}
                      />
                    </span>
                  )}
                  {/* Moving glowing particle riding the exact leading tip */}
                  {isLineTraveling && flow.progress > 0 && flow.progress < 1 && (
                    <span
                      className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rtl:translate-x-1/2 w-3 h-3 rounded-full"
                      style={{
                        insetInlineStart: `${lineFillPercent}%`,
                        background: `radial-gradient(circle, #ffffff 0%, #ffffff 34%, ${nextStyle.from} 66%, ${nextStyle.to}00 100%)`,
                        boxShadow: `0 0 12px 3px ${nextStyle.from}, 0 0 22px 5px ${nextStyle.to}77`,
                      }}
                    />
                  )}
                  {/* Directional arrow tip briefly catches the arriving light, then returns to monochrome */}
                  <span
                    className={`absolute end-0 top-1/2 -translate-y-1/2 w-2 h-2 rotate-45 border-t-[2px] border-r-[2px] rtl:-rotate-135 ${
                      !arrowLit
                        ? onDark
                          ? 'border-white/30'
                          : 'border-line-strong dark:border-white/30'
                        : ''
                    }`}
                    style={
                      arrowLit
                        ? { borderColor: nextStyle.to }
                        : undefined
                    }
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
