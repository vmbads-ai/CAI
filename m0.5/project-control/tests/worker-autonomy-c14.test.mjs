import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { canWorkerClaimTask, runAutonomousWorkerCycle, validateWorkerResult } from '../worker-autonomy.mjs';
import { signBoardMessage, verifyBoardMessage } from '../board-transport.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkBoard(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'c14auto-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2));
  const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p,d};
}
const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};

test('WP02: UNKNOWN capability/heartbeat not READY', () => {
  const task={task_id:'T1',task_class:'LIGHT'};
  const r=canWorkerClaimTask({capabilityReport:{worker_id:'w1',status:'UNKNOWN',capabilities:['LIGHT']},task,nowMs:Date.now()});
  assert.equal(r.ok,false);
});

test('WP03: stale fencing/ownership mismatch prevents completion', async () => {
  const {b}=mkBoard([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const cap={worker_id:'w1',status:'IDLE',capabilities:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY'],heartbeat_ts:new Date().toISOString()};
  // claim manually to get lease, then try to complete with wrong fencing via board
  const claim=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx});
  const bad=b.complete('T1',{owner:'w1',leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken+99,evidence:[__ws44Evidence('e')]});
  assert.equal(bad.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('WP03/WP05: autonomous cycle claims, executes, completes, then takes next READY in same invocation', async () => {
  const {b}=mkBoard([
    {task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'T2',title:'t2',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
  ]);
  const cap={worker_id:'w1',status:'IDLE',capabilities:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY'],heartbeat_ts:new Date().toISOString()};
  const r=await runAutonomousWorkerCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),board:b,workerId:'w1',machine:'MACBOX',capabilityReport:cap,ctx,maxTasks:2,executor:async(task)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(`done:${task.task_id}`)]})});
  assert.equal(r.ok,true);
  assert.equal(r.results.filter(x=>x.action==='DONE').length,2);
  const states=b.load().tasks.map(t=>t.state);
  assert.ok(states.every(s=>s==='DONE' || s==='DONE_VERIFIED'));
});

test('WP04: unknown execution result is fail-closed and stops continuation', async () => {
  const {b}=mkBoard([
    {task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'T2',title:'t2',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
  ]);
  const cap={worker_id:'w1',status:'IDLE',capabilities:['LIGHT'],heartbeat_ts:new Date().toISOString()};
  const r=await runAutonomousWorkerCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),board:b,workerId:'w1',machine:'MACBOX',capabilityReport:cap,ctx,maxTasks:2,executor:async(task)=>{
    if(task.task_id==='T1') return {ok:false,unknown:true,reason:'DISCONNECT'};
    return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]};
  }});
  assert.equal(r.results[0].action,'UNKNOWN');
  // T2 should remain READY (no continuation after UNKNOWN)
  const t2=b.load().tasks.find(t=>t.task_id==='T2');
  assert.equal(t2.state,'READY');
});

test('WP06: collaboration message exchange uses verified board messages (MacBox verifies)', () => {
  const secret=Buffer.alloc(32,7);
  const msg=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'DONE',owner:'redbox',leaseId:'L1',fencingToken:1,evidence:[]},secret});
  const v=verifyBoardMessage(msg,secret);
  assert.equal(v.ok,true);
  const bad={...msg,mac:'0'.repeat(64)};
  const v2=verifyBoardMessage(bad,secret);
  assert.equal(v2.ok,false);
});

test('WP05: no READY tasks => stops safely', async () => {
  const {b}=mkBoard([{task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'DONE_VERIFIED',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const cap={worker_id:'w1',status:'IDLE',capabilities:['LIGHT'],heartbeat_ts:new Date().toISOString()};
  const r=await runAutonomousWorkerCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),board:b,workerId:'w1',machine:'MACBOX',capabilityReport:cap,ctx,maxTasks:2,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')]})});
  assert.equal(r.results[0].action,'IDLE_NO_READY');
});

test('WP03: duplicate execution prevented by claim/lease', async () => {
  const {b}=mkBoard([{task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const ctx2={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  const c1=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:ctx2});
  assert.equal(c1.ok,true);
  const c2=b.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000,ctx:ctx2});
  assert.equal(c2.ok,false);
});

test('WP07: lease expiry reconciles to UNKNOWN (fail-closed, no auto-reassign)', async () => {
  const {b}=mkBoard([{task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const claim=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1000,ctx});
  assert.equal(claim.ok,true);
  // simulate expiry
  const rec=b.reconcileExpiredLeases({now:Date.now()+60_000, actor:'test'});
  assert.equal(rec.ok,true);
  assert.equal(rec.changes.length,1);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  // must not be claimable as normal READY
  const ready=b.listReady({machine:'MACBOX',ctx});
  assert.equal(ready.some(x=>x.task_id==='T1'),false);
});


test('WP01: result schema rejects missing evidence array on success', () => {
  const r=validateWorkerResult({ok:true});
  assert.equal(r.ok,false);
  assert.ok(r.errors.includes('MISSING_EVIDENCE_ARRAY'));
});

test('WP01: result schema rejects invalid/stale/duplicate/unknown-missing-reason', () => {
  assert.equal(validateWorkerResult({ok:false,unknown:true}).ok,false);
  assert.equal(validateWorkerResult({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')],stale:true}).ok,false);
  assert.equal(validateWorkerResult({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')],duplicate:true}).ok,false);
  assert.equal(validateWorkerResult('bad').ok,false);
});

test('WP01: result schema rejects task/worker/lease/fencing mismatch', () => {
  const r=validateWorkerResult({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')],task_id:'T2',worker_id:'w2',leaseId:'L2',fencingToken:9},{expectedTaskId:'T1',expectedWorkerId:'w1',expectedLeaseId:'L1',expectedFencingToken:1});
  assert.equal(r.ok,false);
  assert.ok(r.errors.includes('TASK_ID_MISMATCH'));
  assert.ok(r.errors.includes('WORKER_ID_MISMATCH'));
  assert.ok(r.errors.includes('LEASE_MISMATCH'));
  assert.ok(r.errors.includes('FENCING_MISMATCH'));
});

test('WP01: autonomous cycle rejects bad result schema fail-closed', async () => {
  const {b}=mkBoard([{task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const cap={worker_id:'w1',status:'IDLE',capabilities:['LIGHT'],heartbeat_ts:new Date().toISOString()};
  const r=await runAutonomousWorkerCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),board:b,workerId:'w1',machine:'MACBOX',capabilityReport:cap,ctx,maxTasks:1,executor:async()=>({ok:true})}); // missing evidence
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.equal(r.results[0].reason,'INVALID_RESULT_SCHEMA');
});

test('WP01: autonomous cycle rejects wrong result schema version fail-closed', async () => {
  const {b}=mkBoard([{task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const cap={worker_id:'w1',status:'IDLE',capabilities:['LIGHT'],heartbeat_ts:new Date().toISOString()};
  const r=await runAutonomousWorkerCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),board:b,workerId:'w1',machine:'MACBOX',capabilityReport:cap,ctx,maxTasks:1,
    executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')],version:'cai-result-v0'})});
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.equal(r.results[0].reason,'INVALID_RESULT_SCHEMA');
  assert.ok(r.results[0].errors.includes('BAD_RESULT_VERSION'));
});
