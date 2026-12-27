import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { executeItem } from '../backlog-executor.mjs';

// WS553 (CAI-GRANT-P2-WS553-HANDLER-HARDENING): handler params are canonical
// root-relative paths / lowercase SHA-256 values, unknown param-like fields
// fail closed, and authorization receives a deterministic audit context.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOCK_REL = 'm0.5/approval-broker/src/lock.js';
const LOCK_HASH = 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0';
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });

function tmp(pfx = 'ws553-') { return fs.mkdtempSync(path.join(os.tmpdir(), pfx)); }
function writePlan(dir, items) {
  const p = path.join(dir, 'plan.json');
  fs.writeFileSync(p, JSON.stringify({ items }, null, 2));
  return p;
}
function runPlan(items, { executor, authorizeDispatch } = {}) {
  const d = tmp();
  const state = path.join(d, 'state');
  const planPath = writePlan(d, items);
  const calls = [];
  const exec = executor || (async (item) => { calls.push(item); return { ok: false, blocked: true, reason: 'FIXTURE_BLOCKED' }; });
  return runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: authorizeDispatch || ALLOW,
    root: ROOT, stateDir: state, planPath, maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, executor: exec,
  }).then(r => ({ r, calls, state, planPath, dir: d }));
}

test('WS553 supervisor rejects absolute and traversing files paths', async () => {
  for (const files of [['/etc/passwd'], ['../outside.txt'], ['m0.5/../outside.txt'], []]) {
    const { r, calls } = await runPlan([{ id: 'A', handler: 'hashes.verify', files }]);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'MALFORMED_PLAN_ITEM_PARAM');
    assert.equal(calls.length, 0);
  }
});

test('WS553 supervisor rejects unsafe expected_hashes keys and non-hex values', async () => {
  const cases = [
    { '/etc/passwd': '0'.repeat(64) },
    { '../outside.txt': '0'.repeat(64) },
    { [LOCK_REL]: 'not-hex' },
    { [LOCK_REL]: 'abc' },
  ];
  for (const expected_hashes of cases) {
    const { r, calls } = await runPlan([{ id: 'A', handler: 'hashes.verify', expected_hashes }]);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'MALFORMED_PLAN_ITEM_PARAM');
    assert.equal(calls.length, 0);
  }
});

test('WS553 supervisor rejects unknown handler-param-like fields', async () => {
  for (const extra of [{ testFile: 'm0.5/project-control/tests/ws553-isolated-downgrade.test.mjs' }, { expectedHash: LOCK_HASH }, { filesList: [LOCK_REL] }]) {
    const { r, calls } = await runPlan([{ id: 'A', handler: 'hashes.verify', ...extra }]);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'UNKNOWN_PLAN_ITEM_PARAM');
    assert.equal(calls.length, 0);
  }
});

test('WS553 supervisor canonicalizes params and passes audit context to authorization', async () => {
  const requests = [];
  const { r, calls, state } = await runPlan([{
    id: 'C1', handler: 'hashes.verify',
    files: [`./${LOCK_REL}`, 'm0.5//approval-broker/src/lock.js'],
    expected_hashes: { [LOCK_REL]: LOCK_HASH.toUpperCase() },
  }], {
    authorizeDispatch: async (req) => { requests.push(req); return { decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }; },
  });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].files, [LOCK_REL]);
  assert.deepEqual(calls[0].expected_hashes, { [LOCK_REL]: LOCK_HASH });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].params.handler, 'hashes.verify');
  assert.deepEqual(requests[0].params.handler_param_keys, ['files', 'expected_hashes']);
  assert.deepEqual(requests[0].params.handler_params.files, [LOCK_REL]);
  assert.equal(requests[0].params.handler_params.expected_hashes[LOCK_REL], LOCK_HASH);
  assert.equal(requests[0].params.files_count, 1);
  assert.equal(requests[0].params.expected_hashes_count, 1);
  assert.match(requests[0].params.expected_hashes_fingerprint, /^[a-f0-9]{64}$/);
  const snapshot = JSON.parse(fs.readFileSync(path.join(state, 'backlog-plan.snapshot.json'), 'utf8'));
  const snapshotItems = Array.isArray(snapshot) ? snapshot : snapshot.items;
  assert.deepEqual(snapshotItems[0].files, [LOCK_REL]);
  assert.equal(snapshotItems[0].expected_hashes[LOCK_REL], LOCK_HASH);
  const log = fs.readFileSync(path.join(state, 'supervisor.log.jsonl'), 'utf8');
  assert.match(log, /"handler_param_keys":\["files","expected_hashes"\]/);
});

test('WS553 planner-appended unknown param-like field is rejected', async () => {
  const d = tmp();
  const state = path.join(d, 'state');
  const planPath = writePlan(d, []);
  const calls = [];
  let planned = false;
  try {
    const r = await runBacklogLoop({ allowLegacyExecutor: true,
      authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath,
      maxCycles: 3, maxItemsPerCycle: 1, intervalMs: 1, waitForTrigger: true, waitingBackoffMs: 1,
      executor: async (item) => { calls.push(item); return { ok: false, blocked: true, reason: 'SHOULD_NOT_RUN' }; },
      planner: async () => {
        if (planned) return null;
        planned = true;
        return { plan: { items: [{ id: 'P1', handler: 'hashes.verify', expectedHash: LOCK_HASH, deps: [] }] } };
      },
    });
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    const log = fs.readFileSync(path.join(state, 'supervisor.log.jsonl'), 'utf8');
    assert.match(log, /BACKLOG_PLANNER_ERROR/);
    assert.match(log, /UNKNOWN_PLAN_ITEM_PARAM/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('WS553 direct hashes.verify rejects absolute, traversing, malformed and symlink-escape paths', async () => {
  const abs = await executeItem({ id: 'A', handler: 'hashes.verify', files: ['/etc/passwd'] }, { root: ROOT });
  assert.equal(abs.ok, false);
  assert.equal(abs.reason, 'INVALID_HANDLER_PARAM');
  assert.equal(abs.param, 'files');

  const trav = await executeItem({ id: 'A', handler: 'hashes.verify', files: ['../outside.txt'] }, { root: ROOT });
  assert.equal(trav.ok, false);
  assert.equal(trav.reason, 'INVALID_HANDLER_PARAM');

  const badHash = await executeItem({ id: 'A', handler: 'hashes.verify', files: [LOCK_REL], expected_hashes: { [LOCK_REL]: 'zz' } }, { root: ROOT });
  assert.equal(badHash.ok, false);
  assert.equal(badHash.reason, 'INVALID_HANDLER_PARAM');
  assert.equal(badHash.param, 'expected_hashes');

  const linkRel = `.ws553-link-${process.pid}.txt`;
  const linkAbs = path.join(ROOT, linkRel);
  try {
    fs.symlinkSync('/etc/hostname', linkAbs);
    const esc = await executeItem({ id: 'A', handler: 'hashes.verify', files: [linkRel] }, { root: ROOT });
    assert.equal(esc.ok, false);
    assert.equal(esc.reason, 'PATH_ESCAPE');
  } finally { try { fs.unlinkSync(linkAbs); } catch {} }
});

test('WS553 direct hashes.verify canonicalizes uppercase expected hashes and duplicate files', async (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const r = await executeItem({
    id: 'A', handler: 'hashes.verify',
    files: [`./${LOCK_REL}`, 'm0.5//approval-broker/src/lock.js'],
    expected_hashes: { [LOCK_REL]: LOCK_HASH.toUpperCase() },
  }, { root: ROOT });
  assert.equal(r.ok, true);
  assert.deepEqual(r.evidence, [{ path: LOCK_REL, sha256: LOCK_HASH }]);
});

test('WS553 direct executor rejects unknown param-like fields and non-string test_file', async () => {
  const unknown = await executeItem({ id: 'A', handler: 'hashes.verify', testFile: 'x' }, { root: ROOT });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, 'INVALID_HANDLER_PARAM');
  assert.equal(unknown.param, 'testFile');

  const nonString = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 42 }, { root: ROOT });
  assert.equal(nonString.ok, false);
  assert.equal(nonString.reason, 'INVALID_TEST_FILE');

  const backslash = await executeItem({ id: 'A', handler: 'node.test.file', test_file: 'm0.5\\project-control\\tests\\x.test.mjs' }, { root: ROOT });
  assert.equal(backslash.ok, false);
  assert.equal(backslash.reason, 'INVALID_TEST_FILE');
});
