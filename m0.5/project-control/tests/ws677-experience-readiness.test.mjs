// WS677 (CAI-WORK-677 ADAPTIVE EXPERIENCE OPERATIONAL READINESS): the
// shared experience store fails closed under fault injection (corrupt /
// truncated / oversized / locked / read-only), valid data is never lost,
// repair is explicit, and every lifecycle that opts in reports store
// health without gaining any authority.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  appendExperiences, loadExperiences, inspectExperienceStore, repairExperienceStore,
  assessExperienceReadiness, experienceFromCycleReport, EXPERIENCE_STORE_MAX_BYTES,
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
const MODULE_URL = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'adaptive-experience.mjs')).href;
const CLI = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const shaHex = (n) => n.toString(16).padStart(64, '0');
const mkExp = (over = {}) => ({
  taskType: 'CODING', modelRef: 'prov/coder-a', capabilities: ['read', 'write', 'test'],
  outcome: 'DONE_VERIFIED', evidenceSha256: shaHex(1), at: NOW, source: 'ws677-test', ...over,
});
const canonicalJson = (v) => JSON.stringify(v, (_k, val) => (val && typeof val === 'object' && !Array.isArray(val)
  ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, val[k]])) : val));
const lineSha = (record) => crypto.createHash('sha256').update(canonicalJson(record)).digest('hex');
function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('WS677 fault injection: every corrupt line kind is quarantined, valid data survives append and explicit repair', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-fault-'));
  const file = path.join(dir, 'experience-log.jsonl');
  appendExperiences(file, [1, 2, 3].map((n) => mkExp({ evidenceSha256: shaHex(n) })), { nowIso: NOW });
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const first = JSON.parse(lines[0]);
  const badJson = '{not-json';
  const badSchema = JSON.stringify({ ...first, schema: 'bogus' });
  const badVersion = JSON.stringify({ ...first, version: 2 });
  const badIntegrity = JSON.stringify({ ...first, record: { ...first.record, taskType: 'TAMPERED' } });
  const smuggled = { ...first.record, smuggled: 'x' };
  const badRecord = JSON.stringify({ schema: first.schema, version: 1, record: smuggled, line_sha256: lineSha(smuggled) });
  fs.appendFileSync(file, `${[badJson, badSchema, badVersion, badIntegrity, badRecord, lines[0]].join('\n')}\n`);

  const loaded = loadExperiences(file);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.valid, 3);
  assert.equal(loaded.corrupt, 5);
  assert.equal(loaded.duplicates, 1, 'externally duplicated line never double-counts');
  assert.deepEqual(loaded.corruptReasons, { BAD_JSON: 1, SCHEMA_MISMATCH: 1, VERSION_MISMATCH: 1, INTEGRITY_MISMATCH: 1, RECORD_INVALID: 1 });
  const health = inspectExperienceStore(file);
  assert.equal(health.status, 'DEGRADED');
  assert.equal(assessExperienceReadiness(file).operationallyReady, false);

  // Append preserves every pre-existing line verbatim; new valid data lands.
  const appended = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(4) })], { nowIso: NOW });
  assert.equal(appended.ok, true);
  assert.equal(appended.appended, 1);
  assert.equal(loadExperiences(file).valid, 4);

  // Dry-run repair reports exactly what would be removed and writes nothing.
  const before = shaFile(file);
  const dry = repairExperienceStore(file);
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.removedCorrupt, 5);
  assert.equal(dry.removedDuplicates, 1);
  assert.equal(shaFile(file), before, 'dry-run must not mutate the store');

  const fixed = repairExperienceStore(file, { dryRun: false });
  assert.equal(fixed.ok, true);
  assert.equal(fixed.repaired, true);
  const after = loadExperiences(file);
  assert.equal(after.valid, 4);
  assert.equal(after.corrupt, 0);
  assert.deepEqual(after.entries.map((e) => e.evidenceSha256), [1, 2, 3, 4].map(shaHex), 'valid order preserved');
  assert.equal(inspectExperienceStore(file).status, 'READY');
  assert.equal(assessExperienceReadiness(file).operationallyReady, true);
});

test('WS677 fault injection: truncated tail line is separated, never swallows the next record', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-tail-'));
  const file = path.join(dir, 'experience-log.jsonl');
  appendExperiences(file, [11, 12, 13].map((n) => mkExp({ evidenceSha256: shaHex(n) })), { nowIso: NOW });
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.trimEnd().slice(0, -12)); // crash mid-write: partial last line, no newline
  let loaded = loadExperiences(file);
  assert.equal(loaded.valid, 2);
  assert.equal(loaded.corrupt, 1);

  const appended = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(14) })], { nowIso: NOW });
  assert.equal(appended.ok, true);
  loaded = loadExperiences(file);
  assert.equal(loaded.valid, 3, 'previous valid lines + new record intact');
  assert.equal(loaded.corrupt, 1, 'partial line stays exactly one quarantined line');
  assert.ok(loaded.entries.some((e) => e.evidenceSha256 === shaHex(14)));

  const fixed = repairExperienceStore(file, { dryRun: false });
  assert.equal(fixed.removedCorrupt, 1);
  assert.equal(loadExperiences(file).valid, 3);
  assert.equal(inspectExperienceStore(file).endsWithNewline, true);
});

test('WS677 fail-closed boundaries: oversized store, directory path and empty path change nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-bounds-'));
  const big = path.join(dir, 'big.jsonl');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, EXPERIENCE_STORE_MAX_BYTES + 1);
  assert.equal(inspectExperienceStore(big).status, 'BLOCKED');
  assert.equal(inspectExperienceStore(big).reason, 'STORE_TOO_LARGE');
  assert.equal(loadExperiences(big).ok, false);
  const sizeBefore = fs.statSync(big).size;
  assert.equal(appendExperiences(big, [mkExp()]).ok, false);
  assert.equal(repairExperienceStore(big, { dryRun: false }).ok, false);
  assert.equal(fs.statSync(big).size, sizeBefore, 'oversized store is never mutated');
  assert.equal(assessExperienceReadiness(big).operationallyReady, false);

  const asDir = path.join(dir, 'a-directory');
  fs.mkdirSync(asDir);
  assert.equal(inspectExperienceStore(asDir).status, 'BLOCKED');
  assert.equal(loadExperiences(asDir).ok, false);
  assert.equal(appendExperiences(asDir, [mkExp()]).reason, 'STORE_NOT_A_FILE');

  assert.equal(appendExperiences('', [mkExp()]).reason, 'STORE_PATH_REQUIRED');
  assert.equal(loadExperiences('').ok, false);
  assert.equal(inspectExperienceStore('').status, 'BLOCKED');
  assert.equal(inspectExperienceStore(path.join(dir, 'missing.jsonl')).status, 'EMPTY');
});

test('WS677 fault injection: read-only store directory blocks append without touching valid data', (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root ignores directory permissions'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-ro-'));
  const sub = path.join(dir, 'ro');
  fs.mkdirSync(sub);
  const file = path.join(sub, 'experience-log.jsonl');
  appendExperiences(file, [mkExp({ evidenceSha256: shaHex(21) })], { nowIso: NOW });
  const before = shaFile(file);
  fs.chmodSync(sub, 0o500);
  try {
    const res = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(22) })], { nowIso: NOW });
    assert.equal(res.ok, false, 'writer lock cannot be taken in a read-only directory');
    assert.equal(shaFile(file), before, 'valid data untouched on failure');
  } finally {
    fs.chmodSync(sub, 0o700);
  }
  assert.equal(loadExperiences(file).valid, 1, 'reads still work after the failed append');
});

test('WS677 writer lock: fresh lock times out fail-closed, stale lock is broken and cleaned up', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-lock-'));
  const file = path.join(dir, 'experience-log.jsonl');
  appendExperiences(file, [mkExp({ evidenceSha256: shaHex(31) })], { nowIso: NOW });
  const lockDir = `${file}.lock`;
  fs.mkdirSync(lockDir);
  const before = shaFile(file);
  const blocked = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(32) })], { nowIso: NOW, lockTimeoutMs: 100 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'STORE_LOCK_TIMEOUT');
  assert.equal(shaFile(file), before);

  const old = new Date(Date.now() - 61000);
  fs.utimesSync(lockDir, old, old);
  const recovered = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(32) })], { nowIso: NOW });
  assert.equal(recovered.ok, true, 'stale lock from a crashed writer is broken');
  assert.equal(fs.existsSync(lockDir), false, 'lock released after append');
  assert.equal(loadExperiences(file).valid, 2);
});

test('WS677 concurrent writers: lock serializes appends, no lost or duplicated records', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-conc-'));
  const file = path.join(dir, 'experience-log.jsonl');
  const runChild = (base) => new Promise((resolve, reject) => {
    const code = `
      import { appendExperiences } from ${JSON.stringify(MODULE_URL)};
      const exps = [];
      for (let i = 0; i < 10; i++) exps.push({ taskType: 'CODING', modelRef: 'prov/coder-a', outcome: 'DONE_VERIFIED', evidenceSha256: (${base} + i).toString(16).padStart(64, '0'), at: ${JSON.stringify(NOW)}, source: 'ws677-conc' });
      exps.push({ taskType: 'CODING', modelRef: 'prov/coder-a', outcome: 'DONE_VERIFIED', evidenceSha256: ${JSON.stringify(shaHex(9999))}, at: ${JSON.stringify(NOW)}, source: 'ws677-conc' });
      const r = appendExperiences(${JSON.stringify(file)}, exps, { nowIso: ${JSON.stringify(NOW)}, lockTimeoutMs: 10000 });
      console.log(JSON.stringify(r));
      process.exit(r.ok ? 0 : 1);
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, out, err }));
  });
  const results = await Promise.all([0, 1000, 2000, 3000].map(runChild));
  for (const r of results) assert.equal(r.status, 0, r.err || r.out);
  const loaded = loadExperiences(file);
  assert.equal(loaded.valid, 41, '4x10 unique + 1 shared, exactly once');
  assert.equal(loaded.corrupt, 0);
  assert.equal(loaded.duplicates, 0);
  assert.equal(inspectExperienceStore(file).status, 'READY');
});

test('WS677 adapters: coordinator/self-dev report shapes map honestly (no evidence sha, no VERIFIED)', () => {
  const verified = experienceFromCycleReport({ outcome: 'DONE_VERIFIED', task: { evidence: [{ sha256: shaHex(77) }] } });
  assert.equal(verified.outcome, 'DONE_VERIFIED');
  assert.equal(verified.evidenceSha256, shaHex(77));
  const claimOnly = experienceFromCycleReport({ outcome: 'DONE_VERIFIED' });
  assert.equal(claimOnly.outcome, 'COMPLETED', 'claim without evidence stays REPORTED, not VERIFIED');
  assert.equal(claimOnly.evidenceSha256, null);
  assert.equal(experienceFromCycleReport({ outcome: 'DENIED' }).outcome, 'UNKNOWN');
  const selfDev = experienceFromCycleReport({ status: 'DONE_VERIFIED', final_diff_sha256: shaHex(78) });
  assert.equal(selfDev.outcome, 'DONE_VERIFIED');
  assert.equal(selfDev.evidenceSha256, shaHex(78));
});

test('WS677 planner health: corrupt store is DEGRADED proposal-only; blocked store yields no proposal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-plan-'));
  const file = path.join(dir, 'experience-log.jsonl');
  appendExperiences(file, [mkExp({ evidenceSha256: shaHex(41) })], { nowIso: NOW });
  fs.appendFileSync(file, '{broken\n');
  const state = { ledger: { tasks: [] }, progress: { items: {} }, candidates: null, gate: null, blockers: '' };
  const planned = planFromState({ state, goals: [{ id: 'g', title: 'goal', acceptance: 'a' }], experienceOpts: { store: file } });
  assert.equal(planned.ok, true);
  assert.equal(planned.plan.experience.health.status, 'DEGRADED');
  assert.equal(planned.plan.experience.health.corruptReasons.BAD_JSON, 1);
  assert.equal(planned.plan.experience.authorization.decision, 'NOT_GRANTED');

  const big = path.join(dir, 'big.jsonl');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, EXPERIENCE_STORE_MAX_BYTES + 1);
  const blocked = planFromState({ state, goals: [{ id: 'g', title: 'goal', acceptance: 'a' }], experienceOpts: { store: big } });
  assert.equal(blocked.ok, true, 'planning never fails because experience is unavailable');
  assert.equal(blocked.plan.experience.health.status, 'BLOCKED');
  assert.equal(blocked.plan.experience.changed, false);
  assert.deepEqual(blocked.plan.experience.policy, {});
});

test('WS677 supervisor health: backlog run appends outcomes and reports DEGRADED store honestly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-sup-'));
  const stateDir = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', deps: [], priority: 'P1' }] }));
  const store = path.join(dir, 'experience-log.jsonl');
  fs.writeFileSync(store, '{broken\n');
  const r = await runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS677_TEST_STUB' }),
    root: ROOT, stateDir, planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 5,
    executor: async () => ({ ok: true, version: 'cai-result-v1', evidence: [ws44Evidence('done:A')] }),
    experienceStore: store,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.experienceStore.appended >= 1, 'run outcome appended to the shared store');
  assert.equal(r.experienceStore.health.status, 'DEGRADED', 'pre-existing corrupt line is reported, not hidden');
  assert.equal(loadExperiences(store).valid, 1);
});

// --- coordinator lifecycle (local-coding-loop through coordinator.mjs) ---
const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';", "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs', '--- a/src/calc.mjs', '+++ b/src/calc.mjs', '@@ -1 +1 @@',
  '-export function add(a, b) { return a - b; }', '+export function add(a, b) { return a + b; }', '',
].join('\n');
const REQUEST = { id: 'WS677-CALC-1', title: 'Fix add()', description: 'add must sum.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };

function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws677-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}

test('WS677 coordinator lifecycle: DENY records UNKNOWN, ALLOW+DONE_VERIFIED records VERIFIED with board evidence', async (t) => {
  const { repo, ws } = makeRepo(t);
  const store = path.join(ws, 'shared-experience.jsonl');
  const denied = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: path.join(ws, 'w-deny'), runTests: true,
    experienceOpts: { store, nowIso: NOW },
  });
  assert.equal(denied.report.outcome, 'DENIED');
  assert.equal(denied.report.experience.ok, true);
  assert.equal(denied.report.experience.appended, 1);
  assert.equal(denied.report.experience.health.status, 'READY');
  let entries = loadExperiences(store).entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].outcome, 'UNKNOWN');
  assert.equal(entries[0].quality, 'UNVERIFIED');
  assert.equal(entries[0].source, 'coding-coordinator');

  const allowed = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: path.join(ws, 'w-allow'), runTests: true,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS677_TEST_STUB' }),
    experienceOpts: { store, nowIso: '2026-12-13T00:01:00.000Z' },
  });
  assert.equal(allowed.report.outcome, 'DONE_VERIFIED', JSON.stringify(allowed.report.stages));
  assert.equal(allowed.report.experience.appended, 1);
  assert.equal(allowed.report.authorization.decision, 'NOT_GRANTED');
  entries = loadExperiences(store).entries;
  const verified = entries.filter((e) => e.quality === 'VERIFIED');
  assert.equal(verified.length, 1, 'coordinator DONE with DF-3 evidence records VERIFIED');
  assert.match(verified[0].evidenceSha256, /^[a-f0-9]{64}$/);
});

test('WS677 autonomous cycle health: corrupt lines are reported, hints still bounded, verdict unchanged', async (t) => {
  const { repo, ws } = makeRepo(t);
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const snapEntry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test'), cap('report')],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(snapEntry), cost_source: 'fixture:ws677' }];
  const built = buildVerifiedSnapshot({ registryEntries: [snapEntry], pins, evidenceRoot: ws, createdAt: NOW });
  assert.equal(built.ok, true);
  const common = {
    root: repo,
    task: { id: 'WS677-1', title: 'Fix the failing add() bug', description: 'add returns a-b; tests fail.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' },
    snapshot: built.envelope,
    snapshotConsumeOpts: { registryEntries: [snapEntry], pins, evidenceRoot: ws },
    modelRunner: async ({ workdir }) => { fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n'); return { exitCode: 0 }; },
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS677_FIXTURE_STUB' }),
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
  };
  const probe = await runAutonomousCodingCycle({ ...common, workspace: path.join(ws, 'a0'), experienceOpts: { entries: [], nowIso: NOW } });
  assert.equal(probe.ok, true, JSON.stringify(probe.stages));
  const taskType = probe.experience.record.taskType;

  const store = path.join(ws, 'shared-experience.jsonl');
  appendExperiences(store, [60, 61, 62].map((n) => mkExp({
    taskType, evidenceSha256: shaHex(n), metrics: { estimateTokens: 4096, repairsUsed: 1, split: true },
  })), { nowIso: NOW });
  fs.appendFileSync(store, '{broken\n');
  const cycle = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a1'), servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store, adaptive: true, nowIso: NOW },
  });
  assert.equal(cycle.ok, true, JSON.stringify(cycle.stages));
  assert.equal(cycle.status, 'DONE_VERIFIED');
  assert.equal(cycle.experience.store.corrupt, 1);
  assert.equal(cycle.experience.store.health.status, 'DEGRADED');
  assert.equal(cycle.experience.applied.servingContext, 4096, 'bounded hint still applied inside the envelope');
  assert.equal(cycle.authorization.decision, 'NOT_GRANTED');
});

test('WS677 CLI: status exit codes and dry-run-by-default repair', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws677-cli-'));
  const file = path.join(dir, 'experience-log.jsonl');
  appendExperiences(file, [mkExp({ evidenceSha256: shaHex(51) })], { nowIso: NOW });
  const run = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });

  let r = run(['--experience-status', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status, 'READY');
  assert.equal(JSON.parse(r.stdout).authorization.decision, 'NOT_GRANTED');

  fs.appendFileSync(file, '{broken\n');
  r = run(['--experience-status', file]);
  assert.equal(r.status, 1, 'DEGRADED exits 1');
  assert.equal(JSON.parse(r.stdout).status, 'DEGRADED');

  const before = shaFile(file);
  r = run(['--experience-repair', file]);
  assert.equal(r.status, 1, 'dry-run with pending removals exits 1');
  assert.equal(JSON.parse(r.stdout).dryRun, true);
  assert.equal(shaFile(file), before, 'repair without --experience-repair-apply writes nothing');

  r = run(['--experience-repair', file, '--experience-repair-apply']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).repaired, true);
  r = run(['--experience-status', file]);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).status, 'READY');

  const big = path.join(dir, 'big.jsonl');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, EXPERIENCE_STORE_MAX_BYTES + 1);
  r = run(['--experience-status', big]);
  assert.equal(r.status, 2, 'BLOCKED exits 2');
  assert.equal(JSON.parse(r.stdout).status, 'BLOCKED');
});
