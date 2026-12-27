// WS666 (CAI-WORK-666-SHADOW-SELECTION): fixture verification of the
// shadow model-selection gate -- task-specific evidence does not
// inherit across task types, expired/unknown/paid evidence fails
// closed, context and tool-calling are independent gates, hosted
// beats local, and selection never alters the execution path.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { selectModelForTask } from '../model-registry.mjs';
import { runAutonomousCodingCycle } from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';

const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const NOW = '2026-12-12T00:00:00.000Z';
function entry(over = {}) {
  return {
    ref: 'prov/coder-a', provider: 'prov', upstream_model_id: 'coder-a',
    cost_status: 'FREE_TIER_VERIFIED',
    cost_evidence: { source: 'fixture', accessed: '2026-12-12' },
    context_limit: 128000, tool_calling: true,
    evidence_at: '2026-12-12', stale_after_days: 30,
    capability_evidence: {
      verified_capabilities_from_benchmark: ['read', 'write', 'test', 'report'],
      clean_tasks: ['READ', 'PLAN', 'CODING', 'REPAIR'],
    },
    benchmark_history: { runs: 10, clean_passes: 9 },
    ...over,
  };
}
const caps = (tasks) => {
  const map = { READ: ['read'], PLAN: ['read', 'report'], CODING: ['read', 'write', 'test'], REPAIR: ['write', 'test'] };
  const s = new Set();
  for (const t of tasks) for (const c of map[t]) s.add(c);
  return { verified_capabilities_from_benchmark: [...s], clean_tasks: [...tasks] };
};

test('WS666 selection gates: task-specific evidence, expiry, cost, context, tools, privacy', () => {
  const full = entry();
  // 1) CODING selects only with CODING evidence.
  assert.equal(selectModelForTask([full], { taskType: 'CODING', contextRequired: 8192, nowIso: NOW }).selected?.ref, 'prov/coder-a');
  // 2) REPAIR does not inherit CODING evidence.
  const codingOnly = entry({ capability_evidence: caps(['CODING']) });
  const repairSel = selectModelForTask([codingOnly], { taskType: 'REPAIR', contextRequired: 8192, nowIso: NOW });
  assert.equal(repairSel.selected, null);
  assert.ok(repairSel.ranked[0].reasons.includes('INSUFFICIENT_CAPABILITY_EVIDENCE'));
  // 3) PLAN does not imply READ/CODING evidence either way.
  const planOnly = entry({ capability_evidence: caps(['PLAN']) });
  assert.equal(selectModelForTask([planOnly], { taskType: 'READ', nowIso: NOW }).selected, null);
  assert.ok(selectModelForTask([planOnly], { taskType: 'PLAN', nowIso: NOW }).selected);
  // 4) Context insufficient.
  const small = entry({ context_limit: 4096 });
  assert.ok(selectModelForTask([small], { taskType: 'READ', contextRequired: 8192, nowIso: NOW }).ranked[0].reasons.includes('CONTEXT_LIMIT_INSUFFICIENT'));
  // 5) Tool calling unverified blocks write-needing tasks.
  const noTools = entry({ tool_calling: false });
  assert.ok(selectModelForTask([noTools], { taskType: 'CODING', nowIso: NOW }).ranked[0].reasons.includes('TOOL_CALLING_UNVERIFIED'));
  // 6+7) Unverified / PAID cost never selected.
  for (const cost of ['UNKNOWN', 'PAID']) {
    const s = selectModelForTask([entry({ cost_status: cost })], { taskType: 'READ', nowIso: NOW });
    assert.equal(s.selected, null);
    assert.ok(s.ranked[0].reasons.includes('COST_NOT_VERIFIED_FREE'));
  }
  // 8) Expired evidence is not verified evidence.
  const expired = entry({ evidence_at: '2026-01-01', stale_after_days: 30 });
  const expSel = selectModelForTask([expired], { taskType: 'READ', nowIso: NOW });
  assert.equal(expSel.selected, null);
  assert.ok(expSel.ranked[0].reasons.includes('EVIDENCE_EXPIRED'));
  // 9) Privacy-sensitive excludes trial/data-use conditions.
  const trial = entry({ cost_evidence: { source: 'x', condition: 'trial key; data used to improve products' } });
  const priv = selectModelForTask([trial], { taskType: 'READ', privacySensitive: true, nowIso: NOW });
  assert.equal(priv.selected, null);
  assert.ok(priv.ranked[0].reasons.includes('PRIVACY_CONDITION'));
  // 12) No candidates -> selected null (never a guess).
  assert.equal(selectModelForTask([], { taskType: 'READ', nowIso: NOW }).selected, null);
  // 13) Corrupt-ish entries fail closed instead of throwing.
  const garbage = selectModelForTask([null, {}, { ref: 1 }], { taskType: 'READ', nowIso: NOW });
  assert.equal(garbage.selected, null);
});

test('WS666 hosted beats local; local wins only when hosted ineligible; selection is SHADOW_ONLY in cycle', async (t) => {
  const hosted = entry();
  const local = entry({
    ref: 'llama-local/k2-horizon-1b', provider: 'llama-local', upstream_model_id: 'k2',
    cost_status: 'FREE_VERIFIED_LOCAL', context_limit: 8192,
  });
  const sel = selectModelForTask([local, hosted], { taskType: 'CODING', contextRequired: 8192, nowIso: NOW });
  assert.equal(sel.selected.ref, 'prov/coder-a', 'hosted eligible ranks before local fallback');
  const localOnly = selectModelForTask([local], { taskType: 'CODING', contextRequired: 8192, nowIso: NOW });
  assert.equal(localOnly.selected.ref, 'llama-local/k2-horizon-1b');

  // Full stub cycle with shadow selection: execution unchanged, proposal recorded.
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws666-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws666-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws666-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const ev = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n} evidence\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm, e) => ({ name: nm, verified: true, evidence: e });
  const snapEntry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read', ev('read.txt')), cap('write', ev('write.txt')), cap('test', ev('test.txt')), cap('report', ev('report.txt'))],
  };
  const pins = [{ ref: 'prov/coder-a', provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(snapEntry), cost_source: 'fixture:ws666' }];
  const built = buildVerifiedSnapshot({ registryEntries: [snapEntry], pins, evidenceRoot: ws, createdAt: NOW });
  assert.equal(built.ok, true);
  const report = await runAutonomousCodingCycle({
    root: repo, workspace: ws,
    task: { id: 'WS666-1', title: 'Fix the failing add() bug', description: 'add returns a-b; tests fail.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' },
    snapshot: built.envelope,
    snapshotConsumeOpts: { registryEntries: [snapEntry], pins, evidenceRoot: ws },
    modelRunner: async ({ workdir }) => { fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n'); return { exitCode: 0 }; },
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS666_FIXTURE_STUB' }),
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
    shadowSelectionOpts: { models: [hosted, local], registryHash: 'f'.repeat(64), registryVersion: 2, evidenceAt: NOW, staleAfterDays: 30, nowIso: NOW },
  });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(report.shadow_selection.status, 'SHADOW_ONLY');
  assert.equal(report.shadow_selection.selected.ref, 'prov/coder-a');
  assert.equal(report.shadow_selection.authorization.decision, 'NOT_GRANTED');
  const shadowStage = report.stages.find((s) => s.stage === 'model-selection-shadow');
  assert.ok(shadowStage && shadowStage.ok);
});
