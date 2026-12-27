// WS650 (CAI-WORK-650-LOCAL-PROMPT-VALIDATION): evidence continuity and
// honest accounting for the optimized-prompt validation runs. The
// optimized prompts produced ZERO clean passes in this batch; this test
// pins that fact (and the append-only continuity) so it cannot be
// silently rewritten later.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESULTS = path.join(HERE, '../benchmark-results.json');
const PLUGIN_CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');

test('WS650 evidence appends to 46 preserved rows; optimized runs honestly recorded', () => {
  const evidence = JSON.parse(fs.readFileSync(RESULTS, 'utf8'));
  const byBatch = {
    ws647: evidence.rows.filter((r) => r.batch === 'ws647'),
    ws648: evidence.rows.filter((r) => r.batch === 'ws648'),
    ws650: evidence.rows.filter((r) => r.batch === 'ws650'),
  };
  assert.equal(byBatch.ws647.length, 26);
  assert.equal(byBatch.ws648.length, 20);
  assert.equal(byBatch.ws650.length, 7);
  assert.equal(evidence.summary.total_runs, 53);
  // The validation result itself: no clean passes under optimized prompts.
  assert.equal(byBatch.ws650.filter((r) => r.pass_clean).length, 0);
  assert.equal(evidence.summary.pass_clean, 7);
  const recomputed = evidence.rows.filter((r) => r.pass && !r.timed_out && r.exit_code === 0).length;
  assert.equal(evidence.summary.pass_clean, recomputed);
  for (const r of byBatch.ws650) {
    assert.equal(r.prompt_version, 'ws649-optimized-v1');
    assert.ok(/^[a-f0-9]{64}$/.test(r.prompt_sha256));
    assert.ok(/^[a-f0-9]{64}$/.test(r.baseline_prompt_sha256));
    assert.ok(Number.isInteger(r.input_budget_chars) && r.input_budget_chars > 0);
    assert.equal(r.uncontrolled_switch, false);
    assert.equal(r.actual_model_plugin, r.ref);
  }
  // llama3.2 was deliberately not rerun (prompt not materially smaller);
  // qwen3-1.7b not rerun (no approved context increase).
  assert.ok(!byBatch.ws650.some((r) => r.ref.includes('llama3.2')));
  assert.ok(!byBatch.ws650.some((r) => r.ref.includes('qwen3-1.7b')));
  assert.ok(!byBatch.ws650.some((r) => r.ref === 'freellmapi/auto'), 'no hosted calls in WS650');
});

test('WS650 live plugin untouched', () => {
  if (!fs.existsSync(PLUGIN_CHAIN)) return;
  const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true);
  assert.ok(chain.chain.length >= 10);
});
