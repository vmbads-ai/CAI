// WS1064: hop thu rieng cho dang ky tren may, noi WS1061 auto-login.
//
// Nguyen tac cung:
// - Chi doc hop thu RIENG da cau hinh cho dang ky; chua cau hinh thi tu
//   choi, khong bao gio doc hop thu chinh cua chu may.
// - Cau hinh host/user/port o file quyen 600; mat khau CHI o kho khoa he
//   dieu hanh (Secret Service qua secret-tool, qua stdin), fail-closed
//   nhu khoa vi WS1061: khong kho thi khong luu, khong lui file thuong.
//   File cau hinh co truong mat khau thi tu choi doc.
// - Chi nhan thu moi <=15 phut, mien gui khop trang dang dang ky; trich
//   ma xac minh hoac link kich hoat https cung mien/mien con cua trang.
//   Link mien la bi chan. Ma/link chi o bo nho tien trinh, dung xong bo.
// - KHONG luu noi dung thu/body/subject/nguoi gui vao dia hay log. So chi
//   ghi: thoi gian, mien trang, loai (ma/link/khong), ket qua, ma bam.
// - IMAP tu cai bang tls/net san co (khong them thu vien): EXAMINE (chi
//   doc), SEARCH theo ngay, FETCH BODY.PEEK (khong danh dau da doc).
//   TLS bat buoc tru may cuc bo (kiem thu gia lap 127.0.0.1).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { spawnSync } from 'node:child_process';
import { probeKeyStore } from './product-key-store.mjs';
import { extractEmailCode, loginVaultDir, normalizeText } from './product-auto-login.mjs';
import { registrableDomain, sameRegistrableDomain } from './product-public-suffix.mjs';

export const SIGNUP_MAILBOX_SERVICE = 'cai-signup-mailbox';
export const SIGNUP_MAIL_MAX_AGE_MS = 15 * 60 * 1000;

const HOST_RE = /^[a-z0-9][a-z0-9.-]{1,253}$/i;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

function configFile(dir, env) {
  return path.join(loginVaultDir({ dir, env }), 'signup-mailbox.json');
}
function ledgerFile(dir, env) {
  return path.join(loginVaultDir({ dir, env }), 'signup-mail-ledger.jsonl');
}

// ------------------------------------------------------------- cau hinh
export function validateMailboxConfig(input = {}) {
  if (!input || typeof input !== 'object') return { ok: false, reason: 'invalid-config' };
  if ('password' in input || 'pass' in input || 'secret' in input) {
    return { ok: false, reason: 'password-in-file' };
  }
  const host = String(input.host ?? '').trim().toLowerCase();
  const user = String(input.user ?? '').trim();
  const port = input.port == null ? 993 : Number(input.port);
  const mailbox = String(input.mailbox ?? 'INBOX').trim() || 'INBOX';
  const useTls = input.tls !== false;
  if (!HOST_RE.test(host) && !LOOPBACK.has(host)) return { ok: false, reason: 'invalid-host' };
  if (!user || /[\r\n"]/.test(user) || user.length > 254) return { ok: false, reason: 'invalid-user' };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, reason: 'invalid-port' };
  if (/[\r\n"]/.test(mailbox) || mailbox.length > 200) return { ok: false, reason: 'invalid-mailbox' };
  if (!useTls && !LOOPBACK.has(host)) return { ok: false, reason: 'tls-required' };
  return { ok: true, config: { host, port, user, mailbox, tls: useTls } };
}

export function saveMailboxConfig({ dir, env = process.env, config } = {}) {
  const v = validateMailboxConfig(config);
  if (!v.ok) return { ok: false, reason: v.reason };
  const vaultDir = loginVaultDir({ dir, env });
  fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  const file = configFile(dir, env);
  fs.writeFileSync(file, `${JSON.stringify(v.config, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { ok: true, config: v.config };
}

export function loadMailboxConfig({ dir, env = process.env } = {}) {
  let raw;
  try { raw = fs.readFileSync(configFile(dir, env), 'utf8'); }
  catch { return { ok: false, config: null, reason: 'not-configured' }; }
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { ok: false, config: null, reason: 'invalid-config' }; }
  const v = validateMailboxConfig(parsed);
  if (!v.ok) return { ok: false, config: null, reason: v.reason };
  return { ok: true, config: v.config, reason: null };
}

// ------------------------------------------------- mat khau: kho he thong
function defaultRunner(args, input, env, timeoutMs) {
  const r = spawnSync('secret-tool', args, {
    input, encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 65536,
  });
  return { status: r.status, stdout: r.stdout ?? '', error: r.error ? String(r.error.code ?? 'spawn-error') : null };
}

function secretTool({ action, config, value, env, runner }) {
  const attrs = ['service', SIGNUP_MAILBOX_SERVICE, 'host', config.host, 'user', config.user];
  const args = action === 'store'
    ? ['store', `--label=CAI hop thu dang ky ${config.host}`, ...attrs]
    : [action, ...attrs];
  try { return (runner ?? defaultRunner)(args, value ?? '', env, 8000); }
  catch { return { status: null, stdout: '', error: 'runner-error' }; }
}

// Fail-closed nhu khoa vi: khong kho he thong thi tu choi, khong file thuong.
export function storeMailboxPassword({ dir, env = process.env, runner, password } = {}) {
  const loaded = loadMailboxConfig({ dir, env });
  if (!loaded.ok) return { ok: false, backend: null, reason: loaded.reason };
  if (!password || /[\r\n]/.test(password)) return { ok: false, backend: null, reason: 'invalid' };
  const probe = probeKeyStore({ env, runner });
  if (!probe.available) return { ok: false, backend: null, reason: probe.reason ?? 'no-os-keyring' };
  const stored = secretTool({ action: 'store', config: loaded.config, value: password, env, runner });
  if (stored.status !== 0) return { ok: false, backend: null, reason: stored.error ?? 'secret-tool-store-failed' };
  const back = lookupMailboxPassword({ dir, env, runner });
  if (!back.ok || back.value !== password) {
    secretTool({ action: 'clear', config: loaded.config, env, runner });
    return { ok: false, backend: null, reason: 'verify-failed' };
  }
  return { ok: true, backend: 'secret-service', reason: null };
}

export function lookupMailboxPassword({ dir, env = process.env, runner } = {}) {
  const loaded = loadMailboxConfig({ dir, env });
  if (!loaded.ok) return { ok: false, value: null, reason: loaded.reason };
  const probe = probeKeyStore({ env, runner });
  if (!probe.available) return { ok: false, value: null, reason: probe.reason ?? 'no-os-keyring' };
  const r = secretTool({ action: 'lookup', config: loaded.config, env, runner });
  if (r.status === 0 && r.stdout) {
    return { ok: true, value: String(r.stdout).replace(/\r?\n$/, ''), reason: null };
  }
  return { ok: false, value: null, reason: 'not-found' };
}

export function mailboxStatus({ dir, env = process.env, runner } = {}) {
  const loaded = loadMailboxConfig({ dir, env });
  if (!loaded.ok) {
    return { configured: false, reason: loaded.reason, hasPassword: false,
      notice: 'Chua co hop thu rieng cho dang ky. Tao mot hop thu rieng roi cau hinh mot lan, CAI khong doc hop thu chinh.' };
  }
  const { host, port, user, mailbox, tls: useTls } = loaded.config;
  const at = user.indexOf('@');
  const maskedUser = at > 0 ? `${user[0]}***${user.slice(at)}` : '***';
  return {
    configured: true, host, port, user: maskedUser, mailbox, tls: useTls,
    hasPassword: lookupMailboxPassword({ dir, env, runner }).ok,
    notice: 'Hop thu rieng cho dang ky; mat khau chi o kho khoa he dieu hanh, CAI chi doc thu moi khop mien trang.',
  };
}

// ------------------------------------------------------------------- so
export function appendSignupMailLedger({ dir, env = process.env, site, kind = 'none', outcome, hash = null } = {}) {
  const vaultDir = loginVaultDir({ dir, env });
  fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  const entry = {
    ts: new Date().toISOString(),
    site: String(site ?? '').slice(0, 100),
    kind: ['code', 'link', 'none'].includes(kind) ? kind : 'none',
    outcome: String(outcome ?? 'unknown').slice(0, 60),
    hash: hash ? String(hash).slice(0, 16) : null,
  };
  const file = ledgerFile(dir, env);
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return entry;
}

export function readSignupMailLedger({ dir, env = process.env, limit = 50 } = {}) {
  try {
    return fs.readFileSync(ledgerFile(dir, env), 'utf8').trim().split('\n').filter(Boolean)
      .slice(-limit).map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

const hashOf = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

// --------------------------------------------------------- link kich hoat
// Chi https cung mien trang hoac mien con; link la bi chan (chong lua
// chuyen huong ra ngoai). Uu tien link co tu khoa kich hoat/xac minh.
export function extractActivationLink({ body = '', site = '' } = {}) {
  const siteHost = normalizeText(site).replace(/^www\./, '');
  // WS1071: trang la hau to cong cong tran (github.io, co.uk) thi
  // khong phai mot trang that, khong nhan link nao (fail-closed).
  if (!siteHost || !registrableDomain(siteHost)) {
    return { ok: false, link: null, reason: 'invalid-site' };
  }
  const text = String(body).replace(/&amp;/gi, '&');
  const urls = text.match(/https:\/\/[^\s<>"')\]]+/gi) ?? [];
  const clean = urls.map((u) => u.replace(/[.,;:]+$/, ''));
  const allowed = [];
  let foreign = 0;
  for (const raw of clean) {
    let url;
    try { url = new URL(raw); } catch { continue; }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    // WS1071: cung mien con cua trang VA cung mien dang ky PSL
    // (bar.github.io khac foo.github.io; example.co.uk.evil.com la).
    if ((host === siteHost || host.endsWith(`.${siteHost}`))
      && sameRegistrableDomain(host, siteHost)) allowed.push(raw);
    else foreign += 1;
  }
  if (!allowed.length) {
    return { ok: false, link: null, reason: foreign ? 'foreign-link-blocked' : 'no-link-found' };
  }
  const keyword = /(verify|confirm|activate|activation|kich-hoat|xac-minh|xac-nhan|magic|sign-?in|login)/i;
  const best = allowed.find((u) => keyword.test(u)) ?? allowed[0];
  return { ok: true, link: best, reason: null };
}

// ------------------------------------------------------------------ IMAP
function defaultConnect({ host, port, tls: useTls, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const socket = useTls
      ? tls.connect({ host, port, servername: host, rejectUnauthorized: true, timeout: timeoutMs })
      : net.connect({ host, port, timeout: timeoutMs });
    const onError = (err) => reject(err);
    socket.once('error', onError);
    socket.once(useTls ? 'secureConnect' : 'connect', () => {
      socket.removeListener('error', onError);
      resolve(socket);
    });
  });
}

const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function imapDate(ms) {
  const d = new Date(ms);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

// Doc toi khi thay dong ket thuc lenh "<tag> OK|NO|BAD"; tra phan tho.
// Noi dung thu chi song trong bo dem nay roi bo, khong ghi log/dia.
function readUntilTag(socket, tag, timeoutMs, state) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('imap-timeout')); }, timeoutMs);
    const onData = (chunk) => {
      state.buffer += chunk.toString('utf8');
      const lines = state.buffer.split('\r\n');
      for (const line of lines) {
        if (line.startsWith(`${tag} `)) {
          cleanup();
          const out = state.buffer;
          state.buffer = '';
          resolve({ ok: line.startsWith(`${tag} OK`), text: out });
          return;
        }
      }
    };
    const onError = () => { cleanup(); reject(new Error('imap-error')); };
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
    };
    socket.on('data', onData);
    socket.once('error', onError);
  });
}

async function imapCommand(socket, state, tag, command, timeoutMs) {
  const pending = readUntilTag(socket, tag, timeoutMs, state);
  socket.write(`${tag} ${command}\r\n`);
  return pending;
}

function parseFetch(text) {
  const internal = text.match(/INTERNALDATE "([^"]+)"/)?.[1] ?? null;
  const literals = [];
  const re = /\{(\d+)\}\r\n/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const len = Number(m[1]);
    literals.push(text.slice(re.lastIndex, re.lastIndex + len));
    re.lastIndex += len;
  }
  return { internalDate: internal, header: literals[0] ?? '', body: literals.slice(1).join('\n') };
}

function headerValue(header, name) {
  const unfolded = String(header).replace(/\r?\n[ \t]+/g, ' ');
  const m = unfolded.match(new RegExp(`^${name}:\\s*(.*)$`, 'im'));
  return m ? m[1].trim() : '';
}

function decodeBody(body, header) {
  let text = String(body ?? '');
  const encoding = headerValue(header, 'Content-Transfer-Encoding').toLowerCase();
  try {
    if (encoding === 'quoted-printable' || /=[0-9A-F]{2}/.test(text)) {
      text = text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi,
        (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    } else if (encoding === 'base64') {
      text = Buffer.from(text.replace(/\s+/g, ''), 'base64').toString('utf8');
    }
  } catch { /* giu nguyen ban tho de quet ma/link */ }
  return text;
}

// Lay ma/link cho mot trang tu hop thu rieng. Tra ma/link chi trong bo
// nho cho noi goi; so ghi chi co ma bam. Loi khong lo mat khau/noi dung.
export async function fetchSignupCode({
  site, dir, env = process.env, runner, now = Date.now(),
  maxAgeMs = SIGNUP_MAIL_MAX_AGE_MS, timeoutMs = 15000, connect = defaultConnect,
} = {}) {
  const siteHost = normalizeText(site).replace(/^www\./, '');
  const ledger = (kind, outcome, hash = null) =>
    appendSignupMailLedger({ dir, env, site: siteHost, kind, outcome, hash });
  if (!siteHost) { ledger('none', 'invalid-site'); return { ok: false, kind: null, reason: 'invalid-site' }; }
  const loaded = loadMailboxConfig({ dir, env });
  if (!loaded.ok) { ledger('none', loaded.reason); return { ok: false, kind: null, reason: loaded.reason }; }
  const pw = lookupMailboxPassword({ dir, env, runner });
  if (!pw.ok) { ledger('none', pw.reason); return { ok: false, kind: null, reason: pw.reason }; }
  const config = loaded.config;
  let socket = null;
  try {
    socket = await connect({ host: config.host, port: config.port, tls: config.tls, timeoutMs });
    const state = { buffer: '' };
    await readUntilTag(socket, '*', timeoutMs, state).catch(() => null);
    const login = await imapCommand(socket, state, 'a1',
      `LOGIN ${quote(config.user)} ${quote(pw.value)}`, timeoutMs);
    if (!login.ok) { ledger('none', 'login-failed'); return { ok: false, kind: null, reason: 'login-failed' }; }
    const examine = await imapCommand(socket, state, 'a2',
      `EXAMINE ${quote(config.mailbox)}`, timeoutMs);
    if (!examine.ok) { ledger('none', 'mailbox-unavailable'); return { ok: false, kind: null, reason: 'mailbox-unavailable' }; }
    const search = await imapCommand(socket, state, 'a3',
      `SEARCH SINCE ${imapDate(now - 24 * 60 * 60 * 1000)}`, timeoutMs);
    const seqs = (search.text.match(/\* SEARCH([^\r\n]*)/)?.[1] ?? '')
      .trim().split(/\s+/).filter(Boolean).map(Number).filter(Number.isInteger);
    let foreignLink = false;
    // WS1068: ma/link mot lan da tra cho noi goi thi khong tra
    // lai (so chi co ma bam de doi chieu, khong luu ma that).
    const usedHashes = new Set(readSignupMailLedger({ dir, env, limit: 200 })
      .filter((e) => e.site === siteHost && e.outcome === 'found' && e.hash)
      .map((e) => `${e.kind}:${e.hash}`));
    let alreadyUsed = null;
    // Thu moi nhat truoc, toi da 20 thu gan nhat.
    for (const seq of seqs.slice(-20).reverse()) {
      const fetched = await imapCommand(socket, state, `f${seq}`,
        `FETCH ${seq} (INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM DATE SUBJECT CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT])`,
        timeoutMs);
      if (!fetched.ok) continue;
      const mail = parseFetch(fetched.text);
      const receivedAt = Date.parse(mail.internalDate ?? headerValue(mail.header, 'Date'));
      if (!Number.isFinite(receivedAt) || now - receivedAt > maxAgeMs || receivedAt - now > 60 * 1000) continue;
      const from = headerValue(mail.header, 'From');
      const subject = headerValue(mail.header, 'Subject');
      const body = decodeBody(mail.body, mail.header);
      const code = extractEmailCode({ subject, body, from, site: siteHost, receivedAt, now, maxAgeMs });
      if (code.ok) {
        if (usedHashes.has(`code:${hashOf(code.code)}`)
          || alreadyUsed === 'code-already-used') {
          // Ma moi nhat da dung thi ma cu hon da bi thay the,
          // khong gui ma cu len trang.
          alreadyUsed = 'code-already-used';
        } else {
          ledger('code', 'found', hashOf(code.code));
          return { ok: true, kind: 'code', code: code.code, reason: null };
        }
      }
      if (code.reason === 'sender-mismatch') continue;
      const link = extractActivationLink({ body, site: siteHost });
      if (link.ok) {
        if (usedHashes.has(`link:${hashOf(link.link)}`)) {
          alreadyUsed = alreadyUsed ?? 'link-already-used';
          continue;
        }
        ledger('link', 'found', hashOf(link.link));
        return { ok: true, kind: 'link', link: link.link, reason: null };
      }
      if (link.reason === 'foreign-link-blocked') foreignLink = true;
    }
    const reason = alreadyUsed
      ?? (foreignLink ? 'foreign-link-blocked' : 'no-matching-mail');
    ledger('none', reason);
    return { ok: false, kind: null, reason };
  } catch {
    ledger('none', 'imap-error');
    return { ok: false, kind: null, reason: 'imap-error' };
  } finally {
    try { socket?.write('a9 LOGOUT\r\n'); } catch { /* da dong */ }
    try { socket?.end(); } catch { /* da dong */ }
    try { socket?.destroy(); } catch { /* da dong */ }
  }
}

// Adapter noi WS1061: emailCodeProvider cho runAutoLoginAbsent({emailReader}).
// Tra {code} hoac {link} da boc san; runAutoLoginAbsent dung ngay, khong
// can dua body thu qua lai. Chua cau hinh thi tra rong de dung cho chu may.
export function createEmailCodeProvider(opts = {}) {
  return async ({ site } = {}) => {
    const result = await fetchSignupCode({ ...opts, site });
    if (!result.ok) return { reason: result.reason };
    return result.kind === 'code' ? { code: result.code } : { link: result.link };
  };
}
export const emailCodeProvider = createEmailCodeProvider;
