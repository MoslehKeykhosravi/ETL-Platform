import { useState } from 'react';
import { Loader2, LogOut, ShieldAlert, X } from 'lucide-react';
import { AppProvider, useApp } from './shared/lib/app-context';
import { RolesPage } from './features/admin/RolesPage';
import { AppSidebar } from './widgets/app-sidebar/AppSidebar';
import { AppHeader } from './widgets/app-header/AppHeader';
import { LoginPage } from './features/auth/LoginPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { TenantsPage } from './features/tenants/TenantsPage';
import { ConnectionsPage } from './features/connections/ConnectionsPage';
import { CatalogPage } from './features/catalog/CatalogPage';
import { PipelinesPage } from './features/pipelines/PipelinesPage';
import { PipelineDesignerPage } from './features/designer/PipelineDesignerPage';
import { TransformationsPage } from './features/transformations/TransformationsPage';
import { SchedulesPage } from './features/schedules/SchedulesPage';
import { ExecutionsPage } from './features/executions/ExecutionsPage';
import { QualityPage } from './features/quality/QualityPage';
import { QuarantinePage } from './features/quality/QuarantinePage';
import { MonitoringPage } from './features/monitoring/MonitoringPage';
import { RuntimeComponentsPage } from './features/runtime/RuntimeComponentsPage';
import {
  ContractsPage,
  LineagePage,
  NotificationsPage,
  VersionControlPage,
} from './features/governance/GovernancePages';
import {
  InfrastructurePage,
  SecurityAuditPage,
  SettingsPage,
  UsersRolesPage,
} from './features/admin/AdminPages';
import { ProfilePage } from './features/profile/ProfilePage';
import { MeridianAiPage } from './features/ai/MeridianAiPage';
import { Button } from './shared/ui/Button';
import { MeridianSymbol, MeridianWordmark } from './shared/ui/MeridianLogo';

function PlatformShell() {
  const {
    activeRoute,
    navigate,
    authReady,
    user,
    profileReady,
    profileError,
    canAccessRoute,
    signOut,
    toasts,
    dismissToast,
  } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas text-ink">
        <div className="flex flex-col items-center gap-3.5">
          <MeridianSymbol variant="auto" framed className="w-12 h-12 shadow-[var(--gradian-shadow-card)]" />
          <MeridianWordmark size="lg" />
          <div className="flex items-center gap-2 text-[length:var(--gradian-fs-table-body)] text-ink-muted">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-ink" strokeWidth={1.75} />
            <span>Initializing workspace...</span>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  if (!profileReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas text-ink">
        <div className="flex flex-col items-center gap-3.5">
          <MeridianSymbol variant="auto" framed className="w-12 h-12 shadow-[var(--gradian-shadow-card)]" />
          <MeridianWordmark size="lg" />
          <div className="flex items-center gap-2 text-[length:var(--gradian-fs-table-body)] text-ink-muted">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-ink" strokeWidth={1.75} />
            <span>Verifying tenant access...</span>
          </div>
        </div>
      </div>
    );
  }

  if (profileError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
            <div>
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Access Denied
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">{profileError}</p>
            </div>
          </div>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={signOut}>
              <LogOut className="w-4 h-4" />
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isRouteAllowed = canAccessRoute(activeRoute);

  const renderPage = () => {
    if (!isRouteAllowed) {
      return (
        <div className="max-w-lg mx-auto mt-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
          <div className="mx-auto w-10 h-10 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Restricted Area
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Your current role does not have permission to open this administration page.
            </p>
          </div>
          <Button variant="primary" onClick={() => navigate('dashboard')}>
            Return to Overview
          </Button>
        </div>
      );
    }

    switch (activeRoute) {
      case 'dashboard':
        return <DashboardPage />;
      case 'meridian_ai':
        return <MeridianAiPage />;
      case 'tenants':
        return <TenantsPage />;
      case 'connections':
        return <ConnectionsPage />;
      case 'catalog':
        return <CatalogPage />;
      case 'pipelines':
        return <PipelinesPage />;
      case 'designer':
        return <PipelineDesignerPage />;
      case 'transformations':
        return <TransformationsPage />;
      case 'schedules':
        return <SchedulesPage />;
      case 'executions':
        return <ExecutionsPage />;
      case 'quality':
        return <QualityPage />;
      case 'quarantine':
        return <QuarantinePage />;
      case 'monitoring':
        return <MonitoringPage />;
      case 'notifications':
        return <NotificationsPage />;
      case 'lineage':
        return <LineagePage />;
      case 'contracts':
        return <ContractsPage />;
      case 'versions':
        return <VersionControlPage />;
      case 'iam':
        return <UsersRolesPage />;
      case 'roles':
        return <RolesPage />;
      case 'security':
        return <SecurityAuditPage />;
      case 'infrastructure':
        return <InfrastructurePage />;
      case 'runtime':
        return <RuntimeComponentsPage />;
      case 'settings':
        return <SettingsPage />;
      case 'profile':
        return <ProfilePage />;
    }
  };

  const isFullHeightRoute = activeRoute === 'designer';

  return (
    <div
      className={`${
        isFullHeightRoute ? 'h-dvh overflow-hidden' : 'min-h-screen'
      } flex bg-canvas text-ink lg:p-3 lg:gap-3.5 overflow-x-clip`}
    >
      <AppSidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className={`flex-1 min-w-0 flex flex-col ${isFullHeightRoute ? 'min-h-0 overflow-hidden' : ''}`}>
        <AppHeader onOpenMobile={() => setMobileOpen(true)} />
        <main
          className={
            isFullHeightRoute
              ? 'flex-1 min-w-0 min-h-0 px-2 pb-2 pt-1 lg:px-1 lg:pb-1 w-full overflow-hidden flex flex-col'
              : 'flex-1 min-w-0 px-4 pb-6 pt-2 lg:px-2 lg:pb-8 max-w-[1440px] w-full mx-auto overflow-x-clip'
          }
        >
          {renderPage()}
        </main>
      </div>

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 end-4 z-[var(--gradian-z-toast)] flex flex-col gap-2 w-full max-w-sm px-4 sm:px-0"
        >
          {toasts.map((toast) => {
            const toneClass =
              toast.tone === 'error'
                ? 'border-rose-200/90 dark:border-rose-900/70'
                : toast.tone === 'warning'
                  ? 'border-amber-200/90 dark:border-amber-900/70'
                  : toast.tone === 'success'
                    ? 'border-emerald-200/90 dark:border-emerald-900/70'
                    : 'border-line';
            const dotClass =
              toast.tone === 'error'
                ? 'bg-rose-500'
                : toast.tone === 'warning'
                  ? 'bg-amber-500'
                  : toast.tone === 'success'
                    ? 'bg-emerald-500'
                    : 'bg-violet-500';
            return (
              <div
                key={toast.id}
                className={`flex items-start justify-between gap-3 rounded-[var(--gradian-radius-popover)] border ${toneClass} bg-surface px-4 py-3 text-xs text-ink shadow-[var(--gradian-shadow-popover)]`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${dotClass}`} aria-hidden="true" />
                  <span className="leading-relaxed">{toast.text}</span>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => dismissToast(toast.id)}
                  className="text-ink-subtle hover:text-ink transition-colors cursor-pointer shrink-0 p-0.5 rounded-md hover:bg-surface-muted"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.8} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <PlatformShell />
    </AppProvider>
  );
}
