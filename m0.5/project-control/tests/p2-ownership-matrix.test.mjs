import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { FileReplayStore } from '../replay-store.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';

function mk() {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'p2o-'));
  const p=path.join(d,'L.json');
  const now=new Date().toISOString();
  const task={task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]};
  fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[task]},null,2));
  const board=new TaskBoard(p);
  const claim=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:600000,ctx:{}});
  return {d,p,board,claim};
}
function report(secret,claim,payloadOver={},oeOver={}) {
  const base={status:'DONE',owner:'w1',leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,result_schema_version:'cai-result-v1',evidence:[`process_evidence:${JSON.stringify({spawned:[],exited:[],alive:[],descendant_alive:[]})}`],outputs:[],note:'ok'};
  const oe={task_id:'T1',owner:'w1',worker_identity:'w1',leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,ownership_status:'ACTIVE',leaseExpiresAt:claim.lease.expiresAt,result_identity:'r1',checksum:'abc',timestamps:{report_ts:new Date().toISOString()},signature_hmac_verification_status:'SIGNED_BY_WORKER',...oeOver};
  return signBoardMessage({type:'REPORT',taskId:'T1',secret,payload:{...base,ownershipEvidence:oe,...payloadOver}});
}
function apply(board,secret,env,claim,store,extraOpts={}){
  return applyVerifiedReport(board,env,{secret,actor:'tvbox-worker',stagingDir:store.dir||'/tmp',replayStore:store.store,ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:claim.lease.owner||'w1',expectedLeaseId:claim.lease.leaseId,expectedFencingToken:claim.lease.fencingToken,...extraOpts}});
}

test('O-1 valid report completes', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,21);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const r=apply(board,secret,report(secret,claim),claim,store);
  assert.equal(r.ok,true);
  assert.equal(board.load().tasks[0].state,'DONE_VERIFIED');
});

test('O-2 missing ownership evidence rejected', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,22);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env=signBoardMessage({type:'REPORT',taskId:'T1',secret,payload:{status:'DONE',owner:'w1',leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,result_schema_version:'cai-result-v1',evidence:['e1'],outputs:[]}});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNERSHIP_EVIDENCE_MISSING');
});

test('O-3 expired ownership rejected for DONE', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,23);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env=report(secret,claim,{},{ownership_status:'EXPIRED',leaseExpiresAt:new Date(Date.now()-1000).toISOString()});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LEASE_EXPIRED');
});

test('O-4 stale worker / owner mismatch rejected', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,24);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env=report(secret,claim,{owner:'w2'},{owner:'w2',worker_identity:'w2'});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.ok(['OWNER_MISMATCH','FENCING_MISMATCH','OWNERSHIP_NOT_VALID'].includes(r.reason));
});

test('O-5 owner mismatch rejected', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,25);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env=report(secret,claim,{},{owner:'other'});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNER_MISMATCH');
});

test('O-6 fencing mismatch rejected', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,26);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env=report(secret,claim,{fencingToken:999},{fencingToken:999});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.equal(r.reason,'FENCING_MISMATCH');
});

test('O-7 lease mismatch rejected', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,27);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env=report(secret,claim,{leaseId:'wrong'},{leaseId:'wrong'});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LEASE_MISMATCH');
});

test('O-8 unknown ownership status quarantined (no completion)', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,28);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env=report(secret,claim,{},{ownership_status:'UNKNOWN'});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.ok(['OWNERSHIP_UNKNOWN','OWNERSHIP_NOT_VALID','OWNERSHIP_EVIDENCE_INVALID'].includes(r.reason));
  assert.notEqual(board.load().tasks[0].state,'DONE_VERIFIED');
});

test('O-9 corrupt/invalid ownership evidence rejected fail-closed', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,29);
  const store={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  // invalid fencing type
  const env=report(secret,claim,{},{fencingToken:'bad'});
  const r=apply(board,secret,env,claim,store);
  assert.equal(r.ok,false);
  assert.notEqual(board.load().tasks[0].state,'DONE_VERIFIED');
});

test('P2: concurrent duplicate completion - second report rejected', () => {
  const {d,board,claim}=mk(); const secret=Buffer.alloc(32,30);
  const rp=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json');
  const store={store:new FileReplayStore(rp)};
  const env=report(secret,claim);
  const r1=apply(board,secret,env,claim,store);
  assert.equal(r1.ok,true);
  // second apply same report
  const store2={store:new FileReplayStore(rp)};
  const r2=apply(board,secret,env,claim,store2);
  assert.equal(r2.ok,false);
  assert.ok(['VERIFY_FAILED','REPLAY_DETECTED'].includes(r2.reason) || r2.detail==='REPLAY_DETECTED' || r2.reason==='FENCING_MISMATCH');
  assert.equal(board.load().tasks[0].state,'DONE_VERIFIED');
});

test('P2: lease expiry -> UNKNOWN -> explicit reconcile -> READY (no auto retry)', () => {
  const {board}=mk();
  // expire
  const led=board.load(); led.tasks[0].lease_expires_at=new Date(Date.now()-1000).toISOString(); board.save(led);
  const rec=board.reconcileExpiredLeases({now:Date.now()});
  assert.equal(rec.ok,true);
  assert.equal(board.load().tasks[0].state,'UNKNOWN');
  // no auto-ready: listReady should not include it
  const ready=board.listReady({machine:'TVBOX',ctx:{}});
  assert.equal(ready.find(t=>t.task_id==='T1'), undefined);
  // explicit reconcile
  const led2=board.load(); led2.tasks[0].state='READY'; led2.tasks[0].owner=null; led2.tasks[0].lease_id=null; led2.tasks[0].lease_expires_at=null; board.save(led2);
  const ready2=board.listReady({machine:'TVBOX',ctx:{}});
  assert.equal(ready2[0].task_id,'T1');
});

test('P2: different report, same task/lease after DONE_VERIFIED -> rejected (no double-complete)', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,31);
  const store1={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env1=report(secret,claim);
  assert.equal(apply(board,secret,env1,claim,store1).ok,true);
  // different report (different note/evidence) same task but now task is DONE_VERIFIED with lease cleared
  const store2={store:new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p2r-')),'r.json'))};
  const env2=report(secret,claim,{note:'different'},{result_identity:'r2'});
  const r2=apply(board,secret,env2,claim,store2);
  assert.equal(r2.ok,false);
  assert.equal(board.load().tasks[0].state,'DONE_VERIFIED');
});

test('P2: two workers cannot claim same task concurrently (second claim fails)', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'p2c-'));
  const p=path.join(d,'L.json');
  const now=new Date().toISOString();
  const task={task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]};
  fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[task]},null,2));
  const board=new TaskBoard(p);
  const c1=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:60000,ctx:{}});
  assert.equal(c1.ok,true);
  const c2=board.claim('T1',{owner:'w2',machine:'TVBOX',leaseMs:60000,ctx:{}});
  assert.equal(c2.ok,false);
  assert.equal(board.load().tasks[0].owner,'w1');
});
