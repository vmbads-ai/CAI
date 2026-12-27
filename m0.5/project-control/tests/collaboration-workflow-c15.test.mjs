import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCollaborationMessage, verifyCollaborationMessage, verifyAndRecordCollaboration } from '../collaboration-workflow.mjs';
import { TaskBoard } from '../task-board.mjs';

function memStore() {
  const seen=new Set();
  return {
    checkAndAdd(n){ if(seen.has(n)) return {ok:false,reason:'REPLAY_DETECTED'}; seen.add(n); return {ok:true}; },
    has(n){ return seen.has(n); },
    add(n){ seen.add(n); },
  };
}

test('collaboration: verified research message accepted', () => {
  const secret=Buffer.alloc(32,9);
  const msg=createCollaborationMessage({from:'redbox',to:'macbox',taskId:'T1',kind:'RESEARCH',payload:{summary:'ok'},secret});
  const v=verifyCollaborationMessage(msg,secret,{expectedTo:'macbox',replayStore:memStore()});
  assert.equal(v.ok,true);
  assert.equal(v.kind,'RESEARCH');
});

test('collaboration: bad MAC rejected', () => {
  const secret=Buffer.alloc(32,9);
  const msg=createCollaborationMessage({from:'redbox',to:'tvbox',taskId:'T1',kind:'CRITIQUE',payload:{},secret});
  msg.mac='0'.repeat(64);
  const v=verifyCollaborationMessage(msg,secret,{replayStore:memStore()});
  assert.equal(v.ok,false);
});

test('collaboration: wrong recipient rejected', () => {
  const secret=Buffer.alloc(32,9);
  const msg=createCollaborationMessage({from:'redbox',to:'tvbox',taskId:'T1',kind:'QUESTION',payload:{},secret});
  const v=verifyCollaborationMessage(msg,secret,{expectedTo:'macbox',replayStore:memStore()});
  assert.equal(v.ok,false);
  assert.equal(v.reason,'TO_MISMATCH');
});

test('collaboration: Redbox research -> MacBox verifies -> TVBox critique -> MacBox verifies/synthesizes', () => {
  const secret=Buffer.alloc(32,9);
  const research=createCollaborationMessage({from:'redbox',to:'macbox',taskId:'T1',kind:'RESEARCH',payload:{finding:'A'},secret});
  const vr=verifyCollaborationMessage(research,secret,{expectedTo:'macbox',replayStore:memStore()});
  assert.equal(vr.ok,true);
  const critique=createCollaborationMessage({from:'tvbox',to:'macbox',taskId:'T1',kind:'CRITIQUE',payload:{agrees:false,reason:'B'},secret});
  const vc=verifyCollaborationMessage(critique,secret,{expectedTo:'macbox',replayStore:memStore()});
  assert.equal(vc.ok,true);
  // MacBox synthesizes only after verification
  const synthesis={taskId:'T1',inputs:[vr,vc].map(x=>({from:x.from,kind:x.kind,verified:true})),decision:'NEEDS_REVISION'};
  assert.equal(synthesis.inputs.length,2);
  assert.ok(synthesis.inputs.every(i=>i.verified));
});

test('collaboration: unverified peer result must not be trusted', () => {
  const secret=Buffer.alloc(32,9);
  const badSecret=Buffer.alloc(32,1);
  const msg=createCollaborationMessage({from:'redbox',to:'macbox',taskId:'T1',kind:'RESEARCH',payload:{},secret:badSecret});
  const v=verifyCollaborationMessage(msg,secret,{expectedTo:'macbox',replayStore:memStore()});
  assert.equal(v.ok,false);
});

function mkBoard(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'c17collab-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2));
  const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p};
}

test('WP02: verified collaboration recorded to TaskBoard', () => {
  const {b}=mkBoard([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const secret=Buffer.alloc(32,9);
  const msg=createCollaborationMessage({from:'redbox',to:'macbox',taskId:'T1',kind:'RESEARCH',payload:{finding:'x'},secret});
  const r=verifyAndRecordCollaboration(b,{taskId:'T1',env:msg,secret,expectedTo:'macbox',actor:'macbox',replayStore:memStore()});
  assert.equal(r.ok,true);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.ok((t.history||[]).some(h=>h.event==='COLLABORATION' && h.details?.kind==='RESEARCH'));
});

test('WP02: bad MAC / wrong recipient / duplicate rejected', () => {
  const {b}=mkBoard([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const secret=Buffer.alloc(32,9);
  const msg=createCollaborationMessage({from:'redbox',to:'macbox',taskId:'T1',kind:'CRITIQUE',payload:{},secret});
  const bad={...msg,mac:'0'.repeat(64)};
  assert.equal(verifyAndRecordCollaboration(b,{taskId:'T1',env:bad,secret,expectedTo:'macbox',replayStore:memStore()}).ok,false);
  const msg2=createCollaborationMessage({from:'redbox',to:'tvbox',taskId:'T1',kind:'QUESTION',payload:{},secret});
  assert.equal(verifyAndRecordCollaboration(b,{taskId:'T1',env:msg2,secret,expectedTo:'macbox',replayStore:memStore()}).ok,false);
  // record once, then duplicate
  const msg3=createCollaborationMessage({from:'redbox',to:'macbox',taskId:'T1',kind:'ANSWER',payload:{a:1},secret});
  const ok=verifyAndRecordCollaboration(b,{taskId:'T1',env:msg3,secret,expectedTo:'macbox',replayStore:memStore()});
  assert.equal(ok.ok,true);
  const dup=verifyAndRecordCollaboration(b,{taskId:'T1',env:msg3,secret,expectedTo:'macbox',replayStore:memStore()});
  assert.equal(dup.ok,false);
  assert.equal(dup.reason,'DUPLICATE_COLLABORATION');
});
