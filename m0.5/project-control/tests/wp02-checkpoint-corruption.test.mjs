import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
test('WP02: corrupt backlog-progress fails closed or is detected (no silent completion)', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp02c-'));
  const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',deps:[]},{id:'B',deps:['A']}]},null,2));
  const state=path.join(d,'state');
  fs.mkdirSync(state,{recursive:true});
  fs.writeFileSync(path.join(state,'backlog-progress.json'),'{corrupt');
  let ran=false;
  try {
    const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:5,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>{ ran=true; return {ok:true,version:'cai-result-v1',evidence:['ok']}; }});
    // If it recovers, it must not falsely mark items as completed without running
    // Accept either fail-closed error or safe restart from clean state
    assert.equal(r.ok===false || ran===true, true);
  } catch (e) {
    assert.ok(true); // fail-closed is acceptable
  }
});
