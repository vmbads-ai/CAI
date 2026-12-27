import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'b11-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p};
}
function readyTask(){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]};
}

test('B11 duplicate completion is fail-closed and does not corrupt DONE_VERIFIED state', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(c.ok,true);
  const d1=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  assert.equal(d1.ok,true);
  const d2=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e2']});
  assert.equal(d2.ok,false); // fail-closed duplicate
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'DONE_VERIFIED');
  assert.equal(t.evidence.filter(e=>e==='e2').length,0);
});

test('B11 concurrent/sequential completion with stale fencing is rejected', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c1=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  // complete first
  const ok=b.complete('T1',{owner:'w1',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,evidence:['e1']});
  assert.equal(ok.ok,true);
  // stale fencing attempt
  const stale=b.complete('T1',{owner:'w1',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken-1,evidence:['stale']});
  assert.equal(stale.ok,false);
});

test('B11 release after complete is fail-closed', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  const rel=b.release('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,reason:'late'});
  assert.equal(rel.ok,false);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});
