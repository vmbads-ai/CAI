// WS673B (CAI-WORK-673B-LOCAL-MODEL-BENCHMARK): offline evidence test.
// Recomputes the ranking from the raw benchmark evidence and locks the
// discovery completeness + governance invariants. Runs no model, touches
// no network, starts no server: it only reads the two evidence JSONs that
// local-model-benchmark.mjs produced on the target machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DISCOVERY = path.join(ROOT, 'reports/ws673b-discovery.json');
const RAW = path.join(ROOT, 'reports/ws673b-raw-results.json');
const LIVE_PLUGIN = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
const LIVE_PLUGIN_SHA256_AT_673B = 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02';

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

test('WS673B discovery covers all six mandatory candidates with honest local status', () => {
  const d = JSON.parse(fs.readFileSync(DISCOVERY, 'utf8'));
  assert.equal(d.schema, 'cai-ws673b-discovery-v1');
  assert.deepEqual(
    d.mandatoryCandidates.map(c => c.candidate),
    ['Qwen3-1.7B', 'Qwen2.5-Coder-3B-Instruct', 'LFM3-1.7B', 'Qwen3.5-2B', 'Gemma-4-E2B', 'Llama-3.2-3B'],
  );
  const byName = Object.fromEntries(d.mandatoryCandidates.map(c => [c.candidate, c]));
  assert.equal(byName['Qwen3-1.7B'].localStatus, 'PRESENT');
  assert.equal(byName['Qwen3-1.7B'].benchmarked, true);
  assert.equal(byName['Qwen2.5-Coder-3B-Instruct'].localStatus, 'PRESENT');
  assert.equal(byName['Qwen2.5-Coder-3B-Instruct'].benchmarked, true);
  for (const name of ['LFM3-1.7B', 'Qwen3.5-2B', 'Gemma-4-E2B', 'Llama-3.2-3B']) {
    assert.equal(byName[name].localStatus, 'ABSENT_LOCAL', name);
    assert.equal(byName[name].blocker, 'BLOCKED_NO_WEIGHTS', name);
    assert.equal(byName[name].benchmarked, false, name);
    assert.ok(byName[name].upstream?.includes('registry manifest fetched'), `${name}: upstream evidence must reference the fetched registry manifest`);
  }
  // Every weights-present entry carries a real sha256 and GGUF metadata.
  for (const w of d.weightsPresent.filter(w => w.present)) {
    assert.match(w.sha256, /^[0-9a-f]{64}$/, w.id);
    assert.ok(w.sizeBytes > 0, w.id);
    assert.equal(w.metadata?.architecture != null, true, `${w.id}: GGUF architecture must be recorded`);
    assert.ok(Number.isFinite(w.metadata?.context_length), `${w.id}: declared context must be recorded`);
  }
  // Verifiable identities for the two present mandatory candidates.
  const qwen3 = d.weightsPresent.find(w => w.id === 'qwen3-1.7b');
  assert.equal(qwen3.metadata.architecture, 'qwen3');
  assert.equal(qwen3.metadata.context_length, 40960);
  const coder = d.weightsPresent.find(w => w.id === 'qwen2.5-coder-3b');
  assert.equal(coder.metadata.general_name, 'Qwen2.5 Coder 3B Instruct');
  assert.equal(coder.metadata.context_length, 32768);
  assert.equal(coder.quantization_evidence, 'Q4_K_M');
});

test('WS673B raw benchmark: 8 models x CPU/GPU, all loads ok, all tasks scored by execution', () => {
  const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  assert.equal(raw.results.length, 16);
  const models = new Set(raw.results.map(r => r.model));
  assert.equal(models.size, 8);
  for (const mode of ['cpu', 'gpu']) {
    assert.equal(raw.results.filter(r => r.mode === mode).length, 8, mode);
  }
  for (const r of raw.results) {
    assert.equal(r.loadOk, true, `${r.model}/${r.mode} must have loaded`);
    assert.equal(r.tasks.length, 4, `${r.model}/${r.mode}`);
    assert.deepEqual(r.tasks.map(t => t.task), ['py_square', 'py_reverse_words', 'py_fib_fix', 'js_is_even']);
    for (const t of r.tasks) {
      assert.equal(typeof t.pass, 'boolean', `${r.model}/${t.task}`);
      assert.ok(t.timings?.predicted_per_second > 0, `${r.model}/${t.task}: generation timing required`);
      assert.ok(t.timings?.prompt_per_second > 0, `${r.model}/${t.task}: prompt timing required`);
      assert.equal(typeof t.output, 'string');
    }
    if (r.mode === 'cpu') assert.equal(r.nGpuLayers, 0);
    if (r.mode === 'gpu') assert.ok(r.nGpuLayers > 0, `${r.model}: GPU run must offload at least one layer`);
  }
});

test('WS673B ranking recomputed from raw evidence: coder-3b + granite top tier, GPU always slower', () => {
  const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
  const byModel = new Map();
  for (const r of raw.results) {
    const e = byModel.get(r.model) || {};
    e[r.mode] = {
      passes: r.tasks.filter(t => t.pass).length,
      gen: median(r.tasks.map(t => t.timings.predicted_per_second)),
      prompt: median(r.tasks.map(t => t.timings.prompt_per_second)),
    };
    byModel.set(r.model, e);
  }
  // Top tier on CPU: exactly the two 4/4 models.
  const topTier = [...byModel.entries()].filter(([, e]) => e.cpu.passes === 4).map(([m]) => m).sort();
  assert.deepEqual(topTier, ['granite3.3-2b', 'qwen2.5-coder-3b']);
  // The specialist is within the fits: 16GB machine, CPU RSS < 4GiB.
  const coderCpu = raw.results.find(r => r.model === 'qwen2.5-coder-3b' && r.mode === 'cpu');
  assert.ok(coderCpu.rssKbAfter < 4 * 1024 * 1024, `coder CPU RSS too large: ${coderCpu.rssKbAfter} KiB`);
  // AMD Vulkan offload is slower than CPU for EVERY model (generation and prompt).
  for (const [model, e] of byModel) {
    assert.ok(e.gpu.gen < e.cpu.gen, `${model}: GPU gen ${e.gpu.gen} must be < CPU gen ${e.cpu.gen}`);
    assert.ok(e.gpu.prompt < e.cpu.prompt, `${model}: GPU prompt must be < CPU prompt`);
  }
  // Spot-check medians recorded in the report.
  const near = (a, b) => Math.abs(a - b) < 1.5;
  assert.ok(near(byModel.get('qwen2.5-coder-3b').cpu.gen, 11.3));
  assert.ok(near(byModel.get('qwen3-0.6b').cpu.gen, 47.4));
  assert.ok(near(byModel.get('qwen3-0.6b').gpu.gen, 12.1));
});

test('WS673B governance: benchmark touched no live plugin/config/ledger', () => {
  if (!fs.existsSync(LIVE_PLUGIN)) { return; } // plugin absent on this machine: nothing to protect here
  const sha = crypto.createHash('sha256').update(fs.readFileSync(LIVE_PLUGIN)).digest('hex');
  assert.equal(sha, LIVE_PLUGIN_SHA256_AT_673B, 'live model-fallback plugin must be untouched by WS673B');
  const chainPath = path.join(path.dirname(LIVE_PLUGIN), 'fallback-chain.json');
  const chain = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true, 'Shared Model Core must stay disabled');
});
