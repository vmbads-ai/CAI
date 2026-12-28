// WS1036: muc luc nhay dung chuong + ten chuong, tu lap muc luc,
// truyen lon mo theo cua so chuong, bo cuc Nghe truyen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { parseStoryCast } from '../product-story-cast.mjs';
import { chapterToc, addToLibrary, saveLibraryToc, loadLibrary } from '../product-story-reader.mjs';
const html = renderStartHtml('linux');

test('WS1036 tu nhan dien Chuong/Chapter/Phan/Hoi/Quyen kem ten', () => {
  const text = [
    'Chương 1: Buổi sáng', 'Lan mở cửa sổ.',
    'Chapter 2 - The Road', 'Minh đi xa.',
    'Phần ba: Gặp lại', 'Hai người gặp nhau.',
    'Hồi IV: Biến cố', 'Trời đổ mưa.',
    'Quyển 2: Mùa mới', 'Nắng lên rồi.',
  ].join('\n');
  const toc = chapterToc(parseStoryCast(text).segments);
  assert.equal(toc.length, 5);
  assert.match(toc[0].label, /Buổi sáng/);
  assert.match(toc[1].label, /The Road/);
  assert.equal(toc[2].chapter, 3);
  assert.match(toc[3].label, /Biến cố/);
  assert.match(toc[4].label, /Mùa mới/);
  for (let i = 1; i < toc.length; i++) assert.ok(toc[i].segmentIndex > toc[i - 1].segmentIndex);
});

test('WS1036 truyen khong tieu de dai thi tu chia phan lam muc luc', () => {
  const text = Array.from({ length: 260 }, (_, i) => `Đoạn văn số ${i + 1} kể chuyện thường ngày.`).join('\n');
  const parsed = parseStoryCast(text);
  assert.equal(parsed.autoToc, true);
  const toc = chapterToc(parsed.segments);
  assert.ok(toc.length >= 3, 'toc=' + toc.length);
  assert.match(toc[0].label, /Phần 1/);
  assert.match(toc[1].label, /Phần 2/);
});

test('WS1036 luu muc luc vao thu vien', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws1036-'));
  const item = addToLibrary(dir, { title: 'Truyện giả', format: 'txt',
    text: 'Chương 1: Mở đầu\nNội dung một.\nChương 2: Tiếp theo\nNội dung hai.' });
  const toc = chapterToc(parseStoryCast(
    'Chương 1: Mở đầu\nNội dung một.\nChương 2: Tiếp theo\nNội dung hai.').segments);
  assert.equal(saveLibraryToc(dir, item.id, toc).ok, true);
  assert.equal(loadLibrary(dir)[0].toc.length, 2);
  assert.match(loadLibrary(dir)[0].toc[1].label, /Tiếp theo/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('WS1036 chon chuong nhay toi trang doc, ten chuong hien', () => {
  assert.match(html, /caiStoryTocJump=async/);
  assert.match(html, /caiStoryEnsureWindow\(idx\)/);
  assert.match(html, /__caiRenderChapter\(\)/);
  assert.match(html, /scrollIntoView\(\{behavior:'smooth',block:'start'\}\)/);
  assert.match(html, /_tl\?_tl\.label/);
  assert.match(html, /_tl2\?_tl2\.label/);
});

test('WS1036 bo cuc: chon chuong trong thanh doc, tim canh ten, danh dau canh ten chuong, Them tach Thu vien', () => {
  assert.match(html, /WS1036 bo cuc Nghe truyen/);
  assert.match(html, /storyTitleRow/);
  assert.match(html, /Đánh dấu chương này/);
  assert.match(html, /Chọn chương/);
  assert.ok(html.includes('Mở phần thêm truyện'));
  assert.doesNotMatch(html, /classList\.toggle\('storyMerged'/);
});

test('WS1036 truyen lon mo theo cua so, loi tieng Viet khong Failed to fetch', () => {
  assert.match(html, /caiStoryApplyPaged/);
  assert.match(html, /open-window/);
  assert.match(html, /Mất kết nối tới CAI khi mở truyện/);
  assert.doesNotMatch(html, /Chưa mở được truyện\. '\+\(e&&e\.message\?e\.message/);
});

test('WS1036 moi script inline dung cu phap', async () => {
  const vm = await import('node:vm');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 10);
  for (const code of scripts) new vm.Script(code);
});
