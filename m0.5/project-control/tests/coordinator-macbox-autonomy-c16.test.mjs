import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMacboxAutonomousCycle } from '../coordinator.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'c16mac-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return p;
}
const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};

test('coordinator MacBox autonomous cycle: READY->CLAIM->EXECUTE->COMPLETE->NEXT', async () => {
  const p=mkLedger([
    {task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'T2',title:'t2',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
  ]);
  const r=await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, workerId:'macbox-w1', ctx, maxTasks:2,
    capabilityReport:{capabilities:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY'],status:'IDLE',heartbeat_ts:new Date().toISOString()},
    executor:async(task)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(`ev:${task.task_id}`)],note:'ok'})
  });
  assert.equal(r.ok,true);
  assert.equal(r.results.filter(x=>x.action==='DONE').length,2);
  const ledger=JSON.parse(fs.readFileSync(p,'utf8'));
  assert.ok(ledger.tasks.every(t=>t.state==='DONE'||t.state==='DONE_VERIFIED'));
});

test('coordinator MacBox autonomous cycle: no READY stops safely', async () => {
  const p=mkLedger([{task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'DONE_VERIFIED',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const r=await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,workerId:'macbox-w1',ctx,maxTasks:2,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')]})});
  assert.equal(r.results[0].action,'IDLE_NO_READY');
});

test('coordinator MacBox autonomous cycle: UNKNOWN fail-closed, no continuation', async () => {
  const p=mkLedger([
    {task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'T2',title:'t2',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
  ]);
  const r=await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, workerId:'macbox-w1', ctx, maxTasks:2,
    capabilityReport:{capabilities:['LIGHT'],status:'IDLE',heartbeat_ts:new Date().toISOString()},
    executor:async(task)=> task.task_id==='T1' ? {ok:false,unknown:true,reason:'DISCONNECT'} : {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}
  });
  assert.equal(r.results[0].action,'UNKNOWN');
  const ledger=JSON.parse(fs.readFileSync(p,'utf8'));
  assert.equal(ledger.tasks.find(t=>t.task_id==='T2').state,'READY');
});
