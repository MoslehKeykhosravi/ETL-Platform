import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  Bell,
  BrainCircuit,
  Building2,
  CalendarClock,
  Cpu,
  Database,
  FileCode2,
  GitBranch,
  GitMerge,
  LayoutDashboard,
  Network,
  Plug,
  PlayCircle,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
} from 'lucide-react';
import type { Translations } from './i18n';

export type RouteId = keyof Translations['nav'];

export type NavAccessScope = 'all' | 'tenant_or_platform_admin' | 'platform_admin';

export interface NavItem {
  id: RouteId;
  icon: LucideIcon;
  access?: NavAccessScope;
}

export interface NavGroup {
  key: keyof Translations['groups'];
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'overview',
    items: [
      { id: 'dashboard', icon: LayoutDashboard },
      { id: 'meridian_ai', icon: BrainCircuit },
    ],
  },
  {
    key: 'integration',
    items: [
      { id: 'connections', icon: Plug },
      { id: 'catalog', icon: Database },
      { id: 'designer', icon: Workflow },
      { id: 'transformations', icon: FileCode2 },
    ],
  },
  {
    key: 'operations',
    items: [
      { id: 'schedules', icon: CalendarClock },
      { id: 'executions', icon: PlayCircle },
      { id: 'quality', icon: Sparkles },
      { id: 'quarantine', icon: ShieldAlert },
      { id: 'monitoring', icon: Activity },
      { id: 'notifications', icon: Bell },
    ],
  },
  {
    key: 'governance',
    items: [
      { id: 'lineage', icon: Network },
      { id: 'contracts', icon: FileCode2 },
      { id: 'versions', icon: GitBranch },
    ],
  },
  {
    key: 'administration',
    items: [
      { id: 'tenants', icon: Building2, access: 'platform_admin' },
      { id: 'iam', icon: Users, access: 'tenant_or_platform_admin' },
      { id: 'security', icon: ShieldCheck, access: 'platform_admin' },
      { id: 'infrastructure', icon: Server, access: 'platform_admin' },
      { id: 'runtime', icon: Cpu, access: 'platform_admin' },
      { id: 'settings', icon: Settings, access: 'platform_admin' },
    ],
  },
];

export const ROUTE_ACCESS_MAP: Partial<Record<RouteId, NavAccessScope>> = {
  tenants: 'platform_admin',
  iam: 'tenant_or_platform_admin',
  security: 'platform_admin',
  infrastructure: 'platform_admin',
  runtime: 'platform_admin',
  settings: 'platform_admin',
};

export function findGroupForRoute(route: RouteId): keyof Translations['groups'] {
  if (route === 'pipelines') return 'integration';
  if (route === 'profile') return 'overview';
  for (const group of NAV_GROUPS) {
    if (group.items.some((item) => item.id === route)) return group.key;
  }
  return 'overview';
}
