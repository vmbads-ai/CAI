import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCoordinatorCycleWithModelAdapter } from '../coordinator-model-executor.mjs';
import { makeOpenCodeExecutor } from '../cai-runner.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-b395d-'));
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
  return {p,d};
}
function readTask(p){ return JSON.parse(fs.readFileSync(p,'utf8')).tasks.find(x=>x.task_id==='T1'); }

test('B395D: DENY prevents runtime invocation (zero runtime calls)', async () => {
  const {p,d}=mkLedger();
  let calls=0;
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1,
    runtimeExecutor: async ()=>{ calls++; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]}; },
    authorizeDispatch: async ()=>({ decision:'DENY', reason:'NO' }),
    intentAuditDir: path.join(d,'audit'),
    sandbox: { required:true, enabled:false },
  });
  assert.equal(calls, 0);
  assert.equal(r.results[0].action,'DENY');
  assert.notEqual(readTask(p).state,'DONE_VERIFIED');
});

test('B395D: sandbox required but not enforced => fail-closed, no runtime call', async () => {
  const {p,d}=mkLedger();
  let calls=0;
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1,
    runtimeExecutor: async ()=>{ calls++; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]}; },
    authorizeDispatch: async ()=>({ decision:'ALLOW', reason:'TEST' }),
    intentAuditDir: path.join(d,'audit'),
    sandbox: { required:true, enabled:false },
  });
  assert.equal(calls, 0);
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.notEqual(readTask(p).state,'DONE_VERIFIED');
});

test('B395D: intent audit dir unwritable/missing parent path fails closed before runtime', async () => {
  const {p}=mkLedger();
  let calls=0;
  // Use a path that cannot be created as a file/dir collision: create a file where dir is expected
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'cai-b395d-bad-'));
  const blocker = path.join(base,'not-a-dir');
  fs.writeFileSync(blocker,'x');
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1,
    runtimeExecutor: async ()=>{ calls++; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]}; },
    authorizeDispatch: async ()=>({ decision:'ALLOW', reason:'TEST' }),
    intentAuditDir: path.join(blocker,'audit'), // cannot mkdir under file
    sandbox: { required:false, enabled:false },
  });
  assert.equal(calls, 0);
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.notEqual(readTask(p).state,'DONE_VERIFIED');
});

test('B395D: durable intent and result recorded on allowed execution', async () => {
  const {p,d}=mkLedger();
  const auditDir = path.join(d,'audit');
  let calls=0;
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1,
    runtimeExecutor: async ()=>{ calls++; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e1')]}; },
    authorizeDispatch: async ()=>({ decision:'ALLOW', reason:'TEST' }),
    intentAuditDir: auditDir,
    sandbox: { required:false, enabled:false },
  });
  assert.equal(calls, 1);
  assert.equal(r.results[0].action,'DONE');
  const lines = fs.readFileSync(path.join(auditDir,'dispatch-intent-audit.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(lines[0].kind,'INTENT');
  assert.equal(lines[1].kind,'RESULT');
  assert.equal(lines[1].status,'COMPLETED');
});

test('B395D: result audit failure => UNKNOWN, never DONE', async () => {
  const {p,d}=mkLedger();
  const auditDir = path.join(d,'audit');
  // Pre-create audit dir and make checkpoint unreadable/wrong after intent? Easier: make records path a directory after intent by tampering in runtime.
  let calls=0;
  const runtimeExecutor = async ()=>{
    calls++;
    // corrupt checkpoint to force post-append verify failure
    const cp = path.join(auditDir,'dispatch-intent-audit.checkpoint.json');
    const obj = JSON.parse(fs.readFileSync(cp,'utf8'));
    obj.record_count = 999;
    fs.writeFileSync(cp, JSON.stringify(obj));
    return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e1')]};
  };
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1,
    runtimeExecutor,
    authorizeDispatch: async ()=>({ decision:'ALLOW', reason:'TEST' }),
    intentAuditDir: auditDir,
    sandbox: { required:false, enabled:false },
  });
  assert.equal(calls, 1);
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.notEqual(readTask(p).state,'DONE_VERIFIED');
});

test('B395D: cai-runner sandbox mode fails closed without real workload when mandatory guard config missing', async () => {
  // No real opencode execution: mandatory guard fails closed before spawn.
  const ex = makeOpenCodeExecutor({
    opencodeCmd: process.execPath, // harmless if ever spawned, but should not spawn
    sandbox: { enabled:true, sourceDir: process.cwd(), writableDir: '/tmp/cai-mvp-sandbox-test' },
  });
  const r = await ex({ id:'T1', title:'t' }, {});
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'RUNTIME_GUARD_REQUIRED');
  assert.deepEqual(r.evidence, ['SANDBOX_REQUIRED_AND_ENABLED']);
});
