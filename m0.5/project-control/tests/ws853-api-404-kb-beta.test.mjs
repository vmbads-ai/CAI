// WS853: /api la 404 JSON binh dan, method sai 405, route trang giu
// nguyen, audit API chinh 200, KB anh loi that Linux + kich ban beta kin
// 15 phut. Audit WS852: /api la tra trang monitor 200, POST /api/status
// cung 200 (khong kiem method), /api/kbXYZ khop tien to KB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_ROUTES, createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { KB_ENTRIES, searchKb } from '../product-kb-access.mjs';
import { createBootServer } from '../../../tools/cai-monitor/cai-monitor-boot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws853-'));
const noVoiceTools = { root: null, espeak: null, espeakLocalRoot: null, piper: null,
  piperVoice: null, whisper: null, whisperModel: null, ffmpeg: null,
  ttsNative: false, asrNative: false };

async function withServer(fn) {
  const home = tmp();
  // Cache ben chan doan may gia lap (tuoi 0) de /api/machine tra ngay,
  // khong probe may that trong test.
  fs.mkdirSync(path.join(home, '.cache/cai'), { recursive: true });
  fs.writeFileSync(path.join(home, '.cache/cai/machine-diagnosis.json'), JSON.stringify({
    at: Date.now(),
    result: { ok: true, notice: 'May on.', findings: [], probes: {} },
  }));
  const server = createMonitorServer(ROOT, {
    historyDir: tmp(), resilienceDir: tmp(), personalityDir: tmp(),
    desktopHome: home, voiceTools: noVoiceTools,
    linuxBetaRunner: async () => ({ gate: { ok: true }, voice: {}, diagnosis: {} }),
    sampleRunner: async () => ({ ok: true, notice: 'mau xong' }),
    freeTaskRunner: async () => ({ ok: true, notice: 'viec xong' }),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((r) => server.close(r)); }
}

test('ws853: /api khong ton tai tra 404 JSON binh dan, khong tra trang', async () => {
  await withServer(async (base) => {
    for (const [method, url] of [['GET', '/api/khong-co'], ['POST', '/api/khong-co'],
      ['DELETE', '/api/xyz/abc'], ['GET', '/api'], ['GET', '/api/'],
      ['GET', '/api/kbXYZ'], ['GET', '/api/status/'], ['GET', '/api/history/abc']]) {
      const r = await fetch(base + url, { method });
      assert.equal(r.status, 404, `${method} ${url}`);
      assert.match(r.headers.get('content-type') ?? '', /application\/json/);
      const j = await r.json();
      assert.equal(j.ok, false);
      assert.equal(j.reason, 'API_NOT_FOUND');
      assert.match(j.notice, /Cần giúp đỡ/);
      assert.ok(!j.notice.includes(url), 'khong echo duong dan nguoi dung gui');
    }
  });
});

test('ws853: method sai tren route that tra 405 kem Allow', async () => {
  await withServer(async (base) => {
    const cases = [
      ['POST', '/api/status', 'GET'], ['GET', '/api/sample', 'POST'],
      ['GET', '/api/free-task', 'POST'], ['GET', '/api/history/delete', 'POST'],
      ['DELETE', '/api/drill', 'GET, POST'], ['PUT', '/api/personality', 'GET, POST'],
      ['GET', '/api/research', 'POST'], ['POST', '/api/kb', 'GET'],
      ['POST', '/api/voice-native', 'GET'], ['GET', '/api/voice-native/speak', 'POST'],
      ['POST', '/api/personality/measure', 'GET'],
    ];
    for (const [method, url, allow] of cases) {
      const r = await fetch(base + url, { method });
      assert.equal(r.status, 405, `${method} ${url}`);
      assert.equal(r.headers.get('allow'), allow, `${method} ${url} Allow`);
      const j = await r.json();
      assert.equal(j.ok, false);
      assert.equal(j.reason, 'METHOD_NOT_ALLOWED');
      assert.match(j.notice, /Cần giúp đỡ/);
    }
  });
});

test('ws853: route trang giu nguyen, /bat-dau co query van dung trang', async () => {
  await withServer(async (base) => {
    const index = await (await fetch(`${base}/`)).text();
    assert.match(index, /CAI Monitor/);
    const start = await (await fetch(`${base}/bat-dau`)).text();
    assert.match(start, /id="freePrompt"/); assert.match(start, /appNav/); assert.match(start, /Việc của tôi/); // WS997: WS984 bo dong hero cu
    const startQ = await (await fetch(`${base}/bat-dau?tu=tro-giup`)).text();
    assert.match(startQ, /id="freePrompt"/);
    const unknownPage = await fetch(`${base}/trang-khong-co`);
    assert.equal(unknownPage.status, 404); // WS1060 duong la 404
    assert.match(await unknownPage.text(), /không có trang này/);
    const apiary = await fetch(`${base}/apiary`);
    assert.equal(apiary.status, 404, '/apiary khong phai /api/');
  });
});

test('ws853: audit API chinh GET deu 200 JSON, query khong lam roi route', async () => {
  await withServer(async (base) => {
    const gets = ['/api/status', '/api/drill', '/api/launcher', '/api/extension',
      '/api/desktop-summon', '/api/voice-check', '/api/beta-audit', '/api/linux-beta',
      '/api/history', '/api/machine', '/api/resilience', '/api/organize',
      '/api/personality', '/api/personality/measure', '/api/voice-native',
      '/api/kb?q=het%20quota', '/api/launcher?x=1', '/api/history?q='];
    for (const url of gets) {
      const r = await fetch(base + url);
      assert.equal(r.status, 200, `GET ${url}`);
      assert.match(r.headers.get('content-type') ?? '', /application\/json/, url);
      await r.json();
    }
    const head = await fetch(`${base}/api/launcher`, { method: 'HEAD' });
    assert.equal(head.status, 200, 'HEAD tinh nhu GET');
  });
});

test('ws853: bang API_ROUTES khop handler that trong monitor', () => {
  const src = read('tools/cai-monitor/cai-monitor.mjs');
  const handled = new Set([...src.matchAll(/req\.url === '(\/api\/[^']+)'/g)].map((m) => m[1]));
  for (const route of Object.keys(API_ROUTES)) {
    assert.ok(handled.has(route), `API_ROUTES co ${route} nhung khong handler`);
  }
  for (const route of handled) {
    assert.ok(API_ROUTES[route], `handler ${route} chua khai API_ROUTES`);
  }
  assert.ok(Object.keys(API_ROUTES).length >= 28);
});

test('ws853: KB co anh loi that Linux 4 trang thai, alt day du, file ton tai', () => {
  const want = {
    'het-quota': 'images/09-het-quota-linux.png',
    'toi-bi-ket': 'images/10-toi-bi-ket-linux.png',
    'loi-thuong-gap': 'images/08-loi-thuong-gap-linux.png',
    'khong-tim-thay': 'images/11-khong-tim-thay-linux.png',
  };
  for (const [id, image] of Object.entries(want)) {
    const e = KB_ENTRIES.find((x) => x.id === id);
    assert.ok(e, `KB thieu muc ${id}`);
    assert.equal(e.image, image, id);
    assert.ok(e.alt.length >= 30, `${id} alt du dai`);
    const file = path.join(ROOT, 'docs/user', image);
    assert.ok(fs.existsSync(file), `thieu anh ${image}`);
    const buf = fs.readFileSync(file);
    assert.equal(buf.subarray(1, 4).toString(), 'PNG', `${image} la PNG that`);
    assert.ok(buf.length > 10000, `${image} khong rong (${buf.length} byte)`);
  }
  assert.equal(searchKb('khong tim thay muc tro giup').results[0]?.id, 'khong-tim-thay');
  assert.equal(searchKb('loi thuong gap chua lam duoc').results[0]?.id, 'loi-thuong-gap');
  // P1 WS853: cau ngoai chu de khong duoc tra muc ngau nhien.
  assert.equal(searchKb('nau com ngon').reason, 'NO_MATCH');
  assert.equal(searchKb('thoi tiet ngay mai').ok, false);
  assert.ok(searchKb('quota').results.every((r) => r.score >= 2));
  const doc = read('docs/user/TRO-GIUP-MOT-CUA.md');
  for (const image of Object.values(want)) {
    assert.ok(doc.includes(`](${image})`), `TRO-GIUP-KB chua gan ${image}`);
  }
});

test('ws853: kich ban beta kin 15 phut tung phut + mau phan hoi, khong tu moi', () => {
  const doc = read('docs/user/BAT-DAU.md');
  for (let m = 0; m < 15; m++) {
    assert.ok(doc.includes(`Phút ${m}–${m + 1}`), `thieu Phút ${m}–${m + 1}`);
  }
  for (const s of ['Mẫu phản hồi', 'Cần giúp đỡ', 'không tự mời', 'chưa phát hành',
    'mật khẩu', 'OTP', 'hết quota', 'Hoàn tác', 'Dừng buổi thử']) {
    assert.ok(doc.includes(s), `kich ban thieu: ${s}`);
  }
  const beta = read('docs/user/TRO-GIUP-MOT-CUA.md');
  assert.ok(beta.includes('BAT-DAU.md#kich-ban-beta-kin-15-phut'), 'BETA-NOI-BO link kich ban');
  assert.ok(beta.includes('PolyForm'), 'BETA-NOI-BO cap nhat giay phep WS851');
});

test('ws853: boot dang khoi dong, /api la xep hang roi core tra 404', async () => {
  const server = createBootServer({ root: ROOT, home: tmp(), prewarm: false,
    coreLoadDelayMs: 400 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const loading = await fetch(`${base}/`);
    assert.equal(loading.status, 200);
    assert.match(await loading.text(), /đang khởi động/);
    const unknown = await fetch(`${base}/api/khong-co`);
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).reason, 'API_NOT_FOUND');
  } finally { await new Promise((r) => server.close(r)); }
});
