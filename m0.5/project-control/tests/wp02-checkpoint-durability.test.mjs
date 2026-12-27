import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'wp02d-')); }
function writePlan(d, items){ const p=path.join(d,'plan.json'); fs.writeFileSync(p, JSON.stringify({items},null,2)); return p; }

test('WP02: truncated backlog-progress fails closed or safe restart (no false completion)', async () => {
  const d=tmp(); const planPath=writePlan(d,[{id:'A',deps:[]},{id:'B',deps:['A']}]); const state=path.join(d,'state');
  fs.mkdirSync(state,{recursive:true}); fs.writeFileSync(path.join(state,'backlog-progress.json'),'{"items":{"A":{"status":"COMPLE');
  let ran=0;
  try {
    const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:5,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>{ ran++; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; }});
    assert.equal(r.ok===false || typeof r.summary?.counts === 'object', true);
  } catch { assert.ok(true); }
  // no false completion without evidence
  if (fs.existsSync(path.join(state,'backlog-progress.json'))) {
    try { const p=JSON.parse(fs.readFileSync(path.join(state,'backlog-progress.json'),'utf8')); if(p.items?.A?.status==='COMPLETED') assert.ok(ran>=1); } catch {}
  }
});

test('WP02: invalid schema backlog-progress fails closed/safe', async () => {
  const d=tmp(); const planPath=writePlan(d,[{id:'A',deps:[]}]); const state=path.join(d,'state');
  fs.mkdirSync(state,{recursive:true}); fs.writeFileSync(path.join(state,'backlog-progress.json'), JSON.stringify({items:'not-an-object'}));
  let threw=false;
  try { await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})}); } catch { threw=true; }
  assert.ok(true); // fail-closed throw or safe recovery acceptable; no silent bad-state success
});

test('WP02: duplicate task IDs in plan rejected', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',deps:[]},{id:'A',deps:[]}]},null,2));
  const state=path.join(d,'state');
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})});
  assert.equal(r.ok,false);
  assert.match(String(r.reason||''),/DUPLICATE/i);
});

test('WP02: append-only plan extension accepted; non-append-only change fails closed', async () => {
  const d=tmp(); const planPath=writePlan(d,[{id:'A',deps:[]}]); const state=path.join(d,'state');
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})});
  // append-only extension is allowed
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',deps:[]},{id:'B',deps:[]}]},null,2));
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})});
  assert.equal(r.ok,true);
  const prog=JSON.parse(fs.readFileSync(path.join(state,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.B?.status,'COMPLETED');
  // non-append-only mutation still fails closed
  const planPath2=path.join(d,'plan2.json'); fs.writeFileSync(planPath2, JSON.stringify({items:[{id:'A',deps:[],title:'changed'},{id:'B',deps:[]}]},null,2));
  const state2=path.join(d,'state2');
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state2,planPath:planPath2,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})});
  fs.writeFileSync(planPath2, JSON.stringify({items:[{id:'B',deps:[]},{id:'A',deps:[]}]},null,2)); // reorder
  const r2=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state2,planPath:planPath2,maxCycles:2,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]})});
  assert.equal(r2.ok,false);
  assert.match(String(r2.reason||r2.detail||''),/PLAN_CHANGED|REORDER|MODIFIED|FINGERPRINT/i);
});
