import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='p1auto-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function plan(dir,items){ const p=path.join(dir,'plan.json'); fs.writeFileSync(p,JSON.stringify({items},null,2)); return p; }
function mkLedger(tasks){
  const d=tmp(); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p,d};
}
function readyTask(id,over={}){
  const now=new Date().toISOString();
  return {task_id:id,description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}
function own(w='w1'){ return {ownerId:w,owner:w,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()}; }

test('Phase 1: 10 consecutive tasks execute in one active session', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const items = Array.from({length:10}, (_,i)=>({id:`T${i+1}`,title:`task ${i+1}`,deps:i>0?[`T${i}`]:[],max_retries:1}));
  const planPath=plan(d,items);
  const seen=[];
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:50,maxItemsPerCycle:1,intervalMs:10,executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(`done:${item.id}`)]}; }});
  assert.equal(r.ok,true);
  assert.equal(r.summary.counts.COMPLETED,10);
  assert.equal(seen.length,10);
});

test('Phase 1: blocked task does not stop independent tasks', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[
    {id:'A',title:'blocked',deps:[],max_retries:0},
    {id:'B',title:'independent',deps:[]},
    {id:'C',title:'depends on A',deps:['A']},
  ]);
  const seen=[];
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:20,maxItemsPerCycle:1,intervalMs:10,executor: async (item)=>{ seen.push(item.id); if(item.id==='A') return {ok:false,blocked:true,reason:'BLOCKED'}; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; }});
  assert.ok(seen.includes('B'));
  assert.ok(!seen.includes('C'));
  assert.equal(r.summary.counts.COMPLETED>=1,true);
  assert.equal(r.summary.counts.BLOCKED>=1,true);
});

test('Phase 1: worker crash/executor throw -> recovery safe (UNKNOWN/quarantined, no completion)', async () => {
  const {p,d}=mkLedger([readyTask('T1')]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor: async ()=>{ throw new Error('crash'); },auditPath:path.join(d,'a.jsonl'),ownershipEvidence:own('w1'),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.decision,'UNKNOWN');
  const t=new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.notEqual(t.state,'DONE_VERIFIED');
});

test('Phase 1: restart -> resume checkpoint from persisted progress', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[{id:'A',deps:[]},{id:'B',deps:['A']},{id:'C',deps:['B']}]);
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:10,executor: async (item)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]})});
  const seen=[];
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:10,maxItemsPerCycle:1,intervalMs:10,executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]}; }});
  assert.ok(!seen.includes('A')); // A was done in first run
  assert.ok(seen.includes('B') || seen.includes('C'));
  const prog=JSON.parse(fs.readFileSync(path.join(state,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'COMPLETED');
});

test('Phase 1: duplicate dispatch/claim denied', () => {
  const {p}=mkLedger([readyTask('T1')]);
  const b=new TaskBoard(p);
  const c1=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(c1.ok,true);
  const c2=b.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(c2.ok,false);
});

test('Phase 1: missing evidence -> not DONE_VERIFIED', async () => {
  const {p,d}=mkLedger([readyTask('T1')]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor: async ()=>({ok:true}),auditPath:path.join(d,'a.jsonl'),ownershipEvidence:own('w1'),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,false);
  assert.equal(r.decision,'DENY');
  assert.ok(r.reasons.includes('MISSING_EVIDENCE'));
  const t=new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE_VERIFIED');
});
