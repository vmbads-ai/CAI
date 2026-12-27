import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SUP=path.join(ROOT,'m0.5/project-control/cai-supervisor.mjs');
function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'k12-')); }
function readyTask(over={}){ const now=new Date().toISOString(); return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:['write'],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over}; }
function mk(over){ const d=tmp(); const p=path.join(d,'L.json'); fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks:[readyTask(over)]},null,2)); return {d,p}; }
function own(w='w1'){ return {ownerId:w,owner:w,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()}; }
const CAPS={capabilities:['write','read'],tools:['bash']};
const base={workerId:'w1',machine:'MACBOX',ctx:{capabilities:['write','read']},workerCaps:CAPS};
const stateOf=(p)=>new TaskBoard(p).load().tasks.find(t=>t.task_id==='T1');

test('K12: executor throw -> UNKNOWN, no completion, no blind retry', async () => {
  const {d,p}=mk(); const audit=path.join(d,'audit.jsonl');
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),...base,ledgerPath:p,taskId:'T1',ownershipEvidence:own(),auditPath:audit,executor:async()=>{ throw new Error('boom'); },guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,false);
  assert.equal(r.decision,'UNKNOWN');
  const t=stateOf(p);
  assert.equal(t.state,'UNKNOWN');
  assert.notEqual(t.state,'DONE_VERIFIED');
  assert.match(fs.readFileSync(audit,'utf8'),/EXECUTOR_ERROR/);
  // A second dispatch must not silently resume the UNKNOWN task.
  const r2=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),...base,ledgerPath:p,taskId:'T1',ownershipEvidence:own(),executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')]})});
  assert.equal(r2.ok,false);
});

test('K12: explicit controlled failure releases to READY, which can be re-dispatched', async () => {
  const {p}=mk();
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),...base,ledgerPath:p,taskId:'T1',ownershipEvidence:own(),executor:async()=>({ok:false,reason:'HANDLER_FAILED'}),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.dirname(p),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,false);
  assert.equal(r.decision,'RELEASED');
  assert.equal(stateOf(p).state,'READY');
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r2=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),...base,ledgerPath:p,taskId:'T1',ownershipEvidence:own(),executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('recovered')]}),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.dirname(p),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r2.ok,true,JSON.stringify(r2));
  assert.equal(stateOf(p).state,'DONE_VERIFIED');
});

test('K12: unknown result is fail-closed and not auto-retried', async () => {
  const {p}=mk();
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),...base,ledgerPath:p,taskId:'T1',ownershipEvidence:own(),executor:async()=>({ok:false,unknown:true,reason:'OUTCOME_UNKNOWN'}),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.dirname(p),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.decision,'UNKNOWN');
  assert.equal(stateOf(p).state,'UNKNOWN');
  const r2=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),...base,ledgerPath:p,taskId:'T1',ownershipEvidence:own(),executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')]})});
  assert.equal(r2.ok,false);
  assert.equal(stateOf(p).state,'UNKNOWN');
});

test('K12: invalid result shape cannot complete; task goes UNKNOWN', async () => {
  const {p}=mk();
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),...base,ledgerPath:p,taskId:'T1',ownershipEvidence:own(),executor:async()=>({ok:true,version:'cai-result-v1',evidence:[]}),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.dirname(p),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.decision,'DENY');
  assert.ok(r.reasons.includes('INVALID_RESULT_SHAPE'));
  assert.equal(stateOf(p).state,'UNKNOWN');
});

test('K12: no report + expired lease -> UNKNOWN; stale owner rejected; dry-run does not auto-resume', () => {
  const {d,p}=mk();
  const board=new TaskBoard(p);
  const c=board.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{capabilities:['write','read'],tools:['bash']}});
  assert.equal(c.ok,true);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
  const stale=board.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[__ws44Evidence('late')]});
  assert.equal(stale.ok,false);
  assert.equal(stale.reason,'LEASE_EXPIRED');
  const rec=board.reconcileExpiredLeases({actor:'macbox'});
  assert.equal(rec.ok,true);
  assert.equal(stateOf(p).state,'UNKNOWN');
  const recl=board.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000,ctx:{capabilities:['write','read'],tools:['bash']}});
  assert.equal(recl.ok,false,'UNKNOWN must not be auto-claimed');
  const s=spawnSync(process.execPath,[SUP,'recover','--dry-run','--ledger',p,'--state-dir',path.join(d,'state')],{cwd:ROOT,encoding:'utf8',timeout:30000});
  assert.equal(s.status,0,s.stderr);
  const out=JSON.parse(s.stdout);
  const dec=out.decisions.find(x=>x.task_id==='T1');
  assert.equal(dec.decision,'QUARANTINE');
  assert.equal(out.owner_session_restore,'DISABLED');
});
