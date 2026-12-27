// WS676 (CAI-WORK-676 PERSISTENT SYSTEM-WIDE EXPERIENCE INTEGRATION):
// the same shared, bounded experience store persists across sessions, every
// component reads the SAME store, weak evidence changes nothing, good
// bounded preferences are reused inside the caller's envelope, and bad
// experience cannot persist an effect (recorded => rollback-able).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  appendExperiences, loadExperiences, hydrateExperienceStore,
  experiencesFromBacklogProgress, deriveAdaptivePlan, updatePolicy,
  recordExperience, summarizeExperience, EXPERIENCE_STORE_LINES_DEFAULT,
} from '../adaptive-experience.mjs';
import { planFromState } from '../self-planner.mjs';
import { runAutonomousCodingCycle } from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';

const SHA = 'a'.repeat(64);
const NOW = '2026-12-13T00:00:00.000Z';
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const shaHex = (n) => n.toString(16).padStart(64, '0');

const mkExp = (over = {}) => ({
  taskType: 'CODING', modelRef: 'prov/coder-a', capabilities: ['read', 'write', 'test'],
  outcome: 'DONE_VERIFIED', evidenceSha256: SHA, at: NOW, source: 'ws676-test', ...over,
});

// Shared cycle fixture (same shape as ws675): isolated repo + verified
// snapshot; the model runner fixes the bug so the cycle verifies DONE_VERIFIED.
async function makeCycleFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws676-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const snapEntry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test'), cap('report')],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(snapEntry), cost_source: 'fixture:ws676' }];
  const built = buildVerifiedSnapshot({ registryEntries: [snapEntry], pins, evidenceRoot: ws, createdAt: NOW });
  assert.equal(built.ok, true);
  const common = {
    root: repo,
    task: { id: 'WS676-1', title: 'Fix the failing add() bug', description: 'add returns a-b; tests fail.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' },
    snapshot: built.envelope,
    snapshotConsumeOpts: { registryEntries: [snapEntry], pins, evidenceRoot: ws },
    modelRunner: async ({ workdir }) => { fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n'); return { exitCode: 0 }; },
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS676_FIXTURE_STUB' }),
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
  };
  return { ws, common };
}

test('WS676 store: versioned lines, per-line integrity, hard cap, corruption quarantined', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-store-'));
  const file = path.join(dir, 'sub', 'experience-log.jsonl');
  const a = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(1) }), mkExp({ evidenceSha256: shaHex(2) })], { nowIso: NOW });
  assert.equal(a.ok, true);
  assert.equal(a.appended, 2);
  const raw = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(raw[0].schema, 'cai-experience-store-v1');
  assert.equal(raw[0].version, 1);
  assert.match(raw[0].line_sha256, /^[a-f0-9]{64}$/);
  // corrupt one line: its integrity sha no longer matches => quarantined, never trusted.
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  lines[0] = JSON.stringify({ ...JSON.parse(lines[0]), record: { ...JSON.parse(lines[0]).record, taskType: 'TAMPERED' } });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const bad = loadExperiences(file);
  assert.equal(bad.ok, true);
  assert.equal(bad.corrupt, 1);
  assert.equal(bad.entries.length, 1);
  // hard cap: append beyond the cap prunes oldest-first, never grows unbounded.
  const many = Array.from({ length: 5 }, (_, i) => mkExp({ taskType: 'BOUNDED', evidenceSha256: shaHex(100 + i) }));
  const capped = appendExperiences(file, many, { limit: 3 });
  assert.equal(capped.ok, true);
  assert.ok(capped.pruned >= 1, 'cap exceeded => prune');
  const reload = loadExperiences(file, { limit: 3 });
  assert.ok(reload.entries.length <= 3);
  assert.equal(reload.entries.every((e) => e.taskType === 'BOUNDED'), true, 'oldest pruned first');
});

test('WS676 persistence across restart: a fresh process reads the same store', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-restart-'));
  const file = path.join(dir, 'experience-log.jsonl');
  appendExperiences(file, [mkExp({ evidenceSha256: shaHex(1) }), mkExp({ evidenceSha256: shaHex(2) })], { nowIso: NOW });
  // "New CAI session": a separate node process loads the store.
  const r = spawnSync(process.execPath, ['-e', `
    import('${path.resolve(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'adaptive-experience.mjs'))}').then((m) => {
      const l = m.loadExperiences(${JSON.stringify(file)});
      console.log(JSON.stringify({ entries: l.entries.length, taskType: l.entries[0]?.taskType, quality: l.entries[0]?.quality }));
    });`], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const seen = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(seen.entries, 2);
  assert.equal(seen.taskType, 'CODING');
  assert.equal(seen.quality, 'VERIFIED');
});

test('WS676 no duplicate records: identical evidence is recorded once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-dup-'));
  const file = path.join(dir, 'experience-log.jsonl');
  const first = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(7) })], { nowIso: NOW });
  assert.equal(first.appended, 1);
  const second = appendExperiences(file, [mkExp({ evidenceSha256: shaHex(7) })], { nowIso: NOW });
  assert.equal(second.duplicates, 1);
  assert.equal(second.appended, 0);
  const loaded = loadExperiences(file);
  assert.equal(loaded.entries.length, 1, 'same work never stored twice');
  // hydration over the same history is a no-op (no update when nothing new).
  const again = hydrateExperienceStore(file, [{ type: 'backlogProgress', progress: { items: { 'WS676-1': { status: 'COMPLETED', last_result: { ok: true } } } } }], { nowIso: NOW });
  const after = loadExperiences(file);
  assert.equal(again.appended + 0, after.entries.length - 1);
});

test('WS676 shared store: planner, supervisor history and cycle read the SAME experience', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-shared-'));
  const file = path.join(dir, 'experience-log.jsonl');
  const seeded = Array.from({ length: 3 }, (_, i) => mkExp({ evidenceSha256: shaHex(20 + i), modelRef: 'prov/coder-a' }));
  appendExperiences(file, seeded, { nowIso: NOW });
  // planner reads the shared store (bounded, attached as proposal only).
  const planned = planFromState({
    state: { ledger: { tasks: [] }, progress: { items: {} }, candidates: null, gate: null, blockers: '' },
    goals: [{ id: 'ws676g', title: 'WS676 goal', acceptance: 'a' }],
    experienceOpts: { store: file, minRuns: 3 },
  });
  assert.equal(planned.ok, true);
  assert.equal(planned.plan.experience.loaded, 3);
  assert.deepEqual(planned.plan.experience.policy.CODING.preferred, ['prov/coder-a']);
  assert.equal(planned.plan.experience.authorization.decision, 'NOT_GRANTED');
  // planner output is unchanged WITHOUT the store (byte-level: no field at all).
  const plain = planFromState({
    state: { ledger: { tasks: [] }, progress: { items: {} }, candidates: null, gate: null, blockers: '' },
    goals: [{ id: 'ws676g', title: 'WS676 goal', acceptance: 'a' }],
  });
  assert.equal(plain.plan.experience, undefined);
  // supervisor operational history hydrates the same store; backlog evidence
  // (report refs, not shas) stays REPORTED/UNVERIFIED — never a false VERIFIED.
  const hydrated = hydrateExperienceStore(file, [{
    type: 'backlogProgress',
    progress: { items: { 'WS676-9': { status: 'COMPLETED', last_result: { ok: true }, finished_at: NOW } } },
  }], { nowIso: NOW });
  assert.equal(hydrated.ok, true);
  const loaded = loadExperiences(file);
  const fromBacklog = loaded.entries.filter((e) => e.source?.startsWith('backlog-progress'));
  assert.equal(fromBacklog.length, 1);
  assert.notEqual(fromBacklog[0].quality, 'VERIFIED', 'no evidence sha => never claimed VERIFIED');
});

test('WS676 weak evidence: never changes policy, hint or plan', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-weak-'));
  const file = path.join(dir, 'experience-log.jsonl');
  // claims without evidence (plugin traffic counters, backlog report refs).
  hydrateExperienceStore(file, [
    { type: 'backlogProgress', progress: { items: { W1: { status: 'COMPLETED', last_result: { ok: true }, finished_at: NOW }, W2: { status: 'FAILED', finished_at: NOW } } } },
    { type: 'raw', exps: [mkExp({ evidenceSha256: null, at: NOW })] },
  ], { nowIso: NOW });
  const loaded = loadExperiences(file);
  assert.ok(loaded.entries.length >= 3);
  assert.equal(loaded.entries.every((e) => e.quality !== 'VERIFIED'), true);
  const plan = deriveAdaptivePlan(loaded.entries, { taskType: 'CODING', servingContext: 16384, estimateTokens: 8000, maxRepairs: 2 });
  assert.equal(plan.changed, false);
  assert.equal(plan.hints.servingContextHint, null);
  assert.equal(plan.hints.repairBudgetHint, null);
  assert.equal(plan.hints.splitHint, null);
  assert.equal(plan.hints.modelPreference, null);
  assert.deepEqual(updatePolicy(loaded.entries, {}, { minRuns: 1 }).policy, {}, 'REPORTED-only is never preferred');
  // 1/1 verified is still below minRuns: a single success is not a policy.
  const single = appendExperiences(file, [mkExp({ taskType: 'RARE', evidenceSha256: shaHex(30), metrics: { estimateTokens: 999 } })], { nowIso: NOW });
  assert.equal(single.appended, 1);
  const withSingle = loadExperiences(file);
  assert.equal(deriveAdaptivePlan(withSingle.entries, { taskType: 'RARE', servingContext: 16384, maxRepairs: 2 }).changed, false);
});

test('WS676 bounded adaptive execution: hints only choose INSIDE the caller envelope', () => {
  // normalize through recordExperience so entries carry quality/metrics like
  // every store-loaded record does.
  const good = Array.from({ length: 3 }, (_, i) => recordExperience([], {
    ...mkExp({ evidenceSha256: shaHex(40 + i), metrics: { estimateTokens: 4096, repairsUsed: 1, split: true } }),
  }, { nowIso: NOW }).record);
  const inEnvelope = deriveAdaptivePlan(good, { taskType: 'CODING', servingContext: 16384, maxRepairs: 2 });
  assert.equal(inEnvelope.changed, true);
  assert.equal(inEnvelope.hints.servingContextHint, 4096);
  assert.ok(inEnvelope.hints.servingContextHint <= 16384, 'never inflates the context budget');
  assert.equal(inEnvelope.hints.repairBudgetHint, 1);
  assert.ok(inEnvelope.hints.repairBudgetHint <= 2, 'never exceeds the repair allowance');
  assert.equal(inEnvelope.hints.splitHint, true);
  assert.equal(inEnvelope.hints.modelPreference, 'prov/coder-a');
  assert.equal(inEnvelope.basis.servingContext.runs, 3, 'hint basis is evidence-backed');
  assert.equal(inEnvelope.authorization.decision, 'NOT_GRANTED');
  // clamps: a small servingContext/zero repair allowance still wins.
  const clamped = deriveAdaptivePlan(good, { taskType: 'CODING', servingContext: 2048, maxRepairs: 0 });
  assert.equal(clamped.hints.servingContextHint, 2048, 'clamped to the caller bound');
  assert.equal(clamped.hints.repairBudgetHint, 0, 'clamped down; the gate is never weakened');
  // other taskTypes learn separately.
  assert.equal(deriveAdaptivePlan(good, { taskType: 'TESTING', servingContext: 16384, maxRepairs: 2 }).changed, false);
  // deterministic: same input => identical output.
  assert.deepEqual(deriveAdaptivePlan(good, { taskType: 'CODING', servingContext: 16384, maxRepairs: 2 }), inEnvelope);
});

test('WS676 cycle: bounded hints applied, recorded, and rolled back when evidence is bad', async (t) => {
  const { ws, common } = await makeCycleFixture(t);
  const store = path.join(ws, 'shared-experience.jsonl');
  // Learn the classifier's taskType for this fixture (it is not assumed),
  // then seed the store with qualified VERIFIED runs carrying metrics.
  const probe = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a0'),
    experienceOpts: { entries: [], nowIso: NOW },
  });
  assert.equal(probe.ok, true, JSON.stringify(probe.stages));
  const taskType = probe.experience.record.taskType;
  const seeded = appendExperiences(store, Array.from({ length: 3 }, (_, i) => mkExp({
    taskType, evidenceSha256: shaHex(60 + i),
    metrics: { estimateTokens: 4096, repairsUsed: 1, split: true },
  })), { nowIso: NOW });
  assert.equal(seeded.appended, 3);

  const adaptive = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a1'),
    servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store, adaptive: true, nowIso: NOW },
  });
  assert.equal(adaptive.ok, true, JSON.stringify(adaptive.stages));
  assert.equal(adaptive.experience.recorded, true);
  assert.equal(adaptive.experience.record.quality, 'VERIFIED');
  // bounded hints were applied INSIDE the envelope and recorded for rollback.
  assert.equal(adaptive.experience.applied.servingContext, 4096);
  assert.equal(adaptive.experience.applied.maxRepairs, 1);
  assert.equal(adaptive.experience.plan.hints.servingContextHint, 4096);
  assert.equal(adaptive.experience.plan.authorization.decision, 'NOT_GRANTED');
  // the cycle persisted its outcome into the shared store.
  assert.equal(adaptive.experience.store.appended, 1);
  assert.equal(adaptive.experience.store.duplicates, 0);
  const afterFirst = loadExperiences(store);
  assert.equal(afterFirst.entries.length, 4);

  // A second run of the SAME work appends nothing (dedup by evidence sha).
  const repeat = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a2'),
    servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store, adaptive: true, nowIso: NOW },
  });
  assert.equal(repeat.experience.store.duplicates, 1);
  assert.equal(repeat.experience.store.appended, 0);
  assert.equal(loadExperiences(store).entries.length, 4);

  // ROLLBACK: with only bad experience in the store, no hint is applied and
  // every effective value falls back to the caller's own default.
  const badStore = path.join(ws, 'bad-experience.jsonl');
  appendExperiences(badStore, [
    mkExp({ outcome: 'FAILED', evidenceSha256: null, at: NOW }),
    mkExp({ outcome: 'FAILED', evidenceSha256: null, at: '2026-12-12T00:00:00.000Z' }),
  ], { nowIso: NOW });
  const rolled = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'a3'),
    servingContext: 16384, maxRepairs: 2,
    experienceOpts: { store: badStore, adaptive: true, nowIso: NOW },
  });
  assert.equal(rolled.ok, true, JSON.stringify(rolled.stages));
  assert.equal(rolled.experience.applied.servingContext, null, 'no qualified evidence => caller default kept');
  assert.equal(rolled.experience.applied.maxRepairs, null);
  assert.equal(rolled.experience.plan.changed, false);
  const badStages = rolled.stages.filter((s) => s.stage === 'experience-adaptive');
  assert.equal(badStages.length, 1);
  assert.equal(badStages[0].ok, false, 'nothing adopted => informational stage reports unchanged');
});

test('WS676 authorization + verdict: experience never grants dispatch nor changes the outcome', async (t) => {
  const { ws, common } = await makeCycleFixture(t);
  const store = path.join(ws, 'shared-experience.jsonl');
  appendExperiences(store, Array.from({ length: 3 }, (_, i) => mkExp({ evidenceSha256: shaHex(80 + i), metrics: { estimateTokens: 4096 } })), { nowIso: NOW });
  const withExp = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'b1'), servingContext: 16384,
    experienceOpts: { store, adaptive: true, nowIso: NOW, policy: { CODING: { preferred: ['prov/coder-a'] } } },
  });
  assert.equal(withExp.ok, true);
  assert.equal(withExp.authorization.decision, 'NOT_GRANTED');
  assert.equal(withExp.experience.plan.authorization.decision, 'NOT_GRANTED');
  assert.equal(withExp.experience.policy.authorization.decision, 'NOT_GRANTED');
  assert.equal(withExp.experience.store.authorization, undefined);
  // the verdict itself is produced by the existing verify cycle, not experience.
  assert.equal(withExp.status, 'DONE_VERIFIED');
  // without experienceOpts behaviour is byte-identical (no stage, null field).
  const plain = await runAutonomousCodingCycle({ ...common, workspace: path.join(ws, 'b2') });
  assert.equal(plain.experience, null);
  assert.equal(plain.stages.some((s) => s.stage.startsWith('experience')), false);
});

test('WS676 learning efficiency: bounded cost, no extra layer, no new store', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws676-cost-'));
  const file = path.join(dir, 'experience-log.jsonl');
  const batch = (r) => Array.from({ length: 100 }, (_, i) => mkExp({ evidenceSha256: shaHex(r * 100 + i), metrics: { estimateTokens: 2000 + i, repairsUsed: i % 2, split: i % 2 === 0 } }));
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < 5; r++) appendExperiences(file, batch(r), { limit: 500, nowIso: NOW });
  const loaded = loadExperiences(file, { limit: 500 });
  const plan = deriveAdaptivePlan(loaded.entries, { taskType: 'CODING', servingContext: 16384, maxRepairs: 1 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(loaded.entries.length, 500);
  assert.ok(loaded.entries.length <= 500, 'hard-bounded list');
  assert.equal(plan.changed, true);
  assert.equal(summarizeExperience(loaded.entries).total, 500);
  // bounded wall time: the learning loop must never look like a benchmark.
  assert.ok(ms < 3000, `load+derive+append of 500 entries took ${ms.toFixed(1)}ms`);
  const bytes = fs.statSync(file).size;
  assert.ok(bytes < 1024 * 1024, `store stays small (${bytes} bytes for 500 lines)`);
  assert.equal(EXPERIENCE_STORE_LINES_DEFAULT, 2000, 'one small bounded store; no second store was created');
});