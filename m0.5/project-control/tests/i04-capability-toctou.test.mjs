import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function readyTask(over={}){ const now=new Date().toISOString(); return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:['write'],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over}; }
function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'i04toctou-')); const p=path.join(d,'L.json'); fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks:[readyTask()]},null,2)); return {d,p}; }
function own(w='w1'){ return {ownerId:w,owner:w,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()}; }
const CAPS={capabilities:['write','read'],tools:['bash']};

test('I04 TOCTOU: capability drift during side effect cannot become DONE_VERIFIED', async () => {
  const {d,p}=mk();
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',ctx:{capabilities:['write','read']},ownershipEvidence:own('w1'),workerCaps:CAPS,
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}},
    executor: async ()=>{
      // simulate a concurrent canonical writer changing required_capabilities mid-execution
      const b2=new TaskBoard(p); const l=b2.load(); const t=l.tasks.find(x=>x.task_id==='T1'); t.required_capabilities=['root:all']; b2.save(l);
      return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('did-work')]};
    }});
  assert.equal(r.ok,false);
  assert.equal(r.decision,'UNKNOWN');
  assert.ok(r.reasons.includes('CAPABILITY_DRIFT_DURING_EXECUTION'), JSON.stringify(r.reasons));
  const t=new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE_VERIFIED');
});

test('I04 TOCTOU: capability drift before final check is denied before side effect', async () => {
  const {d,p}=mk();
  let sideEffect=false;
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',ctx:{capabilities:['write','read']},ownershipEvidence:own('w1'),workerCaps:CAPS,
    preDispatchHook: async ()=>{ const b2=new TaskBoard(p); const l=b2.load(); const t=l.tasks.find(x=>x.task_id==='T1'); t.required_capabilities=['root:all']; b2.save(l); },
    executor: async ()=>{ sideEffect=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')]}; }});
  assert.equal(r.ok,false);
  assert.equal(sideEffect,false,'executor must not run when capability drifted at final check');
  assert.ok(r.reasons.some(x=>String(x).startsWith('CAPABILITY_RECHECK_')), JSON.stringify(r.reasons));
});

test('I04 TOCTOU: no drift completes with recorded fingerprint ctx', async () => {
  const {d,p}=mk();
  let fp=null;
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',ctx:{capabilities:['write','read']},ownershipEvidence:own('w1'),workerCaps:CAPS,
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}},
    executor: async (_t,_l,ctx)=>{ fp=ctx.capabilityFingerprint; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; }});
  assert.equal(r.ok,true);
  assert.equal(r.decision,'COMPLETED');
  assert.match(String(fp),/^[a-f0-9]{64}$/);
});
