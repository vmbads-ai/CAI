import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { runBacklogLoop as runCurrentBacklogLoop } from '../cai-supervisor.mjs';

// WS552 (CAI-GRANT-TEST-WS552-DOWNGRADE): run the exact pre-WS47 supervisor
// backup in an isolated /tmp copy against fixture stateDirs only. A spy
// executor is used; the real backlog executor is never invoked.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC_DIR = path.join(ROOT, 'm0.5/project-control');
const OLD_BACKUP = path.join(PC_DIR, 'cai-supervisor.mjs.bak-ws47-20261210T205139');
const OLD_HASH = '79be582ee3fa768b96dc24e029804dbdad2c7f1bd4d7943cacef44ab42439810';
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const CORRECT_HASH = 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0';
const WRONG_HASH = 'b'.repeat(64);

const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

function canonicalParams(it) {
  const p = {};
  if (typeof it.test_file === 'string') p.test_file = it.test_file;
  if (Array.isArray(it.files)) p.files = it.files.map(String);
  if (it.expected_hashes && typeof it.expected_hashes === 'object' && !Array.isArray(it.expected_hashes)) {
    const sorted = {};
    for (const k of Object.keys(it.expected_hashes).sort()) sorted[k] = String(it.expected_hashes[k]);
    p.expected_hashes = sorted;
  }
  return p;
}
function baseFingerprintItem(it) {
  return { id: it.id, title: it.title, deps: it.deps, blocked: !!it.blocked, kind: it.kind, handler: it.handler || null };
}
function oldFingerprint(planPath, items) {
  return shaOf(JSON.stringify({ planPath: path.resolve(planPath), items: items.map(baseFingerprintItem) }));
}
function currentFingerprint(planPath, items) {
  const mapped = items.map(it => {
    const base = baseFingerprintItem(it);
    const hp = canonicalParams(it);
    return Object.keys(hp).length ? { ...base, handler_params: hp } : base;
  });
  return shaOf(JSON.stringify({ planPath: path.resolve(planPath), items: mapped }));
}

let oldSupervisorPromise = null;
let oldIsoRoots = [];
async function loadOldSupervisor() {
  if (!oldSupervisorPromise) {
    oldSupervisorPromise = (async () => {
      assert.equal(shaFile(OLD_BACKUP), OLD_HASH, 'pre-WS47 backup hash mismatch');
      const iso = fs.mkdtempSync(path.join(os.tmpdir(), 'ws552-old-'));
      oldIsoRoots.push(iso);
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
  return oldSupervisorPromise;
}
test.after(() => {
  for (const dir of oldIsoRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function normalizedItem(over = {}) {
  return {
    id: 'B', title: 'downgrade fixture', deps: [], priority: 'P2', risk: 'LOW', kind: 'general',
    handler: 'hashes.verify', task_class: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, acceptance: '', blocked: false,
    blocker_reason: null, max_retries: 2, ...over,
  };
}
function planItem({ title = 'downgrade fixture', expected = CORRECT_HASH } = {}) {
  return {
    id: 'B', title, deps: [], handler: 'hashes.verify',
    expected_hashes: { 'm0.5/approval-broker/src/lock.js': expected },
  };
}
function setupState({ title = 'downgrade fixture', planExpected = CORRECT_HASH, snapshotExpected = CORRECT_HASH, snapshotTitle = 'downgrade fixture', status = 'PENDING' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws552-case-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [planItem({ title, expected: planExpected })] }, null, 2));
  const snapshotItem = normalizedItem({ title: snapshotTitle, expected_hashes: { 'm0.5/approval-broker/src/lock.js': snapshotExpected } });
  fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify([snapshotItem], null, 2));
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify({
    version: 1,
    updated_at: new Date().toISOString(),
    plan_fingerprint: currentFingerprint(planPath, [snapshotItem]),
    items: { B: { status, attempts: status === 'COMPLETED' ? 1 : 0, evidence: [], last_error: null, blocker_reason: null } },
  }, null, 2));
  return { dir, state, planPath, snapshotItem };
}
function spyExecutor(calls) {
  return async (item, ctx) => {
    calls.push({ item: { ...item, expected_hashes: item.expected_hashes ? { ...item.expected_hashes } : item.expected_hashes }, ctx: { root: ctx.root, stateDir: ctx.stateDir } });
    return { ok: false, blocked: true, reason: 'WS552_SPY_BLOCKED' };
  };
}
function runWith(runFn, state, planPath, executor) {
  return runFn({ authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath, maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, executor });
}

test('WS552 old code strips handler params from a WS47 snapshot and still reaches executor eligibility', async (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs.bak-ws47-20261210T205139'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const runOld = await loadOldSupervisor();
  const ctx = setupState();
  const calls = [];
  try {
    const beforeFp = readJson(path.join(ctx.state, 'backlog-progress.json')).plan_fingerprint;
    assert.equal(beforeFp, currentFingerprint(ctx.planPath, [ctx.snapshotItem]));
    const r = await runWith(runOld, ctx.state, ctx.planPath, spyExecutor(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].item.expected_hashes, undefined);
    assert.equal(calls[0].item.files, undefined);
    assert.equal(calls[0].ctx.stateDir, ctx.state);
    const snapshot = readJson(path.join(ctx.state, 'backlog-plan.snapshot.json'));
    assert.equal(snapshot[0].expected_hashes, undefined);
    const progress = readJson(path.join(ctx.state, 'backlog-progress.json'));
    assert.equal(progress.items.B.status, 'BLOCKED');
    assert.equal(progress.items.B.last_error, 'WS552_SPY_BLOCKED');
    assert.equal(progress.plan_fingerprint, oldFingerprint(ctx.planPath, [ctx.snapshotItem]));
    assert.notEqual(progress.plan_fingerprint, beforeFp);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS552 old code does not detect handler-param mutation that current code rejects', async (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs.bak-ws47-20261210T205139'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const runOld = await loadOldSupervisor();

  const currentCtx = setupState({ planExpected: WRONG_HASH, snapshotExpected: CORRECT_HASH });
  const currentCalls = [];
  try {
    const beforeProgress = shaFile(path.join(currentCtx.state, 'backlog-progress.json'));
    const beforeSnapshot = shaFile(path.join(currentCtx.state, 'backlog-plan.snapshot.json'));
    const r = await runWith(runCurrentBacklogLoop, currentCtx.state, currentCtx.planPath, spyExecutor(currentCalls));
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
    assert.equal(r.detail, 'PLAN_ITEM_MODIFIED');
    assert.equal(currentCalls.length, 0);
    assert.equal(shaFile(path.join(currentCtx.state, 'backlog-progress.json')), beforeProgress);
    assert.equal(shaFile(path.join(currentCtx.state, 'backlog-plan.snapshot.json')), beforeSnapshot);
  } finally { fs.rmSync(currentCtx.dir, { recursive: true, force: true }); }

  const oldCtx = setupState({ planExpected: WRONG_HASH, snapshotExpected: CORRECT_HASH });
  const oldCalls = [];
  try {
    const r = await runWith(runOld, oldCtx.state, oldCtx.planPath, spyExecutor(oldCalls));
    assert.equal(r.ok, true, 'old code should silently accept the stripped-param plan');
    assert.equal(oldCalls.length, 1);
    assert.equal(oldCalls[0].item.expected_hashes, undefined);
    assert.equal(readJson(path.join(oldCtx.state, 'backlog-progress.json')).items.B.status, 'BLOCKED');
  } finally { fs.rmSync(oldCtx.dir, { recursive: true, force: true }); }
});

test('WS552 old code still rejects a base-field mutation on a param-bearing snapshot', async (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs.bak-ws47-20261210T205139'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const runOld = await loadOldSupervisor();
  const ctx = setupState({ title: 'changed title', planExpected: CORRECT_HASH, snapshotExpected: CORRECT_HASH, snapshotTitle: 'downgrade fixture' });
  const calls = [];
  try {
    const r = await runWith(runOld, ctx.state, ctx.planPath, spyExecutor(calls));
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN');
    assert.equal(r.detail, 'PLAN_ITEM_MODIFIED');
    assert.equal(calls.length, 0);
  } finally { fs.rmSync(ctx.dir, { recursive: true, force: true }); }
});

test('WS552 old code accepts param-less completed checkpoint without rerunning', async (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs.bak-ws47-20261210T205139'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const runOld = await loadOldSupervisor();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws552-paramless-'));
  const state = path.join(dir, 'state');
  fs.mkdirSync(state, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  const snapshotItem = normalizedItem({ id: 'A', title: 'legacy', handler: 'report.only' });
  delete snapshotItem.expected_hashes;
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'legacy', handler: 'report.only' }] }, null, 2));
  fs.writeFileSync(path.join(state, 'backlog-plan.snapshot.json'), JSON.stringify([snapshotItem], null, 2));
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify({
    version: 1,
    updated_at: new Date().toISOString(),
    plan_fingerprint: oldFingerprint(planPath, [snapshotItem]),
    items: { A: { status: 'COMPLETED', attempts: 1, evidence: [], last_error: null, blocker_reason: null } },
  }, null, 2));
  const calls = [];
  try {
    const r = await runWith(runOld, state, planPath, spyExecutor(calls));
    assert.equal(r.ok, true);
    assert.equal(calls.length, 0);
    assert.equal(readJson(path.join(state, 'backlog-progress.json')).items.A.status, 'COMPLETED');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
