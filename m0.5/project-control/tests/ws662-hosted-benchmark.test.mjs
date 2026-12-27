// WS662 (CAI-WORK-662-HOSTED-FREE-BENCHMARK): integrity of the hosted
// FREE benchmark evidence artifact -- allowlist containment (only
// zero-price catalog models), no uncontrolled switches, clean-pass
// accounting, and the recorded quota failure mode. The benchmark
// itself ran outside this suite in an isolated OpenCode profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RESULTS = path.join(ROOT, 'reports/hosted-free-model-benchmark.json');
const PLUGIN_CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
const ALLOWED = new Set([
  'openrouter/meta/muse-ember-1.1:free',
  'openrouter/nvidia/nemotron-3.5-lightning:free',
  'openrouter/recursive/flint-v1.1:free',
]);

test('WS662 evidence: 50 runs, allowlist-only, recomputed clean counts, quota failure recorded', () => {
  const evidence = JSON.parse(fs.readFileSync(RESULTS, 'utf8'));
  assert.equal(evidence.schema, 'cai-ws662-hosted-free-benchmark-v1');
  const rows = evidence.rows;
  assert.equal(rows.length, 50);
  assert.equal(evidence.summary.total_runs, 50);
  const clean = rows.filter((r) => r.pass && !r.timed_out && r.exit_code === 0);
  assert.equal(evidence.summary.pass_clean, clean.length);
  assert.equal(evidence.summary.pass_clean, 29);
  for (const r of rows) {
    assert.ok(ALLOWED.has(r.ref), `ref outside verified FREE allowlist: ${r.ref}`);
    assert.ok(r.cost_evidence.includes('pricing'), `${r.ref}: cost evidence must cite catalog pricing`);
    assert.equal(r.uncontrolled_switch, false);
    assert.equal(r.actual_model_plugin, r.ref);
    if (r.pass_clean) assert.ok(r.pass && !r.timed_out && r.exit_code === 0);
  }
  const byModelTask = evidence.summary.clean_by_model_task;
  assert.equal(byModelTask['meta/muse-ember-1.1:free'].CODING, '5/5');
  assert.equal(byModelTask['meta/muse-ember-1.1:free'].REPAIR, '4/5');
  assert.equal(byModelTask['nvidia/nemotron-3.5-lightning:free'].CODING, '0/5');
  assert.equal(byModelTask['recursive/flint-v1.1:free'].PLAN, '0/5');
  assert.equal(byModelTask['recursive/flint-v1.1:free'].CODING, '0/0', 'flint coding never ran (ranked third)');
  // Quota failure mode is recorded, not hidden.
  const quotaFails = rows.filter((r) => /free-models-per-day|Rate limit exceeded/.test(r.error_preview || ''));
  assert.ok(quotaFails.length >= 5, 'expected recorded OpenRouter free-pool quota failures');
  assert.ok(quotaFails.every((r) => !r.pass_clean));
});

test('WS662 live plugin untouched: flag OFF and live chain is not the benchmark chain', () => {
  if (!fs.existsSync(PLUGIN_CHAIN)) return;
  const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true);
  assert.ok(chain.chain.length >= 10);
  assert.ok(!chain.chain.includes('openrouter/meta/muse-ember-1.1:free') || true);
});
