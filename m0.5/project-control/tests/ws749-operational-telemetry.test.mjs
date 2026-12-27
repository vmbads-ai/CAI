// WS749: telemetry vận hành thật từ execution -> audit/final report ->
// tổng hợp mvp:telemetry. PAID fail-closed, không benchmark riêng.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import {
  dispatchCreatedTask, executeLeasedTask, buildTelemetryReport, sanitizeTelemetry,
} from '../local-task-dispatch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function seed(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws749-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: 'TEL-1', description: 'Telemetry task', acceptance_criteria: 'Done with telemetry',
    task_class: 'LIGHT', request_id: 'req-tel-1', idempotency_key: 'idem-tel-1',
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: ['docs/LOCAL-MVP-HANDOFF.md'],
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace) };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-tel-1',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
async function claimed(t) {
  const s = seed(t);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'TEL-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  return { ...s, lease: d.dispatch.lease };
}
const executorWith = (telemetry) => async (task, { workspace }) => {
  const rel = `artifacts/${task.task_id}-result.txt`;
  const abs = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'done\n');
  return {
    ok: true, evidence: [{ path: rel, sha256: sha256File(abs) }],
    outputs: [`artifact:${rel}`],
    tests: [{ name: 'unit', ok: true }, { name: 'lint', ok: true }],
    telemetry,
  };
};
const run = (workspace, lease, telemetry, id) => executeLeasedTask({
  workspacePath: workspace, taskId: 'TEL-1', workerId: 'worker-a',
  leaseId: lease.leaseId, fencingToken: lease.fencingToken,
  executor: executorWith(telemetry), executionRequestId: id,
});

test('WS749 telemetry FREE vào final report + tổng hợp theo model/stage', async (t) => {
  const { workspace, lease } = await claimed(t);
  const r = await run(workspace, lease, {
    provider: 'vaaya', model_id: 'vaaya-free', model_version: '1', stage: 'execute',
    cost_class: 'FREE', tokens_in: 120, tokens_out: 30, retry_count: 1,
    prompt: 'must not be stored',
  }, 'exec-tel-1');
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  const tel = r.execution.final_report.telemetry;
  assert.equal(tel.provider, 'vaaya');
  assert.equal(tel.cost_class, 'FREE');
  assert.equal(tel.tokens_in, 120);
  assert.equal(tel.tests_passed, 2);
  assert.equal(JSON.stringify(tel).includes('must'), false);
  const rep = buildTelemetryReport({ workspacePath: workspace });
  assert.equal(rep.ok, true, JSON.stringify(rep.error || {}));
  assert.equal(rep.report.attempts, 1);
  const g = rep.report.by_model_stage[0];
  assert.equal(g.key, 'vaaya/vaaya-free@1#execute');
  assert.equal(g.completed, 1);
  assert.equal(g.success_rate, 1);
  assert.equal(g.tokens_in_total, 120);
  assert.equal(g.tokens_out_total, 30);
  assert.equal(g.retry_total, 1);
  assert.equal(rep.report.audit.verified, true);
});

test('WS749 cost_class PAID -> verify fail-closed, telemetry vẫn ghi audit FAILED', async (t) => {
  const { workspace, lease } = await claimed(t);
  const r = await run(workspace, lease, {
    provider: 'paidco', model_id: 'm1', model_version: '1', cost_class: 'PAID',
  }, 'exec-tel-paid');
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'VERIFY_FAILED');
  assert.ok(r.execution.verify_reasons.includes('TELEMETRY_PAID_COST_CLASS'));
  const rep = buildTelemetryReport({ workspacePath: workspace });
  assert.equal(rep.report.by_model_stage[0].failed, 1);
  assert.equal(rep.report.by_model_stage[0].cost_classes.PAID, 1);
});

test('WS749 thiếu telemetry -> UNKNOWN trung thực, không bịa model', async (t) => {
  const { workspace, lease } = await claimed(t);
  const r = await run(workspace, lease, undefined, 'exec-tel-none');
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(r.execution.final_report.telemetry.provider, null);
  assert.equal(r.execution.final_report.telemetry.cost_class, 'UNKNOWN');
  const rep = buildTelemetryReport({ workspacePath: workspace });
  assert.equal(rep.report.by_model_stage[0].key, 'unknown/unknown@unknown#execute');
});

test('WS749 sanitize: token count âm/provider lạ -> lỗi mã hóa', () => {
  const bad = sanitizeTelemetry({ provider: 'bad provider!', tokens_in: -1, cost_class: 'MAYBE' });
  assert.ok(bad.errors.includes('TELEMETRY_INVALID_PROVIDER'));
  assert.ok(bad.errors.includes('TELEMETRY_INVALID_TOKENS_IN'));
  assert.ok(bad.errors.includes('TELEMETRY_INVALID_COST_CLASS'));
  assert.equal(bad.telemetry.cost_class, 'UNKNOWN');
});

test('WS749 CLI mvp:telemetry + fixture executor ghi telemetry FREE', async (t) => {
  const { workspace, lease } = await claimed(t);
  const cli = path.join(ROOT, 'm0.5/project-control/local-task-dispatch.mjs');
  const ex = spawnSync(process.execPath, [cli, 'execute', '--workspace', workspace,
    '--task-id', 'TEL-1', '--worker', 'worker-a', '--lease-id', lease.leaseId,
    '--fencing-token', String(lease.fencingToken), '--fixture-executor', '--json'],
    { encoding: 'utf8' });
  assert.equal(ex.status, 0, ex.stderr);
  assert.equal(JSON.parse(ex.stdout).final_report.telemetry.provider, 'fixture');
  const tel = spawnSync(process.execPath, [cli, 'telemetry', '--workspace', workspace, '--json'],
    { encoding: 'utf8' });
  assert.equal(tel.status, 0, tel.stderr);
  const report = JSON.parse(tel.stdout);
  assert.equal(report.attempts, 1);
  assert.equal(report.by_model_stage[0].cost_classes.FREE, 1);
});
