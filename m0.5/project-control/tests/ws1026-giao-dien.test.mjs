// WS1026: 13 loi giao dien ra 6 man (Ethan: lam tiep WS1024 giao dien).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { resolveResumePosition, saveStoryPosition, loadStoryPositions }
  from '../product-story-cast.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');

test('WS1026 mo sach khong ghi de vi tri da luu, luu kem libraryId', () => {
  assert.doesNotMatch(monitor, /await storyParse\(\);storySavePos/);
  assert.match(monitor, /position:\{hash:S\.hash,libraryId:S\.libraryId/);
  assert.match(monitor, /x\.libraryId && x\.libraryId === it\.id/);
  assert.match(monitor, /window\.caiStoryLibLoad=storyLibLoad/);
});
test('WS1026 resume tin chi so khi cung cau truc du hash lech', () => {
  const segs = Array.from({ length: 10 }, (_, i) => ({ chapter: 1, text: 'doan ' + i }));
  const r = resolveResumePosition(segs,
    { hash: 'khac', segmentIndex: 5, totalSegments: 10, segmentText: 'khong tim thay' }, 'hash-moi');
  assert.equal(r.segmentIndex, 5);
  const dir = mkdtempSync(path.join(tmpdir(), 'ws1026-'));
  saveStoryPosition(dir, { hash: 'h1', libraryId: 'book1', title: 'A', segmentIndex: 3 });
  assert.equal(loadStoryPositions(dir).h1.libraryId, 'book1');
});
test('WS1026 panel Aa an khi tai lai, thanh noi khong che nav', () => {
  assert.match(html, /\.storySheet\[hidden\]\{display:none!important\}/);
  assert.match(html, /--cai-nav-h/);
  assert.match(html, /#storyFloat\{bottom:calc\(var\(--cai-nav-h,88px\) \+ \.6rem\)!important\}/);
  assert.match(html, /#storyChapTitle\{display:none!important\}/);
});
test('WS1026 Cong cu khong cat chu, khong trung OCR, bo nghien cuu web', () => {
  assert.match(html, /\.toolGrid small\{display:block!important;-webkit-line-clamp:unset!important/);
  assert.ok(!html.includes('Sắp xếp file thật và nghiên cứu web'));
  assert.ok(html.includes('<h2>Sắp xếp file thật</h2>'));
  assert.match(html, /toolsFold/);
});
test('WS1026 chon thu muc rong, ten than thien, khong lo duong dan', () => {
  assert.match(html, /id="organizeDir"[^>]*width:100%;max-width:26rem/);
  assert.match(html, /caiFriendlyDir/);
  assert.match(html, /Đang xem: '\+friendlyDir/);
});
test('WS1026 khong ma ky thuat lo: lich, tro giup, the sach, nut co chu', () => {
  assert.match(html, /caiSchedName/);
  assert.match(html, /kiểm tra hạn danh mục dịch vụ/);
  assert.doesNotMatch(monitor, /Đọc thêm: "\+e\.doc/);
  assert.doesNotMatch(monitor, /it\.format\+', '\+it\.chars\+' ký tự'/);
  assert.match(html, /⟳ Làm mới/);
  assert.match(html, /☰ Lưới\/Danh sách/);
  assert.match(monitor, /ms\.textContent='Thêm'/);
});
test('WS1026 phat chua co giong co nut toi cho tai giong', () => {
  assert.match(monitor, /Tới chỗ tải giọng đọc/);
  assert.match(monitor, /story-voice/);
});
test('WS1026 bo chu beta kin cu, man dai gop muc phu', () => {
  assert.ok(!html.includes('Bản beta kín chưa có nút bật mức Nâng cao'));
  assert.match(html, /Mức Nâng cao nằm trong Cài đặt/);
  assert.match(html, /ws1026Fold/);
  assert.match(html, /foldScreens/);
});
test('WS1026 o tim viec ngan, nhan che do khong trung tab', () => {
  assert.match(html, /id="workSearch"[^>]*placeholder="Ví dụ: đang làm"/);
  assert.match(html, /id="modeChat"[^>]*>Hỏi nhanh</);
  assert.match(monitor, /textContent='Giao việc'/);
  assert.doesNotMatch(html, /id="modeTask"[^>]*>Công việc</);
});
test('WS1026 toc do dau phay tren the sach', () => {
  assert.match(monitor, /spTxt=String\(sp\)\.replace\('\.',','\)/);
});
test('WS1026 moi script inline deu dung cu phap', async () => {
  const vm = await import('node:vm');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 10);
  for (const code of scripts) new vm.Script(code);
});
