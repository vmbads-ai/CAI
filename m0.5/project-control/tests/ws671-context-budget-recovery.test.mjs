// WS671 (CAI-WORK-671-HOSTED-FREE-RECOVERY): the model-fallback runtime
// selected an 8192-token local model for a 253134-token session after a
// transient hosted-FREE 504. Root cause: failover estimated only the latest
// prompt text, never the real outbound session context. This test locks the
// candidate fix against a COPY of the live plugin in a temp dir -- the live
// plugin/config are only read, never modified.
//
// Baseline (unpatched) copy demonstrates the defect; patched copy proves
// fail-closed selection: no model is dispatched when its context window
// cannot hold the measured context, and big-context is preferred for large
// conversations.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const PLUGIN_DIR = PLUGIN_DIR_WS774;
const PLUGIN_SRC = path.join(PLUGIN_DIR, 'index.js');
const PATCH = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  '../patches/ws671-model-fallback-context-budget.patch',
);
const LOCAL = 'llama-local/qwen2.5-0.5b-instruct-q4km';
const SHARED_MESSAGE_TOKENS = 253140; // the real 2026-12-12 request was 253134

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function makeChain({ bigContext = ['prov/big'] } = {}) {
  return {
    chain: ['prov/current', LOCAL],
    overflow: [],
    bigContext,
    routing: { enabled: false },
    maxSwitchesPerPrompt: 3,
    embedding: { enabled: false, autoStart: false },
    loadBalancing: { enabled: false },
    loopGuard: { enabled: false },
    sharedCore: { enabled: false },
  };
}

async function loadPlugin(t, dir, chain) {
  fs.writeFileSync(path.join(dir, 'fallback-chain.json'), JSON.stringify(chain, null, 2));
  const plugin = (await import(path.join(dir, 'index.js'))).default;
  const handlers = {};
  const switches = [];
  const ctx = {
    options: {
      embedding: { enabled: false, autoStart: false },
      loadBalancing: { enabled: false },
      sharedCore: { enabled: false },
      statusFile: path.join(dir, 'status.json'),
      profilesFile: path.join(dir, 'model-profiles.json'),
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
  assert.ok(dispose.__test, 'plugin must expose the __test surface');
  return { T: dispose.__test, handlers, switches };
}

test('WS671 live plugin still underestimates context (defect evidence, read-only copy)', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('model-fallback plugin not present'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws671-baseline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  const { T } = await loadPlugin(t, dir, makeChain());
  // The unpatched plugin only knows the last prompt (680 tokens); the real
  // conversation is 253k. It therefore thinks the 8192 local model fits.
  T._state.lastPrompt.set('baseline', { text: 'small prompt', estimatedTokens: 680 });
  T._state.sessionModel.set('baseline', 'prov/current');
  const pick = T.pickNext('baseline', 'prov/current', { preferLocal: true, estimatedTokens: 680 });
  assert.equal(pick.key, LOCAL, `expected the historical wrong pick, got ${JSON.stringify(pick)}`);
});

test('WS671 patched copy: real context measured, big-context preferred, no over-context dispatch', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('model-fallback plugin not present'); return; }
  if (!fs.existsSync(PATCH)) { t.skip('WS671 candidate patch not present'); return; }
  const liveHashBefore = sha256(PLUGIN_SRC);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws671-patched-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type

  const applied = spawnSync('patch', ['-p1', '--forward', '-i', PATCH], { cwd: dir, encoding: 'utf8' });
  assert.equal(applied.status, 0, `candidate patch must apply cleanly: ${applied.stdout}${applied.stderr}`);
  assert.notEqual(sha256(path.join(dir, 'index.js')), liveHashBefore, 'patched copy must differ from live source');

  const { T, handlers, switches } = await loadPlugin(t, dir, makeChain());

  // Prompt hook records the small prompt; context hook records the real
  // outbound context even with embedding compaction disabled.
  await handlers.prompt({
    sessionID: 's1',
    prompt: { text: 'small prompt', files: [] },
    model: { providerID: 'prov', id: 'current' },
  });
  const hugeUserText = 'x'.repeat((SHARED_MESSAGE_TOKENS - 6) * 4); // ~253140 with msg overhead
  await handlers.context({ sessionID: 's1', messages: [{ role: 'user', content: hugeUserText }] });

  const rec = T._state.lastPrompt.get('s1');
  assert.equal(rec.estimatedTokens, 3, 'prompt-only estimate stays tiny');
  assert.ok(rec.contextTokens >= SHARED_MESSAGE_TOKENS - 32, `measured context too small: ${rec.contextTokens}`);
  assert.equal(T.contextTooSmall(LOCAL, rec.contextTokens).tooSmall, true);
  assert.equal(T.contextTooSmall(LOCAL, rec.estimatedTokens).tooSmall, false);

  // Big-context tier wins for a 253k conversation, even if a caller still
  // passes the old tiny estimate or asks for a local jump.
  T.profileOf('prov/big').contextTokens = 1_000_000; // real 1M hosted window
  const big = T.pickNext('s1', 'prov/current', { preferBig: true, preferLocal: true, estimatedTokens: 680 });
  assert.equal(big.key, 'prov/big', JSON.stringify(big));
  assert.equal(big.via, 'big-context');

  // With the only big-context candidate already tried, selection must stay
  // empty: dispatching the 8k local model would guarantee the same hard
  // context-limit failure the incident produced.
  T._state.tried.set('s1', new Set(['prov/big']));
  const none = T.pickNext('s1', 'prov/current', { preferBig: true, preferLocal: true, estimatedTokens: 680 });
  assert.equal(none.model, null, `over-context dispatch must fail closed: ${JSON.stringify(none)}`);
  assert.match(none.skippedContext?.reason || '', new RegExp(`${SHARED_MESSAGE_TOKENS}`));
  assert.equal(switches.length, 0, 'no switchModel call may be made without a fitting candidate');

  // The "largest available" big-context fallback must also fail closed when
  // even that model's window is below the measured context.
  T.profileOf('prov/big').contextTokens = 64_000;
  const stillNone = T.pickNext('s2', 'prov/current', { preferBig: true, estimatedTokens: SHARED_MESSAGE_TOKENS });
  assert.equal(stillNone.model, null, `big-context-by-cap must not dispatch an undersized model: ${JSON.stringify(stillNone)}`);

  // Live plugin is untouched.
  assert.equal(sha256(PLUGIN_SRC), liveHashBefore, 'live plugin source must not be modified');
});
