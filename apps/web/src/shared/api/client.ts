'use client';

import { authFetch } from '@/shared/lib/firebase-client';
import type { HealthReport } from '@/shared/types/api';

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authFetch(`/api/v1${path}`, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (HTTP ${res.status})`);
  }
  return (await res.json()) as T;
}

export async function fetchPublicHealth(): Promise<HealthReport> {
  const res = await fetch('/api/v1/health', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Health endpoint unavailable (HTTP ${res.status})`);
  }
  return (await res.json()) as HealthReport;
}
