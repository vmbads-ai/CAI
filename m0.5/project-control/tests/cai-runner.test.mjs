import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCaiRunner } from '../cai-runner.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='cai-runner-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }

test('cai-runner executes plan with mock executor and persists progress', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',title:'a',deps:[]},{id:'B',title:'b',deps:['A']}]},null,2));
  const seen=[];
  const r = await runCaiRunner({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT, stateDir:path.join(d,'state'), planPath, maxCycles:10, maxItemsPerCycle:1, intervalMs:10, executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]}; }});
  assert.equal(r.ok,true);
  assert.equal(r.summary.counts.COMPLETED,2);
  assert.deepEqual(seen,['A','B']);
});

test('cai-runner respects runner lock (no duplicate concurrent run)', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const state=path.join(d,'state');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',title:'a',deps:[]}]},null,2));
  fs.mkdirSync(state,{recursive:true});
  fs.writeFileSync(path.join(state,'cai-runner.lock.json'), JSON.stringify({pid:process.pid, created_at:new Date().toISOString()}));
  const r = await runCaiRunner({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT, stateDir:state, planPath, maxCycles:1, executor: async ()=>({ok:true,version:'cai-result-v1',evidence:['x']})});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LOCK_HELD');
});

test('cai-runner quarantines UNKNOWN and continues independent tasks', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',title:'a',deps:[]},{id:'B',title:'b',deps:[]}]},null,2));
  const r = await runCaiRunner({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT, stateDir:path.join(d,'state'), planPath, maxCycles:10, maxItemsPerCycle:1, intervalMs:10, executor: async (item)=> item.id==='A'?{ok:false,unknown:true,reason:'u'}:{ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}});
  assert.equal(r.summary.counts.BLOCKED,1);
  assert.equal(r.summary.counts.COMPLETED,1);
});
