import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function sha256(buf){ return crypto.createHash('sha256').update(buf).digest('hex'); }
function mkBoard(taskId='T1', state='READY'){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0rv-'));
  const ledger=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(ledger,JSON.stringify(mkLedger([{task_id:taskId,title:'t',priority:'P0',dependencies:[],state,acceptance_criteria:'a',task_class:'LIGHT'}]),null,2));
  const b=new TaskBoard(ledger); b.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  return {d,ledger,b,ctx};
}
function claim(b, taskId='T1', owner='w1', ctx){ return b.claim(taskId,{owner,machine:'MACBOX',leaseMs:60000,ctx}); }

test('CAI-015: invalid task_id (unknown task) rejected fail-closed', () => {
  const secret=Buffer.alloc(32,1); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T-NOPE',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  const task=b.load().tasks.find(t=>t.task_id==='T1');
  assert.equal(task.state,'CLAIMED');
});

test('CAI-015: worker/owner mismatch rejected fail-closed', () => {
  const secret=Buffer.alloc(32,2); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','ownerA',ctx);
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'ownerB',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'ownerB'});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-015: fencing token mismatch rejected fail-closed', () => {
  const secret=Buffer.alloc(32,3); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken+999,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-015: stale leaseId rejected fail-closed', () => {
  const secret=Buffer.alloc(32,4); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:'stale-lease',fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-015: corrupted/incomplete result (checksum mismatch) rejected', () => {
  const secret=Buffer.alloc(32,5); const {b,ctx,d}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  fs.writeFileSync(path.join(d,'out.bin'),Buffer.from('tampered'));
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{path:'out.bin',sha256:sha256(Buffer.from('original'))}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1',stagingDir:d});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-015: UNKNOWN status does not complete task (fail-closed)', () => {
  const secret=Buffer.alloc(32,6); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'UNKNOWN',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,reason:'worker_lost'},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  // recordEvent may return ok true, but task must not become DONE_VERIFIED/DONE
  const task=b.load().tasks[0];
  assert.notEqual(task.state,'DONE');
  assert.notEqual(task.state,'DONE_VERIFIED');
  assert.notEqual(task.state,'VERIFIED');
});

test('CAI-015: duplicate DONE report after completion is rejected/fail-closed', () => {
  const secret=Buffer.alloc(32,7); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r1=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r1.ok,true);
  const r2=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r2.ok,false);
  assert.ok(['DONE','DONE_VERIFIED'].includes(b.load().tasks[0].state));
});


test('CAI-044: bad HMAC report rejected (fail-closed)', () => {
  const secret=Buffer.alloc(32,8); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  rep.mac='0'.repeat(64);
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});

test('CAI-044: DONE missing leaseId/fencingToken rejected (fail-closed)', () => {
  const secret=Buffer.alloc(32,9); const {b,ctx}=mkBoard('T1');
  claim(b,'T1','w1',ctx);
  const bytes=Buffer.from('ok');
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',evidence:[{name:'ok.bin',bytes_b64:bytes.toString('base64'),sha256:sha256(bytes)}]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  const st=b.load().tasks[0].state;
  assert.notEqual(st,'DONE');
  assert.notEqual(st,'DONE_VERIFIED');
});

test('CAI-044: UNKNOWN with fencing mismatch must not complete task', () => {
  const secret=Buffer.alloc(32,10); const {b,ctx}=mkBoard('T1');
  const c=claim(b,'T1','w1',ctx);
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'UNKNOWN',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken+999,reason:'lost'},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  const st=b.load().tasks[0].state;
  assert.notEqual(st,'DONE');
  assert.notEqual(st,'DONE_VERIFIED');
  // if accepted as event, it's still not completion; either ok false or non-complete state is acceptable
  assert.ok(r.ok===false || !['DONE','DONE_VERIFIED'].includes(st));
});
