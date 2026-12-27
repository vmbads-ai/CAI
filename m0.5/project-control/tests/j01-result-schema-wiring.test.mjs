import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';

function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'j01w-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString(); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2)); return {p}; }

test('J01: applyVerifiedReport rejects DONE without evidence (result schema)', () => {
  const {p}=mk(); const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[],outputs:[]},secret});
  const r=applyVerifiedReport(b, report, {secret, actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'INVALID_RESULT_SHAPE');
});
