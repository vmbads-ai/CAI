import fs from 'node:fs';
import path from 'node:path';
import { evaluateRedboxIntake, appendAuditJsonl, redactSecrets, loadSecret } from './adapter.mjs';

function nowIso() { return new Date().toISOString(); }
function assertSafeBoardPath(boardPath) {
  const resolved = path.resolve(boardPath);
  const canonical = path.resolve('m0.5/project-control/TASK-LEDGER.json');
  if (resolved === canonical) throw new Error('CANONICAL_LEDGER_WRITE_DENIED');
  return resolved;
}

function makeTaskFromIntake(intake, { assignedTo = 'MACBOX', priority = 'P2' } = {}) {
  const rid = intake.request_id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const taskId = `REDBOX-${rid}`;
  return {
    task_id: taskId,
    title: intake.task.title,
    description: intake.task.description,
    work_package: 'REDBOX-INTAKE',
    priority,
    estimated_duration_min: 15,
    estimated_duration_max: 60,
    actual_duration: null,
    dependencies: [],
    assigned_to: assignedTo,
    owner: null,
    required_capabilities: ['shell'],
    required_tools: [],
    required_model_capabilities: [],
    resource_requirements: { ram_mb: 256, cpu_cores: 1, disk_mb: 256 },
    task_class: intake.task.task_class,
    state: 'READY',
    lease_id: null,
    lease_expires_at: null,
    heartbeat_at: null,
    fencing_token: 0,
    attempt_count: 0,
    checkpoint: null,
    acceptance_criteria: intake.task.acceptance_criteria,
    outputs: [],
    evidence: [{ type: 'redbox_intake', request_id: intake.request_id, source: intake.source, received_at: intake.received_at }],
    tests: [],
    created_at: nowIso(),
    updated_at: nowIso(),
    completed_at: null,
    source: intake.source,
    redbox_request_id: intake.request_id,
    sensitive: intake.sensitive,
    history: [{ at: nowIso(), event: 'REDBOX_INTAKE_ACCEPTED_FOR_REVIEW', actor: 'redbox-adapter-bridge' }],
  };
}

export function intakeToStagingBoard({ requestEnv, secret, boardPath, auditPath, now, allowedTaskClasses }) {
  if (!boardPath) return { ok: false, status: 'REJECTED', reason: 'MISSING_BOARD_PATH' };
  const safePath = assertSafeBoardPath(boardPath);
  const evalResult = evaluateRedboxIntake(requestEnv, secret, { now, allowedTaskClasses });
  if (auditPath) appendAuditJsonl(auditPath, evalResult.audit);

  if (!evalResult.ok) {
    return { ok: false, status: evalResult.status, reason: evalResult.reason, errors: evalResult.errors, audit: evalResult.audit };
  }
  if (evalResult.status === 'BLOCKED_APPROVAL_REQUIRED') {
    return { ok: false, status: 'BLOCKED_APPROVAL_REQUIRED', reason: 'APPROVAL_REQUIRED', intake: evalResult.intake, audit: evalResult.audit };
  }
  if (evalResult.status !== 'ACCEPTED_FOR_REVIEW') {
    return { ok: false, status: 'UNKNOWN', reason: 'UNEXPECTED_STATUS', audit: evalResult.audit };
  }

  const ledger = JSON.parse(fs.readFileSync(safePath, 'utf8'));
  if (!Array.isArray(ledger.tasks)) return { ok: false, status: 'UNKNOWN', reason: 'BAD_BOARD' };
  const task = makeTaskFromIntake(evalResult.intake);
  if (ledger.tasks.some(t => t.task_id === task.task_id || t.redbox_request_id === task.redbox_request_id)) {
    return { ok: false, status: 'REJECTED', reason: 'DUPLICATE_REQUEST', task_id: task.task_id, audit: evalResult.audit };
  }
  task.state = 'READY';
  task.history.push({ at: nowIso(), event: 'COORDINATOR_INTAKE_STAGED', actor: 'macbox-coordinator' });
  ledger.tasks.push(task);
  ledger.updatedAt = nowIso();
  fs.mkdirSync(path.dirname(safePath), { recursive: true });
  fs.writeFileSync(safePath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');

  const result = {
    ok: true,
    status: 'STAGED_FOR_COORDINATOR',
    task_id: task.task_id,
    board: safePath,
    intake: evalResult.intake,
    audit: evalResult.audit,
  };
  if (auditPath) appendAuditJsonl(auditPath, { at: nowIso(), type: 'REDBOX_STAGED', task_id: task.task_id, request_id: task.redbox_request_id, status: 'STAGED_FOR_COORDINATOR' });
  return result;
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = process.argv.slice(2);
  const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const inPath = get('--in');
  const secretPath = get('--secret');
  const boardPath = get('--board');
  const auditPath = get('--audit');
  const outPath = get('--out');
  if (!inPath || !secretPath || !boardPath) {
    console.error('Usage: node bridge.mjs --in <req.json> --secret <secret> --board <staging-board.json> [--audit <audit.jsonl>] [--out <result.json>]');
    process.exit(2);
  }
  try {
    const env = JSON.parse(fs.readFileSync(inPath, 'utf8'));
    const secret = loadSecret(secretPath);
    const r = intakeToStagingBoard({ requestEnv: env, secret, boardPath, auditPath });
    const safe = redactSecrets(r);
    const txt = JSON.stringify(safe, null, 2);
    if (outPath) fs.writeFileSync(outPath, txt); else console.log(txt);
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    console.error(JSON.stringify({ ok: false, status: 'UNKNOWN', reason: 'CLI_ERROR', error: String(e?.message || e) }));
    process.exit(1);
  }
}
