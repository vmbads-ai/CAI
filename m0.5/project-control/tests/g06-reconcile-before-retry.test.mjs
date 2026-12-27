import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
test('G06: UNKNOWN/uncertain item is quarantined, not blindly retried', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'g06-'));
  const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',deps:[],max_retries:3},{id:'B',deps:[]}]},null,2));
  let aCalls=0;
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:path.join(d,'state'),planPath,maxCycles:20,maxItemsPerCycle:1,intervalMs:1,executor: async (item)=>{ if(item.id==='A'){aCalls++; return {ok:false,unknown:true,reason:'UNCERTAIN'};} return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; }});
  assert.equal(aCalls,1); // no blind retry
  assert.equal(r.summary.counts.BLOCKED,1);
  assert.equal(r.summary.counts.COMPLETED,1);
});
