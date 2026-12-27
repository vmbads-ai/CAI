// WS694 (dispatch enforcement closure): pool verification against the
// real registry evidence, recovery scenarios (quota/cooldown/retired/
// error outcomes/no-suitable-FREE), supervisor per-item isolation, and
// the plugin candidate stack identity. No inference is run here; the
// real-task evidence file from WS693B is re-validated as stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifiedFreeRefsFromRegistry, classifyDiscoveredRef, rankFreePool } from '../local-resource-policy.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { makeEvidence as ws44Evidence } from './helpers/ws44-evidence.mjs';
import { privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readRegistry = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('WS694 pool: usable set is exactly the evidence-backed FREE refs (no PAID/unknown/local)', () => {
  const registry = readRegistry();
  const refs = verifiedFreeRefsFromRegistry(registry);
  const byRef = new Map(registry.models.map(m => [m.ref, m]));
  for (const ref of refs) {
    const m = byRef.get(ref);
    assert.ok(m, ref);
    assert.equal(m.cost_status, 'FREE_TIER_VERIFIED', ref);
    assert.ok(String(m.cost_evidence?.source || '').trim(), `${ref} must carry billing evidence source`);
    assert.equal(ref.startsWith('llama-local/'), false, `${ref} local must not be in hosted pool`);
  }
  assert.ok(refs.includes('openrouter/meta/muse-ember-1.1:free'));
  assert.equal(refs.includes('cohere/command-r-08-2024'), false, 'trial-key/production-billed entry must be excluded');
  assert.equal(refs.includes('freellmapi/auto'), true, 'WS698: OWNER_ATTESTED_FREE meta-router IS derived by attestation');
  assert.ok(refs.length >= 12 && refs.length <= 18, `pool size sanity: ${refs.length}`);
});

test('WS694 pool classification of the real registry: strong pricing vs listing tier', () => {
  const registry = readRegistry();
  const refs = verifiedFreeRefsFromRegistry(registry);
  const strong = refs.filter(r => {
    const p = registry.models.find(m => m.ref === r)?.cost_evidence?.pricing;
    return p && String(p.prompt) === '0' && String(p.completion) === '0';
  });
  assert.ok(strong.length >= 9, `at least the openrouter structured-pricing set, got ${strong.length}`);
  for (const r of strong) {
    const c = classifyDiscoveredRef(r, { verifiedFreeRefs: refs });
    assert.equal(c.ok, true, r);
  }
});

test('WS694 recovery: quota/cooldown/retired/error outcomes never poison the pool or dispatch paid', () => {
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  const entries = [
    { quality: 'VERIFIED', outcome: 'DONE_VERIFIED', modelRef: 'prov/flaky', at: '2026-12-12T00:00:00.000Z', metrics: {} },
    { quality: 'VERIFIED', outcome: 'FAILED', modelRef: 'prov/flaky', at: '2026-12-12T01:00:00.000Z', metrics: { failureKind: 'MODEL_LOGIC' } },
    { quality: 'VERIFIED', outcome: 'DONE_VERIFIED', modelRef: 'prov/steady', at: '2026-12-12T00:00:00.000Z', metrics: {} },
  ];
  const pool = rankFreePool([
    { ref: 'prov/flaky', verifiedFreeRefs: ['prov/flaky'] },
    { ref: 'prov/steady', verifiedFreeRefs: ['prov/steady'] },
    { ref: 'prov/quota-dead', verifiedFreeRefs: ['prov/quota-dead'], quotaExhausted: true },
    { ref: 'prov/cooling', verifiedFreeRefs: ['prov/cooling'], restUntilMs: now + 3600000 },
    { ref: 'prov/paid', pricing: { prompt: '3', completion: '3' } },
    // 'prov/retired' simply absent from candidates: retirement = absence.
  ], { nowMs: now, entries });
  const refs = pool.ordered.map(o => o.ref);
  assert.ok(!refs.includes('prov/quota-dead') && !refs.includes('prov/cooling') && !refs.includes('prov/paid'));
  assert.ok(refs.includes('prov/flaky'), 'one failure after a success must not zero a model out');
  const flaky = pool.ordered.find(o => o.ref === 'prov/flaky');
  assert.equal(flaky.ok, 1);
  assert.equal(flaky.fail, 1);
  assert.deepEqual(pool.excluded.map(e => e.code).sort(), ['COOLDOWN', 'UNKNOWN_BILLING', 'UNKNOWN_QUOTA_RISK']);

  const empty = rankFreePool([{ ref: 'prov/paid', pricing: { prompt: '1', completion: '1' } }], { nowMs: now, entries: [] });
  assert.deepEqual(empty.ordered, [], 'no suitable FREE => empty pool (UNAVAILABLE upstream), never a PAID substitute');
});

test('WS694 supervisor isolation: one item failure does not poison independent items', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws694-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateDir = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [
    { id: 'A', title: 'a', deps: [], priority: 'P1' },
    { id: 'B', title: 'b', deps: [], priority: 'P1' },
  ] }));
  const calls = [];
  const r = await runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS694_STUB' }),
    root: ROOT, stateDir, planPath, maxItemsPerCycle: 2, intervalMs: 10, maxCycles: 10,
    executor: async (item) => {
      calls.push(item.id);
      return item.id === 'A'
        ? { ok: false, unknown: true, reason: 'MODEL_ERROR' }
        : { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence('done:B')] };
    },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.sort(), ['A', 'B'], 'both independent items attempted despite A failing');
});

test('WS694 plugin candidate stack identities unchanged; live plugin untouched', (t) => {
  const live = path.join(PLUGIN_DIR_WS774, 'index.js');
  if (!fs.existsSync(live)) { t.skip('live plugin not present in clean clone/CI'); return; }
  if (privateTreePresent()) assert.equal(shaFile(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  const p673a = shaFile(path.join(ROOT, 'm0.5/project-control/patches/ws673a-context-budget-guard.patch'));
  assert.equal(p673a, '88f24ec48ae1569243dd07124fc333da3fd5d8b2ace0a15140d3abeb8164cd51');
  const p689 = shaFile(path.join(ROOT, 'm0.5/project-control/patches/ws689-hosted-billing-guard.patch'));
  assert.equal(p689, '681c3999a178e2a038dc204d9e10ce01f1ae0d30f438b1b1c5ca9d55651d03d3');
  const text = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/patches/ws689-hosted-billing-guard.patch'), 'utf8');
  assert.match(text, /billingGuard/);
  assert.match(text, /UNKNOWN_BILLING/);
  if (!privateTreePresent()) t.skip(PRIVATE_TREE_SKIP_REASON);
});

test('WS694 real-cycle evidence still validates (DONE_VERIFIED via verified FREE)', () => {
  const ev = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/ws693b-real-cycle-evidence.json'), 'utf8'));
  assert.equal(ev.reportStatus, 'DONE_VERIFIED');
  assert.equal(ev.ref, 'openrouter/meta/muse-ember-1.1:free');
  assert.ok(ev.stages.every(s => s.ok));
});
