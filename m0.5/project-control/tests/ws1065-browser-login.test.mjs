// WS1065: adapter trinh duyet noi kho CAI — King giao {url, account?},
// nhan ket qua khong mat khau. Trang dang nhap gia cuc bo + Chromium
// that (bo qua neu may khong co Chromium, vd CI), kho khoa cach ly gia
// lap Secret Service qua runner tiem (mat khau gia, khong phai that).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  validateLoginRequest, classifyProbe, sameSiteHost,
  loadLoginSettings, saveLoginSettings, runBrowserLogin, findChromium,
} from '../product-browser-login.mjs';
import {
  storeLoginSecret, readLoginLedger, setWalletAllowlist,
} from '../product-auto-login.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1065-'));
const dbusEnv = { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/fake-bus' };
const FAKE_PW = 'MatKhauGia-WS1065-!x9';
const FAKE_KEY = '0'.repeat(63) + '1';
const chromium = findChromium(process.env);
const browserTest = chromium ? test : test.skip;

function fakeSecretTool() {
  const store = new Map();
  const runner = (args, input) => {
    const key = args.slice(-6).join('|');
    if (args[0] === 'store') { store.set(key, input); return { status: 0, stdout: '' }; }
    if (args[0] === 'lookup') {
      return store.has(key)
        ? { status: 0, stdout: `${store.get(key)}\n` }
        : { status: 1, stdout: '', error: 'not-found' };
    }
    if (args[0] === 'clear') { store.delete(key); return { status: 0, stdout: '' }; }
    return { status: 1, stdout: '' };
  };
  return { runner, store };
}

function fakeSite() {
  const seen = { passwordPosts: [], codePosts: [] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const page = (body) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="vi"><body>${body}</body></html>`);
    };
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const form = new URLSearchParams(body);
        if (url.pathname === '/login') {
          seen.passwordPosts.push(form.get('password'));
          if (form.get('password') === FAKE_PW) {
            res.writeHead(302, { location: '/home' }); res.end();
          } else page('<p>Sai mật khẩu</p>');
        } else if (url.pathname === '/code') {
          seen.codePosts.push(form.get('code'));
          if (form.get('code') === '483920') {
            res.writeHead(302, { location: '/home' }); res.end();
          } else page('<p>Mã xác minh không đúng</p>');
        } else { res.writeHead(404); res.end(); }
      });
      return;
    }
    if (url.pathname === '/login') {
      page(`<h1>Đăng nhập</h1><form method="post" action="/login">
        <label>Email <input type="email" name="email" autocomplete="username"></label>
        <label>Mật khẩu <input type="password" name="password" autocomplete="current-password"></label>
        <button type="submit">Đăng nhập</button></form>`);
    } else if (url.pathname === '/redirect-la') {
      // Mien lech: 127.0.0.1 -> localhost (khac ten mien) co o mat khau.
      res.writeHead(302, { location: `http://localhost:${server.address().port}/login` });
      res.end();
    } else if (url.pathname === '/captcha') {
      page(`<h1>Đăng nhập</h1><p>I'm not a robot — CAPTCHA</p>
        <form method="post" action="/login">
        <input type="email" name="email"><input type="password" name="password">
        <button type="submit">Đăng nhập</button></form>`);
    } else if (url.pathname === '/email-code') {
      page(`<h1>Đăng nhập bằng email</h1>
        <label>Email <input type="email" name="email"></label>
        <button type="button" onclick="document.getElementById('codeBox').hidden=false">Gửi mã xác minh</button>
        <form id="codeBox" hidden method="post" action="/code">
        <label>Mã xác minh <input name="code" autocomplete="one-time-code"></label>
        <button type="submit">Xác nhận</button></form>`);
    } else if (url.pathname === '/wallet') {
      const issued = new Date().toISOString();
      page(`<h1>Đăng nhập bằng ví</h1>
        <button id="w" type="button">Đăng nhập bằng ví Ethereum</button>
        <p id="out"></p><script>
        document.getElementById('w').onclick = async () => {
          const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
          const message = ['127.0.0.1 wants you to sign in with your Ethereum account:',
            accounts[0], '', 'Sign in to Fake.', '',
            'URI: https://127.0.0.1/wallet', 'Version: 1', 'Chain ID: 1',
            'Nonce: abcd1234efgh', 'Issued At: ${issued}'].join('\\n');
          const sig = await window.ethereum.request({ method: 'personal_sign', params: [message, accounts[0]] });
          document.getElementById('out').textContent = 'Xin chào ' + sig.slice(0, 10);
          const a = document.createElement('a'); a.href = '/home'; a.textContent = 'Đăng xuất';
          document.body.appendChild(a);
        };</script>`);
    } else if (url.pathname === '/home') {
      page('<h1>Xin chào bạn</h1><a href="/login">Đăng xuất</a>');
    } else { res.writeHead(404); res.end(); }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      server, seen, base: `http://127.0.0.1:${server.address().port}`,
    }));
  });
}

test('ws1065 kiem yeu cau: https bat buoc, chan mat khau trong URL', () => {
  assert.equal(validateLoginRequest({ url: 'https://example.com/login' }).ok, true);
  assert.equal(validateLoginRequest({ url: 'http://example.com/login' }).reason, 'https-required');
  assert.equal(validateLoginRequest({ url: 'http://127.0.0.1:8080/login' }).ok, true);
  assert.equal(validateLoginRequest({ url: 'https://user:pass@example.com/' }).reason, 'url-has-credentials');
  assert.equal(validateLoginRequest({ url: 'khong-phai-url' }).ok, false);
  assert.equal(sameSiteHost('www.example.com', 'example.com'), true);
  assert.equal(sameSiteHost('localhost', '127.0.0.1'), false);
  assert.equal(sameSiteHost('evil-example.com', 'example.com'), false);
});

test('ws1065 nhan dien cach dang nhap tu trang', () => {
  const probe = classifyProbe({
    text: 'Đăng nhập bằng Google hoặc email',
    inputs: [
      { type: 'email', name: 'email', autocomplete: 'username' },
      { type: 'password', name: 'password', autocomplete: 'current-password' },
    ],
    buttons: ['Đăng nhập bằng Google', 'Đăng nhập'],
  });
  assert.deepEqual(probe.available, ['google', 'saved-password']);
  const code = classifyProbe({
    text: 'Nhập mã xác minh',
    inputs: [{ type: 'text', name: 'code', autocomplete: 'one-time-code' }],
    buttons: ['Xác nhận'],
  });
  assert.deepEqual(code.available, ['email-code']);
});

test('ws1065 cai dat tu choi truong bi mat, file 600', () => {
  const dir = tmp();
  assert.equal(saveLoginSettings({ dir, env: dbusEnv, patch: { password: 'x' } }).ok, false);
  const saved = saveLoginSettings({
    dir, env: dbusEnv,
    patch: { googleReady: true, defaultAccount: 'dang-ky@example.invalid' },
  });
  assert.equal(saved.ok, true);
  assert.equal(loadLoginSettings({ dir, env: dbusEnv }).googleReady, true);
  const mode = fs.statSync(path.join(dir, 'login-settings.json')).mode & 0o777;
  assert.equal(mode, 0o600);
  assert.equal(fs.readFileSync(path.join(dir, 'login-settings.json'), 'utf8').includes('password'), false);
});

browserTest('ws1065 Chromium that: mat khau kho khoa vao dung mien, King khong thay mat khau', { timeout: 90000 }, async () => {
  const { server, seen, base } = await fakeSite();
  const dir = tmp();
  const { runner } = fakeSecretTool();
  try {
    const stored = storeLoginSecret({
      site: '127.0.0.1', kind: 'password', value: FAKE_PW, dir, env: dbusEnv, runner,
    });
    assert.equal(stored.backend, 'secret-service');
    const result = await runBrowserLogin({
      url: `${base}/login`, account: 'dang-ky@example.invalid',
      dir, env: dbusEnv, runner, headless: true,
      profileDir: path.join(dir, 'profile'),
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.status, 'logged-in');
    assert.equal(result.method, 'saved-password');
    assert.deepEqual(seen.passwordPosts, [FAKE_PW]);
    // King chi nhan ket qua: khong mat khau trong ket qua va so.
    assert.equal(JSON.stringify(result).includes(FAKE_PW), false);
    const ledger = readLoginLedger({ dir, env: dbusEnv });
    assert.equal(ledger.at(-1).outcome, 'logged-in');
    assert.equal(JSON.stringify(ledger).includes(FAKE_PW), false);
    assert.equal(fs.existsSync(path.join(dir, 'login-vault.json')), false);
  } finally { server.close(); }
});

browserTest('ws1065 mien lech redirect la bi chan, khong dien mat khau', { timeout: 90000 }, async () => {
  const { server, seen, base } = await fakeSite();
  const dir = tmp();
  const { runner } = fakeSecretTool();
  try {
    storeLoginSecret({ site: '127.0.0.1', kind: 'password', value: FAKE_PW, dir, env: dbusEnv, runner });
    const result = await runBrowserLogin({
      url: `${base}/redirect-la`, account: 'dang-ky@example.invalid',
      dir, env: dbusEnv, runner, headless: true,
      profileDir: path.join(dir, 'profile'),
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 'waiting-owner');
    assert.equal(result.reason, 'domain-mismatch');
    assert.deepEqual(seen.passwordPosts, []);
    assert.equal(JSON.stringify(result).includes(FAKE_PW), false);
    assert.equal(readLoginLedger({ dir, env: dbusEnv }).at(-1).reason, 'domain-mismatch');
  } finally { server.close(); }
});

browserTest('ws1065 CAPTCHA dung cho chu may, khong dien', { timeout: 90000 }, async () => {
  const { server, seen, base } = await fakeSite();
  const dir = tmp();
  const { runner } = fakeSecretTool();
  try {
    storeLoginSecret({ site: '127.0.0.1', kind: 'password', value: FAKE_PW, dir, env: dbusEnv, runner });
    const result = await runBrowserLogin({
      url: `${base}/captcha`, dir, env: dbusEnv, runner, headless: true,
      profileDir: path.join(dir, 'profile'),
    });
    assert.equal(result.status, 'waiting-owner');
    assert.equal(result.reason, 'captcha');
    assert.deepEqual(seen.passwordPosts, []);
  } finally { server.close(); }
});

browserTest('ws1065 email+ma qua adapter hop thu WS1064 (ma gia)', { timeout: 90000 }, async () => {
  const { server, seen, base } = await fakeSite();
  const dir = tmp();
  const { runner } = fakeSecretTool();
  try {
    const result = await runBrowserLogin({
      url: `${base}/email-code`, account: 'dang-ky@example.invalid',
      dir, env: dbusEnv, runner, headless: true,
      profileDir: path.join(dir, 'profile'),
      emailReader: async () => ({ code: '483920' }),
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.method, 'email-code');
    assert.deepEqual(seen.codePosts, ['483920']);
    assert.equal(JSON.stringify(result).includes('483920'), false);
    assert.equal(JSON.stringify(readLoginLedger({ dir, env: dbusEnv })).includes('483920'), false);
  } finally { server.close(); }
});

browserTest('ws1065 vi SIWE trang cho phep: ky tai cho, so khong khoa', { timeout: 90000 }, async () => {
  const { server, base } = await fakeSite();
  const dir = tmp();
  const { runner } = fakeSecretTool();
  try {
    storeLoginSecret({ site: '127.0.0.1', kind: 'wallet-key', value: FAKE_KEY, dir, env: dbusEnv, runner });
    setWalletAllowlist({ dir, env: dbusEnv, walletSites: ['127.0.0.1'], chainIds: [1] });
    const result = await runBrowserLogin({
      url: `${base}/wallet`, dir, env: dbusEnv, runner, headless: true,
      profileDir: path.join(dir, 'profile'),
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.method, 'wallet');
    const ledgerText = JSON.stringify(readLoginLedger({ dir, env: dbusEnv }));
    assert.equal(ledgerText.includes(FAKE_KEY), false);
    assert.equal(JSON.stringify(result).includes(FAKE_KEY), false);
  } finally { server.close(); }
});

browserTest('ws1065 mat khau chi file 600 thi khong dien (osOnly)', { timeout: 90000 }, async () => {
  const { server, seen, base } = await fakeSite();
  const dir = tmp();
  const noDbus = { ...process.env, DBUS_SESSION_BUS_ADDRESS: '' };
  try {
    // Luu lui file 600 nhu WS1061, nhung adapter trinh duyet khong dung.
    const stored = storeLoginSecret({
      site: '127.0.0.1', kind: 'password', value: FAKE_PW, dir, env: noDbus,
    });
    assert.equal(stored.backend, 'file-0600');
    const result = await runBrowserLogin({
      url: `${base}/login`, account: 'dang-ky@example.invalid',
      dir, env: noDbus, headless: true,
      profileDir: path.join(dir, 'profile'),
    });
    assert.equal(result.ok, false);
    assert.deepEqual(seen.passwordPosts, []);
  } finally { server.close(); }
});
