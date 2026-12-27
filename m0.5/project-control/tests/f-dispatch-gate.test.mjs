import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
// F — dispatch authorization gate (DENY by default).
//
// These tests are the executable part of the F proof plan:
//   F-01 static: the gate call precedes every side effect in each dispatcher
//   F-02 static: project-control never imports the approval broker directly
//   F-03 dynamic: default authorizer => DENY, executor never runs
//   F-04 dynamic: exactly one authorization and one execution per dispatch
//   F-05 dynamic: DENY releases the lease and records the denial
//   F-06 negative: bad ownership evidence is rejected before the gate
//   F-07 negative: task_class=UNKNOWN is rejected before the gate
//   F-08 negative: coordinator with the default gate cannot reach its executor
//   F-10 negative: backlog loop with the default gate blocks the item
//
// Phase F ships DENY only. ALLOW here is an explicit test double; production
// code passes the default authorizer, which never allows.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask, defaultAuthorizeDispatch, isAuthorized } from '../controlled-executor.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';
import { fileURLToPath } from 'node:url';
const PC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(PC, '..', '..');

const allowAll = async (request) => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER', requestId: request?.requestId ?? null });

function tmp(pfx = 'f-gate-') { return fs.mkdtempSync(path.join(os.tmpdir(), pfx)); }
function mkLedger(tasks) {
  const d = tmp(); const p = path.join(d, 'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  const b = new TaskBoard(p); b.migrateIfNeeded(); return { b, p, d };
}
function readyTask(over = {}) {
  return {
    task_id: 'T1', title: 't', priority: 'P1', dependencies: [], state: 'READY',
    acceptance_criteria: 'a', task_class: 'LIGHT',
    resource_requirements: { ram_mb: 64, disk_mb: 16 }, ...over,
  };
}
function validOwnership(workerId, leaseId = 'L1', ft = 1) {
  return {
    ownerId: workerId, owner: workerId, leaseId, fencingToken: ft, status: 'ACTIVE',
    leaseExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  };
}

test('F-01 static: authorization gate precedes every side effect', () => {
  const files = ['controlled-executor.mjs', 'coordinator.mjs', 'worker-autonomy.mjs', 'cai-supervisor.mjs'];
  for (const name of files) {
    const src = fs.readFileSync(path.join(PC, name), 'utf8');
    assert.ok(src.includes('authorizeDispatch'), `${name} must reference authorizeDispatch`);
    const gate = src.indexOf('authorizeDispatch');
    for (const match of src.matchAll(/await executor\(/g)) {
      assert.ok(match.index > gate, `${name}: executor call at ${match.index} has no preceding gate`);
    }
  }
});

test('F-02 static: project-control does not import the approval broker (except the single adapter)', () => {
  const allowed = new Set(['dispatch-authorizer.mjs']); // G-F5 wiring: sole adapter, no decisions
  const offenders = [];
  for (const name of fs.readdirSync(PC).filter((f) => f.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(PC, name), 'utf8');
    if (/from\s+['"][^'"]*approval-broker[^'"]*['"]/.test(src) && !allowed.has(name)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], 'only dispatch-authorizer.mjs may import the broker; it must not decide');
});

test('F-03/F-05: default authorizer denies, executor never runs, lease released', async () => {
  const { b, p, d } = mkLedger([readyTask()]);
  const audit = path.join(d, 'audit.jsonl');
  let calls = 0;
  const r = await dispatchControlledTask({
    ledgerPath: p, taskId: 'T1', workerId: 'w1', machine: 'MACBOX', ctx: {},
    executor: async () => { calls += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')] }; },
    auditPath: audit, ownershipEvidence: validOwnership('w1'),
  });
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.deepEqual(r.reasons, ['AUTHORIZATION_NOT_CONFIGURED']);
  assert.equal(calls, 0, 'executor must not run on DENY');

  const task = b.load().tasks.find((t) => t.task_id === 'T1');
  assert.equal(task.state, 'READY', 'lease must be released back to READY');
  assert.equal(task.owner, null);
  assert.ok((task.history || []).some((e) => e.event === 'DISPATCH_DENIED_AUTH'), 'denial must be recorded');

  const lines = fs.readFileSync(audit, 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  assert.ok(lines.some((l) => l.event === 'DISPATCH_DENIED_AUTH'));
});

test('F-04: ALLOW authorizes exactly once and executes exactly once', async () => {
  const { p, d } = mkLedger([readyTask()]);
  let authCalls = 0;
  let execCalls = 0;
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({
    ledgerPath: p, taskId: 'T1', workerId: 'w1', machine: 'MACBOX', ctx: {},
    executor: async () => { execCalls += 1; return { ok: true, version: 'cai-result-v1', evidence: [__ws44Evidence('ok')], outputs: [] }; },
    auditPath: path.join(d, 'a.jsonl'), ownershipEvidence: validOwnership('w1'),
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}},
    authorizeDispatch: async (req) => { authCalls += 1; return allowAll(req); },
  });
  assert.equal(r.ok, true);
  assert.equal(authCalls, 1);
  assert.equal(execCalls, 1);
});

test('F-06: forged ownership evidence is rejected before the gate', async () => {
  const { p, d } = mkLedger([readyTask()]);
  let authCalls = 0;
  const r = await dispatchControlledTask({
    ledgerPath: p, taskId: 'T1', workerId: 'w1', machine: 'MACBOX', ctx: {},
    executor: async () => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('should-not-run')] }),
    auditPath: path.join(d, 'a.jsonl'),
    ownershipEvidence: validOwnership('someone-else'),
    authorizeDispatch: async (req) => { authCalls += 1; return allowAll(req); },
  });
  assert.equal(r.ok, false);
  assert.equal(authCalls, 0, 'ownership gate must run before authorization');
  assert.ok(r.reasons.some((x) => String(x).includes('OWNERSHIP')));
});

test('F-07: task_class=UNKNOWN is rejected before the gate', async () => {
  const { p, d } = mkLedger([readyTask({ task_class: 'UNKNOWN' })]);
  let authCalls = 0;
  const r = await dispatchControlledTask({
    ledgerPath: p, taskId: 'T1', workerId: 'w1', machine: 'MACBOX', ctx: { reject_unknown_class: true },
    executor: async () => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('should-not-run')] }),
    auditPath: path.join(d, 'a.jsonl'), ownershipEvidence: validOwnership('w1'),
    authorizeDispatch: async (req) => { authCalls += 1; return allowAll(req); },
  });
  assert.equal(r.ok, false);
  assert.equal(authCalls, 0);
});

test('F-08: coordinator cannot reach its executor without authorization', async () => {
  const { p } = mkLedger([readyTask()]);
  let calls = 0;
  const denied = await runCoordinatorCycle({
    ledgerPath: p, machine: 'MACBOX', owner: 'w1', ctx: {}, maxTasks: 1,
    executor: async () => { calls += 1; return { ok: true, value: { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')] } }; },
  });
  assert.equal(calls, 0, 'default gate must deny before the executor');
  assert.ok(denied.results.some((x) => x.action === 'DENY' && x.reason === 'AUTHORIZATION_NOT_CONFIGURED'));

  const allowed = await runCoordinatorCycle({
    ledgerPath: p, machine: 'MACBOX', owner: 'w1', ctx: {}, maxTasks: 1,
    executor: async () => { calls += 1; return { ok: true, value: { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')], outputs: [] } }; },
    authorizeDispatch: allowAll,
  });
  assert.equal(calls, 1, 'explicit ALLOW must reach the executor');
  assert.ok(allowed.results.every((x) => x.action !== 'DENY'));
});

test('F-10: backlog loop blocks the item without authorization', async () => {
  const dir = tmp();
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', handler: 'report.only' }] }, null, 2));
  const stateDir = path.join(dir, 'state');
  let calls = 0;
  const r = await runBacklogLoop({ allowLegacyExecutor: true,
    root: ROOT, stateDir, planPath, maxCycles: 1, maxItemsPerCycle: 1, intervalMs: 1,
    executor: async () => { calls += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')] }; },
  });
  assert.equal(calls, 0);
  assert.equal(r.ok, true);
  const prog = JSON.parse(fs.readFileSync(path.join(stateDir, 'backlog-progress.json'), 'utf8'));
  assert.equal(prog.items.A.status, 'BLOCKED');
  assert.equal(prog.items.A.blocker_reason, 'AUTHORIZATION_DENIED');

  const dir2 = tmp();
  const plan2 = path.join(dir2, 'plan.json');
  fs.writeFileSync(plan2, JSON.stringify({ items: [{ id: 'B', title: 'b', handler: 'report.only' }] }, null, 2));
  let calls2 = 0;
  const r2 = await runBacklogLoop({ allowLegacyExecutor: true,
    root: ROOT, stateDir: path.join(dir2, 'state'), planPath: plan2,
    maxCycles: 1, maxItemsPerCycle: 1, intervalMs: 1,
    executor: async () => { calls2 += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')] }; },
    authorizeDispatch: allowAll,
  });
  assert.equal(calls2, 1);
  assert.equal(r2.ok, true);
});

test('defaultAuthorizeDispatch is fail-closed for any input', async () => {
  for (const request of [null, undefined, {}, { requestId: 'x' }]) {
    const result = await defaultAuthorizeDispatch(request);
    assert.equal(result.decision, 'DENY');
    assert.equal(isAuthorized(result), false);
  }
  assert.equal(isAuthorized({ decision: 'ALLOW' }), true);
  assert.equal(isAuthorized({ decision: 'allow' }), false);
  assert.equal(isAuthorized(null), false);
});

test('F-09: dormant dispatch paths stay unreachable from live code', () => {
  const live = fs.readdirSync(PC).filter((f) => f.endsWith('.mjs'));
  const callers = [];
  const importers = [];
  for (const name of live) {
    const src = fs.readFileSync(path.join(PC, name), 'utf8');
    if (name !== 'coordinator.mjs' && /dispatchTvboxTasks\s*\(/.test(src)) callers.push(name);
    if (/from\s+['"][^'"]*redbox-connector[^'"]*['"]/.test(src)) importers.push(name);
  }
  assert.deepEqual(callers, [], 'dispatchTvboxTasks must stay dormant (no live caller)');
  assert.deepEqual(importers, [], 'redbox-connector (ADB) must stay unimported by live code');
});

test('F-13: broker adapter authorizes via ApprovalBroker and denies without Owner proof', async (t) => {
  if (!brokerEnvAvailable()) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  const { createBrokerDispatchAuthorizer } = await import('../dispatch-authorizer.mjs');
  const dir = tmp('f-broker-');
  const authorize = await createBrokerDispatchAuthorizer({
    allowlistPath: path.join(ROOT, 'm0.5/approval-broker/config/allowlist.json'),
    logDir: path.join(dir, 'audit'),
    stateFile: path.join(dir, 'state.json'),
    lockFile: path.join(dir, 'lock'),
    walFile: path.join(dir, 'wal.jsonl'),
  });
  const req = {
    kind: 'task', actionId: 'dispatch.task', resource: 'T1',
    params: { task_id: 'T1', worker_id: 'w1', machine: 'MACBOX' },
    requestId: 'req-f13-1', taskId: 'T1', workerId: 'w1', machine: 'MACBOX',
    sessionId: null, workspaceId: null, requesterId: 'w1', policyVersion: null,
  };
  const r = await authorize(req);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(r.execution, null);
  assert.equal(isAuthorized(r), false);

  // Unknown action is rejected by allowlist (no second policy).
  const bad = await authorize({ ...req, requestId: 'req-f13-2', actionId: 'dispatch.unknown', params: { task_id: 'T1' } });
  assert.equal(bad.decision, 'DENY');
  assert.match(bad.reason || bad.status, /ACTION_NOT_ALLOWED|INVALID_REQUEST/);

  // Broker authorizer can be injected into the real gate (still DENY until WebAuthn).
  const { p } = mkLedger([readyTask()]);
  let calls = 0;
  const gated = await dispatchControlledTask({
    ledgerPath: p, taskId: 'T1', workerId: 'w1', machine: 'MACBOX', ctx: {},
    executor: async () => { calls += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')] }; },
    auditPath: path.join(dir, 'dispatch-audit.jsonl'),
    ownershipEvidence: validOwnership('w1'),
    authorizeDispatch: authorize,
  });
  assert.equal(gated.ok, false);
  assert.deepEqual(gated.reasons, ['OWNER_APPROVAL_REQUIRED']);
  assert.equal(calls, 0);
});

test('F-12: wrapper entry points forward the authorizer (no silent bypass)', async () => {
  const { runContinuousCycle } = await import('../continuous-autonomy.mjs');
  const { runCaiRunner } = await import('../cai-runner.mjs');

  // runContinuousCycle — default gate denies before the executor.
  {
    const { p } = mkLedger([readyTask()]);
    let calls = 0;
    const r = await runContinuousCycle({
      ledgerPath: p, repoRoot: ROOT, machine: 'MACBOX', owner: 'w1', ctx: {}, maxTasks: 1,
      executor: async () => { calls += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')] }; },
    });
    assert.equal(calls, 0);
    assert.ok(r.execution.results.some((x) => x.action === 'DENY'));

    const { p: p2 } = mkLedger([readyTask()]);
    let calls2 = 0;
    await runContinuousCycle({
      ledgerPath: p2, repoRoot: ROOT, machine: 'MACBOX', owner: 'w1', ctx: {}, maxTasks: 1,
      executor: async () => { calls2 += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')], outputs: [] }; },
      authorizeDispatch: allowAll,
    });
    assert.equal(calls2, 1, 'forwarded ALLOW must reach the executor');
  }

  // runCaiRunner — default gate blocks the plan item without executing it.
  {
    const dir = tmp('f-runner-');
    const planPath = path.join(dir, 'plan.json');
    fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', handler: 'report.only' }] }, null, 2));
    let calls = 0;
    const r = await runCaiRunner({
      root: ROOT, stateDir: path.join(dir, 'state'), planPath,
      maxCycles: 1, maxItemsPerCycle: 1, intervalMs: 1,
      executor: async () => { calls += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')] }; },
    });
    assert.equal(calls, 0);
    assert.equal(r.ok, true);
    const prog = JSON.parse(fs.readFileSync(path.join(dir, 'state', 'backlog-progress.json'), 'utf8'));
    assert.equal(prog.items.A.status, 'BLOCKED');

    const dir2 = tmp('f-runner-ok-');
    const plan2 = path.join(dir2, 'plan.json');
    fs.writeFileSync(plan2, JSON.stringify({ items: [{ id: 'B', title: 'b', handler: 'report.only' }] }, null, 2));
    let calls2 = 0;
    await runCaiRunner({
      root: ROOT, stateDir: path.join(dir2, 'state'), planPath: plan2,
      maxCycles: 1, maxItemsPerCycle: 1, intervalMs: 1,
      executor: async () => { calls2 += 1; return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ran')], outputs: [] }; },
      authorizeDispatch: allowAll,
    });
    assert.equal(calls2, 1, 'forwarded ALLOW must reach the runner executor');
  }
});
