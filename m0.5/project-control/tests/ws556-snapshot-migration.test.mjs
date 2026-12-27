import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runBacklogLoop } from '../cai-supervisor.mjs';

// WS556 (design + isolated fixture verification): snapshot continuity state
// machine. CLAIMED is recorded as a todo because current backlog progress
// handling does not yet quarantine a synthetic CLAIMED item (see report).
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const LOCK_REL = 'm0.5/approval-broker/src/lock.js';
const LOCK_HASH = 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0';
const WRONG_HASH = 'b'.repeat(64);

const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
function canonical(it) {
  const p = {};
  if (typeof it.test_file === 'string') p.test_file = it.test_file;
  if (Array.isArray(it.files)) p.files = it.files.map(String);
  if (it.expected_hashes && typeof it.expected_hashes === 'object') {
    const sorted = {};
    for (const k of Object.keys(it.expected_hashes).sort()) sorted[k] = String(it.expected_hashes[k]);
    p.expected_hashes = sorted;
  }
  return p;
}
function fingerprint(planPath, items) {
  const mapped = items.map(it => {
    const base = { id: it.id, title: it.title, deps: it.deps, blocked: !!it.blocked, kind: it.kind, handler: it.handler || null };
    const hp = canonical(it);
    return Object.keys(hp).length ? { ...base, handler_params: hp } : base;
  });
  return shaOf(JSON.stringify({ planPath: path.resolve(planPath), items: mapped }));
}
function normalized(over = {}) {
  return {
    id: 'B', title: 'continuity fixture', deps: [], priority: 'P2', risk: 'LOW', kind: 'general',
    handler: 'hashes.verify', task_class: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, acceptance: '', blocked: false,
    blocker_reason: null, max_retries: 2, ...over,
  };
}
function planItem({ title = 'continuity fixture', expected = LOCK_HASH } = {}) {
  return { id: 'B', title, deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: expected } };
}
function setupEnvelope({ status = 'PENDING', attempts = 0, planExpected = LOCK_HASH, snapshotExpected = LOCK_HASH } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws556-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [planItem({ expected: planExpected })] }, null, 2));
  const item = normalized({ expected_hashes: { [LOCK_REL]: snapshotExpected } });
  const fp = fingerprint(planPath, [item]);
  fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify({
    version: 2, snapshot_version: 2, fingerprint_version: 2, plan_fingerprint: fp,
    updated_at: new Date().toISOString(), items: [item],
  }, null, 2));
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify({
    version: 1, updated_at: new Date().toISOString(), plan_fingerprint: fp,
    fingerprint_version: 2, snapshot_version: 2,
    items: { B: { status, attempts, evidence: [], last_error: null, blocker_reason: null } },
  }, null, 2));
  return { dir, state, planPath, item };
}
function run(state, planPath, executor, extra = {}) {
  return runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath,
    maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, waitingBackoffMs: 1, executor, ...extra,
  });
}
function spy(calls) {
  return async (item, ctx) => {
    calls.push({ id: item.id, expected_hashes: item.expected_hashes ? { ...item.expected_hashes } : item.expected_hashes, stateDir: ctx.stateDir });
    return { ok: false, blocked: true, reason: 'WS556_SPY_BLOCKED' };
  };
}

test('WS556 UNSTARTED fresh state evaluates current plan once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws556-fresh-'));
  const state = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [planItem()] }, null, 2));
  const calls = [];
  try {
    const r = await run(state, planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].expected_hashes, { [LOCK_REL]: LOCK_HASH });
    const snap = readJson(path.join(state, 'backlog-plan.snapshot.json'));
    assert.equal(snap.version, 2);
    assert.equal(readJson(path.join(state, 'backlog-progress.json')).fingerprint_version, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS556 PENDING checkpoint with changed params fails closed without execution', async () => {
  const ctx = setupEnvelope({ status: 'PENDING', attempts: 0, planExpected: WRONG_HASH, snapshotExpected: LOCK_HASH });
  const calls = [];
  try {
    const beforeP = shaFile(path.join(ctx.state, 'backlog-progress.json'));
    const beforeS = shaFile(path.join(ctx.state, 'backlog-plan.snapshot.json'));
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
    assert.equal(r.detail, 'PLAN_ITEM_MODIFIED');
    assert.equal(calls.length, 0);
    assert.equal(shaFile(path.join(ctx.state, 'backlog-progress.json')), beforeP);
    assert.equal(shaFile(path.join(ctx.state, 'backlog-plan.snapshot.json')), beforeS);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS556 RUNNING checkpoint is quarantined and not rerun by default', async () => {
  const ctx = setupEnvelope({ status: 'RUNNING', attempts: 1 });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    assert.deepEqual(r.crash_orphans, ['B']);
    const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
    assert.equal(prog.items.B.status, 'BLOCKED');
    assert.equal(prog.items.B.blocker_reason, 'CRASH_DURING_EXECUTION_UNKNOWN');
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS556 RUNNING requeue only with explicit opt-in', async () => {
  const ctx = setupEnvelope({ status: 'RUNNING', attempts: 1 });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls), { requeueRunningOnStart: true });
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].expected_hashes, { [LOCK_REL]: LOCK_HASH });
    assert.equal(readJson(path.join(ctx.state, 'backlog-progress.json')).items.B.last_error, 'WS556_SPY_BLOCKED');
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS556 COMPLETED is preserved on restart and param change rejects without rerun', async () => {
  const ctx = setupEnvelope({ status: 'COMPLETED', attempts: 1 });
  const calls = [];
  try {
    const r1 = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r1.ok, true);
    assert.equal(calls.length, 0);
    assert.equal(readJson(path.join(ctx.state, 'backlog-progress.json')).items.B.status, 'COMPLETED');

    fs.writeFileSync(ctx.planPath, JSON.stringify({ items: [planItem({ expected: WRONG_HASH })] }, null, 2));
    const beforeP = shaFile(path.join(ctx.state, 'backlog-progress.json'));
    const beforeS = shaFile(path.join(ctx.state, 'backlog-plan.snapshot.json'));
    const r2 = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r2.ok, false);
    assert.equal(r2.detail, 'PLAN_ITEM_MODIFIED');
    assert.equal(calls.length, 0);
    assert.equal(shaFile(path.join(ctx.state, 'backlog-progress.json')), beforeP);
    assert.equal(shaFile(path.join(ctx.state, 'backlog-plan.snapshot.json')), beforeS);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS556 UNKNOWN checkpoint is skipped fail-closed', async () => {
  const ctx = setupEnvelope({ status: 'UNKNOWN', attempts: 1 });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    assert.equal(readJson(path.join(ctx.state, 'backlog-progress.json')).items.B.status, 'UNKNOWN');
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS556 FAILED retryable item retries only under unchanged plan', async () => {
  const ctx = setupEnvelope({ status: 'FAILED', attempts: 1 });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].expected_hashes, { [LOCK_REL]: LOCK_HASH });
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS556 CLAIMED backlog progress quarantines by default (fixed in WS557)', async () => {
  const ctx = setupEnvelope({ status: 'CLAIMED', attempts: 1 });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    assert.deepEqual(r.crash_orphans, ['B']);
    const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
    assert.equal(prog.items.B.status, 'BLOCKED');
    assert.equal(prog.items.B.blocker_reason, 'CLAIMED_IN_FLIGHT_QUARANTINED');
    assert.equal(prog.items.B.attempts, 1);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS556 restored stateDir copy and moved plan path preserve COMPLETED without rerun', async () => {
  const ctx = setupEnvelope({ status: 'COMPLETED', attempts: 1 });
  const restoredState = path.join(ctx.dir, 'restored-state');
  fs.cpSync(ctx.state, restoredState, { recursive: true });
  const calls = [];
  try {
    const r1 = await run(restoredState, ctx.planPath, spy(calls));
    assert.equal(r1.ok, true);
    assert.equal(calls.length, 0);

    const movedDir = path.join(ctx.dir, 'moved');
    fs.mkdirSync(movedDir, { recursive: true });
    const movedPlanPath = path.join(movedDir, 'plan.json');
    fs.copyFileSync(ctx.planPath, movedPlanPath);
    const r2 = await run(restoredState, movedPlanPath, spy(calls));
    assert.equal(r2.ok, true);
    assert.equal(calls.length, 0);
    const prog = readJson(path.join(restoredState, 'backlog-progress.json'));
    assert.equal(prog.items.B.status, 'COMPLETED');
    assert.equal(prog.plan_fingerprint, fingerprint(movedPlanPath, [ctx.item]));
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});
