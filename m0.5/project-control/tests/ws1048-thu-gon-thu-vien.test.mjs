// WS1048: mo truyen thi thu gon thu vien (mo lai duoc), bo bo dieu khien
// trung dau trang, keo theo doan trong chuong, lan dau Chi nghe + chuong 1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');

test('WS1048 mo truyen thu gon thu vien, nut Thu vien mo lai duoc', () => {
  assert.match(html, /WS1048: mo truyen thi thu gon thu vien/);
  assert.match(html, /storyLibCollapsed/);
  assert.match(html, /body\.caiLibCollapsed #story-zone-library>\*:not\(#storyLibCollapsed\)\{display:none!important\}/);
  assert.match(html, /Mở thư viện/);
  assert.match(html, /userOpenedLib=!userOpenedLib/);
  // Dong truyen (opened=false) thi thu vien hien lai, khong mat tim/sap xep vi chi an bang CSS
  assert.match(html, /if\(!opened\)userOpenedLib=false/);
});

test('WS1048 bo bo dieu khien trung dau trang, giu mot bo chinh', () => {
  assert.match(html, /#vieneuReadBar\{display:none!important\}/);
  // Bo chinh trang doc van con: phat/tam dung, truoc/sau, dung, toc do
  assert.match(html, /id="slPlay"/);
  assert.match(html, /slStop/);
  assert.match(html, /Dừng đọc/);
  assert.match(html, /id="slSpeed"/);
  assert.match(html, /caiStoryCloseSession/);
});

test('WS1048 keo theo doan trong chuong, xem truoc khi keo, tha moi nhay', () => {
  assert.match(html, /Kéo tới đoạn trong chương/);
  assert.doesNotMatch(html, /Thanh trượt toàn sách/);
  assert.match(html, /function chapRange\(\)/);
  assert.match(html, /trong chương/);
  assert.match(html, /playFrom\(r\.start\+local\)/);
  assert.match(html, /seek\.max=Math\.max\(0,_cr\.end-_cr\.start\)/);
  assert.doesNotMatch(html, /seek\.max=Math\.max\(0,total-1\)/);
});

test('WS1048 lan dau mac dinh Chi nghe, lan sau giu che do da chon', () => {
  assert.match(html, /cai-story-listen-mode"\)\|\|"listen"/);
  assert.match(html, /cai-story-mode-defaulted/);
  assert.match(html, /slModeListen/);
});

test('WS1048 cai dat: mac dinh chung, doi rieng mot truyen khong doi mac dinh', () => {
  assert.match(html, /cai-story-defaults/);
  assert.match(html, /cai-story-overrides/);
  assert.match(html, /setOverride1048/);
  assert.match(html, /applyEffective1048/);
  // Toc do doi trong truyen chi ghi rieng truyen do
  assert.match(html, /cai-story-speed-"\+S\.libraryId/);
  assert.doesNotMatch(html, /function apply\(v\)\{localStorage\.setItem\("cai-story-speed"/);
  // Giong/bo doc doi trong truyen bi chan luu mac dinh chung
  assert.match(html, /storyVoiceRegion:'voiceRegion'/);
  assert.match(html, /e\.stopPropagation\(\);setOverride1048/);
});

test('WS1048 phan vai rieng tung truyen, mo truyen khac thu gon lai', () => {
  // Truyen moi khong ke thua phan vai truyen truoc
  assert.match(html, /S\.voiceMap=\(r\.savedPosition&&r\.savedPosition\.voiceMap\)\|\|\{\}/);
  assert.match(html, /S\.voiceMap=\(o\.savedPosition&&o\.savedPosition\.voiceMap\)\|\|\{\}/);
  assert.match(html, /voiceMap:\{\},speakerEdits:\{\}/);
  // Mo truyen khac thi thu gon thu vien lai
  assert.match(html, /if\(id\)userOpenedLib=false/);
  // Ap che do khong ghi de rieng, nguoi dung doi thi ghi rieng
  assert.match(html, /applying1048=true/);
  assert.match(html, /!applying1048&&storyId1048\(\)/);
});

test('WS1048 pha vong lap observer gay nghen trang', () => {
  // WS1036 khong keo vung Them truyen lai khi WS1041 da gom vao Cach them khac
  assert.match(html, /if\(lib&&add&&!\$\('storyOtherWays'\)\)/);
  // Khong gan textContent lap lai khi gia tri khong doi
  assert.match(html, /if\(tg\.textContent!=='\+ Thêm truyện'\)/);
  assert.match(html, /if\(nt!==e\.textContent\)e\.textContent=nt/);
  // Khong boc onclick chong nhau moi lan fix chay
  assert.match(html, /tg\.dataset\.ws1036wrap/);
});
