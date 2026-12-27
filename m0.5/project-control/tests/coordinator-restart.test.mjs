import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function mkFile(l){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0cr-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p,JSON.stringify(l,null,2)); return p; }

test('coordinator restart: reload from disk preserves active lease; valid report after restart applied', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const c=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  assert.equal(c.ok,true);
  // simulate coordinator restart: new TaskBoard instance
  const b2=new TaskBoard(p);
  const task=b2.load().tasks[0];
  assert.equal(task.state,'CLAIMED');
  assert.equal(task.lease_id,c.lease.leaseId);
  // valid report after restart
  const secret=Buffer.alloc(32,9);
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'tvbox-worker',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']},secret});
  const r=applyVerifiedReport(b2,report,{secret,actor:'tvbox-worker'});
  assert.equal(r.ok,true);
  assert.equal(r.task.state,'DONE_VERIFIED');
});

test('coordinator restart: stale report rejected after restart', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const c1=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:60000});
  // expire, reclaim
  let l=b1.load(); l.tasks[0].lease_expires_at=new Date(Date.now()-1000).toISOString(); l.tasks[0].state='READY'; l.tasks[0].owner=null; l.tasks[0].lease_id=null; b1.save(l);
  const c2=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  const b2=new TaskBoard(p); // restart
  const secret=Buffer.alloc(32,9);
  const stale=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'tvbox-worker',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,evidence:['old']},secret});
  const r=applyVerifiedReport(b2,stale,{secret,actor:'tvbox-worker'});
  assert.equal(r.ok,false);
  assert.equal(b2.load().tasks[0].state,'CLAIMED');
});

test('coordinator restart: duplicate report idempotent/no double-apply after terminal', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const c=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  const secret=Buffer.alloc(32,9);
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'tvbox-worker',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']},secret});
  const b2=new TaskBoard(p);
  const r1=applyVerifiedReport(b2,report,{secret,actor:'tvbox-worker'});
  assert.equal(r1.ok,true);
  const b3=new TaskBoard(p); // restart again
  const r2=applyVerifiedReport(b3,report,{secret,actor:'tvbox-worker'});
  assert.equal(r2.ok,false); // lease cleared / fencing mismatch - no double apply
  assert.equal(b3.load().tasks[0].state,'DONE_VERIFIED');
});

test('CR-11: restart while UNKNOWN stays UNKNOWN (fail-closed)', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const c=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  // mark UNKNOWN
  b1.recordEvent('T1',{event:'UNKNOWN',actor:'macbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{reason:'disconnect'}});
  // restart
  const b2=new TaskBoard(p);
  const t=b2.load().tasks[0];
  assert.equal(t.state,'UNKNOWN');
  // cannot be claimed as READY without explicit reconcile
  const c2=b2.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  assert.equal(c2.ok,false);
});

test('CR-11: stale heartbeat after new fencing rejected post-restart', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const c1=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:60000});
  let l=b1.load(); l.tasks[0].lease_expires_at=new Date(Date.now()-1000).toISOString(); l.tasks[0].state='READY'; l.tasks[0].owner=null; l.tasks[0].lease_id=null; b1.save(l);
  const c2=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  const b2=new TaskBoard(p);
  const hb=b2.heartbeat('T1',{owner:'tvbox-worker',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,seq:1});
  assert.equal(hb.ok,false);
  assert.equal(hb.reason,'FENCING_MISMATCH');
});

test('CR-11: duplicate report after restart does not double-apply', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const c=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  const secret=Buffer.alloc(32,33);
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'tvbox-worker',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['ok']},secret});
  const b2=new TaskBoard(p);
  const r1=applyVerifiedReport(b2,report,{secret});
  assert.equal(r1.ok,true);
  // restart and replay
  const b3=new TaskBoard(p);
  const r2=applyVerifiedReport(b3,report,{secret});
  assert.equal(r2.ok,false);
  assert.equal(b3.load().tasks[0].state,'DONE_VERIFIED');
});
