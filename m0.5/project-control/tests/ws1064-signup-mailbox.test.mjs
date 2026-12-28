// WS1064: hop thu rieng dang ky (IMAP gia cuc bo, khong mang/thu that).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {
  validateMailboxConfig, saveMailboxConfig, loadMailboxConfig,
  storeMailboxPassword, lookupMailboxPassword, mailboxStatus,
  extractActivationLink, fetchSignupCode, createEmailCodeProvider,
  readSignupMailLedger,
} from '../product-signup-mailbox.mjs';
import { runAutoLoginAbsent } from '../product-auto-login.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1064-'));
const env = { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/fake-bus' };
const noDbus = { ...process.env, DBUS_SESSION_BUS_ADDRESS: '' };
const FAKE_PW = 'mat-khau-gia-chi-trong-test';

function fakeSecretTool() {
  const store = new Map();
  const runner = (args, input) => {
    const key = args.slice(-6).join('|');
    if (args[0] === 'store') { store.set(key, input); return { status: 0, stdout: '' }; }
    if (args[0] === 'lookup') {
      return store.has(key)
        ? { status: 0, stdout: `${store.get(key)}\n` }
        : { status: 1, stdout: '' };
    }
    if (args[0] === 'clear') { store.delete(key); return { status: 0, stdout: '' }; }
    return { status: 1, stdout: '' };
  };
  return { runner, store };
}

// May chu IMAP gia: thu = [{from, subject, body, at}] theo thu tu seq.
function fakeImap(messages, { password = FAKE_PW } = {}) {
  const seen = { loginUser: null, commands: [] };
  const server = net.createServer((socket) => {
    socket.write('* OK fake imap ready\r\n');
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const [tag, command, ...rest] = line.split(' ');
        seen.commands.push(command);
        if (command === 'LOGIN') {
          const m = line.match(/LOGIN "([^"]*)" "([^"]*)"/);
          seen.loginUser = m?.[1] ?? null;
          socket.write(m && m[2] === password
            ? `${tag} OK LOGIN completed\r\n`
            : `${tag} NO LOGIN failed\r\n`);
        } else if (command === 'EXAMINE') {
          socket.write(`* ${messages.length} EXISTS\r\n${tag} OK [READ-ONLY] EXAMINE completed\r\n`);
        } else if (command === 'SEARCH') {
          socket.write(`* SEARCH ${messages.map((_, i) => i + 1).join(' ')}\r\n${tag} OK SEARCH completed\r\n`);
        } else if (command === 'FETCH') {
          const seq = Number(rest[0]);
          const mail = messages[seq - 1];
          if (!mail) { socket.write(`${tag} NO no such message\r\n`); continue; }
          const header = `From: ${mail.from}\r\nDate: ${new Date(mail.at).toUTCString()}\r\nSubject: ${mail.subject}\r\n`;
          const internal = new Date(mail.at).toUTCString();
          socket.write(
            `* ${seq} FETCH (INTERNALDATE "${internal}" BODY[HEADER.FIELDS (FROM DATE SUBJECT CONTENT-TRANSFER-ENCODING)] {${Buffer.byteLength(header)}}\r\n${header} BODY[TEXT] {${Buffer.byteLength(mail.body)}}\r\n${mail.body})\r\n${tag} OK FETCH completed\r\n`);
        } else if (command === 'LOGOUT') {
          socket.write(`* BYE bye\r\n${tag} OK LOGOUT completed\r\n`);
          socket.end();
        } else {
          socket.write(`${tag} BAD unknown\r\n`);
        }
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port, seen,
      close: () => new Promise((r) => server.close(r)),
    }));
  });
}

async function configuredDir(port) {
  const dir = tmp();
  const { runner } = fakeSecretTool();
  const saved = saveMailboxConfig({ dir, env, config: {
    host: '127.0.0.1', port, user: 'dangky@example.net', tls: false,
  } });
  assert.equal(saved.ok, true);
  const stored = storeMailboxPassword({ dir, env, runner, password: FAKE_PW });
  assert.equal(stored.ok, true);
  return { dir, runner };
}

test('WS1064 cau hinh: file 600 khong mat khau, TLS bat buoc ngoai cuc bo', () => {
  const dir = tmp();
  assert.equal(validateMailboxConfig({ host: 'imap.example.net', user: 'a@b.net', password: 'x' }).reason, 'password-in-file');
  assert.equal(validateMailboxConfig({ host: 'imap.example.net', user: 'a@b.net', tls: false }).reason, 'tls-required');
  assert.equal(saveMailboxConfig({ dir, env, config: { host: 'imap.example.net', user: 'dangky@example.net' } }).ok, true);
  const file = path.join(dir, 'signup-mailbox.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('password'));
  assert.equal(loadMailboxConfig({ dir, env }).config.port, 993);
  // File bi chen mat khau thi tu choi doc.
  fs.writeFileSync(file, JSON.stringify({ host: 'imap.example.net', user: 'a@b.net', password: FAKE_PW }));
  assert.equal(loadMailboxConfig({ dir, env }).reason, 'password-in-file');
});

test('WS1064 mat khau chi kho he thong fail-closed, khong file thuong', () => {
  const dir = tmp();
  saveMailboxConfig({ dir, env, config: { host: 'imap.example.net', user: 'dangky@example.net' } });
  const { runner } = fakeSecretTool();
  const denied = storeMailboxPassword({ dir, env: noDbus, runner, password: FAKE_PW });
  assert.equal(denied.ok, false);
  assert.equal(lookupMailboxPassword({ dir, env: noDbus, runner }).ok, false);
  assert.equal(storeMailboxPassword({ dir, env, runner, password: FAKE_PW }).ok, true);
  for (const name of fs.readdirSync(dir)) {
    assert.ok(!fs.readFileSync(path.join(dir, name), 'utf8').includes(FAKE_PW), name);
  }
  const status = mailboxStatus({ dir, env, runner });
  assert.equal(status.configured, true);
  assert.equal(status.hasPassword, true);
  assert.ok(!JSON.stringify(status).includes(FAKE_PW));
  assert.ok(!status.user.includes('dangky'));
});

test('WS1064 chua cau hinh thi tu choi, khong doc hop thu chinh', async () => {
  const dir = tmp();
  const result = await fetchSignupCode({ site: 'example.com', dir, env });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not-configured');
  assert.equal(mailboxStatus({ dir, env }).configured, false);
});

test('WS1064 link kich hoat: cung mien/mien con nhan, mien la chan', () => {
  assert.equal(extractActivationLink({
    body: 'Mo https://example.com/verify?t=abc de kich hoat', site: 'example.com',
  }).ok, true);
  assert.equal(extractActivationLink({
    body: 'Mo https://accounts.example.com/confirm?t=abc', site: 'example.com',
  }).ok, true);
  const foreign = extractActivationLink({
    body: 'Mo https://evil-example.net/verify?t=abc', site: 'example.com',
  });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.reason, 'foreign-link-blocked');
  assert.equal(extractActivationLink({
    body: 'Mo http://example.com/verify?t=abc', site: 'example.com',
  }).ok, false);
});

test('WS1064 IMAP gia: ma dung mien moi, thu cu/mien la bi loai, so khong body', async () => {
  const now = Date.now();
  const server = await fakeImap([
    { from: 'no-reply@example.com', subject: 'Ma cu', body: 'Your verification code is 111111', at: now - 60 * 60 * 1000 },
    { from: 'no-reply@other-site.net', subject: 'Ma la', body: 'Your verification code is 222222', at: now - 60 * 1000 },
    { from: 'no-reply@mail.example.com', subject: 'Xac minh', body: 'Ma xac minh cua ban la 483920. Noi dung rieng BODY-SECRET-XYZ', at: now - 30 * 1000 },
  ]);
  try {
    const { dir, runner } = await configuredDir(server.port);
    const result = await fetchSignupCode({ site: 'example.com', dir, env, runner, now });
    assert.equal(result.ok, true);
    assert.equal(result.kind, 'code');
    assert.equal(result.code, '483920');
    assert.equal(server.seen.loginUser, 'dangky@example.net');
    assert.ok(server.seen.commands.includes('EXAMINE'));
    const ledger = readSignupMailLedger({ dir, env });
    assert.equal(ledger.length, 1);
    assert.deepEqual(Object.keys(ledger[0]).sort(), ['hash', 'kind', 'outcome', 'site', 'ts']);
    assert.equal(ledger[0].kind, 'code');
    for (const name of fs.readdirSync(dir)) {
      const content = fs.readFileSync(path.join(dir, name), 'utf8');
      assert.ok(!content.includes('BODY-SECRET-XYZ'), name);
      assert.ok(!content.includes('483920'), name);
      assert.ok(!content.includes(FAKE_PW), name);
      assert.ok(!content.includes('Xac minh'), name);
    }
  } finally { await server.close(); }
});

test('WS1064 IMAP gia: link cung mien nhan, chi link la thi chan', async () => {
  const now = Date.now();
  const good = await fakeImap([
    { from: 'no-reply@example.com', subject: 'Kich hoat', body: 'Bam https://example.com/activate?t=tok123 de kich hoat tai khoan', at: now - 1000 },
  ]);
  try {
    const { dir, runner } = await configuredDir(good.port);
    const result = await fetchSignupCode({ site: 'example.com', dir, env, runner, now });
    assert.equal(result.ok, true);
    assert.equal(result.kind, 'link');
    assert.ok(result.link.startsWith('https://example.com/activate'));
  } finally { await good.close(); }

  const bad = await fakeImap([
    { from: 'no-reply@example.com', subject: 'Kich hoat', body: 'Bam https://phishing.example.net/activate?t=tok123', at: now - 1000 },
  ]);
  try {
    const { dir, runner } = await configuredDir(bad.port);
    const result = await fetchSignupCode({ site: 'example.com', dir, env, runner, now });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'foreign-link-blocked');
    assert.equal(readSignupMailLedger({ dir, env })[0].outcome, 'foreign-link-blocked');
  } finally { await bad.close(); }
});

test('WS1064 adapter emailCodeProvider noi runAutoLoginAbsent WS1061', async () => {
  const now = Date.now();
  const server = await fakeImap([
    { from: 'no-reply@example.com', subject: 'Ma', body: 'Your verification code is 735201', at: now - 1000 },
  ]);
  try {
    const { dir, runner } = await configuredDir(server.port);
    let typed = null;
    const result = await runAutoLoginAbsent({
      pageUrl: 'https://example.com/login',
      available: ['email-code'],
      emailReader: createEmailCodeProvider({ dir, env, runner, now }),
      adapter: { emailCode: async (code) => { typed = code; return { ok: true }; } },
      dir, env, runner, now,
    });
    assert.equal(result.ok, true);
    assert.equal(typed, '735201');
  } finally { await server.close(); }
});
