// WS641 (CAI-WORK-641-TASK-INTELLIGENCE-ROUTER): deterministic task
// classification + evidence-based model routing over the WS640 registry.
// Pure/offline: classifying and routing must never write a board, lose a
// checkpoint, exceed the fallback bound, or imply authorization.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyTask, classifyAndRoute, routeTask, estimateContextRequired, TASK_TYPES } from '../task-intelligence-router.mjs';
import { loadModelRegistryFile } from '../model-registry.mjs';
import { TaskBoard } from '../task-board.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/task-intelligence-router.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function makeRegistry(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws641-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  const evRead = path.join(dir, 'evidence/read.txt');
  const evTest = path.join(dir, 'evidence/test.txt');
  const evReport = path.join(dir, 'evidence/report.txt');
  const evWrite = path.join(dir, 'evidence/write.txt');
  for (const [p, label] of [[evRead, 'read'], [evTest, 'test'], [evReport, 'report'], [evWrite, 'write']]) {
    fs.writeFileSync(p, `${label} evidence fixture\n`);
  }
  const ev = (p) => ({ path: path.relative(dir, p), sha256: shaFile(p) });
  const models = [
    // Right-sized free coder: exactly read+test verified (coding fit).
    {
      provider: 'fixture', model_id: 'coder-s', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 16000,
      capabilities: [
        { name: 'read', verified: true, evidence: ev(evRead) },
        { name: 'test', verified: true, evidence: ev(evTest) },
        { name: 'write', verified: false, evidence: null },
      ],
    },
    // Larger free coder with write verified: fallback for CODING tasks.
    {
      provider: 'fixture', model_id: 'coder-l', model_version: '2.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 200000,
      capabilities: [
        { name: 'read', verified: true, evidence: ev(evRead) },
        { name: 'write', verified: true, evidence: ev(evWrite) },
        { name: 'test', verified: true, evidence: ev(evTest) },
      ],
    },
    // Second small free model (fallback candidate for TESTING).
    {
      provider: 'fixture', model_id: 'tester-m', model_version: '1.1.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 32000,
      capabilities: [
        { name: 'read', verified: true, evidence: ev(evRead) },
        { name: 'test', verified: true, evidence: ev(evTest) },
        { name: 'report', verified: true, evidence: ev(evReport) },
      ],
    },
    // Paid model would fit everything but must never be routed offline.
    {
      provider: 'fixture', model_id: 'coder-paid', model_version: '3.0.0', status: 'AVAILABLE', cost: 'PAID', context_limit: 1000000,
      capabilities: [
        { name: 'read', verified: true, evidence: ev(evRead) },
        { name: 'write', verified: true, evidence: ev(evWrite) },
        { name: 'test', verified: true, evidence: ev(evTest) },
        { name: 'report', verified: true, evidence: ev(evReport) },
      ],
    },
  ];
  const registryPath = path.join(dir, 'registry.json');
  fs.writeFileSync(registryPath, JSON.stringify({ schema: 'cai-model-registry-v1', models }, null, 2));
  const loaded = loadModelRegistryFile(registryPath, { evidenceRoot: dir });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  return { dir, registryPath, registry: loaded.registry };
}

test('WS641 classifyTask maps work descriptions to the eight task types with derived requirements', () => {
  const cases = [
    ['Research caching options for the API', 'RESEARCH'],
    ['Analyze repository structure and codebase layout', 'REPOSITORY_ANALYSIS'],
    ['Plan the migration roadmap steps', 'PLANNING'],
    ['Implement a new feature for export', 'CODING'],
    ['Fix the login bug, tests are failing with an error', 'DEBUGGING'],
    ['Write unit test cases for the parser', 'TESTING'],
    ['Code review this diff and audit the changes', 'CODE_REVIEW'],
    ['Write documentation and update the README', 'DOCUMENTATION'],
  ];
  for (const [title, expected] of cases) {
    const r = classifyTask({ title, description: title });
    assert.equal(r.ok, true, `${title}: ${JSON.stringify(r.errors)}`);
    assert.equal(r.classification.task_type, expected, title);
    assert.equal(r.classification.task_state, 'CLASSIFIED');
    assert.ok(r.classification.required_capabilities.length >= 1);
    assert.ok(Number.isInteger(r.classification.context_required) && r.classification.context_required >= 4096);
    assert.ok(Array.isArray(r.classification.tool_requirements));
    assert.match(r.classification.priority, /^P[0-3]$/);
    // Every type is routable in principle: derived caps come from the known vocabulary.
    for (const c of r.classification.required_capabilities) assert.ok(['read', 'write', 'test', 'report'].includes(c));
  }
  // Explicit valid task_type wins over rules; invalid explicit type fails closed.
  const explicit = classifyTask({ title: 'Fix the bug', task_type: 'DOCUMENTATION' });
  assert.equal(explicit.classification.task_type, 'DOCUMENTATION');
  assert.equal(explicit.classification.type_source, 'explicit');
  const bad = classifyTask({ title: 'Fix the bug', task_type: 'WIZARDRY' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.code === 'UNKNOWN_TASK_TYPE'));
  // No signal at all: fail closed instead of guessing.
  const vague = classifyTask({ title: 'Miscellaneous item' });
  assert.equal(vague.ok, false);
  assert.ok(vague.errors.some((e) => e.code === 'TASK_TYPE_UNCLASSIFIED'));
});

test('WS641 classifyTask rejects smuggled operational fields and validates inputs', () => {
  for (const field of ['owner', 'lease_id', 'authorization', 'decision', 'allow']) {
    const r = classifyTask({ title: 'Fix the bug', [field]: 'ALLOW' });
    assert.equal(r.ok, false, field);
    assert.ok(r.errors.some((e) => e.code === 'FORBIDDEN_FIELD' && e.field === field));
  }
  const badCap = classifyTask({ title: 'Fix the bug', required_capabilities: ['teleport'] });
  assert.equal(badCap.ok, false);
  assert.ok(badCap.errors.some((e) => e.code === 'UNKNOWN_CAPABILITY'));
  const badCtx = classifyTask({ title: 'Fix the bug', context_required: -5 });
  assert.equal(badCtx.ok, false);
  // Deterministic estimate: same inputs, same estimate.
  assert.equal(estimateContextRequired({ textChars: 400, fileCount: 2 }), 4096 + 100 + 4096);
});

test('WS641 router selects right-sized FREE model by verified evidence, PAID excluded, fallback bounded', (t) => {
  const fx = makeRegistry(t);
  // TESTING task needs read+test: coder-s (exact fit, 16k) primary,
  // tester-m next; coder-l also eligible but larger surplus/context.
  const testing = classifyAndRoute({
    task: { title: 'Write unit test cases for the parser' },
    registry: fx.registry, maxFallbacks: 2,
  });
  assert.equal(testing.ok, true, JSON.stringify(testing));
  assert.equal(testing.status, 'ROUTED');
  assert.equal(testing.primary.key, 'fixture/coder-s@1.0.0');
  assert.ok(testing.fallbacks.length >= 1 && testing.fallbacks.length <= 2);
  assert.ok(testing.fallbacks.every((f) => !f.key.includes('paid')), 'PAID model must never be a fallback');
  assert.equal(testing.authorization.decision, 'NOT_GRANTED');
  assert.equal(testing.authorization.granted, false);

  // Fallback bound is enforced: 0 means primary only; >hard cap is BLOCKED.
  const noFallback = classifyAndRoute({ task: { title: 'Write unit test cases' }, registry: fx.registry, maxFallbacks: 0 });
  assert.deepEqual(noFallback.fallbacks, []);
  const unbounded = classifyAndRoute({ task: { title: 'Write unit test cases' }, registry: fx.registry, maxFallbacks: 99 });
  assert.equal(unbounded.ok, false);
  assert.deepEqual(unbounded.reasons, ['MAX_FALLBACKS_OUT_OF_BOUNDS']);

  // CODING needs write: coder-s lacks verified write -> only coder-l routes.
  const coding = classifyAndRoute({ task: { title: 'Implement a new feature for export' }, registry: fx.registry, maxFallbacks: 3 });
  assert.equal(coding.ok, true, JSON.stringify(coding));
  assert.equal(coding.primary.key, 'fixture/coder-l@2.0.0');
});

test('WS641 router fails closed with NO_ROUTE when context or verified capability cannot be met', (t) => {
  const fx = makeRegistry(t);
  // Explicit huge context: no FREE model fits.
  const huge = classifyAndRoute({
    task: { title: 'Write unit test cases', context_required: 5_000_000 },
    registry: fx.registry,
  });
  assert.equal(huge.ok, false);
  assert.equal(huge.status, 'NO_ROUTE');
  assert.equal(huge.primary, null);
  assert.ok(huge.evaluated.some((e) => e.reasons.includes('CONTEXT_LIMIT_INSUFFICIENT')));
  // Classification survives a NO_ROUTE (state not lost).
  assert.equal(huge.classification.task_type, 'TESTING');

  // Tampered classification is BLOCKED, not routed.
  const tampered = routeTask({ classification: { task_type: 'WIZARDRY', required_capabilities: ['read'], context_required: 100 }, registry: fx.registry });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.status, 'BLOCKED');
});

test('WS641 checkpoint and task_state are preserved; classifier/router never write the board (single-writer)', (t) => {
  const fx = makeRegistry(t);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws641-board-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const checkpoint = { phase: 'awaiting-tests', step: 3, note: 'keep-me' };
  const board = new TaskBoard(ledgerPath);
  board.save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now,
    tasks: [{
      task_id: 'ROUTE-1', title: 'Fix the login bug', description: 'tests are failing',
      work_package: 'LOCAL-MVP', priority: 'P1', kind: 'coding', task_class: 'LIGHT',
      estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
      dependencies: [], assigned_to: 'AUTO', owner: null, required_capabilities: [],
      required_tools: [], required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
      acceptance_criteria: 'failing tests pass', risk_level: 'LOW',
      lease_id: null, lease_expires_at: null, heartbeat_at: null, attempt_count: 0,
      checkpoint, outputs: [], evidence: [], tests: [],
      created_at: now, updated_at: now, completed_at: null,
      state: 'READY', legacy_state: 'READY', history: [{ at: now, event: 'SUBMITTED', actor: 'ws641-fixture' }],
    }],
  });
  const row = board.load().tasks[0];
  const ledgerBefore = shaFile(ledgerPath);
  const routed = classifyAndRoute({
    task: {
      task_id: row.task_id, title: row.title, description: row.description,
      acceptance: row.acceptance_criteria, task_state: row.state, checkpoint: row.checkpoint,
    },
    registry: fx.registry, maxFallbacks: 1,
  });
  assert.equal(routed.ok, true, JSON.stringify(routed));
  assert.equal(routed.classification.task_type, 'DEBUGGING');
  assert.equal(routed.classification.task_state, 'READY', 'existing state is carried, not overwritten');
  assert.deepEqual(routed.classification.checkpoint, checkpoint);
  assert.equal(routed.checkpoint_sha256, sha256(JSON.stringify(checkpoint)));
  assert.deepEqual(routed.checkpoint, checkpoint);
  assert.equal(shaFile(ledgerPath), ledgerBefore, 'classification/routing must never write the board');
});

test('WS641 CLI routes offline from task+registry fixtures; usage errors exit 2', (t) => {
  const fx = makeRegistry(t);
  const taskPath = path.join(fx.dir, 'task.json');
  fs.writeFileSync(taskPath, JSON.stringify({ title: 'Write unit test cases for the parser' }));
  const ok = spawnSync(process.execPath, [CLI, '--task', taskPath, '--registry', fx.registryPath, '--evidence-root', fx.dir, '--json'], { cwd: fx.dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.status, 'ROUTED');
  assert.equal(out.authorization.decision, 'NOT_GRANTED');
  const usage = spawnSync(process.execPath, [CLI], { cwd: fx.dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(usage.status, 2);
  // Module purity: no writes/network primitives in source.
  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /fetch\s*\(|https?:\/\/|child_process|spawnSync|writeFileSync|appendFileSync/);
  assert.ok(TASK_TYPES.length === 8);
});
