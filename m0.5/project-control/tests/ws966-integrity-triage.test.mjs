// WS966 triage danh gia ngoai: FileLock owner token, validateAllow
// fail-closed, event log best-effort khong lam gia verified.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { FileLock } from '../task-board.mjs';
import { validateAllow } from '../local-task-dispatch.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws966-'));
const boardUrl = new URL('../task-board.mjs', import.meta.url).href;

function holdLock(lockPath, holdMs) {
  const code = `import { FileLock } from ${JSON.stringify(boardUrl)};
const l = new FileLock(${JSON.stringify(lockPath)}, { timeoutMs: 2000, staleMs: 100 });
const r = l.acquire(); console.log(JSON.stringify(r));
setTimeout(() => { l.release(); console.log('released'); }, ${holdMs});`;
  return spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
}
const waitLine = (child) => new Promise((res) => {
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) res(buf.slice(0, i)); });
});
const waitExit = (child) => new Promise((res) => child.on('exit', res));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('WS966 owner con song qua nguong tuoi khong bi cuop lock', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  const child = holdLock(lockPath, 900);
  assert.match(await waitLine(child), /"ok":true/);
  await sleep(300); // age > staleMs=100 nhung owner con song
  const thief = new FileLock(lockPath, { timeoutMs: 300, pollMs: 20, staleMs: 100 });
  assert.equal(thief.acquire().ok, false);
  assert.equal(fs.existsSync(lockPath), true);
  await waitExit(child);
  const after = new FileLock(lockPath, { timeoutMs: 1000, staleMs: 100 });
  assert.equal(after.acquire().ok, true);
  after.release();
});

test('WS966 owner bi kill -9 thi lock duoc go', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  const child = holdLock(lockPath, 10000);
  assert.match(await waitLine(child), /"ok":true/);
  child.kill('SIGKILL');
  await waitExit(child);
  const next = new FileLock(lockPath, { timeoutMs: 2000, pollMs: 20, staleMs: 60000 });
  assert.equal(next.acquire().ok, true);
  next.release();
});

test('WS966 pid tai dung (starttime lech) coi nhu owner chet', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  fs.mkdirSync(lockPath);
  // pid cua chinh tien trinh nay dang song nhung starttime gia -> pid tai dung
  fs.writeFileSync(path.join(lockPath, 'owner.json'),
    JSON.stringify({ pid: process.pid === 1 ? 2 : 1, procStart: '1', token: 'old', at: new Date().toISOString() }));
  const next = new FileLock(lockPath, { timeoutMs: 2000, pollMs: 20, staleMs: 60000 });
  assert.equal(next.acquire().ok, true);
  next.release();
});

test('WS966 release nham token khong xoa lock nguoi khac', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  const a = new FileLock(lockPath, { timeoutMs: 1000 });
  assert.equal(a.acquire().ok, true);
  const b = new FileLock(lockPath, { timeoutMs: 1000 });
  b.acquired = true; b.token = 'sai';
  b.release();
  assert.equal(fs.existsSync(lockPath), true);
  a.release();
  assert.equal(fs.existsSync(lockPath), false);
});

test('WS966 validateAllow bat buoc ALLOW ro + granted nhat quan', () => {
  const ctx = { requestId: 'r', taskId: 't', traceId: 'tr' };
  const base = { decision_id: 'd1', request_id: 'r', task_id: 't', trace_id: 'tr', expires_at: new Date(Date.now() + 60000).toISOString() };
  assert.equal(validateAllow({ ...base, granted: true }, ctx).ok, false); // thieu decision
  assert.equal(validateAllow({ ...base, decision: 'ALLOW' }, ctx).ok, false); // thieu granted
  assert.equal(validateAllow({ ...base, decision: 'ALLOW', granted: false }, ctx).ok, false);
  assert.equal(validateAllow({ ...base, decision: 'DENY', granted: true }, ctx).ok, false);
  assert.equal(validateAllow({ ...base, decision: 'ALLOW', granted: true, expires_at: new Date(Date.now() - 1000).toISOString() }, ctx).ok, false);
  assert.equal(validateAllow({ ...base, decision: 'ALLOW', granted: true }, ctx).ok, true);
});

import { gateShellExecutor } from '../cai-mode.mjs';
import { makeStagedShellExecutor } from '../batch-engine.mjs';

test('WS966 executor allowlist: noi lenh/pipe/substitution/prefix gan bi chan, lenh hop le chay khong shell', async () => {
  const dir = tmp();
  const ex = gateShellExecutor(makeStagedShellExecutor({ cwd: dir }), { allowedCommandPrefixes: ['mkdir', 'printf', 'cat'] });
  const bad = [
    'mkdir x; touch PWNED',
    'mkdir x && touch y',
    'mkdirx z',
    'mkdir $(touch PWNED)',
    'mkdir `touch PWNED`',
    'mkdir a | tee b',
    'mkdir a > ../PWNED',
    'cat /etc/passwd',
    'cat ../secret.txt',
  ];
  for (const command of bad) {
    const r = await ex({ task_id: 'TB', command, file_ownership: [] }, { lease: { fencingToken: 1 } });
    assert.equal(r.ok, false, command);
  }
  assert.equal(fs.existsSync(path.join(dir, 'PWNED')), false);
  const ok = await ex(
    { task_id: 'TG', command: 'mkdir -p out && printf "a\\n" > out/a.txt && cat out/a.txt', file_ownership: ['out/a.txt'] },
    { lease: { fencingToken: 2 } });
  assert.equal(ok.ok, true);
});

import { isPrivateIp, organizePlan } from '../product-real-work.mjs';
import { saveUserPaidConfig, setUserPaidKey, routeUserPaidChat } from '../product-user-paid-api.mjs';

test('WS966 isPrivateIp TEST-NET khong ReferenceError, toan dai noi bo bi chan', () => {
  for (const ip of ['198.51.100.7', '203.0.113.9', '192.0.2.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '127.0.0.1', '169.254.1.1', '100.64.0.1', '198.18.0.1', '224.0.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  assert.equal(isPrivateIp('93.184.216.34'), false);
});

test('WS966 goc sap xep la symlink toi /etc bi tu choi', () => {
  const dir = tmp();
  const link = path.join(dir, 'link-etc');
  fs.symlinkSync('/etc', link);
  const r = organizePlan(link);
  assert.equal(r.ok, false);
  const link2 = path.join(dir, 'link-dir');
  fs.mkdirSync(path.join(dir, 'real'));
  fs.symlinkSync(path.join(dir, 'real'), link2);
  assert.equal(organizePlan(link2).ok, false);
});

test('WS966 paid redirect bi chan va race tran khong vuot', async () => {
  const dir = tmp(); const keyDir = tmp();
  setUserPaidKey({ keyDir, key: 'test-' + 'key-123456' });
  const cfg = { dataDir: dir, keyDir, baseUrl: 'https://api.example.com/v1', model: 'm',
    monthlyCapUsd: 1, priceInPer1M: 1000, priceOutPer1M: 1000, enabled: true, acknowledged: true };
  assert.equal(saveUserPaidConfig(cfg).ok, true);
  const dnsLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const redirectFetch = async () => ({ ok: false, status: 302, headers: { get: () => 'https://127.0.0.1/admin' }, json: async () => ({}) });
  const rr = await routeUserPaidChat({ dataDir: dir, keyDir, owner: 'user', dnsLookup,
    messages: [{ role: 'user', content: 'hi' }], fetchFn: redirectFetch });
  assert.equal(rr.ok, false);
  assert.equal(rr.reason, 'USER_PAID_REDIRECT_BLOCKED');
  // Race: tran chi du mot luot, hai luot song song chi mot qua.
  const dir2 = tmp();
  assert.equal(saveUserPaidConfig({ ...cfg, dataDir: dir2, monthlyCapUsd: 0.03 }).ok, true);
  let calls = 0;
  const slowFetch = async () => { calls++; await sleep(80);
    return { ok: true, status: 200, headers: { get: () => null },
      json: async () => ({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }) }; };
  const args = { dataDir: dir2, keyDir, owner: 'user', dnsLookup, maxTokens: 8,
    messages: [{ role: 'user', content: 'hi' }], fetchFn: slowFetch };
  const [a, b] = await Promise.all([routeUserPaidChat(args), routeUserPaidChat(args)]);
  assert.equal([a, b].filter((x) => x.ok).length, 1);
  assert.equal(calls, 1);
});

import { createMonitorServer, renderHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';

test('WS966 monitor chua Dong y: route ghi/gui bi chan, XSS trang thai duoc escape', async () => {
  const root = tmp(); const resDir = tmp(); const desk = tmp();
  const server = createMonitorServer(root, { resilienceDir: resDir, personalityDir: tmp(), desktopHome: desk, cacheMs: 1 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (p, body) => (await fetch(base + p, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    for (const [p, body] of [
      ['/api/organize', { action: 'execute', dir: desk, confirmed: true }],
      ['/api/organize', { action: 'research', question: 'x' }],
      ['/api/free-task', { text: 'lam gi do' }],
      ['/api/research', { question: 'x' }],
      ['/api/personality', { action: 'rename', name: 'X' }],
    ]) {
      const r = await post(p, body);
      assert.equal(r.ok, false, p + JSON.stringify(body));
      assert.match(String(r.reason ?? ''), /VIEW_ONLY|NOT_GRANTED/, p);
    }
    const grant = await post('/api/resilience', { action: 'grant' });
    assert.equal(grant.ok, true);
    const preview = await post('/api/organize', { action: 'preview', dir: desk });
    assert.equal(preview.ok, true);
  } finally { server.close(); }
  const html = renderHtml();
  assert.ok(html.includes('esc(s.task)') && html.includes('esc(s.blocker'));
  assert.ok(!html.includes('"+s.task'));
});
