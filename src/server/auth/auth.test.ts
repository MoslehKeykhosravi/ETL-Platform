import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Client } from 'ldapts';
import { constantTimeEqualStrings, hashPassword, verifyPassword } from './password.ts';
import { issueSessionToken, revokeSessionToken, verifySessionToken } from './session.ts';
import {
  authenticateAccount,
  authenticateWithProvider,
  getConfiguredAdminUsername,
  isAdminEnvPasswordConfigured,
  isLdapConfigured,
  listAuthProviderConfigs,
  type LocalUserLookup,
} from './providers.ts';

const denied = { ok: false, status: 401, error: 'Invalid username or password.' };
const directoryUser: LocalUserLookup = {
  id: 8,
  uid: 'ldap:jdoe',
  username: 'jdoe',
  email: 'jane@example.org',
  displayName: 'Jane Doe',
  role: 'data_engineer',
  status: 'active',
  authProvider: 'ldap',
  passwordHash: null,
  ldapDn: 'CN=Jane Doe,OU=People,DC=example,DC=org',
};

function lookup(user: LocalUserLookup | null) {
  return { findLocalUserByUsername: async () => user };
}

function mockDirectory(t: TestContext) {
  const original = process.env;
  process.env = {
    ...original,
    ADMIN_PASSWORD: '',
    LDAP_URL: 'ldaps://directory.example.org:636',
    LDAP_BASE_DN: '',
    LDAP_BIND_DN: '',
    LDAP_BIND_PASSWORD: '',
    LDAP_USER_FILTER: '',
  };
  t.after(() => { process.env = original; });

  const calls: string[] = [];
  const startTLS = t.mock.method(Client.prototype, 'startTLS', async () => { calls.push('startTLS'); });
  const bind = t.mock.method(Client.prototype, 'bind', async () => { calls.push('bind'); });
  const search = t.mock.method(Client.prototype, 'search', async () => {
    calls.push('search');
    return { searchEntries: [{ dn: directoryUser.ldapDn! }], searchReferences: [] };
  });
  const unbind = t.mock.method(Client.prototype, 'unbind', async () => { calls.push('unbind'); });
  return { calls, startTLS, bind, search, unbind };
}

test('scrypt password hashing salts uniquely and verifies correctly', async () => {
  const hashA = await hashPassword('StrongPass!23');
  const hashB = await hashPassword('StrongPass!23');

  assert.ok(hashA.startsWith('scrypt$'));
  assert.notEqual(hashA, hashB, 'Salts must differ per hash');
  assert.equal(await verifyPassword('StrongPass!23', hashA), true);
  assert.equal(await verifyPassword('WrongPass!23', hashA), false);
  assert.equal(await verifyPassword('StrongPass!23', 'plaintext'), false);
  assert.equal(await verifyPassword('StrongPass!23', null), false);
  await assert.rejects(() => hashPassword('short'), /at least 8/);
  assert.equal(constantTimeEqualStrings('admin', 'admin'), true);
  assert.equal(constantTimeEqualStrings('admin', 'admin2'), false);
});

test('signed session token verifies, rejects tampering, and respects revocation', () => {
  const issued = issueSessionToken(
    {
      uid: 'local:admin',
      username: 'admin',
      displayName: 'Platform Administrator',
      authProvider: 'local',
    },
    false,
  );
  const verified = verifySessionToken(issued.token);
  assert.ok(verified);
  assert.equal(verified.username, 'admin');
  assert.equal(verified.authProvider, 'local');

  // Tampering with payload invalidates signature
  const [ver, payload, sig] = issued.token.split('.');
  const fakePayload = Buffer.from(JSON.stringify({ ...verified, username: 'evil' })).toString('base64url');
  assert.equal(verifySessionToken(`${ver}.${fakePayload}.${sig}`), null);

  // Revocation blocks reuse immediately
  revokeSessionToken(verified.jti, verified.exp);
  assert.equal(verifySessionToken(issued.token), null);
});

test('local provider supports env admin override and hashed DB accounts', async () => {
  const prevUser = process.env['ADMIN_USERNAME'];
  const prevPass = process.env['ADMIN_PASSWORD'];

  try {
    process.env['ADMIN_USERNAME'] = 'admin';
    process.env['ADMIN_PASSWORD'] = 'EnvOverride#99';

    assert.equal(getConfiguredAdminUsername(), 'admin');
    assert.equal(isAdminEnvPasswordConfigured(), true);

    const noLookup = { findLocalUserByUsername: async () => assert.fail('Admin must not fall back to DB') };
    const autoAdmin = await authenticateAccount(' ADMIN ', 'EnvOverride#99', noLookup);
    assert.ok(autoAdmin.ok && autoAdmin.source === 'env_admin');
    assert.deepEqual(await authenticateAccount('admin', 'WrongPassword', noLookup), denied);

    const okEnv = await authenticateWithProvider('local', 'admin', 'EnvOverride#99', {
      findLocalUserByUsername: async () => null,
    });
    assert.equal(okEnv.ok, true);
    if (okEnv.ok) {
      assert.equal(okEnv.source, 'env_admin');
      assert.equal(okEnv.username, 'admin');
    }

    const badEnv = await authenticateWithProvider('local', 'admin', 'WrongPassword', {
      findLocalUserByUsername: async () => null,
    });
    assert.equal(badEnv.ok, false);

    // Local DB user authentication
    const storedHash = await hashPassword('EngineerPass!1');
    const localUser = {
      ...directoryUser, uid: 'local:sara', username: 'sara', email: 'sara@example.org',
      authProvider: 'local', passwordHash: storedHash, ldapDn: null,
    };
    const autoLocal = await authenticateAccount(' SARA@Example.org ', 'EngineerPass!1', {
      findLocalUserByUsername: async (login) => login === localUser.email ? localUser : null,
    });
    assert.ok(autoLocal.ok && autoLocal.source === 'local_db');
    assert.equal(autoLocal.username, 'sara');
    assert.equal(autoLocal.uid, localUser.uid);
    assert.deepEqual(await authenticateAccount('sara', 'WrongPassword', lookup(localUser)), denied);
    const adminAlias = lookup({ ...localUser, username: 'admin', email: 'admin@example.org' });
    assert.deepEqual(await authenticateAccount('admin@example.org', 'EngineerPass!1', adminAlias), denied);
    const okDb = await authenticateWithProvider('local', 'sara', 'EngineerPass!1', lookup(localUser));
    assert.deepEqual(okDb, autoLocal);

    // Disabled user is rejected even with valid password
    const disabled = lookup({ ...localUser, status: 'disabled' });
    const disabledRes = await authenticateWithProvider('local', 'sara', 'EngineerPass!1', disabled);
    assert.deepEqual(disabledRes, denied);
  } finally {
    if (prevUser === undefined) delete process.env['ADMIN_USERNAME'];
    else process.env['ADMIN_USERNAME'] = prevUser;
    if (prevPass === undefined) delete process.env['ADMIN_PASSWORD'];
    else process.env['ADMIN_PASSWORD'] = prevPass;
  }
});

test('unconfigured and malformed directory endpoints fail without connecting', async (t) => {
  const { calls } = mockDirectory(t);
  for (const url of ['', 'invalid', 'http://example.org', 'ldap://user:pass@example.org']) {
    process.env['LDAP_URL'] = url;
    assert.equal(isLdapConfigured(), false);
    const providers = listAuthProviderConfigs();
    assert.equal(providers.length, 2);
    assert.equal(providers.find((p) => p.id === 'ldap')?.configured, false);
    assert.deepEqual(await authenticateAccount('jdoe', 'secret123', lookup(directoryUser)), denied);
  }
  assert.deepEqual(calls, []);
});

test('only active provisioned LDAP users can bind, regardless of legacy provider selection', async (t) => {
  const { calls } = mockDirectory(t);
  for (const user of [null, { ...directoryUser, status: 'disabled' }, { ...directoryUser, authProvider: 'other' }]) {
    assert.deepEqual(await authenticateAccount('jdoe', 'secret123', lookup(user)), denied);
  }
  assert.equal((await authenticateAccount('jdoe', '', lookup(directoryUser))).ok, false);
  assert.deepEqual(await authenticateWithProvider('local', 'jdoe', 'secret123', lookup(directoryUser)), denied);
  const local = { ...directoryUser, authProvider: 'local' };
  assert.deepEqual(await authenticateWithProvider('ldap', 'jdoe', 'secret123', lookup(local)), denied);
  assert.deepEqual(calls, []);
});

test('LDAPS binds the stored DN directly and returns the provisioned identity', async (t) => {
  const { calls, bind } = mockDirectory(t);
  assert.equal(isLdapConfigured(), true);
  const result = await authenticateAccount('jane@example.org', 'secret123', lookup(directoryUser));
  assert.ok(result.ok && result.source === 'ldap');
  assert.equal(result.userId, directoryUser.id);
  assert.equal(result.username, directoryUser.username);
  assert.equal(result.provider, 'ldap');
  assert.equal(result.ldapDn, directoryUser.ldapDn);
  assert.deepEqual(calls, ['bind', 'unbind']);
  assert.deepEqual(bind.mock.calls[0].arguments, [directoryUser.ldapDn, 'secret123']);
  const legacy = await authenticateWithProvider('ldap', 'jdoe', 'secret123', lookup(directoryUser));
  assert.deepEqual(legacy, result);
});

test('StartTLS precedes service bind, escaped unique search and end-user bind', async (t) => {
  const { calls, startTLS, bind, search } = mockDirectory(t);
  process.env['LDAP_URL'] = 'ldap://directory.example.org:389';
  process.env['LDAP_BASE_DN'] = 'OU=People,DC=example,DC=org';
  process.env['LDAP_BIND_DN'] = 'CN=Reader,DC=example,DC=org';
  process.env['LDAP_BIND_PASSWORD'] = 'reader-password';
  process.env['LDAP_USER_FILTER'] = '(&(objectClass=person)(uid={username}))';
  const user = { ...directoryUser, ldapDn: null, username: 'j*()\\\0$&' };
  const result = await authenticateAccount(user.email, 'secret123', lookup(user));
  assert.ok(result.ok && result.source === 'ldap');
  assert.equal(result.ldapDn, directoryUser.ldapDn);
  assert.deepEqual(calls, ['startTLS', 'bind', 'search', 'bind', 'unbind']);
  assert.deepEqual(startTLS.mock.calls[0].arguments[0], { rejectUnauthorized: true, minVersion: 'TLSv1.2' });
  assert.deepEqual(bind.mock.calls[0].arguments, [process.env['LDAP_BIND_DN'], 'reader-password']);
  const [base, options] = search.mock.calls[0].arguments;
  assert.equal(base, process.env['LDAP_BASE_DN']);
  assert.equal(options?.filter, '(&(objectClass=person)(uid=j\\2a\\28\\29\\5c\\00$&))');
  assert.equal(options?.sizeLimit, 2);
  assert.deepEqual(bind.mock.calls[1].arguments, [directoryUser.ldapDn, 'secret123']);
});

test('empty, ambiguous, and incomplete searches fail without a user bind', async (t) => {
  const { bind, search, unbind } = mockDirectory(t);
  process.env['LDAP_BASE_DN'] = 'DC=example,DC=org';
  const ctx = lookup({ ...directoryUser, ldapDn: null });
  for (const dns of [[], [''], ['CN=Jane', 'CN=John']]) {
    search.mock.mockImplementationOnce(async () => ({
      searchEntries: dns.map((dn) => ({ dn })), searchReferences: [],
    }));
    assert.deepEqual(await authenticateAccount('jdoe', 'secret123', ctx), denied);
  }
  process.env['LDAP_USER_FILTER'] = '(objectClass=person)';
  assert.deepEqual(await authenticateAccount('jdoe', 'secret123', ctx), denied);
  process.env['LDAP_USER_FILTER'] = '';
  process.env['LDAP_BIND_DN'] = 'CN=Reader,DC=example,DC=org';
  assert.deepEqual(await authenticateAccount('jdoe', 'secret123', ctx), denied);
  assert.equal(search.mock.callCount(), 3);
  assert.equal(bind.mock.callCount(), 0);
  assert.equal(unbind.mock.callCount(), 5);
});

test('TLS and bind failures stay generic and never fall back to a local hash', async (t) => {
  const { startTLS, bind, unbind } = mockDirectory(t);
  const ctx = lookup({ ...directoryUser, passwordHash: await hashPassword('secret123') });
  process.env['LDAP_URL'] = 'ldap://directory.example.org';
  startTLS.mock.mockImplementationOnce(async () => { throw new Error('untrusted certificate'); });
  assert.deepEqual(await authenticateAccount('jdoe', 'secret123', ctx), denied);
  assert.equal(bind.mock.callCount(), 0);
  bind.mock.mockImplementationOnce(async () => { throw new Error('private LDAP diagnostic'); });
  assert.deepEqual(await authenticateAccount('jdoe', 'secret123', ctx), denied);
  assert.equal(bind.mock.callCount(), 1);
  assert.equal(unbind.mock.callCount(), 2);
});
