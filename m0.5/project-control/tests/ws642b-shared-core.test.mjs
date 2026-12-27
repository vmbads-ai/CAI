// WS642B (CAI-WORK-642B-SHARED-MODEL-CORE): B0 identity/pin adapters,
// B1 bounded candidate refs, B2 runtime-profile evidence, and the
// canonical<->vendored single-source sync with the live plugin copy.
// The plugin feature flag must stay OFF by default; this suite never
// enables routing in the live plugin and never contacts a provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';


import {
  parseOpenCodeRef, refFromIdentity, validateRefRoundTrip, validatePins,
  resolvePinnedRef, fingerprintSharedEntry, entryKeyOf,
  taskTypeToRoute, taskTypesForRoute, TYPE_REQUIREMENTS, KNOWN_TASK_TYPES,
  assessRuntimeProfile, runtimeEvidenceClaim, buildCandidateRefs, buildSharedSnapshot,
} from '../shared-model-core.mjs';
import { classifyTask } from '../task-intelligence-router.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();


const HERE = path.dirname(fileURLToPath(import.meta.url));
const CANONICAL = path.join(HERE, '../shared-model-core.mjs');
const PLUGIN_DIR = PLUGIN_DIR_WS774;
const VENDORED = path.join(PLUGIN_DIR, 'shared-model-core.mjs');
const PLUGIN_INDEX = path.join(PLUGIN_DIR, 'index.js');
const PLUGIN_CHAIN = path.join(PLUGIN_DIR, 'fallback-chain.json');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const cap = (name, verified) => ({ name, verified });
function fixture() {
  const coder = {
    provider: 'opencode', model_id: 'demo-coder-free', model_version: '1.0.0',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read', true), cap('write', true), cap('test', true)],
  };
  const tester = {
    provider: 'opencode', model_id: 'demo-tester-free', model_version: '1.1.0',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 32000,
    capabilities: [cap('read', true), cap('test', true)],
  };
  const paid = {
    provider: 'opencode', model_id: 'demo-paid', model_version: '3.0.0',
    status: 'AVAILABLE', cost: 'PAID', context_limit: 1000000,
    capabilities: [cap('read', true), cap('write', true), cap('test', true)],
  };
  const unpinned = {
    provider: 'opencode', model_id: 'demo-unpinned', model_version: '0.1.0',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read', true), cap('write', true), cap('test', true)],
  };
  const pin = (e, ref) => ({
    ref: ref || `${e.provider}/${e.model_id}`, provider: e.provider,
    model_id: e.model_id, model_version: e.model_version, fingerprint: fingerprintSharedEntry(e),
  });
  return { coder, tester, paid, unpinned, pins: [pin(coder), pin(tester), pin(paid)], entries: [coder, tester, paid, unpinned] };
}

test('WS642B B0 ref parsing round-trips multi-slash model IDs and rejects malformed refs', () => {
  for (const ref of [
    'freeaiapikey/anthropic/claude-opus-5',
    'opencode/muse-ember-1.1-free',
    'a/b/c/d/e',
    'prov/model@x'.replace('@', '-'), // '@' is never valid inside a ref
  ]) {
    const rt = validateRefRoundTrip(ref);
    assert.equal(rt.ok, true, ref);
    assert.equal(rt.ref, ref);
  }
  const multi = parseOpenCodeRef('freeaiapikey/anthropic/claude-opus-5');
  assert.equal(multi.provider, 'freeaiapikey');
  assert.equal(multi.model_id_raw, 'anthropic/claude-opus-5');
  for (const bad of ['', '/only-model', 'only-provider/', 'no-slash', 'a b/model', 'prov/model@1.0', 42, null]) {
    assert.equal(parseOpenCodeRef(bad).ok, false, String(bad));
  }
  assert.equal(refFromIdentity({ provider: 'a/b', model_id_raw: 'm' }).ok, false);
  assert.equal(refFromIdentity({ provider: 'a', model_id_raw: '/m' }).ok, false);
});

test('WS642B B0 version pinning is exact: unpinned, mismatch and ambiguous refs fail closed', () => {
  const fx = fixture();
  const ok = resolvePinnedRef('opencode/demo-coder-free', fx.pins, fx.entries);
  assert.equal(ok.ok, true);
  assert.equal(ok.key, 'opencode/demo-coder-free@1.0.0');
  // No pin => no inferred version, even though a matching-ish entry exists.
  assert.equal(resolvePinnedRef('opencode/demo-unpinned', fx.pins, fx.entries).reason, 'REF_UNPINNED');
  // Pin pointing at a version not in the registry.
  const wrongVersionPins = [{ ...fx.pins[0], model_version: '9.9.9' }];
  assert.equal(resolvePinnedRef('opencode/demo-coder-free', wrongVersionPins, fx.entries).reason, 'MODEL_NOT_IN_REGISTRY');
  // Fingerprint tamper (e.g. cost flipped after pinning) is detected.
  const tampered = fx.entries.map((e) => (e.model_id === 'demo-coder-free' ? { ...e, cost: 'PAID' } : e));
  assert.equal(resolvePinnedRef('opencode/demo-coder-free', fx.pins, tampered).reason, 'FINGERPRINT_MISMATCH');
  // Duplicate pins for one ref are ambiguous.
  const dup = validatePins([fx.pins[0], fx.pins[0]]);
  assert.equal(dup.ok, false);
  assert.ok(dup.errors.some((e) => e.code === 'DUPLICATE_REF_PIN'));
});

test('WS642B B0 task-type map covers all eight WS641 types and stays in parity for representatives', () => {
  assert.deepEqual([...KNOWN_TASK_TYPES].sort(), [
    'CODE_REVIEW', 'CODING', 'DEBUGGING', 'DOCUMENTATION', 'PLANNING', 'REPOSITORY_ANALYSIS', 'RESEARCH', 'TESTING',
  ]);
  for (const t of KNOWN_TASK_TYPES) {
    const m = taskTypeToRoute(t);
    assert.equal(m.ok, true);
    assert.ok(['heavy', 'light'].includes(m.route));
    assert.ok(taskTypesForRoute(m.route).task_types.includes(t));
  }
  assert.equal(taskTypeToRoute('CODING').route, 'heavy');
  assert.equal(taskTypeToRoute('TESTING').route, 'light');
  assert.equal(taskTypeToRoute('NOPE').ok, false);
  // Parity: shared-core representative caps == WS641 classifier-derived caps.
  const coding = classifyTask({ title: 'Implement a new feature for export' });
  assert.deepEqual(TYPE_REQUIREMENTS.CODING, coding.classification.required_capabilities);
  const testing = classifyTask({ title: 'Write unit test cases for the parser' });
  assert.deepEqual(TYPE_REQUIREMENTS.TESTING, testing.classification.required_capabilities);
});

test('WS642B B1 candidate refs: pinned FREE right-sized only, PAID/unpinned/context rejected with reasons', () => {
  const fx = fixture();
  const coding = buildCandidateRefs({ entries: fx.entries, pins: fx.pins, taskType: 'CODING', contextRequired: 64000 });
  assert.equal(coding.ok, true, JSON.stringify(coding));
  assert.deepEqual(coding.refs, ['opencode/demo-coder-free']);
  const byReason = Object.fromEntries(coding.rejected.map((r) => [r.key, r.reason]));
  assert.equal(byReason['opencode/demo-paid@3.0.0'], 'COST_NOT_FREE:PAID');
  assert.equal(byReason['opencode/demo-unpinned@0.1.0'], 'REF_UNPINNED');
  assert.equal(byReason['opencode/demo-tester-free@1.1.0'], 'CONTEXT_LIMIT_INSUFFICIENT');
  const testing = buildCandidateRefs({ entries: fx.entries, pins: fx.pins, taskType: 'TESTING', contextRequired: 16000 });
  assert.deepEqual(testing.refs, ['opencode/demo-tester-free', 'opencode/demo-coder-free']);
  assert.equal(testing.authorization.decision, 'NOT_GRANTED');
  const none = buildCandidateRefs({ entries: fx.entries, pins: fx.pins, taskType: 'CODING', contextRequired: 10_000_000 });
  assert.equal(none.ok, false);
  assert.equal(none.reason, 'NO_ELIGIBLE_MODEL');
});

test('WS642B B2 runtime profiles: unlearned neutral, learned-unhealthy excluded, verified claim issued', () => {
  const fx = fixture();
  const unhealthy = { learned: { ok: 1 }, success: 4, failure: 6, healthScore: 0.4 };
  const healthy = { learned: { ok: 1 }, success: 20, failure: 1, healthScore: 0.95 };
  assert.equal(assessRuntimeProfile(undefined).verdict, 'ABSENT');
  assert.equal(assessRuntimeProfile({ learned: {}, success: 0, failure: 0 }).verdict, 'UNLEARNED');
  const bad = assessRuntimeProfile(unhealthy);
  assert.equal(bad.verdict, 'REJECTED');
  assert.ok(bad.reasons.includes('PROFILE_FAILURE_RATE_HIGH'));
  const good = assessRuntimeProfile(healthy);
  assert.equal(good.verdict, 'VERIFIED_RUNTIME');
  const claim = runtimeEvidenceClaim('opencode/demo-coder-free', healthy);
  assert.equal(claim.source, 'model-fallback-runtime-profile');
  assert.equal(claim.success, 20);

  const withBad = buildCandidateRefs({
    entries: fx.entries, pins: fx.pins, taskType: 'CODING', contextRequired: 64000,
    runtimeProfiles: { 'opencode/demo-coder-free': unhealthy },
  });
  assert.equal(withBad.ok, false, 'learned-unhealthy profile must exclude the only candidate');
  assert.ok(withBad.rejected.some((r) => r.reason === 'RUNTIME_PROFILE_REJECTED'));
  const withGood = buildCandidateRefs({
    entries: fx.entries, pins: fx.pins, taskType: 'CODING', contextRequired: 64000,
    runtimeProfiles: { 'opencode/demo-coder-free': healthy },
  });
  assert.deepEqual(withGood.refs, ['opencode/demo-coder-free']);
  assert.equal(withGood.candidates[0].evidence.source, 'model-fallback-runtime-profile');
});

test('WS642B snapshot builds per-route refs; vendored copy syncs with canonical and live flag stays OFF', (t) => {
  const fx = fixture();
  const snap = buildSharedSnapshot({ entries: fx.entries, pins: fx.pins });
  assert.equal(snap.schema, 'cai-shared-snapshot-v1');
  assert.deepEqual(snap.routes.heavy.refs, ['opencode/demo-coder-free']);
  assert.ok(Array.isArray(snap.routes.light.refs));

  if (!fs.existsSync(VENDORED)) {
    t.skip('vendored plugin copy not present on this machine (clean clone)');
    return;
  }
  assert.equal(shaFile(VENDORED), shaFile(CANONICAL), 'vendored shared-model-core.mjs must be byte-identical to canonical');
  const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
  assert.notEqual(chain.sharedCore?.enabled, true, 'live plugin sharedCore flag must remain OFF');
  const index = fs.readFileSync(PLUGIN_INDEX, 'utf8');
  assert.match(index, /sharedCore/);
  assert.match(index, /=== true/, 'plugin must opt-in explicitly (=== true), never default-on');
  // Vendored core is syntactically valid standalone.
  const check = spawnSync(process.execPath, ['--check', VENDORED], { encoding: 'utf8', timeout: 60000 });
  assert.equal(check.status, 0, check.stderr || check.stdout);
});
