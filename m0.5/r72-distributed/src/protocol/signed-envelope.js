import crypto from 'node:crypto';
import { canonical as _canonical, loadSecret as _loadSecret } from '../../../lib/canonical-hmac.mjs';

export const ENVELOPE_VERSION = 'r76-hmac-v1';
export const ENVELOPE_ALG = 'HMAC-SHA256';

export const canonical = _canonical;
export const loadSecret = _loadSecret;

export function signDispatchEnvelope({ taskId, task, taskScriptB64, secret }) {
  if (typeof taskId !== 'string' || !taskId) throw new Error('BAD_TASK_ID');
  if (!task || task.taskId !== taskId) throw new Error('TASK_ID_MISMATCH');
  if (typeof taskScriptB64 !== 'string' || !taskScriptB64) throw new Error('BAD_SCRIPT');
  const payload = canonical({ version: ENVELOPE_VERSION, taskId, task, taskScriptB64 });
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return { version: ENVELOPE_VERSION, alg: ENVELOPE_ALG, taskId, task, taskScriptB64, mac };
}

export function verifyDispatchEnvelope(env, secret) {
  if (!env || typeof env !== 'object') return { ok:false, reason:'BAD_ENVELOPE' };
  if (env.version !== ENVELOPE_VERSION) return { ok:false, reason:'BAD_VERSION' };
  if (env.alg !== ENVELOPE_ALG) return { ok:false, reason:'BAD_ALG' };
  const { taskId, task, taskScriptB64, mac } = env;
  if (typeof taskId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) return { ok:false, reason:'BAD_TASK_ID' };
  if (!task || task.taskId !== taskId) return { ok:false, reason:'TASK_ID_MISMATCH' };
  if (typeof taskScriptB64 !== 'string' || !taskScriptB64) return { ok:false, reason:'BAD_SCRIPT' };
  if (typeof mac !== 'string' || !/^[a-f0-9]{64}$/.test(mac)) return { ok:false, reason:'BAD_MAC' };
  const payload = canonical({ version: ENVELOPE_VERSION, taskId, task, taskScriptB64 });
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a=Buffer.from(expected,'hex'), b=Buffer.from(mac,'hex');
  if (a.length!==b.length || !crypto.timingSafeEqual(a,b)) return { ok:false, reason:'MAC_MISMATCH' };
  return { ok:true, taskId };
}
