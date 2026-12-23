/**
 * Holds the active API bearer session token strictly in JavaScript memory.
 * Never persisted to localStorage or sessionStorage.
 */
let sessionToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
let activeTenantHeader: string | null = null;

export function getSessionToken(): string | null {
  return sessionToken;
}

export function setSessionToken(token: string | null): void {
  sessionToken = token && token.trim() ? token.trim() : null;
}

export function clearSessionToken(): void {
  sessionToken = null;
  activeTenantHeader = null;
}

export function setActiveTenantHeader(tenantId: number | 'all' | null): void {
  activeTenantHeader = typeof tenantId === 'number' ? String(tenantId) : null;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getSessionToken();
  if (!token) {
    unauthorizedHandler?.();
    throw new Error('Authentication required. Please sign in to continue.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (activeTenantHeader) headers.set('X-Meridian-Tenant', activeTenantHeader);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401) {
    clearSessionToken();
    unauthorizedHandler?.();
  }
  return response;
}
