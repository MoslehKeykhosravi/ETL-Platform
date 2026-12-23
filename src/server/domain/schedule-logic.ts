import { PLATFORM_TIMEZONE } from '../../shared/config/platform-defaults.ts';

export type ScheduleMode =
  | 'manual'
  | 'one_time'
  | 'interval'
  | 'cron'
  | 'daily'
  | 'weekly'
  | 'monthly';

export interface ScheduleConfigInput {
  mode: ScheduleMode;
  enabled: boolean;
  timezone: string;
  cronExpression?: string | null;
  intervalMinutes?: number | null;
  runAtTime?: string | null; // HH:MM
  dayOfWeek?: number | null; // 0-6
  dayOfMonth?: number | null; // 1-28
  oneTimeAt?: string | null; // ISO string
  startDate?: string | null;
  endDate?: string | null;
  retryCount: number;
  retryDelaySeconds: number;
  maxConcurrentRuns: number;
  timeoutSeconds: number;
  catchup: boolean;
  backfillEnabled: boolean;
}

export function compileScheduleToCron(cfg: ScheduleConfigInput): string | null {
  if (cfg.mode === 'manual' || cfg.mode === 'one_time') return null;
  if (cfg.mode === 'cron') {
    return cfg.cronExpression?.trim() || null;
  }
  if (cfg.mode === 'interval') {
    const mins = Math.max(1, Math.min(1440, cfg.intervalMinutes ?? 60));
    if (mins < 60) return `*/${mins} * * * *`;
    const hours = Math.max(1, Math.floor(mins / 60));
    return `0 */${hours} * * *`;
  }
  const [hStr, mStr] = (cfg.runAtTime ?? '02:00').split(':');
  const h = Math.max(0, Math.min(23, Number.parseInt(hStr ?? '2', 10) || 0));
  const m = Math.max(0, Math.min(59, Number.parseInt(mStr ?? '0', 10) || 0));

  if (cfg.mode === 'daily') return `${m} ${h} * * *`;
  if (cfg.mode === 'weekly') {
    const dow = Math.max(0, Math.min(6, cfg.dayOfWeek ?? 1));
    return `${m} ${h} * * ${dow}`;
  }
  if (cfg.mode === 'monthly') {
    const dom = Math.max(1, Math.min(28, cfg.dayOfMonth ?? 1));
    return `${m} ${h} ${dom} * *`;
  }
  return null;
}

export function validateScheduleConfig(cfg: ScheduleConfigInput): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (cfg.mode === 'cron') {
    const expr = cfg.cronExpression?.trim() ?? '';
    const parts = expr.split(/\s+/);
    if (parts.length !== 5) {
      errors.push('Cron expression must contain exactly 5 space-separated fields.');
    }
  }
  if (cfg.mode === 'interval' && (!cfg.intervalMinutes || cfg.intervalMinutes < 1)) {
    errors.push('Interval schedule requires intervalMinutes >= 1.');
  }
  if (cfg.mode === 'one_time' && !cfg.oneTimeAt) {
    errors.push('One-time schedule requires an execution timestamp.');
  }
  if (cfg.startDate && cfg.endDate && cfg.endDate < cfg.startDate) {
    errors.push('End date cannot be earlier than start date.');
  }
  if (cfg.maxConcurrentRuns < 1 || cfg.maxConcurrentRuns > 50) {
    errors.push('Max concurrent runs must be between 1 and 50.');
  }
  if (cfg.timeoutSeconds < 10) {
    errors.push('Timeout must be at least 10 seconds.');
  }
  return { valid: errors.length === 0, errors };
}

export function describeSchedule(cfg: ScheduleConfigInput): string {
  if (!cfg.enabled) return 'Paused';
  switch (cfg.mode) {
    case 'manual':
      return 'Manual execution only';
    case 'one_time':
      return cfg.oneTimeAt ? `One-time at ${cfg.oneTimeAt}` : 'One-time (unscheduled)';
    case 'interval':
      return `Every ${cfg.intervalMinutes ?? 60} min (${cfg.timezone})`;
    case 'daily':
      return `Daily at ${cfg.runAtTime ?? '02:00'} ${cfg.timezone}`;
    case 'weekly': {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return `Weekly on ${days[cfg.dayOfWeek ?? 1]} at ${cfg.runAtTime ?? '02:00'} ${cfg.timezone}`;
    }
    case 'monthly':
      return `Monthly on day ${cfg.dayOfMonth ?? 1} at ${cfg.runAtTime ?? '02:00'} ${cfg.timezone}`;
    case 'cron':
      return `Cron ${cfg.cronExpression ?? '—'} (${cfg.timezone})`;
  }
}

export function formatScheduleType(cfg: Pick<ScheduleConfigInput, 'mode' | 'intervalMinutes'>): string {
  switch (cfg.mode) {
    case 'manual':
      return 'Manual Only';
    case 'one_time':
      return 'One-Time';
    case 'interval':
      if ((cfg.intervalMinutes ?? 60) === 60) return 'Hourly';
      return `Every ${cfg.intervalMinutes ?? 60} Minutes`;
    case 'daily':
      return 'Daily';
    case 'weekly':
      return 'Weekly';
    case 'monthly':
      return 'Monthly';
    case 'cron':
      return 'Custom Schedule';
  }
}

export function formatScheduleRuntime(
  cfg: Pick<ScheduleConfigInput, 'mode' | 'intervalMinutes' | 'runAtTime' | 'dayOfWeek' | 'dayOfMonth' | 'oneTimeAt' | 'cronExpression' | 'timezone'>,
): string {
  const tz = cfg.timezone || PLATFORM_TIMEZONE;
  switch (cfg.mode) {
    case 'manual':
      return 'On demand';
    case 'one_time':
      return cfg.oneTimeAt ? `${cfg.oneTimeAt} (${tz})` : 'Not scheduled';
    case 'interval': {
      const mins = cfg.intervalMinutes ?? 60;
      if (mins === 60) return `Top of every hour (${tz})`;
      if (mins > 60 && mins % 60 === 0) return `Every ${mins / 60}h (${tz})`;
      return `Every ${mins}m (${tz})`;
    }
    case 'daily':
      return `${cfg.runAtTime ?? '02:00'} ${tz}`;
    case 'weekly': {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return `${days[cfg.dayOfWeek ?? 1]} at ${cfg.runAtTime ?? '02:00'} ${tz}`;
    }
    case 'monthly':
      return `Day ${cfg.dayOfMonth ?? 1} at ${cfg.runAtTime ?? '02:00'} ${tz}`;
    case 'cron':
      return cfg.cronExpression ? `Custom (${tz})` : `—`;
  }
}

export function estimateNextRunAt(
  cfg: Pick<ScheduleConfigInput, 'enabled' | 'mode' | 'intervalMinutes' | 'runAtTime' | 'dayOfWeek' | 'dayOfMonth' | 'oneTimeAt'>,
  now: Date = new Date(),
): string | null {
  if (!cfg.enabled || cfg.mode === 'manual') return null;
  if (cfg.mode === 'one_time') return cfg.oneTimeAt ?? null;
  if (cfg.mode === 'interval') {
    const mins = Math.max(1, cfg.intervalMinutes ?? 60);
    return new Date(now.getTime() + mins * 60_000).toISOString();
  }
  const [hStr, mStr] = (cfg.runAtTime ?? '02:00').split(':');
  const h = Math.max(0, Math.min(23, Number.parseInt(hStr ?? '2', 10) || 0));
  const m = Math.max(0, Math.min(59, Number.parseInt(mStr ?? '0', 10) || 0));

  const next = new Date(now);
  next.setUTCHours(h, m, 0, 0);

  if (cfg.mode === 'daily') {
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString();
  }
  if (cfg.mode === 'weekly') {
    const targetDow = Math.max(0, Math.min(6, cfg.dayOfWeek ?? 1));
    const delta = (targetDow - next.getUTCDay() + 7) % 7;
    next.setUTCDate(next.getUTCDate() + delta);
    if (next <= now) next.setUTCDate(next.getUTCDate() + 7);
    return next.toISOString();
  }
  if (cfg.mode === 'monthly') {
    const targetDom = Math.max(1, Math.min(28, cfg.dayOfMonth ?? 1));
    next.setUTCDate(targetDom);
    if (next <= now) next.setUTCMonth(next.getUTCMonth() + 1);
    return next.toISOString();
  }
  return null;
}

export const COMMON_TIMEZONES = [
  PLATFORM_TIMEZONE,
  'UTC',
  'Europe/London',
  'Europe/Zurich',
  'Europe/Berlin',
  'Asia/Dubai',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
];
