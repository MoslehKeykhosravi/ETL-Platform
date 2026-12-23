import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Moon,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
  Workflow,
} from 'lucide-react';
import { useApp } from '../../shared/lib/app-context';
import type { AuthProviderType } from '../../shared/types/platform';
import { ConnectorIcon } from '../../shared/ui/ConnectorIcon';
import { MeridianLogo, MeridianSymbol } from '../../shared/ui/MeridianLogo';

type FlowStageKey = 'sources' | 'orchestrate' | 'destinations';

const STAGE_DETAILS: Record<
  FlowStageKey,
  { title: string; subtitle: string; caption: string }
> = {
  sources: {
    title: 'Connect',
    subtitle: 'SQL Server, PostgreSQL, CSV, APIs & more',
    caption: 'Schema-aware ingestion with incremental watermarks & stored procedures.',
  },
  orchestrate: {
    title: 'Orchestrate',
    subtitle: 'Visual DAGs, transforms & data quality',
    caption: 'Deterministic validation, Polars/Arrow processing, and full lineage.',
  },
  destinations: {
    title: 'Deliver',
    subtitle: 'ClickHouse, Parquet, DuckDB & warehouses',
    caption: 'Reliable, audited loading with quarantine protection and SLA alerts.',
  },
};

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

  const [provider, setProvider] = useState<AuthProviderType>('local');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('Administrator');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeStage, setActiveStage] = useState<FlowStageKey>('orchestrate');

  useEffect(() => {
    if (isSetupMode && !username) {
      setUsername(defaultAdminUsername);
    }
  }, [isSetupMode, defaultAdminUsername, username]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedUsername = username.trim().toLowerCase();
    if (!trimmedUsername) {
      setError('Please enter your username.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(trimmedUsername)) {
      setError('Username can only contain letters, numbers, dots, hyphens, or underscores.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    if (isSetupMode) {
      if (password.length < 8) {
        setError('Administrator password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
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

  const activeStageInfo = STAGE_DETAILS[activeStage];

  return (
    <div className="min-h-screen flex login-canvas-light login-canvas-dark text-slate-900 dark:text-slate-100 lg:p-4 lg:gap-4 transition-colors duration-300">
      {/* Left Sign-In Form Surface */}
      <main className="flex-1 flex flex-col justify-between px-6 py-7 sm:px-12 lg:px-14 xl:px-20">
        <div className="flex items-center justify-between gap-3">
          <MeridianLogo variant="auto" size="md" framedSymbol />

          <div className="flex items-center gap-2">
            {/* Horizontal language switcher */}
            <div
              role="group"
              aria-label="Language"
              className="inline-flex items-center rounded-full border border-slate-200/90 dark:border-white/12 bg-white/80 dark:bg-white/[0.05] p-0.5 text-[11px] font-medium"
            >
              <button
                type="button"
                aria-pressed={locale === 'en'}
                onClick={() => setLocale('en')}
                className={`h-7 px-2.5 rounded-full transition-colors cursor-pointer ${
                  locale === 'en'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                English
              </button>
              <button
                type="button"
                aria-pressed={locale === 'fa'}
                onClick={() => setLocale('fa')}
                className={`h-7 px-2.5 rounded-full transition-colors cursor-pointer ${
                  locale === 'fa'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                فارسی
              </button>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="w-8.5 h-8.5 rounded-full border border-slate-200/90 dark:border-white/12 bg-white/80 dark:bg-white/[0.05] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:border-slate-400 dark:hover:border-violet-400/50 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer"
            >
              {theme === 'light' ? (
                <Moon className="w-4 h-4" strokeWidth={1.7} />
              ) : (
                <Sun className="w-4 h-4" strokeWidth={1.7} />
              )}
            </button>
          </div>
        </div>

        {/* Center Sign-In Form */}
        <div className="w-full max-w-[400px] mx-auto my-auto py-8">
          <div className="mb-7">
            <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-slate-950 dark:text-white leading-tight">
              {isSetupMode
                ? locale === 'fa' ? 'راه‌اندازی مریدین' : 'Initialize Meridian'
                : locale === 'fa' ? 'ورود به مریدین' : 'Sign in to Meridian'}
            </h1>
            <p className="text-[13px] text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              {isSetupMode
                ? locale === 'fa'
                  ? 'رمز عبور مدیر سیستم را برای شروع به کار فضای کاری تنظیم کنید.'
                  : 'Set the administrator password to initialize your enterprise ETL workspace.'
                : locale === 'fa'
                  ? 'داده‌های خود را متصل کنید، جریان‌های کاری را هدایت کنید و بینش‌های قابل اعتماد بسازید.'
                  : 'Connect your data. Orchestrate your workflows. Deliver trusted insights.'}
            </p>
          </div>

          {!isSetupMode && (
            <div
              role="tablist"
              aria-label="Authentication method"
              className="mb-5 inline-grid w-full grid-cols-2 rounded-full bg-slate-100/90 dark:bg-white/6 border border-slate-200/75 dark:border-white/10 p-1 text-xs font-medium"
            >
              <button
                type="button"
                role="tab"
                aria-selected={provider === 'local'}
                onClick={() => {
                  setProvider('local');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-full px-3 py-2 transition-all cursor-pointer ${
                  provider === 'local'
                    ? 'bg-white dark:bg-white/14 text-slate-950 dark:text-white shadow-[0_1px_4px_rgba(15,23,42,0.08)]'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <User className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{locale === 'fa' ? 'حساب محلی' : 'Local Account'}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={provider === 'ldap'}
                onClick={() => {
                  setProvider('ldap');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-full px-3 py-2 transition-all cursor-pointer ${
                  provider === 'ldap'
                    ? 'bg-white dark:bg-white/14 text-slate-950 dark:text-white shadow-[0_1px_4px_rgba(15,23,42,0.08)]'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Server className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>LDAP / AD</span>
              </button>
            </div>
          )}

          {!isSetupMode && provider === 'ldap' && (
            <div className="mb-4 rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              {ldapConfigured
                ? 'Directory connection settings are present, but live Active Directory binding is not enabled in this build yet.'
                : 'LDAP / Active Directory sign-in requires LDAP_URL and LDAP_BASE_DN. Switch to Local Account to sign in.'}
            </div>
          )}

          {isSetupMode && (
            <div className="mb-4 rounded-2xl border border-violet-200/80 dark:border-violet-800/60 bg-violet-50/90 dark:bg-violet-950/35 px-4 py-2.5 text-xs text-violet-900 dark:text-violet-200 leading-relaxed">
              First-run setup is active. Initial setup locks automatically once the administrator password is saved.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 ps-1"
              >
                {provider === 'ldap' && !isSetupMode
                  ? 'Directory Username'
                  : locale === 'fa' ? 'نام کاربری' : 'Username'}
              </label>
              <div className="relative">
                <User
                  className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute start-4 top-1/2 -translate-y-1/2 pointer-events-none"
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
                  placeholder={defaultAdminUsername}
                  disabled={submitting}
                  className="w-full h-11.5 rounded-full border border-slate-200/95 dark:border-white/12 bg-slate-50/75 dark:bg-white/[0.04] ps-11 pe-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/70 focus:ring-2 focus:ring-violet-500/18 transition-all"
                />
              </div>
            </div>

            {isSetupMode && (
              <div className="space-y-1.5">
                <label
                  htmlFor="setup-display-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 ps-1"
                >
                  Display Name
                </label>
                <input
                  id="setup-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Administrator"
                  disabled={submitting}
                  className="w-full h-11.5 rounded-full border border-slate-200/95 dark:border-white/12 bg-slate-50/75 dark:bg-white/[0.04] px-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/70 focus:ring-2 focus:ring-violet-500/18 transition-all"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 ps-1"
              >
                {isSetupMode
                  ? 'Create Password'
                  : locale === 'fa' ? 'رمز عبور' : 'Password'}
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute start-4 top-1/2 -translate-y-1/2 pointer-events-none"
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
                      : locale === 'fa' ? 'رمز عبور خود را وارد کنید' : 'Enter your password'
                  }
                  disabled={submitting}
                  className="w-full h-11.5 rounded-full border border-slate-200/95 dark:border-white/12 bg-slate-50/75 dark:bg-white/[0.04] ps-11 pe-11 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/70 focus:ring-2 focus:ring-violet-500/18 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute end-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" strokeWidth={1.7} />
                  ) : (
                    <Eye className="w-4 h-4" strokeWidth={1.7} />
                  )}
                </button>
              </div>
            </div>

            {isSetupMode && (
              <div className="space-y-1.5">
                <label
                  htmlFor="setup-confirm-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 ps-1"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute start-4 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                  <input
                    id="setup-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    disabled={submitting}
                    className="w-full h-11.5 rounded-full border border-slate-200/95 dark:border-white/12 bg-slate-50/75 dark:bg-white/[0.04] ps-11 pe-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-white/[0.07] focus:border-violet-500/70 focus:ring-2 focus:ring-violet-500/18 transition-all"
                  />
                </div>
              </div>
            )}

            {!isSetupMode && (
              <div className="flex items-center justify-between pt-0.5 px-1">
                <label className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-violet-600 focus:ring-violet-500/30"
                  />
                  <span>{locale === 'fa' ? 'مرا به خاطر بسپار' : 'Keep me signed in'}</span>
                </label>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  {provider === 'ldap' ? 'SSO Ready' : 'TLS Secured'}
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="group w-full h-11.5 rounded-full mt-1 bg-[#0B0D12] text-white hover:bg-[#1E222D] dark:bg-white dark:text-[#0B0D12] dark:hover:bg-slate-200 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all duration-150 shadow-[0_8px_22px_-8px_rgba(11,13,18,0.45)] dark:shadow-[0_8px_22px_-8px_rgba(255,255,255,0.22)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{isSetupMode ? 'Initializing...' : 'Signing in...'}</span>
                </>
              ) : (
                <>
                  <span>
                    {isSetupMode
                      ? 'Set admin password & sign in'
                      : locale === 'fa' ? 'ورود' : 'Sign In'}
                  </span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5 rtl:rotate-180" strokeWidth={1.9} />
                </>
              )}
            </button>
          </form>

          {!isSetupMode && (
            <p className="mt-5 text-center text-xs text-slate-400 dark:text-slate-500">
              {provider === 'ldap'
                ? 'Active Directory passwords are managed by your IT administrator.'
                : 'Need access or a password reset? Contact your administrator.'}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-600">
          <span>Meridian · Data Integration &amp; Orchestration</span>
          <span className="hidden sm:inline">RBAC · Audit · Multi-Tenant</span>
        </div>
      </main>

      {/* Right Interactive Animated Data-Flow Brand Panel */}
      <aside className="hidden lg:flex lg:w-[52%] xl:w-[54%] relative rounded-[28px] overflow-hidden border border-slate-200/80 dark:border-white/[0.08] bg-[#0B0D14] text-white flex-col justify-between p-10 xl:p-12">
        {/* Subtle grid & radial ambient gradients */}
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-[0.22]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, rgba(124,58,237,0.45), transparent 45%), radial-gradient(circle at 82% 76%, rgba(14,165,233,0.35), transparent 48%), linear-gradient(rgba(148,163,184,0.09) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.09) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 100% 100%, 36px 36px, 36px 36px',
          }}
        />

        {/* Top Branding Statement */}
        <div className="relative z-10 max-w-lg space-y-3">
          <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-violet-300/90">
            <MeridianSymbol variant="dark" label="" className="w-5 h-5" />
            <span>Enterprise ETL Architecture</span>
          </div>
          <h2 className="text-2xl xl:text-[32px] font-semibold tracking-tight leading-[1.2] text-white">
            Connect your data. Orchestrate your workflows. Deliver trusted insights.
          </h2>
          <p className="text-xs xl:text-[13.5px] text-slate-300/80 leading-relaxed max-w-md">
            Unify databases, APIs, and stored procedures into observable, fault-tolerant pipelines with built-in quality gates.
          </p>
        </div>

        {/* Interactive Pipeline Flow Visualization */}
        <div className="relative z-10 my-auto py-6">
          <div className="relative grid grid-cols-[1fr_auto_1fr] items-center gap-4 xl:gap-6">
            {/* Animated Flow Connectors SVG Layer */}
            <svg
              aria-hidden="true"
              viewBox="0 0 600 260"
              className="pointer-events-none absolute inset-0 w-full h-full z-0"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="meridianFlowSrc" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.95" />
                </linearGradient>
                <linearGradient id="meridianFlowDst" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#10B981" stopOpacity="0.7" />
                </linearGradient>
              </defs>
              {/* Source -> Orchestrate paths */}
              <path d="M 165 40 C 220 40, 225 130, 265 130" fill="none" stroke="url(#meridianFlowSrc)" strokeWidth="2" strokeDasharray="6 6" className="motion-safe:animate-[dash_14s_linear_infinite]" />
              <path d="M 165 100 C 215 100, 225 130, 265 130" fill="none" stroke="url(#meridianFlowSrc)" strokeWidth="2" strokeDasharray="6 6" className="motion-safe:animate-[dash_12s_linear_infinite]" />
              <path d="M 165 160 C 215 160, 225 130, 265 130" fill="none" stroke="url(#meridianFlowSrc)" strokeWidth="2" strokeDasharray="6 6" className="motion-safe:animate-[dash_16s_linear_infinite]" />
              <path d="M 165 220 C 220 220, 225 130, 265 130" fill="none" stroke="url(#meridianFlowSrc)" strokeWidth="2" strokeDasharray="6 6" className="motion-safe:animate-[dash_13s_linear_infinite]" />
              {/* Orchestrate -> Destination paths */}
              <path d="M 335 130 C 375 130, 385 60, 435 60" fill="none" stroke="url(#meridianFlowDst)" strokeWidth="2" strokeDasharray="6 6" className="motion-safe:animate-[dash_12s_linear_infinite]" />
              <path d="M 335 130 C 375 130, 385 130, 435 130" fill="none" stroke="url(#meridianFlowDst)" strokeWidth="2" strokeDasharray="6 6" className="motion-safe:animate-[dash_14s_linear_infinite]" />
              <path d="M 335 130 C 375 130, 385 200, 435 200" fill="none" stroke="url(#meridianFlowDst)" strokeWidth="2" strokeDasharray="6 6" className="motion-safe:animate-[dash_15s_linear_infinite]" />
            </svg>

            {/* Sources Column */}
            <div
              onMouseEnter={() => setActiveStage('sources')}
              onClick={() => setActiveStage('sources')}
              className={`relative z-10 flex flex-col gap-2.5 transition-opacity duration-200 cursor-pointer ${
                activeStage === 'sources' ? 'opacity-100' : 'opacity-80 hover:opacity-100'
              }`}
            >
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-blue-300/85 ps-1">
                Sources
              </span>
              {[
                { type: 'sqlserver', label: 'SQL Server' },
                { type: 'postgresql', label: 'PostgreSQL' },
                { type: 'rest_api', label: 'REST API' },
                { type: 'csv', label: 'CSV / Files' },
              ].map((src) => (
                <div
                  key={src.type}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border backdrop-blur-sm transition-all duration-200 ${
                    activeStage === 'sources'
                      ? 'bg-white/[0.11] border-blue-400/50 shadow-[0_0_24px_-10px_rgba(59,130,246,0.7)]'
                      : 'bg-white/[0.06] border-white/12'
                  }`}
                >
                  <ConnectorIcon type={src.type} className="w-6 h-6 bg-white/95 border-white/40" />
                  <span className="text-xs font-medium text-white/90 truncate">{src.label}</span>
                </div>
              ))}
            </div>

            {/* Orchestration Core Node */}
            <button
              type="button"
              onMouseEnter={() => setActiveStage('orchestrate')}
              onClick={() => setActiveStage('orchestrate')}
              className={`relative z-10 w-36 xl:w-40 rounded-2xl border p-4 text-center backdrop-blur-md transition-all duration-200 cursor-pointer ${
                activeStage === 'orchestrate'
                  ? 'bg-violet-600/25 border-violet-400/70 shadow-[0_0_40px_-8px_rgba(139,92,246,0.75)] scale-[1.03]'
                  : 'bg-white/[0.07] border-white/15 hover:border-violet-400/50'
              }`}
            >
              <div className="w-11 h-11 rounded-full bg-violet-500/25 border border-violet-400/45 flex items-center justify-center mx-auto mb-2.5">
                <Workflow className="w-5 h-5 text-violet-200" strokeWidth={1.75} />
              </div>
              <p className="text-xs font-semibold text-white">Meridian Core</p>
              <p className="text-[10.5px] text-violet-200/80 mt-0.5">Transform · Validate</p>
              <div className="mt-3 pt-2.5 border-t border-white/12 flex items-center justify-center gap-3 text-[10px] text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-violet-300" />
                  DAG
                </span>
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-300" />
                  DQ
                </span>
              </div>
            </button>

            {/* Destinations Column */}
            <div
              onMouseEnter={() => setActiveStage('destinations')}
              onClick={() => setActiveStage('destinations')}
              className={`relative z-10 flex flex-col gap-3 transition-opacity duration-200 cursor-pointer ${
                activeStage === 'destinations' ? 'opacity-100' : 'opacity-80 hover:opacity-100'
              }`}
            >
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-300/85 ps-1">
                Destinations
              </span>
              {[
                { type: 'clickhouse', label: 'ClickHouse' },
                { type: 'parquet', label: 'Parquet Lake' },
                { type: 'duckdb', label: 'DuckDB' },
              ].map((dst) => (
                <div
                  key={dst.type}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border backdrop-blur-sm transition-all duration-200 ${
                    activeStage === 'destinations'
                      ? 'bg-white/[0.11] border-emerald-400/50 shadow-[0_0_24px_-10px_rgba(16,185,129,0.7)]'
                      : 'bg-white/[0.06] border-white/12'
                  }`}
                >
                  <ConnectorIcon type={dst.type} className="w-6 h-6 bg-white/95 border-white/40" />
                  <span className="text-xs font-medium text-white/90 truncate">{dst.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Interactive Stage Details */}
        <div className="relative z-10 grid grid-cols-3 gap-2.5 border-t border-white/10 pt-5">
          {(['sources', 'orchestrate', 'destinations'] as FlowStageKey[]).map((key) => {
            const info = STAGE_DETAILS[key];
            const selected = activeStage === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveStage(key)}
                className={`text-start rounded-xl px-3 py-2.5 border transition-colors cursor-pointer ${
                  selected
                    ? 'bg-white/[0.09] border-white/22'
                    : 'bg-transparent border-transparent hover:bg-white/[0.04]'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 shrink-0 ${
                      key === 'sources'
                        ? 'text-blue-400'
                        : key === 'orchestrate'
                          ? 'text-violet-400'
                          : 'text-emerald-400'
                    }`}
                  />
                  <span className="text-xs font-semibold text-white">{info.title}</span>
                </div>
                <p className="text-[10.5px] text-slate-300/80 mt-1 leading-snug line-clamp-2">
                  {info.subtitle}
                </p>
              </button>
            );
          })}
        </div>
        <p className="relative z-10 text-[11px] text-slate-400 mt-3">{activeStageInfo.caption}</p>
      </aside>
    </div>
  );
}
