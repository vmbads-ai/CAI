import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { runBacklogLoop } from '../cai-supervisor.mjs';

// WS554 (CAI-GRANT-P2-WS554-SNAPSHOT-CONTINUITY): v2 snapshot envelope +
// progress fingerprint/snapshot versions. Legacy v1 arrays remain readable;
// param-bearing v2 state is rejected by pre-WS47 code because its snapshot
// parser expects an array. No auto-migration is performed.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC_DIR = path.join(ROOT, 'm0.5/project-control');
const OLD_BACKUP = path.join(PC_DIR, 'cai-supervisor.mjs.bak-ws47-20261210T205139');
const OLD_HASH = '79be582ee3fa768b96dc24e029804dbdad2c7f1bd4d7943cacef44ab42439810';
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const LOCK_REL = 'm0.5/approval-broker/src/lock.js';
const LOCK_HASH = 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0';
const WRONG_HASH = 'b'.repeat(64);

const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const snapshotItems = (v) => Array.isArray(v) ? v : v.items;

function baseItem(it) {
  return { id: it.id, title: it.title, deps: it.deps, blocked: !!it.blocked, kind: it.kind, handler: it.handler || null };
}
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
function fingerprint(planPath, items, { legacy = false } = {}) {
  const mapped = items.map(it => {
    const base = baseItem(it);
    if (legacy) return base;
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
function legacyItem(over = {}) {
  const item = normalized(over);
  delete item.expected_hashes;
  delete item.files;
  delete item.test_file;
  return item;
}
function planItem({ title = 'continuity fixture', expected = LOCK_HASH } = {}) {
  return { id: 'B', title, deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: expected } };
}
function setup({ plan, snapshotValue, progress }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws554-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: plan }, null, 2));
  if (snapshotValue !== null && snapshotValue !== undefined) {
    fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify(snapshotValue, null, 2));
  }
  if (progress) fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify(progress, null, 2));
  return { dir, state, planPath };
}
function progressFor(fp, items, extra = {}) {
  return { version: 1, updated_at: new Date().toISOString(), plan_fingerprint: fp, items, ...extra };
}
function run(state, planPath, executor, runFn = runBacklogLoop) {
  return runFn({ authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath, maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, waitingBackoffMs: 1, executor, allowLegacyExecutor: true });
}
function spy(calls, reason = 'WS554_SPY_BLOCKED') {
  return async (item, ctx) => {
    calls.push({ item: { ...item }, stateDir: ctx.stateDir });
    return { ok: false, blocked: true, reason };
  };
}

let oldPromise = null;
const oldRoots = [];
async function loadOld() {
  if (!oldPromise) {
    oldPromise = (async () => {
      assert.equal(shaFile(OLD_BACKUP), OLD_HASH);
      const iso = fs.mkdtempSync(path.join(os.tmpdir(), 'ws554-old-'));
      oldRoots.push(iso);
      const isoM05 = path.join(iso, 'm0.5');
      const isoPc = path.join(isoM05, 'project-control');
      fs.mkdirSync(isoPc, { recursive: true });
      for (const ent of fs.readdirSync(PC_DIR, { withFileTypes: true })) {
        if (!ent.isFile() || !ent.name.endsWith('.mjs') || ent.name === 'cai-supervisor.mjs') continue;
        fs.symlinkSync(path.join(PC_DIR, ent.name), path.join(isoPc, ent.name));
      }
      for (const dir of ['approval-broker', 'cpea-v2', 'redbox-adapter', 'lib', 'r77-distributed']) {
        const src = path.join(ROOT, 'm0.5', dir);
        const dst = path.join(isoM05, dir);
        if (fs.existsSync(src) && !fs.existsSync(dst)) fs.symlinkSync(src, dst, 'dir');
      }
      const copied = path.join(isoPc, 'cai-supervisor.mjs');
      fs.copyFileSync(OLD_BACKUP, copied);
      assert.equal(shaFile(copied), OLD_HASH);
      const mod = await import(pathToFileURL(copied).href);
      return mod.runBacklogLoop;
    })();
  }
  return oldPromise;
}
test.after(() => { for (const d of oldRoots) fs.rmSync(d, { recursive: true, force: true }); });

test('WS554 fresh param-bearing run writes v2 envelope and progress versions', async () => {
  const ctx = setup({ plan: [planItem()], snapshotValue: null, progress: null });
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].item.expected_hashes, { [LOCK_REL]: LOCK_HASH });
    const snap = readJson(path.join(ctx.state, 'backlog-plan.snapshot.json'));
    assert.equal(snap.version, 2);
    assert.equal(snap.snapshot_version, 2);
    assert.equal(snap.fingerprint_version, 2);
    assert.equal(snap.plan_fingerprint, fingerprint(ctx.planPath, snapshotItems(snap)));
    assert.equal(snapshotItems(snap)[0].expected_hashes[LOCK_REL], LOCK_HASH);
    const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
    assert.equal(prog.fingerprint_version, 2);
    assert.equal(prog.snapshot_version, 2);
    assert.equal(prog.plan_fingerprint, snap.plan_fingerprint);
    assert.equal(prog.items.B.status, 'BLOCKED');
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS554 legacy param-less checkpoint is accepted, stamped v2 and not rerun', async () => {
  const snapItem = legacyItem({ id: 'A', title: 'legacy', handler: 'report.only' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws554-legacy-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'legacy', handler: 'report.only' }] }, null, 2));
  fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify([snapItem], null, 2));
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify(progressFor(
    fingerprint(planPath, [snapItem], { legacy: true }),
    { A: { status: 'COMPLETED', attempts: 1, evidence: [], last_error: null, blocker_reason: null } },
  ), null, 2));
  const calls = [];
  try {
    const r = await run(state, planPath, spy(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    const prog = readJson(path.join(state, 'backlog-progress.json'));
    assert.equal(prog.fingerprint_version, 2);
    assert.equal(prog.items.A.status, 'COMPLETED');
    const snap = readJson(path.join(state, 'backlog-plan.snapshot.json'));
    assert.equal(snap.version, 2);
    assert.equal(snapshotItems(snap).length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS554 envelope param mutation and snapshot/progress mismatch fail closed', async () => {
  const first = setup({ plan: [planItem()], snapshotValue: null, progress: null });
  try {
    const r1 = await run(first.state, first.planPath, spy([]));
    assert.equal(r1.ok, true);
    fs.writeFileSync(first.planPath, JSON.stringify({ items: [planItem({ expected: WRONG_HASH })] }, null, 2));
    const beforeP = shaFile(path.join(first.state, 'backlog-progress.json'));
    const beforeS = shaFile(path.join(first.state, 'backlog-plan.snapshot.json'));
    const calls = [];
    const r2 = await run(first.state, first.planPath, spy(calls));
    assert.equal(r2.ok, false);
    assert.equal(r2.detail, 'PLAN_ITEM_MODIFIED');
    assert.equal(calls.length, 0);
    assert.equal(shaFile(path.join(first.state, 'backlog-progress.json')), beforeP);
    assert.equal(shaFile(path.join(first.state, 'backlog-plan.snapshot.json')), beforeS);

    // Tamper envelope fingerprint while also changing a base field: mismatch must win.
    const snap = readJson(path.join(first.state, 'backlog-plan.snapshot.json'));
    snap.plan_fingerprint = 'f'.repeat(64);
    fs.writeFileSync(path.join(first.state, 'backlog-plan.snapshot.json'), JSON.stringify(snap, null, 2));
    fs.writeFileSync(first.planPath, JSON.stringify({ items: [planItem({ title: 'changed title' })] }, null, 2));
    const r3 = await run(first.state, first.planPath, spy(calls));
    assert.equal(r3.ok, false);
    assert.equal(r3.detail, 'SNAPSHOT_PROGRESS_MISMATCH');
    assert.equal(calls.length, 0);
  } finally { fs.rmSync(first.dir, { recursive: true, force: true }); }
});

test('WS554 future progress/snapshot versions fail closed', async () => {
  const item = normalized({ expected_hashes: { [LOCK_REL]: LOCK_HASH } });
  const ctx = setup({
    plan: [planItem()],
    snapshotValue: { version: 99, snapshot_version: 99, fingerprint_version: 99, plan_fingerprint: fingerprint(path.join(os.tmpdir(), 'unused'), [item]), items: [item] },
    progress: progressFor('x', { B: { status: 'PENDING', attempts: 0, evidence: [] } }, { fingerprint_version: 99, snapshot_version: 99 }),
  });
  // Recompute with the real planPath used by the fixture.
  const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
  prog.plan_fingerprint = fingerprint(ctx.planPath, [item]);
  fs.writeFileSync(path.join(ctx.state, 'backlog-progress.json'), JSON.stringify(prog, null, 2));
  const snap = readJson(path.join(ctx.state, 'backlog-plan.snapshot.json'));
  snap.plan_fingerprint = prog.plan_fingerprint;
  fs.writeFileSync(path.join(ctx.state, 'backlog-plan.snapshot.json'), JSON.stringify(snap, null, 2));
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'SNAPSHOT_VERSION_UNSUPPORTED');
    assert.equal(calls.length, 0);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS554 v2 progress with legacy stripped snapshot is explicit downgrade-suspected', async () => {
  const stripped = legacyItem();
  const ctx = setup({
    plan: [planItem()],
    snapshotValue: [stripped],
    progress: progressFor('placeholder', { B: { status: 'PENDING', attempts: 0, evidence: [] } }, { fingerprint_version: 2, snapshot_version: 2 }),
  });
  const prog = readJson(path.join(ctx.state, 'backlog-progress.json'));
  prog.plan_fingerprint = fingerprint(ctx.planPath, [stripped], { legacy: true });
  fs.writeFileSync(path.join(ctx.state, 'backlog-progress.json'), JSON.stringify(prog, null, 2));
  const calls = [];
  try {
    const r = await run(ctx.state, ctx.planPath, spy(calls));
    assert.equal(r.ok, false);
    assert.equal(r.detail, 'SNAPSHOT_DOWNGRADE_SUSPECTED');
    assert.equal(calls.length, 0);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS554 pre-WS47 code rejects v2 envelope but still strips legacy array snapshots', async (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs.bak-ws47-20261210T205139'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const runOld = await loadOld();

  const withParams = normalized({ expected_hashes: { [LOCK_REL]: LOCK_HASH } });
  const envCtx = setup({
    plan: [planItem()],
    snapshotValue: null,
    progress: null,
  });
  try {
    const created = await run(envCtx.state, envCtx.planPath, spy([]));
    assert.equal(created.ok, true);
    const beforeP = shaFile(path.join(envCtx.state, 'backlog-progress.json'));
    const beforeS = shaFile(path.join(envCtx.state, 'backlog-plan.snapshot.json'));
    // Reset the item to PENDING in the fixture progress so eligibility is observable.
    const prog = readJson(path.join(envCtx.state, 'backlog-progress.json'));
    prog.items.B = { status: 'PENDING', attempts: 0, evidence: [], last_error: null, blocker_reason: null };
    fs.writeFileSync(path.join(envCtx.state, 'backlog-progress.json'), JSON.stringify(prog, null, 2));
    const beforeP2 = shaFile(path.join(envCtx.state, 'backlog-progress.json'));
    const calls = [];
    const r = await run(envCtx.state, envCtx.planPath, spy(calls), runOld);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
    assert.equal(calls.length, 0);
    assert.equal(shaFile(path.join(envCtx.state, 'backlog-plan.snapshot.json')), beforeS);
    assert.equal(shaFile(path.join(envCtx.state, 'backlog-progress.json')), beforeP2);
    assert.notEqual(beforeP, beforeP2);
  } finally { fs.rmSync(envCtx.dir, { recursive: true, force: true }); }

  const legacyCtx = setup({
    plan: [planItem()],
    snapshotValue: [withParams],
    progress: null,
  });
  try {
    const legacyProg = progressFor(fingerprint(legacyCtx.planPath, [withParams]), { B: { status: 'PENDING', attempts: 0, evidence: [] } });
    fs.writeFileSync(path.join(legacyCtx.state, 'backlog-progress.json'), JSON.stringify(legacyProg, null, 2));
    const calls = [];
    const r = await run(legacyCtx.state, legacyCtx.planPath, spy(calls), runOld);
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].item.expected_hashes, undefined);
  } finally { fs.rmSync(legacyCtx.dir, { recursive: true, force: true }); }
});

test('WS554 append-only extension from v2 envelope preserves completed item', async () => {
  const ctx = setup({
    plan: [{ id: 'A', title: 'a', handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } }],
    snapshotValue: null,
    progress: null,
  });
  try {
    const calls = [];
    const executor = async (item) => {
      calls.push(item.id);
      if (item.id === 'A') return { ok: false, blocked: true, reason: 'FIXTURE_BLOCKED_A' };
      return { ok: false, blocked: true, reason: 'SHOULD_NOT_RUN_B' };
    };
    const r1 = await run(ctx.state, ctx.planPath, executor);
    assert.equal(r1.ok, true);
    fs.writeFileSync(ctx.planPath, JSON.stringify({ items: [
      { id: 'A', title: 'a', handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } },
      { id: 'B', title: 'b', handler: 'node.test.file', test_file: 'm0.5/project-control/tests/ws554-snapshot-continuity.test.mjs', deps: ['A'] },
    ] }, null, 2));
    const r2 = await run(ctx.state, ctx.planPath, executor);
    assert.equal(r2.ok, true);
    assert.deepEqual(calls, ['A']);
    const snap = readJson(path.join(ctx.state, 'backlog-plan.snapshot.json'));
    assert.equal(snap.version, 2);
    assert.equal(snapshotItems(snap).length, 2);
    assert.equal(snapshotItems(snap)[1].test_file, 'm0.5/project-control/tests/ws554-snapshot-continuity.test.mjs');
    assert.equal(readJson(path.join(ctx.state, 'backlog-progress.json')).items.B.status, 'PENDING');
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});
