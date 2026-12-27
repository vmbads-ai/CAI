// WS652 (CAI-WORK-652-ISOLATED-SHARED-CORE-INTEGRATION): isolated
// integration proof. A patched COPY of the live plugin (Jan mapping
// completed) plus a CAI-built verified snapshot must route exactly the
// refs the CAI side consumed, with failover advancing inside the
// shared candidate list. Live plugin/config/profiles are never touched;
// skipped when the plugin is absent on this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildVerifiedSnapshot, consumeVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { classifyTask } from '../task-intelligence-router.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_SRC_DIR = PLUGIN_DIR_WS774;
const IDENTITIES = path.join(HERE, '../local-models/local-model-identities.json');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

test('WS652 isolated shared-core integration: mapping complete, snapshot routes honored by plugin copy', async (t) => {
  if (!fs.existsSync(path.join(PLUGIN_SRC_DIR, 'index.js')) || !fs.existsSync(IDENTITIES)) {
    t.skip('live plugin copy source or WS645 identities not present on this machine');
    return;
  }
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws652-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const pluginDir = path.join(base, 'plugin');
  const fixtureDir = path.join(base, 'fixture');
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.mkdirSync(path.join(fixtureDir, 'evidence'), { recursive: true });

  // --- CAI side: fixture registry + pins -> verified snapshot ---
  const ev = (name, label) => {
    const p = path.join(fixtureDir, 'evidence', name);
    fs.writeFileSync(p, `${label} evidence\n`);
    return { path: `evidence/${name}`, sha256: sha(fs.readFileSync(p)) };
  };
  const cap = (n, e) => ({ name: n, verified: true, evidence: e });
  const evRead = ev('read.txt', 'read'), evWrite = ev('write.txt', 'write'), evTest = ev('test.txt', 'test');
  const entries = [
    { provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000, capabilities: [cap('read', evRead), cap('write', evWrite), cap('test', evTest)] },
    { provider: 'prov', model_id: 'coder-b', model_version: '1.1.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 64000, capabilities: [cap('read', evRead), cap('test', evTest)] },
  ];
  const pins = entries.map((e) => ({
    ref: `${e.provider}/${e.model_id}`, provider: e.provider, model_id: e.model_id,
    model_version: e.model_version, fingerprint: fingerprintSharedEntry(e), cost_source: 'fixture:ws652',
  }));
  const built = buildVerifiedSnapshot({ registryEntries: entries, pins, evidenceRoot: fixtureDir, createdAt: '2026-12-12T00:00:00.000Z' });
  assert.equal(built.ok, true, JSON.stringify(built));
  const consumed = consumeVerifiedSnapshot(built.envelope, { registryEntries: entries, pins, evidenceRoot: fixtureDir });
  assert.equal(consumed.ok, true);
  assert.deepEqual(consumed.routes.heavy, ['prov/coder-a']);
  assert.deepEqual(consumed.routes.light, ['prov/coder-b', 'prov/coder-a']);

  // --- Plugin copy + minimal Jan mapping patch (isolated only) ---
  let src = fs.readFileSync(path.join(PLUGIN_SRC_DIR, 'index.js'), 'utf8');
  const anchor = '  if (id === "qwen2.5-0.5b-pollard-iq4xs") return "qwen2.5-0.5b-pollard-iq4xs";\n  return null;';
  const patched = '  if (id === "qwen2.5-0.5b-pollard-iq4xs") return "qwen2.5-0.5b-pollard-iq4xs";\n  if (id === "gemma-3-1b-heretic-q4km") return "gemma-3-1b-heretic-q4km";\n  if (id === "gemma-3-1b-it-q4km") return "gemma-3-1b-it-q4km";\n  if (id === "qwen3-0.6b-q8_0") return "qwen3-0.6b-q8_0";\n  return null;';
  // WS653: the Owner-approved patch may already be present in live
  // source; the isolated copy then needs no further replacement.
  if (src.includes(anchor)) src = src.replace(anchor, patched);
  else assert.ok(src.includes('gemma-3-1b-heretic-q4km") return "gemma-3-1b-heretic-q4km'), 'patch anchor or WS653 mappings missing in plugin source');
  fs.writeFileSync(path.join(pluginDir, 'index.js'), src);
  fs.writeFileSync(path.join(pluginDir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  const vendored = path.join(PLUGIN_SRC_DIR, 'shared-model-core.mjs');
  if (fs.existsSync(vendored)) fs.copyFileSync(vendored, path.join(pluginDir, 'shared-model-core.mjs'));
  fs.writeFileSync(path.join(pluginDir, 'shared-snapshot.json'), `${JSON.stringify(built.envelope.snapshot, null, 2)}\n`);
  fs.writeFileSync(path.join(pluginDir, 'fallback-chain.json'), JSON.stringify({
    chain: ['prov/other-model'], overflow: [], bigContext: [],
    routing: { enabled: true, heavy: ['prov/other-model'], light: ['prov/other-model'], heavyKeywords: ['debug'], lightKeywords: ['hello'], longPromptChars: 100000, bypassToken: 'ws652-bypass' },
    maxSwitchesPerPrompt: 3, sharedCore: { enabled: true },
    embedding: { enabled: false, autoStart: false }, loadBalancing: { enabled: false },
  }, null, 2));

  const plugin = (await import(path.join(pluginDir, 'index.js'))).default;
  const handlers = {};
  const switches = [];
  const ctx = {
    options: {
      embedding: { enabled: false, autoStart: false },
      loadBalancing: { enabled: false },
      sharedCore: { enabled: true },
      statusFile: path.join(pluginDir, 'status.json'),
      profilesFile: path.join(pluginDir, 'model-profiles.json'),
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
  const T = dispose.__test;
  assert.ok(T);

  // Mapping complete for all 8 WS645 models; unknown fails closed.
  const identities = JSON.parse(fs.readFileSync(IDENTITIES, 'utf8'));
  assert.equal(identities.identities.length, 8);
  for (const i of identities.identities) {
    assert.equal(typeof T.localProfileFor(i.ref), 'string', i.ref);
    assert.equal(T.profileOf(i.ref).contextTokens, i.context_limit, `${i.ref} serving context`);
  }
  assert.equal(T.localProfileFor('llama-local/nope-9b'), null);
  const unknown = await T.ensureLocalLlamaReady('llama-local/nope-9b', () => {});
  assert.equal(unknown.ok, false);

  // Classification preserves checkpoint; plugin routing honors consumed snapshot.
  const classified = classifyTask({ title: 'Fix the failing bug', description: 'tests failing', task_state: 'READY', checkpoint: { step: 1 } });
  assert.equal(classified.ok, true);
  assert.deepEqual(classified.classification.checkpoint, { step: 1 });
  await handlers.prompt({
    sessionID: 'ws652-s1',
    prompt: { text: 'please debug this failing thing', files: [] },
    model: { providerID: 'prov', id: 'other-model' },
  });
  assert.equal(switches[0], consumed.routes.heavy[0]);
  await handlers.prompt({
    sessionID: 'ws652-s2',
    prompt: { text: 'hello there', files: [] },
    model: { providerID: 'prov', id: 'other-model' },
  });
  assert.equal(switches[switches.length - 1], consumed.routes.light[0]);
  T._state.tried.set('ws652-s2', new Set([consumed.routes.light[0]]));
  const fb = T.pickNext('ws652-s2', consumed.routes.light[0]);
  assert.equal(fb.key, consumed.routes.light[1], 'failover must advance inside the shared candidate list');

  // Live plugin untouched.
  const liveChain = JSON.parse(fs.readFileSync(path.join(PLUGIN_SRC_DIR, 'fallback-chain.json'), 'utf8'));
  assert.notEqual(liveChain.sharedCore?.enabled, true);
  const liveSrc = fs.readFileSync(path.join(PLUGIN_SRC_DIR, 'index.js'), 'utf8');
  // WS653 (Owner-approved): live source now carries exactly the three
  // Jan mappings; nothing else about the live plugin may have changed.
  for (const id of ['gemma-3-1b-heretic-q4km', 'gemma-3-1b-it-q4km', 'qwen3-0.6b-q8_0']) {
    assert.ok(liveSrc.includes(`id === "${id}") return "${id}"`), `live mapping missing: ${id}`);
    assert.equal(liveSrc.split(`return "${id}"`).length - 1, 1, `duplicate mapping for ${id}`);
  }
});
