// WS1065: adapter trinh duyet that noi kho CAI de King dung gian tiep.
//
// King (hoac noi goi) chi giao { url, account? } va nhan ket qua
// da-dang-nhap / cho-chu-may / loi. Mat khau chi di mot duong duy nhat:
// kho khoa he dieu hanh (Secret Service, osOnly — khong lui file 600)
// -> bo nho tien trinh CAI tren may -> o mat khau cua dung mien trang
// qua Input.insertText tren CDP pipe. Mat khau khong qua King/chat/log/
// so/API tra ve, khong nam trong ma JS tiem vao trang.
//
// Chon CDP qua --remote-debugging-pipe thay vi cong TCP/Playwright/
// extension (nghien cuu WS1065): khong mo cong nao (cong CDP la quyen
// dieu khien toan bo trinh duyet, khong xac thuc), khong them thu vien
// (Playwright la optionalDependency nang, can tai trinh duyet rieng),
// khong cai extension vao trinh duyet ca nhan. Ho so trinh duyet RIENG
// cua CAI (~/.config/cai/browser-profile): khong doc ho so/kho mat khau
// trinh duyet cua chu may; chu may dang nhap Google mot lan trong ho so
// CAI nay neu muon dung cach Google.
//
// Chan cung truoc khi dien bi mat: mien trang hien tai phai khop mien
// duoc giao (redirect la -> dung, khong dien), https bat buoc tru trang
// cuc bo 127.0.0.1/localhost (kiem thu). Dung cho chu may khi gap giay
// to/the/ma dien thoai/chu ky/CAPTCHA/viec la (dung lai WS1061), ke ca
// giua chung. Moi luot ghi so login-ledger WS1061 (da loc bi mat).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  siteIdFromUrl, normalizeText, classifyStopSignal, planAutoLogin,
  runAutoLoginAbsent, lookupLoginSecret, appendLoginLedger,
  readWalletAllowlist, classifyWalletRequest, walletAddressFromPrivateKey,
  loginVaultDir, STOP_NOTICE,
} from './product-auto-login.mjs';
import { createEmailCodeProvider, mailboxStatus } from './product-signup-mailbox.mjs';
import { normalizeHost, registrableDomain } from './product-public-suffix.mjs';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ yeu cau vao
export function sameSiteHost(a, b) {
  const bare = (h) => String(h ?? '').toLowerCase().replace(/^www\./, '');
  return bare(a) !== '' && bare(a) === bare(b);
}

// WS1068: mien con cua dung trang (login.example.com cua
// example.com) la cung trang cho link kich hoat/trang da vao;
// dien mat khau van chi dung mien chinh xac (guardDomain).
export function hostWithinSite(host, site) {
  // WS1071: chuan hoa IDN/punycode + trang phai la mien dang ky that
  // theo PSL (foo.github.io khong nam trong "github.io" tran).
  const bare = (h) => (normalizeHost(h) ?? '').replace(/^www\./, '');
  const h = bare(host); const s = bare(site);
  return h !== '' && s !== '' && registrableDomain(s) !== null
    && (h === s || h.endsWith(`.${s}`));
}

export function validateLoginRequest({ url, account } = {}) {
  let parsed;
  try { parsed = new URL(String(url ?? '')); } catch {
    return { ok: false, reason: 'invalid-url', notice: 'Địa chỉ trang chưa đúng dạng.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'url-has-credentials', notice: 'Địa chỉ trang không được chứa sẵn tài khoản/mật khẩu.' };
  }
  const site = siteIdFromUrl(parsed.href);
  if (!site) return { ok: false, reason: 'invalid-url', notice: 'Địa chỉ trang chưa đúng dạng.' };
  // WS1071: dia chi la hau to cong cong tran (github.io, co.uk) khong
  // phai trang cua rieng ai, dung truoc khi dien bat cu bi mat nao.
  if (!registrableDomain(parsed.hostname)) {
    return { ok: false, reason: 'public-suffix-site', notice: 'Địa chỉ này là hậu tố miền dùng chung, chưa phải trang của riêng một nơi. Hãy nhập địa chỉ trang đầy đủ.' };
  }
  const loopback = LOOPBACK.has(parsed.hostname.toLowerCase());
  if (parsed.protocol !== 'https:' && !(loopback && parsed.protocol === 'http:')) {
    return { ok: false, reason: 'https-required', notice: 'CAI chỉ tự đăng nhập trên trang https để mật khẩu không lộ trên đường truyền.' };
  }
  let cleanAccount = null;
  if (account != null && String(account).trim() !== '') {
    cleanAccount = String(account).trim();
    if (cleanAccount.length > 254 || /[\s<>"']/.test(cleanAccount)) {
      return { ok: false, reason: 'invalid-account', notice: 'Tên tài khoản chưa đúng dạng.' };
    }
  }
  parsed.hash = '';
  return { ok: true, site, url: parsed.href, account: cleanAccount, loopback };
}

// ------------------------------------------------- cai dat (khong bi mat)
// login-settings.json 600: googleReady (chu may da dang nhap Google mot
// lan trong trinh duyet CAI), defaultAccount, accounts theo trang.
// Tuyet doi khong nhan truong mat khau/khoa vao file nay.
const SETTINGS_FILE = 'login-settings.json';
const SECRET_KEY = /pass|secret|private|key|token|otp|seed|mnemonic/i;

export function loadLoginSettings({ dir, env = process.env } = {}) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(loginVaultDir({ dir, env }), SETTINGS_FILE), 'utf8'));
    return {
      googleReady: data?.googleReady === true,
      defaultAccount: typeof data?.defaultAccount === 'string' ? data.defaultAccount : null,
      accounts: data?.accounts && typeof data.accounts === 'object' ? data.accounts : {},
    };
  } catch {
    return { googleReady: false, defaultAccount: null, accounts: {} };
  }
}

export function saveLoginSettings({ dir, env = process.env, patch = {} } = {}) {
  for (const k of Object.keys(patch)) {
    if (SECRET_KEY.test(k)) return { ok: false, reason: 'secret-field-refused' };
  }
  const current = loadLoginSettings({ dir, env });
  const next = { ...current };
  if ('googleReady' in patch) next.googleReady = patch.googleReady === true;
  if ('defaultAccount' in patch) {
    const v = patch.defaultAccount == null ? null : String(patch.defaultAccount).trim();
    if (v && (v.length > 254 || /[\s<>"']/.test(v))) return { ok: false, reason: 'invalid-account' };
    next.defaultAccount = v || null;
  }
  if ('accounts' in patch) {
    if (!patch.accounts || typeof patch.accounts !== 'object') return { ok: false, reason: 'invalid-accounts' };
    const accounts = {};
    for (const [site, account] of Object.entries(patch.accounts)) {
      if (!siteIdFromUrl(`https://${site}`) || typeof account !== 'string'
        || account.length > 254 || /[\s<>"']/.test(account)) {
        return { ok: false, reason: 'invalid-accounts' };
      }
      accounts[site.toLowerCase()] = account;
    }
    next.accounts = accounts;
  }
  const vaultDir = loginVaultDir({ dir, env });
  fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  const file = path.join(vaultDir, SETTINGS_FILE);
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { ok: true, settings: next };
}

export function browserProfileDir({ dir, env = process.env } = {}) {
  return path.join(loginVaultDir({ dir, env }), 'browser-profile');
}

export function findChromium(env = process.env) {
  const names = env.CAI_CHROMIUM ? [env.CAI_CHROMIUM]
    : ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome'];
  for (const name of names) {
    if (name.includes('/')) {
      try { fs.accessSync(name, fs.constants.X_OK); return name; } catch { /* tiep */ }
      continue;
    }
    for (const d of String(env.PATH ?? '').split(':').filter(Boolean)) {
      const candidate = path.join(d, name);
      try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* tiep */ }
    }
  }
  return null;
}

const maskAccount = (a) => {
  if (!a) return null;
  const [user, domain] = String(a).split('@');
  if (!domain) return `${String(a).slice(0, 2)}…`;
  return `${user.slice(0, 2)}…@${domain}`;
};

export function browserLoginStatus({ dir, env = process.env } = {}) {
  const settings = loadLoginSettings({ dir, env });
  const chromium = findChromium(env);
  return {
    chromiumAvailable: Boolean(chromium),
    profileReady: fs.existsSync(browserProfileDir({ dir, env })),
    googleReady: settings.googleReady,
    defaultAccount: maskAccount(settings.defaultAccount),
    hasDefaultAccount: Boolean(settings.defaultAccount),
    accountSites: Object.keys(settings.accounts),
    notice: chromium
      ? 'CAI dùng trình duyệt riêng của CAI trên máy này để tự đăng nhập; mật khẩu chỉ lấy từ kho khóa hệ điều hành và không hiện ở đây.'
      : 'Chưa thấy trình duyệt Chromium trên máy này nên CAI chưa tự đăng nhập được.',
  };
}

// ------------------------------------------- doc trang (khong doc bi mat)
// Probe chi lay: dia chi, chu hien thi rut gon, loai/ten o nhap, chu nut.
// Khong bao gio doc gia tri o mat khau.
const PROBE_SCRIPT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (el) => [el.innerText, el.value, el.getAttribute('aria-label'), el.title]
    .filter(Boolean).join(' ').trim().slice(0, 120);
  const inputs = [...document.querySelectorAll('input')].filter(vis).map((el) => ({
    type: (el.type || 'text').toLowerCase(),
    name: [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.autocomplete]
      .filter(Boolean).join(' ').slice(0, 120),
    autocomplete: el.autocomplete || '',
  }));
  const buttons = [...document.querySelectorAll('button, a, input[type=submit], input[type=button], [role=button]')]
    .filter(vis).map(label).filter(Boolean).slice(0, 40);
  return { url: location.href, title: document.title.slice(0, 120),
    text: (document.body?.innerText || '').slice(0, 4000), inputs, buttons };
})()`;

export function classifyProbe(probe = {}) {
  const inputs = probe.inputs ?? [];
  const text = normalizeText([probe.text ?? '', ...(probe.buttons ?? [])].join('\n'));
  const hasPassword = inputs.some((i) => i.type === 'password');
  const hasEmail = inputs.some((i) => i.type === 'email'
    || /(email|e-mail|tai khoan|username|user name|ten dang nhap)/.test(normalizeText(i.name)));
  const hasCode = inputs.some((i) => /(one-time-code)/.test(i.autocomplete ?? '')
    || /(ma xac|verification code|otp|security code|ma dang nhap)/.test(normalizeText(i.name)));
  const available = [];
  if (/(google)/.test(text) && /(dang nhap|sign in|log ?in|continue|tiep tuc)/.test(text)) available.push('google');
  if (hasCode || (hasEmail && /(gui ma|send (a )?code|nhan ma|email.*ma|ma.*email|dang nhap bang email|sign in with email)/.test(text))) {
    available.push('email-code');
  }
  if (hasPassword) available.push('saved-password');
  if (/(vi|wallet|metamask|web3|ethereum|siwe|sign in with ethereum)/.test(text)) available.push('wallet');
  return {
    available,
    hasPassword, hasEmail, hasCode,
    signals: {
      text: probe.text ?? '',
      fieldTypes: inputs.map((i) => i.type),
      fieldNames: inputs.map((i) => i.name),
      buttons: probe.buttons ?? [],
    },
  };
}

function looksLoggedIn(probe, site, startUrl = null) {
  if (!probe?.url) return false;
  let host; let pathname;
  try { ({ hostname: host, pathname } = new URL(probe.url)); } catch { return false; }
  if (!hostWithinSite(host, site)) return false;
  // WS1068: trang bao sai mat khau/ma khong bao gio la da vao,
  // ke ca khi dia chi da doi sang /login-failed.
  if (looksRejected(probe)) return false;
  const { hasPassword, hasCode } = classifyProbe(probe);
  if (hasPassword || hasCode) return false;
  const text = normalizeText(probe.text ?? '');
  if (/(dang xuat|log ?out|sign out|xin chao|welcome|my account|tai khoan cua toi|trang ca nhan)/.test(text)) return true;
  // Khong co dau hieu ro thi chi coi la da vao khi dia chi da doi khoi
  // trang dang nhap ban dau (tranh nham trang email-code/vi la da vao).
  if (startUrl) {
    try { return new URL(startUrl).pathname !== pathname && text.length > 0; } catch { return false; }
  }
  return false;
}

function looksRejected(probe) {
  const text = normalizeText(probe?.text ?? '');
  return /(sai mat khau|mat khau khong dung|incorrect password|invalid password|dang nhap that bai|login failed|ma xac minh khong dung|invalid code|incorrect code)/.test(text);
}

// ------------------------------------------------------------ CDP qua pipe
class CdpPipe {
  constructor(child) {
    this.child = child;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    child.stdio[4].on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      let idx;
      while ((idx = this.buffer.indexOf(0)) >= 0) {
        const raw = this.buffer.subarray(0, idx).toString('utf8');
        this.buffer = this.buffer.subarray(idx + 1);
        if (!raw) continue;
        let msg;
        try { msg = JSON.parse(raw); } catch { continue; }
        const waiter = this.pending.get(msg.id);
        if (!waiter) continue;
        this.pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(`cdp-${msg.error.code ?? 'error'}`));
        else waiter.resolve(msg.result ?? {});
      }
    });
    child.on('exit', () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error('browser-closed'));
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId = null, timeoutMs = 20000) {
    if (this.child.exitCode != null) return Promise.reject(new Error('browser-closed'));
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`cdp-timeout:${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.child.stdio[3].write(`${payload}\0`);
    });
  }
}

const LIGHT_ARGS = [
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio',
  '--renderer-process-limit=1', '--disable-sync',
];

async function launchBrowser({ profileDir, headless, env, chromiumPath }) {
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  const args = [
    `--user-data-dir=${profileDir}`, '--remote-debugging-pipe',
    // Co man hinh (phien chu may): giu sandbox + da tien trinh day du.
    // Khong man hinh/kiem thu nhe: renderer thuong sap duoi tran tai
    // nguyen (TasksMax/RAM cua cai-light-test, do that WS1065) nen dung
    // mot tien trinh; ho so rieng + kiem mien van giu nguyen.
    ...(headless ? ['--headless=new', '--no-sandbox', '--single-process',
      '--no-zygote', '--in-process-gpu'] : []), ...LIGHT_ARGS,
  ];
  // DBUS gia/hong (test cach ly) lam Chromium treo: chi truyen khi socket
  // that ton tai. detached de dong sach ca cay tien trinh khi xong.
  const spawnEnv = { ...env };
  const dbus = String(spawnEnv.DBUS_SESSION_BUS_ADDRESS ?? '');
  const dbusPath = dbus.match(/unix:path=([^,]+)/)?.[1];
  if (dbus && (!dbusPath || !fs.existsSync(dbusPath))) delete spawnEnv.DBUS_SESSION_BUS_ADDRESS;
  const child = spawn(chromiumPath, args, {
    env: spawnEnv, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
  });
  const cdp = new CdpPipe(child);
  const { targetInfos } = await cdp.send('Target.getTargets');
  let target = (targetInfos ?? []).find((t) => t.type === 'page');
  if (!target) {
    const created = await cdp.send('Target.createTarget', { url: 'about:blank' });
    target = { targetId: created.targetId };
  }
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  return { child, cdp, sessionId };
}

async function closeBrowser({ child, cdp }) {
  try { await cdp.send('Browser.close', {}, null, 3000); } catch { /* da dong */ }
  await sleep(300);
  const killTree = (signal) => {
    try { process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch { /* da dong */ } }
  };
  if (child.exitCode == null) killTree('SIGTERM');
  await sleep(300);
  killTree('SIGKILL');
  child.stdio[3]?.destroy();
  child.stdio[4]?.destroy();
  child.unref?.();
}

// Mo trinh duyet CAI (co man hinh) de chu may dang nhap Google mot lan.
// Khong CDP, khong dieu khien: cua so cua chu may.
export function openCaiBrowser({ url = 'https://accounts.google.com/', dir, env = process.env, chromiumPath } = {}) {
  const chromium = chromiumPath ?? findChromium(env);
  if (!chromium) return { ok: false, reason: 'no-chromium', notice: 'Chưa thấy trình duyệt Chromium trên máy này.' };
  const check = validateLoginRequest({ url });
  if (!check.ok) return { ok: false, reason: check.reason, notice: check.notice };
  const profileDir = browserProfileDir({ dir, env });
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  const child = spawn(chromium, [`--user-data-dir=${profileDir}`, ...LIGHT_ARGS, check.url], {
    env, detached: true, stdio: 'ignore',
  });
  child.unref();
  return {
    ok: true, reason: null,
    notice: 'Đã mở trình duyệt riêng của CAI. Bạn đăng nhập Google một lần trong cửa sổ đó, rồi đóng cửa sổ và bật mục "Đã đăng nhập Google" ở đây.',
  };
}

// ------------------------------------------------------------- thao tac trang
function makePage({ cdp, sessionId }) {
  const evaluate = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    }, sessionId);
    if (r.exceptionDetails) throw new Error('page-evaluate-failed');
    return r.result?.value;
  };
  const probe = () => evaluate(PROBE_SCRIPT);
  const navigate = async (url) => {
    await cdp.send('Page.navigate', { url }, sessionId);
    for (let i = 0; i < 40; i += 1) {
      await sleep(250);
      const state = await evaluate('document.readyState').catch(() => null);
      if (state === 'complete' || state === 'interactive') break;
    }
    await sleep(300);
  };
  // Tim o/nut theo mo ta, bam/chon bang JS (khong chua bi mat), tra true/false.
  const focusField = (kind) => evaluate(`(() => {
    const vis = (el) => { const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0; };
    const inputs = [...document.querySelectorAll('input')].filter(vis);
    const name = (el) => [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.autocomplete]
      .filter(Boolean).join(' ').toLowerCase();
    let el = null;
    if (${JSON.stringify(kind)} === 'password') el = inputs.find((i) => i.type === 'password');
    else if (${JSON.stringify(kind)} === 'code') el = inputs.find((i) => i.autocomplete === 'one-time-code'
      || /(ma xac|verification|otp|security code|ma dang nhap)/.test(name(i)));
    else el = inputs.find((i) => i.type === 'email')
      || inputs.find((i) => /(email|tai khoan|username|ten dang nhap)/.test(name(i)));
    if (!el) return false;
    el.focus(); el.select?.();
    return document.activeElement === el;
  })()`);
  const clickButton = (patternSource, submitFirst = false) => evaluate(`(() => {
    const vis = (el) => { const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0; };
    const label = (el) => [el.innerText, el.value, el.getAttribute('aria-label'), el.title]
      .filter(Boolean).join(' ');
    const re = new RegExp(${JSON.stringify(patternSource)}, 'i');
    const els = [...document.querySelectorAll('button, a, input[type=submit], input[type=button], [role=button]')]
      .filter(vis);
    if (${submitFirst}) els.sort((a, b) => (b.type === 'submit') - (a.type === 'submit'));
    const el = els.find((e) => re.test(label(e).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')));
    if (!el) return false;
    el.click();
    return true;
  })()`);
  const insertText = async (text) => {
    await cdp.send('Input.insertText', { text }, sessionId);
  };
  const pressEnter = async () => {
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    }, sessionId);
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    }, sessionId);
  };
  return { evaluate, probe, navigate, focusField, clickButton, insertText, pressEnter };
}

async function waitOutcome(page, site, timeoutMs = 12000, startUrl = null) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    await sleep(500);
    last = await page.probe().catch(() => null);
    if (!last) continue;
    const { signals } = classifyProbe(last);
    const stop = classifyStopSignal(signals);
    if (stop) return { ok: false, reason: stop, signals };
    if (looksRejected(last)) return { ok: false, reason: 'login-rejected', probe: last };
    if (looksLoggedIn(last, site, startUrl)) return { ok: true, probe: last };
  }
  return { ok: false, reason: 'unconfirmed', probe: last };
}

const WAITING_REASONS = new Set([
  'identity-document', 'payment-card', 'phone-otp', 'legal-signature',
  'captcha', 'unknown', 'wallet-not-allowed', 'wallet-request-denied',
  'domain-mismatch', 'google-needs-owner', 'activation-link-no-adapter',
  'no-code-found', 'no-matching-mail', 'not-configured',
  // WS1068: loi hop thu/kho khoa can chu may sua roi thu lai.
  'invalid-config', 'password-in-file', 'login-failed',
  'mailbox-unavailable', 'imap-error', 'foreign-link-blocked',
  'code-already-used', 'link-already-used', 'stale-email',
  'sender-mismatch', 'vault-corrupt', 'no-os-keyring', 'not-found',
  'login-rejected',
]);

// ------------------------------------------------------------ luot dang nhap
// emailReader: mac dinh hop thu rieng WS1064; test tiem ham gia.
// runner: tiem secret-tool gia trong test (kho khoa cach ly).
export async function runBrowserLogin({
  url, account, dir, env = process.env, runner, headless = null,
  profileDir, chromiumPath, emailReader = null, timeoutMs = 90000,
} = {}) {
  const check = validateLoginRequest({ url, account });
  if (!check.ok) {
    appendLoginLedger({ dir, env, entry: { site: null, method: null, outcome: 'stopped', reason: check.reason, absent: true, via: 'browser' } });
    return { ok: false, status: 'failed', site: null, method: null, reason: check.reason, notice: check.notice };
  }
  const { site } = check;
  const settings = loadLoginSettings({ dir, env });
  const accountEmail = check.account ?? settings.accounts[site] ?? settings.defaultAccount ?? null;
  const chromium = chromiumPath ?? findChromium(env);
  if (!chromium) {
    appendLoginLedger({ dir, env, entry: { site, method: null, outcome: 'failed', reason: 'no-chromium', absent: true, via: 'browser' } });
    return { ok: false, status: 'failed', site, method: null, reason: 'no-chromium', notice: 'Chưa thấy trình duyệt Chromium trên máy này nên CAI chưa tự đăng nhập được.' };
  }
  const useHeadless = headless ?? !(env.DISPLAY || env.WAYLAND_DISPLAY);
  const allow = readWalletAllowlist({ dir, env });
  const mailbox = mailboxStatus({ dir, env, runner });
  const reader = emailReader ?? (mailbox.configured && mailbox.hasPassword
    ? createEmailCodeProvider({ dir, env, runner }) : null);

  let browser = null;
  const deadline = Date.now() + timeoutMs;
  try {
    browser = await launchBrowser({
      profileDir: profileDir ?? browserProfileDir({ dir, env }),
      headless: useHeadless, env, chromiumPath: chromium,
    });
    const page = makePage(browser);

    // Vi: tiem nha cung cap EIP-1193 toi thieu TRUOC khi vao trang, chi
    // khi trang duoc phep ky vi va co khoa trong kho he thong. Dia chi vi
    // la thong tin cong khai; khoa khong vao trang. Moi yeu cau ky deu
    // qua kiem SIWE WS1061; giao dich/duyet hop dong bi tu choi tai cho.
    const walletAllowed = allow.walletSites.some((s) => sameSiteHost(s, site));
    const walletKey = walletAllowed
      ? lookupLoginSecret({ site, kind: 'wallet-key', dir, env, runner, osOnly: true })
      : { ok: false };
    if (walletAllowed && walletKey.ok) {
      const address = walletAddressFromPrivateKey(walletKey.value);
      const chainId = allow.chainIds[0] ?? 1;
      await browser.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => { if (window.ethereum) return;
          const address = ${JSON.stringify(address)};
          window.__caiWalletPending = null;
          window.ethereum = { isCAI: true, isMetaMask: false,
            request: async ({ method, params }) => {
              if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [address];
              if (method === 'eth_chainId') return ${JSON.stringify(`0x${chainId.toString(16)}`)};
              if (method === 'personal_sign') return new Promise((resolve, reject) => {
                window.__caiWalletPending = { method, params, resolve, reject }; });
              const err = new Error('CAI chan yeu cau vi nay khi chu may vang mat'); err.code = 4200; throw err;
            },
            on: () => {}, removeListener: () => {} };
          window.dispatchEvent(new Event('ethereum#initialized')); })();`,
      }, browser.sessionId);
    }

    await page.navigate(check.url);
    let probe = await page.probe();
    let currentHost = null;
    try { currentHost = new URL(probe.url).hostname; } catch { /* giu null */ }
    if (!sameSiteHost(currentHost, site)
      && !(hostWithinSite(currentHost, site) && looksLoggedIn(probe, site))) {
      // Redirect sang mien la (hoac mien con chua dang nhap) truoc
      // khi dien bat cu thu gi: dung, khong dien mat khau.
      appendLoginLedger({ dir, env, entry: { site, method: null, outcome: 'stopped', reason: 'domain-mismatch', absent: true, via: 'browser' } });
      return {
        ok: false, status: 'waiting-owner', site, method: null, reason: 'domain-mismatch',
        notice: hostWithinSite(currentHost, site)
          ? `Trang chuyển sang miền con ${currentHost} chưa đăng nhập nên CAI dừng, không điền mật khẩu. Giao đúng địa chỉ ${currentHost} rồi thử lại.`
          : `Trang tự chuyển sang miền lạ (${currentHost ?? 'không rõ'}) nên CAI dừng, không điền gì. Cần bạn xem giúp.`,
      };
    }
    if (looksLoggedIn(probe, site)) {
      appendLoginLedger({ dir, env, entry: { site, method: null, outcome: 'already-logged-in', reason: null, absent: true, via: 'browser' } });
      return { ok: true, status: 'logged-in', site, method: null, reason: null, notice: `Đã đăng nhập sẵn vào ${site} trong trình duyệt CAI.` };
    }

    const guardDomain = async () => {
      const p = await page.probe().catch(() => null);
      let host = null; let protocol = null;
      try { ({ hostname: host, protocol } = new URL(p.url)); } catch { /* null */ }
      const okProtocol = protocol === 'https:' || (LOOPBACK.has(String(host)) && protocol === 'http:');
      return sameSiteHost(host, site) && okProtocol;
    };

    const fillAccount = async () => {
      if (!accountEmail) return false;
      if (!(await page.focusField('email'))) return false;
      await page.insertText(accountEmail);
      return true;
    };
    const submit = async () => {
      const clicked = await page.clickButton('dang nhap|sign in|log ?in|xac nhan|verify|tiep tuc|continue|submit', true);
      if (!clicked) await page.pressEnter();
    };

    const first = classifyProbe(probe);
    const plan = planAutoLogin({
      pageUrl: check.url, signals: first.signals, available: first.available,
      googleSignedIn: settings.googleReady,
      emailReaderReady: typeof reader === 'function',
      hasSavedPassword: lookupLoginSecret({ site, kind: 'password', dir, env, runner, osOnly: true }).ok,
      allowedWalletSites: allow.walletSites, hasWalletKey: walletKey.ok,
    });

    // Email+ma: kich gui ma truoc, roi WS1061/WS1064 lay ma va dien.
    if (plan.action === 'login' && plan.method === 'email-code' && !first.hasCode) {
      if (!(await guardDomain())) {
        appendLoginLedger({ dir, env, entry: { site, method: 'email-code', outcome: 'stopped', reason: 'domain-mismatch', absent: true, via: 'browser' } });
        return { ok: false, status: 'waiting-owner', site, method: 'email-code', reason: 'domain-mismatch', notice: 'Trang chuyển sang miền lạ nên CAI dừng, không điền gì.' };
      }
      await fillAccount();
      const sent = await page.clickButton('gui ma|send (a )?code|nhan ma|dang nhap|sign in|log ?in|tiep tuc|continue');
      if (!sent) await page.pressEnter();
      await sleep(1500);
      probe = await page.probe().catch(() => probe);
    }

    const adapter = {
      google: async () => {
        if (!(await guardDomain())) return { ok: false, reason: 'domain-mismatch' };
        if (!(await page.clickButton('google'))) return { ok: false, reason: 'google-button-not-found' };
        const until = Math.min(deadline, Date.now() + 20000);
        while (Date.now() < until) {
          await sleep(700);
          const p = await page.probe().catch(() => null);
          if (!p) continue;
          let host = null;
          try { host = new URL(p.url).hostname; } catch { /* null */ }
          if (sameSiteHost(host, site) && looksLoggedIn(p, site, check.url)) return { ok: true };
          if (host === 'accounts.google.com') {
            const c = classifyProbe(p);
            if (c.hasPassword) return { ok: false, reason: 'google-needs-owner' };
            const stop = classifyStopSignal(c.signals);
            if (stop) return { ok: false, reason: stop, signals: c.signals };
            // Chon tai khoan da dang nhap san (khong dien mat khau Google).
            const picked = await page.evaluate(`(() => {
              const want = ${JSON.stringify(accountEmail ?? '')}.toLowerCase();
              const els = [...document.querySelectorAll('[data-identifier], [data-email]')];
              const el = els.find((e) => (e.getAttribute('data-identifier') || e.getAttribute('data-email') || '').toLowerCase() === want) || els[0];
              if (!el) return false; el.click(); return true; })()`).catch(() => false);
            if (!picked && c.hasEmail) return { ok: false, reason: 'google-needs-owner' };
          }
        }
        const outcome = await waitOutcome(page, site, 5000, check.url);
        return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason, signals: outcome.signals };
      },
      emailCode: async (code) => {
        if (!(await guardDomain())) return { ok: false, reason: 'domain-mismatch' };
        if (!(await page.focusField('code'))) return { ok: false, reason: 'code-field-not-found' };
        await page.insertText(String(code));
        await submit();
        const outcome = await waitOutcome(page, site, 12000, check.url);
        return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason, signals: outcome.signals };
      },
      activationLink: async (link) => {
        let host = null; let protocol = null;
        try { ({ hostname: host, protocol } = new URL(link)); } catch { /* null */ }
        const okProtocol = protocol === 'https:'
          || (LOOPBACK.has(String(host)) && protocol === 'http:');
        if (!hostWithinSite(host, site) || !okProtocol) {
          return { ok: false, reason: 'domain-mismatch' };
        }
        await page.navigate(link);
        const outcome = await waitOutcome(page, site, 12000, check.url);
        return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason, signals: outcome.signals };
      },
      savedPassword: async (password) => {
        // Kiem mien ngay truoc khi dien: redirect la giua chung thi chan.
        if (!(await guardDomain())) return { ok: false, reason: 'domain-mismatch' };
        await fillAccount();
        if (!(await page.focusField('password'))) return { ok: false, reason: 'password-field-not-found' };
        await page.insertText(password);
        if (env.CAI_BROWSER_LOGIN_DEBUG) {
          const lens = await page.evaluate(`[...document.querySelectorAll('input')].map(i=>[i.type,i.value.length])`).catch(() => null);
          console.error('ws1065-debug field-lengths', JSON.stringify(lens));
        }
        await submit();
        const outcome = await waitOutcome(page, site, 12000, check.url);
        return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason, signals: outcome.signals };
      },
      wallet: async ({ sign }) => {
        if (!(await guardDomain())) return { ok: false, reason: 'domain-mismatch' };
        await page.clickButton('vi|wallet|metamask|web3|ethereum|siwe');
        const until = Math.min(deadline, Date.now() + 20000);
        while (Date.now() < until) {
          await sleep(500);
          const pending = await page.evaluate(
            'window.__caiWalletPending ? { method: window.__caiWalletPending.method, params: window.__caiWalletPending.params } : null',
          ).catch(() => null);
          if (pending) {
            const classified = classifyWalletRequest(pending);
            if (classified.decision !== 'siwe-check') {
              await page.evaluate(`(() => { const p = window.__caiWalletPending;
                window.__caiWalletPending = null;
                const err = new Error('CAI chan yeu cau vi nay'); err.code = 4200; p?.reject(err); })()`);
              return { ok: false, reason: 'wallet-request-denied' };
            }
            const signed = sign(classified.message);
            if (!signed.ok) {
              await page.evaluate(`(() => { const p = window.__caiWalletPending;
                window.__caiWalletPending = null;
                const err = new Error('CAI khong ky yeu cau nay'); err.code = 4200; p?.reject(err); })()`);
              return { ok: false, reason: signed.reason ?? 'wallet-request-denied' };
            }
            await page.evaluate(`(() => { const p = window.__caiWalletPending;
              window.__caiWalletPending = null; p?.resolve(${JSON.stringify(signed.signature)}); })()`);
            break;
          }
          const p = await page.probe().catch(() => null);
          if (p && looksLoggedIn(p, site, check.url)) return { ok: true };
        }
        const outcome = await waitOutcome(page, site, 8000, check.url);
        return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason, signals: outcome.signals };
      },
    };

    const nowProbe = classifyProbe(probe);
    const result = await runAutoLoginAbsent({
      pageUrl: check.url, signals: nowProbe.signals,
      available: [...new Set([...first.available, ...nowProbe.available])],
      googleSignedIn: settings.googleReady,
      emailReader: reader, allowedWalletSites: allow.walletSites,
      allowedChainIds: allow.chainIds, adapter, dir, env, runner,
      osOnlyPassword: true,
    });
    const status = result.ok ? 'logged-in'
      : WAITING_REASONS.has(result.reason) ? 'waiting-owner' : 'failed';
    return {
      ok: result.ok, status, site, method: result.method ?? null,
      reason: result.reason ?? null,
      notice: result.ok
        ? `Đã đăng nhập vào ${site} bằng ${{ google: 'Google', 'email-code': 'email + mã xác minh', 'saved-password': 'mật khẩu đã lưu trong kho khóa', wallet: 'ký ví đăng nhập' }[result.method] ?? 'cách đã lưu'}.`
        : result.reason === 'domain-mismatch'
          ? 'Trang chuyển sang miền lạ nên CAI dừng, không điền mật khẩu.'
          : result.reason === 'google-needs-owner'
            ? 'Google đòi đăng nhập lại trong trình duyệt CAI — cần bạn làm một lần, CAI dừng tại đây.'
            : result.reason === 'login-rejected'
              ? 'Trang báo thông tin đăng nhập chưa đúng — CAI dừng, không thử lại để tránh khóa tài khoản.'
              : (result.notice ?? STOP_NOTICE[result.reason] ?? STOP_NOTICE.unknown),
    };
  } catch (err) {
    if (env.CAI_BROWSER_LOGIN_DEBUG) console.error('ws1065-debug', String(err?.message ?? err));
    appendLoginLedger({ dir, env, entry: { site, method: null, outcome: 'failed', reason: 'browser-error', absent: true, via: 'browser' } });
    return {
      ok: false, status: 'failed', site, method: null, reason: 'browser-error',
      notice: 'Trình duyệt CAI chưa mở được (có thể cửa sổ trình duyệt CAI đang mở sẵn — đóng cửa sổ đó rồi thử lại).',
    };
  } finally {
    if (browser) await closeBrowser(browser).catch(() => {});
  }
}
