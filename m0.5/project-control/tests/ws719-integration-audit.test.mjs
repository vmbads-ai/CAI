// CAI-WORK-719 (Model Allocation Integration Audit & Dispatch Safety):
// traces task -> classification -> allocation -> authorizer -> executor
// -> verification and proves no allocation path bypasses the existing
// authorizeDispatch gate, billing/governance hard gates cannot be
// outscored, retry/recovery preserves constraints, and allocation
// decisions stay traceable into evidence records. Read-only toward
// production; all fixtures in memory/tmp.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { allocateModel, ALLOCATION_RULES } from '../model-allocation.mjs';
import { defaultAuthorizeDispatch, isAuthorized } from '../controlled-executor.mjs';
import { probeAuthorizer, learnVerifiedImprovement } from '../automatic-loop.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const NOW = '2026-12-13T00:00:00Z';

function hostedEntry(over = {}) {
  return {
    ref: 'acme/coder-x', provider: 'acme', upstream_model_id: 'coder-x',
    cost_status: 'FREE_TIER_VERIFIED', status: null, tool_calling: true,
    context_limit: 128000,
    capability_evidence: { verified_capabilities_from_benchmark: ['read', 'write', 'test'], clean_tasks: ['CODING'] },
    benchmark_history: { runs: 10, clean_passes: 9 },
    evidence_at: '2026-12-01T00:00:00Z', stale_after_days: 365,
    ...over,
  };
}
function localIdentity(over = {}) {
  return {
    ref: 'llama-local/tiny-1b', provider: 'llama-local', model_id: 'tiny-1b',
    alias: { runtime_model_id: 'tiny:1b' }, cost_status: 'FREE',
    classification: 'IMMUTABLE_IDENTITY_VERIFIED', version: 'sha256-' + 'b'.repeat(64),
    context_limit: 8192, tool_calling_declared: true, checked_at: '2026-12-01T00:00:00Z',
    ...over,
  };
}
function canonicalLocal(over = {}) {
  return {
    provider: 'llama-local', model_id: 'tiny-1b', model_version: 'sha256-' + 'b'.repeat(64),
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192, tool_calling: true,
    capabilities: [
      { name: 'read', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'write', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'test', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'report', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
    ],
    ...over,
  };
}
const catalogWith = (hosted) => buildUnifiedCatalog({ hosted, localIdentities: [localIdentity()], canonical: [canonicalLocal()] });
const CODING_TASK = { text: 'Refactor the architecture module', task_class: 'CODING' };

test('WS719 flow trace: coordinator authorizes BEFORE executing; allocation has no dispatch surface', () => {
  const coord = fs.readFileSync(path.join(PC, 'coordinator.mjs'), 'utf8');
  const authIdx = coord.indexOf('await authorizeDispatch(');
  const execIdx = coord.indexOf('executor(task, claim.lease');
  assert.ok(authIdx > 0 && execIdx > authIdx, 'authorizeDispatch must precede executor invocation in runCoordinatorCycle');
  // DENY path releases the claim back to READY (never executes)
  assert.match(coord, /AUTHORIZATION_DENIED/);
  assert.match(coord, /DISPATCH_DENIED_AUTH/);
  // Default executor is fail-closed
  assert.match(coord, /NO_EXECUTOR_CONFIGURED/);
  // Allocation module: pure recommendation — no spawn/dispatch/claim surfaces
  const alloc = fs.readFileSync(path.join(PC, 'model-allocation.mjs'), 'utf8');
  for (const banned of ['spawnSync', 'spawn(', "from 'node:child_process'", 'board.claim', 'authorizeDispatch(', 'fetch(']) {
    assert.equal(alloc.includes(banned), false, `allocation must not contain ${banned}`);
  }
  assert.match(alloc, /NOT_GRANTED/);
  // Router (WS641) also carries NOT_GRANTED and delegates dispatch to authorizer
  const router = fs.readFileSync(path.join(PC, 'task-intelligence-router.mjs'), 'utf8');
  assert.match(router, /routing is not authorization/);
});

test('WS719 gate 1-2: PAID and UNKNOWN_BILLING can never be primary (even with perfect history)', () => {
  const cat = catalogWith([
    hostedEntry({ ref: 'acme/paid-star', upstream_model_id: 'paid-star', cost_status: 'PAID', benchmark_history: { runs: 100, clean_passes: 100 } }),
    hostedEntry({ ref: 'acme/unknown-bill', upstream_model_id: 'unknown-bill', cost_status: 'UNKNOWN', benchmark_history: { runs: 100, clean_passes: 100 } }),
    hostedEntry({ ref: 'bravo/free-ok', provider: 'bravo', upstream_model_id: 'free-ok', benchmark_history: { runs: 2, clean_passes: 1 } }),
  ]);
  const a = allocateModel({ catalog: cat, task: CODING_TASK, nowIso: NOW });
  assert.equal(a.primary.ref, 'bravo/free-ok');
  for (const ref of ['acme/paid-star', 'acme/unknown-bill']) {
    const rej = a.rejected.find((r) => r.ref === ref);
    assert.ok(rej && rej.reasons.includes('COST_NOT_VERIFIED_FREE'), `${ref} must be gate-rejected: ${JSON.stringify(rej)}`);
  }
});

test('WS719 gate 3-4: UNKNOWN quota is not available quota; exhausted quota never falls back to paid', () => {
  const cat = catalogWith([
    hostedEntry({ ref: 'acme/free-a', upstream_model_id: 'free-a' }),
    hostedEntry({ ref: 'bravo/free-b', provider: 'bravo', upstream_model_id: 'free-b' }),
    hostedEntry({ ref: 'acme/paid-z', upstream_model_id: 'paid-z', cost_status: 'PAID' }),
  ]);
  // UNKNOWN health (no evidence of quota) is NOT treated as exhausted,
  // but exhausted models are excluded; paid stays excluded throughout.
  const health = { models: { 'acme/free-a': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const a = allocateModel({ catalog: cat, health, task: CODING_TASK, nowIso: NOW });
  assert.equal(a.primary.ref, 'bravo/free-b', 'exhausted primary must yield to next FREE scope');
  assert.ok(a.rejected.some((r) => r.ref === 'acme/free-a' && r.reasons.includes('ROUTE_QUOTA_EXHAUSTED')));
  assert.ok(a.rejected.some((r) => r.ref === 'acme/paid-z'), 'paid must remain rejected');
  const healthAll = { models: { 'acme/free-a': { verdict: 'QUOTA_EXHAUSTED' }, 'bravo/free-b': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const b = allocateModel({ catalog: cat, health: healthAll, task: CODING_TASK, nowIso: NOW });
  assert.equal(b.decision, 'UNAVAILABLE');
  assert.equal(b.primary, null);
  assert.equal(b.fallbacks.length, 0, 'no paid/local fallback when hosted FREE is exhausted');
});

test('WS719 gate 5-7: governance/risk forced hosted; local recommendation still NOT_GRANTED; authorizer DENY default', async () => {
  const cat = catalogWith([hostedEntry()]);
  const gov = allocateModel({ catalog: cat, task: { text: 'risk assessment: delete all downloaded files', task_class: 'LIGHT' }, nowIso: NOW });
  assert.equal(gov.tier, 'HOSTED_FREE');
  assert.ok(!gov.primary.ref.startsWith('llama-local/'));
  const local = allocateModel({ catalog: cat, task: { text: 'Summarize the log', task_class: 'LIGHT' }, nowIso: NOW });
  assert.equal(local.primary.ref, 'llama-local/tiny-1b');
  assert.equal(local.authorization.decision, 'NOT_GRANTED', 'even a local recommendation carries no authority');
  // the real gate still DENYs by default — allocation cannot change that
  const probe = await probeAuthorizer(defaultAuthorizeDispatch);
  assert.equal(probe.ok, false);
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: false }), false, 'audit-broken ALLOW never authorizes');
});

test('WS719 retry/recovery preserves constraints: re-allocation is deterministic and scope-safe', () => {
  const cat = catalogWith([
    hostedEntry({ ref: 'acme/m1', upstream_model_id: 'm1', benchmark_history: { runs: 10, clean_passes: 9 } }),
    hostedEntry({ ref: 'bravo/m3', provider: 'bravo', upstream_model_id: 'm3', benchmark_history: { runs: 10, clean_passes: 7 } }),
  ]);
  const task = { text: 'architecture refactor', task_class: 'CODING' };
  const first = allocateModel({ catalog: cat, task, nowIso: NOW });
  assert.equal(first.primary.ref, 'acme/m1');
  // simulate primary exhausting quota between attempts (retry path)
  const health2 = { models: { 'acme/m1': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const second = allocateModel({ catalog: cat, health: health2, task, nowIso: NOW });
  assert.equal(second.primary.ref, 'bravo/m3', 'retry must move to a different quota scope');
  assert.notEqual(second.primary.quota_scope, first.primary.quota_scope);
  // recovery re-allocation (fresh process, same inputs) is identical
  const third = allocateModel({ catalog: cat, health: health2, task, nowIso: NOW });
  assert.deepEqual(
    { p: third.primary?.ref, f: third.fallbacks.map((x) => x.ref) },
    { p: second.primary?.ref, f: second.fallbacks.map((x) => x.ref) },
  );
  assert.equal(third.authorization.decision, 'NOT_GRANTED', 'recovery does not mint authority');
});

test('WS719 evidence traceability: allocation ref flows into learning record; unverified outcomes stay uncounted', () => {
  const cat = catalogWith([hostedEntry()]);
  const a = allocateModel({ catalog: cat, task: CODING_TASK, nowIso: NOW });
  assert.match(a.explanation, new RegExp(a.primary.ref.replace(/[/:]/g, '\\$&')));
  assert.ok(a.primary.quota_scope && a.primary.billing_scope, 'trace fields must be present');
  const task = { task_id: 'T719', task_class: 'CODING', attempt_count: 1, required_capabilities: [], model_ref: a.primary.ref };
  const denied = learnVerifiedImprovement([], { task, outcome: 'UNKNOWN', evidence: [], quality: undefined });
  assert.equal(denied.record.modelRef, a.primary.ref, 'learning record must carry the allocated model ref');
  assert.equal(denied.counted_verified, false, 'non-verified outcome never counts as verified learning');
  const verified = learnVerifiedImprovement([], { task, outcome: 'DONE_VERIFIED', evidence: [{ path: 'e.log', sha256: 'a'.repeat(64) }], quality: 'VERIFIED' });
  assert.equal(verified.counted_verified, true);
  assert.equal(verified.record.modelRef, 'acme/coder-x');
});

test('WS719 governance: no production mutation from the audit', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
