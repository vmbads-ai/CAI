import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  platformPaths, firstRunSteps, onboardingProgress, consentScreen, applyConsent,
  clonePlan, doctor, parseVoiceCommand, voiceSession, quotaNotice, stuckReport,
  recoveryNotice, detectMood, personalityReply, PERSONALITIES, voiceOptions, pickVoice, banter, wakeWord, summonPlan, CAI_POSITIONING, renameAssistant, NAME_SUGGESTIONS, COMMON_TASKS, FOLDER_LAYOUT, OFFICIAL_REPO_URL,
} from '../product-onboarding.mjs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('WS810 duong dan 3 he, du lieu tach repo', () => {
  const win = platformPaths('win32', { home: 'C:\\Users\\An', env: {} });
  assert.match(win.dataRoot, /AppData\\Local\\CAI$/);
  assert.ok(win.workDir.startsWith(win.dataRoot) && !win.workDir.startsWith(win.repoDir));
  const mac = platformPaths('darwin', { home: '/Users/an', env: {} });
  assert.equal(mac.dataRoot, '/Users/an/Library/Application Support/CAI');
  const lin = platformPaths('linux', { home: '/home/an', env: { XDG_DATA_HOME: '/home/an/data' } });
  assert.equal(lin.dataRoot, '/home/an/data/cai');
  assert.equal(platformPaths('plan9').ok, false);
  assert.equal(FOLDER_LAYOUT.length, 6);
});

test('WS810 moi buoc lan dau du huong dan binh dan + minh hoa tung he', () => {
  for (const p of ['win32', 'darwin', 'linux']) {
    const steps = firstRunSteps(p);
    assert.equal(steps.length, 11);
    for (const s of steps) {
      assert.ok(s.purpose && s.action && s.expected && s.ifError, `${p} buoc ${s.step}`);
      assert.match(s.illustration, new RegExp(`minh-hoa-${p}-buoc-${s.step}\\.svg`));
      assert.deepEqual(s.controls, ['Quay lại', 'Tiếp tục', 'Làm sau']);
    }
    assert.match(steps[3].purpose, /Clone nghĩa là tải một bản sao/);
  }
  let st = onboardingProgress({}, { type: 'complete', verified: true });
  assert.deepEqual(st.done, [1]); assert.equal(st.resumeStep, 2);
  st = onboardingProgress(st, { type: 'later' }); assert.equal(st.status, 'paused');
  assert.equal(onboardingProgress({}, { type: 'complete', verified: false }).done.length, 0);
});

test('WS810 Don gian cap quyen mot lan, Nang cao tu chon', () => {
  const simple = consentScreen('simple');
  assert.equal(simple.oneTime, true);
  assert.match(simple.lines.join(' '), /không tự trừ tiền/);
  const granted = applyConsent({}, 'agree');
  assert.equal(granted.granted, true); assert.equal(granted.askAgain, false);
  assert.equal(applyConsent(granted, 'revoke').askAgain, true);
  assert.ok(consentScreen('advanced').toggles.length >= 8);
});

test('WS810 clone repo chinh thuc ghim ban on dinh, pull cap nhat', () => {
  const plan = clonePlan({ platform: 'win32', home: 'C:\\Users\\An' });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.cloneArgs.slice(0, 4), ['clone', '--branch', 'stable', '--single-branch']);
  assert.ok(plan.cloneArgs.includes(OFFICIAL_REPO_URL));
  assert.deepEqual(plan.updateArgs.slice(-2), ['pull', '--ff-only']);
  assert.equal(plan.dataOutsideRepo, true);
  assert.equal(clonePlan({ platform: 'linux', home: '/home/an', repoUrl: 'https://example.com/x.git' }).ok, false);
  assert.equal(clonePlan({ platform: 'linux', home: '/home/an', stableRef: '../evil' }).ok, false);
});

test('WS810 doctor chi ro thieu Git tung he + zip du phong', () => {
  for (const p of ['win32', 'darwin', 'linux']) {
    const d = doctor({ platform: p, probes: { opencode: true, git: false, node: true, disk: true, network: false } });
    assert.equal(d.ok, false);
    assert.match(d.checks.find((c) => c.id === 'git').message, /chưa sẵn sàng/);
    assert.equal(d.checks.find((c) => c.id === 'network').blocking, false);
  }
  assert.equal(doctor({ platform: 'linux', probes: { opencode: true, git: true, node: true, disk: true, network: true } }).ok, true);
});

test('WS810 giong noi bam moi nghe, tieng Viet khong dau, rui ro xac nhan', () => {
  assert.equal(parseVoiceCommand('dung lai').intent, 'stop');
  assert.equal(parseVoiceCommand('tiến độ tới đâu rồi').intent, 'progress');
  assert.equal(parseVoiceCommand('hoan tac viec vua lam').intent, 'undo');
  assert.equal(parseVoiceCommand('mo ket qua').intent, 'result');
  assert.equal(parseVoiceCommand('toi bi ket').intent, 'help');
  const risky = parseVoiceCommand('xoa thu muc nay');
  assert.equal(risky.needsConfirmation, true);
  const on = voiceSession({}, { type: 'press' });
  assert.equal(on.listening, true); assert.equal(on.alwaysOn, false);
  const off = voiceSession(on, { type: 'release', transcript: 'dung lai' });
  assert.equal(off.listening, false); assert.equal(off.command.offlineBasic, true);
  assert.ok(COMMON_TASKS.length >= 5);
});

test('WS810 het quota, bao loi che secret, thong bao phuc hoi tran an', () => {
  const q = quotaNotice({ stoppedAt: 'bước kiểm tra máy' });
  assert.match(q.title, /Đã hết quota token\. CAI tạm dừng và chờ lượt hồi phục\./);
  assert.equal(q.paidFallback, false);
  const r = stuckReport({ screen: 'cai dat', error: 'api_key=sk-1234567890abcdef token=abc' });
  assert.doesNotMatch(r.error, /sk-1234567890|token=abc/);
  assert.equal(r.secretsIncluded, false);
  assert.match(recoveryNotice('recovering'), /đừng tắt máy/);
  assert.match(recoveryNotice('recovered'), /không cần làm gì thêm/);
});

test('WS810 trang bat dau co micro lon, viec thuong, toi bi ket; WS861 o nhap key an chi hien khi co yeu cau', () => {
  const html = renderStartHtml('win32');
  assert.match(html, /id="mic"/);
  assert.match(html, /Cần giúp đỡ/);
  assert.match(html, /Bước 1\/11/);
  assert.match(html, /Đồng ý/);
  // WS861 (Ethan 2026-12-25): o nhap key du phong an mac dinh, chi hien
  // khi CAI co yeu cau dang cho; khong o key nao hien san.
  assert.match(html, /id="keyEntry"[^>]*hidden/);
  assert.equal((html.match(/type="password"/g) || []).length, 3); // WS963 key tra phi + WS994 o DSN Sentry trong Nang cao (WS997 neo lai)
  assert.match(html, /SpeechRecognition|webkitSpeechRecognition/);
  assert.match(html, /speechSynthesis/);
});

test('WS810 tai lieu nguoi dung co minh hoa so do + vi du tron vong', () => {
  const guide = fs.readFileSync(path.join(ROOT, 'docs/user/BAT-DAU.md'), 'utf8');
  const kb = fs.readFileSync(path.join(ROOT, 'docs/user/TRO-GIUP-MOT-CUA.md'), 'utf8');
  assert.match(guide, /```mermaid/);
  assert.match(guide, /Ví dụ trọn vòng/);
  assert.match(guide, /Windows/); assert.match(guide, /macOS/);
  assert.match(kb, /Đã hết quota token/);
  assert.match(kb, /Cần giúp đỡ/);
});


test('WS810 tinh cach linh hoat theo cam xuc, nho lua chon, khong thao tung', () => {
  assert.equal(detectMood('tôi mệt quá'), 'tired');
  assert.equal(detectMood('lo qua khong biet sao'), 'worried');
  assert.match(personalityReply({ text: 'xong rồi vui quá' }).text, /chia vui/);
  assert.equal(personalityReply({ text: 'lam nhanh len', personality: 'concise' }).remember, 'concise');
  assert.match(personalityReply({ text: 'xoa di', risk: true }).text, /Chưa làm gì/);
  assert.equal(Object.keys(PERSONALITIES).length, 4);
});

test('WS810 chon giong Bac Trung Nam, nam nu, toc do, nghe thu, noi that khi gan nhat', () => {
  const v = voiceOptions({ region: 'nam', gender: 'male', rate: 9 });
  assert.equal(v.region, 'nam'); assert.equal(v.gender, 'male'); assert.equal(v.rate, 1.5);
  assert.deepEqual(v.recognitionDialects, ['bac', 'trung', 'nam']);
  const pick = pickVoice([{ name: 'Vietnamese Female', lang: 'vi-VN' }], { region: 'trung', gender: 'female' });
  assert.equal(pick.exact, false); assert.match(pick.note, /nói thật/);
  const exact = pickVoice([{ name: 'HoaiMy Nam South Female', lang: 'vi-VN' }], { region: 'nam', gender: 'female' });
  assert.equal(exact.exact, true);
});

test('WS810 ca khia dung luc, tat nhe vua, khong chọc khi buon lo buc rui ro', () => {
  assert.equal(banter({ level: 'light', mood: 'happy' }).allowed, true);
  assert.equal(banter({ level: 'off', mood: 'happy' }).allowed, false);
  assert.equal(banter({ level: 'medium', mood: 'worried' }).allowed, false);
  assert.equal(banter({ level: 'medium', mood: 'happy', topic: 'money' }).allowed, false);
  assert.equal(banter({ level: 'medium', mood: 'happy', topic: 'appearance' }).allowed, false);
  assert.equal(banter({ level: 'medium', mood: 'happy', userDislikes: true }).level, 'off');
});

test('WS810 goi CAI ngay + cau goi mac dinh tat, tren may, khong luu am thanh truoc', () => {
  assert.equal(wakeWord({}, { type: 'hear', transcript: 'ê cai dừng lại' }).listening, false);
  const on = wakeWord({}, { type: 'enable' });
  const heard = wakeWord(on, { type: 'hear', transcript: 'OK CAI tiến độ tới đâu' });
  assert.equal(heard.listening, true); assert.equal(heard.onDevice, true);
  assert.equal(heard.preWakeAudioSent, false); assert.equal(heard.preWakeAudioStored, false);
  assert.equal(wakeWord(on, { type: 'mute' }).enabled, false);
  assert.equal(summonPlan('darwin').trayLabel, 'Thanh menu');
  assert.equal(summonPlan('win32').wakeWordDefault, 'off');
});

test('WS810 dinh vi tro ly lam viec that, ket noi ngoai tu chon', () => {
  assert.match(CAI_POSITIONING.tagline, /làm việc thật/);
  assert.equal(CAI_POSITIONING.loop.length, 5);
  assert.match(CAI_POSITIONING.externalConnectors, /tự chọn/);
  assert.equal(CAI_POSITIONING.withinConsentOnly, true);
});

test('WS810 doi ten tro ly, cau goi doi theo, khong mat du lieu', () => {
  const r = renameAssistant({}, 'Mít');
  assert.equal(r.displayName, 'Mít');
  assert.deepEqual(r.wakePhrases, ['Ê Mít', 'OK Mít']);
  assert.equal(r.technicalName, 'CAI'); assert.equal(r.dataPreserved, true);
  assert.equal(renameAssistant({}, '  ').ok, false);
  assert.ok(NAME_SUGGESTIONS.includes('CAI'));
});
