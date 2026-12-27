// WS994: tu bat loi + gui Sentry cho ban beta, opt-in, danh sach trang.
// Mac dinh TAT (opt-in). DSN la khoa gui loi cong khai cua project Sentry
// (khong phai khoa bi mat): ban beta mang san DSN mac dinh trong
// sentry-default.json de moi nguoi dung chi can tick dong y, khong phai dan
// ma. DSN dan rieng tren may (neu co) ghi de DSN mac dinh. Chong spam:
// gioi han phia may + spike protection/quota phia Sentry, DSN xoay duoc.
// Chi gui: loai loi, cau loi da loc, ten file + dong loi, phien ban CAI,
// he dieu hanh, man hinh/tab. Khong bao gio gui noi dung chat/prompt, noi
// dung file, key/token/mat khau, email, IP, duong dan nha, URL kem tham so.
// Khong them thu vien ngoai (giu nguyen tac khong dependency bat buoc).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redactBugText } from './product-bug-report.mjs';

const cap = (v, n) => String(v ?? '').slice(0, n);

export function scrubSentryText(value, maxLen = 300) {
  return redactBugText(cap(value, maxLen * 2))
    .replace(/https?:\/\/[^\s'")]+/g, '[lien ket da loc]')
    .replace(/\b[0-9a-f]{32,}\b/gi, '[da loc]')
    .slice(0, maxLen);
}

export function sentryConfigFile(home) {
  return path.join(home, '.local', 'share', 'cai', 'sentry.json');
}

export function parseDsn(dsn) {
  let u;
  try { u = new URL(String(dsn ?? '').trim()); } catch { throw new Error('DSN không hợp lệ'); }
  const projectId = u.pathname.split('/').filter(Boolean).pop();
  // Chi nhan may chu Sentry that, chan DSN tro toi noi khac (SSRF/gui nham).
  if (u.protocol !== 'https:' || !/(^|\.)sentry\.io$/i.test(u.hostname) || !u.username || !/^\d+$/.test(projectId ?? '')) {
    throw new Error('DSN không hợp lệ');
  }
  return {
    endpoint: `${u.protocol}//${u.host}/api/${projectId}/envelope/`,
    publicKey: u.username,
  };
}

// DSN mac dinh cua ban beta: bien moi truong luc dong goi ghi de file
// sentry-default.json canh module nay. Rong = chua gan, khong gui di dau.
export function defaultSentryDsn(env = process.env) {
  const fromEnv = typeof env?.CAI_SENTRY_DSN === 'string' ? env.CAI_SENTRY_DSN.trim() : '';
  if (fromEnv) { try { parseDsn(fromEnv); return fromEnv; } catch { return ''; } }
  try {
    const raw = JSON.parse(fs.readFileSync(new URL('./sentry-default.json', import.meta.url), 'utf8'));
    const dsn = typeof raw?.dsn === 'string' ? raw.dsn.trim() : '';
    if (dsn) parseDsn(dsn);
    return dsn;
  } catch { return ''; }
}

function loadLocalSentryConfig(home) {
  try {
    const raw = JSON.parse(fs.readFileSync(sentryConfigFile(home), 'utf8'));
    return { enabled: raw?.enabled === true, dsn: typeof raw?.dsn === 'string' ? raw.dsn : '' };
  } catch { return { enabled: false, dsn: '' }; }
}

export function loadSentryConfig(home, env = process.env) {
  const local = loadLocalSentryConfig(home);
  if (local.dsn) return { ...local, dsnSource: 'local' };
  const dsn = defaultSentryDsn(env);
  return { enabled: local.enabled, dsn, dsnSource: dsn ? 'beta' : 'none' };
}

export function saveSentryConfig(home, { enabled, dsn } = {}) {
  const current = loadLocalSentryConfig(home); // khong chep DSN mac dinh vao file local
  const next = {
    enabled: enabled === true,
    dsn: typeof dsn === 'string' && dsn.trim() ? dsn.trim() : current.dsn,
  };
  if (next.dsn) parseDsn(next.dsn); // nem loi neu DSN sai, khong luu
  const file = sentryConfigFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* fs khong ho tro quyen */ }
  return next;
}

export function sentryStatus(home, env = process.env) {
  const cfg = loadSentryConfig(home, env);
  const hasDsn = Boolean(cfg.dsn);
  return {
    ok: true,
    enabled: cfg.enabled,
    hasDsn,
    dsnSource: cfg.dsnSource,
    ready: cfg.enabled && hasDsn,
    notice: !hasDsn
      ? 'Chưa có mã kết nối Sentry trên máy này. CAI vẫn bắt lỗi tại chỗ cho nút Báo lỗi, chưa gửi đi đâu.'
      : cfg.enabled
        ? 'Đang bật: lỗi đã lọc sẽ tự gửi tới Sentry để sửa nhanh hơn. Tắt bất cứ lúc nào.'
        : cfg.dsnSource === 'beta'
          ? 'Bản beta đã có mã kết nối sẵn, bạn không cần dán mã. Đang tắt: tick ô trên rồi Lưu mới gửi lỗi đã lọc.'
          : 'Đang tắt: CAI chỉ bắt lỗi tại chỗ cho nút Báo lỗi, không gửi ra ngoài.',
  };
}

function scrubSentryExtra(value, depth = 0) {
  if (typeof value === 'string') return scrubSentryText(value, 500);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (depth >= 3) return '[da loc]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrubSentryExtra(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).slice(0, 20)
      .filter(([k]) => /^[a-z0-9_-]{1,40}$/i.test(k))
      .map(([k, v]) => [k, scrubSentryExtra(v, depth + 1)]));
  }
  return '[da loc]';
}

export function buildSentryEvent(err, { release = 'cai-beta', os = process.platform, tags = {}, extra = {} } = {}) {
  const frames = String(err?.stack ?? '')
    .split('\n').slice(1, 11)
    .map((line) => {
      const m = line.match(/([^/\\:\s]+\.[cm]?js):(\d+):(\d+)/);
      return m ? { filename: m[1], lineno: Number(m[2]), colno: Number(m[3]) } : null;
    })
    .filter(Boolean)
    .reverse();
  const cleanTags = { os: cap(os, 30) };
  for (const [k, v] of Object.entries(tags)) {
    if (/^[a-z0-9_-]{1,30}$/i.test(k) && v) cleanTags[k] = scrubSentryText(v, 60).replace(/[^a-z0-9_/-]/gi, '');
  }
  return {
    event_id: crypto.randomUUID().replaceAll('-', ''),
    timestamp: new Date().toISOString(),
    platform: 'node',
    level: 'error',
    release: cap(release, 60) || 'cai-beta',
    environment: 'beta',
    tags: cleanTags,
    exception: {
      values: [{
        type: scrubSentryText(err?.name || 'Error', 80),
        value: scrubSentryText(err?.message || err),
        stacktrace: { frames },
      }],
    },
    // WS999 red-team: extra truoc day gui nguyen van, tin caller da loc.
    // Nay loc de quy ngay tai cua gui: chuoi qua scrub, gioi han sau/
    // so khoa, kieu la bi bo.
    ...(Object.keys(extra).length ? { extra: scrubSentryExtra(extra) } : {}),
  };
}

// Chong spam/dot quota phia may: cung mot loi toi da 1 lan/60 giay,
// tong toi da 30 loi/gio cho moi tien trinh. Sentry con spike protection.
const sentryGuard = { stamps: [], lastByKey: new Map() };
export function resetSentryGuardForTest() { sentryGuard.stamps = []; sentryGuard.lastByKey.clear(); }
function sentryRateLimited(err, now = Date.now()) {
  sentryGuard.stamps = sentryGuard.stamps.filter((t) => now - t < 3600000);
  const key = `${cap(err?.name, 80)}|${scrubSentryText(err?.message || err, 200)}`;
  if (now - (sentryGuard.lastByKey.get(key) ?? 0) < 60000) return true;
  if (sentryGuard.stamps.length >= 30) return true;
  sentryGuard.lastByKey.set(key, now);
  sentryGuard.stamps.push(now);
  return false;
}

// Tra {sent:false, reason} va KHONG goi mang khi tat/chua co DSN.
export async function reportToSentry(err, config = {}, fetchImpl = globalThis.fetch) {
  if (config.enabled !== true) return { sent: false, reason: 'opt-in-off' };
  if (!config.dsn) return { sent: false, reason: 'no-dsn' };
  if (config.skipRateLimit !== true && sentryRateLimited(err)) return { sent: false, reason: 'rate-limited' };
  let endpoint; let publicKey;
  try { ({ endpoint, publicKey } = parseDsn(config.dsn)); }
  catch { return { sent: false, reason: 'bad-dsn' }; }
  const event = buildSentryEvent(err, config);
  const body = [
    JSON.stringify({ event_id: event.event_id, sent_at: event.timestamp }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(event),
  ].join('\n');
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=cai-beta/1.0, sentry_key=${publicKey}`,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    return { sent: res.ok, status: res.status, event_id: event.event_id };
  } catch { return { sent: false, reason: 'network' }; }
}

// Bao loi nguoi dung da xem truoc + dong y o nut Bao loi: chi gui ban da loc.
export async function reportBugReportToSentry(report, config = {}, fetchImpl = globalThis.fetch) {
  const err = new Error(report?.last_error || report?.description || 'Báo lỗi từ người dùng CAI');
  err.name = 'CaiBugReport';
  return reportToSentry(err, {
    ...config,
    tags: { screen: report?.screen || '', mode: report?.mode || '', page: report?.page || '' },
    extra: {
      description: scrubSentryText(report?.description || '', 500),
      events: (Array.isArray(report?.events) ? report.events.slice(-20) : []).map((e) => ({
        type: cap(e?.type, 40), message: scrubSentryText(e?.message || '', 300),
        source: cap(e?.source, 200), status: Number.isInteger(e?.status) ? e.status : null,
      })),
    },
  }, fetchImpl);
}

// Loi tu bat tren trang (page/promise/console/api): chi gui khi opt-in.
export async function reportCapturedError(input = {}, config = {}, fetchImpl = globalThis.fetch) {
  const type = cap(input.type, 40).replace(/[^a-z0-9_-]/gi, '') || 'page-error';
  const err = new Error(scrubSentryText(input.message || 'Lỗi CAI', 500));
  err.name = type;
  return reportToSentry(err, {
    ...config,
    tags: { screen: input.screen || '', mode: input.mode || '' },
    extra: { source: cap(String(input.source ?? '').split('?')[0], 200),
      status: Number.isInteger(input.status) ? input.status : null },
  }, fetchImpl);
}
