import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { executeItem } from '../backlog-executor.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { TaskBoard } from '../task-board.mjs';

test('WP01: backlog-executor denies unknown/unauthorized capability', async () => {
  const r = await executeItem({id:'X',handler:'report.only',required_capabilities:['unknown-cap']},{root:process.cwd(),capabilities:['read']});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'CAPABILITY_DENIED');
});

test('WP01: backlog-executor allows permitted capability', async () => {
  // DF-5 option 2 (Owner-confirmed): report.only never completes; use hashes.verify for capability-acceptance intent.
  const r = await executeItem({id:'X',handler:'hashes.verify',files:['m0.5/project-control/backlog-executor.mjs'],required_capabilities:['read']},{root:process.cwd(),capabilities:['read']});
  assert.equal(r.ok,true);
});

test('WP01: controlled-executor denies missing capability fail-closed', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp01-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString();
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:['write'],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2));
  const own={ownerId:'w1',owner:'w1',leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()};
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',ctx:{capabilities:['read']},executor: async ()=>({ok:true,version:'cai-result-v1',evidence:['x']}),auditPath:path.join(d,'a.jsonl'),ownershipEvidence:own,workerCaps:{capabilities:['read']}});
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>String(x).includes('MISSING_CAPABILITY')||String(x).includes('CAPABILITY')));
});
