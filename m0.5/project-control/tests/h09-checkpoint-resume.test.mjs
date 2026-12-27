import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function mkLedger(tasks){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'h09-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2)); return {p,d}; }
function readyTask(over={}){ const now=new Date().toISOString(); return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over}; }

test('H09: unfinished checkpoint resume does not rerun completed steps (backlog-runner)', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'h09-'));
  const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',deps:[]},{id:'B',deps:['A']}]},null,2));
  const state=path.join(d,'state');
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor: async (item)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]})});
  const seen=[];
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:10,maxItemsPerCycle:1,intervalMs:1,executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]}; }});
  assert.deepEqual(seen,['B']);
});

test('H09: checkpoint field persists across task lifecycle reads', () => {
  const {p}=mkLedger([readyTask({checkpoint:{step:2,total:5,note:'resume-here'}})]);
  const b=new TaskBoard(p);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.deepEqual(t.checkpoint,{step:2,total:5,note:'resume-here'});
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(c.ok,true);
  const t2=b.load().tasks.find(x=>x.task_id==='T1');
  assert.deepEqual(t2.checkpoint,{step:2,total:5,note:'resume-here'});
});
