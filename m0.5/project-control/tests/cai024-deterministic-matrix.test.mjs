import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function sha256(buf){ return crypto.createHash('sha256').update(buf).digest('hex'); }
function mk(){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'cai024-'));
  const ledger=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(ledger,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks:[{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]},null,2));
  const b=new TaskBoard(ledger); b.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx});
  return {b,c};
}
function doneReport(secret,c,over={}){
  const bytes=Buffer.from('ok');
  return signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}],...over},secret});
}

test('CAI-024 deterministic: duplicate completion rejected', () => {
  const secret=Buffer.alloc(32,21); const {b,c}=mk(); const rep=doneReport(secret,c);
  assert.equal(applyVerifiedReport(b,rep,{secret,actor:'w1'}).ok,true);
  const r2=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r2.ok,false);
});

test('CAI-024 deterministic: invalid HMAC rejected fail-closed', () => {
  const secret=Buffer.alloc(32,22); const {b,c}=mk(); const rep=doneReport(secret,c); rep.mac='0'.repeat(64);
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-024 deterministic: UNKNOWN fail-closed (no completion)', () => {
  const secret=Buffer.alloc(32,23); const {b,c}=mk();
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'UNKNOWN',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,reason:'lost'},secret});
  applyVerifiedReport(b,rep,{secret,actor:'w1'});
  const st=b.load().tasks[0].state;
  assert.notEqual(st,'DONE'); assert.notEqual(st,'DONE_VERIFIED');
});

test('CAI-024 deterministic: takeover fenced/incomplete rejected before accept', () => {
  const secret=Buffer.alloc(32,24); const {b,c}=mk();
  const rep=doneReport(secret,c,{takeoverState:'OLD_OWNER_FENCED'});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'TAKEOVER_NOT_COMPLETE');
});

test('CAI-024 deterministic: valid takeover completion accepted', () => {
  const secret=Buffer.alloc(32,25); const {b,c}=mk();
  const rep=doneReport(secret,c,{takeoverState:'DONE',ownershipEvidence:{ownerId:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,status:'ACTIVE'}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,true);
});

test('CAI-024 deterministic: owner mismatch rejected', () => {
  const secret=Buffer.alloc(32,26); const {b,c}=mk();
  const rep=doneReport(secret,c,{owner:'other'});
  const r=applyVerifiedReport(b,rep,{secret,actor:'other'});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-024 deterministic: stale/expired lease evidence rejected', () => {
  const secret=Buffer.alloc(32,27); const {b,c}=mk();
  const rep=doneReport(secret,c,{ownershipEvidence:{ownerId:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,status:'ACTIVE',leaseExpired:true}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LEASE_EXPIRED');
});

test('CAI-024 deterministic: fencing mismatch rejected', () => {
  const secret=Buffer.alloc(32,28); const {b,c}=mk();
  const rep=doneReport(secret,c,{fencingToken:c.lease.fencingToken+999});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-024 deterministic: corrupt result checksum rejected', () => {
  const secret=Buffer.alloc(32,29); const {b,c}=mk();
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:Buffer.from('tampered').toString('base64'),sha256:sha256(Buffer.from('original'))}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'ARTIFACT_CHECKSUM_INVALID');
});

test('CAI-024 deterministic: task ID mismatch / unknown task rejected', () => {
  const secret=Buffer.alloc(32,30); const {b,c}=mk();
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T-NOPE',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
});
