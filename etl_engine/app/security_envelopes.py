"""Scoped, short-lived credential envelope verification and secret redaction.

Matches apps/web/src/server/security/credential-envelope.ts byte-for-byte
(HKDF-SHA256 + AES-256-GCM AAD + outer HMAC-SHA256 signature).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any, Callable, Sequence

ENVELOPE_FORMAT = "aes-256-gcm-v1"
_HKDF_SALT = b"meridian-dataops-credential-envelope-salt"
_HKDF_INFO = b"aes-256-gcm-v1"

_SENSITIVE_KEY_FRAGMENTS = (
    "password",
    "passwd",
    "secret",
    "token",
    "authorization",
    "credential",
    "envelope",
    "api_key",
    "apikey",
    "private_key",
)


class EnvelopeError(ValueError):
    """Raised when a credential envelope is expired, tampered, mis-scoped, or unreadable."""


def _hkdf_sha256(ikm: bytes, salt: bytes, info: bytes, length: int = 32) -> bytes:
    """RFC 5869 HKDF-SHA256 matching Node crypto.hkdfSync."""
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    okm = b""
    counter = 1
    prev = b""
    while len(okm) < length:
        prev = hmac.new(prk, prev + info + bytes([counter]), hashlib.sha256).digest()
        okm += prev
        counter += 1
    return okm[:length]


def derive_envelope_key(master_secret: str) -> bytes:
    secret = (master_secret or "").strip()
    if not secret:
        raise EnvelopeError(
            "CREDENTIAL_ENVELOPE_KEY must be configured."
        )
    return _hkdf_sha256(secret.encode("utf-8"), _HKDF_SALT, _HKDF_INFO, 32)


def _build_aad(envelope: dict[str, Any]) -> bytes:
    return (
        f"{envelope['format']}|{envelope['tenantId']}|{envelope['purpose']}|"
        f"{envelope['subject']}|{envelope['iat']}|{envelope['exp']}|{envelope['jti']}"
    ).encode("utf-8")


def _candidate_secrets(
    master_secret: str,
    previous_master_secrets: Sequence[str] | None = None,
) -> list[str]:
    candidates: list[str] = []
    seen: set[str] = set()
    for raw in (master_secret, *(previous_master_secrets or ())):
        cleaned = (raw or "").strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            candidates.append(cleaned)
    if not candidates:
        raise EnvelopeError("CREDENTIAL_ENVELOPE_KEY must be configured.")
    return candidates


def verify_envelope_signature_and_scope(
    envelope: dict[str, Any],
    *,
    expected_tenant_id: int,
    expected_purpose: str,
    expected_subject: str,
    master_secret: str,
    previous_master_secrets: Sequence[str] | None = None,
    now_epoch: int | None = None,
) -> tuple[bytes, bytes]:
    """Validate envelope format, expiration, scope bindings, and outer HMAC-SHA256 signature.

    During zero-downtime key rotation, checks `master_secret` first and then any
    configured `previous_master_secrets` in order. Returns (derived_key, aad_bytes) on success.
    """
    if not isinstance(envelope, dict):
        raise EnvelopeError("Credential envelope must be a JSON object.")
    if envelope.get("format") != ENVELOPE_FORMAT:
        raise EnvelopeError(f"Unsupported credential envelope format: {envelope.get('format')}.")

    now = int(time.time()) if now_epoch is None else int(now_epoch)
    try:
        exp = int(envelope["exp"])
        iat = int(envelope["iat"])
        tenant_id = int(envelope["tenantId"])
    except (KeyError, TypeError, ValueError) as exc:
        raise EnvelopeError("Credential envelope header is malformed.") from exc

    if exp <= now:
        raise EnvelopeError("Credential envelope has expired.")
    if exp - iat > 900:
        raise EnvelopeError("Credential envelope TTL exceeds maximum allowed window (900s).")
    if (
        tenant_id != int(expected_tenant_id)
        or str(envelope.get("purpose")) != str(expected_purpose)
        or str(envelope.get("subject")) != str(expected_subject)
    ):
        raise EnvelopeError("Credential envelope scope mismatch.")

    aad = _build_aad(envelope)
    try:
        iv = base64.b64decode(envelope["iv"], validate=True)
        auth_tag = base64.b64decode(envelope["authTag"], validate=True)
        cipher_text = base64.b64decode(envelope["cipherText"], validate=True)
        actual_sig = base64.b64decode(envelope["signature"], validate=True)
    except Exception as exc:
        raise EnvelopeError("Credential envelope binary fields are invalid base64.") from exc

    message = aad + b"." + iv + b"." + auth_tag + b"." + cipher_text
    for candidate in _candidate_secrets(master_secret, previous_master_secrets):
        key = derive_envelope_key(candidate)
        expected_sig = hmac.new(key, message, hashlib.sha256).digest()
        if hmac.compare_digest(expected_sig, actual_sig):
            return key, aad

    raise EnvelopeError("Credential envelope signature verification failed.")


def decrypt_credential_envelope(
    envelope: dict[str, Any],
    *,
    expected_tenant_id: int,
    expected_purpose: str,
    expected_subject: str,
    master_secret: str,
    previous_master_secrets: Sequence[str] | None = None,
    now_epoch: int | None = None,
    aesgcm_decrypt_fn: Callable[[bytes, bytes, bytes, bytes], bytes] | None = None,
) -> dict[str, Any]:
    """Verify scope/TTL/HMAC and decrypt a scoped AES-256-GCM credential envelope.

    Uses `cryptography.hazmat.primitives.ciphers.aead.AESGCM` in production; fails closed
    with EnvelopeError if the cryptography backend is unavailable.
    """
    key, aad = verify_envelope_signature_and_scope(
        envelope,
        expected_tenant_id=expected_tenant_id,
        expected_purpose=expected_purpose,
        expected_subject=expected_subject,
        master_secret=master_secret,
        previous_master_secrets=previous_master_secrets,
        now_epoch=now_epoch,
    )
    iv = base64.b64decode(envelope["iv"])
    auth_tag = base64.b64decode(envelope["authTag"])
    cipher_text = base64.b64decode(envelope["cipherText"])

    if aesgcm_decrypt_fn is not None:
        plaintext = aesgcm_decrypt_fn(key, iv, cipher_text + auth_tag, aad)
    else:
        try:
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # type: ignore[import-not-found]
        except ImportError as exc:
            raise EnvelopeError(
                "crypto_backend_unavailable: Install 'cryptography' on the Python worker to decrypt credential envelopes."
            ) from exc
        plaintext = AESGCM(key).decrypt(iv, cipher_text + auth_tag, aad)

    data = json.loads(plaintext.decode("utf-8"))
    if not isinstance(data, dict):
        raise EnvelopeError("Decrypted credential envelope payload must be a JSON object.")
    return data


def redact_secrets(value: Any) -> Any:
    """Recursively redact sensitive keys before writing logs, errors, or persisted specs."""
    if isinstance(value, dict):
        sanitized: dict[str, Any] = {}
        for k, v in value.items():
            key_lower = str(k).lower()
            if any(frag in key_lower for frag in _SENSITIVE_KEY_FRAGMENTS):
                sanitized[k] = "[REDACTED]"
            else:
                sanitized[k] = redact_secrets(v)
        return sanitized
    if isinstance(value, list):
        return [redact_secrets(item) for item in value]
    if isinstance(value, tuple):
        return [redact_secrets(item) for item in value]
    return value
