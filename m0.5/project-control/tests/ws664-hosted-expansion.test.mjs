// WS664 (CAI-WORK-664-FREE-PROVIDER-EXPANSION): integrity of the
// expanded hosted-free registry/inventory/benchmark-plan artifacts.
// No inference is run in this suite; quota-blocked screening is
// recorded, not retried.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
const INV = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-provider-inventory.json'), 'utf8'));
const PLAN = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-benchmark-plan.json'), 'utf8'));
const CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');

test('WS664 registry: 25+ models, dated evidence + freshness on every entry, locals last', () => {
  assert.equal(REG.schema, 'cai-hosted-free-model-registry-v1');
  assert.ok(REG.models.length >= 25);
  for (const m of REG.models) {
    assert.ok(['FREE_TIER_VERIFIED', 'FREE_VERIFIED_LOCAL'].includes(m.cost_status), m.ref);
    assert.ok(m.cost_evidence?.source, `${m.ref} missing source`);
    assert.ok(m.evidence_at, `${m.ref} missing evidence_at`);
    assert.ok(m.stale_after_days >= 7, `${m.ref} missing freshness window`);
    assert.ok(m.next_benchmark_due > m.evidence_at, `${m.ref} due date not after evidence date`);
    assert.ok(m.capability_evidence && Array.isArray(m.capability_evidence.verified_capabilities_from_benchmark));
  }
  const locals = REG.models.filter((m) => m.cost_status === 'FREE_VERIFIED_LOCAL');
  assert.equal(locals.length, 8);
  // Groq free-plan models carry the published limits from the docs table.
  const groq = REG.models.filter((m) => m.provider === 'groq');
  assert.equal(groq.length, 5);
  for (const g of groq) assert.ok(g.cost_evidence.limits && g.cost_evidence.limits.rpd > 0, g.ref);
  // Kilo Auto Free entry present with its evidence source.
  const kilo = REG.models.find((m) => m.ref === 'kilo/meta/muse-ember-1.1:free');
  assert.ok(kilo, 'kilo muse-ember entry missing');
  assert.match(kilo.cost_evidence.source, /kilo\.ai\/pricing/);
});

test('WS664 inventory + plan: providers classified, quota-blocked screening recorded, live flag OFF', () => {
  assert.equal(INV.schema, 'cai-hosted-free-provider-inventory-v1');
  assert.equal(INV.providers.length, 19);
  assert.ok(INV.summary.providers_with_verified_free >= 5);
  for (const p of INV.providers) assert.ok(p.classification && p.note, p.provider);
  assert.equal(PLAN.schema, 'cai-hosted-free-benchmark-plan-v1');
  assert.ok(PLAN.phases.length >= 3);
  assert.match(PLAN.blocked_by, /free-models-per-day/);
  assert.ok(PLAN.stop_conditions.some((s) => /quota/i.test(s)));
  if (fs.existsSync(CHAIN)) {
    const chain = JSON.parse(fs.readFileSync(CHAIN, 'utf8'));
    assert.notEqual(chain.sharedCore?.enabled, true);
  }
});
