import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';

function tmp(pfx='d07f-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function mkLedger(tasks){
  const d=tmp(); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p,d};
}
function readyTask(over={}){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}
function own(w='w1',over={}){ return {ownerId:w,owner:w,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString(),...over}; }

test('D07 final: duplicate ACK does not mutate canonical state or ownership', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const before = JSON.stringify(b.load().tasks.find(x=>x.task_id==='T1'));
  b.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{n:1}});
  const after = b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(after.state,'CLAIMED');
  assert.equal(after.owner,'w1');
  assert.equal(after.lease_id,c.lease.leaseId);
});

test('D07 final: lost ACK / UNKNOWN moves to fail-closed UNKNOWN quarantine', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const r=b.recordEvent('T1',{event:'LOST_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{reason:'lost'}});
  assert.equal(r.ok,true);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.equal(t.owner,null);
  assert.equal(t.lease_id,null);
});

test('D07 final: stale/duplicate report rejected, canonical state unchanged', () => {
  const {p}=mkLedger([readyTask()]);
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:60000,ctx:{}});
  const stale=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',taskId:'T1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken-1,evidence:['x']},secret});
  const ap=applyVerifiedReport(b, stale, {secret, actor:'tvbox-worker', requireReplayStore:false, ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:c.lease.leaseId,expectedFencingToken:c.lease.fencingToken}});
  assert.equal(ap.ok,false);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'CLAIMED');
});

test('D07 final: ownership revoke/takeover between claim and dispatch denies, no executor', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:['ok']}; },
    auditPath:path.join(d,'a.jsonl'), ownershipEvidence:own('w1',{takeoverState:'REVOKED'}),
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
});

test('D07 final: takeover drift before dispatch (task owner changed) denies', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:['ok']}; },
    auditPath:path.join(d,'a.jsonl'), ownershipEvidence:own('w1'),
    preDispatchHook: async ({board, taskId}) => { const l=board.load(); l.tasks.find(x=>x.task_id===taskId).owner='w2'; board.save(l); }
  });
  assert.equal(executed,false);
  assert.ok(r.reasons.some(x=>String(x).includes('OWNER_CHANGED')));
});

test('D07 final: lease expiry/reconciliation is fail-closed UNKNOWN, no reassignment', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  b.reconcileExpiredLeases({now:Date.now()+60000,actor:'test'});
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.equal(b.listReady({machine:'MACBOX',ctx:{}}).length,0);
});

test('D07 final: concurrent/duplicate completion fails closed, no duplicate DONE', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const r1=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  const r2=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e2']});
  assert.equal(r1.ok,true);
  assert.equal(r2.ok,false);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'DONE_VERIFIED');
  assert.deepEqual(t.evidence,['e1']);
});

test('D07 final: fencing drift on every write path blocks stale writes', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const bad={owner:'w1',leaseId:c.lease.leaseId,fencingToken:999};
  assert.equal(b.heartbeat('T1',bad).ok,false);
  assert.equal(b.release('T1',{...bad,reason:'x'}).ok,false);
  assert.equal(b.complete('T1',{...bad,evidence:[]}).ok,false);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'CLAIMED');
});
