import fs from 'node:fs';
import path from 'node:path';

const SENSITIVE = /password|secret|token|api[_-]?key|private[_-]?key|credential|authorization|cookie/i;

export function redact(value) {
  if (typeof value === 'string') {
    if (SENSITIVE.test(value)) return '<REDACTED>';
    return value.length > 500 ? value.slice(0,500)+'<TRUNCATED>' : value;
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k,v] of Object.entries(value)) out[k] = SENSITIVE.test(k) ? '<REDACTED>' : redact(v);
    return out;
  }
  return value;
}

export function appendAudit(auditPath, record) {
  fs.mkdirSync(path.dirname(auditPath), { recursive: true });
  const safe = redact(record);
  fs.appendFileSync(auditPath, JSON.stringify({ ...safe, ts: safe.ts || new Date().toISOString() }) + '\n');
  return safe;
}
