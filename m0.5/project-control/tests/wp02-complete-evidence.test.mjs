import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp02ce-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString(); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2)); return {p}; }
test('WP02: TaskBoard.complete rejects missing evidence (alternate path closed)', () => {
  const {p}=mk(); const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const r=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[]});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'MISSING_EVIDENCE');
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE_VERIFIED');
});
test('WP02: TaskBoard.complete accepts with evidence', () => {
  const {p}=mk(); const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const r=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  assert.equal(r.ok,true);
});
