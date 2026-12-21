import { useState } from 'react';
import { X } from 'lucide-react';
import { AppProvider, useApp } from './shared/lib/app-context';
import { AppSidebar } from './widgets/app-sidebar/AppSidebar';
import { AppHeader } from './widgets/app-header/AppHeader';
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

function PlatformShell() {
  const { activeRoute, isLiveMode, t, toasts, dismissToast } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  const renderPage = () => {
    switch (activeRoute) {
      case 'dashboard':
        return <DashboardPage />;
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
      case 'security':
        return <SecurityAuditPage />;
      case 'infrastructure':
        return <InfrastructurePage />;
      case 'runtime':
        return <RuntimeComponentsPage />;
      case 'settings':
        return <SettingsPage />;
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <AppSidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="flex-1 min-w-0 flex flex-col">
        <AppHeader onOpenMobile={() => setMobileOpen(true)} />
        {!isLiveMode && (
          <div className="px-4 lg:px-6 py-2 bg-violet-50/80 dark:bg-violet-950/40 border-b border-violet-200/70 dark:border-violet-900/60 text-xs text-violet-900 dark:text-violet-200">
            {t.previewBanner}
          </div>
        )}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {renderPage()}
        </main>
      </div>

      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 end-4 z-50 flex flex-col gap-2 w-full max-w-sm px-4 sm:px-0"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-xs text-slate-800 dark:text-slate-100 shadow-lg"
            >
              <span>{toast.text}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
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
