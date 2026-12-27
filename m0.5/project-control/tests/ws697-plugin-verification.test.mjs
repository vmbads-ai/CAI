// WS697 (CAI-WORK-697 live plugin activation readiness): re-verifies the
// stacked candidate (WS673A context guard + WS689 billing guard) on a
// COPY of the live plugin — identity, clean stacking, billing/quota
// behavior, no-paid-fallback, and rollback byte-identity. The live
// plugin is only read; nothing is applied to it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PLUGIN_SRC = path.join(PLUGIN_DIR_WS774, 'index.js');
const PATCH_673A = path.join(ROOT, 'm0.5/project-control/patches/ws673a-context-budget-guard.patch');
const PATCH_689 = path.join(ROOT, 'm0.5/project-control/patches/ws689-hosted-billing-guard.patch');
// WS801: single source of truth is vendor-model-fallback/plugin-pin.json.
const PLUGIN_PIN = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-model-fallback/plugin-pin.json'), 'utf8'));
const LIVE_SHA256 = PLUGIN_PIN.files['index.js'];
const STACKED_SHA256 = '5ee6aafc616db6bd33f0908dbf5e03ce6e8421d3b1ffbdd1ad68ede950c8cae4';
const LOCAL = 'llama-local/qwen2.5-0.5b-instruct-q4km';
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

let dir = null;
let pluginMod = null;
let liveBefore = null;

async function loadStacked(t, chain) {
  fs.writeFileSync(path.join(dir, 'fallback-chain.json'), JSON.stringify(chain, null, 2));
  const plugin = (await import(pathToFileURL(path.join(dir, 'index.js')).href + `?v=${Math.random()}`)).default;
  const handlers = {};
  const switches = [];
  const ctx = {
    options: {
      embedding: { enabled: false, autoStart: false },
      loadBalancing: { enabled: false },
      sharedCore: { enabled: false },
      billingGuard: chain.billingGuard,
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
  assert.ok(dispose.__test, 'plugin must expose __test');
  return { T: dispose.__test, handlers, switches };
}

function chainWith(billingGuard, refs) {
  return {
    chain: refs,
    overflow: ['prov/ovf-unlisted'],
    bigContext: ['prov/big-unlisted'],
    routing: { enabled: false },
    maxSwitchesPerPrompt: 3,
    embedding: { enabled: false, autoStart: false },
    loadBalancing: { enabled: false },
    loopGuard: { enabled: false },
    sharedCore: { enabled: false },
    billingGuard,
  };
}

before(async () => {
  if (!fs.existsSync(PLUGIN_SRC)) return; // clean clone/CI: live plugin is developer-local; tests skip below
  liveBefore = shaFile(PLUGIN_SRC);
  if (privateTreePresent()) assert.equal(liveBefore, LIVE_SHA256, 'live plugin identity must match WS695 baseline');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws697-plugin-'));
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  for (const p of [PATCH_673A, PATCH_689]) {
    const applied = spawnSync('patch', ['-p1', '--forward', '-i', p], { cwd: dir, encoding: 'utf8' });
    assert.equal(applied.status, 0, `stacked patch ${path.basename(p)} must apply: ${applied.stdout}${applied.stderr}`);
  }
  if (privateTreePresent()) assert.equal(shaFile(path.join(dir, 'index.js')), STACKED_SHA256, 'stacked post-image must equal the WS695 rehearsal hash');
  assert.equal(spawnSync(process.execPath, ['--check', path.join(dir, 'index.js')], { encoding: 'utf8' }).status, 0);
});

after(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('WS697 billing guard: unlisted refs DENY, listed FREE (identity unknown) allowed, local exempt', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  const { T } = await loadStacked(t, chainWith({ enabled: true, freeRefs: ['prov/free-ok'] }, ['prov/current', 'prov/unlisted-a']));
  assert.match(T.preflightRejectReason('prov/unlisted-a', 100) || '', /^billing UNKNOWN_BILLING/);
  assert.equal(String(T.preflightRejectReason('prov/free-ok', 100) || '').includes('billing'), false);
  assert.equal(String(T.preflightRejectReason(LOCAL, 100) || '').includes('billing'), false);
});

test('WS697 pickNext end-to-end: chooses listed FREE, never unlisted; no suitable FREE -> null (no paid fallback)', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  const h = await loadStacked(t, chainWith({ enabled: true, freeRefs: ['prov/free-ok'] }, ['prov/current', 'prov/unlisted-a', 'prov/free-ok', LOCAL]));
  h.T.profileOf('prov/free-ok').contextTokens = 128000;
  h.T.profileOf('prov/unlisted-a').contextTokens = 128000;
  await h.handlers.prompt({ sessionID: 'w697a', prompt: { text: 'hi', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await h.handlers.context({ sessionID: 'w697a', messages: [{ role: 'user', content: 'small prompt' }] });
  const pick = h.T.pickNext('w697a', 'prov/current', {});
  assert.equal(pick.key, 'prov/free-ok', JSON.stringify(pick));
  assert.match(pick.skippedBilling?.reason || '', /UNKNOWN_BILLING/);

  const h2 = await loadStacked(t, chainWith({ enabled: true, freeRefs: [] }, ['prov/current', 'prov/unlisted-a']));
  h2.T.profileOf('prov/unlisted-a').contextTokens = 128000;
  await h2.handlers.prompt({ sessionID: 'w697b', prompt: { text: 'hi', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await h2.handlers.context({ sessionID: 'w697b', messages: [{ role: 'user', content: 'small prompt' }] });
  const none = h2.T.pickNext('w697b', 'prov/current', {});
  assert.equal(none.model, null, `no paid fallback may be invented: ${JSON.stringify(none)}`);
  assert.ok(none.skippedBilling, 'denial reason must be recorded');
});

test('WS697 quota interaction: listed FREE near quota denies on quota (not billing), guard off = legacy', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  const h = await loadStacked(t, chainWith({ enabled: true, freeRefs: ['prov/free-ok'] }, ['prov/current', 'prov/free-ok']));
  const prof = h.T.profileOf('prov/free-ok');
  prof.contextTokens = 128000;
  prof.quotaTokensCap = 100;
  prof.tokensUsedWindow = 99;
  const reason = h.T.preflightRejectReason('prov/free-ok', 100) || '';
  assert.match(reason, /quota/i);
  assert.equal(reason.includes('billing'), false);

  const off = await loadStacked(t, chainWith({ enabled: false, freeRefs: [] }, ['prov/current', 'prov/unlisted-a']));
  off.T.profileOf('prov/unlisted-a').contextTokens = 128000;
  assert.equal(String(off.T.preflightRejectReason('prov/unlisted-a', 100) || '').includes('billing'), false);
});

test('WS697 stack rollback rehearsal: reverse both patches restores live bytes exactly (on copy)', () => {
  if (!fs.existsSync(PLUGIN_SRC)) { return; }
  const rb = fs.mkdtempSync(path.join(os.tmpdir(), 'ws697-rollback-'));
  try {
    fs.copyFileSync(PLUGIN_SRC, path.join(rb, 'index.js'));
    fs.writeFileSync(path.join(rb, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
    for (const p of [PATCH_673A, PATCH_689]) {
      assert.equal(spawnSync('patch', ['-p1', '--forward', '-i', p], { cwd: rb, encoding: 'utf8' }).status, 0);
    }
    if (privateTreePresent()) assert.equal(shaFile(path.join(rb, 'index.js')), STACKED_SHA256);
    for (const p of [PATCH_689, PATCH_673A]) {
      assert.equal(spawnSync('patch', ['-p1', '-R', '--forward', '-i', p], { cwd: rb, encoding: 'utf8' }).status, 0);
    }
    assert.equal(shaFile(path.join(rb, 'index.js')), liveBefore, 'rollback must restore the live bytes exactly');
  } finally {
    fs.rmSync(rb, { recursive: true, force: true });
  }
  assert.equal(shaFile(PLUGIN_SRC), liveBefore, 'live plugin must remain untouched throughout');
});

test('WS697 repo spawn sites: every opencode spawn in autonomous-coding is boundary-guarded', () => {
  const src = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs'), 'utf8');
  const spawns = [...src.matchAll(/spawnSync\('opencode'/g)].length;
  const guards = [...src.matchAll(/dispatchBoundaryDeny\(ref, dispatchPolicy/g)].length;
  assert.equal(spawns, 3, 'expected exactly the three known spawn sites');
  assert.ok(guards >= 3, `each spawn site must check the boundary first (found ${guards})`);
});
