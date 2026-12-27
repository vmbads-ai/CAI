import fs from "node:fs/promises";
import path from "node:path";

const SECRET_PATTERNS = [
  /(sk-[A-Za-z0-9_\-]{10,})/g,
  /(gsk_[A-Za-z0-9_\-]{10,})/g,
  /(freellmapi-[A-Za-z0-9_\-]{10,})/g,
  /(AIza[0-9A-Za-z_-]{20,})/g,
  /(Bearer\s+)[A-Za-z0-9._\-]{10,}/gi,
  /(x-api-key\s*[:=]\s*)[^\s,;"']+/gi,
  /(ghp_[A-Za-z0-9]{20,})/g,
  /(-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----)/g,
];

export function redact(value, seen = new WeakSet()) {
  if (typeof value === "string") {
    let out = value;
    for (const re of SECRET_PATTERNS) out = out.replace(re, "<REDACTED>");
    return out;
  }
  if (value && typeof value === "object") {
    if (seen.has(value)) return "<CIRCULAR>";
    seen.add(value);
    if (Array.isArray(value)) return value.map(v => redact(v, seen));
    if (Buffer.isBuffer(value)) return "<BUFFER_REDACTED>";
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/secret|token|password|passwd|credential|api.?key|private.?key|cookie|authorization|session.?id/i.test(k)) out[k] = "<REDACTED>";
      else out[k] = redact(v, seen);
    }
    return out;
  }
  return value;
}

export async function appendAudit(logDir, record) {
  await fs.mkdir(logDir, { recursive: true });
  const safe = redact(record);
  const file = path.join(logDir, `audit-${new Date().toISOString().slice(0, 10)}.jsonl`);
  await fs.appendFile(file, JSON.stringify(safe) + "\n", "utf8");
  return safe;
}
