import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Moon,
  Sun,
  User,
  Warehouse,
} from 'lucide-react';
import { useApp } from '../../shared/lib/app-context';
import { ConnectorIcon } from '../../shared/ui/ConnectorIcon';
import { IconBadge } from '../../shared/ui/IconBadge';
import { LanguageSelector } from '../../shared/ui/LanguageSelector';
import { MeridianLogo, MeridianSymbol } from '../../shared/ui/MeridianLogo';

type FlowStageKey = 'sources' | 'core' | 'destinations';

const SOURCE_NODES = [
  { type: 'sqlserver', label: 'SQL Server' },
  { type: 'postgresql', label: 'PostgreSQL' },
  { type: 'mysql', label: 'MySQL' },
  { type: 'csv', label: 'CSV' },
  { type: 'rest_api', label: 'REST API' },
] as const;

const DESTINATION_NODES = [
  { type: 'clickhouse', label: 'ClickHouse', warehouse: false },
  { type: 'warehouse', label: 'Data Warehouse', warehouse: true },
  { type: 'parquet', label: 'Parquet', warehouse: false },
  { type: 'duckdb', label: 'DuckDB', warehouse: false },
] as const;

const SOURCE_TIMING = [
  { dur: '3.2s', delay: '0s' },
  { dur: '2.8s', delay: '0.55s' },
  { dur: '3.3s', delay: '1.1s' },
  { dur: '3.0s', delay: '0.35s' },
  { dur: '2.9s', delay: '0.85s' },
] as const;

const DEST_TIMING = [
  { dur: '3.0s', delay: '0.35s' },
  { dur: '2.6s', delay: '0.9s' },
  { dur: '3.2s', delay: '1.4s' },
  { dur: '2.85s', delay: '0.65s' },
] as const;

type FlowPath = {
  id: string;
  d: string;
  stage: FlowStageKey;
  dur: string;
  delay: string;
};

type FlowGeometry = {
  width: number;
  height: number;
  paths: FlowPath[];
  converge: { x: number; y: number };
  split: { x: number; y: number };
};

function curvePath(x1: number, y1: number, x2: number, y2: number) {
  const bend = Math.max(16, Math.abs(x2 - x1) * 0.48);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + bend).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - bend).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function useLoginFlowGeometry() {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const coreRef = useRef<HTMLButtonElement | null>(null);
  const sourceRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const destRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [geometry, setGeometry] = useState<FlowGeometry | null>(null);

  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;

    const measure = () => {
      const boardBox = board.getBoundingClientRect();
      const coreEl = coreRef.current;
      if (!coreEl || boardBox.width < 8 || boardBox.height < 8) {
        setGeometry(null);
        return;
      }

      const point = (el: Element) => {
        const box = el.getBoundingClientRect();
        return {
          left: box.left - boardBox.left,
          right: box.right - boardBox.left,
          cx: box.left - boardBox.left + box.width / 2,
          cy: box.top - boardBox.top + box.height / 2,
          width: box.width,
        };
      };

      const core = point(coreEl);
      const sources = SOURCE_NODES.map((_, index) => sourceRefs.current[index]).filter(Boolean).map((el) => point(el!));
      const dests = DESTINATION_NODES.map((_, index) => destRefs.current[index]).filter(Boolean).map((el) => point(el!));
      if (sources.length !== SOURCE_NODES.length || dests.length !== DESTINATION_NODES.length) {
        setGeometry(null);
        return;
      }

      const gap = Math.max(14, core.width * 0.16);
      const converge = { x: core.left - gap, y: core.cy };
      const split = { x: core.right + gap, y: core.cy };
      const paths: FlowPath[] = [
        ...sources.map((src, index) => ({
          id: `flow-src-${index}`,
          d: curvePath(src.right + 2, src.cy, converge.x, converge.y),
          stage: 'sources' as const,
          ...SOURCE_TIMING[index]!,
        })),
        {
          id: 'flow-src-core',
          d: curvePath(converge.x, converge.y, core.left - 2, core.cy),
          stage: 'sources',
          dur: '1.6s',
          delay: '0.2s',
        },
        {
          id: 'flow-core-split',
          d: curvePath(core.right + 2, core.cy, split.x, split.y),
          stage: 'destinations',
          dur: '1.5s',
          delay: '0.15s',
        },
        ...dests.map((dst, index) => ({
          id: `flow-dst-${index}`,
          d: curvePath(split.x, split.y, dst.left - 2, dst.cy),
          stage: 'destinations' as const,
          ...DEST_TIMING[index]!,
        })),
      ];

      setGeometry({
        width: boardBox.width,
        height: boardBox.height,
        paths,
        converge,
        split,
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return { boardRef, coreRef, sourceRefs, destRefs, geometry };
}

export function LoginPage() {
  const {
    signInWithPassword,
    setupInitialAdmin,
    authStatus,
    theme,
    toggleTheme,
    locale,
    setLocale,
  } = useApp();

  const isSetupMode = Boolean(authStatus?.adminSetupRequired);
  const defaultAdminUsername = authStatus?.adminUsername || 'admin';
  const isFa = locale === 'fa';

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('Administrator');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeStage, setActiveStage] = useState<FlowStageKey | null>(null);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const { boardRef, coreRef, sourceRefs, destRefs, geometry } = useLoginFlowGeometry();

  useEffect(() => {
    if (isSetupMode && !username) {
      setUsername(defaultAdminUsername);
    }
  }, [isSetupMode, defaultAdminUsername, username]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const handlePanelPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (prefersReducedMotion) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const normX = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const normY = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    setParallax({ x: Number((normX * 10).toFixed(2)), y: Number((normY * 10).toFixed(2)) });
  };

  const handlePanelPointerLeave = () => {
    setParallax({ x: 0, y: 0 });
    setActiveStage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedUsername = username.trim().toLowerCase();
    if (!trimmedUsername) {
      setError(isFa ? 'لطفاً نام کاربری یا ایمیل خود را وارد کنید.' : 'Please enter your email or username.');
      return;
    }
    if (isSetupMode && !/^[a-zA-Z0-9._-]+$/.test(trimmedUsername)) {
      setError(
        isFa
          ? 'نام کاربری تنها می‌تواند شامل حروف، اعداد، نقطه، خط تیره یا زیرخط باشد.'
          : 'Use letters, numbers, dots, hyphens, or underscores for the administrator username.',
      );
      return;
    }
    if (!password) {
      setError(isFa ? 'لطفاً رمز عبور خود را وارد کنید.' : 'Please enter your password.');
      return;
    }

    if (isSetupMode) {
      if (password.length < 8) {
        setError(
          isFa
            ? 'رمز عبور مدیر باید حداقل ۸ کاراکتر باشد.'
            : 'Administrator password must be at least 8 characters.',
        );
        return;
      }
      if (password !== confirmPassword) {
        setError(isFa ? 'رمزهای عبور مطابقت ندارند.' : 'Passwords do not match.');
        return;
      }
      setSubmitting(true);
      try {
        await setupInitialAdmin(trimmedUsername, password, displayName);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to initialize administrator account.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      await signInWithPassword(trimmedUsername, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const isSourceLit = activeStage === 'sources' || activeStage === 'core';
  const isDestLit = activeStage === 'destinations' || activeStage === 'core';

  return (
    <div className="min-h-screen w-full overflow-x-hidden flex flex-col lg:flex-row login-canvas-light login-canvas-dark text-slate-900 dark:text-slate-100 lg:p-4 lg:gap-4 transition-colors duration-300">
      {/* Left Authentication Surface */}
      <main className="relative flex-1 flex flex-col justify-between px-5 py-6 sm:px-10 lg:px-12 xl:px-18 lg:w-[50%]">
        {/* Top-left Brand Logo (faithful minimal placement) */}
        <header className="flex items-center justify-between">
          <MeridianLogo variant="auto" size="md" framedSymbol />
        </header>

        {/* Centered Minimal Form */}
        <div className="w-full max-w-[400px] mx-auto my-auto py-7 sm:py-9 lg:py-6">
          <div className="mb-8">
            <h1 className="text-[34px] sm:text-[42px] font-bold tracking-[-0.03em] leading-[1.08] text-[#101116] dark:text-white">
              {isSetupMode
                ? isFa
                  ? 'راه‌اندازی مریدین'
                  : 'Welcome'
                : isFa
                  ? 'خوش آمدید'
                  : 'Welcome'}
            </h1>
            <p className="mt-2.5 text-[14.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {isSetupMode
                ? isFa
                  ? 'رمز عبور مدیر سیستم را برای شروع فضای کاری تنظیم کنید.'
                  : 'Set your administrator password to initialize your workspace'
                : isFa
                  ? 'وارد حساب خود شوید و مسیر داده‌هایتان را مدیریت کنید'
                  : 'Access your account and orchestrate your data pipelines'}
            </p>
          </div>

          {isSetupMode && (
            <div className="mb-5 rounded-2xl border border-violet-200/80 dark:border-violet-800/55 bg-violet-50/90 dark:bg-violet-950/35 px-4 py-2.5 text-xs text-violet-900 dark:text-violet-200 leading-relaxed">
              First-run setup is active and locks automatically once saved.
            </div>
          )}

          {error && (
            <div
              role="alert"
              aria-live="polite"
              className="mb-5 rounded-2xl border border-rose-200/90 dark:border-rose-900/70 bg-rose-50/95 dark:bg-rose-950/45 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {/* Email or Username Field */}
            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-[13px] font-medium text-slate-800 dark:text-slate-200 ps-1"
              >
                {isSetupMode
                  ? isFa
                    ? 'نام کاربری'
                    : 'Username'
                  : isFa
                    ? 'ایمیل یا نام کاربری'
                    : 'Email or Username'}
              </label>
              <div className="relative group">
                <User
                  className="w-[17px] h-[17px] text-slate-400 dark:text-slate-500 group-focus-within:text-violet-600 dark:group-focus-within:text-violet-400 absolute start-4 top-1/2 -translate-y-1/2 pointer-events-none transition-colors duration-200"
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={
                    isSetupMode
                      ? defaultAdminUsername
                      : isFa
                        ? 'ایمیل یا نام کاربری خود را وارد کنید'
                        : 'Enter your email or username'
                  }
                  disabled={submitting}
                  className="w-full h-12 rounded-full border border-slate-200/90 dark:border-white/12 bg-white/85 dark:bg-white/[0.04] ps-11 pe-5 text-[14px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 shadow-[0_1px_2px_rgba(16,17,22,0.03)] focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/75 dark:focus:border-violet-400/70 focus:ring-4 focus:ring-violet-500/12 dark:focus:ring-violet-500/18 transition-all duration-200"
                />
              </div>
            </div>

            {isSetupMode && (
              <div className="space-y-1.5">
                <label
                  htmlFor="setup-display-name"
                  className="block text-[13px] font-medium text-slate-800 dark:text-slate-200 ps-1"
                >
                  {isFa ? 'نام نمایشی' : 'Display Name'}
                </label>
                <input
                  id="setup-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Administrator"
                  disabled={submitting}
                  className="w-full h-12 rounded-full border border-slate-200/90 dark:border-white/12 bg-white/85 dark:bg-white/[0.04] px-5 text-[14px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/75 focus:ring-4 focus:ring-violet-500/12 transition-all duration-200"
                />
              </div>
            )}

            {/* Password Field */}
            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-[13px] font-medium text-slate-800 dark:text-slate-200 ps-1"
              >
                {isSetupMode
                  ? isFa
                    ? 'ایجاد رمز عبور'
                    : 'Create Password'
                  : isFa
                    ? 'رمز عبور'
                    : 'Password'}
              </label>
              <div className="relative group">
                <Lock
                  className="w-[17px] h-[17px] text-slate-400 dark:text-slate-500 group-focus-within:text-violet-600 dark:group-focus-within:text-violet-400 absolute start-4 top-1/2 -translate-y-1/2 pointer-events-none transition-colors duration-200"
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    isSetupMode
                      ? 'Minimum 8 characters'
                      : isFa
                        ? 'رمز عبور خود را وارد کنید'
                        : 'Enter your password'
                  }
                  disabled={submitting}
                  className="w-full h-12 rounded-full border border-slate-200/90 dark:border-white/12 bg-white/85 dark:bg-white/[0.04] ps-11 pe-12 text-[14px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 shadow-[0_1px_2px_rgba(16,17,22,0.03)] focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/75 dark:focus:border-violet-400/70 focus:ring-4 focus:ring-violet-500/12 dark:focus:ring-violet-500/18 transition-all duration-200"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute end-2.5 top-1/2 -translate-y-1/2 w-8.5 h-8.5 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/90 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/45 transition-all duration-150 cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-[17px] h-[17px]" strokeWidth={1.7} aria-hidden="true" />
                  ) : (
                    <Eye className="w-[17px] h-[17px]" strokeWidth={1.7} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {isSetupMode && (
              <div className="space-y-1.5">
                <label
                  htmlFor="setup-confirm-password"
                  className="block text-[13px] font-medium text-slate-800 dark:text-slate-200 ps-1"
                >
                  {isFa ? 'تکرار رمز عبور' : 'Confirm Password'}
                </label>
                <div className="relative group">
                  <Lock
                    className="w-[17px] h-[17px] text-slate-400 dark:text-slate-500 group-focus-within:text-violet-600 dark:group-focus-within:text-violet-400 absolute start-4 top-1/2 -translate-y-1/2 pointer-events-none transition-colors duration-200"
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                  <input
                    id="setup-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={isFa ? 'تکرار رمز عبور' : 'Re-enter password'}
                    disabled={submitting}
                    className="w-full h-12 rounded-full border border-slate-200/90 dark:border-white/12 bg-white/85 dark:bg-white/[0.04] ps-11 pe-5 text-[14px] text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/75 focus:ring-4 focus:ring-violet-500/12 transition-all duration-200"
                  />
                </div>
              </div>
            )}

            {/* Utility Controls Row Directly Above Sign In (matches reference red-circled theme + language pills) */}
            <div className="flex items-center justify-between gap-3 pt-2 pb-1">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
                title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
                className="group w-11 h-11 rounded-full border border-slate-200/90 dark:border-white/14 bg-white/95 dark:bg-white/[0.05] flex items-center justify-center text-slate-700 dark:text-slate-200 shadow-[0_2px_10px_-4px_rgba(16,17,22,0.12)] dark:shadow-[0_4px_14px_-4px_rgba(0,0,0,0.55)] hover:border-violet-300 dark:hover:border-violet-400/50 hover:text-violet-700 dark:hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/45 transition-all duration-200 cursor-pointer"
              >
                {theme === 'light' ? (
                  <Sun
                    className="w-[18px] h-[18px] transition-transform duration-300 group-hover:rotate-45"
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                ) : (
                  <Moon
                    className="w-[17px] h-[17px] transition-transform duration-300 group-hover:-rotate-12"
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                )}
              </button>

              <LanguageSelector locale={locale} onChange={setLocale} placement="up" align="end" />
            </div>

            {/* Primary Full-Width Pill Sign In Button */}
            <button
              type="submit"
              disabled={submitting}
              aria-busy={submitting}
              className="w-full h-12 rounded-full bg-[#101116] text-white hover:bg-[#1d1f29] active:scale-[0.99] dark:bg-white dark:text-[#0b0d12] dark:hover:bg-slate-200 font-semibold text-[14.5px] inline-flex items-center justify-center gap-2 transition-all duration-200 shadow-[0_12px_28px_-10px_rgba(16,17,22,0.48)] dark:shadow-[0_12px_30px_-10px_rgba(139,92,246,0.34)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/55 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#08070d]"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>
                    {isSetupMode
                      ? isFa
                        ? 'در حال راه‌اندازی...'
                        : 'Initializing...'
                      : isFa
                        ? 'در حال ورود...'
                        : 'Signing in...'}
                  </span>
                </>
              ) : (
                <span>
                  {isSetupMode
                    ? isFa
                      ? 'ذخیره و ورود'
                      : 'Set Password & Sign In'
                    : isFa
                      ? 'ورود'
                      : 'Sign In'}
                </span>
              )}
            </button>
          </form>

          <p className="mt-7 text-center text-[11.5px] text-slate-400 dark:text-slate-500 tracking-wide">
            Meridian ETL
          </p>
        </div>

        {/* Quiet bottom balance spacer */}
        <div aria-hidden="true" className="hidden lg:block h-4" />
      </main>

      {/* Right Sculptural Arcs + Interactive ETL Pipeline Panel (responsive across all viewports) */}
      <aside
        aria-label="Meridian data pipeline visualization"
        onPointerMove={handlePanelPointerMove}
        onPointerLeave={handlePanelPointerLeave}
        dir="ltr"
        className="flex w-[calc(100%-2rem)] mx-4 mb-6 sm:w-[calc(100%-3rem)] sm:mx-6 lg:w-[50%] xl:w-[51%] lg:mx-0 lg:mb-0 relative rounded-[24px] lg:rounded-[28px] overflow-hidden login-arcs-panel border border-violet-200/60 dark:border-white/[0.09] flex-col items-center justify-center lg:justify-end px-3 py-7 sm:px-6 sm:py-8 lg:p-6 xl:p-10 2xl:p-12 select-none"
      >
        {/* Sculptural Overlapping Concentric Arc Spheres (reference visual signature) */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="login-arc-sphere absolute -top-[28%] -left-[22%] w-[78%] aspect-square rounded-full opacity-80 transition-transform duration-700 ease-out"
            style={{
              transform: `translate3d(${parallax.x * -0.55}px, ${parallax.y * -0.55}px, 0)`,
            }}
          />
          <div
            className="login-arc-sphere absolute -top-[16%] -right-[26%] w-[94%] aspect-square rounded-full opacity-90 transition-transform duration-700 ease-out"
            style={{
              transform: `translate3d(${parallax.x * 0.7}px, ${parallax.y * 0.45}px, 0)`,
            }}
          />
          <div
            className="login-arc-sphere absolute -bottom-[42%] -left-[8%] w-[112%] aspect-square rounded-full opacity-95 transition-transform duration-700 ease-out"
            style={{
              transform: `translate3d(${parallax.x * -0.9}px, ${parallax.y * -0.65}px, 0)`,
            }}
          />
          {/* Subtle crisp top-to-bottom specular arc rim */}
          <div
            className="absolute inset-0 opacity-60 dark:opacity-30"
            style={{
              backgroundImage:
                'radial-gradient(60% 42% at 50% 0%, rgba(167,139,250,0.22) 0%, transparent 70%)',
            }}
          />
        </div>

        {/* Pipeline diagram sits just above the Data in Motion lockup */}
        <div className="relative z-10 lg:mt-auto flex w-full flex-col items-center gap-5 lg:gap-7 pb-1">
          <div
            ref={boardRef}
            className="relative w-full max-w-[min(100%,38rem)]"
          >
            <div className="relative grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-[clamp(0.25rem,1.4vw,1.15rem)] min-h-[clamp(14.5rem,36vh,21.5rem)]">
              <svg
                aria-hidden="true"
                viewBox={geometry ? `0 0 ${geometry.width} ${geometry.height}` : '0 0 616 280'}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
              >
                <defs>
                  <linearGradient id="mFlowSrcLight" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#94A3B8" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#7C3AED" stopOpacity="0.88" />
                  </linearGradient>
                  <linearGradient id="mFlowDstLight" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.88" />
                    <stop offset="100%" stopColor="#6366F1" stopOpacity="0.5" />
                  </linearGradient>
                  <linearGradient id="mFlowActive" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#A78BFA" stopOpacity="0.95" />
                    <stop offset="100%" stopColor="#7C3AED" stopOpacity="1" />
                  </linearGradient>
                  <filter id="mFlowGlow" filterUnits="userSpaceOnUse" x="-24" y="-24" width="2000" height="2000">
                    <feGaussianBlur stdDeviation="2.2" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>
                {geometry && (
                  <>
                    <circle cx={geometry.converge.x} cy={geometry.converge.y} r="4.5" fill={theme === 'dark' ? '#C4B5FD' : '#7C3AED'} opacity="0.9" />
                    <circle cx={geometry.split.x} cy={geometry.split.y} r="4.5" fill={theme === 'dark' ? '#A5B4FC' : '#6366F1'} opacity="0.9" />
                    {geometry.paths.map((fp) => {
                      const isLit = fp.stage === 'sources' ? isSourceLit : isDestLit;
                      return (
                        <g key={fp.id}>
                          <path
                            id={fp.id}
                            d={fp.d}
                            fill="none"
                            stroke={
                              isLit
                                ? 'url(#mFlowActive)'
                                : fp.stage === 'sources'
                                  ? 'url(#mFlowSrcLight)'
                                  : 'url(#mFlowDstLight)'
                            }
                            strokeWidth={isLit ? 2.2 : 1.6}
                            strokeDasharray="4 6"
                            filter={theme === 'dark' ? 'url(#mFlowGlow)' : undefined}
                            className="transition-all duration-300 motion-safe:animate-[dash_18s_linear_infinite]"
                            opacity={activeStage && !isLit ? 0.35 : 0.95}
                          />
                          {!prefersReducedMotion && (
                            <circle
                              r={isLit ? 3.2 : 2.3}
                              fill={theme === 'dark' ? '#C4B5FD' : '#7C3AED'}
                              opacity={0}
                            >
                              <animateMotion
                                dur={fp.dur}
                                begin={fp.delay}
                                repeatCount="indefinite"
                                path={fp.d}
                              />
                              <animate
                                attributeName="opacity"
                                values={`0;${activeStage && !isLit ? 0.25 : 0.85};${activeStage && !isLit ? 0.25 : 0.85};0`}
                                keyTimes="0;0.08;0.92;1"
                                dur={fp.dur}
                                begin={fp.delay}
                                repeatCount="indefinite"
                              />
                            </circle>
                          )}
                        </g>
                      );
                    })}
                  </>
                )}
              </svg>

              <div
                onMouseEnter={() => setActiveStage('sources')}
                onMouseLeave={() => setActiveStage(null)}
                onFocus={() => setActiveStage('sources')}
                className="relative z-10 flex flex-col items-center gap-[clamp(0.35rem,1.2vh,0.75rem)]"
              >
                {SOURCE_NODES.map((src, index) => (
                  <div
                    key={src.type}
                    className={`flex w-[clamp(3.8rem,9vw,5.75rem)] flex-col items-center gap-1 transition-all duration-200 ${
                      isSourceLit ? '-translate-y-0.5' : ''
                    }`}
                  >
                    <span
                      ref={(el) => {
                        sourceRefs.current[index] = el;
                      }}
                      className="inline-flex"
                    >
                      <ConnectorIcon
                        type={src.type}
                        className={`h-[clamp(1.95rem,3.1vw,2.7rem)] w-[clamp(1.95rem,3.1vw,2.7rem)] shadow-[0_8px_20px_-12px_rgba(16,17,22,0.28)] ${
                          isSourceLit ? 'ring-2 ring-violet-300/80 dark:ring-violet-400/50' : ''
                        }`}
                      />
                    </span>
                    <span className="text-center text-[clamp(9px,1vw,11px)] font-medium leading-tight text-slate-700 dark:text-slate-100 whitespace-nowrap">
                      {src.label}
                    </span>
                  </div>
                ))}
              </div>

              <button
                ref={coreRef}
                type="button"
                onMouseEnter={() => setActiveStage('core')}
                onMouseLeave={() => setActiveStage(null)}
                onFocus={() => setActiveStage('core')}
                onBlur={() => setActiveStage(null)}
                aria-label="Highlight Meridian orchestration core"
                className={`login-core-orb relative z-10 flex h-[clamp(4.85rem,9vw,8rem)] w-[clamp(4.85rem,9vw,8rem)] flex-col items-center justify-center gap-1 rounded-full border backdrop-blur-xl transition-all duration-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/60 ${
                  activeStage === 'core'
                    ? 'scale-[1.06] border-violet-400/80'
                    : 'border-violet-200/90 dark:border-violet-400/40'
                }`}
              >
                <span className="pointer-events-none absolute inset-1.5 sm:inset-2 rounded-full border border-violet-300/40 dark:border-violet-300/25" aria-hidden="true" />
                <MeridianSymbol variant="auto" className="h-[clamp(1.75rem,3.1vw,2.65rem)] w-[clamp(1.75rem,3.1vw,2.65rem)]" label="" />
                <span className="text-[clamp(8.5px,0.95vw,10.5px)] font-semibold uppercase tracking-[0.08em] text-slate-600 dark:text-violet-100">
                  Core
                </span>
              </button>

              <div
                onMouseEnter={() => setActiveStage('destinations')}
                onMouseLeave={() => setActiveStage(null)}
                onFocus={() => setActiveStage('destinations')}
                className="relative z-10 flex flex-col items-center gap-[clamp(0.45rem,1.4vh,0.95rem)]"
              >
                {DESTINATION_NODES.map((dst, index) => (
                  <div
                    key={dst.label}
                    className={`flex w-[clamp(4.35rem,10vw,6.75rem)] flex-col items-center gap-1 transition-all duration-200 ${
                      isDestLit ? '-translate-y-0.5' : ''
                    }`}
                  >
                    <span
                      ref={(el) => {
                        destRefs.current[index] = el;
                      }}
                      className="inline-flex"
                    >
                      {dst.warehouse ? (
                        <IconBadge
                          icon={Warehouse}
                          tone="indigo"
                          size="lg"
                          className={`h-[clamp(1.95rem,3.1vw,2.7rem)] w-[clamp(1.95rem,3.1vw,2.7rem)] ${isDestLit ? 'ring-2 ring-violet-300/80 dark:ring-violet-400/50' : ''}`}
                        />
                      ) : (
                        <ConnectorIcon
                          type={dst.type}
                          className={`h-[clamp(1.95rem,3.1vw,2.7rem)] w-[clamp(1.95rem,3.1vw,2.7rem)] shadow-[0_8px_20px_-12px_rgba(16,17,22,0.28)] ${
                            isDestLit ? 'ring-2 ring-violet-300/80 dark:ring-violet-400/50' : ''
                          }`}
                        />
                      )}
                    </span>
                    <span className="text-center text-[clamp(9px,1vw,11px)] font-medium leading-tight text-slate-700 dark:text-slate-100 whitespace-nowrap">
                      {dst.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="relative z-10 text-center">
            <h2 className="text-[clamp(1.35rem,2.3vw,2.1rem)] font-light uppercase tracking-[0.28em] text-slate-900/90 dark:text-white/92">
              Data in Motion
            </h2>
            <p className="mt-2 text-[clamp(12px,1.2vw,14px)] font-light tracking-[0.12em] text-slate-400 dark:text-slate-400/85">
              by Meridian
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
