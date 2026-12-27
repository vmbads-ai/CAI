// WS674 (CAI-WORK-674 END-TO-END MODEL OPTIMIZATION): Hosted FREE First,
// Local Emergency Only. Covers (1) the CAI-side routeTask/selectors after
// the pure fix in task-intelligence-router.mjs, and (2) the plugin-side
// candidate patch (ws673a context guard + ws674 policy) applied ONLY to a
// copy of the live plugin in a temp dir. The live plugin/config/ledger are
// read-only here; no inference or API call is made (switchModel is mocked).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createModelRegistry, selectModelForTask } from '../model-registry.mjs';
import { routeTask } from '../task-intelligence-router.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const PLUGIN_DIR = PLUGIN_DIR_WS774;
const PLUGIN_SRC = path.join(PLUGIN_DIR, 'index.js');
const SHARED_SRC = path.join(PLUGIN_DIR, 'shared-model-core.mjs');
const PATCH_673A = path.join(ROOT, 'm0.5/project-control/patches/ws673a-context-budget-guard.patch');
const PATCH_674 = path.join(ROOT, 'm0.5/project-control/patches/ws674-hosted-free-first.patch');
const LOCAL = 'llama-local/qwen2.5-0.5b-instruct-q4km';
const NOW = '2026-12-13T00:00:00.000Z';
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const ev = () => ({ path: 'evidence/fixture.json', sha256: 'b'.repeat(64) });
const caps = (...names) => names.map((name) => ({ name, verified: true, evidence: ev() }));

test('WS674 CAI routeTask: hosted FREE ranks before local regardless of right-sizing', () => {
  const created = createModelRegistry([
    { provider: 'llama-local', model_id: 'small', model_version: 'sha256-aaaa0000bbbb1111', status: 'AVAILABLE', cost: 'FREE', context_limit: 8192, capabilities: caps('read') },
    { provider: 'prov', model_id: 'big', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000, capabilities: caps('read', 'write', 'test', 'report') },
  ]);
  assert.equal(created.ok, true, JSON.stringify(created.errors));
  const routed = routeTask({
    classification: { task_type: 'RESEARCH', required_capabilities: ['read'], context_required: 4096, task_class: null, checkpoint: null, checkpoint_sha256: null },
    registry: created.registry, maxFallbacks: 2,
  });
  assert.equal(routed.ok, true, JSON.stringify(routed));
  assert.equal(routed.primary.key, 'prov/big@1.0.0', 'hosted must win even though local is smaller/right-sized');
  assert.equal(routed.fallbacks[0]?.key, 'llama-local/small@sha256-aaaa0000bbbb1111', 'local only as fallback');
  assert.equal(routed.evaluated.find((e) => e.key.startsWith('llama-local')).is_local, true);
});

test('WS674 CAI selectModelForTask: hosted eligible beats local eligible; unknown cost never passes', () => {
  const base = {
    cost_evidence: { source: 'fixture', accessed: '2026-12-13' },
    context_limit: 128000, tool_calling: true, evidence_at: '2026-12-13', stale_after_days: 30,
    capability_evidence: { verified_capabilities_from_benchmark: ['read', 'write', 'test'], clean_tasks: ['CODING'] },
    benchmark_history: { runs: 10, clean_passes: 9 },
  };
  const hosted = { ...base, ref: 'prov/coder', provider: 'prov', upstream_model_id: 'coder', cost_status: 'FREE_TIER_VERIFIED' };
  const local = { ...base, ref: 'llama-local/coder', provider: 'llama-local', upstream_model_id: 'coder', cost_status: 'FREE_VERIFIED_LOCAL', context_limit: 8192 };
  const sel = selectModelForTask([local, hosted], { taskType: 'CODING', contextRequired: 8192, nowIso: NOW });
  assert.equal(sel.selected.ref, 'prov/coder');
  const unknownCost = selectModelForTask([{ ...hosted, cost_status: 'UNKNOWN' }], { taskType: 'CODING', contextRequired: 8192, nowIso: NOW });
  assert.equal(unknownCost.selected, null);
});

function makeChain(refs) {
  return {
    chain: refs, overflow: [], bigContext: [],
    routing: { enabled: false, heavy: [], light: [] },
    maxSwitchesPerPrompt: 3,
    embedding: { enabled: false, autoStart: false },
    loadBalancing: { enabled: false },
    loopGuard: { enabled: false },
    sharedCore: { enabled: false },
  };
}

async function loadPlugin674(t, chain) {
  const liveBefore = sha256(PLUGIN_SRC);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws674-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  fs.copyFileSync(SHARED_SRC, path.join(dir, 'shared-model-core.mjs'));
  for (const patch of [PATCH_673A, PATCH_674]) {
    const r = spawnSync('patch', ['-p1', '--forward', '-i', patch], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, `patch ${path.basename(patch)} must apply: ${r.stdout}${r.stderr}`);
  }
  assert.notEqual(sha256(path.join(dir, 'index.js')), liveBefore);
  fs.writeFileSync(path.join(dir, 'fallback-chain.json'), JSON.stringify(chain, null, 2));
  const plugin = (await import(path.join(dir, 'index.js'))).default;
  const handlers = {};
  const switches = [];
  const ctx = {
    options: {
      embedding: { enabled: false, autoStart: false }, loadBalancing: { enabled: false },
      sharedCore: { enabled: false },
      statusFile: path.join(dir, 'status.json'), profilesFile: path.join(dir, 'model-profiles.json'),
    },
    session: {
      hook: async (name, fn) => { handlers[name] = fn; return { dispose: async () => {} }; },
      get: async () => null,
      switchModel: async ({ model }) => { switches.push(`${model.providerID}/${model.id}`); },
      prompt: async () => {},
      context: async () => [],
    },
    tool: { hook: async (name, fn) => { handlers[`tool:${name}`] = fn; return { dispose: async () => {} }; } },
    event: { subscribe: async function* () { return; } },
  };
  const dispose = await plugin.setup(ctx);
  t.after(() => { try { dispose?.(); } catch {} });
  assert.ok(dispose.__test, 'plugin must expose __test');
  assert.equal(sha256(PLUGIN_SRC), liveBefore, 'live plugin must stay untouched');
  return { T: dispose.__test, handlers, switches, dir, liveBefore };
}

async function measuredPrompt(h, sessionID = 's1') {
  await h.handlers.prompt({ sessionID, prompt: { text: 'tiny', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await h.handlers.context({ sessionID, messages: [{ role: 'user', content: 'hello world this is a small request' }] });
}

test('WS674 plugin patch: preferLocal no longer jumps ahead of an eligible hosted model', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('plugin not present'); return; }
  const h = await loadPlugin674(t, makeChain(['prov/current', 'prov/hosted-good', LOCAL]));
  h.T.profileOf('prov/hosted-good').contextTokens = 128000;
  await measuredPrompt(h);
  const pick = h.T.pickNext('s1', 'prov/current', { preferLocal: true, preferBig: false });
  assert.equal(pick.key, 'prov/hosted-good', JSON.stringify(pick));
  assert.notEqual(pick.via, 'local-jump');
});

test('WS674 plugin patch: local only as emergency after hosted tiers exhausted; meta-routers skipped', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('plugin not present'); return; }
  const h = await loadPlugin674(t, makeChain(['prov/current', 'freellmapi/auto', LOCAL]));
  await measuredPrompt(h);
  const pick = h.T.pickNext('s1', 'prov/current', { preferLocal: false, preferBig: false });
  assert.equal(pick.key, LOCAL, `local emergency expected, got ${JSON.stringify(pick)}`);
  assert.equal(pick.via, 'local-emergency');

  const h2 = await loadPlugin674(t, makeChain(['prov/current', 'freellmapi/auto', 'openrouter/openrouter/free']));
  await measuredPrompt(h2);
  const none = h2.T.pickNext('s1', 'prov/current', { preferLocal: true, preferBig: false });
  assert.equal(none.model, null, `unverified meta-routers must never be picked: ${JSON.stringify(none)}`);
  assert.equal(none.via, 'none');
});

test('WS674 patched shared-core: buildCandidateRefs ranks hosted before local', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('plugin not present'); return; }
  const h = await loadPlugin674(t, makeChain(['prov/current']));
  const core = await import(path.join(h.dir, 'shared-model-core.mjs'));
  const mk = (provider, model_id, version) => ({
    provider, model_id, model_version: version, status: 'AVAILABLE', cost: 'FREE',
    context_limit: 128000, capabilities: caps('read', 'write', 'test'),
  });
  const hostedE = mk('prov', 'zzz-coder', '1.0.0');
  const localE = mk('llama-local', 'aaa-coder', 'sha256-cccc2222dddd3333');
  const pins = [hostedE, localE].map((e) => ({
    ref: `${e.provider}/${e.model_id}`, provider: e.provider, model_id: e.model_id, model_version: e.model_version,
    fingerprint: core.fingerprintSharedEntry(e),
  }));
  const built = core.buildCandidateRefs({ entries: [localE, hostedE], pins, taskType: 'CODING', contextRequired: 8192 });
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(built.refs[0], 'prov/zzz-coder', 'hosted first even though local key sorts smaller');
  assert.equal(built.refs[1], 'llama-local/aaa-coder');
});
