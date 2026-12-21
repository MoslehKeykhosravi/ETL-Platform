import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  Bell,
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

export interface NavItem {
  id: RouteId;
  icon: LucideIcon;
}

export interface NavGroup {
  key: keyof Translations['groups'];
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'overview',
    items: [{ id: 'dashboard', icon: LayoutDashboard }],
  },
  {
    key: 'integration',
    items: [
      { id: 'tenants', icon: Building2 },
      { id: 'connections', icon: Plug },
      { id: 'catalog', icon: Database },
      { id: 'pipelines', icon: GitMerge },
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
      { id: 'iam', icon: Users },
      { id: 'security', icon: ShieldCheck },
      { id: 'infrastructure', icon: Server },
      { id: 'runtime', icon: Cpu },
      { id: 'settings', icon: Settings },
    ],
  },
];

export function findGroupForRoute(route: RouteId): keyof Translations['groups'] {
  for (const group of NAV_GROUPS) {
    if (group.items.some((item) => item.id === route)) return group.key;
  }
  return 'overview';
}
