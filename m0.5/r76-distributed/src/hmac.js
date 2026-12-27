import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonical as _canonical } from '../../lib/canonical-hmac.mjs';

export const HMAC_VERSION = 'r76-hmac-v1';

export const canonicalPayload = _canonical;

export function loadOrCreateSecret(secretPath) {
  fs.mkdirSync(path.dirname(secretPath), { recursive: true });
  if (fs.existsSync(secretPath)) {
    const buf = fs.readFileSync(secretPath);
    if (buf.length < 32) throw new Error('SECRET_TOO_SHORT');
    return buf;
  }
  const secret = crypto.randomBytes(32);
  fs.writeFileSync(secretPath, secret, { mode: 0o600 });
  try { fs.chmodSync(secretPath, 0o600); } catch {}
  return secret;
}

export function signTask(task, secret, version=HMAC_VERSION) {
  const payload = canonicalPayload({ version, task });
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return { version, alg: 'HMAC-SHA256', mac };
}

export function verifyTask(task, signature, secret) {
  if (!signature || typeof signature !== 'object') return { ok:false, reason:'MISSING_SIGNATURE' };
  if (signature.version !== HMAC_VERSION) return { ok:false, reason:'BAD_VERSION' };
  if (signature.alg !== 'HMAC-SHA256') return { ok:false, reason:'BAD_ALG' };
  if (typeof signature.mac !== 'string' || !/^[a-f0-9]{64}$/.test(signature.mac)) return { ok:false, reason:'BAD_MAC_FORMAT' };
  const expected = signTask(task, secret, signature.version).mac;
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature.mac, 'hex');
  if (a.length !== b.length) return { ok:false, reason:'MAC_LENGTH_MISMATCH' };
  return crypto.timingSafeEqual(a, b) ? { ok:true } : { ok:false, reason:'MAC_MISMATCH' };
}
