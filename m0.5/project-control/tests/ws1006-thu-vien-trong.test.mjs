// WS1006: thu vien trong bi bop cot hep + intro gay roi + thanh duoi
// mobile cat chu + bieu tuong ranh tay hai nguoi doi thoai + dang mo sach.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';

const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');

test('WS1006 trang thai trong thu vien toan chieu ngang + nut Them sach', () => {
  assert.match(monitor, /#storyLibrary>\.emptyHint\{grid-column:1\/-1/);
  assert.match(monitor, /Chưa có truyện nào trong thư viện\. Thêm sách để bắt đầu đọc\./);
  assert.match(monitor, /ab\.className='emptyAddBtn';ab\.textContent='Thêm sách'/);
  assert.match(monitor, /story-zone-add/);
});

test('WS1006 intro tab Doc truyen 1 cau, khong nhac dieu khien trong truyen', () => {
  assert.match(monitor, /Thêm sách, bấm vào truyện là đọc tiếp ngay\./);
  assert.doesNotMatch(monitor, /Thư viện, mục lục chương, phân vai, giọng đọc và điều khiển đọc/);
});

test('WS1006 thanh duoi mobile cuon ngang co dau hieu, muc chon luon thay', () => {
  assert.match(monitor, /#appNav\{scrollbar-width:none;-webkit-mask-image:linear-gradient\(90deg,#000 93%,transparent\)/);
  assert.match(monitor, /_ab\.scrollIntoView\(\{block:"nearest",inline:"center"\}\)/);
});

test('WS1006 ranh tay bieu tuong hai nguoi doi thoai, khong tai nghe', () => {
  assert.doesNotMatch(html, /🎧/);
  assert.match(monitor, /aria-label=\"Bật rảnh tay\"><svg/);
  assert.match(monitor, /handsBtn\.innerHTML="<svg viewBox=/);
  assert.match(monitor, /#handsBtn\[aria-pressed="true"\]\{background:#c0392b/);
});

test('WS1006 bam truyen hien dang mo, khoa bam lap/mo sach khac, loi co thu lai', () => {
  assert.match(monitor, /if\(window\.__caiStoryOpening\)return;window\.__caiStoryOpening=it\.id;/);
  assert.match(monitor, /ov\.className='storyOpening'/);
  assert.match(monitor, /<span>Đang mở…<\/span>/);
  assert.match(monitor, /box\.querySelectorAll\('button'\)\.forEach\(b=>\{b\.disabled=true;\}\)/);
  assert.match(monitor, /rt\.textContent='Thử lại'/);
  assert.match(monitor, /finally\{ov\.remove\(\);row\.removeAttribute\('aria-busy'\)/);
});

test('WS1006 them truyen hien the tam dang them, khong them trung, loi co thu lai', () => {
  assert.match(monitor, /if\(window\.__caiStoryAdding\)return;/);
  assert.match(monitor, /card\.className='attachChip storyAddingCard'/);
  assert.match(monitor, /<strong>Đang thêm truyện…<\/strong>/);
  assert.match(monitor, /cardStage\.textContent=t/);
  assert.match(monitor, /if\(window\.__caiStoryAddingCard\)box\.appendChild\(window\.__caiStoryAddingCard\)/);
  assert.match(monitor, /rm\.textContent='Xóa thẻ tạm'/);
  assert.match(monitor, /finally\{window\.__caiStoryAdding=false;\}/);
});

test('WS1006 nut Them vao thu vien ngay canh chon tep sach', () => {
  assert.match(monitor, /put\(zAdd,lab\("storyFile"\)\);put\(zAdd,grab\("storyAddRow"\)\);put\(zAdd,lab\("storyUrl"\)\);/);
  assert.match(monitor, /Chọn tệp sách \(txt, epub, mobi, pdf, docx, html\):/);
  assert.match(monitor, /#storyAddBtn:disabled\{opacity:\.45/);
});

test('WS1006 nghe truyen: ten tab, thanh noi mac dinh, chuan bi doan ke, du phong', () => {
  assert.match(monitor, /\["doc-truyen","Nghe truyện","📖"/);
  assert.doesNotMatch(html, />Đọc truyện</);
  assert.match(monitor, /data-go="doc-truyen">Nghe truyện<\/button>/);
  assert.match(monitor, /data-fill="Sắp xếp thư mục Tải xuống giúp tôi">Sắp xếp thư mục Tải xuống/);
  assert.match(monitor, /data-go="nang-cao">Kiểm tra máy tính/);
  assert.match(monitor, /pendingSeg=i\+1<S\.segments\.length\?fetchSeg\(i\+1\)/);
  assert.match(monitor, /Giọng chính chưa đọc được đoạn này, CAI chuyển giọng dự phòng/);
  assert.match(monitor, /src\.playbackRate\.value=curSpeed\(\)/);
  assert.match(monitor, /cai-story-speed-"\+S\.libraryId/);
  assert.match(monitor, /function opened\(\)\{return window\.__caiStoryOpened/);
  assert.match(monitor, /id="sfPrevSeg"/);
  assert.match(monitor, /id="sfExpand"/);
  assert.match(monitor, /storyLibSearch/);
  assert.match(monitor, /Đã nghe '/);
});

test('WS1006 nang cao: tab mot muc mo san, dich vu mot dong gon', () => {
  assert.match(monitor, /t\[2\]\.length===1/);
  assert.match(monitor, /tg\.hidden=true/);
  assert.match(monitor, /svcRow/);
  assert.match(monitor, /cần đăng ký\/key/);
  assert.match(monitor, /#storyFontDown,#storyFontUp,#storyThemeBtn\{display:none\}/);
});
