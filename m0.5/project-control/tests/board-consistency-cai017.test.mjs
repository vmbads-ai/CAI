import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mk(tasks){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'bc17-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2)); const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p}; }
const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};

test('CAI-017: claim->heartbeat->complete happy path consistent', () => {
  const {b}=mk([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx});
  assert.equal(c.ok,true);
  const hb=b.heartbeat('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken});
  assert.equal(hb.ok,true);
  const done=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e']});
  assert.equal(done.ok,true);
  assert.ok(['DONE','DONE_VERIFIED'].includes(b.load().tasks[0].state));
});

test('CAI-017: invalid transition/release/complete mismatch fail-closed', () => {
  const {b}=mk([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx});
  const bad=b.complete('T1',{owner:'w1',leaseId:'bad',fencingToken:c.lease.fencingToken,evidence:['e']});
  assert.equal(bad.ok,false);
  assert.equal(b.load().tasks[0].state,'CLAIMED');
});
