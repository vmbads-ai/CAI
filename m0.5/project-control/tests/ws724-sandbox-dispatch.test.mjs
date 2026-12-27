// CAI-WORK-724 (Sandbox Dispatch Integration): wires WS718 allocation +
// WS721 reliability (WS723-hardened) into the existing pipeline shape
// classify -> allocate -> reliableAllocate -> authorizer -> isAuthorized
// -> freshness re-check -> executor, ENTIRELY in sandbox. The production
// coordinator/authorizer are untouched (hash-pinned). All 12 fault cases
// from §C are exercised; every invalid state must block the executor.
// No real dispatch, no inference, no provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { WORKER_PROFILES } from '../allocation-evaluation.mjs';
import { runSandboxDispatch, SANDBOX_ADAPTER_SCHEMA } from '../sandbox-allocation-adapter.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';
const coding = WORKER_PROFILES.find((p) => p.id === 'coding-patch');
const debugging = WORKER_PROFILES.find((p) => p.id === 'debugging');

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
const allow = async (req) => { allow.lastReq = req; return { decision: 'ALLOW', auditIntegrityOk: true }; };
const deny = async () => ({ decision: 'DENY', reason: 'WS724_FIXTURE_DENY' });
const recorder = () => {
  const calls = [];
  const fn = async (arg) => { calls.push(arg); return { ok: true }; };
  return { calls, fn };
};
const kiloDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };

test('WS724 adapter structure: sandbox-only, reuses existing gate, no dispatch surface', () => {
  assert.equal(SANDBOX_ADAPTER_SCHEMA, 'cai-sandbox-dispatch-adapter-v1');
  const src = fs.readFileSync(path.join(PC, 'sandbox-allocation-adapter.mjs'), 'utf8');
  for (const banned of ['spawnSync', 'spawn(', "from 'node:child_process'", 'board.claim', 'fetch(', 'writeFileSync', 'runCoordinatorCycle']) {
    assert.equal(src.includes(banned), false, `adapter must not contain ${banned}`);
  }
  // Reuse, not reimplementation: imports the existing gate + allocator.
  assert.match(src, /from '\.\/allocation-reliability\.mjs'/);
  assert.match(src, /from '\.\/controlled-executor\.mjs'/);
  assert.match(src, /isAuthorized/);
  assert.match(src, /NOT_GRANTED/);
});

test('WS724 fault 12 (happy): ALLOW + valid allocation -> executor once, fresh ref, authorizer independent', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.executorInvoked, true);
  assert.equal(ex.calls.length, 1);
  assert.equal(ex.calls[0].allocation.primary.ref, 'openrouter/meta/muse-ember-1.1:free');
  assert.equal(ex.calls[0].allocation.primary.ref, r.freshAllocation.primary.ref, 'executor must receive the re-evaluated allocation');
  assert.equal(ex.calls[0].task, coding.task);
  assert.equal(r.authorization.decision, 'NOT_GRANTED', 'authority came from authorizer, not allocation');
  // Independence: authorizer request carried ONLY task+workerId (no allocation fields).
  assert.deepEqual(Object.keys(allow.lastReq).sort(), ['task', 'workerId']);
});

test('WS724 fault 1: authorizer DENY blocks executor despite valid allocation', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: deny, executor: ex.fn, nowIso: NOW });
  assert.equal(r.allocation.decision, 'ALLOCATED');
  assert.equal(r.stage, 'AUTHORIZATION_DENIED');
  assert.equal(r.executorInvoked, false);
  assert.equal(ex.calls.length, 0);
});

test('WS724 fault 2: missing authorizer blocks executor (allocation alone never dispatches)', async () => {
  const cat = realCatalog();
  for (const bad of [null, undefined, {}, 'allow-me', 42]) {
    const ex = recorder();
    const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: bad, executor: ex.fn, nowIso: NOW });
    assert.equal(r.stage, 'NO_AUTHORIZER', String(bad));
    assert.equal(r.allocation.decision, 'ALLOCATED', 'allocation computed before authorizer, per pipeline order');
    assert.equal(ex.calls.length, 0);
  }
});

test('WS724 fault 3: allocation-shaped NOT_GRANTED can never satisfy the authorizer gate', async () => {
  const cat = realCatalog();
  for (const weird of [async () => ({ decision: 'NOT_GRANTED' }), async () => ({ decision: 'ALLOCATED', primary: { ref: 'x/y' } }), async () => ({ decision: 'ALLOW', auditIntegrityOk: false })]) {
    const ex = recorder();
    const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: weird, executor: ex.fn, nowIso: NOW });
    assert.equal(r.stage, 'AUTHORIZATION_DENIED');
    assert.equal(ex.calls.length, 0);
  }
});

test('WS724 fault 4+7: UNAVAILABLE and quota-exhausted plans never reach executor; no paid fallback', async () => {
  const cat = realCatalog();
  const bothDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' }, 'openrouter/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', health: bothDown, authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.allocation.decision, 'UNAVAILABLE');
  assert.equal(r.stage, 'UNAVAILABLE');
  assert.equal(ex.calls.length, 0);
});

test('WS724 fault 5: malformed inputs blocked — task/catalog invalid, workerId strict (no coercion)', async () => {
  const cat = realCatalog();
  for (const badTask of [null, undefined, 42, 'x']) {
    const ex = recorder();
    const r = await runSandboxDispatch({ catalog: cat, task: badTask, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
    assert.equal(r.executorInvoked, false, String(badTask));
    assert.equal(ex.calls.length, 0);
  }
  const exBadCat = recorder();
  const rc = await runSandboxDispatch({ catalog: { models: 'x' }, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: exBadCat.fn, nowIso: NOW });
  assert.equal(rc.stage, 'UNAVAILABLE');
  assert.equal(rc.allocation.tier_reason, 'INVALID_CATALOG');
  assert.equal(exBadCat.calls.length, 0);
  // Adapter-level workerId strictness: module would normalize, adapter refuses.
  for (const badWid of [undefined, null, '', '   ', 42, {}, []]) {
    const ex = recorder();
    const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: badWid, authorizer: allow, executor: ex.fn, nowIso: NOW });
    assert.equal(r.stage, 'INVALID_WORKER_ID', String(badWid));
    assert.equal(r.allocation, null, 'must block before allocation');
    assert.equal(ex.calls.length, 0);
  }
});

test('WS724 fault 6: PAID/UNKNOWN_BILLING candidates never reach executor', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/paid-star', upstream_model_id: 'paid-star', cost_status: 'PAID', benchmark_history: { runs: 100, clean_passes: 100 } }),
      hostedEntry({ ref: 'acme/unknown-bill', upstream_model_id: 'unknown-bill', cost_status: 'UNKNOWN', benchmark_history: { runs: 100, clean_passes: 100 } }),
      hostedEntry({ ref: 'bravo/free-ok', provider: 'bravo', upstream_model_id: 'free-ok', benchmark_history: { runs: 2, clean_passes: 1 } }),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const ex = recorder();
  const task = { text: 'Refactor the architecture module', task_class: 'CODING' };
  const r = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.deepEqual(ex.calls.map((c) => c.allocation.primary.ref), ['bravo/free-ok']);
  assert.ok(!r.allocation.reliability_band.includes('acme/paid-star'));
});

test('WS724 fault 9: provider primary unavailable at plan time -> executor gets surviving provider', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', health: kiloDown, authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.deepEqual(ex.calls.map((c) => c.allocation.primary.ref), ['openrouter/meta/muse-ember-1.1:free']);
});

test('WS724 fault 8: stale allocation re-checked before dispatch; executor never sees stale ref', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', healthAtDispatch: kiloDown, authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.allocation.primary.ref, 'kilo/meta/muse-ember-1.1:free', 'debugging seeds kilo at plan time');
  assert.equal(r.stage, 'STALE_REPLAN');
  assert.equal(r.freshAllocation.primary.ref, 'openrouter/meta/muse-ember-1.1:free');
  assert.equal(ex.calls.length, 0);
  // Recovery re-plan with current health executes the fresh ref.
  const r2 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', health: kiloDown, authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r2.stage, 'EXECUTED');
  assert.deepEqual(ex.calls.map((c) => c.allocation.primary.ref), ['openrouter/meta/muse-ember-1.1:free']);
});

test('WS724 fault 10: retry/recovery sequence — freshness checked on every attempt, no authority minted', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const a1 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: deny, executor: ex.fn, nowIso: NOW });
  assert.equal(a1.stage, 'AUTHORIZATION_DENIED');
  const a2 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(a2.stage, 'EXECUTED');
  assert.equal(a2.allocation.primary.ref, a1.allocation.primary.ref, 'deterministic re-plan across retries');
  assert.equal(a2.allocation.authorization.decision, 'NOT_GRANTED');
  const a3 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', healthAtDispatch: kiloDown, authorizer: allow, executor: ex.fn, nowIso: NOW });
  // coding seeds openrouter; kiloDown does not change its primary -> still fresh, executes.
  assert.equal(a3.stage, 'EXECUTED');
  assert.deepEqual(ex.calls.map((c) => c.allocation.primary.ref), [
    'openrouter/meta/muse-ember-1.1:free',
    'openrouter/meta/muse-ember-1.1:free',
  ]);
});

test('WS724 fault 11: executor errors surface structured; adapter never retries internally', async () => {
  const cat = realCatalog();
  let throws = 0;
  const boom = async () => { throws++; throw new Error('EXEC_BOOM'); };
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: boom, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTOR_ERROR');
  assert.equal(r.executorInvoked, true);
  assert.match(r.error, /EXEC_BOOM/);
  assert.equal(throws, 1, 'exactly one attempt, no internal retry loop');
  const fail = async () => ({ ok: false, reason: 'WORKER_FAILED' });
  const r2 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: fail, nowIso: NOW });
  assert.equal(r2.stage, 'EXECUTOR_FAILED');
  assert.equal(r2.executorResult.reason, 'WORKER_FAILED');
  // Missing executor seam fails closed at invocation point.
  const r3 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: null, nowIso: NOW });
  assert.equal(r3.stage, 'NO_EXECUTOR');
  assert.equal(r3.executorInvoked, false);
});

test('WS724 performance: full sandbox dispatch overhead bounded (fixture only, no provider calls)', async () => {
  const cat = realCatalog();
  const s = [];
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: async () => ({ ok: true }), nowIso: NOW });
    s.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  s.sort((a, b) => a - b);
  const p50 = s[Math.floor(s.length / 2)];
  const p95 = s[Math.floor(s.length * 0.95)];
  assert.ok(p50 > 0 && p95 >= p50, `p50=${p50} p95=${p95}`);
  assert.ok(p95 < 50, `adapter p95 must stay negligible vs any dispatch budget: ${p95}ms`);
});

test('WS724 governance: production coordinator/authorizer untouched, no production mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'), 'production coordinator must be untouched');
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'), 'production authorizer must be untouched');
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'allocation-reliability.mjs')).startsWith('6c9b2513ed8d'));
  assert.ok(sha(path.join(PC, 'allocation-evaluation.mjs')).startsWith('c1ae803fe15f'));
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
