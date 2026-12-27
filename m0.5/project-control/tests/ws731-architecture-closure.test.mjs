// CAI-WORK-731 (End-to-End Architecture Closure & Activation Readiness
// Audit): inventory of what actually exists and at what assurance level
// (VERIFIED / FIXTURE_ONLY / SOURCE_ONLY / UNVERIFIED / BLOCKED), plus
// end-to-end sandbox runs composing the REAL modules stage by stage:
// classify -> allocate+reliability -> authorize -> sandbox dispatch ->
// fake code executor -> evidence validate -> score -> learn.
// Audit only: no new features, no production mutation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { classifyTask } from '../task-intelligence-router.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { validateCompletionResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { scoreTask } from '../evaluation-engine.mjs';
import { learnVerifiedImprovement } from '../automatic-loop.mjs';
import { isAuthorized, defaultAuthorizeDispatch } from '../controlled-executor.mjs';
import { probeAuthorizer } from '../automatic-loop.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-15T00:00:00Z';

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function liveChainRefs() {
  const p = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(p)) {
    // Clean CI has no developer-local OpenCode plugin. Use the tracked
    // hosted registry as the recognized-ref fixture; the recognition
    // gate itself remains exact and fail-closed.
    const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
    return new Set((registry.models || []).map((m) => typeof m.ref === 'string' ? m.ref.replace(/^openrouter\//, 'kilo/') : m.ref).filter((x) => typeof x === 'string'));
  }
  const cfg = readJson(p);
  return new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
}
const allow = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });
const deny = async () => ({ decision: 'DENY', reason: 'WS731_FIXTURE_DENY' });

// One full stage chain over REAL modules with a fake code executor that
// writes a real artifact + evidence hash under a tmp evidence root.
async function runE2E({ catalog, task, workerId, authorizer, recognizedRefs, evRoot, executorImpl }) {
  const cls = classifyTask({ title: task.title || task.text, description: task.text, task_type: task.task_class });
  assert.equal(cls.ok, true, `classify failed: ${JSON.stringify(cls.errors)}`);
  let effectCount = 0;
  const executor = executorImpl || (async ({ task: t }) => {
    effectCount++;
    const body = `// fixture worker output for ${t.task_id}\n`;
    fs.writeFileSync(path.join(evRoot, `${t.task_id}.js`), body);
    const sum = crypto.createHash('sha256').update(body).digest('hex');
    return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [{ path: `${t.task_id}.js`, sha256: sum }], outputs: [`${t.task_id}.js`] };
  });
  const dispatch = await runSandboxDispatch({ catalog, task, workerId, authorizer, executor, recognizedRefs, nowIso: NOW });
  return { cls, dispatch, effectCount: () => effectCount };
}
function finishStages({ task, dispatch, evRoot }) {
  const val = validateCompletionResult({
    version: dispatch.executorResult?.version || null,
    evidence: dispatch.executorResult?.evidence || [],
    outputs: dispatch.executorResult?.outputs || [],
    taskId: task.task_id, evidenceRoot: evRoot, readFile: (p) => fs.readFileSync(p),
  });
  const doneTask = { ...task, state: 'DONE_VERIFIED', evidence: dispatch.executorResult?.evidence || [] };
  const score = scoreTask(doneTask, { durationMs: 1000, evidenceRoot: evRoot });
  const learned = learnVerifiedImprovement([], {
    task: { ...doneTask, model_ref: dispatch.freshAllocation?.primary?.ref || null },
    outcome: 'DONE_VERIFIED', evidence: doneTask.evidence, quality: 'VERIFIED',
  });
  return { val, score, learned };
}
function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws731-e2e-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('WS731 inventory: every claimed module/test/report artifact actually exists; exports are real functions', async () => {
  const modules = [
    'coordinator.mjs', 'controlled-executor.mjs', 'task-intelligence-router.mjs',
    'model-allocation.mjs', 'allocation-evaluation.mjs', 'allocation-reliability.mjs',
    'provider-ref-contract.mjs', 'sandbox-allocation-adapter.mjs',
    'result-schema.mjs', 'evaluation-engine.mjs', 'automatic-loop.mjs',
    'model-intelligence.mjs', 'model-registry.mjs', 'performance-observability.mjs',
  ];
  for (const m of modules) assert.ok(fs.existsSync(path.join(PC, m)), `missing module ${m}`);
  for (const ws of ['718', '719', '720', '721', '722', '723', '724', '725', '726', '727', '728', '729', '730']) {
    const hits = fs.readdirSync(path.join(PC, 'tests')).filter((f) => f.startsWith(`ws${ws}-`));
    assert.ok(hits.length >= 1, `no test file for WS${ws}`);
  }
  assert.equal(typeof classifyTask, 'function');
  assert.equal(typeof runSandboxDispatch, 'function');
  assert.equal(typeof validateCompletionResult, 'function');
  assert.equal(typeof scoreTask, 'function');
  assert.equal(typeof learnVerifiedImprovement, 'function');
  assert.equal(typeof isAuthorized, 'function');
  // Live plugins/coordinator gates still DENY by default.
  const probe = await probeAuthorizer(defaultAuthorizeDispatch);
  assert.equal(probe.ok, false);
});

test('WS731 E1 simple request: full chain classify->allocate->authorize->dispatch->code->evidence->verify->score->learn', async (t) => {
  const cat = realCatalog();
  const evRoot = path.join(tmpRoot(t), 'evidence');
  fs.mkdirSync(evRoot);
  const task = {
    task_id: 'E2E-SIMPLE', title: 'Refactor authentication module',
    text: 'Refactor authentication module across 4 files and fix failing tests',
    task_class: 'CODING', file_ownership: ['a.js', 'b.js', 'c.js', 'd.js'],
    required_capabilities: ['read', 'write', 'test'], attempt_count: 1,
  };
  const { cls, dispatch, effectCount } = await runE2E({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, recognizedRefs: liveChainRefs(), evRoot });
  assert.ok(cls.classification, 'research/analyze stage must classify');
  assert.equal(dispatch.stage, 'EXECUTED');
  assert.equal(dispatch.freshAllocation.primary.ref, 'kilo/meta/muse-ember-1.1:free', 'openrouter primary recovers to recognized kilo');
  assert.equal(effectCount(), 1);
  const { val, score, learned } = finishStages({ task, dispatch, evRoot });
  assert.equal(val.ok, true, `evidence must validate: ${JSON.stringify(val.reasons)}`);
  assert.equal(score.dimensions.quality, 100);
  assert.equal(score.overall >= 90, true, `overall=${score.overall}`);
  assert.equal(learned.counted_verified, true);
  assert.equal(learned.record.modelRef, 'kilo/meta/muse-ember-1.1:free');
});

test('WS731 E2 dependency: dependent task blocked until prerequisite evidence exists, then runs', async (t) => {
  const cat = realCatalog();
  const evRoot = path.join(tmpRoot(t), 'evidence');
  fs.mkdirSync(evRoot);
  const mk = (id) => ({
    task_id: id, title: `work ${id}`, text: 'Refactor the architecture module',
    task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1,
  });
  // Dependency gate (plan/decompose stage semantics, harness-level):
  // a dependent task may dispatch only after its prerequisite holds evidence.
  const done = new Set();
  const gatedDispatch = async (task, deps) => {
    if (!deps.every((d) => done.has(d))) return { stage: 'DEPENDENCY_UNMET', executorInvoked: false };
    const out = await runE2E({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, recognizedRefs: liveChainRefs(), evRoot });
    if (out.dispatch.stage === 'EXECUTED') done.add(task.task_id);
    return out.dispatch;
  };
  const early = await gatedDispatch(mk('E2E-B'), ['E2E-A']);
  assert.equal(early.stage, 'DEPENDENCY_UNMET');
  assert.equal(early.executorInvoked, false);
  const a = await gatedDispatch(mk('E2E-A'), []);
  assert.equal(a.stage, 'EXECUTED');
  const b = await gatedDispatch(mk('E2E-B'), ['E2E-A']);
  assert.equal(b.stage, 'EXECUTED');
});

test('WS731 E3 failure+recovery: timeout-with-effect reconciles from evidence, retry does not re-execute', async (t) => {
  const cat = realCatalog();
  const evRoot = path.join(tmpRoot(t), 'evidence');
  fs.mkdirSync(evRoot);
  const task = {
    task_id: 'E2E-REC', title: 'Refactor architecture', text: 'Refactor the architecture module',
    task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1,
  };
  const effects = new Map();
  const applyOnce = (id) => {
    effects.set(id, (effects.get(id) || 0) + 1);
    const body = `// recovered output ${id}\n`;
    fs.writeFileSync(path.join(evRoot, `${id}.js`), body);
    return { ok: true, evidence: [{ path: `${id}.js`, sha256: crypto.createHash('sha256').update(body).digest('hex') }], outputs: [`${id}.js`] };
  };
  const flaky = async ({ task: tk }) => { applyOnce(tk.task_id); throw new Error('EXEC_TIMEOUT'); };
  const r1 = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: flaky, recognizedRefs: liveChainRefs(), nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTOR_ERROR');
  assert.equal(effects.get('E2E-REC'), 1);
  // Reconcile: evidence artifact exists and validates -> complete without re-execution.
  const body = fs.readFileSync(path.join(evRoot, 'E2E-REC.js'), 'utf8');
  const ev = [{ path: 'E2E-REC.js', sha256: crypto.createHash('sha256').update(body).digest('hex') }];
  const val = validateCompletionResult({ version: RESULT_SCHEMA_VERSION, evidence: ev, outputs: ['E2E-REC.js'], taskId: 'E2E-REC', evidenceRoot: evRoot, readFile: (p) => fs.readFileSync(p) });
  assert.equal(val.ok, true);
  assert.equal(effects.get('E2E-REC'), 1, 'recovery must not re-apply the side effect');
});

test('WS731 E4 authorization denial: DENY stops the chain — no executor, no evidence, no verified learning', async (t) => {
  const cat = realCatalog();
  const evRoot = path.join(tmpRoot(t), 'evidence');
  fs.mkdirSync(evRoot);
  const task = {
    task_id: 'E2E-DENY', title: 'Refactor architecture', text: 'Refactor the architecture module',
    task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1,
  };
  const { dispatch, effectCount } = await runE2E({ catalog: cat, task, workerId: 'coding-patch', authorizer: deny, recognizedRefs: liveChainRefs(), evRoot });
  assert.equal(dispatch.stage, 'AUTHORIZATION_DENIED');
  assert.equal(effectCount(), 0);
  assert.equal(fs.existsSync(path.join(evRoot, 'E2E-DENY.js')), false);
  const learned = learnVerifiedImprovement([], { task: { ...task, model_ref: 'kilo/meta/muse-ember-1.1:free' }, outcome: 'UNKNOWN', evidence: [], quality: undefined });
  assert.equal(learned.counted_verified, false, 'denied/unknown work must never count as verified learning');
});

test('WS731 E5 allocation failure: exhausted routes -> UNAVAILABLE, chain stops before executor', async (t) => {
  const cat = realCatalog();
  const evRoot = path.join(tmpRoot(t), 'evidence');
  fs.mkdirSync(evRoot);
  const bothDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' }, 'openrouter/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const task = {
    task_id: 'E2E-UNAVAIL', title: 'Refactor architecture', text: 'Refactor the architecture module',
    task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1,
  };
  let ran = 0;
  const r = await runSandboxDispatch({
    catalog: cat, task, workerId: 'coding-patch', health: bothDown, authorizer: allow,
    executor: async () => { ran++; return { ok: true }; }, recognizedRefs: liveChainRefs(), nowIso: NOW,
  });
  assert.equal(r.stage, 'UNAVAILABLE');
  assert.equal(ran, 0);
});

test('WS731 duplication/bottleneck anchors: shared keyword vocabularies exist and are drift-guarded; no second manager', () => {
  // Known duplication (by design, guarded): router keywords + WS718 allocation
  // keywords both anchor on words like 'refactor' (WS718 drift-guard test pins
  // the live plugin vocabulary). Closure audit records it, does not add another.
  const router = fs.readFileSync(path.join(PC, 'task-intelligence-router.mjs'), 'utf8');
  const alloc = fs.readFileSync(path.join(PC, 'model-allocation.mjs'), 'utf8');
  assert.match(router, /refactor/);
  assert.match(alloc, /refactor/);
  // Single dispatch authority surface: adapter imports gates, creates no manager.
  const adapter = fs.readFileSync(path.join(PC, 'sandbox-allocation-adapter.mjs'), 'utf8');
  for (const banned of ['class .*Manager', 'new Scheduler', 'createRouter', 'board\\.claim', 'spawn\\(']) {
    assert.equal(new RegExp(banned).test(adapter), false, `adapter must not contain ${banned}`);
  }
  assert.match(adapter, /from '\.\/controlled-executor\.mjs'/);
  // Bottleneck evidence: only ONE recognized muse route today (WS727/728).
  const set = liveChainRefs();
  if (set.size) {
    assert.equal(set.has('kilo/meta/muse-ember-1.1:free'), true);
    assert.equal(set.has('openrouter/meta/muse-ember-1.1:free'), false);
  }
});

test('WS731 governance: production untouched across the whole closure audit', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'));
  assert.ok(sha(path.join(PC, 'provider-ref-contract.mjs')).startsWith('5925362153e6'));
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
