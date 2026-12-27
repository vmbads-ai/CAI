import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'b06g05-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p,d};
}
function readyTask(over={}){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}

test('B06/G05: duplicate ACK is idempotent and does not change canonical state', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const d1=b.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{dup:1}});
  const d2=b.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{dup:2}});
  assert.equal(d1.ok,true);
  assert.equal(d2.ok,true);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'CLAIMED');
});

test('B06/G05: heartbeat duplicate/out-of-order seq handled fail-closed/idempotent', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const h1=b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,worker:'w1',seq:1});
  assert.equal(h1.ok,true); assert.equal(h1.duplicate,false);
  const dup=b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,worker:'w1',seq:1});
  assert.equal(dup.ok,true); assert.equal(dup.duplicate,true);
  const ooo=b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,worker:'w1',seq:0});
  assert.equal(ooo.ok,false);
});

test('B06/G05: lease expiry reconciles to UNKNOWN (fail-closed), not auto-resumed', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  b.reconcileExpiredLeases({now:Date.now()+60000,actor:'test'});
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.equal(b.listReady({machine:'MACBOX',ctx:{}}).length,0);
});

test('B06/G05: completion is idempotency/fencing guarded', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']}).ok,true);
  assert.equal(b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']}).ok,false);
});
