// WS656 (CAI-WORK-656-RESOURCE-POLICY-DISPATCH-READINESS): fixture
// validation of the dispatch integration design -- real coordinator
// timeout semantics on an isolated ledger, the policy checker's
// tier/split decisions, and a test-local dispatch harness prototype
// (deadline + one redispatch + user-cancel stop) built only from
// existing primitives. No inference is run; executors are stubs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluateLocalAssignment, evaluateHostedFreeEligibility, POLICY } from '../local-resource-policy.mjs';
import { estimateContextRequired } from '../task-intelligence-router.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { TaskBoard } from '../task-board.mjs';
import { classifyRunResult } from '../cai-runner.mjs';

const HERE_DIR = path.dirname(new URL(import.meta.url).pathname);

// ---- Fixture prototype of the proposed integration point ----
// Coordinator pre-dispatch: evaluateLocalAssignment (policy gate).
// Attempt: executor(task, {signal}) with deadline = policy timeout;
// the coordinator's own execTimeoutMs is the backstop set slightly
// above the runner deadline. Timeout -> checkpoint retained, at most
// ONE redispatch to the next eligible model. User cancellation
// (err.code === 'USER_CANCEL') stops immediately with no failover.
async function dispatchWithPolicy({ taskType, estimateTokens, fileCount, checkpoint, candidates, runAttempt }) {
  let redispatches = 0;
  let lastReason = null;
  for (const model of candidates) {
    const gate = evaluateLocalAssignment({
      taskType, estimateTokens, fileCount, checkpoint,
      model: { servingContext: model.servingContext, hasCleanPassForTask: model.hasCleanPassForTask },
    });
    if (!gate.ok) { lastReason = gate.reason; continue; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('EXEC_TIMEOUT')), gate.timeout_ms);
    try {
      const value = await runAttempt(model, { signal: controller.signal, timeoutMs: gate.timeout_ms });
      clearTimeout(timer);
      return { ok: true, model: model.ref, redispatches, checkpoint: gate.checkpoint, value };
    } catch (e) {
      clearTimeout(timer);
      if (e?.code === 'USER_CANCEL') {
        return { ok: false, reason: 'USER_CANCELLED', redispatches, checkpoint: gate.checkpoint, failover: false };
      }
      lastReason = e?.code || 'ATTEMPT_FAILED';
      if (redispatches >= POLICY.maxRedispatches) break;
      redispatches += 1;
    }
  }
  return { ok: false, reason: lastReason || 'NO_ELIGIBLE_MODEL', redispatches, checkpoint: checkpoint ?? null };
}

function makeBoard(t) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws656-board-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const checkpoint = { phase: 'half-done', step: 2 };
  new TaskBoard(ledgerPath).save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now,
    tasks: [{
      task_id: 'WS656-1', title: 'fixture task', description: 'dispatch fixture',
      work_package: 'LOCAL-MVP', priority: 'P2', kind: 'coding', task_class: 'LIGHT',
      estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
      dependencies: [], assigned_to: 'AUTO', owner: null, required_capabilities: [],
      required_tools: [], required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
      acceptance_criteria: 'fixture acceptance', risk_level: 'LOW',
      lease_id: null, lease_expires_at: null, heartbeat_at: null, attempt_count: 0,
      checkpoint, outputs: [], evidence: [], tests: [],
      created_at: now, updated_at: now, completed_at: null,
      state: 'READY', legacy_state: 'READY', history: [{ at: now, event: 'SUBMITTED', actor: 'ws656-fixture' }],
    }],
  });
  return { ws, ledgerPath, checkpoint };
}

test('WS656 real coordinator: execTimeoutMs backstop fires, task goes UNKNOWN (never DONE), checkpoint preserved', async (t) => {
  const { ledgerPath, checkpoint } = makeBoard(t);
  const executor = async (task, lease, ctx) => new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('executor hung beyond deadline')), 5000);
    ctx.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('EXEC_TIMEOUT'), { code: 'EXEC_TIMEOUT' })); }, { once: true });
  });
  const cycle = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'ws656-coordinator', ctx: {}, maxTasks: 1,
    executor,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS656_FIXTURE_STUB' }),
    execTimeoutMs: 80,
    evidenceRoot: path.dirname(ledgerPath),
  });
  assert.equal(cycle.results[0].action, 'UNKNOWN');
  assert.equal(cycle.results[0].reason, 'EXEC_TIMEOUT');
  const row = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'WS656-1');
  assert.notEqual(row.state, 'DONE_VERIFIED');
  assert.deepEqual(row.checkpoint, checkpoint, 'checkpoint must survive a timeout');
  assert.ok((row.history || []).some((h) => h.event === 'UNKNOWN'));
});

test('WS656 runner timeout classification exists: spawnSync ETIMEDOUT is retryable-once upstream, coordinator remains backstop', () => {
  const timedOut = classifyRunResult({ exitCode: null, signal: 'SIGTERM', timedOut: true, parsed: {} });
  assert.equal(timedOut.type, 'TIMEOUT');
  assert.equal(timedOut.retryable, true);
  // Default runner deadline already equals policy default (300000 in cai-runner makeOpenCodeExecutor).
  const src = fs.readFileSync(path.join(HERE_DIR, '../cai-runner.mjs'), 'utf8');
  assert.match(src, /taskTimeoutMs \|\| 300000/);
  const coord = fs.readFileSync(path.join(HERE_DIR, '../coordinator.mjs'), 'utf8');
  assert.match(coord, /execTimeoutMs=0/, 'coordinator backstop defaults OFF and must be set explicitly by the integrator');
});

test('WS656 fixture harness: timeout -> one redispatch to next eligible model; second timeout stops', async () => {
  const checkpoint = { step: 7 };
  const candidates = [
    { ref: 'm-slow', servingContext: 8192, hasCleanPassForTask: true },
    { ref: 'm-good', servingContext: 8192, hasCleanPassForTask: true },
  ];
  const calls = [];
  const result = await dispatchWithPolicy({
    taskType: 'READ', estimateTokens: 6000, fileCount: 1, checkpoint, candidates,
    runAttempt: async (model, { signal, timeoutMs }) => {
      calls.push(model.ref);
      if (model.ref === 'm-slow') {
        await new Promise((_, reject) => {
          const real = Math.min(timeoutMs, 60);
          setTimeout(() => reject(Object.assign(new Error('EXEC_TIMEOUT'), { code: 'EXEC_TIMEOUT' })), real);
        });
      }
      return `done-by-${model.ref}`;
    },
  });
  // Note: policy timeout_ms (300000) is scaled down by fixture via min() only for speed;
  // the gate itself returned the real policy value (asserted in policy test).
  assert.equal(result.ok, true);
  assert.equal(result.model, 'm-good');
  assert.equal(result.redispatches, 1);
  assert.deepEqual(calls, ['m-slow', 'm-good']);
  assert.deepEqual(result.checkpoint, checkpoint);

  // Both timeout -> stop after exactly one redispatch (2 attempts total).
  const calls2 = [];
  const failed = await dispatchWithPolicy({
    taskType: 'READ', estimateTokens: 6000, fileCount: 1, checkpoint,
    candidates,
    runAttempt: async (model) => { calls2.push(model.ref); throw Object.assign(new Error('EXEC_TIMEOUT'), { code: 'EXEC_TIMEOUT' }); },
  });
  assert.equal(failed.ok, false);
  assert.deepEqual(calls2, ['m-slow', 'm-good']);
  assert.equal(failed.redispatches, 1);
});

test('WS656 fixture harness: user cancellation stops immediately without failover; checkpoint intact', async () => {
  const checkpoint = { step: 3 };
  const calls = [];
  const result = await dispatchWithPolicy({
    taskType: 'READ', estimateTokens: 6000, fileCount: 1, checkpoint,
    candidates: [
      { ref: 'm-a', servingContext: 8192, hasCleanPassForTask: true },
      { ref: 'm-b', servingContext: 8192, hasCleanPassForTask: true },
    ],
    runAttempt: async (model) => {
      calls.push(model.ref);
      throw Object.assign(new Error('user cancelled'), { code: 'USER_CANCEL' });
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'USER_CANCELLED');
  assert.equal(result.failover, false);
  assert.deepEqual(calls, ['m-a'], 'no failover attempt may be made after user cancellation');
  assert.deepEqual(result.checkpoint, checkpoint);
});

test('WS656 context accounting: READ fixture 8245 exceeds Tier A usable budget -> split by file, never silent-truncate', () => {
  const estimate = estimateContextRequired({ textChars: 209, fileCount: 2 });
  assert.equal(estimate, 8245);
  const serving = 8192;
  const outputReserve = 1024;
  assert.ok(estimate > serving - outputReserve, 'fixture estimate exceeds usable Tier-A budget once reserve is counted');
  // Split by file: one file at a time fits the usable budget.
  const perFile = estimateContextRequired({ textChars: 209, fileCount: 1 });
  assert.ok(perFile <= serving - outputReserve);
  // Policy gate agrees: oversize must be split upstream, not truncated.
  const gate = evaluateLocalAssignment({
    taskType: 'READ', estimateTokens: estimate, fileCount: 2,
    model: { servingContext: serving, hasCleanPassForTask: true },
  });
  assert.equal(gate.ok, false);
  assert.equal(gate.reason, 'REQUIRES_SPLIT');
  // Hosted gate remains fail-closed in the same fixture.
  assert.equal(evaluateHostedFreeEligibility({ priceZeroPublished: true }).ok, false);
});
