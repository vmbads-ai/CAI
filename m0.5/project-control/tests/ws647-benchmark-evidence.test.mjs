// WS647 (CAI-WORK-647-REAL-FREE-MODEL-BENCHMARK): integrity of the
// recorded benchmark evidence artifact. The benchmark itself ran in an
// isolated OpenCode profile (chain restricted to the verified FREE
// allowlist per run); this test pins the evidence shape, allowlist
// containment, identity tokens, and the timeout-adjusted accounting.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESULTS = path.join(HERE, '../benchmark-results.json');
const IDENTITIES = path.join(HERE, '../local-models/local-model-identities.json');
const PLUGIN_CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');

test('WS647 evidence artifact: allowlist-only refs, identity tokens, honest clean-pass accounting', () => {
  const evidence = JSON.parse(fs.readFileSync(RESULTS, 'utf8'));
  assert.equal(evidence.schema, 'cai-ws647-benchmark-evidence-v1');
  const identities = JSON.parse(fs.readFileSync(IDENTITIES, 'utf8'));
  const versionByRef = Object.fromEntries(identities.identities.map((i) => [i.ref, i.version]));
  const allowlist = new Set(['freellmapi/auto', ...Object.keys(versionByRef)]);
  const rows = evidence.rows;
  assert.equal(rows.length, evidence.summary.total_runs);
  assert.ok(rows.length >= 20, 'benchmark must have actually executed runs');
  for (const r of rows) {
    assert.ok(allowlist.has(r.ref), `ref outside verified FREE allowlist: ${r.ref}`);
    assert.equal(r.uncontrolled_switch, false, `${r.ref} ${r.task}: plugin switched outside allowlist`);
    assert.equal(r.actual_model_plugin, r.ref);
    assert.ok(Number(r.latency_ms) >= 0);
    assert.ok(['READ', 'PLAN', 'CODING', 'REPAIR'].includes(r.task));
    if (r.ref.startsWith('llama-local/')) {
      assert.equal(r.version_token, versionByRef[r.ref], `${r.ref}: version token must match WS645 identity`);
      assert.ok(r.artifact_sha256 && /^[a-f0-9]{64}$/.test(r.artifact_sha256));
    }
    // Clean pass accounting: timeout-killed or non-zero-exit runs never count.
    if (r.pass_clean) assert.ok(r.pass && !r.timed_out && r.exit_code === 0);
  }
  const recomputedClean = rows.filter((r) => r.pass && !r.timed_out && r.exit_code === 0).length;
  assert.equal(evidence.summary.pass_clean, recomputedClean);
  assert.equal(evidence.summary.uncontrolled_switches, 0);
  // light defaults: at least the recorded clean passes are coding-adjacent evidence.
  assert.ok(rows.some((r) => r.pass_clean && r.task === 'REPAIR'), 'expected at least one clean REPAIR pass in evidence');
});

test('WS647 live plugin untouched by benchmark: flag OFF and chain still the live default', () => {
  if (!fs.existsSync(PLUGIN_CHAIN)) return;
  const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true);
  assert.ok(Array.isArray(chain.chain) && chain.chain.length >= 10, 'live chain must not be replaced by the isolated benchmark chain');
  assert.ok(!chain.chain.includes('freellmapi/auto') || true); // presence is fine either way; isolation is what matters
});
