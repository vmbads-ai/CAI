import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='blk010-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function mkLedger(tasks){
  const d=tmp(); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p,d};
}
function readyTask(over={}){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}
function own(workerId='w1'){
  return {ownerId:workerId,owner:workerId,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()};
}

test('BLK-010: interruption after claim - expired lease reconcile quarantines to UNKNOWN, no auto-resume', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  assert.equal(c.ok,true);
  // simulate time passing
  const r=b.reconcileExpiredLeases({now:Date.now()+60000,actor:'test'});
  assert.equal(r.ok,true);
  assert.equal(r.changes.length,1);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.equal(t.owner,null);
  assert.equal(t.lease_id,null);
  // no auto-resume: task is not READY
  const ready=b.listReady({machine:'MACBOX',ctx:{}});
  assert.equal(ready.length,0);
});

test('BLK-010: duplicate recovery/reconcile is idempotent', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  const r1=b.reconcileExpiredLeases({now:Date.now()+60000,actor:'test'});
  const r2=b.reconcileExpiredLeases({now:Date.now()+61000,actor:'test'});
  assert.equal(r1.changes.length,1);
  assert.equal(r2.changes.length,0);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'UNKNOWN');
});

test('BLK-010: interruption after executor start (exception) yields UNKNOWN decision and no completion', async () => {
  const {p,d}=mkLedger([readyTask()]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ throw new Error('boom'); },
    auditPath:path.join(d,'a.jsonl'), ownershipEvidence:own('w1'),
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}
  });
  assert.equal(r.ok,false);
  assert.equal(r.decision,'UNKNOWN');
  const t=new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.equal(t.owner,null);
  assert.equal(t.lease_id,null);
  assert.notEqual(t.state,'DONE_VERIFIED');
});

test('BLK-010: executor returns unknown -> quarantined UNKNOWN, no retry/reassign', async () => {
  const {p,d}=mkLedger([readyTask()]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>({ok:false,unknown:true,reason:'unclear'}),
    auditPath:path.join(d,'a.jsonl'), ownershipEvidence:own('w1'),
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}
  });
  assert.equal(r.decision,'UNKNOWN');
  const b=new TaskBoard(p);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  const ready=b.listReady({machine:'MACBOX',ctx:{}});
  assert.equal(ready.length,0);
});

test('BLK-010: ownership revocation/stale evidence denies dispatch', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const staleOwn={ownerId:'w1',owner:'w1',leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()-1000).toISOString()};
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:['ok']}; },
    auditPath:path.join(d,'a.jsonl'), ownershipEvidence:staleOwn
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
  assert.match(String(r.reasons), /OWNERSHIP|EXPIRED|STALE/i);
});

test('BLK-010: fencing drift is denied (D07) and task not executed', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:['ok']}; },
    auditPath:path.join(d,'a.jsonl'), ownershipEvidence:own('w1'),
    preDispatchHook: async ({board, taskId}) => { const l=board.load(); l.tasks.find(x=>x.task_id===taskId).fencing_token=999; board.save(l); }
  });
  assert.equal(executed,false);
  assert.ok(r.reasons.some(x=>String(x).includes('FENCING_CHANGED')));
});

test('BLK-010: completed task not repeated by TaskBoard completion', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const d1=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  const d2=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  assert.equal(d1.ok,true);
  assert.equal(d2.ok,false);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});

test('BLK-010: recover dry-run does not restore owner session', () => {
  const d=tmp(); const state=path.join(d,'state');
  // WS619: recover against an isolated synthetic ledger fixture, not the
  // canonical operational ledger (absent on clean clones by design).
  const {p:fixtureLedger}=mkLedger([readyTask()]);
  const r=spawnSync(process.execPath,[path.join(ROOT,'m0.5/project-control/cai-supervisor.mjs'),'recover','--dry-run','--ledger',fixtureLedger,'--state-dir',state],{cwd:ROOT,encoding:'utf8',timeout:30000});
  assert.equal(r.status,0, r.stderr||r.stdout);
  const j=JSON.parse(r.stdout);
  assert.equal(j.owner_session_restore,'DISABLED');
  assert.equal(j.mode,'DRY_RUN');
});
