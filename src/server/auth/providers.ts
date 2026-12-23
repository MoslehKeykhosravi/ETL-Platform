import { constantTimeEqualStrings, verifyPassword } from './password.ts';
import type { SessionAuthProvider } from './session.ts';

export interface AuthProviderConfig {
  id: SessionAuthProvider;
  label: string;
  configured: boolean;
  detail: string;
}

export interface AuthIdentityResult {
  ok: true;
  provider: SessionAuthProvider;
  username: string;
  displayName: string;
  email: string;
  ldapDn?: string | null;
  source: 'env_admin' | 'local_db' | 'ldap';
}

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

export function isLdapConfigured(): boolean {
  return Boolean(process.env['LDAP_URL']?.trim() && process.env['LDAP_BASE_DN']?.trim());
}

/**
 * Local username/password provider.
 * Supports:
 * 1) Optional ADMIN_USERNAME / ADMIN_PASSWORD environment override (always takes precedence).
 * 2) PostgreSQL-backed local accounts with scrypt password hashes.
 */
export const localAuthProvider: AuthProviderAdapter = {
  id: 'local',
  label: 'Local Account',
  isConfigured: () => true,
  async authenticate(rawUsername, password, ctx): Promise<AuthenticationResult> {
    const username = rawUsername.trim().toLowerCase();
    if (!username || !password) {
      return { ok: false, status: 400, error: 'Enter both username and password.' };
    }

    // Environment-configured platform administrator override (never stored plaintext in DB).
    const envAdminUsername = getConfiguredAdminUsername();
    const envAdminPassword = process.env['ADMIN_PASSWORD'];
    if (
      typeof envAdminPassword === 'string' &&
      envAdminPassword.length >= 8 &&
      constantTimeEqualStrings(username, envAdminUsername)
    ) {
      if (constantTimeEqualStrings(password, envAdminPassword)) {
        return {
          ok: true,
          provider: 'local',
          username: envAdminUsername,
          displayName: 'Administrator',
          email: '',
          source: 'env_admin',
        };
      }
      return { ok: false, status: 401, error: 'Invalid username or password.' };
    }

    const user = await ctx.findLocalUserByUsername(username);
    if (!user) {
      return { ok: false, status: 401, error: 'Invalid username or password.' };
    }
    if (user.status && user.status !== 'active') {
      return {
        ok: false,
        status: 403,
        error: 'This account has been disabled. Contact your administrator.',
      };
    }
    if (user.authProvider === 'ldap') {
      return {
        ok: false,
        status: 401,
        error: 'This account uses LDAP / Active Directory sign-in. Switch provider to LDAP / AD once configured.',
      };
    }
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return { ok: false, status: 401, error: 'Invalid username or password.' };
    }
    return {
      ok: true,
      provider: 'local',
      username: (user.username ?? username).toLowerCase(),
      displayName: user.displayName || user.username || username,
      email: user.email || '',
      source: 'local_db',
    };
  },
};

/**
 * LDAP / Active Directory provider boundary.
 * Ready to attach an LDAP bind client (e.g. ldapts) using:
 *   LDAP_URL, LDAP_BASE_DN, LDAP_BIND_DN, LDAP_BIND_PASSWORD, LDAP_USER_FILTER
 * Returns an honest not-configured response until LDAP directory integration is enabled.
 */
export const ldapAuthProvider: AuthProviderAdapter = {
  id: 'ldap',
  label: 'LDAP / Active Directory',
  isConfigured: isLdapConfigured,
  async authenticate(rawUsername, password): Promise<AuthenticationResult> {
    if (!rawUsername.trim() || !password) {
      return { ok: false, status: 400, error: 'Enter both directory username and password.' };
    }
    if (!isLdapConfigured()) {
      return {
        ok: false,
        status: 501,
        error:
          'LDAP / Active Directory authentication is not configured on this server yet. Set LDAP_URL and LDAP_BASE_DN and enable directory binding to activate it.',
      };
    }
    return {
      ok: false,
      status: 501,
      error:
        'LDAP directory settings are detected, but the live LDAP bind transport is not enabled yet in this build. Use a local account until AD bind is wired.',
    };
  },
};

const providers: Record<SessionAuthProvider, AuthProviderAdapter> = {
  local: localAuthProvider,
  ldap: ldapAuthProvider,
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
      detail: isLdapConfigured()
        ? 'Directory environment settings detected; live bind transport can be connected here.'
        : 'Ready for future Active Directory integration (LDAP_URL, LDAP_BASE_DN, LDAP_BIND_DN, LDAP_BIND_PASSWORD).',
    },
  ];
}

export async function authenticateWithProvider(
  providerId: SessionAuthProvider,
  username: string,
  password: string,
  ctx: AuthProviderContext,
): Promise<AuthenticationResult> {
  const provider = providers[providerId] ?? localAuthProvider;
  return provider.authenticate(username, password, ctx);
}
