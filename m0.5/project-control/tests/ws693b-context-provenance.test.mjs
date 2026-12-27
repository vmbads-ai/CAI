// WS693B (execution-mode addendum): measured-token provenance (caller
// declarations without dispatch-site provenance are ignored, not
// trusted), registry-derived verified-FREE list (no hardcoding), and the
// persisted real hosted-FREE cycle evidence. No inference is run here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateLocalLastResort, verifiedFreeRefsFromRegistry } from '../local-resource-policy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MEM = 13000;
const base = { taskType: 'READ', estimateTokens: 100, modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM };

test('WS693B provenance: untrusted measured value is ignored, dispatch-site measurement wins', () => {
  const ignored = evaluateLocalLastResort({ ...base, measuredContentTokens: 10000 });
  assert.equal(ignored.ok, true, 'untrusted huge measurement must be ignored, estimate path applies');
  assert.equal(ignored.accounting.measured_ignored_untrusted, true);
  assert.equal(ignored.accounting.measured_content_estimate, null);

  const trusted = evaluateLocalLastResort({ ...base, measuredContentTokens: 10000, measuredProvenance: 'dispatch-site' });
  assert.equal(trusted.ok, false);
  assert.equal(trusted.code, 'LOCAL_TASK_TOO_LARGE');
  assert.equal(trusted.accounting.measured_content_estimate, 10000);

  const garbageTrusted = evaluateLocalLastResort({ ...base, measuredContentTokens: 'many', measuredProvenance: 'dispatch-site' });
  assert.equal(garbageTrusted.ok, false);
  assert.equal(garbageTrusted.code, 'LOCAL_CONTEXT_UNMEASURED');

  const garbageUntrusted = evaluateLocalLastResort({ ...base, measuredContentTokens: 'many', measuredProvenance: 'caller-claimed' });
  assert.equal(garbageUntrusted.ok, true, 'untrusted garbage is ignored, not fatal');
  assert.equal(garbageUntrusted.accounting.measured_ignored_untrusted, true);
});

test('WS693B verifiedFreeRefsFromRegistry derives the list dynamically from evidence status', () => {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
  const refs = verifiedFreeRefsFromRegistry(registry);
  assert.ok(refs.includes('openrouter/meta/muse-ember-1.1:free'));
  assert.ok(refs.length >= 10, `expected a real pool, got ${refs.length}`);
  assert.equal(refs.some(r => r.startsWith('llama-local/')), false, 'local entries are not hosted FREE');
  const synthetic = verifiedFreeRefsFromRegistry({ models: [
    { ref: 'a/free-one', cost_status: 'FREE_TIER_VERIFIED' },
    { ref: 'a/local-one', cost_status: 'FREE_VERIFIED_LOCAL' },
    { ref: 'a/unknown', cost_status: 'UNKNOWN' },
    { ref: 'a/paid', cost_status: 'PAID' },
    { cost_status: 'FREE_TIER_VERIFIED' },
  ] });
  assert.deepEqual(synthetic, ['a/free-one']);
  assert.deepEqual(verifiedFreeRefsFromRegistry(null), []);
  assert.deepEqual(verifiedFreeRefsFromRegistry({}), []);
});

test('WS693B real-cycle evidence: DONE_VERIFIED via verified hosted FREE, all stages ok', () => {
  const ev = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/ws693b-real-cycle-evidence.json'), 'utf8'));
  assert.equal(ev.reportStatus, 'DONE_VERIFIED');
  assert.equal(ev.reportOk, true);
  assert.equal(ev.ref, 'openrouter/meta/muse-ember-1.1:free');
  assert.ok(ev.wallMs > 0);
  assert.ok(ev.stages.every(s => s.ok), 'every cycle stage must have passed');
  assert.deepEqual(ev.stages.map(s => s.stage), ['research+analyze', 'plan', 'decision-consultation', 'decompose', 'select-model', 'code', 'test+verify']);
  assert.ok(ev.poolUsable >= 10);
});
