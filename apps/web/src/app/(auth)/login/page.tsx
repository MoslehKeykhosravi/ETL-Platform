'use client';

import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Database,
  FileSpreadsheet,
  Globe,
  Languages,
  Layers,
  Loader2,
  Moon,
  Sun,
  Workflow,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { getFirebaseClientAuth, signInWithGoogle } from '@/shared/lib/firebase-client';
import { ErrorBanner } from '@/shared/ui/FeedbackPrimitives';

type Locale = 'en' | 'fa';
type FlowStageKey = 'sources' | 'core' | 'destinations';

const LANGUAGE_OPTIONS: ReadonlyArray<{ code: Locale; native: string }> = [
  { code: 'en', native: 'English' },
  { code: 'fa', native: 'فارسی' },
];

const FLOW_PATHS = [
  { id: 'w-flow-s0', d: 'M 152 44 C 212 44, 218 118, 268 118', stage: 'sources' as const, dur: '3.1s', delay: '0s' },
  { id: 'w-flow-s1', d: 'M 152 118 L 268 118', stage: 'sources' as const, dur: '2.8s', delay: '0.7s' },
  { id: 'w-flow-s2', d: 'M 152 192 C 212 192, 218 118, 268 118', stage: 'sources' as const, dur: '3.3s', delay: '1.2s' },
  { id: 'w-flow-d0', d: 'M 332 118 C 382 118, 392 78, 448 78', stage: 'destinations' as const, dur: '3.0s', delay: '0.4s' },
  { id: 'w-flow-d1', d: 'M 332 118 C 382 118, 392 158, 448 158', stage: 'destinations' as const, dur: '3.2s', delay: '1.1s' },
] as const;

function toFriendlyAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : '';
  const lower = raw.toLowerCase();
  if (lower.includes('disabled') || lower.includes('suspended') || lower.includes('inactive')) {
    return 'Your account is currently disabled. Please contact your administrator.';
  }
  if (lower.includes('network') || lower.includes('timeout')) {
    return 'Unable to reach the sign-in service. Check your connection and try again.';
  }
  if (lower.includes('popup-closed') || lower.includes('cancelled')) {
    return 'Sign-in was cancelled before completing.';
  }
  return 'We could not sign you in. Please verify your account and try again.';
}

function GoogleMark({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.18 7.18 0 0 1 4.9 12c0-.79.14-1.57.37-2.29V6.62H1.29A11.96 11.96 0 0 0 0 12c0 1.92.46 3.74 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [locale, setLocale] = useState<Locale>('en');
  const [langOpen, setLangOpen] = useState(false);
  const [activeStage, setActiveStage] = useState<FlowStageKey | null>(null);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  const isFa = locale === 'fa';
  const currentLang = LANGUAGE_OPTIONS.find((l) => l.code === locale) ?? LANGUAGE_OPTIONS[0]!;

  useEffect(() => {
    try {
      setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      const storedLang = window.localStorage.getItem('meridian-lang');
      if (storedLang === 'fa') {
        setLocale('fa');
        document.documentElement.lang = 'fa';
        document.documentElement.dir = 'rtl';
      }
    } catch {
      // ignore storage/DOM access restrictions
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(getFirebaseClientAuth(), (user) => {
      if (user) {
        router.replace('/dashboard');
      }
    });
    return () => unsub();
  }, [router]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!langOpen) return;
    const onDown = (event: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(event.target as Node)) {
        setLangOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLangOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [langOpen]);

  const handleToggleTheme = () => {
    const next: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    try {
      window.localStorage.setItem('meridian-theme', next);
    } catch {
      // ignore storage access restrictions
    }
  };

  const handleSelectLocale = (next: Locale) => {
    setLocale(next);
    setLangOpen(false);
    document.documentElement.lang = next;
    document.documentElement.dir = next === 'fa' ? 'rtl' : 'ltr';
    try {
      window.localStorage.setItem('meridian-lang', next);
    } catch {
      // ignore storage access restrictions
    }
  };

  const handlePanelPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (prefersReducedMotion) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const normX = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const normY = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    setParallax({ x: Number((normX * 10).toFixed(2)), y: Number((normY * 10).toFixed(2)) });
  };

  const handleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithGoogle();
      router.replace('/dashboard');
    } catch (err) {
      setError(toFriendlyAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const isSourceLit = activeStage === 'sources' || activeStage === 'core';
  const isDestLit = activeStage === 'destinations' || activeStage === 'core';

  return (
    <div className="login-canvas-light login-canvas-dark flex min-h-screen w-full flex-col text-slate-900 transition-colors duration-300 lg:flex-row lg:gap-4 lg:p-4 dark:text-slate-100">
      {/* Left Authentication Column */}
      <main className="flex flex-1 flex-col justify-between px-6 py-7 sm:px-12 lg:w-[50%] lg:px-14 xl:px-20">
        <header className="flex items-center">
          <Link
            href="/overview"
            className="inline-flex items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#1E1A2E] to-[#0E0D14] text-white shadow-sm ring-1 ring-white/15">
              <Layers className="h-4 w-4 text-violet-300" strokeWidth={1.9} aria-hidden="true" />
            </span>
            <span className="text-[15px] font-bold tracking-[-0.02em] text-[#111018] dark:text-white">
              Meridian
            </span>
          </Link>
        </header>

        <div className="mx-auto my-auto w-full max-w-[400px] py-10 lg:py-6">
          <div className="mb-8">
            <h1 className="text-[34px] font-bold leading-[1.08] tracking-[-0.03em] text-[#101116] sm:text-[42px] dark:text-white">
              {isFa ? 'خوش آمدید' : 'Welcome'}
            </h1>
            <p className="mt-2.5 text-[14.5px] leading-relaxed text-slate-500 dark:text-slate-400">
              {isFa
                ? 'وارد حساب خود شوید و مسیر داده‌هایتان را مدیریت کنید'
                : 'Access your account and orchestrate your data pipelines'}
            </p>
          </div>

          {error && (
            <div role="alert" aria-live="polite" className="mb-5">
              <ErrorBanner message={error} />
            </div>
          )}

          {/* Theme + Language Row Directly Above Primary Button */}
          <div className="mb-4 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="group flex h-11 w-11 items-center justify-center rounded-full border border-slate-200/90 bg-white/95 text-slate-700 shadow-[0_2px_10px_-4px_rgba(16,17,22,0.12)] transition-all duration-200 hover:border-violet-300 hover:text-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/45 dark:border-white/14 dark:bg-white/[0.05] dark:text-slate-200 dark:shadow-[0_4px_14px_-4px_rgba(0,0,0,0.55)] dark:hover:border-violet-400/50 dark:hover:text-violet-200"
            >
              {theme === 'dark' ? (
                <Moon
                  className="h-[17px] w-[17px] transition-transform duration-300 group-hover:-rotate-12"
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
              ) : (
                <Sun
                  className="h-[18px] w-[18px] transition-transform duration-300 group-hover:rotate-45"
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
              )}
            </button>

            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setLangOpen((prev) => !prev)}
                aria-haspopup="listbox"
                aria-expanded={langOpen}
                aria-label="Select language"
                className="inline-flex h-11 min-w-[138px] items-center justify-between gap-2.5 rounded-full border border-slate-200/90 bg-white/95 px-4 text-[13px] font-medium text-slate-700 shadow-[0_2px_10px_-4px_rgba(16,17,22,0.12)] transition-all duration-200 hover:border-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/45 dark:border-white/14 dark:bg-white/[0.05] dark:text-slate-200 dark:shadow-[0_4px_14px_-4px_rgba(0,0,0,0.55)] dark:hover:border-violet-400/50"
              >
                <span className="inline-flex items-center gap-2">
                  <Languages className="h-4 w-4 text-slate-500 dark:text-slate-400" strokeWidth={1.7} aria-hidden="true" />
                  <span>{currentLang.native}</span>
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 dark:text-slate-500 ${
                    langOpen ? 'rotate-180' : ''
                  }`}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              </button>

              {langOpen && (
                <div
                  role="listbox"
                  aria-label="Language options"
                  className="meridian-popover-enter absolute end-0 bottom-[calc(100%+8px)] z-30 w-40 rounded-2xl border border-slate-200/90 bg-white/98 p-1.5 shadow-[0_16px_40px_-14px_rgba(16,17,22,0.22)] backdrop-blur-md dark:border-white/12 dark:bg-[#13111c]/98 dark:shadow-[0_20px_48px_-14px_rgba(0,0,0,0.75)]"
                >
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const active = opt.code === locale;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => handleSelectLocale(opt.code)}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-colors ${
                          active
                            ? 'bg-violet-50 font-medium text-violet-700 dark:bg-violet-500/18 dark:text-violet-200'
                            : 'text-slate-700 hover:bg-slate-100/80 dark:text-slate-300 dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <span>{opt.native}</span>
                        {active && <Check className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              disabled={signingIn}
              onClick={handleSignIn}
              aria-busy={signingIn}
              className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-[#101116] px-5 text-[14.5px] font-semibold text-white shadow-[0_12px_28px_-10px_rgba(16,17,22,0.48)] transition-all duration-200 hover:bg-[#1d1f29] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/55 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white dark:text-[#0b0d12] dark:shadow-[0_12px_30px_-10px_rgba(139,92,246,0.34)] dark:hover:bg-slate-200 dark:focus-visible:ring-offset-[#08070d]"
            >
              {signingIn ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{isFa ? 'در حال ورود…' : 'Signing in…'}</span>
                </>
              ) : (
                <>
                  <GoogleMark className="h-4 w-4 shrink-0" />
                  <span>{isFa ? 'ادامه با Google SSO' : 'Continue with Google SSO'}</span>
                </>
              )}
            </button>

            <Link
              href="/overview"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-slate-200/90 bg-white/80 px-4 text-[13px] font-medium text-slate-700 transition-colors hover:border-violet-300 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/45 dark:border-white/12 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:border-violet-400/50 dark:hover:text-white"
            >
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              <span>{isFa ? 'نمای کلی سیستم' : 'System Overview'}</span>
            </Link>
          </div>

          <p className="mt-7 text-center text-[11.5px] tracking-wide text-slate-400 dark:text-slate-500">
            Meridian ETL
          </p>
        </div>

        <div aria-hidden="true" className="hidden h-4 lg:block" />
      </main>

      {/* Right Sculptural Arcs + Interactive Pipeline Panel */}
      <aside
        aria-label="Meridian data pipeline visualization"
        onPointerMove={handlePanelPointerMove}
        onPointerLeave={() => {
          setParallax({ x: 0, y: 0 });
          setActiveStage(null);
        }}
        className="login-arcs-panel relative hidden select-none flex-col items-center justify-between overflow-hidden rounded-[28px] border border-violet-200/60 p-10 lg:flex lg:w-[50%] xl:w-[51%] xl:p-14 dark:border-white/[0.09]"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="login-arc-sphere absolute -top-[28%] -left-[22%] aspect-square w-[78%] rounded-full opacity-80 transition-transform duration-700 ease-out"
            style={{
              transform: `translate3d(${parallax.x * -0.55}px, ${parallax.y * -0.55}px, 0)`,
            }}
          />
          <div
            className="login-arc-sphere absolute -top-[16%] -right-[26%] aspect-square w-[94%] rounded-full opacity-90 transition-transform duration-700 ease-out"
            style={{
              transform: `translate3d(${parallax.x * 0.7}px, ${parallax.y * 0.45}px, 0)`,
            }}
          />
          <div
            className="login-arc-sphere absolute -bottom-[42%] -left-[8%] aspect-square w-[112%] rounded-full opacity-95 transition-transform duration-700 ease-out"
            style={{
              transform: `translate3d(${parallax.x * -0.9}px, ${parallax.y * -0.65}px, 0)`,
            }}
          />
        </div>

        <div aria-hidden="true" className="h-4" />

        <div className="relative z-10 my-auto w-full max-w-[540px]">
          <div className="relative grid grid-cols-[1fr_auto_1fr] items-center gap-5">
            <svg
              aria-hidden="true"
              viewBox="0 0 600 236"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 z-0 h-full w-full"
            >
              {FLOW_PATHS.map((fp) => {
                const isLit = fp.stage === 'sources' ? isSourceLit : isDestLit;
                return (
                  <g key={fp.id}>
                    <path
                      d={fp.d}
                      fill="none"
                      stroke={isLit ? '#7C3AED' : theme === 'dark' ? '#A78BFA' : '#94A3B8'}
                      strokeOpacity={isLit ? 0.92 : activeStage ? 0.22 : 0.48}
                      strokeWidth={isLit ? 2 : 1.35}
                      strokeDasharray="4 6"
                      className="meridian-flow-line transition-all duration-300"
                    />
                    {!prefersReducedMotion && (
                      <circle
                        r={isLit ? 3.2 : 2.3}
                        fill={theme === 'dark' ? '#C4B5FD' : '#7C3AED'}
                        opacity={activeStage && !isLit ? 0.25 : 0.85}
                      >
                        <animateMotion dur={fp.dur} begin={fp.delay} repeatCount="indefinite" path={fp.d} />
                      </circle>
                    )}
                  </g>
                );
              })}
            </svg>

            <div
              onMouseEnter={() => setActiveStage('sources')}
              onMouseLeave={() => setActiveStage(null)}
              className="relative z-10 flex flex-col gap-3"
            >
              {[
                { label: 'SQL Server', Icon: Database },
                { label: 'PostgreSQL', Icon: Database },
                { label: 'APIs & Files', Icon: Globe },
              ].map(({ label, Icon }) => (
                <div
                  key={label}
                  className={`flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 backdrop-blur-md transition-all duration-200 ${
                    isSourceLit
                      ? '-translate-y-0.5 border-violet-300/90 bg-white/95 shadow-[0_10px_28px_-12px_rgba(124,58,237,0.34)] dark:border-violet-400/50 dark:bg-white/[0.12]'
                      : 'border-slate-200/80 bg-white/75 shadow-[0_6px_18px_-12px_rgba(16,17,22,0.14)] dark:border-white/12 dark:bg-white/[0.06]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate text-[12px] font-medium text-slate-700 dark:text-slate-100">{label}</span>
                </div>
              ))}
            </div>

            <button
              type="button"
              onMouseEnter={() => setActiveStage('core')}
              onMouseLeave={() => setActiveStage(null)}
              onFocus={() => setActiveStage('core')}
              onBlur={() => setActiveStage(null)}
              aria-label="Highlight Meridian orchestration core"
              className={`relative z-10 flex h-24 w-24 flex-col items-center justify-center gap-1.5 rounded-[28px] border backdrop-blur-xl transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/60 xl:h-28 xl:w-28 ${
                activeStage === 'core'
                  ? 'scale-[1.06] border-violet-400/80 bg-white/98 shadow-[0_18px_46px_-14px_rgba(124,58,237,0.48)] dark:border-violet-300/70 dark:bg-violet-500/24'
                  : 'border-violet-200/90 bg-white/88 shadow-[0_14px_38px_-16px_rgba(124,58,237,0.28)] dark:border-violet-400/35 dark:bg-[#19122e]/85'
              }`}
            >
              <Workflow className="h-8 w-8 text-violet-700 dark:text-violet-200" strokeWidth={1.75} aria-hidden="true" />
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-600 dark:text-violet-200">
                Core
              </span>
            </button>

            <div
              onMouseEnter={() => setActiveStage('destinations')}
              onMouseLeave={() => setActiveStage(null)}
              className="relative z-10 flex flex-col gap-3"
            >
              {[
                { label: 'ClickHouse', Icon: Layers },
                { label: 'Parquet', Icon: FileSpreadsheet },
              ].map(({ label, Icon }) => (
                <div
                  key={label}
                  className={`flex items-center gap-2.5 rounded-2xl border px-3 py-3 backdrop-blur-md transition-all duration-200 ${
                    isDestLit
                      ? '-translate-y-0.5 border-violet-300/90 bg-white/95 shadow-[0_10px_28px_-12px_rgba(124,58,237,0.34)] dark:border-violet-400/50 dark:bg-white/[0.12]'
                      : 'border-slate-200/80 bg-white/75 shadow-[0_6px_18px_-12px_rgba(16,17,22,0.14)] dark:border-white/12 dark:bg-white/[0.06]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate text-[12px] font-medium text-slate-700 dark:text-slate-100">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="relative z-10 pb-2 text-center">
          <h2 className="text-[28px] font-light uppercase tracking-[0.28em] text-slate-900/90 xl:text-[34px] dark:text-white/92">
            Data in Motion
          </h2>
          <p className="mt-2.5 text-[14px] font-light tracking-[0.12em] text-slate-400 dark:text-slate-400/85">
            by Meridian
          </p>
        </div>
      </aside>
    </div>
  );
}
