// WS1013: ma sat anh WS1012 (hint micro, file/link, nut mo, chu dai Cai dat).
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { consentScreen } from '../product-onboarding.mjs';
const html = renderStartHtml('linux');
test('WS1013 bo hint micro va song duoi composer khi nghi', () => {
  assert.doesNotMatch(html, /Chạm micro để nói/);
  assert.match(html, /#lamp:not\(\.on\):not\(\.rec\):not\(\.busy\)\{display:none!important\}/);
});
test('WS1013 Nghe truyen tep/lien ket, nut mo ro ly do', () => {
  assert.match(html, /Liên kết truyện:/);
  assert.match(html, /Tải từ liên kết/);
  assert.doesNotMatch(html, /Link web truyện|Tải link truyện|Chọn file, dán link/);
  assert.match(html, /Chưa thêm được: chọn tệp, dán liên kết hoặc dán nội dung truyện trước\./);
  assert.match(html, /aria-describedby','storyAddHint'/);
});
test('WS1013 Cai dat rut chu, nut thu don khong xuong dong', () => {
  assert.match(html, /CAI chỉ xem và đề xuất, không tự sửa máy thật hay cài driver\./);
  assert.match(html, /id="machineDrill" class="nowrapBtn">Thử dọn máy \(thư mục giả\)/);
  const lines = consentScreen('simple').lines;
  assert.equal(lines.length, 2);
  assert.match(lines.join(' '), /không tự trừ tiền/);
  assert.match(lines.join(' '), /hỏi bạn trước/);
});
