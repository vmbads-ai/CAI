// WS1003: giao dien hien dai toi gian cho nguoi moi (Ethan duyet 2026-12-27).
// Khoa cac loi da thay tren anh that: trang tren trang o nen toi, chu
// undefined/thuat ngu o danh sach viec, trang thai trong, nut xoa,
// nut Bao loi de o nhap tren dien thoai, but tim, dong dai; man dau
// o nhap lon + goi y bam thu, menu gon, moi man mot viec chinh.
// Kem loi that: tab Doc truyen mat nut vi grab tim trong cay chua gan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { summarizeTasks } from '../../../tools/cai-monitor/cai-resources.mjs';

const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');

test('WS1003 viec hien tai co nhan trang thai, khong undefined', () => {
  const out = summarizeTasks({
    monitorStatus: { state: 'running', task: 'Viec mau', percent: 88, heartbeat_at: new Date().toISOString() },
    nowMs: Date.now(),
  });
  assert.equal(out.current.group_label, 'Đang làm');
  assert.doesNotMatch(monitor, /t\.name,"· "\+t\.group_label/);
  assert.doesNotMatch(monitor, /token vào|token ra|nhịp tim|Token theo model|Cầu agy/);
  assert.match(monitor, /Lượt dùng theo bộ não AI/);
});

test('WS1003 nen toi: chip goi y va nut che do khong trang tren trang', () => {
  assert.match(monitor, /@media\(prefers-color-scheme:dark\)\{body\{background:#101613\}\.modeBtn\{background:#223129;color:#dbe7e0\}/);
  assert.match(monitor, /\.toolChip,\.suggestChip\{background:#223129;color:#e8efec/);
  assert.match(monitor, /html\[data-theme=dark\] \.toolChip,html\[data-theme=dark\] \.suggestChip\{background:#223129;color:#e8efec/);
  assert.match(monitor, /\.modeBtn\.active\{background:#0a7a5c!important;color:#fff\}/);
});

test('WS1003 man dau: o nhap lon, goi y bam thu, menu gon khong but tim', () => {
  assert.match(monitor, /#freePrompt\{min-height:104px/);
  assert.match(html, /class="suggestChip" data-fill="Máy tôi chạy chậm/);
  assert.match(html, /Thử ngay:/);
  assert.match(monitor, /querySelectorAll\("\.suggestChip\[data-fill\]"\)/);
  assert.doesNotMatch(html, /✎|💬 Trò chuyện|📋 Làm việc|🎧 Rảnh tay|🛠 Sửa máy|🌐 Duyệt web/);
  assert.match(monitor, /main\{grid-template-columns:204px/);
  assert.match(monitor, /#appNav button span\{display:none\}/);
});

test('WS1003 trang thai trong co loi huong dan, dong dai bi gioi han', () => {
  assert.match(monitor, /#resultBox:not\(:has\(\.chatRow\)\)::before\{content:"Chưa có câu trả lời nào/);
  assert.match(monitor, /Chưa có truyện đang đọc\. Thêm sách ở mục Thêm truyện/);
  assert.match(monitor, /Chưa có truyện nào trong thư viện\./);
  assert.match(monitor, /\.screen p,\.screen li\{max-width:68ch;overflow-wrap:anywhere\}/);
});

test('WS1003 nut xoa ro la nguy hiem, Bao loi khong de o nhap dien thoai', () => {
  assert.match(monitor, /#historyDeleteAll,#upDeleteKey,#vieneuDelete,#forgetSpeaker\{color:#b3261e/);
  assert.match(monitor, /body #bugFab\{top:14px;right:14px;bottom:auto!important/);
  assert.doesNotMatch(monitor, /#bugFab\{bottom:5\.2rem!important;left:1rem/);
});

test('WS1003 Doc truyen: tim phan tu trong cay chua gan, giu o Jina', () => {
  assert.match(monitor, /var grab=function\(id\)\{return document\.getElementById\(id\)\|\|storyBox\.querySelector\("#"\+id\);\};/);
  assert.match(monitor, /put\(zAdd,lab\("storyJina"\)\);put\(zAdd,grab\("storyJinaNote"\)\);/);
  assert.match(monitor, /screens\["doc-truyen"\]\.querySelector\("#story-voice"\)/);
});
