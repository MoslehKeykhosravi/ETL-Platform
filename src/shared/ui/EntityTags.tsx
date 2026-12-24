import {
  AlertTriangle,
  ArrowLeftRight,
  Bug,
  Building2,
  CalendarClock,
  Download,
  GitBranch,
  Info,
  PlugZap,
  ShieldAlert,
  Upload,
  User,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { NotificationCategory } from '../types/platform';
import {
  CONNECTOR_CONTAINER_TONE,
  CONNECTOR_TAG_TEXT_TONE,
  ConnectorIcon,
  normalizeConnectorType,
} from './ConnectorIcon';
import { SEMANTIC_TONES, type SemanticTone } from './semantic-colors';

const TENANT_TONE_CYCLE: SemanticTone[] = ['violet', 'blue', 'teal', 'indigo', 'cyan', 'amber'];
const USER_TONE_CYCLE: SemanticTone[] = ['indigo', 'cyan', 'violet', 'teal', 'blue', 'sky', 'amber'];

export function pickTenantTone(seed?: string | number | null): SemanticTone {
  if (seed === null || seed === undefined || seed === '') return 'violet';
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return TENANT_TONE_CYCLE[Math.abs(Math.floor(seed)) % TENANT_TONE_CYCLE.length]!;
  }
  const str = String(seed);
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return TENANT_TONE_CYCLE[Math.abs(hash) % TENANT_TONE_CYCLE.length]!;
}

export function pickUserTone(seed?: string | number | null): SemanticTone {
  if (seed === null || seed === undefined || seed === '') return 'indigo';
  const str = String(seed).trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 33 + str.charCodeAt(i)) | 0;
  }
  return USER_TONE_CYCLE[Math.abs(hash) % USER_TONE_CYCLE.length]!;
}

/**
 * Compact, colorful tag displaying a tenant icon alongside its name.
 * Used consistently across tables, cards, detail dialogs, and references.
 */
export function TenantTag({
  name,
  tenantId,
  tone,
  className = '',
  maxWidthClass = 'max-w-[180px]',
}: {
  name?: string | null;
  tenantId?: number | null;
  tone?: SemanticTone;
  className?: string;
  maxWidthClass?: string;
}) {
  const displayName = name?.trim() || (tenantId != null ? `Tenant #${tenantId}` : 'Unassigned');
  const resolvedTone = tone ?? pickTenantTone(tenantId ?? displayName);
  const semantic = SEMANTIC_TONES[resolvedTone];

  return (
    <span
      title={displayName}
      className={`inline-flex items-center gap-1.5 h-6 ps-1 pe-2.5 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${semantic.softBadge} ${maxWidthClass} ${className}`}
    >
      <span className={`w-4 h-4 rounded-full inline-flex items-center justify-center shrink-0 bg-surface/80 dark:bg-surface/40 ${semantic.iconColor}`}>
        <Building2 className="w-2.5 h-2.5" strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="truncate">{displayName}</span>
    </span>
  );
}

/**
 * Compact, colorful tag displaying the pipeline icon alongside its name.
 * Matches TenantTag and UserTag visual geometry across tables and cards.
 */
export function PipelineTag({
  name,
  tone = 'violet',
  className = '',
  maxWidthClass = 'max-w-[220px]',
}: {
  name: string;
  tone?: SemanticTone;
  className?: string;
  maxWidthClass?: string;
}) {
  const semantic = SEMANTIC_TONES[tone];

  return (
    <span
      title={name}
      className={`inline-flex items-center gap-1.5 h-6 ps-1 pe-2.5 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${semantic.softBadge} ${maxWidthClass} ${className}`}
    >
      <span className={`w-4 h-4 rounded-full inline-flex items-center justify-center shrink-0 bg-surface/85 dark:bg-surface/40 ${semantic.iconColor}`}>
        <GitBranch className="w-2.5 h-2.5" strokeWidth={2.1} aria-hidden="true" />
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * Compact, colorful user identity tag displaying a user icon alongside the username/actor.
 * Used consistently across Users management, Account Roles, Security Audit, and Actor references.
 */
export function UserTag({
  username,
  tone,
  className = '',
  maxWidthClass = 'max-w-[210px]',
}: {
  username?: string | null;
  tone?: SemanticTone;
  className?: string;
  maxWidthClass?: string;
}) {
  const display = username?.trim() || 'system';
  const resolvedTone = tone ?? pickUserTone(display);
  const semantic = SEMANTIC_TONES[resolvedTone];

  return (
    <span
      title={display}
      className={`inline-flex items-center gap-1.5 h-6 ps-1 pe-2.5 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${semantic.softBadge} ${maxWidthClass} ${className}`}
    >
      <span
        className={`w-4 h-4 rounded-full inline-flex items-center justify-center shrink-0 bg-surface/85 dark:bg-surface/40 ${semantic.iconColor}`}
      >
        <User className="w-2.5 h-2.5" strokeWidth={2.1} aria-hidden="true" />
      </span>
      <span className="truncate font-mono text-[10.5px]">{display}</span>
    </span>
  );
}

const LOG_LEVEL_META: Record<
  string,
  { label: string; className: string; icon: LucideIcon }
> = {
  DEBUG: {
    label: 'DEBUG',
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/30',
    icon: Bug,
  },
  INFO: {
    label: 'INFO',
    className:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
    icon: Info,
  },
  WARNING: {
    label: 'WARNING',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    icon: AlertTriangle,
  },
  ERROR: {
    label: 'ERROR',
    className:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
    icon: XCircle,
  },
  CRITICAL: {
    label: 'CRITICAL',
    className:
      'bg-red-900/10 text-red-800 border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-700/60',
    icon: ShieldAlert,
  },
};

/**
 * Compact colorful tag with meaningful icon for structured log severity levels.
 */
export function LogLevelTag({
  level,
  className = '',
}: {
  level: string;
  className?: string;
}) {
  const normalized = (level || 'INFO').toUpperCase();
  const meta = LOG_LEVEL_META[normalized] ?? {
    label: normalized,
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/30',
    icon: Info,
  };
  const Icon = meta.icon;

  return (
    <span
      className={`inline-flex items-center gap-1 h-5.5 px-2 rounded-full border text-[10.5px] font-semibold font-mono tracking-wide whitespace-nowrap shrink-0 ${meta.className} ${className}`}
    >
      <Icon className="w-3 h-3 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

/**
 * Compact tag-style presentation for a connection combining its engine/source
 * brand icon with the connection name.
 */
export function ConnectionTag({
  type,
  name,
  title,
  colorful = false,
  className = '',
  maxWidthClass = 'max-w-[230px]',
}: {
  type?: string | null;
  name: string;
  title?: string;
  colorful?: boolean;
  className?: string;
  maxWidthClass?: string;
}) {
  const key = normalizeConnectorType(type);
  const surfaceClass = colorful
    ? `${CONNECTOR_CONTAINER_TONE[key]} ${CONNECTOR_TAG_TEXT_TONE[key]} rounded-full h-6 text-[11px]`
    : 'border-line/85 bg-surface-subtle text-ink rounded-xl h-7 text-[12px]';
  const iconClass = colorful ? 'w-4 h-4 rounded-full border-0 bg-surface/80 dark:bg-surface/40' : 'w-5 h-5 rounded-lg';

  return (
    <span
      title={title ?? name}
      className={`inline-flex items-center gap-1.5 ps-1 pe-2.5 border font-medium whitespace-nowrap shrink-0 ${surfaceClass} ${maxWidthClass} ${className}`}
    >
      <ConnectorIcon type={type} className={`${iconClass} shrink-0`} />
      <span className="truncate">{name}</span>
    </span>
  );
}

const ROLE_TAG_META: Record<string, { label: string; tone: SemanticTone; icon: LucideIcon }> = {
  source: { label: 'Source', tone: 'blue', icon: Upload },
  destination: { label: 'Destination', tone: 'green', icon: Download },
  both: { label: 'Source & Dest', tone: 'violet', icon: ArrowLeftRight },
};

/**
 * Colorful compact tag for connection role (`source`, `destination`, `both`).
 */
export function ConnectionRoleTag({
  role,
  className = '',
}: {
  role: 'source' | 'destination' | 'both' | string;
  className?: string;
}) {
  const key = role.toLowerCase();
  const meta = ROLE_TAG_META[key] ?? {
    label: role.replace(/_/g, ' '),
    tone: 'slate' as SemanticTone,
    icon: ArrowLeftRight,
  };
  const Icon = meta.icon;
  const semantic = SEMANTIC_TONES[meta.tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border text-[11px] font-semibold capitalize whitespace-nowrap shrink-0 ${semantic.softBadge} ${className}`}
    >
      <Icon className="w-3 h-3 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

const NOTIFICATION_TYPE_META: Record<
  NotificationCategory,
  { labelEn: string; labelFa: string; tone: SemanticTone; icon: LucideIcon }
> = {
  execution_failure: { labelEn: 'Failure', labelFa: 'خطا', tone: 'red', icon: XCircle },
  pipeline_event: { labelEn: 'Pipeline', labelFa: 'پایپ‌لاین', tone: 'violet', icon: GitBranch },
  connection_issue: { labelEn: 'Connection', labelFa: 'اتصال', tone: 'orange', icon: PlugZap },
  schedule: { labelEn: 'Schedule', labelFa: 'زمان‌بندی', tone: 'cyan', icon: CalendarClock },
  system_alert: { labelEn: 'System', labelFa: 'سیستم', tone: 'amber', icon: ShieldAlert },
};

export function NotificationTypeTag({
  category,
  locale = 'en',
  className = '',
}: {
  category: NotificationCategory;
  locale?: string;
  className?: string;
}) {
  const meta = NOTIFICATION_TYPE_META[category] ?? {
    labelEn: 'Alert',
    labelFa: 'هشدار',
    tone: 'amber' as SemanticTone,
    icon: ShieldAlert,
  };
  const Icon = meta.icon;
  const semantic = SEMANTIC_TONES[meta.tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border text-[11px] font-semibold whitespace-nowrap shrink-0 ${semantic.softBadge} ${className}`}
    >
      <Icon className="w-3 h-3 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span>{locale === 'fa' ? meta.labelFa : meta.labelEn}</span>
    </span>
  );
}

export function getNotificationTypeLabel(category: NotificationCategory, locale = 'en'): string {
  const meta = NOTIFICATION_TYPE_META[category];
  if (!meta) return locale === 'fa' ? 'هشدار' : 'Alert';
  return locale === 'fa' ? meta.labelFa : meta.labelEn;
}
