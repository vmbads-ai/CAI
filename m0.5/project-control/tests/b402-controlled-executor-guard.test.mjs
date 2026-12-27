// CAI-WORK-411 / B-402: controlled-executor mandatory guard contract.
//
// Covers the fail-closed guard introduced in controlled-executor.mjs:
//   - ApprovalBroker ALLOW is mandatory (no bypass).
//   - Mutation mediation (surface 2) runs before the side effect and may only deny.
//   - Durable intent (appendIntentRecord) is appended and verified before the side effect.
//   - Sandbox enforcement (validateSandboxPolicy) is mandatory for runtime execution.
//   - Durable result audit (appendResultRecord) follows execution.
//   - Ambiguous / audit failure => UNKNOWN; never automatic UNKNOWN -> DONE.
//   - Generic / unverified executor callbacks are denied.
//
// NOTE (P0-5): validateSandboxPolicy requires /tmp/cai-mvp-sandbox-test to exist on
// disk; this batch does not provision it (P0-5 is separate). Tests that exercise the
// happy path create it here; the gate fails closed (WRITABLE_DIR_MISSING) when it is
// absent, which is the intended fail-closed behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const APPROVED_WRITABLE_DIR = '/tmp/cai-mvp-sandbox-test';

function tmp(pfx = 'b402-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), pfx));
}
function mkLedger() {
  const d = tmp();
  const p = path.join(d, 'TASK-LEDGER.json');
  fs.writeFileSync(
    p,
    JSON.stringify(
      { schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks: [readyTask()] },
      null,
      2
    )
  );
  const b = new TaskBoard(p);
  b.migrateIfNeeded();
  return { b, p, d };
}
function readyTask(over = {}) {
  return {
    task_id: 'T1',
    title: 't',
    priority: 'P1',
    dependencies: [],
    state: 'READY',
    acceptance_criteria: 'a',
    task_class: 'LIGHT',
    resource_requirements: { ram_mb: 64, disk_mb: 16 },
    ...over,
  };
}
function validOwnership(workerId, leaseId = 'L1', ft = 1) {
  return {
    ownerId: workerId,
    owner: workerId,
    leaseId,
    fencingToken: ft,
    status: 'ACTIVE',
    leaseExpiresAt: new Date(Date.now() + 3600000).toISOString(),
  };
}

// Provision the approved writable dir so the happy-path sandbox policy passes.
// P0-5 provisions this in production; here it is test fixture only.
fs.mkdirSync(APPROVED_WRITABLE_DIR, { recursive: true });

function baseArgs({ p, intentAuditDir, guardOver = {} }) {
  return {
    ledgerPath: p,
    taskId: 'T1',
    workerId: 'w1',
    machine: 'MACBOX',
    ctx: {},
    executor: async () => ({ ok: true, version: 'cai-result-v1', evidence: [__ws44Evidence('ok')], outputs: [] }),
    auditPath: path.join(dAudit(p), 'audit.jsonl'),
    ownershipEvidence: validOwnership('w1'),
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    guard: {
      sideEffectClass: 'opencode_runtime',
      intentAuditDir,
      sandbox: {
        enabled: true,
        required: true,
        sourceDir: ROOT,
        writableDir: APPROVED_WRITABLE_DIR,
      },
      ...guardOver,
    },
  };
}
function dAudit(p) {
  return path.dirname(p);
}

test('B-402: broker ALLOW is mandatory; DENY does not reach the guard/executor', async () => {
  const { p, d } = mkLedger();
  let executed = false;
  const r = await dispatchControlledTask({
    ledgerPath: p,
    taskId: 'T1',
    workerId: 'w1',
    machine: 'MACBOX',
    ctx: {},
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
    ownershipEvidence: validOwnership('w1'),
    authorizeDispatch: async () => ({ decision: 'DENY', reason: 'OWNER_APPROVAL_REQUIRED' }),
    guard: {
      sideEffectClass: 'opencode_runtime',
      intentAuditDir: path.join(d, 'intent-audit'),
      sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: APPROVED_WRITABLE_DIR },
    },
  });
  assert.equal(executed, false, 'executor must not run when broker denies');
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
});

test('B-402: missing guard => DENY CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP, executor does not run', async () => {
  const { p, d } = mkLedger();
  let executed = false;
  const r = await dispatchControlledTask({
    ledgerPath: p,
    taskId: 'T1',
    workerId: 'w1',
    machine: 'MACBOX',
    ctx: {},
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
    ownershipEvidence: validOwnership('w1'),
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.ok(r.reasons.includes('CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP'));
});

test('B-402: guard without intentAuditDir => DENY CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP', async () => {
  const { p, d } = mkLedger();
  let executed = false;
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: undefined }),
    ledgerPath: p,
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
    guard: {
      sideEffectClass: 'opencode_runtime',
      sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: APPROVED_WRITABLE_DIR },
    },
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.ok(r.reasons.includes('CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP'));
});

test('B-402: generic executor callback (sideEffectClass !== opencode_runtime) => DENY', async () => {
  const { p, d } = mkLedger();
  let executed = false;
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: path.join(d, 'intent-audit') }),
    ledgerPath: p,
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
    guard: {
      sideEffectClass: 'generic_callback',
      intentAuditDir: path.join(d, 'intent-audit'),
      sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: APPROVED_WRITABLE_DIR },
    },
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.ok(r.reasons.includes('GENERIC_EXECUTOR_CALLBACK_DENIED'));
});

test('B-402: sandbox not enforced => DENY SANDBOX_REQUIRED', async () => {
  const { p, d } = mkLedger();
  let executed = false;
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: path.join(d, 'intent-audit') }),
    ledgerPath: p,
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
    guard: {
      sideEffectClass: 'opencode_runtime',
      intentAuditDir: path.join(d, 'intent-audit'),
      sandbox: { enabled: false, required: true, sourceDir: ROOT, writableDir: APPROVED_WRITABLE_DIR },
    },
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.ok(r.reasons.includes('SANDBOX_REQUIRED'));
});

test('B-402: writableDir not approved => DENY SANDBOX_POLICY_INVALID / WRITABLE_DIR_NOT_APPROVED', async () => {
  const { p, d } = mkLedger();
  let executed = false;
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: path.join(d, 'intent-audit') }),
    ledgerPath: p,
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
    guard: {
      sideEffectClass: 'opencode_runtime',
      intentAuditDir: path.join(d, 'intent-audit'),
      sandbox: {
        enabled: true,
        required: true,
        sourceDir: ROOT,
        writableDir: '/tmp/not-approved',
      },
    },
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.ok(r.reasons.some((x) => String(x).includes('WRITABLE_DIR_NOT_APPROVED')));
});

test('B-402: missing sourceDir => DENY SANDBOX_POLICY_INVALID / SOURCE_DIR_REQUIRED', async () => {
  const { p, d } = mkLedger();
  let executed = false;
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: path.join(d, 'intent-audit') }),
    ledgerPath: p,
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
    guard: {
      sideEffectClass: 'opencode_runtime',
      intentAuditDir: path.join(d, 'intent-audit'),
      sandbox: { enabled: true, required: true, sourceDir: '', writableDir: APPROVED_WRITABLE_DIR },
    },
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.ok(r.reasons.some((x) => String(x).includes('SOURCE_DIR_REQUIRED')));
});

test('B-402: intent audit failure => UNKNOWN (no side effect, no auto DONE)', async () => {
  const { p, d } = mkLedger();
  // intentAuditDir is an existing FILE => appendIntentRecord's ensureDir fails closed.
  const badIntentDir = path.join(d, 'intent-file.txt');
  fs.writeFileSync(badIntentDir, 'not a directory');
  let executed = false;
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: badIntentDir }),
    ledgerPath: p,
    executor: async () => {
      executed = true;
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] };
    },
    auditPath: path.join(d, 'audit.jsonl'),
  });
  assert.equal(executed, false);
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'UNKNOWN', 'intent audit failure must fail closed to UNKNOWN');
  const t = new TaskBoard(p).load().tasks.find((x) => x.task_id === 'T1');
  assert.equal(t.state, 'UNKNOWN');
  assert.notEqual(t.state, 'DONE_VERIFIED');
});

test('B-402: valid guard + executor ok => COMPLETED, durable intent + result recorded', async () => {
  const { p, d } = mkLedger();
  const intentAuditDir = path.join(d, 'intent-audit');
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir }),
    ledgerPath: p,
    auditPath: path.join(d, 'audit.jsonl'),
  });
  assert.equal(r.ok, true);
  assert.equal(r.decision, 'COMPLETED');
  const records = path.join(intentAuditDir, 'dispatch-intent-audit.jsonl');
  assert.ok(fs.existsSync(records), 'durable intent/result records must exist');
  const content = fs.readFileSync(records, 'utf8');
  assert.ok(content.includes('"kind":"INTENT"'), 'intent record must be present');
  assert.ok(content.includes('"kind":"RESULT"'), 'result record must be present');
  const t = new TaskBoard(p).load().tasks.find((x) => x.task_id === 'T1');
  assert.equal(t.state, 'DONE_VERIFIED');
});

test('B-402: executor throw => UNKNOWN, no crash, no auto DONE', async () => {
  const { p, d } = mkLedger();
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: path.join(d, 'intent-audit') }),
    ledgerPath: p,
    executor: async () => {
      throw new Error('boom');
    },
    auditPath: path.join(d, 'audit.jsonl'),
  });
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'UNKNOWN');
  const t = new TaskBoard(p).load().tasks.find((x) => x.task_id === 'T1');
  assert.equal(t.state, 'UNKNOWN');
  assert.notEqual(t.state, 'DONE_VERIFIED');
});

test('B-402: executor unknown => UNKNOWN, no auto DONE / retry', async () => {
  const { p, d } = mkLedger();
  const r = await dispatchControlledTask({
    ...baseArgs({ p, intentAuditDir: path.join(d, 'intent-audit') }),
    ledgerPath: p,
    executor: async () => ({ ok: false, unknown: true, reason: 'UNCLEAR' }),
    auditPath: path.join(d, 'audit.jsonl'),
  });
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'UNKNOWN');
  const t = new TaskBoard(p).load().tasks.find((x) => x.task_id === 'T1');
  assert.equal(t.state, 'UNKNOWN');
  assert.notEqual(t.state, 'DONE_VERIFIED');
  const ready = new TaskBoard(p).listReady({ machine: 'MACBOX', ctx: {} });
  assert.equal(ready.length, 0, 'UNKNOWN task must not be auto-resumed to READY');
});
