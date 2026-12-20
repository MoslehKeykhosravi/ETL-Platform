/**
 * Pure execution lifecycle state transition guards.
 * Shared across Next.js services and unit tests.
 */

const CANCELLABLE_STATUSES = new Set(['queued', 'running', 'waiting_for_worker', 'pending']);
const RETRYABLE_STATUSES = new Set(['failed', 'cancelled', 'timed_out']);

export function canCancelExecution(status: string): boolean {
  return CANCELLABLE_STATUSES.has(status.toLowerCase());
}

export function canRetryExecution(status: string): boolean {
  return RETRYABLE_STATUSES.has(status.toLowerCase());
}

export function getExecutionActionState(status: string): {
  canCancel: boolean;
  canRetry: boolean;
} {
  return {
    canCancel: canCancelExecution(status),
    canRetry: canRetryExecution(status),
  };
}
