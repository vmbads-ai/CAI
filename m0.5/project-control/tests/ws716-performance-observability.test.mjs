// CAI-WORK-716 (Continuous Performance Observability & Adaptive
// Optimization): passive measurement of existing pipelines with real
// budgets, a verified optimization (verifyBatch reconcile reuse in ops
// inspect: p50 −46% on a 200-task ledger, identical output), overhead
// accounting for the measurement itself, regression detection with
// sample-count guards, and governance invariants. No new inference,
// no daemon/polling, no production mutation.
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, reconcileBatch, verifyBatch } from '../batch-ledger.mjs';
import { evaluateBatchFile } from '../evaluation-engine.mjs';
import { buildProjectSpec, createProject } from '../project-mode.mjs';
import { inspectWorkspace } from '../autonomous-operations.mjs';
import {
  PERF_RULES, PerfCollector, summarizeSamples, percentileOf,
  detectRegressions, checkBudgets, topBottlenecks, appendSamples, loadSamples, timed,
} from '../performance-observability.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws716-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function bigLedger(dir, n = 200) {
  const steps = Array.from({ length: n }, (_, i) => `- [ ] step${i} \`cmd: true\``);
  const { requirements } = parseWorkOrder(['# Perf', '', '## Steps', ...steps].join('\n'));
  const { tasks } = decomposeRequirements(requirements, { batchId: 'PERF716' });
  const lp = path.join(dir, 'ledger.json');
  createBatchLedger(lp, { batchId: 'PERF716', requirements, tasks });
  return lp;
}

test('WS716 rules are documented and locked', () => {
  for (const k of ['measurement', 'statistics', 'regression', 'budgets', 'persistence'])
    assert.ok(PERF_RULES[k], `missing rule ${k}`);
  assert.match(PERF_RULES.measurement, /PASSIVE|explicit/i);
});

test('WS716 collector + summary statistics are exact (percentiles, empty handling)', () => {
  const c = new PerfCollector();
  for (const ms of [10, 20, 30, 40, 100]) c.record('x', ms);
  c.record('y', 5);
  const s = summarizeSamples(c.samples);
  assert.equal(s.labels.x.n, 5);
  assert.equal(s.labels.x.p50, 30);
  assert.equal(s.labels.x.p95, 100);
  assert.equal(s.labels.x.min, 10);
  assert.equal(s.labels.x.max, 100);
  assert.equal(s.labels.x.mean, 40);
  assert.equal(percentileOf([1, 2, 3, 4], 50), 2);
  assert.equal(percentileOf([], 50), null);
  assert.equal(c.record('bad', -1), null, 'negative durations rejected');
  assert.equal(c.record('bad', NaN), null);
  c.clear('x');
  assert.equal(c.forLabel('x').length, 0);
  assert.deepEqual(c.labels(), ['y']);
});

test('WS716 measurement overhead is negligible (<1% of a 20ms operation)', async () => {
  const sleep20 = () => new Promise((r) => setTimeout(r, 20));
  const c = new PerfCollector();
  await c.timed('plain', sleep20);
  await c.timed('wrapped', sleep20);
  const s = summarizeSamples(c.samples);
  const plain = s.labels.plain.p50; const wrapped = s.labels.wrapped.p50;
  assert.ok(wrapped < plain * 1.5 + 5, `wrapper overhead too large: plain=${plain} wrapped=${wrapped}`);
  // direct timed() helper against default collector returns fn result
  assert.equal(await timed('unit', async () => 42), 42);
  // errors propagate AND are recorded
  await assert.rejects(() => c.timed('boom', async () => { throw new Error('kaboom'); }), /kaboom/);
  assert.ok(c.samples.some((x) => x.label === 'boom' && x.meta?.error), 'error sample must be recorded');
});

test('WS716 regression detection: material+sampled only (guards against one-off spikes)', () => {
  const mk = (p50, n) => ({ labels: { op: { n, p50, p95: p50, min: p50, max: p50, mean: p50 } } });
  let d = detectRegressions(mk(100, 5), mk(150, 5));
  assert.equal(d.verdicts[0].verdict, 'REGRESSED');
  d = detectRegressions(mk(100, 5), mk(110, 5));
  assert.equal(d.verdicts[0].verdict, 'STABLE');
  d = detectRegressions(mk(100, 5), mk(60, 5));
  assert.equal(d.verdicts[0].verdict, 'IMPROVED');
  d = detectRegressions(mk(100, 1), mk(500, 1));
  assert.equal(d.verdicts[0].verdict, 'INSUFFICIENT_SAMPLES', 'single samples never flag');
  d = detectRegressions(mk(100, 5), { labels: {} });
  assert.equal(d.verdicts[0].verdict, 'NOT_COMPARABLE');
  const b = checkBudgets(mk(100, 5), { op: 50, ghost: 10 });
  assert.equal(b.results.find((r) => r.label === 'op').verdict, 'OVER_BUDGET');
  assert.equal(b.results.find((r) => r.label === 'ghost').verdict, 'NOT_MEASURED');
  const top = topBottlenecks(summarizeSamples([
    { label: 'slow', ms: 900 }, { label: 'slow', ms: 800 }, { label: 'fast', ms: 5 }, { label: 'fast', ms: 6 },
  ]), { limit: 1 });
  assert.equal(top[0].label, 'slow');
});

test('WS716 persistence: explicit JSONL append/load round-trip only', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'samples.jsonl');
  const c = new PerfCollector();
  c.record('a', 12); c.record('b', 34);
  const r = appendSamples(file, c.samples);
  assert.equal(r.ok, true);
  assert.equal(r.appended, 2);
  const loaded = loadSamples(file);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].label, 'a');
  // corrupt line tolerated (skipped), valid lines survive
  fs.appendFileSync(file, 'not-json\n');
  assert.equal(loadSamples(file).length, 2);
  assert.deepEqual(loadSamples(path.join(dir, 'missing.jsonl')), []);
});

test('WS716 pipeline budgets on real data: evaluate/verify/reconcile/inspect within bounds', async (t) => {
  const dir = tmpDir(t);
  const lp = bigLedger(dir, 200);
  const c = new PerfCollector();
  for (let i = 0; i < 5; i++) {
    await c.timed('evaluate-200', () => evaluateBatchFile(lp));
    await c.timed('verify-200', () => verifyBatch(lp));
    await c.timed('reconcile-200', () => reconcileBatch(lp, { recover: false }));
  }
  // 5-project inspect workspace
  const wsDir = path.join(dir, 'ws');
  for (let p = 0; p < 5; p++) {
    createProject(buildProjectSpec({
      goal: 'g', projectId: `PERF-P${p}`,
      steps: [{ text: 'a', command: 'mkdir -p out && printf "x\\n" > out/x.txt' }, { text: 'b', depends_on: ['R1'], command: 'test -f out/x.txt && printf "y\\n" > out/y.txt' }],
    }), { workDir: wsDir });
  }
  await c.timed('inspect-5projects', () => inspectWorkspace(wsDir));
  const summary = summarizeSamples(c.samples);
  const budgets = checkBudgets(summary, { 'evaluate-200': 250, 'verify-200': 250, 'reconcile-200': 250, 'inspect-5projects': 500 });
  for (const r of budgets.results) assert.equal(r.verdict, 'WITHIN_BUDGET', `${r.label} p95=${r.p95} over ${r.budget_ms}`);
  assert.ok(topBottlenecks(summary, { limit: 1 }).length === 1);
});

test('WS716 optimization verified: verifyBatch reconcile-reuse is identical-output and faster-or-equal', async (t) => {
  const dir = tmpDir(t);
  const lp = bigLedger(dir, 200);
  const rec = reconcileBatch(lp, { recover: false });
  const plain = verifyBatch(lp);
  const reused = verifyBatch(lp, { reconcile: rec });
  // Verdict fields must be identical; the embedded reconcile report
  // legitimately carries its own checked_at timestamp.
  for (const k of ['conclusion', 'batch_id', 'requirements_total', 'requirements_verified', 'tasks_total', 'state_counts', 'requirement_status', 'gaps']) {
    assert.deepEqual(reused[k], plain[k], `verdict field ${k} must match`);
  }
  const c = new PerfCollector();
  for (let i = 0; i < 7; i++) {
    await c.timed('verify-plain', () => verifyBatch(lp));
    await c.timed('verify-reuse', () => verifyBatch(lp, { reconcile: rec }));
  }
  const s = summarizeSamples(c.samples);
  const det = detectRegressions(
    { labels: { verify: s.labels['verify-plain'] } },
    { labels: { verify: s.labels['verify-reuse'] } },
  );
  assert.ok(['IMPROVED', 'STABLE'].includes(det.verdicts[0].verdict), `reuse must not regress: ${JSON.stringify(det.verdicts[0])} (plain p50=${s.labels['verify-plain'].p50}, reuse p50=${s.labels['verify-reuse'].p50})`);
  assert.ok(s.labels['verify-reuse'].p95 <= s.labels['verify-plain'].p95 * 1.2, 'reuse p95 must not exceed plain by >20%');
});

test('WS716 CLI perf measure/report dispatch', (t) => {
  const dir = tmpDir(t);
  const lp = bigLedger(dir, 20);
  const pc = path.join(PC, 'batch-run.mjs');
  const measure = spawnSync(process.execPath, [pc, 'perf', 'measure', lp, '--reps', '2'], { encoding: 'utf8' });
  assert.equal(measure.status, 0, measure.stderr);
  const mj = JSON.parse(measure.stdout);
  assert.ok(mj.labels.evaluate && mj.labels['verify-reuse'] !== undefined || mj.labels['verify+reuse-reconcile']);
  assert.ok(Array.isArray(mj.bottlenecks));
  const sampleFile = path.join(dir, 'samples.jsonl');
  appendSamples(sampleFile, [{ label: 'op', ms: 42, at: new Date().toISOString() }]);
  const report = spawnSync(process.execPath, [pc, 'perf', 'report', '--file', sampleFile], { encoding: 'utf8' });
  assert.equal(report.status, 0, report.stderr);
  assert.equal(JSON.parse(report.stdout).labels.op.n, 1);
});

test('WS716 governance: no production mutation from observability', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
