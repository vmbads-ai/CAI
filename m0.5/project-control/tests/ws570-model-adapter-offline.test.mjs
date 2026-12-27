import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { adaptModelResult, createModelAdapterExecutor, mapTaskToRuntimeItem } from '../model-adapter.mjs';
import { runCoordinatorCycleWithModelAdapter } from '../coordinator-model-executor.mjs';
import { makeOpenCodeExecutor } from '../cai-runner.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

// WS570 (CAI-GRANT-P2-WS570-MODEL-ADAPTER-OFFLINE): offline adapter/provider
// contract. All transports are injected fakes or a local fake executable;
// no provider/model is called and no authorization is self-granted.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const SECRET = 'sk-1234567890SECRETVALUE';

function baseTask(over = {}) {
  return {
    task_id: 'T1', description: 'd', work_package: 'WP', priority: 'P1',
    estimated_duration_min: 5, estimated_duration_max: 10, actual_duration: null,
    dependencies: [], assigned_to: 'AUTO', owner: null,
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: { ram_mb: 64, cpu_cores: 1, disk_mb: 16 },
    task_class: 'LIGHT', lease_id: null, lease_expires_at: null, heartbeat_at: null,
    attempt_count: 0, checkpoint: null, acceptance_criteria: 'acc', outputs: [], evidence: [], tests: [],
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), completed_at: null,
    state: 'READY', legacy_state: 'READY', history: [], ...over,
  };
}
function mkLedger(taskOver = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws570-'));
  const p = path.join(dir, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const task = baseTask({ created_at: now, updated_at: now, ...taskOver });
  fs.writeFileSync(p, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now, tasks: [task] }, null, 2));
  return { p, dir };
}
const readTask = (p) => JSON.parse(fs.readFileSync(p, 'utf8')).tasks.find(x => x.task_id === 'T1');

test('WS570 adapter maps structured task and preserves evidence object verbatim', async () => {
  const seen = [];
  const evidence = __ws44Evidence('contract');
  const executor = createModelAdapterExecutor({
    runtimeExecutor: async (item, ctx) => {
      seen.push({ item: { ...item }, ctxTaskId: ctx.task?.task_id });
      return { ok: true, evidence: [evidence], outputs: ['out'], note: 'ok' };
    },
  });
  const mapped = mapTaskToRuntimeItem(baseTask({ title: 'Structured title' }));
  assert.equal(mapped.id, 'T1');
  assert.equal(mapped.task_id, 'T1');
  assert.equal(mapped.title, 'Structured title');
  assert.equal(mapped.acceptance, 'acc');
  const out = await executor(baseTask({ title: 'Structured title' }), { leaseId: 'L1' }, {});
  assert.equal(out.ok, true);
  assert.equal(out.status, 'COMPLETED');
  assert.equal(out.version, 'cai-result-v1');
  assert.deepEqual(out.evidence, [evidence]);
  assert.deepEqual(seen[0].item, mapped);
  assert.equal(seen[0].ctxTaskId, 'T1');
});

test('WS570 adaptModelResult never upgrades blocked/unknown/failed/no-evidence/malformed', () => {
  const cases = [
    [{ ok: false, blocked: true, reason: 'BLOCKED' }, 'BLOCKED'],
    [{ ok: false, unknown: true, reason: 'UNKNOWN' }, 'UNKNOWN'],
    [{ ok: false, reason: 'FAILED_X' }, 'FAILED'],
    [{ ok: true, evidence: [] }, 'UNKNOWN'],
    [null, 'UNKNOWN'],
    ['garbage', 'UNKNOWN'],
    [{ decision: 'ALLOW', ok: false, reason: 'PENDING_AUTH' }, 'FAILED'],
  ];
  for (const [input, expected] of cases) {
    const out = adaptModelResult(input, { taskId: 'T1' });
    assert.equal(out.status, expected, JSON.stringify(input));
    assert.equal(out.ok, false);
    assert.notEqual(out.nextState, 'DONE_VERIFIED');
  }
});

test('WS570 adapter exception and timeout-shaped errors fail closed to UNKNOWN', async () => {
  const boom = createModelAdapterExecutor({ runtimeExecutor: async () => { throw new Error('boom'); } });
  const r1 = await boom(baseTask(), {}, {});
  assert.equal(r1.status, 'UNKNOWN');
  assert.equal(r1.reason, 'EXECUTOR_EXCEPTION');
  const slow = createModelAdapterExecutor({ runtimeExecutor: async () => { const e = new Error('ETIMEDOUT'); e.code = 'ETIMEDOUT'; throw e; } });
  const r2 = await slow(baseTask(), {}, {});
  assert.equal(r2.status, 'UNKNOWN');
  assert.equal(r2.reason, 'TIMEOUT');
});

test('WS570 adapter redacts secrets from note/reason/outputs and exception text', async () => {
  const executor = createModelAdapterExecutor({
    runtimeExecutor: async () => ({
      ok: true,
      evidence: [__ws44Evidence('redact')],
      outputs: [`api_key=${SECRET}`],
      note: `api_key=${SECRET}`,
      reason: `Bearer ${SECRET}`,
    }),
  });
  const out = await executor(baseTask(), {}, {});
  const serialized = JSON.stringify(out);
  assert.equal(serialized.includes(SECRET), false);
  assert.match(serialized, /REDACTED/);

  const throwing = createModelAdapterExecutor({
    runtimeExecutor: async () => { throw new Error(`leaked ${SECRET}`); },
  });
  const failed = await throwing(baseTask(), {}, {});
  assert.equal(JSON.stringify(failed).includes(SECRET), false);
  assert.match(failed.note, /REDACTED/);
});

test('WS570 concurrent adapter calls do not mix task context or evidence', async () => {
  const executor = createModelAdapterExecutor({
    runtimeExecutor: async (item) => {
      await new Promise((r) => setTimeout(r, item.id === 'TA' ? 20 : 1));
      return { ok: true, evidence: [__ws44Evidence(`for-${item.id}`)] };
    },
  });
  const [a, b] = await Promise.all([
    executor(baseTask({ task_id: 'TA' }), {}, {}),
    executor(baseTask({ task_id: 'TB' }), {}, {}),
  ]);
  assert.equal(a.task_id, 'TA');
  assert.equal(b.task_id, 'TB');
  assert.equal(fs.readFileSync(a.evidence[0].path, 'utf8').includes('for-TA'), true);
  assert.equal(fs.readFileSync(b.evidence[0].path, 'utf8').includes('for-TB'), true);
});

test('WS570 coordinator: DENY and PENDING_AUTH block runtime; string evidence cannot complete', async () => {
  for (const decision of ['DENY', 'PENDING_AUTH']) {
    const { p, dir } = mkLedger();
    let calls = 0;
    try {
      const r = await runCoordinatorCycleWithModelAdapter({
        ledgerPath: p, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
        runtimeExecutor: async () => { calls++; return { ok: true, evidence: [__ws44Evidence('nope')] }; },
        authorizeDispatch: async () => ({ decision, reason: 'TEST' }),
      });
      assert.equal(calls, 0, decision);
      assert.equal(r.results[0].action, 'DENY', decision);
      assert.notEqual(readTask(p).state, 'DONE_VERIFIED', decision);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  const { p, dir } = mkLedger();
  let calls = 0;
  try {
    const r = await runCoordinatorCycleWithModelAdapter({
      ledgerPath: p, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
      runtimeExecutor: async () => { calls++; return { ok: true, evidence: ['plain-string-evidence'] }; },
      authorizeDispatch: ALLOW,
    });
    assert.equal(calls, 1);
    assert.equal(r.results[0].action, 'UNKNOWN');
    assert.notEqual(readTask(p).state, 'DONE_VERIFIED');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS570 coordinator completed task is not rerun on a second cycle', async () => {
  const { p, dir } = mkLedger();
  let calls = 0;
  const runtimeExecutor = async () => { calls++; return { ok: true, evidence: [__ws44Evidence('once')] }; };
  try {
    const r1 = await runCoordinatorCycleWithModelAdapter({
      ledgerPath: p, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
      runtimeExecutor, authorizeDispatch: ALLOW,
    });
    assert.equal(r1.results[0].action, 'DONE');
    assert.equal(readTask(p).state, 'DONE_VERIFIED');
    const r2 = await runCoordinatorCycleWithModelAdapter({
      ledgerPath: p, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
      runtimeExecutor,
      authorizeDispatch: async () => { throw new Error('must not authorize terminal task'); },
    });
    assert.equal(r2.count, 0);
    assert.equal(calls, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS570 makeOpenCodeExecutor transient PROCESS_EXIT retries once then completes with enriched evidence', async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws570-fixture-'));
  const fake = path.join(dir, 'fake-opencode.mjs');
  const evidencePath = path.join('/tmp/cai-mvp-sandbox-test', `ws570-evidence-${process.pid}-${Date.now()}.txt`);
  const callsPath = path.join('/tmp/cai-mvp-sandbox-test', `ws570-calls-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const callsPath = process.env.WS570_CALLS_PATH;
const evidencePath = process.env.WS570_EVIDENCE_PATH;
let count = 0;
try { count = Number(fs.readFileSync(callsPath, 'utf8') || '0'); } catch {}
fs.writeFileSync(callsPath, String(count + 1));
if (count === 0) {
  console.error('transient process exit');
  process.exit(3);
}
fs.writeFileSync(evidencePath, 'ws570-retry-evidence');
const text = 'STATUS: COMPLETED\\nEVIDENCE: ' + evidencePath;
console.log(JSON.stringify({ type: 'text', sessionID: 'ws570-session', part: { text } }));
console.log(JSON.stringify({ type: 'step_finish', sessionID: 'ws570-session', part: { reason: 'stop' } }));
`);
  fs.chmodSync(fake, 0o755);
  try {
    const executor = makeOpenCodeExecutor({
      opencodeCmd: fake,
      cwd: ROOT,
      sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: '/tmp/cai-mvp-sandbox-test' },
      intentAuditDir: path.join(dir, 'audit'),
      transientRetries: 1,
      backoffMs: 1,
      taskTimeoutMs: 10000,
      env: { WS570_CALLS_PATH: callsPath, WS570_EVIDENCE_PATH: evidencePath },
    });
    const r = await executor({ id: 'T1', title: 'retry task' }, {});
    assert.equal(fs.readFileSync(callsPath, 'utf8'), '2');
    assert.equal(r.ok, true);
    assert.equal(r.evidence.length, 1);
    assert.equal(typeof r.evidence[0], 'object');
    assert.equal(r.evidence[0].sha256, shaFile(evidencePath));
    assert.equal(r.evidence[0].sha256, shaOf('ws570-retry-evidence'));
  } finally {
    try { fs.unlinkSync(evidencePath); } catch {}
    try { fs.unlinkSync(callsPath); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
