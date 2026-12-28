// WS858: anh minh hoa 12 doc user con thieu (chup that Linux, du lieu
// gia) + aria-label moi o nhap + Chromium that bam Chi xem chan sua/
// Dong y lam lai/Thu hoi chan (scripts/cai-browser-ws858.mjs, evidence
// docs/WS858-EVIDENCE.md). Test CI khong can Chromium: khoa hoi quy
// P1 lo khi bam that (wake bao da bat gia, ghi mau giong ghi am truoc
// khi chan, drill undefined, nut sap xep tat luon, hua muc Cai dat).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMonitorServer, renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { consentScreen } from '../product-onboarding.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const USER_DOCS = path.join(ROOT, 'docs/user');
const NEW_IMAGES = {
  'AUDIT-CONG-BETA.md': '12-audit-cong-beta-linux.png',
  'BETA-LINUX.md': '13-beta-linux.png',
  'BETA-NOI-BO.md': '14-beta-noi-bo-linux.png',
  'CAP-NHAT-QUAY-LUI.md': '15-cap-nhat-quay-lui-linux.png',
  'GIAN-DOAN-QUYEN.md': '16-gian-doan-quyen-linux.png',
  'GIAO-VIEC-TU-DO.md': '17-giao-viec-tu-do-linux.png',
  'GIONG-NOI-TREN-MAY.md': '18-giong-noi-linux.png',
  'KICH-BAN-BETA-KIN-15-PHUT.md': '19-kich-ban-beta-15-phut-linux.png',
  'MAY-CUA-TOI.md': '20-may-cua-toi-linux.png',
  'QUYET-DINH-BETA-KIN.md': '21-quyet-dinh-beta-linux.png',
  'SAP-XEP-FILE-WEB.md': '22-sap-xep-file-web-linux.png',
  'TINH-CACH-CA-KHIA-DOI-TEN.md': '23-tinh-cach-doi-ten-linux.png',
};

test('ws858: 5 cua tai lieu (WS975-B gop 21 doc) co anh that, alt ro, 0 anh mo coi, 0 link hong', () => {
  const DOORS = ['BAT-DAU.md','TRO-CHUYEN-VA-NHIEM-VU.md','TRO-GIUP-MOT-CUA.md','CAI-DAT-VA-NANG-CAO.md','DOC-SACH-VA-GIONG.md'];
  const DOOR_OF = {
  "AUDIT-CONG-BETA.md": "TRO-GIUP-MOT-CUA.md",
  "BETA-LINUX.md": "BAT-DAU.md",
  "BETA-NOI-BO.md": "TRO-GIUP-MOT-CUA.md",
  "CAP-NHAT-QUAY-LUI.md": "CAI-DAT-VA-NANG-CAO.md",
  "GIAN-DOAN-QUYEN.md": "TRO-CHUYEN-VA-NHIEM-VU.md",
  "GIAO-VIEC-TU-DO.md": "TRO-CHUYEN-VA-NHIEM-VU.md",
  "GIONG-NOI-TREN-MAY.md": "DOC-SACH-VA-GIONG.md",
  "KICH-BAN-BETA-KIN-15-PHUT.md": "BAT-DAU.md",
  "MAY-CUA-TOI.md": "TRO-CHUYEN-VA-NHIEM-VU.md",
  "QUYET-DINH-BETA-KIN.md": "TRO-GIUP-MOT-CUA.md",
  "SAP-XEP-FILE-WEB.md": "TRO-CHUYEN-VA-NHIEM-VU.md",
  "TINH-CACH-CA-KHIA-DOI-TEN.md": "CAI-DAT-VA-NANG-CAO.md"
};
  const docs = fs.readdirSync(USER_DOCS).filter((f) => f.endsWith('.md'));
  assert.equal(docs.length, 28, '21 trang chuyen huong + 5 cua + muc luc + DOCKER (WS964)');
  const referenced = new Set();
  for (const doc of [...DOORS, 'README.md']) {
    const md = fs.readFileSync(path.join(USER_DOCS, doc), 'utf8');
    const images = [...md.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
    if (DOORS.includes(doc)) assert.ok(images.length >= 1, doc + ' chua co anh minh hoa');
    for (const [, alt, src] of images) {
      assert.ok(alt.trim().length >= 20, doc + ' alt qua ngan: ' + alt);
      assert.ok(fs.existsSync(path.join(USER_DOCS, src)), doc + ' anh khong ton tai: ' + src);
      referenced.add(path.basename(src));
    }
    for (const [, href] of md.matchAll(/(?<!!)\[[^\]]*\]\(([^)]+)\)/g)) {
      if (/^(https?:|#|mailto:)/.test(href)) continue;
      const target = href.split('#')[0];
      assert.ok(fs.existsSync(path.resolve(USER_DOCS, target)), doc + ' link hong: ' + href);
    }
  }
  for (const [doc, img] of Object.entries(NEW_IMAGES)) {
    const md = fs.readFileSync(path.join(USER_DOCS, DOOR_OF[doc]), 'utf8');
    assert.ok(md.includes(`](images/${img})`), doc + ' thieu anh ' + img);
    const buf = fs.readFileSync(path.join(USER_DOCS, 'images', img));
    assert.ok(buf.length > 5000, img + ' qua nho ' + buf.length);
    assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], img + ' khong phai PNG');
    assert.ok(buf.readUInt32BE(16) >= 600 && buf.readUInt32BE(20) >= 150, img + ' kich thuoc nho');
    assert.match(md, /Ảnh thật (trên )?Linux/, doc + ' chu thich phai noi anh that Linux');
  }
  // Tai san thuong hieu (logo/favicon/ban goc) dung o README + trang
  // thuong hieu, khong bat buoc gan trong 5 cua; chi anh minh hoa mo coi moi loi.
  const brand = ['README.md', 'docs/THUONG-HIEU-CAI.md']
    .filter((f) => fs.existsSync(path.join(ROOT, f)))
    .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const onDisk = fs.readdirSync(path.join(USER_DOCS, 'images'))
    .filter((f) => fs.statSync(path.join(USER_DOCS, 'images', f)).isFile());
  assert.deepEqual(onDisk.filter((f) => !referenced.has(f) && !brand.includes(f)), [], 'anh mo coi');
});

test('ws858: moi o nhap co aria-label, ban phim/trinh doc DOM du ten', () => {
  const html = renderStartHtml('linux');
  const controls = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(controls.length >= 18, 'so o nhap ' + controls.length);
  for (const tag of controls) {
    assert.match(tag, /aria-label="[^"]+"/, 'thieu aria-label: ' + tag.slice(0, 120));
  }
  for (const id of ['wake', 'mic', 'contrast', 'lightMode', 'historySearch']) {
    assert.match(html, new RegExp(`id="?${id}"?[^>]*aria-label=`), id + ' thieu aria-label');
  }
});

test('ws858: khong hua muc Cai dat/Nang cao, wake/ghi mau kiem quyen truoc micro', () => {
  const html = renderStartHtml('linux');
  assert.ok(!html.includes('Thu hồi trong Cài đặt'), 'con hua Cai dat');
  assert.ok(!html.includes('bật mức Nâng cao trong Cài đặt'), 'con hua Nang cao');
  assert.match(html, /Mức Nâng cao nằm trong Cài đặt/); // WS1031 lop Nang cao trong Cai dat
  assert.match(consentScreen('simple').revocableIn, /Bỏ quyền đã cho/);
  // wake that noi may chu, kiem Chi xem truoc khi mo micro
  assert.ok(html.includes('/api/voice-native/wake'), 'wake chua noi may chu');
  assert.ok(html.includes('stopWake'), 'wake khong dung duoc');
  const wakeAt = html.indexOf('getElementById("wake").onchange');
  const wakeBlock = html.slice(wakeAt, wakeAt + 700);
  assert.ok(wakeBlock.indexOf('viewOnly') < wakeBlock.indexOf('getUserMedia'),
    'wake mo micro truoc khi kiem Chi xem');
  const enrollAt = html.indexOf('getElementById("enrollSpeaker").onclick');
  const enrollBlock = html.slice(enrollAt, enrollAt + 700);
  assert.ok(enrollBlock.indexOf('viewOnly') < enrollBlock.indexOf('getUserMedia'),
    'ghi mau giong ghi am truoc khi kiem Chi xem');
  // drill bi chan khong undefined, nut sap xep khong tat luon khi bi chan
  assert.ok(html.includes('s.step?" (Bước "'), 'drill chua chan undefined');
  assert.ok(html.includes('if(r.ok)document.getElementById("organizeExecute").disabled=true'),
    'nut sap xep van tat luon sau khi bi chan');
});

test('ws858: Chi xem chan wake/ghi mau o may chu, Dong y lai mo', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws858-'));
  const srv = createMonitorServer(path.join(tmp, 'repo'), {
    historyDir: path.join(tmp, 'hist'), resilienceDir: path.join(tmp, 'res'),
    personalityDir: path.join(tmp, 'pers'), desktopHome: tmp,
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close(); await fsp.rm(tmp, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + srv.address().port;
  const post = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  await post('/api/resilience', { action: 'view-only' });
  for (const [p, b] of [['/api/voice-native/wake', { enabled: true, wavBase64: '' }],
    ['/api/voice-native/enroll-speaker', { consent: true, wavBase64: '' }]]) {
    const r = await post(p, b);
    assert.equal(r.json.reason, 'VIEW_ONLY', p);
  }
  const grant = await post('/api/resilience', { action: 'grant' });
  assert.match(grant.json.notice, /nút Bỏ quyền đã cho/);
  assert.ok(!grant.json.notice.includes('trong Cài đặt'));
  const wakeOff = await post('/api/voice-native/wake', { enabled: false, wavBase64: '' });
  assert.notEqual(wakeOff.json.reason, 'VIEW_ONLY');
  const revoke = await post('/api/resilience', { action: 'revoke' });
  assert.equal(revoke.json.permission.viewOnly, true, 'thu hoi phai chan nhu Chi xem');
});

test.skip('ws858: harness Chromium that + evidence du muc [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const harness = fs.readFileSync(path.join(ROOT, 'scripts/cai-browser-ws858.mjs'), 'utf8');
  for (const needle of ['launchPersistentContext', '#viewOnly', '#agree', '#revokeConsent',
    '#organizeExecute', '#historyDeleteAll', '#freeRun', '#wake', '#enrollSpeaker',
    'aria-label', 'keyboard.press', 'consoleErrs', 'screenshot']) {
    assert.ok(harness.includes(needle), 'harness thieu ' + needle);
  }
  const evidence = fs.readFileSync(path.join(ROOT, 'docs/WS858-EVIDENCE.md'), 'utf8');
  assert.match(evidence, /19\/19/);
  assert.match(evidence, /Chưa kiểm chứng/);
});
