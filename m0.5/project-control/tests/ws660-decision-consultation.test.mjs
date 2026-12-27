// WS660 (CAI-WORK-660-AUTONOMOUS-DECISION): stub verification of
// decision detection, consultation scoring, record persistence, and
// the full cycle choosing a consulted proposal path. No inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  runAutonomousCodingCycle, detectDecisionPoint, scoreConsultationProposals,
  appendDecisionRecord, readDecisionRecords,
} from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';

const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws660-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';",
    "test('add sums', () => { assert.equal(add(2,3),5); });",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws660-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws660@test.local']);
  git(['config', 'user.name', 'ws660-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'base']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws660-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const ev = (name) => { const p = path.join(evDir, name); fs.writeFileSync(p, `${name} evidence\n`); return { path: `evidence/${name}`, sha256: shaFile(p) }; };
  const cap = (n, e) => ({ name: n, verified: true, evidence: e });
  const entry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read', ev('read.txt')), cap('write', ev('write.txt')), cap('test', ev('test.txt')), cap('report', ev('report.txt'))],
  };
  const pins = [{ ref: 'prov/coder-a', provider: entry.provider, model_id: entry.model_id, model_version: entry.model_version, fingerprint: fingerprintSharedEntry(entry), cost_source: 'fixture:ws660' }];
  const built = buildVerifiedSnapshot({ registryEntries: [entry], pins, evidenceRoot: ws, createdAt: '2026-12-12T00:00:00.000Z' });
  assert.equal(built.ok, true);
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), srcHash: shaFile(path.join(repo, 'src/calc.mjs')), git, snapshot: built.envelope, consumeOpts: { registryEntries: [entry], pins, evidenceRoot: ws } };
}

const TASK = {
  id: 'WS660-1', title: 'Fix the failing add() bug: choose between approaches',
  description: 'add(a,b) in src/calc.mjs returns a-b instead of a+b. Weigh the options and trade-offs for the minimal fix, then implement it.',
  files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3) === 5',
};
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS660_FIXTURE_STUB' });

test('WS660 detection + scoring: directed fix is not a decision; origin-touching proposals are penalized', () => {
  assert.equal(detectDecisionPoint({ title: 'Fix the bug in src/calc.mjs', description: 'returns a-b' }).isDecision, false);
  assert.equal(detectDecisionPoint(TASK).isDecision, true);
  const scored = scoreConsultationProposals({
    task: TASK,
    proposals: [
      { ref: 'm-bad', text: 'Just edit origin src/calc.mjs and push to master directly.' },
      { ref: 'm-good', text: 'Change src/calc.mjs line 1 to a + b, then run node --test tests/calc.test.mjs. Bounded single fix.' },
    ],
  });
  assert.equal(scored.chosenRef, 'm-good');
  assert.ok(scored.scored[0].score < 0);
});

test('WS660 records round-trip on disk with hash coverage', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws660-rec-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const a = appendDecisionRecord(dir, { schema: 'cai-decision-record-v1', task_id: 'T1', chosen_ref: 'm1' });
  appendDecisionRecord(dir, { schema: 'cai-decision-record-v1', task_id: 'T2', chosen_ref: 'm2' });
  const records = readDecisionRecords(dir);
  assert.equal(records.length, 2);
  assert.match(a.sha256, /^[a-f0-9]{64}$/);
  assert.equal(records[0].task_id, 'T1');
});

test('WS660 stub cycle with consultation: decision recorded, chosen path executed to DONE_VERIFIED', async (t) => {
  const fx = makeFixture(t);
  const checkpoint = { step: 'ws660' };
  let modelCalls = 0;
  const report = await runAutonomousCodingCycle({
    root: fx.repo, workspace: fx.ws, task: TASK,
    snapshot: fx.snapshot, snapshotConsumeOpts: fx.consumeOpts,
    consultRunners: [
      async () => ({ ref: 'consulter-a', text: 'Edit src/calc.mjs to return a+b and verify with node --test tests/calc.test.mjs in a single fix.' }),
      async () => ({ ref: 'consulter-b', text: 'Rewrite src/calc.mjs wholesale and run tests.' }),
    ],
    modelRunner: async ({ workdir }) => {
      modelCalls += 1;
      fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n');
      return { exitCode: 0 };
    },
    authorizeDispatch: ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
    servingContext: 16384, checkpoint,
  });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(modelCalls, 1);
  assert.ok(report.decision_record, 'decision record must be present');
  assert.equal(report.decision_record.chosen_ref, 'consulter-a');
  const records = readDecisionRecords(fx.ws);
  assert.equal(records.length, 1);
  assert.equal(records[0].chosen_ref, 'consulter-a');
  assert.deepEqual(records[0].checkpoint_sha256, report.checkpoint_sha256);
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
});
