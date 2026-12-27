import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { signBoardMessage, verifyBoardMessage, applyVerifiedHeartbeat } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function mkFile(l){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0aa-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p,JSON.stringify(l,null,2)); return p; }

test('artifact accounting: produced/published/transferred/verified/applied/rejected sets by seq', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const c=b.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:300000});
  const secret=Buffer.alloc(32,7);
  const produced=[];
  for(let seq=0;seq<6;seq++){
    const env=signBoardMessage({type:'HEARTBEAT',taskId:'T1',payload:{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,seq,status:'RUNNING'},secret});
    produced.push({seq,file:`T1.${seq}.heartbeat.json`,env});
  }
  // simulate publish+transfer: all 6 present
  const transferred=produced.map(p=>p.file);
  const verified=[]; const applied=[]; const rejected=[];
  for(const item of produced){
    const v=verifyBoardMessage(item.env,secret);
    if(!v.ok){ rejected.push({seq:item.seq,reason:v.reason}); continue; }
    verified.push(item.seq);
    const r=applyVerifiedHeartbeat(b,item.env,{secret,actor:'w1'});
    if(r.ok) applied.push(item.seq); else rejected.push({seq:item.seq,reason:r.reason});
  }
  assert.deepEqual(produced.map(x=>x.seq),[0,1,2,3,4,5]);
  assert.deepEqual(transferred.length,6);
  assert.deepEqual(verified,[0,1,2,3,4,5]);
  assert.deepEqual(applied,[0,1,2,3,4,5]);
  assert.deepEqual(rejected,[]);
});

test('artifact accounting: duplicate and stale seq rejected, sets reconciled', () => {
  const p=mkFile(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const c=b.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:300000});
  const secret=Buffer.alloc(32,7);
  const mk=seq=>signBoardMessage({type:'HEARTBEAT',taskId:'T1',payload:{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,seq,status:'RUNNING'},secret});
  const r0=applyVerifiedHeartbeat(b,mk(0),{secret,actor:'w1'});
  const r1=applyVerifiedHeartbeat(b,mk(1),{secret,actor:'w1'});
  const dup=applyVerifiedHeartbeat(b,mk(1),{secret,actor:'w1'});
  const stale=applyVerifiedHeartbeat(b,mk(0),{secret,actor:'w1'});
  assert.equal(r0.ok,true);
  assert.equal(r1.ok,true);
  assert.equal(dup.ok,true); assert.equal(dup.duplicate,true);
  assert.equal(stale.ok,false);
});
