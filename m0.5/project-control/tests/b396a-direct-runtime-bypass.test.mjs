import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeOpenCodeExecutor, runCaiRunner } from '../cai-runner.mjs';
import { createCoordinatorModelExecutor, runCoordinatorCycleWithModelAdapter } from '../coordinator-model-executor.mjs';

function mkPlan() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-b396a-'));
  const p = path.join(d, 'plan.json');
  fs.writeFileSync(p, JSON.stringify({items:[{id:'A',title:'a',deps:[]}]},null,2));
  return {d,p};
}

test('makeOpenCodeExecutor fails closed before spawn when sandbox missing', async () => {
  const ex = makeOpenCodeExecutor({ opencodeCmd: process.execPath, cwd: process.cwd() });
  const r = await ex({id:'T1', title:'t'}, {});
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'RUNTIME_GUARD_REQUIRED');
});

test('makeOpenCodeExecutor fails closed when sandbox not required/enabled', async () => {
  const ex = makeOpenCodeExecutor({ sandbox:{enabled:true, required:false, sourceDir:process.cwd(), writableDir:'/tmp/cai-mvp-sandbox-test'}, intentAuditDir:'/tmp/x' });
  const r = await ex({id:'T1'}, {});
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'RUNTIME_GUARD_REQUIRED');
});

test('makeOpenCodeExecutor fails closed when intent audit missing', async () => {
  const ex = makeOpenCodeExecutor({ sandbox:{enabled:true, required:true, sourceDir:process.cwd(), writableDir:'/tmp/cai-mvp-sandbox-test'} });
  const r = await ex({id:'T1'}, {});
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'RUNTIME_GUARD_REQUIRED');
  assert.deepEqual(r.evidence, ['INTENT_AUDIT_REQUIRED']);
});

test('runCaiRunner rejects default runtime path when mandatory guard config missing', async () => {
  const {d,p} = mkPlan();
  const r = await runCaiRunner({ root:process.cwd(), stateDir:path.join(d,'state'), planPath:p, maxCycles:1 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'RUNTIME_GUARD_REQUIRED');
});

test('runCaiRunner preserves custom executor behavior (no real runtime)', async () => {
  const {d,p} = mkPlan();
  const seen=[];
  const r = await runCaiRunner({ root:process.cwd(), stateDir:path.join(d,'state'), planPath:p, maxCycles:1, authorizeDispatch: async ()=>({decision:'ALLOW',reason:'TEST'}), executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:['ok']}; } });
  assert.equal(r.ok, true);
  assert.deepEqual(seen,['A']);
});

test('coordinator composition rejects missing mandatory guard config for real runtime path', async () => {
  assert.throws(() => createCoordinatorModelExecutor({}), /RUNTIME_GUARD_REQUIRED/);
  assert.throws(() => createCoordinatorModelExecutor({ sandbox:{enabled:true,required:true,sourceDir:process.cwd(),writableDir:'/tmp/cai-mvp-sandbox-test'} }), /RUNTIME_GUARD_REQUIRED/);
});

test('coordinator composition preserves injected custom runtime executor behavior', async () => {
  const ex = createCoordinatorModelExecutor({ runtimeExecutor: async ()=>({ok:true,version:'cai-result-v1',evidence:['e']}) });
  assert.equal(typeof ex, 'function');
});

test('runCoordinatorCycleWithModelAdapter fails closed before runtime when real runtime guards missing', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-b396a-ledger-'));
  const ledgerPath = path.join(d,'TASK-LEDGER.json');
  const now = new Date().toISOString();
  fs.writeFileSync(ledgerPath, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2));
  await assert.rejects(() => runCoordinatorCycleWithModelAdapter({ ledgerPath, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1, authorizeDispatch: async ()=>({decision:'ALLOW'}) }), /RUNTIME_GUARD_REQUIRED/);
});
