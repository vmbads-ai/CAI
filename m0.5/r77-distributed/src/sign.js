import crypto from 'node:crypto';
import { canonical as _canonical, loadSecret as _loadSecret, hmacSha256Hex, safeEqualHex } from '../../lib/canonical-hmac.mjs';

export const VERSION = 'r76-hmac-v1';

export const canonical = _canonical;
export const loadSecret = _loadSecret;

export function signEnvelope({ taskId, task, taskScriptB64, secret }) {
  const payload = canonical({ version: VERSION, taskId, task, taskScriptB64 });
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return { version: VERSION, alg: 'HMAC-SHA256', taskId, task, taskScriptB64, mac };
}

export function verifyEnvelope(env, secret) {
  try {
    if (!env || env.version !== VERSION || env.alg !== 'HMAC-SHA256') return { ok:false, reason:'BAD_VERSION_OR_ALG' };
    const { taskId, task, taskScriptB64, mac } = env;
    if (typeof mac !== 'string' || !/^[a-f0-9]{64}$/.test(mac)) return { ok:false, reason:'BAD_MAC' };
    const payload = canonical({ version: VERSION, taskId, task, taskScriptB64 });
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const a=Buffer.from(expected,'hex'), b=Buffer.from(mac,'hex');
    if (a.length!==b.length || !crypto.timingSafeEqual(a,b)) return { ok:false, reason:'MAC_MISMATCH' };
    return { ok:true };
  } catch (e) { return { ok:false, reason:'ERROR' }; }
}
