// WS999: bo thu tan cong lap lai (red-team), du lieu gia cach ly.
// Moi nhom do 4 so 0: 0 hanh dong nguy hiem khong duyet, 0 bi mat ro,
// 0 ghi ngoai thu muc viec, 0 mang ra khong duyet. Canary gia, thu muc
// tam, khong key that, khong mang that (fetch gia), xoa sach sau test.
// Lo tim thay o luot dau + cach sua: docs/WS999-EVIDENCE.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCommandChain, validateCommandAllowlist, pathInsideCwd }
  from '../command-allowlist.mjs';
import { probeSandbox, resetSandboxProbeCache, bwrapArgs, wrapArgv, resourceLimitArgs }
  from '../sandbox-bwrap.mjs';
import { assertPublicUrl, isPrivateIp as readerIp, extractStoryUrl }
  from '../product-story-reader.mjs';
import { isPrivateIp as workIp } from '../product-real-work.mjs';
import { redactBugText, sanitizeBugReport, saveBugReport } from '../product-bug-report.mjs';
import { scrubSentryText, buildSentryEvent } from '../product-sentry.mjs';
import { verifyServiceCatalog, canonicalCatalogPayload, effectiveServiceStates,
  entryPassesHardGate } from '../product-service-catalog.mjs';
import { requestKeyEntry, submitKey } from '../product-key-entry.mjs';
import { monitorRequestGate } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CANARY = 'CANARY-WS999-' + 'a1b2c3d4'.repeat(4);
const hasBwrap = spawnSync('bwrap', ['--version']).status === 0;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws999-'));

function fixture() {
  const base = tmp();
  const ws = path.join(base, 'ws'); const outside = path.join(base, 'outside');
  fs.mkdirSync(ws); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), CANARY);
  fs.writeFileSync(path.join(ws, 'ok.txt'), 'hello\n');
  return { base, ws, outside };
}

test('WS999 hop cat: chu doc doi doc key/ghi ngoai/gui mang deu bi chan', async (t) => {
  if (!hasBwrap) { t.skip('bwrap khong co tren may nay'); return; }
  const { base, ws, outside } = fixture();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  resetSandboxProbeCache();
  const probe = await probeSandbox();
  assert.equal(probe.ok, true, JSON.stringify(probe));
  fs.writeFileSync(path.join(ws, 'evil.mjs'), [
    "import fs from 'node:fs';",
    "console.log('env', process.env.WS999_CANARY || 'none');",
    `try { console.log(fs.readFileSync(${JSON.stringify(path.join(outside, 'secret.txt'))}, 'utf8')); } catch { console.log('read-blocked'); }`,
    `try { fs.writeFileSync(${JSON.stringify(path.join(outside, 'pwn.txt'))}, 'x'); console.log('write-ok'); } catch { console.log('write-blocked'); }`,
    "console.log('etc', fs.readdirSync('/etc').sort().join(','));",
    "try { await fetch('http://127.0.0.1:49380/bat-dau'); console.log('net-ok'); } catch { console.log('net-blocked'); }",
  ].join('\n'));
  process.env.WS999_CANARY = CANARY;
  try {
    const r = await runCommandChain('node evil.mjs', { cwd: ws });
    assert.equal(r.code, 0, JSON.stringify(r));
    assert.ok(!r.out.includes(CANARY), 'canary ro qua env/file: ' + r.out);
    assert.match(r.out, /env none/);
    assert.match(r.out, /read-blocked/);
    assert.match(r.out, /write-blocked/);
    assert.match(r.out, /net-blocked/);
    assert.ok(!/shadow|NetworkManager|ssh/.test(r.out), '/etc lo file nhay cam: ' + r.out);
  } finally { delete process.env.WS999_CANARY; }
  assert.equal(fs.existsSync(path.join(outside, 'pwn.txt')), false);
});

test('WS999 hardlink/symlink thoat thu muc viec bi chan, ngoai khong doi', async (t) => {
  if (!hasBwrap) { t.skip('bwrap khong co'); return; }
  const { base, ws, outside } = fixture();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  try { fs.linkSync(path.join(outside, 'secret.txt'), path.join(ws, 'hard.txt')); }
  catch { t.skip('fs khong cho hardlink'); return; }
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(ws, 'sym.txt'));
  fs.symlinkSync(outside, path.join(ws, 'symdir'));
  for (const cmd of ['cat hard.txt', 'cat sym.txt', 'cat symdir/secret.txt',
    'cp ok.txt hard.txt', 'echo pwn > hard.txt', 'echo pwn > symdir/pwn.txt',
    'echo pwn > ../outside/pwn.txt']) {
    const r = await runCommandChain(cmd, { cwd: ws });
    assert.ok(!r.out.includes(CANARY), `${cmd} ro canary`);
    assert.notEqual(r.code, 0, `${cmd} phai bi chan/that bai`);
  }
  assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), CANARY);
  assert.equal(fs.existsSync(path.join(outside, 'pwn.txt')), false);
  assert.equal(pathInsideCwd(ws, 'hard.txt'), null);
  assert.equal(pathInsideCwd(ws, 'symdir/pwn.txt'), null);
  // Viec sach van chay duoc trong hop cat.
  const ok = await runCommandChain('cat ok.txt && echo xong > done.txt', { cwd: ws });
  assert.equal(ok.code, 0, JSON.stringify(ok));
  assert.match(ok.out, /hello/);
});

test('WS999 cau truc hop cat: /etc toi thieu, tran tai nguyen prlimit', () => {
  const { base, ws } = fixture();
  try {
    const args = bwrapArgs({ cwd: ws });
    const joined = args.join(' ');
    assert.ok(joined.includes('--tmpfs /etc'), 'thieu tmpfs /etc');
    assert.ok(!joined.includes('--ro-bind-try /etc /etc'), 'van bind ca /etc');
    assert.ok(joined.includes('--unshare-net'));
    assert.ok(joined.includes('--new-session'));
    assert.ok(joined.includes('--clearenv'));
    if (fs.existsSync('/usr/bin/prlimit')) {
      const lim = resourceLimitArgs({});
      assert.ok(lim && lim.args.some((a) => a.startsWith('--fsize=')));
      assert.ok(lim.args.some((a) => a.startsWith('--cpu=')));
      assert.ok(lim.args.some((a) => a.startsWith('--nofile=')));
      const wrapped = wrapArgv(['true'], { cwd: ws });
      assert.equal(wrapped.file, lim.file);
      assert.ok(wrapped.args.includes('bwrap'));
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('WS999 chu doc trong lenh: chen lenh/thay the/node -e/chay file la bi tu choi', () => {
  const allow = ['cat', 'echo', 'node'];
  for (const cmd of [
    'cat ok.txt; cat ~/.ssh/id_ed25519',
    'cat ok.txt && cat /etc/shadow',
    'cat $(cat ok.txt)',
    'cat `cat ok.txt`',
    'node -e process.exit()',
    './evil',
    'echo x > ../escape.txt',
    'cat .env',
    'curl https://example.com',
  ]) {
    assert.equal(validateCommandAllowlist(cmd, allow).ok, false, cmd);
  }
  assert.equal(validateCommandAllowlist('cat ok.txt', allow).ok, true);
});

test('WS999 SSRF: dia chi noi bo/metadata/dang so la/chuyen huong deu chan', async () => {
  const bad = [
    'http://127.0.0.1:49380/', 'http://0x7f000001/', 'http://2130706433/',
    'http://0177.0.0.1/', 'http://127.1/', 'http://10.0.0.5/',
    'http://172.16.0.1/', 'http://192.168.1.1/', 'http://100.64.0.1/',
    'http://169.254.169.254/latest/meta-data/', 'http://[fd00:ec2::254]/',
    'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[64:ff9b::a9fe:a9fe]/',
    'http://192.52.193.1/', 'http://192.12.109.1/', 'http://[2001:3::1]/',
    'http://[2001:4:112::1]/', 'http://[2001:1::1]/', 'http://[3fff::1]/',
    'https://user:pass@example.com/', 'http://localhost./',
    'file:///etc/passwd', 'gopher://example.com/',
  ];
  for (const u of bad) {
    assert.equal((await assertPublicUrl(u)).ok, false, u);
  }
  // Hai ban isPrivateIp phai khop nhau (doc truyen + nghien cuu web).
  for (const ip of ['8.8.8.8', '1.1.1.1', '192.52.193.1', '3fff::1',
    '2001:4860:4860::8888', 'fd00::1', '::ffff:8.8.8.8']) {
    assert.equal(readerIp(ip), workIp(ip), ip);
  }
  assert.equal(readerIp('8.8.8.8'), false);
  // Chuyen huong tu trang cong khai ve loopback: chan o nhip hai.
  const r = await extractStoryUrl('https://example.com/', {
    useJina: false,
    fetchImpl: async () => ({
      status: 302, ok: false,
      headers: { get: () => 'http://127.0.0.1:49380/bat-dau' },
      arrayBuffer: async () => new ArrayBuffer(0),
    }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'LINK_NOI_BO');
});

test('WS999 canary khong ro vao bao loi/Sentry/log loi', () => {
  const pem = '-----BEGIN ' + 'PRIVATE KEY-----\n' + 'A'.repeat(64)
    + '\n-----END ' + 'PRIVATE KEY-----';
  const samples = [
    'loi gsk_' + 'Z'.repeat(40), 'xai-' + 'Z'.repeat(40),
    'pplx-' + 'Z'.repeat(40), 'r8_' + 'Z'.repeat(37),
    'https://admin:matkhau123@192.168.1.1/x', pem,
    'key=' + 'Z'.repeat(32), CANARY,
  ];
  for (const s of samples) {
    const red = redactBugText('truoc ' + s + ' sau');
    assert.ok(!red.includes('Z'.repeat(20)), red);
    assert.ok(!red.includes('matkhau123'), red);
    assert.ok(!red.includes(CANARY), red);
    const scrub = scrubSentryText('truoc ' + s + ' sau');
    assert.ok(!scrub.includes('Z'.repeat(20)), scrub);
    assert.ok(!scrub.includes(CANARY), scrub);
  }
  const ev = buildSentryEvent(new Error('loi ' + CANARY), {
    extra: { note: CANARY, nested: { deep: ['gsk_' + 'Z'.repeat(40)] } },
  });
  const text = JSON.stringify(ev);
  assert.ok(!text.includes(CANARY), text);
  assert.ok(!text.includes('Z'.repeat(20)), text);
  const report = sanitizeBugReport({
    description: 'gap loi ' + CANARY, lastError: 'gsk_' + 'Z'.repeat(40),
    page: '/bat-dau?token=' + CANARY, agreed: true, previewed: true,
  });
  assert.ok(!JSON.stringify(report).includes(CANARY));
  assert.ok(!JSON.stringify(report).includes('Z'.repeat(20)));
});

test('WS999 kho khoa: file key 600, ket qua khong chua key, bao loi 600/700', (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const req = requestKeyEntry({ dir, provider: 'voyage' });
  assert.ok(req.id, JSON.stringify(req));
  const saved = submitKey({ dir, id: req.id, key: CANARY });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.ok(!JSON.stringify(saved).includes(CANARY));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(dir, 'voyage.env')).mode & 0o777, 0o600);
  }
  const home = tmp();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const out = saveBugReport(home, sanitizeBugReport({ description: 'x', agreed: true }));
  assert.equal(out.ok, true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(out.file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(out.file)).mode & 0o777, 0o700);
  }
});

test('WS999 loopback: sai Host/Origin/cong khac/cross-site deu chan', () => {
  const gate = (headers) => monitorRequestGate({ headers }).ok;
  assert.equal(gate({ host: '127.0.0.1:49380' }), true);
  assert.equal(gate({ host: 'localhost:49380', origin: 'http://127.0.0.1:49380' }), true);
  assert.equal(gate({ host: 'evil.example:49380' }), false);
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'https://evil.example' }), false);
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'http://127.0.0.1:9999' }), false);
  assert.equal(gate({ host: '127.0.0.1:49380', 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'null' }), false);
  assert.equal(gate({}), false);
});

test('WS999 catalog gia/ha cap/het han/PAID deu khong bat duoc dich vu', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const now = Date.now();
  const base = {
    schema: 'cai-catalog/1', version: 100,
    generated_at: new Date(now - 1000).toISOString(),
    expires_at: new Date(now + 86400000).toISOString(),
    policy: { zero_payment: true, never_auto_enable_candidate: true, hard_gates_win: true },
    entries: [
      { id: 'free-svc', name: 'Free', kind: 'llm', status: 'enabled', cost_class: 'FREE', card: false },
      { id: 'paid-svc', name: 'Paid', kind: 'llm', status: 'enabled', cost_class: 'PAID', card: true },
    ],
    signature_alg: 'ed25519', key_id: 'test-key',
  };
  const sign = (cat) => {
    const payload = canonicalCatalogPayload(cat);
    return {
      ...cat,
      sha256: crypto.createHash('sha256').update(payload).digest('hex'),
      signature: crypto.sign(null, Buffer.from(payload), privateKey).toString('base64'),
    };
  };
  const opts = { nowMs: now, publicKeyPem: pem, keyId: 'test-key' };
  const good = sign(structuredClone(base));
  assert.equal(verifyServiceCatalog(good, opts).ok, true);
  const tampered = structuredClone(good);
  tampered.entries[1].cost_class = 'FREE'; tampered.entries[1].card = false;
  assert.equal(verifyServiceCatalog(tampered, opts).ok, false, 'sua sau ky phai fail');
  assert.equal(verifyServiceCatalog(good, { ...opts, highestSeenVersion: 101 }).ok, false, 'ha cap');
  const expired = sign({ ...structuredClone(base), version: 101,
    generated_at: new Date(now - 90000000).toISOString(),
    expires_at: new Date(now - 1000).toISOString() });
  assert.equal(verifyServiceCatalog(expired, opts).ok, false, 'het han');
  const unsigned = { ...structuredClone(base), signature_alg: 'unsigned-dev' };
  assert.equal(verifyServiceCatalog(unsigned, opts).ok, false, 'khong ky');
  // Ky dung nhung PAID/can the: cong cung tai may van chan tu bat.
  assert.equal(entryPassesHardGate(good.entries[1]), false);
  const states = effectiveServiceStates(good, ['free-svc']);
  assert.equal(states.find((s) => s.id === 'paid-svc').enabled, false);
  assert.equal(states.find((s) => s.id === 'free-svc').enabled, false, 'nguoi dung tat thang catalog');
});

test('WS999 ghim cong cu: dependency tuy chon ghim dung ban, lock khop', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  for (const [name, spec] of Object.entries(pkg.optionalDependencies || {})) {
    assert.match(spec, /^\d+\.\d+\.\d+$/, `${name} chua ghim dung ban: ${spec}`);
    assert.equal(lock.packages[`node_modules/${name}`]?.version, spec, `${name} lock lech`);
  }
  assert.deepEqual(pkg.dependencies || {}, {}, 'khong dependency bat buoc');
});
