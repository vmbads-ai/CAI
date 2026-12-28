// WS1005: Ethan xem anh mobile WS1003 che loan, Viec hay lam qua tab
// Lam viec; them sach thieu nut Them vao thu vien (file/link tu vao
// nhung khong ro, dan noi dung khong co duong them).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { addToLibrary, loadLibrary, openFromLibrary } from '../product-story-reader.mjs';

const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');

test('WS1005 Viec hay lam chi hien o Lam viec, an o Tro chuyen', () => {
  assert.match(html, /id="toolChips"[^>]*hidden/);
  assert.match(monitor, /tc\.hidden=\(m==="chat"\|\|m==="hands"\)/);
  assert.match(monitor, /\.toolChips\[hidden\]\{display:none!important\}/);
  // chuc nang giu nguyen khi o Lam viec
  assert.match(html, /data-tool="repair"/);
  assert.match(html, /data-tool="web"/);
});

test('WS1005 man Tro chuyen gon: mascot nho, Bao loi nhat, goi y mot hang', () => {
  assert.match(monitor, /\.mascot\{height:52px\}\.mascot svg\{width:48px;height:48px\}/);
  assert.match(monitor, /body #bugFab\{background:#fff;color:#b3261e;border:1\.5px solid #e0b3af;box-shadow:none/);
  assert.match(monitor, /\.modeRow\{flex-wrap:nowrap/);
  assert.match(monitor, /#suggestRow\{flex-wrap:nowrap;overflow-x:auto/);
  assert.match(monitor, /#resultBox\{min-height:72px\}/);
});

test('WS1005 nut Them vao thu vien luon thay, mo khi du thong tin', () => {
  assert.match(html, /id="storyAddBtn" disabled>Thêm vào thư viện</);
  assert.match(html, /id="storyAddHint"[^>]*>Chưa thêm được: chọn tệp, dán liên kết/);
  assert.match(html, /id="storyOpenAdded" hidden>Mở sách ngay</);
  assert.match(monitor, /put\(zAdd,grab\("storyAddRow"\)\)/);
  assert.match(monitor, /\.storyAddRow\{position:sticky/);
  // ca ba duong: file, link, dan noi dung deu qua nut chinh
  assert.match(monitor, /storyPendingKind/);
  assert.match(monitor, /action:'add'/);
});

test('WS1005 server action add: sach dan vao thu vien that, mo lai duoc', () => {
  assert.match(monitor, /if \(action === 'add'\)/);
  assert.match(monitor, /Đã thêm vào thư viện: /);
  const dir = mkdtempSync(join(tmpdir(), 'cai-ws1005-'));
  try {
    const text = 'Chuong 1\n' + 'Noi dung truyen gia de kiem tra them vao thu vien. '.repeat(4);
    const item = addToLibrary(dir, { title: 'Truyen gia WS1005', format: 'txt', text });
    assert.equal(loadLibrary(dir).length, 1);
    assert.equal(openFromLibrary(dir, item.id).text, text);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('WS1005 do giong truc tuyen qua gTTS, loi thi noi ro + thu lai + chuyen giong may', () => {
  assert.match(monitor, /translate\.google\.com\/translate_tts/);
  assert.match(monitor, /onlineRoute="gTTS"|"gTTS"\)/);
  assert.match(monitor, /Giọng trực tuyến chưa dùng được trên máy này/);
  assert.match(monitor, /CAI đã chuyển sang giọng trên máy\. Bấm Thử lại/);
  assert.match(monitor, /btn\.textContent="Thử lại đo giọng"/);
  assert.doesNotMatch(monitor, /Giọng trực tuyến: "\+fmt\(onlineMs\)/);
});

test('WS1005 Doc truyen nhu app sach: luoi bia, trang doc, dieu khien gon', () => {
  assert.match(monitor, /#storyLibrary\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(monitor, /aspect-ratio:2\/3/);
  assert.match(monitor, /id="storyReadBar"/);
  assert.match(monitor, /storyPrevChap/);
  assert.match(monitor, /storyThemeBtn/);
  assert.match(monitor, /sepia/);
  assert.match(monitor, /storyFold/);
});

test('WS1005 bang cai dat doc Aa: xem truoc, nho lua chon, dat lai', () => {
  assert.match(monitor, /id="storyAaBtn"/);
  assert.match(monitor, /id="storySheet"/);
  assert.match(monitor, /storySheetPreview/);
  assert.match(monitor, /cai-story-read-settings/);
  assert.match(monitor, /ssReset/);
  assert.match(monitor, /Đặt lại mặc định/);
  assert.match(monitor, /Nền vàng giấy/);
});

test('WS1005 May tinh vao Nang cao, menu chinh khong con, duong dan cu mo dung', () => {
  assert.doesNotMatch(monitor, /\["may-cua-toi","Máy tính của tôi"/);
  assert.match(monitor, /id=\\"may-cua-toi\\"|id="may-cua-toi"/);
  assert.match(monitor, /id==="may-cua-toi"\|\|id==="nang-cao-may"\)\{window\.caiShowScreen\("cong-cu"\)/); // WS1031
  assert.match(monitor, /machineSummary/);
  assert.match(monitor, /Việc nên làm/);
  assert.match(monitor, /Máy đang ổn theo số đo hiện tại/);
});

test('WS1005 Nang cao tab tren dau, nho tab, phim mui ten', () => {
  assert.match(monitor, /advTabs/);
  assert.match(monitor, /Máy tính của tôi.*Dịch vụ AI và khóa.*Tự học.*Báo lỗi và dữ liệu/s);
  assert.match(monitor, /cai-adv-tab/);
  assert.match(monitor, /ArrowRight/);
  assert.match(monitor, /caiShowAdvTab/);
});

test('WS1005 tu luu cai dat thuong, khoa ngoai le can nut Luu khoa', () => {
  assert.match(monitor, /autoSaveState/);
  assert.match(monitor, /Đang lưu…/);
  assert.match(monitor, /"rsiSaveMode","ipLocaleSave","savePersonality"/);
  assert.match(monitor, /up\.textContent="Lưu khóa"/);
  assert.match(monitor, /Lưu mã DSN/);
  assert.match(monitor, /Chưa lưu: mã nước phải đúng 2 chữ, bản cũ vẫn giữ/);
});

test('WS1005 micro + ranh tay bieu tuong trong o nhap, tab Nhiem vu', () => {
  assert.match(monitor, /id="modeTask"[^>]*>Nhiệm vụ</);
  assert.match(html, /Nhiệm vụ của tôi/);
  assert.doesNotMatch(html, /Yêu cầu của tôi/);
  assert.match(monitor, /insertBefore\(hb,mic\)/);
  assert.match(monitor, /aria-label=\"Bật rảnh tay\"><svg/);
  assert.doesNotMatch(monitor, /Rảnh tay: Tắt|Rảnh tay: Đang bật/);
});

test('WS1005 truyen dai vuot tran cu van them va mo chuong dau', () => {
  assert.match(monitor, /story-cast'\)\) \? 12 \* 1024 \* 1024/);
  assert.doesNotMatch(monitor, /slice\(0, 4000000\)/); // WS1009 sach lon khong cat 4 trieu ky tu
  assert.match(monitor, /dài hơn giới hạn 12 MB cho một lần dán/);
  assert.match(monitor, /Thêm sách ở dưới để bắt đầu/);
  assert.doesNotMatch(monitor, /rồi bấm Đọc phân vai/);
});

test('WS1005 bam the truyen mo thang trang doc, nut ba cham rieng', () => {
  assert.match(monitor, /row\.tabIndex=0/);
  assert.match(monitor, /Mở truyện '/);
  assert.match(monitor, /storyMore/);
  assert.match(monitor, /e\.key==='Enter'/);
});

test('WS1005 thanh doc truyen noi + tieng khac tam dung roi doc tiep', () => {
  assert.match(monitor, /id="storyFloat"|bar\.id="storyFloat"/);
  assert.match(monitor, /Tạm dừng vì có tiếng khác/);
  assert.match(monitor, /caiStoryDuck/);
  assert.match(monitor, /userPaused/);
  assert.match(monitor, /body\.storyPlaying \.screen\{padding-bottom:11rem\}/);
});

test('WS1005 tien trinh nhap truyen + huy + mobi/html', () => {
  assert.match(monitor, /storyImportProg/);
  assert.match(monitor, /Đang nhận nội dung…/);
  assert.match(monitor, /Đang tách chương và lưu vào thư viện…/);
  assert.match(monitor, /Hủy nhập/);
  assert.match(monitor, /\.html,\.htm/);
  const reader = readFileSync(new URL('../product-story-reader.mjs', import.meta.url), 'utf8');
  assert.match(reader, /'mobi'/);
  assert.match(reader, /format === 'htm'/);
  assert.match(reader, /<script/);
});

test('WS1005 muc luc tim kiem phan vai chi trong trang doc', () => {
  assert.match(monitor, /story-zone-reading"\);if\(z\)z\.hidden=true/);
  assert.match(monitor, /story-zone-cast"\);if\(cz\)cz\.hidden=true/);
  assert.match(monitor, /☰ Mục lục/);
  assert.match(monitor, /Đóng truyện/);
  assert.match(monitor, /Tìm trong truyện/);
});

test('WS1005 cuon lat trang + toc do nac san', () => {
  assert.match(monitor, /cai-story-view/);
  assert.match(monitor, /Lật trang/);
  assert.match(monitor, /storyPageInfo/);
  assert.match(monitor, /0\.75/);
  assert.match(monitor, /cai-story-speed/);
});

test('WS1005 epub 50MB khong qua cong tran tro chuyen', () => {
  assert.match(monitor, /story-import'\) \? 16 \* 1024 \* 1024/); // WS1046: sach lon gui tung phan 1MB, tran 1 lan gui ha de nhe RAM
  const reader = readFileSync(new URL('../product-story-reader.mjs', import.meta.url), 'utf8');
  assert.match(reader, /MAX_BYTES = 80 \* 1024 \* 1024/);
  assert.match(reader, /MAX_TOTAL_OUT = 128 \* 1024 \* 1024/);
  // chuoi loi tran tro chuyen chi o readBody chung, duong story co thong bao rieng
  assert.match(monitor, /includes\('\/story-'\)/);
});
