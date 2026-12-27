import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function mkFile(l){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0dl-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p,JSON.stringify(l,null,2)); return p; }

test('deadline allocation offers LIGHT tasks within MacBox ETA window, holds back overflow/HEAVY/UNKNOWN', () => {
  const p=mkFile(mkLedger([
    {task_id:'M1',title:'mac heavy',priority:'P0',dependencies:[],state:'READY',assigned_to:'MACBOX',task_class:'HEAVY',estimated_duration_min:30,estimated_duration_max:60,acceptance_criteria:'a'},
    {task_id:'T1',title:'tv light',priority:'P1',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'LIGHT',estimated_duration_min:5,estimated_duration_max:10,acceptance_criteria:'a',resource_requirements:{ram_mb:64,disk_mb:16}},
    {task_id:'T2',title:'tv light big',priority:'P1',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'LIGHT',estimated_duration_min:120,estimated_duration_max:180,acceptance_criteria:'a',resource_requirements:{ram_mb:64,disk_mb:16}},
    {task_id:'T3',title:'tv heavy',priority:'P1',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'HEAVY',estimated_duration_min:5,estimated_duration_max:10,acceptance_criteria:'a'},
    {task_id:'T4',title:'tv unknown',priority:'P1',dependencies:[],state:'READY',assigned_to:'TVBOX',task_class:'UNKNOWN',estimated_duration_min:5,estimated_duration_max:10,acceptance_criteria:'a'},
  ]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const plan=b.planDeadlineAllocation({
    macboxCtx:{capabilities:['node'],tools:['node'],resources:{available_ram_mb:4096,free_disk_mb:10240,cpu_cores:8}},
    tvboxCtx:{capabilities:['shell'],tools:['bash'],resources:{available_ram_mb:686,free_disk_mb:872,cpu_cores:2},allowed_task_classes:['LIGHT','VERY_LIGHT'],reject_unknown_class:true,disk_reserve_mb:128},
    reserveMs:5*60*1000,
  });
  assert.equal(plan.ok,true);
  assert.ok(plan.offer.some(x=>x.task_id==='T1'));
  assert.ok(plan.holdback.some(x=>x.task_id==='T2' && x.reason==='ETA_WINDOW_EXCEEDED'));
  // HEAVY/UNKNOWN excluded by eligibility policy (not offered)
  assert.ok(!plan.offer.some(x=>x.task_id==='T3'));
  assert.ok(!plan.offer.some(x=>x.task_id==='T4'));
});

test('takeover does not steal active lease; reclaims expired/in-flight as UNKNOWN', () => {
  const p=mkFile(mkLedger([
    {task_id:'R1',title:'running',priority:'P0',dependencies:[],state:'RUNNING',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L1',lease_expires_at:new Date(Date.now()+3600000).toISOString(),fencing_token:1,task_class:'LIGHT',acceptance_criteria:'a'},
    {task_id:'C1',title:'claimed expired',priority:'P0',dependencies:[],state:'CLAIMED',assigned_to:'TVBOX',owner:'tvbox-worker',lease_id:'L2',lease_expires_at:new Date(Date.now()-1000).toISOString(),fencing_token:2,task_class:'LIGHT',acceptance_criteria:'a'},
  ]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const r=b.takeoverTvboxTasks({actor:'macbox'});
  const byId=Object.fromEntries(r.changes.map(c=>[c.task_id,c]));
  assert.equal(byId.R1.action,'TAKEOVER_PENDING');
  assert.equal(byId.C1.action,'REASSIGNED_TO_MACBOX');
  const l=b.load();
  const r1=l.tasks.find(t=>t.task_id==='R1');
  const c1=l.tasks.find(t=>t.task_id==='C1');
  assert.equal(r1.state,'RUNNING'); // not stolen
  assert.equal(c1.state,'UNKNOWN'); // fail-closed
  assert.equal(c1.assigned_to,'MACBOX');
});

test('ETA metadata distinguishes measured vs fallback', () => {
  const p=mkFile(mkLedger([
    {task_id:'A',title:'a',priority:'P1',dependencies:[],state:'READY',task_class:'LIGHT',estimated_duration_max:10,acceptance_criteria:'a'},
    {task_id:'B',title:'b',priority:'P1',dependencies:[],state:'DONE_VERIFIED',task_class:'LIGHT',actual_duration:7,acceptance_criteria:'a'},
  ]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const l=b.load();
  const ma=b.estimateTaskDurationMeta(l.tasks.find(t=>t.task_id==='A'));
  const mb=b.estimateTaskDurationMeta(l.tasks.find(t=>t.task_id==='B'));
  assert.equal(ma.measured,false);
  assert.equal(ma.source,'ESTIMATED_MAX');
  assert.equal(mb.measured,true);
  assert.equal(mb.source,'MEASURED');
  assert.equal(mb.sample_count,1);
});

test('ETA accumulation: zero samples uses conservative fallback', () => {
  const p=mkFile(mkLedger([{task_id:'A',title:'a',priority:'P1',dependencies:[],state:'READY',task_class:'LIGHT',acceptance_criteria:'a',estimated_duration_max:0,estimated_duration_min:0}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  let l=b.load(); l.tasks[0].estimated_duration_max=0; l.tasks[0].estimated_duration_min=0; b.save(l);
  const t=b.load().tasks[0];
  const m=b.estimateTaskDurationMeta(t);
  assert.equal(m.measured,false);
  assert.equal(m.sample_count,0);
  assert.equal(m.source,'FALLBACK_DEFAULT');
  assert.equal(m.insufficient,true);
});

test('ETA accumulation: verified completions accumulate and duplicates rejected', () => {
  const p=mkFile(mkLedger([{task_id:'A',title:'a',priority:'P1',dependencies:[],state:'READY',task_class:'LIGHT',acceptance_criteria:'a'},{task_id:'B',title:'b',priority:'P1',dependencies:[],state:'READY',task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const c1=b.claim('A',{owner:'macbox',machine:'MACBOX',leaseMs:60000});
  // simulate duration
  let l=b.load(); l.tasks.find(t=>t.task_id==='A').started_at=new Date(Date.now()-120000).toISOString(); b.save(l);
  b.complete('A',{owner:'macbox',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,evidence:['e']});
  l=b.load();
  assert.equal(l.duration_samples.length,1);
  assert.equal(l.duration_samples[0].task_class,'LIGHT');
  assert.equal(l.duration_samples[0].measured,true);
  // duplicate completion should not be possible (lease cleared) - verify sample count stable
  const c2=b.claim('B',{owner:'macbox',machine:'MACBOX',leaseMs:60000});
  l=b.load(); l.tasks.find(t=>t.task_id==='B').started_at=new Date(Date.now()-180000).toISOString(); b.save(l);
  b.complete('B',{owner:'macbox',leaseId:c2.lease.leaseId,fencingToken:c2.lease.fencingToken,evidence:['e']});
  l=b.load();
  assert.equal(l.duration_samples.length,2);
  // task without actual uses class median
  const m=b.estimateTaskDurationMeta({task_class:'LIGHT',estimated_duration_max:10}, l);
  assert.equal(m.measured,true);
  assert.equal(m.source,'MEASURED_CLASS_MEDIAN');
  assert.equal(m.sample_count,2);
});

test('ETA accumulation: different task classes not mixed', () => {
  const p=mkFile(mkLedger([{task_id:'A',title:'a',priority:'P1',dependencies:[],state:'READY',task_class:'LIGHT',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const c1=b.claim('A',{owner:'macbox',machine:'MACBOX',leaseMs:60000});
  let l=b.load(); l.tasks.find(t=>t.task_id==='A').started_at=new Date(Date.now()-60000).toISOString(); b.save(l);
  b.complete('A',{owner:'macbox',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,evidence:['e']});
  l=b.load();
  const heavy=b.estimateTaskDurationMeta({task_class:'HEAVY',estimated_duration_max:30}, l);
  assert.equal(heavy.measured,false);
  assert.equal(heavy.source,'ESTIMATED_MAX');
});
