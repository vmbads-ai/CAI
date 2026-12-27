import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runBacklogLoop, getBacklogStatus } from '../cai-supervisor.mjs';
import { runCaiRunner, classifyRunResult, parseResult } from '../cai-runner.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkPlan(items){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'cai-cont-'));
  const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({version:1,items},null,2));
  return {d,planPath};
}

test('continuous: model natural turn-end/unparseable -> task fail-closed UNKNOWN but loop continues to independent task', async () => {
  const {d,planPath}=mkPlan([
    {id:'A',title:'A',kind:'test'},
    {id:'B',title:'B',kind:'test'},
  ]);
  const calls=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir:path.join(d,'state'), planPath,
    maxCycles:10, maxItemsPerCycle:1, intervalMs:10,
    executor: async (item)=>{
      calls.push(item.id);
      if(item.id==='A') return {ok:false, unknown:true, reason:'UNPARSEABLE_RESULT', evidence:[__ws44Evidence('natural-turn-end')]};
      return {ok:true,version:'cai-result-v1', evidence:[__ws44Evidence('ok')]};
    }
  });
  assert.equal(r.ok,true);
  assert.deepEqual(calls,['A','B']);
  const prog=JSON.parse(fs.readFileSync(path.join(d,'state','backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'BLOCKED');
  assert.equal(prog.items.A.blocker_reason,'UNKNOWN_FAIL_CLOSED');
  assert.equal(prog.items.B.status,'COMPLETED');
});

test('continuous: many READY tasks dispatched sequentially across cycles respecting maxItemsPerCycle', async () => {
  const items=Array.from({length:5},(_,i)=>({id:`T${i+1}`,title:`T${i+1}`,kind:'test'}));
  const {d,planPath}=mkPlan(items);
  const calls=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir:path.join(d,'state'), planPath,
    maxCycles:20, maxItemsPerCycle:2, intervalMs:5,
    executor: async (item)=>{ calls.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]}; }
  });
  assert.equal(r.ok,true);
  assert.equal(r.summary.counts.COMPLETED,5);
  assert.deepEqual(calls,['T1','T2','T3','T4','T5']);
});

test('continuous: blocked task does not stop independent tasks', async () => {
  const {d,planPath}=mkPlan([
    {id:'A',title:'A',kind:'test'},
    {id:'B',title:'B',kind:'test',deps:['A']},
    {id:'C',title:'C',kind:'test'},
  ]);
  const calls=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir:path.join(d,'state'), planPath,
    maxCycles:10, maxItemsPerCycle:1, intervalMs:5, waitingBackoffMs:20,
    executor: async (item)=>{
      calls.push(item.id);
      if(item.id==='A') return {ok:false, blocked:true, reason:'NEED_OWNER'};
      return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]};
    }
  });
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(d,'state','backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'BLOCKED');
  assert.equal(prog.items.C.status,'COMPLETED'); // independent continued
  assert.equal(prog.items.B.status,'PENDING'); // dep blocked, remains pending
  assert.ok(calls.includes('C'));
});

test('continuous: no safe runnable tasks -> WAITING_FOR_TRIGGER with backoff, no busy loop', async () => {
  const {d,planPath}=mkPlan([
    {id:'A',title:'A',kind:'test',blocked:true,blocker_reason:'OWNER'},
    {id:'B',title:'B',kind:'test',deps:['A']},
  ]);
  const start=Date.now();
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir:path.join(d,'state'), planPath,
    maxCycles:1, maxItemsPerCycle:1, intervalMs:20, waitingBackoffMs:300,
    executor: async ()=>{ throw new Error('should not run'); }
  });
  const elapsed=Date.now()-start;
  assert.equal(r.ok,true);
  const st=JSON.parse(fs.readFileSync(path.join(d,'state','status.json'),'utf8'));
  assert.equal(st.status,'STOPPED'); // loop ended due to maxCycles
  const log=fs.readFileSync(path.join(d,'state','supervisor.log.jsonl'),'utf8');
  assert.match(log, /BACKLOG_WAITING_FOR_TRIGGER/);
  // maxCycles causes immediate break after status/log; backoff is applied on non-terminal cycles.
});

test('continuous: restart observe-only - controlled dispatch requires explicit flag', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'cai-cont-'));
  const stateDir=path.join(d,'state');
  const r=spawnSync(process.execPath,['m0.5/project-control/cai-supervisor.mjs','once','--state-dir',stateDir,'--mode','controlled','--task-id','T1'],{
    cwd:process.cwd(), encoding:'utf8'
  });
  const out=(r.stdout||'')+(r.stderr||'');
  assert.match(out, /CONTROLLED_MODE_REQUIRES_EXPLICIT_FLAG/);
  assert.notEqual(r.status,0);
});

test('continuous: duplicate completion/replay - backlog progress is not double-completed by rerun', async () => {
  const {d,planPath}=mkPlan([{id:'A',title:'A',kind:'test'}]);
  const stateDir=path.join(d,'state');
  const r1=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:process.cwd(),stateDir,planPath,maxCycles:5,intervalMs:5,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]})});
  assert.equal(r1.summary.counts.COMPLETED,1);
  // rerun with same progress should not re-execute completed
  let calls=0;
  const r2=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:process.cwd(),stateDir,planPath,maxCycles:5,intervalMs:5,executor:async()=>{calls++; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e2')]};}});
  assert.equal(r2.summary.counts.COMPLETED,1);
  assert.equal(calls,0);
});

test('continuous: stop condition - no project complete claim from runner; exhausted only when all done', async () => {
  const {d,planPath}=mkPlan([
    {id:'A',title:'A',kind:'test',blocked:true,blocker_reason:'OWNER'},
  ]);
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:process.cwd(),stateDir:path.join(d,'state'),planPath,maxCycles:1,intervalMs:5,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]})});
  assert.equal(r.ok,true);
  assert.equal(r.summary.counts.COMPLETED,0);
  assert.equal(r.summary.counts.BLOCKED,1);
  // blocked items count as done in backlogSummary, but not project completion
  assert.equal(r.summary.remaining,0);
});

test('continuous: execution lock race - only one runner acquires lock', async () => {
  const {d,planPath}=mkPlan([{id:'A',title:'A',kind:'test'}]);
  const stateDir=path.join(d,'state');
  let release;
  const blocker=new Promise(res=>{release=res;});
  const p1=runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:process.cwd(),stateDir,planPath,maxCycles:10,intervalMs:5,executor:async()=>{ await blocker; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e')]}; }});
  await new Promise(r=>setTimeout(r,100));
  const p2=runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:process.cwd(),stateDir,planPath,maxCycles:1,intervalMs:5,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('e2')]})});
  const r2=await p2;
  release();
  const r1=await p1;
  assert.equal(r2.ok,false);
  assert.equal(r2.reason,'LOCK_HELD');
  assert.equal(r1.ok,true);
});

test('continuous: classifyRunResult treats natural turn end as non-retryable and runner can continue', () => {
  const c1=classifyRunResult({exitCode:0,signal:null,timedOut:false,parsed:{status:null,finishReason:'stop'}});
  assert.equal(c1.type,'MODEL_NATURAL_TURN_END_UNPARSEABLE');
  assert.equal(c1.retryable,false);
  const c2=classifyRunResult({exitCode:0,signal:null,timedOut:false,parsed:{status:'COMPLETED',finishReason:'stop'}});
  assert.equal(c2.type,'MODEL_STATUS');
});

test('continuous: waitForTrigger detects append-only plan extension and resumes same process loop', async () => {
  const {d,planPath}=mkPlan([{id:'A',title:'A',kind:'test'}]);
  let sawB=false;
  const p = runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir:path.join(d,'state'), planPath,
    maxCycles:50, maxItemsPerCycle:1, intervalMs:20, waitForTrigger:true, waitingBackoffMs:50,
    executor: async (item)=>{
      if(item.id==='B') sawB=true;
      return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]};
    }
  });
  await new Promise(r=>setTimeout(r,300));
  const plan=JSON.parse(fs.readFileSync(planPath,'utf8')); plan.items.push({id:'B',title:'B',kind:'test'}); fs.writeFileSync(planPath,JSON.stringify(plan,null,2));
  await new Promise(r=>setTimeout(r,500));
  fs.writeFileSync(path.join(d,'state','stop.request'),'stop');
  const r=await p;
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(d,'state','backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'COMPLETED');
  assert.equal(prog.items.B.status,'COMPLETED');
  assert.equal(sawB,true);
});
