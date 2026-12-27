import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { TaskBoard } from '../task-board.mjs';
import { FileReplayStore } from '../replay-store.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { validateTaskResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKER=path.join(ROOT,'m0.5/project-control/tvbox-worker.mjs');
function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'j01pc-')); }
function readyTask(over={}){ const now=new Date().toISOString(); return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over}; }
function mkBoard(){ const d=tmp(); const p=path.join(d,'L.json'); fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks:[readyTask()]},null,2)); return {d,p,board:new TaskBoard(p)}; }

function produceWorkerReport({d,staging,secret,grant}) {
  fs.mkdirSync(staging,{recursive:true});
  fs.writeFileSync(path.join(staging,'T1.grant.json'),JSON.stringify(grant));
  const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret);
  const r=spawnSync(process.execPath,[WORKER,'--staging',staging,'--secret',sp,'--once','--drain','--disk-reserve-mb','8','--min-ram-mb','8'],{encoding:'utf8',timeout:20000});
  assert.equal(r.status,0,r.stderr);
  const rp=path.join(staging,'reports','T1.report.json');
  assert.equal(fs.existsSync(rp),true,'worker must emit report');
  return JSON.parse(fs.readFileSync(rp,'utf8'));
}

test('J01 schema: versioned result schema accepts v1 and rejects unknown versions', () => {
  assert.equal(RESULT_SCHEMA_VERSION,'cai-result-v1');
  const missing=validateTaskResult({status:'COMPLETED',evidence:['e']});
  assert.equal(missing.ok,false);
  assert.ok(missing.reasons.includes('MISSING_VERSION'));
  assert.equal(validateTaskResult({version:RESULT_SCHEMA_VERSION,status:'COMPLETED',evidence:['e']}).ok,true);
  const bad=validateTaskResult({version:'cai-result-v2',status:'COMPLETED',evidence:['e']});
  assert.equal(bad.ok,false);
  assert.deepEqual(bad.reasons,['BAD_VERSION']);
});

test('J01 parity: real worker report -> verify -> TaskBoard DONE_VERIFIED with evidence', () => {
  const {d,p,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  assert.equal(claimed.ok,true,JSON.stringify(claimed));
  const secret=Buffer.alloc(32,7);
  const grant=signBoardMessage({type:'CLAIM_GRANT',taskId:'T1',payload:{owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,lease_expires_at:claimed.lease.expiresAt,
    task:{task_id:'T1',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16},fixture:{command:'echo j01-parity'}}},secret});
  const staging=path.join(d,'staging');
  const report=produceWorkerReport({d,staging,secret,grant});
  assert.equal(report.payload.status,'DONE',JSON.stringify(report.payload));
  assert.equal(report.payload.result_schema_version,RESULT_SCHEMA_VERSION,'worker report must carry the result schema version');
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,report,{secret,actor:'tvbox-worker',stagingDir:staging,ownershipOpts:{mode:'auto',sourceKind:'remote-untrusted'},replayStore:store});
  assert.equal(r.ok,true,JSON.stringify(r));
  const t=board.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'DONE_VERIFIED');
  assert.ok(t.evidence.length>=1,'TaskBoard must persist producer evidence');
});

test('J01 parity: worker-produced DONE stripped of evidence is rejected by consumer, state unchanged', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const secret=Buffer.alloc(32,7);
  const grant=signBoardMessage({type:'CLAIM_GRANT',taskId:'T1',payload:{owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,lease_expires_at:claimed.lease.expiresAt,
    task:{task_id:'T1',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16},fixture:{command:'echo x'}}},secret});
  const staging=path.join(d,'staging');
  const report=produceWorkerReport({d,staging,secret,grant});
  const broken=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',...report.payload,status:'DONE',evidence:[]},secret});
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,broken,{secret,actor:'tvbox-worker',stagingDir:staging,ownershipOpts:{mode:'auto',sourceKind:'remote-untrusted'},replayStore:store});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'INVALID_RESULT_SHAPE');
  assert.ok(r.reasons.includes('MISSING_EVIDENCE'));
  assert.equal(board.load().tasks.find(x=>x.task_id==='T1').state,'CLAIMED');
});

test('J01 parity: report with corrupt ownership evidence rejected before completion', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const secret=Buffer.alloc(32,7);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const bad=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,evidence:['e1'],outputs:[],ownershipEvidence:{corrupt:true,owner:'w1'}},secret});
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,bad,{secret,actor:'w1',stagingDir:staging,ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted'},replayStore:store});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNERSHIP_EVIDENCE_INVALID');
  assert.notEqual(board.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});

test('J01 parity: signed report with wrong result schema version is rejected', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const secret=Buffer.alloc(32,7);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const bad=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'DONE',owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,evidence:['e1'],outputs:[],result_schema_version:'cai-result-v2'},secret});
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const r=applyVerifiedReport(board,bad,{secret,actor:'w1',stagingDir:staging,ownershipOpts:{mode:'auto',sourceKind:'remote-untrusted'},replayStore:store});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'BAD_RESULT_VERSION');
  assert.notEqual(board.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
  // Version enforcement applies to every report status, not just DONE.
  const stopped=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'STOPPED',owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,evidence:[],result_schema_version:'cai-result-v2'},secret});
  const r2=applyVerifiedReport(board,stopped,{secret,actor:'w1',stagingDir:staging,ownershipOpts:{mode:'auto',sourceKind:'remote-untrusted'},replayStore:new FileReplayStore(path.join(d,'replay2.json'))});
  assert.equal(r2.ok,false);
  assert.equal(r2.reason,'BAD_RESULT_VERSION');
});

test('J01 parity: replayed report rejected on consumer report path', () => {
  const {d,board}=mkBoard();
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const secret=Buffer.alloc(32,7);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,evidence:['e1'],outputs:[]},secret});
  const store=new FileReplayStore(path.join(d,'replay.json'));
  const opts={secret,actor:'w1',stagingDir:staging,ownershipOpts:{mode:'auto',sourceKind:'remote-untrusted'},replayStore:store};
  const r1=applyVerifiedReport(board,rep,opts);
  assert.equal(r1.ok,true,JSON.stringify(r1));
  const r2=applyVerifiedReport(board,rep,opts);
  assert.equal(r2.ok,false);
  assert.equal(r2.detail,'REPLAY_DETECTED');
});

test('J01 parity: result validator and TaskBoard agree on missing evidence', async () => {
  const shape=validateTaskResult({version:RESULT_SCHEMA_VERSION,status:'COMPLETED',evidence:[],outputs:[],task_id:'T1'});
  assert.equal(shape.ok,false);
  assert.ok(shape.reasons.includes('MISSING_EVIDENCE'));
  const {d,p}=mkBoard();
  const board=new TaskBoard(p);
  const claimed=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  const c=board.complete('T1',{owner:'w1',leaseId:claimed.lease.leaseId,fencingToken:claimed.lease.fencingToken,evidence:[],outputs:[]});
  assert.equal(c.ok,false);
  assert.equal(c.reason,'MISSING_EVIDENCE');
  assert.notEqual(board.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});

test('J01 parity: controlled-executor producer without evidence cannot complete', async () => {
  const {p,d}=mkBoard();
  const own=(w='w1')=>({ownerId:w,owner:w,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()});
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',ctx:{capabilities:['write','read']},ownershipEvidence:own('w1'),workerCaps:{capabilities:['write','read'],tools:['bash']},executor:async()=>({ok:true}),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,false, JSON.stringify(r));
  assert.equal(r.decision,'DENY', JSON.stringify(r));
  assert.ok(r.reasons.includes('INVALID_RESULT_SHAPE'), JSON.stringify(r));
  assert.ok(r.reasons.includes('MISSING_EVIDENCE'), JSON.stringify(r));
  assert.notEqual(new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});
