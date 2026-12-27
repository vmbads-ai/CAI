#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function arg(name, def = null) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; }
function has(name) { return process.argv.includes(name); }
function nowIso() { return new Date().toISOString(); }
function fail(reason, extra = {}) { const r = { ok: false, status: 'FAILED', reason, ...extra }; console.log(JSON.stringify(r, null, 2)); process.exit(1); }
function ok(status, extra = {}) { const r = { ok: true, status, ...extra }; console.log(JSON.stringify(r, null, 2)); process.exit(0); }

const cmd = process.argv[2];
const serial = arg('--serial', process.env.ADB_SERIAL || '192.168.1.52:41065');
const base = arg('--base', '/data/local/tmp/redbox-worker');
const adb = arg('--adb', 'adb');

function adbArgs(...rest) { return ['-s', serial, ...rest]; }
function shQuote(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function adbShell(cmdline) {
  return execFileSync(adb, adbArgs('shell', cmdline), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function adbPush(local, remote) {
  return execFileSync(adb, adbArgs('push', local, remote), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function adbPull(remote, local) {
  return execFileSync(adb, adbArgs('pull', remote, local), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function validateTask(t) {
  const errs = [];
  if (!t || typeof t !== 'object') return ['BAD_TASK'];
  if (typeof t.task_id !== 'string' || !t.task_id || /[^a-zA-Z0-9_-]/.test(t.task_id)) errs.push('BAD_TASK_ID');
  if (t.type !== 'LOCAL_SHELL') errs.push('UNSUPPORTED_TYPE');
  if (typeof t.command !== 'string' || !t.command.trim()) errs.push('MISSING_COMMAND');
  if (t.approval_status && t.approval_status !== 'APPROVED') errs.push('APPROVAL_NOT_GRANTED');
  if (t.sensitive === true && t.approval_status !== 'APPROVED') errs.push('SENSITIVE_REQUIRES_APPROVAL');
  // CAI-011 boundary: reject privileged/unsupported fields fail-closed
  const forbidden = ['auto_approve','autoApprove','root_executor','rootExecutor','ROOT_EXECUTOR','bypass_approval','bypassApproval','sudo','run_as_root','runAsRoot','privileged_escalation'];
  for (const k of forbidden) if (k in t) errs.push('UNSUPPORTED_PRIVILEGED_FIELD:'+k);
  // ownership/fencing fields are not supported in Redbox MVP boundary; reject if malformed
  if ('fencingToken' in t && (!Number.isInteger(t.fencingToken) || t.fencingToken < 0)) errs.push('BAD_FENCING_TOKEN');
  if ('leaseId' in t && typeof t.leaseId !== 'string') errs.push('BAD_LEASE_ID');
  return errs;
}

if (cmd === 'deliver') {
  const taskFile = arg('--task');
  if (!taskFile) fail('MISSING_TASK_FILE');
  const task = JSON.parse(fs.readFileSync(taskFile, 'utf8'));
  const errs = validateTask(task);
  if (errs.length) fail('VALIDATION_FAILED', { errors: errs, task_id: task.task_id || null });
  // duplicate check on device
  try {
    const st = adbShell(`cat ${base}/state/${task.task_id}.state.json 2>/dev/null || echo __NONE__`);
    if (!st.includes('__NONE__')) fail('DUPLICATE_TASK', { task_id: task.task_id, device_state: st.trim().slice(0, 500) });
  } catch (e) { /* fail-closed on uncertain check? better fail */ fail('DUPLICATE_CHECK_FAILED', { error: String(e?.message||e).slice(0,200) }); }
  // push to inbox as temp then move
  const tmp = `/tmp/opencode/redbox-deliver-${task.task_id}.json`;
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  const payload = { task_id: task.task_id, type: task.type, command: task.command, created_at: nowIso(), source: task.source || 'cai-coordinator', approval_ref: task.approval_ref || null };
  fs.writeFileSync(tmp, JSON.stringify(payload) + '\n');
  const remoteTmp = `${base}/inbox/${task.task_id}.task.json.tmp`;
  const remoteFinal = `${base}/inbox/${task.task_id}.task.json`;
  try { adbShell(`mkdir -p ${base}/inbox`); } catch (e) { fail('DEVICE_INBOX_FAILED', { error: String(e?.message||e).slice(0,200) }); }
  try { adbPush(tmp, remoteTmp); } catch (e) { fail('ADB_PUSH_FAILED', { error: String(e?.message||e).slice(0,200) }); }
  try { adbShell(`mv ${remoteTmp} ${remoteFinal}`); } catch (e) { fail('DEVICE_MOVE_FAILED', { error: String(e?.message||e).slice(0,200) }); }
  ok('DELIVERED', { task_id: task.task_id, remote: remoteFinal, serial, ts: nowIso() });
}

if (cmd === 'status') {
  const taskId = arg('--task-id');
  if (!taskId) fail('MISSING_TASK_ID');
  try {
    const st = adbShell(`cat ${base}/state/${taskId}.state.json 2>/dev/null || echo __NONE__`);
    if (st.includes('__NONE__')) ok('NOT_FOUND', { task_id: taskId });
    ok('OK', { task_id: taskId, state: JSON.parse(st.trim()) });
  } catch (e) { fail('STATUS_FAILED', { error: String(e?.message||e).slice(0,200) }); }
}

if (cmd === 'pull-result') {
  const taskId = arg('--task-id');
  const outDir = arg('--out', `/tmp/opencode/redbox-results/${taskId || 'unknown'}`);
  if (!taskId) fail('MISSING_TASK_ID');
  fs.mkdirSync(outDir, { recursive: true });
  try {
    const st = adbShell(`cat ${base}/state/${taskId}.state.json 2>/dev/null || echo __NONE__`);
    if (st.includes('__NONE__')) fail('NOT_FOUND', { task_id: taskId });
    const state = JSON.parse(st.trim());
    fs.writeFileSync(path.join(outDir, 'state.json'), JSON.stringify(state, null, 2));
    for (const f of ['stdout.txt','stderr.txt','result.json']) {
      try { adbPull(`${base}/results/${taskId}/${f}`, path.join(outDir, f)); } catch {}
    }
    // basic verification
    const verified = state.task_id === taskId && typeof state.state === 'string';
    if (!verified) fail('VERIFICATION_FAILED', { task_id: taskId, outDir, state, verified, ts: nowIso() });
    ok('PULLED', { task_id: taskId, outDir, state, verified, ts: nowIso() });
  } catch (e) { fail('PULL_FAILED', { error: String(e?.message||e).slice(0,200) }); }
}

console.error('Usage: connector.mjs <deliver|status|pull-result> ...');
process.exit(2);
