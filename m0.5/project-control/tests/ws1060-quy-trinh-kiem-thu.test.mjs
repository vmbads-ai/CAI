// WS1060: quy trinh kiem bo sung WS1042 + loi that may Ethan.
// 1) Duong la/traversal tra 404, khong roi xuong trang 200.
// 2) Heap monitor 64MB (32MB OOM khi mo sach 12,6 trieu ky tu that).
// 3) Mo sach lon chi tra nhan vat trong cua so, bo muc luc trung.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapAffected } from '../../../scripts/cai-real-test.mjs';
import { createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('WS1060 heap monitor 64MB moi duong mo', () => {
  for (const f of ['package.json', 'Dockerfile',
    'm0.5/project-control/product-desktop-summon.mjs',
    'm0.5/project-control/product-unified-app.mjs',
    'tools/cai-app/tauri/src-tauri/src/main.rs']) {
    assert.ok(!read(f).includes('max-old-space-size=32'), f);
    assert.ok(read(f).includes('max-old-space-size=64'), f);
  }
});

test('WS1060 mo sach lon gon phan hoi', () => {
  const src = read('tools/cai-monitor/cai-monitor.mjs');
  assert.ok(src.includes('winSpeakers'));
  assert.ok(src.includes('toc: _tocTrung'));
  assert.ok(src.includes('stoppedEarly'));
});

test('WS1060 duong la/traversal 404, trang that 200', async () => {
  const server = createMonitorServer(ROOT, {});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const raw = (p) => new Promise((resolve) => {
    const q = http.request({ host: '127.0.0.1', port, path: p }, (resp) => {
      let d = ''; resp.on('data', (c) => { d += c; });
      resp.on('end', () => resolve({ status: resp.statusCode, body: d }));
    });
    q.on('error', () => resolve({ status: 0, body: '' })); q.end();
  });
  try {
    for (const p of ['/../package.json', '/%2e%2e/package.json',
      '/..%2fpackage.json', '/trang-khong-co', '/favicon.ico']) {
      const r = await raw(p);
      assert.equal(r.status, 404, p);
      assert.ok(!r.body.includes('"name"'), p);
    }
    assert.equal((await raw('/')).status, 200);
    assert.equal((await raw('/bat-dau')).status, 200);
  } finally { server.close(); }
});


test('WS1060 tu chon chuc nang bi anh huong', () => {
  assert.ok(mapAffected(['tools/cai-monitor/cai-monitor.mjs']).includes('security'));
  assert.ok(mapAffected(['m0.5/project-control/product-story-cast.mjs']).includes('story'));
  assert.ok(mapAffected(['README.md']).includes('regression'));
});
