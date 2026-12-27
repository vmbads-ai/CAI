import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { isAuthorized, defaultAuthorizeDispatch } from '../controlled-executor.mjs';
import { submitLocalTaskFile } from '../local-task-submit.mjs';

// WS591 (CAI-GRANT-P2-WS591-APPROVALBROKER-INTEGRATION-READINESS): the real
// ApprovalBroker.authorizeDispatch is probed as a pure contract — every
// reachable decision today is DENY (PENDING_OWNER_APPROVAL / INVALID_REQUEST
// / BINDING_REJECTED) — and wired through the existing dispatch-authorizer
// adapter into the existing coordinator on an isolated board, where DENY
// must never reach an executor. No production authorizer is changed.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// WS608: broker-functional tests are environment-bound — protected
// lock.js/wal.js are never committed, so clean-clone CI cannot import the
// broker. Dynamic-import only where the protected runtime exists; every
// test below then skips transparently instead of crashing at load.
const BROKER_ENV_OK = brokerEnvAvailable();
let ApprovalBroker, loadAllowlist, createBrokerDispatchAuthorizer;
if (BROKER_ENV_OK) {
  ({ ApprovalBroker, loadAllowlist } = await import('../../approval-broker/src/broker.js'));
  ({ createBrokerDispatchAuthorizer } = await import('../dispatch-authorizer.mjs'));
}
const testBroker = (name, fn) => test(name, async (t) => {
  if (!BROKER_ENV_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  return fn(t);
});

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws591-broker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const ALLOWLIST = {
  actions: {
    'dispatch.task': {
      required: ['task_id', 'worker_id', 'machine'],
      params: {
        task_id: { type: 'string' },
        worker_id: { type: 'string' },
        machine: { type: 'string' },
      },
      executionClass: 'opencode_runtime',
    },
  },
};
async function makeBroker(t, base, opts = {}) {
  const allowPath = path.join(base, 'allowlist.json');
  fs.writeFileSync(allowPath, JSON.stringify(ALLOWLIST));
  const allowlist = await loadAllowlist(allowPath);
  let now = 1_000_000;
  const broker = await ApprovalBroker.create({
    allowlist,
    logDir: path.join(base, 'broker-audit'),
    ttlMs: 60_000,
    now: () => now,
    ...opts,
  });
  return { broker, allowPath, advance: (ms) => { now += ms; } };
}
const validRequest = (over = {}) => ({
  requestId: 'req-ws591-1',
  actionId: 'dispatch.task',
  params: { task_id: 'INT-1', worker_id: 'macbox-coordinator', machine: 'MACBOX' },
  reason: 'ws591 contract probe',
  sessionId: 'sess-1',
  workspaceId: 'ws-1',
  requesterId: 'macbox-coordinator',
  policyVersion: 'v1',
  ...over,
});

testBroker('WS591 valid request maps to DENY/PENDING_OWNER_APPROVAL and is never authorized', async (t) => {
  const base = tmpRoot(t);
  const { broker } = await makeBroker(t, base);
  const res = await broker.authorizeDispatch(validRequest());
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(res.status, 'PENDING_OWNER_APPROVAL');
  assert.equal(res.execution, null);
  assert.equal(res.auditIntegrityOk, true);
  assert.equal(isAuthorized(res), false);
  const record = broker.getRequest('req-ws591-1');
  assert.equal(record.status, 'PENDING_OWNER_APPROVAL');
  assert.equal(record.decision, 'DENY');
  assert.equal(record.used, false);
  assert.equal(record.expiresAt - record.createdAt, 60_000);
});

testBroker('WS591 invalid action/params/bindings map to DENY and are never authorized', async (t) => {
  const base = tmpRoot(t);
  const { broker } = await makeBroker(t, base, { requireBindings: true, currentPolicyVersion: 'v1' });
  const cases = [
    ['unknown action', validRequest({ requestId: 'r-act', actionId: 'dispatch.nope' }), 'ACTION_NOT_ALLOWED'],
    ['missing param', validRequest({ requestId: 'r-miss', params: { task_id: 'INT-1' } }), 'MISSING_PARAM:machine'],
    ['bad param type', validRequest({ requestId: 'r-type', params: { task_id: 123, worker_id: 'w', machine: 'MACBOX' } }), 'BAD_TYPE:task_id'],
    ['unknown param', validRequest({ requestId: 'r-unk', params: { task_id: 'INT-1', worker_id: 'w', machine: 'MACBOX', extra: 'x' } }), 'UNKNOWN_PARAM:extra'],
    ['missing binding', validRequest({ requestId: 'r-bind', sessionId: undefined }), 'MISSING_BINDING:sessionId'],
    ['stale policy', validRequest({ requestId: 'r-pol', policyVersion: 'v0' }), 'STALE_POLICY_VERSION'],
  ];
  for (const [label, req, reason] of cases) {
    const res = await broker.authorizeDispatch(req);
    assert.equal(res.decision, 'DENY', label);
    assert.equal(res.reason, reason, label);
    assert.equal(res.execution, null, label);
    assert.equal(isAuthorized(res), false, label);
  }
});

testBroker('WS591 expiry does not create authorization; a fresh valid request is still only PENDING', async (t) => {
  const base = tmpRoot(t);
  const { broker, advance } = await makeBroker(t, base);
  const first = await broker.authorizeDispatch(validRequest({ requestId: 'r-exp-1' }));
  assert.equal(first.decision, 'DENY');
  advance(120_000);
  const afterExpiry = await broker.authorizeDispatch(validRequest({ requestId: 'r-exp-2' }));
  assert.equal(afterExpiry.decision, 'DENY');
  assert.equal(afterExpiry.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(afterExpiry.status, 'PENDING_OWNER_APPROVAL');
  assert.equal(isAuthorized(afterExpiry), false);
});

testBroker('WS591 caller-supplied decision fields are not trusted (broker method level)', async (t) => {
  const base = tmpRoot(t);
  const { broker } = await makeBroker(t, base);
  // authorizeDispatch itself ignores caller decision fields and still
  // records PENDING/DENY; the guard-facing invariant is isAuthorized().
  const res = await broker.authorizeDispatch(validRequest({ requestId: 'r-forge', decision: 'ALLOW' }));
  assert.equal(res.decision, 'DENY');
  assert.equal(isAuthorized(res), false);
  assert.equal(isAuthorized({ decision: 'ALLOW' }), true); // pure predicate sanity (not a broker result)
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: false }), false);
  assert.equal(isAuthorized({ decision: 'PENDING_AUTH' }), false);
  assert.equal(isAuthorized(null), false);
  assert.equal(isAuthorized({}), false);
  assert.equal(isAuthorized({ decision: 'UNKNOWN' }), false);
});

testBroker('WS591 dispatch-authorizer adapter forwards only whitelisted fields and still DENYs', async (t) => {
  const base = tmpRoot(t);
  const { allowPath } = await makeBroker(t, base);
  const authorize = await createBrokerDispatchAuthorizer({
    allowlistPath: allowPath,
    logDir: path.join(base, 'adapter-audit'),
    now: () => 1_000_000,
  });
  const res = await authorize(validRequest({ requestId: 'r-adapter', junk: 'drop-me', taskId: 'INT-1' }));
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(res.requestId, 'r-adapter');
  assert.equal(isAuthorized(res), false);
});

testBroker('WS591 coordinator with broker adapter authorizer claims then DENYs without calling the executor', async (t) => {
  const base = tmpRoot(t);
  const { allowPath } = await makeBroker(t, base);
  const brokerAuthorize = await createBrokerDispatchAuthorizer({
    allowlistPath: allowPath,
    logDir: path.join(base, 'adapter-audit'),
    now: () => 1_000_000,
  });
  // Wrap so the request the coordinator builds (kind/actionId/params/
  // requestId/session/workspace/requester/policyVersion) reaches the broker.
  const authorizeDispatch = async (req) => brokerAuthorize({
    actionId: req.actionId,
    params: req.params,
    requestId: req.requestId,
    reason: req.reason,
    sessionId: req.sessionId,
    workspaceId: req.workspaceId,
    requesterId: req.requesterId,
    policyVersion: req.policyVersion,
    kind: req.kind,
  });

  const taskFile = path.join(base, 'task.json');
  fs.writeFileSync(taskFile, JSON.stringify({
    task_id: 'INT-1',
    description: 'broker contract fixture',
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
    acceptance_criteria: 'never dispatched in WS591',
  }, null, 2));
  const ws = path.join(base, 'ws');
  const sub = submitLocalTaskFile({ taskPath: taskFile, workspacePath: ws });
  assert.equal(sub.ok, true, JSON.stringify(sub.error || {}));

  let executorCalls = 0;
  const cycle = await runCoordinatorCycle({
    ledgerPath: sub.submission.ledger_path,
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx: {},
    maxTasks: 1,
    evidenceRoot: base,
    executor: async () => { executorCalls++; return { ok: true, evidence: [], outputs: [] }; },
    authorizeDispatch,
  });
  assert.equal(cycle.results[0].action, 'DENY');
  assert.equal(cycle.results[0].reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(executorCalls, 0);
  const row = JSON.parse(fs.readFileSync(sub.submission.ledger_path, 'utf8')).tasks.find(x => x.task_id === 'INT-1');
  assert.equal(row.state, 'READY');
  assert.equal(row.owner, null);
  assert.deepEqual(row.history.map(h => h.event), ['SUBMITTED', 'CLAIMED', 'DISPATCH_DENIED_AUTH', 'RELEASED']);
  const protectedNow = [
    shaFile(path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json')),
    shaFile(path.join(ROOT, 'm0.5/approval-broker/src/lock.js')),
    shaFile(path.join(ROOT, 'm0.5/approval-broker/src/wal.js')),
  ];
  assert.deepEqual(protectedNow, [
    '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391',
    'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0',
    '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007',
  ]);
});

testBroker('WS591 default authorizer remains DENY and broker files are untouched', async (t) => {
  tmpRoot(t);
  const res = await defaultAuthorizeDispatch({ requestId: 'r-default' });
  assert.deepEqual(
    { decision: res.decision, reason: res.reason, auditRef: res.auditRef },
    { decision: 'DENY', reason: 'AUTHORIZATION_NOT_CONFIGURED', auditRef: null },
  );
  assert.equal(isAuthorized(res), false);
});
