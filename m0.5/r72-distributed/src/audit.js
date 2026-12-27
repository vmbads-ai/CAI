import fs from 'node:fs';
import path from 'node:path';

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{10,}/g,
  /Bearer\s+[A-Za-z0-9._-]{10,}/gi,
  /password\s*[:=]\s*\S+/gi,
  /api[_-]?key\s*[:=]\s*\S+/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
];

export function redact(value) {
  if (typeof value === 'string') {
    let out = value;
    for (const p of SECRET_PATTERNS) out = out.replace(p, '[REDACTED]');
    return out.length > 4000 ? out.slice(0, 4000) + '...[TRUNCATED]' : out;
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k,v] of Object.entries(value)) {
      if (/secret|token|password|api.?key|private.?key|authorization/i.test(k)) out[k] = '[REDACTED]';
      else out[k] = redact(v);
    }
    return out;
  }
  return value;
}

export function appendAudit(auditFile, event) {
  fs.mkdirSync(path.dirname(auditFile), { recursive: true });
  const safe = redact({ ...event, ts: new Date().toISOString() });
  fs.appendFileSync(auditFile, JSON.stringify(safe) + '\n');
}
