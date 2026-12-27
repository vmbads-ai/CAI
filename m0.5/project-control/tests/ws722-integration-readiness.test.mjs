// CAI-WORK-722 (Allocation Integration Readiness Audit): traces the real
// pipeline task -> classification -> WS718 allocation -> WS721 reliability
// -> authorizeDispatch -> executor from source, checks the
// reliableAllocate contract (schema, determinism, validation, gates), and
// proves with a sandbox pipeline fixture that the authorizer remains the
// ONLY granting gate: DENY / no-authorizer / UNAVAILABLE / stale
// allocations never reach the executor; retry mints no authority.
// Read-only toward production; no dispatch, no inference, no RECORD.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { allocateModel } from '../model-allocation.mjs';
import { WORKER_PROFILES } from '../allocation-evaluation.mjs';
import { reliableAllocate } from '../allocation-reliability.mjs';
import { defaultAuthorizeDispatch, isAuthorized } from '../controlled-executor.mjs';
import { probeAuthorizer } from '../automatic-loop.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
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
function localIdentity() {
  return {
    ref: 'llama-local/tiny-1b', provider: 'llama-local', model_id: 'tiny-1b',
    alias: { runtime_model_id: 'tiny:1b' }, cost_status: 'FREE',
    classification: 'IMMUTABLE_IDENTITY_VERIFIED', version: 'sha256-' + 'b'.repeat(64),
    context_limit: 8192, tool_calling_declared: true, checked_at: '2026-12-01T00:00:00Z',
  };
}
function canonicalLocal() {
  return {
    provider: 'llama-local', model_id: 'tiny-1b', model_version: 'sha256-' + 'b'.repeat(64),
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192, tool_calling: true,
    capabilities: [
      { name: 'read', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'write', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'test', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'report', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
    ],
  };
}

// Sandbox pipeline fixture following the §A order:
// classification+WS718+WS721 (inside reliableAllocate) -> authorizer ->
// stale re-check -> executor seam. The executor here is a recording stub
// standing in for coordinator's executor(task, lease, {...}) — no real
// dispatch exists in this workstream.
async function runPipeline({ catalog, task, workerId, planHealth = null, dispatchHealth = null, authorizer = null }) {
  const planned = reliableAllocate({ catalog, health: planHealth, task, workerId, nowIso: NOW });
  const calls = [];
  const executor = async (ref) => { calls.push(ref); return { ok: true }; };
  if (!authorizer) return { planned, calls, stage: 'NO_AUTHORIZER', executed: false };
  const auth = await authorizer({ task });
  if (!isAuthorized(auth)) return { planned, calls, stage: 'AUTHORIZATION_DENIED', executed: false };
  if (planned.decision !== 'ALLOCATED' || !planned.primary) return { planned, calls, stage: 'UNAVAILABLE', executed: false };
  const fresh = reliableAllocate({ catalog, health: dispatchHealth ?? planHealth, task, workerId, nowIso: NOW });
  if (fresh.primary?.ref !== planned.primary.ref) return { planned, fresh, calls, stage: 'STALE_REPLAN', executed: false };
  await executor(planned.primary.ref);
  return { planned, fresh, calls, stage: 'EXECUTED', executed: true };
}
const allowStub = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });
const denyStub = async () => ({ decision: 'DENY', reason: 'WS722_FIXTURE_DENY' });
const codingProfile = WORKER_PROFILES.find((p) => p.id === 'coding-patch');
const debuggingProfile = WORKER_PROFILES.find((p) => p.id === 'debugging');

test('WS722 dispatch trace from real source: authorizer is the only granting gate', async () => {
  const coord = fs.readFileSync(path.join(PC, 'coordinator.mjs'), 'utf8');
  const authIdx = coord.indexOf('await authorizeDispatch(');
  const checkIdx = coord.indexOf('if (!isAuthorized(authResult))');
  const execIdx = coord.indexOf('executor(task, claim.lease');
  assert.ok(authIdx > 0 && checkIdx > authIdx && execIdx > checkIdx, 'authorize -> isAuthorized check -> executor order must hold');
  assert.match(coord, /DISPATCH_DENIED_AUTH/);
  assert.match(coord, /NO_EXECUTOR_CONFIGURED/);
  // The real default authorizer still DENYs (broker NOT wired).
  const probe = await probeAuthorizer(defaultAuthorizeDispatch);
  assert.equal(probe.ok, false);
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: false }), false);
  // reliableAllocate has no way to reach an executor or mint authority.
  const rel = fs.readFileSync(path.join(PC, 'allocation-reliability.mjs'), 'utf8');
  for (const banned of ['spawnSync', 'spawn(', "from 'node:child_process'", 'board.claim', 'authorizeDispatch(', 'fetch(', 'writeFileSync']) {
    assert.equal(rel.includes(banned), false, `reliability module must not contain ${banned}`);
  }
  assert.match(rel, /NOT_GRANTED/);
});

test('WS722 reliableAllocate contract: schema fields, determinism, NOT_GRANTED always', () => {
  const cat = realCatalog();
  const a = reliableAllocate({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, nowIso: NOW });
  for (const key of ['schema', 'decision', 'tier', 'primary', 'fallbacks', 'rejected', 'explanation', 'authorization', 'reliability_tiebreak', 'reliability_band', 'reliability_assessment']) {
    assert.ok(key in a, `missing output field ${key}`);
  }
  assert.equal(a.authorization.decision, 'NOT_GRANTED');
  assert.equal(a.authorization.granted, false);
  const b = reliableAllocate({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, nowIso: NOW });
  assert.deepEqual(
    { d: b.decision, t: b.tier, p: b.primary?.ref, f: b.fallbacks.map((x) => x.ref), tb: b.reliability_tiebreak, band: b.reliability_band },
    { d: a.decision, t: a.tier, p: a.primary?.ref, f: a.fallbacks.map((x) => x.ref), tb: a.reliability_tiebreak, band: a.reliability_band },
  );
  // Band members must fit required capabilities (no diversity-over-fit), all FREE.
  const rowByRef = new Map(cat.models.map((m) => [m.ref, m]));
  for (const ref of a.reliability_band) {
    const row = rowByRef.get(ref);
    assert.match(String(row.cost_status), /^FREE/);
    for (const cap of codingProfile.task.required_capabilities) {
      assert.ok(row.verified_capabilities.includes(cap), `${ref} lacks ${cap} yet entered the band`);
    }
  }
});

test('WS722 input validation: fail-closed on missing data (null-task hardened by WS723)', () => {
  const cat = realCatalog();
  const empty = reliableAllocate({ workerId: 'coding-patch', nowIso: NOW });
  assert.equal(empty.decision, 'UNAVAILABLE');
  assert.equal(empty.primary, null);
  assert.equal(empty.authorization.decision, 'NOT_GRANTED');
  const noCatalog = reliableAllocate({ catalog: undefined, task: codingProfile.task, workerId: codingProfile.id, nowIso: NOW });
  assert.equal(noCatalog.decision, 'UNAVAILABLE');
  const emptyModels = reliableAllocate({ catalog: { models: [] }, task: codingProfile.task, workerId: codingProfile.id, nowIso: NOW });
  assert.equal(emptyModels.decision, 'UNAVAILABLE');
  assert.equal(emptyModels.fallbacks.length, 0);
  // WS723 closed B-722-1: task:null now returns UNAVAILABLE INVALID_TASK
  // (fail-closed, consistent with every other validation failure).
  const nullTask = reliableAllocate({ catalog: cat, task: null, workerId: 'x', nowIso: NOW });
  assert.equal(nullTask.decision, 'UNAVAILABLE');
  assert.equal(nullTask.tier_reason, 'INVALID_TASK');
  assert.equal(nullTask.primary, null);
  assert.equal(nullTask.authorization.decision, 'NOT_GRANTED');
});

test('WS722 gates through wrapper: PAID/UNKNOWN billing and exhausted quota never enter', () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/paid-star', upstream_model_id: 'paid-star', cost_status: 'PAID', benchmark_history: { runs: 100, clean_passes: 100 } }),
      hostedEntry({ ref: 'acme/unknown-bill', upstream_model_id: 'unknown-bill', cost_status: 'UNKNOWN', benchmark_history: { runs: 100, clean_passes: 100 } }),
      hostedEntry({ ref: 'bravo/free-ok', provider: 'bravo', upstream_model_id: 'free-ok', benchmark_history: { runs: 2, clean_passes: 1 } }),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const task = { text: 'Refactor the architecture module', task_class: 'CODING' };
  const a = reliableAllocate({ catalog: cat, task, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(a.primary.ref, 'bravo/free-ok');
  assert.ok(!a.reliability_band.includes('acme/paid-star') && !a.reliability_band.includes('acme/unknown-bill'));
  const health = { models: { 'bravo/free-ok': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const b = reliableAllocate({ catalog: cat, health, task, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(b.decision, 'UNAVAILABLE', 'fallback exhausted must stop UNAVAILABLE, never paid');
});

test('WS722 pipeline fixture: DENY / no-authorizer / UNAVAILABLE never reach executor', async () => {
  const cat = realCatalog();
  // Allocation alone (NOT_GRANTED) never dispatches.
  const noAuth = await runPipeline({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, authorizer: null });
  assert.equal(noAuth.planned.decision, 'ALLOCATED');
  assert.equal(noAuth.stage, 'NO_AUTHORIZER');
  assert.equal(noAuth.calls.length, 0);
  // Authorizer DENY blocks even a valid allocation.
  const denied = await runPipeline({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, authorizer: denyStub });
  assert.equal(denied.stage, 'AUTHORIZATION_DENIED');
  assert.equal(denied.calls.length, 0);
  // UNAVAILABLE allocation blocks even with a granting authorizer stub.
  const healthAll = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' }, 'openrouter/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const codingHealth = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' }, 'openrouter/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const unavail = await runPipeline({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, planHealth: codingHealth, authorizer: allowStub });
  assert.equal(unavail.planned.decision, 'UNAVAILABLE');
  assert.equal(unavail.stage, 'UNAVAILABLE');
  assert.equal(unavail.calls.length, 0);
  assert.ok(healthAll.models['kilo/meta/muse-ember-1.1:free']);
});

test('WS722 pipeline fixture: ALLOW + valid allocation executes exactly once with fresh ref', async () => {
  const cat = realCatalog();
  const r = await runPipeline({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, authorizer: allowStub });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.executed, true);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0], 'openrouter/meta/muse-ember-1.1:free', 'coding-patch seeded primary');
  assert.equal(r.calls[0], r.fresh.primary.ref, 'executor must receive the freshly re-evaluated ref');
  assert.equal(r.planned.authorization.decision, 'NOT_GRANTED', 'execution authority came from authorizer, not allocation');
});

test('WS722 stale allocation between plan and dispatch is re-checked, never executed blind', async () => {
  const cat = realCatalog();
  const kiloDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  // debugging seeds kilo at plan time; kilo exhausts before dispatch.
  const stale = await runPipeline({ catalog: cat, task: debuggingProfile.task, workerId: debuggingProfile.id, dispatchHealth: kiloDown, authorizer: allowStub });
  assert.equal(stale.planned.primary.ref, 'kilo/meta/muse-ember-1.1:free');
  assert.equal(stale.stage, 'STALE_REPLAN');
  assert.equal(stale.calls.length, 0, 'stale primary must never reach the executor');
  assert.equal(stale.fresh.primary.ref, 'openrouter/meta/muse-ember-1.1:free');
  // Re-planned dispatch with current health executes the fresh ref.
  const replanned = await runPipeline({ catalog: cat, task: debuggingProfile.task, workerId: debuggingProfile.id, planHealth: kiloDown, authorizer: allowStub });
  assert.equal(replanned.stage, 'EXECUTED');
  assert.deepEqual(replanned.calls, ['openrouter/meta/muse-ember-1.1:free']);
});

test('WS722 retry/recovery mints no authority and re-plans deterministically', async () => {
  const cat = realCatalog();
  const first = await runPipeline({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, authorizer: denyStub });
  assert.equal(first.calls.length, 0);
  const second = await runPipeline({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, authorizer: denyStub });
  assert.equal(second.calls.length, 0);
  assert.equal(second.planned.primary.ref, first.planned.primary.ref, 'retry re-plan must be identical');
  assert.equal(second.planned.authorization.decision, 'NOT_GRANTED', 'recovery must not mint authority');
  const recovered = await runPipeline({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, authorizer: allowStub });
  assert.equal(recovered.stage, 'EXECUTED');
  assert.equal(recovered.calls.length, 1);
  assert.equal(recovered.planned.authorization.decision, 'NOT_GRANTED');
});

test('WS722 integration economics: reliableAllocate overhead bounded vs allocateModel', () => {
  const cat = realCatalog();
  const bench = (fn, n) => {
    const s = [];
    for (let i = 0; i < n; i++) { const t0 = process.hrtime.bigint(); fn(); s.push(Number(process.hrtime.bigint() - t0) / 1e6); }
    s.sort((a, b) => a - b);
    return { p50: s[Math.floor(s.length / 2)], p95: s[Math.floor(s.length * 0.95)] };
  };
  const base = bench(() => allocateModel({ catalog: cat, task: codingProfile.task, nowIso: NOW }), 100);
  const rel = bench(() => reliableAllocate({ catalog: cat, task: codingProfile.task, workerId: codingProfile.id, nowIso: NOW }), 100);
  assert.ok(rel.p95 < 50, `reliableAllocate p95 must stay negligible: ${rel.p95}ms`);
  assert.ok(rel.p50 < base.p50 + 5, `wrap overhead must stay tiny: rel p50=${rel.p50} base p50=${base.p50}`);
});

test('WS722 governance: WS718-721 modules untouched, no production mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'allocation-evaluation.mjs')).startsWith('c1ae803fe15f'));
  assert.ok(sha(path.join(PC, 'allocation-reliability.mjs')).startsWith('6c9b2513ed8d'));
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
