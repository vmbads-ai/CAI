// WS767: telemetry theo stage plan/review/execute cho executor OpenCode.
// Stage do operator khai (allowlist đóng), ràng buộc core_bound; stage lạ
// hoặc executor tự đổi nhãn stage -> fail-closed, không nuôi khuyến nghị.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import {
  dispatchCreatedTask, executeLeasedTask, buildTelemetryReport,
  createOpenCodeExecutor, validateExecutorStage, EXECUTOR_STAGES,
} from '../local-task-dispatch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MODEL = 'opencode/deepseek-v4.1-flash-free';

function seed(t, taskId) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws767-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: taskId, description: 'Review this function for bugs',
    acceptance_criteria: 'Findings listed', task_class: 'LIGHT',
    request_id: `req-${taskId}`, idempotency_key: `idem-${taskId}`,
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: ['artifacts/'],
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace) };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-ws767',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
async function claimed(t, taskId) {
  const s = seed(t, taskId);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId, workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  return { ...s, lease: d.dispatch.lease };
}
function fakeSpawn(captured) {
  return (command, args, opts) => {
    captured.args = args; captured.cwd = opts.cwd;
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', '{"usage":{"input":11,"output":7}}\n');
      child.emit('close', 0);
    });
    return child;
  };
}

test('WS767 validateExecutorStage: allowlist đóng, mặc định execute', () => {
  assert.deepEqual([...EXECUTOR_STAGES], ['plan', 'review', 'execute']);
  assert.equal(validateExecutorStage().stage, 'execute');
  assert.equal(validateExecutorStage('review').stage, 'review');
  assert.equal(validateExecutorStage('PLAN').stage, 'plan');
  assert.equal(validateExecutorStage('deploy').ok, false);
  assert.equal(validateExecutorStage('review;rm').ok, false);
  assert.throws(() => createOpenCodeExecutor({ model: MODEL, stage: 'deploy' }), /EXECUTOR_STAGE_INVALID/);
});

test('WS767 stage review: prompt review-only + telemetry core_bound stage=review', async (t) => {
  const { workspace, lease } = await claimed(t, 'REV-1');
  const captured = {};
  const executor = createOpenCodeExecutor({ model: MODEL, stage: 'review', spawnImpl: fakeSpawn(captured) });
  const r = await executeLeasedTask({
    workspacePath: workspace, taskId: 'REV-1', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken,
    executor, executionRequestId: 'exec-rev-1',
    expectedTelemetry: { provider: 'opencode', model_id: 'deepseek-v4.1-flash-free', cost_class: 'FREE', stage: 'review' },
  });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(r.execution.board_state, 'DONE_VERIFIED');
  const prompt = captured.args[captured.args.length - 1];
  assert.match(prompt, /Stage: review\. Review .* do not modify code files/);
  const tel = r.execution.final_report.telemetry;
  assert.equal(tel.stage, 'review');
  assert.equal(tel.provenance, 'core_bound');
  const rep = buildTelemetryReport({ workspacePath: workspace, recommend: true, stage: 'review' });
  assert.equal(rep.ok, true, JSON.stringify(rep.error || {}));
  const group = rep.report.by_model_stage.find(g => g.stage === 'review');
  assert.ok(group, 'review group must exist');
  assert.equal(group.completed, 1);
  assert.equal(group.verified_attempts, 1);
  // 1 mẫu < sàn cứng 5: không khuyến nghị vội cho stage mới.
  assert.equal(rep.report.routing_recommendation.by_stage[0].status, 'INSUFFICIENT_SAMPLES');
});

test('WS767 executor tự đổi nhãn stage so với expected -> fail-closed', async (t) => {
  const { workspace, lease } = await claimed(t, 'REV-2');
  const executor = createOpenCodeExecutor({ model: MODEL, stage: 'review', spawnImpl: fakeSpawn({}) });
  const r = await executeLeasedTask({
    workspacePath: workspace, taskId: 'REV-2', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken,
    executor, executionRequestId: 'exec-rev-2',
    expectedTelemetry: { provider: 'opencode', model_id: 'deepseek-v4.1-flash-free', cost_class: 'FREE', stage: 'plan' },
  });
  assert.notEqual(r.execution?.board_state, 'DONE_VERIFIED');
  const text = JSON.stringify(r);
  assert.match(text, /TELEMETRY_IDENTITY_MISMATCH:stage/);
});

test('WS767 CLI --stage lạ bị từ chối trước spawn; --stage không có opencode-executor cũng vậy', async (t) => {
  const { workspace } = seed(t, 'REV-3');
  const cli = path.join(ROOT, 'm0.5/project-control/local-task-dispatch.mjs');
  const base = ['execute', '--workspace', workspace, '--task-id', 'REV-3', '--worker', 'worker-a',
    '--lease-id', 'lease-x', '--fencing-token', '1'];
  const bad = spawnSync(process.execPath, [cli, ...base, '--opencode-executor', '--model', MODEL,
    '--verify-command', 'true', '--stage', 'deploy'], { encoding: 'utf8' });
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.match(bad.stderr, /EXECUTOR_STAGE_INVALID/);
  const noExec = spawnSync(process.execPath, [cli, ...base, '--fixture-executor', '--stage', 'review'], { encoding: 'utf8' });
  assert.equal(noExec.status, 2, noExec.stdout + noExec.stderr);
  assert.match(noExec.stderr, /STAGE_REQUIRES_OPENCODE_EXECUTOR/);
});

test('WS767 khuyến nghị không bao giờ chọn model 0 lượt hoàn thành', async () => {
  const { buildRoutingRecommendation } = await import('../local-task-dispatch.mjs');
  const group = (model, completed) => ({
    key: `opencode/${model}@opencode-cli#plan`, provider: 'opencode', model_id: model,
    model_version: 'opencode-cli', stage: 'plan', cost_classes: { FREE: 5 },
    attempts: 5, completed, failed: 5 - completed, success_rate: completed / 5,
    duration_ms_avg: 2000, tokens_in_total: 0, tokens_out_total: 0,
    owner_interventions: 0, verified_attempts: 5,
  });
  const dead = buildRoutingRecommendation([group('a-free', 0), group('b-free', 0)], { stage: 'plan' });
  assert.equal(dead.by_stage[0].status, 'NO_SUCCESSFUL_CANDIDATE');
  assert.equal(dead.by_stage[0].recommended, null);
  assert.ok(dead.by_stage[0].excluded.every(x => x.reasons.includes('NO_COMPLETED_ATTEMPTS')));
  const alive = buildRoutingRecommendation([group('a-free', 0), group('b-free', 3)], { stage: 'plan' });
  assert.equal(alive.by_stage[0].status, 'RECOMMENDED');
  assert.equal(alive.by_stage[0].recommended.model_id, 'b-free');
});
