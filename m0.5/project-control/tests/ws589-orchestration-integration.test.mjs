import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { defaultAuthorizeDispatch, isAuthorized } from '../controlled-executor.mjs';
import { TaskBoard } from '../task-board.mjs';

// WS589 (CAI-GRANT-P2-WS589-ORCHESTRATION-INTEGRATION): an isolated-workspace
// task submitted through the MVP intake path must be consumable by the
// existing coordinator without a second state owner: same board file, same
// TaskBoard writer, DENY-by-default authorization, and DF-3-gated
// completion only through the existing coordinator path. No provider,
// OpenCode binary, or real dispatch authority is involved.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws589-orch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function protectedHashes() {
  return [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];
}
function writeTask(dir, name, over = {}) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, JSON.stringify({
    task_id: 'INT-1',
    description: 'integration fixture task',
    work_package: 'LOCAL-MVP',
    priority: 'P2',
    task_class: 'LIGHT',
    assigned_to: 'AUTO',
    dependencies: [],
    required_capabilities: [],
    required_tools: [],
    required_model_capabilities: [],
    resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
    estimated_duration_min: 5,
    estimated_duration_max: 30,
    acceptance_criteria: 'stored evidence verified by coordinator',
    ...over,
  }, null, 2));
  return p;
}
function submitFixture(base, over = {}) {
  const taskFile = writeTask(base, 'task.json', over);
  const ws = path.join(base, 'ws');
  const sub = submitLocalTaskFile({ taskPath: taskFile, workspacePath: ws });
  assert.equal(sub.ok, true, JSON.stringify(sub.error || {}));
  assert.equal(sub.submission.status, 'SUBMITTED');
  return { ws, ledgerPath: sub.submission.ledger_path };
}
function makeEvidence(base, name = 'evidence.txt', content = 'ws589-evidence') {
  const dir = path.join(base, 'evidence');
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return { path: p, sha256: crypto.createHash('sha256').update(content).digest('hex') };
}

test('WS589 submitted task is claimed by the existing coordinator and DENY-by-default never reaches the executor', async (t) => {
  const base = tmpRoot(t);
  const protectedBefore = protectedHashes();
  const { ledgerPath } = submitFixture(base);

  let executorCalls = 0;
  const cycle = await runCoordinatorCycle({
    ledgerPath,
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx: {},
    maxTasks: 1,
    evidenceRoot: base,
    executor: async () => { executorCalls++; return { ok: true, evidence: [makeEvidence(base)], outputs: [] }; },
    authorizeDispatch: defaultAuthorizeDispatch,
  });
  assert.equal(cycle.results[0].action, 'DENY');
  assert.equal(cycle.results[0].reason, 'AUTHORIZATION_NOT_CONFIGURED');
  assert.equal(executorCalls, 0);
  assert.equal(isAuthorized({ decision: 'DENY' }), false);
  assert.equal(isAuthorized(await defaultAuthorizeDispatch({ requestId: 'x' })), false);

  const after = new TaskBoard(ledgerPath).load().tasks.find(x => x.task_id === 'INT-1');
  assert.equal(after.state, 'READY');
  assert.equal(after.owner, null);
  assert.equal(after.lease_id, null);
  assert.deepEqual(after.history.map(h => h.event), ['SUBMITTED', 'CLAIMED', 'DISPATCH_DENIED_AUTH', 'RELEASED']);
  const checkpoint = JSON.parse(fs.readFileSync(`${ledgerPath}.checkpoint.json`, 'utf8'));
  assert.ok(['claimed', 'post-task', 'idle'].includes(checkpoint.phase) || checkpoint.phase);
  assert.deepEqual(protectedHashes(), protectedBefore);
});

test('WS589 with an explicit test authorizer the same board reaches DONE_VERIFIED only via DF-3 evidence', async (t) => {
  const base = tmpRoot(t);
  const { ledgerPath } = submitFixture(base);
  const evidence = makeEvidence(base);

  let calls = 0;
  const cycle = await runCoordinatorCycle({
    ledgerPath,
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx: {},
    maxTasks: 1,
    evidenceRoot: base,
    executor: async () => { calls++; return { ok: true, version: 'cai-result-v1', evidence: [evidence], outputs: ['done'] }; },
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS589_TEST_STUB' }),
  });
  assert.equal(cycle.results[0].action, 'DONE');
  assert.equal(calls, 1);
  const done = new TaskBoard(ledgerPath).load().tasks.find(x => x.task_id === 'INT-1');
  assert.equal(done.state, 'DONE_VERIFIED');
  assert.equal(done.owner, null);
  assert.deepEqual(done.evidence, [evidence]);
  assert.deepEqual(done.history.map(h => h.event), ['SUBMITTED', 'CLAIMED', 'STARTED', 'DONE_VERIFIED']);

  // Second cycle: completed task is not eligible again (no re-execution).
  const again = await runCoordinatorCycle({
    ledgerPath,
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx: {},
    maxTasks: 1,
    evidenceRoot: base,
    executor: async () => { calls++; return { ok: true, evidence: [evidence], outputs: [] }; },
    authorizeDispatch: async () => { throw new Error('must not authorize a completed task'); },
  });
  assert.equal(again.count, 0);
  assert.equal(calls, 1);
});

test('WS589 string evidence and missing evidence never become DONE_VERIFIED through the coordinator', async (t) => {
  for (const [label, evidence] of [['string', ['plain-string-evidence']], ['missing', []]]) {
    const base = tmpRoot(t);
    const { ledgerPath } = submitFixture(base, { task_id: `INT-${label}` });
    const cycle = await runCoordinatorCycle({
      ledgerPath,
      machine: 'MACBOX',
      owner: 'macbox-coordinator',
      ctx: {},
      maxTasks: 1,
      evidenceRoot: base,
      executor: async () => ({ ok: true, version: 'cai-result-v1', evidence, outputs: [] }),
      authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS589_TEST_STUB' }),
    });
    assert.notEqual(cycle.results[0].action, 'DONE', label);
    const row = new TaskBoard(ledgerPath).load().tasks[0];
    assert.notEqual(row.state, 'DONE_VERIFIED', label);
  }
});

test('WS589 dependency ordering flows through the coordinator: parent completes, child then runs', async (t) => {
  const base = tmpRoot(t);
  const parentFile = writeTask(base, 'parent.json', { task_id: 'PARENT' });
  const childFile = writeTask(base, 'child.json', { task_id: 'CHILD', dependencies: ['PARENT'] });
  const ws = path.join(base, 'ws');
  assert.equal(submitLocalTaskFile({ taskPath: parentFile, workspacePath: ws }).ok, true);
  assert.equal(submitLocalTaskFile({ taskPath: childFile, workspacePath: ws }).ok, true);
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  const evidence = makeEvidence(base);
  const seen = [];
  const executor = async (task) => {
    seen.push(task.task_id);
    return { ok: true, version: 'cai-result-v1', evidence: [{ ...evidence, path: evidence.path }], outputs: [] };
  };
  const authorizeDispatch = async () => ({ decision: 'ALLOW', reason: 'WS589_TEST_STUB' });

  // First cycle claims only the parent (child is dependency-blocked).
  const c1 = await runCoordinatorCycle({ ledgerPath, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 5, evidenceRoot: base, executor, authorizeDispatch });
  assert.deepEqual(seen, ['PARENT']);
  assert.equal(c1.results.length, 1);

  // Second cycle: child becomes eligible and completes.
  const c2 = await runCoordinatorCycle({ ledgerPath, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 5, evidenceRoot: base, executor, authorizeDispatch });
  assert.deepEqual(seen, ['PARENT', 'CHILD']);
  assert.equal(c2.results[0].action, 'DONE');
  const states = new Map(new TaskBoard(ledgerPath).load().tasks.map(x => [x.task_id, x.state]));
  assert.equal(states.get('PARENT'), 'DONE_VERIFIED');
  assert.equal(states.get('CHILD'), 'DONE_VERIFIED');
});

test('WS589 capability/resource shortfalls surface through TaskBoard eligibility, not readiness guesses', (t) => {
  const base = tmpRoot(t);
  const { ledgerPath } = submitFixture(base, {
    task_id: 'CAP-1',
    required_capabilities: ['read'],
    required_tools: ['node'],
    resource_requirements: { ram_mb: 999999, cpu_cores: 99, disk_mb: 999999 },
  });
  const board = new TaskBoard(ledgerPath);
  const denied = board.evaluateTask('CAP-1', {
    machine: 'MACBOX',
    ctx: { capabilities: [], tools: [], resources: { available_ram_mb: 4096, free_disk_mb: 10240, cpu_cores: 8 } },
  });
  assert.equal(denied.ok, false);
  assert.ok(denied.reasons.some(r => String(r).startsWith('MISSING_CAPABILITY')));
  assert.ok(denied.reasons.some(r => String(r).startsWith('MISSING_TOOL')));
  assert.ok(denied.reasons.some(r => String(r).startsWith('INSUFFICIENT_RAM')));
});

test('WS589 one board file is the only state: submit, coordinator, and board-view agree (no second writer)', async (t) => {
  const base = tmpRoot(t);
  const { ws, ledgerPath } = submitFixture(base);
  const evidence = makeEvidence(base);
  await runCoordinatorCycle({
    ledgerPath,
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx: {},
    maxTasks: 1,
    evidenceRoot: base,
    executor: async () => ({ ok: true, version: 'cai-result-v1', evidence: [evidence], outputs: [] }),
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS589_TEST_STUB' }),
  });
  const { readIsolatedBoard } = await import('../local-task-board-view.mjs');
  const view = readIsolatedBoard({ workspacePath: ws, taskId: 'INT-1' });
  assert.equal(view.ok, true, JSON.stringify(view.error || {}));
  assert.equal(view.view.task.state, 'DONE_VERIFIED');
  assert.equal(view.view.ledger_path, ledgerPath);
  // The coordinator checkpoint file sits beside the same single ledger.
  assert.equal(fs.existsSync(`${ledgerPath}.checkpoint.json`), true);
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json.lock', 'owner.json')), false);
});
