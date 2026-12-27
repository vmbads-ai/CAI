// WS988: bao loi trong ban test. Chi thu thap khi nguoi dung bam nut,
// xem truoc + tick dong y. Khong tu gui ra ngoai: luu tren may (hop cho)
// hoac xuat file de nguoi dung tu gui. Loc secret/rieng o ca client lan
// server; server chi nhan truong trong danh sach cho phep.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const cap = (v, n) => String(v ?? '').slice(0, n);

export function redactBugText(text) {
  return String(text ?? '')
    // WS999 red-team: khoi khoa rieng PEM + mat khau trong URL phai che
    // truoc moi mau khac (truoc day lot nguyen van vao bao loi/Sentry).
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[khoa rieng da che]')
    .replace(/(https?:\/\/)[^/\s@'"]+@/gi, '$1[da che]@')
    .replace(/(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|authorization|cookie)\s*[:=]\s*\S+/gi, '$1=[da che]')
    .replace(/\bkey\s*[:=]\s*\S{8,}/gi, 'key=[da che]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [da che]')
    .replace(/\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[da che]')
    .replace(/\bCANARY[-_][A-Za-z0-9_-]+\b/gi, '[da che]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[da che]')
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, '[da che]')
    .replace(/\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b/gi, '[da che]')
    // WS999 red-team: tien to key cua nha cung cap CAI hay dung.
    .replace(/\b(?:gsk|xai|pplx|r8)[-_][A-Za-z0-9_-]{16,}\b/g, '[da che]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[da che]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email da che]')
    .replace(/\/(?:home|Users)\/[^/\s"']+/g, '/[thu muc nguoi dung]')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, '[thu muc nguoi dung]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (ip.startsWith('127.') ? ip : '[IP da che]'));
}

function cleanPath(v) {
  const s = cap(v, 200);
  // Chi duong dan + tab (#...), bo query (co the chua du lieu rieng).
  const hash = s.match(/#[A-Za-z0-9_-]*/)?.[0] || '';
  const m = s.split('#')[0].match(/^(\/[A-Za-z0-9/_.-]*)?/);
  return ((m?.[1] || '/') + hash).slice(0, 200);
}

export function sanitizeBugReport(input = {}, { now = new Date(), appVersion = '', platform = process.platform, nodeVersion = process.version } = {}) {
  const ctx = input && typeof input === 'object' ? input : {};
  const events = Array.isArray(ctx.events) ? ctx.events.slice(-20).map((e) => ({
    at: Number.isFinite(Date.parse(e?.at)) ? new Date(Date.parse(e.at)).toISOString() : null,
    type: cap(e?.type, 40).replace(/[^a-z0-9_-]/gi, ''),
    message: redactBugText(cap(e?.message, 500)),
    source: cleanPath(e?.source),
    status: Number.isInteger(e?.status) ? e.status : null,
  })) : [];
  return {
    schema: 'cai-bug-report/1',
    created_at: now.toISOString(),
    app: { version: cap(appVersion, 40), platform: cap(platform, 30), node: cap(nodeVersion, 30) },
    page: cleanPath(ctx.page),
    screen: cap(ctx.screen, 60).replace(/[^a-z0-9_-]/gi, ''),
    mode: cap(ctx.mode, 60).replace(/[^a-z0-9_-]/gi, ''),
    browser: {
      language: cap(ctx.browser?.language, 20).replace(/[^a-z0-9_-]/gi, ''),
      viewport: cap(ctx.browser?.viewport, 20).replace(/[^0-9x]/g, ''),
      user_agent: redactBugText(cap(ctx.browser?.userAgent, 220)),
    },
    description: redactBugText(cap(ctx.description, 2000)),
    last_error: redactBugText(cap(ctx.lastError, 500)),
    events,
    consent: { previewed: ctx.previewed === true, agreed: ctx.agreed === true },
    delivery: 'local-outbox',
  };
}

export function bugReportDirFor(home) {
  return path.join(home, '.local', 'share', 'cai', 'bug-reports');
}

export function saveBugReport(home, report, { now = new Date() } = {}) {
  const dir = bugReportDirFor(home);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* fs khong ho tro quyen */ }
  const id = now.toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(4).toString('hex');
  const file = path.join(dir, `bug-${id}.json`);
  const tmp = path.join(dir, `.bug-${id}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ id, ...report }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { ok: true, id, file };
}
