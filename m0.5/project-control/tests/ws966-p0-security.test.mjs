// WS966 (P0 danh gia ngoai 2026-12-27): khoa 5 lo an toan + isPrivateIp.
// 1 chua Dong y van ghi/gui o tang server; 2 symlink tro ra ngoai;
// 3 lenh hop le noi them lenh la qua bash; 4 granted:true thieu
// ALLOW; 5 innerHTML chen du lieu chua thoat (XSS cung nguon);
// 6 isPrivateIp nem ReferenceError o dai TEST-NET.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMonitorServer, renderHtml, renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { organizePlan, executeOrganize, isPrivateIp, validateResearchUrl } from '../product-real-work.mjs';
import { guardPath } from '../product-resilience.mjs';
import { validateAllow } from '../local-task-dispatch.mjs';
import { gateShellExecutor } from '../cai-mode.mjs';
import { makeShellExecutor } from '../batch-engine.mjs';
import { validateCommandAllowlist, runCommandChain } from '../command-allowlist.mjs';
import { renderHtml as renderSnapshotHtml } from '../monitor-snapshot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws966-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

async function startMonitor(t, dir) {
  const srv = createMonitorServer(ROOT, {
    historyDir: path.join(dir, 'hist'), resilienceDir: path.join(dir, 'res'),
    personalityDir: path.join(dir, 'pers'), desktopHome: dir, prewarm: false,
    freeTaskRunner: async () => ({ ok: true, text: 'da chay' }),
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    return r.json().catch(() => ({}));
  };
  return { base, post };
}

test('WS966-1 chua Dong y: ghi/gui bi chan o server, chi xem van duoc, Dong y xong lam duoc', async (t) => {
  const dir = tmp(t);
  const userDir = path.join(dir, 'user'); fs.mkdirSync(userDir);
  fs.writeFileSync(path.join(userDir, 'a.txt'), 'hello');
  const { base, post } = await startMonitor(t, dir);
  // Chua chon gi: granted=false, viewOnly=false.
  const perm = await (await fetch(base + '/api/resilience')).json();
  assert.equal(perm.permission.granted, false);
  assert.equal(perm.permission.viewOnly, false);
  for (const [p, b] of [
    ['/api/organize', { action: 'execute', dir: userDir, confirmed: true }],
    ['/api/research', { question: 'Node.js la gi?', urls: ['https://nodejs.org/en'] }],
    ['/api/free-task', { text: 'lam giup' }],
    ['/api/history/delete', { id: 'x' }],
    ['/api/personality', { action: 'rename', name: 'Moi' }],
    ['/api/voice-native/speak', { text: 'xin chao' }],
    ['/api/lessons', { action: 'capture', text: 'y tuong' }],
    ['/api/service-catalog', { action: 'refresh' }],
    ['/api/user-paid', { action: 'save', enabled: true }],
  ]) {
    const r = await post(p, b);
    assert.equal(r.ok, false, p);
    assert.ok(['CONSENT_REQUIRED', 'VIEW_ONLY'].includes(r.reason), p + ' ' + r.reason);
    assert.match(r.notice, /Đồng ý/, p);
  }
  assert.equal(fs.existsSync(path.join(userDir, 'a.txt')), true, 'file khong bi di chuyen');
  // Chi xem van duoc: xem truoc sap xep, lich su, KB, trang thai.
  const preview = await post('/api/organize', { action: 'preview', dir: userDir });
  assert.equal(preview.ok, true);
  assert.equal((await fetch(base + '/api/history')).status, 200);
  assert.equal((await fetch(base + '/api/kb?q=node')).status, 200);
  // Dong y xong thi ghi duoc that.
  const grant = await post('/api/resilience', { action: 'grant' });
  assert.equal(grant.permission.granted, true);
  const exec = await post('/api/organize', { action: 'execute', dir: userDir, confirmed: true });
  assert.equal(exec.ok, true, JSON.stringify(exec));
  assert.equal(fs.existsSync(path.join(userDir, 'a.txt')), false);
  // Thu hoi ve chi xem: chan lai voi ly do VIEW_ONLY.
  await post('/api/resilience', { action: 'view-only' });
  const blocked = await post('/api/free-task', { text: 'lam giup' });
  assert.equal(blocked.reason, 'VIEW_ONLY');
});

test('WS966-2 symlink goc/dich long nhau tro ra ngoai bi chan', (t) => {
  const dir = tmp(t);
  const outside = path.join(dir, 'outside'); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'victim.txt'), 'ngoai');
  // Goc la loi tat vao thu muc he thong.
  const linkEtc = path.join(dir, 'link-etc'); fs.symlinkSync('/etc', linkEtc);
  assert.equal(organizePlan(linkEtc, { repoRoot: ROOT }).ok, false);
  const linkVar = path.join(dir, 'link-var'); fs.symlinkSync('/var', linkVar);
  assert.equal(organizePlan(linkVar, { repoRoot: ROOT }).ok, false);
  // Dich long nhau: CAI-sap-xep/Tai lieu la loi tat ra ngoai.
  const userDir = path.join(dir, 'user'); fs.mkdirSync(userDir);
  fs.writeFileSync(path.join(userDir, 'a.txt'), 'hello');
  fs.mkdirSync(path.join(userDir, 'CAI-sap-xep'), { recursive: true });
  fs.symlinkSync(outside, path.join(userDir, 'CAI-sap-xep', 'Tai lieu'));
  const plan = organizePlan(userDir, { repoRoot: ROOT });
  assert.equal(plan.moves.length, 0, JSON.stringify(plan));
  assert.ok(plan.blocked.some((b) => b.reason === 'SYMLINK_BLOCKED'));
  const exec = executeOrganize(userDir, { confirmed: true, repoRoot: ROOT });
  assert.equal(fs.existsSync(path.join(userDir, 'a.txt')), true);
  assert.equal(fs.existsSync(path.join(outside, 'victim.txt')), true);
  assert.equal(fs.readdirSync(outside).length, 1, 'khong ghi ra ngoai');
  void exec;
  // Dich chua ton tai nhung cha la loi tat ra ngoai: guardPath chan.
  const root = path.join(dir, 'root'); fs.mkdirSync(root);
  fs.symlinkSync(outside, path.join(root, 'link'));
  assert.equal(guardPath({ allowedRoot: root, targetPath: 'link/moi.txt' }).ok, false);
  assert.equal(guardPath({ allowedRoot: root, targetPath: 'link' }).ok, false);
  assert.equal(guardPath({ allowedRoot: root, targetPath: 'trong.txt' }).ok, true);
});

test('WS966-3 executor argv khong shell: noi lenh la bi chan, lenh hop le giu nguyen', async (t) => {
  const dir = tmp(t);
  let ran = null;
  const gated = gateShellExecutor(async (task) => { ran = task.command; return { ok: true }; },
    { allowedCommandPrefixes: ['mkdir', 'printf', 'cat', 'test', 'node'] });
  for (const evil of [
    'mkdir x; echo PWNED > pwn.txt',
    'mkdir x && rm -rf /',
    'printf ok > f; cat /etc/passwd',
    'mkdir $(echo x)',
    'mkdir x | cat',
    'mkdir-evil x',
    './mkdir x',
    'mkdir ../ngoai',
    'node -e "process.exit(0)"',
    'cat /etc/passwd',
    'printf ok > ../pwn.txt',
    'mkdir x\nrm -rf out',
  ]) {
    ran = null;
    const r = await gated({ task_id: 'T', command: evil });
    assert.equal(r.ok, false, evil);
    assert.equal(ran, null, evil);
  }
  const okGate = await gated({ task_id: 'T', command: 'mkdir -p out && printf "ok\\n" > out/a.txt' });
  assert.equal(okGate.ok, true);
  // Chay that bang argv: chuoi hop le cu van dung, noi lenh la khong chay.
  const ex = makeShellExecutor({ cwd: dir });
  const good = await ex({ task_id: 'G1', command: 'mkdir -p out && printf "hello\\n" > out/a.txt && cat out/a.txt' });
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.equal(fs.readFileSync(path.join(dir, 'out/a.txt'), 'utf8'), 'hello\n');
  const bad = await ex({ task_id: 'B1', command: 'printf x > ../pwn.txt' });
  assert.equal(bad.ok, false);
  assert.equal(fs.existsSync(path.join(path.dirname(dir), 'pwn.txt')), false);
  const flaky = 'mkdir -p out && test -f out/ready.flag && printf "flaky-ok\\n" > out/flaky.txt || (touch out/ready.flag && exit 1)';
  assert.equal((await runCommandChain(flaky, { cwd: dir })).code, 1);
  assert.equal((await runCommandChain(flaky, { cwd: dir })).code, 0);
  assert.equal(validateCommandAllowlist('mkdir -p out', []).ok, false);
  // Schema ke ca khi executor bat truc tiep: node -e khong chay.
  const direct = await ex({ task_id: 'B2', command: 'node -e "process.exit(0)"' });
  assert.equal(direct.ok, false);
});

test('WS966-4 validateAllow chi ALLOW ro rang moi qua', () => {
  const ctx = { requestId: 'r1', taskId: 't1', traceId: 'tr1' };
  const bound = { request_id: 'r1', task_id: 't1', trace_id: 'tr1', decision_id: 'd1',
    expires_at: new Date(Date.now() + 60000).toISOString() };
  assert.equal(validateAllow({ granted: true, ...bound }, ctx).ok, false, 'granted thieu ALLOW');
  assert.equal(validateAllow({ status: 'granted', granted: true, ...bound }, ctx).ok, false);
  assert.equal(validateAllow({ decision: 'DENY', granted: true, ...bound }, ctx).ok, false);
  assert.equal(validateAllow({ decision: 'ALLOW', granted: false, ...bound }, ctx).ok, false, 'mau thuan');
  assert.equal(validateAllow({ ...bound }, ctx).ok, false, 'thieu decision');
  assert.equal(validateAllow({ decision: 'ALLOW', ...bound }, ctx).ok, false, 'ALLOW thieu granted nhat quan');
  assert.equal(validateAllow({ decision: 'ALLOW', granted: true, ...bound }, ctx).ok, true);
});

test('WS966-5 chu chen ma khong chay: monitor + snapshot thoat du lieu', () => {
  const html = renderHtml();
  assert.ok(html.includes('const esc='));
  assert.ok(!html.includes('+s.task') && !html.includes('+s.model'));
  assert.ok(html.includes('esc(s.task)'));
  const start = renderStartHtml('linux');
  // WS1017: b.innerHTML='' chi xoa rong (WS1011) roi gan textContent, khong chen du lieu; cam moi gan khac rong.
  assert.ok(!/b\.innerHTML=(?!'')/.test(start));
  assert.ok(!start.includes('head.innerHTML='));
  // Moi innerHTML con lai chi xoa rong hoac option tinh.
  for (const m of start.matchAll(/innerHTML=("[^"]*"|'[^']*'|[^;]+)/g)) {
    // WS997: chuoi tinh nhay don cung an toan nhu nhay kep (aria-label="..." ben trong).
    assert.ok(/^("[^"]*"|'[^']*')$/.test(m[1]) || m[1].startsWith('allowEmpty?') || m[1] === 'icons[b.dataset.screen]', m[0].slice(0, 80));
  }
  const snap = renderSnapshotHtml({
    generatedAt: 'x', freshness: 'y', summary: {}, backlog: { counts: {}, ready: [{ id: '1', priority: 'P0', wp: 'WS', status: 'READY', task: '<img src=x onerror=alert(1)>' }], blocked: [] },
    protectedHashes: {}, agentsWorkers: { items: [] }, operationalView: [], nextTasks: [], blockers: [], warnings: ['<script>alert(1)</script>'], projectStatus: {},
  });
  assert.ok(snap.includes('const esc='));
  assert.ok(!snap.includes("'+r.task+'") && !snap.includes("'+w+'"));
});

test('WS966-6 isPrivateIp bang IP fail-closed, khong nem loi TEST-NET', () => {
  for (const ip of ['198.51.100.1', '203.0.113.9', '192.0.2.1', '10.0.0.1', '172.16.0.1',
    '192.168.1.1', '127.0.0.1', '169.254.1.1', '100.64.0.1', '198.18.0.1', '224.0.0.1',
    '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', 'khong-phai-ip']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '198.51.101.1', '203.0.114.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
  assert.equal(validateResearchUrl('https://198.51.100.1/x').ok, false);
});
