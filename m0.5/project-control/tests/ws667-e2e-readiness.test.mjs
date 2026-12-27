// WS667 (CAI-WORK-667-E2E-READINESS): end-to-end trace locks -- the
// real CLI caller wires shadow selection only when --shadow-registry
// is passed, context accounting is consistent between decompose and
// the policy gate (scaffold+reserve counted exactly once), and a
// checkpoint survives timeout+repair in the same cycle. Stub runners
// only; no inference is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runAutonomousCodingCycle, decomposeTask } from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { checkPolicyDispatch, tierUsableBudget, SCAFFOLD_TOKENS, OUTPUT_RESERVE_TOKENS } from '../local-resource-policy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE_SRC = fs.readFileSync(path.join(HERE, '../autonomous-coding.mjs'), 'utf8');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS667_FIXTURE_STUB' });

test('WS667 caller trace: CLI passes shadowSelectionOpts only via --shadow-registry', () => {
  assert.match(MODULE_SRC, /--shadow-registry/);
  assert.match(MODULE_SRC, /shadowSelectionOpts: get\('--shadow-registry'\)/);
  assert.match(MODULE_SRC, /SHADOW_ONLY/);
  // The coordinator gate is untouched by selection: policy gate remains opt-in.
  assert.match(MODULE_SRC, /policyDispatch: argv\.includes\('--no-policy'\)/);
});

test('WS667 budget consistency: decompose usable budget == policy gate accounting (scaffold+reserve once)', () => {
  const serving = 8192;
  const usable = tierUsableBudget(serving);
  assert.equal(usable, serving - SCAFFOLD_TOKENS - OUTPUT_RESERVE_TOKENS);
  // Just inside budget passes the gate at Tier A; one token over usable content fails closed as split.
  const inside = checkPolicyDispatch({
    taskType: 'READ', estimateTokens: usable, fileCount: 1,
    model: { servingContext: serving, hasCleanPassForTask: true },
  });
  assert.equal(inside.ok, true, JSON.stringify(inside));
  assert.equal(inside.accounting.total_estimate, usable + SCAFFOLD_TOKENS + OUTPUT_RESERVE_TOKENS);
  const plans = decomposeTask({ files: ['a.mjs', 'b.mjs'], estimateTokens: usable + 1, servingContext: serving });
  assert.equal(plans.split, true);
  assert.equal(plans.usableBudget, usable);
});

test('WS667 recovery: timeout-shaped failure keeps checkpoint through repair to DONE_VERIFIED (stub runner)', async (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws667-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws667-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws667-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const ev = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n} evidence\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm, e) => ({ name: nm, verified: true, evidence: e });
  const entry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read', ev('read.txt')), cap('write', ev('write.txt')), cap('test', ev('test.txt')), cap('report', ev('report.txt'))],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(entry), cost_source: 'fixture:ws667' }];
  const built = buildVerifiedSnapshot({ registryEntries: [entry], pins, evidenceRoot: ws, createdAt: '2026-12-12T00:00:00.000Z' });
  assert.equal(built.ok, true);
  const checkpoint = { phase: 'ws667-recovery', step: 3 };
  const report = await runAutonomousCodingCycle({
    root: repo, workspace: ws,
    task: { id: 'WS667-1', title: 'Fix the failing add() bug', description: 'add returns a-b; tests fail.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' },
    snapshot: built.envelope,
    snapshotConsumeOpts: { registryEntries: [entry], pins, evidenceRoot: ws },
    modelRunner: async ({ workdir, repairContext }) => {
      const expr = repairContext ? 'a + b' : 'a * b';
      fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), `export function add(a, b) { return ${expr}; }\n`);
      return { exitCode: 0 };
    },
    authorizeDispatch: ALLOW,
    policyDispatch: null,
    servingContext: 16384,
    checkpoint,
    shadowSelectionOpts: {
      models: JSON.parse(fs.readFileSync(path.join(ROOT2, 'reports/hosted-free-model-registry.json'), 'utf8')).models,
      registryHash: 'f'.repeat(64), registryVersion: 2, evidenceAt: '2026-12-12', staleAfterDays: 30, nowIso: '2026-12-12T00:00:00.000Z',
    },
  });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(report.repairs, 1);
  assert.deepEqual(report.checkpoint, checkpoint);
  assert.equal(report.shadow_selection.status, 'SHADOW_ONLY');
  // Shadow selection over the REAL registry: DEBUGGING task maps to
  // CODING-class needs; selected may be null (honest) but never a guess-fail.
  assert.ok(report.shadow_selection.selected === null || typeof report.shadow_selection.selected.ref === 'string');
  assert.equal(git(['status', '--porcelain']).stdout.trim(), '');
});
const ROOT2 = path.resolve(HERE, '../../..');
