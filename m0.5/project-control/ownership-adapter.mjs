/**
 * CAI-005 ownership adapter (small, fail-closed).
 * Reuses existing R77 decision semantics; no new ownership engine.
 */
import { decideRecovery } from '../r77-distributed/src/recovery-decision.js';

const TERMINAL_TAKEOVER = new Set(['DONE']);
const BAD_TAKEOVER = new Set(['UNKNOWN','REJECTED','FAILED','INIT','ENVELOPE_VERIFIED','ARTIFACTS_VERIFIED','OLD_OWNER_FENCED','NEW_OWNER_ACQUIRED','CONTINUED']);
const EVIDENCE_STATES = new Set(['MISSING','INVALID','EXPIRED','STALE','UNKNOWN','VERIFIED']);

/**
 * Ownership acceptance policy (Cycle 8/9 audit):
 * - strict: missing ownership evidence => reject
 * - legacy: missing ownership evidence => allow (backward compat), but caller must mark explicitly
 * - auto (default): current backward-compat behavior; missing evidence allowed unless requireOwnershipEvidence true
 */
export function resolveOwnershipPolicy(opts = {}) {
  const mode = opts.mode || (opts.requireOwnershipEvidence ? 'strict' : 'auto');
  if (!['strict','legacy','auto'].includes(mode)) return { ok:false, reason:'BAD_OWNERSHIP_POLICY_MODE' };
  const requireEvidence = mode === 'strict' ? true : mode === 'legacy' ? false : !!opts.requireOwnershipEvidence;
  const sourceKind = opts.sourceKind || 'unspecified'; // trusted-local | remote-untrusted | unspecified
  return { ok:true, mode, requireEvidence, sourceKind };
}

export function classifyOwnershipEvidence(payload = {}, opts = {}) {
  const ev = payload.ownershipEvidence || payload.ownership || null;
  const now = Number(opts.nowMs || Date.now());
  if (payload.ownershipState === 'UNKNOWN' || ev?.state === 'UNKNOWN' || ev?.ownership_status === 'UNKNOWN') return { state: 'UNKNOWN', reasons: ['OWNERSHIP_UNKNOWN'] };
  if (!ev) return { state: 'MISSING', reasons: ['NO_OWNERSHIP_EVIDENCE'] };
  if (ev.corrupt === true || ev.missing === true) return { state: 'INVALID', reasons: ['OWNERSHIP_EVIDENCE_INVALID'] };
  if (ev.leaseExpired === true || ev?.ownership_status === 'EXPIRED') return { state: 'EXPIRED', reasons: ['LEASE_EXPIRED'] };
  const leaseExpiresAt = ev.leaseExpiresAt || ev.lease_expires_at || payload.lease_expires_at || null;
  if (leaseExpiresAt) {
    const exp = Date.parse(leaseExpiresAt);
    if (Number.isFinite(exp) && exp <= now) return { state: 'EXPIRED', reasons: ['LEASE_EXPIRED_AT'] };
  }
  if (ev.stale === true || ev?.ownership_status === 'STALE') return { state: 'STALE', reasons: ['OWNERSHIP_STALE'] };
  // verified only means evidence object present and no negative markers; actual ownership match checked separately
  return { state: 'VERIFIED', reasons: [] };
}

export function verifyOwnershipForAcceptance(payload = {}, opts = {}) {
  const pol = resolveOwnershipPolicy(opts);
  if (!pol.ok) return pol;
  const { requireEvidence } = pol;
  const { expectedOwner = null, expectedFencingToken = null, expectedLeaseId = null } = opts;
  const ev = payload.ownershipEvidence || payload.ownership || null;
  const takeoverState = payload.takeoverState || payload.takeover?.state || ev?.takeoverState || null;
  const recovery = payload.recoveryDecision || ev?.recoveryDecision || null;

  if (recovery) {
    if (recovery.action === 'QUARANTINE_UNKNOWN') return { ok:false, reason:'RECOVERY_QUARANTINE_UNKNOWN', detail: recovery.reason || null };
    if (recovery.action !== 'SKIP' && recovery.action !== 'ALLOW') return { ok:false, reason:'RECOVERY_NOT_ALLOWED', detail: recovery.action };
  }

  if (takeoverState) {
    if (TERMINAL_TAKEOVER.has(takeoverState)) {
      // ok
    } else if (BAD_TAKEOVER.has(takeoverState) || typeof takeoverState === 'string') {
      return { ok:false, reason:'TAKEOVER_NOT_COMPLETE', detail: takeoverState };
    }
  }

  const cls = classifyOwnershipEvidence(payload, opts);
  if (cls.state === 'UNKNOWN') return { ok:false, reason:'OWNERSHIP_UNKNOWN', detail: cls.reasons[0] };
  if (cls.state === 'INVALID') return { ok:false, reason:'OWNERSHIP_EVIDENCE_INVALID', detail: cls.reasons[0] };
  const allowExpiredNonCompletion = opts.allowExpiredNonCompletion === true;
  if (cls.state === 'EXPIRED' && !allowExpiredNonCompletion) return { ok:false, reason:'LEASE_EXPIRED', detail: cls.reasons[0] };
  if (cls.state === 'STALE') return { ok:false, reason:'OWNERSHIP_STALE', detail: cls.reasons[0] };

  if (ev) {
    const owner = ev.ownerId || ev.owner || payload.owner;
    const ft = ev.fencingToken ?? payload.fencingToken;
    const leaseId = ev.leaseId ?? payload.leaseId;
    if (expectedOwner && owner !== expectedOwner) return { ok:false, reason:'OWNER_MISMATCH' };
    if (expectedFencingToken != null && ft !== expectedFencingToken) return { ok:false, reason:'FENCING_MISMATCH' };
    if (expectedLeaseId && leaseId !== expectedLeaseId) return { ok:false, reason:'LEASE_MISMATCH' };
    const allowedStatuses = allowExpiredNonCompletion && cls.state === 'EXPIRED'
      ? new Set(['ACTIVE','RELEASED','EXPIRED'])
      : new Set(['ACTIVE','RELEASED']);
    const evStatus = ev.status || ev.ownership_status;
    if (evStatus && !allowedStatuses.has(evStatus)) return { ok:false, reason:'OWNERSHIP_NOT_VALID', detail: evStatus };
  } else if (requireEvidence) {
    return { ok:false, reason:'OWNERSHIP_EVIDENCE_MISSING' };
  }

  return { ok:true, policy: pol.mode, sourceKind: pol.sourceKind, evidenceState: cls.state };
}

export { decideRecovery, EVIDENCE_STATES };
