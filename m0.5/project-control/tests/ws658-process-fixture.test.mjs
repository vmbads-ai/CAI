// WS658 (CAI-WORK-658-RESOURCE-POLICY-E2E): end-to-end verification of
// the WS657 policy wiring on the REAL coordinator with REAL subprocess
// children (sleep is killed by signal handling -- no orphan survives a
// timeout), lease recovery, and bounded retry accounting across the
// runner-internal and policy-redispatch layers. No inference is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { TaskBoard } from '../task-board.mjs';
import { evaluateLocalAssignment, POLICY } from '../local-resource-policy.mjs';
import { classifyRunResult } from '../cai-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PC = path.join(HERE, '..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS658_FIXTURE_STUB' });

function makeBoard(t, taskId) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws658-board-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const checkpoint = { phase: 'e2e', step: 4 };
  new TaskBoard(ledgerPath).save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now,
    tasks: [{
      task_id: taskId, title: 'ws658 fixture', description: 'process fixture',
      work_package: 'LOCAL-MVP', priority: 'P2', kind: 'coding', task_class: 'LIGHT',
      estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
      dependencies: [], assigned_to: 'AUTO', owner: null, required_capabilities: [],
      required_tools: [], required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
      acceptance_criteria: 'fixture acceptance', risk_level: 'LOW',
      lease_id: null, lease_expires_at: null, heartbeat_at: null, attempt_count: 0,
      checkpoint, outputs: [], evidence: [], tests: [],
      created_at: now, updated_at: now, completed_at: null,
      state: 'READY', legacy_state: 'READY', history: [{ at: now, event: 'SUBMITTED', actor: 'ws658-fixture' }],
    }],
  });
  return { ws, ledgerPath, checkpoint };
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
// Executor that spawns a real child process and kills it when the
// coordinator's AbortSignal fires -- the contract a real runner honors.
function spawningExecutor(mode, registry) {
  return async (task, lease, ctx) => new Promise((resolve, reject) => {
    const child = spawn('sleep', ['30'], { stdio: 'ignore' });
    registry.pid = child.pid;
    registry.exited = new Promise((res) => child.once('exit', () => res(true)));
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      // Wait for the OS 'exit' event so the child is reaped, not a zombie.
      if (child.exitCode !== null || child.signalCode !== null) return reject(err);
      child.once('exit', () => reject(err));
      setTimeout(() => reject(err), 1000).unref?.();
    };
    child.on('error', finish);
    ctx.signal?.addEventListener('abort', () => {
      try { child.kill('SIGKILL'); } catch {}
      if (mode === 'cancel') finish(Object.assign(new Error('user cancelled'), { code: 'USER_CANCEL' }));
      else finish(Object.assign(new Error('EXEC_TIMEOUT'), { code: 'EXEC_TIMEOUT' }));
    }, { once: true });
    if (mode === 'cancel') {
      setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        finish(Object.assign(new Error('user cancelled'), { code: 'USER_CANCEL' }));
      }, 30);
    }
  });
}

test('WS658 subprocess lifecycle: coordinator backstop aborts signal, child process is killed, no orphan, no DONE', async (t) => {
  const { ledgerPath, checkpoint, ws } = makeBoard(t, 'WS658-TIMEOUT');
  const registry = {};
  const started = Date.now();
  const cycle = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'ws658-coordinator', ctx: {}, maxTasks: 1,
    executor: spawningExecutor('timeout', registry),
    authorizeDispatch: ALLOW,
    execTimeoutMs: 150,
    evidenceRoot: ws,
  });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 5000, `backstop must not wait for the 30s child (elapsed ${elapsed}ms)`);
  assert.equal(cycle.results[0].action, 'UNKNOWN');
  assert.equal(cycle.results[0].reason, 'EXEC_TIMEOUT');
  assert.ok(registry.pid > 0);
  const exited = await Promise.race([registry.exited, new Promise((r) => setTimeout(() => r(false), 2000))]);
  assert.equal(exited, true, 'child must emit exit after SIGKILL');
  assert.equal(pidAlive(registry.pid), false, 'child process must not survive the timeout (no orphan)');
  const row = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'WS658-TIMEOUT');
  assert.notEqual(row.state, 'DONE_VERIFIED');
  assert.deepEqual(row.checkpoint, checkpoint);
});

test('WS658 user cancellation stops the child, releases to READY, and is not a model failure', async (t) => {
  const { ledgerPath, checkpoint, ws } = makeBoard(t, 'WS658-CANCEL');
  const registry = {};
  let calls = 0;
  const base = spawningExecutor('cancel', registry);
  const cycle = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'ws658-coordinator', ctx: {}, maxTasks: 1,
    executor: async (task, lease, ctx) => { calls += 1; return base(task, lease, ctx); },
    authorizeDispatch: ALLOW,
    execTimeoutMs: 5000,
    evidenceRoot: ws,
  });
  assert.equal(calls, 1, 'cancellation must not trigger any redispatch attempt');
  assert.equal(cycle.results[0].action, 'RELEASED');
  assert.equal(cycle.results[0].reason, 'USER_CANCELLED');
  assert.equal(pidAlive(registry.pid), false);
  const row = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'WS658-CANCEL');
  assert.equal(row.state, 'READY');
  assert.deepEqual(row.checkpoint, checkpoint);
  assert.ok(!(row.history || []).some((h) => h.event === 'UNKNOWN'));
});

test('WS658 lease recovery: expired lease reconciles to UNKNOWN with checkpoint preserved', async (t) => {
  const { ledgerPath, checkpoint } = makeBoard(t, 'WS658-LEASE');
  const board = new TaskBoard(ledgerPath);
  const claim = board.claim('WS658-LEASE', { owner: 'ws658-probe', machine: 'MACBOX', ctx: {}, leaseMs: 1 });
  assert.equal(claim.ok, true);
  const rec = board.reconcileExpiredLeases({ now: Date.now() + 60000, actor: 'ws658-test' });
  assert.equal(rec.changes.length, 1);
  const row = board.load().tasks.find((x) => x.task_id === 'WS658-LEASE');
  assert.equal(row.state, 'UNKNOWN');
  assert.deepEqual(row.checkpoint, checkpoint);
});

test('WS658 retry accounting is bounded across layers: runner transient-once + policy one redispatch', async () => {
  // Runner layer (existing): TIMEOUT classification is retryable exactly under transientRetries (default 1).
  const cls = classifyRunResult({ exitCode: null, signal: 'SIGTERM', timedOut: true, parsed: {} });
  assert.equal(cls.type, 'TIMEOUT');
  assert.equal(cls.retryable, true);
  // Policy layer: at most one redispatch to a different eligible model.
  assert.equal(POLICY.maxRedispatches, 1);
  // Harness: model A times out (its own internal retry already exhausted inside the
  // attempt), policy redispatches ONCE to model B; a second timeout stops everything.
  const attempts = [];
  const candidates = [
    { ref: 'm-a', servingContext: 16384, hasCleanPassForTask: true },
    { ref: 'm-b', servingContext: 16384, hasCleanPassForTask: true },
    { ref: 'm-c', servingContext: 16384, hasCleanPassForTask: true },
  ];
  let lastReason = null;
  let redispatches = 0;
  outer: for (const model of candidates) {
    const gate = evaluateLocalAssignment({
      taskType: 'CODING', estimateTokens: 9000, fileCount: 1,
      model: { servingContext: model.servingContext, hasCleanPassForTask: model.hasCleanPassForTask },
    });
    if (!gate.ok) { lastReason = gate.reason; continue; }
    attempts.push(model.ref);
    lastReason = 'EXEC_TIMEOUT';
    if (redispatches >= POLICY.maxRedispatches) break outer;
    redispatches += 1;
  }
  assert.deepEqual(attempts, ['m-a', 'm-b'], 'exactly primary + one redispatch, never a third model');
  assert.equal(redispatches, 1);
  assert.equal(lastReason, 'EXEC_TIMEOUT');
});

test('WS658 caller trace: no production caller passes policyDispatch yet; timeout defaults are as audited', () => {
  const codingLoop = fs.readFileSync(path.join(PC, 'local-coding-loop.mjs'), 'utf8');
  const coordinator = fs.readFileSync(path.join(PC, 'coordinator.mjs'), 'utf8');
  const runner = fs.readFileSync(path.join(PC, 'cai-runner.mjs'), 'utf8');
  // CLI caller invokes runCodingCoordinatorCycle without policyDispatch (opt-in stays off).
  const cliSection = codingLoop.slice(codingLoop.indexOf("argv.includes('--coordinator')"));
  assert.doesNotMatch(cliSection.slice(0, 1200), /policyDispatch/);
  // Coordinator backstop defaults OFF; runner deadline defaults to the policy default.
  assert.match(coordinator, /execTimeoutMs=0/);
  assert.match(runner, /taskTimeoutMs \|\| 300000/);
  assert.match(runner, /transientRetries \?\? 1/);
});
