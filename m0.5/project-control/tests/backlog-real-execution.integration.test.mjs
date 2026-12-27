import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { executeItem } from '../backlog-executor.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='bl-real-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }

test('integration: backlog-run executes validated plan with real controlled executor handlers', async (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const d=tmp(); const state=path.join(d,'state');
  const planPath=path.join(d,'plan.json');
  // DF-5 (WS34): default hashes.verify file list excludes TASK-LEDGER.json and the
  // expected constants are the current protected hashes.
  // DF-3/WS44: hashes.verify used to return string evidence, so the supervisor
  // correctly failed closed (UNKNOWN / EVIDENCE_ARTIFACT_REQUIRED).
  // WS46: hashes.verify now emits real {path, sha256} artifacts, so V1 completes;
  // report.only stays fail-closed per DF-5, so V2 must not complete.
  fs.writeFileSync(planPath, JSON.stringify({items:[
    {id:'V1',title:'verify protected hashes',handler:'hashes.verify',expected_hashes:{
      'm0.5/approval-broker/src/lock.js':'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0',
      'm0.5/approval-broker/src/wal.js':'4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007'
    }},
    {id:'V2',title:'report',handler:'report.only',deps:['V1']}
  ]},null,2));
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:3,maxItemsPerCycle:1,intervalMs:1,executor:executeItem});
  assert.equal(r.ok,true);
  assert.equal(r.summary.counts.COMPLETED,1);
  const prog=JSON.parse(fs.readFileSync(path.join(state,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.V1.status,'COMPLETED');
  assert.equal(prog.items.V1.evidence.length,2);
  assert.ok(prog.items.V1.evidence.every(e => e && typeof e === 'object' && typeof e.path === 'string' && /^[a-f0-9]{64}$/.test(e.sha256)));
  assert.notEqual(prog.items.V2.status,'COMPLETED');
});

test('integration: backlog-run rejects unknown handler through real executor module', async () => {
  const d=tmp(); const state=path.join(d,'state');
  const planPath=path.join(d,'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({items:[{id:'X',title:'x',handler:'shell.exec'}]},null,2));
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:5,maxItemsPerCycle:1,intervalMs:10,executor:executeItem});
  assert.equal(r.summary.counts.FAILED_MAX_RETRIES,1);
  const prog=JSON.parse(fs.readFileSync(path.join(state,'backlog-progress.json'),'utf8'));
  assert.equal(prog.items.X.last_result.reason,'UNKNOWN_HANDLER');
});
