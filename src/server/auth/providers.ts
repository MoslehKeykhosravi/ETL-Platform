import { isLdapConfigured, verifyDirectoryPassword } from './ldap.ts';
import { constantTimeEqualStrings, verifyPassword } from './password.ts';
import type { SessionAuthProvider } from './session.ts';

export { isLdapConfigured };

export interface AuthProviderConfig {
  id: SessionAuthProvider;
  label: string;
  configured: boolean;
  detail: string;
}

export type AuthIdentityResult = {
  ok: true;
  provider: SessionAuthProvider;
  username: string;
  displayName: string;
  email: string;
  ldapDn?: string | null;
} & (
  | { source: 'env_admin' }
  | { source: 'local_db' | 'ldap'; userId: number; uid: string }
);

export interface AuthFailureResult {
  ok: false;
  status: number;
  error: string;
}

export type AuthenticationResult = AuthIdentityResult | AuthFailureResult;

export interface LocalUserLookup {
  id: number;
  uid: string;
  username: string | null;
  email: string;
  displayName: string;
  role: string;
  status: string;
  authProvider: string;
  passwordHash: string | null;
  ldapDn?: string | null;
}

export interface AuthProviderContext {
  findLocalUserByUsername: (username: string) => Promise<LocalUserLookup | null>;
}

export interface AuthProviderAdapter {
  readonly id: SessionAuthProvider;
  readonly label: string;
  isConfigured(): boolean;
  authenticate(
    username: string,
    password: string,
    ctx: AuthProviderContext,
  ): Promise<AuthenticationResult>;
}

export function getConfiguredAdminUsername(): string {
  const raw = process.env['ADMIN_USERNAME']?.trim().toLowerCase();
  return raw && /^[a-z0-9._-]+$/.test(raw) ? raw : 'admin';
}

export function isAdminEnvPasswordConfigured(): boolean {
  const raw = process.env['ADMIN_PASSWORD'];
  return typeof raw === 'string' && raw.length >= 8;
}

function invalidCredentials(): AuthFailureResult {
  return { ok: false, status: 401, error: 'Invalid username or password.' };
}

/** A legacy provider selection can restrict authentication, never change the account's provider. */
async function authenticate(
  rawUsername: string,
  password: string,
  ctx: AuthProviderContext,
  requiredProvider?: SessionAuthProvider,
): Promise<AuthenticationResult> {
  const login = rawUsername.trim().toLowerCase();
  if (!login || !password) {
    return { ok: false, status: 400, error: 'Enter both username and password.' };
  }

  const admin = getConfiguredAdminUsername();
  const adminPassword = process.env['ADMIN_PASSWORD'];
  const hasOverride = isAdminEnvPasswordConfigured();
  const isAdminLogin = hasOverride && constantTimeEqualStrings(login, admin);
  const user = isAdminLogin ? null : await ctx.findLocalUserByUsername(login);
  if (user && (user.status !== 'active' || (requiredProvider && user.authProvider !== requiredProvider))) {
    return invalidCredentials();
  }

  // Resolve email aliases to the provisioned username before checking any credentials.
  const username = user?.username?.trim().toLowerCase();
  if (isAdminLogin || (hasOverride && username === admin)) {
    if (
      requiredProvider === 'ldap' ||
      (user && user.authProvider !== 'local') ||
      !adminPassword ||
      !constantTimeEqualStrings(password, adminPassword)
    ) {
      return invalidCredentials();
    }
    return {
      ok: true,
      provider: 'local',
      username: admin,
      displayName: 'Administrator',
      email: '',
      source: 'env_admin',
    };
  }
  if (!user) return invalidCredentials();

  const identity = {
    userId: user.id,
    uid: user.uid,
    username: username || login,
    displayName: user.displayName || user.username || login,
    email: user.email,
  };
  if (user.authProvider === 'ldap') {
    if (!username) return invalidCredentials();
    const ldapDn = await verifyDirectoryPassword(username, user.ldapDn, password);
    if (!ldapDn) return invalidCredentials();
    return { ok: true, provider: 'ldap', source: 'ldap', ldapDn, ...identity };
  }
  if (user.authProvider !== 'local' || !(await verifyPassword(password, user.passwordHash))) {
    return invalidCredentials();
  }
  return { ok: true, provider: 'local', source: 'local_db', ...identity };
}

export function authenticateAccount(
  username: string,
  password: string,
  ctx: AuthProviderContext,
): Promise<AuthenticationResult> {
  return authenticate(username, password, ctx);
}

export const localAuthProvider: AuthProviderAdapter = {
  id: 'local',
  label: 'Local Account',
  isConfigured: () => true,
  authenticate: (username, password, ctx) => authenticate(username, password, ctx, 'local'),
};

export const ldapAuthProvider: AuthProviderAdapter = {
  id: 'ldap',
  label: 'LDAP / Active Directory',
  isConfigured: isLdapConfigured,
  authenticate: (username, password, ctx) => authenticate(username, password, ctx, 'ldap'),
};

export function listAuthProviderConfigs(): AuthProviderConfig[] {
  return [
    {
      id: 'local',
      label: localAuthProvider.label,
      configured: localAuthProvider.isConfigured(),
      detail: 'Username and password verified against PostgreSQL (scrypt) or ADMIN_PASSWORD override.',
    },
    {
      id: 'ldap',
      label: ldapAuthProvider.label,
      configured: ldapAuthProvider.isConfigured(),
      detail: 'Active, provisioned directory accounts are verified over LDAPS or StartTLS.',
    },
  ];
}

export async function authenticateWithProvider(
  providerId: SessionAuthProvider,
  username: string,
  password: string,
  ctx: AuthProviderContext,
): Promise<AuthenticationResult> {
  return authenticate(username, password, ctx, providerId);
}
