// CAI-WORK-703 (Continuous Evaluation, Model Intelligence &
// Self-Improvement Foundation): proves the evaluation engine scores
// batches on seven explicit 0-100 dimensions, detects evidence-backed
// bottlenecks, generates improvement work orders the EXISTING Batch
// Engine can plan and run to DONE_VERIFIED, passively learns model
// preferences through the adaptive-experience guards, tolerates torn
// event logs / crash-recovered batches, and never mutates the ledger
// it evaluates. No network, no inference, no production store.
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, loadBatchLedger, openBatchBoard, verifyBatch } from '../batch-ledger.mjs';
import { runBatch, batchEventsPath } from '../batch-engine.mjs';
import { resumeBatch } from '../batch-continuity.mjs';
import {
  DIMENSION_WEIGHTS, SCORE_RULES, buildEvaluationReport, evaluateBatchFile,
  scoreTask, detectBottlenecks, evaluatePipeline, extractExperiences,
  learnModelIntelligence, generateImprovementWorkOrder,
} from '../evaluation-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws703-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function planBatch(dir, text, batchId = 'T703') {
  const { requirements, warnings } = parseWorkOrder(text);
  const { tasks } = decomposeRequirements(requirements, { batchId });
  const ledgerPath = path.join(dir, 'ledger.json');
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { ledgerPath, requirements, tasks, warnings };
}
function artifactExecutor(root, counter = { calls: 0 }) {
  return async (task) => {
    counter.calls += 1;
    const rel = `${task.task_id}.out`;
    const abs = path.join(root, rel);
    fs.writeFileSync(abs, `done:${task.task_id}\n`);
    return { ok: true, evidence: [{ path: rel, sha256: sha(abs) }], outputs: [rel], note: 'fake-ok' };
  };
}
function mutate(ledgerPath, fn) {
  const board = openBatchBoard(ledgerPath);
  board.withLock(() => { const l = board.load(); fn(l); board.save(l); });
}
const HEALTHY = '- a `cmd: true`\n- b depends on R1 `cmd: true`\n- c `cmd: true`\n';

test('WS703 scoring rules are explicit: 7 dimensions, weights sum 100, documented', () => {
  assert.deepEqual(Object.keys(DIMENSION_WEIGHTS).sort(),
    ['coordination', 'governance', 'maintainability', 'performance', 'quality', 'reliability', 'resources']);
  assert.equal(Object.values(DIMENSION_WEIGHTS).reduce((a, b) => a + b, 0), 100);
  for (const k of Object.keys(DIMENSION_WEIGHTS)) assert.ok(SCORE_RULES[k], `missing rule for ${k}`);
});

test('WS703 healthy batch: first-try verified tasks score 100 on outcome dimensions, grade A/B', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, HEALTHY);
  mutate(ledgerPath, (l) => { l.tasks[0].file_ownership = ['m0.5/project-control/batch-engine.mjs']; });
  const r = await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 2, evidenceRoot: dir });
  assert.equal(r.verification.conclusion, 'DONE_VERIFIED');
  const rep = evaluateBatchFile(ledgerPath);
  assert.equal(rep.conclusion, 'EVALUATED');
  assert.equal(rep.dimensions.quality.score, 100);
  assert.equal(rep.dimensions.reliability.score, 100);
  assert.equal(rep.dimensions.resources.score, 100);
  assert.equal(rep.dimensions.governance.score, 100);
  assert.equal(rep.dimensions.coordination.score, 100);
  assert.ok(rep.overall.score >= 90, `expected A-grade, got ${JSON.stringify(rep.overall)}`);
  assert.equal(rep.tasks.length, 3);
  assert.ok(rep.groups.by_worker && Object.keys(rep.groups.by_worker).length >= 1);
  assert.ok(rep.groups.by_module['m0.5/project-control/batch-engine.mjs'], 'module grouping must find owned files');
});

test('WS703 degraded batch: FAILED / UNKNOWN / retry-heavy / done-no-evidence drag documented dimensions', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- ok `cmd: true`\n- retry `cmd: true`\n- bad `cmd: true`\n- ghost `cmd: true`\n');
  // retry: fails once, then succeeds (2 attempts); bad: always fails (-> FAILED after budget);
  // ghost crafted afterwards: DONE_VERIFIED without evidence (DF-3 violation).
  const seen = new Map();
  const exec = async (task) => {
    const n = (seen.get(task.task_id) || 0) + 1; seen.set(task.task_id, n);
    if (task.task_id.endsWith('T02') && n === 1) return { ok: false, reason: 'TRANSIENT' };
    if (task.task_id.endsWith('T03')) return { ok: false, reason: 'BOOM' };
    return artifactExecutor(dir)(task);
  };
  const r = await runBatch({ ledgerPath, executor: exec, concurrency: 2, maxAttempts: 2, backoffMs: () => 10, evidenceRoot: dir });
  assert.equal(r.stats.failed, 1);
  mutate(ledgerPath, (l) => {
    const g = l.tasks.find((x) => x.task_id.endsWith('T04'));
    g.state = 'DONE_VERIFIED'; g.evidence = []; g.final_result = { conclusion: 'DONE' }; g.attempt_count = 1;
  });
  const rep = evaluateBatchFile(ledgerPath);
  const byId = Object.fromEntries(rep.tasks.map((x) => [x.task_id, x]));
  const t02 = rep.tasks.find((x) => x.task_id.endsWith('T02'));
  const t03 = rep.tasks.find((x) => x.task_id.endsWith('T03'));
  const t04 = rep.tasks.find((x) => x.task_id.endsWith('T04'));
  assert.equal(t04.dimensions.governance, 0);
  assert.equal(t04.dimensions.quality, 60, 'success claim without evidence = REPORTED = 60');
  assert.equal(t03.dimensions.quality, 0);
  assert.equal(t02.attempt_count, 2);
  assert.equal(t02.dimensions.resources, 75);
  assert.ok(rep.dimensions.quality.score < 100);
  assert.ok(rep.dimensions.governance.score < 100, 'done-no-evidence must cut governance');
  assert.equal(rep.pipeline.retries_total >= 1, true);
  const kinds = new Set(rep.bottlenecks.map((b) => b.kind));
  assert.ok(kinds.has('FAILED_TASK') && kinds.has('MISSING_EVIDENCE') && kinds.has('RETRY_HEAVY'), [...kinds].join(','));
  assert.equal(rep.bottlenecks[0].severity, 'CRITICAL');
  for (const b of rep.bottlenecks) assert.ok(b.suggested_action && b.evidence, b.id);
  void byId;
});

test('WS703 tampered artifact is caught at evaluation time (DF-3 re-verification)', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n');
  await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 1, evidenceRoot: dir });
  const good = evaluateBatchFile(ledgerPath);
  assert.equal(good.dimensions.quality.score, 100);
  fs.writeFileSync(path.join(dir, 'T703-T01.out'), 'tampered-after-the-fact\n');
  const bad = evaluateBatchFile(ledgerPath);
  assert.equal(bad.dimensions.quality.score, 60);
  assert.ok(bad.tasks[0].reasons.some((r) => r.startsWith('EVIDENCE_UNVERIFIABLE_AT_EVALUATION')));
});

test('WS703 not-yet-run batch is NOT_EVALUATED with null dimensions (never fake-perfect)', (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, HEALTHY);
  const rep = evaluateBatchFile(ledgerPath);
  assert.equal(rep.conclusion, 'NOT_EVALUATED');
  assert.equal(rep.overall.score, null);
  assert.equal(rep.dimensions.quality.score, null);
  assert.equal(rep.dimensions.quality.basis, 'NOT_EVALUATED');
});

test('WS703 evaluation is read-only: ledger and event log bytes unchanged', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, HEALTHY);
  await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 2, evidenceRoot: dir });
  const beforeLedger = fs.readFileSync(ledgerPath);
  const beforeEvents = fs.readFileSync(batchEventsPath(ledgerPath));
  evaluateBatchFile(ledgerPath);
  assert.deepEqual(fs.readFileSync(ledgerPath), beforeLedger);
  assert.deepEqual(fs.readFileSync(batchEventsPath(ledgerPath)), beforeEvents);
});

test('WS703 bottleneck detection covers graph/infra kinds with severity order', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n- b `cmd: true`\n', 'BN7');
  mutate(ledgerPath, (l) => {
    l.tasks.push({
      task_id: 'BN7-T99', requirement_ref: 'R99', description: 'orphan', title: 'orphan', work_package: 'BN7',
      priority: 'P2', task_class: 'LIGHT', state: 'UNKNOWN', assigned_to: 'AUTO', assigned_worker: 'AUTO',
      file_ownership: [], command: null, network: null, requires_network: false, acceptance_criteria: 'x',
      dependencies: ['BN7-MISSING'], required_capabilities: [], required_tools: [], required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 }, attempt_count: 2, max_attempts: null,
      next_attempt_at: null, owner: null, lease_id: null, lease_expires_at: null, heartbeat_at: null,
      fencing_token: 0, checkpoint: null, evidence: [], outputs: [], history: [], created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), completed_at: null, final_result: null,
    });
    l.requirements.push({ id: 'R-ORPHAN', text: 'never decomposed', section: '(root)', line: 99, depends_on: [], command: null, file_ownership: [], worker: null, network: null, acceptance: null });
    l.task_manifest.push('BN7-LOST');
  });
  const events = [
    { ts: '2026-01-01T00:00:00.000Z', event: 'TASK_CLAIMED', task_id: 'BN7-T99' },
    { ts: '2026-01-01T00:00:01.000Z', event: 'TASK_INVALID_SHAPE', task_id: 'BN7-T99' },
    { ts: '2026-01-01T00:00:02.000Z', event: 'TASK_INVALID_SHAPE', task_id: 'BN7-T99' },
    { ts: '2026-01-01T00:00:03.000Z', event: 'NETWORK_WAIT', task_id: 'BN7-T99' },
    { ts: '2026-01-01T00:00:04.000Z', event: 'NETWORK_WAIT', task_id: 'BN7-T99' },
    { ts: '2026-01-01T00:00:05.000Z', event: 'NETWORK_WAIT', task_id: 'BN7-T99' },
  ];
  const rep = buildEvaluationReport({ ledgerPath, events });
  const kinds = new Set(rep.bottlenecks.map((b) => b.kind));
  for (const k of ['UNKNOWN_TASK', 'DANGLING_DEPENDENCY', 'LOST_TASK', 'ORPHANED_REQUIREMENT', 'INVALID_SHAPE_REPEAT', 'NETWORK_WAIT_HEAVY'])
    assert.ok(kinds.has(k), `missing ${k}: ${[...kinds].join(',')}`);
  assert.equal(rep.bottlenecks[0].kind, 'LOST_TASK', 'CRITICAL first');
  assert.ok(rep.pipeline.per_task['BN7-T99'].invalid_shape === 2);
});

test('WS703 improvement loop: bottlenecks -> work order -> Batch Engine -> DONE_VERIFIED', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- bad `cmd: true`\n');
  const r1 = await runBatch({
    ledgerPath, executor: async () => ({ ok: false, reason: 'BOOM' }),
    concurrency: 1, maxAttempts: 2, backoffMs: () => 10, evidenceRoot: dir,
  });
  assert.equal(r1.stats.failed, 1);
  const rep = evaluateBatchFile(ledgerPath);
  assert.ok(rep.bottlenecks.some((b) => b.kind === 'FAILED_TASK'));
  const wo = generateImprovementWorkOrder(rep.bottlenecks, { sourceBatchId: 'T703' });
  assert.equal(wo.batch_id, 'IMP-T703');
  assert.match(wo.markdown, /Root-cause and fix failed task/);
  const impLedger = path.join(dir, 'improvement-ledger.json');
  createBatchLedger(impLedger, { batchId: wo.batch_id, requirements: wo.requirements, tasks: wo.tasks });
  const r2 = await runBatch({ ledgerPath: impLedger, executor: artifactExecutor(dir), concurrency: 2, evidenceRoot: dir });
  assert.equal(r2.verification.conclusion, 'DONE_VERIFIED', JSON.stringify(r2.verification.gaps));
  assert.equal(verifyBatch(impLedger).conclusion, 'DONE_VERIFIED');
});

test('WS703 passive model learning: experiences extracted, proposal guarded (minRuns + NOT_GRANTED)', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n- b `cmd: true`\n- c `cmd: true`\n- d `cmd: true`\n');
  await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 2, evidenceRoot: dir });
  const ledger = loadBatchLedger(ledgerPath);
  const modelOf = (task) => (task.task_id.endsWith('T04') ? 'prov/other' : 'prov/fast');
  const { entries, skipped } = extractExperiences(ledger, { modelOf });
  assert.equal(skipped.length, 0);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].quality, 'VERIFIED');
  const small = learnModelIntelligence(entries, {});
  assert.equal(small.summary.byModel['prov/fast'].verified, 3);
  assert.equal(small.policy_proposal.authorization.decision, 'NOT_GRANTED');
  // prov/fast has 3 VERIFIED runs >= minRuns 3 -> preferred; prov/other (1 run) never preferred.
  assert.deepEqual(small.policy_proposal.policy.LIGHT.preferred, ['prov/fast']);
  const guarded = learnModelIntelligence(entries.slice(0, 2), { minRuns: 3 });
  assert.equal(guarded.policy_proposal.policy.LIGHT, undefined, 'small samples never become policy');
});

test('WS703 registry cross-check flags unregistered model attribution', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n');
  mutate(ledgerPath, (l) => { l.tasks[0].model_ref = 'mystery/model-x'; });
  await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 1, evidenceRoot: dir });
  const rep = buildEvaluationReport({
    ledgerPath,
    registry: [{ provider: 'prov', model_id: 'known' }],
  });
  assert.deepEqual(rep.models.registry_check.unregistered, ['mystery/model-x']);
  assert.ok(rep.bottlenecks.some((b) => b.kind === 'UNREGISTERED_MODEL' && b.subject === 'mystery/model-x'));
});

test('WS703 recovery compatibility: torn event line tolerated, recovered batch evaluates clean', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n- b depends on R1 `cmd: true`\n');
  // Craft a stale CLAIMED task (crashed worker), then resume like WS702.
  const board = openBatchBoard(ledgerPath);
  board.claim('T703-T01', { owner: 'dead-worker', machine: 'MACBOX', leaseMs: 1 });
  await sleep(30);
  const resumed = await resumeBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 1, evidenceRoot: dir });
  assert.equal(resumed.run.verification.conclusion, 'DONE_VERIFIED');
  // Simulate a torn final event line (power loss mid-append).
  fs.appendFileSync(batchEventsPath(ledgerPath), '{"ts":"2026-01-01T00:00:00Z","event":"TASK_DO');
  const rep = evaluateBatchFile(ledgerPath);
  assert.equal(rep.conclusion, 'EVALUATED');
  assert.ok(rep.source.malformed_event_lines >= 1, 'torn line counted, not fatal');
  assert.ok(rep.pipeline.recoveries_total >= 1, 'recovery events visible to evaluation');
  assert.equal(rep.dimensions.quality.score, 100);
});

test('WS703 missing ledger fails closed (BLOCKED report, CLI exit 1) without throwing', (t) => {
  const dir = tmpDir(t);
  const rep = evaluateBatchFile(path.join(dir, 'nope.json'));
  assert.equal(rep.conclusion, 'BLOCKED');
  assert.equal(rep.overall, null);
  const cli = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'evaluate', path.join(dir, 'nope.json')], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
});

test('WS703 CLI evaluate: summary + --out/--workorder artifacts, ledger untouched', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, HEALTHY);
  await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 2, evidenceRoot: dir });
  const before = fs.readFileSync(ledgerPath);
  const outFile = path.join(dir, 'eval.json');
  const woFile = path.join(dir, 'improvement.md');
  const cli = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'evaluate', ledgerPath, '--out', outFile, '--workorder', woFile], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  const summary = JSON.parse(cli.stdout);
  assert.equal(summary.conclusion, 'EVALUATED');
  assert.ok(summary.overall.score >= 90);
  assert.ok(summary.dimensions.quality === 100);
  const full = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  assert.equal(full.schema, 'cai-evaluation-report-v1');
  assert.match(fs.readFileSync(woFile, 'utf8'), /Improvement tasks from batch/);
  assert.deepEqual(fs.readFileSync(ledgerPath), before, 'CLI evaluate must not mutate the ledger');
});

test('WS703 pipeline metrics from fabricated events: durations, p50 band, per-task counters', () => {
  const pipeline = evaluatePipeline([
    { ts: '2026-01-01T00:00:00.000Z', event: 'TASK_CLAIMED', task_id: 'A', attempt: 1 },
    { ts: '2026-01-01T00:00:10.000Z', event: 'TASK_DONE', task_id: 'A' },
    { ts: '2026-01-01T00:00:20.000Z', event: 'TASK_CLAIMED', task_id: 'B', attempt: 1 },
    { ts: '2026-01-01T00:20:20.000Z', event: 'TASK_DONE', task_id: 'B' },
  ]);
  assert.equal(pipeline.durations_ms.n, 2);
  assert.equal(pipeline.durations_ms.p50, 10000);
  assert.equal(pipeline.durations_ms.max, 1200000);
  assert.equal(pipeline.per_task.A.last_duration_ms, 10000);
  const slow = scoreTask({ task_id: 'B', state: 'DONE_VERIFIED', attempt_count: 1, evidence: [{ sha256: 'a'.repeat(64) }], file_ownership: [], final_result: {} }, { durationMs: 1200000 });
  assert.equal(slow.dimensions.performance, 25);
  void detectBottlenecks;
});

test('WS703 wiring + governance: tier manifest, CLI, protected invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  assert.match(cli, /cmd === 'evaluate'/);
  assert.match(cli, /evaluateBatchFile/);
  const eng = fs.readFileSync(path.join(PC, 'evaluation-engine.mjs'), 'utf8');
  assert.match(eng, /SCORE_RULES/);
  assert.match(eng, /detectBottlenecks/);
  assert.match(eng, /generateImprovementWorkOrder/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  assert.ok(handoff.includes("'m0.5/project-control/evaluation-engine.mjs'"), 'evaluation module must be in HANDOFF_TIERS.mvp');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
});

test('WS806 improvement contract: bottleneck subject ownership carried exactly, never guessed', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- bad files: out/fix.txt `cmd: true`\n');
  await runBatch({
    ledgerPath, executor: async () => ({ ok: false, reason: 'BOOM' }),
    concurrency: 1, maxAttempts: 1, backoffMs: () => 5, evidenceRoot: dir,
  });
  const rep = evaluateBatchFile(ledgerPath);
  const failedB = rep.bottlenecks.find((b) => b.kind === 'FAILED_TASK');
  assert.ok(failedB, 'expected a FAILED_TASK bottleneck');
  assert.match(rep.improvement_workorder.markdown, /files: out\/fix\.txt/, 'report wiring must carry the exact ownership declaration');
  const wo = generateImprovementWorkOrder(rep.bottlenecks, { sourceBatchId: 'T806', ownershipBySubject: new Map([[failedB.subject, ['out/fix.txt']]]) });
  assert.deepEqual(wo.tasks[0].file_ownership, ['out/fix.txt']);
  const bare = generateImprovementWorkOrder(rep.bottlenecks, { sourceBatchId: 'T806' });
  assert.deepEqual(bare.tasks[0].file_ownership, [], 'no mapping -> no guessed ownership (backward compatible)');
});
