/**
 * Real cross-runtime credential envelope compatibility test (Node.js -> Python).
 *
 * 1. Mints real AES-256-GCM + HKDF-SHA256 + HMAC-SHA256 envelopes via Node.js
 *    `apps/web/src/server/security/credential-envelope.ts` (including Unicode/Persian text).
 * 2. Sends those exact envelopes to Python `etl_engine/app/security_envelopes.py`.
 * 3. Inside Python, decrypts via `cryptography` if installed, or via OpenSSL 3
 *    `libcrypto.so.3` (`ctypes` EVP_aes_256_gcm) — performing REAL authenticated
 *    AES-256-GCM decryption (no mock passthrough).
 * 4. Verifies active key, previous-key rotation, removed old key, wrong key,
 *    tampered ciphertext, wrong tenant/subject/purpose, and expired TTL.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCredentialEnvelope } from '../apps/web/src/server/security/credential-envelope';

const KEY_V1 = 'cross-runtime-key-v1-0123456789abcdef0123';
const KEY_V2 = 'cross-runtime-key-v2-fedcba98765432109876';
const KEY_WRONG = 'cross-runtime-wrong-key-9999999999999999';

const payload = {
  host: 'sqlserver.internal',
  port: 1433,
  database: 'meridian_staging',
  username: 'etl_reader',
  note: 'Persian Unicode check: مریدین — گزارش فروش ۱۴۰۵',
  empty: '',
};

const now = Math.floor(Date.now() / 1000);
const envV1 = createCredentialEnvelope({
  tenantId: 42,
  purpose: 'execution',
  subject: 'exec-xrt-001',
  payload,
  ttlSeconds: 180,
  masterSecret: KEY_V1,
  nowEpochSeconds: now,
  nodeEnv: 'production',
});
const envV2 = createCredentialEnvelope({
  tenantId: 42,
  purpose: 'execution',
  subject: 'exec-xrt-001',
  payload: { ...payload, version: 2 },
  ttlSeconds: 180,
  masterSecret: KEY_V2,
  nowEpochSeconds: now,
  nodeEnv: 'production',
});
const envExpired = createCredentialEnvelope({
  tenantId: 42,
  purpose: 'execution',
  subject: 'exec-xrt-001',
  payload,
  ttlSeconds: 30,
  masterSecret: KEY_V2,
  nowEpochSeconds: now - 120,
  nodeEnv: 'production',
});
const envTampered = {
  ...envV2,
  cipherText: Buffer.from(
    Buffer.from(envV2.cipherText, 'base64').map((b, i) => (i === 0 ? b ^ 0xff : b)),
  ).toString('base64'),
};

const pythonScript = `
import ctypes, ctypes.util, json, sys
from app.security_envelopes import EnvelopeError, decrypt_credential_envelope

def make_aesgcm_decrypt():
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        return "cryptography", None
    except ImportError:
        pass
    lib_name = ctypes.util.find_library("crypto")
    if not lib_name:
        raise RuntimeError("Neither cryptography nor OpenSSL libcrypto is available")
    lib = ctypes.CDLL(lib_name)
    lib.EVP_CIPHER_CTX_new.restype = ctypes.c_void_p
    lib.EVP_CIPHER_CTX_free.argtypes = [ctypes.c_void_p]
    lib.EVP_aes_256_gcm.restype = ctypes.c_void_p
    lib.EVP_DecryptInit_ex.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p]
    lib.EVP_DecryptInit_ex.restype = ctypes.c_int
    lib.EVP_CIPHER_CTX_ctrl.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
    lib.EVP_CIPHER_CTX_ctrl.restype = ctypes.c_int
    lib.EVP_DecryptUpdate.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int), ctypes.c_char_p, ctypes.c_int]
    lib.EVP_DecryptUpdate.restype = ctypes.c_int
    lib.EVP_DecryptFinal_ex.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
    lib.EVP_DecryptFinal_ex.restype = ctypes.c_int

    EVP_CTRL_GCM_SET_IVLEN = 0x9
    EVP_CTRL_GCM_SET_TAG = 0x11

    def decrypt(key: bytes, iv: bytes, ct_and_tag: bytes, aad: bytes) -> bytes:
        ct = ct_and_tag[:-16]
        tag = ct_and_tag[-16:]
        ctx = lib.EVP_CIPHER_CTX_new()
        try:
            assert lib.EVP_DecryptInit_ex(ctx, lib.EVP_aes_256_gcm(), None, None, None) == 1
            assert lib.EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_IVLEN, len(iv), None) == 1
            assert lib.EVP_DecryptInit_ex(ctx, None, None, key, iv) == 1
            outlen = ctypes.c_int(0)
            if aad:
                assert lib.EVP_DecryptUpdate(ctx, None, ctypes.byref(outlen), aad, len(aad)) == 1
            buf = ctypes.create_string_buffer(len(ct) + 16)
            assert lib.EVP_DecryptUpdate(ctx, buf, ctypes.byref(outlen), ct, len(ct)) == 1
            total = outlen.value
            tag_buf = ctypes.create_string_buffer(tag, len(tag))
            assert lib.EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_TAG, len(tag), tag_buf) == 1
            finlen = ctypes.c_int(0)
            ok = lib.EVP_DecryptFinal_ex(ctx, ctypes.byref(buf, total), ctypes.byref(finlen))
            if ok != 1:
                raise EnvelopeError("AES-GCM authentication tag verification failed")
            return buf.raw[:total + finlen.value]
        finally:
            lib.EVP_CIPHER_CTX_free(ctx)

    return f"openssl:{lib_name}", decrypt

data = json.load(sys.stdin)
backend, dec_fn = make_aesgcm_decrypt()

# 1. Active key decrypts Node-minted v2 envelope (with Persian Unicode).
d_v2 = decrypt_credential_envelope(
    data["envV2"], expected_tenant_id=42, expected_purpose="execution",
    expected_subject="exec-xrt-001", master_secret=data["keyV2"], aesgcm_decrypt_fn=dec_fn,
)
assert d_v2["version"] == 2
assert d_v2["note"] == data["payload"]["note"]

# 2. Previous key decrypts Node-minted v1 envelope during rolling rotation.
d_v1 = decrypt_credential_envelope(
    data["envV1"], expected_tenant_id=42, expected_purpose="execution",
    expected_subject="exec-xrt-001", master_secret=data["keyV2"],
    previous_master_secrets=(data["keyV1"],), aesgcm_decrypt_fn=dec_fn,
)
assert d_v1["note"] == data["payload"]["note"]
assert d_v1["empty"] == ""

# 3. Removed old key fails.
for label, env, kw in [
    ("removed_old_key", data["envV1"], dict(expected_tenant_id=42, expected_purpose="execution", expected_subject="exec-xrt-001", master_secret=data["keyV2"])),
    ("wrong_key", data["envV2"], dict(expected_tenant_id=42, expected_purpose="execution", expected_subject="exec-xrt-001", master_secret=data["keyWrong"])),
    ("tampered_ct", data["envTampered"], dict(expected_tenant_id=42, expected_purpose="execution", expected_subject="exec-xrt-001", master_secret=data["keyV2"])),
    ("wrong_tenant", data["envV2"], dict(expected_tenant_id=99, expected_purpose="execution", expected_subject="exec-xrt-001", master_secret=data["keyV2"])),
    ("wrong_subject", data["envV2"], dict(expected_tenant_id=42, expected_purpose="execution", expected_subject="other", master_secret=data["keyV2"])),
    ("wrong_purpose", data["envV2"], dict(expected_tenant_id=42, expected_purpose="connection_test", expected_subject="exec-xrt-001", master_secret=data["keyV2"])),
    ("expired", data["envExpired"], dict(expected_tenant_id=42, expected_purpose="execution", expected_subject="exec-xrt-001", master_secret=data["keyV2"])),
]:
    try:
        decrypt_credential_envelope(env, aesgcm_decrypt_fn=dec_fn, **kw)
        raise AssertionError(f"Expected EnvelopeError for {label}")
    except EnvelopeError:
        pass

print(json.dumps({"ok": True, "backend": backend, "checks": 9}))
`;

const stdout = execFileSync('python3', ['-c', pythonScript], {
  input: JSON.stringify({
    envV1,
    envV2,
    envExpired,
    envTampered,
    keyV1: KEY_V1,
    keyV2: KEY_V2,
    keyWrong: KEY_WRONG,
    payload,
  }),
  env: { ...process.env, PYTHONPATH: 'etl_engine' },
  encoding: 'utf8',
});

const result = JSON.parse(stdout.trim()) as { ok: boolean; backend: string; checks: number };
assert.equal(result.ok, true);
console.log(`PASS: Node.js -> Python real AES-256-GCM cross-runtime test (${result.checks}/9 checks, backend=${result.backend})`);
