// WS963: nguoi dung tu gan API tra phi cua chinh ho (Ethan chot
// 2026-12-27). Mac dinh CAI van mien phi, khong key/the; tien cua
// Ethan/du an tuyet doi khong tra phi (cong ZERO-PAYMENT o
// product-free-providers.mjs giu nguyen, khong sua). Tuyet doi chi
// la ngoai le hep: key do nguoi dung tu nhap trong Nang cao, tat
// mac dinh, bat ro kem canh bao + tran chi phi thang, chi phi cua
// chinh nguoi dung do. Thieu mot dieu kien thi DENY truoc mang.
// Key chi o file env local quyen 600 (tai dung product-key-entry),
// khong vao Git/log/ket qua. Log chi phi chi ghi thoi gian/model/
// token/chi phi uoc tinh, khong noi dung, khong key.
import fs from 'node:fs';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { FencedFileLock } from './fencing-lock.mjs';
import { isPrivateIp } from './product-real-work.mjs';
import path from 'node:path';
import { rotateKeyEntry, deleteKeyEntry } from './product-key-entry.mjs';

export const USER_PAID_PROVIDER = 'user-paid';
export const USER_PAID_CONFIG_FILE = 'user-paid-api.json';
export const USER_PAID_USAGE_FILE = 'user-paid-usage.jsonl';
const SECRET_RE = /(sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{16,}|(api[_-]?key|access[_-]?token|password|passwd)\s*[:=]\s*\S{8,})/i;
const PRIVATE_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|[a-z0-9-]+\.(local|internal|lan|intranet|corp|home))$/i;

const DEFAULTS = {
  schema: 'cai-user-paid-api-v1',
  enabled: false,
  baseUrl: '',
  model: '',
  monthlyCapUsd: 0,
  priceInPer1M: 0,
  priceOutPer1M: 0,
  priority: 'free-first',
  acknowledgedAt: null,
  month: '',
  spentUsd: 0,
};

function monthKey(now) { return new Date(now).toISOString().slice(0, 7); }
function writeAtomic600(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}
function readConfig(dataDir, now) {
  let cfg = { ...DEFAULTS };
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, USER_PAID_CONFIG_FILE), 'utf8'));
    if (raw && typeof raw === 'object') cfg = { ...DEFAULTS, ...raw };
  } catch { /* chua co/hong: mac dinh tat, an toan */ }
  if (cfg.month !== monthKey(now)) { cfg.month = monthKey(now); cfg.spentUsd = 0; }
  if (!Number.isFinite(cfg.spentUsd) || cfg.spentUsd < 0) cfg.spentUsd = 0;
  return cfg;
}
function saveConfig(dataDir, cfg) {
  writeAtomic600(path.join(dataDir, USER_PAID_CONFIG_FILE),
    JSON.stringify(cfg, null, 2) + '\n');
}
function readKey(keyDir) {
  try {
    const text = fs.readFileSync(path.join(keyDir, 'user-paid.env'), 'utf8');
    const m = text.match(/^USER_PAID_API_KEY=(.+)$/m);
    const v = m?.[1]?.trim().replace(/^['"]|['"]$/g, '');
    return v || undefined;
  } catch { return undefined; }
}
export function validateUserPaidBaseUrl(baseUrl) {
  let u;
  try { u = new URL(String(baseUrl ?? '')); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  if (PRIVATE_HOST_RE.test(u.hostname)) return null;
  // WS967d: IPv6 literal noi bo ([fd00::1], [fe80::1], mapped) truoc day
  // luu duoc vi regex chi bat ::1. Bo ngoac + isPrivateIp day du.
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host.includes('%')) return null; // zone id
  if (net.isIP(host) && isPrivateIp(host)) return null;
  const clean = (u.origin + u.pathname).replace(/\/+$/, '');
  if (clean.length > 200) return null;
  return clean;
}

// Trang thai hien thi: khong bao gio tra gia tri key.
export function userPaidStatus({ dataDir, keyDir, now = Date.now() } = {}) {
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: 'USER_PAID_DATA_DIR_REQUIRED' };
  }
  const cfg = readConfig(dataDir, now);
  const hasKey = Boolean(keyDir && readKey(keyDir));
  return {
    ok: true,
    enabled: cfg.enabled === true && hasKey,
    configuredEnabled: cfg.enabled === true,
    hasKey,
    baseUrl: cfg.baseUrl, model: cfg.model,
    monthlyCapUsd: cfg.monthlyCapUsd,
    priceInPer1M: cfg.priceInPer1M, priceOutPer1M: cfg.priceOutPer1M,
    priority: cfg.priority === 'paid-first' ? 'paid-first' : 'free-first',
    spentUsd: Math.round(cfg.spentUsd * 1e6) / 1e6,
    remainingUsd: Math.max(0, Math.round((cfg.monthlyCapUsd - cfg.spentUsd) * 1e6) / 1e6),
    notice: cfg.enabled && hasKey
      ? 'API trả phí của bạn đang bật. Dịch vụ này tính tiền vào tài khoản của bạn; CAI dừng khi chạm trần bạn đặt.'
      : 'API trả phí của bạn đang tắt. CAI chỉ dùng dịch vụ miễn phí, không tự trừ tiền.',
  };
}

// Luu cau hinh. Bat (enabled) bat buoc: da co key + acknowledged
// (nguoi dung da tick hieu chi phi la cua minh) + tran > 0 + gia
// de uoc tinh. Thieu thi tu choi bat, giu tat.
export function saveUserPaidConfig({ dataDir, keyDir, baseUrl, model,
  monthlyCapUsd, priceInPer1M, priceOutPer1M, priority,
  enabled = false, acknowledged = false, now = Date.now() } = {}) {
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: 'USER_PAID_DATA_DIR_REQUIRED' };
  }
  const cleanUrl = validateUserPaidBaseUrl(baseUrl);
  const cleanModel = String(model ?? '').trim();
  const cap = Number(monthlyCapUsd);
  const pIn = Number(priceInPer1M);
  const pOut = Number(priceOutPer1M);
  if (!cleanUrl) return { ok: false, reason: 'USER_PAID_BASE_URL_INVALID',
    notice: 'Địa chỉ API chưa đúng: cần bắt đầu bằng https:// và là địa chỉ công khai của nhà cung cấp. CAI chưa lưu gì.' };
  if (!cleanModel || cleanModel.length > 120 || /\s/.test(cleanModel)) {
    return { ok: false, reason: 'USER_PAID_MODEL_INVALID',
      notice: 'Tên model chưa đúng. Bạn nhập đúng tên model nhà cung cấp ghi, không có khoảng trắng.' };
  }
  if (!Number.isFinite(cap) || cap <= 0 || cap > 10000
    || !Number.isFinite(pIn) || pIn < 0 || pIn > 100000
    || !Number.isFinite(pOut) || pOut < 0 || pOut > 100000
    || (pIn === 0 && pOut === 0)) {
    return { ok: false, reason: 'USER_PAID_CAP_OR_PRICE_INVALID',
      notice: 'Trần chi phí mỗi tháng phải lớn hơn 0, và cần giá mỗi 1 triệu token để CAI ước tính và dừng đúng trần.' };
  }
  const cfg = readConfig(dataDir, now);
  const wantEnable = enabled === true;
  if (wantEnable && acknowledged !== true && !cfg.acknowledgedAt) {
    return { ok: false, reason: 'USER_PAID_ACK_REQUIRED',
      notice: 'Bạn cần tick xác nhận hiểu dịch vụ này tính tiền vào tài khoản của bạn trước khi bật.' };
  }
  if (wantEnable && !(keyDir && readKey(keyDir))) {
    return { ok: false, reason: 'USER_PAID_NO_KEY',
      notice: 'Chưa có key của bạn trên máy này nên CAI chưa bật. Bạn dán key rồi bấm Lưu.' };
  }
  Object.assign(cfg, {
    baseUrl: cleanUrl, model: cleanModel, monthlyCapUsd: cap,
    priceInPer1M: pIn, priceOutPer1M: pOut,
    priority: priority === 'paid-first' ? 'paid-first' : 'free-first',
    enabled: wantEnable,
    acknowledgedAt: acknowledged === true
      ? new Date(now).toISOString() : cfg.acknowledgedAt,
  });
  saveConfig(dataDir, cfg);
  return { ok: true, ...userPaidStatus({ dataDir, keyDir, now }) };
}

export function setUserPaidKey({ keyDir, key } = {}) {
  if (!keyDir || !path.isAbsolute(keyDir)) {
    return { ok: false, reason: 'USER_PAID_KEY_DIR_REQUIRED' };
  }
  const r = rotateKeyEntry({ dir: keyDir, provider: USER_PAID_PROVIDER, key });
  if (!r.ok) return r;
  return { ok: true, hasKey: true,
    notice: 'Đã lưu key của bạn trên máy này, quyền chỉ mình bạn đọc. CAI không hiện lại key. API trả phí vẫn tắt cho tới khi bạn bật.' };
}

export function deleteUserPaidKey({ dataDir, keyDir, now = Date.now() } = {}) {
  if (!keyDir || !path.isAbsolute(keyDir)) {
    return { ok: false, reason: 'USER_PAID_KEY_DIR_REQUIRED' };
  }
  deleteKeyEntry({ dir: keyDir, provider: USER_PAID_PROVIDER });
  if (dataDir && path.isAbsolute(dataDir)) {
    const cfg = readConfig(dataDir, now);
    cfg.enabled = false;
    saveConfig(dataDir, cfg);
  }
  return { ok: true, hasKey: false, enabled: false,
    notice: 'Đã xóa key khỏi máy này và tắt API trả phí. CAI quay về chỉ dùng dịch vụ miễn phí.' };
}

// Thu tu tuyen: mac dinh mien phi truoc; chi khi nguoi dung tu
// chon uu tien tra phi va da bat thi paid len truoc.
export function userPaidRouteOrder({ dataDir, keyDir, now = Date.now() } = {}) {
  const st = userPaidStatus({ dataDir, keyDir, now });
  if (!st.ok || !st.enabled) return ['free'];
  return st.priority === 'paid-first' ? ['user-paid', 'free'] : ['free', 'user-paid'];
}

function estimateUsd(cfg, messages, maxTokens) {
  const chars = messages.reduce((n, m) => n + String(m?.content ?? '').length, 0);
  const inTokens = Math.ceil(chars / 2) + 16;
  return (inTokens * cfg.priceInPer1M + maxTokens * cfg.priceOutPer1M) / 1e6;
}

// Goi chat OpenAI-compatible bang key cua nguoi dung. owner phai
// la 'user' ro rang: duong Ethan/du an (owner khac/thieu) DENY
// truoc mang, giu nguyen ZERO-PAYMENT cho du an.
// WS967d: duong that ghim DNS da kiem tra vao lookup cua https.request
// (fetch thuong tu phan giai lai -> rebinding gui key vao mang noi bo).
// fetchFn tiem tu test giu nguyen hanh vi. Body tra ve cap 2MB.
function pinnedPaidFetch(url, { headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lookup = (hostname, options, callback) => {
      if (typeof options === 'function') { callback = options; options = {}; }
      dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
        if (err) return callback(err);
        if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) {
          const e = new Error('SSRF_DNS_PRIVATE'); e.code = 'SSRF_DNS_PRIVATE';
          return callback(e);
        }
        if (options && options.all) return callback(null, addresses);
        return callback(null, addresses[0].address, addresses[0].family);
      });
    };
    const req = https.request(u, { method: 'POST', lookup, timeout: timeoutMs, headers }, (res) => {
      const chunks = []; let total = 0;
      res.on('data', (c) => { total += c.length;
        if (total > 2 * 1024 * 1024) { req.destroy(); reject(new Error('RESPONSE_TOO_LARGE')); return; }
        chunks.push(c); });
      res.on('error', reject);
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: { get: (n) => res.headers[String(n).toLowerCase()] ?? null },
          json: async () => JSON.parse(text) }); });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('TIMEOUT')); });
    req.on('error', reject);
    req.end(body);
  });
}
export async function routeUserPaidChat({ dataDir, keyDir, messages,
  maxTokens = 512, owner, fetchFn = null, dnsLookup = null, timeoutMs = 60000,
  now = Date.now() } = {}) {
  const deny = (reason, notice) => ({ ok: false, reason, notice,
    network_calls: 0, paid_fallback: false, cost_class: 'USER_PAID' });
  if (owner !== 'user') {
    return deny('PROJECT_PAID_DENIED',
      'Tuyến trả phí chỉ dành cho API của chính người dùng máy này. Việc của dự án CAI không dùng tiền trả phí.');
  }
  if (!dataDir || !path.isAbsolute(dataDir) || !keyDir || !path.isAbsolute(keyDir)) {
    return deny('USER_PAID_DIR_REQUIRED', 'CAI chưa rõ thư mục dữ liệu trên máy này.');
  }
  if (!Array.isArray(messages) || !messages.length
    || messages.some((m) => !m || typeof m.content !== 'string' || !m.content.trim())) {
    return deny('USER_PAID_INPUT_INVALID', 'Nội dung gửi đi đang trống hoặc chưa đúng.');
  }
  if (messages.some((m) => SECRET_RE.test(m.content))) {
    return deny('USER_PAID_SECRET_DENIED',
      'Nội dung có vẻ chứa mật khẩu hoặc chìa khóa nên CAI không gửi ra ngoài.');
  }
  const outCap = Number.isInteger(maxTokens) && maxTokens > 0
    ? Math.min(maxTokens, 8192) : 512;
  const cfg = readConfig(dataDir, now);
  if (cfg.enabled !== true) {
    return deny('USER_PAID_DISABLED',
      'API trả phí của bạn đang tắt nên CAI không gọi. Bạn bật trong Nâng cao nếu muốn dùng.');
  }
  const apiKey = readKey(keyDir);
  if (!apiKey) {
    return deny('USER_PAID_NO_KEY', 'Máy này chưa có key của bạn nên CAI không gọi API trả phí.');
  }
  const est = estimateUsd(cfg, messages, outCap);
  // WS966: giu cho uoc tinh duoi khoa truoc khi goi mang, hai luot
  // song song khong cung vuot tran; settle dieu chinh chenh lech sau.
  const lock = new FencedFileLock(path.join(dataDir, 'user-paid-api.lock'), { timeoutMs: 5000 });
  if (!lock.acquire().ok) return deny('USER_PAID_BUSY', 'CAI đang xử lý một lượt API trả phí khác, bạn thử lại sau ít giây.');
  try {
    const fresh = readConfig(dataDir, now);
    if (fresh.enabled !== true) return deny('USER_PAID_DISABLED', 'API trả phí của bạn đang tắt nên CAI không gọi.');
    if (fresh.spentUsd + est > fresh.monthlyCapUsd) {
      return deny('USER_PAID_CAP_REACHED',
        'Đã chạm trần chi phí bạn đặt cho tháng này nên CAI dừng, không gọi thêm. Bạn tăng trần trong Nâng cao nếu muốn tiếp tục.');
    }
    fresh.spentUsd = round6(fresh.spentUsd + est);
    lock.guardWrite(() => saveConfig(dataDir, fresh));
    Object.assign(cfg, fresh);
  } finally { lock.release(); }
  // SSRF: host phan giai ra IP noi bo thi chan truoc mang (nhu research).
  try {
    const host = new URL(cfg.baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host.includes('%')) throw new Error('private');
    if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error('private'); }
    else {
      const addrs = dnsLookup ? await dnsLookup(host) : await dns.promises.lookup(host, { all: true });
      if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('private');
    }
  } catch {
    settleReserve(dataDir, cfg, est, 0, now, null);
    return deny('USER_PAID_SSRF_BLOCKED', 'Địa chỉ API trỏ vào mạng nội bộ nên CAI chặn, không gửi key ra ngoài.');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let charged = est;
  try {
    const paidBody = JSON.stringify({ model: cfg.model, messages, max_tokens: outCap });
    const paidHeaders = { 'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}` };
    // Khong retry: loi mang/HTTP tinh uoc tinh vao tran, dung ngay.
    const res = fetchFn
      ? await fetchFn(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST', headers: paidHeaders, body: paidBody,
        signal: ctrl.signal, redirect: 'manual' })
      : await pinnedPaidFetch(`${cfg.baseUrl}/chat/completions`,
        { headers: paidHeaders, body: paidBody, timeoutMs });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      settleReserve(dataDir, cfg, est, charged, now, null);
      return { ok: false, reason: 'USER_PAID_REDIRECT_BLOCKED', status: res.status, network_calls: 1, paid_fallback: false, cost_class: 'USER_PAID', notice: 'Nhà cung cấp chuyển hướng sang địa chỉ khác nên CAI dừng để an toàn, không gửi key theo.' };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Da gui ra ngoai, khong ro nha cung cap co tinh tien khong:
      // tinh uoc tinh vao tran cho an toan, khong thu lai mu.
      settleReserve(dataDir, cfg, est, charged, now, null);
      return { ok: false, reason: 'USER_PAID_HTTP_ERROR', status: res.status,
        network_calls: 1, paid_fallback: false, cost_class: 'USER_PAID',
        cost_est_usd: round6(charged),
        notice: 'Nhà cung cấp API của bạn trả lỗi. CAI đã tính lượt này vào trần cho an toàn và không tự thử lại.' };
    }
    const usage = data?.usage;
    let tokens = null;
    // WS967d: usage am truoc day hoan tien tran (spent ve 0, goi tiep
    // vuot tran); usage khong lo lam tran vo nghia. Chi nhan so nguyen
    // >=0 trong gioi han hop ly, sai thi tinh uoc tinh da giu cho.
    if (Number.isInteger(usage?.prompt_tokens) && Number.isInteger(usage?.completion_tokens)
      && usage.prompt_tokens >= 0 && usage.completion_tokens >= 0
      && usage.prompt_tokens <= 10_000_000 && usage.completion_tokens <= 10_000_000) {
      tokens = { in: usage.prompt_tokens, out: usage.completion_tokens };
      charged = (tokens.in * cfg.priceInPer1M
        + tokens.out * cfg.priceOutPer1M) / 1e6;
      if (!Number.isFinite(charged) || charged < 0) { tokens = null; charged = est; }
    }
    settleReserve(dataDir, cfg, est, charged, now, tokens);
    const text = data?.choices?.[0]?.message?.content ?? '';
    return { ok: true, status: res.status, text: String(text),
      provider: USER_PAID_PROVIDER, model: cfg.model,
      cost_class: 'USER_PAID', cost_est_usd: round6(charged),
      spent_usd: round6(cfg.spentUsd), monthly_cap_usd: cfg.monthlyCapUsd,
      network_calls: 1, paid_fallback: false };
  } catch {
    settleReserve(dataDir, cfg, est, charged, now, null);
    return { ok: false, reason: 'USER_PAID_NETWORK_ERROR', network_calls: 1,
      paid_fallback: false, cost_class: 'USER_PAID', cost_est_usd: round6(charged),
      notice: 'Chưa gọi được API của bạn (mạng hoặc hết giờ chờ). CAI đã tính lượt này vào trần cho an toàn.' };
  } finally { clearTimeout(timer); }
}
function round6(n) { return Math.round(n * 1e6) / 1e6; }
function settleReserve(dataDir, cfg, reserved, usd, now, tokens) {
  const lock = new FencedFileLock(path.join(dataDir, 'user-paid-api.lock'), { timeoutMs: 5000 });
  if (lock.acquire().ok) {
    try {
      const fresh = readConfig(dataDir, now);
      fresh.spentUsd = Math.max(0, round6(fresh.spentUsd - reserved + usd));
      lock.guardWrite(() => saveConfig(dataDir, fresh));
      cfg.spentUsd = fresh.spentUsd;
    } finally { lock.release(); }
  }
  const line = JSON.stringify({ at: new Date(now).toISOString(),
    model: cfg.model, tokens_in: tokens?.in ?? null,
    tokens_out: tokens?.out ?? null, cost_est_usd: round6(usd) }) + '\n';
  fs.appendFileSync(path.join(dataDir, USER_PAID_USAGE_FILE), line, { mode: 0o600 });
  try { fs.chmodSync(path.join(dataDir, USER_PAID_USAGE_FILE), 0o600); } catch { /* da 600 */ }
}
