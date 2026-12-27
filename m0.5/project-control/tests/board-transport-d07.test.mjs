import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';

function mkLedger(){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'bt-d07-'));
  const p=path.join(d,'TASK-LEDGER.json');
  const now=new Date().toISOString();
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{
    task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,
    actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],
    required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',
    lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',
    outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]
  }]},null,2));
  return {p,d};
}

test('D07 board-transport: stale fencing report is rejected and does not change canonical state', () => {
  const {p,d}=mkLedger();
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:60000,ctx:{}});
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',taskId:'T1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:999,evidence:['x']},secret});
  const before=b.load().tasks.find(x=>x.task_id==='T1').state;
  const ap=applyVerifiedReport(b, report, {secret, actor:'tvbox-worker', requireReplayStore:false, ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:c.lease.leaseId,expectedFencingToken:c.lease.fencingToken}});
  assert.equal(ap.ok,false);
  const after=b.load().tasks.find(x=>x.task_id==='T1').state;
  assert.equal(after,before);
});

test('D07 board-transport: ownership revoked/stale evidence rejects report', () => {
  const {p}=mkLedger();
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:60000,ctx:{}});
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',taskId:'T1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,leaseExpiresAt:new Date(Date.now()-1000).toISOString(),evidence:['x']},secret});
  const ap=applyVerifiedReport(b, report, {secret, actor:'tvbox-worker', requireReplayStore:false, ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:c.lease.leaseId,expectedFencingToken:c.lease.fencingToken}});
  assert.equal(ap.ok,false);
  assert.notEqual(b.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});
