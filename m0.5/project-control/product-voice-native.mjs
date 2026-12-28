// WS834 (HY-6/HY-12): giong noi native Linux do that tren may.
// REUSE khung WS810/815/823/833: voiceOptions/parseVoiceCommand/
// wakeWord/stripAccents (product-onboarding) + cai dat luu ben
// (product-personality). Module nay noi cong cu that tren may:
// espeak-ng (giong Bac/Trung/Nam nam, bien the nu), Piper + giong
// vi_VN-vais1000 (1 giong, the mo hinh khong ghi mien/gioi),
// whisper.cpp + ggml-base (ASR tieng Viet tren may). Tat ca chay
// user-local (~/.local/opt/cai-voice hoac CAI_VOICE_HOME), khong
// gui am thanh ra ngoai, 0 token, khong paid. Thieu cong cu thi
// bao that va du phong trinh duyet/chu. Chua do giong nguoi that
// ba mien: so do vong lap giong may khong thay nguoi that.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { parseVoiceCommand, stripAccents, voiceOptions, wakeWord } from './product-onboarding.mjs';

export const VOICE_HOME_REL = path.join('.local', 'opt', 'cai-voice');
export const ESPEAK_REGION_VOICES = Object.freeze({
  bac: 'vi', trung: 'vi-vn-x-central', nam: 'vi-vn-x-south',
});
export const PIPER_VOICE_FILE = 'vi_VN-vais1000-medium.onnx';
export const WHISPER_MODEL_FILE = 'ggml-base.bin';
export const MAX_SPEAK_CHARS = 500;
export const MAX_TRANSCRIBE_BYTES = 2 * 1024 * 1024;
// Prompt mo dau cho whisper o che do lenh: chi cau mau cong khai,
// giup ASR nghe dung lenh co ban ngan (do WS834). Khong chua rieng tu.
export const ASR_COMMAND_PROMPT = 'Dừng lại. Hoàn tác. Đang làm tới đâu rồi. Mở kết quả. Tôi bị kẹt. Trợ giúp. Đọc lại giúp tôi. Làm tiếp đi. Tắt tiếng. Mở hướng dẫn. Ê CAI. OK CAI.';

export function voiceHomeFor({ home = os.homedir(), env = process.env } = {}) {
  if (env?.CAI_VOICE_HOME) return env.CAI_VOICE_HOME;
  return path.join(home, VOICE_HOME_REL);
}

function firstExisting(candidates, exists) {
  for (const c of candidates) if (c && exists(c)) return c;
  return null;
}

// Tim cong cu that: uu tien ban user-local, sau do PATH he thong.
// exists/which tiem duoc de test khong phu thuoc may that.
export function discoverVoiceTools({ home = os.homedir(), env = process.env, exists = fs.existsSync, which = null } = {}) {
  const root = voiceHomeFor({ home, env });
  const onPath = (name) => {
    if (which) return which(name);
    for (const dir of String(env?.PATH ?? '').split(path.delimiter)) {
      if (dir && exists(path.join(dir, name))) return path.join(dir, name);
    }
    return null;
  };
  const espeakLocal = path.join(root, 'espeak', 'usr', 'bin', 'espeak-ng');
  const espeak = firstExisting([espeakLocal], exists) ?? onPath('espeak-ng') ?? onPath('espeak');
  const espeakLocalRoot = espeak === espeakLocal ? path.join(root, 'espeak', 'usr') : null;
  const piper = firstExisting([path.join(root, 'piper-venv', 'bin', 'piper')], exists) ?? onPath('piper');
  const piperVoice = firstExisting([
    path.join(root, 'voices', PIPER_VOICE_FILE),
    path.join(home, '.local', 'share', 'piper', 'voices', PIPER_VOICE_FILE),
  ], exists);
  const whisper = firstExisting([
    path.join(root, 'whisper-build', 'bin', 'whisper-cli'),
    path.join(root, 'whisper.cpp', 'build', 'bin', 'whisper-cli'),
  ], exists) ?? onPath('whisper-cli') ?? onPath('whisper-cpp');
  const whisperModel = firstExisting([
    path.join(root, 'models', WHISPER_MODEL_FILE),
    path.join(home, '.local', 'share', 'whisper', WHISPER_MODEL_FILE),
  ], exists);
  const ffmpeg = onPath('ffmpeg');
  const systemdRun = onPath('systemd-run');
  return {
    root, espeak, espeakLocalRoot, piper, piperVoice, whisper, whisperModel, ffmpeg, systemdRun,
    ttsNative: Boolean((piper && piperVoice) || espeak),
    asrNative: Boolean(whisper && whisperModel),
  };
}

// Giong co that tren may nay (theo cong cu da tim thay). Khong gia
// danh: Piper vais1000 chi 1 giong, the mo hinh khong ghi mien/gioi
// nen ghi "chua ro"; espeak co 3 mien giong nam + bien the nu.
export function nativeVoices(tools) {
  const voices = [];
  if (tools.piper && tools.piperVoice) {
    voices.push({
      engine: 'piper', id: 'vi_VN-vais1000-medium', region: null, gender: null,
      label: 'Giọng tự nhiên trên máy (Piper vais1000, một giọng; chưa rõ miền/giới)',
      natural: true,
    });
  }
  if (tools.espeak) {
    for (const [region, voice] of Object.entries(ESPEAK_REGION_VOICES)) {
      voices.push({
        engine: 'espeak-ng', id: voice, region, gender: 'male',
        label: `Giọng máy miền ${{ bac: 'Bắc', trung: 'Trung', nam: 'Nam' }[region]} nam (espeak-ng)`,
        natural: false,
      });
      voices.push({
        engine: 'espeak-ng', id: `${voice}+f2`, region, gender: 'female',
        label: `Giọng máy miền ${{ bac: 'Bắc', trung: 'Trung', nam: 'Nam' }[region]} nữ (espeak-ng, biến thể cao độ)`,
        natural: false,
      });
    }
  }
  return voices;
}

// Chon giong doc: mac dinh Piper tu nhien (noi that la giong gan
// nhat, chua dung mien/gioi da chon); nguoi dung chon engine
// espeak-ng thi dung dung mien/gioi. Thieu ca hai -> du phong.
export function chooseVoice(tools, pref = {}) {
  const want = voiceOptions(pref);
  const engine = ['auto', 'piper', 'espeak-ng'].includes(pref.engine) ? pref.engine : 'auto';
  const voices = nativeVoices(tools);
  if (!voices.length) {
    return {
      ok: false, voice: null, exact: false, fallback: 'browser-or-text',
      notice: 'Máy chưa có giọng đọc tiếng Việt trên máy. CAI dùng giọng qua trình duyệt khi có, không có thì hiện chữ rõ ràng.',
    };
  }
  if (engine !== 'espeak-ng') {
    const piper = voices.find((v) => v.engine === 'piper');
    if (piper) {
      return {
        ok: true, voice: piper, exact: false, rate: want.rate,
        notice: 'Đang dùng giọng tự nhiên gần nhất trên máy; giọng này chưa đúng miền/giới bạn chọn. Muốn đúng miền Bắc/Trung/Nam thì chọn giọng máy espeak-ng.',
      };
    }
  }
  const exactVoice = voices.find((v) => v.engine === 'espeak-ng' && v.region === want.region && v.gender === want.gender);
  if (exactVoice) {
    return { ok: true, voice: exactVoice, exact: true, rate: want.rate, notice: 'Đúng miền và giới giọng bạn chọn (giọng máy, nghe hơi robot).' };
  }
  const nearest = voices[0];
  return { ok: true, voice: nearest, exact: false, rate: want.rate, notice: 'Chưa có đúng giọng bạn chọn trên máy, CAI dùng giọng gần nhất và nói thật như vậy.' };
}

export function voiceNativeStatus({ tools = discoverVoiceTools(), settings = {} } = {}) {
  const chosen = chooseVoice(tools, {
    region: settings.voiceRegion, gender: settings.voiceGender,
    rate: settings.voiceRate, engine: settings.voiceEngine,
  });
  return {
    scope: 'linux', onDevice: true, tokensWhileWaiting: 0, paidFallback: false,
    wakeDefaultOff: true, audioSentOut: false,
    wake: {
      detector: 'mfcc-dtw-on-device', defaultOff: true,
      threshold: WAKE_THRESHOLD, canEnroll: tools.ttsNative,
      preWakeAudioStored: false, preWakeAudioSent: false, waitingTokenCost: 0,
      note: 'Câu gọi mặc định tắt; bật mới nhận diện trên máy, không lưu/gửi âm thanh trước câu gọi.',
    },
    tools: {
      espeakNg: Boolean(tools.espeak), piper: Boolean(tools.piper && tools.piperVoice),
      whisper: Boolean(tools.whisper && tools.whisperModel), ffmpeg: Boolean(tools.ffmpeg),
    },
    ttsNative: tools.ttsNative, asrNative: tools.asrNative,
    voices: nativeVoices(tools),
    chosen: chosen.ok ? { engine: chosen.voice.engine, id: chosen.voice.id, exact: chosen.exact, notice: chosen.notice } : null,
    fallback: chosen.ok ? null : chosen.fallback,
    notice: chosen.ok
      ? 'Máy có giọng đọc/nghe tiếng Việt ngay trên máy, không gửi âm thanh ra ngoài, chờ câu gọi tốn 0 token.'
      : chosen.notice,
    claim: 'Đã kiểm tra công cụ thật trên máy; chưa đo giọng người thật ba miền/môi trường ồn thật.',
  };
}

function runFile(cmd, args, { input = null, env = process.env, timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { env, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: err?.code ?? 0 });
    });
    if (input !== null) child.stdin.end(input); else child.stdin.end();
  });
}

// WS844 P0 do that tren monitor that: Piper RSS ~152MB vuot tran
// MemoryMax=128M cua cai-monitor.service, tong hop mau cau goi
// trong monitor lam kernel OOM-kill ca monitor (tu khoi dong lai
// duoc nhung mat ket noi). Cong cu nang (Piper/whisper) chay
// trong systemd user scope rieng co tran rieng 768M, thoat khoi
// cgroup monitor; khong co systemd-run thi chay thang nhu cu.
export function scopedVoiceRunner(tools, baseRunner = runFile) {
  return async (cmd, args, opts = {}) => {
    const heavy = cmd === tools?.piper || cmd === tools?.whisper;
    if (!heavy || !tools?.systemdRun) return baseRunner(cmd, args, opts);
    const scoped = await baseRunner(tools.systemdRun,
      ['--user', '--scope', '-q', '-p', 'MemoryMax=768M', cmd, ...args], opts);
    if (scoped.ok) return scoped;
    // Scope loi (khong user bus...) thi thu thang mot lan; neu van
    // loi thi tra ket qua thang de lop tren bao du phong.
    return baseRunner(cmd, args, opts);
  };
}

function espeakEnv(tools, env) {
  if (!tools.espeakLocalRoot) return env;
  return {
    ...env,
    LD_LIBRARY_PATH: [path.join(tools.espeakLocalRoot, 'lib'), env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter),
    ESPEAK_DATA_PATH: path.join(tools.espeakLocalRoot, 'share'),
  };
}

// Doc mot cau bang TTS tren may -> Buffer WAV. File tam bi xoa ngay,
// khong luu cau doc. Loi/thieu cong cu -> ok:false + du phong.
export async function synthesizeSpeech(text, { tools = discoverVoiceTools(), settings = {}, env = process.env, runner = null } = {}) {
  runner = runner ?? scopedVoiceRunner(tools);
  const clean = String(text ?? '').trim().slice(0, MAX_SPEAK_CHARS);
  if (!clean) return { ok: false, reason: 'EMPTY_TEXT', fallback: 'text', notice: 'Chưa có câu để đọc.' };
  const chosen = chooseVoice(tools, {
    region: settings.voiceRegion, gender: settings.voiceGender,
    rate: settings.voiceRate, engine: settings.voiceEngine,
  });
  if (!chosen.ok) return { ok: false, reason: 'NO_NATIVE_TTS', fallback: chosen.fallback, notice: chosen.notice };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-voice-'));
  const out = path.join(dir, 'speak.wav');
  const started = Date.now();
  try {
    let r;
    if (chosen.voice.engine === 'piper') {
      const lengthScale = String(Math.round((1 / chosen.rate) * 1000) / 1000);
      r = await runner(tools.piper, ['-m', tools.piperVoice, '--length-scale', lengthScale, '-f', out], { input: clean + '\n', env });
    } else {
      const wpm = String(Math.round(160 * chosen.rate));
      r = await runner(tools.espeak, ['-v', chosen.voice.id, '-s', wpm, '-w', out, clean], { env: espeakEnv(tools, env) });
    }
    if (!r.ok || !fs.existsSync(out)) {
      return { ok: false, reason: 'TTS_FAILED', fallback: 'browser-or-text', notice: 'Giọng trên máy chưa đọc được câu này, CAI hiện chữ và dùng giọng trình duyệt khi có.' };
    }
    const audio = fs.readFileSync(out);
    return {
      ok: true, audio, contentType: 'audio/wav', engine: chosen.voice.engine,
      voiceId: chosen.voice.id, exact: chosen.exact, notice: chosen.notice,
      bytes: audio.length, elapsedMs: Date.now() - started, tokenCost: 0, stored: false,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Thoi luong WAV (giay) tu header RIFF; khong doc duoc -> null.
export function wavDurationSec(buf) {
  try {
    if (!Buffer.isBuffer(buf) || buf.toString('ascii', 0, 4) !== 'RIFF') return null;
    let off = 12; let byteRate = 0; let dataSize = 0;
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4); const sz = buf.readUInt32LE(off + 4);
      if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16);
      if (id === 'data') dataSize = Math.min(sz, buf.length - off - 8);
      off += 8 + sz + (sz % 2);
    }
    return byteRate && dataSize ? dataSize / byteRate : null;
  } catch { return null; }
}

// Nghe mot doan WAV bang whisper.cpp tren may -> chu + y lenh.
// Am thanh chi o file tam, xoa ngay sau khi nghe, khong gui di dau.
// WS844 hai luot: luot 1 nhu WS834 (dem 0,5s + prompt lenh). Neu
// chua nhan ra lenh co ban va doan ngan (<=4s, <=7 tu nghe duoc)
// thi luot 2 keo cham 0,75 (do that: WER Piper 1,0 tu 0,20 xuong
// 0,10, "Dong tac/Tom lai" khop duoc y). Cau giao viec dai khong
// bi ep thanh lenh: doan dai hon 4s khong chay luot 2.
export async function transcribeSpeech(wavBuffer, { tools = discoverVoiceTools(), env = process.env, runner = null, denoise = true, speakerProfile = null, speakerThreshold = SPEAKER_MATCH_THRESHOLD } = {}) {
  runner = runner ?? scopedVoiceRunner(tools);
  if (!Buffer.isBuffer(wavBuffer) || !wavBuffer.length) {
    return { ok: false, reason: 'EMPTY_AUDIO', fallback: 'text', notice: 'Chưa có âm thanh để nghe, bạn gõ chữ giúp CAI.' };
  }
  if (wavBuffer.length > MAX_TRANSCRIBE_BYTES) {
    return { ok: false, reason: 'AUDIO_TOO_LARGE', fallback: 'text', notice: 'Đoạn nói hơi dài, bạn nói ngắn lại giúp CAI.' };
  }
  if (!tools.whisper || !tools.whisperModel) {
    return { ok: false, reason: 'NO_NATIVE_ASR', fallback: 'browser-or-text', notice: 'Máy chưa có bộ nghe tiếng Việt trên máy. CAI dùng nghe qua trình duyệt khi có, không có thì bạn gõ chữ.' };
  }
  const isolated = isolateOwnerSpeech(wavBuffer, { profile: speakerProfile, threshold: speakerThreshold, denoise });
  if (!isolated.ok && isolated.reason === 'OTHER_SPEAKER_ONLY') {
    return { ok: false, reason: isolated.reason, fallback: 'push-to-talk', notice: isolated.notice, audioGate: isolated, tokenCost: 0, stored: false, audioSentOut: false };
  }
  const audioGate = isolated.ok ? (({ wav, ...rest }) => rest)(isolated) : null;
  if (isolated.ok && isolated.wav) wavBuffer = isolated.wav;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-asr-'));
  const raw = path.join(dir, 'in.wav');
  const started = Date.now();
  const durationSec = wavDurationSec(wavBuffer);
  async function hearOnce(af, tag) {
    let input = raw;
    if (tools.ffmpeg) {
      const pcm = path.join(dir, `in-${tag}.wav`);
      const conv = await runner(tools.ffmpeg, ['-v', 'error', '-y', '-i', raw, '-ar', '16000', '-ac', '1', '-af', af, pcm], { env });
      if (conv.ok && fs.existsSync(pcm)) input = pcm;
    }
    const threads = String(Math.min(8, Math.max(1, os.cpus().length)));
    // WS1039: prompt lenh chi cho doan ngan; cau giao viec dai bi
    // prompt lenh keo chu ve cau mau. -sns bo token khong phai
    // tieng noi ([am nhac], [tieng cuoi]) khoi ban chep.
    const promptArgs = (durationSec === null || durationSec <= 4)
      ? ['--prompt', ASR_COMMAND_PROMPT] : [];
    const r = await runner(tools.whisper, ['-m', tools.whisperModel, '-l', 'vi', '-nt', '-np', '-sns', '-t', threads, '-bs', '1', '-bo', '1', ...promptArgs, '-f', input], { env, timeoutMs: 120000 });
    return { ok: r.ok, transcript: r.stdout.replace(/\s+/g, ' ').trim() };
  }
  try {
    fs.writeFileSync(raw, wavBuffer, { mode: 0o600 });
    // Dem 0,5s im lang hai dau: whisper nghe cau ngan tot hon ro.
    const first = await hearOnce('adelay=500:all=1,apad=pad_dur=0.5', '16k');
    let transcript = first.transcript;
    let command = matchVoiceCommand(transcript);
    let passes = 1; let firstTranscript = null;
    const words = normalizeForWer(transcript).split(' ').filter(Boolean).length;
    const shortClip = durationSec === null || durationSec <= 4;
    if (tools.ffmpeg && shortClip && words <= 2 && (!first.ok || !transcript || command.intent === 'task')) {
      const second = await hearOnce('atempo=0.75,adelay=500:all=1,apad=pad_dur=0.5', 'slow');
      passes = 2;
      if (second.ok && second.transcript) {
        const secondCommand = matchVoiceCommand(second.transcript);
        if (secondCommand.intent !== 'task' || !transcript) {
          firstTranscript = transcript || null;
          transcript = second.transcript; command = secondCommand;
        }
      }
    }
    if (!transcript) {
      return { ok: false, reason: 'ASR_FAILED', fallback: 'text', notice: 'CAI chưa nghe rõ, bạn nói lại hoặc gõ chữ giúp CAI.', passes };
    }
    const gate = voiceGateDecision({ snrDb: audioGate?.snrAfterDb ?? null, speakerScore: audioGate?.speakerScore ?? null, command, hasProfile: !!speakerProfile?.vector });
    return {
      ok: true, transcript, command, passes, audioGate, gate,
      ...(firstTranscript ? { firstTranscript } : {}),
      elapsedMs: Date.now() - started, tokenCost: 0, stored: false, audioSentOut: false,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// --- Cham diem vong lap do (giong may) ------------------------------
export function normalizeForWer(text) {
  return stripAccents(text).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// WER = (thay + xoa + chen) / so tu cau goc, tren chu da bo dau.
export function wordErrorRate(reference, hypothesis) {
  const ref = normalizeForWer(reference).split(' ').filter(Boolean);
  const hyp = normalizeForWer(hypothesis).split(' ').filter(Boolean);
  if (!ref.length) return hyp.length ? 1 : 0;
  const dp = Array.from({ length: ref.length + 1 }, (_, i) => [i, ...Array(hyp.length).fill(0)]);
  for (let j = 0; j <= hyp.length; j++) dp[0][j] = j;
  for (let i = 1; i <= ref.length; i++) {
    for (let j = 1; j <= hyp.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[ref.length][hyp.length] / ref.length;
}

// rows: [{text, want, heard}] -> dung y lenh + WER trung binh.
export function scoreTranscripts(rows = []) {
  const scored = rows.map((r) => ({
    ...r, got: matchVoiceCommand(r.heard ?? '').intent,
    intentOk: matchVoiceCommand(r.heard ?? '').intent === r.want,
    wer: Math.round(wordErrorRate(r.text, r.heard ?? '') * 1000) / 1000,
  }));
  const total = scored.length;
  return {
    total,
    intentPassed: scored.filter((r) => r.intentOk).length,
    intentPct: total ? Math.round((scored.filter((r) => r.intentOk).length / total) * 1000) / 10 : 0,
    meanWer: total ? Math.round((scored.reduce((a, r) => a + r.wer, 0) / total) * 1000) / 1000 : 0,
    rows: scored,
  };
}

// Cau goi muc am thanh: chu ASR nghe duoc dua qua wakeWord (mac
// dinh tat; bat thi moi kich hoat). Dem kich hoat nham cau gan giong.
export function scoreWakeTranscripts({ positives = [], negatives = [], name = 'CAI' } = {}) {
  const on = { enabled: true, sensitivity: 0.6, name };
  const pos = positives.map((heard) => ({ heard, woke: wakeWord(on, { transcript: heard, confidence: 0.9 }).listening }));
  const neg = negatives.map((heard) => ({ heard, woke: wakeWord(on, { transcript: heard, confidence: 0.9 }).listening }));
  const defaultOff = wakeWord({ enabled: false, name }, { transcript: positives[0] ?? 'Ê CAI', confidence: 0.99 }).listening === false;
  return {
    positivesPassed: pos.filter((r) => r.woke).length, positivesTotal: pos.length,
    falseActivations: neg.filter((r) => r.woke).length, negativesTotal: neg.length,
    defaultOff, waitingTokenCost: 0, rows: { positives: pos, negatives: neg },
  };
}

export const BASIC_COMMAND_CORPUS = Object.freeze([
  ['Dừng lại', 'stop'], ['Hoàn tác', 'undo'], ['Đang làm tới đâu rồi', 'progress'],
  ['Mở kết quả', 'result'], ['Tôi bị kẹt', 'help'], ['Trợ giúp', 'help'],
  ['Đọc lại giúp tôi', 'readback'], ['Làm tiếp đi', 'continue'],
  ['Tắt tiếng', 'mute'], ['Mở hướng dẫn', 'guide'],
]);

// Khop lenh co ban chiu loi ASR: cau ngan nghe lech vai chu van
// nhan dung y (vd "thuc lai" -> dung lai). Chi ap dung cau <=7 tu,
// do giong >=0,6 va hon cau thu hai >=0,08; cau giao viec dai
// khong bi ep thanh lenh co ban. Lenh rui ro van xac nhan rieng.
const COMMAND_ALIASES = [
  ['stop', 'dung lai'], ['undo', 'hoan tac'], ['progress', 'dang lam toi dau roi'],
  ['progress', 'tien do toi dau roi'], ['result', 'mo ket qua'], ['help', 'toi bi ket'],
  ['help', 'tro giup'], ['readback', 'doc lai giup toi'], ['continue', 'lam tiep di'],
  ['mute', 'tat tieng'], ['guide', 'mo huong dan'],
];
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}
// WS844: nham lan ASR da do that o lenh ngan (whisper base nghe
// "Dung lai" thanh "Som/Tom/Thom/Thuc lai", "Hoan tac" thanh
// "1 tac/Dong tac"). Chi ap dung cau <=3 tu dung mau neo hai dau;
// cau dai khong bi ep. Dung lai la lenh an toan (tam dung, lam
// tiep duoc) nen khong can xac nhan; Hoan tac khop nham lan thi
// bat buoc xac nhan truoc khi lam.
const CONFUSION_PATTERNS = [
  ['stop', /^(som|son|tom|thom|thuc|duc|tung|ngung|nhung) (lai|lay)( di| anh| nghen| voi)?$/], // WS881
  ['undo', /^(1|mot|dong|doan|hoang|quang|van) (tac|ta)( di)?$/],
];
// Gap am gan nhau tieng Viet de khop mo cong bang hon: th~t,
// s~x, d~gi~r, tr~ch, ph~f, duoi ng~nh~n.
function phoneticFold(text) {
  return normalizeForWer(text).split(' ').filter(Boolean).map((w) => w
    .replace(/^th/, 't').replace(/^tr/, 'ch').replace(/^x/, 's')
    .replace(/^gi/, 'd').replace(/^r/, 'd').replace(/^ph/, 'f')
    .replace(/ng$/, 'n').replace(/nh$/, 'n')).join(' ');
}
export function matchVoiceCommand(text) {
  const exact = parseVoiceCommand(text);
  if (exact.intent !== 'task') return { ...exact, matchedBy: 'exact' };
  const heard = normalizeForWer(text);
  const words = heard.split(' ').filter(Boolean);
  if (!words.length || words.length > 7) return { ...exact, matchedBy: 'none' };
  if (words.length <= 3) {
    for (const [intent, pattern] of CONFUSION_PATTERNS) {
      if (pattern.test(heard)) {
        return {
          ...exact, intent, matchedBy: 'asr-confusion', offlineBasic: true,
          needsConfirmation: intent === 'undo' ? true : exact.needsConfirmation,
          message: intent === 'undo'
            ? 'CAI nghe gần giống lệnh Hoàn tác. Bạn xác nhận giúp CAI trước khi làm nhé.'
            : 'CAI đã nghe rõ lệnh cơ bản.',
        };
      }
    }
  }
  const folded = phoneticFold(text);
  const ranked = COMMAND_ALIASES.map(([intent, phrase]) => {
    const target = phoneticFold(phrase);
    return {
      intent, phrase,
      sim: 1 - editDistance(folded, target) / Math.max(folded.length, target.length),
    };
  }).sort((a, b) => b.sim - a.sim);
  const [best, second] = ranked;
  // Hoan tac khop mo phai chac hon lenh khac (do WS844: "Chang
  // thuc" sim 0,625 bi nham undo; mau nham lan that da co rieng).
  const minSim = best.intent === 'undo' ? 0.75 : 0.6;
  if (best.sim >= minSim && best.sim - (second?.sim ?? 0) >= 0.08) {
    return {
      ...exact, intent: best.intent, matchedBy: 'fuzzy-basic',
      similarity: Math.round(best.sim * 1000) / 1000,
      needsConfirmation: best.intent === 'undo' ? true : exact.needsConfirmation,
      offlineBasic: true,
      message: best.intent === 'undo'
        ? 'CAI nghe gần giống lệnh Hoàn tác. Bạn xác nhận giúp CAI trước khi làm nhé.'
        : 'CAI đã nghe rõ lệnh cơ bản.',
    };
  }
  return { ...exact, matchedBy: 'none' };
}

// --- WS844: bo phat hien cau goi muc am thanh (MFCC + DTW) -------
// openWakeWord chi co model tieng Anh (model CC BY-NC-SA) nen CAI
// tu viet bo khop mau am thanh tat dinh, 0 dependency: WAV -> MFCC
// (25ms/10ms, 26 mel, 12 he so) -> chuan hoa trung binh/phuong sai
// tung doan -> DTW voi mau "E <ten>"/"OK <ten>" tong hop ngay tren
// may bang giong Piper + espeak 3 mien nam/nu (khong tai model,
// khong luu am thanh mau, chi giu dac trung MFCC trong bo nho).
// Mac dinh TAT: tat thi khong xu ly am thanh nao, CPU/token cho=0.
// Bat thi chi xu ly doan am thanh tren may, khong luu/gui truoc
// cau goi. Doan dai hon cau goi phai qua xac nhan ASR (wakeWord
// muc chu) de cau gan giong "E cai may nay" khong kich hoat nham.
export const WAKE_THRESHOLD = 0.42;
export const WAKE_PURE_MAX_SEC = 1.2;
// Vung mo rong: diem rat giong nhung doan dai hon (giong cham/noi
// ro) thi nghe xac nhan ASR truoc khi mo (do WS844 tren corpus
// giong may: thuan 96/96, cau gan giong kich hoat nham thap).
export const WAKE_EXTENDED_MAX_SEC = 1.45;
export const WAKE_EXTENDED_MAX_SCORE = 0.34;
// Diem rat manh o vung mo rong thi mo thang, khong can ASR xac
// nhan (ASR nghe ten tu dat lech "OK Miu" -> "OK ME" lam mat
// cau goi dung; do WS844 diem manh 0,08-0,17, cau nham 0,33).
export const WAKE_STRONG_SCORE = 0.2;

export function parseWavPcm(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') {
    return { ok: false, reason: 'NOT_WAV' };
  }
  let off = 12; let fmt = null; let data = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4); const sz = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      fmt = {
        audio: buf.readUInt16LE(off + 8), channels: buf.readUInt16LE(off + 10),
        rate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22),
      };
    }
    if (id === 'data') data = { start: off + 8, size: Math.min(sz, buf.length - off - 8) };
    off += 8 + sz + (sz % 2);
  }
  if (!fmt || !data || !fmt.channels || !fmt.rate) return { ok: false, reason: 'BAD_WAV' };
  const bytes = fmt.bits / 8;
  if (![1, 2, 3, 4].includes(bytes)) return { ok: false, reason: 'UNSUPPORTED_WAV' };
  const frames = Math.floor(data.size / (bytes * fmt.channels));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < fmt.channels; c++) {
      const pos = data.start + (i * fmt.channels + c) * bytes;
      if (fmt.audio === 3 && fmt.bits === 32) sum += buf.readFloatLE(pos);
      else if (fmt.bits === 16) sum += buf.readInt16LE(pos) / 32768;
      else if (fmt.bits === 8) sum += (buf[pos] - 128) / 128;
      else if (fmt.bits === 32) sum += buf.readInt32LE(pos) / 2147483648;
      else if (fmt.bits === 24) {
        let v = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16);
        if (v & 0x800000) v -= 0x1000000;
        sum += v / 8388608;
      }
    }
    mono[i] = sum / fmt.channels;
  }
  let samples = mono;
  if (fmt.rate !== 16000) {
    const n = Math.round(frames * 16000 / fmt.rate);
    samples = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i * fmt.rate / 16000; const j = Math.floor(x); const f = x - j;
      samples[i] = mono[j] * (1 - f) + mono[Math.min(j + 1, frames - 1)] * f;
    }
  }
  return { ok: true, samples, sampleRate: 16000, durationSec: samples.length / 16000 };
}

function fft512(re, im) {
  const n = 512;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k); const wi = Math.sin(ang * k);
        const ur = re[i + k]; const ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
      }
    }
  }
}

const MEL_FILTERS = (() => {
  const hz2mel = (f) => 2595 * Math.log10(1 + f / 700);
  const mel2hz = (m) => 700 * (10 ** (m / 2595) - 1);
  const lo = hz2mel(80); const hi = hz2mel(7600); const pts = [];
  for (let i = 0; i < 28; i++) pts.push(Math.floor(513 * mel2hz(lo + (hi - lo) * i / 27) / 8000));
  const fb = [];
  for (let m = 1; m <= 26; m++) {
    const f = new Float32Array(513);
    for (let k = pts[m - 1]; k < pts[m]; k++) if (pts[m] > pts[m - 1]) f[k] = (k - pts[m - 1]) / (pts[m] - pts[m - 1]);
    for (let k = pts[m]; k < pts[m + 1]; k++) if (pts[m + 1] > pts[m]) f[k] = (pts[m + 1] - k) / (pts[m + 1] - pts[m]);
    fb.push(f);
  }
  return fb;
})();

// MFCC 12 he so (bo c0 nang luong), cat im lang hai dau bang nang
// luong khung 10ms (nguong -35dB so khung to nhat, dem 80ms).
export function mfccFrames(samples) {
  const hop = 160; const win = 400;
  const energies = []; let maxE = 0;
  for (let s = 0; s + hop <= samples.length; s += hop) {
    let e = 0;
    for (let i = 0; i < hop; i++) e += samples[s + i] ** 2;
    energies.push(e / hop);
    if (e / hop > maxE) maxE = e / hop;
  }
  if (!energies.length || maxE <= 0) return [];
  const thr = maxE * 10 ** -3.5;
  let a = energies.findIndex((e) => e > thr);
  let b = energies.length - 1 - [...energies].reverse().findIndex((e) => e > thr);
  if (a < 0) { a = 0; b = energies.length - 1; }
  a = Math.max(0, a - 8); b = Math.min(energies.length - 1, b + 8);
  const seg = samples.subarray(a * hop, Math.min(samples.length, (b + 1) * hop + win));
  const pre = new Float32Array(seg.length);
  let prev = 0;
  for (let i = 0; i < seg.length; i++) { pre[i] = seg[i] - 0.97 * prev; prev = seg[i]; }
  const frames = [];
  for (let s = 0; s + win <= pre.length; s += hop) {
    const re = new Float64Array(512); const im = new Float64Array(512);
    for (let i = 0; i < win; i++) re[i] = pre[s + i] * (0.54 - 0.46 * Math.cos(2 * Math.PI * i / (win - 1)));
    fft512(re, im);
    const melE = MEL_FILTERS.map((f) => {
      let e = 0;
      for (let k = 0; k < 513; k++) if (f[k]) e += f[k] * (re[k] ** 2 + im[k] ** 2);
      return Math.log(e + 1e-10);
    });
    const c = [];
    for (let j = 1; j <= 12; j++) {
      let v = 0;
      for (let m = 0; m < 26; m++) v += melE[m] * Math.cos(Math.PI * j * (m + 0.5) / 26);
      c.push(v);
    }
    frames.push(c);
  }
  return frames;
}

function normalizeSegment(frames) {
  if (!frames.length) return [];
  const dims = frames[0].length;
  const mean = Array(dims).fill(0); const sd = Array(dims).fill(0);
  for (const f of frames) for (let j = 0; j < dims; j++) mean[j] += f[j] / frames.length;
  for (const f of frames) for (let j = 0; j < dims; j++) sd[j] += (f[j] - mean[j]) ** 2 / frames.length;
  for (let j = 0; j < dims; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  return frames.map((f) => f.map((v, j) => (v - mean[j]) / sd[j]));
}

function frameDistance(a, b) {
  let s = 0;
  for (let j = 0; j < a.length; j++) s += (a[j] - b[j]) ** 2;
  return Math.sqrt(s / a.length);
}

// DTW chuan hoa theo do dai duong di, dai Sakoe 45%.
export function dtwDistance(A, B) {
  const n = A.length; const m = B.length;
  if (!n || !m) return Infinity;
  const band = Math.max(10, Math.ceil(Math.max(n, m) * 0.45));
  let prev = new Float64Array(m).fill(Infinity);
  let cur = new Float64Array(m).fill(Infinity);
  for (let i = 0; i < n; i++) {
    cur.fill(Infinity);
    const j0 = Math.max(0, Math.floor(i * m / n) - band);
    const j1 = Math.min(m - 1, Math.ceil(i * m / n) + band);
    for (let j = j0; j <= j1; j++) {
      const c = frameDistance(A[i], B[j]);
      cur[j] = c + ((i === 0 && j === 0)
        ? 0
        : Math.min(prev[j] ?? Infinity, cur[j - 1] ?? Infinity, prev[j - 1] ?? Infinity));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m - 1] / (n + m);
}

// Diem khop cau goi: nho la giong. Xet ca doan neu ngan, cua so
// dau cau (cau goi o dau) voi do dai 0,8-1,25 lan mau neu dai.
export function wakeScoreFrames(utterance, template) {
  if (!utterance.length || !template.length) return Infinity;
  const tpl = normalizeSegment(template);
  let best = Infinity;
  if (utterance.length <= template.length * 1.4) {
    best = Math.min(best, dtwDistance(normalizeSegment(utterance), tpl));
  }
  for (const scale of [0.8, 0.9, 1, 1.1, 1.25]) {
    const len = Math.round(template.length * scale);
    if (len < 8) continue;
    for (let s = 0; s <= utterance.length - len; s += 5) {
      const d = dtwDistance(normalizeSegment(utterance.slice(s, s + len)), tpl);
      if (d < best) best = d;
    }
  }
  return best;
}

export function enrollWakeTemplates(wavBuffers = []) {
  const templates = [];
  for (const buf of wavBuffers) {
    const parsed = parseWavPcm(buf);
    if (!parsed.ok) continue;
    const frames = mfccFrames(parsed.samples);
    if (frames.length >= 8) templates.push(frames);
  }
  return templates;
}

// Phat hien cau goi tren mot doan WAV. Mac dinh tat: khong xu ly
// am thanh, khong luu/gui gi, token cho 0. Bat ma chua co mau thi
// bao that. Doan dai hon cau goi (kem lenh/cau khac) tra
// needsAsrConfirm de lop tren nghe xac nhan muc chu truoc khi mo.
export function detectWakeAudio(wavBuffer, { enabled = false, templates = [], threshold = WAKE_THRESHOLD, name = 'CAI' } = {}) {
  const base = {
    enabled: enabled === true, listening: false, name,
    wakePhrases: [`Ê ${name}`, `OK ${name}`],
    preWakeAudioStored: false, preWakeAudioSent: false,
    onDevice: true, waitingTokenCost: 0, threshold,
  };
  if (!base.enabled) return { ...base, processed: false, reason: 'WAKE_DISABLED', indicator: 'Đã tắt micro' };
  if (!templates.length) return { ...base, processed: false, reason: 'NO_WAKE_TEMPLATES', indicator: 'Đã tắt micro', notice: 'Chưa có mẫu câu gọi trên máy, CAI dùng bấm để nói.' };
  const started = Date.now();
  const parsed = parseWavPcm(wavBuffer);
  if (!parsed.ok) return { ...base, processed: true, reason: parsed.reason, indicator: 'Đã tắt micro' };
  const frames = mfccFrames(parsed.samples);
  if (frames.length < 8) return { ...base, processed: true, reason: 'TOO_SHORT', indicator: 'Đã tắt micro', durationSec: parsed.durationSec };
  const score = Math.min(...templates.map((t) => wakeScoreFrames(frames, t)));
  const gate = score <= threshold;
  // WS1039: giao dien gui cua so co dinh 2,5s (40000 mau) nhung
  // cong cu chi mo khi ca doan <=1,45s nen cau goi khong bao gio
  // mo duoc. mfccFrames da cat im lang hai dau (khung 10ms), nen
  // xet do dai tieng noi that: cau goi tron <=1,2s mo ngay; dai
  // hon (cau goi kem lenh) qua xac nhan ASR thay vi bo thang.
  const speechSec = frames.length * 0.01;
  const pure = speechSec <= WAKE_PURE_MAX_SEC;
  const extended = !pure && score <= WAKE_EXTENDED_MAX_SCORE
    && speechSec <= WAKE_EXTENDED_MAX_SEC;
  const strongExtended = extended && score <= WAKE_STRONG_SCORE;
  const needsAsrConfirm = gate && !pure && !strongExtended;
  return {
    ...base, processed: true, gate,
    listening: gate && (pure || strongExtended),
    needsAsrConfirm,
    score: Math.round(score * 1000) / 1000,
    durationSec: Math.round(parsed.durationSec * 100) / 100,
    speechSec: Math.round(speechSec * 100) / 100,
    frames: frames.length, templates: templates.length,
    elapsedMs: Date.now() - started,
    indicator: gate && (pure || strongExtended) ? 'Đang nghe…' : 'Đã tắt micro',
    reason: !gate ? 'NO_WAKE_MATCH' : ((pure || strongExtended) ? 'WAKE_MATCH' : 'WAKE_GATE_ASR_CONFIRM'),
  };
}

// Xac nhan muc chu cho doan dai: chi mo khi ASR nghe dung cau goi
// kem lenh ro rang sau do (wakeWord WS823/844). Doan dai ma ASR
// chi nghe cau goi tron (cat ngan) thi khong mo, tranh nham
// "E cai nghien..." bi nghe cut thanh "E CAI".
export function confirmWakeTranscript(transcript, { name = 'CAI', score = null } = {}) {
  const w = wakeWord({ enabled: true, name }, { transcript: transcript ?? '', confidence: 0.9 });
  const command = String(w.command ?? '').trim();
  const weakScore = typeof score === 'number' && score > WAKE_STRONG_SCORE;
  const listening = w.listening === true && (!weakScore || command.length > 0);
  return {
    listening,
    command: command || null,
    reason: !w.listening ? 'WAKE_NOT_CONFIRMED'
      : (listening ? (command ? 'WAKE_CONFIRMED_WITH_COMMAND' : 'WAKE_CONFIRMED') : 'WAKE_WEAK_SCORE_NO_COMMAND'),
  };
}

function sanitizeWakeName(name) {
  const clean = String(name ?? 'CAI').replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24);
  return clean || 'CAI';
}

// Tong hop mau cau goi ngay tren may: Piper tu nhien + espeak
// Bac/Trung/Nam nam/nu, hai dang "E <ten>"/"OK <ten>". Chi giu
// dac trung MFCC trong bo nho; am thanh mau khong luu ra dia.
export async function synthesizeWakeTemplates({ tools = discoverVoiceTools(), name = 'CAI', env = process.env, runner = null } = {}) {
  const cleanName = sanitizeWakeName(name);
  const phrases = [`Ê ${cleanName}`, `OK ${cleanName}`];
  const voiceSettings = [
    { voiceEngine: 'auto', voiceRate: 1 },
    ...['bac', 'trung', 'nam'].flatMap((region) => ['male', 'female'].map((gender) => ({
      voiceEngine: 'espeak-ng', voiceRegion: region, voiceGender: gender, voiceRate: 1,
    }))),
  ];
  const buffers = []; const sources = [];
  for (const settings of voiceSettings) {
    for (const phrase of phrases) {
      const r = await synthesizeSpeech(phrase, { tools, settings, env, runner });
      if (r.ok) { buffers.push(r.audio); sources.push(`${r.engine}:${r.voiceId}:${phrase}`); }
    }
  }
  return {
    name: cleanName, phrases, templates: enrollWakeTemplates(buffers),
    sources, stored: false, audioSentOut: false, tokenCost: 0,
  };
}

// --- WS850: loc tieng on + nhan dien giong chu may + chong nghe nham ---
// Tat ca tren may, 0 dependency/token. Loc on bang tru pho (spectral
// subtraction) uoc luong nen on tu khung nang luong thap. Ho so giong
// chu may la vector dac trung MFCC trung binh/do lech (24 so), chi
// tao khi nguoi dung tu nguyen ghi mau; khong luu am thanh, khong
// nhan danh nguoi khac (chi phan biet chu may / khong phai), khong
// dung lam xac thuc bao mat. Mac dinh chua co ho so thi chi loc on
// va bao can ghi mau, khong tu suy doan nguoi noi.
export const SPEAKER_MATCH_THRESHOLD = 0.84;
export const SPEAKER_CONFIRM_THRESHOLD = 0.72;

export function encodeWavPcm16(samples, sampleRate = 16000) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] || 0));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34); header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}


// WS1039 VAD thich nghi (nghien cuu Silero/LiveKit/Pipecat
// 2026-12-28): khung 32ms, nguong theo nen on do that thay RMS co
// dinh 0,02 (noi nho bi mat, phong on kich nham), tre hai nguong
// bat/tat, tieng <128ms (tieng dong/ho) khong mo luot, im 512ms
// moi chot cau (cu 768ms), dem truoc 608ms de khong mat dau cau.
// Khi CAI dang noi: 160ms tieng lien tuc thi giam tieng (duck),
// 416ms moi xac nhan ngat loi; ngat gia thi noi tiep sau 800ms yen.
// Day la loi thuan de giao dien dung chung; khong luu/gui am thanh.
export const VOICE_VAD_DEFAULTS = Object.freeze({
  frameMs: 32, prerollMs: 608, minSpeechMs: 128,
  endpointSilenceMs: 512, duckMs: 160, bargeConfirmMs: 416,
  falseBargeResumeMs: 800,
});

export function createAdaptiveVad(options = {}) {
  const cfg = { ...VOICE_VAD_DEFAULTS, ...options };
  let noiseFloor = clampFloor(options.initialNoiseFloor, 0.004);
  let echoFloor = 0.01;
  let state = 'idle'; // idle|maybe|speech|ducked|barged
  let runMs = 0; let silenceMs = 0; let speechMs = 0;
  // 320ms dau mo micro chi do nen on (tru tieng rat to), tranh
  // phong on kich nham truoc khi nen kip hoc. Moi lan CAI bat dau
  // noi, 160ms dau do lai nen vong loa cung cach.
  let calibLeft = 10; let prevTts = false;
  function clampFloor(v, dflt) {
    return Number.isFinite(v) && v > 0 ? Math.min(0.05, Math.max(0.0005, v)) : dflt;
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  function thresholds(ttsSpeaking) {
    if (ttsSpeaking) {
      const on = Math.max(0.028, echoFloor * 1.7);
      return { on, off: Math.max(0.02, echoFloor * 1.25) };
    }
    return { on: Math.max(0.01, noiseFloor * 2.4), off: Math.max(0.007, noiseFloor * 1.6) };
  }
  function push(rms, { ttsSpeaking = false } = {}) {
    const level = Number.isFinite(rms) ? Math.max(0, rms) : 0;
    if (ttsSpeaking && !prevTts && state === 'idle') calibLeft = Math.max(calibLeft, 5);
    prevTts = ttsSpeaking;
    if (calibLeft > 0 && state === 'idle') {
      calibLeft -= 1;
      const loud = ttsSpeaking ? level > Math.max(0.09, echoFloor * 4)
        : level > Math.max(0.06, noiseFloor * 6);
      if (!loud) {
        if (ttsSpeaking) echoFloor = clamp(echoFloor + 0.35 * (level - echoFloor), 0.002, 0.08);
        else noiseFloor = clamp(noiseFloor + 0.35 * (level - noiseFloor), 0.0005, 0.05);
        const th = thresholds(ttsSpeaking);
        return {
          state, event: null, active: false, calibrating: true,
          noiseFloor: Math.round(noiseFloor * 1e5) / 1e5,
          echoFloor: Math.round(echoFloor * 1e5) / 1e5,
          onThreshold: Math.round(th.on * 1e5) / 1e5,
          offThreshold: Math.round(th.off * 1e5) / 1e5,
          speechMs, silenceMs, prerollMs: cfg.prerollMs,
        };
      }
      calibLeft = 0;
    }
    const { on, off } = thresholds(ttsSpeaking);
    let event = null;
    const active = state === 'speech' || state === 'ducked' || state === 'barged'
      ? level > off : level > on;
    if (active) {
      runMs += cfg.frameMs; silenceMs = 0;
      if (state === 'idle') state = 'maybe';
      if (state === 'maybe' && !ttsSpeaking && runMs >= cfg.minSpeechMs) {
        state = 'speech'; speechMs = runMs; event = 'speech-start';
      } else if (state === 'speech') speechMs += cfg.frameMs;
      if (ttsSpeaking && (state === 'maybe' || state === 'ducked')) {
        if (state === 'maybe' && runMs >= cfg.duckMs) { state = 'ducked'; event = 'duck'; }
        else if (state === 'ducked' && runMs >= cfg.bargeConfirmMs) {
          state = 'barged'; speechMs = runMs; event = 'barge-confirm';
        }
      }
    } else {
      silenceMs += cfg.frameMs;
      if (state === 'maybe') { state = 'idle'; runMs = 0; }
      else if (state === 'speech' && silenceMs >= cfg.endpointSilenceMs) {
        event = 'speech-end'; state = 'idle'; runMs = 0; speechMs = 0;
      } else if (state === 'ducked' && silenceMs >= cfg.falseBargeResumeMs) {
        event = 'false-barge-resume'; state = 'idle'; runMs = 0;
      } else if (state === 'barged' && silenceMs >= cfg.endpointSilenceMs) {
        event = 'speech-end'; state = 'idle'; runMs = 0; speechMs = 0;
      }
      // Nen on chi hoc khi yen, khong hoc len tieng noi; nen vong
      // loa chi hoc khi CAI dang noi ma chua bi ngat.
      if (!ttsSpeaking && state === 'idle') {
        const alpha = level < noiseFloor ? 0.2 : 0.03;
        noiseFloor = clamp(noiseFloor + alpha * (level - noiseFloor), 0.0005, 0.05);
      }
      if (ttsSpeaking && state === 'idle') {
        const alpha = level < echoFloor ? 0.2 : 0.05;
        echoFloor = clamp(echoFloor + alpha * (level - echoFloor), 0.002, 0.08);
      }
    }
    return {
      state, event, active,
      noiseFloor: Math.round(noiseFloor * 1e5) / 1e5,
      echoFloor: Math.round(echoFloor * 1e5) / 1e5,
      onThreshold: Math.round(on * 1e5) / 1e5,
      offThreshold: Math.round(off * 1e5) / 1e5,
      speechMs, silenceMs, prerollMs: cfg.prerollMs,
    };
  }
  return { push, reset() { state = 'idle'; runMs = 0; silenceMs = 0; speechMs = 0; } };
}

// Cho chot cau theo chu nghe duoc mot phan: cuoi cau la tu noi/so
// thi nguoi noi thuong noi tiep, cho lau hon; cau hoi/tron thi chot
// nhanh hon. Khong co chu mot phan thi dung moc 512ms.
export function endpointDelayForPartial(partialText) {
  const t = String(partialText ?? '').trim().toLowerCase();
  if (!t) return VOICE_VAD_DEFAULTS.endpointSilenceMs;
  if (/[?？]\s*$/.test(t)) return 400;
  const last = t.replace(/[.!?…]+$/, '').split(/\s+/).pop() ?? '';
  const openEnded = new Set(['và', 'rồi', 'thì', 'là', 'của', 'cho', 'với', 'để', 'mà', 'nhưng', 'hay', 'hoặc', 'số', 'thứ', 'lúc', 'khi', 'nếu', 'vì', 'nên', 'ở', 'trong', 'trên', 'dưới']);
  if (openEnded.has(last) || /\d$/.test(last)) return 900;
  return VOICE_VAD_DEFAULTS.endpointSilenceMs;
}

function frameRmsList(samples, hop = 160) {
  const out = [];
  for (let s = 0; s + hop <= samples.length; s += hop) {
    let e = 0;
    for (let i = 0; i < hop; i++) e += samples[s + i] ** 2;
    out.push(Math.sqrt(e / hop));
  }
  return out;
}

function percentile(sorted, q) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)))];
}

// Do nen on/SNR/VAD cua mot doan mau 16k. SNR uoc luong: khung tieng
// (phan vi 90 RMS) so nen on (phan vi 20). Chi la chi so cong, khong
// phai do phong thu chuan.
export function analyzeVoiceAudio(samples) {
  const rms = frameRmsList(samples);
  if (!rms.length) return { ok: false, reason: 'TOO_SHORT', snrDb: null, segments: [] };
  const sorted = [...rms].sort((a, b) => a - b);
  const noiseRms = Math.max(percentile(sorted, 0.2), 1e-6);
  const speechRms = Math.max(percentile(sorted, 0.9), noiseRms);
  const snrDb = Math.round(20 * Math.log10(speechRms / noiseRms) * 10) / 10;
  const thr = Math.max(noiseRms * 2.2, speechRms * 0.08);
  const raw = [];
  let start = null;
  for (let i = 0; i <= rms.length; i++) {
    const active = i < rms.length && rms[i] > thr;
    if (active && start === null) start = i;
    if (!active && start !== null) { raw.push([start, i]); start = null; }
  }
  // Gop doan cach nhau <0,25s, bo doan <0,18s (tieng dong ngan).
  const merged = [];
  for (const seg of raw) {
    const last = merged[merged.length - 1];
    if (last && seg[0] - last[1] <= 25) last[1] = seg[1];
    else merged.push([...seg]);
  }
  const segments = merged
    .filter(([a, b]) => b - a >= 18)
    .map(([a, b]) => ({
      startSec: Math.round(a * 0.01 * 100) / 100,
      endSec: Math.round(b * 0.01 * 100) / 100,
      startSample: a * 160,
      endSample: Math.min(samples.length, b * 160),
    }));
  return {
    ok: true, snrDb, noiseRms, speechRms,
    speechSec: Math.round(segments.reduce((s, x) => s + x.endSec - x.startSec, 0) * 100) / 100,
    segments,
  };
}

function ifft512(re, im) {
  for (let i = 0; i < 512; i++) im[i] = -im[i];
  fft512(re, im);
  for (let i = 0; i < 512; i++) { re[i] /= 512; im[i] = -im[i] / 512; }
}

// Loc on tru pho: nen on lay tu 20% khung nang luong thap nhat,
// he so giu toi thieu 0,12 de khong cat mat tieng noi (musical
// noise). Tra mau moi + SNR truoc/sau uoc luong tren cung cach do.
export function suppressNoiseSamples(samples, { strength = 1.4, floorGain = 0.12 } = {}) {
  const before = analyzeVoiceAudio(samples);
  const hop = 160; const win = 512;
  if (samples.length < win) return { samples: Float32Array.from(samples), before, after: before, applied: false };
  const frames = [];
  for (let s = 0; s + win <= samples.length; s += hop) frames.push(s);
  const energies = frames.map((s) => {
    let e = 0;
    for (let i = 0; i < win; i++) e += samples[s + i] ** 2;
    return e;
  });
  const order = frames.map((_, i) => i).sort((a, b) => energies[a] - energies[b]);
  const noiseIdx = order.slice(0, Math.max(1, Math.floor(order.length * 0.2)));
  const noiseMag = new Float64Array(257);
  const hann = (i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (win - 1));
  for (const fi of noiseIdx) {
    const re = new Float64Array(512); const im = new Float64Array(512);
    for (let i = 0; i < win; i++) re[i] = samples[frames[fi] + i] * hann(i);
    fft512(re, im);
    for (let k = 0; k <= 256; k++) noiseMag[k] += Math.hypot(re[k], im[k]) / noiseIdx.length;
  }
  const out = new Float32Array(samples.length);
  const norm = new Float32Array(samples.length);
  let prevGain = null;
  for (const s of frames) {
    const re = new Float64Array(512); const im = new Float64Array(512);
    for (let i = 0; i < win; i++) re[i] = samples[s + i] * hann(i);
    fft512(re, im);
    const gains = new Float64Array(257);
    for (let k = 0; k <= 256; k++) {
      const mag = Math.hypot(re[k], im[k]) || 1e-9;
      let g = Math.max(floorGain, 1 - strength * noiseMag[k] / mag);
      if (prevGain) g = 0.55 * g + 0.45 * prevGain[k];
      gains[k] = g;
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < 256) { re[512 - k] *= g; im[512 - k] *= g; }
    }
    prevGain = gains;
    ifft512(re, im);
    for (let i = 0; i < win; i++) {
      out[s + i] += re[i] * hann(i);
      norm[s + i] += hann(i) ** 2;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = norm[i] > 1e-6 ? out[i] / norm[i] : samples[i];
  // Chuan hoa nhe: tranh loc on lam tieng qua nho cho ASR.
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0 && peak < 0.35) {
    const g = Math.min(2.5, 0.5 / peak);
    for (let i = 0; i < out.length; i++) out[i] *= g;
  }
  return { samples: out, before, after: analyzeVoiceAudio(out), applied: true };
}

// Vector giong: MFCC trung binh + do lech, chuan hoa do dai.
// Bo he so dau (lien quan kenh/on) de bot nhay voi mic/phong.
export function speakerEmbedding(samples) {
  const frames = mfccFrames(samples);
  if (frames.length < 12) return null;
  const dims = 11;
  const mean = Array(dims).fill(0); const sd = Array(dims).fill(0);
  for (const f of frames) for (let j = 0; j < dims; j++) mean[j] += f[j + 1] / frames.length;
  for (const f of frames) for (let j = 0; j < dims; j++) sd[j] += (f[j + 1] - mean[j]) ** 2 / frames.length;
  // Cao do (F0 tu tuong quan) + tam pho: tach nguoi noi tot hon
  // MFCC don thuan, nhat la giong cung ho TTS rat giong nhau.
  const f0s = []; const cents = [];
  for (let st = 0; st + 400 <= samples.length; st += 320) {
    let e = 0; for (let i = 0; i < 400; i++) e += samples[st + i] ** 2;
    if (e / 400 < 1e-5) continue;
    let bestLag = 0; let bestCorr = 0;
    for (let lag = 40; lag <= 320; lag++) {
      let c = 0; for (let i = 0; i < 400 - lag; i++) c += samples[st + i] * samples[st + i + lag];
      if (c > bestCorr) { bestCorr = c; bestLag = lag; }
    }
    if (bestLag && bestCorr / e > 0.35) f0s.push(Math.log(16000 / bestLag));
    const re = new Float64Array(512); const im = new Float64Array(512);
    for (let i = 0; i < 400; i++) re[i] = samples[st + i];
    fft512(re, im);
    let num = 0; let den = 0;
    for (let k = 2; k <= 256; k++) { const m = Math.hypot(re[k], im[k]); num += k * m; den += m; }
    if (den > 0) cents.push(Math.log(num / den));
  }
  const med = (a) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0;
  const iqr = (a) => { if (a.length < 4) return 0; const t = [...a].sort((x, y) => x - y); return t[Math.floor(t.length * 0.75)] - t[Math.floor(t.length * 0.25)]; };
  const vec = [
    ...mean.map((v) => v * 0.55),
    ...sd.map((v) => Math.sqrt(v) * 0.4),
    (med(f0s) - 4.9) * 2.2, iqr(f0s) * 1.6,
    (med(cents) - 3.4) * 1.8, iqr(cents) * 1.2,
  ];
  const norm = Math.hypot(...vec) || 1;
  return vec.map((v) => Math.round(v / norm * 1e6) / 1e6);
}

// Ghi mau giong chu may tu cac doan WAV nguoi dung tu nguyen doc.
// Chi tra vector dac trung; am thanh mau khong luu o day.
export function enrollSpeakerProfile(wavBuffers = []) {
  const embeddings = [];
  for (const buf of wavBuffers) {
    const parsed = parseWavPcm(buf);
    if (!parsed.ok) continue;
    const clean = suppressNoiseSamples(parsed.samples).samples;
    const emb = speakerEmbedding(clean);
    if (emb) embeddings.push(emb);
  }
  if (!embeddings.length) return { ok: false, reason: 'NO_SPEAKER_SAMPLE', notice: 'Chưa ghi được mẫu giọng. Bạn đọc một câu dài hơn, gần micro, chỗ yên hơn.' };
  const dims = embeddings[0].length;
  const mean = Array(dims).fill(0);
  for (const e of embeddings) for (let j = 0; j < dims; j++) mean[j] += e[j] / embeddings.length;
  const norm = Math.hypot(...mean) || 1;
  return {
    ok: true,
    profile: {
      version: 1, kind: 'owner-voice-mfcc', dims,
      vector: mean.map((v) => Math.round(v / norm * 1e6) / 1e6),
      samples: embeddings.length, audioStored: false, onDevice: true,
      purpose: 'chi phan biet chu may/khong phai, khong xac thuc bao mat',
    },
  };
}

export function speakerScore(profile, samples) {
  const vec = profile?.vector;
  if (!Array.isArray(vec) || !vec.length) return null;
  const emb = speakerEmbedding(samples);
  if (!emb || emb.length !== vec.length) return null;
  let dot = 0;
  for (let j = 0; j < vec.length; j++) dot += vec[j] * emb[j];
  return Math.round(Math.max(-1, Math.min(1, dot)) * 1000) / 1000;
}

// Tach tieng chu may khoi doan dong nguoi: loc on, cat doan theo
// VAD, cham giong tung doan, chi giu doan giong chu may. Doan
// nguoi khac bi bo truoc khi ASR nghe, tranh nghe nham lenh.
// Chua co ho so: giu tat ca (da loc on) + bao can ghi mau.
export function isolateOwnerSpeech(wavBuffer, {
  profile = null, threshold = SPEAKER_MATCH_THRESHOLD, denoise = true,
} = {}) {
  const parsed = parseWavPcm(wavBuffer);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, audioStored: false, audioSentOut: false };
  const started = Date.now();
  const cleaned = denoise ? suppressNoiseSamples(parsed.samples) : {
    samples: parsed.samples, before: analyzeVoiceAudio(parsed.samples),
    after: analyzeVoiceAudio(parsed.samples), applied: false,
  };
  const analysis = cleaned.after;
  const base = {
    audioStored: false, audioSentOut: false, tokenCost: 0, onDevice: true,
    denoiseApplied: cleaned.applied,
    snrBeforeDb: cleaned.before.snrDb, snrAfterDb: analysis.snrDb,
    durationSec: Math.round(parsed.durationSec * 100) / 100,
  };
  if (!profile?.vector) {
    return {
      ...base, ok: true, ownerFilter: 'no-profile',
      wav: encodeWavPcm16(cleaned.samples),
      segments: analysis.segments.map(({ startSec, endSec }) => ({ startSec, endSec, owner: null, score: null })),
      notice: 'Đã lọc tiếng ồn. Chưa ghi mẫu giọng nên CAI chưa phân biệt được tiếng của bạn với người xung quanh.',
      elapsedMs: Date.now() - started,
    };
  }
  const scored = analysis.segments.map((seg) => {
    const slice = cleaned.samples.subarray(seg.startSample, seg.endSample);
    const score = speakerScore(profile, slice);
    return { ...seg, score, owner: score !== null && score >= threshold };
  });
  const kept = scored.filter((s) => s.owner);
  const publicSegs = scored.map(({ startSec, endSec, score, owner }) => ({ startSec, endSec, score, owner }));
  if (!kept.length) {
    return {
      ...base, ok: false, reason: 'OTHER_SPEAKER_ONLY', ownerFilter: 'owner-only',
      segments: publicSegs, elapsedMs: Date.now() - started,
      notice: 'CAI nghe thấy tiếng người khác, không thấy tiếng của bạn nên không làm theo. Bạn nói gần micro hơn hoặc ghi lại mẫu giọng.',
    };
  }
  const pieces = [];
  for (const seg of kept) {
    if (pieces.length) pieces.push(new Float32Array(1280)); // 80ms im lang
    pieces.push(cleaned.samples.subarray(seg.startSample, seg.endSample));
  }
  const total = pieces.reduce((s, p) => s + p.length, 0);
  const joined = new Float32Array(total);
  let off = 0;
  for (const p of pieces) { joined.set(p, off); off += p.length; }
  const bestScore = Math.max(...kept.map((s) => s.score));
  return {
    ...base, ok: true, ownerFilter: 'owner-only', wav: encodeWavPcm16(joined),
    segments: publicSegs, keptSegments: kept.length,
    droppedSegments: scored.length - kept.length,
    speakerScore: bestScore, elapsedMs: Date.now() - started,
  };
}

// Cong chong nghe nham: lenh rui ro (hoan tac/xoa/gui/tien) hoac
// SNR thap/giong chua chac thi bat xac nhan truoc khi lam.
export function voiceGateDecision({ snrDb = null, speakerScore: score = null, command = null, hasProfile = false } = {}) {
  const intent = command?.intent ?? 'task';
  const risky = ['undo', 'delete', 'send', 'pay'].includes(intent) || command?.needsConfirm === true
    || command?.needsConfirmation === true || command?.risky === true; // WS881: parseVoiceCommand tra needsConfirmation/risky
  const reasons = [];
  if (typeof snrDb === 'number' && snrDb < 6) reasons.push('NOISY');
  // WS881: on TV SNR 0dB lam ASR nghe thanh cau vo nghia (intent
  // task, khong tu khoa nguy hiem) ma cong van proceed. Viec giao
  // bang giong trong on (snrAfter<16) phai xac nhan; lenh co ban
  // an toan (dung/tro giup...) khong bi chan boi muc nay.
  if (typeof snrDb === 'number' && snrDb < 16 && intent === 'task') reasons.push('NOISY_TASK');
  if (hasProfile && (score === null || score < SPEAKER_CONFIRM_THRESHOLD)) reasons.push('SPEAKER_UNCERTAIN');
  if (risky) reasons.push('RISKY_COMMAND');
  // WS881 do that 3 vong: ASR nghe nat tu khoa nguy hiem (xoa het
  // -> "toi huop", tra tien -> "trac dien", ma OTP -> "mang o day")
  // nen cong tu khoa chi chan 5/9. Viec giao bang giong (intent
  // task, co the co side-effect) luon doc lai xac nhan truoc khi
  // lam; lenh co ban an toan (dung/ket qua/tro giup...) di thang.
  if (intent === 'task') reasons.push('VOICE_TASK_CONFIRM');
  return {
    action: reasons.length ? 'confirm' : 'proceed',
    needsConfirm: reasons.length > 0, reasons,
    notice: (reasons.includes('NOISY') || reasons.includes('NOISY_TASK'))
      ? 'Chỗ này ồn, CAI nghe chưa chắc. Bạn xác nhận lại giúp CAI.'
      : (reasons.includes('SPEAKER_UNCERTAIN')
        ? 'CAI chưa chắc đây là tiếng của bạn. Bạn xác nhận lại giúp CAI.'
        : (risky ? 'Việc này cần bạn xác nhận trước khi CAI làm.'
          : (reasons.includes('VOICE_TASK_CONFIRM') ? 'CAI đọc lại việc vừa nghe, bạn xác nhận giúp CAI trước khi làm.' : null))),
  };
}

// Ho so giong chu may luu tren may: chi vector dac trung, file
// 0600 trong thu muc 0700, xoa duoc bat cu luc nao. Khong luu
// am thanh mau, khong gui di dau.
export function speakerProfilePath(dir) { return path.join(dir, 'owner-voice-profile.json'); }
export function saveSpeakerProfile(dir, profile) {
  if (!profile?.vector?.length) return { ok: false, reason: 'NO_PROFILE' };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = speakerProfilePath(dir);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(profile), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { ok: true, stored: 'vector-only', audioStored: false };
}
export function loadSpeakerProfile(dir) {
  try {
    const profile = JSON.parse(fs.readFileSync(speakerProfilePath(dir), 'utf8'));
    if (profile?.kind !== 'owner-voice-mfcc' || !Array.isArray(profile.vector)) return null;
    return profile;
  } catch { return null; }
}
export function deleteSpeakerProfile(dir) {
  try { fs.rmSync(speakerProfilePath(dir), { force: true }); return { ok: true, deleted: true }; }
  catch { return { ok: false, reason: 'DELETE_FAILED' }; }
}
