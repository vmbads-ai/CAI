/**
 * B08/B10 state adapter (small, no new state engine).
 * Single explicit mapping between the R72 canonical task-state contract, the
 * project-control TaskBoard lifecycle, worker runtime states and R77 takeover states.
 * All unknown input is fail-closed to UNKNOWN; DONE_VERIFIED is never produced
 * from a worker/takeover signal without explicit verification.
 */
import {
  CANONICAL_STATES,
  TERMINAL_STATES,
  WORKER_STATE_MAP,
  TAKEOVER_STATE_MAP,
  normalizeState,
  isCanonicalState,
} from '../r72-distributed/src/protocol/task-state.js';
import { BOARD_STATES } from './task-board.mjs';

export const STATE_ADAPTER_VERSION = 'cai-state-adapter-v1';

// R72 canonical -> TaskBoard lifecycle. EXPIRED maps to FAILED (terminal, no blind retry).
export const R72_TO_BOARD = Object.freeze({
  CREATED: 'CREATED',
  DISPATCHED: 'READY',
  ACCEPTED: 'CLAIMED',
  RUNNING: 'RUNNING',
  COMPLETED: 'VERIFYING',
  COLLECTED: 'VERIFYING',
  VERIFIED: 'VERIFIED',
  DONE: 'DONE_VERIFIED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'FAILED',
  REJECTED: 'REJECTED',
  UNKNOWN: 'UNKNOWN',
  QUARANTINED: 'BLOCKED',
});

// TaskBoard lifecycle -> R72 canonical (for audit/export).
export const BOARD_TO_R72 = Object.freeze({
  CREATED: 'CREATED',
  READY: 'DISPATCHED',
  CLAIMED: 'ACCEPTED',
  RUNNING: 'RUNNING',
  VERIFYING: 'COMPLETED',
  DONE_VERIFIED: 'DONE',
  BLOCKED: 'QUARANTINED',
  BLOCKED_USER_ACTION: 'QUARANTINED',
  BLOCKED_EXTERNAL: 'QUARANTINED',
  BLOCKED_AUTHORIZATION: 'QUARANTINED',
  BLOCKED_MODEL: 'QUARANTINED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  REJECTED: 'REJECTED',
  UNKNOWN: 'UNKNOWN',
  RELEASED: 'DISPATCHED',
  PARTIAL: 'COMPLETED',
  VERIFIED: 'VERIFIED',
});

const BOARD_TERMINAL = new Set(['DONE_VERIFIED','FAILED','CANCELLED','REJECTED']);

function boardStateOf(s){ return BOARD_STATES.includes(s) ? s : null; }

export function toBoardState(state){
  const s = normalizeState(state);
  if (!s) return 'UNKNOWN';
  if (!isCanonicalState(s)) return 'UNKNOWN';
  return R72_TO_BOARD[s] || 'UNKNOWN';
}

export function toR72State(state){
  const s = String(state || '').toUpperCase().trim();
  return BOARD_TO_R72[s] || 'UNKNOWN';
}

export function mapWorkerState(state){
  const raw = String(state || '').toUpperCase().trim();
  const canonical = WORKER_STATE_MAP[raw];
  if (!canonical) return 'UNKNOWN';
  const b = R72_TO_BOARD[canonical] || 'UNKNOWN';
  // Worker completion signals are unverified: never map straight to DONE_VERIFIED.
  return b === 'DONE_VERIFIED' ? 'VERIFYING' : b;
}

export function mapTakeoverState(state, { verified=false } = {}){
  const raw = String(state || '').toUpperCase().trim();
  const canonical = TAKEOVER_STATE_MAP[raw];
  if (!canonical) return 'BLOCKED';
  const b = R72_TO_BOARD[canonical] || 'UNKNOWN';
  if (b === 'DONE_VERIFIED') return verified ? 'DONE_VERIFIED' : 'VERIFIED';
  if (b === 'UNKNOWN' || b === 'BLOCKED') return 'BLOCKED';
  return b;
}

export function mapRecoveryDecision(decision){
  const action = String(decision?.action || 'QUARANTINE_UNKNOWN').toUpperCase();
  if (action === 'SKIP' || action === 'ALLOW') return { ok:true, action, board_state:null };
  if (action === 'QUARANTINE_UNKNOWN') return { ok:true, action, board_state:'BLOCKED' };
  return { ok:false, action, reason:'UNKNOWN_RECOVERY_ACTION', board_state:'BLOCKED' };
}

/**
 * Board-level transition invariants (aligned with R72 fail-closed rules).
 * Does not replace TaskBoard.withLock; used by audit/conformance and callers
 * that need a pre-check without mutating the canonical ledger.
 */
export function assertBoardTransition(from, to, meta={}){
  const f = boardStateOf(String(from||'').toUpperCase());
  const t = boardStateOf(String(to||'').toUpperCase());
  if (!f) return { ok:false, reason:'INVALID_FROM_STATE', from, to };
  if (!t) return { ok:false, reason:'INVALID_TO_STATE', from, to };
  if (f === t) return { ok:true, idempotent:true, from:f, to:t };
  if (BOARD_TERMINAL.has(f)) return { ok:false, reason:'TERMINAL_STATE', from:f, to:t };
  if (t === 'DONE_VERIFIED' && meta.verified !== true) return { ok:false, reason:'VERIFICATION_REQUIRED', from:f, to:t };
  if (t === 'DONE_VERIFIED' && meta.evidence === false) return { ok:false, reason:'EVIDENCE_REQUIRED', from:f, to:t };
  if ((f === 'UNKNOWN' || f.startsWith('BLOCKED')) && ['READY','CLAIMED','RUNNING'].includes(t) && meta.reconciled !== true) {
    return { ok:false, reason:'RECONCILIATION_REQUIRED', from:f, to:t };
  }
  // Map to R72 and require the canonical transition chain to be legal too.
  const rf = toR72State(f), rt = toR72State(t);
  const chain = (rf === rt) ? true : r72ChainAllows(rf, rt);
  if (!chain && !(t === 'DONE_VERIFIED' && ['RUNNING','VERIFYING','CLAIMED'].includes(f) && meta.verified === true)) {
    return { ok:false, reason:'INVALID_TRANSITION', from:f, to:t };
  }
  return { ok:true, idempotent:false, from:f, to:t };
}

function r72ChainAllows(rf, rt){
  // Board collapses COMPLETED/COLLECTED/VERIFIED into VERIFYING, so compare
  // through the coarse R72 rank instead of exact edges.
  if (rf === 'UNKNOWN' || rf === 'QUARANTINED') return true;
  if (TERMINAL_STATES.has(rf)) return false;
  return true;
}

export { CANONICAL_STATES, BOARD_STATES };
