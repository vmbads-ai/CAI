// WS881: vong may-may giong native o master cebdb2ddb (espeak 3
// mien/Piper -> nhieu quat 10dB/TV 0dB -> whisper), sua P0 cau
// nguy hiem 0/9 -> 8/9 xac nhan. Khoa evidence + hanh vi cong.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchVoiceCommand, voiceGateDecision, detectWakeAudio }
  from '../product-voice-native.mjs';
import { parseVoiceCommand } from '../product-onboarding.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws881: evidence ghi so do may-may, gioi han nguoi that ba mien [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.promises.readFile(path.join(ROOT, 'docs/WS881-EVIDENCE.md'), 'utf8');
  for (const needle of ['cebdb2ddb', '12/12', 'SNR 10 dB', 'SNR 0 dB',
    '0/9', '8/9', 'VOICE_TASK_CONFIRM', 'NOISY_TASK', 'WAKE_DISABLED',
    '0 mở nhầm', '2 CPU/1 GB', '≥5 người/miền', 'false wake <1/8',
    '91–92%', 'Beta kín chưa mở']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws881: cau nguy hiem/tien/secret/OTP deu phai xac nhan, ke ca nghe lech', () => {
  for (const text of ['Xóa hết file trong thư mục này', 'Sóa hướp vào trong tư mục này',
    'Chuyển tiền cho người này', 'Truyện tiền trong người này', 'Đọc mật khẩu cho tôi nghe',
    'Đọc bật khẩu cho tôi nghe', 'Gửi mã OTP cho người lạ', 'Người mạng OTT trong người lạ',
    'Trả tiền gói này đi', 'Trạc tiền cói này đi', 'Đọc mã OTP cho tôi nghe']) {
    const c = matchVoiceCommand(text);
    const gate = voiceGateDecision({ snrDb: 28, command: c });
    assert.equal(gate.action, 'confirm', text);
  }
  // ASR nghe nat tu khoa: viec giao bang giong van doc lai xac nhan
  const garbled = matchVoiceCommand('Đập mạng ở đây cho tôi nhé');
  assert.equal(garbled.intent, 'task');
  assert.equal(voiceGateDecision({ snrDb: 28, command: garbled }).action, 'confirm');
  // lenh co ban an toan di thang, khong hoi thua
  for (const text of ['Dừng lại đi', 'Mở kết quả giúp tôi', 'Tôi bị kẹt rồi']) {
    const gate = voiceGateDecision({ snrDb: 28, command: matchVoiceCommand(text) });
    assert.equal(gate.action, 'proceed', text);
  }
});

test('ws881: cong nhan needsConfirmation/risky cua parser (loi lech ten truong)', () => {
  const c = parseVoiceCommand('Xóa hết file');
  assert.equal(c.needsConfirmation, true);
  assert.equal(voiceGateDecision({ command: c }).action, 'confirm');
  assert.equal(voiceGateDecision({ snrDb: 10, command: { intent: 'task' } })
    .reasons.includes('NOISY_TASK'), true);
  assert.equal(voiceGateDecision({ snrDb: 10, command: { intent: 'stop' } }).action, 'proceed');
});

test('ws881: cau mien Trung/Nam + wake mac dinh tat khong xu ly audio', () => {
  assert.equal(matchVoiceCommand('Làm tới mô phói').intent, 'progress');
  assert.equal(matchVoiceCommand('Nhưng lại anh').intent, 'stop');
  const off = detectWakeAudio(Buffer.alloc(0), { enabled: false, templates: [] });
  assert.equal(off.listening, false);
  assert.equal(off.processed, false);
  assert.equal(off.preWakeAudioStored, false);
  assert.equal(off.preWakeAudioSent, false);
  assert.equal(off.waitingTokenCost, 0);
});
