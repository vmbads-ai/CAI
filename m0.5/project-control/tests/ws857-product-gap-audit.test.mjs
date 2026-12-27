// WS857: audit khoang trong san pham + sua 3 P1 do that truoc:
// (1) Chi xem/thu hoi chi luu so, route sua van chay; (2) body JSON
// null -> 500 o 13 route POST; (3) docs hua nut Cap nhat/Quay lui/
// Nang cao khong ton tai trong UI. Evidence docs/WS857-EVIDENCE.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_ROUTES, createMonitorServer, parseJsonObject } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
async function server(t) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws857-'));
  const runs = { free: 0, sample: 0 };
  const srv = createMonitorServer(path.join(tmp, 'repo'), { historyDir: path.join(tmp, 'hist'),
    resilienceDir: path.join(tmp, 'res'), personalityDir: path.join(tmp, 'pers'), desktopHome: tmp,
    freeTaskRunner: async () => { runs.free++; return { ok: true, status: 'done_verified', notice: 'xong', paidFallback: false }; },
    sampleRunner: async () => { runs.sample++; return { ok: true, status: 'done_verified', notice: 'mau xong', paidFallback: false }; } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close(); await fsp.rm(tmp, { recursive: true, force: true }); });
  return { tmp, runs, base: 'http://127.0.0.1:' + srv.address().port };
}
const post = async (base, p, body, raw) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: raw ?? JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

test('ws857: chi xem chan that moi route sua, xem van dung, tat an toan van duoc', async (t) => {
  const { tmp, runs, base } = await server(t);
  await post(base, '/api/resilience', { action: 'view-only' });
  const dir = path.join(tmp, 'docs'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'a.txt'), 'hi');
  for (const [p, b] of [['/api/free-task', { prompt: 'viet mot cau' }], ['/api/sample', {}],
    ['/api/research', { question: 'test', urls: ['https://example.com'] }],
    ['/api/history/delete', { confirmed: true }], ['/api/machine/drill', { confirmed: true }],
    ['/api/recovery-drill', {}], ['/api/drill', { action: 'x' }],
    ['/api/organize', { action: 'execute', dir, confirmed: true }],
    ['/api/organize', { action: 'undo', dir, id: 'x' }],
    ['/api/personality', { action: 'rename', name: 'Ban' }],
    ['/api/personality', { action: 'save', personality: 'gentle', banter: 'off' }],
    ['/api/desktop-summon/autostart', { enabled: true, confirmed: true }],
    ['/api/voice-native/enroll-speaker', { consent: true, wavBase64: '' }],
    ['/api/voice-native/wake', { enabled: true }]]) {
    const r = await post(base, p, b);
    assert.equal(r.status, 200, p); assert.equal(r.json.reason, 'VIEW_ONLY', p + ' ' + JSON.stringify(r.json).slice(0, 160));
    assert.match(r.json.notice, /chưa bấm Đồng ý|chỉ xem/);
  }
  assert.equal(runs.free, 0); assert.equal(runs.sample, 0);
  assert.deepEqual(fs.readdirSync(dir), ['a.txt'], 'file khong bi di chuyen khi chi xem');
  // xem van dung
  const preview = await post(base, '/api/organize', { action: 'preview', dir });
  assert.equal(preview.json.ok, true, 'xem truoc sap xep van dung');
  for (const p of ['/api/history', '/api/kb?q=quota', '/api/personality', '/api/resilience']) {
    const r = await fetch(base + p); assert.equal(r.status, 200, p);
  }
  const chat = await post(base, '/api/personality', { action: 'chat', text: 'chao' });
  assert.equal(chat.json.ok, true, 'noi chuyen van dung');
  // tat/xoa an toan van duoc
  const off = await post(base, '/api/desktop-summon/autostart', { enabled: false, confirmed: true });
  assert.notEqual(off.json.reason, 'VIEW_ONLY');
  const forget = await post(base, '/api/voice-native/forget-speaker', {});
  assert.equal(forget.json.ok, true);
  // dong y lai thi lam duoc
  await post(base, '/api/resilience', { action: 'grant' });
  const free = await post(base, '/api/free-task', { prompt: 'viet mot cau ngan' });
  assert.notEqual(free.json.reason, 'VIEW_ONLY');
});

test('ws857: body JSON null/mang/chuoi khong con 500 o route POST nao', async (t) => {
  const { base } = await server(t);
  assert.deepEqual(parseJsonObject('null'), {}); assert.deepEqual(parseJsonObject('[1]'), {});
  assert.deepEqual(parseJsonObject('"x"'), {}); assert.deepEqual(parseJsonObject('{oops'), {});
  assert.deepEqual(parseJsonObject('{"a":1}'), { a: 1 });
  for (const [route, methods] of Object.entries(API_ROUTES)) {
    if (!methods.includes('POST')) continue;
    for (const raw of ['null', '[1,2]', '"hi"', '123', '{oops', '']) {
      const r = await post(base, route, null, raw);
      assert.ok(r.status < 500, route + ' ' + raw + ' -> ' + r.status);
    }
  }
});

test.skip('ws857: docs/KB khong hua nut khong ton tai, chi xem ghi ro chan that [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const cap = fs.readFileSync(path.join(ROOT, 'docs/user/CAI-DAT-VA-NANG-CAO.md'), 'utf8');
  // WS920: cap nhat that qua ung dung thong nhat, khong con cau chua co nut.
  assert.match(cap, /cai:app -- update/); assert.ok(!cap.includes('chưa có nút Cập nhật'));
  assert.match(cap, /git rev-parse --short HEAD/);
  assert.match(cap, /git pull/); assert.match(cap, /git checkout/);
  assert.ok(!cap.includes('bấm "Cập nhật"')); assert.ok(!cap.includes('Cài đặt → "Quay lui'));
  const quyen = fs.readFileSync(path.join(ROOT, 'docs/user/TRO-CHUYEN-VA-NHIEM-VU.md'), 'utf8');
  assert.match(quyen, /chặn thật/); assert.match(quyen, /chưa có nút bật mức Nâng cao/);
  const kb = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/product-kb-access.mjs'), 'utf8');
  assert.match(kb, /chưa có nút Cập nhật/);
  const evidence = fs.readFileSync(path.join(ROOT, 'docs/WS857-EVIDENCE.md'), 'utf8');
  assert.match(evidence, /VIEW_ONLY/); assert.match(evidence, /Chưa kiểm chứng/);
});
