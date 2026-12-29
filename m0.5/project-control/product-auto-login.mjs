// WS1061: CAI tu dang nhap/xac nhan khi chu may vang mat.
//
// Pham vi da chot voi chu may:
// - Tu chon cach dang nhap: Google -> email+ma -> mat khau da luu -> vi Web3.
// - Mat khau manh rieng tung trang, luu kho khoa he dieu hanh (Secret
//   Service qua secret-tool, khoa di qua stdin, khong qua argv/log).
//   Kho he thong chua dung duoc thi mat khau lui file quyen 600 va bao ro
//   backend; KHOA VI thi chi kho he thong, khong bao gio file thuong.
// - Tu lay ma xac minh trong email (adapter doc thu do noi goi cap; module
//   nay chi boc ma, kiem tuoi thu va mien gui).
// - Vi chi ky dang nhap SIWE (EIP-4361) cho trang trong danh sach cho phep,
//   ky tai cho tren may. Cam tuyet doi khi vang: chuyen tien, duyet hop
//   dong/token, moi giao dich ton gas, ky du lieu co cau truc (permit),
//   eth_sign. Khoa vi/mat khau khong len VPS/GitHub/chat: module khong co
//   duong gui ra ngoai, so ghi chi chua ma bam chu ky.
// - Dung va cho chu may khi gap: giay to tuy than, the/thanh toan, ma gui
//   ve dien thoai, chu ky phap ly, CAPTCHA, viec la khong nhan dien duoc.
// - Moi luot dang nhap/ky deu ghi so (JSONL quyen 600) da loc bi mat.
//
// Hoc tu chuan ngoai: EIP-4361 (domain/nonce/issued-at chong lua dao va
// phat lai), EIP-191 personal_sign, mat khau dai+rieng tung trang luu
// trong kho khoa he dieu hanh (OWASP). Phan khong hoc: khong tu giai
// CAPTCHA, khong ky permit/approval du trang goi la "dang nhap".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { probeKeyStore } from './product-key-store.mjs';

export const AUTO_LOGIN_SERVICE = 'cai-login';
export const LOGIN_METHODS = ['google', 'email-code', 'saved-password', 'wallet'];

// ---------------------------------------------------------------- dung cho
// Tin hieu trang dang nhap -> ly do dung cho chu may (null = duoc di tiep).
// Nhan dien ca tieng Viet khong dau va tieng Anh; uu tien dung som nhat.
const STOP_RULES = [
  ['identity-document', /(cccd|cmnd|ho chieu|passport|identity document|government id|verify your identity|xac minh danh tinh|giay to tuy than|driver'?s license|bang lai)/],
  ['payment-card', /(card number|so the|credit card|debit card|payment method|phuong thuc thanh toan|add (a )?card|them the|cvv|cvc|billing)/],
  ['phone-otp', /(sms|text message|tin nhan|so dien thoai|phone number|ma gui ve dien thoai|otp.{0,20}(phone|dien thoai)|verify (your )?phone|xac minh so dien thoai)/],
  ['legal-signature', /(ky ten|chu ky|sign (the )?(contract|agreement|document)|ky hop dong|ky van ban|digital signature|e-?signature)/],
  ['captcha', /(captcha|i'?m not a robot|toi khong phai robot|verify you are human|xac minh ban la con nguoi|hcaptcha|recaptcha|turnstile)/],
];

export function normalizeText(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase();
}

// signals: { text, fieldTypes:[], fieldNames:[] } tu trang dang nhap.
export function classifyStopSignal(signals = {}) {
  const text = normalizeText([
    signals.text ?? '',
    ...(signals.fieldNames ?? []),
    ...(signals.buttons ?? []),
  ].join(' \n '));
  const types = (signals.fieldTypes ?? []).map((t) => String(t).toLowerCase());
  if (types.includes('file') && /(cccd|passport|identity|giay to|ho chieu)/.test(text)) {
    return 'identity-document';
  }
  for (const [reason, re] of STOP_RULES) {
    if (re.test(text)) return reason;
  }
  return null;
}

// WS1068: loi hop thu dang ky noi loi thuong + duong phuc hoi,
// khong de reason ky thuat lam nguoi moi tu doan.
export const EMAIL_NOTICE = {
  'not-configured': 'Chưa có hộp thư riêng cho đăng ký nên CAI chưa lấy được mã. Cấu hình hộp thư riêng một lần trong Cài đặt nâng cao, rồi thử lại.',
  'invalid-config': 'Cấu hình hộp thư đăng ký chưa đúng nên CAI dừng. Kiểm tra lại máy chủ thư/tên hộp thư trong Cài đặt nâng cao, rồi thử lại.',
  'password-in-file': 'File cấu hình hộp thư chứa mật khẩu nên CAI từ chối đọc. Xóa mật khẩu khỏi file, nhập lại vào kho khóa hệ điều hành, rồi thử lại.',
  'login-failed': 'Hộp thư đăng ký từ chối đăng nhập (mật khẩu hộp thư có thể đã đổi). Nhập lại mật khẩu hộp thư vào kho khóa, rồi thử lại.',
  'mailbox-unavailable': 'Hộp thư đăng ký chưa mở được thư mục thư. Kiểm tra tên thư mục hộp thư, rồi thử lại.',
  'imap-error': 'CAI chưa nối được tới hộp thư đăng ký. Kiểm tra mạng rồi thử lại; mã cũ có thể đã hết hạn, hãy xin mã mới trên trang.',
  'no-matching-mail': 'Chưa thấy thư mã mới khớp trang trong hộp thư đăng ký. Chờ một lúc hoặc xin gửi lại mã trên trang, rồi thử lại.',
  'foreign-link-blocked': 'Thư gửi link sang miền lạ nên CAI chặn, không bấm. Cần bạn tự xem thư đó.',
  'code-already-used': 'Mã trong thư đã được dùng một lần nên CAI không dùng lại. Xin mã mới trên trang, rồi thử lại.',
  'link-already-used': 'Link kích hoạt trong thư đã được dùng một lần nên CAI không dùng lại. Xin link mới trên trang, rồi thử lại.',
  'stale-email': 'Mã trong thư đã cũ/hết hạn nên CAI không dùng. Xin mã mới trên trang, rồi thử lại.',
  'sender-mismatch': 'Thư mã không phải từ miền của trang nên CAI chặn. Cần bạn tự xem thư đó.',
  'no-code-found': 'Chưa lấy được mã xác minh trong email — dừng chờ bạn.',
  'vault-corrupt': 'Kho mật khẩu trên máy đang hỏng nên CAI dừng, không ghi đè. Cần bạn phục hồi file kho hoặc nhập lại mật khẩu.',
  'no-os-keyring': 'Kho khóa hệ điều hành chưa dùng được nên CAI dừng. Mở kho khóa đăng nhập của máy, rồi thử lại.',
  'not-found': 'Chưa có mật khẩu đã lưu cho trang này trong kho khóa. Lưu mật khẩu của trang vào kho khóa, rồi thử lại.',
};

export const STOP_NOTICE = {
  'identity-document': 'Trang đòi giấy tờ tùy thân — cần bạn tự làm, CAI dừng tại đây.',
  'payment-card': 'Trang đòi thẻ/thanh toán — cần bạn tự làm, CAI dừng tại đây.',
  'phone-otp': 'Trang đòi mã gửi về điện thoại — cần bạn tự nhập, CAI dừng tại đây.',
  'legal-signature': 'Trang đòi ký văn bản/hợp đồng — cần bạn tự ký, CAI dừng tại đây.',
  captcha: 'Trang đòi xác minh người thật (CAPTCHA) — cần bạn tự bấm, CAI dừng tại đây.',
  unknown: 'Trang đăng nhập lạ, CAI không nhận diện chắc chắn — dừng chờ bạn.',
  'wallet-not-allowed': 'Trang chưa nằm trong danh sách cho phép ký ví — dừng chờ bạn duyệt.',
  'wallet-request-denied': 'Yêu cầu ví không phải ký đăng nhập an toàn (có thể là chuyển tiền/duyệt hợp đồng) — CAI đã chặn.',
};

// ------------------------------------------------------------- chon cach vao
// available: cach trang dang mo. Chi chon cach da du dieu kien an toan:
// google can tai khoan da dang nhap san tren trinh duyet cua may;
// email-code can adapter doc thu; saved-password can co mat khau da luu;
// wallet can trang trong danh sach cho phep + co khoa vi trong kho he thong.
export function chooseLoginMethod({
  available = [], googleSignedIn = false, emailReaderReady = false,
  hasSavedPassword = false, walletAllowed = false, hasWalletKey = false,
} = {}) {
  const has = (m) => available.includes(m);
  if (has('google') && googleSignedIn) return { method: 'google', reason: 'google-signed-in' };
  if (has('email-code') && emailReaderReady) return { method: 'email-code', reason: 'email-code-ready' };
  if (has('saved-password') && hasSavedPassword) return { method: 'saved-password', reason: 'saved-password-exists' };
  if (has('wallet') && walletAllowed && hasWalletKey) return { method: 'wallet', reason: 'wallet-allowlisted' };
  if (has('wallet') && !walletAllowed) return { method: null, reason: 'wallet-not-allowed' };
  return { method: null, reason: 'unknown' };
}

// --------------------------------------------------------------- mat khau
const PW_CLASSES = [
  'abcdefghijkmnpqrstuvwxyz',
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  '23456789',
  '!@#$%^&*()-_=+[]{}',
];

export function generateSitePassword({ length = 24, randomBytes = crypto.randomBytes } = {}) {
  if (!Number.isInteger(length) || length < 16 || length > 128) {
    throw new Error('do dai mat khau phai tu 16 den 128');
  }
  const all = PW_CLASSES.join('');
  const pick = (set) => {
    // Loai bo thien lech modulo bang cach lay byte va bo qua vung du.
    const limit = 256 - (256 % set.length);
    for (;;) {
      const b = randomBytes(1)[0];
      if (b < limit) return set[b % set.length];
    }
  };
  const chars = PW_CLASSES.map((set) => pick(set));
  while (chars.length < length) chars.push(pick(all));
  // Tron Fisher-Yates bang so ngau nhien that.
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function passwordFingerprint(password) {
  return crypto.createHash('sha256').update(String(password)).digest('hex').slice(0, 16);
}

// ------------------------------------------------------------------- kho
const SITE_RE = /^[a-z0-9][a-z0-9.-]{1,63}$/;
const KIND_RE = /^(password|wallet-key)$/;

export function siteIdFromUrl(url) {
  try {
    const host = new URL(String(url)).hostname.toLowerCase();
    return SITE_RE.test(host) ? host : null;
  } catch { return null; }
}

function defaultRunner(args, input, env, timeoutMs) {
  const r = spawnSync('secret-tool', args, {
    input, encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 65536,
  });
  return { status: r.status, stdout: r.stdout ?? '', error: r.error ? String(r.error.code ?? 'spawn-error') : null };
}

function secretTool({ action, site, kind, value, env, runner, timeoutMs = 8000 }) {
  const attrs = ['service', AUTO_LOGIN_SERVICE, 'site', site, 'kind', kind];
  const args = action === 'store'
    ? ['store', `--label=CAI dang nhap ${site}`, ...attrs]
    : [action, ...attrs];
  try {
    return (runner ?? defaultRunner)(args, value ?? '', env, timeoutMs);
  } catch {
    return { status: null, stdout: '', error: 'runner-error' };
  }
}

export function loginVaultDir({ dir, env = process.env } = {}) {
  return dir ?? path.join(env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'cai');
}

function fallbackFile(dir) { return path.join(dir, 'login-vault.json'); }

// WS1068: file kho hong (JSON rach/sai dang) phai fail-closed:
// khong doc nhu rong roi ghi de lam mat moi mat khau cu. Thieu
// file thi rong binh thuong; hong thi bao vault-corrupt va giu
// nguyen file de chu may phuc hoi.
function readFallback(dir) {
  let raw;
  try { raw = fs.readFileSync(fallbackFile(dir), 'utf8'); }
  catch (err) {
    return err?.code === 'ENOENT'
      ? { ok: true, data: {} } : { ok: false, data: null };
  }
  try {
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data)
      ? { ok: true, data } : { ok: false, data: null };
  } catch { return { ok: false, data: null }; }
}

function writeFallback(dir, data) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = fallbackFile(dir);
  // Ghi tam roi doi ten: mat dien giua chung khong rach file kho.
  const tmpFile = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmpFile, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(tmpFile, 0o600);
  fs.renameSync(tmpFile, file);
  fs.chmodSync(file, 0o600);
}

// Luu bi mat dang nhap. kind='wallet-key': chi kho he thong, thieu thi
// tu choi (fail-closed). kind='password': uu tien kho he thong, lui file
// 600 kem bao ro backend de giao dien noi that voi chu may.
export function storeLoginSecret({ site, kind = 'password', value, dir, env = process.env, runner } = {}) {
  if (!SITE_RE.test(String(site ?? '')) || !KIND_RE.test(kind) || !value) {
    return { ok: false, backend: null, reason: 'invalid' };
  }
  const probe = probeKeyStore({ env, runner });
  if (probe.available) {
    const stored = secretTool({ action: 'store', site, kind, value, env, runner });
    if (stored.status === 0) {
      const back = lookupLoginSecret({ site, kind, dir, env, runner, osOnly: true });
      if (back.ok && back.value === value) {
        return { ok: true, backend: 'secret-service', reason: null };
      }
      secretTool({ action: 'clear', site, kind, env, runner });
      if (kind === 'wallet-key') return { ok: false, backend: null, reason: 'verify-failed' };
    } else if (kind === 'wallet-key') {
      return { ok: false, backend: null, reason: stored.error ?? 'secret-tool-store-failed' };
    }
  } else if (kind === 'wallet-key') {
    return { ok: false, backend: null, reason: probe.reason ?? 'no-os-keyring' };
  }
  const vaultDir = loginVaultDir({ dir, env });
  const current = readFallback(vaultDir);
  if (!current.ok) return { ok: false, backend: null, reason: 'vault-corrupt' };
  current.data[`${site}|${kind}`] = value;
  writeFallback(vaultDir, current.data);
  return { ok: true, backend: 'file-0600', reason: probe.reason ?? 'secret-tool-store-failed' };
}

export function lookupLoginSecret({ site, kind = 'password', dir, env = process.env, runner, osOnly = false } = {}) {
  if (!SITE_RE.test(String(site ?? '')) || !KIND_RE.test(kind)) {
    return { ok: false, value: null, backend: null, reason: 'invalid' };
  }
  const probe = probeKeyStore({ env, runner });
  if (probe.available) {
    const r = secretTool({ action: 'lookup', site, kind, env, runner });
    if (r.status === 0 && r.stdout) {
      return { ok: true, value: String(r.stdout).replace(/\r?\n$/, ''), backend: 'secret-service', reason: null };
    }
  }
  if (osOnly || kind === 'wallet-key') {
    return { ok: false, value: null, backend: null, reason: probe.reason ?? 'not-found' };
  }
  const current = readFallback(loginVaultDir({ dir, env }));
  if (!current.ok) {
    return { ok: false, value: null, backend: null, reason: 'vault-corrupt' };
  }
  const value = current.data[`${site}|${kind}`];
  if (typeof value === 'string' && value) {
    return { ok: true, value, backend: 'file-0600', reason: null };
  }
  return { ok: false, value: null, backend: null, reason: 'not-found' };
}

export function clearLoginSecret({ site, kind = 'password', dir, env = process.env, runner } = {}) {
  if (!SITE_RE.test(String(site ?? '')) || !KIND_RE.test(kind)) return { ok: false, reason: 'invalid' };
  const probe = probeKeyStore({ env, runner });
  if (probe.available) secretTool({ action: 'clear', site, kind, env, runner });
  const vaultDir = loginVaultDir({ dir, env });
  const current = readFallback(vaultDir);
  if (!current.ok) return { ok: false, reason: 'vault-corrupt' };
  delete current.data[`${site}|${kind}`];
  if (fs.existsSync(fallbackFile(vaultDir))) writeFallback(vaultDir, current.data);
  return { ok: true, reason: null };
}

// Tao mat khau rieng cho trang va luu ngay; khong tra mat khau ra ngoai
// tru khi noi goi can dien vao trang dang ky (returnValue=true, chi trong
// bo nho tien trinh tren may). Trung van tay voi trang khac thi tao lai.
export function createSitePassword({ site, dir, env = process.env, runner, returnValue = false, knownFingerprints = [] } = {}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const password = generateSitePassword();
    const fingerprint = passwordFingerprint(password);
    if (knownFingerprints.includes(fingerprint)) continue;
    const stored = storeLoginSecret({ site, kind: 'password', value: password, dir, env, runner });
    if (!stored.ok) return { ok: false, backend: stored.backend, reason: stored.reason, fingerprint: null };
    return {
      ok: true, backend: stored.backend, reason: stored.reason, fingerprint,
      ...(returnValue ? { value: password } : {}),
    };
  }
  return { ok: false, backend: null, reason: 'fingerprint-collision', fingerprint: null };
}

// ---------------------------------------------------------------- ma email
// Boc ma xac minh tu mot thu. Chi nhan thu moi (mac dinh 15 phut), mien
// gui khop trang (hoac mien con/cha), ma 4-8 ky tu gan tu khoa xac minh.
// Khong nhan nam, so tien, so dien thoai dai.
const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk',
  'com.vn', 'net.vn', 'org.vn', 'edu.vn', 'gov.vn', 'info.vn',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.jp', 'or.jp', 'ne.jp', 'ac.jp', 'go.jp',
  'com.br', 'com.cn', 'com.tw', 'com.hk', 'com.sg', 'com.my',
  'co.kr', 'co.in', 'com.mx', 'com.ar', 'co.za', 'com.tr',
  'com.pl', 'co.nz', 'com.co', 'com.pe', 'com.ve', 'com.eg',
  'com.ng', 'com.pk', 'com.bd', 'com.ph', 'co.id', 'co.th',
  'com.ua', 'com.ro', 'com.gr', 'com.pt', 'com.es', 'co.il',
]);
export function registrableDomain(host) {
  const labels = String(host ?? '').toLowerCase().replace(/^www\./, '')
    .split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  return MULTI_PART_SUFFIXES.has(lastTwo)
    ? labels.slice(-3).join('.') : lastTwo;
}

export function extractEmailCode({
  subject = '', body = '', from = '', site = '',
  receivedAt = null, now = Date.now(), maxAgeMs = 15 * 60 * 1000,
} = {}) {
  if (receivedAt != null) {
    const t = typeof receivedAt === 'number' ? receivedAt : Date.parse(receivedAt);
    if (!Number.isFinite(t) || now - t > maxAgeMs || t - now > 60 * 1000) {
      return { ok: false, code: null, reason: 'stale-email' };
    }
  }
  if (site) {
    const fromHost = normalizeText(from).match(/@([a-z0-9.-]+)/)?.[1] ?? '';
    const siteHost = normalizeText(site).replace(/^www\./, '');
    const bare = fromHost.replace(/^www\./, '');
    // WS1068: hau to cong cong nhieu phan (co.uk, com.vn...) thi
    // mien dang ky la 3 nhan; lay 2 nhan cuoi lam evil.co.uk
    // khop example.co.uk. So mien dang ky that, khong so duoi.
    if (!bare || registrableDomain(bare) !== registrableDomain(siteHost)) {
      return { ok: false, code: null, reason: 'sender-mismatch' };
    }
  }
  const text = `${subject}\n${body}`;
  const keyword = /(ma xac (minh|nhan)|ma dang nhap|verification code|security code|one[- ]time (code|passcode)|otp|your code|code is|ma cua ban)/i;
  const norm = normalizeText(text);
  const candidates = [];
  const re = /\b(\d{4,8}|[A-Z0-9]{6,8})\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const code = m[1];
    if (/^\d{4}$/.test(code) && Number(code) >= 1900 && Number(code) <= 2100) continue;
    const around = norm.slice(Math.max(0, m.index - 80), m.index + code.length + 40);
    const score = keyword.test(around) ? 2 : 0;
    candidates.push({ code, score, index: m.index });
  }
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  const best = candidates.find((c) => c.score > 0) ?? (candidates.length === 1 ? candidates[0] : null);
  if (!best) return { ok: false, code: null, reason: 'no-code-found' };
  return { ok: true, code: best.code, reason: null };
}

// --------------------------------------------------------------------- so
// WS1068: so chi ghi truong trong danh sach trang voi dang gia
// tri kiem tra duoc. Dien tap thay truong la (note/detail long
// nhau/reason chua mat khau) lot thang vao so; loc theo ten
// truong la chua du. signatureHash chi nhan ma bam hex ngan.
const LEDGER_FIELDS = {
  site: (v) => (typeof v === 'string' && SITE_RE.test(v) ? v : null),
  method: (v) => (LOGIN_METHODS.includes(v) ? v : null),
  outcome: (v) => (/^[a-z][a-z-]{1,40}$/.test(String(v ?? '')) ? v : 'other'),
  reason: (v) => (v == null ? null
    : /^[a-z][a-z0-9-]{1,60}$/.test(String(v)) ? v : 'other'),
  absent: (v) => v === true,
  via: (v) => (/^[a-z][a-z-]{1,20}$/.test(String(v ?? '')) ? v : null),
  address: (v) => (/^0x[0-9a-fA-F]{40}$/.test(String(v ?? '')) ? v : null),
  chainId: (v) => (Number.isInteger(v) && v > 0 ? v : null),
  signatureHash: (v) => (/^[0-9a-f]{8,32}$/.test(String(v ?? '')) ? v : null),
};

export function appendLoginLedger({ dir, env = process.env, entry = {} } = {}) {
  const vaultDir = loginVaultDir({ dir, env });
  fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  const clean = { ts: new Date().toISOString() };
  for (const [k, check] of Object.entries(LEDGER_FIELDS)) {
    if (!(k in entry)) continue;
    const v = check(entry[k]);
    if (v !== null && v !== undefined) clean[k] = v;
    else if (k === 'reason' && entry[k] == null) clean[k] = null;
  }
  const file = path.join(vaultDir, 'login-ledger.jsonl');
  fs.appendFileSync(file, `${JSON.stringify(clean)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return clean;
}

export function readLoginLedger({ dir, env = process.env, limit = 50 } = {}) {
  const file = path.join(loginVaultDir({ dir, env }), 'login-ledger.jsonl');
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean)
      .slice(-limit).map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

// ------------------------------------------------------------- vi Web3/SIWE
// Keccak-256 (khong phai SHA3-256) tu cai bang BigInt, kiem bang vector
// chuan trong test. Chi dung de ky dang nhap, khong ky giao dich.
const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const KECCAK_ROT = [
  [0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56], [27, 20, 39, 8, 14],
];
const MASK64 = (1n << 64n) - 1n;
const rotl64 = (x, n) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK64);

export function keccak256(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  const rate = 136;
  const padded = Buffer.alloc(Math.ceil((bytes.length + 1) / rate) * rate);
  bytes.copy(padded);
  padded[bytes.length] |= 0x01;
  padded[padded.length - 1] |= 0x80;
  const s = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i += 1) {
      let lane = 0n;
      for (let b = 7; b >= 0; b -= 1) lane = (lane << 8n) | BigInt(padded[off + i * 8 + b]);
      s[i] ^= lane;
    }
    for (let round = 0; round < 24; round += 1) {
      const c = [], d = [];
      for (let x = 0; x < 5; x += 1) c[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
      for (let x = 0; x < 5; x += 1) d[x] = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1);
      for (let x = 0; x < 5; x += 1) for (let y = 0; y < 5; y += 1) s[x + 5 * y] ^= d[x];
      const bState = new Array(25).fill(0n);
      for (let x = 0; x < 5; x += 1) {
        for (let y = 0; y < 5; y += 1) {
          bState[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(s[x + 5 * y], KECCAK_ROT[x][y]);
        }
      }
      for (let x = 0; x < 5; x += 1) {
        for (let y = 0; y < 5; y += 1) {
          s[x + 5 * y] = bState[x + 5 * y]
            ^ ((~bState[((x + 1) % 5) + 5 * y] & MASK64) & bState[((x + 2) % 5) + 5 * y]);
        }
      }
      s[0] ^= KECCAK_RC[round];
    }
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i += 1) {
    let lane = s[i];
    for (let b = 0; b < 8; b += 1) { out[i * 8 + b] = Number(lane & 0xffn); lane >>= 8n; }
  }
  return out;
}

// secp256k1 bang BigInt: chi ky/khoi phuc dia chi cho dang nhap.
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = {
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
};
const mod = (a, m = P) => ((a % m) + m) % m;
function modInv(a, m = P) {
  let [oldR, r] = [mod(a, m), m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  return mod(oldS, m);
}
function pointAdd(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.x === b.x && mod(a.y + b.y) === 0n) return null;
  const slope = a.x === b.x && a.y === b.y
    ? mod(3n * a.x * a.x * modInv(2n * a.y))
    : mod((b.y - a.y) * modInv(b.x - a.x));
  const x = mod(slope * slope - a.x - b.x);
  return { x, y: mod(slope * (a.x - x) - a.y) };
}
function pointMul(k, point = G) {
  let result = null;
  let addend = point;
  let scalar = mod(k, N);
  while (scalar > 0n) {
    if (scalar & 1n) result = pointAdd(result, addend);
    addend = pointAdd(addend, addend);
    scalar >>= 1n;
  }
  return result;
}
const bigToHex = (v, len = 64) => v.toString(16).padStart(len, '0');

export function walletAddressFromPrivateKey(privateKeyHex) {
  const d = parsePrivateKey(privateKeyHex);
  if (d === null) return null;
  const pub = pointMul(d);
  const hash = keccak256(Buffer.from(bigToHex(pub.x) + bigToHex(pub.y), 'hex'));
  return `0x${hash.subarray(12).toString('hex')}`;
}

function parsePrivateKey(privateKeyHex) {
  const hex = String(privateKeyHex ?? '').trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  const d = BigInt(`0x${hex}`);
  return d > 0n && d < N ? d : null;
}

export function personalSignDigest(message) {
  const body = Buffer.from(String(message), 'utf8');
  const prefix = Buffer.from(`\x19Ethereum Signed Message:\n${body.length}`, 'utf8');
  return keccak256(Buffer.concat([prefix, body]));
}

// Ky xac dinh RFC6979 (HMAC-SHA256), s thap (EIP-2), v = 27/28.
export function signPersonalMessage({ privateKeyHex, message } = {}) {
  const d = parsePrivateKey(privateKeyHex);
  if (d === null) return { ok: false, signature: null, reason: 'invalid-wallet-key' };
  const digest = personalSignDigest(message);
  const z = mod(BigInt(`0x${digest.toString('hex')}`), N);
  const xOctets = Buffer.from(bigToHex(d), 'hex');
  const hOctets = Buffer.from(bigToHex(z), 'hex');
  let v = Buffer.alloc(32, 0x01);
  let kState = Buffer.alloc(32, 0x00);
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  kState = hmac(kState, Buffer.concat([v, Buffer.from([0x00]), xOctets, hOctets]));
  v = hmac(kState, v);
  kState = hmac(kState, Buffer.concat([v, Buffer.from([0x01]), xOctets, hOctets]));
  v = hmac(kState, v);
  for (;;) {
    v = hmac(kState, v);
    const k = BigInt(`0x${v.toString('hex')}`);
    if (k > 0n && k < N) {
      const rPoint = pointMul(k);
      const r = mod(rPoint.x, N);
      if (r !== 0n) {
        let s = mod(modInv(k, N) * mod(z + r * d, N), N);
        if (s !== 0n) {
          let recovery = Number(rPoint.y & 1n) | (rPoint.x >= N ? 2 : 0);
          if (s > N / 2n) { s = N - s; recovery ^= 1; }
          return {
            ok: true,
            signature: `0x${bigToHex(r)}${bigToHex(s)}${(27 + recovery).toString(16).padStart(2, '0')}`,
            reason: null,
          };
        }
      }
    }
    kState = hmac(kState, Buffer.concat([v, Buffer.from([0x00])]));
    v = hmac(kState, v);
  }
}

export function recoverPersonalSigner({ message, signature } = {}) {
  const hex = String(signature ?? '').replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{130}$/.test(hex)) return null;
  const r = BigInt(`0x${hex.slice(0, 64)}`);
  const s = BigInt(`0x${hex.slice(64, 128)}`);
  const vByte = parseInt(hex.slice(128, 130), 16);
  const recovery = vByte >= 27 ? vByte - 27 : vByte;
  if (r <= 0n || r >= N || s <= 0n || s >= N || recovery > 3) return null;
  const x = r + BigInt(recovery >> 1) * N;
  if (x >= P) return null;
  const alpha = mod(x * x * x + 7n);
  let y = 1n;
  // Can bac hai mod p (p % 4 == 3): y = alpha^((p+1)/4)
  let exp = (P + 1n) / 4n;
  let base = alpha;
  let result = 1n;
  while (exp > 0n) {
    if (exp & 1n) result = mod(result * base);
    base = mod(base * base);
    exp >>= 1n;
  }
  y = result;
  if (mod(y * y) !== alpha) return null;
  if (Number(y & 1n) !== (recovery & 1)) y = P - y;
  const z = mod(BigInt(`0x${personalSignDigest(message).toString('hex')}`), N);
  const rInv = modInv(r, N);
  const pub = pointAdd(
    pointMul(mod(-z * rInv, N)),
    pointMul(mod(s * rInv, N), { x, y }),
  );
  if (!pub) return null;
  const hash = keccak256(Buffer.from(bigToHex(pub.x) + bigToHex(pub.y), 'hex'));
  return `0x${hash.subarray(12).toString('hex')}`;
}

// ------------------------------------------------------------ kiem SIWE
const DANGEROUS_STATEMENT = /(transfer|approve|allowance|permit|spend|send (token|eth|fund)|chuyen tien|duyet (hop dong|token)|rut tien|withdraw|claim.*(token|reward).*(pay|fee)|gas fee|phi gas)/i;

export function parseSiweMessage(message) {
  const text = String(message ?? '');
  const lines = text.split('\n');
  const head = lines[0]?.match(/^(?:([a-z][a-z0-9+.-]*):\/\/)?([^\s]+) wants you to sign in with your Ethereum account:$/);
  if (!head) return null;
  const address = lines[1]?.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(address ?? '')) return null;
  const fields = {};
  let statement = '';
  for (const line of lines.slice(2)) {
    const m = line.match(/^(URI|Version|Chain ID|Nonce|Issued At|Expiration Time|Not Before|Request ID): (.+)$/);
    if (m) fields[m[1]] = m[2].trim();
    else if (line.trim() && !line.startsWith('- ')) statement = line.trim();
  }
  return {
    scheme: head[1] ?? null, domain: head[2].toLowerCase(), address,
    statement, uri: fields.URI ?? null, version: fields.Version ?? null,
    chainId: fields['Chain ID'] ? Number(fields['Chain ID']) : null,
    nonce: fields.Nonce ?? null, issuedAt: fields['Issued At'] ?? null,
    expirationTime: fields['Expiration Time'] ?? null,
    notBefore: fields['Not Before'] ?? null,
  };
}

// Chi ky khi: trang trong danh sach cho phep, domain/URI khop trang dang
// mo, dia chi khop vi cua may, nonce du dai, thoi gian con tuoi, cau noi
// khong chua y chuyen tien/duyet. Sai bat ky dieu nao: tu choi, ghi so.
export function validateSiweForAbsentSigning({
  message, pageUrl, allowedSites = [], walletAddress = null,
  allowedChainIds = [1], now = Date.now(), maxAgeMs = 10 * 60 * 1000,
} = {}) {
  const deny = (reason) => ({ ok: false, reason, parsed: null });
  const parsed = parseSiweMessage(message);
  if (!parsed) return deny('not-siwe-message');
  const site = siteIdFromUrl(pageUrl);
  if (!site) return deny('invalid-page-url');
  const allowed = allowedSites.map((s) => String(s).toLowerCase().replace(/^www\./, ''));
  if (!allowed.includes(site.replace(/^www\./, ''))) return deny('wallet-not-allowed');
  if (parsed.domain.replace(/^www\./, '') !== site.replace(/^www\./, '')) return deny('domain-mismatch');
  if (parsed.scheme && parsed.scheme !== 'https') return deny('scheme-not-https');
  let uriHost = null;
  try { uriHost = new URL(parsed.uri).hostname.toLowerCase(); } catch { return deny('invalid-uri'); }
  if (uriHost.replace(/^www\./, '') !== site.replace(/^www\./, '')) return deny('uri-mismatch');
  if (parsed.version !== '1') return deny('version-not-1');
  if (!allowedChainIds.includes(parsed.chainId)) return deny('chain-not-allowed');
  if (!/^[A-Za-z0-9]{8,}$/.test(parsed.nonce ?? '')) return deny('nonce-too-short');
  const issued = Date.parse(parsed.issuedAt ?? '');
  if (!Number.isFinite(issued) || now - issued > maxAgeMs || issued - now > 60 * 1000) {
    return deny('issued-at-stale');
  }
  if (parsed.expirationTime) {
    const exp = Date.parse(parsed.expirationTime);
    if (!Number.isFinite(exp) || exp <= now) return deny('expired');
  }
  if (parsed.notBefore) {
    const nb = Date.parse(parsed.notBefore);
    if (!Number.isFinite(nb) || nb > now) return deny('not-yet-valid');
  }
  if (walletAddress && parsed.address.toLowerCase() !== String(walletAddress).toLowerCase()) {
    return deny('address-mismatch');
  }
  if (parsed.statement && DANGEROUS_STATEMENT.test(normalizeText(parsed.statement))) {
    return deny('dangerous-statement');
  }
  return { ok: true, reason: null, parsed };
}

// Phan loai yeu cau vi tu trang. Khi vang chi personal_sign SIWE dat
// kiem o tren; moi thu khac (giao dich, typed data/permit, eth_sign,
// sendCalls, switch/add chain kem giao dich...) deu chan.
export function classifyWalletRequest({ method, params } = {}) {
  const m = String(method ?? '');
  if (m === 'personal_sign') {
    const message = Array.isArray(params) ? params.find((p) => typeof p === 'string' && p.includes('sign in with your Ethereum account')) : null;
    return message
      ? { decision: 'siwe-check', reason: null, message }
      : { decision: 'deny', reason: 'wallet-request-denied', message: null };
  }
  if (m === 'eth_requestAccounts' || m === 'eth_accounts' || m === 'eth_chainId') {
    return { decision: 'read-only', reason: null, message: null };
  }
  return { decision: 'deny', reason: 'wallet-request-denied', message: null };
}

// Ky dang nhap vi khi vang: doc khoa tu kho he thong, kiem SIWE, ky tai
// cho, ghi so chi ma bam chu ky. Khoa khong bao gio tra ra ngoai.
export function signWalletLoginAbsent({
  message, pageUrl, allowedSites = [], allowedChainIds = [1],
  site, dir, env = process.env, runner, now = Date.now(),
} = {}) {
  const siteId = site ?? siteIdFromUrl(pageUrl);
  const key = lookupLoginSecret({ site: siteId, kind: 'wallet-key', dir, env, runner, osOnly: true });
  const ledger = (outcome, reason, extra = {}) => appendLoginLedger({
    dir, env,
    entry: { site: siteId, method: 'wallet', outcome, reason, absent: true, ...extra },
  });
  if (!key.ok) {
    ledger('stopped', key.reason ?? 'no-wallet-key');
    return { ok: false, signature: null, reason: key.reason ?? 'no-wallet-key' };
  }
  const address = walletAddressFromPrivateKey(key.value);
  const check = validateSiweForAbsentSigning({
    message, pageUrl, allowedSites, allowedChainIds, walletAddress: address, now,
  });
  if (!check.ok) {
    ledger('denied', check.reason);
    return { ok: false, signature: null, reason: check.reason };
  }
  const signed = signPersonalMessage({ privateKeyHex: key.value, message });
  if (!signed.ok) {
    ledger('stopped', signed.reason);
    return { ok: false, signature: null, reason: signed.reason };
  }
  ledger('signed', null, {
    address, chainId: check.parsed.chainId,
    signatureHash: crypto.createHash('sha256').update(signed.signature).digest('hex').slice(0, 16),
  });
  return { ok: true, signature: signed.signature, address, reason: null };
}

// Danh sach trang cho phep ky vi: chi chu may them vao (qua giao dien/
// CLI tren may), mac dinh rong = khong ky trang nao khi vang.
export function readWalletAllowlist({ dir, env = process.env } = {}) {
  try {
    const data = JSON.parse(fs.readFileSync(
      path.join(loginVaultDir({ dir, env }), 'login-allowlist.json'), 'utf8',
    ));
    return {
      walletSites: Array.isArray(data.walletSites)
        ? data.walletSites.filter((s) => SITE_RE.test(String(s))) : [],
      chainIds: Array.isArray(data.chainIds) && data.chainIds.length
        ? data.chainIds.filter((n) => Number.isInteger(n) && n > 0) : [1],
    };
  } catch { return { walletSites: [], chainIds: [1] }; }
}

export function setWalletAllowlist({ dir, env = process.env, walletSites, chainIds } = {}) {
  const current = readWalletAllowlist({ dir, env });
  const next = {
    walletSites: (walletSites ?? current.walletSites)
      .map((s) => String(s).toLowerCase()).filter((s) => SITE_RE.test(s)),
    chainIds: (chainIds ?? current.chainIds).filter((n) => Number.isInteger(n) && n > 0),
  };
  if (!next.chainIds.length) next.chainIds = [1];
  const vaultDir = loginVaultDir({ dir, env });
  fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  const file = path.join(vaultDir, 'login-allowlist.json');
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return next;
}

// ------------------------------------------------------------- dieu phoi
// Ke hoach dang nhap khi vang tu tin hieu trang. browser/email adapter do
// noi goi cap (trinh duyet tren may, hop thu da ket noi); module quyet
// dinh cach vao/dung va ghi so, khong tu mo mang.
export function planAutoLogin({
  pageUrl, signals = {}, available = [], googleSignedIn = false,
  emailReaderReady = false, hasSavedPassword = false,
  allowedWalletSites = [], hasWalletKey = false,
} = {}) {
  const site = siteIdFromUrl(pageUrl);
  if (!site) return { action: 'stop', site: null, method: null, reason: 'unknown', notice: STOP_NOTICE.unknown };
  const stop = classifyStopSignal(signals);
  if (stop) return { action: 'stop', site, method: null, reason: stop, notice: STOP_NOTICE[stop] };
  const walletAllowed = allowedWalletSites
    .map((s) => String(s).toLowerCase().replace(/^www\./, ''))
    .includes(site.replace(/^www\./, ''));
  const choice = chooseLoginMethod({
    available, googleSignedIn, emailReaderReady, hasSavedPassword, walletAllowed, hasWalletKey,
  });
  if (!choice.method) {
    return { action: 'stop', site, method: null, reason: choice.reason, notice: STOP_NOTICE[choice.reason] ?? STOP_NOTICE.unknown };
  }
  return { action: 'login', site, method: choice.method, reason: choice.reason, notice: null };
}

// Chay mot luot: adapter = { google(), emailCode(code), savedPassword(pw),
// wallet() } tra { ok, signals? }. Sau moi buoc kiem lai tin hieu dung
// (trang co the chuyen sang doi the/ma dien thoai giua chung).
export async function runAutoLoginAbsent({
  pageUrl, signals = {}, available = [], googleSignedIn = false,
  emailReader = null, allowedWalletSites = [], allowedChainIds = [1],
  adapter = {}, dir, env = process.env, runner, now = Date.now(),
  osOnlyPassword = false,
} = {}) {
  const site = siteIdFromUrl(pageUrl);
  // WS1065: adapter trinh duyet bat osOnlyPassword — mat khau dien vao
  // trang chi tu kho khoa he dieu hanh, khong lui file 600.
  const saved = site ? lookupLoginSecret({ site, kind: 'password', dir, env, runner, osOnly: osOnlyPassword }) : { ok: false };
  const walletKey = site
    ? lookupLoginSecret({ site, kind: 'wallet-key', dir, env, runner, osOnly: true })
    : { ok: false };
  const plan = planAutoLogin({
    pageUrl, signals, available, googleSignedIn,
    emailReaderReady: typeof emailReader === 'function',
    hasSavedPassword: saved.ok, allowedWalletSites, hasWalletKey: walletKey.ok,
  });
  const ledger = (outcome, reason, extra = {}) => appendLoginLedger({
    dir, env,
    entry: { site: plan.site, method: plan.method, outcome, reason, absent: true, ...extra },
  });
  if (plan.action === 'stop') {
    ledger('stopped', plan.reason);
    return { ok: false, ...plan };
  }
  try {
    let result;
    if (plan.method === 'google') {
      result = await adapter.google();
    } else if (plan.method === 'email-code') {
      const mail = await emailReader({ site: plan.site, pageUrl });
      // WS1064: hop thu rieng boc san {code}/{link} (body khong qua lai);
      // adapter cu tra thu tho thi boc ma nhu truoc.
      if (mail?.code) {
        result = await adapter.emailCode(mail.code);
      } else if (mail?.link) {
        if (typeof adapter.activationLink !== 'function') {
          ledger('stopped', 'activation-link-no-adapter');
          return { ok: false, action: 'stop', site: plan.site, method: plan.method, reason: 'activation-link-no-adapter', notice: 'Trang gửi link kích hoạt qua email — cần bạn tự bấm, CAI dừng tại đây.' };
        }
        result = await adapter.activationLink(mail.link);
      } else if (mail?.reason && !mail?.body && !mail?.subject) {
        // WS1068: hop thu WS1064 da ket luan ly do (chua cau hinh,
        // sai mat khau, ma da dung...); giu nguyen, khong boc lai
        // thanh sender-mismatch/no-code-found gay hieu lam.
        ledger('stopped', mail.reason);
        return { ok: false, action: 'stop', site: plan.site, method: plan.method,
          reason: mail.reason,
          notice: EMAIL_NOTICE[mail.reason] ?? EMAIL_NOTICE['no-code-found'] };
      } else {
        const extracted = extractEmailCode({ ...mail, site: plan.site, now });
        if (!extracted.ok) {
          const reason = extracted.reason ?? 'no-code-found';
          ledger('stopped', reason);
          return { ok: false, action: 'stop', site: plan.site, method: plan.method, reason,
            notice: EMAIL_NOTICE[reason] ?? EMAIL_NOTICE['no-code-found'] };
        }
        result = await adapter.emailCode(extracted.code);
      }
    } else if (plan.method === 'saved-password') {
      result = await adapter.savedPassword(saved.value);
    } else {
      result = await adapter.wallet({
        sign: (message) => signWalletLoginAbsent({
          message, pageUrl, allowedSites: allowedWalletSites, allowedChainIds,
          site: plan.site, dir, env, runner, now,
        }),
      });
    }
    const afterStop = result?.signals ? classifyStopSignal(result.signals) : null;
    if (afterStop) {
      ledger('stopped', afterStop);
      return { ok: false, action: 'stop', site: plan.site, method: plan.method, reason: afterStop, notice: STOP_NOTICE[afterStop] };
    }
    const ok = result?.ok === true;
    ledger(ok ? 'logged-in' : 'failed', ok ? null : (result?.reason ?? 'adapter-failed'));
    return { ok, action: ok ? 'done' : 'stop', site: plan.site, method: plan.method, reason: ok ? null : (result?.reason ?? 'adapter-failed'), notice: ok ? null : STOP_NOTICE.unknown };
  } catch {
    ledger('failed', 'adapter-error');
    return { ok: false, action: 'stop', site: plan.site, method: plan.method, reason: 'adapter-error', notice: STOP_NOTICE.unknown };
  }
}
