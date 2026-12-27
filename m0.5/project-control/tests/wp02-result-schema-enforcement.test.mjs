import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
test('WP02: backlog-runner rejects COMPLETED without evidence (result schema)', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp02-'));
  const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'A',deps:[]}]},null,2));
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:path.join(d,'state'),planPath,maxCycles:5,maxItemsPerCycle:1,intervalMs:1,executor: async ()=>({ok:true})});
  assert.equal(r.summary.counts.COMPLETED,0);
  // CAI-WORK-531 D6(d)=option1 (Owner-confirmed): invalid result shape is UNKNOWN (fail-closed), not BLOCKED.
  assert.ok(r.summary.counts.UNKNOWN >= 1);
});
