// WS673D (CAI-WORK-673D-CONTEXT-BENCHMARK): offline evidence test.
// Recomputes tier outcomes, memory budgets and pass matrices from the raw
// context-results JSON. Runs no model and no server: it only reads the
// stored measurements produced by local-context-benchmark.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RAW = path.join(ROOT, 'reports/ws673d-context-results.json');
const LIVE_PLUGIN = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
const LIVE_PLUGIN_SHA256_AT_673D = 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02';
const EXPECTED_MODELS = ['qwen2.5-coder-3b', 'granite3.3-2b', 'qwen3-1.7b'];
const EXPECTED_ORDER = ['S_READ', 'S_PLAN', 'S_CODING', 'S_REPAIR', 'L_NEEDLE_START', 'L_HISTORY_RULE', 'L_TOOL_COUNT'];

test('WS673D evidence: 3 models x 4 tiers all measured for real (no simulated BLOCKED left)', () => {
  const d = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  assert.equal(d.results.length, 12);
  const keys = d.results.map(r => `${r.model}:${r.tier}`).sort();
  const want = EXPECTED_MODELS.flatMap(m => [4096, 8192, 16384, 32768].map(t => `${m}:${t}`)).sort();
  assert.deepEqual(keys, want);
  for (const r of d.results) {
    assert.equal(r.status, 'RUN', `${r.model}@${r.tier} must be a real run, got ${r.status}`);
    assert.equal(r.loadOk, true, `${r.model}@${r.tier} load`);
    assert.ok(r.loadMs > 0 && r.loadMs < 300000, `${r.model}@${r.tier} loadMs`);
    assert.equal(r.tasks.length, 7, `${r.model}@${r.tier} tasks`);
    assert.deepEqual(r.tasks.map(t => t.task), EXPECTED_ORDER);
    // Memory budget recorded before load, arithmetic consistent.
    const b = r.budget;
    assert.equal(b.allowed, true);
    assert.ok(Math.abs(b.predictedMiB - (b.weightsMiB + b.kvMiB + b.overheadMiB)) <= 2, `${r.model}@${r.tier} budget sum`);
    assert.ok(b.predictedMiB <= b.memAvailableMiB - b.reserveMiB + 2, `${r.model}@${r.tier} gate`);
    for (const t of r.tasks) {
      assert.equal(typeof t.pass, 'boolean', `${r.model}@${r.tier}/${t.task}`);
      if (t.kind !== 'patch') assert.ok(t.promptTokens > 0, `${r.model}@${r.tier}/${t.task}: prompt tokens measured`);
    }
  }
});

test('WS673D quality matrix is tier-stable per model (failures are capability, not context size)', () => {
  const d = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  const byModel = {};
  for (const r of d.results) (byModel[r.model] ||= {})[r.tier] = r.tasks.map(t => t.pass ? 'P' : '.').join('');
  assert.deepEqual(byModel['qwen2.5-coder-3b'], { 4096: 'PP.PPP.', 8192: 'PP.PPP.', 16384: 'PP.PPP.', 32768: 'PP.PPP.' });
  assert.deepEqual(byModel['granite3.3-2b'], { 4096: '.P..PP.', 8192: '.P..PP.', 16384: '.P..PP.', 32768: '.P..PP.' });
  assert.deepEqual(byModel['qwen3-1.7b'], { 4096: 'PP..PP.', 8192: 'PP..PP.', 16384: 'PP..PP.', 32768: 'PP..PP.' });
  // Long-context quality across all 12 runs: needle recall and instruction
  // retention never degrade with tier; exact counting in a huge log fails everywhere.
  let needle = 0, history = 0, tool = 0;
  for (const r of d.results) {
    const tk = Object.fromEntries(r.tasks.map(t => [t.task, t]));
    needle += tk.L_NEEDLE_START.pass ? 1 : 0;
    history += tk.L_HISTORY_RULE.pass ? 1 : 0;
    tool += tk.L_TOOL_COUNT.pass ? 1 : 0;
    assert.ok(tk.L_NEEDLE_START.fillRatio >= 0.7, `${r.model}@${r.tier}: needle fill ${tk.L_NEEDLE_START.fillRatio}`);
    assert.ok(tk.L_TOOL_COUNT.fillRatio >= 0.8, `${r.model}@${r.tier}: tool fill ${tk.L_TOOL_COUNT.fillRatio}`);
  }
  assert.equal(needle, 12);
  assert.equal(history, 12);
  assert.equal(tool, 0);
});

test('WS673D memory: RSS grows with tier; qwen3@32768 is the danger zone, coder stays safest', () => {
  const d = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  const rss = (m, t) => d.results.find(r => r.model === m && r.tier === t)?.rssHwmMiB;
  // Coder: monotonically growing, still modest at 32768.
  assert.ok(rss('qwen2.5-coder-3b', 4096) < rss('qwen2.5-coder-3b', 8192));
  assert.ok(rss('qwen2.5-coder-3b', 8192) < rss('qwen2.5-coder-3b', 16384));
  assert.ok(rss('qwen2.5-coder-3b', 16384) < rss('qwen2.5-coder-3b', 32768));
  assert.ok(rss('qwen2.5-coder-3b', 32768) < 7000, `coder@32768 RSS ${rss('qwen2.5-coder-3b', 32768)} MiB`);
  // Qwen3 KV is 3.1x coder per token: at 32768 it measured >10GiB RSS and
  // left under 3GiB available — the empirical basis for capping it lower.
  assert.ok(rss('qwen3-1.7b', 32768) > 10000, `qwen3@32768 RSS ${rss('qwen3-1.7b', 32768)} MiB`);
  const q3 = d.results.find(r => r.model === 'qwen3-1.7b' && r.tier === 32768);
  assert.ok(q3.memAvailableAfterTasksMiB < 3500, `qwen3@32768 left only ${q3.memAvailableAfterTasksMiB} MiB available`);
  const c3 = d.results.find(r => r.model === 'qwen2.5-coder-3b' && r.tier === 32768);
  assert.ok(c3.memAvailableAfterTasksMiB > 8000, `coder@32768 left ${c3.memAvailableAfterTasksMiB} MiB available`);
  // Granite@32768 RSS was not captured (server connection lost mid-task in
  // pass 1; single-task rerun completed the measurement of quality only).
  const g3 = d.results.find(r => r.model === 'granite3.3-2b' && r.tier === 32768);
  assert.equal(g3.rssHwmMiB, null);
  assert.ok(rss('granite3.3-2b', 16384) > 5000 && rss('granite3.3-2b', 16384) < 7000);
});

test('WS673D governance: live plugin untouched', () => {
  if (!fs.existsSync(LIVE_PLUGIN)) return;
  const sha = crypto.createHash('sha256').update(fs.readFileSync(LIVE_PLUGIN)).digest('hex');
  assert.equal(sha, LIVE_PLUGIN_SHA256_AT_673D);
});
