import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function mkLedger(tasks){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'h08-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2)); return {p,d}; }
function readyTask(over={}){ const now=new Date().toISOString(); return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over}; }
function own(w='w1'){ return {ownerId:w,owner:w,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()}; }

test('H08: executor timeout/unclear outcome -> UNKNOWN, no DONE', async () => {
  const {p,d}=mkLedger([readyTask()]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor: async ()=>{ throw new Error('timeout: unclear execution outcome'); },auditPath:path.join(d,'a.jsonl'),ownershipEvidence:own('w1'),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.decision,'UNKNOWN');
  const t=new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
});

test('H08: lease expiry before execution denies dispatch', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:['x']}; },auditPath:path.join(d,'a.jsonl'),ownershipEvidence:own('w1')});
  assert.equal(executed,false);
  assert.equal(r.ok,false);
});
