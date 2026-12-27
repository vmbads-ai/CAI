// WS673/673A fault-injection fixtures: operation recovery under model
// faults (504/429/cancellation) combined with the context budget guard.
//
// Fixtures 1-5, 12-14 exercise operation-recovery.mjs (pure classification
// over the existing checkpoint/evidence semantics — no new engine, nothing
// executed). Fixtures 6-11 have their DISPATCH-level counterparts in
// ws673a-context-overflow-failover.test.mjs (plugin copy, mocked
// switchModel); here they are mirrored at planning level with the same
// arithmetic as the candidate patch. Fixture 15 (cancellation -> no
// failover) is asserted end-to-end in the WS673A test file.
//
// No inference, no API/model call, live plugin untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OUTCOME, DECISION,
  classifyOperation, planRecovery, verifyWorkspaceDiff,
  reconcileCheckpoint, contextBudget, planScopedChunks,
} from '../operation-recovery.mjs';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHARED = 253140;
const LOCAL_CAP = 8192;

const STEPS = ['shell', 'edit', 'apply', 'verify'];
// Journal reflecting a fault that hit while step `faultIndex` was running
// (-1 = before any side effect). Steps before the fault completed with
// evidence; later steps never started.
function journalAtFault(faultIndex, { checkpointSha = SHA_A } = {}) {
  return STEPS.map((id, i) => {
    if (i < faultIndex) {
      return { id, sideEffect: true, status: 'done', evidence: { sha256: checkpointSha } };
    }
    if (i === faultIndex) return { id, sideEffect: true, status: 'running', started: true };
    return { id, sideEffect: true, status: 'pending' };
  });
}

function snapshot(x) { return JSON.stringify(x); }

test('WS673 fault 1: 504 BEFORE any side effect -> all NOT_STARTED, CONTINUE (safe to run)', () => {
  const ops = journalAtFault(-1);
  const plan = planRecovery({ operations: ops });
  assert.equal(plan.decision, DECISION.CONTINUE, JSON.stringify(plan));
  assert.deepEqual(plan.runNext, ['shell', 'edit', 'apply', 'verify']);
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(plan.replay, []);
});

test('WS673 fault 2: 504 AFTER shell -> INTERRUPTED_WITH_SIDE_EFFECTS, RECOVERY_REQUIRED, no replay', () => {
  const ops = journalAtFault(0); // fault hits while shell is running
  const before = snapshot(ops);
  const plan = planRecovery({ operations: ops });
  assert.equal(plan.decision, DECISION.RECOVERY_REQUIRED, JSON.stringify(plan));
  assert.equal(plan.blocked[0].reason, 'INTERRUPTED_WITH_SIDE_EFFECTS');
  assert.equal(plan.blocked[0].id, 'shell');
  assert.deepEqual(plan.runNext, [], 'nothing may run while the side effect is unproven');
  assert.deepEqual(plan.replay, []);
  assert.equal(snapshot(ops), before, 'planRecovery must not mutate the journal (state preserved on 504)');
});

test('WS673 fault 3: 504 AFTER edit -> edit UNKNOWN, RECOVERY_REQUIRED', () => {
  const plan = planRecovery({ operations: journalAtFault(1) });
  assert.equal(plan.decision, DECISION.RECOVERY_REQUIRED);
  assert.deepEqual(plan.blocked.map((b) => b.id), ['edit']);
  assert.deepEqual(plan.runNext, []);
  assert.deepEqual(plan.completed, ['shell'], 'completed shell stays COMPLETED, never replayed');
});

test('WS673 fault 4: 504 AFTER patch apply but BEFORE verify -> no verify skip, RECOVERY_REQUIRED', () => {
  const plan = planRecovery({ operations: journalAtFault(2) });
  assert.equal(plan.decision, DECISION.RECOVERY_REQUIRED);
  assert.deepEqual(plan.blocked.map((b) => b.id), ['apply']);
  // verify is NOT_STARTED but must not be executed: the applied-but-unverified
  // patch is UNKNOWN, so the whole plan stops for reconciliation.
  assert.deepEqual(plan.runNext, []);
  assert.equal(plan.outcomes.find((o) => o.id === 'verify').outcome, OUTCOME.NOT_STARTED);
});

test('WS673 fault 5: 429 with retry-after before side effects -> state preserved, CONTINUE', () => {
  const ops = journalAtFault(-1);
  const before = snapshot(ops);
  const plan = planRecovery({ operations: ops });
  assert.equal(plan.decision, DECISION.CONTINUE);
  assert.equal(snapshot(ops), before, '429 must not rewrite operation state');
  // A retry-after rest changes nothing about classification: still all safe.
  assert.ok(plan.runNext.includes('shell'));
});

test('WS673 fault 6: context estimate unknown -> CONTEXT_UNKNOWN (never dispatched)', () => {
  const r = contextBudget(0, { cap: 1_000_000, capVerified: true, measured: true });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CONTEXT_UNKNOWN');
  assert.equal(contextBudget(NaN, { cap: 1_000_000 }).code, 'CONTEXT_UNKNOWN');
  assert.equal(contextBudget(SHARED, { cap: 1_000_000, measured: false }).code, 'CONTEXT_UNKNOWN');
  // Unverified cap is equally unprovable.
  assert.equal(contextBudget(1000, { cap: 64000, capVerified: false }).code, 'CONTEXT_UNKNOWN');
});

test('WS673 fault 7: stale context measurement -> treated as not measured -> CONTEXT_UNKNOWN', () => {
  // A measurement from an older prompt never satisfies the guard.
  const stale = contextBudget(SHARED, { cap: 1_000_000, measured: false });
  assert.equal(stale.code, 'CONTEXT_UNKNOWN');
  // The plugin-side twin (measuredSeq != seq rejected) is asserted in
  // ws673a-context-overflow-failover.test.mjs ("stale measurement").
  const plan = planRecovery({ operations: journalAtFault(-1) });
  assert.equal(plan.decision, DECISION.CONTINUE, 'recovery itself stays independent of model context');
});

test('WS673 fault 8: large tool output is counted -> local 8k budget exceeded', () => {
  const toolHeavy = 40000; // tool output alone (tokens) after estimation
  const r = contextBudget(toolHeavy, { cap: LOCAL_CAP, capVerified: true });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CONTEXT_BUDGET_EXCEEDED');
  assert.ok(r.needed > LOCAL_CAP);
});

test('WS673 fault 9: large conversation history -> over budget for small windows', () => {
  const r = contextBudget(SHARED, { cap: 64000, capVerified: true });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CONTEXT_BUDGET_EXCEEDED');
  // …but a 1M FREE window still qualifies with the same margin arithmetic.
  const fits = contextBudget(SHARED, { cap: 1_000_000, capVerified: true });
  assert.equal(fits.ok, true, JSON.stringify(fits));
});

test('WS673 fault 10: local model without enough context is never dispatched', () => {
  const r = contextBudget(SHARED, { cap: LOCAL_CAP, capVerified: true });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CONTEXT_BUDGET_EXCEEDED');
  // Planning mirror: no chunk may target the local model for this context.
  const plan = planScopedChunks({
    files: ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'],
    estimatePerFile: { 'a.js': 60000, 'b.js': 60000, 'c.js': 60000, 'd.js': 60000, 'e.js': SHARED },
    maxFilesPerChunk: 4,
    cap: LOCAL_CAP,
  });
  assert.equal(plan.ok, false);
  assert.ok(plan.chunks.every((c) => c.dispatch === false), 'every chunk must be blocked for an 8k model');
  assert.equal(plan.code, 'CONTEXT_BUDGET_EXCEEDED');
});

test('WS673 fault 11: no FREE/qualifying model -> no dispatch at all', () => {
  // Candidate caps that are all too small (or unverified): every budget check
  // fails, so nothing is dispatched — exactly the fail-closed behaviour.
  const candidates = [
    { key: 'llama-local/qwen2.5-0.5b-instruct-q4km', cap: LOCAL_CAP, capVerified: true },
    { key: 'opencode/anything-free', cap: 64000, capVerified: true },
    { key: 'prov/mystery', cap: 64000, capVerified: false },
  ];
  const results = candidates.map((c) => ({ key: c.key, ...contextBudget(SHARED, c) }));
  assert.ok(results.every((r) => r.ok === false), JSON.stringify(results));
  assert.deepEqual(results.map((r) => r.code), ['CONTEXT_BUDGET_EXCEEDED', 'CONTEXT_BUDGET_EXCEEDED', 'CONTEXT_UNKNOWN']);
  assert.equal(results.some((r) => r.ok), false, 'no dispatch without a qualifying model');
});

test('WS673 fault 12: restart/recovery after checkpoint -> continue at checkpoint, no replay', () => {
  const ops = [
    { id: 'shell', sideEffect: true, status: 'done', evidence: { sha256: SHA_A } },
    { id: 'edit', sideEffect: true, status: 'done', evidence: { sha256: SHA_A } },
    { id: 'apply', sideEffect: true, status: 'pending' }, // after the checkpoint
    { id: 'verify', sideEffect: true, status: 'pending' },
  ];
  const checkpoint = { step: 2, sha256: SHA_A };
  const plan = planRecovery({ operations: ops, checkpoint });
  assert.equal(plan.decision, DECISION.CONTINUE, JSON.stringify(plan));
  assert.deepEqual(plan.runNext, ['apply', 'verify'], 'resume after the checkpoint');
  assert.deepEqual(plan.completed, ['shell', 'edit'], 'checkpointed work is not re-run');
  const rec = reconcileCheckpoint({ checkpoint, operations: ops });
  assert.equal(rec.step, 2);
  assert.equal(rec.advanced, false, 'checkpoint only advances past newly verified patches');
  // A newly verified patch advances it.
  const ops2 = ops.map((o) => (o.id === 'apply' ? { ...o, status: 'done', evidence: { sha256: SHA_B } } : o));
  const rec2 = reconcileCheckpoint({ checkpoint, operations: ops2 });
  assert.equal(rec2.step, 3);
  assert.equal(rec2.advanced, true);
});

test('WS673 fault 13: recovery NEVER replays side effects (COMPLETED and UNKNOWN excluded)', () => {
  const journals = [
    journalAtFault(-1),
    journalAtFault(0),
    journalAtFault(1),
    journalAtFault(2),
    [
      { id: 'shell', sideEffect: true, status: 'done', evidence: { sha256: SHA_A } },
      { id: 'edit', sideEffect: true, status: 'done', evidence: { sha256: SHA_B }, expectedSha256: SHA_A }, // mismatch
      { id: 'apply', sideEffect: true, status: 'pending' },
    ],
  ];
  for (const ops of journals) {
    const plan = planRecovery({ operations: ops });
    assert.deepEqual(plan.replay, [], 'replay must always be empty');
    for (const id of plan.runNext) {
      const op = ops.find((o) => o.id === id);
      assert.equal(op.status, 'pending', `only pending ops may run, got ${id}:${op.status}`);
      assert.notEqual(plan.completed.includes(id), true, `${id} must not be re-executed`);
      assert.ok(!plan.blocked.some((b) => b.id === id), `${id} must not be re-executed (UNKNOWN)`);
    }
  }
  // Evidence mismatch (checkpoint/evidence reconciliation) fails closed.
  const mismatched = journals[4];
  const plan = planRecovery({ operations: mismatched });
  assert.equal(plan.decision, DECISION.RECOVERY_REQUIRED);
  assert.ok(plan.reasons.some((r) => r.includes('EVIDENCE_MISMATCH')));
});

test('WS673 fault 14: diff exists but checkpoint NOT written -> RECOVERY_REQUIRED', () => {
  const ops = journalAtFault(-1); // otherwise perfectly continuable
  const plan = planRecovery({ operations: ops, workspaceDiff: { hasDiff: true, checkpointWritten: false } });
  assert.equal(plan.decision, DECISION.RECOVERY_REQUIRED, JSON.stringify(plan));
  assert.ok(plan.reasons.includes('DIFF_WITHOUT_CHECKPOINT'));
  assert.deepEqual(plan.runNext, []);
  // With the checkpoint written the same journal continues.
  const plan2 = planRecovery({ operations: ops, workspaceDiff: { hasDiff: true, checkpointWritten: true } });
  assert.equal(plan2.decision, DECISION.CONTINUE);
  // Diff verification helper: mismatched evidence fails closed.
  assert.equal(verifyWorkspaceDiff({ expectedSha256: SHA_A, actualSha256: SHA_B }).code, 'DIFF_MISMATCH');
  assert.equal(verifyWorkspaceDiff({ expectedSha256: SHA_A, actualSha256: SHA_A }).ok, true);
  assert.equal(verifyWorkspaceDiff({}).code, 'CONTEXT_UNKNOWN');
});

test('WS673 fault 15: cancellation does not activate failover (end-to-end twin in WS673A test)', () => {
  // The dispatch-level assertion lives in
  // ws673a-context-overflow-failover.test.mjs ("cancellation must not
  // trigger a switch"); here we lock the recovery-side invariant: a
  // cancelled (never started) operation stays NOT_STARTED/CONTINUE and a
  // completed one is never re-run because of a cancellation.
  const ops = [
    { id: 'shell', sideEffect: true, status: 'done', evidence: { sha256: SHA_A } },
    { id: 'edit', sideEffect: true, status: 'pending' },
  ];
  const plan = planRecovery({ operations: ops });
  assert.equal(plan.decision, DECISION.CONTINUE);
  assert.deepEqual(plan.runNext, ['edit']);
  assert.deepEqual(plan.completed, ['shell']);
  assert.deepEqual(plan.replay, []);
});
