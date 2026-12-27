import test from 'node:test'; import assert from 'node:assert/strict';
import { CANONICAL_STATES, TERMINAL_STATES, WORKER_STATE_MAP, TAKEOVER_STATE_MAP, assertTransition } from '../../r72-distributed/src/protocol/task-state.js';
import { BOARD_STATES } from '../task-board.mjs';
import { R72_TO_BOARD, BOARD_TO_R72, toBoardState, toR72State, mapWorkerState, mapTakeoverState, mapRecoveryDecision, assertBoardTransition, STATE_ADAPTER_VERSION } from '../state-adapter.mjs';

test('B08: adapter version + R72->board mapping is total and canonical', () => {
  assert.equal(STATE_ADAPTER_VERSION,'cai-state-adapter-v1');
  for (const s of CANONICAL_STATES) {
    assert.ok(R72_TO_BOARD[s], `missing R72 mapping for ${s}`);
    assert.ok(BOARD_STATES.includes(R72_TO_BOARD[s]), `${s} -> invalid board state ${R72_TO_BOARD[s]}`);
  }
  assert.equal(R72_TO_BOARD.DONE,'DONE_VERIFIED');
  assert.equal(R72_TO_BOARD.QUARANTINED,'BLOCKED');
  assert.equal(R72_TO_BOARD.EXPIRED,'FAILED','expired must be fail-closed terminal, not retryable');
  assert.equal(Object.keys(R72_TO_BOARD).length, CANONICAL_STATES.length);
});

test('B08: board->R72 mapping is total and canonical', () => {
  for (const s of BOARD_STATES) {
    assert.ok(BOARD_TO_R72[s], `missing board mapping for ${s}`);
    assert.ok(CANONICAL_STATES.includes(BOARD_TO_R72[s]), `${s} -> invalid R72 state ${BOARD_TO_R72[s]}`);
  }
  assert.equal(BOARD_TO_R72.DONE_VERIFIED,'DONE');
  assert.equal(BOARD_TO_R72.READY,'DISPATCHED');
  assert.equal(BOARD_TO_R72.RELEASED,'DISPATCHED');
});

test('B08: unknown/legacy input maps fail-closed to UNKNOWN, never to DONE_VERIFIED', () => {
  for (const bad of ['NONSENSE','',null,undefined,123,'done-ish']) {
    assert.equal(toBoardState(bad),'UNKNOWN');
  }
  assert.equal(toBoardState('INTEGRATED'),'DONE_VERIFIED'); // legacy alias only for explicit canonical DONE
  assert.equal(toR72State('NONSENSE'),'UNKNOWN');
});

test('B08: every worker runtime state maps to a valid board state; success is unverified', () => {
  for (const [k,v] of Object.entries(WORKER_STATE_MAP)) {
    const b = mapWorkerState(k);
    assert.ok(BOARD_STATES.includes(b), `${k} -> ${b} not a board state`);
    assert.notEqual(b,'DONE_VERIFIED',`${k} must not bypass verification`);
  }
  assert.equal(mapWorkerState('SUCCEEDED'),'VERIFYING');
  assert.equal(mapWorkerState('CLAIMED'),'CLAIMED');
  assert.equal(mapWorkerState('FENCE_LOST'),'UNKNOWN');
  assert.equal(mapWorkerState('NOT_A_WORKER_STATE'),'UNKNOWN');
});

test('B10: every takeover state maps fail-closed; DONE needs explicit verification', () => {
  for (const k of Object.keys(TAKEOVER_STATE_MAP)) {
    const b = mapTakeoverState(k);
    assert.ok(BOARD_STATES.includes(b), `${k} -> ${b} not a board state`);
    assert.notEqual(b,'DONE_VERIFIED',`${k} must not auto-promote to DONE_VERIFIED`);
  }
  assert.equal(mapTakeoverState('DONE'),'VERIFIED');
  assert.equal(mapTakeoverState('DONE',{verified:true}),'DONE_VERIFIED');
  assert.equal(mapTakeoverState('UNKNOWN'),'BLOCKED');
  assert.equal(mapTakeoverState('INIT'),'RUNNING');
  assert.equal(mapTakeoverState('BOGUS'),'BLOCKED');
});

test('B10: recovery decisions map to quarantine without auto-resume', () => {
  assert.deepEqual(mapRecoveryDecision({action:'QUARANTINE_UNKNOWN',reason:'STALE_FENCING'}), {ok:true,action:'QUARANTINE_UNKNOWN',board_state:'BLOCKED'});
  assert.deepEqual(mapRecoveryDecision({action:'SKIP',reason:'ALREADY_COMPLETED'}), {ok:true,action:'SKIP',board_state:null});
  const bad = mapRecoveryDecision({action:'RESUME'});
  assert.equal(bad.ok,false);
  assert.equal(bad.reason,'UNKNOWN_RECOVERY_ACTION');
});

test('B08/B10: board transition invariants are fail-closed', () => {
  assert.equal(assertBoardTransition('DONE_VERIFIED','RUNNING').reason,'TERMINAL_STATE');
  assert.equal(assertBoardTransition('FAILED','READY').reason,'TERMINAL_STATE');
  assert.equal(assertBoardTransition('RUNNING','DONE_VERIFIED').reason,'VERIFICATION_REQUIRED');
  assert.equal(assertBoardTransition('RUNNING','DONE_VERIFIED',{verified:true,evidence:false}).reason,'EVIDENCE_REQUIRED');
  assert.equal(assertBoardTransition('RUNNING','DONE_VERIFIED',{verified:true,evidence:true}).ok,true);
  assert.equal(assertBoardTransition('UNKNOWN','RUNNING').reason,'RECONCILIATION_REQUIRED');
  assert.equal(assertBoardTransition('UNKNOWN','RUNNING',{reconciled:true}).ok,true);
  assert.equal(assertBoardTransition('BLOCKED','CLAIMED').reason,'RECONCILIATION_REQUIRED');
  assert.equal(assertBoardTransition('READY','RUNNING').ok,true);
  assert.equal(assertBoardTransition('RUNNING','FAILED').ok,true);
  assert.equal(assertBoardTransition('BOGUS','RUNNING').reason,'INVALID_FROM_STATE');
});

test('B08/B10: R72 assertTransition parity for terminal/verification/reconciliation', () => {
  assert.equal(assertTransition('DONE','RUNNING').ok,false);
  assert.equal(assertTransition('RUNNING','DONE').reason,'INVALID_TRANSITION');
  assert.equal(assertTransition('VERIFIED','DONE').reason,'VERIFICATION_REQUIRED');
  assert.equal(assertTransition('VERIFIED','DONE',{verified:true}).ok,true);
  assert.equal(assertTransition('UNKNOWN','RUNNING').reason,'RECONCILIATION_REQUIRED');
  assert.equal(assertTransition('UNKNOWN','RUNNING',{reconciled:true}).reason,'OWNERSHIP_PROOF_REQUIRED');
  assert.equal(assertTransition('UNKNOWN','RUNNING',{reconciled:true,ownershipProven:true}).ok,true);
  for (const t of TERMINAL_STATES) assert.equal(assertTransition(t,'RUNNING').ok,false);
});
