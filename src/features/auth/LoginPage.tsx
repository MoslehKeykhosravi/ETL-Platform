import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Languages,
  Loader2,
  Lock,
  Moon,
  Sun,
  User,
} from 'lucide-react';
import { useApp } from '../../shared/lib/app-context';
import type { AuthProviderType, Locale } from '../../shared/types/platform';
import { ConnectorIcon } from '../../shared/ui/ConnectorIcon';
import { MeridianLogo, MeridianSymbol } from '../../shared/ui/MeridianLogo';

type FlowStageKey = 'sources' | 'core' | 'destinations';

const LANGUAGE_OPTIONS: ReadonlyArray<{ code: Locale; label: string; native: string }> = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'fa', label: 'Persian', native: 'فارسی' },
];

const SOURCE_NODES = [
  { type: 'sqlserver', label: 'SQL Server', pathId: 'flow-src-0' },
  { type: 'postgresql', label: 'PostgreSQL', pathId: 'flow-src-1' },
  { type: 'rest_api', label: 'REST API', pathId: 'flow-src-2' },
  { type: 'csv', label: 'CSV', pathId: 'flow-src-3' },
] as const;

const DESTINATION_NODES = [
  { type: 'clickhouse', label: 'ClickHouse', pathId: 'flow-dst-0' },
  { type: 'parquet', label: 'Parquet', pathId: 'flow-dst-1' },
  { type: 'duckdb', label: 'DuckDB', pathId: 'flow-dst-2' },
] as const;

const FLOW_PATHS = [
  { id: 'flow-src-0', d: 'M 150 38 C 212 38, 218 122, 268 122', stage: 'sources' as const, dur: '3.2s', delay: '0s' },
  { id: 'flow-src-1', d: 'M 150 94 C 206 94, 218 122, 268 122', stage: 'sources' as const, dur: '2.8s', delay: '0.7s' },
  { id: 'flow-src-2', d: 'M 150 150 C 206 150, 218 122, 268 122', stage: 'sources' as const, dur: '3.4s', delay: '1.3s' },
  { id: 'flow-src-3', d: 'M 150 206 C 212 206, 218 122, 268 122', stage: 'sources' as const, dur: '3.0s', delay: '0.4s' },
  { id: 'flow-dst-0', d: 'M 332 122 C 382 122, 392 56, 450 56', stage: 'destinations' as const, dur: '3.1s', delay: '0.3s' },
  { id: 'flow-dst-1', d: 'M 332 122 L 450 122', stage: 'destinations' as const, dur: '2.7s', delay: '1.0s' },
  { id: 'flow-dst-2', d: 'M 332 122 C 382 122, 392 188, 450 188', stage: 'destinations' as const, dur: '3.3s', delay: '1.6s' },
] as const;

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
  const ldapConfigured = Boolean(authStatus?.ldapConfigured);
  const isFa = locale === 'fa';

  const [provider, setProvider] = useState<AuthProviderType>('local');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('Administrator');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [langOpen, setLangOpen] = useState(false);
  const [activeStage, setActiveStage] = useState<FlowStageKey | null>(null);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const currentLang = LANGUAGE_OPTIONS.find((l) => l.code === locale) ?? LANGUAGE_OPTIONS[0];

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

  useEffect(() => {
    if (!langOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(event.target as Node)) {
        setLangOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLangOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [langOpen]);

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
    if (!/^[a-zA-Z0-9._@+-]+$/.test(trimmedUsername)) {
      setError(
        isFa
          ? 'نام کاربری تنها می‌تواند شامل حروف، اعداد، نقطه، خط تیره یا زیرخط باشد.'
          : 'Enter a valid email or username.',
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
      await signInWithPassword(trimmedUsername, password, rememberMe, provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const isSourceLit = activeStage === 'sources' || activeStage === 'core';
  const isDestLit = activeStage === 'destinations' || activeStage === 'core';

  return (
    <div className="min-h-screen w-full flex flex-col lg:flex-row login-canvas-light login-canvas-dark text-slate-900 dark:text-slate-100 lg:p-4 lg:gap-4 transition-colors duration-300">
      {/* Left Authentication Surface */}
      <main className="relative flex-1 flex flex-col justify-between px-6 py-7 sm:px-12 lg:px-14 xl:px-20 lg:w-[50%]">
        {/* Top-left Brand Logo (faithful minimal placement) */}
        <header className="flex items-center justify-between">
          <MeridianLogo variant="auto" size="md" framedSymbol />
        </header>

        {/* Centered Minimal Form */}
        <div className="w-full max-w-[400px] mx-auto my-auto py-10 lg:py-6">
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

          {!isSetupMode && provider === 'ldap' && (
            <div className="mb-5 rounded-2xl border border-amber-200/80 dark:border-amber-800/55 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              {ldapConfigured
                ? 'Directory settings detected. Live Active Directory binding is not enabled in this build.'
                : 'LDAP / Active Directory sign-in requires LDAP_URL and LDAP_BASE_DN.'}
            </div>
          )}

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
                {provider === 'ldap' && !isSetupMode
                  ? isFa
                    ? 'نام کاربری دایرکتوری'
                    : 'Directory Username'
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

              {/* Language Selector Pill Dropdown */}
              <div ref={langMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setLangOpen((prev) => !prev)}
                  aria-haspopup="listbox"
                  aria-expanded={langOpen}
                  aria-label="Select language"
                  className="h-11 min-w-[138px] px-4 rounded-full border border-slate-200/90 dark:border-white/14 bg-white/95 dark:bg-white/[0.05] inline-flex items-center justify-between gap-2.5 text-[13px] font-medium text-slate-700 dark:text-slate-200 shadow-[0_2px_10px_-4px_rgba(16,17,22,0.12)] dark:shadow-[0_4px_14px_-4px_rgba(0,0,0,0.55)] hover:border-violet-300 dark:hover:border-violet-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/45 transition-all duration-200 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Languages className="w-4 h-4 text-slate-500 dark:text-slate-400" strokeWidth={1.7} aria-hidden="true" />
                    <span>{currentLang.native}</span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 dark:text-slate-500 transition-transform duration-200 ${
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
                    className="meridian-popover-enter absolute end-0 bottom-[calc(100%+8px)] z-30 w-40 rounded-2xl border border-slate-200/90 dark:border-white/12 bg-white/98 dark:bg-[#13111c]/98 p-1.5 backdrop-blur-md shadow-[0_16px_40px_-14px_rgba(16,17,22,0.22)] dark:shadow-[0_20px_48px_-14px_rgba(0,0,0,0.75)]"
                  >
                    {LANGUAGE_OPTIONS.map((opt) => {
                      const active = opt.code === locale;
                      return (
                        <button
                          key={opt.code}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            setLocale(opt.code);
                            setLangOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer ${
                            active
                              ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/18 dark:text-violet-200 font-medium'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          <span>{opt.native}</span>
                          {active && <Check className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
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

            {/* Discreet Utility Footer (preserves Remember Me & LDAP switching cleanly) */}
            {!isSetupMode && (
              <div className="flex items-center justify-between pt-1.5 px-1.5 text-xs text-slate-500 dark:text-slate-400">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none hover:text-slate-700 dark:hover:text-slate-200 transition-colors">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-700 text-violet-600 focus:ring-violet-500/30"
                  />
                  <span>{isFa ? 'مرا به خاطر بسپار' : 'Keep me signed in'}</span>
                </label>

                <button
                  type="button"
                  onClick={() => {
                    setProvider((prev) => (prev === 'local' ? 'ldap' : 'local'));
                    setError(null);
                  }}
                  className="font-medium text-slate-500 dark:text-slate-400 hover:text-violet-700 dark:hover:text-violet-300 transition-colors cursor-pointer"
                >
                  {provider === 'local'
                    ? isFa
                      ? 'ورود با LDAP / AD'
                      : 'LDAP / AD'
                    : isFa
                      ? 'حساب محلی'
                      : 'Local Account'}
                </button>
              </div>
            )}
          </form>

          <p className="mt-7 text-center text-[11.5px] text-slate-400 dark:text-slate-500 tracking-wide">
            Meridian ETL
          </p>
        </div>

        {/* Quiet bottom balance spacer */}
        <div aria-hidden="true" className="hidden lg:block h-4" />
      </main>

      {/* Right Sculptural Arcs + Interactive ETL Pipeline Panel */}
      <aside
        aria-label="Meridian data pipeline visualization"
        onPointerMove={handlePanelPointerMove}
        onPointerLeave={handlePanelPointerLeave}
        className="hidden lg:flex lg:w-[50%] xl:w-[51%] relative rounded-[28px] overflow-hidden login-arcs-panel border border-violet-200/60 dark:border-white/[0.09] flex-col items-center justify-between p-10 xl:p-14 select-none"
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

        {/* Top subtle spacer for vertical balance */}
        <div aria-hidden="true" className="h-4" />

        {/* Interactive Minimal ETL Pipeline Constellation */}
        <div className="relative z-10 w-full max-w-[560px] my-auto">
          <div className="relative grid grid-cols-[1fr_auto_1fr] items-center gap-4 xl:gap-6">
            {/* Animated Flow Splines + Traveling Data Particles */}
            <svg
              aria-hidden="true"
              viewBox="0 0 600 244"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 w-full h-full z-0"
            >
              <defs>
                <linearGradient id="mFlowSrcLight" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#94A3B8" stopOpacity="0.38" />
                  <stop offset="100%" stopColor="#7C3AED" stopOpacity="0.82" />
                </linearGradient>
                <linearGradient id="mFlowDstLight" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.82" />
                  <stop offset="100%" stopColor="#6366F1" stopOpacity="0.46" />
                </linearGradient>
                <linearGradient id="mFlowActive" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#A78BFA" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#7C3AED" stopOpacity="1" />
                </linearGradient>
              </defs>

              {FLOW_PATHS.map((fp) => {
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
                      strokeWidth={isLit ? 2.1 : 1.35}
                      strokeDasharray="4 6"
                      className="transition-all duration-300 motion-safe:animate-[dash_18s_linear_infinite]"
                      opacity={activeStage && !isLit ? 0.35 : 0.9}
                    />
                    {!prefersReducedMotion && (
                      <circle
                        r={isLit ? 3.2 : 2.3}
                        fill={theme === 'dark' ? '#C4B5FD' : '#7C3AED'}
                        opacity={activeStage && !isLit ? 0.25 : 0.85}
                      >
                        <animateMotion
                          dur={fp.dur}
                          begin={fp.delay}
                          repeatCount="indefinite"
                          path={fp.d}
                        />
                      </circle>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* Sources Column */}
            <div
              onMouseEnter={() => setActiveStage('sources')}
              onMouseLeave={() => setActiveStage(null)}
              onFocus={() => setActiveStage('sources')}
              className="relative z-10 flex flex-col gap-2.5"
            >
              {SOURCE_NODES.map((src) => (
                <div
                  key={src.type}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-2xl border backdrop-blur-md transition-all duration-200 ${
                    isSourceLit
                      ? 'bg-white/95 border-violet-300/90 shadow-[0_10px_28px_-12px_rgba(124,58,237,0.34)] dark:bg-white/[0.12] dark:border-violet-400/50 -translate-y-0.5'
                      : 'bg-white/75 border-slate-200/80 shadow-[0_6px_18px_-12px_rgba(16,17,22,0.14)] dark:bg-white/[0.06] dark:border-white/12'
                  }`}
                >
                  <ConnectorIcon
                    type={src.type}
                    className="w-6 h-6 shrink-0 bg-white border-slate-200/70 dark:bg-white/95 dark:border-white/30"
                  />
                  <span className="text-[12px] font-medium text-slate-700 dark:text-slate-100 truncate">
                    {src.label}
                  </span>
                </div>
              ))}
            </div>

            {/* Center Meridian Orchestration Core */}
            <button
              type="button"
              onMouseEnter={() => setActiveStage('core')}
              onMouseLeave={() => setActiveStage(null)}
              onFocus={() => setActiveStage('core')}
              onBlur={() => setActiveStage(null)}
              aria-label="Highlight Meridian orchestration core"
              className={`relative z-10 w-24 h-24 xl:w-28 xl:h-28 rounded-[28px] border flex flex-col items-center justify-center gap-1.5 backdrop-blur-xl transition-all duration-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/60 ${
                activeStage === 'core'
                  ? 'bg-white/98 border-violet-400/80 shadow-[0_18px_46px_-14px_rgba(124,58,237,0.48)] scale-[1.06] dark:bg-violet-500/24 dark:border-violet-300/70'
                  : 'bg-white/88 border-violet-200/90 shadow-[0_14px_38px_-16px_rgba(124,58,237,0.28)] dark:bg-[#19122e]/85 dark:border-violet-400/35'
              }`}
            >
              <MeridianSymbol variant="auto" className="w-9 h-9 xl:w-10 xl:h-10" label="" />
              <span className="text-[10.5px] font-semibold tracking-[0.06em] uppercase text-slate-600 dark:text-violet-200">
                Core
              </span>
            </button>

            {/* Destinations Column */}
            <div
              onMouseEnter={() => setActiveStage('destinations')}
              onMouseLeave={() => setActiveStage(null)}
              onFocus={() => setActiveStage('destinations')}
              className="relative z-10 flex flex-col gap-3"
            >
              {DESTINATION_NODES.map((dst) => (
                <div
                  key={dst.type}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-2xl border backdrop-blur-md transition-all duration-200 ${
                    isDestLit
                      ? 'bg-white/95 border-violet-300/90 shadow-[0_10px_28px_-12px_rgba(124,58,237,0.34)] dark:bg-white/[0.12] dark:border-violet-400/50 -translate-y-0.5'
                      : 'bg-white/75 border-slate-200/80 shadow-[0_6px_18px_-12px_rgba(16,17,22,0.14)] dark:bg-white/[0.06] dark:border-white/12'
                  }`}
                >
                  <ConnectorIcon
                    type={dst.type}
                    className="w-6 h-6 shrink-0 bg-white border-slate-200/70 dark:bg-white/95 dark:border-white/30"
                  />
                  <span className="text-[12px] font-medium text-slate-700 dark:text-slate-100 truncate">
                    {dst.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Airy Editorial Brand Signature (echoes reference display lockup) */}
        <div className="relative z-10 text-center pb-2">
          <h2 className="text-[28px] xl:text-[34px] font-light tracking-[0.28em] uppercase text-slate-900/90 dark:text-white/92">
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
