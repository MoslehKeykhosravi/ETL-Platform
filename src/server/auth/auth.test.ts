import assert from 'node:assert/strict';
import test from 'node:test';
import { constantTimeEqualStrings, hashPassword, verifyPassword } from './password.ts';
import { issueSessionToken, revokeSessionToken, verifySessionToken } from './session.ts';
import {
  authenticateWithProvider,
  getConfiguredAdminUsername,
  isAdminEnvPasswordConfigured,
  isLdapConfigured,
  listAuthProviderConfigs,
} from './providers.ts';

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
    const okDb = await authenticateWithProvider('local', 'sara', 'EngineerPass!1', {
      findLocalUserByUsername: async (username) =>
        username === 'sara'
          ? {
              id: 7,
              uid: 'local:sara',
              username: 'sara',
              email: '',
              displayName: 'Sara Moradi',
              role: 'data_engineer',
              status: 'active',
              authProvider: 'local',
              passwordHash: storedHash,
            }
          : null,
    });
    assert.equal(okDb.ok, true);
    if (okDb.ok) assert.equal(okDb.source, 'local_db');

    // Disabled user is rejected even with valid password
    const disabledRes = await authenticateWithProvider('local', 'sara', 'EngineerPass!1', {
      findLocalUserByUsername: async () => ({
        id: 7,
        uid: 'local:sara',
        username: 'sara',
        email: '',
        displayName: 'Sara Moradi',
        role: 'data_engineer',
        status: 'disabled',
        authProvider: 'local',
        passwordHash: storedHash,
      }),
    });
    assert.equal(disabledRes.ok, false);
    if (!disabledRes.ok) assert.equal(disabledRes.status, 403);
  } finally {
    if (prevUser === undefined) delete process.env['ADMIN_USERNAME'];
    else process.env['ADMIN_USERNAME'] = prevUser;
    if (prevPass === undefined) delete process.env['ADMIN_PASSWORD'];
    else process.env['ADMIN_PASSWORD'] = prevPass;
  }
});

test('ldap provider fails honestly when unconfigured or pending live bind transport', async () => {
  const prevUrl = process.env['LDAP_URL'];
  const prevBase = process.env['LDAP_BASE_DN'];
  try {
    delete process.env['LDAP_URL'];
    delete process.env['LDAP_BASE_DN'];
    assert.equal(isLdapConfigured(), false);

    const providers = listAuthProviderConfigs();
    assert.equal(providers.length, 2);
    assert.equal(providers.find((p) => p.id === 'ldap')?.configured, false);

    const res = await authenticateWithProvider('ldap', 'jdoe', 'secret123', {
      findLocalUserByUsername: async () => null,
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 501);
  } finally {
    if (prevUrl === undefined) delete process.env['LDAP_URL'];
    else process.env['LDAP_URL'] = prevUrl;
    if (prevBase === undefined) delete process.env['LDAP_BASE_DN'];
    else process.env['LDAP_BASE_DN'] = prevBase;
  }
});
