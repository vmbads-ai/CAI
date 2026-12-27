import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildSshArgs, buildScpArgs, run, assertAdminTarget } from './ssh.js';
import { signDispatchEnvelope, verifyDispatchEnvelope, canonical, ENVELOPE_VERSION } from '../protocol/signed-envelope.js';

export function buildRemoteEnqueueEnvelope({ taskId, task, taskScript, secret }) {
  if (typeof taskScript !== 'string' || !taskScript.length) throw new Error('BAD_TASK_SCRIPT');
  const taskScriptB64 = Buffer.from(taskScript, 'utf8').toString('base64');
  return signDispatchEnvelope({ taskId, task, taskScriptB64, secret });
}

export function verifyRemoteEnqueueEnvelope(envelope, secret) {
  return verifyDispatchEnvelope(envelope, secret);
}

export function signedRemoteEnqueue({
  target,
  taskId,
  task,
  taskScript,
  secret,
  remoteBase = '/home/admin/ai-collab',
  remoteVerifyScript = '/home/admin/ai-collab/scripts/r77-verify-enqueue.py',
  stagingDir,
  sshRun = run,
  scpRun = run,
  now = () => Date.now(),
  keepTemp = false,
}) {
  assertAdminTarget(target);
  if (typeof taskId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) throw new Error('BAD_TASK_ID');
  if (!task || task.taskId !== taskId) throw new Error('TASK_ID_MISMATCH');
  if (!Buffer.isBuffer(secret) && typeof secret !== 'string') throw new Error('BAD_SECRET');
  const secretBuf = Buffer.isBuffer(secret) ? secret : Buffer.from(secret);
  if (secretBuf.length < 32) throw new Error('SECRET_TOO_SHORT');

  const envelope = buildRemoteEnqueueEnvelope({ taskId, task, taskScript, secret: secretBuf });
  const localCheck = verifyRemoteEnqueueEnvelope(envelope, secretBuf);
  if (!localCheck.ok) return { ok: false, phase: 'local_verify', reason: localCheck.reason };

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r72-se-'));
  const localPath = path.join(tmp, `${taskId}.envelope.json`);
  const remoteStage = stagingDir || `${remoteBase}/tasks/staging`;
  const remotePath = `${remoteStage}/${taskId}.envelope.json`;
  try {
    fs.writeFileSync(localPath, JSON.stringify(envelope), { mode: 0o600 });

    const mkdir = sshRun('ssh', buildSshArgs(target, `mkdir -p ${remoteStage}`), { timeoutMs: 30000 });
    if (mkdir.status !== 0) return { ok: false, phase: 'mkdir', reason: 'SSH_MKDIR_FAILED', detail: mkdir };

    const up = scpRun('scp', buildScpArgs(target, [localPath], remotePath, 'upload'), { timeoutMs: 60000 });
    if (up.status !== 0) return { ok: false, phase: 'upload', reason: 'SCP_UPLOAD_FAILED', detail: up };

    const verify = sshRun('ssh', buildSshArgs(target, `python3 ${remoteVerifyScript} ${remotePath}`), { timeoutMs: 60000 });
    const accepted = verify.status === 0 && /\bACCEPTED\b/.test(verify.stdout || '');
    if (!accepted) return { ok: false, phase: 'verify', reason: 'REMOTE_VERIFY_REJECTED', detail: verify, envelope };

    return { ok: true, phase: 'accepted', taskId, remotePath, envelope, detail: { mkdir, up, verify } };
  } finally {
    if (!keepTemp) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}
