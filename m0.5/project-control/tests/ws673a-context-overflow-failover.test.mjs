// WS673A (CAI-WORK-673A-CRITICAL-CONTEXT-FAILOVER-FIX): before EVERY
// dispatch/fallback the plugin must prove
//   context_estimate + safety_margin + output_reserve <= verified_model_context
// over the WHOLE outbound message set. If it cannot prove it: no dispatch,
// no switch to local, coded CONTEXT_BUDGET_EXCEEDED / CONTEXT_UNKNOWN.
//
// Everything runs against a COPY of the live plugin in a temp dir with the
// candidate patch applied. The live plugin/config are only read, never
// modified. No inference, no API/model call: switchModel/prompt are mocks.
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
  '../patches/ws673a-context-budget-guard.patch',
);
const LOCAL = 'llama-local/qwen2.5-0.5b-instruct-q4km';
const SHARED = 253140; // the real 2026-12-12 request was 253134 tokens

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function makeChain(overrides = {}) {
  return {
    chain: ['prov/current', LOCAL],
    overflow: [],
    bigContext: ['prov/big'],
    routing: { enabled: false, heavy: [], light: [] },
    maxSwitchesPerPrompt: 3,
    embedding: { enabled: false, autoStart: false },
    loadBalancing: { enabled: false },
    loopGuard: { enabled: false },
    sharedCore: { enabled: false },
    ...overrides,
  };
}

async function loadPlugin(t, dir, chain) {
  fs.writeFileSync(path.join(dir, 'fallback-chain.json'), JSON.stringify(chain, null, 2));
  const plugin = (await import(path.join(dir, 'index.js'))).default;
  const handlers = {};
  const switches = [];
  const prompts = [];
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
      prompt: async ({ text }) => { prompts.push(String(text ?? '').length); },
      context: async () => [],
    },
    tool: { hook: async (name, fn) => { handlers[`tool:${name}`] = fn; return { dispose: async () => {} }; } },
    event: { subscribe: async function* () { return; } },
  };
  const dispose = await plugin.setup(ctx);
  t.after(() => { try { dispose?.(); } catch {} });
  assert.ok(dispose.__test, 'plugin must expose the __test surface');
  return { T: dispose.__test, handlers, switches, prompts, dir };
}

// Fresh patched copy of the live plugin (temp dir per test).
async function loadPatched(t, chain) {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('model-fallback plugin not present'); return null; }
  if (!fs.existsSync(PATCH)) { t.skip('WS673A candidate patch not present'); return null; }
  const liveHashBefore = sha256(PLUGIN_SRC);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws673a-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  const applied = spawnSync('patch', ['-p1', '--forward', '-i', PATCH], { cwd: dir, encoding: 'utf8' });
  assert.equal(applied.status, 0, `WS673A patch must apply cleanly: ${applied.stdout}${applied.stderr}`);
  assert.notEqual(sha256(path.join(dir, 'index.js')), liveHashBefore, 'patched copy must differ from live source');
  const h = await loadPlugin(t, dir, chain);
  h.liveHashBefore = liveHashBefore;
  return h;
}

const bigText = (tokens) => 'x'.repeat(Math.max(4, (tokens - 6) * 4)); // ~tokens with msg overhead

test('WS673A patch applies cleanly and the live plugin stays untouched', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  assert.equal(sha256(PLUGIN_SRC), h.liveHashBefore, 'live plugin source must not be modified');
});

test('WS673A guard: needed = est*1.25 + 2048 + output reserve <= verified cap (exact boundary)', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  const { T } = h;

  // Explicit profile cap (99999) so the cap source is "profile" (verified).
  T.profileOf('prov/m1').contextTokens = 99999;
  // outputReserve = 4096 (no per-model output cap), safety margin = 2048:
  // needed(75084) = ceil(75084*1.25)=93855 + 2048 + 4096 = 99999 == cap -> ok
  const ok = T.contextBudgetFor('prov/m1', 75084);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.needed, 99999);
  assert.equal(ok.cap, 99999);
  // needed(75085) = ceil(93856.25)=93857 + 6144 = 100001 > cap -> exceeded
  const over = T.contextBudgetFor('prov/m1', 75085);
  assert.equal(over.ok, false);
  assert.equal(over.code, 'CONTEXT_BUDGET_EXCEEDED');
  assert.equal(over.needed, 100001);

  // Unknown/absent estimate can never prove the condition.
  assert.equal(T.contextBudgetFor('prov/m1', 0).code, 'CONTEXT_UNKNOWN');
  assert.equal(T.contextBudgetFor('prov/m1', NaN).code, 'CONTEXT_UNKNOWN');
  assert.equal(T.contextBudgetFor('prov/m1', -5).code, 'CONTEXT_UNKNOWN');

  // Unverified cap (catch-all default, no local/profile/hint evidence) -> fail closed.
  const mystery = T.contextBudgetFor('prov/mystery-9b', 1000);
  assert.equal(mystery.ok, false);
  assert.equal(mystery.code, 'CONTEXT_UNKNOWN');
  assert.match(mystery.reason, /unverified/);

  // Local caps come from LOCAL_MODEL_CTX (authoritative): small context fits,
  // a context beyond the 8192 window never does.
  assert.equal(T.contextBudgetFor(LOCAL, 3000).ok, true, JSON.stringify(T.contextBudgetFor(LOCAL, 3000)));
  const localOver = T.contextBudgetFor(LOCAL, 5000);
  assert.equal(localOver.ok, false);
  assert.equal(localOver.code, 'CONTEXT_BUDGET_EXCEEDED');
  assert.equal(localOver.cap, 8192);
});

test('WS673A measures the whole outbound message set (system/user/assistant/tool+history)', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  const { T, handlers } = h;

  await handlers.prompt({
    sessionID: 's3',
    prompt: { text: 'tiny prompt', files: [] },
    model: { providerID: 'prov', id: 'current' },
  });
  const rec0 = T._state.lastPrompt.get('s3');
  assert.ok(rec0.estimatedTokens < 50, `prompt-only estimate must stay tiny, got ${rec0.estimatedTokens}`);

  await handlers.context({
    sessionID: 's3',
    messages: [
      { role: 'system', content: 'You are a careful assistant. '.repeat(100) },
      { role: 'user', content: bigText(10000) },
      { role: 'assistant', content: bigText(2000) },
      { role: 'assistant', parts: [{ type: 'tool', state: { output: bigText(15000) } }] },
    ],
  });
  const rec = T._state.lastPrompt.get('s3');
  assert.ok(rec.contextTokens >= 26000, `tool output + history must be counted, got ${rec.contextTokens}`);
  assert.ok(rec.contextTokens > rec.estimatedTokens * 10, 'measured context must dominate the prompt-only estimate');
  assert.equal(rec.measuredSeq, rec.seq, 'measurement must be stamped for the current prompt');

  // The 8k local model can never hold this; the 1M big-context model can.
  assert.equal(T.contextTooSmall(LOCAL, rec.contextTokens).tooSmall, true);
  T.profileOf('prov/big').contextTokens = 1_000_000;
  assert.equal(T.contextBudgetFor('prov/big', rec.contextTokens).ok, true);

  // Even an explicit preferLocal request must not dispatch the local model…
  const localTry = T.pickNext('s3', 'prov/current', { preferLocal: true, preferBig: false });
  assert.equal(localTry.model, null, `over-context local dispatch must fail closed: ${JSON.stringify(localTry)}`);
  assert.match(localTry.skippedContext?.reason || '', /CONTEXT_BUDGET_EXCEEDED|CONTEXT_UNKNOWN/);
  // …while the fitting big-context model is picked normally.
  const big = T.pickNext('s3', 'prov/current', { preferBig: true });
  assert.equal(big.key, 'prov/big', JSON.stringify(big));
});

test('WS673A missing context measurement -> CONTEXT_UNKNOWN, no dispatch (failover included)', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  const { T, handlers, switches } = h;

  // Prompt recorded, but the context hook never ran: the estimate of the
  // outbound request is unknown, so nothing may be dispatched.
  await handlers.prompt({
    sessionID: 's4',
    prompt: { text: 'hello there', files: [] },
    model: { providerID: 'prov', id: 'current' },
  });
  const pick = T.pickNext('s4', 'prov/current', { preferBig: true, preferLocal: true });
  assert.equal(pick.model, null, JSON.stringify(pick));
  assert.equal(pick.contextBlocked?.code, 'CONTEXT_UNKNOWN');
  assert.ok(T._state.budgetBlocks.get('s4'), 'withheld dispatch must be recorded in state');

  // End to end: even a transient 504 must not switch while context is unknown.
  await T.handleFailure('s4', { error: { status: 504, message: 'upstream gateway timeout' }, modelKey: 'prov/current' });
  assert.equal(switches.length, 0, `no switchModel may happen on an unproven context: ${JSON.stringify(switches)}`);
});

test('WS673A stale measurement (older prompt) never satisfies the guard', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  const { T, handlers } = h;

  await handlers.prompt({ sessionID: 's5', prompt: { text: 'first', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 's5', messages: [{ role: 'user', content: bigText(SHARED) }] });
  assert.ok(T._state.lastPrompt.get('s5').contextTokens >= SHARED - 32);

  // A NEW prompt replaces the record: the old measurement must not leak.
  await handlers.prompt({ sessionID: 's5', prompt: { text: 'second', files: [] }, model: { providerID: 'prov', id: 'current' } });
  const rec = T._state.lastPrompt.get('s5');
  assert.equal(rec.contextTokens, undefined, 'new prompt must clear the previous measurement');
  assert.equal(rec.measuredSeq, null);

  // Even a forged stale value (measuredSeq != seq) is rejected.
  rec.contextTokens = SHARED;
  rec.measuredSeq = rec.seq - 1;
  const pick = T.pickNext('s5', 'prov/current', { preferBig: true, preferLocal: true });
  assert.equal(pick.model, null, JSON.stringify(pick));
  assert.equal(pick.contextBlocked?.code, 'CONTEXT_UNKNOWN');
});

test('WS673A failover end-to-end: 504 at 253k tokens -> 1M FREE big-context model, never local', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  const { T, handlers, switches } = h;

  T.profileOf('prov/big').contextTokens = 1_000_000;
  await handlers.prompt({ sessionID: 's6', prompt: { text: 'small prompt', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 's6', messages: [{ role: 'user', content: bigText(SHARED) }] });

  await T.handleFailure('s6', { error: { status: 504, message: 'upstream gateway timeout' }, modelKey: 'prov/current' });
  assert.deepEqual(switches, ['prov/big'], `must switch to a model that fits, got ${JSON.stringify(switches)}`);
  assert.equal(T.contextBudgetFor('prov/big', SHARED).ok, true);
  assert.equal(switches.includes(LOCAL), false, 'local 8k model must never receive a 253k request');
});

test('WS673A failover with big-context exhausted -> fail-closed, zero switchModel', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  const { T, handlers, switches } = h;

  T.profileOf('prov/big').contextTokens = 1_000_000;
  await handlers.prompt({ sessionID: 's7', prompt: { text: 'small prompt', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 's7', messages: [{ role: 'user', content: bigText(SHARED) }] });
  T._state.tried.set('s7', new Set(['prov/big'])); // the only fitting model already failed this prompt

  const pick = T.pickNext('s7', 'prov/current', { preferBig: true, preferLocal: true });
  assert.equal(pick.model, null, `no candidate may hold 253k: ${JSON.stringify(pick)}`);
  assert.match(pick.skippedContext?.reason || '', /CONTEXT_BUDGET_EXCEEDED/);

  await T.handleFailure('s7', { error: { status: 429, message: 'rate limited' }, modelKey: 'prov/current' });
  assert.equal(switches.length, 0, `fail-closed: no switchModel without a fitting candidate: ${JSON.stringify(switches)}`);
  assert.equal(switches.includes(LOCAL), false);
});

test('WS673A overflow-last-resort can no longer bypass the context guard', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('model-fallback plugin not present'); return; }
  const chain = makeChain({ chain: ['prov/current'], overflow: ['prov/ovf-free'], bigContext: [] });
  const liveHashBefore = sha256(PLUGIN_SRC);

  // Baseline (unpatched live copy): the last-resort tier ignores the context
  // guard entirely and happily picks an undersized model (the defect).
  const bDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws673a-baseline-'));
  t.after(() => fs.rmSync(bDir, { recursive: true, force: true }));
  fs.copyFileSync(PLUGIN_SRC, path.join(bDir, 'index.js'));
  fs.writeFileSync(path.join(bDir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  const base = await loadPlugin(t, bDir, chain);
  base.T._state.lastPrompt.set('b1', { text: 't', estimatedTokens: 680 });
  const basePick = base.T.pickNext('b1', 'prov/current', { estimatedTokens: SHARED });
  assert.equal(basePick.key, 'prov/ovf-free', `baseline must reproduce the bypass: ${JSON.stringify(basePick)}`);

  // Patched copy: same fixture, the bypass is closed.
  const h = await loadPatched(t, chain);
  if (!h) return;
  const { T, handlers } = h;
  await handlers.prompt({ sessionID: 's8', prompt: { text: 'small prompt', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 's8', messages: [{ role: 'user', content: bigText(SHARED) }] });
  const pick = T.pickNext('s8', 'prov/current', {});
  assert.equal(pick.model, null, `overflow-last-resort must respect the guard: ${JSON.stringify(pick)}`);
  assert.match(pick.skippedContext?.reason || '', /CONTEXT_BUDGET_EXCEEDED/);
  assert.equal(sha256(PLUGIN_SRC), liveHashBefore, 'live plugin source must not be modified');
});

test('WS673A routing cannot dispatch on unknown or over-context measurements', async (t) => {
  const h = await loadPatched(t, makeChain({
    routing: { enabled: true, heavy: ['prov/rt'], light: [] },
  }));
  if (!h) return;
  const { T, handlers, switches } = h;
  T.profileOf('prov/rt').contextTokens = 128000;

  // (A) First prompt of a fresh session: context IS the prompt, routing works.
  await handlers.prompt({
    sessionID: 'r1',
    prompt: { text: 'please debug this failing thing', files: [] },
    model: { providerID: 'prov', id: 'current' },
  });
  assert.deepEqual(switches, ['prov/rt'], `normal first-prompt routing must keep working: ${JSON.stringify(switches)}`);

  // (B) Later prompt with NO measurement ever -> routing withheld (CONTEXT_UNKNOWN).
  await handlers.prompt({
    sessionID: 'r2',
    prompt: { text: 'please debug this failing thing', files: [] },
    model: { providerID: 'prov', id: 'current' },
  });
  T._state.promptSeq.set('r2', 1); // simulate: prompt hook ran, context hook never did
  const before = switches.length;
  await handlers.prompt({
    sessionID: 'r2',
    prompt: { text: 'please debug this failing thing', files: [] },
    model: { providerID: 'prov', id: 'current' },
  });
  assert.equal(switches.length, before, 'routing must be withheld when context is unknown');
  assert.equal(T._state.budgetBlocks.get('r2')?.code, 'CONTEXT_UNKNOWN');

  // (C) Measured over-context session: the heavy route (128k) must not be taken.
  await handlers.prompt({ sessionID: 'r3', prompt: { text: 'hello', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 'r3', messages: [{ role: 'user', content: bigText(SHARED) }] });
  const beforeC = switches.length;
  await handlers.prompt({ sessionID: 'r3', prompt: { text: 'please debug this failing thing', files: [] }, model: { providerID: 'prov', id: 'current' } });
  assert.equal(switches.length, beforeC, `over-context routing must not switch: ${JSON.stringify(switches)}`);
});

test('WS673A cancellation never activates failover', async (t) => {
  const h = await loadPatched(t, makeChain());
  if (!h) return;
  const { T, handlers, switches } = h;

  assert.equal(T.classify({ message: 'request aborted by user' }).trigger, false);
  await handlers.prompt({ sessionID: 's9', prompt: { text: 'hello', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 's9', messages: [{ role: 'user', content: bigText(SHARED) }] });
  await T.handleFailure('s9', { error: { message: 'request aborted by user' }, modelKey: 'prov/current' });
  assert.equal(switches.length, 0, `cancellation must not trigger a switch: ${JSON.stringify(switches)}`);
});

test('WS673A no eligible model for the context -> fail-closed (local tail included)', async (t) => {
  const h = await loadPatched(t, makeChain({ bigContext: [] }));
  if (!h) return;
  const { T, handlers, switches } = h;

  await handlers.prompt({ sessionID: 's10', prompt: { text: 'small prompt', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 's10', messages: [{ role: 'user', content: bigText(SHARED) }] });

  // Fixture: local model has 8192 (insufficient) and no FREE/big model qualifies.
  assert.equal(T.contextTooSmall(LOCAL, SHARED).tooSmall, true);
  const pick = T.pickNext('s10', 'prov/current', { preferBig: true, preferLocal: true });
  assert.equal(pick.model, null, JSON.stringify(pick));

  await T.handleFailure('s10', { error: { status: 504, message: 'gateway timeout' }, modelKey: 'prov/current' });
  assert.equal(switches.length, 0, 'no dispatch without a qualifying model');
  assert.equal(switches.includes(LOCAL), false);
});
