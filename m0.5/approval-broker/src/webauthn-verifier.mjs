import crypto from 'node:crypto';
import { loadCredentialStore, lookupCredential, assertCredentialActive, validateCredentialRecord } from './owner-credential-store.mjs';

function deny(reason, details = {}) { return { ok: false, verified: false, status: 'DENY', reason, ...details }; }
function ok(details = {}) { return { ok: true, verified: true, status: 'VERIFIED', ...details }; }
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function b64urlToBuf(s) {
  if (typeof s !== 'string' || s.length === 0) return null;
  // base64url or base64
  const norm = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? norm : norm + '='.repeat(4 - (norm.length % 4));
  if (!/^[A-Za-z0-9+/=]+$/.test(pad)) return null;
  try {
    const buf = Buffer.from(pad, 'base64');
    // re-encode check to avoid silent garbage
    if (buf.length === 0 && s !== '') return null;
    return buf;
  } catch { return null; }
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest(); }

function parseClientData(clientDataJSONBuf) {
  try {
    const text = clientDataJSONBuf.toString('utf8');
    const obj = JSON.parse(text);
    if (!isPlainObject(obj)) return null;
    return { text, obj };
  } catch { return null; }
}

function parseAuthData(authData) {
  // rpIdHash(32) + flags(1) + signCount(4) + ...
  if (!Buffer.isBuffer(authData) || authData.length < 37) return null;
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32];
  const signCount = authData.readUInt32BE(33);
  return {
    rpIdHash,
    flags,
    up: !!(flags & 0x01),
    uv: !!(flags & 0x04),
    at: !!(flags & 0x40),
    ed: !!(flags & 0x80),
    signCount,
  };
}

function timingSafeEqualBuf(a, b) {
  if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b) || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifySignature({ algorithm, publicKeyPem, signature, payload }) {
  try {
    const key = crypto.createPublicKey(publicKeyPem);
    if (algorithm === 'ES256') {
      // WebAuthn ES256 signature is DER-encoded ECDSA usually; Node verify accepts DER.
      const verifier = crypto.createVerify('SHA256');
      verifier.update(payload);
      verifier.end();
      return verifier.verify(key, signature);
    }
    if (algorithm === 'RS256') {
      const verifier = crypto.createVerify('SHA256');
      verifier.update(payload);
      verifier.end();
      return verifier.verify(key, signature);
    }
    if (algorithm === 'EdDSA') {
      // Node accepts null algo for Ed25519/Ed448
      return crypto.verify(null, payload, key, signature);
    }
    return false;
  } catch {
    return false;
  }
}

export function verifyWebAuthnAssertion(input = {}) {
  const {
    credentialStorePath,
    store, // optional preloaded store (must already be validated by loader)
    expectedRpId,
    expectedOrigin,
    expectedChallenge, // base64url string expected
    requireUserVerification = true,
    nowMs = Date.now(),
    allowZeroSignCount = true,
    assertion,
    requestBinding = null,
  } = input;

  if (typeof expectedRpId !== 'string' || !expectedRpId) return deny('RP_ID_REQUIRED');
  if (typeof expectedOrigin !== 'string' || !expectedOrigin) return deny('ORIGIN_REQUIRED');
  if (typeof expectedChallenge !== 'string' || !expectedChallenge) return deny('CHALLENGE_REQUIRED');
  if (!isPlainObject(assertion)) return deny('ASSERTION_REQUIRED');

  const credentialId = assertion.credentialId || assertion.id;
  if (typeof credentialId !== 'string' || !credentialId) return deny('CREDENTIAL_ID_MISSING');

  let loadedStore = store;
  if (!loadedStore) {
    const l = loadCredentialStore(credentialStorePath);
    if (!l.ok) return deny(l.reason);
    loadedStore = l;
  } else if (!loadedStore || !Array.isArray(loadedStore.credentials)) {
    return deny('CREDENTIAL_STORE_INVALID');
  }

  const looked = lookupCredential(loadedStore, credentialId);
  if (!looked.ok) return deny(looked.reason);
  const cred = looked.credential;

  const active = assertCredentialActive(cred, nowMs);
  if (!active.ok) return deny(active.reason, { credential_id: cred.credential_id });

  if (cred.rp_id !== expectedRpId) return deny('RP_ID_MISMATCH', { credential_id: cred.credential_id });

  const clientDataBuf = b64urlToBuf(assertion.clientDataJSON);
  const authDataBuf = b64urlToBuf(assertion.authenticatorData);
  const sigBuf = b64urlToBuf(assertion.signature);
  if (!clientDataBuf) return deny('CLIENT_DATA_INVALID');
  if (!authDataBuf) return deny('AUTHENTICATOR_DATA_INVALID');
  if (!sigBuf) return deny('SIGNATURE_INVALID');

  const parsedClient = parseClientData(clientDataBuf);
  if (!parsedClient) return deny('CLIENT_DATA_JSON_INVALID');
  const cd = parsedClient.obj;

  if (cd.type !== 'webauthn.get') return deny('CLIENT_DATA_TYPE_INVALID');
  if (cd.challenge !== expectedChallenge) return deny('CHALLENGE_MISMATCH');
  if (cd.origin !== expectedOrigin) return deny('ORIGIN_MISMATCH');

  if (requestBinding !== null) {
    if (!isPlainObject(requestBinding)) return deny('REQUEST_BINDING_INVALID');
    // optional request binding hash propagated through challenge/binding object by caller
    for (const [k, v] of Object.entries(requestBinding)) {
      if (cd[k] !== v) return deny('REQUEST_BINDING_MISMATCH', { field: k });
    }
  }

  const ad = parseAuthData(authDataBuf);
  if (!ad) return deny('AUTHENTICATOR_DATA_INVALID');

  const expectedRpHash = sha256(Buffer.from(expectedRpId, 'utf8'));
  if (!timingSafeEqualBuf(ad.rpIdHash, expectedRpHash)) return deny('RP_ID_HASH_MISMATCH');
  if (!ad.up) return deny('USER_PRESENCE_REQUIRED');
  if (requireUserVerification && !ad.uv) return deny('USER_VERIFICATION_REQUIRED');

  // Counter / replay policy
  const storedCount = cred.sign_count || 0;
  const incomingCount = ad.signCount || 0;
  if (allowZeroSignCount && storedCount === 0 && incomingCount === 0) {
    // acceptable for some authenticators; replay protection relies on one-time challenge+audit
  } else {
    if (incomingCount <= storedCount) return deny('SIGN_COUNT_REPLAY', { stored: storedCount, incoming: incomingCount });
  }

  const payload = Buffer.concat([authDataBuf, sha256(clientDataBuf)]);
  const sigOk = verifySignature({ algorithm: cred.algorithm, publicKeyPem: cred.public_key_pem, signature: sigBuf, payload });
  if (!sigOk) return deny('SIGNATURE_INVALID', { credential_id: cred.credential_id });

  return ok({
    credential_id: cred.credential_id,
    owner_ref: cred.owner_ref,
    rp_id: cred.rp_id,
    sign_count: incomingCount,
    uv: ad.uv,
    up: ad.up,
    algorithm: cred.algorithm,
  });
}

export { loadCredentialStore, lookupCredential, assertCredentialActive, validateCredentialRecord };
