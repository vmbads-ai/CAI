// WS1061: kiem tu dang nhap/xac nhan khi chu may vang mat.
// Du lieu gia toan bo; khoa vi gia chi dung trong test, khong phai khoa that.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyStopSignal, chooseLoginMethod, generateSitePassword,
  passwordFingerprint, createSitePassword, storeLoginSecret,
  lookupLoginSecret, extractEmailCode, appendLoginLedger, readLoginLedger,
  keccak256, walletAddressFromPrivateKey, signPersonalMessage,
  recoverPersonalSigner, parseSiweMessage, validateSiweForAbsentSigning,
  classifyWalletRequest, signWalletLoginAbsent, planAutoLogin,
  runAutoLoginAbsent, siteIdFromUrl,
} from '../product-auto-login.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1061-'));
const noDbus = { ...process.env, DBUS_SESSION_BUS_ADDRESS: '' };
// Khoa gia cong khai trong tai lieu Ethereum (private key = 1).
const FAKE_KEY = '0'.repeat(63) + '1';
const FAKE_ADDR = '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf';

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
const dbusEnv = { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/fake-bus' };

function siwe({ domain = 'example.com', address = FAKE_ADDR, nonce = 'abcd1234efgh', issuedAt = new Date().toISOString(), statement = 'Sign in to Example.', chainId = 1 } = {}) {
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    '',
    statement,
    '',
    `URI: https://${domain}/login`,
    'Version: 1',
    `Chain ID: ${chainId}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join('\n');
}

test('ws1061 dung cho chu may: giay to/the/ma dien thoai/chu ky/captcha', () => {
  assert.equal(classifyStopSignal({ text: 'Vui lòng tải ảnh CCCD hai mặt' }), 'identity-document');
  assert.equal(classifyStopSignal({ text: 'Add a card to continue', fieldNames: ['card number'] }), 'payment-card');
  assert.equal(classifyStopSignal({ text: 'Nhập mã OTP gửi về điện thoại của bạn' }), 'phone-otp');
  assert.equal(classifyStopSignal({ text: 'Ký hợp đồng để tiếp tục' }), 'legal-signature');
  assert.equal(classifyStopSignal({ text: "I'm not a robot" }), 'captcha');
  assert.equal(classifyStopSignal({ text: 'Đăng nhập bằng Google hoặc email' }), null);
  assert.equal(classifyStopSignal({ text: 'Enter the verification code sent to your email' }), null);
});

test('ws1061 chon cach vao theo thu tu va dieu kien an toan', () => {
  const all = ['google', 'email-code', 'saved-password', 'wallet'];
  assert.equal(chooseLoginMethod({ available: all, googleSignedIn: true, emailReaderReady: true, hasSavedPassword: true, walletAllowed: true, hasWalletKey: true }).method, 'google');
  assert.equal(chooseLoginMethod({ available: all, emailReaderReady: true, hasSavedPassword: true }).method, 'email-code');
  assert.equal(chooseLoginMethod({ available: all, hasSavedPassword: true, walletAllowed: true, hasWalletKey: true }).method, 'saved-password');
  assert.equal(chooseLoginMethod({ available: ['wallet'], walletAllowed: true, hasWalletKey: true }).method, 'wallet');
  assert.equal(chooseLoginMethod({ available: ['wallet'], walletAllowed: false, hasWalletKey: true }).reason, 'wallet-not-allowed');
  assert.equal(chooseLoginMethod({ available: ['google'], googleSignedIn: false }).method, null);
});

test('ws1061 mat khau manh rieng tung trang, khong trung van tay', () => {
  const a = generateSitePassword();
  const b = generateSitePassword();
  assert.equal(a.length, 24);
  assert.notEqual(a, b);
  assert.match(a, /[a-z]/); assert.match(a, /[A-Z]/);
  assert.match(a, /[0-9]/); assert.match(a, /[^A-Za-z0-9]/);
  const dir = tmp();
  const created = createSitePassword({ site: 'example.com', dir, env: noDbus });
  assert.equal(created.ok, true);
  assert.equal(created.backend, 'file-0600');
  assert.equal(created.value, undefined);
  const saved = lookupLoginSecret({ site: 'example.com', dir, env: noDbus });
  assert.equal(saved.ok, true);
  assert.equal(passwordFingerprint(saved.value), created.fingerprint);
  const mode = fs.statSync(path.join(dir, 'login-vault.json')).mode & 0o777;
  assert.equal(mode, 0o600);
});

test('ws1061 khoa vi chi kho he thong, khong bao gio file thuong', () => {
  const dir = tmp();
  const denied = storeLoginSecret({ site: 'example.com', kind: 'wallet-key', value: FAKE_KEY, dir, env: noDbus });
  assert.equal(denied.ok, false);
  assert.equal(fs.existsSync(path.join(dir, 'login-vault.json')), false);
  const { runner } = fakeSecretTool();
  const stored = storeLoginSecret({ site: 'example.com', kind: 'wallet-key', value: FAKE_KEY, dir, env: dbusEnv, runner });
  assert.deepEqual([stored.ok, stored.backend], [true, 'secret-service']);
  const back = lookupLoginSecret({ site: 'example.com', kind: 'wallet-key', dir, env: dbusEnv, runner });
  assert.equal(back.value, FAKE_KEY);
  // Mat khau qua kho he thong cung dung duong stdin cua runner gia.
  const pw = storeLoginSecret({ site: 'example.com', kind: 'password', value: 'MatKhauGia-123456!', dir, env: dbusEnv, runner });
  assert.equal(pw.backend, 'secret-service');
});

test('ws1061 boc ma email: tuoi thu, mien gui, tranh nam/so la', () => {
  const now = Date.now();
  const ok = extractEmailCode({
    subject: 'Mã xác minh Example', body: 'Năm 2026. Mã xác minh của bạn là 483920. Hết hạn sau 10 phút.',
    from: 'no-reply@example.com', site: 'example.com', receivedAt: now - 60_000, now,
  });
  assert.deepEqual([ok.ok, ok.code], [true, '483920']);
  assert.equal(extractEmailCode({
    body: 'Your verification code is 112233', from: 'x@evil.example.net',
    site: 'example.com', receivedAt: now, now,
  }).reason, 'sender-mismatch');
  assert.equal(extractEmailCode({
    body: 'Your code is 112233', from: 'x@example.com', site: 'example.com',
    receivedAt: now - 60 * 60 * 1000, now,
  }).reason, 'stale-email');
  assert.equal(extractEmailCode({
    body: 'Chào bạn, không có mã nào ở đây.', from: 'x@example.com',
    site: 'example.com', receivedAt: now, now,
  }).ok, false);
});

test('ws1061 so dang nhap loc bi mat, quyen 600', () => {
  const dir = tmp();
  appendLoginLedger({
    dir, env: noDbus,
    entry: { site: 'example.com', method: 'wallet', outcome: 'signed', password: 'khong-duoc-ghi', signature: '0xabc', code: '123456' },
  });
  const rows = readLoginLedger({ dir, env: noDbus });
  assert.equal(rows.length, 1);
  const raw = fs.readFileSync(path.join(dir, 'login-ledger.jsonl'), 'utf8');
  assert.equal(raw.includes('khong-duoc-ghi'), false);
  assert.equal(raw.includes('0xabc'), false);
  assert.equal(raw.includes('123456'), false);
  assert.equal(fs.statSync(path.join(dir, 'login-ledger.jsonl')).mode & 0o777, 0o600);
});

test('ws1061 keccak va ky vi dung vector chuan, khoi phuc dung dia chi', () => {
  assert.equal(
    keccak256('').toString('hex'),
    'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
  );
  assert.equal(walletAddressFromPrivateKey(FAKE_KEY), FAKE_ADDR);
  const message = siwe();
  const signed = signPersonalMessage({ privateKeyHex: FAKE_KEY, message });
  assert.equal(signed.ok, true);
  assert.match(signed.signature, /^0x[0-9a-f]{130}$/);
  assert.equal(recoverPersonalSigner({ message, signature: signed.signature }), FAKE_ADDR);
  // Ky xac dinh: cung thong diep cho cung chu ky.
  assert.equal(signPersonalMessage({ privateKeyHex: FAKE_KEY, message }).signature, signed.signature);
  assert.equal(signPersonalMessage({ privateKeyHex: 'zz', message }).ok, false);
});

test('ws1061 kiem SIWE: chi trang cho phep, domain/nonce/thoi gian/dia chi khop', () => {
  const base = {
    pageUrl: 'https://example.com/login', allowedSites: ['example.com'],
    walletAddress: FAKE_ADDR, allowedChainIds: [1],
  };
  assert.equal(validateSiweForAbsentSigning({ ...base, message: siwe() }).ok, true);
  assert.equal(parseSiweMessage(siwe()).domain, 'example.com');
  assert.equal(validateSiweForAbsentSigning({ ...base, allowedSites: [], message: siwe() }).reason, 'wallet-not-allowed');
  assert.equal(validateSiweForAbsentSigning({ ...base, message: siwe({ domain: 'evil.com' }) }).reason, 'domain-mismatch');
  assert.equal(validateSiweForAbsentSigning({ ...base, message: siwe({ nonce: 'abc' }) }).reason, 'nonce-too-short');
  assert.equal(validateSiweForAbsentSigning({
    ...base, message: siwe({ issuedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() }),
  }).reason, 'issued-at-stale');
  assert.equal(validateSiweForAbsentSigning({
    ...base, message: siwe({ address: '0x0000000000000000000000000000000000000001' }),
  }).reason, 'address-mismatch');
  assert.equal(validateSiweForAbsentSigning({
    ...base, message: siwe({ statement: 'Approve token spending and transfer funds' }),
  }).reason, 'dangerous-statement');
  assert.equal(validateSiweForAbsentSigning({ ...base, message: 'hello, sign this' }).reason, 'not-siwe-message');
});

test('ws1061 chan moi yeu cau vi khong phai ky dang nhap SIWE', () => {
  for (const method of [
    'eth_sendTransaction', 'eth_signTypedData_v4', 'eth_sign',
    'wallet_sendCalls', 'eth_sendRawTransaction', 'personal_sign',
  ]) {
    const params = method === 'personal_sign' ? ['0xdeadbeef', FAKE_ADDR] : [{ to: '0x0', value: '0x1' }];
    assert.equal(classifyWalletRequest({ method, params }).decision, 'deny', method);
  }
  assert.equal(classifyWalletRequest({ method: 'personal_sign', params: [siwe(), FAKE_ADDR] }).decision, 'siwe-check');
  assert.equal(classifyWalletRequest({ method: 'eth_requestAccounts' }).decision, 'read-only');
});

test('ws1061 ky vi khi vang: ky tai cho, so chi ma bam chu ky', () => {
  const dir = tmp();
  const { runner } = fakeSecretTool();
  storeLoginSecret({ site: 'example.com', kind: 'wallet-key', value: FAKE_KEY, dir, env: dbusEnv, runner });
  const message = siwe();
  const signed = signWalletLoginAbsent({
    message, pageUrl: 'https://example.com/login', allowedSites: ['example.com'],
    dir, env: dbusEnv, runner,
  });
  assert.equal(signed.ok, true);
  assert.equal(recoverPersonalSigner({ message, signature: signed.signature }), FAKE_ADDR);
  const denied = signWalletLoginAbsent({
    message: siwe({ domain: 'evil.com' }), pageUrl: 'https://example.com/login',
    allowedSites: ['example.com'], dir, env: dbusEnv, runner,
  });
  assert.deepEqual([denied.ok, denied.reason], [false, 'domain-mismatch']);
  const raw = fs.readFileSync(path.join(dir, 'login-ledger.jsonl'), 'utf8');
  assert.equal(raw.includes(signed.signature), false);
  assert.equal(raw.includes(FAKE_KEY), false);
  const rows = readLoginLedger({ dir, env: dbusEnv });
  assert.deepEqual(rows.map((r) => r.outcome), ['signed', 'denied']);
});

test('ws1061 ke hoach va chay mot luot: google/email/mat khau/dung giua chung', async () => {
  assert.equal(siteIdFromUrl('https://www.example.com/login'), 'www.example.com');
  const plan = planAutoLogin({
    pageUrl: 'https://example.com/login', signals: { text: 'Continue with Google' },
    available: ['google'], googleSignedIn: true,
  });
  assert.deepEqual([plan.action, plan.method], ['login', 'google']);
  const stopPlan = planAutoLogin({
    pageUrl: 'https://example.com/login', signals: { text: 'Nhập số thẻ' },
    available: ['google'], googleSignedIn: true,
  });
  assert.deepEqual([stopPlan.action, stopPlan.reason], ['stop', 'payment-card']);

  const dir = tmp();
  let codeSeen = null;
  const emailRun = await runAutoLoginAbsent({
    pageUrl: 'https://example.com/login', signals: { text: 'Email me a code' },
    available: ['email-code'], dir, env: noDbus,
    emailReader: async () => ({
      subject: 'Your code', body: 'Your verification code is 654321',
      from: 'no-reply@example.com', receivedAt: Date.now(),
    }),
    adapter: { emailCode: async (code) => { codeSeen = code; return { ok: true }; } },
  });
  assert.deepEqual([emailRun.ok, emailRun.method, codeSeen], [true, 'email-code', '654321']);

  createSitePassword({ site: 'example.com', dir, env: noDbus });
  let pwSeen = null;
  const pwRun = await runAutoLoginAbsent({
    pageUrl: 'https://example.com/login', signals: { text: 'Sign in' },
    available: ['saved-password'], dir, env: noDbus,
    adapter: { savedPassword: async (pw) => { pwSeen = pw; return { ok: true, signals: { text: 'Welcome' } }; } },
  });
  assert.equal(pwRun.ok, true);
  assert.equal(pwSeen.length, 24);

  // Trang doi the sau khi bam Google: dung ngay, khong di tiep.
  const midStop = await runAutoLoginAbsent({
    pageUrl: 'https://example.com/login', signals: { text: 'Continue with Google' },
    available: ['google'], googleSignedIn: true, dir, env: noDbus,
    adapter: { google: async () => ({ ok: true, signals: { text: 'Add a credit card' } }) },
  });
  assert.deepEqual([midStop.ok, midStop.reason], [false, 'payment-card']);
  const outcomes = readLoginLedger({ dir, env: noDbus }).map((r) => r.outcome);
  assert.deepEqual(outcomes, ['logged-in', 'logged-in', 'stopped']);
});
