import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runBacklogLoop } from '../cai-supervisor.mjs';

// WS49 (CAI-GRANT-P2-WS49-EVIDENCE-RETENTION): pre-WS47 param-less checkpoints
// remain compatible; adding handler params to an existing checkpoint fails
// closed. The supported process is a fresh stateDir, never auto-migration.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => sha256(fs.readFileSync(p));

function oldFingerprint(planPath, items) {
  const norm = JSON.stringify({
    planPath: path.resolve(planPath),
    items: items.map(it => ({ id: it.id, title: it.title, deps: it.deps, blocked: !!it.blocked, kind: it.kind, handler: it.handler || null })),
  });
  return sha256(norm);
}
function oldItem(over = {}) {
  return {
    id: 'A', title: 'legacy', deps: [], priority: 'P2', risk: 'LOW', kind: 'general',
    handler: 'report.only', task_class: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, acceptance: '', blocked: false,
    blocker_reason: null, max_retries: 2, ...over,
  };
}
function setupLegacy({ planItems, snapshotItems, progressItems }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws49-snap-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: planItems }, null, 2));
  fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify(snapshotItems, null, 2));
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify({
    version: 1,
    updated_at: new Date().toISOString(),
    plan_fingerprint: oldFingerprint(planPath, snapshotItems),
    items: progressItems,
  }, null, 2));
  return { dir, state, planPath };
}
function run(state, planPath, executor) {
  return runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath, maxCycles: 3, maxItemsPerCycle: 1, intervalMs: 1, executor });
}
function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

test('WS49 snapshot: param-less pre-WS47 checkpoint accepted and COMPLETED not rerun', async () => {
  let calls = 0;
  const ctx = setupLegacy({
    planItems: [{ id: 'A', title: 'legacy', deps: [], handler: 'report.only' }],
    snapshotItems: [oldItem()],
    progressItems: { A: { status: 'COMPLETED', attempts: 1, evidence: [], last_error: null, blocker_reason: null } },
  });
  try {
    const r = await run(ctx.state, ctx.planPath, async () => { calls++; return { ok: false, reason: 'SHOULD_NOT_RUN' }; });
    assert.equal(r.ok, true);
    assert.equal(calls, 0);
    assert.equal(readJson(path.join(ctx.state, 'backlog-progress.json')).items.A.status, 'COMPLETED');
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS49 snapshot: adding handler params to legacy checkpoint fails closed without executor call', async () => {
  let calls = 0;
  const ctx = setupLegacy({
    planItems: [{
      id: 'B', title: 'legacy params', deps: [], handler: 'hashes.verify',
      expected_hashes: { 'm0.5/approval-broker/src/lock.js': 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0' },
    }],
    snapshotItems: [oldItem({ id: 'B', title: 'legacy params', handler: 'hashes.verify' })],
    progressItems: { B: { status: 'PENDING', attempts: 0, evidence: [], last_error: null, blocker_reason: null } },
  });
  try {
    const r = await run(ctx.state, ctx.planPath, async () => { calls++; return { ok: true }; });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
    assert.equal(r.detail, 'PLAN_ITEM_MODIFIED');
    assert.equal(calls, 0);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS49 snapshot: fresh stateDir is the supported path for a param-bearing plan', async () => {
  const ctx = setupLegacy({
    planItems: [{
      id: 'B', title: 'needs params', deps: [], handler: 'hashes.verify', max_retries: 0,
      expected_hashes: { 'm0.5/approval-broker/src/lock.js': 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0' },
    }],
    snapshotItems: [oldItem({ id: 'B', title: 'needs params', handler: 'hashes.verify', max_retries: 0 })],
    progressItems: { B: { status: 'PENDING', attempts: 0, evidence: [], last_error: null, blocker_reason: null } },
  });
  const oldProgressHash = shaFile(path.join(ctx.state, 'backlog-progress.json'));
  const oldSnapshotHash = shaFile(path.join(ctx.state, 'backlog-plan.snapshot.json'));
  const freshState = path.join(ctx.dir, 'new-state');
  let calls = 0;
  try {
    const refused = await run(ctx.state, ctx.planPath, async () => { calls++; return { ok: false, reason: 'SHOULD_NOT_RUN' }; });
    assert.equal(refused.ok, false);
    assert.equal(calls, 0);

    const fresh = await run(freshState, ctx.planPath, async () => { calls++; return { ok: false, blocked: true, reason: 'FIXTURE_STOP_IN_FRESH_STATE' }; });
    assert.equal(fresh.ok, true);
    assert.equal(calls, 1);
    const snapshot = readJson(path.join(freshState, 'backlog-plan.snapshot.json'));
    const snapshotItems = Array.isArray(snapshot) ? snapshot : snapshot.items;
    assert.equal(snapshotItems[0].expected_hashes['m0.5/approval-broker/src/lock.js'], 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0');
    assert.equal(readJson(path.join(freshState, 'backlog-progress.json')).items.B.status, 'BLOCKED');
    assert.equal(shaFile(path.join(ctx.state, 'backlog-progress.json')), oldProgressHash);
    assert.equal(shaFile(path.join(ctx.state, 'backlog-plan.snapshot.json')), oldSnapshotHash);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS49 snapshot: append-only extension with params works from a current snapshot', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws49-append-'));
  const state = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  const executor = async () => ({ ok: false, blocked: true, reason: 'FIXTURE_BLOCKED' });
  try {
    fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', handler: 'hashes.verify', expected_hashes: { 'x': '0'.repeat(64) } }] }, null, 2));
    const r1 = await run(state, planPath, executor);
    assert.equal(r1.ok, true);
    fs.writeFileSync(planPath, JSON.stringify({ items: [
      { id: 'A', title: 'a', handler: 'hashes.verify', expected_hashes: { 'x': '0'.repeat(64) } },
      { id: 'B', title: 'b', handler: 'node.test.file', test_file: 'm0.5/project-control/tests/ws49-snapshot-compatibility.test.mjs', deps: ['A'] },
    ] }, null, 2));
    // B depends on blocked A, so it is accepted into progress/snapshot but not executed.
    const r2 = await run(state, planPath, executor);
    assert.equal(r2.ok, true);
    const snapshot = readJson(path.join(state, 'backlog-plan.snapshot.json'));
    const snapshotItems = Array.isArray(snapshot) ? snapshot : snapshot.items;
    assert.equal(snapshotItems.length, 2);
    assert.equal(snapshotItems[1].test_file, 'm0.5/project-control/tests/ws49-snapshot-compatibility.test.mjs');
    assert.equal(readJson(path.join(state, 'backlog-progress.json')).items.B.status, 'PENDING');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
