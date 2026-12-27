import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runBacklogLoop, getBacklogStatus } from '../cai-supervisor.mjs';

// WS557 (CAI-GRANT-P2-WS557-CLAIMED-QUARANTINE): backlog-progress CLAIMED is
// in-flight. It quarantines by default without dispatch/attempt increment;
// only the CLAIMED-specific opt-in may requeue it. Unknown progress statuses
// fail closed before fingerprint/snapshot processing.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const LOCK_REL = 'm0.5/approval-broker/src/lock.js';
const LOCK_HASH = 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0';
const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

function fingerprint(planPath, items) {
  const mapped = items.map(it => {
    const base = { id: it.id, title: it.title, deps: it.deps, blocked: !!it.blocked, kind: it.kind, handler: it.handler || null };
    const hp = {};
    if (it.expected_hashes) {
      const sorted = {};
      for (const k of Object.keys(it.expected_hashes).sort()) sorted[k] = it.expected_hashes[k];
      hp.expected_hashes = sorted;
    }
    return Object.keys(hp).length ? { ...base, handler_params: hp } : base;
  });
  return shaOf(JSON.stringify({ planPath: path.resolve(planPath), items: mapped }));
}
function normalized(over = {}) {
  return {
    id: 'B', title: 'claimed fixture', deps: [], priority: 'P2', risk: 'LOW', kind: 'general',
    handler: 'hashes.verify', task_class: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, acceptance: '', blocked: false,
    blocker_reason: null, max_retries: 2, expected_hashes: { [LOCK_REL]: LOCK_HASH }, ...over,
  };
}
function setup({ items, progressItems }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws557-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items }, null, 2));
  const snapItems = items.map(it => normalized({ id: it.id, title: it.title || 'claimed fixture', deps: it.deps || [], handler: it.handler || 'hashes.verify', expected_hashes: it.expected_hashes || { [LOCK_REL]: LOCK_HASH } }));
  const fp = fingerprint(planPath, snapItems);
  fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify({
    version: 2, snapshot_version: 2, fingerprint_version: 2, plan_fingerprint: fp,
    updated_at: new Date().toISOString(), items: snapItems,
  }, null, 2));
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify({
    version: 1, updated_at: new Date().toISOString(), plan_fingerprint: fp,
    fingerprint_version: 2, snapshot_version: 2, items: progressItems,
  }, null, 2));
  return { dir, state, planPath, snapItems, fp };
}
const oneItem = [{ id: 'B', title: 'claimed fixture', deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } }];
function entry(status, attempts = 1, over = {}) {
  return { status, attempts, evidence: [], last_error: null, blocker_reason: null, ...over };
}
function run(state, planPath, executor, extra = {}) {
  return runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath,
    maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, waitingBackoffMs: 1, executor, ...extra,
  });
}
function spy(calls) {
  return async (item) => { calls.push(item.id); return { ok: false, blocked: true, reason: 'WS557_SPY_BLOCKED' }; };
}

test('WS557 CLAIMED quarantines by default without dispatch or attempt increment', async () => {
  const ctx = setup({ items: oneItem, progressItems: { B: entry('CLAIMED', 1) } });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    assert.deepEqual(r.crash_orphans, ['B']);
    const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
    assert.equal(prog.items.B.status, 'BLOCKED');
    assert.equal(prog.items.B.blocker_reason, 'CLAIMED_IN_FLIGHT_QUARANTINED');
    assert.equal(prog.items.B.last_error, 'CLAIMED_IN_FLIGHT_QUARANTINED');
    assert.equal(prog.items.B.attempts, 1);
    const log = fs.readFileSync(path.join(ctx.state, 'supervisor.log.jsonl'), 'utf8');
    assert.match(log, /BACKLOG_CLAIMED_ORPHAN_QUARANTINED/);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS557 CLAIMED requeues only with CLAIMED-specific opt-in', async () => {
  const wrongOpt = setup({ items: oneItem, progressItems: { B: entry('CLAIMED', 1) } });
  const wrongCalls = [];
  try {
    const r = await run(wrongOpt.state, wrongOpt.planPath, spy(wrongCalls), { requeueRunningOnStart: true });
    assert.equal(r.ok, true);
    assert.equal(wrongCalls.length, 0);
    assert.equal(readJson(path.join(wrongOpt.state, 'backlog-progress.json')).items.B.status, 'BLOCKED');
    assert.equal(readJson(path.join(wrongOpt.state, 'backlog-progress.json')).items.B.attempts, 1);
  } finally { fs.rmSync(wrongOpt.dir, { recursive: true, force: true }); }

  const rightOpt = setup({ items: oneItem, progressItems: { B: entry('CLAIMED', 1) } });
  const rightCalls = [];
  try {
    const r = await run(rightOpt.state, rightOpt.planPath, spy(rightCalls), { requeueClaimedOnStart: true });
    assert.equal(r.ok, true);
    assert.deepEqual(rightCalls, ['B']);
    const prog = readJson(path.join(rightOpt.state, 'backlog-progress.json'));
    assert.equal(prog.items.B.attempts, 2);
    assert.equal(prog.items.B.last_error, 'WS557_SPY_BLOCKED');
    const log = fs.readFileSync(path.join(rightOpt.state, 'supervisor.log.jsonl'), 'utf8');
    assert.match(log, /BACKLOG_CLAIMED_ORPHAN_REQUEUED/);
  } finally { fs.rmSync(rightOpt.dir, { recursive: true, force: true }); }
});

test('WS557 RUNNING quarantine and requeueRunning opt-in are unchanged and separate', async () => {
  const def = setup({ items: oneItem, progressItems: { B: entry('RUNNING', 1) } });
  const defCalls = [];
  try {
    const r = await run(def.state, def.planPath, spy(defCalls), { requeueClaimedOnStart: true });
    assert.equal(r.ok, true);
    assert.equal(defCalls.length, 0);
    assert.equal(readJson(path.join(def.state, 'backlog-progress.json')).items.B.blocker_reason, 'CRASH_DURING_EXECUTION_UNKNOWN');
  } finally { fs.rmSync(def.dir, { recursive: true, force: true }); }

  const opt = setup({ items: oneItem, progressItems: { B: entry('RUNNING', 1) } });
  const optCalls = [];
  try {
    const r = await run(opt.state, opt.planPath, spy(optCalls), { requeueRunningOnStart: true });
    assert.equal(r.ok, true);
    assert.deepEqual(optCalls, ['B']);
    assert.equal(readJson(path.join(opt.state, 'backlog-progress.json')).items.B.attempts, 2);
  } finally { fs.rmSync(opt.dir, { recursive: true, force: true }); }
});

test('WS557 dependent of CLAIMED does not run after quarantine', async () => {
  const items = [
    { id: 'A', title: 'a', deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } },
    { id: 'B', title: 'b', deps: ['A'], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } },
  ];
  const ctx = setup({ items, progressItems: { A: entry('CLAIMED', 1), B: entry('PENDING', 0) } });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
    assert.equal(prog.items.A.status, 'BLOCKED');
    assert.equal(prog.items.B.status, 'PENDING');
    assert.equal(prog.items.B.attempts, 0);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS557 invalid backlog progress statuses and shapes fail closed', async () => {
  const cases = [
    { B: entry('BOGUS', 0) },
    { B: entry('claimed', 0) },
    { B: { attempts: 0, evidence: [] } },
    { B: entry('PENDING', -1) },
    { B: entry('PENDING', 1.5) },
    { B: entry('PENDING', '1') },
    { B: entry('PENDING', 0, { evidence: {} }) },
    { B: 'PENDING' },
  ];
  for (const progressItems of cases) {
    const ctx = setup({ items: oneItem, progressItems });
    const calls = [];
    try {
      const before = shaFile(path.join(ctx.state, 'backlog-progress.json'));
      const r = await run(ctx.state, ctx.planPath, spy(calls));
      assert.equal(r.ok, false, JSON.stringify(progressItems));
      assert.equal(r.reason, 'PROGRESS_CORRUPT');
      assert.ok(Array.isArray(r.invalid_statuses) && r.invalid_statuses.length >= 1);
      assert.equal(calls.length, 0);
      assert.equal(shaFile(path.join(ctx.state, 'backlog-progress.json')), before);
    } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
  }
});

test('WS557 valid backlog progress vocabulary remains executable only where eligible', async () => {
  const cases = [
    ['PENDING', 0, 1],
    ['FAILED', 1, 1],
    ['COMPLETED', 1, 0],
    ['BLOCKED', 1, 0],
    ['SKIPPED', 0, 0],
    ['FAILED_MAX_RETRIES', 2, 0],
    ['UNKNOWN', 1, 0],
  ];
  for (const [status, attempts, expectedCalls] of cases) {
    const ctx = setup({ items: oneItem, progressItems: { B: entry(status, attempts) } });
    const calls = [];
    try {
      const r = await run(ctx.state, ctx.planPath, spy(calls));
      assert.equal(r.ok, true, status);
      assert.equal(calls.length, expectedCalls, status);
    } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
  }
});

test('WS557 getBacklogStatus surfaces invalid progress statuses', async () => {
  const ctx = setup({ items: oneItem, progressItems: { B: entry('NOPE', 0) } });
  try {
    const st = getBacklogStatus({ root: ROOT, stateDir: ctx.state, planPath: ctx.planPath });
    assert.equal(st.progress_corrupt, true);
    assert.equal(st.corrupt_reason, 'PROGRESS_CORRUPT');
    assert.equal(st.invalid_statuses[0].id, 'B');
    assert.equal(st.invalid_statuses[0].status, 'NOPE');
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});
