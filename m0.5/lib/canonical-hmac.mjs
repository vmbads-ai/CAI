import crypto from 'node:crypto';
import fs from 'node:fs';

export function canonical(obj) {
  if (obj === undefined) return 'null'; // matches JSON array hole -> null
  if (Array.isArray(obj)) return '[' + obj.map(canonical).join(',') + ']';
  if (obj && typeof obj === 'object') {
    // Omit undefined-valued keys exactly like JSON.stringify, so an in-memory
    // envelope canonicalizes to the same bytes after a JSON file round-trip.
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort();
    return '{' + keys.map(k => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
  }
  return JSON.stringify(obj);
}

export function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

export function hmacSha256Hex(secret, payload) {
  const buf = Buffer.isBuffer(secret) ? secret : Buffer.from(secret);
  return crypto.createHmac('sha256', buf).update(payload).digest('hex');
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b)) return false;
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function loadSecret(secretPath) {
  const buf = fs.readFileSync(secretPath);
  if (buf.length < 32) throw new Error('SECRET_TOO_SHORT');
  return buf;
}
