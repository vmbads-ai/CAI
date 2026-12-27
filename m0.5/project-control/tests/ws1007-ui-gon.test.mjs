// WS1007: loc bo chi tiet thua + audio-first Nghe truyen + tim dung doan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { parseStoryCast, saveStoryPosition, loadStoryPosition } from '../product-story-cast.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');

test('WS1007 trang chinh: bo hop San sang, hint 1 dong, dinh kem bieu tuong, Thu ngay 2x2', () => {
  assert.match(monitor, /id="caiStatus" role="status" hidden>Sẵn sàng/);
  assert.match(monitor, /#resultBox:not\(\.hasResult\):not\(:has\(\.chatRow\)\)\{display:none\}/);
  assert.match(monitor, /Chạm micro để nói\.<\/small>/);
  assert.doesNotMatch(html, /Nhắn cho CAI không sửa máy hay file; việc thật CAI hỏi phép trước/);
  assert.match(monitor, /id="attach" aria-label="Đính kèm file, hình hoặc tài liệu" title="Đính kèm">📎<\/button>/);
  assert.match(monitor, /#suggestRow\{display:grid;grid-template-columns:1fr 1fr/);
  assert.match(monitor, /movedVoiceCtl/);
});

test('WS1007 nghe truyen: mot tieu de thu vien, ba vung sau mo khi chon sach', () => {
  assert.match(monitor, /Thư viện truyện.*el\.remove\(\)/s);
  assert.match(monitor, /story-zone-chapters.*story-zone-reading.*story-zone-cast/);
  assert.match(monitor, /resumeAddBtn/);
  assert.match(monitor, /libIconBtn/);
});

test('WS1007 trang sach: thanh tren gon, khong hang nut vien thuoc', () => {
  assert.match(monitor, /storyCloseBtn/);
  assert.match(monitor, /storyChapTitle/);
  assert.match(monitor, /#storyPrevChap,#storyNextChap,#storyMarkBtn\{display:none\}/);
});

test('WS1007 audio-first: man nghe, nut phat lon, hai cach xem, cham doan phat', () => {
  assert.match(monitor, /storyListen/);
  assert.match(monitor, /#slPlay\{width:72px;height:72px/);
  assert.match(monitor, /Chỉ nghe/);
  assert.match(monitor, /Đọc \+ nghe/);
  assert.match(monitor, /Chạm để nghe từ đoạn này/);
  assert.match(monitor, /Đã nghe /);
  assert.match(monitor, /Hẹn giờ ngủ/);
  assert.match(monitor, /Đang nói: /);
});

test('WS1007 tim dung doan + thanh truot toan sach + quay lai cho cu', () => {
  assert.match(monitor, /normalize/);
  assert.match(monitor, /tên nhân vật/);
  assert.match(monitor, /storySeek/);
  assert.match(monitor, /storySeekTicks/);
  assert.match(monitor, /Quay lại chỗ cũ/);
  assert.match(monitor, /Kéo để tới gần đoạn muốn nghe/);
  assert.match(monitor, /bỏ dấu, rút ngắn từ khóa/);
});

test('WS1007 dich vu AI mot hang nho gon, thanh duoi du nhan, thanh noi vua 320', () => {
  assert.match(monitor, /svcDot/);
  assert.match(monitor, /\.svcTxt\{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/);
  assert.match(monitor, /Danh mục miễn phí, cập nhật tự động\./);
  assert.match(monitor, /#appNav button\{flex:1 1 0;min-width:0;white-space:normal/);
  assert.match(monitor, /#sfSpeed\{white-space:nowrap/);
});

test('WS1007 rieng tu mot dong, doan kho mac dinh bat tat duoc', () => {
  assert.match(monitor, /cai-story-hard-model/);
  assert.match(monitor, /không gửi cả sách hay khóa/);
  assert.match(monitor, /ViVút nhanh nhẹ \(mặc định\) · DongLao cân bằng · VieNeu ba miền, chỉ tải khi bạn chọn/);
});

test('WS1007 sua nguoi noi luu ben, phan tich lai khong ghi de, can kiem tra khong bia %', () => {
  const text = 'Chương 1\n— Ai đó lên tiếng trong bóng tối.\nLan nói: "Mình đây."';
  const r1 = parseStoryCast(text, {});
  const guessed = r1.segments.find((s) => s.needs_review);
  assert.ok(guessed, 'doan doan nguoi noi phai needs_review');
  assert.equal(guessed.speaker_source, 'guess');
  const idx = guessed.index;
  const r2 = parseStoryCast(text, { speakerEdits: { [idx]: { speaker: 'Lan' } } });
  assert.equal(r2.segments[idx].speaker, 'Lan');
  assert.equal(r2.segments[idx].speaker_source, 'manual');
  assert.equal(r2.segments[idx].needs_review, false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws1007-'));
  saveStoryPosition(dir, { hash: r1.hash, title: 'T', segmentIndex: 1, speakerEdits: { [idx]: { speaker: 'Lan' } } });
  saveStoryPosition(dir, { hash: r1.hash, title: 'T', segmentIndex: 2 });
  assert.equal(loadStoryPosition(dir, r1.hash).speakerEdits[idx].speaker, 'Lan');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('WS1008 shell tong the: Tong quan/Cong viec/Cong cu, Nang cao trong Cai dat, mobile Them', () => {
  for (const anchor of ['Tổng quan', 'Công việc', 'Công cụ', 'Không gian làm việc', 'Cá nhân và hỗ trợ',
    'homePrompt', 'homeRecent', 'workFilters', 'toolGrid', 'cai-advanced', 'moreSheet', 'navMachine',
    'Chờ duyệt', 'Đã xong', 'Bị dừng', 'caiConfirmCard', 'caiStatusLabel',
    'không hiện phần trăm giả', 'Không hứa tăng tốc']) {
    assert.ok(monitor.includes(anchor), 'thieu neo WS1008: ' + anchor);
  }
});

test('WS1007 thanh noi khong mac dinh: chi noi khi mo sach/phat, dong phien thi an', () => {
  assert.match(monitor, /bar\.id="storyFloat";bar\.hidden=true/);
  assert.match(monitor, /function opened\(\)\{return window\.__caiStoryOpened/);
  assert.match(monitor, /__caiStoryFloatClosed=true/);
});

test('WS1008 ranh tay lien tuc: nut canh mic Tong quan+Tro chuyen, chen ngang, trang thai', () => {
  for (const a of ['homeHands', 'homeMic', 'handsStatus', 'Đang nghe — bạn nói đi', 'chen ngang được', 'barge>=2', 'echoCancellation:true']) {
    assert.ok(monitor.includes(a), 'thieu neo ranh tay: ' + a);
  }
});

test('WS1008 Edison/Sunny: mot loi, deep-link, ban nhap, Esc, bo nut bao loi noi', () => {
  for (const a of ['bugFab', 'hashchange', 'cai-draft-home', 'cai-draft-chat', 'Escape', 'es.slice(0,3)']) {
    assert.ok(monitor.includes(a), 'thieu neo refine: ' + a);
  }
});
