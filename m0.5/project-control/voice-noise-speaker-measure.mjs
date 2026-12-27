// WS850: do loc tieng on + phan biet giong chu may khi dong nguoi.
// Giong MAY (Piper + espeak 3 mien nam/nu) lam nguoi noi gia lap,
// nhieu hong + tieng nguoi khac chen. Chi cau mau cong khai, am
// thanh tam trong bo nho, khong luu/gui. Chua thay nguoi that/mic/
// phong on that. Chay: node voice-noise-speaker-measure.mjs
import {
  analyzeVoiceAudio, discoverVoiceTools, encodeWavPcm16,
  enrollSpeakerProfile, isolateOwnerSpeech, parseWavPcm,
  speakerScore, suppressNoiseSamples, synthesizeSpeech,
  transcribeSpeech, voiceNativeStatus,
} from './product-voice-native.mjs';

const tools = discoverVoiceTools();
const status = voiceNativeStatus({ tools });
if (!status.ttsNative || !status.asrNative) {
  console.log(JSON.stringify({ ok: false, status }, null, 2));
  process.exit(2);
}
const espeak = (region, gender, rate = 1) => ({
  voiceEngine: 'espeak-ng', voiceRegion: region, voiceGender: gender, voiceRate: rate,
});
const VOICES = {
  owner: espeak('bac', 'male'),
  piper: { voiceRate: 1 },
  bacNu: espeak('bac', 'female'),
  trungNam: espeak('trung', 'male'),
  namNu: espeak('nam', 'female'),
};
async function say(text, settings) {
  const r = await synthesizeSpeech(text, { tools, settings });
  if (!r.ok) throw new Error(`TTS ${r.reason}`);
  return r.audio;
}
function samplesOf(wav) { return parseWavPcm(wav).samples; }
function rms(a) { let e = 0; for (const v of a) e += v * v; return Math.sqrt(e / Math.max(1, a.length)); }
// Nhieu hong tat dinh (LCG + bo loc 1 cuc) tron theo SNR muc tieu.
function addNoiseAtSnr(samples, snrDb, seed = 42) {
  let state = seed; let pink = 0;
  const noise = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    state = (state * 1103515245 + 12345) % 2147483648;
    const white = state / 1073741824 - 1;
    pink = 0.98 * pink + 0.02 * white * 8;
    noise[i] = pink;
  }
  const gain = rms(samples) / (rms(noise) * 10 ** (snrDb / 20));
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] + noise[i] * gain;
  return out;
}
function concatWavs(wavs, gapSec = 0.4) {
  const parts = [];
  for (const w of wavs) {
    if (parts.length) parts.push(new Float32Array(Math.round(16000 * gapSec)));
    parts.push(samplesOf(w));
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const joined = new Float32Array(total);
  let off = 0;
  for (const p of parts) { joined.set(p, off); off += p.length; }
  return encodeWavPcm16(joined);
}

const started = Date.now();
// Ghi mau chu may: 3 cau dai giong bac nam (gia lap Ethan ghi mau).
const enrollTexts = [
  'Xin chào, tôi là chủ máy này, hôm nay trời đẹp và tôi muốn giao việc cho CAI.',
  'CAI ơi, hãy nghe tiếng của tôi, mở kết quả và đọc lại giúp tôi nhé.',
  'Buổi sáng tôi uống cà phê, kiểm tra lịch làm việc rồi bắt đầu công việc.',
];
const enrollWavs = [];
for (const t of enrollTexts) enrollWavs.push(await say(t, VOICES.owner));
const enrolled = enrollSpeakerProfile(enrollWavs);
const profile = enrolled.profile;

// 1) Diem giong: chu may (cau khac, toc do khac, nhieu) vs nguoi khac.
const testTexts = ['Dừng lại.', 'Mở kết quả.', 'Trợ giúp.', 'Làm tiếp đi.'];
const speakerRows = [];
for (const [name, settings] of Object.entries(VOICES)) {
  for (const text of testTexts) {
    const wav = await say(text, settings);
    const clean = suppressNoiseSamples(samplesOf(wav)).samples;
    speakerRows.push({ voice: name, text, score: speakerScore(profile, clean), owner: name === 'owner' });
  }
}
for (const snrDb of [10, 5, 0]) {
  const wav = await say('Mở kết quả.', VOICES.owner);
  const noisy = addNoiseAtSnr(samplesOf(wav), snrDb);
  const clean = suppressNoiseSamples(noisy).samples;
  speakerRows.push({ voice: `owner-nhieu-${snrDb}dB`, text: 'Mở kết quả.', score: speakerScore(profile, clean), owner: true });
}
const ownerScores = speakerRows.filter((r) => r.owner).map((r) => r.score);
const otherScores = speakerRows.filter((r) => !r.owner).map((r) => r.score);

// 2) Loc on: SNR truoc/sau + ASR nghe lenh o SNR 5/0 dB, co/khong loc.
const noiseRows = [];
for (const snrDb of [10, 5, 0]) {
  for (const text of ['Dừng lại.', 'Mở kết quả.', 'Trợ giúp.']) {
    const wav = await say(text, { voiceRate: 1 });
    const noisy = encodeWavPcm16(addNoiseAtSnr(samplesOf(wav), snrDb, 7));
    const raw = await transcribeSpeech(noisy, { tools, denoise: false });
    const denoised = await transcribeSpeech(noisy, { tools, denoise: true });
    noiseRows.push({
      snrDb, text,
      snrBeforeDb: denoised.audioGate?.snrBeforeDb ?? null,
      snrAfterDb: denoised.audioGate?.snrAfterDb ?? null,
      rawHeard: raw.transcript ?? null, rawIntent: raw.command?.intent ?? raw.reason,
      denoisedHeard: denoised.transcript ?? null,
      denoisedIntent: denoised.command?.intent ?? denoised.reason,
    });
  }
}

// 3) Dong nguoi: chu may noi lenh + nguoi khac chen lenh khac.
//    Co ho so thi chi giu doan chu may; nguoi khac noi mot minh
//    thi bi chan truoc ASR.
const crowdRows = [];
const ownerCmd = await say('Mở kết quả.', VOICES.owner);
for (const [name, settings] of Object.entries(VOICES)) {
  if (name === 'owner') continue;
  const otherCmd = await say('Dừng lại.', settings);
  const mixed = concatWavs([ownerCmd, otherCmd]);
  const heard = await transcribeSpeech(mixed, { tools, speakerProfile: profile });
  crowdRows.push({
    scene: `owner+${name}`, heard: heard.transcript ?? null,
    intent: heard.command?.intent ?? heard.reason,
    kept: heard.audioGate?.keptSegments ?? null,
    dropped: heard.audioGate?.droppedSegments ?? null,
    segments: heard.audioGate?.segments ?? null,
  });
  const alone = await transcribeSpeech(otherCmd, { tools, speakerProfile: profile });
  crowdRows.push({
    scene: `${name}-mot-minh`, heard: alone.transcript ?? null,
    intent: alone.command?.intent ?? alone.reason,
    kept: alone.audioGate?.keptSegments ?? 0,
    dropped: alone.audioGate?.droppedSegments ?? null,
    segments: alone.audioGate?.segments ?? null,
  });
}

console.log(JSON.stringify({
  ok: true, enrolled: { samples: profile.samples, dims: profile.dims },
  speaker: {
    ownerMin: Math.min(...ownerScores), ownerMax: Math.max(...ownerScores),
    otherMin: Math.min(...otherScores), otherMax: Math.max(...otherScores),
    rows: speakerRows,
  },
  noise: noiseRows,
  crowd: crowdRows,
  elapsedMs: Date.now() - started,
  note: 'Giong may gia lap; chua nguoi that/mic/phong on that.',
}, null, 2));
