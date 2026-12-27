import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mk(tasks){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0eta-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2)); const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p}; }
const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};

test('ETA: valid DONE_VERIFIED completion contributes sample', () => {
  const {b,p}=mk([{task_id:'E1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const c=b.claim('E1',{owner:'w',machine:'MACBOX',leaseMs:60000,ctx});
  let l=b.load(); l.tasks[0].started_at=new Date(Date.now()-120000).toISOString(); fs.writeFileSync(p,JSON.stringify(l,null,2));
  const r=b.complete('E1',{owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['ok']});
  assert.equal(r.ok,true);
  l=b.load();
  const samples=l.duration_samples||[];
  assert.equal(samples.length,1);
  assert.equal(samples[0].task_id,'E1');
  assert.equal(samples[0].fencing_token,c.lease.fencingToken);
  assert.equal(samples[0].measured,true);
  assert.equal(samples[0].source,'TASK_COMPLETION_VERIFIED');
  assert.ok(samples[0].actual_duration_min > 0);
});

test('ETA: duplicate report/completion same fencing token does not inflate samples', () => {
  const {b,p}=mk([{task_id:'E1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const c=b.claim('E1',{owner:'w',machine:'MACBOX',leaseMs:60000,ctx});
  let l=b.load(); l.tasks[0].started_at=new Date(Date.now()-120000).toISOString(); fs.writeFileSync(p,JSON.stringify(l,null,2));
  b.complete('E1',{owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['ok']});
  // force a second completion-like attempt on ledger state should not be possible via complete (state DONE_VERIFIED)
  const r2=b.complete('E1',{owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['dup']});
  assert.equal(r2.ok,false);
  l=b.load();
  assert.equal((l.duration_samples||[]).length,1);
});

test('ETA: class separation in estimate', () => {
  const {b,p}=mk([
    {task_id:'L1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'H1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'HEAVY'},
  ]);
  const c1=b.claim('L1',{owner:'w',machine:'MACBOX',leaseMs:60000,ctx});
  let l=b.load(); l.tasks.find(x=>x.task_id==='L1').started_at=new Date(Date.now()-120000).toISOString(); fs.writeFileSync(p,JSON.stringify(l,null,2));
  b.complete('L1',{owner:'w',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,evidence:['ok']});
  l=b.load();
  // manually set actual_duration for determinism
  l.duration_samples[0].actual_duration_min=5;
  fs.writeFileSync(p,JSON.stringify(l,null,2));
  const light=b.estimateTaskDurationMeta({task_class:'LIGHT'}, b.load());
  const heavy=b.estimateTaskDurationMeta({task_class:'HEAVY'}, b.load());
  assert.equal(light.source,'MEASURED_CLASS_MEDIAN');
  assert.equal(light.ms,5*60_000);
  assert.equal(heavy.source,'FALLBACK_DEFAULT'); // no samples, no estimates
  assert.equal(heavy.measured,false);
});

test('ETA: invalid/zero/negative duration not sampled', () => {
  const {b,p}=mk([{task_id:'E1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const c=b.claim('E1',{owner:'w',machine:'MACBOX',leaseMs:60000,ctx});
  // sabotage started_at to make actual_duration 0 or negative
  let l=b.load(); l.tasks[0].started_at=new Date(Date.now()+60_000).toISOString(); fs.writeFileSync(p,JSON.stringify(l,null,2));
  const r=b.complete('E1',{owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['ok']});
  assert.equal(r.ok,true);
  const l2=b.load();
  assert.equal((l2.duration_samples||[]).length,0);
});

test('ETA: confidence/sample_count reported', () => {
  const {b,p}=mk([
    {task_id:'A',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'B',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
  ]);
  for (const id of ['A','B']) {
    const c=b.claim(id,{owner:'w',machine:'MACBOX',leaseMs:60000,ctx});
    // ensure non-zero duration
    let l=b.load(); const t=l.tasks.find(x=>x.task_id===id); t.started_at=new Date(Date.now()-120000).toISOString(); fs.writeFileSync(p,JSON.stringify(l,null,2));
    b.complete(id,{owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['ok']});
  }
  let l=b.load();
  (l.duration_samples||[]).forEach((s,i)=>s.actual_duration_min=10+i);
  fs.writeFileSync(p,JSON.stringify(l,null,2));
  const est=b.estimateTaskDurationMeta({task_class:'LIGHT'}, b.load());
  assert.equal(est.sample_count,2);
  assert.equal(est.confidence,'LOW'); // <5
  assert.equal(est.measured,true);
});
