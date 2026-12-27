import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard, migrateLedgerV1ToV2, validateBoard } from '../task-board.mjs';

function mkLedger(tasks) {
  return { version:'1.0', updatedAt:'2026-12-01T00:00:00Z', tasks };
}
function mkFile(ledger) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'tb-'));
  const p = path.join(dir,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify(ledger,null,2));
  return p;
}

test('migrate v1 to v2 preserves tasks and adds required fields', () => {
  const l = mkLedger([{task_id:'A01',title:'t',priority:'P0',dependencies:[],state:'DONE_VERIFIED',acceptance_criteria:'ok'}]);
  const v2 = migrateLedgerV1ToV2(l);
  assert.equal(v2.schema, 'cai-task-board-v2');
  assert.equal(v2.tasks[0].task_id, 'A01');
  assert.ok('lease_id' in v2.tasks[0]);
  assert.ok('resource_requirements' in v2.tasks[0]);
  const v = validateBoard(v2);
  assert.equal(v.ok, true);
});

test('atomic claim gives exclusive lease and fencing token', () => {
  const p = mkFile(mkLedger([
    {task_id:'T1',title:'t1',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'},
  ]));
  const b = new TaskBoard(p);
  b.migrateIfNeeded();
  const c1 = b.claim('T1', { owner:'macbox', machine:'MACBOX', leaseMs:60000 });
  assert.equal(c1.ok, true);
  assert.equal(c1.task.state, 'CLAIMED');
  assert.ok(c1.lease.leaseId);
  const c2 = b.claim('T1', { owner:'tvbox', machine:'TVBOX', leaseMs:60000 });
  assert.equal(c2.ok, false);
});

test('dependency blocks eligibility', () => {
  const p = mkFile(mkLedger([
    {task_id:'A',title:'a',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'},
    {task_id:'B',title:'b',priority:'P0',dependencies:['A'],state:'READY',acceptance_criteria:'b'},
  ]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const ready = b.listReady({ machine:'MACBOX' });
  assert.deepEqual(ready.map(t=>t.task_id), ['A']);
});

test('heartbeat and complete require valid lease/fencing', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1', { owner:'macbox', machine:'MACBOX', leaseMs:60000 });
  const hb = b.heartbeat('T1', { owner:'macbox', leaseId:c.lease.leaseId, fencingToken:c.lease.fencingToken });
  assert.equal(hb.ok, true);
  const bad = b.complete('T1', { owner:'macbox', leaseId:'bad', fencingToken:c.lease.fencingToken ,evidence:['e1']});
  assert.equal(bad.ok, false);
  const ok = b.complete('T1', { owner:'macbox', leaseId:c.lease.leaseId, fencingToken:c.lease.fencingToken, evidence:['e1'] });
  assert.equal(ok.ok, true);
  assert.equal(ok.task.state, 'DONE_VERIFIED');
});

test('stale owner cannot complete after reclaim; expired CLAIMED requires reconcile before reclaim', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c1 = b.claim('T1', { owner:'macbox', machine:'MACBOX', leaseMs:1 });
  // expire lease but keep CLAIMED state - should not be eligible for direct claim (fail-closed)
  const ledger = b.load(); ledger.tasks[0].lease_expires_at = new Date(Date.now()-1000).toISOString(); b.save(ledger);
  const c2 = b.claim('T1', { owner:'tvbox', machine:'TVBOX', leaseMs:60000 });
  assert.equal(c2.ok, false);
  assert.equal(c2.reason, 'NOT_ELIGIBLE');
  // reconcile: set to READY (explicit recovery action); assigned_to was set to MACBOX by claim
  const ledger2 = b.load(); ledger2.tasks[0].state='READY'; ledger2.tasks[0].lease_id=null; ledger2.tasks[0].lease_expires_at=null; ledger2.tasks[0].owner=null; ledger2.tasks[0].assigned_to='AUTO'; b.save(ledger2);
  const c3 = b.claim('T1', { owner:'tvbox', machine:'TVBOX', leaseMs:60000 });
  assert.equal(c3.ok, true);
  const stale = b.complete('T1', { owner:'macbox', leaseId:c1.lease.leaseId, fencingToken:c1.lease.fencingToken ,evidence:['e1']});
  assert.equal(stale.ok, false);
});

test('reconcileExpiredLeases moves expired claimed task to UNKNOWN (fail-closed)', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  b.claim('T1',{owner:'macbox',machine:'MACBOX',leaseMs:1});
  const l=b.load(); l.tasks[0].lease_expires_at=new Date(Date.now()-1000).toISOString(); b.save(l);
  const r=b.reconcileExpiredLeases({now:Date.now()});
  assert.equal(r.ok,true);
  assert.equal(r.changes.length,1);
  const t=b.load().tasks[0];
  assert.equal(t.state,'UNKNOWN');
  assert.equal(t.owner,null);
  assert.equal(t.lease_id,null);
});

test('concurrent claims: only one winner across child processes', async () => {
  const { spawn } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'tbcc-'));
  const p = path.join(dir,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]),null,2));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const worker = `
import { TaskBoard } from ${JSON.stringify(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','task-board.mjs'))};
const b=new TaskBoard(process.argv[2]);
const r=b.claim('T1',{owner:process.argv[3],machine:process.argv[4],leaseMs:60000});
console.log(JSON.stringify({ok:r.ok,reason:r.reason||null,owner:process.argv[3]}));
`;
  const wfile = path.join(dir,'w.mjs');
  fs.writeFileSync(wfile, worker);
  const procs = Array.from({length:8}, (_,i) => new Promise((resolve) => {
    const cp = spawn(process.execPath, [wfile, p, `w${i}`, i%2===0?'MACBOX':'TVBOX'], { stdio:['ignore','pipe','pipe'] });
    let out=''; cp.stdout.on('data',d=>out+=d); cp.on('close',()=>resolve(out));
  }));
  const outs = await Promise.all(procs);
  const results = outs.map(o => JSON.parse(o.trim().split('\n').pop()));
  const winners = results.filter(r=>r.ok);
  assert.equal(winners.length, 1);
  const losers = results.filter(r=>!r.ok);
  assert.equal(losers.length, 7);
});

test('evaluateEligibility returns reason codes for missing capability/resource/model', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',required_capabilities:['docker'],resource_requirements:{ram_mb:4096,disk_mb:1024},required_model_capabilities:['coding']}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const ev = b.evaluateTask('T1', { machine:'TVBOX', ctx:{ capabilities:[], tools:[], resources:{available_ram_mb:512,free_disk_mb:256,cpu_cores:2}, authorized_models:[] } });
  assert.equal(ev.ok, false);
  assert.ok(ev.reasons.some(r=>r.includes('MISSING_CAPABILITY')));
  assert.ok(ev.reasons.some(r=>r.includes('INSUFFICIENT_RAM')));
  assert.ok(ev.reasons.some(r=>r.includes('INSUFFICIENT_DISK'))); // includes reserve
  assert.ok(ev.reasons.some(r=>r.includes('MODEL_UNSUITABLE')));
});

test('BOTH assigned task requires decomposition before claim', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',assigned_to:'BOTH',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1', { owner:'macbox', machine:'MACBOX', leaseMs:60000 });
  assert.equal(c.ok, false);
  assert.ok(c.reasons.includes('BOTH_REQUIRES_DECOMPOSITION'));
});

test('duplicate ACK ignored, lost ACK/UNKNOWN moves to fail-closed UNKNOWN', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'macbox',machine:'MACBOX',leaseMs:60000});
  const d1 = b.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken});
  assert.equal(d1.ok,true); assert.equal(d1.action,'IGNORED_DUPLICATE');
  const d2 = b.recordEvent('T1',{event:'LOST_ACK',actor:'coordinator',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken});
  assert.equal(d2.ok,true); assert.equal(d2.action,'RECONCILE_REQUIRED');
  assert.equal(d2.task.state,'UNKNOWN');
});

test('stale lock is recovered (adversarial stale lock dir)', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const lockDir = p + '.lock';
  fs.mkdirSync(lockDir, { recursive: true });
  fs.writeFileSync(path.join(lockDir,'owner.json'), JSON.stringify({pid:999999,at:new Date(Date.now()-60000).toISOString()}));
  // make it stale
  const old = new Date(Date.now()-60000); fs.utimesSync(lockDir, old, old);
  const c = b.claim('T1',{owner:'macbox',machine:'MACBOX',leaseMs:60000});
  assert.equal(c.ok, true);
});

test('BOTH task decomposes into machine-specific subtasks; parent cancelled', () => {
  const p = mkFile(mkLedger([{task_id:'B1',title:'both',priority:'P0',dependencies:[],state:'READY',assigned_to:'BOTH',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const r = b.decomposeTask('B1', [
    {task_id:'B1.M',title:'mac side',assigned_to:'MACBOX',acceptance_criteria:'m'},
    {task_id:'B1.T',title:'tv side',assigned_to:'TVBOX',acceptance_criteria:'t'},
  ], {actor:'coordinator'});
  assert.equal(r.ok, true);
  const l = b.load();
  const parent = l.tasks.find(t=>t.task_id==='B1');
  assert.equal(parent.state,'CANCELLED');
  assert.equal(parent.decomposed,true);
  const m = l.tasks.find(t=>t.task_id==='B1.M');
  const tv = l.tasks.find(t=>t.task_id==='B1.T');
  assert.equal(m.state,'READY'); assert.equal(tv.state,'READY');
});

test('actual_duration recorded on complete', async () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'macbox',machine:'MACBOX',leaseMs:60000});
  // force started_at in past
  const l=b.load(); l.tasks[0].started_at=new Date(Date.now()-120000).toISOString(); b.save(l);
  const done = b.complete('T1',{owner:'macbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e']});
  assert.equal(done.ok,true);
  assert.ok(done.task.actual_duration >= 1);
});

test('late report with stale fencing token is rejected', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c1 = b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1});
  const l=b.load(); l.tasks[0].lease_expires_at=new Date(Date.now()-1000).toISOString(); l.tasks[0].state='READY'; l.tasks[0].lease_id=null; l.tasks[0].owner=null; b.save(l);
  const c2 = b.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000});
  const late = b.complete('T1',{owner:'w1',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,evidence:['late']});
  assert.equal(late.ok,false);
  assert.equal(c2.ok,true);
});

test('restart recovery: reload board and reconcile expired leases to UNKNOWN', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b1 = new TaskBoard(p); b1.migrateIfNeeded();
  b1.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1});
  const l=b1.load(); l.tasks[0].lease_expires_at=new Date(Date.now()-1000).toISOString(); b1.save(l);
  // simulate restart: new TaskBoard instance
  const b2 = new TaskBoard(p);
  const r = b2.reconcileExpiredLeases({actor:'restart'});
  assert.equal(r.changes.length,1);
  assert.equal(b2.load().tasks[0].state,'UNKNOWN');
});

test('claim stores lease_ttl_ms metadata (additive)', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'macbox',machine:'MACBOX',leaseMs:12345});
  assert.equal(c.ok,true);
  assert.equal(c.task.lease_ttl_ms,12345);
  assert.equal(typeof c.task.lease_granted_wall_ms,'number');
});

test('TVBox rejects HEAVY/UNKNOWN by policy, accepts LIGHT', () => {
  const p = mkFile(mkLedger([
    {task_id:'H1',title:'h',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'HEAVY'},
    {task_id:'L1',title:'l',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'U1',title:'u',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'UNKNOWN'},
  ]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT'],reject_unknown_class:true,capabilities:[],tools:[],resources:{available_ram_mb:686,free_disk_mb:872,cpu_cores:2}};
  assert.equal(b.evaluateTask('H1',{machine:'TVBOX',ctx}).ok,false);
  assert.equal(b.evaluateTask('U1',{machine:'TVBOX',ctx}).ok,false);
  assert.equal(b.evaluateTask('L1',{machine:'TVBOX',ctx}).ok,true);
});

test('MacBox ranking prefers HEAVY over LIGHT when priority equal', () => {
  const p = mkFile(mkLedger([
    {task_id:'L1',title:'l',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'},
    {task_id:'H1',title:'h',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'HEAVY'},
  ]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const ready = b.listReady({machine:'MACBOX',ctx:{capabilities:[],tools:[],resources:{available_ram_mb:4096,free_disk_mb:10240,cpu_cores:8}}});
  assert.equal(ready[0].task_id,'H1');
});

test('heartbeat seq: valid, duplicate, out-of-order, stale fencing', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000});
  const h1 = b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,seq:1,status:'RUNNING'});
  assert.equal(h1.ok,true); assert.equal(h1.duplicate,false);
  const dup = b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,seq:1,status:'RUNNING'});
  assert.equal(dup.ok,true); assert.equal(dup.duplicate,true);
  const ooo = b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,seq:0});
  assert.equal(ooo.ok,false); assert.equal(ooo.reason,'OUT_OF_ORDER_SEQ');
  const h2 = b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,seq:2});
  assert.equal(h2.ok,true);
  const stale = b.heartbeat('T1',{owner:'w1',leaseId:'bad',fencingToken:c.lease.fencingToken,seq:3});
  assert.equal(stale.ok,false); assert.equal(stale.reason,'FENCING_MISMATCH');
});

test('new claim resets heartbeat seq; stale old lease heartbeat rejected after reclaim', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c1 = b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000});
  b.heartbeat('T1',{owner:'w1',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,seq:5});
  // expire and reclaim
  const l=b.load(); l.tasks[0].lease_expires_at=new Date(Date.now()-1000).toISOString(); l.tasks[0].state='READY'; l.tasks[0].owner=null; l.tasks[0].lease_id=null; b.save(l);
  const c2 = b.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000});
  assert.equal(c2.ok,true);
  const stale = b.heartbeat('T1',{owner:'w1',leaseId:c1.lease.leaseId,fencingToken:c1.lease.fencingToken,seq:6});
  assert.equal(stale.ok,false);
  const fresh = b.heartbeat('T1',{owner:'w2',leaseId:c2.lease.leaseId,fencingToken:c2.lease.fencingToken,seq:0});
  assert.equal(fresh.ok,true);
});

test('DF-2: complete clears task.owner but history and duration_samples keep the trace', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000});
  // Force a positive measured duration so duration_samples is populated.
  const l=b.load(); l.tasks[0].started_at=new Date(Date.now()-5*60000).toISOString(); b.save(l);
  const ok = b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1'],note:'done'});
  assert.equal(ok.ok,true);
  assert.equal(ok.task.state,'DONE_VERIFIED');
  assert.equal(ok.task.owner,null);
  const done = ok.task.history.filter(h=>h.event==='DONE_VERIFIED').pop();
  assert.equal(done.owner,'w1');
  const l2=b.load();
  const sample=l2.duration_samples.find(s=>s.task_id==='T1');
  assert.ok(sample);
  assert.equal(sample.owner,'w1');
});

test('DF-2: owner is not persisted after complete (reload sees null)', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000});
  assert.equal(b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']}).ok,true);
  const reloaded = new TaskBoard(p).load().tasks.find(t=>t.task_id==='T1');
  assert.equal(reloaded.owner,null);
});

test('DF-4: STARTED on CLAIMED promotes to RUNNING; complete works from RUNNING', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000});
  const st = b.recordEvent('T1',{event:'STARTED',actor:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken});
  assert.equal(st.ok,true);
  assert.equal(st.action,'STARTED_RUNNING');
  assert.equal(st.task.state,'RUNNING');
  const done = b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  assert.equal(done.ok,true);
  assert.equal(done.task.state,'DONE_VERIFIED');
});

test('DF-4: STARTED on READY does not promote; RUNNING stays idempotent', () => {
  const p = mkFile(mkLedger([
    {task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'},
    {task_id:'T2',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'},
  ]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const ready = b.recordEvent('T1',{event:'STARTED',actor:'w1'});
  assert.equal(ready.ok,true);
  assert.equal(ready.action,'RECORDED');
  assert.equal(ready.task.state,'READY');
  const c = b.claim('T2',{owner:'w1',machine:'MACBOX',leaseMs:60000});
  assert.equal(b.recordEvent('T2',{event:'STARTED',actor:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken}).task.state,'RUNNING');
  const again = b.recordEvent('T2',{event:'STARTED',actor:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken});
  assert.equal(again.ok,true);
  assert.equal(again.task.state,'RUNNING');
  assert.equal(again.action,'RECORDED');
});

test('DF-4: fencing mismatch on STARTED does not assign RUNNING', () => {
  const p = mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b = new TaskBoard(p); b.migrateIfNeeded();
  const c = b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000});
  const bad = b.recordEvent('T1',{event:'STARTED',actor:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken+999});
  assert.equal(bad.ok,false);
  assert.equal(bad.reason,'FENCING_MISMATCH');
  assert.equal(b.load().tasks.find(t=>t.task_id==='T1').state,'CLAIMED');
});
