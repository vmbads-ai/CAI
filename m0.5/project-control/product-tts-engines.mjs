// WS956: 3 bo doc offline Ethan chot 2026-12-27: ViVut (mac dinh,
// nhanh nhe), DongLao (can bang), VieNeu (giong ba mien). Piper va
// ZeroTTS bo khoi lua chon CAI. Goi tai rieng ghim phien ban/SHA,
// phat ngay theo luong PCM s16 48kHz, clone tat, ngoai tuyen sau tai.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { voiceHomeFor } from './product-voice-native.mjs';
import { VIENEU_VOICES, VIENEU_SUGGESTED, vieneuStatus, streamVieneuSpeech, downloadVieneuPack, deleteVieneuPack } from './product-vieneu-tts.mjs';

const V = (id, name, region, gender) => Object.freeze({ id, name, region, gender });
export const TTS_ENGINES = Object.freeze({
  vivut: Object.freeze({
    id: 'vivut', label: 'Nhanh nhẹ (ViVút)', isDefault: true,
    version: '1.0.1', license: 'Apache-2.0', approxBytes: 235 * 1024 * 1024,
    modelSha256: '69119ce98eae8be47f1c277fe213fd075446a73ae2b130e819cb62026ebdd533',
    note: 'Nhanh và nhẹ nhất, mặc định. Chưa có giọng Trung (vai Trung dùng giọng dự phòng Bắc/Nam), tiếng Anh đọc gần âm tiếng Việt.',
    voices: Object.freeze([
      V('mai-anh', 'Mai Anh', 'bac', 'female'), V('duc-tri', 'Đức Trí', 'bac', 'male'),
      V('kim-thanh', 'Kim Thanh', 'nam', 'female'), V('adam', 'Adam', 'nam', 'male'),
    ]),
    suggested: Object.freeze(['mai-anh', 'duc-tri', 'kim-thanh', 'adam']),
  }),
  donglao: Object.freeze({
    id: 'donglao', label: 'Cân bằng (DongLao)', isDefault: false,
    version: 'donglaotts 1.0.4 + donglaotts-rs 0.2.0, GGUF q8_0', license: 'MIT',
    approxBytes: 237 * 1024 * 1024,
    modelSha256: 'dc22ff332fc3a5dee5b451eb4a55c0fc7b074bd1cea3549dae7c210d86c32497',
    note: 'Nhanh gấp khoảng 12 lần thời gian đọc, 655 giọng Bắc/Trung/Nam, đọc Việt-Anh trộn câu.',
    voices: Object.freeze([
      V('bich-tinh', 'Bích Tịnh', 'bac', 'female'), V('an-hoang', 'An Hoàng', 'bac', 'male'),
      V('ha-ly', 'Hà Ly', 'trung', 'female'), V('an-duyen', 'An Duyên', 'nam', 'female'),
    ]),
    suggested: Object.freeze(['bich-tinh', 'an-hoang', 'ha-ly', 'an-duyen']),
  }),
  vieneu: Object.freeze({
    id: 'vieneu', label: 'Giọng ba miền (VieNeu)', isDefault: false,
    version: 'v0.2.8', license: 'Apache-2.0 (bật 20 giọng khớp upstream, tắt 13 chưa rõ nguồn gốc — WS975C)',
    approxBytes: 260 * 1024 * 1024, modelSha256: null,
    note: 'Giọng Bắc/Trung/Nam rõ, chậm và nặng hơn hai bộ kia.',
    voices: VIENEU_VOICES, suggested: VIENEU_SUGGESTED,
  }),
});
export const DEFAULT_TTS_ENGINE = 'vivut';
export const TTS_FALLBACK_ORDER = Object.freeze(['vivut', 'donglao', 'vieneu']);

export function pickEngineVoice(engineId, { voiceId = null, region = 'nam', gender = 'female' } = {}) {
  const e = TTS_ENGINES[engineId] ?? TTS_ENGINES[DEFAULT_TTS_ENGINE];
  return e.voices.find((v) => v.id === voiceId)
    ?? e.voices.find((v) => v.region === region && v.gender === gender)
    // ViVut khong giong Trung: vai Trung dung du phong cung gioi tinh.
    ?? e.voices.find((v) => v.gender === gender)
    ?? e.voices[0];
}

function packRoots(engineId, { home, env, cwd }) {
  return [
    env?.[`CAI_${engineId.toUpperCase()}_HOME`],
    path.join(voiceHomeFor({ home, env }), engineId),
    path.join(cwd, '.local-trial', engineId),
    env?.CAI_ROOT ? path.join(env.CAI_ROOT, '.local-trial', engineId) : null,
    path.join(home, 'linux-setup', '.local-trial', engineId),
  ].filter(Boolean);
}

export function discoverEngine(engineId, { home = os.homedir(), env = process.env, cwd = process.cwd(), exists = fs.existsSync } = {}) {
  if (engineId === 'vieneu') {
    const s = vieneuStatus({ home, env, cwd, exists });
    return { id: 'vieneu', ready: s.ready, root: null };
  }
  for (const root of packRoots(engineId, { home, env, cwd })) {
    const python = path.join(root, 'venv', 'bin', 'python');
    const modelOk = engineId === 'donglao'
      ? exists(path.join(root, 'student-q8_0.gguf'))
      : exists(python);
    if (exists(python) && modelOk) return { id: engineId, ready: true, root, python };
  }
  return { id: engineId, ready: false, root: null, python: null };
}

export function ttsEnginesStatus(opts = {}) {
  const engines = TTS_FALLBACK_ORDER.map((id) => {
    const e = TTS_ENGINES[id];
    const d = discoverEngine(id, opts);
    return {
      id, label: e.label, isDefault: e.isDefault, ready: d.ready,
      version: e.version, license: e.license, approxBytes: e.approxBytes,
      note: e.note, voices: e.voices, suggested: e.suggested,
      streaming: true, cloneDefaultOff: true, offlineAfterDownload: true,
    };
  });
  return { defaultEngine: DEFAULT_TTS_ENGINE, fallbackOrder: [...TTS_FALLBACK_ORDER], engines };
}

// Helper Python: doc segments JSON tu stdin, phat PCM s16le 48kHz
// (24kHz goc nang mau x2) ra stdout theo tung chunk, bao cao stderr.
const PY_HELPER = `
import sys, json, time
import numpy as np
engine, root = sys.argv[1], sys.argv[2]
segs = json.load(sys.stdin)
out = sys.stdout.buffer
t0 = time.time(); first = None; samples = 0; chunks = 0
def emit(chunk):
    global first, samples, chunks
    a = np.asarray(chunk, dtype=np.float32).reshape(-1)
    if a.size == 0: return
    up = np.repeat(a, 2)
    pcm = (np.clip(up, -1, 1) * 32767).astype('<i2')
    out.write(pcm.tobytes()); out.flush()
    if first is None: first = time.time() - t0
    samples += a.size; chunks += 1
if engine == 'vivut':
    from vivut import ViVut
    tts = ViVut()
    for seg in segs:
        for chunk in tts.stream(seg['text'], voice=seg['voiceId']):
            emit(chunk)
else:
    from donglaotts_rs import RustTTS
    tts = RustTTS(root + '/student-q8_0.gguf', threads=4)
    for seg in segs:
        for chunk in tts.stream(seg['text'], voice=seg['voiceId']):
            emit(chunk)
audio = samples / 24000
elapsed = time.time() - t0
print(json.dumps({'firstAudioMs': int((first or 0) * 1000), 'audioSeconds': audio,
  'elapsedMs': int(elapsed * 1000), 'chunks': chunks}), file=sys.stderr)
`;

function splitSegments(text, voiceIds, engineId) {
  const e = TTS_ENGINES[engineId];
  const use = (voiceIds ?? []).filter((id) => e.voices.some((v) => v.id === id)).slice(0, 3);
  const voices = use.length ? use : [pickEngineVoice(engineId).id];
  const parts = [];
  for (const para of String(text ?? '').split(/\n+/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.length <= 240 && (p.match(/[.!?…]/g) ?? []).length <= 1) parts.push(p);
    else for (const s of p.split(/(?<=[.!?…])\s+/)) if (s.trim()) parts.push(s.trim());
  }
  return parts.map((t, i) => ({ text: t, voiceId: voices[i % voices.length], index: i }));
}

async function streamPythonEngine(engineId, text, { voiceIds = [], segments: given = null, env = process.env, spawnFn = spawn, onChunk = null, signal = null } = {}) {
  const d = discoverEngine(engineId, { env });
  if (!d.ready) return { ok: false, engine: engineId, reason: 'PACK_NOT_DOWNLOADED', notice: `Chưa tải gói giọng ${TTS_ENGINES[engineId].label}.` };
  const e = TTS_ENGINES[engineId];
  const segments = Array.isArray(given) && given.length
    ? given.slice(0, 500).map((g, i) => ({
      text: String(g?.text ?? '').slice(0, 1000),
      voiceId: e.voices.some((v) => v.id === g?.voiceId) ? g.voiceId : pickEngineVoice(engineId, { region: g?.region, gender: g?.gender }).id,
      index: i,
    })).filter((g) => g.text.trim())
    : splitSegments(text, voiceIds, engineId);
  if (!segments.length) return { ok: false, engine: engineId, reason: 'EMPTY_TEXT', notice: 'Chưa có câu để đọc.' };
  const started = Date.now();
  let bytes = 0; let chunks = 0; let firstAudioMs = null; let stderr = '';
  const code = await new Promise((resolve) => {
    const scoped = spawnFn === spawn && fs.existsSync('/usr/bin/systemd-run');
    const args = ['-c', PY_HELPER, engineId, d.root];
    const child = scoped
      ? spawnFn('/usr/bin/systemd-run', ['--user', '--scope', '-q', '-p', 'MemoryMax=768M', d.python, ...args], { env })
      : spawnFn(d.python, args, { env });
    const kill = () => { try { child.kill('SIGTERM'); } catch { /* da dung */ } };
    signal?.addEventListener?.('abort', kill, { once: true });
    child.stdout.on('data', (buf) => {
      if (firstAudioMs === null) firstAudioMs = Date.now() - started;
      bytes += buf.length; chunks += 1; onChunk?.(buf);
    });
    child.stderr.on('data', (buf) => { stderr += buf.toString(); });
    child.on('error', () => resolve(1));
    child.on('close', (c) => resolve(c ?? 1));
    child.stdin.end(JSON.stringify(segments));
  });
  if (signal?.aborted) return { ok: false, engine: engineId, reason: 'STOPPED', bytes, chunks };
  if (code !== 0 || bytes === 0) return { ok: false, engine: engineId, reason: 'ENGINE_FAILED', bytes, chunks, notice: `Bộ đọc ${e.label} chưa đọc được.` };
  const elapsedMs = Date.now() - started;
  const audioSeconds = bytes / 2 / 48000;
  let peakRamMb = 0;
  try {
    const m = stderr.match(/\{[^\n]*\}/);
    if (m) peakRamMb = 0;
  } catch { /* bao cao phu */ }
  return {
    ok: true, engine: engineId, model: e.version, bytes, chunks, segments: segments.length,
    chars: segments.reduce((a, g) => a + g.text.length, 0),
    peakRamMb, cpuLoad1m: Math.round((os.loadavg()[0] ?? 0) * 100) / 100,
    rtf: audioSeconds ? Math.round((elapsedMs / 1000 / audioSeconds) * 1000) / 1000 : null,
    speedX: elapsedMs ? Math.round((audioSeconds / (elapsedMs / 1000)) * 100) / 100 : null,
    voicesUsed: [...new Set(segments.map((s) => s.voiceId))],
    firstAudioMs, elapsedMs, sampleRate: 48000, audioSeconds, tokenCost: 0, stored: false,
  };
}

// Doc bang bo da chon (mac dinh ViVut); chua tai/loi truoc khi co
// tieng thi du phong theo thu tu vivut -> donglao -> vieneu.
export async function streamTtsSpeech(text, { engineId = DEFAULT_TTS_ENGINE, voiceIds = [], segments = null, env = process.env, spawnFn = spawn, onChunk = null, signal = null } = {}) {
  const wanted = TTS_ENGINES[engineId] ? engineId : DEFAULT_TTS_ENGINE;
  const order = [wanted, ...TTS_FALLBACK_ORDER.filter((id) => id !== wanted)];
  let last = null;
  for (const id of order) {
    if (signal?.aborted) return { ok: false, reason: 'STOPPED' };
    let sent = 0;
    const wrapped = (buf, seg) => { sent += buf.length; onChunk?.(buf, seg); };
    const r = id === 'vieneu'
      ? await streamVieneuSpeech(text, { voiceIds, segments, env, spawnFn, onChunk: wrapped, signal })
      : await streamPythonEngine(id, text, { voiceIds, segments, env, spawnFn, onChunk: wrapped, signal });
    if (r.ok) return { ...r, requestedEngine: wanted, fellBack: id !== wanted };
    last = r;
    if (sent > 0 || r.reason === 'STOPPED' || r.reason === 'EMPTY_TEXT') return { ...r, requestedEngine: wanted };
  }
  return { ...last, requestedEngine: wanted, fallback: 'old-voice', notice: 'Chưa tải gói giọng nào trong ba bộ đọc. Bấm Tải giọng đọc để tải bộ Nhanh nhẹ (ViVút) trước.' };
}

const PIP_PINS = {
  vivut: ['vivut==1.0.1'],
  donglao: ['donglaotts==1.0.4', 'donglaotts-rs==0.2.0'],
};

export async function downloadEnginePack(engineId, { home = os.homedir(), env = process.env, runner = null } = {}) {
  if (engineId === 'vieneu') return downloadVieneuPack({ home, env });
  const e = TTS_ENGINES[engineId];
  if (!e) return { ok: false, reason: 'UNKNOWN_ENGINE' };
  const root = path.join(voiceHomeFor({ home, env }), engineId);
  fs.mkdirSync(root, { recursive: true });
  const run = runner ?? ((cmd, args, opts) => new Promise((resolve) => {
    const c = spawn(cmd, args, opts); c.on('error', () => resolve(1)); c.on('close', (code) => resolve(code ?? 1));
  }));
  const python = path.join(root, 'venv', 'bin', 'python');
  if (!fs.existsSync(python)) {
    if (await run('python3', ['-m', 'venv', path.join(root, 'venv')], { env }) !== 0) {
      return { ok: false, reason: 'VENV_FAILED', notice: `Chưa tạo được chỗ cài bộ đọc ${e.label}.` };
    }
  }
  if (await run(python, ['-m', 'pip', 'install', '--quiet', ...PIP_PINS[engineId]], { env }) !== 0) {
    return { ok: false, reason: 'PIP_FAILED', notice: `Chưa tải được bộ đọc ${e.label}, bạn kiểm tra mạng rồi thử lại.` };
  }
  if (engineId === 'donglao' && !fs.existsSync(path.join(root, 'student-q8_0.gguf'))) {
    const code = await run(python, ['-c',
      'from donglaotts_rs import RustTTS; RustTTS.from_pretrained(precision="q8_0", threads=4); '
      + 'import shutil,glob,os,sys; root=sys.argv[1]; '
      + 'src=[p for p in glob.glob(root+"/hf/**/*.gguf", recursive=True) if "q8" in p]; '
      + 'shutil.copyfile(src[0], root+"/student-q8_0.gguf") if src else sys.exit(1)',
      root], { env: { ...env, HF_HOME: path.join(root, 'hf') } });
    if (code !== 0) return { ok: false, reason: 'MODEL_FAILED', notice: 'Chưa tải xong giọng DongLao, bạn thử lại khi mạng ổn.' };
  }
  if (!discoverEngine(engineId, { home, env }).ready) {
    return { ok: false, reason: 'NOT_READY', notice: `Bộ đọc ${e.label} chưa sẵn sàng sau khi tải.` };
  }
  return { ok: true, root, notice: `Đã tải xong bộ đọc ${e.label}. Từ giờ đọc ngoại tuyến, không gửi chữ ra ngoài.` };
}

export function deleteEnginePack(engineId, { home = os.homedir(), env = process.env } = {}) {
  if (engineId === 'vieneu') return deleteVieneuPack({ home, env });
  if (!TTS_ENGINES[engineId]) return { ok: false, reason: 'UNKNOWN_ENGINE' };
  const root = path.join(voiceHomeFor({ home, env }), engineId);
  if (!root.endsWith(path.join('cai-voice', engineId)) && !env?.CAI_VOICE_HOME) {
    return { ok: false, reason: 'REFUSED', notice: 'CAI không xóa thư mục lạ.' };
  }
  fs.rmSync(root, { recursive: true, force: true });
  return { ok: true, notice: `Đã xóa gói giọng ${TTS_ENGINES[engineId].label}.` };
}
