import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runBacklogLoop, getBacklogStatus } from '../cai-supervisor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='cai-bl-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function writePlan(dir, items){ const p=path.join(dir,'plan.json'); fs.writeFileSync(p,JSON.stringify({items},null,2)); return p; }
function hashes(){
  const out = spawnSync('sha256sum',['m0.5/approval-broker/src/lock.js','m0.5/approval-broker/src/wal.js','m0.5/project-control/TASK-LEDGER.json'],{cwd:ROOT,encoding:'utf8'}).stdout;
  return out;
}

test('two independent tasks execute sequentially in one runner session; completed not repeated', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const plan=writePlan(d,[
    {id:'A',title:'a',deps:[],priority:'P1'},
    {id:'B',title:'b',deps:[],priority:'P1'},
  ]);
  const seen=[];
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:10, executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(`done:${item.id}`)]}; } });
  assert.equal(r.ok,true);
  assert.equal(r.summary.counts.COMPLETED,2);
  assert.deepEqual(seen,['A','B']);
  // rerun should not repeat completed
  const seen2=[];
  const r2 = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:5, executor: async (item)=>{ seen2.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; } });
  assert.equal(r2.summary.counts.COMPLETED,2);
  assert.deepEqual(seen2,[]);
});

test('blocked task does not prevent independent work', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const plan=writePlan(d,[
    {id:'A',title:'a',deps:[]},
    {id:'B',title:'b',deps:['A']},
    {id:'C',title:'c',deps:[]},
  ]);
  const seen=[];
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:10, executor: async (item)=>{
    seen.push(item.id);
    if (item.id==='A') return {ok:false, blocked:true, reason:'OWNER_APPROVAL'};
    return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]};
  }});
  assert.equal(r.summary.counts.BLOCKED>=1,true);
  assert.equal(r.summary.counts.COMPLETED>=1,true); // C should complete
  assert.ok(seen.includes('C'));
  assert.ok(!seen.includes('B')); // B depends on A
});

test('task failure does not create infinite loop; bounded retries then FAILED_MAX_RETRIES', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const plan=writePlan(d,[{id:'A',title:'a',deps:[],max_retries:2}]);
  let calls=0;
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:20, executor: async ()=>{ calls++; return {ok:false, reason:'boom'}; } });
  assert.equal(r.summary.counts.FAILED_MAX_RETRIES,1);
  assert.equal(calls,2);
});

test('READY=0 canonical ledger does not prevent backlog plan execution', async () => {
  const d=tmp(); const state=path.join(d,'state');
  // canonical ledger has READY=0; backlog runner uses explicit plan, not canonical READY
  const plan=writePlan(d,[{id:'X',title:'x',deps:[]}]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:5, executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}) });
  assert.equal(r.summary.counts.COMPLETED,1);
});

test('restart recovery is safe: progress persists and completed items not rerun', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const plan=writePlan(d,[{id:'A',title:'a',deps:[]},{id:'B',title:'b',deps:['A']}]);
  let seen=[];
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:1, executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; } });
  // first cycle may complete only A or A then B depending on maxItemsPerCycle/cycles; run again
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:10, executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; } });
  const aCount = seen.filter(x=>x==='A').length;
  const bCount = seen.filter(x=>x==='B').length;
  assert.equal(aCount,1);
  assert.equal(bCount,1);
});

test('UNKNOWN result quarantines item (fail-closed) and does not complete it', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const plan=writePlan(d,[{id:'A',title:'a',deps:[]}]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:5, executor: async ()=>({ok:false,unknown:true,reason:'unclear'}) });
  assert.equal(r.summary.counts.BLOCKED,1);
  assert.equal(r.summary.counts.COMPLETED,0);
  const prog=JSON.parse(fs.readFileSync(path.join(state,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.A.status,'BLOCKED');
  assert.equal(prog.items.A.blocker_reason,'UNKNOWN_FAIL_CLOSED');
});

test('protected hashes unchanged during backlog execution', async () => {
  const before=hashes();
  const d=tmp(); const state=path.join(d,'state');
  const plan=writePlan(d,[{id:'A',title:'a',deps:[]}]);
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root:ROOT, stateDir:state, planPath:plan, maxItemsPerCycle:1, intervalMs:10, maxCycles:5, executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}) });
  const after=hashes();
  assert.equal(before, after);
});
