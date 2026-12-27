import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard, normalizeBoardState } from '../task-board.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
function v1(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }

test('J01: legacy DONE/COMPLETE/COMPLETED never map directly to DONE_VERIFIED', () => {
  assert.equal(normalizeBoardState('DONE'),'VERIFIED');
  assert.equal(normalizeBoardState('COMPLETE'),'VERIFIED');
  assert.equal(normalizeBoardState('COMPLETED'),'VERIFIED');
  assert.notEqual(normalizeBoardState('DONE'),'DONE_VERIFIED');
});

test('J01: migration blocks elevation to DONE_VERIFIED without evidence', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'j01cp-')); const p=path.join(d,'L.json');
  fs.writeFileSync(p,JSON.stringify(v1([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'DONE',acceptance_criteria:'a'}]),null,2));
  const b=new TaskBoard(p); b.migrateIfNeeded();
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE_VERIFIED');
});

test('J01: applyVerifiedReport DONE without evidence cannot become DONE_VERIFIED', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'j01cp2-')); const p=path.join(d,'L.json');
  const now=new Date().toISOString();
  fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16},evidence:[],outputs:[],tests:[],history:[]}]},null,2));
  const b=new TaskBoard(p); const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const secret=Buffer.alloc(32,7);
  const rep=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[]},secret});
  const r=applyVerifiedReport(b,rep,{secret,actor:'w1'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'INVALID_RESULT_SHAPE');
  assert.notEqual(b.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});
