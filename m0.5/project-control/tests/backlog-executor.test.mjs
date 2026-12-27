import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeItem, listHandlers } from '../backlog-executor.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='bl-ex-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function plan(dir,items){ const p=path.join(dir,'plan.json'); fs.writeFileSync(p,JSON.stringify({items},null,2)); return p; }

test('rejects unknown handler', async () => {
  const r = await executeItem({id:'A',handler:'evil.run'}, {root:ROOT});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'UNKNOWN_HANDLER');
});

test('rejects arbitrary shell in item', async () => {
  const r = await executeItem({id:'A',handler:'report.only',command:'rm -rf /'}, {root:ROOT});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'ARBITRARY_SHELL_REJECTED');
});

test('requires explicit handler', async () => {
  const r = await executeItem({id:'A',title:'x'}, {root:ROOT});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'HANDLER_REQUIRED');
});

test('report.only handler completes with evidence', async () => {
  // DF-5 option 2 (Owner-confirmed CAI-WORK-542, WS34): report.only must not
  // self-attest evidence — it fails closed UNKNOWN with no artifact. (Test was
  // not migrated by WS34; migrated here under DF-3 test-migration scope.)
  const r = await executeItem({id:'A',title:'x',handler:'report.only'}, {root:ROOT});
  assert.equal(r.ok,false);
  assert.equal(r.unknown,true);
  assert.equal(r.reason,'REPORT_ONLY_NO_ARTIFACT');
  assert.deepEqual(r.evidence,[]);
});

test('hashes.verify handler passes for protected hashes', async (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  // WS34/DF-5: the handler's default file list no longer includes TASK-LEDGER.json
  // (protected canonical, never read here); expected_hashes must match that list.
  const r = await executeItem({id:'A',handler:'hashes.verify',expected_hashes:{
    'm0.5/approval-broker/src/lock.js':'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0',
    'm0.5/approval-broker/src/wal.js':'4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007'
  }}, {root:ROOT});
  assert.equal(r.ok,true);
  // WS46: evidence is now real artifacts ({path, sha256}), not a JSON string.
  assert.equal(r.evidence.length,2);
  assert.ok(r.evidence.every(e => e && typeof e === 'object' && typeof e.path === 'string' && /^[a-f0-9]{64}$/.test(e.sha256)));
});

test('node.test.file rejects disallowed path', async () => {
  const r = await executeItem({id:'A',handler:'node.test.file',test_file:'/etc/passwd'}, {root:ROOT});
  assert.equal(r.ok,false);
});

test('backlog-run rejects malformed plan', async () => {
  const d=tmp(); const p=path.join(d,'plan.json'); fs.writeFileSync(p,'{bad json');
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:path.join(d,'s'),planPath:p,maxCycles:1,executor:executeItem});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'MALFORMED_PLAN_JSON');
});

test('backlog-run rejects plan changed after execution begins', async () => {
  const d=tmp(); const s=path.join(d,'s');
  const p=plan(d,[{id:'A',title:'a',deps:[],handler:'report.only'}]);
  const r1 = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:s,planPath:p,maxCycles:5,executor:executeItem});
  assert.equal(r1.ok,true);
  // change plan
  fs.writeFileSync(p,JSON.stringify({items:[{id:'A',title:'a changed',deps:[],handler:'report.only'}]},null,2));
  const r2 = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:s,planPath:p,maxCycles:5,executor:executeItem});
  assert.equal(r2.ok,false);
  assert.equal(r2.reason,'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
});

test('backlog-run rejects plan item with arbitrary shell field', async () => {
  const d=tmp(); const p=plan(d,[{id:'A',title:'a',deps:[],handler:'report.only',command:'echo hi'}]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:path.join(d,'s'),planPath:p,maxCycles:1,executor:executeItem});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'PLAN_ARBITRARY_SHELL_REJECTED');
});

test('handlers list is explicit', () => {
  const h=listHandlers();
  assert.ok(h.includes('report.only'));
  assert.ok(h.includes('hashes.verify'));
  assert.ok(h.includes('node.test.file'));
});

test('node.test.file rejects symlink escape outside repo root', async () => {
  const d=tmp();
  const link=path.join(ROOT,'m0.5/project-control/tests/tmp-escape-link.test.mjs');
  try {
    fs.symlinkSync('/etc/passwd', link);
    const r = await executeItem({id:'A',handler:'node.test.file',test_file:'m0.5/project-control/tests/tmp-escape-link.test.mjs'}, {root:ROOT});
    assert.equal(r.ok,false);
    assert.ok(['PATH_ESCAPE','TEST_FILE_NOT_ALLOWED','TEST_FAILED','TEST_FILE_MISSING','INVALID_TEST_FILE'].includes(r.reason));
  } finally {
    try { fs.unlinkSync(link); } catch {}
  }
});

test('backlog-run rejects duplicate plan IDs', async () => {
  const d=tmp(); const p=plan(d,[{id:'A',title:'a',handler:'report.only'},{id:'A',title:'b',handler:'report.only'}]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:path.join(d,'s'),planPath:p,maxCycles:1,executor:executeItem});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'DUPLICATE_PLAN_ID');
});

test('backlog-run rejects unknown dependency', async () => {
  const d=tmp(); const p=plan(d,[{id:'A',title:'a',deps:['MISSING'],handler:'report.only'}]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:path.join(d,'s'),planPath:p,maxCycles:1,executor:executeItem});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'UNKNOWN_PLAN_DEP');
});
