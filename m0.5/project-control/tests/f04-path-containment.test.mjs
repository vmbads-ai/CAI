import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeItem } from '../backlog-executor.mjs';

const ROOT = process.cwd();

function tmp(){ const d = fs.mkdtempSync(path.join(os.tmpdir(), 'f04-')); return d; }

test('F04: node.test.file rejects absolute path', async () => {
  const r = await executeItem({ id: 'A', handler: 'node.test.file', test_file: '/etc/passwd' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.ok(['INVALID_TEST_FILE', 'PATH_ESCAPE', 'TEST_FILE_NOT_ALLOWED'].includes(r.reason));
});

test('F04: node.test.file rejects path with .. traversal', async () => {
  const r = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 'm0.5/project-control/tests/../../etc/passwd' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.ok(['INVALID_TEST_FILE', 'PATH_ESCAPE', 'TEST_FILE_NOT_ALLOWED'].includes(r.reason));
});

test('F04: node.test.file rejects symlink escape outside repo root', async () => {
  const d = tmp();
  const link = path.join(ROOT, 'm0.5/project-control/tests/tmp-escape-link.test.mjs');
  try {
    fs.symlinkSync('/etc/passwd', link);
    const r = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 'm0.5/project-control/tests/tmp-escape-link.test.mjs' }, { root: ROOT });
    assert.equal(r.ok, false);
    assert.ok(['PATH_ESCAPE', 'TEST_FILE_NOT_ALLOWED', 'TEST_FAILED', 'TEST_FILE_MISSING', 'INVALID_TEST_FILE'].includes(r.reason));
  } finally {
    try { fs.unlinkSync(link); } catch {}
  }
});

test('F04: node.test.file allows valid test file in allowed roots', async () => {
  const testDir = path.join(ROOT, 'm0.5/project-control/tests');
  const testFile = path.join(testDir, 'f04-valid-test.test.mjs');
  const testContent = `
import test from 'node:test';
import assert from 'node:assert/strict';
test('f04 valid test', () => { assert.equal(1, 1); });
`;
  try {
    fs.writeFileSync(testFile, testContent);
    const r = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 'm0.5/project-control/tests/f04-valid-test.test.mjs' }, { root: ROOT });
    assert.equal(r.ok, true, 'should succeed for valid test file');
    assert.ok(r.evidence.length > 0, 'should have evidence');
    // Note: when running inside test runner, nested test output may be suppressed
    // The key assertion is that execution completes successfully (ok=true)
  } finally {
    try { fs.unlinkSync(testFile); } catch {}
  }
});

test('F04: node.test.file rejects file in disallowed directory', async () => {
  const r = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 'm0.5/some-other-dir/test.mjs' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.ok(['TEST_FILE_NOT_ALLOWED', 'TEST_FILE_MISSING'].includes(r.reason));
});

test('F04: node.test.file realpath resolves symlinks and checks containment', async () => {
  const testDir = path.join(ROOT, 'm0.5/project-control/tests');
  const realTest = path.join(testDir, 'f04-real-test.test.mjs');
  const linkTest = path.join(testDir, 'f04-link-test.test.mjs');
  const testContent = `
import test from 'node:test';
import assert from 'node:assert/strict';
test('f04 real test', () => { assert.equal(2, 2); });
`;
  try {
    fs.writeFileSync(realTest, testContent);
    fs.symlinkSync(realTest, linkTest);
    const r = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 'm0.5/project-control/tests/f04-link-test.test.mjs' }, { root: ROOT });
    assert.equal(r.ok, true, 'should succeed for symlink within allowed root');
    assert.ok(r.evidence.length > 0, 'should have evidence');
    // Note: when running inside test runner, nested test output may be suppressed
    // The key assertion is that execution completes successfully (ok=true)
  } finally {
    try { fs.unlinkSync(realTest); } catch {}
    try { fs.unlinkSync(linkTest); } catch {}
  }
});

test('F04: node.test.file rejects symlink pointing outside allowed root', async () => {
  const testDir = path.join(ROOT, 'm0.5/project-control/tests');
  const outsideFile = path.join(os.tmpdir(), 'f04-outside.test.mjs');
  const linkTest = path.join(testDir, 'f04-bad-link.test.mjs');
  try {
    fs.writeFileSync(outsideFile, `
import test from 'node:test';
test('outside', () => {});
`);
    fs.symlinkSync(outsideFile, linkTest);
    const r = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 'm0.5/project-control/tests/f04-bad-link.test.mjs' }, { root: ROOT });
    assert.equal(r.ok, false);
    assert.ok(['PATH_ESCAPE', 'TEST_FILE_NOT_ALLOWED'].includes(r.reason));
  } finally {
    try { fs.unlinkSync(outsideFile); } catch {}
    try { fs.unlinkSync(linkTest); } catch {}
  }
});

test('F04: executeItem rejects arbitrary shell commands in plan', async () => {
  const r = await executeItem({ id: 'A', handler: 'report.only', command: 'rm -rf /' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ARBITRARY_SHELL_REJECTED');
});

test('F04: executeItem rejects shell/cmd fields', async () => {
  const r = await executeItem({ id: 'A', handler: 'report.only', shell: 'echo hi' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ARBITRARY_SHELL_REJECTED');
  
  const r2 = await executeItem({ id: 'B', handler: 'report.only', cmd: 'echo hi' }, { root: ROOT });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'ARBITRARY_SHELL_REJECTED');
});

test('F04: hashes.verify validates protected files within workspace', async (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const r = await executeItem({ 
    id: 'A', 
    handler: 'hashes.verify',
    files: ['m0.5/approval-broker/src/lock.js', 'm0.5/approval-broker/src/wal.js', 'm0.5/project-control/TASK-LEDGER.json']
  }, { root: ROOT });
  assert.equal(r.ok, true);
  // WS46: hash map moved to outputs; evidence is now real {path, sha256} artifacts.
  const evidence = JSON.parse(r.outputs[0]);
  assert.ok(evidence['m0.5/approval-broker/src/lock.js']);
  assert.ok(evidence['m0.5/approval-broker/src/wal.js']);
  assert.ok(evidence['m0.5/project-control/TASK-LEDGER.json']);
  assert.equal(r.evidence.length, 3);
  assert.ok(r.evidence.every(e => e && typeof e === 'object' && typeof e.path === 'string' && /^[a-f0-9]{64}$/.test(e.sha256)));
});

test('F04: executeItem validates handler existence', async () => {
  const r = await executeItem({ id: 'A', handler: 'nonexistent.handler' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'UNKNOWN_HANDLER');
});

test('F04: executeItem requires handler field', async () => {
  const r = await executeItem({ id: 'A' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.ok(['HANDLER_REQUIRED', 'INVALID_ITEM'].includes(r.reason));
});

test('F04: executeItem rejects shell/cmd/command even with valid handler', async () => {
  const r = await executeItem({ id: 'A', handler: 'report.only', shell: 'echo test' }, { root: ROOT });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ARBITRARY_SHELL_REJECTED');
  
  const r2 = await executeItem({ id: 'B', handler: 'report.only', command: 'echo test' }, { root: ROOT });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'ARBITRARY_SHELL_REJECTED');
  
  const r3 = await executeItem({ id: 'C', handler: 'report.only', cmd: 'echo test' }, { root: ROOT });
  assert.equal(r3.ok, false);
  assert.equal(r3.reason, 'ARBITRARY_SHELL_REJECTED');
});
