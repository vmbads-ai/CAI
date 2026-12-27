import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { signBoardMessage, applyVerifiedReport, verifyArtifactChecksums } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function sha256(buf){ return crypto.createHash('sha256').update(buf).digest('hex'); }
function mkBoard(taskId='T1'){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0ck-'));
  const ledger=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(ledger,JSON.stringify(mkLedger([{task_id:taskId,title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]),null,2));
  const b=new TaskBoard(ledger); b.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  const c=b.claim(taskId,{owner:'w',machine:'MACBOX',leaseMs:60000,ctx});
  return {d,ledger,b,c,ctx};
}

test('CR-06: missing checksum rejected', () => {
  const secret=Buffer.alloc(32,1); const {b,c}=mkBoard();
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'out.bin'}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'ARTIFACT_CHECKSUM_INVALID');
  assert.equal(r.errors[0].reason,'MISSING_CHECKSUM');
  assert.equal(b.load().tasks[0].state,'CLAIMED'); // no unauthorized mutation
});

test('CR-06: empty checksum rejected', () => {
  const secret=Buffer.alloc(32,2); const {b,c}=mkBoard();
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'x.bin',sha256:''}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w'});
  assert.equal(r.ok,false); assert.equal(r.errors[0].reason,'MISSING_CHECKSUM');
});

test('CR-06: malformed checksum rejected', () => {
  const secret=Buffer.alloc(32,3); const {b,c}=mkBoard();
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'x.bin',sha256:'not-a-hash'}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w'});
  assert.equal(r.ok,false); assert.equal(r.errors[0].reason,'BAD_CHECKSUM_FORMAT');
});

test('CR-06: mismatched checksum rejected', () => {
  const secret=Buffer.alloc(32,4); const {b,c,d}=mkBoard();
  const bytes=Buffer.from('hello');
  fs.writeFileSync(path.join(d,'a.bin'),bytes);
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'a.bin',sha256:'0'.repeat(64)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w',stagingDir:d});
  assert.equal(r.ok,false); assert.equal(r.errors[0].reason,'CHECKSUM_MISMATCH');
});

test('CR-06: artifact bytes altered rejected', () => {
  const secret=Buffer.alloc(32,5); const {b,c,d}=mkBoard();
  const original=Buffer.from('original');
  fs.writeFileSync(path.join(d,'a.bin'),Buffer.from('tampered'));
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'a.bin',sha256:sha256(original)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w',stagingDir:d});
  assert.equal(r.ok,false); assert.equal(r.errors[0].reason,'CHECKSUM_MISMATCH');
});

test('CR-06: missing artifact file rejected', () => {
  const secret=Buffer.alloc(32,6); const {b,c,d}=mkBoard();
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'missing.bin',sha256:'a'.repeat(64)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w',stagingDir:d});
  assert.equal(r.ok,false); assert.equal(r.errors[0].reason,'ARTIFACT_MISSING');
});

test('CR-06: conflicting duplicate filename rejected', () => {
  const secret=Buffer.alloc(32,7); const {b,c,d}=mkBoard();
  fs.writeFileSync(path.join(d,'a.bin'),Buffer.from('a'));
  fs.writeFileSync(path.join(d,'b.bin'),Buffer.from('b'));
  // same basename via different objects - use name field
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'out.bin',bytes_b64:Buffer.from('a').toString('base64'),sha256:sha256(Buffer.from('a'))},{name:'out.bin',bytes_b64:Buffer.from('b').toString('base64'),sha256:sha256(Buffer.from('b'))}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w'});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.reason==='CONFLICTING_DUPLICATE_ARTIFACT'));
});

test('CR-06: valid HMAC but invalid checksum rejected', () => {
  const secret=Buffer.alloc(32,8); const {b,c,d}=mkBoard();
  fs.writeFileSync(path.join(d,'a.bin'),Buffer.from('data'));
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'a.bin',sha256:'b'.repeat(64)}]},secret});
  const v=applyVerifiedReport(b,rep,{secret,actor:'w',stagingDir:d});
  assert.equal(v.ok,false); assert.equal(v.reason,'ARTIFACT_CHECKSUM_INVALID');
});

test('CR-06: invalid HMAC but valid checksum rejected (HMAC independent)', () => {
  const secret=Buffer.alloc(32,9); const {b,c}=mkBoard();
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  rep.mac='0'.repeat(64);
  const r=applyVerifiedReport(b,rep,{secret,actor:'w'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'VERIFY_FAILED'); // HMAC fails before trust
});

test('CR-06: stale fencing token with valid artifact rejected', () => {
  const secret=Buffer.alloc(32,10); const {b,c}=mkBoard();
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken-1,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'FENCING_MISMATCH');
});

test('CR-06: missing artifact during transfer (path declared, no staging file) rejected', () => {
  const secret=Buffer.alloc(32,11); const {b,c,d}=mkBoard();
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'not-transferred.bin',sha256:'c'.repeat(64)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w',stagingDir:d});
  assert.equal(r.ok,false); assert.equal(r.errors[0].reason,'ARTIFACT_MISSING');
});

test('CR-06: duplicate transfer same identity is idempotent-ok at checksum layer', () => {
  const bytes=Buffer.from('same');
  const item={name:'same.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)};
  const r=verifyArtifactChecksums([item,item]);
  assert.equal(r.ok,true);
});

test('CR-06: valid artifact with bytes_b64 accepted', () => {
  const secret=Buffer.alloc(32,12); const {b,c}=mkBoard();
  const bytes=Buffer.from('valid-artifact');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w'});
  assert.equal(r.ok,true);
  assert.equal(r.task.state,'DONE_VERIFIED');
});
