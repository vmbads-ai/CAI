// WS750: executor thật OpenCode qua Core Runtime, model FREE fail-closed.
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
  createOpenCodeExecutor, validateFreeModel,
} from '../local-task-dispatch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function seed(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws750-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: 'OC-1', description: 'OpenCode task', acceptance_criteria: 'Done verified',
    task_class: 'LIGHT', request_id: 'req-oc-1', idempotency_key: 'idem-oc-1',
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: ['docs/LOCAL-MVP-HANDOFF.md'],
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace) };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-oc-1',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
async function claimed(t) {
  const s = seed(t);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'OC-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  return { ...s, lease: d.dispatch.lease };
}
function fakeSpawn(captured, { exit = 0, stdout = '{"usage":{"input":10,"output":5}}\n' } = {}) {
  return (command, args, opts) => {
    captured.command = command; captured.args = args; captured.cwd = opts.cwd;
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', stdout);
      child.emit('close', exit);
    });
    return child;
  };
}

test('WS750 validateFreeModel: -free/allowlist qua, UNKNOWN cost bị từ chối', () => {
  assert.equal(validateFreeModel('opencode/nemotron-3.5-lightning-free').ok, true);
  assert.equal(validateFreeModel('malibu/glm-5.3-flash-uncensored', ['malibu/glm-5.3-flash-uncensored']).ok, true);
  assert.equal(validateFreeModel('openai/gpt-5').reason, 'MODEL_COST_UNKNOWN_DENIED');
  assert.equal(validateFreeModel('not-a-model').reason, 'MODEL_FORMAT_INVALID');
  // WS778: Mistral bi loai khoi OpenCode ke ca -free/allowlist.
  assert.equal(validateFreeModel('mistral/ministral-3-8b-free').reason, 'MODEL_PROVIDER_DENIED_MISTRAL');
  assert.equal(validateFreeModel('ovh/mistral-small-3.2', ['ovh/mistral-small-3.2']).reason, 'MODEL_PROVIDER_DENIED_MISTRAL');
  assert.throws(() => createOpenCodeExecutor({ model: 'openai/gpt-5' }), /MODEL_COST_UNKNOWN_DENIED/);
});

test('WS750 OpenCode executor dưới lease: evidence + telemetry FREE + không --auto', async (t) => {
  const { workspace, lease } = await claimed(t);
  const captured = {};
  const executor = createOpenCodeExecutor({
    model: 'opencode/nemotron-3.5-lightning-free', spawnImpl: fakeSpawn(captured),
  });
  const r = await executeLeasedTask({
    workspacePath: workspace, taskId: 'OC-1', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken,
    executor, executionRequestId: 'exec-oc-1',
  });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(r.execution.board_state, 'DONE_VERIFIED');
  assert.equal(captured.cwd, workspace);
  assert.ok(captured.args.includes('--archived'));
  assert.ok(captured.args.includes('--standalone'), 'WS799 private server ke thua env');
  assert.equal(captured.args.includes('--auto'), false);
  const tel = r.execution.final_report.telemetry;
  assert.equal(tel.provider, 'opencode');
  assert.equal(tel.cost_class, 'FREE');
  assert.equal(tel.tokens_in, 10);
  assert.equal(tel.tokens_out, 5);
  const rep = buildTelemetryReport({ workspacePath: workspace });
  assert.equal(rep.report.by_model_stage[0].completed, 1);
});

test('WS750 OpenCode exit khác 0 -> FAILED fail-closed, không complete', async (t) => {
  const { workspace, lease } = await claimed(t);
  const executor = createOpenCodeExecutor({
    model: 'opencode/nemotron-3.5-lightning-free',
    spawnImpl: fakeSpawn({}, { exit: 3, stdout: '' }),
  });
  const r = await executeLeasedTask({
    workspacePath: workspace, taskId: 'OC-1', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken,
    executor, executionRequestId: 'exec-oc-fail',
  });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'EXECUTION_FAILED');
});

test('WS750 CLI --opencode-executor model UNKNOWN cost -> từ chối trước spawn', async (t) => {
  const { workspace, lease } = await claimed(t);
  const cli = path.join(ROOT, 'm0.5/project-control/local-task-dispatch.mjs');
  const r = spawnSync(process.execPath, [cli, 'execute', '--workspace', workspace,
    '--task-id', 'OC-1', '--worker', 'worker-a', '--lease-id', lease.leaseId,
    '--fencing-token', String(lease.fencingToken),
    '--opencode-executor', '--model', 'openai/gpt-5', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /MODEL_COST_UNKNOWN_DENIED/);
});
