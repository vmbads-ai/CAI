// WS859: audit nut/hua giao dien con lai + luong nguoi moi tron vong
// lan hai (Chromium that bam moi nut/o, scripts/cai-browser-ws859.mjs,
// evidence docs/WS859-EVIDENCE.md). Test CI khong can Chromium: khoa
// hoi quy P1 lo khi bam that (thong bao quota/loi tinh sai, buoc huong
// dan hua nut khong co, viec thuong/Toi bi ket ngoai tam mat + notice
// gia, Enter khong gui, doi ten/chat ghi de giong chua luu, micro chi
// vong lai khong dien viec, Tat micro khong dung nhan dang).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { firstRunSteps } from '../product-onboarding.mjs';
import { createDrill, drillAction } from '../product-drill.mjs';
import { resilienceSummary } from '../product-resilience.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('ws859: kiem ke 45 nut + 19 o tinh + form key dong, moi nut co handler, 0 id trung', () => {
  const html = renderStartHtml('linux');
  const buttons = [...html.matchAll(/<button\b([^>]*)>(.*?)<\/button>/gs)];
  const inputs = [...html.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)];
  assert.equal(buttons.length, 81); // +2 nut Tu hoc WS968 (Luu/Xoa bai hoc) +2 nut API tra phi WS963 (Luu/Xoa key) +nut dung WS939 +Hoi/phieu ho tro WS940 +giong VieNeu/doc truyen phan vai/thu vien truyen WS952-954
  assert.equal(inputs.length, 49); // +1 o tat tra bia Open Library WS970 // +1 o chon che do Tu hoc WS968 +9 o API tra phi WS963 +o chon bo doc WS956 // +o chon giong/loc/doc truyen/thu vien WS952-954 // +supportInput WS940 // +ttsWhere WS938w // +ttsOn WS938u // +modeMore WS938m // +mascotOn +attachInput WS938e/f // WS870: +o tick xac nhan thanh toan research; o key dung dong #keyInputs
  assert.match(html, /id="keyInputs"/);
  assert.match(html, /input\.type="password"/);
  assert.match(html, /setAttribute\("aria-label","Dán key "/);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'id trung');
  for (const [, attrs, label] of buttons) {
    const id = attrs.match(/id="?([\w-]+)"?/)?.[1];
    if (!id) { // nut viec thuong class task, nut ca nhan hoa data-*
      assert.match(attrs, /class="task"|data-theme-choice|data-accent/, 'nut khong id khong phai task: ' + label);
      continue;
    }
    if (id === 'floatingSummon') { assert.match(attrs, /onclick=/); continue; }
    assert.ok(html.includes(`getElementById("${id}")`) || html.includes(`getElementById('${id}')`) || html.includes(`"${id}"`),
      'nut chet khong handler: ' + id);
  }
  assert.match(html, /querySelectorAll\("\.task"\)/);
});

test('ws859: trang trong khong bao het quota/loi dang xay ra, notices chi trang thai that', () => {
  const html = renderStartHtml('linux');
  assert.ok(!html.includes('Đã hết quota token. CAI tạm dừng'), 'bao quota tinh sai');
  assert.ok(!html.includes('CAI vừa gặp lỗi và đang tự phục hồi'), 'bao loi tinh sai');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws859-'));
  try {
    const s = resilienceSummary(dir);
    assert.ok(!s.notices.join(' ').includes('Đã hết quota'), 'notices bao quota gia');
    assert.ok(!s.notices.join(' ').includes('đang tự phục hồi'), 'notices bao loi gia');
    assert.match(s.notices.join(' '), /Không có việc dở nào đang chờ/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ws859: 11 buoc huong dan chi nut/muc co that, khong hua Nang cao/minh hoa file', () => {
  const html = renderStartHtml('linux');
  for (const fake of ['Bấm “Bắt đầu”', 'Bấm “Kiểm tra”', 'Mở “Việc của tôi”',
    'bấm “Kết quả gần nhất”', 'mở Cài đặt nâng cao', 'Thấy đèn xanh', 'minh-hoa-']) {
    assert.ok(!html.includes(fake), 'huong dan hua muc khong co: ' + fake);
  }
  for (const p of ['win32', 'darwin', 'linux']) {
    const steps = firstRunSteps(p);
    assert.equal(steps.length, 11);
    const all = steps.map((s) => [s.action, s.expected, s.ifError].join(' ')).join(' ');
    assert.ok(!/Cài đặt nâng cao trên trang này; thêm/.test(all) || /chưa có nút Cài đặt nâng cao/.test(all));
    assert.match(steps[10].action, /chưa có nút Cài đặt nâng cao/);
  }
  assert.match(html, /Làm việc mẫu thật \(Alt\+V\)/);
  assert.match(html, /Lịch sử việc/);
  assert.ok(html.indexOf('id="freePrompt"') < html.indexOf('id="mic"') && html.indexOf('id="mic"') < html.indexOf('id="optionsToggle"'), 'nut noi/tuy chon phai canh o go');
  assert.ok(!html.includes('Checksum') && !html.includes('Bằng chứng:'), 'giao dien con hien bang chung/checksum');
  // WS926: app that, menu gon, moi man mot viec, khong dan trang dai
  for (const id of ['appNav','screen-','giao-viec','viec-cua-toi','noi-chuyen','file-web','may-cua-toi','cai-dat','tro-giup','caiShowScreen']) assert.ok(html.includes(id), 'thieu man app: ' + id);
  assert.ok(!html.includes('xem-them'), 'con dan trang Xem them');
});

test('ws859: viec thuong noi ro dien tap + cuon toi tien do, Toi bi ket mot handler hien goi bao loi', () => {
  const html = renderStartHtml('linux');
  assert.match(html, /Mẫu thử không sửa file của bạn\./); // WS928: loi thuong, khong thuat ngu quota o man dau
  assert.match(html, /drillProgress"\)\.scrollIntoView/);
  assert.equal((html.match(/getElementById\("stuck"\)\.(?:onclick|addEventListener)/g) || []).length, 1, 'stuck phai mot handler');
  assert.match(html, /stuckMsg/);
  assert.ok(!html.includes('Bạn cứ chờ, đừng tắt máy.";};'), 'con handler stuck gia');
  const started = drillAction(createDrill(), { type: 'start', task: 'Cài phần mềm này giúp tôi' });
  assert.match(started.notice, /việc mẫu \(làm thử trên máy, không sửa máy thật, không tốn lượt miễn phí\)/);
  const stuck = drillAction(createDrill(), { type: 'stuck', screen: 'bat-dau' });
  assert.match(stuck.notice, /Đã soạn xong gói Cần giúp đỡ.*Bạn thử trước:/); // WS961 goi day du hon
  assert.ok(!stuck.notice.includes('đừng tắt máy'));
  assert.equal(stuck.report.secretsIncluded, false);
});

test('ws859: Enter gui o mot dong, Ctrl+Enter giao viec, khoa nut khi dang chay', () => {
  const html = renderStartHtml('linux');
  for (const [id, btn] of [['chatText', 'chatSend'], ['historySearch', 'historyFind'],
    ['assistantName', 'rename'], ['organizeDir', 'organizePreview'], ['researchQuestion', 'researchRun']]) {
    assert.ok(html.includes(`enterTo("${id}","${btn}")`), 'thieu Enter ' + id);
  }
  assert.match(html, /freePrompt"\)\.addEventListener\("keydown"/);
  assert.match(html, /ctrlKey\|\|e\.metaKey/);
  assert.match(html, /sampleUiBusy/);
  assert.match(html, /freeUiBusy/);
});

test('ws859: micro dien vao o giao viec, Tat micro dung nhan dang, doi ten noi thu + giu giong chua luu', () => {
  const html = renderStartHtml('linux');
  assert.match(html, /freePrompt"\)\.value=t/);
  assert.match(html, /Đã điền vào ô trên/);
  assert.match(html, /activeRec\.stop\(\)/);
  assert.match(html, /speechSynthesis\.cancel\(\)/);
  assert.match(html, /applySettings=\(st,keepVoice\)/);
  assert.match(html, /applySettings\(r\.settings,true\)/);
  assert.match(html, /Xin chào, tôi là /);
  assert.match(html, /speakNative\(greet\)/);
  // WS927: SpeechRecognition loi -> ghi am du phong tren may
  assert.match(html, /recordFallback/); assert.match(html, /voice-native\/transcribe/); assert.match(html, /cai-mic-fallback/); assert.match(html, /getUserMedia/);
});

test('ws859: harness bam that ton tai va bao phu tron vong nguoi moi', () => {
  const harness = fs.readFileSync(path.join(ROOT, 'scripts/cai-browser-ws859.mjs'), 'utf8');
  for (const needle of ['41 nut', 'Chi xem chan sua', 'Thu hoi', 'Xoa toan bo lich su',
    'consoleErrs', 'launchPersistentContext']) {
    assert.ok(harness.includes(needle), 'harness thieu: ' + needle);
  }
});
