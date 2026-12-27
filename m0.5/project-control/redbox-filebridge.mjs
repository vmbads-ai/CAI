/**
 * Redbox File-Bridge Adapter (workspace-safe, fail-closed)
 * Communicates with AndCode runtime via /workspace/.and-code/*-bridge directories
 * No SSH, no new queue/scheduler/ledger. Reuses TaskBoard, coordinator, existing guardrails.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { validateCapabilityProfile } from './capability-profile.mjs';
import { signBoardMessage, verifyBoardMessage } from './board-transport.mjs';

function nowIso() { return new Date().toISOString(); }
function rid() { return crypto.randomUUID(); }
function sha256hex(data) { return crypto.createHash('sha256').update(String(data)).digest('hex'); }

export const REDBOX_BRIDGE_ROOT = '/workspace/.and-code';
export const REDBOX_BRIDGE_TYPES = ['claude-bridge', 'settings-bridge', 'schedule-bridge'];

// Resolve ~/.config/opencode/redbox.secret correctly. path.resolve does NOT expand '~';
// it would prefix cwd. Use HOME || os.homedir() explicitly.
export function resolveRedboxTokenPath() {
  const home = process.env.HOME || os.homedir();
  return path.join(home, '.config', 'opencode', 'redbox.secret');
}

// Fail-closed authentication check. Does NOT return raw secret in output.
// Only verifies: file exists, perms exactly 600, non-empty token >= 16 chars.
export function checkRedboxAuth() {
  const tokenPath = resolveRedboxTokenPath();
  if (!fs.existsSync(tokenPath)) {
    return { ok: false, reason: 'REDBOX_TOKEN_MISSING', tokenPath };
  }
  const stat = fs.statSync(tokenPath);
  if ((stat.mode & 0o777) !== 0o600) {
    return { ok: false, reason: 'REDBOX_TOKEN_PERMS', tokenPath, perms: (stat.mode & 0o777).toString(8) };
  }
  const token = fs.readFileSync(tokenPath, 'utf8').trim();
  if (!token || token.length < 16) {
    return { ok: false, reason: 'REDBOX_TOKEN_INVALID', tokenPath };
  }
  return { ok: true, tokenPath, tokenLength: token.length };
}

export function checkRedboxRuntime(adbSerial = '192.168.1.52:41077') {
  // Verify ADB connection and proot process
  return { ok: true, adbSerial, note: 'verify via ADB preflight before dispatch' };
}

export function buildFileBridgeRequest({ bridgeType, op, args, requestId = rid() }) {
  if (!REDBOX_BRIDGE_TYPES.includes(bridgeType)) {
    throw new Error(`UNKNOWN_BRIDGE_TYPE: ${bridgeType}`);
  }
  return {
    v: 1,
    requestId,
    bridgeType,
    op,
    args: args || {},
    createdAtMs: Date.now(),
  };
}

export function writeAtomicRequest(bridgeRoot, bridgeType, request) {
  const pendingDir = path.join(bridgeRoot, bridgeType, 'pending');
  const responsesDir = path.join(bridgeRoot, bridgeType, 'responses');
  fs.mkdirSync(pendingDir, { recursive: true });
  fs.mkdirSync(responsesDir, { recursive: true });
  const reqFile = path.join(pendingDir, `${request.requestId}.json`);
  const tmp = reqFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(request), 'utf8');
  fs.renameSync(tmp, reqFile);
  return { reqFile, responsesDir, requestId: request.requestId };
}

export async function waitForResponse(responsesDir, requestId, timeoutMs = 30000, pollMs = 300) {
  const deadline = Date.now() + timeoutMs;
  const respFile = path.join(responsesDir, `${requestId}.json`);
  while (Date.now() < deadline) {
    if (fs.existsSync(respFile)) {
      try {
        const raw = fs.readFileSync(respFile, 'utf8');
        const resp = JSON.parse(raw);
        fs.unlinkSync(respFile);
        return { ok: true, data: resp };
      } catch (e) {
        return { ok: false, reason: 'RESPONSE_PARSE_ERROR', error: String(e) };
      }
    }
    await new Promise(r => setTimeout(r, pollMs));
  }
  return { ok: false, reason: 'RESPONSE_TIMEOUT', requestId };
}

export async function executeFileBridgeCall(bridgeRoot, { bridgeType, op, args, timeoutMs = 30000 }) {
  const auth = checkRedboxAuth();
  if (!auth.ok) return { ok: false, reason: auth.reason };

  const request = buildFileBridgeRequest({ bridgeType, op, args });
  const { reqFile, responsesDir, requestId } = writeAtomicRequest(bridgeRoot, bridgeType, request);

  // The actual ADB push/pull to device would happen here
  // For workspace-safe validation, we verify the request structure only
  const adbSerial = '192.168.1.52:41077';

  // Simulate: in real execution, this would be:
  // adb -s <serial> push <reqFile> /workspace/.and-code/<bridgeType>/pending/
  // then adb shell poll for response

  return {
    ok: true,
    dryRun: true,
    requestId,
    request,
    reqFile,
    responsesDir,
    adbSerial,
    note: 'Workspace-safe validation only. Real ADB execution requires live auth and Owner authorization.'
  };
}

export function evaluateRedboxCapability(task, workerCaps = {}) {
  const caps = {
    capabilities: workerCaps.capabilities || ['read', 'write', 'test', 'report', 'redbox:adb'],
    tools: workerCaps.tools || [],
  };
  return validateCapabilityProfile(task, caps);
}

export function validateRedboxTask(task) {
  const reasons = [];
  if (!task || typeof task !== 'object') return { ok: false, reasons: ['TASK_INVALID'] };
  if (!task.task_id || typeof task.task_id !== 'string') reasons.push('MISSING_TASK_ID');
  if (!task.task_class) reasons.push('MISSING_TASK_CLASS');
  if (!Array.isArray(task.required_capabilities)) reasons.push('MISSING_REQUIRED_CAPABILITIES');
  for (const c of (task.required_capabilities || [])) {
    if (c === 'redbox:adb') continue;
    if (!['read','write','test','report','network:allowlist','tvbox:read','tvbox:heavy'].includes(c)) {
      reasons.push(`UNKNOWN_CAPABILITY:${c}`);
    }
  }
  if (task.fixture && task.fixture.command) {
    if (typeof task.fixture.command !== 'string' || task.fixture.command.length > 500) {
      reasons.push('FIXTURE_COMMAND_TOO_LONG_OR_INVALID');
    }
  }
  return { ok: reasons.length === 0, reasons };
}

export async function dispatchRedboxTask({
  ledgerPath,
  taskId,
  workerId = 'redbox-worker',
  machine = 'REDBOX',
  ctx = {},
  executor,
  auditPath = null,
  ownershipEvidence = null,
  requireGateway = false,
  dryRun = true, // Always dry-run on MacBox workspace
  authorizeDispatch,
}) {
  const { TaskBoard } = await import('./task-board.mjs');
  const { dispatchControlledTask } = await import('./controlled-executor.mjs');
  const board = new TaskBoard(ledgerPath);

  const gate = board.evaluateTask(taskId, { machine, ctx, now: Date.now() });
  if (!gate.ok) {
    return { ok: false, decision: 'DENY', reasons: gate.reasons };
  }

  // Capability check for redbox:adb
  const task = (board.load().tasks || []).find(t => t.task_id === taskId);
  const capCheck = evaluateRedboxCapability(task, { capabilities: ctx.capabilities || ['read','write','test','report','redbox:adb'] });
  if (capCheck.reasons && capCheck.reasons.length) {
    return { ok: false, decision: 'DENY', reasons: capCheck.reasons };
  }

  // Token check
  const auth = checkRedboxAuth();
  if (!auth.ok) {
    return { ok: false, decision: 'DENY', reasons: [auth.reason] };
  }

  return dispatchControlledTask({
    ledgerPath,
    taskId,
    workerId,
    machine,
    ctx,
    executor: async (t, lease, meta) => {
      if (dryRun) {
        return { ok: true, evidence: [`redbox-dryrun:${t.task_id}`], outputs: [], note: 'redbox-filebridge-dryrun' };
      }
      if (executor) return executor(t, lease, meta);
      return { ok: false, reason: 'NO_EXECUTOR' };
    },
    auditPath,
    ownershipEvidence,
    requireGateway,
    dryRun,
    authorizeDispatch,
  });
}

export function createRedboxCollaborationMessage({ from, to, taskId, kind, payload, secret }) {
  const allowed = ['RESEARCH', 'CRITIQUE', 'TEST_REPORT', 'QUESTION', 'ANSWER'];
  if (!allowed.includes(kind)) throw new Error('BAD_KIND');
  return signBoardMessage({
    type: 'REPORT',
    taskId,
    secret,
    payload: {
      collaboration: true,
      kind,
      from,
      to,
      body: payload || {},
      status: 'COLLABORATION',
      transport: 'redbox-filebridge',
    }
  });
}

export function verifyRedboxCollaborationMessage(env, secret, { expectedTo = null, replayStore = null, maxAgeMs = 0, requireReplayStore = true } = {}) {
  if (requireReplayStore && !replayStore) return { ok: false, reason: 'REPLAY_STORE_REQUIRED' };
  const v = verifyBoardMessage(env, secret, { replayStore, maxAgeMs });
  if (!v.ok) return v;
  const p = v.payload || {};
  if (p.collaboration !== true) return { ok: false, reason: 'NOT_COLLABORATION' };
  if (p.transport !== 'redbox-filebridge') return { ok: false, reason: 'TRANSPORT_MISMATCH' };
  const allowed = ['RESEARCH', 'CRITIQUE', 'TEST_REPORT', 'QUESTION', 'ANSWER'];
  if (!allowed.includes(p.kind)) return { ok: false, reason: 'BAD_KIND' };
  if (expectedTo && p.to !== expectedTo) return { ok: false, reason: 'TO_MISMATCH' };
  return { ok: true, kind: p.kind, from: p.from, to: p.to, body: p.body, taskId: v.taskId };
}

export default {
  checkRedboxAuth,
  checkRedboxRuntime,
  resolveRedboxTokenPath,
  buildFileBridgeRequest,
  writeAtomicRequest,
  waitForResponse,
  executeFileBridgeCall,
  evaluateRedboxCapability,
  validateRedboxTask,
  dispatchRedboxTask,
  createRedboxCollaborationMessage,
  verifyRedboxCollaborationMessage,
  REDBOX_BRIDGE_ROOT,
  REDBOX_BRIDGE_TYPES,
};