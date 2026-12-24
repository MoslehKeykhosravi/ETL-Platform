import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MinusCircle,
  Play,
  XCircle,
} from 'lucide-react';

interface StatusLabelProps {
  status: string;
}

const STATUS_MAP: Record<
  string,
  { color: string; icon: React.ComponentType<{ className?: string }>; label: string }
> = {
  active: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Active' },
  healthy: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Healthy' },
  connected: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Connected' },
  succeeded: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Succeeded' },
  passed: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Passed' },
  published: { color: 'text-violet-700 dark:text-violet-400', icon: CheckCircle2, label: 'Published' },
  approved: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Approved' },
  compatible: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Compatible' },
  scheduled: { color: 'text-sky-700 dark:text-sky-400', icon: Clock, label: 'Scheduled' },
  running: { color: 'text-sky-700 dark:text-sky-400', icon: Play, label: 'Running' },
  queued: { color: 'text-slate-600 dark:text-slate-400', icon: Clock, label: 'Queued' },
  pending: { color: 'text-slate-600 dark:text-slate-400', icon: Clock, label: 'Pending' },
  draft: { color: 'text-slate-600 dark:text-slate-400', icon: MinusCircle, label: 'Draft' },
  untested: { color: 'text-slate-500 dark:text-slate-400', icon: MinusCircle, label: 'Untested' },
  not_configured: {
    color: 'text-amber-700 dark:text-amber-400',
    icon: AlertTriangle,
    label: 'Not configured',
  },
  warning: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Warning' },
  degraded: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Degraded' },
  open: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Open' },
  failed: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Failed' },
  error: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Error' },
  unreachable: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Unreachable' },
  breaking: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Breaking' },
  blocked: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Blocked' },
  inactive: { color: 'text-slate-500 dark:text-slate-400', icon: MinusCircle, label: 'Inactive' },
  disabled: { color: 'text-slate-500 dark:text-slate-400', icon: MinusCircle, label: 'Disabled' },
  online: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Online' },
  stale: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Stale' },
  offline: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Offline' },
  synced: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Synced' },
  delivered: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Delivered' },
  paused_in_airflow: { color: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Paused in Airflow' },
  missing_in_airflow: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Missing in Airflow' },
  schedule_mismatch: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Schedule mismatch' },
  passing: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Passing' },
  violated: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Violated' },
  drift_detected: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Drift detected' },
  pending_approval: { color: 'text-amber-700 dark:text-amber-400', icon: Clock, label: 'Pending approval' },
  rejected: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Rejected' },
  promoted: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Promoted' },
  critical: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Critical' },
  partially_succeeded: {
    color: 'text-amber-700 dark:text-amber-400',
    icon: AlertTriangle,
    label: 'Partially succeeded',
  },
  cancelled: { color: 'text-slate-500 dark:text-slate-400', icon: MinusCircle, label: 'Cancelled' },
  quarantined: { color: 'text-red-700 dark:text-red-400', icon: AlertTriangle, label: 'Quarantined' },
  investigating: { color: 'text-sky-700 dark:text-sky-400', icon: Clock, label: 'Investigating' },
  corrected: { color: 'text-violet-700 dark:text-violet-400', icon: CheckCircle2, label: 'Corrected' },
  ready_for_reprocessing: {
    color: 'text-sky-700 dark:text-sky-400',
    icon: Play,
    label: 'Ready to reprocess',
  },
  reprocessing: { color: 'text-sky-700 dark:text-sky-400', icon: Play, label: 'Reprocessing' },
  resolved: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Resolved' },
  failed_again: { color: 'text-red-700 dark:text-red-400', icon: XCircle, label: 'Failed again' },
  ignored: { color: 'text-slate-500 dark:text-slate-400', icon: MinusCircle, label: 'Ignored' },
  configured: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Configured' },
  installed: { color: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2, label: 'Installed' },
  not_installed: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Not installed' },
  unavailable: { color: 'text-slate-500 dark:text-slate-400', icon: MinusCircle, label: 'Unavailable' },
  upgrade_available: {
    color: 'text-violet-700 dark:text-violet-400',
    icon: AlertTriangle,
    label: 'Upgrade available',
  },
  attention: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Needs attention' },
  rolled_back: { color: 'text-amber-700 dark:text-amber-400', icon: AlertTriangle, label: 'Rolled back' },
  worker_not_configured: {
    color: 'text-amber-700 dark:text-amber-400',
    icon: AlertTriangle,
    label: 'Worker not configured',
  },
  read: { color: 'text-slate-500 dark:text-slate-400', icon: CheckCircle2, label: 'Read' },
  unread: { color: 'text-violet-700 dark:text-violet-400', icon: Clock, label: 'Unread' },
};

export function StatusLabel({ status }: StatusLabelProps) {
  const key = status.toLowerCase();
  const cfg = STATUS_MAP[key] ?? {
    color: 'text-slate-600 dark:text-slate-400',
    icon: MinusCircle,
    label: status.replace(/_/g, ' '),
  };
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[length:var(--gradian-fs-label)] font-medium whitespace-nowrap ${cfg.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span className="capitalize">{cfg.label}</span>
    </span>
  );
}
