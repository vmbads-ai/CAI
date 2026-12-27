#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { signRedboxRequest, REDBOX_REQUEST_TYPE, loadSecret } from './adapter.mjs';
import { intakeToStagingBoard } from './bridge.mjs';

function nowIso() { return new Date().toISOString(); }
function arg(name, def = null) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; }
function has(name) { return process.argv.includes(name); }

const title = arg('--title');
const description = arg('--description') || arg('--task') || title;
const taskClass = String(arg('--task-class', 'LIGHT')).toUpperCase();
const acceptance = arg('--acceptance', 'Coordinator reviews and verifies result');
const workspaceHint = arg('--workspace-hint', '/tmp/opencode/redbox-ws');
const sensitive = has('--sensitive');
const operatorId = arg('--operator', 'redbox-operator');
const sessionId = arg('--session', `session-${Date.now()}`);
const instance = arg('--instance', 'redmi-note-8-pro-01');
const requestId = arg('--request-id', `rbrx_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
const boardPath = arg('--board', path.join(os.homedir(), '.local/state/opencode/redbox-staging-board.json'));
const auditPath = arg('--audit', path.join(os.homedir(), '.local/state/opencode/redbox-intake-audit.jsonl'));
const outPath = arg('--out', '');
const secretPath = arg('--secret', process.env.REDBOX_INTAKE_SECRET_PATH || path.join(os.homedir(), '.config/opencode/redbox-intake.secret'));

function fail(reason, extra = {}) {
  const r = { ok: false, status: 'REJECTED', reason, ...extra };
  console.log(JSON.stringify(r, null, 2));
  process.exit(1);
}

if (!title) fail('MISSING_TITLE', { usage: 'node intake-cli.mjs --title "..." [--description ...] [--task-class LIGHT|VERY_LIGHT] [--sensitive] [--secret <path>] [--board <staging-board.json>]' });

let secret;
try { secret = loadSecret(secretPath); } catch (e) { fail('SECRET_UNAVAILABLE', { hint: 'Provide secret file path via --secret or REDBOX_INTAKE_SECRET_PATH or ~/.config/opencode/redbox-intake.secret (>=32 bytes, outside repo). Never print secret.' }); }

try {
  fs.mkdirSync(path.dirname(boardPath), { recursive: true });
  if (!fs.existsSync(boardPath)) {
    fs.writeFileSync(boardPath, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: nowIso(), tasks: [], duration_samples: [] }, null, 2) + '\n');
  }
} catch (e) { fail('BOARD_INIT_FAILED', { error: String(e?.message || e) }); }

const req = signRedboxRequest({
  v: 1,
  type: REDBOX_REQUEST_TYPE,
  request_id: requestId,
  ts: nowIso(),
  expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  source: { device: 'redbox', app: 'andcode', version: '1.2.31', instance },
  requester: { operator_id: operatorId, session_id: sessionId },
  task: { title, description, task_class: taskClass, acceptance_criteria: acceptance, workspace_hint: workspaceHint },
  sensitive,
}, secret);

const result = intakeToStagingBoard({ requestEnv: req, secret, boardPath, auditPath });
const safe = {
  ok: result.ok,
  status: result.status,
  reason: result.reason || null,
  request_id: requestId,
  task_id: result.task_id || null,
  board: boardPath,
  audit: auditPath,
  next_step: result.intake?.next_step || (result.status === 'BLOCKED_APPROVAL_REQUIRED' ? 'CREATE_APPROVAL_REQUEST_BEFORE_EXECUTION' : null),
  guardrails: result.intake?.guardrails || null,
  errors: result.errors || [],
};
const txt = JSON.stringify(safe, null, 2);
if (outPath) fs.writeFileSync(outPath, txt);
console.log(txt);
process.exit(result.ok ? 0 : 1);
