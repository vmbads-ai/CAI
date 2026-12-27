// WS847: toi uu token/tai nguyen theo so lieu dung that (khong benchmark rieng).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createMonitorServer, staticPage } from '../../../tools/cai-monitor/cai-monitor.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');

async function withServer(opts, fn) {
  const srv = createMonitorServer(ROOT, opts);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try { return await fn('http://127.0.0.1:' + srv.address().port); }
  finally { srv.close(); }
}

test('WS847 /api/linux-beta cache 120s: 2 lan goi 1 lan probe, ghi tuoi, giu shape', async () => {
  let calls = 0;
  const runner = async () => { calls += 1; return { gate: { ok: true }, voice: {}, diagnosis: {} }; };
  await withServer({ linuxBetaRunner: runner }, async (base) => {
    const a = await (await fetch(base + '/api/linux-beta')).json();
    const b = await (await fetch(base + '/api/linux-beta')).json();
    assert.equal(calls, 1, 'probe dat chi chay 1 lan trong TTL');
    assert.equal(a.gate.ok, true); assert.equal(b.cached, true);
    assert.ok(Number.isFinite(b.age_ms) && b.age_ms >= 0, 'ghi tuoi cache trung thuc');
  });
});

test('WS847 /bat-dau gzip nho hon ro + ETag 304, noi dung khong doi', async () => {
  await withServer({}, async (base) => {
    const plain = await fetch(base + '/bat-dau');
    const html = await plain.text();
    const etag = plain.headers.get('etag');
    assert.ok(etag && html.length > 20000, 'trang bat-dau day du');
    const gz = await fetch(base + '/bat-dau', { headers: { 'accept-encoding': 'gzip' } });
    // fetch tu giai nen; do kich thuoc that qua staticPage cache
    assert.equal(await gz.text(), html, 'gzip giai nen dung noi dung goc');
    const page = staticPage('bat-dau', () => html);
    assert.ok(page.gz.length < page.body.length * 0.4, 'gzip giam >60% payload');
    assert.equal(zlib.gunzipSync(page.gz).toString(), html);
    const cond = await fetch(base + '/bat-dau', { headers: { 'if-none-match': etag } });
    assert.equal(cond.status, 304, 'ETag khop thi 304 khong tai lai');
  });
});

test('WS847 packet delta gon <4KB thay doc Master/KB/evidence ~245KB', () => {
  const out = execFileSync('node', ['scripts/cai-delta-packet.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert.ok(Buffer.byteLength(out) < 4096, 'packet gon token');
  const p = JSON.parse(out);
  assert.ok(p.head && p.census >= 900 /* WS959: cay da don 2363->958 file */ && p.master_latest.includes('WS'), 'packet co head/census/dong moi nhat');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts['cai:packet'].includes('cai-delta-packet'), 'co lenh npm cai:packet');
});

test.skip('WS847 evidence bang truoc/sau + REUSE/EXTEND/DEFER + rollback, khong cat lich su [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const e = fs.readFileSync(path.join(ROOT, 'docs/WS847-EVIDENCE.md'), 'utf8');
  for (const s of ['linux-beta', 'gzip', 'packet', 'REUSE', 'EXTEND', 'DEFER', 'rollback', '39G', 'không xóa'])
    assert.ok(e.toLowerCase().includes(s.toLowerCase()), 'evidence thieu ' + s);
});
