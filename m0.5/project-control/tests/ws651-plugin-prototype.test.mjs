// WS651 (CAI-WORK-651-PLUGIN-DEEP-AUDIT): isolated prototype against a
// COPY of the live model-fallback plugin (fake ctx, fixture chain in a
// temp state dir). Exercises the real call paths: error classification,
// prompt routing switch, failover pickNext with tried-set + cooldown,
// quota/context preflight, L1 compression, and the tool loop guard.
// The live plugin/config/profiles are never touched; skipped when the
// plugin is not present on this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const PLUGIN_SRC = path.join(PLUGIN_DIR_WS774, 'index.js');
const PLUGIN_CHAIN_LIVE = path.join(PLUGIN_DIR_WS774, 'fallback-chain.json');

test('WS651 isolated plugin prototype: routing, failover, preflight, compression, loop guard', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('model-fallback plugin not present on this machine'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws651-plugin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  // Vendored shared core is imported by the plugin only when sharedCore
  // is enabled; the copy keeps that path honest if toggled in fixture.
  const vendored = path.join(path.dirname(PLUGIN_SRC), 'shared-model-core.mjs');
  if (fs.existsSync(vendored)) fs.copyFileSync(vendored, path.join(dir, 'shared-model-core.mjs'));
  const chain = {
    chain: ['prov/a-model', 'prov/b-model', 'prov/c-model'],
    overflow: ['prov/overflow-model'],
    bigContext: ['prov/big-model'],
    routing: {
      enabled: true, heavy: ['prov/a-model'], light: ['prov/b-model'],
      heavyKeywords: ['debug'], lightKeywords: ['hello'], longPromptChars: 100000, bypassToken: 'ws651-bypass',
    },
    maxSwitchesPerPrompt: 3,
    cooldownTransientSec: 45, quotaCooldownSec: 90, cooldownHardSec: 120, maxCooldownSec: 1800,
    sharedCore: { enabled: false },
    embedding: { enabled: false, autoStart: false },
    loadBalancing: { enabled: false },
    loopGuard: { enabled: true, emptyResponse: true, repeatThreshold: 3, toolRepeatThreshold: 3, softCooldownSec: 30, confirmDelaySec: 0 },
  };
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
  const T = dispose.__test;
  assert.ok(T, 'plugin must expose __test surface after setup');

  // Error classification (real classify/freeLLMPolicy paths)
  assert.equal(T.classify({ status: 429, message: 'rate limited' }).quota, true);
  assert.equal(T.classify({ status: 401, message: 'invalid token' }).nonRetriable, true);
  assert.equal(T.classify({ message: 'maximum context length is 8192 tokens' }).contextLimit, 8192);
  assert.equal(T.classify({ message: 'request aborted by user' }).trigger, false);
  assert.equal(T.freeLLMPolicy('freellmapi/auto', { message: 'All 8 routed attempt(s) failed' }, 1)?.kind, 'routes-exhausted');
  assert.equal(T.classify({ message: 'All models exhausted: 115 routes checked' }).exhaustedAll, true);

  // Prompt routing hook: heavy keyword switches prov/c -> prov/a
  await handlers.prompt({
    sessionID: 'ws651-s1',
    prompt: { text: 'please debug this failing thing', files: [] },
    model: { providerID: 'prov', id: 'c-model' },
  });
  assert.ok(switches.includes('prov/a-model'), `expected routed switch, got ${JSON.stringify(switches)}`);

  // Failover pick with tried-set, then cooldown exclusion
  T._state.tried.set('ws651-s1', new Set(['prov/a-model']));
  const pick = T.pickNext('ws651-s1', 'prov/a-model');
  assert.ok(pick.model && pick.key !== 'prov/a-model', JSON.stringify(pick));
  T.applyCooldown(pick.key, 'quota', false, null, 'ws651-test');
  assert.equal(T.isAvailable(pick.key), false);

  // Quota / context preflight on learned profile fields
  const pB = T.profileOf('prov/b-model');
  pB.quotaTokensCap = 100; pB.tokensUsedWindow = 90; pB.contextTokens = 1000;
  assert.equal(T.quotaNearLimit('prov/b-model', 50).near, true);
  assert.equal(T.contextTooSmall('prov/b-model', 900).tooSmall, true);
  assert.equal(typeof T.preflightRejectReason('prov/b-model', 900), 'string');

  // L1 compression
  const longLog = Array.from({ length: 300 }, (_, i) => `log line ${i}`).join('\n');
  const comp = T.compressTextL1(longLog);
  assert.ok(comp.length < longLog.length && comp.includes('đã lược bớt'));
  const blob = 'x'.repeat(20000);
  const comp2 = T.compressTextL1(blob);
  assert.ok(comp2.length < blob.length && comp2.includes('đã rút gọn'));

  // Tool loop guard at threshold 3
  T.trackToolCall('ws651-s1', 'read', 'sig-1');
  T.trackToolCall('ws651-s1', 'read', 'sig-1');
  assert.ok(!T.peekPendingToolLoop('ws651-s1'));
  T.trackToolCall('ws651-s1', 'read', 'sig-1');
  assert.ok(T.peekPendingToolLoop('ws651-s1'));

  // Live plugin untouched: flag OFF and live chain is not the fixture chain.
  if (fs.existsSync(PLUGIN_CHAIN_LIVE)) {
    const live = JSON.parse(fs.readFileSync(PLUGIN_CHAIN_LIVE, 'utf8'));
    assert.notEqual(live.sharedCore?.enabled, true);
    assert.ok(!live.chain.includes('prov/a-model'));
  }
});
