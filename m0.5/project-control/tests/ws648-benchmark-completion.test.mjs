// WS648 (CAI-WORK-648-BENCHMARK-COMPLETION): evidence continuity --
// WS647 rows are preserved verbatim, WS648 rows append with batch tags,
// allowlist containment holds across both batches, timeout accounting
// stays honest, and the isolated-profile mapping fix is documented by
// the previously-refused models now producing scored runs.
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
const PLUGIN_INDEX = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');

test('WS648 evidence continuity: ws647 rows preserved, ws648 rows appended, accounting recomputes', () => {
  const evidence = JSON.parse(fs.readFileSync(RESULTS, 'utf8'));
  const rows = evidence.rows;
  const byBatch = { ws647: rows.filter((r) => r.batch === 'ws647'), ws648: rows.filter((r) => r.batch === 'ws648') };
  assert.equal(byBatch.ws647.length, 26, 'WS647 evidence must be preserved, not overwritten');
  assert.equal(byBatch.ws648.length, 20);
  // WS650 appended further rows after this batch; total must equal rows present.
  assert.equal(evidence.summary.total_runs, evidence.rows.length);
  assert.ok(evidence.summary.total_runs >= 46);
  const recomputedClean = rows.filter((r) => r.pass && !r.timed_out && r.exit_code === 0).length;
  assert.equal(evidence.summary.pass_clean, recomputedClean);
  const identities = JSON.parse(fs.readFileSync(IDENTITIES, 'utf8'));
  const versionByRef = Object.fromEntries(identities.identities.map((i) => [i.ref, i.version]));
  const allowlist = new Set(['freellmapi/auto', ...Object.keys(versionByRef)]);
  for (const r of rows) {
    assert.ok(allowlist.has(r.ref), `outside allowlist: ${r.ref}`);
    assert.equal(r.uncontrolled_switch, false);
    assert.equal(r.actual_model_plugin, r.ref);
    if (r.pass_clean) assert.ok(r.pass && !r.timed_out && r.exit_code === 0);
  }
  // The three previously ECONNREFUSED models now have scored ws648 runs.
  for (const ref of ['llama-local/gemma-3-1b-heretic-q4km', 'llama-local/gemma-3-1b-it-q4km', 'llama-local/qwen3-0.6b-q8_0']) {
    assert.ok(byBatch.ws648.some((r) => r.ref === ref), `${ref} must have ws648 runs`);
  }
  // Hosted probe ran exactly once in ws648 and failed honestly.
  const hosted648 = byBatch.ws648.filter((r) => r.ref === 'freellmapi/auto');
  assert.equal(hosted648.length, 1);
  assert.equal(hosted648[0].pass_clean, false);
});

test('WS648 live plugin state: flag OFF; Jan mapping present only via approved WS653 patch', () => {
  if (!fs.existsSync(PLUGIN_CHAIN) || !fs.existsSync(PLUGIN_INDEX)) return;
  const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true);
  assert.ok(chain.chain.length >= 10);
  const src = fs.readFileSync(PLUGIN_INDEX, 'utf8');
  // WS653 (Owner-approved) later applied exactly this mapping to live;
  // each Jan id must appear exactly once as its own profile return.
  for (const id of ['gemma-3-1b-heretic-q4km', 'gemma-3-1b-it-q4km', 'qwen3-0.6b-q8_0']) {
    assert.equal(src.split(`return "${id}"`).length - 1, 1, `live mapping count for ${id}`);
  }
});
