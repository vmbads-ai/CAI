/**
 * Canonical task-state contract for CAI M0.5 distributed runtime.
 * Shared by: r72 dispatcher/scheduler/collector, TVBox worker, r77 handoff/takeover, recovery, audit.
 *
 * Design goals: explicit transitions, fail-closed unknown ownership, idempotent completion,
 * no blind retry on uncertain outcome, stale worker cannot mutate state/artifacts.
 */

export const TASK_STATE_VERSION = 'm0.5-task-state-v1';

export const CANONICAL_STATES = Object.freeze([
  'CREATED',      // task validated and persisted, not dispatched
  'DISPATCHED',   // sent to worker transport; ack may be pending
  'ACCEPTED',     // worker acknowledged receipt/ownership intent
  'RUNNING',      // worker actively executing under valid lease/fencing
  'COMPLETED',    // worker finished execution, artifacts produced locally
  'COLLECTED',    // coordinator collected artifacts
  'VERIFIED',     // artifacts/checksums/manifest verified by coordinator
  'DONE',         // terminal success: verified and durably recorded
  'FAILED',       // terminal failure with evidence
  'CANCELLED',    // terminal cancellation by authorized actor
  'EXPIRED',      // terminal timeout/lease expiry resolved as expired
  'REJECTED',     // terminal rejection (validation/auth/integrity)
  'UNKNOWN',      // non-terminal fail-closed uncertainty; requires reconciliation
  'QUARANTINED',  // non-terminal isolation; requires manual/controlled reconciliation
]);

export const TERMINAL_STATES = Object.freeze(new Set(['DONE','FAILED','CANCELLED','EXPIRED','REJECTED']));
// INTEGRATED/REVIEWED kept as legacy aliases mapped to VERIFIED/DONE for backward compat
export const LEGACY_STATE_ALIASES = Object.freeze({
  REVIEWED: 'VERIFIED',
  INTEGRATED: 'DONE',
});

export function normalizeState(state) {
  if (typeof state !== 'string') return null;
  const s = state.toUpperCase().trim();
  return LEGACY_STATE_ALIASES[s] || s;
}

export function isCanonicalState(state) {
  return CANONICAL_STATES.includes(normalizeState(state));
}

export function isTerminalState(state) {
  return TERMINAL_STATES.has(normalizeState(state));
}

// Allowed transitions. UNKNOWN/QUARANTINED can be reconciled to explicit states only with evidence.
export const ALLOWED_TRANSITIONS = Object.freeze({
  CREATED:     ['DISPATCHED','CANCELLED','EXPIRED','REJECTED','FAILED'],
  DISPATCHED:  ['ACCEPTED','RUNNING','FAILED','CANCELLED','EXPIRED','REJECTED','UNKNOWN'],
  ACCEPTED:    ['RUNNING','FAILED','CANCELLED','EXPIRED','REJECTED','UNKNOWN'],
  RUNNING:     ['COMPLETED','FAILED','CANCELLED','EXPIRED','REJECTED','UNKNOWN','QUARANTINED'],
  COMPLETED:   ['COLLECTED','VERIFIED','FAILED','REJECTED','UNKNOWN','QUARANTINED'],
  COLLECTED:   ['VERIFIED','FAILED','REJECTED','UNKNOWN','QUARANTINED'],
  VERIFIED:    ['DONE','FAILED','REJECTED','UNKNOWN'],
  DONE:        [], // terminal; no re-execution
  FAILED:      [],
  CANCELLED:   [],
  EXPIRED:     [],
  REJECTED:    [],
  UNKNOWN:     ['DISPATCHED','ACCEPTED','RUNNING','COMPLETED','COLLECTED','VERIFIED','DONE','FAILED','CANCELLED','EXPIRED','REJECTED','QUARANTINED'],
  QUARANTINED: ['UNKNOWN','FAILED','CANCELLED','REJECTED'],
});

export function isTransitionAllowed(from, to) {
  const f = normalizeState(from); const t = normalizeState(to);
  return !!(f && t && ALLOWED_TRANSITIONS[f] && ALLOWED_TRANSITIONS[f].includes(t));
}

export function assertTransition(from, to, meta = {}) {
  const f = normalizeState(from); const t = normalizeState(to);
  if (!isCanonicalState(f)) return { ok: false, reason: 'INVALID_FROM_STATE', from, to };
  if (!isCanonicalState(t)) return { ok: false, reason: 'INVALID_TO_STATE', from, to };
  if (f === t) return { ok: true, idempotent: true, from: f, to: t };
  if (isTerminalState(f)) return { ok: false, reason: 'TERMINAL_STATE', from: f, to: t };
  if (!isTransitionAllowed(f, t)) return { ok: false, reason: 'INVALID_TRANSITION', from: f, to: t };
  // Fail-closed: transitions out of UNKNOWN/QUARANTINED require reconciliation evidence
  if ((f === 'UNKNOWN' || f === 'QUARANTINED') && !meta.reconciled) {
    return { ok: false, reason: 'RECONCILIATION_REQUIRED', from: f, to: t };
  }
  // Completion requires verification evidence
  if (t === 'DONE' && !meta.verified) {
    return { ok: false, reason: 'VERIFICATION_REQUIRED', from: f, to: t };
  }
  // No blind retry from uncertain execution
  if ((f === 'UNKNOWN' || f === 'QUARANTINED') && ['DISPATCHED','RUNNING','ACCEPTED'].includes(t) && !meta.ownershipProven) {
    return { ok: false, reason: 'OWNERSHIP_PROOF_REQUIRED', from: f, to: t };
  }
  return { ok: true, idempotent: false, from: f, to: t };
}

// Worker runtime state mapping (TVBox task-worker.sh implicit states)
export const WORKER_STATE_MAP = Object.freeze({
  PENDING: 'DISPATCHED',    // file in pending queue, not yet claimed
  CLAIMED: 'ACCEPTED',      // ownership acquired, pre-dispatch guard passed
  RUNNING: 'RUNNING',
  SUCCEEDED: 'COMPLETED',
  ARTIFACTS_WRITTEN: 'COMPLETED',
  COLLECTED: 'COLLECTED',
  FAILED: 'FAILED',
  QUARANTINED: 'QUARANTINED',
  UNKNOWN: 'UNKNOWN',
  ORPHANED: 'UNKNOWN',
  FENCE_LOST: 'UNKNOWN',
});

// Handoff takeover state mapping
export const TAKEOVER_STATE_MAP = Object.freeze({
  INIT: 'RUNNING',                // takeover initiated while task is in-flight/uncertain
  ENVELOPE_VERIFIED: 'RUNNING',
  ARTIFACTS_VERIFIED: 'RUNNING',
  OLD_OWNER_FENCED: 'RUNNING',
  NEW_OWNER_ACQUIRED: 'RUNNING',
  CONTINUED: 'RUNNING',
  DONE: 'DONE',
  REJECTED: 'REJECTED',
  FAILED: 'FAILED',
  UNKNOWN: 'UNKNOWN',
});

// Recovery decision mapping
export const RECOVERY_ACTION_MAP = Object.freeze({
  SKIP: 'NO_CHANGE',
  QUARANTINE_UNKNOWN: 'UNKNOWN',
  QUARANTINE: 'QUARANTINED',
  RESUME: 'RUNNING', // only when ownership/fencing/checkpoint proven
  FAIL: 'FAILED',
});

export function mapWorkerState(workerState) {
  const k = String(workerState || '').toUpperCase().trim();
  return WORKER_STATE_MAP[k] || null;
}
export function mapTakeoverState(takeoverState) {
  const k = String(takeoverState || '').toUpperCase().trim();
  return TAKEOVER_STATE_MAP[k] || null;
}

export const OWNERSHIP_RULES = Object.freeze({
  requireFencingToken: true,
  requireLeaseForWrite: true,
  staleWriterMustFailClosed: true,
  uncertainOwnershipState: 'UNKNOWN',
  takeoverRequiresVerifiedEnvelope: true,
  takeoverRequiresArtifactVerification: true,
  takeoverRequiresOldOwnerFenceOrProof: true,
});

export const RETRY_RULES = Object.freeze({
  maxRetriesDefault: 2,
  maxRetriesHardCap: 5,
  noBlindRetryOnUnknown: true,
  noRetryOnTerminal: true,
  retryRequiresOwnershipProofAfterUnknown: true,
  retryRequiresIdempotencyKey: true,
});

export const CHECKPOINT_RULES = Object.freeze({
  resumeOnlyUnfinishedCheckpoints: true,
  checkpointRequiresOwnershipProof: true,
  completedCheckpointMustNotRerun: true,
  checkpointStateMustBeDurable: true,
});

export function canExecute({ state, ownerId, leaseValid, fencingValid, reconciled = false }) {
  const s = normalizeState(state);
  if (TERMINAL_STATES.has(s)) return { ok: false, reason: 'TERMINAL_STATE' };
  if (s === 'UNKNOWN' || s === 'QUARANTINED') {
    if (!reconciled) return { ok: false, reason: 'RECONCILIATION_REQUIRED' };
  }
  if (!ownerId) return { ok: false, reason: 'OWNERSHIP_REQUIRED' };
  if (!leaseValid) return { ok: false, reason: 'LEASE_INVALID' };
  if (!fencingValid) return { ok: false, reason: 'FENCING_INVALID' };
  return { ok: true };
}

export function completionAllowed({ state, artifactsVerified, checksumVerified, ownershipValid }) {
  const s = normalizeState(state);
  if (TERMINAL_STATES.has(s)) return { ok: false, reason: 'ALREADY_TERMINAL' };
  if (!ownershipValid) return { ok: false, reason: 'OWNERSHIP_INVALID' };
  if (!artifactsVerified) return { ok: false, reason: 'ARTIFACTS_NOT_VERIFIED' };
  if (!checksumVerified) return { ok: false, reason: 'CHECKSUM_NOT_VERIFIED' };
  if (!['COMPLETED','COLLECTED','VERIFIED','RUNNING','ACCEPTED','DISPATCHED'].includes(s) && s !== 'UNKNOWN') {
    return { ok: false, reason: 'INVALID_COMPLETION_SOURCE_STATE' };
  }
  return { ok: true };
}
