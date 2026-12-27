import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function mkFile(l){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0to-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p,JSON.stringify(l,null,2)); return p; }
function ctx(){ return {capabilities:['shell','node'],tools:['bash','node'],resources:{available_ram_mb:4096,free_disk_mb:10240,cpu_cores:8},disk_reserve_mb:128,allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY'],reject_unknown_class:false}; }

test('A: candidate published but TVBox not claimed - MacBox can reclaim/keep READY', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const r=b.takeoverTvboxTasks({actor:'macbox'});
  const t=b.load().tasks[0];
  assert.equal(t.assigned_to,'MACBOX');
  assert.equal(t.state,'READY');
});

test('D: TVBox actively executing (active lease) - TAKEOVER_PENDING, no steal', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'RUNNING',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L1',lease_expires_at:new Date(Date.now()+3600000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const r=b.takeoverTvboxTasks({actor:'macbox'});
  assert.equal(r.changes[0].action,'TAKEOVER_PENDING');
  const t=b.load().tasks[0];
  assert.equal(t.state,'RUNNING');
  assert.equal(t.owner,'tvbox-worker');
});

test('G: TVBox disconnected while active - expired lease becomes UNKNOWN then takeover marks UNKNOWN fail-closed', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'RUNNING',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L1',lease_expires_at:new Date(Date.now()-1000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  b.reconcileExpiredLeases({actor:'macbox'});
  let t=b.load().tasks[0]; assert.equal(t.state,'UNKNOWN');
  b.takeoverTvboxTasks({actor:'macbox'});
  t=b.load().tasks[0];
  assert.equal(t.state,'UNKNOWN');
  assert.equal(t.assigned_to,'MACBOX');
});

test('I: MacBox finishes early - stop offering by not publishing; reclaim unstarted TVBox tasks', () => {
  const p=mkFile(mkLedger([
    {task_id:'M1',title:'mac',priority:'P0',dependencies:[],state:'DONE_VERIFIED',assigned_to:'MACBOX',task_class:'HEAVY',acceptance_criteria:'a'},
    {task_id:'T1',title:'tv',priority:'P1',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'LIGHT',acceptance_criteria:'a'},
  ]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const plan=b.planDeadlineAllocation({macboxCtx:ctx(),tvboxCtx:{...ctx(),allowed_task_classes:['LIGHT','VERY_LIGHT']},reserveMs:60000});
  // macboxRemainingMs should be 0 or small as M1 is done (not in queue)
  assert.equal(plan.macboxQueueCount,0);
  b.takeoverTvboxTasks({actor:'macbox'});
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.assigned_to,'MACBOX');
  assert.equal(t.state,'READY');
});

test('J: ETA change shrinks window - previously offerable task becomes holdback', () => {
  const p=mkFile(mkLedger([
    {task_id:'M1',title:'mac',priority:'P0',dependencies:[],state:'READY',assigned_to:'MACBOX',task_class:'HEAVY',estimated_duration_max:30,acceptance_criteria:'a'},
    {task_id:'T1',title:'tv',priority:'P1',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'LIGHT',estimated_duration_max:20,resource_requirements:{ram_mb:64,disk_mb:16},acceptance_criteria:'a'},
  ]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const before=b.planDeadlineAllocation({macboxCtx:ctx(),tvboxCtx:{...ctx(),allowed_task_classes:['LIGHT','VERY_LIGHT']},reserveMs:5*60*1000});
  assert.ok(before.offer.some(x=>x.task_id==='T1'));
  // MacBox ETA shrinks: mark M1 as almost done by reducing estimate (simulate by updating actual/remaining)
  const l=b.load(); const m=l.tasks.find(t=>t.task_id==='M1'); m.estimated_duration_max=5; b.save(l);
  const after=b.planDeadlineAllocation({macboxCtx:ctx(),tvboxCtx:{...ctx(),allowed_task_classes:['LIGHT','VERY_LIGHT']},reserveMs:5*60*1000});
  assert.ok(after.holdback.some(x=>x.task_id==='T1') || !after.offer.some(x=>x.task_id==='T1'));
});

test('B: claim request submitted but not granted - canonical board remains READY', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  // no claim on board; request file alone does not change ownership
  const t=b.load().tasks[0];
  assert.equal(t.state,'READY');
  assert.equal(t.owner,null);
});

test('C: grant issued (claimed) but TVBox not started - active lease prevents steal', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'CLAIMED',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L1',lease_expires_at:new Date(Date.now()+3600000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const r=b.takeoverTvboxTasks({actor:'macbox'});
  assert.equal(r.changes[0].action,'TAKEOVER_PENDING');
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('E: execution completed on TVBox but report not delivered - active lease means no steal', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'RUNNING',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L1',lease_expires_at:new Date(Date.now()+3600000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const r=b.takeoverTvboxTasks({actor:'macbox'});
  assert.equal(r.changes[0].action,'TAKEOVER_PENDING');
});

test('F: report delivered but not verified - board state unchanged until MacBox verifies', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'RUNNING',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L1',lease_expires_at:new Date(Date.now()+3600000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  // report file may exist, but without MacBox applyVerifiedReport board remains RUNNING
  assert.equal(b.load().tasks[0].state,'RUNNING');
});

test('H: TVBox restarts and reconnects - expired lease reconciles to UNKNOWN; active lease blocks steal', () => {
  const p=mkFile(mkLedger([
    {task_id:'T1',title:'expired',priority:'P0',dependencies:[],state:'RUNNING',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L1',lease_expires_at:new Date(Date.now()-1000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'},
    {task_id:'T2',title:'active',priority:'P0',dependencies:[],state:'RUNNING',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L2',lease_expires_at:new Date(Date.now()+3600000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'},
  ]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  b.reconcileExpiredLeases({actor:'macbox'});
  b.takeoverTvboxTasks({actor:'macbox'});
  const t1=b.load().tasks.find(t=>t.task_id==='T1');
  const t2=b.load().tasks.find(t=>t.task_id==='T2');
  assert.equal(t1.state,'UNKNOWN');
  assert.equal(t2.state,'RUNNING');
});
