import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp01cc-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString();
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:['write'],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2)); return {d,p}; }

test('WP01: coordinator denies dispatch when worker lacks capability (listReady filters)', async () => {
  const {p}=mk();
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,machine:'MACBOX',owner:'w1',ctx:{capabilities:['read']},executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]})});
  // TaskBoard.listReady filters by capability - no task dispatched, state remains READY
  assert.equal(r.results.length,0);
  const b=new TaskBoard(p); const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'READY');
});

test('WP01: coordinator allows dispatch when worker has capability', async () => {
  const {p}=mk();
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,machine:'MACBOX',owner:'w1',ctx:{capabilities:['write','read']},executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]})});
  assert.equal(r.results[0].action,'DONE');
});
