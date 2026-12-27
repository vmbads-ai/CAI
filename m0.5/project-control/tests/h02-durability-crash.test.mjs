import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { runBacklogLoop, getBacklogStatus } from '../cai-supervisor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SUP=path.join(ROOT,'m0.5/project-control/cai-supervisor.mjs');
function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'h02-')); }
function plan(dir,items){ const p=path.join(dir,'plan.json'); fs.writeFileSync(p,JSON.stringify({items},null,2)); return p; }
function progPath(state){ return path.join(state,'backlog-progress.json'); }
function readProg(state){ return JSON.parse(fs.readFileSync(progPath(state),'utf8')); }

// H02-1: a leftover .tmp file from an interrupted write is ignored; the last good
// checkpoint stays authoritative and completed items are not re-run.
test('H02: interrupted write leaves .tmp only; good checkpoint wins, no re-run', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[{id:'A',deps:[]},{id:'B',deps:['A']}]);
  const r1=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async(it)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(`ran:${it.id}`)]})});
  assert.equal(r1.ok,true);
  assert.equal(readProg(state).items.A.status,'COMPLETED');
  // simulate a crash that left garbage in the temp file only
  fs.writeFileSync(progPath(state)+'.tmp.999.123','{"items":{"A":{"status":"COMPLETED"');
  const seen=[];
  const r2=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor:async(it)=>{seen.push(it.id);return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(`ran:${it.id}`)]};}});
  assert.equal(r2.ok,true);
  assert.deepEqual(seen,['B'],'A must not be re-run; tmp file must not be read');
  assert.equal(readProg(state).items.A.status,'COMPLETED');
  assert.equal(readProg(state).items.B.status,'COMPLETED');
});

// H02-2: crash between temp write and rename means the checkpoint does not exist.
// The item must be executed for real, never assumed COMPLETED from the temp file.
test('H02: crash before rename cannot fake COMPLETED state', async () => {
  const d=tmp(); const state=path.join(d,'state'); fs.mkdirSync(state,{recursive:true});
  const planPath=plan(d,[{id:'A',deps:[]}]);
  fs.writeFileSync(progPath(state)+'.tmp.111.222', JSON.stringify({version:1,items:{A:{status:'COMPLETED',attempts:1,evidence:[__ws44Evidence('fake')]}}}));
  const seen=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor:async(it)=>{seen.push(it.id);return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('real')]};}});
  assert.equal(r.ok,true);
  assert.deepEqual(seen,['A'],'item must actually execute despite fake tmp checkpoint');
  const p=readProg(state);
  assert.equal(p.items.A.status,'COMPLETED');
  assert.equal(p.items.A.attempts,1);
  // DF-3: stored evidence is the verified artifact object, not the bare string.
  assert.equal(p.items.A.evidence.length,1);
  assert.equal(typeof p.items.A.evidence[0].path, 'string');
  assert.match(p.items.A.evidence[0].sha256, /^[a-f0-9]{64}$/);
});

// H02-3: stale session lock from a dead pid is reclaimed; a live pid blocks.
test('H02: stale session lock (dead pid) reclaimed, live pid blocks', async () => {
  const d=tmp(); const state=path.join(d,'state'); fs.mkdirSync(state,{recursive:true});
  fs.writeFileSync(path.join(state,'supervisor.lock.json'),JSON.stringify({pid:999999,created_at:new Date().toISOString(),mode:'backlog'}));
  const planPath=plan(d,[{id:'A',deps:[]}]);
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})});
  assert.equal(r.ok,true);
  const log=fs.readFileSync(path.join(state,'supervisor.log.jsonl'),'utf8');
  assert.match(log,/STALE_LOCK_DETECTED/);

  const d2=tmp(); const state2=path.join(d2,'state'); fs.mkdirSync(state2,{recursive:true});
  fs.writeFileSync(path.join(state2,'supervisor.lock.json'),JSON.stringify({pid:process.pid,created_at:new Date().toISOString(),mode:'backlog'}));
  const plan2=plan(d2,[{id:'A',deps:[]}]);
  const r2=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state2,planPath:plan2,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})});
  assert.equal(r2.ok,false);
  assert.equal(r2.reason,'LOCK_HELD');
});

// H02-4: real process crash (SIGKILL) mid-item. On restart the orphaned RUNNING
// item is UNKNOWN and must be quarantined, not silently re-executed.
test('H02: SIGKILL mid-item -> RUNNING orphan quarantined, no blind re-execution', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[{id:'A',deps:[]},{id:'B',deps:['A']}]);
  const harness=path.join(d,'crash-child.mjs');
  fs.writeFileSync(harness, `
import { runBacklogLoop } from ${JSON.stringify(SUP)};
import { makeEvidence as __ws44Evidence } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'm0.5/project-control/tests/helpers/ws44-evidence.mjs')).href)};
await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:${JSON.stringify(ROOT)},stateDir:${JSON.stringify(state)},planPath:${JSON.stringify(planPath)},maxCycles:5,maxItemsPerCycle:1,intervalMs:1,
  executor: async (it)=>{ if(it.id==='B'){ process.kill(process.pid,'SIGKILL'); } return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('child:'+it.id)]}; }});
`);
  const child=spawnSync(process.execPath,[harness],{encoding:'utf8',timeout:30000});
  assert.equal(child.signal,'SIGKILL',`child should have been SIGKILLed, got status=${child.status} signal=${child.signal} stderr=${child.stderr}`);
  const afterCrash=readProg(state);
  assert.equal(afterCrash.items.A.status,'COMPLETED');
  assert.equal(afterCrash.items.B.status,'RUNNING','crash must leave B persisted as RUNNING');

  // default restart: fail-closed quarantine
  const executed=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor:async(it)=>{executed.push(it.id);return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('post')]};}});
  assert.equal(r.ok,true);
  assert.deepEqual(executed,[],'orphaned RUNNING item must not be executed without opt-in');
  assert.deepEqual(r.crash_orphans,['B']);
  const p=readProg(state);
  assert.equal(p.items.B.status,'BLOCKED');
  assert.equal(p.items.B.blocker_reason,'CRASH_DURING_EXECUTION_UNKNOWN');
  assert.equal(p.items.A.attempts,1,'completed item must not re-run');
});

// H02-5: explicit idempotent opt-in can requeue the crash orphan.
test('H02: explicit requeueRunningOnStart requeues crash orphan for idempotent work', async () => {
  const d=tmp(); const state=path.join(d,'state'); fs.mkdirSync(state,{recursive:true});
  const planPath=plan(d,[{id:'A',deps:[]}]);
  fs.writeFileSync(progPath(state),JSON.stringify({version:1,plan_fingerprint:null,items:{A:{status:'RUNNING',attempts:1,evidence:[],last_error:null}}}));
  // let the runner stamp fingerprint first via a normal pass that quarantines
  const r0=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('never')]})});
  assert.equal(r0.ok,true);
  assert.equal(readProg(state).items.A.status,'BLOCKED');
  // opt-in on a fresh crash-state fixture
  const d2=tmp(); const state2=path.join(d2,'state'); fs.mkdirSync(state2,{recursive:true});
  const planPath2=plan(d2,[{id:'A',deps:[]}]);
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state2,planPath:planPath2,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('seed')]})});
  fs.writeFileSync(progPath(state2),JSON.stringify({...readProg(state2),items:{A:{status:'RUNNING',attempts:1,evidence:[],last_error:null}}}));
  const seen=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state2,planPath:planPath2,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,requeueRunningOnStart:true,executor:async(it)=>{seen.push(it.id);return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('idempotent')]};}});
  assert.equal(r.ok,true);
  assert.deepEqual(seen,['A']);
  assert.equal(readProg(state2).items.A.status,'COMPLETED');
});

// H02-6: UNKNOWN result fails closed, is never auto-retried, and recover --dry-run
// quarantines UNKNOWN ledger state without restoring owner sessions.
test('H02: UNKNOWN fail-closed, not auto-retried; recover dry-run quarantines', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[{id:'U',deps:[]}]);
  const r1=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:3,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:false,unknown:true,reason:'AMBIGUOUS_RESULT'})});
  assert.equal(r1.ok,true);
  assert.equal(readProg(state).items.U.status,'BLOCKED');
  assert.equal(readProg(state).items.U.blocker_reason,'UNKNOWN_FAIL_CLOSED');
  const calls=[];
  const r2=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:3,maxItemsPerCycle:1,intervalMs:1,executor:async(it)=>{calls.push(it.id);return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')]};}});
  assert.equal(r2.ok,true);
  assert.deepEqual(calls,[],'UNKNOWN-quarantined item must not be retried');

  const ledger=path.join(d,'ledger.json');
  fs.writeFileSync(ledger,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks:[
    {task_id:'U1',state:'UNKNOWN'},{task_id:'R1',state:'RUNNING'},{task_id:'C1',state:'CLAIMED'},{task_id:'D1',state:'DONE_VERIFIED'}
  ]},null,2));
  const rec=spawnSync(process.execPath,[SUP,'recover','--dry-run','--ledger',ledger,'--state-dir',path.join(d,'recstate')],{cwd:ROOT,encoding:'utf8',timeout:30000});
  assert.equal(rec.status,0,rec.stderr);
  const out=JSON.parse(rec.stdout);
  assert.equal(out.owner_session_restore,'DISABLED');
  const byId=Object.fromEntries(out.decisions.map(x=>[x.task_id,x]));
  assert.equal(byId.U1.decision,'QUARANTINE');
  assert.equal(byId.U1.reason,'UNKNOWN_FAIL_CLOSED');
  assert.equal(byId.R1.decision,'NO_AUTO_RESUME');
  assert.equal(byId.C1.decision,'NO_AUTO_RESUME');
  assert.equal(byId.D1.decision,'NO_ACTION');
});

// H02-7: corrupt main checkpoint must fail closed, never reset to empty state
// (a silent reset would re-run already completed items).
test('H02: corrupt main checkpoint fails closed, no completed item re-run', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[{id:'A',deps:[]}]);
  const r1=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('first')]})});
  assert.equal(r1.ok,true);
  assert.equal(readProg(state).items.A.status,'COMPLETED');
  const corrupt='{"version":1,"items":{"A":{"status":"COMPLETED"';
  fs.writeFileSync(progPath(state),corrupt);
  const seen=[];
  const r2=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor:async(it)=>{seen.push(it.id);return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('rerun')]};}});
  assert.equal(r2.ok,false);
  assert.equal(r2.reason,'PROGRESS_CORRUPT');
  assert.deepEqual(seen,[],'corrupt checkpoint must not trigger re-execution');
  assert.equal(fs.readFileSync(progPath(state),'utf8'),corrupt,'corrupt checkpoint must not be overwritten');
  const st=getBacklogStatus({root:ROOT,stateDir:state});
  assert.equal(st.progress_corrupt,true);
  assert.equal(st.corrupt_reason,'PROGRESS_CORRUPT');
});

// H02-8: a plan changed after execution began is rejected before any executor call.
test('H02: plan change after start fails closed, no re-execution', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[{id:'A',deps:[],title:'first'}]);
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('done')]})});
  assert.equal(readProg(state).items.A.status,'COMPLETED');
  fs.writeFileSync(planPath,JSON.stringify({items:[{id:'A',deps:[],title:'changed'}]},null,2));
  const seen=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor:async(it)=>{seen.push(it.id);return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('x')]};}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
  assert.deepEqual(seen,[]);
});

// H02-9: two concurrent supervisors on the same state dir have exactly one winner
// and the item executes exactly once.
test('H02: concurrent supervisors single-winner, item executed once', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=plan(d,[{id:'A',deps:[]}]);
  const harness=path.join(d,'runner-child.mjs');
  fs.writeFileSync(harness, `
import { runBacklogLoop } from ${JSON.stringify(SUP)};
import { makeEvidence as __ws44Evidence } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'm0.5/project-control/tests/helpers/ws44-evidence.mjs')).href)};
const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:${JSON.stringify(ROOT)},stateDir:${JSON.stringify(state)},planPath:${JSON.stringify(planPath)},maxCycles:1,maxItemsPerCycle:1,intervalMs:1,
  executor: async (it)=>{ Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,400); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('once')]}; }});
console.log(JSON.stringify(r));
`);
  const runChild=()=>new Promise((resolve)=>{
    const cp=spawn(process.execPath,[harness],{encoding:'utf8'});
    let out=''; cp.stdout.on('data',c=>out+=c); cp.stderr.on('data',c=>out+=c);
    cp.on('close',(code)=>resolve({code,out}));
  });
  const rs=await Promise.all([runChild(),runChild()]);
  const parsed=rs.map(x=>JSON.parse(x.out.trim().split('\n').pop()));
  const winners=parsed.filter(x=>x.ok===true);
  const losers=parsed.filter(x=>x.ok===false);
  assert.equal(winners.length,1,JSON.stringify(parsed));
  assert.equal(losers.length,1,JSON.stringify(parsed));
  assert.ok(['LOCK_HELD','LOCK_RACE'].includes(losers[0].reason),losers[0].reason);
  const prog=readProg(state);
  assert.equal(prog.items.A.status,'COMPLETED');
  assert.equal(prog.items.A.attempts,1,'item must execute exactly once');
});
