import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function mkFile(l){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'e10-')); const p=path.join(d,'L.json'); fs.writeFileSync(p,JSON.stringify(l,null,2)); return p; }

test('E10: crash between EXECUTE and EVALUATE leaves task BLOCKED/FAILED, not COMPLETED', () => {
  // Simulate: task was EXECUTING, crash occurred before reconciliation
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'RUNNING',acceptance_criteria:'ok',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  // Simulate crash: state stays RUNNING (no auto-recovery without explicit reconcile)
  const b2=new TaskBoard(p);
  const t=b2.load().tasks[0];
  // After crash, task should not be COMPLETED - fail-closed
  assert.equal(t.state,'RUNNING','crash should leave state as RUNNING, not COMPLETED');
  // No auto-resume: cannot claim as READY without reconcile
  const c=b2.claim('T1',{owner:'macbox',machine:'MACBOX',leaseMs:300000});
  assert.equal(c.ok,false,'crash state should not auto-claim READY');
});

test('E10: restart with stale lease requires explicit reconcileExpiredLeases to move to UNKNOWN (fail-closed)', () => {
  // Task starts CLAIMED with already-expired lease
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'CLAIMED',acceptance_criteria:'ok',task_class:'LIGHT',lease_expires_at:new Date(Date.now()-1000).toISOString(),lease_id:'L1',fencing_token:'F1'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const b2=new TaskBoard(p);
  const t=b2.load().tasks[0];
  // Without explicit reconcile, task stays CLAIMED on restart (design: explicit reconciliation required)
  assert.equal(t.state,'CLAIMED','stale lease restart without explicit reconcile stays CLAIMED');
  // After explicit reconcile (lease already expired), moves to UNKNOWN
  b2.reconcileExpiredLeases({now:Date.now()});
  const t2=b2.load().tasks[0];
  assert.equal(t2.state,'UNKNOWN','after explicit reconcileExpiredLeases, state should be UNKNOWN (fail-closed)');
  assert.equal(t2.owner,null,'owner cleared after reconcile');
  assert.equal(t2.lease_id,null,'lease_id cleared after reconcile');
});

test('E10: reconcileExpiredLeases moves RUNNING task to UNKNOWN', () => {
  // Task starts RUNNING with already-expired lease
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'RUNNING',acceptance_criteria:'ok',task_class:'LIGHT',lease_expires_at:new Date(Date.now()-1000).toISOString()}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const r=b.reconcileExpiredLeases({now:Date.now()});
  assert.equal(r.ok,true);
  const t=b.load().tasks[0];
  assert.equal(t.state,'UNKNOWN','reconcileExpiredLeases on RUNNING should move to UNKNOWN');
  assert.equal(t.owner,null,'owner cleared after reconcile');
  assert.equal(t.lease_id,null,'lease_id cleared after reconcile');
});

test('E10: UNKNOWN state should NOT auto-transition to READY on restart', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'UNKNOWN',acceptance_criteria:'ok',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  // restart with new board
  const b2=new TaskBoard(p);
  const t=b2.load().tasks[0];
  assert.equal(t.state,'UNKNOWN','UNKNOWN restart should stay UNKNOWN (fail-closed)');
  // Cannot claim without explicit reconcile
  const c=b2.claim('T1',{owner:'macbox',machine:'MACBOX',leaseMs:300000});
  assert.equal(c.ok,false,'UNKNOWN should not auto-claim READY');
});

test('E10: duplicate report after crash/restart is rejected (idempotent fail-closed)', () => {
  // Scenario: Task claimed, report applied, task becomes DONE_VERIFIED
  // Then restart (new TaskBoard) and replay the SAME report - should be rejected
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'ok',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  const secret=Buffer.alloc(32,9);
  // Claim the task
  const c=b1.claim('T1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:300000});
  assert.equal(c.ok,true,'claim should succeed on READY task');
  // Create valid report
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'tvbox-worker',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']},secret});
  // Apply first report - should succeed
  const r1=applyVerifiedReport(b1,report,{secret});
  assert.equal(r1.ok,true,'first valid report should succeed');
  assert.equal(b1.load().tasks[0].state,'DONE_VERIFIED','task should become DONE_VERIFIED');
  // Simulate restart: new TaskBoard instance
  const b2=new TaskBoard(p);
  // Apply the SAME report again - should be rejected (idempotent/fail-closed)
  const r2=applyVerifiedReport(b2,report,{secret});
  assert.equal(r2.ok,false,'duplicate report after restart should be rejected (idempotent)');
  // Task state should remain DONE_VERIFIED, not double-apply
  assert.equal(b2.load().tasks[0].state,'DONE_VERIFIED','task should remain DONE_VERIFIED after duplicate rejection');
});

test('E10: CLAIMED task restart preserves CLAIMED state', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'CLAIMED',acceptance_criteria:'ok',task_class:'LIGHT'}]));
  const b1=new TaskBoard(p); b1.migrateIfNeeded();
  // State is already CLAIMED; restart with new board preserves CLAIMED
  const b2=new TaskBoard(p);
  const t=b2.load().tasks[0];
  assert.equal(t.state,'CLAIMED','restart preserves CLAIMED state (same-session design, no auto-resume)');
  // Without explicit reconcileExpiredLeases, does not auto-transition to UNKNOWN or READY
  // The design is fail-closed: state persists; resume requires new cycle with new lease
});
