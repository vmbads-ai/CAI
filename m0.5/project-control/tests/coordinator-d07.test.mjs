import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCoordinatorCycle, dispatchTvboxTasks } from '../coordinator.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'coord-d07-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p,d};
}
function readyTask(over={}){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}

test('D07 coordinator runCoordinatorCycle: normal path still executes', async () => {
  const {p}=mkLedger([readyTask()]);
  let executed=false;
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{},
    executor: async () => { executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    maxTasks:1,
  });
  assert.equal(executed,true);
  assert.equal(r.results[0].action,'DONE');
});

test('D07 coordinator runCoordinatorCycle: drift before dispatch denies and does not execute', async () => {
  const {p}=mkLedger([readyTask()]);
  let executed=false;
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{},
    executor: async () => { executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    maxTasks:1,
    preDispatchHook: async ({board, task}) => {
      const l=board.load(); const t=l.tasks.find(x=>x.task_id===task.task_id); t.fencing_token=999; board.save(l);
    }
  });
  assert.equal(executed,false);
  assert.equal(r.results[0].action,'DENY');
  assert.equal(r.results[0].reason,'TOCTOU_PRECHECK_FAILED');
});

test('D07 coordinator dispatchTvboxTasks: drift before remote dispatch denies and no SSH', () => {
  const {p,d}=mkLedger([readyTask()]);
  const secretPath=path.join(d,'secret'); fs.writeFileSync(secretPath,'0123456789abcdef0123456789abcdef');
  const r = dispatchTvboxTasks({
    ledgerPath:p, owner:'macbox-coordinator', localSecretPath:secretPath, tvboxSecretPath:'/tmp/fake-secret',
    workerLocalPath:'project-control/tvbox-worker.mjs', maxTasks:1,
    tvboxCtx:{capabilities:['shell','node'],tools:['bash','node','python3'],resources:{available_ram_mb:686,free_disk_mb:872,cpu_cores:2,load_1m:0},max_concurrent:1,running_count:0,disk_reserve_mb:256,allowed_task_classes:['LIGHT','VERY_LIGHT'],reject_unknown_class:true,prefer_task_class:'LIGHT_FIRST'},
    preDispatchHook: ({board, task}) => {
      const l=board.load(); const t=l.tasks.find(x=>x.task_id===task.task_id); t.fencing_token=999; board.save(l);
    }
  });
  assert.equal(r.results[0].action,'DENY');
  assert.equal(r.results[0].reason,'TOCTOU_PRECHECK_FAILED');
  // task should remain claimed by drift? fencing was changed, release with stale fencing fails closed; task is still CLAIMED with tampered fencing - fail-closed, no remote dispatch
  const t=JSON.parse(fs.readFileSync(p,'utf8')).tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE_VERIFIED');
});

test('J01 coordinator consumer: success result without evidence or with wrong schema version cannot complete', async () => {
  const {p}=mkLedger([readyTask()]);
  const r=await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,machine:'MACBOX',owner:'macbox-coordinator',ctx:{},maxTasks:1,
    executor:async()=>({ok:true})});
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.equal(r.results[0].reason,'INVALID_RESULT_SHAPE');
  assert.equal(JSON.parse(fs.readFileSync(p,'utf8')).tasks[0].state,'UNKNOWN');

  const {p:p2}=mkLedger([readyTask()]);
  const r2=await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p2,machine:'MACBOX',owner:'macbox-coordinator',ctx:{},maxTasks:1,
    executor:async()=>({ok:true,version:'cai-result-v0',evidence:[__ws44Evidence('e')],result_schema_version:'cai-result-v0'})});
  assert.equal(r2.results[0].action,'UNKNOWN');
  assert.equal(r2.results[0].reason,'INVALID_RESULT_SHAPE');
  assert.ok(r2.results[0].reasons.includes('BAD_VERSION'));
  assert.notEqual(JSON.parse(fs.readFileSync(p2,'utf8')).tasks[0].state,'DONE_VERIFIED');
});

test('CAI-WORK-387 coordinator: BLOCKED result is preserved (not READY)', async () => {
  const {p}=mkLedger([readyTask()]);
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1,
    executor: async () => ({ ok:false, blocked:true, reason:'BLOCKED' }),
  });
  assert.equal(r.results[0].action,'BLOCKED');
  assert.equal(r.results[0].nextState,'BLOCKED');
  const t=JSON.parse(fs.readFileSync(p,'utf8')).tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'BLOCKED');
});
