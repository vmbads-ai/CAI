// WS678 (CAI-WORK-678 ADAPTIVE EXPERIENCE CONTROLLED ROLLOUT PREPARATION):
// three simple modes (OFF default / RECORD / ADAPTIVE) with an explicit
// health gate, wired into every lifecycle caller without a config framework.
// Legacy callers (no `mode` declared) keep their WS675–677 semantics byte for
// byte, OFF never touches the store, and production stays OFF until the Owner
// approves Phase A. Nothing here grants dispatch or mutates live config.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  appendExperiences, loadExperiences, inspectExperienceStore,
  EXPERIENCE_STORE_MAX_BYTES, EXPERIENCE_STORE_FILE_DEFAULT,
  resolveExperienceMode, evaluateExperienceGate, experienceRolloutSnapshot,
} from '../adaptive-experience.mjs';
import { planFromState } from '../self-planner.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { runCodingCoordinatorCycle } from '../local-coding-loop.mjs';
import { runAutonomousCodingCycle } from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { makeEvidence as ws44Evidence } from './helpers/ws44-evidence.mjs';

const NOW = '2026-12-13T00:00:00.000Z';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const shaHex = (n) => n.toString(16).padStart(64, '0');
const mkExp = (over = {}) => ({
  taskType: 'CODING', modelRef: 'prov/coder-a', capabilities: ['read', 'write', 'test'],
  outcome: 'DONE_VERIFIED', evidenceSha256: shaHex(1), at: NOW, source: 'ws678-test', ...over,
});
const mkBig = (dir) => {
  const p = path.join(dir, 'big.jsonl');
  fs.writeFileSync(p, '');
  fs.truncateSync(p, EXPERIENCE_STORE_MAX_BYTES + 1);
  return p;
};
const plannerState = { ledger: { tasks: [] }, progress: { items: {} }, candidates: null, gate: null, blockers: '' };
const plannerGoals = [{ id: 'g678', title: 'WS678 goal', acceptance: 'a' }];

test('WS678 modes: default OFF/LEGACY resolution, fail-closed typo, health gate matrix', () => {
  // No opts / no store => null: the caller is completely untouched.
  assert.equal(resolveExperienceMode(null), null);
  assert.equal(resolveExperienceMode({}), null);
  assert.equal(resolveExperienceMode({ entries: [], nowIso: NOW }), null);
  // Store without a declared mode => LEGACY (WS675–677 semantics exactly).
  const legacy = resolveExperienceMode({ store: '/tmp/legacy.jsonl' });
  assert.equal(legacy.mode, 'LEGACY');
  assert.equal(legacy.readEnabled, true);
  assert.equal(legacy.writeEnabled, true);
  // Explicit modes (case-insensitive), default OFF for anything not listed.
  const off = resolveExperienceMode({ store: '/tmp/x.jsonl', mode: 'OFF' });
  assert.equal(off.mode, 'OFF');
  assert.equal(off.readEnabled, false);
  assert.equal(off.writeEnabled, false);
  assert.equal(off.hintsEnabled, false);
  const rec = resolveExperienceMode({ store: '/tmp/x.jsonl', mode: 'record' });
  assert.equal(rec.mode, 'RECORD');
  assert.equal(rec.writeEnabled, true);
  assert.equal(rec.hintsEnabled, false);
  assert.equal(rec.preferenceEnabled, false);
  const ad = resolveExperienceMode({ store: '/tmp/x.jsonl', mode: 'ADAPTIVE' });
  assert.equal(ad.mode, 'ADAPTIVE');
  assert.equal(ad.hintsEnabled, true);
  assert.equal(ad.preferenceEnabled, true);
  // A declared but INVALID mode fails CLOSED to OFF — never silently legacy.
  const typo = resolveExperienceMode({ store: '/tmp/x.jsonl', mode: 'ADAPTIIV' });
  assert.equal(typo.mode, 'OFF');
  assert.equal(typo.invalidMode, 'ADAPTIIV');
  assert.equal(typo.writeEnabled, false);
  // One shared store path for every component without a config framework.
  const dirStore = resolveExperienceMode({ mode: 'RECORD' }, { defaultStoreDir: '/srv/cai-state' });
  assert.equal(dirStore.store, path.resolve('/srv/cai-state', EXPERIENCE_STORE_FILE_DEFAULT));
  // Health gate matrix.
  const ready = { status: 'READY' };
  const degraded = { status: 'DEGRADED' };
  const blocked = { status: 'BLOCKED' };
  assert.equal(evaluateExperienceGate(null, null).reason, 'NO_OPTS');
  assert.equal(evaluateExperienceGate(off, ready).reason, 'MODE_OFF');
  assert.equal(evaluateExperienceGate(off, ready).write, false);
  const gAdBlocked = evaluateExperienceGate(ad, blocked);
  assert.equal(gAdBlocked.allowed, false);
  assert.equal(gAdBlocked.reason, 'STORE_BLOCKED');
  assert.equal(gAdBlocked.read, false);
  assert.equal(gAdBlocked.write, false);
  assert.equal(gAdBlocked.hints, false);
  const gRecDeg = evaluateExperienceGate(rec, degraded);
  assert.equal(gRecDeg.allowed, true, 'degraded store still records');
  assert.equal(gRecDeg.write, true);
  assert.equal(gRecDeg.hints, false);
  assert.equal(gRecDeg.preference, false);
  assert.equal(gRecDeg.reason, 'DEGRADED_RECORD_ONLY');
  const gAdReady = evaluateExperienceGate(ad, ready);
  assert.equal(gAdReady.hints, true);
  assert.equal(gAdReady.write, true);
  assert.equal(gAdReady.reason, 'HEALTH_OK');
  // LEGACY is never restricted by health (its store already fails closed).
  const gLegacyDeg = evaluateExperienceGate(legacy, degraded);
  assert.equal(gLegacyDeg.read, true);
  assert.equal(gLegacyDeg.write, true);
  assert.equal(gLegacyDeg.reason, 'LEGACY_DEGRADED');
  assert.equal(evaluateExperienceGate(legacy, { status: 'BLOCKED', reason: 'STORE_TOO_LARGE' }).write, true, 'legacy keeps WS675–677 behaviour');
  assert.equal(evaluateExperienceGate(rec, { status: 'BLOCKED', reason: 'STORE_TOO_LARGE' }).reason, 'STORE_BLOCKED');
  // One-call snapshot; authorization is never granted anywhere.
  const snap = experienceRolloutSnapshot(null);
  assert.equal(snap.mode, 'OFF');
  assert.equal(snap.gate.reason, 'NO_OPTS');
  assert.equal(gAdReady.authorization.decision, 'NOT_GRANTED');
  const noPath = experienceRolloutSnapshot({ mode: 'RECORD' });
  assert.equal(noPath.mode, 'RECORD');
  assert.equal(noPath.gate.reason, 'STORE_PATH_REQUIRED');
});

test('WS678 planner: OFF never reads the store, RECORD is record-only, ADAPTIVE full, LEGACY unchanged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws678-plan-'));
  const store = path.join(dir, 'experience-log.jsonl');
  appendExperiences(store, Array.from({ length: 3 }, (_, i) => mkExp({ evidenceSha256: shaHex(20 + i) })), { nowIso: NOW });

  // OFF: the plan carries no experience block at all (as if never opted in).
  const beforeSha = shaFile(store);
  const off = planFromState({ state: plannerState, goals: plannerGoals, experienceOpts: { store, mode: 'OFF' } });
  assert.equal(off.ok, true);
  assert.equal(off.plan.experience, undefined);
  assert.equal(shaFile(store), beforeSha);

  // A typo'd mode also fails closed to OFF (no proposal, nothing read).
  const typo = planFromState({ state: plannerState, goals: plannerGoals, experienceOpts: { store, mode: 'RECORDT' } });
  assert.equal(typo.plan.experience, undefined);

  // RECORD: visible record, but policy/preference/hints are all suppressed.
  const rec = planFromState({ state: plannerState, goals: plannerGoals, experienceOpts: { store, mode: 'RECORD', minRuns: 3 } });
  assert.equal(rec.ok, true);
  assert.equal(rec.plan.experience.mode, 'RECORD');
  assert.equal(rec.plan.experience.gate.reason, 'HEALTH_OK');
  assert.equal(rec.plan.experience.loaded, 3);
  assert.deepEqual(rec.plan.experience.policy, {});
  assert.deepEqual(rec.plan.experience.details, {});
  assert.equal(rec.plan.experience.changed, false);
  assert.equal(rec.plan.experience.authorization.decision, 'NOT_GRANTED');

  // ADAPTIVE: the full bounded proposal (same shape WS676 produced).
  const ad = planFromState({ state: plannerState, goals: plannerGoals, experienceOpts: { store, mode: 'ADAPTIVE', minRuns: 3 } });
  assert.equal(ad.plan.experience.mode, 'ADAPTIVE');
  assert.equal(ad.plan.experience.gate.hints, true);
  assert.deepEqual(ad.plan.experience.policy.CODING.preferred, ['prov/coder-a']);
  assert.equal(ad.plan.experience.authorization.decision, 'NOT_GRANTED');

  // LEGACY (no mode): byte-compatible proposal, no mode/gate attached.
  const leg = planFromState({ state: plannerState, goals: plannerGoals, experienceOpts: { store, minRuns: 3 } });
  assert.equal(leg.plan.experience.mode, undefined);
  assert.equal(leg.plan.experience.gate, undefined);
  assert.deepEqual(leg.plan.experience.policy.CODING.preferred, ['prov/coder-a']);
  // The planner never writes the store in any mode.
  assert.equal(shaFile(store), beforeSha);
});

// --- autonomous cycle fixture (same shape as ws676/ws677) ---
async function makeCycleFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws678-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws678-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws678-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const snapEntry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test'), cap('report')],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(snapEntry), cost_source: 'fixture:ws678' }];
  const built = buildVerifiedSnapshot({ registryEntries: [snapEntry], pins, evidenceRoot: ws, createdAt: NOW });
  assert.equal(built.ok, true);
  const common = {
    root: repo,
    task: { id: 'WS678-1', title: 'Fix the failing add() bug', description: 'add returns a-b; tests fail.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' },
    snapshot: built.envelope,
    snapshotConsumeOpts: { registryEntries: [snapEntry], pins, evidenceRoot: ws },
    modelRunner: async ({ workdir }) => { fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n'); return { exitCode: 0 }; },
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS678_FIXTURE_STUB' }),
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
  };
  return { ws, common };
}

test('WS678 autonomous cycle: OFF never touches the store, RECORD writes without hints, ADAPTIVE applies bounded hints', async (t) => {
  const { ws, common } = await makeCycleFixture(t);
  const probe = await runAutonomousCodingCycle({ ...common, workspace: path.join(ws, 'a0'), experienceOpts: { entries: [], nowIso: NOW } });
  assert.equal(probe.ok, true, JSON.stringify(probe.stages));
  const taskType = probe.experience.record.taskType;

  // OFF: store byte-identical, gate recorded, no hints, no persist.
  const offStore = path.join(ws, 'off.jsonl');
  appendExperiences(offStore, [mkExp({ evidenceSha256: shaHex(1), taskType })], { nowIso: NOW });
  const beforeSha = shaFile(offStore);
  const off = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a1'), servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store: offStore, mode: 'OFF', adaptive: true, nowIso: NOW },
  });
  assert.equal(off.ok, true, JSON.stringify(off.stages));
  assert.equal(shaFile(offStore), beforeSha, 'OFF never touches the store');
  assert.equal(off.experience.store.skipped, true);
  assert.equal(off.experience.store.mode, 'OFF');
  assert.equal(off.experience.store.gate.write, false, 'OFF provably blocks persist');
  assert.equal(off.experience.applied, null, 'OFF applies no hints');
  assert.equal(off.experience.plan, null);

  // RECORD: appends the outcome but suppresses hints even with adaptive:true.
  const recStore = path.join(ws, 'rec.jsonl');
  appendExperiences(recStore, [mkExp({ evidenceSha256: shaHex(2), taskType, metrics: { estimateTokens: 4096, repairsUsed: 1, split: true } })], { nowIso: NOW });
  const rec = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a2'), servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store: recStore, mode: 'RECORD', adaptive: true, nowIso: NOW },
  });
  assert.equal(rec.ok, true, JSON.stringify(rec.stages));
  assert.equal(rec.experience.store.mode, 'RECORD');
  assert.equal(rec.experience.applied, null, 'RECORD applies no hints');
  assert.equal(rec.experience.plan, null);
  assert.equal(loadExperiences(recStore).entries.length, 2, 'RECORD still appends this cycle outcome');

  // ADAPTIVE: full bounded hints inside the envelope + persist.
  const adStore = path.join(ws, 'ad.jsonl');
  appendExperiences(adStore, [1, 2, 3].map((n) => mkExp({
    taskType, evidenceSha256: shaHex(10 + n), metrics: { estimateTokens: 4096, repairsUsed: 1, split: true },
  })), { nowIso: NOW });
  const ad = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a3'), servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store: adStore, mode: 'ADAPTIVE', nowIso: NOW },
  });
  assert.equal(ad.ok, true, JSON.stringify(ad.stages));
  assert.equal(ad.experience.store.mode, 'ADAPTIVE');
  assert.equal(ad.experience.applied.servingContext, 4096, 'ADAPTIVE applies bounded hints');
  assert.equal(ad.experience.applied.maxRepairs, 1);
  assert.equal(loadExperiences(adStore).entries.length, 4, 'ADAPTIVE persists too');
  assert.equal(ad.authorization.decision, 'NOT_GRANTED');
});

test('WS678 autonomous gate: DEGRADED is record-only, BLOCKED touches nothing, verdict unchanged', async (t) => {
  const { ws, common } = await makeCycleFixture(t);
  const probe = await runAutonomousCodingCycle({ ...common, workspace: path.join(ws, 'b0'), experienceOpts: { entries: [], nowIso: NOW } });
  const taskType = probe.experience.record.taskType;

  // DEGRADED + ADAPTIVE: hints suppressed, recording still allowed.
  const degStore = path.join(ws, 'deg.jsonl');
  appendExperiences(degStore, [1, 2, 3].map((n) => mkExp({
    taskType, evidenceSha256: shaHex(20 + n), metrics: { estimateTokens: 4096, repairsUsed: 1, split: true },
  })), { nowIso: NOW });
  fs.appendFileSync(degStore, '{broken\n');
  const deg = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'b1'), servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store: degStore, mode: 'ADAPTIVE', nowIso: NOW },
  });
  assert.equal(deg.ok, true, JSON.stringify(deg.stages));
  assert.equal(deg.experience.store.health.status, 'DEGRADED');
  assert.equal(deg.experience.store.gate.reason, 'DEGRADED_RECORD_ONLY');
  assert.equal(deg.experience.applied, null, 'degraded store suppresses hints');
  assert.equal((deg.experience.store.appended || 0) + (deg.experience.store.duplicates || 0), 1, 'degraded store still records the outcome');

  // BLOCKED (oversized) + ADAPTIVE: nothing is read or written, verdict same.
  const bigStore = mkBig(ws);
  const bigSha = shaFile(bigStore);
  const blocked = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'b2'), servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store: bigStore, mode: 'ADAPTIVE', nowIso: NOW },
  });
  assert.equal(blocked.experience.store.ok, false);
  assert.equal(blocked.experience.store.reason, 'STORE_BLOCKED');
  assert.equal(blocked.experience.store.mode, 'ADAPTIVE');
  assert.equal(blocked.experience.applied, null);
  assert.equal(shaFile(bigStore), bigSha, 'blocked store is never mutated');
  assert.notEqual(blocked.status, undefined, 'the cycle still produced a verdict');
});

// --- supervisor fixture (same shape as ws677) ---
function supervisorFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws678-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateDir = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', deps: [], priority: 'P1' }] }));
  const run = (extra) => runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS678_TEST_STUB' }),
    root: ROOT, stateDir, planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 5,
    executor: async () => ({ ok: true, version: 'cai-result-v1', evidence: [ws44Evidence('done:A')] }),
    ...extra,
  });
  return { dir, run };
}

test('WS678 supervisor: OFF never touches the store, RECORD/DEGRADED append with mode, BLOCKED gate-skips', async (t) => {
  const { dir, run } = supervisorFixture(t);

  // OFF: no report block, store byte-identical, backlog still succeeds.
  const offStore = path.join(dir, 'off.jsonl');
  appendExperiences(offStore, [mkExp({ evidenceSha256: shaHex(31) })], { nowIso: NOW });
  const offSha = shaFile(offStore);
  const rOff = await run({ experienceStore: offStore, experienceMode: 'OFF' });
  assert.equal(rOff.ok, true, JSON.stringify(rOff));
  assert.equal(rOff.experienceStore, undefined, 'OFF reports nothing about the store');
  assert.equal(shaFile(offStore), offSha, 'OFF never touches the store');

  // RECORD: appends the backlog outcomes and reports mode+gate.
  const recStore = path.join(dir, 'rec.jsonl');
  appendExperiences(recStore, [mkExp({ evidenceSha256: shaHex(32) })], { nowIso: NOW });
  const rRec = await run({ experienceStore: recStore, experienceMode: 'RECORD' });
  assert.equal(rRec.ok, true, JSON.stringify(rRec));
  assert.ok(rRec.experienceStore.appended >= 1, 'RECORD appends run outcomes');
  assert.equal(rRec.experienceStore.mode, 'RECORD');
  assert.equal(rRec.experienceStore.gate.write, true);
  assert.equal(rRec.experienceStore.authorization?.decision ?? 'NOT_GRANTED', 'NOT_GRANTED');
  assert.ok(loadExperiences(recStore).entries.length >= 2);

  // DEGRADED + RECORD: record-only still writes, gate reason is explicit.
  const degStore = path.join(dir, 'deg.jsonl');
  appendExperiences(degStore, [mkExp({ evidenceSha256: shaHex(33) })], { nowIso: NOW });
  fs.appendFileSync(degStore, '{broken\n');
  const rDeg = await run({ experienceStore: degStore, experienceMode: 'RECORD' });
  assert.equal(rDeg.ok, true, JSON.stringify(rDeg));
  assert.equal(rDeg.experienceStore.health.status, 'DEGRADED');
  assert.equal(rDeg.experienceStore.gate.reason, 'DEGRADED_RECORD_ONLY');
  assert.ok(rDeg.experienceStore.appended >= 1, 'degraded store still records');

  // BLOCKED (oversized): gate skips both phases, file untouched, run succeeds.
  const bigStore = mkBig(dir);
  const bigSha = shaFile(bigStore);
  const rBig = await run({ experienceStore: bigStore, experienceMode: 'RECORD' });
  assert.equal(rBig.ok, true, 'backlog keeps running without the store');
  assert.equal(rBig.experienceStore.ok, false);
  assert.equal(rBig.experienceStore.reason, 'STORE_BLOCKED');
  assert.equal(rBig.experienceStore.mode, 'RECORD');
  assert.equal(shaFile(bigStore), bigSha, 'blocked store is never mutated');
});

// --- coordinator fixture (same shape as ws677) ---
const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';", "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs', '--- a/src/calc.mjs', '+++ b/src/calc.mjs', '@@ -1 +1 @@',
  '-export function add(a, b) { return a - b; }', '+export function add(a, b) { return a + b; }', '',
].join('\n');
const REQUEST = { id: 'WS678-CALC-1', title: 'Fix add()', description: 'add must sum.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };

function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws678-repo2-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws678-fixture2', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws678-ws2-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}

test('WS678 coordinator: OFF creates nothing, RECORD appends with mode, BLOCKED gate-skips', async (t) => {
  const { repo, ws } = makeRepo(t);

  // OFF: no store file is ever created; the verdict is unaffected.
  const offStore = path.join(ws, 'off.jsonl');
  const rOff = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: path.join(ws, 'w-off'), runTests: true,
    experienceOpts: { store: offStore, mode: 'OFF', nowIso: NOW },
  });
  assert.equal(rOff.report.outcome, 'DENIED');
  assert.equal(rOff.report.experience.skipped, true);
  assert.equal(rOff.report.experience.reason, 'MODE_OFF');
  assert.equal(rOff.report.experience.mode, 'OFF');
  assert.equal(fs.existsSync(offStore), false, 'OFF creates no store file');

  // RECORD: appends the outcome with mode+gate attached.
  const recStore = path.join(ws, 'rec.jsonl');
  const rRec = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: path.join(ws, 'w-rec'), runTests: true,
    experienceOpts: { store: recStore, mode: 'RECORD', nowIso: NOW },
  });
  assert.equal(rRec.report.experience.ok, true, JSON.stringify(rRec.report.experience));
  assert.equal(rRec.report.experience.appended, 1);
  assert.equal(rRec.report.experience.mode, 'RECORD');
  assert.equal(rRec.report.experience.gate.write, true);
  assert.equal(rRec.report.experience.authorization.decision, 'NOT_GRANTED');
  const entries = loadExperiences(recStore).entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].source, 'coding-coordinator');
  assert.equal(entries[0].outcome, 'UNKNOWN', 'DENY without evidence records UNKNOWN');

  // BLOCKED (oversized): gate skips the append, file untouched, run succeeds.
  const bigStore = mkBig(ws);
  const bigSha = shaFile(bigStore);
  const rBig = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: path.join(ws, 'w-big'), runTests: true,
    experienceOpts: { store: bigStore, mode: 'RECORD', nowIso: NOW },
  });
  assert.equal(rBig.report.experience.ok, false);
  assert.equal(rBig.report.experience.reason, 'STORE_BLOCKED');
  assert.equal(rBig.report.experience.mode, 'RECORD');
  assert.equal(shaFile(bigStore), bigSha, 'blocked store is never mutated');
  assert.equal(rBig.report.authorization.decision, 'NOT_GRANTED');
});

test('WS678 CLI: --experience-mode validation fails closed before any cycle runs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws678-cli-'));
  const taskPath = path.join(dir, 'task.json');
  fs.writeFileSync(taskPath, JSON.stringify({
    id: 'WS678-CLI-1', title: 't', description: 'd', files: ['src/calc.mjs'],
    testCommand: 'node --test tests/calc.test.mjs', acceptance: 'a',
  }));
  // Valid snapshot fixture so the CLI reaches the experience-mode validation.
  const evDir = path.join(dir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const snapEntry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test'), cap('report')],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(snapEntry), cost_source: 'fixture:ws678-cli' }];
  const snapPath = path.join(dir, 'snapshot-entries.json');
  fs.writeFileSync(snapPath, JSON.stringify({ entries: [snapEntry], pins, evidenceRoot: dir }));
  const ws = path.join(dir, 'ws');
  fs.mkdirSync(ws);
  const store = path.join(dir, 'experience-log.jsonl');
  const run = (mode) => spawnSync(process.execPath, [
    CLI, '--task', taskPath, '--workspace', ws, '--model-ref', 'prov/coder-a',
    '--snapshot-entries', snapPath, '--root', dir,
    '--experience-mode', mode, '--experience-store', store,
  ], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });

  // Unknown mode exits 2 with a BLOCKED message before any cycle/model call.
  const bad = run('ADAPTIIV');
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /BLOCKED --experience-mode must be OFF\|RECORD\|ADAPTIVE/);
  assert.equal(fs.existsSync(store), false, 'no cycle ran, no store was created');
});

test('WS678 rollback: ws678 backups restore the exact pre-work files', (t) => {
  const dirs = [
    path.join(ROOT, 'm0.5/project-control'),
    path.join(ROOT, 'm0.5/project-control/tests'),
    path.join(ROOT, 'docs/system'),
    ROOT,
  ];
  const found = dirs.flatMap((dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter((f) => f.includes('.bak-ws678-'))
    .map((f) => path.join(dir, f)));
  if (found.length === 0) { t.skip('ws678 backups already cleaned up'); return; }
  assert.ok(found.length >= 13, `expected >=13 ws678 backups, found ${found.length}`);
  // The core module backup must hash to the exact pre-work SHA from preflight.
  const adaptiveBackup = found.find((f) => f.includes('adaptive-experience.mjs.bak-'));
  assert.ok(adaptiveBackup, 'adaptive-experience backup exists');
  assert.equal(
    shaFile(adaptiveBackup),
    '03dec1446bb0e5919ee5acef3b148c0187f39239509df8e84a9feb38406f2324',
    'backup is the exact pre-WS678 file',
  );
  // Every backup parses (node --check) so a restore is actually runnable.
  for (const f of found.filter((x) => x.endsWith('.mjs'))) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, `backup must parse: ${f}\n${r.stderr}`);
  }
  // And the current file differs (this batch really changed it).
  assert.notEqual(shaFile(path.join(ROOT, 'm0.5/project-control/adaptive-experience.mjs')), shaFile(adaptiveBackup));
});
