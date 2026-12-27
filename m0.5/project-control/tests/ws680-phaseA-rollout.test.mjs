// WS680 (CAI-WORK-680-PHASE-A-ROLLOUT): candidate-patch verification.
// Applies patches/ws680-phasea-record-rollout.patch to a COPY of the
// project-control tree in a temp dir and exercises the patched supervisor
// and autonomous-coding cycle there. The repo sources, the live plugin and
// the production experience store are never touched by this test.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeEvidence as ws44Evidence } from './helpers/ws44-evidence.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PATCH = path.join(ROOT, 'm0.5/project-control/patches/ws680-phasea-record-rollout.patch');
const ADMIN = path.join(ROOT, 'm0.5/project-control/local-experience-store-admin.mjs');
const PROD_STORE_DIR = path.join(os.homedir(), '.local/share/cai/experience');
const SHA = 'a'.repeat(64);
const NOW = '2026-12-13T00:00:00.000Z';
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// WS1001b: baseline supervisor lay tu commit lich su rieng tu 99648f1;
// cay public lich su sach khong co commit do thi bo qua co ly do (mau
// WS998b), cay rieng tu van kiem day du.
const BASELINE_PRESENT = spawnSync("git", ["-C", ROOT, "cat-file", "-e",
  "99648f148663628b414348eed9e5ad8e589a3934^{commit}"], { encoding: "utf8" }).status === 0;
const ws680test = (name, fn) => test(name,
  { skip: BASELINE_PRESENT ? false : "WS1001_SKIP_PRIVATE_BASELINE: public clean-history tree has no private baseline commit 99648f1; runs on the private tree" }, fn);

let treeRoot = null;
let sup = null;
let supBase = null;
let auto = null;
let adaptive = null;
let snapMod = null;
let coreMod = null;
let prodStoreExistedBefore = false;

before(async (t) => {
  if (!BASELINE_PRESENT) return;
  const srcPC = path.join(ROOT, 'm0.5/project-control');
  prodStoreExistedBefore = fs.existsSync(PROD_STORE_DIR);
  // WS691: candidate is applied to the repo and evolved further (WS688/689
  // dispatch policy); exercise repo modules directly. The baseline below
  // is still built by reverse-applying the final patch to a copy.
  sup = await import('../cai-supervisor.mjs');
  auto = await import('../autonomous-coding.mjs');
  adaptive = await import('../adaptive-experience.mjs');
  snapMod = await import('../model-snapshot-pipeline.mjs');
  coreMod = await import('../shared-model-core.mjs');
  // WS684: repo supervisor is now patched; build the baseline by
  // reverse-applying the final patch to a second copy.
  const baseRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-baseline-'));
  t.after(() => fs.rmSync(baseRoot, { recursive: true, force: true }));
  const basePC = path.join(baseRoot, 'm0.5/project-control');
  fs.mkdirSync(path.join(baseRoot, 'm0.5'), { recursive: true });
  fs.cpSync(srcPC, basePC, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(srcPC, src);
      if (rel.startsWith('tests') || rel.startsWith('patches')) return false;
      if (rel.includes('.bak-')) return false;
      if (rel === 'supervisor-state' || rel.startsWith(`supervisor-state${path.sep}`)) return false;
      if (rel === 'TASK-LEDGER.json') return false;
      return true;
    },
  });
  for (const sub of ['lib', 'approval-broker', 'cpea-v2', 'r72-distributed', 'r77-distributed', 'redbox-adapter']) {
    const srcSub = path.join(ROOT, 'm0.5', sub);
    if (fs.existsSync(srcSub)) fs.cpSync(srcSub, path.join(baseRoot, 'm0.5', sub), { recursive: true });
  }
  // WS691: baseline supervisor = pre-candidate version from git history
  // (99648f1 tree), written over the copied tree. Reverse-applying any
  // candidate patch no longer matches because WS688-691 evolved the file.
  const baseSrc = spawnSync('git', ['-C', ROOT, 'show', '99648f148663628b414348eed9e5ad8e589a3934:m0.5/project-control/cai-supervisor.mjs'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(baseSrc.status, 0, `git show baseline supervisor must succeed: ${baseSrc.stderr}`);
  assert.ok(baseSrc.stdout.length > 10000, 'baseline supervisor content looks truncated');
  fs.writeFileSync(path.join(basePC, 'cai-supervisor.mjs'), baseSrc.stdout);
  supBase = await import(pathToFileURL(path.join(basePC, 'cai-supervisor.mjs')).href);
});

after(() => {
  if (treeRoot) fs.rmSync(treeRoot, { recursive: true, force: true });
});

// ---------- supervisor (patched tree) ----------

async function supervisorRun(mod, extra, t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateDir = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [
    { id: 'A', title: 'a', deps: [], priority: 'P1' },
    { id: 'B', title: 'b', deps: [], priority: 'P1' },
  ] }));
  const calls = [];
  const store = path.join(dir, 'experience-log.jsonl');
  const r = await mod.runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS680_STUB' }),
    root: ROOT, stateDir, planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 10,
    executor: async (item) => { calls.push(item.id); return { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence(`done:${item.id}`)] }; },
    ...(extra.store ? { experienceStore: store, experienceMode: extra.mode } : {}),
    ...(extra.modeOnly ? { experienceMode: extra.mode } : {}),
  });
  return { r, calls, store, exists: fs.existsSync(store) };
}

ws680test('WS680 supervisor RECORD parity: same execution as OFF, entries appended, nothing authorized', async (t) => {
  const off = await supervisorRun(sup, { store: true, mode: 'OFF' }, t);
  const rec = await supervisorRun(sup, { store: true, mode: 'RECORD' }, t);
  assert.equal(off.r.ok, true);
  assert.equal(rec.r.ok, true);
  assert.deepEqual(rec.calls, off.calls, 'RECORD must not change executor calls');
  assert.equal(off.exists, false, 'OFF must not create the store');
  assert.equal(rec.exists, true, 'RECORD must create/append the store');
  assert.equal(rec.r.experienceStore?.mode, 'RECORD');
  assert.equal(rec.r.experienceStore?.gate?.reason, 'HEALTH_OK');
  const entries = adaptive.loadExperiences(rec.store).entries;
  assert.ok(entries.length >= 2, `expected >=2 entries, got ${entries.length}`);
  assert.equal(rec.r.experienceStore?.authorization, undefined);
});

ws680test('WS680 supervisor F1: explicit RECORD without store fails closed visibly (baseline was silent)', async (t) => {
  const patched = await supervisorRun(sup, { modeOnly: true, mode: 'RECORD' }, t);
  assert.equal(patched.r.ok, true, 'loop still completes');
  assert.deepEqual(patched.calls, ['A', 'B']);
  assert.equal(patched.r.experienceStore?.ok, false);
  assert.equal(patched.r.experienceStore?.reason, 'STORE_PATH_REQUIRED');
  assert.equal(patched.r.experienceStore?.mode, 'RECORD');
  assert.equal(patched.r.experienceStore?.gate?.write, false);
  assert.equal(patched.exists, false);
  const baseline = await supervisorRun(supBase, { modeOnly: true, mode: 'RECORD' }, t);
  assert.equal(baseline.r.experienceStore, undefined, 'baseline defect: explicit mode without store was silently ignored');
});

ws680test('WS680 supervisor CLI: explicit mode without store exits 2 before any loop', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plan = path.join(dir, 'plan.json');
  fs.writeFileSync(plan, JSON.stringify({ items: [] }));
  const patchedCli = path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs');
  const bad = spawnSync(process.execPath, [patchedCli, 'backlog-run', '--plan', plan, '--experience-mode', 'RECORD'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /STORE_PATH_REQUIRED/);
  const badMode = spawnSync(process.execPath, [patchedCli, 'backlog-run', '--plan', plan, '--experience-mode', 'BOGUS', '--experience-store', path.join(dir, 's.jsonl')], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(badMode.status, 2, badMode.stdout + badMode.stderr);
  assert.match(badMode.stdout, /INVALID_EXPERIENCE_MODE/);
});

// ---------- autonomous coding cycle (patched tree) ----------

async function makeCycleFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws680-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const snapEntry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test'), cap('report')],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: coreMod.fingerprintSharedEntry(snapEntry), cost_source: 'fixture:ws680' }];
  const built = snapMod.buildVerifiedSnapshot({ registryEntries: [snapEntry], pins, evidenceRoot: ws, createdAt: NOW });
  assert.equal(built.ok, true);
  return {
    ws,
    snapEntry,
    pins,
    common: {
      root: repo,
      workspace: path.join(ws, 'run'),
      task: { id: 'WS680-1', title: 'Fix the failing add() bug', description: 'add returns a-b; tests fail.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' },
      snapshot: built.envelope,
      snapshotConsumeOpts: { registryEntries: [snapEntry], pins, evidenceRoot: ws },
      modelRunner: async ({ workdir }) => { fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n'); return { exitCode: 0 }; },
      authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS680_FIXTURE_STUB' }),
      policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
    },
  };
}

ws680test('WS680 cycle RECORD parity: verdict unchanged, VERIFIED entry appended, OFF creates nothing', async (t) => {
  const { ws, common } = await makeCycleFixture(t);
  const storeOff = path.join(ws, 'off.jsonl');
  const offReport = await auto.runAutonomousCodingCycle({ ...common, workspace: path.join(ws, 'run-off'), experienceOpts: { mode: 'OFF', store: storeOff, entries: [] } });
  assert.equal(offReport.status, 'DONE_VERIFIED');
  assert.equal(fs.existsSync(storeOff), false, 'OFF must not create the store');

  const storeRec = path.join(ws, 'record.jsonl');
  const recReport = await auto.runAutonomousCodingCycle({ ...common, workspace: path.join(ws, 'run-rec'), experienceOpts: { mode: 'RECORD', store: storeRec, entries: [], nowIso: NOW } });
  assert.equal(recReport.status, 'DONE_VERIFIED', 'RECORD must not change the verdict');
  assert.equal(fs.existsSync(storeRec), true);
  const entries = adaptive.loadExperiences(storeRec).entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].quality, 'VERIFIED');
  assert.equal(entries[0].outcome, 'DONE_VERIFIED');
});

ws680test('WS680 cycle F1: explicit RECORD without store is visible fail-closed, cycle still completes', async (t) => {
  const { common } = await makeCycleFixture(t);
  const report = await auto.runAutonomousCodingCycle({ ...common, experienceOpts: { mode: 'RECORD', entries: [] } });
  assert.equal(report.status, 'DONE_VERIFIED');
  assert.equal(report.experience?.store?.ok, false);
  assert.equal(report.experience?.store?.reason, 'STORE_PATH_REQUIRED');
  assert.equal(report.experience?.store?.mode, 'RECORD');
  assert.equal(report.experience?.store?.gate?.write, false);
});

ws680test('WS680 cycle F2: store failure report keeps mode and gate (behavioral + patched-source proof)', async (t) => {
  const { ws, common } = await makeCycleFixture(t);
  const dirAsStore = path.join(ws, 'a-directory');
  fs.mkdirSync(dirAsStore, { recursive: true });
  const report = await auto.runAutonomousCodingCycle({ ...common, experienceOpts: { mode: 'RECORD', store: dirAsStore, entries: [] } });
  assert.equal(report.experience?.store?.mode, 'RECORD');
  assert.equal(report.experience?.store?.gate?.reason, 'STORE_BLOCKED');
  // Catch-path proof in the patched source: STORE_LOAD_ERROR report must
  // carry mode+gate for explicit modes.
  const src = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs'), 'utf8');
  const catchIdx = src.indexOf("reason: 'STORE_LOAD_ERROR'");
  assert.ok(catchIdx >= 0);
  const window = src.slice(catchIdx, catchIdx + 400);
  assert.match(window, /mode: cycleModeInfo\.mode, gate: experienceGate/);
});

ws680test('WS680 autonomous CLI: explicit RECORD without store exits 2 BLOCKED before any cycle', async (t) => {
  const { ws, snapEntry, pins } = await makeCycleFixture(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-autocli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const taskFile = path.join(dir, 'task.json');
  fs.writeFileSync(taskFile, JSON.stringify({ id: 'T1', title: 'x', description: 'y', files: [], testCommand: 'node --test', acceptance: '' }));
  const entriesFile = path.join(dir, 'entries.json');
  fs.writeFileSync(entriesFile, JSON.stringify({ entries: [snapEntry], pins, evidenceRoot: ws }));
  const cli = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
  const r = spawnSync(process.execPath, [cli, '--task', taskFile, '--workspace', dir, '--model-ref', 'prov/coder-a', '--snapshot-entries', entriesFile, '--experience-mode', 'RECORD'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /BLOCKED --experience-store/);
});

// ---------- store admin ----------

function admin(args, t) {
  return spawnSync(process.execPath, [ADMIN, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
}

ws680test('WS680 admin: init dry-run creates nothing; --apply creates 0700/0600; health exit 0', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-admin-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'store');
  const dry = JSON.parse(admin(['init', '--dir', dir], t).stdout);
  assert.equal(dry.dryRun, true);
  assert.equal(fs.existsSync(dir), false, 'dry-run must create nothing');
  const applied = JSON.parse(admin(['init', '--dir', dir, '--apply'], t).stdout);
  assert.equal(applied.ok, true);
  assert.equal(applied.dirModeAfter, '700');
  assert.equal(applied.fileModeAfter, '600');
  const health = admin(['health', '--dir', dir], t);
  assert.equal(health.status, 0);
  assert.equal(JSON.parse(health.stdout).status, 'EMPTY');
});

ws680test('WS680 admin: backup/restore round-trip preserves evidence byte-for-byte', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws680-admin2-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'store');
  assert.equal(admin(['init', '--dir', dir, '--apply'], t).status, 0);
  const file = path.join(dir, 'experience-log.jsonl');
  const mk = (n) => ({ taskType: 'CODING', modelRef: 'prov/coder-a', capabilities: ['read'], outcome: 'DONE_VERIFIED', evidenceSha256: n.toString(16).padStart(64, '0'), at: NOW, source: 'ws680-test' });
  adaptive.appendExperiences(file, [mk(1), mk(2)], { nowIso: NOW });
  const beforeSha = shaFile(file);
  const backup = JSON.parse(admin(['backup', '--dir', dir], t).stdout);
  assert.equal(backup.ok, true);
  assert.equal(backup.sha256, beforeSha);
  assert.equal(shaFile(backup.dest), beforeSha);
  fs.appendFileSync(file, '{"tampered":true}\n');
  assert.notEqual(shaFile(file), beforeSha);
  const dryRestore = JSON.parse(admin(['restore', '--dir', dir, '--from', backup.dest], t).stdout);
  assert.equal(dryRestore.dryRun, true);
  assert.notEqual(shaFile(file), beforeSha, 'dry-run restore must not write');
  const applied = JSON.parse(admin(['restore', '--dir', dir, '--from', backup.dest, '--apply'], t).stdout);
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(shaFile(file), beforeSha, 'restore must reproduce the snapshot byte-for-byte');
  assert.equal(JSON.parse(admin(['health', '--dir', dir], t).stdout).status, 'READY');
});

ws680test('WS680 governance: no production store created by this test; live plugin untouched', () => {
  assert.equal(fs.existsSync(PROD_STORE_DIR), prodStoreExistedBefore, 'production experience store must be untouched by WS680 tests');
  const live = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
  if (fs.existsSync(live)) {
    assert.equal(shaFile(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  }
});
