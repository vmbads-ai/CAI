// WS746 intake gate: Task Intake -> Authorization/Governance -> Core Runtime
// staging, with hash-chained intent/result audit, trace_id, idempotency and
// manifest evidence. Reuses WS573 validation, WS574 isolated submit and the
// existing dispatch-intent-audit store; dispatch remains NOT_GRANTED.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateLocalTaskInput, buildLocalTaskPreview } from '../local-task-intake.mjs';
import { submitLocalTaskFile, INTAKE_AUDIT_DIRNAME, INTAKE_MANIFEST_SCHEMA } from '../local-task-submit.mjs';
import { verifyIntentAuditStore, reconcileIntentAuditStore } from '../dispatch-intent-audit.mjs';
import { TaskBoard } from '../task-board.mjs';

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws746-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const task = (over = {}) => ({
  task_id: 'GATE-1',
  description: 'Gate staging task',
  acceptance_criteria: 'Staged CREATED with trace and manifest',
  task_class: 'LIGHT',
  request_id: 'req-gate-1',
  idempotency_key: 'idem-gate-1',
  approval_ref: 'owner-bundle-2026-12-23',
  file_ownership: ['docs/LOCAL-MVP-HANDOFF.md'],
  ...over,
});
function writeTask(dir, name, obj) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(obj));
  return file;
}
const shaFile = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('WS746 preview carries trace fields and approval_ref is provenance, not a grant', () => {
  const checked = validateLocalTaskInput(task());
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  const preview = buildLocalTaskPreview(checked.task, '/tmp/task.json');
  assert.equal(preview.trace.request_id, 'req-gate-1');
  assert.equal(preview.trace.idempotency_key, 'idem-gate-1');
  assert.equal(preview.trace.approval_ref, 'owner-bundle-2026-12-23');
  assert.deepEqual(preview.task.file_ownership, ['docs/LOCAL-MVP-HANDOFF.md']);
  assert.equal(preview.authorization.granted, false);
  assert.equal(preview.authorization.decision, 'NOT_GRANTED');
  assert.match(preview.planned_steps.join('\n'), /intake gate/);
  assert.match(preview.planned_steps.join('\n'), /approval_ref is provenance only/);
});

test('WS746 invalid trace/file_ownership values fail closed at intake', () => {
  for (const over of [
    { request_id: 'bad id with spaces' },
    { idempotency_key: '-leading-dash' },
    { approval_ref: 'x'.repeat(200) },
    { file_ownership: ['/etc/passwd'] },
    { file_ownership: ['../escape.md'] },
    { file_ownership: ['docs/a.md', 'docs/a.md'] },
  ]) {
    const checked = validateLocalTaskInput(task(over));
    assert.equal(checked.ok, false, JSON.stringify(over));
  }
});

test('WS746 submit stages CREATED with trace, manifest hashes and verified audit chain', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const file = writeTask(base, 'task.json', task());
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  const s = r.submission;
  assert.equal(s.board_state, 'CREATED');
  assert.match(s.trace_id, /^trace_/);
  assert.equal(s.request_id, 'idem-gate-1'); // idempotency_key is the audit request identity
  assert.equal(s.authorization.decision, 'NOT_GRANTED');
  assert.equal(s.dispatched, false);
  assert.equal(s.manifest.schema, INTAKE_MANIFEST_SCHEMA);
  assert.equal(s.manifest.trace_id, s.trace_id);
  assert.equal(s.manifest.dispatchable, false);
  assert.ok(s.manifest.governance_reasons.includes('AUTHORIZATION_NOT_GRANTED'));
  assert.equal(s.manifest.ledger_sha256, shaFile(s.ledger_path));
  assert.match(s.manifest.task_sha256, /^[a-f0-9]{64}$/);
  assert.equal(s.manifest.audit.verified, true);
  assert.equal(s.manifest.audit.record_count, 2);

  const auditDir = path.join(fs.realpathSync(workspace), INTAKE_AUDIT_DIRNAME);
  const verify = verifyIntentAuditStore(auditDir);
  assert.equal(verify.ok, true);
  assert.equal(verify.last_hash, s.manifest.audit.last_hash);
  assert.deepEqual(reconcileIntentAuditStore(auditDir).unknown_needs_reconcile, []);

  const ledger = new TaskBoard(s.ledger_path).load();
  const row = ledger.tasks[0];
  assert.equal(row.trace_id, s.trace_id);
  assert.equal(row.request_id, 'idem-gate-1');
  assert.equal(row.approval_ref, 'owner-bundle-2026-12-23');
  assert.deepEqual(row.file_ownership, ['docs/LOCAL-MVP-HANDOFF.md']);
  assert.equal(row.history.at(-1).authorization_decision, 'NOT_GRANTED');
  assert.equal(row.owner, null);
  assert.equal(row.attempt_count, 0);
});

test('WS746 replayed idempotency_key fails closed before board mutation, even with a new task_id', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  assert.equal(submitLocalTaskFile({ taskPath: writeTask(base, 'a.json', task()), workspacePath: workspace }).ok, true);
  const ledgerPath = path.join(fs.realpathSync(workspace), 'TASK-LEDGER.json');
  const before = shaFile(ledgerPath);
  const replay = submitLocalTaskFile({
    taskPath: writeTask(base, 'b.json', task({ task_id: 'GATE-2', request_id: 'req-other' })),
    workspacePath: workspace,
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.error.code, 'DUPLICATE_REQUEST_ID');
  assert.equal(shaFile(ledgerPath), before);
  assert.equal(new TaskBoard(ledgerPath).load().tasks.length, 1);
});

test('WS746 blocked submission is audit-logged and its request_id cannot be reused', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const child = task({ task_id: 'GATE-CHILD', dependencies: ['GATE-PARENT'], idempotency_key: 'idem-child-1', request_id: 'req-child-1' });
  // Brand-new workspace + missing dependency: create-nothing fast fail.
  const early = submitLocalTaskFile({ taskPath: writeTask(base, 'child-early.json', child), workspacePath: workspace });
  assert.equal(early.ok, false);
  assert.equal(early.error.code, 'MISSING_DEPENDENCY');
  assert.equal(fs.existsSync(workspace), false);
  // Against an existing ledger the blocked attempt is audit-logged.
  assert.equal(submitLocalTaskFile({ taskPath: writeTask(base, 'seed.json', task()), workspacePath: workspace }).ok, true);
  const r = submitLocalTaskFile({ taskPath: writeTask(base, 'child.json', child), workspacePath: workspace });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'MISSING_DEPENDENCY');
  const auditDir = path.join(fs.realpathSync(workspace), INTAKE_AUDIT_DIRNAME);
  const verify = verifyIntentAuditStore(auditDir);
  assert.equal(verify.ok, true);
  assert.equal(verify.record_count, 4); // seed INTENT+RESULT, child INTENT+RESULT BLOCKED
  // Same request identity after fixing the cause is still a replay: a new
  // request_id/idempotency_key is required for a new attempt.
  const retry = submitLocalTaskFile({ taskPath: writeTask(base, 'child2.json', { ...child, dependencies: [] }), workspacePath: workspace });
  assert.equal(retry.ok, false);
  assert.equal(retry.error.code, 'DUPLICATE_REQUEST_ID');
});

test('WS746 tampered audit chain fails closed on the next submit', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  assert.equal(submitLocalTaskFile({ taskPath: writeTask(base, 'a.json', task()), workspacePath: workspace }).ok, true);
  const auditFile = path.join(fs.realpathSync(workspace), INTAKE_AUDIT_DIRNAME, 'dispatch-intent-audit.jsonl');
  const lines = fs.readFileSync(auditFile, 'utf8').trim().split('\n');
  const rec = JSON.parse(lines[0]);
  rec.meta.authorization_decision = 'ALLOW';
  lines[0] = JSON.stringify(rec);
  fs.writeFileSync(auditFile, lines.join('\n') + '\n');
  assert.equal(verifyIntentAuditStore(path.dirname(auditFile)).ok, false);
  const next = submitLocalTaskFile({
    taskPath: writeTask(base, 'b.json', task({ task_id: 'GATE-9', request_id: 'req-9', idempotency_key: 'idem-9' })),
    workspacePath: workspace,
  });
  assert.equal(next.ok, false);
  assert.equal(next.error.code, 'INTAKE_AUDIT_INTENT_FAILED');
  const ledger = new TaskBoard(path.join(fs.realpathSync(workspace), 'TASK-LEDGER.json')).load();
  assert.equal(ledger.tasks.length, 1);
});

test('WS746 concurrent submits with the same idempotency_key: exactly one wins', async (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const a = writeTask(base, 'a.json', task({ task_id: 'GATE-A' }));
  const b = writeTask(base, 'b.json', task({ task_id: 'GATE-B' }));
  const { spawn } = await import('node:child_process');
  const cli = new URL('../local-task-submit.mjs', import.meta.url).pathname;
  const run = (file) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, '--task', file, '--workspace', workspace, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  const [ra, rb] = await Promise.all([run(a), run(b)]);
  assert.deepEqual([ra.code, rb.code].sort(), [0, 1]);
  const loser = ra.code !== 0 ? ra : rb;
  assert.match(loser.stderr, /DUPLICATE_REQUEST_ID/);
  const ledger = new TaskBoard(path.join(fs.realpathSync(workspace), 'TASK-LEDGER.json')).load();
  assert.equal(ledger.tasks.length, 1);
  const auditDir = path.join(fs.realpathSync(workspace), INTAKE_AUDIT_DIRNAME);
  assert.equal(verifyIntentAuditStore(auditDir).ok, true);
});
