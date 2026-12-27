import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function sha256(buf){ return crypto.createHash('sha256').update(buf).digest('hex'); }
function mkBoard(taskId='T1'){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0own-'));
  const ledger=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(ledger,JSON.stringify(mkLedger([{task_id:taskId,title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]),null,2));
  const b=new TaskBoard(ledger); b.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  const c=b.claim(taskId,{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx});
  return {b,c};
}
function report(secret,c,over={}){
  const bytes=Buffer.from('ok');
  const payload={status:'DONE',owner:c.lease.owner||'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,result_schema_version:'cai-result-v1',evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}],...over};
  return signBoardMessage({type:'REPORT',taskId:'T1',payload,secret});
}

test('CAI-005: valid ownership evidence accepted', () => {
  const secret=Buffer.alloc(32,1); const {b,c}=mkBoard();
  const rep=report(secret,c,{ownershipEvidence:{ownerId:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,status:'ACTIVE'}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,true);
});

test('CAI-005: stale lease/expired ownership rejected fail-closed', () => {
  const secret=Buffer.alloc(32,2); const {b,c}=mkBoard();
  const rep=report(secret,c,{ownershipEvidence:{ownerId:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,status:'ACTIVE',leaseExpired:true}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LEASE_EXPIRED');
});

test('CAI-005: fencing mismatch rejected fail-closed', () => {
  const secret=Buffer.alloc(32,3); const {b,c}=mkBoard();
  const rep=report(secret,c,{ownershipEvidence:{ownerId:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken+1,status:'ACTIVE'}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1',ownershipOpts:{expectedFencingToken:c.lease.fencingToken}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'FENCING_MISMATCH');
});

test('CAI-005: owner mismatch rejected fail-closed', () => {
  const secret=Buffer.alloc(32,4); const {b,c}=mkBoard();
  const rep=report(secret,c,{ownershipEvidence:{ownerId:'other',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,status:'ACTIVE'}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1',ownershipOpts:{expectedOwner:'w1'}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNER_MISMATCH');
});

test('CAI-005: UNKNOWN recovery decision rejected fail-closed', () => {
  const secret=Buffer.alloc(32,5); const {b,c}=mkBoard();
  const rep=report(secret,c,{recoveryDecision:{action:'QUARANTINE_UNKNOWN',reason:'AMBIGUOUS_FAIL_CLOSED'}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'RECOVERY_QUARANTINE_UNKNOWN');
});

test('CAI-005: takeover not complete rejected fail-closed', () => {
  const secret=Buffer.alloc(32,6); const {b,c}=mkBoard();
  const rep=report(secret,c,{takeoverState:'OLD_OWNER_FENCED'});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'TAKEOVER_NOT_COMPLETE');
});

test('CAI-005: takeover complete with valid ownership accepted', () => {
  const secret=Buffer.alloc(32,7); const {b,c}=mkBoard();
  const rep=report(secret,c,{takeoverState:'DONE',ownershipEvidence:{ownerId:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,status:'ACTIVE'}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,true);
});

test('CAI-005: corrupt/missing ownership evidence rejected when required', () => {
  const secret=Buffer.alloc(32,8); const {b,c}=mkBoard();
  const rep=report(secret,c,{ownershipEvidence:{corrupt:true}});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNERSHIP_EVIDENCE_INVALID');
});

test('CAI-005: missing ownership evidence rejected when required', () => {
  const secret=Buffer.alloc(32,9); const {b,c}=mkBoard();
  const rep=report(secret,c,{});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1',ownershipOpts:{requireOwnershipEvidence:true}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNERSHIP_EVIDENCE_MISSING');
});

test('CAI-005: duplicate completion rejected (no double-done)', () => {
  const secret=Buffer.alloc(32,10); const {b,c}=mkBoard();
  const rep=report(secret,c,{ownershipEvidence:{ownerId:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,status:'ACTIVE'}});
  const r1=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r1.ok,true);
  const r2=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r2.ok,false);
  assert.ok(['DONE','DONE_VERIFIED'].includes(b.load().tasks[0].state));
});

test('CAI-005 policy: strict mode rejects missing ownership evidence', () => {
  const secret=Buffer.alloc(32,11); const {b,c}=mkBoard();
  const rep=report(secret,c,{});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1',ownershipOpts:{mode:'strict'}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNERSHIP_EVIDENCE_MISSING');
});

test('CAI-005 policy: legacy mode allows missing evidence for backward compat', () => {
  const secret=Buffer.alloc(32,12); const {b,c}=mkBoard();
  const rep=report(secret,c,{});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1',ownershipOpts:{mode:'legacy'}});
  assert.equal(r.ok,true);
});

test('CAI-005 policy: auto mode preserves backward compat (no evidence required by default)', () => {
  const secret=Buffer.alloc(32,13); const {b,c}=mkBoard();
  const rep=report(secret,c,{});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1',ownershipOpts:{mode:'auto'}});
  assert.equal(r.ok,true);
});
