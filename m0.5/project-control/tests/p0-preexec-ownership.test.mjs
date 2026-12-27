import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { TaskBoard } from '../task-board.mjs';
import { FileReplayStore } from '../replay-store.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKER=path.join(ROOT,'m0.5/project-control/tvbox-worker.mjs');
function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'p0pre-')); }
function mkTask(over={}){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}
function mkBoard(){
  const d=tmp(); const p=path.join(d,'L.json');
  fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks:[mkTask()]},null,2));
  return {d,p,board:new TaskBoard(p)};
}

function runWorker({d,staging,secret,grant,extraArgs=[]}){
  fs.mkdirSync(staging,{recursive:true});
  fs.writeFileSync(path.join(staging,'T1.grant.json'),JSON.stringify(grant));
  const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret);
  const r=spawnSync(process.execPath,[WORKER,'--staging',staging,'--secret',sp,'--once','--drain','--disk-reserve-mb','8','--min-ram-mb','8',...extraArgs],{encoding:'utf8',timeout:20000});
  assert.equal(r.status,0,r.stderr||r.stdout);
  const rp=path.join(staging,'reports','T1.report.json');
  assert.equal(fs.existsSync(rp),true,'worker must emit report');
  return JSON.parse(fs.readFileSync(rp,'utf8'));
}

test('P0: pre-exec lease expiry emits UNKNOWN report with ownershipEvidence and coordinator records it fail-closed', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  assert.equal(claimed.ok,true);
  const secret=Buffer.alloc(32,9);
  const grant=signBoardMessage({type:'CLAIM_GRANT',taskId:'T1',payload:{owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,lease_expires_at:new Date(Date.now()-60000).toISOString(),
    task:{task_id:'T1',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16},fixture:{command:'echo should-not-run'}}},secret});
  const staging=path.join(d,'staging');
  const report=runWorker({d,staging,secret,grant});
  assert.equal(report.payload.status,'UNKNOWN');
  assert.equal(report.payload.reason,'LEASE_EXPIRED_BEFORE_EXEC');
  assert.ok(report.payload.ownershipEvidence,'ownershipEvidence must be present');
  assert.equal(report.payload.ownershipEvidence.ownership_status,'EXPIRED');
  assert.equal(report.payload.ownershipEvidence.leaseId, claimed.lease.leaseId);
  assert.equal(report.payload.ownershipEvidence.fencingToken, claimed.lease.fencingToken);
  assert.ok(Array.isArray(report.payload.evidence) && report.payload.evidence.some(e=>String(e).includes('process_evidence')),'process_evidence required');
  // coordinator accepts truthful non-completion expired-ownership report as fail-closed UNKNOWN event
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,report,{secret,actor:'tvbox-worker',stagingDir:staging,ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:claimed.lease.leaseId,expectedFencingToken:claimed.lease.fencingToken},replayStore:store});
  assert.equal(r.ok,true,JSON.stringify(r));
  const t=board.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
});

test('P0: pre-exec lease expiry report missing ownershipEvidence is rejected', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const secret=Buffer.alloc(32,10);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const bad=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'UNKNOWN',reason:'LEASE_EXPIRED_BEFORE_EXEC',owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,result_schema_version:'cai-result-v1',evidence:[]},secret});
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,bad,{secret,actor:'tvbox-worker',stagingDir:staging,ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:claimed.lease.leaseId,expectedFencingToken:claimed.lease.fencingToken},replayStore:store});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNERSHIP_EVIDENCE_MISSING');
  assert.equal(board.load().tasks.find(x=>x.task_id==='T1').state,'CLAIMED');
});

test('P0: expired-ownership DONE report is still rejected (no completion weakening)', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const secret=Buffer.alloc(32,11);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const bad=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'DONE',owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,result_schema_version:'cai-result-v1',evidence:['e1'],outputs:[],ownershipEvidence:{task_id:'T1',owner:'w1',worker_identity:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,ownership_status:'EXPIRED',leaseExpiresAt:new Date(Date.now()-1000).toISOString(),result_identity:'x',checksum:'abc',timestamps:{report_ts:new Date().toISOString()},signature_hmac_verification_status:'SIGNED_BY_WORKER'}},secret});
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,bad,{secret,actor:'tvbox-worker',stagingDir:staging,ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:claimed.lease.leaseId,expectedFencingToken:claimed.lease.fencingToken},replayStore:store});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LEASE_EXPIRED');
  assert.notEqual(board.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});

test('P0: stale fencing on expired-ownership UNKNOWN report is rejected', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const secret=Buffer.alloc(32,12);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const bad=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'UNKNOWN',reason:'LEASE_EXPIRED_BEFORE_EXEC',owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken+99,result_schema_version:'cai-result-v1',evidence:[`process_evidence:${JSON.stringify({spawned:[],exited:[],alive:[],descendant_alive:[]})}`],ownershipEvidence:{task_id:'T1',owner:'w1',worker_identity:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken+99,ownership_status:'EXPIRED',leaseExpiresAt:new Date(Date.now()-1000).toISOString(),result_identity:'x',checksum:'abc',timestamps:{report_ts:new Date().toISOString()},signature_hmac_verification_status:'SIGNED_BY_WORKER'}},secret});
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,bad,{secret,actor:'tvbox-worker',stagingDir:staging,ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:claimed.lease.leaseId,expectedFencingToken:claimed.lease.fencingToken},replayStore:store});
  assert.equal(r.ok,false);
  assert.ok(['FENCING_MISMATCH','OWNERSHIP_EVIDENCE_MISSING','LEASE_EXPIRED','OWNERSHIP_NOT_VALID'].includes(r.reason) || r.reason==='FENCING_MISMATCH');
  assert.notEqual(board.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});
