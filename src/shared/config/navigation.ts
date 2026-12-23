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
  BadgeCheck,
  Users,
  UserCog,
  Workflow,
} from 'lucide-react';
import type { Translations } from './i18n';

export type RouteId = keyof Translations['nav'];

export type NavAccessScope = 'all' | 'tenant_or_platform_admin' | 'platform_admin';

export const ROUTE_PERMISSIONS: Partial<Record<RouteId, string | readonly string[]>> = {
  dashboard: 'dashboard:read',
  meridian_ai: 'ai:use',
  tenants: 'tenant:manage',
  connections: 'connection:read',
  catalog: 'catalog:read',
  pipelines: 'pipeline:read',
  designer: 'pipeline:read',
  transformations: 'pipeline:read',
  schedules: 'schedule:read',
  executions: 'execution:read',
  quality: 'quality:read',
  quarantine: 'quality:read',
  monitoring: ['logs:read', 'audit:read', 'runtime:read'],
  lineage: 'catalog:read',
  contracts: 'quality:read',
  versions: 'pipeline:read',
  iam: 'user:manage',
  roles: 'role:manage',
  security: 'audit:read',
  infrastructure: 'infrastructure:read',
  runtime: 'runtime:read',
  settings: 'settings:manage',
};

export interface NavItem {
  id: RouteId;
  icon: LucideIcon;
  access?: NavAccessScope;
  children?: NavItem[];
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
      {
        id: 'pipelines',
        icon: GitMerge,
        children: [{ id: 'designer', icon: Workflow }],
      },
      { id: 'transformations', icon: FileCode2 },
    ],
  },
  {
    key: 'operations',
    items: [
      { id: 'schedules', icon: CalendarClock },
      { id: 'executions', icon: PlayCircle },
      { id: 'quality', icon: BadgeCheck },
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
      { id: 'iam', icon: Users },
      { id: 'roles', icon: UserCog },
      { id: 'security', icon: ShieldCheck },
      { id: 'infrastructure', icon: Server },
      { id: 'runtime', icon: Cpu },
      { id: 'settings', icon: Settings },
    ],
  },
];

export const ROUTE_ACCESS_MAP: Partial<Record<RouteId, NavAccessScope>> = {};

export function flattenNavItems(items: NavItem[]): NavItem[] {
  return items.flatMap((item) => [item, ...(item.children ? flattenNavItems(item.children) : [])]);
}

export function findNavItem(route: RouteId): NavItem | undefined {
  for (const group of NAV_GROUPS) {
    const match = flattenNavItems(group.items).find((item) => item.id === route);
    if (match) return match;
  }
  return undefined;
}

export function findGroupForRoute(route: RouteId): keyof Translations['groups'] {
  if (route === 'profile') return 'overview';
  for (const group of NAV_GROUPS) {
    if (flattenNavItems(group.items).some((item) => item.id === route)) return group.key;
  }
  return 'overview';
}
