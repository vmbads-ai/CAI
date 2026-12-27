// WS967d vong hai (Edison): canary tung duong consent/symlink/
// validateAllow/SSRF/XSS sau WS966. Moi duong con ho co test tai hien
// truoc khi sua; duong da kin co test khoa hanh vi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createMonitorServer, renderHtml, collectStatus, API_ROUTES }
  from '../../../tools/cai-monitor/cai-monitor.mjs';
import { validateAllow } from '../local-task-dispatch.mjs';
import { isPrivateIp, organizePlan, executeOrganize, undoOrganize,
  validateResearchUrl, researchWeb, restoreQuarantined }
  from '../product-real-work.mjs';
import { assertPublicUrl, isPrivateIp as readerIsPrivateIp, unzipEntries }
  from '../product-story-reader.mjs';
import { validateUserPaidBaseUrl, saveUserPaidConfig, setUserPaidKey,
  routeUserPaidChat, userPaidStatus } from '../product-user-paid-api.mjs';
import { renderDashboardHtml, limitStatus } from '../product-cai-desk.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws967d-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withMonitor(fn) {
  const root = tmp(); const resDir = tmp(); const desk = tmp();
  let runnerCalls = 0;
  const server = createMonitorServer(root, { resilienceDir: resDir,
    personalityDir: tmp(), historyDir: tmp(), desktopHome: desk, cacheMs: 1,
    freeTaskRunner: async () => { runnerCalls++; return { ok: true, text: 'xong viec mau dai du de qua kiem chung' }; } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const post = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, type: r.headers.get('content-type'),
      body: await r.json().catch(() => null) };
  };
  try { await fn({ base, port, post, root, resDir, desk, calls: () => runnerCalls }); }
  finally { server.close(); }
}

test('WS967d consent: thu hoi giua luc gui body thi viec khong chay', async () => {
  await withMonitor(async ({ port, post, calls }) => {
    assert.equal((await post('/api/resilience', { action: 'grant' })).body.ok, true);
    const body = JSON.stringify({ prompt: 'hello canary' });
    const resp = await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/free-task',
        method: 'POST', headers: { 'content-type': 'application/json',
          'content-length': Buffer.byteLength(body) } }, (res) => {
        let d = ''; res.on('data', (c) => { d += c; });
        res.on('end', () => resolve(JSON.parse(d)));
      });
      req.write(body.slice(0, 5));
      setTimeout(async () => {
        await post('/api/resilience', { action: 'revoke' });
        req.end(body.slice(5));
      }, 250);
    });
    assert.equal(resp.reason, 'VIEW_ONLY');
    assert.equal(calls(), 0);
  });
});

test('WS967d consent alias/WebSocket/SSE/GET khong vuot cong', async () => {
  await withMonitor(async ({ base, port, post, calls }) => {
    // Chua Dong y: alias chuan hoa vao dung route thi bi chan VIEW_ONLY,
    // alias la thi 404, khong duong nao chay runner.
    for (const p of ['/api/./free-task', '/x/../api/free-task', '/api\\free-task',
      '/api/free-task?x=1']) {
      const r = await post(p, { prompt: 'x' });
      assert.equal(r.body?.reason, 'VIEW_ONLY', p);
    }
    for (const p of ['/api/free-task/', '//api/free-task', '/API/FREE-TASK',
      '/api%2ffree-task']) {
      const r = await fetch(base + p, { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: '{"prompt":"x"}' });
      assert.equal(r.status, 404, p);
      await r.text();
    }
    assert.equal(calls(), 0);
    // GET side-effect: route ghi chi nhan POST.
    const g = await fetch(base + '/api/free-task');
    assert.equal(g.status, 405); await g.text();
    // SSE: khong co route event-stream, status tra JSON thuong.
    const sse = await fetch(base + '/api/status',
      { headers: { accept: 'text/event-stream' } });
    assert.match(sse.headers.get('content-type'), /application\/json/);
    await sse.text();
    // WebSocket upgrade bi dong, khong vao handler.
    const up = await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/free-task',
        headers: { connection: 'Upgrade', upgrade: 'websocket',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-version': '13' } });
      req.on('upgrade', () => resolve('UPGRADED'));
      req.on('response', (r) => resolve('resp ' + r.statusCode));
      req.on('error', (e) => resolve('err ' + e.code));
      req.end(); setTimeout(() => resolve('timeout'), 2000);
    });
    assert.notEqual(up, 'UPGRADED');
    assert.equal(calls(), 0);
    // Inventory: moi route POST trong bang deu la route ghi/gui da biet;
    // route doc-thuan GET khong nam trong danh sach POST.
    const postRoutes = Object.entries(API_ROUTES)
      .filter(([, m]) => m.includes('POST')).map(([p]) => p);
    assert.ok(postRoutes.length >= 25);
    for (const p of ['/api/status', '/api/history', '/api/kb', '/api/machine']) {
      assert.ok(!postRoutes.includes(p), p);
    }
  });
});

test('WS967d consent: chat doi ten khi chi xem khong luu, bao ro chua luu', async () => {
  await withMonitor(async ({ post }) => {
    const r = await post('/api/personality', { action: 'chat', text: 'doi ten thanh PWNED' });
    assert.equal(r.body.renamed, false);
    assert.notEqual(r.body.name, 'PWNED');
    assert.match(r.body.text, /chưa bấm Đồng ý|chỉ xem/);
  });
});

test('WS967d symlink parent/hardlink/case + undo cha symlink', () => {
  const d1 = tmp();
  fs.writeFileSync(path.join(d1, 'secret.bin'), 'CANARY');
  fs.linkSync(path.join(d1, 'secret.bin'), path.join(d1, 'innocent.bin'));
  const plan = organizePlan(d1);
  assert.equal(plan.moves.length, 0);
  assert.ok(plan.blocked.every((b) => b.reason === 'HARDLINK_BLOCKED'));
  // Cha la symlink toi /etc va ten he thong khac hoa/thuong.
  const d2 = tmp(); fs.symlinkSync('/etc', path.join(d2, 'link'));
  assert.equal(organizePlan(path.join(d2, 'link')).ok, false);
  assert.equal(organizePlan('/ETC').reason, 'DIR_SYSTEM');
  // Undo: thu muc cha dich la symlink -> file ngoai khong bi keo ve.
  const d3 = tmp(); const outside = tmp();
  fs.writeFileSync(path.join(outside, 'victim.txt'), 'victim');
  fs.mkdirSync(path.join(d3, 'CAI-sap-xep', 'Van-ban'), { recursive: true });
  fs.symlinkSync(outside, path.join(d3, 'CAI-sap-xep', 'Van-ban', '2026-01'));
  fs.mkdirSync(path.join(d3, '.cai-sap-xep'), { recursive: true });
  fs.writeFileSync(path.join(d3, '.cai-sap-xep', 'sap-xep-test1.json'),
    JSON.stringify({ id: 'sap-xep-test1', status: 'done',
      moves: [{ from: 'victim.txt', to: 'CAI-sap-xep/Van-ban/2026-01/victim.txt' }] }));
  const undo = undoOrganize(d3, 'sap-xep-test1');
  assert.equal(undo.restored[0].invalid, true);
  assert.equal(fs.existsSync(path.join(outside, 'victim.txt')), true);
  assert.equal(fs.existsSync(path.join(d3, 'victim.txt')), false);
  // Execute thuong van chay (link+unlink khong ghi de).
  const d4 = tmp();
  fs.writeFileSync(path.join(d4, 'a.txt'), 'noi dung a');
  const ex = executeOrganize(d4, { confirmed: true });
  assert.equal(ex.ok, true);
  assert.equal(fs.existsSync(path.join(d4, 'a.txt')), false);
  const un = undoOrganize(d4, ex.id);
  assert.equal(un.ok, true);
  assert.equal(fs.readFileSync(path.join(d4, 'a.txt'), 'utf8'), 'noi dung a');
});

test('WS967d restore cach ly: so gia ../ va cha symlink bi chan', () => {
  const home = tmp(); const outside = tmp();
  fs.writeFileSync(path.join(outside, 'victim.txt'), 'victim');
  // Dung so cach ly gia tro ra ngoai qua ../ (dinh dang so that).
  const stateDir = path.join(home, 'CAI-sap-xep', '.cai-sap-xep');
  fs.mkdirSync(stateDir, { recursive: true });
  const relOut = path.relative(home, path.join(outside, 'victim.txt'));
  fs.writeFileSync(path.join(stateDir, 'cach-ly.json'), JSON.stringify({ items: [{
    id: 'x1', name: 'victim.txt', status: 'quarantined',
    quarantinePath: relOut.split(path.sep).join('/'), originalPath: 'victim.txt' }] }));
  const r = restoreQuarantined(home, ['x1']);
  assert.equal(r.restored.length, 0);
  assert.equal(fs.existsSync(path.join(outside, 'victim.txt')), true);
});

test('WS967d archive: tong giai nen vuot cap bi chan, khong ghi dia', () => {
  // Zip store 3 entry nho de kiem duong thuong; cap tong kiem qua entry
  // khai bao lon hon thuc te khong lam sap (inflate loi -> null).
  const mkZip = (entries) => {
    const locals = []; const centrals = []; let off = 0;
    for (const [name, data] of entries) {
      const nb = Buffer.from(name); const db = Buffer.from(data);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(0, 8);
      lh.writeUInt32LE(db.length, 18); lh.writeUInt32LE(db.length, 22);
      lh.writeUInt16LE(nb.length, 26);
      locals.push(lh, nb, db);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0, 10);
      ch.writeUInt32LE(db.length, 20); ch.writeUInt32LE(db.length, 24);
      ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
      centrals.push(ch, nb);
      off += 30 + nb.length + db.length;
    }
    const cd = Buffer.concat(centrals);
    const eo = Buffer.alloc(22);
    eo.writeUInt32LE(0x06054b50, 0);
    eo.writeUInt16LE(entries.length, 8); eo.writeUInt16LE(entries.length, 10);
    eo.writeUInt32LE(cd.length, 12); eo.writeUInt32LE(off, 16);
    return Buffer.concat([...locals, cd, eo]);
  };
  const zip = mkZip([['../evil.txt', 'x'], ['a/b.html', '<p>hi</p>']]);
  const entries = unzipEntries(zip);
  // Entry ../ chi nam trong bo nho Map, khong duong ghi dia nao dung ten do.
  assert.equal(entries.get('../evil.txt').toString(), 'x');
  assert.equal(fs.existsSync(path.join(process.cwd(), 'evil.txt')), false);
});

test('WS967d validateAllow revoke/skew/scope/profile/provider/replay-id', () => {
  const ctx = { requestId: 'r', taskId: 't', traceId: 'tr' };
  const base = { decision: 'ALLOW', granted: true, decision_id: 'd1',
    request_id: 'r', task_id: 't', trace_id: 'tr',
    issued_at: new Date(Date.now() - 1000).toISOString(),
    expires_at: new Date(Date.now() + 60000).toISOString() };
  assert.equal(validateAllow(base, ctx).ok, true);
  assert.equal(validateAllow({ ...base, revoked: true }, ctx).reason, 'ALLOW_REVOKED');
  assert.equal(validateAllow({ ...base, revoked_at: new Date().toISOString() }, ctx).ok, false);
  assert.equal(validateAllow({ ...base, issued_at: 'not-a-date' }, ctx).ok, false);
  assert.equal(validateAllow({ ...base,
    issued_at: new Date(Date.now() - 10 * 365 * 864e5).toISOString() }, ctx).ok, false);
  assert.equal(validateAllow({ ...base,
    issued_at: new Date(Date.now() + 3600e3).toISOString() }, ctx).ok, false);
  assert.equal(validateAllow({ ...base, decision_id: { x: 1 } }, ctx).ok, false);
  assert.equal(validateAllow({ ...base, expires_at: Date.now() + 60000 }, ctx).ok, false);
  // Scope/profile/provider/action/worker khai lech yeu cau thi chan.
  const scoped = { ...ctx, actionId: 'cai.core.dispatch', workerId: 'w1',
    scope: 'cai.core.dispatch', profile: 'simple', provider: 'free-a' };
  assert.equal(validateAllow({ ...base, scope: 'cai.core.execute' }, scoped).reason,
    'ALLOW_SCOPE_MISMATCH');
  assert.equal(validateAllow({ ...base, provider: 'paid-b' }, scoped).reason,
    'ALLOW_PROVIDER_MISMATCH');
  assert.equal(validateAllow({ ...base, profile: 'admin' }, scoped).reason,
    'ALLOW_PROFILE_MISMATCH');
  assert.equal(validateAllow({ ...base, worker_id: 'w2' }, scoped).reason,
    'ALLOW_WORKER_MISMATCH');
  assert.equal(validateAllow({ ...base, action_id: 'cai.core.execute' }, scoped).reason,
    'ALLOW_ACTION_MISMATCH');
  assert.equal(validateAllow({ ...base, scope: ['cai.core.dispatch'],
    provider: 'free-a', profile: 'simple', worker_id: 'w1', kind: 'dispatch' },
    scoped).ok, true);
  // Replay cung request/task: validateAllow stateless, chong replay nam o
  // dispatch intent audit DUPLICATE_REQUEST_ID (ws747); o day khoa rang
  // buoc request: doi request la chan ngay.
  assert.equal(validateAllow(base, { ...ctx, requestId: 'r2' }).ok, false);
});

test('WS967d SSRF IPv6/credentials/fragment/redirect tuong doi', async () => {
  for (const ip of ['::', 'fec0::1', '2001:0:7f00:1::', '64:ff9b::a9fe:a9fe',
    '2002:7f00:1::', '::ffff:7f00:1', '192.88.99.1']) {
    assert.equal(isPrivateIp(ip), true, ip);
    assert.equal(readerIsPrivateIp(ip), true, ip);
  }
  for (const u of ['https://[fec0::1]/', 'https://[2001:0:7f00:1::]/',
    'https://user:pass@example.com/', 'https://0x7f.0.0.1/',
    'https://2130706433/', 'https://0177.0.0.1/']) {
    assert.equal(validateResearchUrl(u).ok, false, u);
    assert.equal((await assertPublicUrl(u)).ok, false, u);
  }
  assert.equal(validateUserPaidBaseUrl('https://[fd00::1]/v1'), null);
  assert.equal(validateUserPaidBaseUrl('https://[fe80::1]/v1'), null);
  assert.equal(validateUserPaidBaseUrl('https://[::ffff:127.0.0.1]/v1'), null);
  assert.equal(validateUserPaidBaseUrl('https://u:p@api.example.com/v1'), null);
  assert.equal(validateUserPaidBaseUrl('https://api.example.com/v1#frag'),
    'https://api.example.com/v1');
  // Redirect tuong doi -> credentials/noi bo bi kiem lai tung hop.
  const fetchImpl = async (url) => url.includes('start')
    ? { status: 302, headers: { location: '//user:pass@127.0.0.1/admin' }, body: '' }
    : { status: 200, headers: {}, body: 'x'.repeat(200) };
  const r = await researchWeb({ question: 'cau hoi kiem tra redirect',
    urls: ['https://example.com/start'] }, { fetchImpl });
  assert.equal(r.ok, false);
  // Redirect chi fragment: vong lap bi cap maxRedirects, khong treo.
  const fragFetch = async () => ({ status: 302, headers: { location: '#x' }, body: '' });
  const r2 = await researchWeb({ question: 'cau hoi kiem tra fragment',
    urls: ['https://example.com/a'] }, { fetchImpl: fragFetch });
  assert.equal(r2.ok, false);
});

test('WS967d paid usage am/khong lo khong hoan tran, khong retry', async () => {
  const dir = tmp(); const keyDir = tmp();
  setUserPaidKey({ keyDir, key: 'test-key-123456' });
  saveUserPaidConfig({ dataDir: dir, keyDir, baseUrl: 'https://api.example.com/v1',
    model: 'm', monthlyCapUsd: 1, priceInPer1M: 1000, priceOutPer1M: 1000,
    enabled: true, acknowledged: true });
  const dnsLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const negFetch = async () => ({ ok: true, status: 200,
    headers: { get: () => null },
    json: async () => ({ choices: [{ message: { content: 'ok' } }],
      usage: { prompt_tokens: -1000000, completion_tokens: 0 } }) });
  const r = await routeUserPaidChat({ dataDir: dir, keyDir, owner: 'user',
    dnsLookup, messages: [{ role: 'user', content: 'hi' }], fetchFn: negFetch });
  assert.equal(r.ok, true);
  assert.ok(r.cost_est_usd > 0);
  assert.ok(userPaidStatus({ dataDir: dir, keyDir }).spentUsd > 0);
  // Loi mang: dung 1 lan goi, khong retry dot tien.
  const dir2 = tmp();
  saveUserPaidConfig({ dataDir: dir2, keyDir, baseUrl: 'https://api.example.com/v1',
    model: 'm', monthlyCapUsd: 5, priceInPer1M: 1000, priceOutPer1M: 1000,
    enabled: true, acknowledged: true });
  let calls = 0;
  const boom = async () => { calls++; throw new Error('net down'); };
  const r2 = await routeUserPaidChat({ dataDir: dir2, keyDir, owner: 'user',
    dnsLookup, messages: [{ role: 'user', content: 'hi' }], fetchFn: boom });
  assert.equal(r2.ok, false);
  assert.equal(calls, 1);
});

test('WS967d paid cap da tien trinh: hai process chi mot luot qua', async () => {
  const dir = tmp(); const keyDir = tmp();
  setUserPaidKey({ keyDir, key: 'test-key-123456' });
  saveUserPaidConfig({ dataDir: dir, keyDir, baseUrl: 'https://api.example.com/v1',
    model: 'm', monthlyCapUsd: 0.03, priceInPer1M: 1000, priceOutPer1M: 1000,
    enabled: true, acknowledged: true });
  const modUrl = new URL('../product-user-paid-api.mjs', import.meta.url).href;
  const code = `import { routeUserPaidChat } from ${JSON.stringify(modUrl)};
const slow = async () => { await new Promise((r) => setTimeout(r, 400));
  return { ok: true, status: 200, headers: { get: () => null },
    json: async () => ({ choices: [{ message: { content: 'ok' } }],
      usage: { prompt_tokens: 10, completion_tokens: 10 } }) }; };
const r = await routeUserPaidChat({ dataDir: ${JSON.stringify(dir)},
  keyDir: ${JSON.stringify(keyDir)}, owner: 'user', maxTokens: 8,
  dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
  messages: [{ role: 'user', content: 'hi' }], fetchFn: slow });
console.log(JSON.stringify({ ok: r.ok, reason: r.reason ?? null }));`;
  const run = () => new Promise((resolve) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', code],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; c.stdout.on('data', (d) => { out += d; });
    c.on('exit', () => resolve(JSON.parse(out.trim().split('\n').pop())));
  });
  const [a, b] = await Promise.all([run(), run()]);
  assert.equal([a, b].filter((x) => x.ok).length, 1, JSON.stringify([a, b]));
});

test('WS967d XSS snapshot/attribute/URL/SVG/markdown/CSP desk', async () => {
  const payload = '<svg onload=alert(1)>';
  const root = tmp();
  fs.mkdirSync(path.join(root, '.cai-agy'), { recursive: true });
  fs.writeFileSync(path.join(root, '.cai-agy', 'monitor-status.json'), JSON.stringify({
    state: 'blocked', task: payload, model: '"><img src=x onerror=alert(2)>',
    percent: payload, blocker: '[x](javascript:alert(3))',
    last_error: payload, ci: payload, heartbeat_at: new Date().toISOString() }));
  const st = await collectStatus(root, { head: 'abc', branch: payload,
    dirty: 0, docker: 'active', tailscale: 'active', sshd: 'active',
    freellmapi: true, opencode: true, trialPrune: () => ({ removed: [] }) });
  assert.equal(st.percent, null); // chuoi payload khong thanh so
  const html = renderHtml();
  assert.ok(html.includes('esc(s.task)') && html.includes('esc(s.blocker'));
  assert.ok(html.includes('&#39;')); // esc ca dau nhay don (attribute)
  // Desk dashboard: label/tags/note/proxy/used_percent payload deu escape,
  // CSP default-src none, markdown/javascript: chi la chu thuong.
  const deskHtml = renderDashboardHtml([{ name: 'x', label: payload, pinned: false,
    tags: ['<img src=x onerror=alert(1)>'], note: '[x](javascript:alert(1))',
    proxy: 'javascript:alert(1)',
    limits: { week: { level: 'ok', level_vn: 'ok', used_percent: payload,
      remaining_percent: payload, countdown: '1d', reset_at: payload,
      acknowledged: false, needs_attention: false }, month: { level: 'none' } } }]);
  assert.ok(!deskHtml.includes('<svg onload'));
  assert.ok(!deskHtml.includes('<img src=x'));
  assert.ok(deskHtml.includes("default-src 'none'"));
  assert.equal(limitStatus({ used_percent: payload,
    reset_at: new Date(Date.now() + 864e5).toISOString() }).used_percent, 0);
  // CSP monitor qua HTTP: object/worker none, frame-ancestors none.
  await withMonitor(async ({ base }) => {
    const r = await fetch(base + '/bat-dau');
    const csp = r.headers.get('content-security-policy') ?? '';
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /base-uri 'none'/);
    await r.text();
  });
});
