// WS1068: dien tap can quota + loi tu dang nhap/kho khoa (mock,
// du lieu gia, khong dot quota that, khong paid fallback).
// Loi tai hien truoc sua: TRIAL dung truoc FREE (thu tu caller +
// diem hoc), het quota lan loi mang thieu cau bao, phan hoi hong
// dung ca viec, kho file hong bi ghi de mat mat khau cu, so dang
// nhap lot truong la, mien gui co.uk/com.vn bi qua mat, ma mot
// lan dung lai duoc, ly do hop thu bi doi thanh sender-mismatch,
// sai mat khau chuyen /login-failed bi bao da dang nhap.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  routeFreeProviderAuto, recordPaymentConfirmation,
  QUOTA_EXHAUSTED_MESSAGE,
} from '../product-free-providers.mjs';
import { orderProvidersByLearned } from '../product-provider-attributes.mjs';
import {
  storeLoginSecret, lookupLoginSecret, clearLoginSecret,
  appendLoginLedger, readLoginLedger, extractEmailCode,
  runAutoLoginAbsent,
} from '../product-auto-login.mjs';
import {
  saveMailboxConfig, storeMailboxPassword, fetchSignupCode,
  createEmailCodeProvider, readSignupMailLedger,
} from '../product-signup-mailbox.mjs';
import {
  runBrowserLogin, findChromium, hostWithinSite,
} from '../product-browser-login.mjs';

const NOW = Date.parse('2026-12-29T10:56:00+07:00');
const KEY = 'key-gia-ws1068-1234567890';
const msgs = [{ role: 'user', content: 'Ke hoach cong khai' }];
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1068-'));
const okRes = () => ({ ok: true, status: 200,
  headers: { get: () => 'application/json' },
  json: async () => ({ choices: [{ message: { content: 'ok' } }],
    usage: { total_tokens: 5 } }) });
const errRes = (s) => ({ ok: false, status: s,
  headers: { get: () => 'application/json' },
  json: async () => ({ error: 'x' }) });
function dirFor(providers) {
  const dir = tmp();
  for (const p of providers) {
    recordPaymentConfirmation({ dir, provider: p, confirmed: true, now: NOW });
  }
  return dir;
}
async function route(providers, fn, dir = dirFor(providers)) {
  const hosts = [];
  const apiKeys = {};
  for (const p of providers) apiKeys[p] = KEY;
  const r = await routeFreeProviderAuto({ providers, messages: msgs,
    purpose: 'plan', dataDir: dir, apiKeys, now: NOW,
    fetchFn: async (u) => { const h = new URL(u).host; hosts.push(h); return fn(h); } });
  return { r, hosts, dir };
}

test('ws1068 can quota: dung dung mau, mot nguon can thi chuyen, hoi thi tiep', async () => {
  const all = await route(['sambanova', 'zai'], () => errRes(429));
  assert.equal(all.r.ok, false);
  assert.equal(all.r.quota_exhausted, true);
  assert.equal(all.r.user_message, QUOTA_EXHAUSTED_MESSAGE);
  assert.equal(all.r.paid_fallback, false);
  const again = await route(['sambanova', 'zai'], () => okRes(), all.dir);
  assert.equal(again.r.ok, true);
  const one = await route(['sambanova', 'zai'],
    (h) => (h.includes('sambanova') ? errRes(429) : okRes()));
  assert.equal(one.r.ok, true);
  assert.equal(one.r.provider, 'zai');
});

test('ws1068 thu tu ZERO-PAYMENT: FREE truoc GIFTED/TRIAL du caller/diem hoc nguoc', async () => {
  // Caller dua TRIAL truoc FREE: van thu FREE truoc.
  const { r, hosts } = await route(['coderouter', 'anubis'], () => okRes());
  assert.equal(r.ok, true, JSON.stringify(r.reason));
  assert.equal(r.provider, 'anubis');
  assert.equal(hosts[0], 'api.anubisrouter.com');
  // Diem hoc cao cua TRIAL khong vuot hang FREE.
  const learned = {
    'coderouter/tokenwatt-qwen3.8-27b-opencode': {
      samples: 100, ok: 100, quota_hits: 0, latency_n: 100,
      latency_sum_ms: 10000, by_task: { plan: { n: 100 } },
      measured_at: new Date(NOW).toISOString(), suspect: false },
  };
  const ord = orderProvidersByLearned({ candidates: [
    { provider: 'coderouter', model: 'tokenwatt-qwen3.8-27b-opencode' },
    { provider: 'anubis', model: 'qwen/qwen3-coder-plus' },
    { provider: 'exa', model: 'search-lite' },
    { provider: 'tavily', model: 'search-basic' }],
  learned, now: NOW });
  assert.deepEqual(ord.ordered.map((x) => x.provider),
    ['anubis', 'tavily', 'exa', 'coderouter']);
});

test('ws1068 het quota lan loi mang/phan hoi hong: dung an toan, co cau bao, chuyen nguon', async () => {
  for (const fn of [
    (h) => { if (h.includes('sambanova')) return errRes(429); throw new TypeError('fetch failed'); },
    (h) => { if (h.includes('sambanova')) throw new TypeError('fetch failed'); return errRes(429); },
  ]) {
    const { r } = await route(['sambanova', 'zai'], fn);
    assert.equal(r.ok, false);
    assert.equal(r.quota_exhausted, true);
    assert.equal(r.user_message, QUOTA_EXHAUSTED_MESSAGE);
    assert.equal(r.paid_fallback, false);
  }
  // Phan hoi hong mot nguon -> chuyen nguon free ke.
  const bad = await route(['sambanova', 'zai'],
    (h) => (h.includes('sambanova')
      ? { ok: true, status: 200, headers: { get: () => 'application/json' },
        json: async () => ({ la: true }) }
      : okRes()));
  assert.equal(bad.r.ok, true, JSON.stringify(bad.r.reason));
  assert.equal(bad.r.provider, 'zai');
  // Khong nguon nao qua cong cung (chua key): loi thuong, khong mang.
  const dir = dirFor(['sambanova']);
  const none = await routeFreeProviderAuto({ providers: ['sambanova'],
    messages: msgs, purpose: 'plan', dataDir: dir, apiKeys: {}, now: NOW,
    fetchFn: async () => { throw new Error('khong duoc goi mang'); } });
  assert.equal(none.ok, false);
  assert.equal(none.network_calls, 0);
  assert.match(none.user_message, /đã lưu nguyên/);
  assert.equal(none.paid_fallback, false);
});

test('ws1068 kho file hong: fail-closed, khong ghi de mat mat khau cu', () => {
  const dir = tmp();
  const env = { ...process.env, DBUS_SESSION_BUS_ADDRESS: '' };
  const a = storeLoginSecret({ site: 'example.com', value: 'MatKhauGia-A-123!', dir, env });
  assert.equal(a.backend, 'file-0600');
  const file = path.join(dir, 'login-vault.json');
  fs.writeFileSync(file, '{hong-json');
  const look = lookupLoginSecret({ site: 'example.com', dir, env });
  assert.equal(look.ok, false);
  assert.equal(look.reason, 'vault-corrupt');
  const b = storeLoginSecret({ site: 'other.example', value: 'MatKhauGia-B-456!', dir, env });
  assert.equal(b.ok, false);
  assert.equal(b.reason, 'vault-corrupt');
  assert.equal(fs.readFileSync(file, 'utf8'), '{hong-json');
  assert.equal(clearLoginSecret({ site: 'example.com', dir, env }).reason, 'vault-corrupt');
  assert.equal(fs.readFileSync(file, 'utf8'), '{hong-json');
});

test('ws1068 so dang nhap: chi truong trang, khong lot bi mat long nhau', () => {
  const dir = tmp();
  appendLoginLedger({ dir, entry: { site: 'example.com', method: 'saved-password',
    outcome: 'failed', reason: 'MatKhauGia-LEAK-1',
    note: 'password MatKhauGia-LEAK-2',
    detail: { password: 'Mat' + 'KhauGia-LEAK-3' },
    signatureHash: 'abc123def456' } });
  const text = fs.readFileSync(path.join(dir, 'login-ledger.jsonl'), 'utf8');
  assert.equal(text.includes('LEAK'), false);
  const entry = readLoginLedger({ dir })[0];
  assert.equal(entry.reason, 'other');
  assert.equal(entry.signatureHash, 'abc123def456');
  assert.equal('note' in entry, false);
  assert.equal('detail' in entry, false);
});

test('ws1068 mien gui ma: hau to co.uk/com.vn khong qua mat, mien con dung duoc nhan', () => {
  const base = { subject: 'Verification code',
    body: 'Your verification code is 483920', receivedAt: NOW, now: NOW };
  assert.equal(extractEmailCode({ ...base, from: 'x@evil.co.uk', site: 'example.co.uk' }).reason, 'sender-mismatch');
  assert.equal(extractEmailCode({ ...base, from: 'x@evil.com.vn', site: 'example.com.vn' }).reason, 'sender-mismatch');
  assert.equal(extractEmailCode({ ...base, from: 'x@mail.example.co.uk', site: 'example.co.uk' }).ok, true);
  assert.equal(extractEmailCode({ ...base, from: 'x@example.com.evil.com', site: 'example.com' }).reason, 'sender-mismatch');
  assert.equal(extractEmailCode({ ...base, from: 'x@example.com', site: 'example.com',
    receivedAt: NOW - 16 * 60 * 1000 }).reason, 'stale-email');
});

// IMAP gia cuc bo (mau WS1064), du lieu gia.
const FAKE_MAIL_PW = 'mat-khau-gia-ws1068';
function fakeSecretTool() {
  const store = new Map();
  const runner = (args, input) => {
    const key = args.slice(-6).join('|');
    if (args[0] === 'store') { store.set(key, input); return { status: 0, stdout: '' }; }
    if (args[0] === 'lookup') {
      return store.has(key) ? { status: 0, stdout: `${store.get(key)}\n` } : { status: 1, stdout: '' };
    }
    if (args[0] === 'clear') { store.delete(key); return { status: 0, stdout: '' }; }
    return { status: 1, stdout: '' };
  };
  return { runner };
}
function fakeImap(messages, password = FAKE_MAIL_PW) {
  const server = net.createServer((socket) => {
    socket.write('* OK ready\r\n');
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const [tag, command, ...rest] = line.split(' ');
        if (command === 'LOGIN') {
          const m = line.match(/LOGIN "([^"]*)" "([^"]*)"/);
          socket.write(m && m[2] === password
            ? `${tag} OK LOGIN completed\r\n` : `${tag} NO LOGIN failed\r\n`);
        } else if (command === 'EXAMINE') {
          socket.write(`* ${messages.length} EXISTS\r\n${tag} OK [READ-ONLY] EXAMINE completed\r\n`);
        } else if (command === 'SEARCH') {
          socket.write(`* SEARCH ${messages.map((_, i) => i + 1).join(' ')}\r\n${tag} OK SEARCH completed\r\n`);
        } else if (command === 'FETCH') {
          const seq = Number(rest[0]);
          const mail = messages[seq - 1];
          const header = `From: ${mail.from}\r\nDate: ${new Date(mail.at).toUTCString()}\r\nSubject: ${mail.subject}\r\n`;
          socket.write(`* ${seq} FETCH (INTERNALDATE "${new Date(mail.at).toUTCString()}" BODY[HEADER.FIELDS (FROM DATE SUBJECT CONTENT-TRANSFER-ENCODING)] {${Buffer.byteLength(header)}}\r\n${header} BODY[TEXT] {${Buffer.byteLength(mail.body)}}\r\n${mail.body})\r\n${tag} OK FETCH completed\r\n`);
        } else if (command === 'LOGOUT') {
          socket.write(`* BYE\r\n${tag} OK LOGOUT completed\r\n`);
          socket.end();
        } else socket.write(`${tag} BAD unknown\r\n`);
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    close: () => new Promise((r) => server.close(r)),
  })));
}
async function configuredMailbox(port, pw = FAKE_MAIL_PW) {
  const dir = tmp();
  const env = { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/fake-bus' };
  const { runner } = fakeSecretTool();
  saveMailboxConfig({ dir, env, config: { host: '127.0.0.1', port, user: 'dangky@example.net', tls: false } });
  storeMailboxPassword({ dir, env, runner, password: pw });
  return { dir, env, runner };
}

test('ws1068 hop thu: ma mot lan khong dung lai, sai mat khau/chua cau hinh noi loi thuong', async () => {
  const imap = await fakeImap([{ from: 'no-reply@example.com',
    subject: 'Verification code', body: 'Your verification code is 483920',
    at: NOW - 60000 }]);
  try {
    const { dir, env, runner } = await configuredMailbox(imap.port);
    const a = await fetchSignupCode({ site: 'example.com', dir, env, runner, now: NOW });
    assert.equal(a.ok, true);
    assert.equal(a.code, '483920');
    const b = await fetchSignupCode({ site: 'example.com', dir, env, runner, now: NOW + 1000 });
    assert.equal(b.ok, false);
    assert.equal(b.reason, 'code-already-used');
    assert.equal(JSON.stringify(readSignupMailLedger({ dir })).includes('483920'), false);
  } finally { await imap.close(); }

  const imap2 = await fakeImap([]);
  try {
    const { dir, env, runner } = await configuredMailbox(imap2.port, 'sai-mat-khau-gia');
    const r = await fetchSignupCode({ site: 'example.com', dir, env, runner, now: NOW });
    assert.equal(r.reason, 'login-failed');
  } finally { await imap2.close(); }

  // Chua cau hinh: ly do giu nguyen qua runAutoLoginAbsent + loi thuong.
  const dir = tmp();
  const env = { ...process.env, DBUS_SESSION_BUS_ADDRESS: '' };
  const provider = createEmailCodeProvider({ dir, env });
  const r = await runAutoLoginAbsent({ pageUrl: 'https://example.com/login',
    available: ['email-code'], emailReader: provider,
    adapter: { emailCode: async () => ({ ok: true }) }, dir, env });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'not-configured');
  assert.match(r.notice, /hộp thư riêng/);
});

test('ws1068 mien con cung trang cho link/da vao, mien la thi khong', () => {
  assert.equal(hostWithinSite('login.example.com', 'example.com'), true);
  assert.equal(hostWithinSite('example.com', 'example.com'), true);
  assert.equal(hostWithinSite('evil-example.com', 'example.com'), false);
  assert.equal(hostWithinSite('example.com.evil.com', 'example.com'), false);
});

const chromium = findChromium(process.env);
const browserTest = chromium ? test : test.skip;
browserTest('ws1068 Chromium that: sai mat khau khong bao da dang nhap, khong thu lai', { timeout: 90000 }, async () => {
  const dir = tmp();
  const env = { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/fake-bus' };
  const { runner } = fakeSecretTool();
  const FAKE_PW = 'MatKhauGia-WS1068-sai';
  const posts = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const page = (body) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="vi"><body>${body}</body></html>`);
    };
    if (req.method === 'POST') {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => {
        posts.push(new URLSearchParams(b).get('password'));
        res.writeHead(302, { location: '/login-failed' }); res.end();
      });
      return;
    }
    if (url.pathname === '/login') {
      page(`<h1>Đăng nhập</h1><form method="post" action="/login">
        <label>Email <input type="email" name="email"></label>
        <label>Mật khẩu <input type="password" name="password"></label>
        <button type="submit">Đăng nhập</button></form>`);
    } else if (url.pathname === '/login-failed') {
      page('<h1>Sai mật khẩu</h1><p>Đăng nhập thất bại, thử lại sau.</p>');
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    storeLoginSecret({ site: '127.0.0.1', value: FAKE_PW, dir, env, runner });
    const result = await runBrowserLogin({ url: `${base}/login`,
      account: 'dang-ky@example.invalid', dir, env, runner, headless: true,
      profileDir: path.join(dir, 'profile') });
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.reason, 'login-rejected');
    assert.match(result.notice, /không thử lại/);
    assert.equal(posts.length, 1);
    assert.equal(JSON.stringify(result).includes(FAKE_PW), false);
    assert.equal(JSON.stringify(readLoginLedger({ dir, env })).includes(FAKE_PW), false);
  } finally { server.close(); }
});
