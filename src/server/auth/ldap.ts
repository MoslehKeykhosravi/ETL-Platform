import { Client, Filter } from 'ldapts';

const tlsOptions = { rejectUnauthorized: true, minVersion: 'TLSv1.2' } as const;
const defaultFilter = '(|(uid={username})(sAMAccountName={username}))';

function directoryUrl(): URL | null {
  const url = URL.parse(process.env['LDAP_URL']?.trim() ?? '');
  if (
    !url?.hostname || !['ldaps:', 'ldap:'].includes(url.protocol) ||
    url.username || url.password || url.search || url.hash ||
    (url.pathname && url.pathname !== '/')
  ) return null;
  return url;
}

export function isLdapConfigured(): boolean {
  // A provisioned DN needs only the directory endpoint, not a search base.
  return directoryUrl() !== null;
}

async function findDirectoryDn(client: Client, username: string): Promise<string | null> {
  const base = process.env['LDAP_BASE_DN']?.trim();
  const bindDn = process.env['LDAP_BIND_DN']?.trim();
  const bindPassword = process.env['LDAP_BIND_PASSWORD'];
  const template = process.env['LDAP_USER_FILTER']?.trim() || defaultFilter;
  if (!base || !template.includes('{username}') || Boolean(bindDn) !== Boolean(bindPassword)) {
    return null;
  }

  if (bindDn && bindPassword) await client.bind(bindDn, bindPassword);
  const { searchEntries, searchReferences } = await client.search(base, {
    scope: 'sub',
    filter: template.replaceAll('{username}', () => Filter.escape(username)),
    attributes: ['1.1'], // Only the entry DN is needed.
    sizeLimit: 2,
    timeLimit: 5,
  });
  if (searchReferences.length || searchEntries.length !== 1) return null;
  return searchEntries[0].dn.trim() || null;
}

/** Bind only the identity from the provisioned platform record, never the submitted alias. */
export async function verifyDirectoryPassword(
  username: string,
  storedDn: string | null | undefined,
  password: string,
): Promise<string | null> {
  const url = directoryUrl();
  // An LDAP simple bind with an empty password can succeed as an anonymous bind.
  if (!url || !username || !password) return null;

  try {
    const client = new Client({
      url: url.href,
      connectTimeout: 5_000,
      timeout: 5_000,
      tlsOptions: url.protocol === 'ldaps:' ? tlsOptions : undefined,
    });
    try {
      if (url.protocol === 'ldap:') await client.startTLS(tlsOptions);
      const dn = storedDn?.trim() || await findDirectoryDn(client, username);
      if (!dn) return null;
      await client.bind(dn, password);
      return dn;
    } finally {
      await client.unbind();
    }
  } catch {
    // Never expose directory diagnostics or retry over a less secure transport.
    return null;
  }
}
