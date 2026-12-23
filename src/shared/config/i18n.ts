import type { Locale } from '../types/platform';

export interface Translations {
  brand: string;
  previewBanner: string;
  signIn: string;
  signOut: string;
  liveMode: string;
  previewMode: string;
  searchPlaceholder: string;
  groups: {
    overview: string;
    integration: string;
    operations: string;
    governance: string;
    administration: string;
  };
  nav: {
    dashboard: string;
    meridian_ai: string;
    tenants: string;
    connections: string;
    catalog: string;
    pipelines: string;
    designer: string;
    transformations: string;
    schedules: string;
    executions: string;
    quality: string;
    quarantine: string;
    monitoring: string;
    notifications: string;
    lineage: string;
    contracts: string;
    versions: string;
    iam: string;
    roles: string;
    security: string;
    infrastructure: string;
    runtime: string;
    settings: string;
    profile: string;
  };
  userMenu: {
    myProfile: string;
    myProfileHint: string;
    accountSettings: string;
    accountSettingsHint: string;
    language: string;
    theme: string;
    lightMode: string;
    darkMode: string;
    signOut: string;
    signOutHint: string;
    tenant: string;
    allTenants: string;
  };
  common: {
    create: string;
    cancel: string;
    save: string;
    delete: string;
    close: string;
    actions: string;
    status: string;
    name: string;
    code: string;
    tenant: string;
    environment: string;
    owner: string;
    noResults: string;
    loading: string;
    testConnection: string;
    publish: string;
    runNow: string;
    filterAll: string;
  };
  dashboard: {
    title: string;
    subtitle: string;
    kpiTenants: string;
    kpiConnections: string;
    kpiPipelines: string;
    kpiExecutions: string;
    kpiExtracted: string;
    kpiLoaded: string;
    kpiRejected: string;
    kpiDuration: string;
    trendsTitle: string;
    throughputTitle: string;
    infraTitle: string;
    recentExecutions: string;
    schemaDrift: string;
    recentAudit: string;
  };
  phase3: {
    templates: string;
    backfill: string;
    compareVersions: string;
    restoreVersion: string;
    changesOnly: string;
    allFields: string;
  };
}

const en: Translations = {
  brand: 'Meridian',
  previewBanner: 'Sample preview data. Sign in with Google to manage live PostgreSQL records.',
  signIn: 'Sign in with Google',
  signOut: 'Sign out',
  liveMode: 'Live PostgreSQL',
  previewMode: 'Preview Mode',
  searchPlaceholder: 'Search pipelines, tenants, connections...',
  groups: {
    overview: 'Overview',
    integration: 'Data Integration',
    operations: 'Operations',
    governance: 'Governance',
    administration: 'Administration',
  },
  nav: {
    dashboard: 'Overview',
    meridian_ai: 'Meridian AI',
    tenants: 'Tenants',
    connections: 'Connections',
    catalog: 'Data Sources & Catalog',
    pipelines: 'Pipelines',
    designer: 'Pipeline Designer',
    transformations: 'Transformations',
    schedules: 'Schedules',
    executions: 'Executions',
    quality: 'Data Quality',
    quarantine: 'Quarantined Records',
    monitoring: 'Monitoring & Logs',
    notifications: 'Notifications',
    lineage: 'Data Lineage',
    contracts: 'Data Contracts',
    versions: 'Version Control',
    iam: 'Users',
    roles: 'Roles',
    security: 'Security & Audit',
    infrastructure: 'Infrastructure',
    runtime: 'Runtime & Components',
    settings: 'Settings',
    profile: 'My Profile',
  },
  userMenu: {
    myProfile: 'My Profile',
    myProfileHint: 'View your account details',
    accountSettings: 'Account Settings',
    accountSettingsHint: 'Workspace defaults & policies',
    language: 'Language',
    theme: 'Theme',
    lightMode: 'Light',
    darkMode: 'Dark',
    signOut: 'Sign Out',
    signOutHint: 'Sign out of your account',
    tenant: 'Tenant',
    allTenants: 'All Tenants',
  },
  common: {
    create: 'Create',
    cancel: 'Cancel',
    save: 'Save Changes',
    delete: 'Delete',
    close: 'Close',
    actions: 'Actions',
    status: 'Status',
    name: 'Name',
    code: 'Code',
    tenant: 'Tenant',
    environment: 'Environment',
    owner: 'Owner',
    noResults: 'No matching records found.',
    loading: 'Loading...',
    testConnection: 'Test Connection',
    publish: 'Publish Version',
    runNow: 'Queue Execution',
    filterAll: 'All',
  },
  dashboard: {
    title: 'Enterprise Operations Overview',
    subtitle: 'Centralized control plane for multi-tenant ETL pipelines, metadata discovery, and operational observability.',
    kpiTenants: 'Tenants',
    kpiConnections: 'Connections',
    kpiPipelines: 'Pipelines',
    kpiExecutions: 'Executions',
    kpiExtracted: 'Records Extracted',
    kpiLoaded: 'Records Loaded',
    kpiRejected: 'Records Rejected',
    kpiDuration: 'Avg Duration',
    trendsTitle: 'Pipeline Execution Outcomes',
    throughputTitle: 'Data Volume Throughput (Rows)',
    infraTitle: 'Control & Data Plane Status',
    recentExecutions: 'Recent Executions',
    schemaDrift: 'Recent Schema Changes',
    recentAudit: 'Audit Activity',
  },
  phase3: {
    templates: 'Templates',
    backfill: 'Backfill',
    compareVersions: 'Compare Versions',
    restoreVersion: 'Restore as New Version',
    changesOnly: 'Changes only',
    allFields: 'All fields',
  },
};

const fa: Translations = {
  brand: 'مریدین',
  previewBanner: 'داده‌های نمونه نمایشی. برای مدیریت رکوردهای واقعی PostgreSQL با گوگل وارد شوید.',
  signIn: 'ورود با گوگل',
  signOut: 'خروج',
  liveMode: 'اتصال زنده PostgreSQL',
  previewMode: 'حالت پیش‌نمایش',
  searchPlaceholder: 'جستجو در پایپ‌لاین‌ها، مستاجران، اتصالات...',
  groups: {
    overview: 'نمای کلی',
    integration: 'یکپارچه‌سازی داده',
    operations: 'عملیات',
    governance: 'حاکمیت داده',
    administration: 'مدیریت سیستم',
  },
  nav: {
    dashboard: 'نمای کلی',
    meridian_ai: 'هوش مصنوعی مریدین',
    tenants: 'مستاجران',
    connections: 'اتصالات',
    catalog: 'منابع و کاتالوگ داده',
    pipelines: 'پایپ‌لاین‌ها',
    designer: 'طراح پایپ‌لاین',
    transformations: 'تبدیل‌های داده',
    schedules: 'زمان‌بندی‌ها',
    executions: 'اجراها',
    quality: 'کیفیت داده',
    quarantine: 'رکوردهای قرنطینه',
    monitoring: 'پایش و لاگ‌ها',
    notifications: 'اعلان‌ها',
    lineage: 'نسب داده',
    contracts: 'قراردادهای داده',
    versions: 'کنترل نسخه',
    iam: 'کاربران',
    roles: 'نقش‌ها',
    security: 'امنیت و ممیزی',
    infrastructure: 'زیرساخت',
    runtime: 'موتورها و کامپوننت‌ها',
    settings: 'تنظیمات',
    profile: 'پروفایل من',
  },
  userMenu: {
    myProfile: 'پروفایل من',
    myProfileHint: 'مشاهده اطلاعات حساب کاربری',
    accountSettings: 'تنظیمات حساب',
    accountSettingsHint: 'پیش‌فرض‌ها و سیاست‌های سیستم',
    language: 'زبان',
    theme: 'پوسته',
    lightMode: 'روشن',
    darkMode: 'تاریک',
    signOut: 'خروج',
    signOutHint: 'خروج از حساب کاربری',
    tenant: 'مستاجر',
    allTenants: 'همه مستاجران',
  },
  common: {
    create: 'ایجاد',
    cancel: 'انصراف',
    save: 'ذخیره تغییرات',
    delete: 'حذف',
    close: 'بستن',
    actions: 'عملیات',
    status: 'وضعیت',
    name: 'نام',
    code: 'کد',
    tenant: 'مستاجر',
    environment: 'محیط',
    owner: 'مالک',
    noResults: 'رکوردی با این فیلتر یافت نشد.',
    loading: 'در حال بارگذاری...',
    testConnection: 'تست اتصال',
    publish: 'انتشار نسخه',
    runNow: 'ثبت درخواست اجرا',
    filterAll: 'همه',
  },
  dashboard: {
    title: 'نمای کلی عملیات سازمانی',
    subtitle: 'صفحه کنترل متمرکز برای پایپ‌لاین‌های چندمستاجری ETL، کشف متادیتا و پایش عملیاتی.',
    kpiTenants: 'مستاجران',
    kpiConnections: 'اتصالات',
    kpiPipelines: 'پایپ‌لاین‌ها',
    kpiExecutions: 'اجراها',
    kpiExtracted: 'رکوردهای استخراج‌شده',
    kpiLoaded: 'رکوردهای بارگذاری‌شده',
    kpiRejected: 'رکوردهای ردشده',
    kpiDuration: 'میانگین زمان',
    trendsTitle: 'روند نتایج اجرای پایپ‌لاین‌ها',
    throughputTitle: 'حجم تبادل داده (رکورد)',
    infraTitle: 'وضعیت لایه کنترل و پردازش',
    recentExecutions: 'اجراهای اخیر',
    schemaDrift: 'تغییرات اخیر اسکیما',
    recentAudit: 'فعالیت‌های ممیزی',
  },
  phase3: {
    templates: 'الگوها',
    backfill: 'بارگذاری تاریخی',
    compareVersions: 'مقایسه نسخه‌ها',
    restoreVersion: 'بازیابی به‌عنوان نسخه جدید',
    changesOnly: 'فقط تغییرات',
    allFields: 'همه فیلدها',
  },
};

export const dictionaries: Record<Locale, Translations> = { en, fa };
export const getDirection = (locale: Locale): 'ltr' | 'rtl' => (locale === 'fa' ? 'rtl' : 'ltr');
