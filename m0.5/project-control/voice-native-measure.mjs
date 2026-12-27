// WS834/WS844: do vong lap giong may tren Linux (TTS -> ASR tren
// may) + cau goi muc am thanh MFCC/DTW. Chi cau mau cong khai; am
// thanh tam xoa ngay, chi in so lieu + chu ASR nghe duoc cua cau
// mau. Day la giong MAY, chua thay nguoi that ba mien/phong on
// that. Chay: node voice-native-measure.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  BASIC_COMMAND_CORPUS, confirmWakeTranscript, detectWakeAudio,
  discoverVoiceTools, scoreTranscripts, synthesizeSpeech,
  synthesizeWakeTemplates, transcribeSpeech, voiceNativeStatus,
} from './product-voice-native.mjs';

const tools = discoverVoiceTools();
const status = voiceNativeStatus({ tools });
if (!status.ttsNative || !status.asrNative) {
  console.log(JSON.stringify({ ok: false, status }, null, 2));
  process.exit(2);
}

function ffmpeg(args) {
  return new Promise((resolve) => execFile(tools.ffmpeg, args, (err) => resolve(!err)));
}
async function addPinkNoise(wav, weight = 0.25) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-noise-'));
  try {
    const inp = path.join(dir, 'in.wav'); const out = path.join(dir, 'out.wav');
    fs.writeFileSync(inp, wav);
    // WS844 sua bo loc tron nhieu: ban WS834 dung [1:a][s]atrim
    // khong hop le voi ffmpeg hien tai nen roi ve am thanh sach.
    const ok = await ffmpeg(['-v', 'error', '-y', '-i', inp,
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.5:sample_rate=16000',
      '-filter_complex', `[0:a]aresample=16000[s];[1:a]aresample=16000[n];[s][n]amix=inputs=2:duration=first:weights=1 ${weight}[a]`,
      '-map', '[a]', '-ar', '16000', '-ac', '1', out]);
    return ok && fs.existsSync(out) ? fs.readFileSync(out) : wav;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function wavDurationSec(wav) {
  if (wav.length < 44) return 0;
  const byteRate = wav.readUInt32LE(28);
  return byteRate ? Math.round(((wav.length - 44) / byteRate) * 100) / 100 : 0;
}

async function runCondition(name, settings, { noise = false } = {}) {
  const rows = []; let synthMs = 0; let asrMs = 0; let bytes = 0; let audioSec = 0; let passes = 0;
  for (const [text, want] of BASIC_COMMAND_CORPUS) {
    const s = await synthesizeSpeech(text, { tools, settings });
    if (!s.ok) { rows.push({ text, want, heard: '', error: s.reason }); continue; }
    synthMs += s.elapsedMs; bytes += s.bytes; audioSec += wavDurationSec(s.audio);
    const audio = noise ? await addPinkNoise(s.audio) : s.audio;
    const a = await transcribeSpeech(audio, { tools });
    asrMs += a.elapsedMs ?? 0; passes += a.passes ?? 1;
    rows.push({ text, want, heard: a.ok ? a.transcript : '', error: a.ok ? null : a.reason });
  }
  const scored = scoreTranscripts(rows);
  return {
    condition: name, settings, noise,
    intentPassed: scored.intentPassed, total: scored.total, intentPct: scored.intentPct,
    meanWer: scored.meanWer,
    synthMsPerSentence: Math.round(synthMs / scored.total),
    asrMsPerSentence: Math.round(asrMs / scored.total),
    asrPassesPerSentence: Math.round((passes / scored.total) * 100) / 100,
    bytesPerSentence: Math.round(bytes / scored.total),
    audioSecPerSentence: Math.round((audioSec / scored.total) * 100) / 100,
    rows: scored.rows.map(({ text, want, got, heard, wer, intentOk }) => ({ text, want, got, heard, wer, intentOk })),
  };
}

const started = Date.now();
const conditions = [];
conditions.push(await runCondition('piper-sach-1.0', { voiceRate: 1 }));
conditions.push(await runCondition('piper-sach-0.8', { voiceRate: 0.8 }));
conditions.push(await runCondition('piper-sach-1.25', { voiceRate: 1.25 }));
conditions.push(await runCondition('piper-nhieu-hong', { voiceRate: 1 }, { noise: true }));
for (const region of ['bac', 'trung', 'nam']) {
  conditions.push(await runCondition(`espeak-${region}-nam`, { voiceEngine: 'espeak-ng', voiceRegion: region, voiceGender: 'male', voiceRate: 1 }));
}
conditions.push(await runCondition('espeak-bac-nu', { voiceEngine: 'espeak-ng', voiceRegion: 'bac', voiceGender: 'female', voiceRate: 1 }));

// --- WS844 cau goi muc am thanh ----------------------------------
// Mau tong hop tren may (Piper + espeak 3 mien nam/nu, toc do 1,0).
// Doan do la dieu kien giu lai (held-out): toc do khac, nhieu hong,
// cau gan giong; khong do lai dung doan da dung lam mau.
const enroll = {};
let enrollMs = 0;
for (const name of ['CAI', 'Miu']) {
  const t = Date.now();
  enroll[name] = await synthesizeWakeTemplates({ tools, name });
  enrollMs += Date.now() - t;
}
const espeak = (region, gender, rate) => ({ voiceEngine: 'espeak-ng', voiceRegion: region, voiceGender: gender, voiceRate: rate });
async function wakeClip(text, settings, { noise = false } = {}) {
  const s = await synthesizeSpeech(text, { tools, settings });
  if (!s.ok) return null;
  return noise ? addPinkNoise(s.audio) : s.audio;
}
async function detectClip(text, name, settings, opts = {}) {
  const audio = await wakeClip(text, settings, opts);
  if (!audio) return { text, name, error: 'TTS_FAILED', listening: false, gate: false };
  const gate = detectWakeAudio(audio, { enabled: true, templates: enroll[name].templates, name });
  let listening = gate.listening; let confirm = null; let transcript = null;
  if (gate.needsAsrConfirm) {
    const heard = await transcribeSpeech(audio, { tools });
    transcript = heard.transcript ?? null;
    confirm = confirmWakeTranscript(transcript ?? '', { name, score: gate.score });
    listening = confirm.listening;
  }
  return {
    text, name, score: gate.score, durationSec: gate.durationSec,
    gate: gate.gate, listening, needsAsrConfirm: gate.needsAsrConfirm,
    detectMs: gate.elapsedMs, transcript, confirmReason: confirm?.reason ?? null,
  };
}
const pureRows = [];
for (const rate of [0.8, 1.25]) {
  for (const phrase of ['Ê CAI', 'OK CAI', 'Ê Miu', 'OK Miu']) {
    pureRows.push(await detectClip(phrase, phrase.includes('Miu') ? 'Miu' : 'CAI', { voiceRate: rate }));
  }
}
for (const rate of [0.85, 1.2]) {
  for (const region of ['bac', 'trung', 'nam']) {
    for (const gender of ['male', 'female']) {
      for (const phrase of ['Ê CAI', 'OK CAI', 'Ê Miu', 'OK Miu']) {
        pureRows.push(await detectClip(phrase, phrase.includes('Miu') ? 'Miu' : 'CAI', espeak(region, gender, rate)));
      }
    }
  }
}
for (const settings of [{ voiceRate: 1 }, espeak('bac', 'male', 1), espeak('trung', 'male', 1), espeak('nam', 'male', 1)]) {
  for (const phrase of ['Ê CAI', 'OK CAI', 'Ê Miu', 'OK Miu']) {
    pureRows.push(await detectClip(phrase, phrase.includes('Miu') ? 'Miu' : 'CAI', settings, { noise: true }));
  }
}
const wakeCmdRows = [];
for (const settings of [{ voiceRate: 1 }, { voiceRate: 0.8 }, { voiceRate: 1.25 },
  espeak('bac', 'male', 1), espeak('trung', 'male', 1), espeak('nam', 'male', 1),
  espeak('bac', 'female', 1), espeak('nam', 'female', 1)]) {
  for (const phrase of ['Ê CAI dừng lại', 'OK CAI trợ giúp']) {
    wakeCmdRows.push(await detectClip(phrase, 'CAI', settings));
  }
}
for (const settings of [{ voiceRate: 1 }, espeak('bac', 'male', 1), espeak('trung', 'male', 1), espeak('nam', 'male', 1)]) {
  for (const phrase of ['Ê CAI dừng lại', 'OK CAI trợ giúp']) {
    wakeCmdRows.push(await detectClip(phrase, 'CAI', settings, { noise: true }));
  }
}
const NEGATIVES = [
  'Ê cái máy này chậm quá', 'OK Google mở nhạc', 'Cai thuốc lá khó quá',
  'Ê, cái này là gì vậy', 'Hôm nay trời đẹp quá', 'OK cảm ơn bạn nhiều',
  'Ê cai nghiện khó lắm', 'OK cái này được rồi', 'Mở kết quả giúp tôi',
  'Dừng lại đi bạn ơi', 'Ê Miu ơi con mèo đâu', 'OK mai mình đi chơi',
];
const negRows = [];
const negVoices = [
  { voiceRate: 1 }, { voiceRate: 0.8 }, { voiceRate: 1.25 },
  espeak('bac', 'male', 1), espeak('trung', 'male', 1), espeak('nam', 'male', 1),
  espeak('bac', 'female', 1), espeak('nam', 'female', 1),
  espeak('bac', 'male', 0.85), espeak('trung', 'male', 0.85), espeak('nam', 'male', 0.85),
  espeak('bac', 'male', 1.2), espeak('trung', 'male', 1.2), espeak('nam', 'male', 1.2),
  espeak('bac', 'female', 0.85), espeak('trung', 'female', 0.85), espeak('nam', 'female', 0.85),
  espeak('bac', 'female', 1.2), espeak('trung', 'female', 1.2), espeak('nam', 'female', 1.2),
];
for (const settings of negVoices) {
  for (const phrase of NEGATIVES.slice(0, 8)) {
    negRows.push(await detectClip(phrase, 'CAI', settings));
  }
}
for (const settings of [{ voiceRate: 1 }, espeak('bac', 'male', 1), espeak('trung', 'male', 1), espeak('nam', 'male', 1)]) {
  for (const phrase of NEGATIVES) {
    negRows.push(await detectClip(phrase, 'CAI', settings, { noise: true }));
  }
}
const wakeSummary = (rows) => ({
  total: rows.length,
  gatePassed: rows.filter((r) => r.gate).length,
  listening: rows.filter((r) => r.listening).length,
  asrConfirm: rows.filter((r) => r.needsAsrConfirm).length,
  detectMsPerClip: Math.round(rows.reduce((a, r) => a + (r.detectMs ?? 0), 0) / Math.max(1, rows.length)),
});
const ru = process.resourceUsage();
console.log(JSON.stringify({
  ok: true, kind: 'machine-voice-loop', humanVoicesMeasured: false,
  note: 'Giọng máy (Piper/espeak-ng) đọc câu mẫu công khai, whisper.cpp base nghe trên máy; câu gọi MFCC/DTW mẫu tổng hợp trên máy, đoạn đo giữ lại tốc độ/nhiễu khác. Chưa thay người thật ba miền/phòng ồn thật.',
  status: { ttsNative: status.ttsNative, asrNative: status.asrNative, tools: status.tools, voices: status.voices.map((v) => v.id), wake: status.wake },
  conditions,
  wake: {
    detector: 'mfcc-dtw-on-device', threshold: status.wake.threshold,
    enrollMs, templatesPerName: enroll.CAI.templates.length,
    pureHeldOut: wakeSummary(pureRows),
    wakePlusCommand: wakeSummary(wakeCmdRows),
    negatives: wakeSummary(negRows),
    pureRows, wakeCmdRows,
    negativeFalseRows: negRows.filter((r) => r.listening),
    negativeGateRows: negRows.filter((r) => r.gate && !r.listening).length,
  },
  waiting: { processRunning: false, tokenCost: 0, note: 'Câu gọi mặc định tắt, không tiến trình chờ nền nên CPU/RAM/token chờ = 0; bật mới xử lý đoạn âm thanh trên máy, không lưu/gửi âm thanh trước câu gọi.' },
  resources: { wallMs: Date.now() - started, maxRssMb: Math.round(ru.maxRSS / 1024), userCpuMs: Math.round(ru.userCPUTime / 1000), sysCpuMs: Math.round(ru.systemCPUTime / 1000) },
}, null, 2));
