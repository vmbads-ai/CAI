// WS758: acceptance verifier độc lập — DONE_VERIFIED không chỉ dựa exit 0 của model.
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
  dispatchCreatedTask, executeLeasedTask, createAcceptanceVerifier,
} from '../local-task-dispatch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha = (abs) => crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');

function seed(t, taskId = 'AV-1') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws758-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: taskId, description: 'Write solution file', acceptance_criteria: 'Verifier passes',
    task_class: 'LIGHT', request_id: `req-${taskId}`, idempotency_key: `idem-${taskId}`,
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: [`artifacts/${taskId}-solution.mjs`],
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace) };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-av-1',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
async function claimed(t, taskId = 'AV-1') {
  const s = seed(t, taskId);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId, workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  return { ...s, lease: d.dispatch.lease };
}
const fakeExecutor = (content) => async (task, { workspace }) => {
  const rel = `artifacts/${task.task_id}-solution.mjs`;
  const abs = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return {
    ok: true, evidence: [{ path: rel, sha256: sha(abs) }],
    outputs: [`artifact:${rel}`], tests: [{ name: 'opencode-exit-0', ok: true }],
    telemetry: { provider: 'opencode', model_id: 'x-free', model_version: 'opencode-cli', stage: 'execute', cost_class: 'FREE', tokens_in: 1, tokens_out: 1, retry_count: 0 },
  };
};

test('WS758 verifier unit: pass/fail/timeout/spawn-error/command-required', async (t) => {
  const { workspace } = seed(t);
  const pass = createAcceptanceVerifier({ workspacePath: workspace, command: process.execPath, args: ['-e', 'process.exit(0)'] });
  assert.equal((await pass()).ok, true);
  const fail = createAcceptanceVerifier({ workspacePath: workspace, command: process.execPath, args: ['-e', 'process.exit(3)'] });
  assert.deepEqual((await fail()).reasons, ['ACCEPTANCE_VERIFIER_EXIT_3']);
  const slow = createAcceptanceVerifier({ workspacePath: workspace, command: process.execPath, args: ['-e', 'setTimeout(()=>{},10000)'], timeoutMs: 300 });
  assert.deepEqual((await slow()).reasons, ['ACCEPTANCE_VERIFIER_TIMEOUT']);
  const missing = createAcceptanceVerifier({ workspacePath: workspace, command: 'cai-no-such-binary-xyz' });
  assert.deepEqual((await missing()).reasons, ['ACCEPTANCE_VERIFIER_SPAWN_ERROR']);
  assert.throws(() => createAcceptanceVerifier({ workspacePath: workspace, command: '' }), /ACCEPTANCE_VERIFIER_COMMAND_REQUIRED/);
});

test('WS758 executor ok nhưng verifier fail -> VERIFY_FAILED, không DONE_VERIFIED; verifier pass -> DONE', async (t) => {
  const a = await claimed(t, 'AV-FAIL');
  const badVerifier = createAcceptanceVerifier({
    workspacePath: a.workspace, command: process.execPath,
    args: ['-e', "const fs=require('fs');process.exit(fs.readFileSync('artifacts/AV-FAIL-solution.mjs','utf8').includes('42')?0:1)"],
  });
  const r1 = await executeLeasedTask({
    workspacePath: a.workspace, taskId: 'AV-FAIL', workerId: 'worker-a',
    leaseId: a.lease.leaseId, fencingToken: a.lease.fencingToken,
    executor: fakeExecutor('export const answer = 0;\n'), verifier: badVerifier,
    executionRequestId: 'exec-av-fail',
  });
  assert.equal(r1.ok, false);
  assert.equal(r1.error.code, 'VERIFY_FAILED');
  assert.ok(r1.execution.verify_reasons.includes('ACCEPTANCE_VERIFIER_EXIT_1'));
  assert.notEqual(r1.execution.board_state, 'DONE_VERIFIED');

  const b = await claimed(t, 'AV-PASS');
  const goodVerifier = createAcceptanceVerifier({
    workspacePath: b.workspace, command: process.execPath,
    args: ['-e', "const fs=require('fs');process.exit(fs.readFileSync('artifacts/AV-PASS-solution.mjs','utf8').includes('42')?0:1)"],
  });
  const r2 = await executeLeasedTask({
    workspacePath: b.workspace, taskId: 'AV-PASS', workerId: 'worker-a',
    leaseId: b.lease.leaseId, fencingToken: b.lease.fencingToken,
    executor: fakeExecutor('export const answer = 42;\n'), verifier: goodVerifier,
    executionRequestId: 'exec-av-pass',
  });
  assert.equal(r2.ok, true, JSON.stringify(r2.error || {}));
  assert.equal(r2.execution.board_state, 'DONE_VERIFIED');
});

test('WS758 CLI: --opencode-executor thiếu --verify-command bị từ chối trước spawn; fixture+verify pass -> DONE', async (t) => {
  const { workspace, lease } = await claimed(t, 'AV-CLI');
  const cli = path.join(ROOT, 'm0.5/project-control/local-task-dispatch.mjs');
  const base = [cli, 'execute', '--workspace', workspace, '--task-id', 'AV-CLI',
    '--worker', 'worker-a', '--lease-id', lease.leaseId,
    '--fencing-token', String(lease.fencingToken), '--fixture-allow', '--json'];
  const denied = spawnSync(process.execPath,
    [...base, '--opencode-executor', '--model', 'opencode/deepseek-v4.1-flash-free'],
    { encoding: 'utf8' });
  assert.equal(denied.status, 2);
  assert.match(denied.stderr, /ACCEPTANCE_VERIFIER_REQUIRED/);

  const ok = spawnSync(process.execPath,
    [...base, '--fixture-executor', '--verify-command', process.execPath,
      '--verify-arg', '-e', '--verify-arg', 'process.exit(0)'],
    { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).board_state, 'DONE_VERIFIED');
});
