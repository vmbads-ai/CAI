// WS855: audit bao mat/rieng tu duong san pham (canary gia, sandbox,
// khong mang/model that: runner/fetch tiem). Khoa hoi quy P0/P1 da sua:
// CSRF/Origin/Host-rebinding/Sec-Fetch, SSRF 100.64/IPv6-mapped/NAT64/
// redirect/DNS-private, symlink dich + manifest traversal, secret-pattern
// moi dau vao + redaction log/evidence, quyen file, loopback, extension 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createMonitorServer, monitorRequestGate, writeMonitorStatus, redact } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { createBootServer } from '../../../tools/cai-monitor/cai-monitor-boot.mjs';
import { containsSecretPattern, validateFreeTaskPrompt } from '../product-free-task.mjs';
import { redactDiagnostics, diagnosticsBundle } from '../product-trust.mjs';
import { stuckReport } from '../product-onboarding.mjs';
import { scrubForLog } from '../product-resilience.mjs';
import { validateResearchUrl, isPrivateIp, organizePlan, executeOrganize, undoOrganize, researchWeb } from '../product-real-work.mjs';
import { browserExtensionPlan } from '../product-launcher.mjs';

const CANARY = 'CANARY-WS855-' + 'x'.repeat(20);
const AWS = 'AKIA' + 'Z'.repeat(16);
const JWT = 'eyJ' + 'a'.repeat(12) + '.' + 'b'.repeat(12) + '.' + 'c'.repeat(12);
const GOOD = 'Tóm tắt: Xong việc thử.\nNội dung kết quả đủ dài để qua kiểm chứng thật.\nKiểm chứng: Đã kiểm lại.';

async function server(t, opts = {}) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws855-'));
  const srv = createMonitorServer(tmp, { historyDir: path.join(tmp, 'hist'),
    personalityDir: path.join(tmp, 'pers'), resilienceDir: await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws855-res-')), desktopHome: tmp, ...opts });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close(); await fsp.rm(tmp, { recursive: true, force: true }); });
  await fetch('http://127.0.0.1:' + srv.address().port + '/api/resilience', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'grant' }) });
  return { tmp, srv, base: 'http://127.0.0.1:' + srv.address().port, port: srv.address().port };
}
const raw = (port, method, p, headers, body = '') => new Promise((resolve, reject) => {
  const q = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (resp) => {
    let d = ''; resp.on('data', (c) => { d += c; });
    resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers, text: d }));
  });
  q.on('error', reject); q.end(body);
});

test('WS855 CSRF: Origin la / text-plain / Sec-Fetch cross-site bi 403, runner khong chay', async (t) => {
  let calls = 0;
  const { base } = await server(t, { freeTaskRunner: async () => { calls += 1; return GOOD; } });
  const evil = { origin: 'https://evil.example', 'content-type': 'application/json' };
  for (const [p, body] of [['/api/free-task', { prompt: 'viec thu' }],
    ['/api/history/delete', { confirmed: true }],
    ['/api/personality', { action: 'rename', name: 'BiDoi' }],
    ['/api/organize', { action: 'execute', dir: '/tmp', confirmed: true }],
    ['/api/voice-native/forget-speaker', {}],
    ['/api/desktop-summon/autostart', { enabled: true, confirmed: true }]]) {
    const r = await fetch(base + p, { method: 'POST', headers: evil, body: JSON.stringify(body) });
    assert.equal(r.status, 403, p);
    assert.ok(!(await r.text()).includes(CANARY));
  }
  const simple = await fetch(base + '/api/personality', { method: 'POST',
    headers: { 'content-type': 'text/plain', origin: 'https://evil.example' },
    body: JSON.stringify({ action: 'rename', name: 'TextPlain' }) });
  assert.equal(simple.status, 403);
  const crossGet = await fetch(base + '/api/history', { headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(crossGet.status, 403);
  assert.equal(calls, 0, 'runner khong duoc chay khi CSRF');
  // Cung nguon loopback + client khong trinh duyet (khong Origin) van dung.
  const okPost = await fetch(base + '/api/free-task', { method: 'POST',
    headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ prompt: 'viec thu nghiem' }) });
  assert.equal(okPost.status, 200); assert.equal(calls, 1);
  const okGet = await fetch(base + '/api/history');
  assert.equal(okGet.status, 200);
  assert.equal(okGet.headers.get('cache-control'), 'no-store');
  assert.equal(okGet.headers.get('x-content-type-options'), 'nosniff');
});

test('WS855 DNS rebinding: Host la bi 403 moi route, boot cache khong lo', async (t) => {
  const { port } = await server(t);
  for (const [m, p] of [['GET', '/api/history'], ['GET', '/api/status'], ['GET', '/'], ['POST', '/api/personality']]) {
    const r = await raw(port, m, p, { host: 'evil.example', 'content-type': 'application/json' },
      m === 'POST' ? JSON.stringify({ action: 'rename', name: 'Rebind' }) : '');
    assert.equal(r.status, 403, m + ' ' + p);
  }
  const ok = await raw(port, 'GET', '/api/history', { host: 'localhost:' + port });
  assert.equal(ok.status, 200);
  assert.equal(monitorRequestGate({ headers: { host: '[::1]:49380' } }).ok, true);
  assert.equal(monitorRequestGate({ headers: { host: '127.0.0.1.evil.example' } }).ok, false);
  assert.equal(monitorRequestGate({ headers: {} }).ok, false);
  // Boot: Host la khong nhan trang cho/cache may trong cua so khoi dong.
  const boot = createBootServer({ root: os.tmpdir(), home: os.tmpdir(), coreLoadDelayMs: 1500,
    coreLoader: async () => { throw new Error('never'); } });
  await new Promise((r) => boot.listen(0, '127.0.0.1', r));
  t.after(() => { boot.closeAllConnections?.(); boot.close(); });
  const bp = boot.address().port;
  const evilBoot = await Promise.race([
    raw(bp, 'GET', '/', { host: 'evil.example' }),
    new Promise((r) => setTimeout(() => r({ status: 0, text: '' }), 800)),
  ]);
  assert.notEqual(evilBoot.status, 200, 'boot khong tra trang cho Host la');
  const okBoot = await raw(bp, 'GET', '/', { host: '127.0.0.1:' + bp });
  assert.equal(okBoot.status, 200);
});

test('WS855 body dem byte: ky tu nhieu byte vuot han bi 413, monitor song', async (t) => {
  const { base } = await server(t);
  const r = await fetch(base + '/api/personality', { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'chat', text: 'ế'.repeat(3000) }) }); // 9000 byte > 8192
  assert.equal(r.status, 413);
  const alive = await fetch(base + '/api/history');
  assert.equal(alive.status, 200);
});

test('WS855 secret-pattern moi dau vao + redaction lot 0', () => {
  for (const s of [CANARY, AWS, JWT, 'hf_' + 'y'.repeat(24), 'glpat-' + 'y'.repeat(20),
    'mật khẩu là ' + CANARY, 'password is ' + CANARY, '-----BEGIN PRIVATE KEY-----',
    'https://user:pass123@example.com/']) {
    assert.equal(containsSecretPattern(s), true, s.slice(0, 12));
    assert.equal(validateFreeTaskPrompt('lam viec nay ' + s).ok, false);
  }
  assert.equal(containsSecretPattern('mật khẩu là gì, token là gì vậy bạn'), false, 'cau hoi thuong khong bi chan');
  const dirty = `loi ${CANARY} ${AWS} ${JWT} mat khau la ${CANARY}`;
  for (const out of [redactDiagnostics(dirty), scrubForLog(dirty), redact(dirty),
    JSON.stringify(stuckReport({ screen: 's', error: dirty, platform: 'linux' })),
    JSON.stringify(diagnosticsBundle({ logText: dirty }))]) {
    assert.ok(!out.includes(CANARY) && !out.includes(AWS) && !out.includes(JWT), 'lot canary');
  }
  // Regex khong backtracking bac hai tren file chu lon.
  const big = 'x'.repeat(256 * 1024);
  const t0 = Date.now();
  assert.equal(containsSecretPattern(big), false);
  assert.ok(redactDiagnostics(big).length > 0);
  assert.ok(Date.now() - t0 < 5000, 'quet secret file lon phai nhanh');
});

test('WS855 SSRF: 100.64/mapped-hex/NAT64/redirect/secret-URL chan, DNS private chan o fetch', async () => {
  for (const u of ['https://100.64.1.2/x', 'https://[::ffff:7f00:1]/x',
    'https://[::ffff:ac10:1]/x', 'https://[64:ff9b::7f00:1]/x', 'https://0x7f000001/x',
    'https://2130706433/x', 'https://0177.0.0.1/x', 'https://[fe80::1]/x',
    'https://[fd00::1]/x', 'http://example.com/x', 'https://user:pass@example.com/x']) {
    assert.equal(validateResearchUrl(u).ok, false, u);
  }
  assert.equal(validateResearchUrl('https://example.com/x').ok, true);
  assert.equal(isPrivateIp('8.8.8.8'), false);
  assert.equal(isPrivateIp('::ffff:808:808'), false);
  const secretUrl = await researchWeb({ question: 'cau hoi thu nghiem dai',
    urls: ['https://example.com/?api_key=' + CANARY] },
    { fetchImpl: async () => ({ status: 200, headers: {}, body: 'x'.repeat(200) }) });
  assert.equal(secretUrl.ok, false);
  assert.ok(!JSON.stringify(secretUrl).includes(CANARY), 'URL secret khong echo');
  // Redirect sang noi bo bi chan o hop sau, khong tai dich noi bo.
  let fetched = [];
  const redir = await researchWeb({ question: 'cau hoi thu nghiem dai', urls: ['https://example.com/a'] },
    { fetchImpl: async (u) => { fetched.push(u); return { status: 302, headers: { location: 'https://127.0.0.1/admin' }, body: '' }; } });
  assert.equal(redir.ok, false);
  assert.deepEqual(fetched, ['https://example.com/a']);
});

test('WS855 organize: symlink dich/so + manifest traversal + ten/file secret chan', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws855-org-'));
  t.after(() => fsp.rm(tmp, { recursive: true, force: true }));
  const outside = path.join(tmp, 'outside'); fs.mkdirSync(outside);
  const d1 = path.join(tmp, 'd1'); fs.mkdirSync(d1);
  fs.writeFileSync(path.join(d1, 'a.txt'), 'noi dung thuong du dai');
  fs.symlinkSync(outside, path.join(d1, 'CAI-sap-xep'));
  assert.equal(organizePlan(d1).ok, false);
  assert.equal(executeOrganize(d1, { confirmed: true }).ok, false);
  assert.equal(fs.readdirSync(outside).length, 0, 'khong file nao ra ngoai');
  assert.ok(fs.existsSync(path.join(d1, 'a.txt')));
  // Manifest gia chua ../ khong keo file ngoai vao.
  const d2 = path.join(tmp, 'd2'); fs.mkdirSync(path.join(d2, '.cai-sap-xep'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'victim.txt'), 'victim');
  fs.writeFileSync(path.join(d2, '.cai-sap-xep', 'sap-xep-test1.json'),
    JSON.stringify({ id: 'sap-xep-test1', status: 'done', moves: [{ from: 'stolen.txt', to: '../victim.txt' }] }));
  undoOrganize(d2, 'sap-xep-test1');
  assert.ok(fs.existsSync(path.join(tmp, 'victim.txt')));
  assert.ok(!fs.existsSync(path.join(d2, 'stolen.txt')));
  // Ten file canary + file chu lon chua secret o cuoi: chan, khong echo.
  const d3 = path.join(tmp, 'd3'); fs.mkdirSync(d3);
  fs.writeFileSync(path.join(d3, CANARY + '.txt'), 'noi dung thuong');
  fs.writeFileSync(path.join(d3, 'big.txt'), 'x'.repeat(300 * 1024) + ' api_key=' + CANARY);
  fs.writeFileSync(path.join(d3, 'ok.txt'), 'noi dung sach du dai de sap xep');
  const plan = organizePlan(d3);
  assert.ok(!JSON.stringify(plan).includes(CANARY));
  assert.deepEqual(plan.moves.map((m) => m.from), ['ok.txt']);
  assert.equal(plan.blocked.length, 2);
  // Thu muc khoa rieng tu bi chan thang.
  const sshDir = path.join(tmp, '.ssh'); fs.mkdirSync(sshDir);
  assert.equal(organizePlan(sshDir).reason, 'DIR_SENSITIVE');
});

test('WS855 quyen file du lieu + monitor-status che trace + extension 0 quyen + loopback', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws855-perm-'));
  t.after(() => fsp.rm(tmp, { recursive: true, force: true }));
  const r = writeMonitorStatus(tmp, { state: 'done', task: 'x', trace_id: CANARY, task_id: AWS });
  assert.equal(r.ok, true);
  const rawFile = fs.readFileSync(path.join(tmp, '.cai-agy', 'monitor-status.json'), 'utf8');
  assert.ok(!rawFile.includes(CANARY) && !rawFile.includes(AWS));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(tmp, '.cai-agy')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(tmp, '.cai-agy', 'monitor-status.json')).mode & 0o777, 0o600);
  }
  const ext = browserExtensionPlan();
  assert.deepEqual(ext.manifest.permissions, []);
  assert.deepEqual(ext.manifest.host_permissions, []);
  const { srv } = await server(t);
  assert.equal(srv.address().address, '127.0.0.1', 'chi nghe loopback');
  assert.equal(srv.headersTimeout, 10000);
});
