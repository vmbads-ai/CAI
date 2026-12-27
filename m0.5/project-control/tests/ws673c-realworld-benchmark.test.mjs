// WS673C (CAI-WORK-673C-REAL-WORLD-CODING-BENCHMARK): offline evidence
// test. Recomputes totals/ranking from the raw evidence JSON produced by
// local-realworld-benchmark.mjs. Runs no model, starts no server, touches
// no network and no live config: it only reads the stored raw results.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RAW = path.join(ROOT, 'reports/ws673c-raw-results.json');
const LIVE_PLUGIN = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
const LIVE_PLUGIN_SHA256_AT_673C = 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02';

const EXPECTED_MODELS = [
  'qwen2.5-coder-3b', 'granite3.3-2b', 'gemma3-1b', 'smollm2-1.7b',
  'qwen3-1.7b', 'qwen3-0.6b', 'llama3.2-1b-instruct-q4_0',
];

test('WS673C raw evidence: 7 mandatory models x 24 tasks, all loaded, orphan excluded', () => {
  const d = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  assert.deepEqual(d.results.map(r => r.model), EXPECTED_MODELS);
  assert.equal(d.results.some(r => r.model.includes('orphan')), false, 'orphan qwen35 blob must not be in the official ranking');
  assert.equal(d.tasks.length, 24);
  const groups = {};
  for (const r of d.results) {
    assert.equal(r.loadOk, true, `${r.model} must have loaded`);
    assert.equal(r.tasks.length, 24, r.model);
    for (const t of r.tasks) {
      groups[t.group] = (groups[t.group] || 0) + 1;
      assert.equal(typeof t.pass, 'boolean', `${r.model}/${t.task}`);
    }
  }
  assert.deepEqual(groups, { A: 28, B: 28, C: 21, D: 28, E: 28, F: 21, G: 14 });
});

test('WS673C recomputed ranking: coder-3b first, patch groups are the bottleneck', () => {
  const d = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  const totals = d.results.map(r => ({ model: r.model, total: r.tasks.filter(t => t.pass).length }));
  totals.sort((a, b) => b.total - a.total);
  assert.equal(totals[0].model, 'qwen2.5-coder-3b');
  assert.equal(totals[0].total, 15);
  assert.equal(totals[1].model, 'qwen3-1.7b');
  assert.equal(totals[1].total, 10);
  const byModel = Object.fromEntries(d.results.map(r => [r.model, r]));
  const group = (m, g) => byModel[m].tasks.filter(t => t.group === g && t.pass).length;
  // Coder is perfect on answer tasks (READ+DEBUG+PLAN = 11/11) after the
  // documented A4 re-score from stored raw outputs.
  assert.equal(group('qwen2.5-coder-3b', 'A'), 4);
  assert.equal(group('qwen2.5-coder-3b', 'B'), 4);
  assert.equal(group('qwen2.5-coder-3b', 'C'), 3);
  // No model passed any multi-file patch task (D) or iterative task (G).
  for (const m of EXPECTED_MODELS) {
    assert.equal(group(m, 'D'), 0, `${m} D group`);
    assert.equal(group(m, 'G'), 0, `${m} G group`);
  }
  // Exactly 5 patch-kind passes overall, all execution-verified.
  let patchPasses = 0;
  for (const r of d.results) {
    for (const t of r.tasks) {
      if (t.kind === 'patch' && t.pass) {
        patchPasses += 1;
        assert.equal(t.patchApplied, true, `${r.model}/${t.task}: pass requires applied patch`);
        assert.equal(t.testsPass, true, `${r.model}/${t.task}: pass requires green tests`);
      }
    }
  }
  assert.equal(patchPasses, 5);
  // Dominant failure mode is unapplyable diffs, recorded honestly.
  let unapplyable = 0;
  for (const r of d.results) {
    for (const t of r.tasks) {
      if (t.kind === 'patch' && (t.diff || '').trim() && !t.patchApplied) unapplyable += 1;
    }
  }
  assert.ok(unapplyable >= 50, `expected >=50 unapplyable diffs, got ${unapplyable}`);
});

test('WS673C governance: live plugin untouched, shared core still disabled', () => {
  if (!fs.existsSync(LIVE_PLUGIN)) return;
  const sha = crypto.createHash('sha256').update(fs.readFileSync(LIVE_PLUGIN)).digest('hex');
  assert.equal(sha, LIVE_PLUGIN_SHA256_AT_673C);
  const chain = JSON.parse(fs.readFileSync(path.join(path.dirname(LIVE_PLUGIN), 'fallback-chain.json'), 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true);
});
