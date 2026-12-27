import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCoordinatorModelExecutor, runCoordinatorCycleWithModelAdapter } from '../coordinator-model-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-comp-'));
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

test('createCoordinatorModelExecutor returns an executor function', () => {
  const ex = createCoordinatorModelExecutor({ runtimeExecutor: async () => ({ ok:true, evidence:[__ws44Evidence('e')] }) });
  assert.equal(typeof ex, 'function');
});

test('composition calls runCoordinatorCycle with adapted executor (COMPLETED+evidence)', async () => {
  const ledgerPath = mkLedger();
  let seenItem = null;
  const runtimeExecutor = async (item) => { seenItem = item; return { ok:true, evidence:[__ws44Evidence('ev1')], note:'ok' }; };
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath,
    machine:'MACBOX',
    owner:'macbox-coordinator',
    ctx:{},
    maxTasks:1,
    runtimeExecutor,
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
  });
  assert.equal(seenItem.id, 'T1');
  assert.equal(r.results[0].action, 'DONE');
  const t = JSON.parse(fs.readFileSync(ledgerPath,'utf8')).tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state, 'DONE_VERIFIED');
});

test('composition preserves BLOCKED through coordinator', async () => {
  const ledgerPath = mkLedger();
  const runtimeExecutor = async () => ({ ok:false, blocked:true, reason:'BLOCKED' });
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath,
    machine:'MACBOX',
    owner:'macbox-coordinator',
    ctx:{},
    maxTasks:1,
    runtimeExecutor,
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
  });
  assert.equal(r.results[0].action, 'BLOCKED');
  const t = JSON.parse(fs.readFileSync(ledgerPath,'utf8')).tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state, 'BLOCKED');
});

test('composition preserves UNKNOWN fail-closed through coordinator', async () => {
  const ledgerPath = mkLedger();
  const runtimeExecutor = async () => ({ ok:false, unknown:true, reason:'UNKNOWN' });
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath,
    machine:'MACBOX',
    owner:'macbox-coordinator',
    ctx:{},
    maxTasks:1,
    runtimeExecutor,
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
  });
  assert.equal(r.results[0].action, 'UNKNOWN');
  const t = JSON.parse(fs.readFileSync(ledgerPath,'utf8')).tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state, 'DONE_VERIFIED');
});
