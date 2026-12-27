// WS854: dien tap dai ngay do ben restart/quota/mang/dia (hoi quy tat dinh,
// khong model/mang that: runner tiem + fetch tiem + freeBytes tiem).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { appendHistory, readHistory } from '../product-free-task.mjs';
import { executeOrganize, undoOrganize, researchWeb, freeDiskBytes } from '../product-real-work.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const GOOD = 'Tóm tắt: Sao lưu đều đặn giữ dữ liệu an toàn.\nSao lưu vào ổ ngoài mỗi tuần và kiểm tra bản sao mở được.\nKiểm chứng: Đã đối chiếu ba ý chính với yêu cầu.';

async function server(t, opts) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws854-'));
  const srv = createMonitorServer(ROOT, { historyDir: path.join(tmp, 'hist'), resilienceDir: path.join(tmp, 'res'),
    personalityDir: path.join(tmp, 'pers'), ...opts });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close(); await fsp.rm(tmp, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + srv.address().port;
  await fetch(base + '/api/resilience', { method: 'POST', body: JSON.stringify({ action: 'grant' }) });
  const post = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    return { status: r.status, j: await r.json() };
  };
  return { tmp, base, post };
}

test('WS854 runner nem ENOSPC: khong treo/sap monitor, bao dia day, luu lich su', async (t) => {
  let mode = 'throw';
  const runner = async () => {
    if (mode === 'throw') throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    return { ok: true, text: GOOD };
  };
  const { base, post } = await server(t, { freeTaskRunner: runner, sampleRunner: runner });
  const f = await post('/api/free-task', { prompt: 'Tom tat sao luu du lieu' });
  assert.equal(f.status, 200); assert.equal(f.j.status, 'failed');
  assert.match(f.j.notice, /đầy/); assert.equal(f.j.historySaved, true);
  assert.equal(f.j.paidFallback, false);
  const s = await post('/api/sample', {});
  assert.equal(s.status, 200); assert.equal(s.j.status, 'failed'); assert.match(s.j.notice, /đầy/);
  const st = await fetch(base + '/api/status'); assert.equal(st.status, 200, 'monitor van song');
  mode = 'ok'; // busy flag da reset, viec sau chay duoc
  const f2 = await post('/api/free-task', { prompt: 'Tom tat sao luu du lieu lan hai' });
  assert.equal(f2.j.status, 'done_verified');
});

test('WS854 body qua lon tra 413 binh dan, khong cat socket', async (t) => {
  const { post } = await server(t, { freeTaskRunner: async () => ({ ok: true, text: GOOD }) });
  const r = await post('/api/free-task', { prompt: 'x'.repeat(100000) });
  assert.equal(r.status, 413); assert.equal(r.j.reason, 'BODY_TOO_LARGE');
  assert.match(r.j.notice, /rút gọn/);
});

test('WS854 quota gia lap 2 vong roi hoi, bam hai lan khong trung viec', async (t) => {
  let mode = 'quota';
  const runner = async () => {
    if (mode === 'quota') return { ok: false, error: '429 rate limit quota exceeded' };
    if (mode === 'slow') { await new Promise((r) => setTimeout(r, 600)); return { ok: true, text: GOOD }; }
    return { ok: true, text: GOOD };
  };
  const { base, post } = await server(t, { freeTaskRunner: runner });
  for (let i = 0; i < 2; i++) {
    const q = await post('/api/free-task', { prompt: 'Tom tat sao luu lan ' + i });
    assert.equal(q.j.status, 'quota-paused'); assert.equal(q.j.paidFallback, false);
    assert.equal(q.j.historySaved, true);
  }
  mode = 'ok';
  assert.equal((await post('/api/free-task', { prompt: 'Tom tat sao luu sau hoi quota' })).j.status, 'done_verified');
  mode = 'slow';
  const [a, b] = await Promise.all([
    post('/api/free-task', { prompt: 'Tom tat sao luu bam hai lan' }),
    post('/api/free-task', { prompt: 'Tom tat sao luu bam hai lan' })]);
  assert.deepEqual([a.j.status, b.j.status].sort(), ['busy', 'done_verified']);
  const hist = await (await fetch(base + '/api/history?q=' + encodeURIComponent('bam hai lan'))).json();
  assert.equal(hist.entries.length, 1, 'khong trung viec trong lich su');
});

test('WS854 kill tien trinh con: failed an toan, khong treo', async (t) => {
  const runner = async () => {
    const c = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)']);
    await new Promise((r) => setTimeout(r, 100)); c.kill('SIGKILL');
    await new Promise((r) => c.on('exit', r));
    return { ok: false, error: 'exit null signal SIGKILL' };
  };
  const { post } = await server(t, { freeTaskRunner: runner });
  const r = await post('/api/free-task', { prompt: 'Tom tat sao luu khi con bi giet' });
  assert.equal(r.status, 200); assert.equal(r.j.status, 'failed'); assert.equal(r.j.historySaved, true);
});

test('WS854 lich su hong duoc cach ly, khong ghi de mat viec cu', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws854-hist-'));
  try {
    fs.writeFileSync(path.join(dir, 'lich-su-viec.json'), '{"entries":[{"id":"old1","prompt":"viec cu"');
    const ap = appendHistory(dir, { id: 'new1', prompt: 'viec moi', status: 'done_verified', createdAt: new Date().toISOString() });
    assert.equal(ap.ok, true); assert.ok(ap.quarantined, 'co file cach ly');
    assert.match(fs.readFileSync(ap.quarantined, 'utf8'), /old1/, 'ban hong con nguyen de cuu');
    assert.deepEqual(readHistory(dir).entries.map((e) => e.id), ['new1']);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

test('WS854 dia gan day: tu choi sach truoc khi di chuyen, checksum nguyen', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws854-org-'));
  try {
    const sums = {};
    for (const n of ['a.txt', 'b.txt', 'c.txt']) {
      const buf = Buffer.alloc(120 * 1024, n.charCodeAt(0));
      fs.writeFileSync(path.join(dir, n), buf); sums[n] = sha(buf);
    }
    const ex = executeOrganize(dir, { confirmed: true, freeBytes: 100 * 1024 });
    assert.equal(ex.ok, false); assert.equal(ex.reason, 'DISK_FULL'); assert.equal(ex.moved.length, 0);
    assert.match(ex.notice, /gần đầy/);
    for (const n of Object.keys(sums)) assert.equal(sha(fs.readFileSync(path.join(dir, n))), sums[n], n + ' nguyen cho');
    assert.ok(!fs.existsSync(path.join(dir, 'CAI-sap-xep')), 'khong tao thu muc dich');
    // Du cho thi chay binh thuong + hoan tac checksum
    const ok = executeOrganize(dir, { confirmed: true, freeBytes: 10 * 1024 * 1024 });
    assert.equal(ok.ok, true); assert.equal(ok.moved.length, 3);
    const un = undoOrganize(dir, ok.id);
    assert.equal(un.ok, true);
    for (const n of Object.keys(sums)) assert.equal(sha(fs.readFileSync(path.join(dir, n))), sums[n]);
    assert.ok(freeDiskBytes(dir) === null || freeDiskBytes(dir) > 0);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

test('WS854 so in-progress (kill giua chung): hoan tac phan da doi, phan chua doi de nguyen', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws854-kill-'));
  try {
    const a = Buffer.from('noi dung a '.repeat(100)); const b = Buffer.from('noi dung b '.repeat(100));
    fs.writeFileSync(path.join(dir, 'b.txt'), b); // chua di chuyen
    const destRel = path.join('CAI-sap-xep', 'Tai lieu', '2026-12', 'a.txt');
    fs.mkdirSync(path.join(dir, path.dirname(destRel)), { recursive: true });
    fs.writeFileSync(path.join(dir, destRel), a); // da di chuyen truoc kill
    const stateDir = path.join(dir, '.cai-sap-xep'); fs.mkdirSync(stateDir, { recursive: true });
    const id = 'sap-xep-2026-12-25T00-00-00-000Z-kill01';
    fs.writeFileSync(path.join(stateDir, id + '.json'), JSON.stringify({ id, root: dir, status: 'in-progress',
      moves: [], planned: [
        { from: 'a.txt', to: destRel, category: 'Tai lieu', size: a.length },
        { from: 'b.txt', to: path.join('CAI-sap-xep', 'Tai lieu', '2026-12', 'b.txt'), category: 'Tai lieu', size: b.length }] }));
    const un = undoOrganize(dir, id);
    assert.equal(un.ok, true, JSON.stringify(un));
    assert.equal(sha(fs.readFileSync(path.join(dir, 'a.txt'))), sha(a), 'a ve cho cu checksum khop');
    assert.equal(sha(fs.readFileSync(path.join(dir, 'b.txt'))), sha(b), 'b nguyen');
    assert.ok(un.restored.some((r) => r.notMoved), 'b ghi notMoved khong missing');
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

test('WS854 mang chap chon: thu lai mot lan, SSRF khong retry', async () => {
  let calls = 0;
  const body = '<html><body><p>Sao luu du lieu dinh ky vao o cung ngoai giup phong mat du lieu khi may hong bat ngo.</p>'
    + '<p>Kiem tra ban sao luu mo duoc sau moi lan sao luu de chac chan du lieu con nguyen ven.</p></body></html>';
  const r = await researchWeb({ question: 'Sao luu du lieu the nao cho an toan', urls: ['https://example.com/'] },
    { fetchImpl: async () => { calls++; if (calls === 1) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      return { status: 200, headers: {}, body }; } });
  assert.equal(r.ok, true); assert.equal(calls, 2); assert.equal(r.paidFallback, false);
  let calls2 = 0;
  const r2 = await researchWeb({ question: 'Sao luu du lieu the nao cho an toan', urls: ['https://example.com/'] },
    { fetchImpl: async () => { calls2++; throw Object.assign(new Error('SSRF'), { code: 'SSRF_DNS_PRIVATE' }); } });
  assert.equal(r2.ok, false); assert.equal(calls2, 1, 'SSRF khong retry');
});

test('WS854 chuoi nhieu vong restart server: tinh cach/lich su giu, khong trung id', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws854-chain-'));
  t.after(() => fsp.rm(tmp, { recursive: true, force: true }));
  const opts = { historyDir: path.join(tmp, 'hist'), resilienceDir: path.join(tmp, 'res'), personalityDir: path.join(tmp, 'pers'),
    freeTaskRunner: async () => ({ ok: true, text: GOOD }) };
  for (let round = 1; round <= 6; round++) {
    const srv = createMonitorServer(ROOT, opts);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + srv.address().port;
    const post = async (p, body) => (await fetch(base + p, { method: 'POST', body: JSON.stringify(body) })).json();
    if (round === 1) await post('/api/resilience', { action: 'grant' });
    if (round === 1) assert.equal((await post('/api/personality', { action: 'save', personality: 'humorous', banter: 'light' })).ok, true);
    const f = await post('/api/free-task', { prompt: 'Tom tat sao luu du lieu vong ' + round });
    assert.equal(f.status, 'done_verified', 'vong ' + round);
    const kb = await (await fetch(base + '/api/kb?q=' + encodeURIComponent('het quota'))).json();
    assert.ok(JSON.stringify(kb).length > 50);
    const chat = await post('/api/personality', { action: 'chat', text: 'Hom nay met' });
    assert.equal(chat.ok, true); assert.equal(chat.tokenCost, 0);
    const p = await (await fetch(base + '/api/personality')).json();
    assert.equal(p.settings.personality, 'humorous', 'tinh cach giu qua restart vong ' + round);
    const hist = await (await fetch(base + '/api/history?q=')).json();
    assert.equal(hist.entries.length, round, 'lich su du vong ' + round);
    assert.equal(new Set(hist.entries.map((e) => e.id)).size, round, 'khong trung id');
    srv.closeAllConnections?.(); srv.close();
  }
});

test.skip('WS854 evidence: loi truoc/sau + dien tap 91/91 + rollback [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const e = fs.readFileSync(path.join(ROOT, 'docs/WS854-EVIDENCE.md'), 'utf8');
  for (const s of ['treo vô hạn', 'NOT_FOUND', 'DISK_FULL', 'cách ly', '91/91',
    'kill -9', 'quota-paused', 'checksum', 'can thiệp 0', 'rollback', '87%'])
    assert.ok(e.toLowerCase().includes(s.toLowerCase()), 'evidence thieu ' + s);
});
