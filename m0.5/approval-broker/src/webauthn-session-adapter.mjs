import crypto from 'node:crypto';
import { verifyWebAuthnAssertion } from './webauthn-verifier.mjs';

function deny(reason, details = {}) {
  return { ok: false, verified: false, decision: 'DENY', reason, activation: false, ...details };
}
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function canonicalize(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'string') return JSON.stringify(value);
  if (t === 'number') {
    if (!Number.isFinite(value)) throw new Error('UNSUPPORTED_NUMBER');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (t === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
  }
  throw new Error(`UNSUPPORTED_TYPE:${t}`);
}
function fingerprint(input) {
  return crypto.createHash('sha256').update(canonicalize(input)).digest('hex');
}

const REQUIRED_REQUEST_FIELDS = ['requestId', 'actionId', 'workspaceId', 'sessionId', 'requesterId', 'policyVersion', 'issuedAt', 'expiresAt'];
const FORBIDDEN_CALLER_FIELDS = ['verified', 'allow', 'ALLOW', 'decision', 'approved', 'proof', 'status'];

export function normalizeSessionRequest(request) {
  if (!isPlainObject(request)) return deny('REQUEST_INVALID');
  for (const f of FORBIDDEN_CALLER_FIELDS) {
    if (f in request) return deny('CALLER_SUPPLIED_DECISION_FORBIDDEN', { field: f });
  }
  for (const f of REQUIRED_REQUEST_FIELDS) {
    if (!(f in request) || request[f] === null || request[f] === undefined || request[f] === '') {
      return deny('REQUEST_BINDING_MISSING', { field: f });
    }
  }
  for (const f of ['requestId', 'actionId', 'workspaceId', 'sessionId', 'requesterId', 'policyVersion']) {
    if (typeof request[f] !== 'string') return deny('REQUEST_BINDING_INVALID', { field: f });
  }
  for (const f of ['issuedAt', 'expiresAt']) {
    if (typeof request[f] !== 'string' || Number.isNaN(Date.parse(request[f]))) return deny('REQUEST_TIME_INVALID', { field: f });
  }
  const issuedAtMs = Date.parse(request.issuedAt);
  const expiresAtMs = Date.parse(request.expiresAt);
  if (expiresAtMs <= issuedAtMs) return deny('REQUEST_EXPIRY_INVALID');
  const paramsFingerprint = typeof request.paramsFingerprint === 'string' && request.paramsFingerprint
    ? request.paramsFingerprint
    : fingerprint(request.params && isPlainObject(request.params) ? request.params : { actionId: request.actionId });
  const normalized = {
    requestId: request.requestId,
    actionId: request.actionId,
    paramsFingerprint,
    workspaceId: request.workspaceId,
    sessionId: request.sessionId,
    requesterId: request.requesterId,
    policyVersion: request.policyVersion,
    issuedAt: request.issuedAt,
    expiresAt: request.expiresAt,
  };
  return { ok: true, request: normalized, requestFingerprint: fingerprint(normalized) };
}

export function createChallengeStore() {
  const challenges = new Map(); // challengeId -> record
  return {
    register(challenge) {
      if (!isPlainObject(challenge)) return { ok: false, reason: 'CHALLENGE_INVALID' };
      const { challengeId, requestFingerprint, expiresAt } = challenge;
      if (typeof challengeId !== 'string' || !challengeId) return { ok: false, reason: 'CHALLENGE_ID_INVALID' };
      if (typeof requestFingerprint !== 'string' || !requestFingerprint) return { ok: false, reason: 'CHALLENGE_BINDING_INVALID' };
      if (typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt))) return { ok: false, reason: 'CHALLENGE_EXPIRY_INVALID' };
      if (challenges.has(challengeId)) return { ok: false, reason: 'CHALLENGE_ALREADY_EXISTS' };
      challenges.set(challengeId, { challengeId, requestFingerprint, expiresAt, used: false, reserved: false, consumedAt: null });
      return { ok: true };
    },
    // Atomic reserve+consume: first caller wins; all others denied.
    consumeOnce({ challengeId, requestFingerprint, nowMs }) {
      if (typeof challengeId !== 'string' || !challengeId) return { ok: false, reason: 'CHALLENGE_ID_INVALID' };
      const rec = challenges.get(challengeId);
      if (!rec) return { ok: false, reason: 'CHALLENGE_UNKNOWN' };
      if (rec.used || rec.reserved) return { ok: false, reason: 'CHALLENGE_REPLAYED' };
      // reserve immediately (atomic in single-threaded JS execution)
      rec.reserved = true;
      rec.used = true;
      rec.consumedAt = new Date(nowMs).toISOString();
      if (rec.requestFingerprint !== requestFingerprint) return { ok: false, reason: 'CHALLENGE_BINDING_MISMATCH' };
      const exp = Date.parse(rec.expiresAt);
      if (!Number.isFinite(exp) || nowMs >= exp) return { ok: false, reason: 'CHALLENGE_EXPIRED' };
      return { ok: true, challenge: { ...rec } };
    },
    get(challengeId) {
      const rec = challenges.get(challengeId);
      return rec ? { ...rec } : null;
    },
  };
}

export function createWebAuthnSessionAdapter({
  verifyFn = verifyWebAuthnAssertion,
  credentialStorePath = null,
  store = null,
  expectedRpId,
  expectedOrigin,
  requireUserVerification = true,
  now = () => Date.now(),
  challengeStore,
  auditSink = null,
  auditRequired = false,
} = {}) {
  if (typeof expectedRpId !== 'string' || !expectedRpId) throw new Error('ADAPTER_RP_ID_REQUIRED');
  if (typeof expectedOrigin !== 'string' || !expectedOrigin) throw new Error('ADAPTER_ORIGIN_REQUIRED');
  if (!challengeStore || typeof challengeStore.consumeOnce !== 'function') throw new Error('ADAPTER_CHALLENGE_STORE_REQUIRED');
  if (typeof verifyFn !== 'function') throw new Error('ADAPTER_VERIFIER_REQUIRED');

  return {
    async verifySessionAssertion({ request, challenge, assertion } = {}) {
      const nowMs = now();
      const audit = async (event) => {
        if (!auditSink) return { ok: !auditRequired, skipped: true };
        try {
          const res = await auditSink(event);
          if (!res || res.ok !== true) return { ok: false, reason: res?.reason || 'AUDIT_WRITE_FAILED' };
          return { ok: true };
        } catch (e) {
          return { ok: false, reason: String(e?.message || e) };
        }
      };

      if (!isPlainObject(challenge)) return deny('CHALLENGE_INVALID');
      if (!isPlainObject(assertion)) return deny('ASSERTION_REQUIRED');
      for (const f of FORBIDDEN_CALLER_FIELDS) {
        if (f in assertion || f in (challenge || {})) return deny('CALLER_SUPPLIED_DECISION_FORBIDDEN', { field: f });
      }

      const norm = normalizeSessionRequest(request);
      if (!norm.ok) return norm;

      const challengeId = typeof challenge.challengeId === 'string' ? challenge.challengeId : null;
      const expectedChallenge = typeof challenge.challengeValue === 'string' ? challenge.challengeValue : null;
      if (!challengeId) return deny('CHALLENGE_ID_INVALID');
      if (!expectedChallenge) return deny('CHALLENGE_VALUE_INVALID');

      // Atomic consume before verification: failed/invalid assertions still consume challenge.
      const consumed = challengeStore.consumeOnce({ challengeId, requestFingerprint: norm.requestFingerprint, nowMs });
      if (!consumed.ok) {
        const a = await audit({ type: 'AUTH_CHALLENGE_CONSUME_DENY', requestId: norm.request.requestId, challengeId, reason: consumed.reason, ts: new Date(nowMs).toISOString() });
        if (auditRequired && !a.ok) return deny('AUDIT_INTEGRITY_FAIL_CLOSED', { auditError: a.reason, reason_original: consumed.reason });
        return deny(consumed.reason, { challengeId });
      }

      // Request expiry
      if (nowMs >= Date.parse(norm.request.expiresAt)) {
        const a = await audit({ type: 'AUTH_REQUEST_EXPIRED', requestId: norm.request.requestId, challengeId, ts: new Date(nowMs).toISOString() });
        if (auditRequired && !a.ok) return deny('AUDIT_INTEGRITY_FAIL_CLOSED', { auditError: a.reason });
        return deny('REQUEST_EXPIRED');
      }

      const result = await verifyFn({
        credentialStorePath,
        store,
        expectedRpId,
        expectedOrigin,
        expectedChallenge,
        requireUserVerification,
        nowMs,
        assertion,
      });

      if (!result || result.verified !== true) {
        const reason = result?.reason || 'WEBAUTHN_VERIFICATION_FAILED';
        const a = await audit({ type: 'AUTH_ASSERTION_REJECTED', requestId: norm.request.requestId, challengeId, reason, credentialId: result?.credential_id || null, ts: new Date(nowMs).toISOString() });
        if (auditRequired && !a.ok) return deny('AUDIT_INTEGRITY_FAIL_CLOSED', { auditError: a.reason, reason_original: reason });
        return deny(reason, { credential_id: result?.credential_id || null });
      }

      const a = await audit({ type: 'AUTH_ASSERTION_VERIFIED', requestId: norm.request.requestId, challengeId, credentialId: result.credential_id || null, ownerRef: result.owner_ref || null, ts: new Date(nowMs).toISOString() });
      if (auditRequired && !a.ok) return deny('AUDIT_INTEGRITY_FAIL_CLOSED', { auditError: a.reason });

      // VERIFIED but NOT ACTIVATED. Never ALLOW.
      return {
        ok: true,
        verified: true,
        decision: 'DENY',
        activation: false,
        reason: 'VERIFIED_NOT_ACTIVATED',
        requestId: norm.request.requestId,
        requestFingerprint: norm.requestFingerprint,
        challengeId,
        credential_id: result.credential_id || null,
        owner_ref: result.owner_ref || null,
      };
    },
  };
}
