import { useId } from 'react';

export type LogoVariant = 'auto' | 'light' | 'dark' | 'monochrome';

interface MeridianSymbolProps {
  /** Pixel size or Tailwind dimension class (default: 'w-8 h-8') */
  className?: string;
  /**
   * Visual variant:
   * - 'auto': dark symbol on light backgrounds, crisp white on dark backgrounds, violet meridian axis accent
   * - 'light': optimized for light backgrounds (obsidian wings + violet gradient axis)
   * - 'dark': optimized for dark/obsidian backgrounds (white wings + luminous violet axis)
   * - 'monochrome': single currentColor fill
   */
  variant?: LogoVariant;
  /** Optional rounded badge enclosure for compact icon / app tile contexts */
  framed?: boolean;
  label?: string;
}

/**
 * Original Meridian geometric symbol: two mirrored architectural flow ribbons
 * converging symmetrically around a split meridian axis and diamond beacon,
 * symbolizing parallel data pipelines aligning through structured transformation.
 */
export function MeridianSymbol({
  className = 'w-8 h-8',
  variant = 'auto',
  framed = false,
  label = 'Meridian',
}: MeridianSymbolProps) {
  const uid = useId().replace(/:/g, '');
  const accentGradId = `meridian-accent-${uid}`;
  const frameGradId = `meridian-frame-${uid}`;

  // Framed 'auto' badges always render on a dark obsidian tile (#1E1A2E→#0E0D14),
  // so inner geometry must use high-contrast light ink in both light and dark modes.
  const useLightInk = variant === 'dark' || (framed && variant === 'auto');

  const leftWingClass = useLightInk
    ? 'fill-white'
    : variant === 'light'
      ? 'fill-[#12101A]'
      : variant === 'monochrome'
        ? 'fill-current'
        : 'fill-[#12101A] dark:fill-white';

  const rightWingClass = useLightInk
    ? 'fill-white/85'
    : variant === 'light'
      ? 'fill-[#2B2444]'
      : variant === 'monochrome'
        ? 'fill-current opacity-85'
        : 'fill-[#2B2444] dark:fill-white/85';

  const diamondFill =
    variant === 'monochrome' ? 'currentColor' : `url(#${accentGradId})`;

  const svg = (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={framed ? 'w-[62%] h-[62%]' : className}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <linearGradient id={accentGradId} x1="16" y1="4.5" x2="16" y2="13.5" gradientUnits="userSpaceOnUse">
          {useLightInk ? (
            <>
              <stop offset="0%" stopColor="#DDD6FE" />
              <stop offset="100%" stopColor="#8B5CF6" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#A78BFA" />
              <stop offset="100%" stopColor="#6D28D9" />
            </>
          )}
        </linearGradient>
      </defs>

      {/* Left flowing data ribbon */}
      <path
        d="M3.8 25.1V8.6C3.8 7.72 4.52 7 5.4 7H8.55C9.12 7 9.65 7.3 9.93 7.79L15.15 16.85V23.8L9.2 13.75V25.1C9.2 25.65 8.75 26.1 8.2 26.1H4.8C4.25 26.1 3.8 25.65 3.8 25.1Z"
        className={leftWingClass}
      />

      {/* Right mirrored data ribbon (separated by precision meridian channel) */}
      <path
        d="M28.2 25.1V8.6C28.2 7.72 27.48 7 26.6 7H23.45C22.88 7 22.35 7.3 22.07 7.79L16.85 16.85V23.8L22.8 13.75V25.1C22.8 25.65 23.25 26.1 23.8 26.1H27.2C27.75 26.1 28.2 25.65 28.2 25.1Z"
        className={rightWingClass}
      />

      {/* Central convergence diamond anchoring the prime meridian axis */}
      <path
        d="M16 5.2L19.05 8.65L16 12.1L12.95 8.65L16 5.2Z"
        fill={diamondFill}
      />
    </svg>
  );

  if (!framed) return svg;

  return (
    <span
      className={`relative inline-flex items-center justify-center rounded-xl shrink-0 overflow-hidden ${className}`}
      aria-hidden={label ? undefined : true}
    >
      <svg
        viewBox="0 0 40 40"
        className="absolute inset-0 w-full h-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={frameGradId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
            {variant === 'light' ? (
              <>
                <stop offset="0%" stopColor="#F5F3FF" />
                <stop offset="100%" stopColor="#EAE5FD" />
              </>
            ) : variant === 'dark' ? (
              <>
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.16" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#1E1A2E" />
                <stop offset="100%" stopColor="#0E0D14" />
              </>
            )}
          </linearGradient>
        </defs>
        <rect
          x="0.5"
          y="0.5"
          width="39"
          height="39"
          rx="10"
          fill={variant === 'monochrome' ? 'none' : `url(#${frameGradId})`}
          stroke={
            variant === 'light'
              ? '#DDD6FE'
              : variant === 'monochrome'
                ? 'currentColor'
                : 'rgba(255,255,255,0.16)'
          }
          strokeOpacity={variant === 'monochrome' ? 0.28 : undefined}
          strokeWidth="1"
        />
      </svg>
      <span className="relative z-10 w-full h-full flex items-center justify-center">
        {svg}
      </span>
    </span>
  );
}

interface MeridianWordmarkProps {
  text?: string;
  className?: string;
  variant?: LogoVariant;
  size?: 'sm' | 'md' | 'lg';
}

export function MeridianWordmark({
  text = 'Meridian',
  className = '',
  variant = 'auto',
  size = 'md',
}: MeridianWordmarkProps) {
  const sizeClass =
    size === 'sm'
      ? 'text-[13.5px] tracking-[-0.02em]'
      : size === 'lg'
        ? 'text-[18px] tracking-[-0.025em]'
        : 'text-[15px] tracking-[-0.02em]';

  const toneClass =
    variant === 'dark'
      ? 'text-white'
      : variant === 'light'
        ? 'text-[#111018]'
        : variant === 'monochrome'
          ? 'text-current'
          : 'text-[#111018] dark:text-white';

  return (
    <span className={`font-bold leading-none select-none truncate ${sizeClass} ${toneClass} ${className}`}>
      {text}
    </span>
  );
}

interface MeridianLogoProps {
  text?: string;
  variant?: LogoVariant;
  size?: 'sm' | 'md' | 'lg';
  framedSymbol?: boolean;
  showWordmark?: boolean;
  className?: string;
}

/**
 * Primary Meridian brand lockup combining the geometric MeridianSymbol
 * and MeridianWordmark with balanced proportions across light and dark surfaces.
 */
export function MeridianLogo({
  text = 'Meridian',
  variant = 'auto',
  size = 'md',
  framedSymbol = false,
  showWordmark = true,
  className = '',
}: MeridianLogoProps) {
  const symbolSize =
    size === 'sm'
      ? framedSymbol
        ? 'w-7 h-7'
        : 'w-6 h-6'
      : size === 'lg'
        ? framedSymbol
          ? 'w-10 h-10'
          : 'w-8 h-8'
        : framedSymbol
          ? 'w-8 h-8'
          : 'w-7 h-7';

  return (
    <span className={`inline-flex items-center gap-2.5 min-w-0 ${className}`}>
      <MeridianSymbol
        className={symbolSize}
        variant={variant}
        framed={framedSymbol}
        label={showWordmark ? '' : text}
      />
      {showWordmark && (
        <MeridianWordmark text={text} variant={variant} size={size} />
      )}
    </span>
  );
}
