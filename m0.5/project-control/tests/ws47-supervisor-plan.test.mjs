import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { executeItem } from '../backlog-executor.mjs';

// WS47 (CAI-GRANT-P2-WS47-SUPERVISOR-PLAN): supervisor plan normalization must
// carry validated handler params (test_file/files/expected_hashes) through to
// the executor, and those params must be part of plan identity (fingerprint /
// stableItem) so editing them is a mutation, not an append.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
function tmp(pfx = 'ws47-') { return fs.mkdtempSync(path.join(os.tmpdir(), pfx)); }
function writePlan(p, items) { fs.writeFileSync(p, JSON.stringify({ items }, null, 2)); }
function readProg(state) { return JSON.parse(fs.readFileSync(path.join(state, 'backlog-progress.json'), 'utf8')); }
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function run(opts) {
  return runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: ALLOW, root: ROOT, maxCycles: 5, maxItemsPerCycle: 1, intervalMs: 1, executor: executeItem, ...opts });
}

test('WS47 supervisor passes expected_hashes from the plan to hashes.verify', async () => {
  const d = tmp(); const state = path.join(d, 'state'); const planPath = path.join(d, 'plan.json');
  writePlan(planPath, [{
    id: 'H1', title: 'wrong expected hash', handler: 'hashes.verify', max_retries: 0,
    expected_hashes: { 'm0.5/approval-broker/src/lock.js': '0'.repeat(64) },
  }]);
  const r = await run({ stateDir: state, planPath });
  assert.equal(r.ok, true);
  const prog = readProg(state);
  // Without WS47 the param was dropped and the handler used defaults -> COMPLETED.
  assert.notEqual(prog.items.H1.status, 'COMPLETED');
  assert.equal(prog.items.H1.last_result.reason, 'HASH_MISMATCH');
});

test('WS47 supervisor passes files from the plan to hashes.verify', async () => {
  const d = tmp(); const state = path.join(d, 'state'); const planPath = path.join(d, 'plan.json');
  const rel = `.ws47-file-${process.pid}-${Date.now()}.txt`;
  const abs = path.join(ROOT, rel);
  fs.writeFileSync(abs, 'ws47');
  try {
    writePlan(planPath, [{ id: 'F1', title: 'custom file', handler: 'hashes.verify', files: [rel] }]);
    const r = await run({ stateDir: state, planPath });
    assert.equal(r.summary.counts.COMPLETED, 1);
    const prog = readProg(state);
    assert.equal(prog.items.F1.status, 'COMPLETED');
    assert.equal(prog.items.F1.evidence.length, 1);
    assert.equal(prog.items.F1.evidence[0].path, rel);
    assert.equal(prog.items.F1.evidence[0].sha256, sha256File(abs));
  } finally {
    try { fs.unlinkSync(abs); } catch {}
  }
});

test('WS47 handler params are part of plan identity (edit rejected as mutation)', async () => {
  const d = tmp(); const state = path.join(d, 'state'); const planPath = path.join(d, 'plan.json');
  const base = { id: 'M1', title: 'mutation check', handler: 'hashes.verify', deps: [] };
  writePlan(planPath, [{ ...base, expected_hashes: { 'm0.5/approval-broker/src/lock.js': 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0' } }]);
  const r1 = await run({ stateDir: state, planPath });
  assert.equal(r1.ok, true);

  writePlan(planPath, [{ ...base, expected_hashes: { 'm0.5/approval-broker/src/lock.js': 'b'.repeat(64) } }]);
  const r2 = await run({ stateDir: state, planPath });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
  assert.equal(r2.detail, 'PLAN_ITEM_MODIFIED');
});

test('WS47 malformed handler param fails closed at plan load', async () => {
  const d = tmp(); const state = path.join(d, 'state'); const planPath = path.join(d, 'plan.json');
  writePlan(planPath, [{ id: 'B1', title: 'bad files param', handler: 'hashes.verify', files: 'not-an-array' }]);
  const r = await run({ stateDir: state, planPath, maxCycles: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'MALFORMED_PLAN_ITEM_PARAM');
});

test('WS47 planner-appended item keeps handler params and executes', async () => {
  const state = fs.mkdtempSync(path.join(ROOT, '.ws47-state-'));
  const planPath = path.join(state, 'plan.json');
  const probeRel = 'm0.5/project-control/tests/ws47-planner-tmp.test.mjs';
  const probeAbs = path.join(ROOT, probeRel);
  fs.writeFileSync(probeAbs, "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('probe', () => assert.equal(1, 1));\n");
  writePlan(planPath, []);
  let planned = false;
  try {
    const r = await run({
      stateDir: state, planPath, maxCycles: 4, waitForTrigger: true, waitingBackoffMs: 1,
      planner: async () => {
        if (planned) return null;
        planned = true;
        return { plan: { items: [{ id: 'P1', title: 'planned test', handler: 'node.test.file', test_file: probeRel, deps: [] }] } };
      },
    });
    assert.equal(r.ok, true);
    const prog = readProg(state);
    assert.equal(prog.items.P1.status, 'COMPLETED');
    assert.equal(prog.items.P1.evidence.length, 1);
    assert.ok(prog.items.P1.evidence[0].path.startsWith(path.relative(ROOT, state).split(path.sep).join('/') + '/.cai-backlog-evidence/'));
  } finally {
    try { fs.unlinkSync(probeAbs); } catch {}
    fs.rmSync(state, { recursive: true, force: true });
  }
});
