import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'h07-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2)); return {p,d}; }
function readyTask(id='T1'){ const now=new Date().toISOString(); return {task_id:id,description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}; }

test('H07: concurrent claims only one succeeds', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c1=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const c2=b.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(c1.ok,true);
  assert.equal(c2.ok,false);
});

test('H07: stale fencing cannot mutate/release after recovery', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(c.ok,true);
  const stale={owner:'w1',leaseId:c.lease.leaseId,fencingToken:999};
  assert.equal(b.heartbeat('T1',stale).ok,false);
  assert.equal(b.release('T1',{...stale,reason:'x'}).ok,false);
  assert.equal(b.complete('T1',{...stale,evidence:[]}).ok,false);
});

test('H07: reconcile is idempotent for already-reconciled task', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);
  const r1=b.reconcileExpiredLeases({now:Date.now()+1000,actor:'test'});
  const r2=b.reconcileExpiredLeases({now:Date.now()+2000,actor:'test'});
  assert.equal(r1.changes.length,1);
  assert.equal(r2.changes.length,0);
});
