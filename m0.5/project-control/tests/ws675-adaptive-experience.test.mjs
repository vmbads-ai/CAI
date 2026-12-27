// WS675 (CAI-WORK-675 ADAPTIVE EXPERIENCE CORE): pure bounded learning
// loop reused across CAI. No I/O, no inference, no authorization effect.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  recordExperience, evaluateExperience, getExperience, summarizeExperience, updatePolicy,
  EXPERIENCE_LIMIT_DEFAULT,
} from '../adaptive-experience.mjs';
import { runAutonomousCodingCycle } from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import crypto from 'node:crypto';

const SHA = 'a'.repeat(64);
const NOW = '2026-12-13T00:00:00.000Z';
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('WS675 evaluate: success needs evidence sha (operation-recovery rule)', () => {
  assert.equal(evaluateExperience({ outcome: 'DONE_VERIFIED', evidenceSha256: SHA }).quality, 'VERIFIED');
  const noEv = evaluateExperience({ outcome: 'DONE_VERIFIED' });
  assert.equal(noEv.quality, 'REPORTED');
  assert.ok(noEv.reasons.includes('SUCCESS_WITHOUT_EVIDENCE'));
  assert.equal(evaluateExperience({ outcome: 'FAILED', evidenceSha256: SHA }).quality, 'UNVERIFIED');
  assert.equal(evaluateExperience({ outcome: 'BOGUS' }).quality, 'UNVERIFIED');
  assert.equal(evaluateExperience({}).quality, 'UNVERIFIED');
});

test('WS675 record/get/summarize: bounded FIFO, relevant retrieval, no input mutation', () => {
  const seed = [{ taskType: 'CODING', modelRef: 'prov/old', capabilities: ['read'], outcome: 'DONE_VERIFIED', quality: 'VERIFIED', evidenceSha256: SHA, at: '2026-12-01T00:00:00.000Z' }];
  const r = recordExperience(seed, {
    taskType: 'coding', modelRef: 'prov/coder', capabilities: ['read', 'write', 'test'],
    outcome: 'DONE_VERIFIED', evidenceSha256: SHA, at: NOW, source: 'test',
  });
  assert.equal(r.ok, true);
  assert.equal(seed.length, 1, 'input array must not be mutated');
  assert.equal(r.entries.length, 2);
  assert.equal(r.record.taskType, 'CODING');
  const got = getExperience(r.entries, { taskType: 'CODING', modelRef: 'prov/coder', capabilities: ['write'], limit: 1, nowIso: NOW });
  assert.equal(got[0].modelRef, 'prov/coder');
  const sum = summarizeExperience(r.entries);
  assert.equal(sum.total, 2);
  assert.equal(sum.byModel['prov/coder'].verified, 1);
  assert.equal(sum.byTaskType.CODING.reliability, 1);
  assert.equal(sum.authorization.decision, 'NOT_GRANTED');
  // Invalid records fail closed and keep prior entries untouched.
  const bad = recordExperience(r.entries, { outcome: 'DONE_VERIFIED' });
  assert.equal(bad.ok, false);
  assert.equal(bad.entries.length, 2);
  // Bound: default cap holds.
  let many = [];
  for (let i = 0; i < EXPERIENCE_LIMIT_DEFAULT + 25; i++) {
    many = recordExperience(many, { taskType: 'TESTING', outcome: 'FAILED', at: NOW }).entries;
  }
  assert.equal(many.length, EXPERIENCE_LIMIT_DEFAULT);
  assert.equal(getExperience(many, { taskType: 'TESTING', nowIso: NOW }).length, 0, 'UNVERIFIED never retrieved as usable experience');
});

test('WS675 autonomous cycle: opt-in experience recording never alters execution or verdict', async (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws675-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws675-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws675-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const snapEntry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test'), cap('report')],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(snapEntry), cost_source: 'fixture:ws675' }];
  const built = buildVerifiedSnapshot({ registryEntries: [snapEntry], pins, evidenceRoot: ws, createdAt: NOW });
  assert.equal(built.ok, true);
  const common = {
    root: repo, workspace: ws,
    task: { id: 'WS675-1', title: 'Fix the failing add() bug', description: 'add returns a-b; tests fail.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' },
    snapshot: built.envelope,
    snapshotConsumeOpts: { registryEntries: [snapEntry], pins, evidenceRoot: ws },
    modelRunner: async ({ workdir }) => { fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n'); return { exitCode: 0 }; },
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS675_FIXTURE_STUB' }),
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
  };
  const without = await runAutonomousCodingCycle({ ...common, workspace: path.join(ws, 'w1') });
  assert.equal(without.ok, true, JSON.stringify(without.stages));
  assert.equal(without.experience, null, 'no experienceOpts => no behaviour change');
  assert.equal(without.stages.some((s) => s.stage === 'experience'), false);

  const withExp = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'w2'),
    experienceOpts: { entries: [], modelRef: 'prov/coder-a', nowIso: NOW },
  });
  assert.equal(withExp.ok, true, JSON.stringify(withExp.stages));
  assert.equal(withExp.experience.recorded, true);
  assert.equal(withExp.experience.record.outcome, 'DONE_VERIFIED');
  assert.equal(withExp.experience.record.quality, 'VERIFIED');
  assert.equal(withExp.experience.summary.total, 1);
  assert.equal(withExp.authorization.decision, 'NOT_GRANTED');
  // WS675 policy proposal: bounded and proposal-only through the cycle.
  assert.equal(withExp.experience.policy.authorization.decision, 'NOT_GRANTED');
  assert.deepEqual(withExp.experience.policy.policy, {}, 'a single verified run is below minRuns => nothing preferred');
  // With 3 prior VERIFIED runs for the same taskType+modelRef the proposal
  // names that model; per-taskType learning keeps other taskTypes out.
  const observedTaskType = withExp.experience.record.taskType;
  const seeded = [];
  for (let i = 0; i < 3; i++) {
    seeded.push({ taskType: observedTaskType, modelRef: 'prov/coder-a', capabilities: ['read', 'write', 'test'], outcome: 'DONE_VERIFIED', quality: 'VERIFIED', evidenceSha256: 'b'.repeat(64), at: '2026-12-10T00:00:00.000Z' });
  }
  const withPolicy = await runAutonomousCodingCycle({
    ...common, workspace: path.join(ws, 'w3'),
    experienceOpts: { entries: seeded, modelRef: 'prov/coder-a', nowIso: NOW },
  });
  assert.equal(withPolicy.ok, true, JSON.stringify(withPolicy.stages));
  const tt = withPolicy.experience.record.taskType;
  assert.equal(tt, observedTaskType);
  assert.deepEqual(withPolicy.experience.policy.policy[tt].preferred, ['prov/coder-a']);
  assert.deepEqual(Object.keys(withPolicy.experience.policy.policy), [tt], 'other taskTypes stay absent (merge-friendly)');
});

test('WS675 updatePolicy: per-taskType, min-run guard, bounded, deterministic, proposal-only', () => {
  const mk = (taskType, modelRef, quality, at = NOW) => ({ taskType, modelRef, capabilities: [], outcome: 'DONE_VERIFIED', quality, evidenceSha256: quality === 'VERIFIED' ? SHA : null, at });
  const entries = [
    ...Array.from({ length: 3 }, () => mk('CODING', 'prov/a', 'VERIFIED')),
    ...Array.from({ length: 2 }, () => mk('CODING', 'prov/b', 'VERIFIED')),
    ...Array.from({ length: 5 }, () => mk('CODING', 'prov/d', 'REPORTED')),
    ...Array.from({ length: 2 }, () => mk('TESTING', 'prov/c', 'VERIFIED')),
    ...Array.from({ length: 4 }, () => mk('DEBUGGING', 'prov/e', 'UNVERIFIED')),
  ];
  // minRuns=3: only prov/a qualifies for CODING; TESTING below floor; DEBUGGING never.
  const p3 = updatePolicy(entries, {}, { minRuns: 3 });
  assert.deepEqual(p3.policy.CODING.preferred, ['prov/a']);
  assert.equal(p3.policy.TESTING, undefined);
  assert.equal(p3.policy.DEBUGGING, undefined);
  // minRuns=2: per-taskType learning separates CODING from TESTING.
  const p2 = updatePolicy(entries, {}, { minRuns: 2 });
  assert.deepEqual(p2.policy.CODING.preferred, ['prov/a', 'prov/b']);
  assert.deepEqual(p2.policy.TESTING.preferred, ['prov/c']);
  assert.equal(p2.policy.DEBUGGING, undefined, 'UNVERIFIED never teaches');
  // Bounded: 5 qualifying models, cap 2 -> preferred capped and deterministic.
  const many = ['m1', 'm2', 'm3', 'm4', 'm5'].flatMap((m) => [0, 1, 2].map(() => mk('CODING', m, 'VERIFIED')));
  const capped = updatePolicy(many, {}, { minRuns: 3, maxModelsPerTask: 2 });
  assert.deepEqual(capped.policy.CODING.preferred, ['m1', 'm2'], 'cap + deterministic modelRef tie-break');
  assert.equal(capped.details.CODING.length, 2);
  // Guards clamp: absurd options cannot explode the policy.
  const wild = updatePolicy(many, {}, { minRuns: 99999, maxModelsPerTask: 99999 });
  assert.deepEqual(wild.policy, {}, 'minRuns above cap qualifies nothing');
  const wide = updatePolicy(many, {}, { minRuns: 1, maxModelsPerTask: 99999 });
  assert.equal(wide.policy.CODING.preferred.length, 5, 'hard cap 10 >= 5 models here');
  assert.equal(wide.guards.maxModelsPerTask, 10);
  // No mutation of currentPolicy; merge-friendly `changed` semantics.
  const current = { CODING: { preferred: ['prov/a'] }, TESTING: { preferred: ['prov/legacy'] } };
  const frozen = JSON.stringify(current);
  const again = updatePolicy(entries, current, { minRuns: 3 });
  assert.equal(JSON.stringify(current), frozen, 'currentPolicy not mutated');
  assert.equal(again.changed, false, 'identical proposal for CODING; TESTING absent => merge keeps caller entry');
  assert.equal(updatePolicy(entries, { CODING: { preferred: ['prov/zzz'] } }, { minRuns: 3 }).changed, true);
  assert.equal(again.authorization.decision, 'NOT_GRANTED');
  // Empty/invalid inputs are safe.
  assert.deepEqual(updatePolicy([], {}, {}).policy, {});
  assert.deepEqual(updatePolicy('nope', null, {}).policy, {});
});

test('WS675 reuse: existing CAI stores normalize into experiences honestly', () => {
  // operation-recovery.mjs vocabulary: COMPLETED needs evidence else it is a claim.
  assert.equal(recordExperience([], { taskType: 'CODING', modelRef: 'prov/a', outcome: 'COMPLETED', evidenceSha256: SHA, at: NOW }).record.quality, 'VERIFIED');
  assert.equal(recordExperience([], { taskType: 'CODING', modelRef: 'prov/a', outcome: 'COMPLETED', at: NOW }).record.quality, 'REPORTED');
  assert.equal(recordExperience([], { taskType: 'CODING', modelRef: 'prov/a', outcome: 'UNKNOWN', evidenceSha256: SHA, at: NOW }).record.quality, 'UNVERIFIED');
  assert.equal(recordExperience([], { modelRef: 'prov/a', outcome: 'DONE_VERIFIED', at: NOW }).ok, false, 'taskType required (fail-closed)');
  // decision-records.jsonl line: line_sha256 IS valid evidence (cai-decision-record-v1).
  const line = { schema: 'cai-decision-record-v1', task_id: 'WS675-1', chosen_ref: 'prov/coder-a', chosen_score: 0.8, line_sha256: 'c'.repeat(64), at: NOW };
  const fromDecision = recordExperience([], {
    taskType: 'CODING', modelRef: line.chosen_ref, outcome: 'DONE_VERIFIED',
    evidenceSha256: line.line_sha256, at: line.at, source: 'decision-records.jsonl',
  });
  assert.equal(fromDecision.record.quality, 'VERIFIED');
  assert.equal(fromDecision.record.source, 'decision-records.jsonl');
  // plugin model-profiles.json traffic counters: success>0 but NO evidence sha => REPORTED (claim only).
  const profile = { ref: 'opencode/muse-ember-1.1-free', success: 100, failure: 12, healthScore: 0.893 };
  const fromProfile = recordExperience([], {
    taskType: 'CODING', modelRef: profile.ref, outcome: profile.success > 0 ? 'COMPLETED' : 'FAILED',
    at: NOW, source: 'model-profiles.json',
  });
  assert.equal(fromProfile.record.quality, 'REPORTED', 'traffic counters are claims, never verified evidence');
  // A VERIFIED entry outranks the REPORTED one at the same recency.
  const ranked = getExperience([fromDecision.record, fromProfile.record], { taskType: 'CODING', nowIso: NOW });
  assert.equal(ranked[0].modelRef, 'prov/coder-a');
  assert.ok(ranked[0].score > ranked[1].score);
});
