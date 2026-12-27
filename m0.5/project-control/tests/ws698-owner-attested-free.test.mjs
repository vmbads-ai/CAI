// WS698 (Owner FREE provider trust decision): freellmapi/auto is trusted
// as a completely FREE provider by Owner attestation. This suite verifies
// the attestation is honored only as recorded (OWNER_ATTESTED_FREE +
// approval_source OWNER + paid_fallback_allowed false), that meta-router
// shape alone never grants trust, that normal quota/context/capability
// checks stay in force, and that rollback is available. No inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';


import {
  verifiedFreeRefsFromRegistry, deriveRefDispatchPolicy, evaluateHostedAssignment,
  evaluateDispatchBoundary, rankFreePool, classifyDiscoveredRef, ownerAttestationStatus,
} from '../local-resource-policy.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();


const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REGISTRY = path.join(ROOT, 'reports/hosted-free-model-registry.json');
const LIVE_PLUGIN = path.join(PLUGIN_DIR_WS774, 'index.js');
const LIVE_SHA = 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a';
const readRegistry = () => JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
const autoEntryOf = (registry) => registry.models.find(m => m.ref === 'freellmapi/auto');

const snapEntry = (extra = {}) => ({
  provider: 'freellmapi', model_id: 'auto', model_version: '1.0.0', status: 'AVAILABLE',
  cost: 'FREE', context_limit: 64000, capabilities: [], ...extra,
});
const autoPin = { ref: 'freellmapi/auto', provider: 'freellmapi', model_id: 'auto', cost_source: 'OWNER_ATTESTED_FREE:WS698' };

test('WS698 registry: attestation recorded exactly as Owner decided', () => {
  const e = autoEntryOf(readRegistry());
  assert.equal(e.billing_status, 'OWNER_ATTESTED_FREE');
  assert.equal(e.approval_source, 'OWNER');
  assert.equal(e.paid_fallback_allowed, false);
  assert.equal(ownerAttestationStatus(e).attested, true);
});

test('WS698 attested meta-ref accepted: derived policy has no escalation risk and passes the hosted gate', () => {
  const e = autoEntryOf(readRegistry());
  const entry = snapEntry({ billing_status: e.billing_status, approval_source: e.approval_source, paid_fallback_allowed: e.paid_fallback_allowed });
  const drv = deriveRefDispatchPolicy({ ref: 'freellmapi/auto', entries: [entry], pins: [autoPin] });
  assert.equal(drv.ok, true);
  assert.equal(drv.kind, 'hosted');
  assert.equal(drv.policy.hosting.mayEscalateToPaid, false, 'attested FREE must not inherit the meta-router escalation heuristic');
  assert.equal(drv.policy.hosting.billingTier, 'FREE');

  const v = evaluateHostedAssignment({
    taskType: 'CODING', estimateTokens: 500, fileCount: 1,
    hosting: drv.policy.hosting, model: { servingContext: drv.policy.servingContext, hasCleanPassForTask: true },
  });
  assert.equal(v.ok, true, JSON.stringify(v));
});

test('WS698 unapproved meta-ref remains denied (router shape alone grants nothing)', () => {
  const drv = deriveRefDispatchPolicy({ ref: 'freellmapi/auto', entries: [snapEntry()], pins: [autoPin] });
  assert.equal(drv.policy.hosting.mayEscalateToPaid, true, 'no attestation => heuristic risk stays');
  const v = evaluateHostedAssignment({
    taskType: 'CODING', estimateTokens: 500, fileCount: 1,
    hosting: drv.policy.hosting, model: { servingContext: 8192, hasCleanPassForTask: true },
  });
  assert.equal(v.ok, false);
  assert.equal(v.code, 'UNKNOWN_QUOTA_RISK');

  // attested but revoked by a billing change => denied with a recorded reason
  const revoked = snapEntry({ billing_status: 'BILLING_CHANGE_DETECTED', approval_source: 'OWNER', paid_fallback_allowed: false });
  const st = ownerAttestationStatus(revoked);
  assert.equal(st.attested, false);
  assert.equal(st.revoked, true);
  assert.equal(st.code, 'BILLING_STATUS_BILLING_CHANGE_DETECTED');
  const drv2 = deriveRefDispatchPolicy({ ref: 'freellmapi/auto', entries: [revoked], pins: [autoPin] });
  const v2 = evaluateHostedAssignment({ taskType: 'CODING', estimateTokens: 500, hosting: drv2.policy.hosting, model: { servingContext: 8192, hasCleanPassForTask: true } });
  assert.equal(v2.ok, false);
  assert.equal(v2.code, 'UNKNOWN_QUOTA_RISK', 'revocation must deny, not fall through to FREE');
});

test('WS698 register-side pool: attested ref derived in, revocable entries derived out', () => {
  const registry = readRegistry();
  const refs = verifiedFreeRefsFromRegistry(registry);
  assert.ok(refs.includes('freellmapi/auto'));
  assert.equal(refs.includes('cohere/command-r-08-2024'), false, 'production-billed stays excluded');
  // revoking the attestation at the registry drops it again (rollback path)
  const revokedRegistry = { ...registry, models: registry.models.map(m => m.ref === 'freellmapi/auto'
    ? { ...m, billing_status: 'UNEXPECTED_CHARGES_REPORTED' } : m) };
  assert.equal(verifiedFreeRefsFromRegistry(revokedRegistry).includes('freellmapi/auto'), false);
  // a registry whose attestation fields are incomplete also grants nothing
  const partial = { models: [{ ...autoEntryOf(registry), approval_source: 'SOMEONE_ELSE' }] };
  assert.equal(verifiedFreeRefsFromRegistry(partial).includes('freellmapi/auto'), false);
});

test('WS698 quota/context guards stay effective for the attested ref', () => {
  const drv = deriveRefDispatchPolicy({ ref: 'freellmapi/auto', entries: [snapEntry({ billing_status: 'OWNER_ATTESTED_FREE', approval_source: 'OWNER', paid_fallback_allowed: false })], pins: [autoPin] });
  // quota exhaustion denies even though billing is attested FREE
  const quota = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 500, model: 'freellmapi/auto',
    hosting: { ...drv.policy.hosting, quotaExhausted: true }, servingContext: 64000, hasCleanPassForTask: true });
  assert.equal(quota.ok, false);
  assert.equal(quota.code, 'UNKNOWN_QUOTA_RISK');
  // request larger than the usable budget of the attested window denies on context
  const tooBig = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 200000, model: 'freellmapi/auto',
    hosting: drv.policy.hosting, servingContext: 64000, hasCleanPassForTask: true });
  assert.equal(tooBig.ok, false);
  assert.ok(['CONTEXT_MISMATCH', 'REQUEST_ABOVE_USABLE', 'CONTEXT_EXCEEDED', 'ESTIMATE_REQUIRED', 'UNKNOWN_CAPABILITY_REQUIRES_SMALL_TASK'].includes(tooBig.code), JSON.stringify(tooBig));
  // pool ranking never invents a paid substitute when nothing usable remains
  const pool = rankFreePool([{ ref: 'prov/paid-x', pricing: { prompt: '2', completion: '2' } }], { nowMs: Date.now(), entries: [] });
  assert.deepEqual(pool.ordered, []);
  // attested ref not in an explicitly supplied verified list still needs listing/pricing
  assert.equal(classifyDiscoveredRef('freellmapi/auto', {}).ok, false);
  assert.equal(classifyDiscoveredRef('freellmapi/auto', { verifiedFreeRefs: verifiedFreeRefsFromRegistry(readRegistry()) }).ok, true);
});

test('WS698 rollback available: reverting the attestation bytes removes acceptance; live plugin untouched', (t) => {
  const backup = '/tmp/opencode/ws690-backup/hosted-free-model-registry.json';
  if (fs.existsSync(backup)) {
    // cross-check against the captured pre-decision bytes when present
    const pre = JSON.parse(fs.readFileSync(backup, 'utf8'));
    const preRefs = verifiedFreeRefsFromRegistry(pre);
    assert.equal(preRefs.includes('freellmapi/auto'), false, 'pre-decision baseline excluded the meta-router');
    assert.ok(preRefs.length >= 12 && preRefs.length <= 18);
  }
  // attestation removal is a plain registry byte revert (no code revert needed)
  const restored = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
  const noAttest = { ...restored, models: restored.models.map(m => m.ref === 'freellmapi/auto'
    ? (({ billing_status, approval_source, paid_fallback_allowed, attestation_note, ...keep }) => keep)(m) : m) };
  assert.equal(verifiedFreeRefsFromRegistry(noAttest).includes('freellmapi/auto'), false);
  // governance: live plugin config untouched (developer-local; absent in clean clone/CI)
  if (!fs.existsSync(LIVE_PLUGIN)) { t.skip('live plugin not present in clean clone/CI'); return; }
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(LIVE_PLUGIN)).digest('hex'), LIVE_SHA);
});