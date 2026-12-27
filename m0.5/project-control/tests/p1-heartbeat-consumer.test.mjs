import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { FileReplayStore } from '../replay-store.mjs';
import { signBoardMessage, applyVerifiedHeartbeat } from '../board-transport.mjs';

function mk() {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'p1hb-'));
  const p=path.join(d,'L.json');
  const now=new Date().toISOString();
  const task={task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]};
  fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[task]},null,2));
  const board=new TaskBoard(p);
  const claim=board.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:60000,ctx:{}});
  return {d,p,board,claim};
}
function hb(secret,claim,seq,over={},payOver={}){
  return signBoardMessage({type:'HEARTBEAT',taskId:'T1',secret,payload:{owner:claim.lease.owner||'w1',leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,seq,status:'RUNNING',...payOver},...over});
}

test('P1: valid heartbeat extends lease and advances seq', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,1);
  const store=new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json'));
  const before=board.load().tasks[0].lease_expires_at;
  const r=applyVerifiedHeartbeat(board,hb(secret,claim,0),{secret,actor:'w1',replayStore:store,sourceKind:'remote-untrusted'});
  assert.equal(r.ok,true);
  const t=board.load().tasks[0];
  assert.equal(t.last_heartbeat_seq,0);
  assert.ok(Date.parse(t.lease_expires_at) >= Date.parse(before));
});

test('P1: duplicate seq is idempotent', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,2);
  const store=new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json'));
  const e=hb(secret,claim,0);
  assert.equal(applyVerifiedHeartbeat(board,e,{secret,actor:'w1',replayStore:store,sourceKind:'remote-untrusted'}).ok,true);
  const r2=applyVerifiedHeartbeat(board,e,{secret,actor:'w1',replayStore:store,sourceKind:'remote-untrusted'});
  assert.equal(r2.ok,false); // replay detected by replay store
  assert.ok(['VERIFY_FAILED','REPLAY_DETECTED'].includes(r2.reason) || r2.detail==='REPLAY_DETECTED');
});

test('P1: out-of-order/old seq rejected', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,3);
  const store=new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json'));
  assert.equal(applyVerifiedHeartbeat(board,hb(secret,claim,5),{secret,actor:'w1',replayStore:store,sourceKind:'remote-untrusted'}).ok,true);
  const r=applyVerifiedHeartbeat(board,hb(secret,claim,4),{secret,actor:'w1',replayStore:store,sourceKind:'remote-untrusted'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OUT_OF_ORDER_SEQ');
});

test('P1: stale owner/fencing/lease rejected', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,4);
  const store=new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json'));
  const badOwner=hb(secret,claim,0,{}, {owner:'evil'});
  assert.equal(applyVerifiedHeartbeat(board,badOwner,{secret,actor:'evil',replayStore:store,sourceKind:'remote-untrusted'}).reason,'FENCING_MISMATCH');
  const store2=new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json'));
  const badFt=hb(secret,claim,0,{}, {fencingToken:999});
  assert.equal(applyVerifiedHeartbeat(board,badFt,{secret,actor:'w1',replayStore:store2,sourceKind:'remote-untrusted'}).reason,'FENCING_MISMATCH');
  const store3=new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json'));
  const badLease=hb(secret,claim,0,{}, {leaseId:'wrong-lease'});
  assert.equal(applyVerifiedHeartbeat(board,badLease,{secret,actor:'w1',replayStore:store3,sourceKind:'remote-untrusted'}).reason,'FENCING_MISMATCH');
});

test('P1: expired lease heartbeat rejected fail-closed', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,5);
  const store=new FileReplayStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json'));
  // expire lease
  const led=board.load(); const t=led.tasks[0]; t.lease_expires_at=new Date(Date.now()-1000).toISOString(); board.save(led);
  const r=applyVerifiedHeartbeat(board,hb(secret,claim,0),{secret,actor:'w1',replayStore:store,sourceKind:'remote-untrusted'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LEASE_EXPIRED');
});

test('P1: replay store required for remote-untrusted heartbeat', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,6);
  const r=applyVerifiedHeartbeat(board,hb(secret,claim,0),{secret,actor:'w1',sourceKind:'remote-untrusted'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_STORE_REQUIRED');
});

test('P1: consumer restart can continue from persisted replay store', () => {
  const {board,claim}=mk(); const secret=Buffer.alloc(32,7);
  const rp=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'p1r-')),'r.json');
  const s1=new FileReplayStore(rp);
  const e0=hb(secret,claim,0);
  assert.equal(applyVerifiedHeartbeat(board,e0,{secret,actor:'w1',replayStore:s1,sourceKind:'remote-untrusted'}).ok,true);
  // "restart" - new store instance same file
  const s2=new FileReplayStore(rp);
  const rReplay=applyVerifiedHeartbeat(board,e0,{secret,actor:'w1',replayStore:s2,sourceKind:'remote-untrusted'});
  assert.equal(rReplay.ok,false);
  assert.equal(rReplay.detail,'REPLAY_DETECTED');
  // next seq still works
  const e1=hb(secret,claim,1);
  assert.equal(applyVerifiedHeartbeat(board,e1,{secret,actor:'w1',replayStore:s2,sourceKind:'remote-untrusted'}).ok,true);
});
