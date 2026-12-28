// WS1015: tu cuon theo dong khong khoa trang + khung doc co dinh (Ethan bao loi nang).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');
test('WS1015 co trang thai theo doi + nut Ve cho dang doc', () => {
  assert.match(html, /caiStoryFollow=\{on:false,playing:false/);
  assert.match(html, /Về chỗ đang đọc/);
  assert.match(html, /caiStoryUserAway/);
  assert.match(html, /caiStoryStopFollow/);
});
test('WS1015 khong con cuon ep vo dieu kien moi 800ms / moi doan', () => {
  assert.doesNotMatch(monitor, /now\.appendChild\(mk\);mk\.scrollIntoView/);
  assert.doesNotMatch(monitor, /p\.scrollIntoView\(\{block:\\"center\\"/);
  assert.match(html, /caiStoryMaybeScroll\(mk,now\)/);
  assert.match(html, /caiStoryMaybeScroll\(p,chap\)/);
});
test('WS1015 tuong tac nguoi dung tam dung theo doi, dung doc huy hen', () => {
  assert.match(html, /addEventListener\('wheel'/);
  assert.match(html, /addEventListener\('touchmove'/);
  assert.match(html, /storyPagePrev,#storyPageNext,\[data-screen\]/);
  assert.match(html, /vieneuPause'\)\.onclick=\(\)=>\{window\.caiStoryStopFollow\(\)/);
  assert.match(html, /vieneuStop'\)\.onclick=\(\)=>\{window\.caiStoryStopFollow\(\)/);
});
test('WS1015 khung doc co dinh, chi chu trong khung cuon', () => {
  assert.match(html, /#storyChapterText\{[^}]*height:min\(58dvh,640px\)[^}]*overflow-y:auto[^}]*overscroll-behavior:contain/);
  assert.match(html, /#storyNow\{max-height:38dvh;overflow-y:auto/);
});
test('WS1015 lat trang giu trang nguoi dung khi da lat cho khac', () => {
  assert.match(html, /__caiStoryUserSeg/);
  assert.match(html, /_pageAway/);
});

test('WS1015 nut Ve cho dang doc nam tren thanh nghe, bam duoc', () => {
  assert.match(html, /bottom:9\.5rem;z-index:70;pointer-events:auto/);
  assert.match(html, /#storyFloat\{pointer-events:auto;position:fixed/);
});
test('WS1015 dong thanh noi dung han, phan biet tam dung', () => {
  assert.match(html, /caiStoryCloseSession/);
  assert.match(html, /speechSynthesis\.cancel/);
  assert.match(html, /sfClose"\)\.onclick=function\(\)\{userPaused=false;ducked=false;if\(window\.caiStoryCloseSession\)/);
});
test('WS1015 thanh dieu khien doc sticky + Doc tiep dong bo vi tri', () => {
  assert.match(html, /#storyReadBar\{position:sticky;top:0/);
  assert.match(html, /Đang ở chương/);
  assert.match(html, /storyAaBtn,#storyAaBtn2/);
});
test('WS1015 tuong phan to doan dang doc + chu duoc chon sang/toi/sepia', () => {
  assert.match(html, /\.segP\.segNow\{background:#ffe08a;color:#231a00\}/);
  assert.match(html, /#storyChapterText ::selection,#storyNow ::selection\{background:#0a6b50;color:#fff\}/);
  assert.match(html, /sepia \.segP\.segNow\{background:#e8c877;color:#2b1d05\}/);
  assert.match(html, /data-theme=dark\] \.segP\.segNow\{background:#8a6d1f;color:#fff8e0\}/);
});
test('WS1015 Kiem tra may moi loi vao khong trang trong, co Thu lai', () => {
  assert.match(html, /data-go="nang-cao-may">Kiểm tra máy tính/);
  assert.doesNotMatch(html, /data-go="nang-cao">Kiểm tra/);
  assert.match(html, /id="machineRetry"[^>]*hidden>Thử lại/);
  assert.match(html, /caiLoadMachine\(\);var sec=\$\("may-cua-toi"\);if\(sec\)\{sec\.hidden=false/); // WS1031
});
test('WS1015 Chon thu muc co nut that, doi/xoa/huy, khong go duong dan', () => {
  assert.match(html, /id="organizePick">Chọn thư mục</);
  assert.match(html, /id="organizeClear" hidden>Xóa lựa chọn</);
  assert.match(html, /id="organizeDir"[^>]*readonly[^>]*placeholder="Chưa chọn thư mục"/);
  assert.match(html, /action:"list-dirs"/);
  assert.match(html, /Hủy, không chọn nữa/);
});

test("WS1015 bo Nghien cuu web rieng + tab File va web trung, link cu khong trong", () => {
  assert.ok(!monitor.includes("researchRun") && !monitor.includes("File và web"));
  assert.ok(!monitor.includes("data-tool=\\\"nghien-cuu"));
  assert.match(monitor, /nang-cao-file.*cong-cu/);
  assert.match(monitor, /nghien-cuu.*giao-viec/);
});

test("WS1015 thu vien % + thoi gian con lai, Nghe tiep gan nhat, bo cuc them truyen cuoi", () => {
  assert.match(monitor, /Đã nghe .*% · còn khoảng/);
  assert.match(monitor, /Nghe hết khoảng/);
  assert.match(monitor, /storyResumeRecent/);
  assert.match(monitor, /lastListenedAt/);
  assert.ok(!monitor.includes("Đọc tiếp"));
  assert.match(monitor, /storyAddToggle/);
  assert.ok(!monitor.includes("resumeAddBtn"));
});
