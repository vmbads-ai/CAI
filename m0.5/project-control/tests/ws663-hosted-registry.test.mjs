// WS663 (CAI-WORK-663-HOSTED-FREE-DISCOVERY): integrity of the hosted
// FREE registry/candidates artifacts under the Owner's FREE Tier
// acceptance policy -- every admitted model carries dated cost
// evidence, no PAID/UNKNOWN model is admitted, local remains last
// resort, and the WS663 quota-blocked screening is recorded honestly.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REGISTRY = path.join(ROOT, 'reports/hosted-free-model-registry.json');
const CANDIDATES = path.join(ROOT, 'reports/hosted-free-model-candidates.json');
const PLUGIN_CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');

test('WS663 registry: every model FREE_TIER_VERIFIED/FREE_VERIFIED_LOCAL with dated source; locals last', () => {
  const reg = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
  assert.equal(reg.schema, 'cai-hosted-free-model-registry-v1');
  assert.ok(reg.models.length >= 15);
  for (const m of reg.models) {
    assert.ok(['FREE_TIER_VERIFIED', 'FREE_VERIFIED_LOCAL'].includes(m.cost_status), `${m.ref} bad cost status ${m.cost_status}`);
    assert.ok(m.cost_evidence?.source, `${m.ref} missing cost evidence source`);
    assert.ok(m.cost_evidence?.accessed, `${m.ref} missing evidence date`);
    assert.ok(m.ref && m.upstream_model_id, `${m.ref} missing identity`);
  }
  // Priority order ends with locals (last resort).
  const last = reg.priority_order[reg.priority_order.length - 1];
  assert.match(last, /LAST RESORT/);
  const localIdx = reg.models.map((m, i) => [m, i]).filter(([m]) => m.cost_status === 'FREE_VERIFIED_LOCAL').map(([, i]) => i);
  assert.ok(localIdx.length === 8);
  assert.ok(Math.min(...localIdx) > 0);
  // No PAID/UNKNOWN admission anywhere in the registry.
  assert.ok(!reg.models.some((m) => ['PAID', 'UNKNOWN'].includes(m.cost_status)));
});

test('WS663 candidates: exclusions carry reasons; quota-blocked screening recorded; live flag OFF', () => {
  const cand = JSON.parse(fs.readFileSync(CANDIDATES, 'utf8'));
  assert.equal(cand.schema, 'cai-hosted-free-model-candidates-v1');
  assert.ok(cand.excluded.length >= 5);
  for (const e of cand.excluded) assert.ok(e.reason && e.reason.length > 10, e.ref);
  const screening = cand.benchmark_status.ws663_screening;
  assert.equal(screening.runs, 40);
  assert.equal(screening.pass_clean, 0);
  assert.match(screening.failure_mode, /free-models-per-day/);
  assert.equal(screening.freellmapi_probe.pass_clean, 0);
  if (fs.existsSync(PLUGIN_CHAIN)) {
    const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
    assert.notEqual(chain.sharedCore?.enabled, true);
  }
});
