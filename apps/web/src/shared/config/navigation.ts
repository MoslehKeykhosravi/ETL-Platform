export type NavGroupId =
  | 'overview'
  | 'integration'
  | 'operations'
  | 'governance'
  | 'administration';

export interface NavItemConfig {
  id: string;
  labelEn: string;
  labelFa: string;
  href: string;
  iconKey:
    | 'layout-dashboard'
    | 'building-2'
    | 'plug'
    | 'database'
    | 'git-merge'
    | 'file-code-2'
    | 'calendar-clock'
    | 'play-circle'
    | 'sparkles'
    | 'activity'
    | 'bell'
    | 'network'
    | 'git-branch'
    | 'users'
    | 'shield-check'
    | 'server'
    | 'settings'
    | 'workflow';
  phase: '1B' | '1D' | '1E' | '1F';
}

export interface NavGroupConfig {
  id: NavGroupId;
  labelEn: string;
  labelFa: string;
  items: NavItemConfig[];
}

export const NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'overview',
    labelEn: 'Overview',
    labelFa: 'نمای کلی',
    items: [
      { id: 'overview', labelEn: 'System Readiness', labelFa: 'آمادگی سیستم', href: '/overview', iconKey: 'server', phase: '1B' },
      { id: 'dashboard', labelEn: 'Dashboard', labelFa: 'داشبورد', href: '/dashboard', iconKey: 'layout-dashboard', phase: '1D' },
    ],
  },
  {
    id: 'integration',
    labelEn: 'Integration',
    labelFa: 'یکپارچه‌سازی',
    items: [
      { id: 'tenants', labelEn: 'Tenants', labelFa: 'مستأجران', href: '/tenants', iconKey: 'building-2', phase: '1D' },
      { id: 'connections', labelEn: 'Connections', labelFa: 'اتصال‌ها', href: '/connections', iconKey: 'plug', phase: '1D' },
      { id: 'catalog', labelEn: 'Data Catalog', labelFa: 'کاتالوگ داده', href: '/catalog', iconKey: 'database', phase: '1D' },
      { id: 'pipelines', labelEn: 'Pipelines', labelFa: 'پایپ‌لاین‌ها', href: '/pipelines', iconKey: 'git-merge', phase: '1D' },
      { id: 'pipeline-designer', labelEn: 'Pipeline Designer', labelFa: 'طراح بصری پایپ‌لاین', href: '/pipelines/designer', iconKey: 'workflow', phase: '1F' },
      { id: 'transformations', labelEn: 'Transformations', labelFa: 'تبدیل‌ها', href: '/transformations', iconKey: 'file-code-2', phase: '1E' },
    ],
  },
  {
    id: 'operations',
    labelEn: 'Operations',
    labelFa: 'عملیات',
    items: [
      { id: 'schedules', labelEn: 'Schedules', labelFa: 'زمان‌بندی‌ها', href: '/schedules', iconKey: 'calendar-clock', phase: '1E' },
      { id: 'executions', labelEn: 'Executions', labelFa: 'اجراها', href: '/executions', iconKey: 'play-circle', phase: '1D' },
      { id: 'quality', labelEn: 'Data Quality', labelFa: 'کیفیت داده', href: '/quality', iconKey: 'sparkles', phase: '1D' },
      { id: 'monitoring', labelEn: 'Monitoring & Logs', labelFa: 'پایش و لاگ‌ها', href: '/monitoring', iconKey: 'activity', phase: '1D' },
      { id: 'notifications', labelEn: 'Alerting & Webhooks', labelFa: 'هشدارها و وب‌هوک', href: '/notifications', iconKey: 'bell', phase: '1E' },
    ],
  },
  {
    id: 'governance',
    labelEn: 'Governance',
    labelFa: 'حاکمیت داده',
    items: [
      { id: 'lineage', labelEn: 'Column Lineage', labelFa: 'ردیابی ستونی', href: '/lineage', iconKey: 'network', phase: '1E' },
      { id: 'contracts', labelEn: 'Data Contracts', labelFa: 'قراردادهای داده', href: '/contracts', iconKey: 'file-code-2', phase: '1E' },
      { id: 'versions', labelEn: 'Versions & Rollback', labelFa: 'نسخه‌ها و بازگشت', href: '/versions', iconKey: 'git-branch', phase: '1D' },
    ],
  },
  {
    id: 'administration',
    labelEn: 'Administration',
    labelFa: 'مدیریت سیستم',
    items: [
      { id: 'iam', labelEn: 'Users & Roles', labelFa: 'کاربران و نقش‌ها', href: '/iam', iconKey: 'users', phase: '1D' },
      { id: 'security', labelEn: 'Security & Audit', labelFa: 'امنیت و ممیزی', href: '/security', iconKey: 'shield-check', phase: '1D' },
      { id: 'infrastructure', labelEn: 'Infrastructure', labelFa: 'زیرساخت', href: '/infrastructure', iconKey: 'server', phase: '1D' },
      { id: 'settings', labelEn: 'Settings', labelFa: 'تنظیمات', href: '/settings', iconKey: 'settings', phase: '1D' },
    ],
  },
];
