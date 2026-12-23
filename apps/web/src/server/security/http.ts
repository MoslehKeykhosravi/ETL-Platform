import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { DatabaseNotConfiguredError } from '@/server/database';
import { BadRequestError, HttpDomainError, RateLimitExceededError } from './rbac';

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export function jsonError(status: number, message: string) {
  // Keeps exact `{ error: string }` contract compatible with legacy Express API v1 responses.
  return NextResponse.json({ error: message }, { status });
}

export function parsePositiveIntId(raw: string | null | undefined, label = 'id'): number {
  if (!raw || !/^\d+$/.test(raw.trim())) {
    throw new BadRequestError(`Invalid ${label}: expected a positive integer.`);
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new BadRequestError(`Invalid ${label}: expected a positive integer.`);
  }
  return parsed;
}

export function parseOptionalTenantIdParam(request: Request): number | undefined {
  const url = new URL(request.url);
  const raw = url.searchParams.get('tenantId');
  if (!raw || !raw.trim()) {
    return undefined;
  }
  return parsePositiveIntId(raw, 'tenantId');
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new BadRequestError('Invalid JSON request body.');
  }
}

export function handleRouteError(err: unknown) {
  if (err instanceof RateLimitExceededError) {
    return NextResponse.json({ error: err.message }, { status: 429, headers: err.headers });
  }
  if (err instanceof HttpDomainError) {
    return jsonError(err.status, err.message);
  }
  if (err instanceof DatabaseNotConfiguredError) {
    return jsonError(err.status, err.message);
  }
  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.') || 'payload'}: ${firstIssue.message}`
      : 'Validation failed.';
    return jsonError(400, message);
  }

  // Handle PostgreSQL unique-constraint violation (23505) without leaking SQL details.
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : undefined;
  if (pgCode === '23505') {
    return jsonError(409, 'A record with the same unique identifier already exists.');
  }
  if (pgCode === '23503') {
    return jsonError(400, 'Referenced parent resource does not exist.');
  }

  console.error('[api] Unhandled route error:', err instanceof Error ? err.message : 'unknown');
  return jsonError(500, 'Internal server error.');
}
