import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { defaultAuthorizeDispatch, isAuthorized } from '../controlled-executor.mjs';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import { TaskBoard } from '../task-board.mjs';

// WS592 (CAI-GRANT-P2-WS592-BROKER-WIRED-REHEARSAL): the real ApprovalBroker
// wired through the existing dispatch-authorizer adapter into the existing
// coordinator on an isolated MVP board. Every reachable broker decision is
// DENY today; the rehearsal proves linkage (requestId/fingerprint/audit)
// and that DENY never reaches an executor. No production wiring changes.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// WS608: broker rehearsal is environment-bound (protected lock.js/wal.js
// never committed). Dynamic-import the adapter only where the protected
// runtime exists; tests skip transparently in clean-clone CI.
const BROKER_ENV_OK = brokerEnvAvailable();
let createBrokerDispatchAuthorizer;
if (BROKER_ENV_OK) {
  ({ createBrokerDispatchAuthorizer } = await import('../dispatch-authorizer.mjs'));
}
const testBroker = (name, fn) => test(name, async (t) => {
  if (!BROKER_ENV_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  return fn(t);
});
const PROTECTED = [
  '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391',
  'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0',
  '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007',
];
function protectedNow() {
  return [
    shaFile(path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json')),
    shaFile(path.join(ROOT, 'm0.5/approval-broker/src/lock.js')),
    shaFile(path.join(ROOT, 'm0.5/approval-broker/src/wal.js')),
  ];
}
function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws592-wired-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const STD_ALLOW = {
  actions: {
    'dispatch.task': {
      required: ['task_id', 'worker_id', 'machine'],
      params: { task_id: { type: 'string' }, worker_id: { type: 'string' }, machine: { type: 'string' } },
      executionClass: 'opencode_runtime',
    },
  },
};
async function makeWiredAuthorizer(base, label, { allowlist = STD_ALLOW, brokerOpts = {} } = {}) {
  const dir = path.join(base, `broker-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  const allowPath = path.join(dir, 'allowlist.json');
  fs.writeFileSync(allowPath, JSON.stringify(allowlist));
  const captured = { requests: [], results: [] };
  const inner = await createBrokerDispatchAuthorizer({
    allowlistPath: allowPath,
    logDir: path.join(dir, 'audit'),
    stateFile: path.join(dir, 'state.json'),
    walFile: path.join(dir, 'wal.jsonl'),
    lockFile: path.join(dir, 'broker.lock'),
    ttlMs: 60_000,
    now: () => 1_000_000,
    ...brokerOpts,
  });
  const authorizeDispatch = async (req) => {
    captured.requests.push(req);
    const result = await inner(req);
    captured.results.push(result);
    return result;
  };
  return { dir, authorizeDispatch, captured };
}
function submitFixture(base, taskId) {
  const taskFile = path.join(base, `${taskId}.json`);
  fs.writeFileSync(taskFile, JSON.stringify({
    task_id: taskId,
    description: 'broker wired rehearsal task',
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
    acceptance_criteria: 'never dispatched in WS592',
  }, null, 2));
  const ws = path.join(base, `ws-${taskId}`);
  const sub = submitLocalTaskFile({ taskPath: taskFile, workspacePath: ws });
  assert.equal(sub.ok, true, JSON.stringify(sub.error || {}));
  return { ws, ledgerPath: sub.submission.ledger_path };
}
async function runCycle(ledgerPath, authorizeDispatch, ctx = {}) {
  let calls = 0;
  const cycle = await runCoordinatorCycle({
    ledgerPath,
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    maxTasks: 1,
    evidenceRoot: path.dirname(ledgerPath),
    executor: async () => { calls++; return { ok: true, evidence: [], outputs: [] }; },
    authorizeDispatch,
  });
  return { cycle, calls: () => calls };
}
const rowOf = (ledgerPath, id) => new TaskBoard(ledgerPath).load().tasks.find(x => x.task_id === id);

testBroker('WS592 valid request: broker DENY/PENDING linked by requestId+fingerprint+audit, executor never called', async (t) => {
  const base = tmpRoot(t);
  assert.deepEqual(protectedNow(), PROTECTED);
  const { dir: brokerDir, authorizeDispatch, captured } = await makeWiredAuthorizer(base, 'valid');
  const { ledgerPath } = submitFixture(base, 'INT-1');

  const { cycle, calls } = await runCycle(ledgerPath, authorizeDispatch, { policyVersion: 'v1' });
  assert.equal(cycle.results[0].action, 'DENY');
  assert.equal(cycle.results[0].reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(calls(), 0);

  assert.equal(captured.requests.length, 1);
  assert.equal(captured.results.length, 1);
  const seen = captured.requests[0];
  const result = captured.results[0];
  assert.equal(seen.actionId, 'dispatch.task');
  assert.deepEqual(seen.params, { task_id: 'INT-1', worker_id: 'macbox-coordinator', machine: 'MACBOX' });
  assert.equal(result.decision, 'DENY');
  assert.equal(result.status, 'PENDING_OWNER_APPROVAL');
  assert.equal(result.requestId, seen.requestId);
  assert.equal(result.auditRef, seen.requestId);
  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(result.auditIntegrityOk, true);
  assert.equal(isAuthorized(result), false);

  // TaskBoard history carries the same requestId as the broker decision.
  const row = rowOf(ledgerPath, 'INT-1');
  assert.equal(row.state, 'READY');
  assert.equal(row.owner, null);
  assert.deepEqual(row.history.map(h => h.event), ['SUBMITTED', 'CLAIMED', 'DISPATCH_DENIED_AUTH', 'RELEASED']);
  const denied = row.history.find(h => h.event === 'DISPATCH_DENIED_AUTH');
  assert.equal(denied.details.requestId, seen.requestId);
  assert.equal(denied.details.reason, 'OWNER_APPROVAL_REQUIRED');

  // Broker state, WAL, and dispatch audit all carry the same linkage.
  const state = JSON.parse(fs.readFileSync(path.join(brokerDir, 'state.json'), 'utf8'));
  const stored = (state.requests || []).find(r => r.requestId === seen.requestId);
  assert.ok(stored, 'broker state contains the request');
  assert.equal(stored.fingerprint, result.fingerprint);
  assert.equal(stored.status, 'PENDING_OWNER_APPROVAL');

  const walText = fs.readFileSync(path.join(brokerDir, 'wal.jsonl'), 'utf8');
  const walEntries = walText.trim().split('\n').filter(Boolean).map(l => JSON.parse(l).entry);
  assert.deepEqual(walEntries.map(e => e.kind), ['BEGIN', 'ABORT']);
  assert.ok(walEntries.every(e => e.requestId === seen.requestId));
  assert.equal(walEntries[0].fingerprint, result.fingerprint);

  const dispatchAudit = fs.readFileSync(path.join(brokerDir, 'audit/dispatch-audit/dispatch-audit.jsonl'), 'utf8');
  assert.ok(dispatchAudit.includes(seen.requestId));
  assert.ok(dispatchAudit.includes(result.fingerprint));

  // Checkpoint beside the single ledger; board lock released (no lock dir left by coordinator ops).
  assert.equal(fs.existsSync(`${ledgerPath}.checkpoint.json`), true);
  assert.equal(fs.existsSync(`${ledgerPath}.lock`), false);
  assert.deepEqual(protectedNow(), PROTECTED);
});

testBroker('WS592 coordinator DENY cases: wrong action, wrong params, missing binding, stale policy', async (t) => {
  const cases = [
    ['wrong-action', { allowlist: { actions: {} } }, {}, 'ACTION_NOT_ALLOWED'],
    ['wrong-params', {
      allowlist: { actions: { 'dispatch.task': { required: ['task_id', 'worker_id', 'machine', 'region'], params: { task_id: { type: 'string' }, worker_id: { type: 'string' }, machine: { type: 'string' }, region: { type: 'string' } } } } },
    }, {}, 'MISSING_PARAM:region'],
    ['missing-binding', { brokerOpts: { requireBindings: true } }, {}, 'MISSING_BINDING:sessionId'],
    ['stale-policy', { brokerOpts: { currentPolicyVersion: 'v2' } }, { policyVersion: 'v1' }, 'STALE_POLICY_VERSION'],
  ];
  for (const [label, fixtureOpts, ctx, reason] of cases) {
    const base = tmpRoot(t);
    const { authorizeDispatch, captured } = await makeWiredAuthorizer(base, label, fixtureOpts);
    const taskId = `INT-${label}`;
    const { ledgerPath } = submitFixture(base, taskId);
    const { cycle, calls } = await runCycle(ledgerPath, authorizeDispatch, ctx);
    assert.equal(cycle.results[0].action, 'DENY', label);
    assert.equal(cycle.results[0].reason, reason, label);
    assert.equal(calls(), 0, label);
    assert.equal(captured.results[0].decision, 'DENY', label);
    assert.equal(isAuthorized(captured.results[0]), false, label);
    const row = rowOf(ledgerPath, taskId);
    assert.equal(row.state, 'READY', label);
    assert.notEqual(row.state, 'DONE_VERIFIED', label);
  }
});

testBroker('WS592 replayed requestId stays DENY and a second coordinator cycle still never executes', async (t) => {
  const base = tmpRoot(t);
  const { authorizeDispatch, captured } = await makeWiredAuthorizer(base, 'replay');
  const req = {
    actionId: 'dispatch.task',
    params: { task_id: 'INT-1', worker_id: 'macbox-coordinator', machine: 'MACBOX' },
    requestId: 'req-ws592-replay',
    reason: 'replay probe',
    sessionId: 's1', workspaceId: 'w1', requesterId: 'macbox-coordinator', policyVersion: 'v1', kind: 'task',
  };
  const first = await authorizeDispatch(req);
  const second = await authorizeDispatch(req);
  assert.equal(first.decision, 'DENY');
  assert.equal(second.decision, 'DENY');
  assert.equal(isAuthorized(first), false);
  assert.equal(isAuthorized(second), false);
  assert.equal(captured.requests.length, 2);

  // Through the coordinator: two cycles, fresh requestIds each time, executor never called.
  const { ledgerPath } = submitFixture(base, 'INT-1');
  const { cycle: c1, calls: c1Calls } = await runCycle(ledgerPath, authorizeDispatch, { policyVersion: 'v1' });
  const { cycle: c2, calls: c2Calls } = await runCycle(ledgerPath, authorizeDispatch, { policyVersion: 'v1' });
  assert.equal(c1.results[0].action, 'DENY');
  assert.equal(c2.results[0].action, 'DENY');
  assert.equal(c1Calls(), 0);
  assert.equal(c2Calls(), 0);
  const row = rowOf(ledgerPath, 'INT-1');
  assert.equal(row.state, 'READY');
  assert.notEqual(row.state, 'DONE_VERIFIED');
});

testBroker('WS592 WAL failure degrades audit integrity and still DENYs before any executor call', async (t) => {
  const base = tmpRoot(t);
  const blocker = path.join(base, 'blocker-file');
  fs.writeFileSync(blocker, 'not a directory');
  const { authorizeDispatch, captured } = await makeWiredAuthorizer(base, 'walfail', {
    brokerOpts: { walFile: path.join(blocker, 'wal.jsonl') },
  });
  const { ledgerPath } = submitFixture(base, 'INT-1');
  const { cycle, calls } = await runCycle(ledgerPath, authorizeDispatch, { policyVersion: 'v1' });
  assert.equal(cycle.results[0].action, 'DENY');
  assert.equal(calls(), 0);
  assert.equal(captured.results[0].decision, 'DENY');
  assert.equal(captured.results[0].auditIntegrityOk, false);
  assert.ok(captured.results[0].auditIntegrityError);
  assert.equal(isAuthorized(captured.results[0]), false);
  assert.equal(rowOf(ledgerPath, 'INT-1').state, 'READY');
});

testBroker('WS592 production default authorizer is unchanged (still DENY, never configured by this test)', async (t) => {
  tmpRoot(t);
  const res = await defaultAuthorizeDispatch({ requestId: 'r-ws592-default' });
  assert.deepEqual(
    { decision: res.decision, reason: res.reason, auditRef: res.auditRef },
    { decision: 'DENY', reason: 'AUTHORIZATION_NOT_CONFIGURED', auditRef: null },
  );
  assert.equal(isAuthorized(res), false);
  const adapterSrc = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/dispatch-authorizer.mjs'), 'utf8');
  assert.match(adapterSrc, /broker\.authorizeDispatch\(base\)/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws592-broker-wired-rehearsal\.test\.mjs/);
});
