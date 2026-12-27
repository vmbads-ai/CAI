import fs from 'node:fs';
import path from 'node:path';
import { verifyEnvelope } from './sign.js';
import { ReplayLedger } from './replay-ledger.js';

export function checkSecretFile(secretPath) {
  if (!fs.existsSync(secretPath)) return { ok:false, reason:'SECRET_MISSING' };
  const st = fs.statSync(secretPath);
  const mode = st.mode & 0o777;
  if (mode & 0o077) return { ok:false, reason:'SECRET_PERMS_UNSAFE' };
  const buf = fs.readFileSync(secretPath);
  if (buf.length < 32) return { ok:false, reason:'SECRET_TOO_SHORT' };
  return { ok:true, secret:buf };
}

export function verifyIngressEnvelope({ env, secretPath, ledgerPath, queueDirs }) {
  const sec = checkSecretFile(secretPath);
  if (!sec.ok) return sec;
  const v = verifyEnvelope(env, sec.secret);
  if (!v.ok) return v;
  const taskId = env?.taskId;
  if (typeof taskId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) return { ok:false, reason:'BAD_TASK_ID' };
  if (env?.task?.taskId !== taskId) return { ok:false, reason:'TASK_ID_MISMATCH' };
  // duplicate/replay in queue/runtime state
  for (const d of (queueDirs||[])) {
    const p = path.join(d, `${taskId}.task`);
    if (fs.existsSync(p)) return { ok:false, reason:'DUPLICATE_TASK_ID' };
  }
  const ledger = new ReplayLedger(ledgerPath);
  const existing = ledger.get(taskId);
  if (existing) return { ok:false, reason:'REPLAY_OR_DUPLICATE', existing };
  return { ok:true, taskId };
}

export function commitIngress({ env, secretPath, ledgerPath, queueDirs, pendingDir }) {
  const r = verifyIngressEnvelope({ env, secretPath, ledgerPath, queueDirs });
  if (!r.ok) return r;
  const ledger = new ReplayLedger(ledgerPath);
  const rec = ledger.record(env.taskId, { taskId: env.taskId, status:'ACCEPTED', acceptedAt: new Date().toISOString() });
  if (!rec.ok) return rec;
  fs.mkdirSync(pendingDir, { recursive:true });
  const dest = path.join(pendingDir, `${env.taskId}.task`);
  const tmp = `${dest}.tmp.${process.pid}.${Date.now()}`;
  const script = Buffer.from(env.taskScriptB64, 'base64');
  fs.writeFileSync(tmp, script, { mode:0o755 });
  fs.renameSync(tmp, dest);
  return { ok:true, taskId: env.taskId, path: dest };
}
