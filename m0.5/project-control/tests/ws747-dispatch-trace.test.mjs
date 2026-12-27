// WS747: CREATED -> Core Runtime claim/dispatch có ALLOW thật + trace đầu-cuối.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import { dispatchCreatedTask, buildTraceReport, validateAllow, redact, DISPATCH_AUDIT_DIRNAME } from '../local-task-dispatch.mjs';
import { verifyIntentAuditStore } from '../dispatch-intent-audit.mjs';
import { TaskBoard } from '../task-board.mjs';

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws747-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function seed(t, over = {}) {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: 'DISP-1', description: 'Dispatch task', acceptance_criteria: 'Claimed with ALLOW',
    task_class: 'LIGHT', request_id: 'req-disp-1', idempotency_key: 'idem-disp-1',
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: ['docs/LOCAL-MVP-HANDOFF.md'], ...over,
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace), submission: r.submission };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-test-1',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});

test('WS747 default authorizer NOT_GRANTED: dispatch denied, task stays CREATED, audit logged', async (t) => {
  const { workspace } = seed(t);
  const r = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-a' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'AUTHORIZATION_NOT_GRANTED');
  const row = new TaskBoard(path.join(workspace, 'TASK-LEDGER.json')).load().tasks[0];
  assert.equal(row.state, 'CREATED');
  assert.equal(row.owner, null);
  const v = verifyIntentAuditStore(path.join(workspace, DISPATCH_AUDIT_DIRNAME));
  assert.equal(v.ok, true);
  assert.equal(v.record_count, 2);
});

test('WS747 ALLOW thật ràng buộc đúng: claim CLAIMED + lease + trace giữ nguyên', async (t) => {
  const { workspace, submission } = seed(t);
  const r = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(r.dispatch.board_state, 'CLAIMED');
  assert.equal(r.dispatch.trace_id, submission.trace_id);
  assert.equal(r.dispatch.authorization.decision_id, 'dec-test-1');
  assert.ok(r.dispatch.lease.leaseId);
  assert.equal(r.dispatch.audit.verified, true);
  const row = new TaskBoard(path.join(workspace, 'TASK-LEDGER.json')).load().tasks[0];
  assert.equal(row.state, 'CLAIMED');
  assert.equal(row.owner, 'worker-a');
  assert.ok(row.history.some(h => h.event === 'DISPATCHED'));
});

test('WS747 ALLOW sai ràng buộc/hết hạn/thiếu decision_id đều fail-closed', async (t) => {
  const { workspace } = seed(t);
  for (const bad of [
    (req) => ({ ...allowFor(req), task_id: 'OTHER' }),
    (req) => ({ ...allowFor(req), trace_id: 'trace_other' }),
    (req) => ({ ...allowFor(req), expires_at: new Date(Date.now() - 1000).toISOString() }),
    (req) => { const a = allowFor(req); delete a.decision_id; return a; },
    () => ({ decision: 'DENY' }),
  ]) {
    const r = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'w', authorizeDispatch: bad });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'AUTHORIZATION_NOT_GRANTED');
  }
  // WS756 P0-6: ALLOW không ràng buộc/không hạn bị từ chối (trước đây chấp nhận).
  assert.equal(validateAllow({ decision: 'ALLOW', decision_id: 'd' }, { requestId: 'r', taskId: 't', traceId: 'tr' }).ok, false);
  const row = new TaskBoard(path.join(workspace, 'TASK-LEDGER.json')).load().tasks[0];
  assert.equal(row.state, 'CREATED');
});

test('WS747 replay dispatch request_id fail-closed; dispatch lần hai bị chặn state', async (t) => {
  const { workspace } = seed(t);
  const first = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-a', authorizeDispatch: allowFor, dispatchRequestId: 'dispatch-req-1' });
  assert.equal(first.ok, true);
  const replay = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-b', authorizeDispatch: allowFor, dispatchRequestId: 'dispatch-req-1' });
  assert.equal(replay.ok, false);
  assert.equal(replay.error.code, 'DUPLICATE_REQUEST_ID');
  const second = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-b', authorizeDispatch: allowFor });
  assert.equal(second.ok, false);
  assert.equal(second.error.code, 'TASK_NOT_DISPATCHABLE');
});

test('WS747 trace report đầu-cuối: intake -> authorization -> dispatch -> board, integrity OK, redact secret', async (t) => {
  const { workspace, submission } = seed(t);
  await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-a' });
  await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  const r = buildTraceReport({ workspacePath: workspace, taskId: 'DISP-1' });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(r.report.integrity_ok, true);
  assert.equal(r.report.tasks[0].state, 'CLAIMED');
  assert.equal(r.report.tasks[0].trace_id, submission.trace_id);
  const stages = r.report.timeline.map(e => e.stage);
  assert.ok(stages.includes('INTAKE'));
  assert.ok(stages.includes('AUTHORIZATION'));
  assert.ok(stages.includes('DISPATCH_RESULT'));
  assert.ok(stages.includes('BOARD'));
  assert.equal(r.report.audit.intake.verified, true);
  assert.equal(r.report.audit.dispatch.verified, true);
  assert.deepEqual(r.report.audit.dispatch.unknown_needs_reconcile, []);
  assert.equal(redact({ api_key: 'sk-' + '1234567890abcdef', note: 'Bearer ' + 'abcdefgh12345678' }).api_key, '[REDACTED]');
  assert.match(redact('token=' + 'abcdefgh12345678'), /REDACTED/);
});

test('WS747 tamper dispatch audit -> trace integrity false', async (t) => {
  const { workspace } = seed(t);
  await dispatchCreatedTask({ workspacePath: workspace, taskId: 'DISP-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  const file = path.join(workspace, DISPATCH_AUDIT_DIRNAME, 'dispatch-intent-audit.jsonl');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const rec = JSON.parse(lines[0]);
  rec.meta.authorization_decision = 'ALLOW_TAMPERED';
  lines[0] = JSON.stringify(rec);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const r = buildTraceReport({ workspacePath: workspace, taskId: 'DISP-1' });
  assert.equal(r.report.integrity_ok, false);
  assert.equal(r.report.audit.dispatch.verified, false);
});
