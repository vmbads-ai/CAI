import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
test('G11: restart resumes from checkpoint, no rerun completed steps', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'g11-'));
  const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',deps:[]},{id:'B',deps:['A']},{id:'C',deps:['B']}]},null,2));
  const state=path.join(d,'state');
  await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:1,maxItemsPerCycle:1,intervalMs:1,executor: async (item)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]})});
  const seen=[];
  const r=await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:10,maxItemsPerCycle:1,intervalMs:1,executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]}; }});
  assert.deepEqual(seen,['B','C']);
  assert.equal(r.summary.counts.COMPLETED,3);
});
