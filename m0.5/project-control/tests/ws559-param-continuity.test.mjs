import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { appendCompletionManifest } from '../evidence-retention.mjs';

// WS559 (CAI-GRANT-P2-WS559-PARAM-CONTINUITY): changing handler params on an
// existing checkpoint identity must fail closed in every progress state.
// Snapshot presence is validated even when progress fingerprint matches or
// is absent; a new item id starts with fresh attempts/evidence.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const LOCK_REL = 'm0.5/approval-broker/src/lock.js';
const LOCK_HASH = 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0';
const WRONG_HASH = 'b'.repeat(64);
const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const relPosix = (root, abs) => path.relative(root, abs).split(path.sep).join('/');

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
function normalized(id, over = {}) {
  return {
    id, title: id.toLowerCase(), deps: [], priority: 'P2', risk: 'LOW', kind: 'general',
    handler: 'hashes.verify', task_class: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, acceptance: '', blocked: false,
    blocker_reason: null, max_retries: 2, expected_hashes: { [LOCK_REL]: LOCK_HASH }, ...over,
  };
}
function setup({ planItems, snapshotItems, progressItems, progressFingerprint, writeSnapshot = true, snapshotRaw = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws559-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: planItems }, null, 2));
  if (snapshotRaw !== null) fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), snapshotRaw);
  else if (writeSnapshot) {
    const fp = fingerprint(planPath, snapshotItems);
    fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify({
      version: 2, snapshot_version: 2, fingerprint_version: 2, plan_fingerprint: fp,
      updated_at: '2026-12-10T00:00:00.000Z', items: snapshotItems,
    }, null, 2));
  }
  const fp = progressFingerprint === undefined
    ? fingerprint(planPath, snapshotItems || [])
    : progressFingerprint;
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify({
    version: 1, updated_at: '2026-12-10T00:00:00.000Z', plan_fingerprint: fp,
    fingerprint_version: 2, snapshot_version: 2, items: progressItems,
  }, null, 2));
  return { dir, state, planPath };
}
const onePlan = (expected = LOCK_HASH) => [{ id: 'B', title: 'b', deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: expected } }];
const entry = (status, attempts = 1, over = {}) => ({ status, attempts, evidence: [], last_error: null, blocker_reason: null, ...over });
function run(state, planPath, executor, extra = {}) {
  return runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath,
    maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, waitingBackoffMs: 1, executor, ...extra,
  });
}
function spy(calls) {
  return async (item) => { calls.push({ id: item.id, expected_hashes: item.expected_hashes ? { ...item.expected_hashes } : item.expected_hashes }); return { ok: false, blocked: true, reason: 'WS559_SPY_BLOCKED' }; };
}
function hashesOf(state) {
  return {
    progress: shaFile(path.join(state, 'backlog-progress.json')),
    snapshot: fs.existsSync(path.join(state, 'backlog-plan.snapshot.json')) ? shaFile(path.join(state, 'backlog-plan.snapshot.json')) : null,
  };
}

for (const status of ['PENDING', 'CLAIMED', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED', 'UNKNOWN']) {
  test(`WS559 ${status} + params changed fails closed without dispatch or checkpoint rewrite`, async () => {
    const ctx = setup({
      planItems: onePlan(WRONG_HASH),
      snapshotItems: [normalized('B')],
      progressItems: { B: entry(status, status === 'PENDING' ? 0 : 1) },
    });
    const calls = [];
    try {
      const before = hashesOf(ctx.state);
      const r = await run(ctx.state, ctx.planPath, spy(calls));
      assert.equal(r.ok, false, status);
      assert.equal(r.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN', status);
      assert.equal(r.detail, 'PLAN_ITEM_MODIFIED', status);
      assert.equal(calls.length, 0, status);
      assert.deepEqual(hashesOf(ctx.state), before, status);
      assert.equal(readJson(path.join(ctx.state, 'backlog-progress.json')).items.B.status, status);
    } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
  });
}

test('WS559 params unchanged preserve current eligibility by status', async () => {
  const cases = [
    ['PENDING', 0, 1],
    ['FAILED', 1, 1],
    ['COMPLETED', 1, 0],
    ['BLOCKED', 1, 0],
    ['UNKNOWN', 1, 0],
  ];
  for (const [status, attempts, expectedCalls] of cases) {
    const ctx = setup({ planItems: onePlan(), snapshotItems: [normalized('B')], progressItems: { B: entry(status, attempts) } });
    const calls = [];
    try {
      const r = await run(ctx.state, ctx.planPath, spy(calls));
      assert.equal(r.ok, true, status);
      assert.equal(calls.length, expectedCalls, status);
      if (expectedCalls) assert.deepEqual(calls[0].expected_hashes, { [LOCK_REL]: LOCK_HASH });
    } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
  }
});

test('WS559 new item id does not inherit attempts or completion evidence', async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws559-state-'));
  try {
    const evidenceAbs = path.join(dir, '.cai-backlog-evidence', 'c.log');
    fs.mkdirSync(path.dirname(evidenceAbs), { recursive: true });
    fs.writeFileSync(evidenceAbs, 'completed-evidence');
    const evidenceRel = relPosix(ROOT, evidenceAbs);
    const evidenceHash = shaOf('completed-evidence');
    appendCompletionManifest({
      root: ROOT, stateDir: dir, itemId: 'C',
      evidence: [{ path: evidenceRel, sha256: evidenceHash }], status: 'COMPLETED',
      now: new Date('2026-12-10T00:00:00.000Z'),
    });
    const oldItem = normalized('C');
    const newItem = normalized('D');
    const planPath = path.join(dir, 'plan.json');
    fs.writeFileSync(planPath, JSON.stringify({ items: [
      { id: 'C', title: 'c', deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } },
      { id: 'D', title: 'd', deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } },
    ] }, null, 2));
    const fp = fingerprint(planPath, [oldItem]);
    fs.writeFileSync(path.join(dir, 'backlog-plan.snapshot.json'), JSON.stringify({
      version: 2, snapshot_version: 2, fingerprint_version: 2, plan_fingerprint: fp,
      updated_at: '2026-12-10T00:00:00.000Z', items: [oldItem],
    }, null, 2));
    fs.writeFileSync(path.join(dir, 'backlog-progress.json'), JSON.stringify({
      version: 1, updated_at: '2026-12-10T00:00:00.000Z', plan_fingerprint: fp,
      fingerprint_version: 2, snapshot_version: 2,
      items: { C: entry('COMPLETED', 1, { evidence: [{ path: evidenceRel, sha256: evidenceHash }] }) },
    }, null, 2));
    const calls = [];
    const r = await run(dir, planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.deepEqual(calls.map(c => c.id), ['D']);
    const prog = readJson(path.join(dir, 'backlog-progress.json'));
    assert.equal(prog.items.C.status, 'COMPLETED');
    assert.deepEqual(prog.items.C.evidence, [{ path: evidenceRel, sha256: evidenceHash }]);
    assert.equal(prog.items.D.attempts, 1);
    assert.deepEqual(prog.items.D.evidence, []);
    const manifest = readJson(path.join(dir, 'evidence-manifest.json'));
    assert.deepEqual(manifest.entries.map(e => e.path), [evidenceRel]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS559 snapshot missing with progress fingerprint fails closed', async () => {
  const ctx = setup({
    planItems: onePlan(), snapshotItems: [normalized('B')],
    progressItems: { B: entry('PENDING', 0) }, writeSnapshot: false,
  });
  const calls = [];
  try {
    const before = hashesOf(ctx.state);
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, false);
    assert.equal(r.detail, 'SNAPSHOT_MISSING');
    assert.equal(calls.length, 0);
    assert.deepEqual(hashesOf(ctx.state), before);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS559 corrupt snapshot fails closed even when plan fingerprint matches progress', async () => {
  const ctx = setup({
    planItems: onePlan(), snapshotItems: [normalized('B')],
    progressItems: { B: entry('PENDING', 0) }, snapshotRaw: '{corrupt',
  });
  const calls = [];
  try {
    const before = hashesOf(ctx.state);
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, false);
    assert.equal(r.detail, 'SNAPSHOT_CORRUPT');
    assert.equal(calls.length, 0);
    assert.deepEqual(hashesOf(ctx.state), before);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS559 tampered snapshot items fail closed even when fingerprints match progress', async () => {
  const ctx = setup({
    planItems: onePlan(LOCK_HASH),
    snapshotItems: [normalized('B', { expected_hashes: { [LOCK_REL]: WRONG_HASH } })],
    progressItems: { B: entry('PENDING', 0) },
  });
  // Enrollment fingerprint is reset to the plan fingerprint; only snapshot
  // item identity can reveal the tamper, which the guard must catch.
  const snap = readJson(path.join(ctx.state, 'backlog-plan.snapshot.json'));
  snap.plan_fingerprint = fingerprint(ctx.planPath, [normalized('B')]);
  fs.writeFileSync(path.join(ctx.state, 'backlog-plan.snapshot.json'), JSON.stringify(snap, null, 2));
  const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
  prog.plan_fingerprint = snap.plan_fingerprint;
  fs.writeFileSync(path.join(ctx.state, 'backlog-progress.json'), JSON.stringify(prog, null, 2));
  const calls = [];
  try {
    const before = hashesOf(ctx.state);
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, false);
    assert.equal(r.detail, 'SNAPSHOT_PROGRESS_MISMATCH');
    assert.equal(calls.length, 0);
    assert.deepEqual(hashesOf(ctx.state), before);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS559 legacy snapshot with missing progress fingerprint still guards param changes', async () => {
  const legacy = normalized('B');
  delete legacy.expected_hashes;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws559-legacy-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: onePlan() }, null, 2));
  fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify([legacy], null, 2));
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify({
    version: 1, updated_at: '2026-12-10T00:00:00.000Z', plan_fingerprint: null,
    items: { B: entry('PENDING', 0) },
  }, null, 2));
  const calls = [];
  try {
    const before = hashesOf(state);
    const r = await run(state, planPath, spy(calls));
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
    assert.equal(r.detail, 'PLAN_ITEM_MODIFIED');
    assert.equal(calls.length, 0);
    assert.deepEqual(hashesOf(state), before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
