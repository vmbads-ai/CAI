// WS693 addendum (dynamic FREE pool): classification of discovered refs,
// pool ranking/allocation, and escalation-flag precision in derivation.
// No inference: ranking is pure over supplied evidence fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDiscoveredRef, rankFreePool, deriveRefDispatchPolicy } from '../local-resource-policy.mjs';

test('WS693B discovery classification: verified listing and zero pricing pass, everything else closed', () => {
  assert.deepEqual(
    (() => { const c = classifyDiscoveredRef('prov/new-free', { verifiedFreeRefs: ['prov/new-free'] }); return [c.ok, c.category]; })(),
    [true, 'VERIFIED_FREE'],
  );
  const priced = classifyDiscoveredRef('prov/priced-zero', { pricing: { prompt: '0', completion: '0' } });
  assert.equal(priced.ok, true);
  assert.equal(priced.code, 'VERIFIED_FREE_PRICING');
  const nonzero = classifyDiscoveredRef('prov/priced', { pricing: { prompt: '1', completion: '0' } });
  assert.equal(nonzero.code, 'UNKNOWN_BILLING');
  const escalates = classifyDiscoveredRef('prov/meta', { pricing: { prompt: '0', completion: '0' }, mayEscalateToPaid: true });
  assert.equal(escalates.ok, false);
  assert.equal(escalates.code, 'UNKNOWN_QUOTA_RISK');
  assert.equal(classifyDiscoveredRef('prov/mystery', {}).code, 'UNKNOWN_BILLING');
  assert.equal(classifyDiscoveredRef('', {}).code, 'REF_INVALID');
  assert.equal(classifyDiscoveredRef('prov/x', { pricing: { prompt: 0, completion: 0 } }).ok, true, 'numeric zero pricing counts');
});

test('WS693B derivation escalation: concrete :free models are not routers; bare auto/router are', () => {
  const entry = { provider: 'openrouter', model_id: 'meta-muse-ember-1.1-free', model_version: '20261208', status: 'AVAILABLE', cost: 'FREE', context_limit: 1048576, capabilities: [{ name: 'write', verified: true, evidence: { path: 'evidence/x.txt', sha256: 'a'.repeat(64) } }] };
  const pin = { ref: 'openrouter/meta-muse-ember-1.1-free', provider: 'openrouter', model_id: 'meta-muse-ember-1.1-free', model_version: '20261208', cost_source: 'catalog pricing 0/0' };
  const concrete = deriveRefDispatchPolicy({ ref: 'openrouter/meta-muse-ember-1.1-free', entries: [entry], pins: [pin] });
  assert.equal(concrete.ok, true);
  assert.equal(concrete.policy.hosting.mayEscalateToPaid, false);

  const autoEntry = { ...entry, provider: 'freellmapi', model_id: 'auto' };
  const autoPin = { ...pin, ref: 'freellmapi/auto', provider: 'freellmapi', model_id: 'auto' };
  const autoDerived = deriveRefDispatchPolicy({ ref: 'freellmapi/auto', entries: [autoEntry], pins: [autoPin] });
  assert.equal(autoDerived.policy.hosting.mayEscalateToPaid, true);
  const autoOk = deriveRefDispatchPolicy({ ref: 'freellmapi/auto', entries: [autoEntry], pins: [autoPin], noEscalation: true });
  assert.equal(autoOk.policy.hosting.mayEscalateToPaid, false, 'operator override only with explicit proof flag');
});

test('WS693B pool ranking: verified experience wins, cooldown/quota excluded, provider cap spreads load', () => {
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  const entries = [
    ...Array.from({ length: 4 }, (_, i) => ({ quality: 'VERIFIED', outcome: 'DONE_VERIFIED', modelRef: 'prov/free-a', at: '2026-12-12T00:00:00.000Z', metrics: { latencyMs: 1000 + i } })),
    ...Array.from({ length: 3 }, () => ({ quality: 'VERIFIED', outcome: 'FAILED', modelRef: 'prov/free-b', at: '2026-12-12T00:00:00.000Z', metrics: { failureKind: 'MODEL_LOGIC' } })),
    { quality: 'REPORTED', outcome: 'DONE_VERIFIED', modelRef: 'prov/free-c', at: '2026-12-12T00:00:00.000Z', metrics: {} },
  ];
  const pool = rankFreePool([
    { ref: 'prov/free-a', verifiedFreeRefs: ['prov/free-a'] },
    { ref: 'prov/free-b', verifiedFreeRefs: ['prov/free-b'] },
    { ref: 'prov/free-c', pricing: { prompt: '0', completion: '0' } },
    { ref: 'prov/paid-x', pricing: { prompt: '2', completion: '2' } },
    { ref: 'prov/cooldown-x', verifiedFreeRefs: ['prov/cooldown-x'], restUntilMs: now + 60000 },
    { ref: 'prov/quota-x', verifiedFreeRefs: ['prov/quota-x'], quotaExhausted: true },
    { ref: 'prov/free-d', verifiedFreeRefs: ['prov/free-d'] },
  ], { nowMs: now, entries, maxPerProvider: 2 });
  const refs = pool.ordered.map(o => o.ref);
  assert.equal(refs[0], 'prov/free-a', 'verified success history ranks first');
  assert.ok(!refs.includes('prov/paid-x') && !refs.includes('prov/cooldown-x') && !refs.includes('prov/quota-x'));
  assert.deepEqual(pool.excluded.map(e => e.code).sort(), ['COOLDOWN', 'UNKNOWN_BILLING', 'UNKNOWN_QUOTA_RISK']);
  assert.ok(refs.includes('prov/free-b') && refs.includes('prov/free-c'), 'unknown/failing history never zeroes a model out of the pool');
  const a = pool.ordered.find(o => o.ref === 'prov/free-a');
  assert.equal(a.runs, 4);
  assert.equal(a.ok, 4);
});

test('WS693B pool ranking: provider cap defers surplus refs from one provider', () => {
  const pool = rankFreePool([
    { ref: 'prov/one', verifiedFreeRefs: ['prov/one'] },
    { ref: 'prov/two', verifiedFreeRefs: ['prov/two'] },
    { ref: 'prov/three', verifiedFreeRefs: ['prov/three'] },
    { ref: 'other/four', verifiedFreeRefs: ['other/four'] },
  ], { nowMs: Date.now(), entries: [], maxPerProvider: 2 });
  const refs = pool.ordered.map(o => o.ref);
  assert.equal(refs.indexOf('other/four') < refs.indexOf('prov/three'), true, 'third same-provider ref deferred behind another provider');
  assert.equal(pool.ordered.length, 4);
});
