import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { signHandoffEnvelope, verifyHandoffEnvelopeAndArtifacts } from './handoff-envelope.js';
import { buildHandoffManifest } from './handoff.js';

export class HandoffReplayStore {
  constructor(file) { this.file = file; this.state = { version: 1, entries: {} }; this._load(); }
  _load() { try { this.state = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.state = { version: 1, entries: {} }; } }
  _save() { fs.mkdirSync(path.dirname(this.file), { recursive: true }); const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2)); fs.renameSync(tmp, this.file); }
  has(handoffId) { return !!this.state.entries[handoffId]; }
  record(handoffId, entry) { if (this.has(handoffId)) return { ok: false, reason: 'REPLAY_HANDOFF_ID' }; this.state.entries[handoffId] = { ...entry, recordedAt: new Date().toISOString() }; this._save(); return { ok: true }; }
  get(handoffId) { return this.state.entries[handoffId] || null; }
}

export function buildAndSignTakeover({ manifest, secret, handoffId, previousFencingToken, nextFencingToken, leaseState, replayNonce }) {
  return signHandoffEnvelope({ manifest, secret, handoffId, previousFencingToken, nextFencingToken, leaseState, replayNonce });
}

export function verifyTakeoverEnvelope({ env, secret, pkgDir, expectedTaskId, expectedDestination, replayStore }) {
  if (replayStore && replayStore.has(env?.handoffId)) return { ok: false, reason: 'REPLAY_HANDOFF_ID' };
  const v = verifyHandoffEnvelopeAndArtifacts({ env, secret, pkgDir, expectedTaskId, expectedDestination });
  return v;
}

export function takeoverStateMachine(state) {
  // explicit states: INIT -> ENVELOPE_VERIFIED -> ARTIFACTS_VERIFIED -> OLD_OWNER_FENCED -> NEW_OWNER_ACQUIRED -> CONTINUED -> DONE
  // fail-closed terminal: UNKNOWN, REJECTED, FAILED
  const allowed = {
    INIT: ['ENVELOPE_VERIFIED','REJECTED','UNKNOWN'],
    ENVELOPE_VERIFIED: ['ARTIFACTS_VERIFIED','REJECTED','UNKNOWN'],
    ARTIFACTS_VERIFIED: ['OLD_OWNER_FENCED','REJECTED','UNKNOWN'],
    OLD_OWNER_FENCED: ['NEW_OWNER_ACQUIRED','UNKNOWN','FAILED'],
    NEW_OWNER_ACQUIRED: ['CONTINUED','UNKNOWN','FAILED'],
    CONTINUED: ['DONE','UNKNOWN','FAILED'],
    DONE: [], REJECTED: [], FAILED: [], UNKNOWN: []
  };
  return {
    state,
    can(to) { return (allowed[state] || []).includes(to); },
    transition(to, meta = {}) { if (!(allowed[state] || []).includes(to)) return { ok: false, reason: 'INVALID_TRANSITION', from: state, to }; state = to; return { ok: true, state, ...meta }; },
    getState() { return state; }
  };
}

/**
 * Coordinator-controlled takeover. All external effects injected for testability.
 * This is the real integration path: sign/verify envelope, verify artifacts, fence old owner,
 * acquire new ownership, continue only unfinished work.
 */
export async function executeTakeover({
  taskId, handoffId, expectedDestination = 'macbox-coordinator',
  pkgDir, manifest, secret,
  previousFencingToken, nextFencingToken, leaseState,
  replayStore,
  fenceOldOwner,           // async ({taskId, previousFencingToken, nextFencingToken}) => {ok, evidence}
  acquireNewOwnership,     // async ({taskId, handoffId, nextFencingToken}) => {ok, evidence}
  continueUnfinishedWork,  // async ({taskId, checkpoint, unfinished}) => {ok, evidence}
  writeAudit,              // async (event) => void
}) {
  const sm = takeoverStateMachine('INIT');
  const audit = async (event, data = {}) => { if (writeAudit) await writeAudit({ ts: new Date().toISOString(), taskId, handoffId, event, state: sm.getState(), ...data }); };
  await audit('TAKEOVER_INIT');
  if (replayStore && replayStore.has(handoffId)) { sm.transition('REJECTED'); await audit('REJECTED', { reason: 'REPLAY_HANDOFF_ID' }); return { ok: false, reason: 'REPLAY_HANDOFF_ID', state: sm.getState() }; }
  if (!Number.isInteger(nextFencingToken) || !Number.isInteger(previousFencingToken) || nextFencingToken <= previousFencingToken) {
    sm.transition('REJECTED'); await audit('REJECTED', { reason: 'BAD_FENCING' }); return { ok: false, reason: 'BAD_FENCING', state: sm.getState() };
  }

  let env;
  try {
    env = buildAndSignTakeover({ manifest, secret, handoffId, previousFencingToken, nextFencingToken, leaseState });
  } catch (e) {
    sm.transition('REJECTED'); await audit('REJECTED', { reason: 'SIGN_FAILED', error: String(e.message || e) }); return { ok: false, reason: 'SIGN_FAILED', state: sm.getState() };
  }

  const v = verifyTakeoverEnvelope({ env, secret, pkgDir, expectedTaskId: taskId, expectedDestination, replayStore });
  if (!v.ok) { sm.transition('REJECTED'); await audit('REJECTED', { reason: v.reason, errors: v.errors }); return { ok: false, reason: v.reason, errors: v.errors, state: sm.getState() }; }
  sm.transition('ENVELOPE_VERIFIED'); await audit('ENVELOPE_VERIFIED');
  sm.transition('ARTIFACTS_VERIFIED'); await audit('ARTIFACTS_VERIFIED');

  // reserve replay id before fencing to prevent duplicate continuation
  if (replayStore) {
    const rec = replayStore.record(handoffId, { taskId, state: 'IN_PROGRESS', nextFencingToken });
    if (!rec.ok) { sm.transition('REJECTED'); await audit('REJECTED', { reason: rec.reason }); return { ok: false, reason: rec.reason, state: sm.getState() }; }
  }

  const fenced = await fenceOldOwner({ taskId, previousFencingToken, nextFencingToken });
  if (!fenced?.ok) {
    if (replayStore) { const e = replayStore.get(handoffId); if (e) { e.state = 'UNKNOWN'; replayStore._save(); } }
    sm.transition('UNKNOWN'); await audit('UNKNOWN', { reason: 'FENCE_FAILED', evidence: fenced });
    return { ok: false, reason: 'FENCE_FAILED', state: sm.getState(), evidence: fenced };
  }
  sm.transition('OLD_OWNER_FENCED'); await audit('OLD_OWNER_FENCED', { evidence: fenced });

  const acquired = await acquireNewOwnership({ taskId, handoffId, nextFencingToken });
  if (!acquired?.ok) {
    sm.transition('UNKNOWN'); await audit('UNKNOWN', { reason: 'ACQUIRE_FAILED', evidence: acquired });
    return { ok: false, reason: 'ACQUIRE_FAILED', state: sm.getState(), evidence: acquired };
  }
  sm.transition('NEW_OWNER_ACQUIRED'); await audit('NEW_OWNER_ACQUIRED', { evidence: acquired });

  const checkpoint = manifest.checkpoint || {};
  const unfinished = Array.isArray(checkpoint.unfinished) ? checkpoint.unfinished : [];
  const continued = await continueUnfinishedWork({ taskId, checkpoint, unfinished, manifest });
  if (!continued?.ok) {
    sm.transition('FAILED'); await audit('FAILED', { reason: 'CONTINUE_FAILED', evidence: continued });
    return { ok: false, reason: 'CONTINUE_FAILED', state: sm.getState(), evidence: continued };
  }
  sm.transition('CONTINUED'); await audit('CONTINUED', { evidence: continued });
  sm.transition('DONE'); await audit('DONE');
  if (replayStore) { const e = replayStore.get(handoffId); if (e) { e.state = 'DONE'; replayStore._save(); } }
  return { ok: true, state: sm.getState(), handoffId, taskId, nextFencingToken, envelope: env };
}
