import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { TaskBoard } from '../task-board.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'h11-')); }
function plan(dir){ const p=path.join(dir,'plan.json'); fs.writeFileSync(p,JSON.stringify({items:[{id:'A',deps:[]}]},null,2)); return p; }
function startTime(pid){ const s=fs.readFileSync(`/proc/${pid}/stat`,'utf8'); const rp=s.lastIndexOf(')'); return s.slice(rp+2).trim().split(/\s+/)[19]; }
function runWithLock(state, planPath){
  return runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:true,version:'cai-result-v1',evidence:['ok']})});
}

test('H11: live pid with matching start time still blocks (no false reclaim)', async () => {
  const d=tmp(); const state=path.join(d,'state'); fs.mkdirSync(state,{recursive:true});
  fs.writeFileSync(path.join(state,'supervisor.lock.json'),JSON.stringify({pid:process.pid,pid_start:startTime(process.pid),created_at:new Date().toISOString()}));
  const r=await runWithLock(state,plan(d));
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LOCK_HELD');
});

test('H11: reused PID (different start time) cannot impersonate the stale owner', async () => {
  const d=tmp(); const state=path.join(d,'state'); fs.mkdirSync(state,{recursive:true});
  fs.writeFileSync(path.join(state,'supervisor.lock.json'),JSON.stringify({pid:process.pid,pid_start:'1',created_at:new Date().toISOString()}));
  const r=await runWithLock(state,plan(d));
  assert.equal(r.ok,true,JSON.stringify(r));
  const log=fs.readFileSync(path.join(state,'supervisor.log.jsonl'),'utf8');
  assert.match(log,/PID_REUSE_DETECTED/);
});

test('H11: dead pid lock is stale and reclaimed', async () => {
  const d=tmp(); const state=path.join(d,'state'); fs.mkdirSync(state,{recursive:true});
  fs.writeFileSync(path.join(state,'supervisor.lock.json'),JSON.stringify({pid:999999,pid_start:'1',created_at:new Date().toISOString()}));
  const r=await runWithLock(state,plan(d));
  assert.equal(r.ok,true);
  assert.match(fs.readFileSync(path.join(state,'supervisor.log.jsonl'),'utf8'),/STALE_LOCK_DETECTED/);
});

function task(){ const now=new Date().toISOString(); return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}; }
function boardWithTask(){ const d=tmp(); const p=path.join(d,'L.json'); fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks:[task()]},null,2)); return {p,board:new TaskBoard(p)}; }
function sleep(ms){ Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms); }

test('H11: expired lease rejects completion; stale owner cannot mutate after reclaim', () => {
  const {p,board}=boardWithTask();
  const c=board.claim('T1',{owner:'w-old',machine:'MACBOX',leaseMs:1,ctx:{}});
  assert.equal(c.ok,true);
  sleep(5);
  const bad=board.complete('T1',{owner:'w-old',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['x']});
  assert.equal(bad.ok,false);
  assert.equal(bad.reason,'LEASE_EXPIRED');

  const rec=board.reconcileExpiredLeases({actor:'macbox'});
  assert.equal(rec.ok,true);
  assert.equal(board.load().tasks.find(t=>t.task_id==='T1').state,'UNKNOWN');
  // no auto-resume: a new worker cannot claim UNKNOWN directly
  const c2=board.claim('T1',{owner:'w-new',machine:'MACBOX',leaseMs:600000,ctx:{}});
  assert.equal(c2.ok,false);
  assert.equal(c2.reason,'NOT_ELIGIBLE');
  // stale owner can no longer mutate after expiry reconciliation
  const stale=board.complete('T1',{owner:'w-old',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['stale']});
  assert.equal(stale.ok,false);
  assert.equal(stale.reason,'FENCING_MISMATCH');
  const staleRel=board.release('T1',{owner:'w-old',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,reason:'old'});
  assert.equal(staleRel.ok,false);
  assert.equal(staleRel.reason,'FENCING_MISMATCH');
  assert.notEqual(board.load().tasks.find(t=>t.task_id==='T1').state,'DONE_VERIFIED');
});

test('H11: interrupted recovery does not auto-resume a RUNNING task from a dead owner', () => {
  const {p,board}=boardWithTask();
  const c=board.claim('T1',{owner:'w-old',machine:'MACBOX',leaseMs:600000,ctx:{}});
  const l=board.load(); const t=l.tasks.find(x=>x.task_id==='T1'); t.state='RUNNING'; board.save(l);
  // A second worker cannot claim an actively leased RUNNING task.
  const c2=board.claim('T1',{owner:'w-new',machine:'MACBOX',leaseMs:600000,ctx:{}});
  assert.equal(c2.ok,false);
  assert.equal(c2.reason,'NOT_ELIGIBLE');
  // Explicit recovery event moves it to UNKNOWN; never silently resumed.
  const rec=board.recordEvent('T1',{event:'UNKNOWN',actor:'recovery',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{reason:'owner_dead'}});
  assert.equal(rec.ok,true,JSON.stringify(rec));
  assert.equal(rec.action,'RECONCILE_REQUIRED');
  assert.equal(board.load().tasks.find(x=>x.task_id==='T1').state,'UNKNOWN');
});
