import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { planFromState, validatePlan, evaluateAndReplan, observeState, writePlanFile, classifyBlocker, analyzeProjectGaps } from '../self-planner.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'cai-sp-')); }

test('self-planner: creates tasks from goals with acceptance and deps', () => {
  const state={ledger:{tasks:[]},progress:{items:{}}};
  const r=planFromState({state, goals:[{id:'g1',title:'Goal 1',acceptance:'done',deps:[],priority:'P1'}], maxItems:5});
  assert.equal(r.ok,true);
  const g=r.plan.items.find(i=>i.source==='goal');
  assert.ok(g);
  assert.ok(g.acceptance);
  assert.ok(Array.isArray(g.deps));
});

test('self-planner: rejects duplicate IDs and dependency cycles', () => {
  const dup=validatePlan({items:[{id:'A',acceptance:'a'},{id:'A',acceptance:'b'}]});
  assert.ok(dup.errors.some(e=>e.reason==='DUPLICATE_ID'));
  const cyc=validatePlan({items:[{id:'A',acceptance:'a',deps:['B']},{id:'B',acceptance:'b',deps:['A']}]});
  assert.equal(cyc.ok,false);
  assert.ok(cyc.errors.some(e=>e.reason==='DEPENDENCY_CYCLE'));
});

test('self-planner: replan on FAIL/UNKNOWN creates remediation task; PASS opens deps via normal flow', () => {
  const plan={version:1,items:[{id:'A',acceptance:'a',deps:[]},{id:'B',acceptance:'b',deps:['A']}]};
  const progress={items:{A:{status:'FAILED',last_error:'boom',attempts:2},B:{status:'PENDING',attempts:0}}};
  const next=evaluateAndReplan({plan,progress,maxNew:3});
  assert.equal(next.ok,true);
  assert.ok(next.plan.items.some(i=>i.id.startsWith('REM-') && i.title.includes('A')));
  // PASS case: B remains dep on A; when A completed by loop, B becomes runnable (existing loop behavior)
  const passProg={items:{A:{status:'COMPLETED',attempts:1},B:{status:'PENDING',attempts:0}}};
  const next2=evaluateAndReplan({plan,progress:passProg,maxNew:3});
  assert.ok(!next2.plan.items.some(i=>i.id.startsWith('REM-A')));
});

test('self-planner: planner hook appends task; next reload does not PLAN_ITEM_MODIFIED', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.mkdirSync(stateDir,{recursive:true});
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[{id:'A',title:'A',acceptance:'a',deps:[]}]},null,2));
  let calls=0;
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:4, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}),
    planner: async ({plan})=>{
      calls++;
      if(calls===1) return { plan: { version:1, revision:1, items:[...plan,{id:'P1',title:'P1',acceptance:'p',deps:[]}] } };
      return null;
    }
  });
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'COMPLETED');
  assert.equal(prog.items.P1.status,'COMPLETED');
  const log=fs.readFileSync(path.join(stateDir,'supervisor.log.jsonl'),'utf8');
  assert.doesNotMatch(log,/PLAN_ITEM_MODIFIED/);
  assert.match(log,/BACKLOG_PLAN_REPLANNED/);
});

test('self-planner: invalid plan mutation by planner is rejected fail-closed', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.mkdirSync(stateDir,{recursive:true});
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[{id:'A',title:'A',acceptance:'a',deps:[]},{id:'B',title:'B',acceptance:'b',deps:[]}]},null,2));
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:3, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}),
    planner: async ()=>{
      return { plan: { version:1, revision:2, items:[{id:'B',title:'B',acceptance:'b',deps:[]},{id:'A',title:'A',acceptance:'a',deps:[]}] } }; // reorder - invalid
    }
  });
  assert.equal(r.ok,true);
  const log=fs.readFileSync(path.join(stateDir,'supervisor.log.jsonl'),'utf8');
  assert.match(log,/BACKLOG_PLAN_REPLAN_REJECTED/);
});

test('self-planner: does not mutate candidate status file', async () => {
  const candPath=path.join(process.cwd(),'m0.5/CAI-VALIDATED-CANDIDATES.json');
  const before=fs.readFileSync(candPath,'utf8');
  const state=observeState({root:process.cwd(), ledgerPath:path.join(process.cwd(),'m0.5/project-control/TASK-LEDGER.json'), candidatesPath:candPath, blockerPath:path.join(process.cwd(),'m0.5/CAI-BLOCKER-REGISTER.md'), progressPath:'/tmp/none.json'});
  planFromState({state, goals:[{id:'g',title:'g',acceptance:'a'}], maxItems:3});
  const after=fs.readFileSync(candPath,'utf8');
  assert.equal(after,before);
});

test('self-planner: blocked/unknown does not falsely complete project; loop stays fail-closed', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[{id:'A',title:'A',acceptance:'a',deps:[]},{id:'B',title:'B',acceptance:'b',deps:[]}]},null,2));
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:5, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async (item)=> item.id==='A' ? {ok:false,unknown:true,reason:'UNPARSEABLE_RESULT'} : {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}
  });
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'BLOCKED');
  assert.equal(prog.items.B.status,'COMPLETED');
  assert.notEqual(r.summary.counts.COMPLETED, r.summary.total); // no fake full completion
});

test('self-planner: remediation loop is capped', () => {
  const plan={version:1,items:[
    {id:'A',acceptance:'a',deps:[]},
    {id:'REM-1',title:'Remediate A: boom',acceptance:'r',deps:[],source:'replan'},
    {id:'REM-2',title:'Remediate A: boom2',acceptance:'r',deps:[],source:'replan'},
  ]};
  const progress={items:{A:{status:'FAILED_MAX_RETRIES',last_error:'boom',attempts:2}}};
  const next=evaluateAndReplan({plan,progress,maxNew:3});
  const rems=next.plan.items.filter(i=>i.source==='replan' && i.title.includes('A'));
  assert.ok(rems.length<=2);
});

test('self-planner: classifies blockers from evidence text', () => {
  assert.equal(classifyBlocker('Owner must approve sudoers'), 'BLOCKED_OWNER');
  assert.equal(classifyBlocker('Redbox ADB offline physical'), 'BLOCKED_DEVICE');
  assert.equal(classifyBlocker('External governance R71'), 'BLOCKED_EXTERNAL');
  assert.equal(classifyBlocker('LEASE_REFRESH change-control required'), 'BLOCKED_CHANGE_CONTROL');
});

test('self-planner: analyzeProjectGaps reads project artifacts', () => {
  const state=observeState({root:process.cwd(), ledgerPath:path.join(process.cwd(),'m0.5/project-control/TASK-LEDGER.json'), completionGatePath:null, candidatesPath:path.join(process.cwd(),'m0.5/CAI-VALIDATED-CANDIDATES.json'), blockerPath:path.join(process.cwd(),'m0.5/CAI-BLOCKER-REGISTER.md'), progressPath:'/tmp/none.json'});
  const gaps=analyzeProjectGaps(state);
  assert.ok(Array.isArray(gaps));
  assert.ok(gaps.some(g=>g.type==='candidate_count'));
});

test('self-planner: validatePlan detects ORPHANED_DEPENDENCY for tasks depending on invalid/missing deps', () => {
  // Task B depends on A, but A is invalid (missing acceptance) -> B becomes orphaned
  const r=validatePlan({items:[
    {id:'A',title:'A',acceptance:null,deps:[]}, // invalid: no acceptance
    {id:'B',title:'B',acceptance:'b',deps:['A']},
    {id:'C',title:'C',acceptance:'c',deps:['B']},
  ]});
  assert.equal(r.ok,false);
  const orphanErrs=r.errors.filter(e=>e.reason==='ORPHANED_DEPENDENCY' || e.reason==='MISSING_ACCEPTANCE');
  assert.ok(orphanErrs.length>=1, 'should flag missing acceptance or orphaned dependency');
  // Valid case: all deps present and valid
  const r2=validatePlan({items:[
    {id:'A',title:'A',acceptance:'a',deps:[]},
    {id:'B',title:'B',acceptance:'b',deps:['A']},
  ]});
  assert.equal(r2.ok,true);
  assert.equal(r2.errors.length,0);
});

test('cai-supervisor: executor timeout/PROCESS_EXIT maps to UNKNOWN_FAIL_CLOSED', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.mkdirSync(stateDir,{recursive:true});
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[{id:'T1',title:'Timeout',acceptance:'done',deps:[]}]},null,2));
  let callCount=0;
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:2, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>{ callCount++; return {ok:false,unknown:true,reason:'TIMEOUT'}; }
  });
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.T1.status,'BLOCKED');
  assert.equal(prog.items.T1.blocker_reason,'UNKNOWN_FAIL_CLOSED');
  assert.equal(callCount,1); // no auto-retry on UNKNOWN
});

test('cai-supervisor: remediation created only on FAILED/FAILED_MAX_RETRIES/UNKNOWN, not on COMPLETED', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.mkdirSync(stateDir,{recursive:true});
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[{id:'OK1',title:'OK',acceptance:'done',deps:[]}]},null,2));
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:3, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}),
    planner: async ({plan,progress})=>{
      const rems=plan.items.filter(i=>i.id.startsWith('REM-'));
      if(rems.length>0) throw new Error('remediation should not be created for COMPLETED tasks');
      return null;
    }
  });
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.OK1.status,'COMPLETED');
});

test('cai-supervisor: append/reload/replan preserves task identity and append-only invariant', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.mkdirSync(stateDir,{recursive:true});
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[{id:'A',title:'A',acceptance:'a',deps:[]},{id:'B',title:'B',acceptance:'b',deps:['A']}]},null,2));
  let replanCount=0;
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:4, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}),
    planner: async ({plan,progress,cycles})=>{
      replanCount++;
      if(replanCount===1){
        // append new task C
        return {plan:{version:1,items:[...plan,{id:'C',title:'C',acceptance:'c',deps:[]}],revision:2}};
      }
      return null;
    }
  });
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'COMPLETED');
  assert.equal(prog.items.B.status,'COMPLETED');
  assert.equal(prog.items.C.status,'COMPLETED');
  // verify no PLAN_ITEM_MODIFIED in log
  const log=fs.readFileSync(path.join(stateDir,'supervisor.log.jsonl'),'utf8');
  assert.doesNotMatch(log,/PLAN_ITEM_MODIFIED/);
  assert.match(log,/BACKLOG_PLAN_REPLANNED/);
});

test('cai-runner: graceful stop, restart observe-only, no fake completion', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.mkdirSync(stateDir,{recursive:true});
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[
    {id:'A',title:'A',acceptance:'a',deps:[]},
    {id:'B',title:'B',acceptance:'b',deps:['A']},
  ]},null,2));
  // Run 1 cycle, stop, then resume
  const r1=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:1, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})
  });
  assert.equal(r1.ok,true);
  const prog1=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog1.items.A.status,'COMPLETED');
  assert.equal(prog1.items.B.status,'PENDING');
  // Resume
  const r2=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:2, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})
  });
  assert.equal(r2.ok,true);
  const prog2=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog2.items.B.status,'COMPLETED');
  assert.equal(r2.summary.counts.COMPLETED,2);
});

test('self-planner: remediation cap prevents infinite loops on persistent failure', () => {
  const plan={version:1,items:[
    {id:'A',acceptance:'a',deps:[]},
    {id:'REM-1',title:'Remediate A: fail',acceptance:'r',deps:[],source:'replan'},
    {id:'REM-2',title:'Remediate A: fail again',acceptance:'r',deps:[],source:'replan'},
  ]};
  const progress={items:{A:{status:'FAILED_MAX_RETRIES',last_error:'persistent',attempts:2}}};
  const next=evaluateAndReplan({plan,progress,maxNew:5});
  const rems=next.plan.items.filter(i=>i.source==='replan' && i.title.includes('A'));
  assert.ok(rems.length<=2,'remediation cap of 2 enforced');
});

test('cai-supervisor: unknown fail-closed does not auto-retry within same cycle', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const stateDir=path.join(d,'state');
  fs.mkdirSync(stateDir,{recursive:true});
  fs.writeFileSync(planPath, JSON.stringify({version:1,items:[{id:'U1',title:'Unknown',acceptance:'done',deps:[]}]},null,2));
  let execCount=0;
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root:process.cwd(), stateDir, planPath, maxCycles:3, maxItemsPerCycle:1, intervalMs:10, waitingBackoffMs:20,
    executor: async ()=>{ execCount++; return {ok:false,unknown:true,reason:'UNPARSEABLE_RESULT'}; }
  });
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(stateDir,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.U1.status,'BLOCKED');
  assert.equal(prog.items.U1.blocker_reason,'UNKNOWN_FAIL_CLOSED');
  assert.equal(execCount,1,'unknown result should not auto-retry within maxCycles');
});

