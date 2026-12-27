import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCoordinatorCycleWithModelAdapter } from '../coordinator-model-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-int-'));
  const p = path.join(d, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const task = {
    task_id:'T1', description:'t', work_package:'WP', priority:'P1',
    estimated_duration_min:5, estimated_duration_max:10, actual_duration:null,
    dependencies:[], assigned_to:'AUTO', owner:null,
    required_capabilities:[], required_tools:[], required_model_capabilities:[],
    resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},
    task_class:'LIGHT', lease_id:null, lease_expires_at:null, heartbeat_at:null,
    attempt_count:0, checkpoint:null, acceptance_criteria:'a', outputs:[], evidence:[], tests:[],
    created_at:now, updated_at:now, completed_at:null, state:'READY', legacy_state:'READY', history:[]
  };
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[task]},null,2));
  return p;
}

function readTask(ledgerPath, id='T1') {
  return JSON.parse(fs.readFileSync(ledgerPath,'utf8')).tasks.find(x=>x.task_id===id);
}

async function runCase({ runtimeExecutor, authorizeDispatch, execTimeoutMs=0 }) {
  const ledgerPath = mkLedger();
  let runtimeCalls = 0;
  let authCalls = 0;
  let authCalledBeforeRuntime = false;
  const wrappedRuntime = async (item, ctx) => {
    runtimeCalls++;
    if (authCalls === 0) authCalledBeforeRuntime = false;
    return runtimeExecutor(item, ctx);
  };
  const wrappedAuth = async (req) => {
    authCalls++;
    if (runtimeCalls > 0) authCalledBeforeRuntime = false;
    else authCalledBeforeRuntime = authCalls === 1 && runtimeCalls === 0;
    if (typeof authorizeDispatch === 'function') return authorizeDispatch(req);
    return authorizeDispatch;
  };
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath,
    machine:'MACBOX',
    owner:'macbox-coordinator',
    ctx:{},
    maxTasks:1,
    execTimeoutMs,
    runtimeExecutor: wrappedRuntime,
    authorizeDispatch: wrappedAuth,
  });
  const task = readTask(ledgerPath);
  return { r, task, runtimeCalls, authCalls, authCalledBeforeRuntime, ledgerPath };
}

test('1. COMPLETED + valid evidence => DONE_VERIFIED', async () => {
  const { r, task, runtimeCalls, authCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    runtimeExecutor: async () => ({ ok:true, evidence:[__ws44Evidence('e1')], note:'ok' }),
  });
  assert.equal(authCalls, 1);
  assert.equal(runtimeCalls, 1);
  assert.equal(r.results[0].action, 'DONE');
  assert.equal(task.state, 'DONE_VERIFIED');
  // DF-3: evidence is now the verified artifact object (path + recomputed SHA-256).
  assert.equal(task.evidence.length, 1);
  assert.equal(typeof task.evidence[0].path, 'string');
  assert.match(task.evidence[0].sha256, /^[a-f0-9]{64}$/);
});

test('2. COMPLETED without evidence => never DONE_VERIFIED', async () => {
  const { r, task, runtimeCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    runtimeExecutor: async () => ({ ok:true, evidence:[] }),
  });
  assert.equal(runtimeCalls, 1);
  assert.equal(r.results[0].action, 'UNKNOWN');
  assert.notEqual(task.state, 'DONE_VERIFIED');
  assert.notEqual(task.state, 'DONE');
});

test('3. BLOCKED => remains BLOCKED', async () => {
  const { r, task, runtimeCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    runtimeExecutor: async () => ({ ok:false, blocked:true, reason:'BLOCKED' }),
  });
  assert.equal(runtimeCalls, 1);
  assert.equal(r.results[0].action, 'BLOCKED');
  assert.equal(task.state, 'BLOCKED');
});

test('4. UNKNOWN => never DONE_VERIFIED', async () => {
  const { r, task, runtimeCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    runtimeExecutor: async () => ({ ok:false, unknown:true, reason:'UNKNOWN' }),
  });
  assert.equal(runtimeCalls, 1);
  assert.equal(r.results[0].action, 'UNKNOWN');
  assert.notEqual(task.state, 'DONE_VERIFIED');
  assert.notEqual(task.state, 'DONE');
});

test('5. FAILED => never DONE_VERIFIED', async () => {
  const { r, task, runtimeCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    runtimeExecutor: async () => ({ ok:false, reason:'FAILED_X' }),
  });
  assert.equal(runtimeCalls, 1);
  assert.notEqual(r.results[0].action, 'DONE');
  assert.equal(r.results[0].action, 'RELEASED');
  assert.equal(task.state, 'READY');
  assert.notEqual(task.state, 'DONE_VERIFIED');
});

test('6. Timeout => fail-closed UNKNOWN', async () => {
  const { r, task, runtimeCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    runtimeExecutor: async () => { const e = new Error('ETIMEDOUT'); e.code = 'ETIMEDOUT'; throw e; },
  });
  assert.equal(runtimeCalls, 1);
  assert.equal(r.results[0].action, 'UNKNOWN');
  assert.notEqual(task.state, 'DONE_VERIFIED');
});

test('7. Malformed result => fail-closed UNKNOWN, never DONE_VERIFIED', async () => {
  const { r, task, runtimeCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    runtimeExecutor: async () => null,
  });
  assert.equal(runtimeCalls, 1);
  assert.equal(r.results[0].action, 'UNKNOWN');
  assert.notEqual(task.state, 'DONE_VERIFIED');
});

test('8. Approval DENY => runtime call count = 0', async () => {
  const { r, task, runtimeCalls, authCalls } = await runCase({
    authorizeDispatch: async () => ({ decision:'DENY', reason:'NO' }),
    runtimeExecutor: async () => ({ ok:true, evidence:[__ws44Evidence('should-not-run')] }),
  });
  assert.equal(authCalls, 1);
  assert.equal(runtimeCalls, 0);
  assert.equal(r.results[0].action, 'DENY');
  assert.notEqual(task.state, 'DONE_VERIFIED');
  assert.notEqual(task.state, 'BLOCKED');
  assert.equal(task.state, 'READY');
});

test('9. Authorization exception => runtime call count = 0', async () => {
  const { r, task, runtimeCalls, authCalls } = await runCase({
    authorizeDispatch: async () => { throw new Error('AUTH_DOWN'); },
    runtimeExecutor: async () => ({ ok:true, evidence:[__ws44Evidence('should-not-run')] }),
  });
  assert.equal(authCalls, 1);
  assert.equal(runtimeCalls, 0);
  assert.equal(r.results[0].action, 'DENY');
  assert.notEqual(task.state, 'DONE_VERIFIED');
  assert.equal(task.state, 'READY');
});

test('10. Runtime call ordering relative to authorization (allow path)', async () => {
  const ledgerPath = mkLedger();
  const events = [];
  const runtimeExecutor = async () => { events.push('runtime'); return { ok:true, evidence:[__ws44Evidence('e1')] }; };
  const authorizeDispatch = async () => { events.push('auth'); return { decision:'ALLOW', reason:'TEST' }; };
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath,
    machine:'MACBOX',
    owner:'macbox-coordinator',
    ctx:{},
    maxTasks:1,
    runtimeExecutor,
    authorizeDispatch,
  });
  assert.deepEqual(events, ['auth', 'runtime']);
  assert.equal(r.results[0].action, 'DONE');
  const task = readTask(ledgerPath);
  assert.equal(task.state, 'DONE_VERIFIED');
});
