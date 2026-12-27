// WS644 (CAI-WORK-644-FREE-MODEL-READINESS): operational model inventory
// from local sources only. A ':free' name is never cost evidence, missing
// versions stay UNVERIFIED and cannot enter the WS640 registry or shared
// routes, and the builder reads no credential material / calls nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildModelInventory } from '../model-inventory.mjs';
import { validateModelEntry } from '../model-registry.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { makeOpenCodeExecutor } from '../cai-runner.mjs';
import { createModelAdapterExecutor } from '../model-adapter.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE = path.join(HERE, '../model-inventory.mjs');
const PLUGIN_CHAIN = path.join(PLUGIN_DIR_WS774, 'fallback-chain.json');
const CHECKED_AT = '2026-12-12T00:00:00.000Z';

function writeJson(p, v) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2)); }

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws644-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Fixture OpenCode config (JSONC with a comment + trailing comma).
  // NOTE: settings/env below are tripwires present in the fixture only to
  // prove the builder never copies them into inventory output.
  const configPath = path.join(dir, 'opencode.jsonc');
  fs.writeFileSync(configPath, `{
  // fixture config (comment stripped by parser)
  "providers": {
    "llama-local": {
      "models": {
        "tiny-1b": { "capabilities": { "tools": true }, "limit": { "context": 8192, "output": 768 } },
      },
      "settings": { "apiKey": "FIXTURE_TRIPWIRE_SECRET" },
    },
    "opencode": {
      "models": {
        "demo-free": {},
        "demo-paid": {},
      },
    },
  },
}
`);
  const chainPath = path.join(dir, 'fallback-chain.json');
  writeJson(chainPath, {
    chain: ['opencode/demo-free', 'llama-local/tiny-1b'],
    overflow: ['opencode/demo-paid'],
    bigContext: [],
  });
  const profilesPath = path.join(dir, 'model-profiles.json');
  writeJson(profilesPath, {
    version: 1, updatedAt: '2026-12-11T00:00:00.000Z', count: 2,
    profiles: {
      'opencode/demo-free': {
        contextTokens: 64000, maxOutputTokens: null, quotaTokensCap: null, quotaCallsCap: null,
        success: 12, failure: 1, healthScore: 0.92, learned: { ok: 1 }, updatedAt: '2026-12-11T00:00:00.000Z',
      },
      'opencode/demo-paid': {
        contextTokens: 200000, maxOutputTokens: 8192, quotaTokensCap: 5000, quotaCallsCap: 10,
        success: 3, failure: 0, healthScore: 0.8, learned: {}, updatedAt: '2026-12-11T00:00:00.000Z',
      },
    },
  });
  return { dir, configPath, chainPath, profilesPath };
}

test('WS644 inventory merges local sources; FREE only from local-runtime source, never from a :free name', (t) => {
  const fx = makeFixture(t);
  const built = buildModelInventory({ configPath: fx.configPath, chainPath: fx.chainPath, profilesPath: fx.profilesPath, checkedAt: CHECKED_AT });
  assert.equal(built.ok, true, JSON.stringify(built.errors));
  const byRef = Object.fromEntries(built.inventory.rows.map((r) => [r.ref, r]));
  assert.deepEqual(Object.keys(byRef).sort(), ['llama-local/tiny-1b', 'opencode/demo-free', 'opencode/demo-paid']);

  const local = byRef['llama-local/tiny-1b'];
  assert.equal(local.cost_status, 'FREE');
  assert.equal(local.cost_source, 'local-provider-config:local-runtime');
  assert.equal(local.context_limit, 8192);
  assert.equal(local.output_limit, 768);
  assert.equal(local.tool_calling, true);
  assert.deepEqual(local.in_plugin_chain, ['chain']);

  const nameFree = byRef['opencode/demo-free'];
  assert.equal(nameFree.cost_status, 'UNKNOWN', 'a -free name alone is not cost evidence');
  assert.equal(nameFree.cost_source, null);
  assert.equal(nameFree.context_limit, 64000);
  assert.match(nameFree.context_source, /learned/);
  assert.equal(nameFree.runtime_profile.success, 12);
  assert.equal(nameFree.version, null);
  assert.equal(nameFree.version_status, 'UNVERIFIED');
  assert.equal(nameFree.structured_output, null);

  const paid = byRef['opencode/demo-paid'];
  assert.equal(paid.cost_status, 'UNKNOWN');
  assert.deepEqual(paid.quota, { tokens_cap: 5000, calls_cap: 10, source: 'model-fallback-profile' });
  assert.deepEqual(paid.in_plugin_chain, ['overflow']);
  assert.equal(built.inventory.summary.free_verified_local, 1);
  assert.equal(built.inventory.summary.unverified_version, 3);
  // Tripwire: credential material from settings never reaches output.
  assert.doesNotMatch(JSON.stringify(built.inventory), /FIXTURE_TRIPWIRE_SECRET/);
});

test('WS644 operational inventory from real local sources builds without secrets and keeps plugin flag OFF', (t) => {
  const home = os.homedir();
  const configPath = path.join(home, '.config/opencode/opencode.jsonc');
  const chainPath = PLUGIN_CHAIN;
  const profilesPath = path.join(home, '.config/opencode/plugins/model-fallback/model-profiles.json');
  if (!fs.existsSync(configPath) || !fs.existsSync(chainPath)) { t.skip('local OpenCode config/plugin not present on this machine'); return; }
  const built = buildModelInventory({ configPath, chainPath, profilesPath, checkedAt: CHECKED_AT });
  assert.equal(built.ok, true, JSON.stringify(built.errors));
  const inv = built.inventory;
  assert.ok(inv.summary.total >= 8);
  // Every FREE row is a local-runtime provider row with explicit source.
  for (const row of inv.rows.filter((r) => r.cost_status === 'FREE')) {
    assert.equal(row.provider, 'llama-local', row.ref);
    assert.equal(row.cost_source, 'local-provider-config:local-runtime');
  }
  // No row claims a version the sources do not state.
  assert.ok(inv.rows.every((r) => r.version === null && r.version_status === 'UNVERIFIED'));
  // Structural secret hygiene: no credential-shaped keys anywhere.
  const keyNames = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === 'object') for (const [k, val] of Object.entries(v)) { keyNames.add(k.toLowerCase()); walk(val); }
  };
  walk(inv);
  for (const bad of ['apikey', 'api_key', 'password', 'passwd', 'secret', 'bearer', 'authorization']) {
    assert.ok(!keyNames.has(bad), `inventory must not contain credential key: ${bad}`);
  }
  const chain = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true, 'live plugin flag must remain OFF');
});

test('WS644 readiness boundary: UNVERIFIED rows cannot enter WS640 registry or shared routes', (t) => {
  const fx = makeFixture(t);
  const built = buildModelInventory({ configPath: fx.configPath, chainPath: fx.chainPath, profilesPath: fx.profilesPath, checkedAt: CHECKED_AT });
  const local = built.inventory.rows.find((r) => r.ref === 'llama-local/tiny-1b');
  const asEntry = {
    provider: local.provider, model_id: local.model_id_raw, model_version: local.version,
    status: 'AVAILABLE', cost: local.cost_status, context_limit: local.context_limit,
    capabilities: [{ name: 'read', verified: false, evidence: null }],
  };
  const v = validateModelEntry(asEntry);
  assert.equal(v.ok, false, 'version-less inventory row must not enter the registry');
  assert.ok(v.errors.some((e) => e.field === 'model_version'));
  // With an explicit pinned version + evidence (fixture), the same shape enters fine.
  const evPath = path.join(fx.dir, 'evidence/read.txt');
  fs.mkdirSync(path.dirname(evPath), { recursive: true });
  fs.writeFileSync(evPath, 'read evidence\n');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(evPath)).digest('hex');
  const okEntry = validateModelEntry({
    ...asEntry, model_version: 'config-2026-12-12',
    capabilities: [{ name: 'read', verified: true, evidence: { path: 'evidence/read.txt', sha256: sha } }],
  });
  assert.equal(okEntry.ok, true, JSON.stringify(okEntry.errors));
});

test('WS644 adapter contract: snapshot-selected ref pins into the existing runner; adapter passes task through', async (t) => {
  const fx = makeFixture(t);
  // Evidence-backed fixture entry (registry-ready) for the contract check.
  const evPath = path.join(fx.dir, 'evidence/read.txt');
  fs.mkdirSync(path.dirname(evPath), { recursive: true });
  fs.writeFileSync(evPath, 'read evidence\n');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(evPath)).digest('hex');
  const entry = {
    provider: 'llama-local', model_id: 'tiny-1b', model_version: 'config-2026-12-12',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192,
    capabilities: [{ name: 'read', verified: true, evidence: { path: 'evidence/read.txt', sha256: sha } }],
  };
  const registry = { schema: 'cai-model-registry-v1', models: [entry] };
  const registryPath = path.join(fx.dir, 'registry.json');
  fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2));
  const pins = [{
    ref: 'llama-local/tiny-1b', provider: entry.provider, model_id: entry.model_id,
    model_version: entry.model_version, fingerprint: fingerprintSharedEntry(entry),
    cost_source: 'local-provider-config:local-runtime',
  }];
  const snap = buildVerifiedSnapshot({
    registryFile: registryPath, pins, evidenceRoot: fx.dir, createdAt: CHECKED_AT,
  });
  assert.equal(snap.ok, true, JSON.stringify(snap));
  // Representative light route needs read+test; this entry only has read
  // verified, so readiness is honestly empty here -- the contract check
  // below uses the snapshot's routed refs when present, else the pin ref
  // shape. (Full route selection is covered by WS643 fixtures.)
  const ref = snap.envelope.snapshot.routes.light.refs[0] || pins[0].ref;
  const executor = makeOpenCodeExecutor({ model: ref, cwd: fx.dir });
  assert.equal(typeof executor, 'function', 'runner factory must accept the pinned ref without spawning at construction');

  const seen = [];
  const adapter = createModelAdapterExecutor({
    runtimeExecutor: async (item, ctx) => {
      seen.push({ itemId: item.id, ctxTaskId: ctx.task?.task_id ?? ctx.task?.id ?? null });
      return { ok: true, status: 'COMPLETED', evidence: [{ path: 'evidence/read.txt', sha256: sha }], outputs: [], version: 'cai-result-v1' };
    },
  });
  const result = await adapter({ task_id: 'WS644-ADAPT-1', title: 'contract probe' }, { leaseId: 'l1' }, {});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(seen, [{ itemId: 'WS644-ADAPT-1', ctxTaskId: 'WS644-ADAPT-1' }]);
});

test('WS644 module purity: no network/spawn/credential access in inventory builder', () => {
  const src = fs.readFileSync(MODULE, 'utf8');
  assert.doesNotMatch(src, /fetch\s*\(|https?:\/\/|child_process|spawn|execFile/);
  assert.doesNotMatch(src, /apiKey|api_key|password|\.settings\b|\"env\"/);
  const cli = spawnSync(process.execPath, [MODULE], { encoding: 'utf8', timeout: 60000 });
  assert.equal(cli.status, 2);
  assert.match(cli.stdout, /Usage/);
});
