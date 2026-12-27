import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { validateCapabilityProfile } from '../capability-profile.mjs';

function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'kwf-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString(); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'small coding request',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:['read'],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'return expected output',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2)); return {p}; }

test('K02: task has acceptance criteria', () => {
  const {p}=mk(); const t=new TaskBoard(p).load().tasks[0];
  assert.ok(t.acceptance_criteria && t.acceptance_criteria.length>0);
});

test('K03: capability profile validates request/policy fail-closed', () => {
  const bad=validateCapabilityProfile({required_capabilities:['unknown-cap']},{capabilities:[]});
  assert.equal(bad.ok,false);
});

test('K04: durable task claim creates lease/fencing', () => {
  const {p}=mk(); const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{capabilities:['read'],tools:[],resources:{available_ram_mb:1024,free_disk_mb:1024}}});
  assert.equal(c.ok,true);
  assert.ok(c.lease.leaseId);
  assert.ok(Number.isFinite(c.lease.fencingToken));
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'CLAIMED');
});

test('K06: resource/capability preflight rejects missing capability', () => {
  const r=validateCapabilityProfile({required_capabilities:['tvbox:heavy'],task_class:'HEAVY'},{capabilities:['read']});
  assert.equal(r.ok,false);
});

test('K09: test handler exists in backlog-executor (workflow capability)', async () => {
  const { listHandlers } = await import('../backlog-executor.mjs');
  assert.ok(listHandlers().includes('node.test.file'));
});
