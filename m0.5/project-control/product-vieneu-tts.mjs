// WS952: VieNeu-TTS-Rust giong Viet tren may, goi tai rieng tuy chon.
// Ethan nghe thu dat (streaming + 3 giong luan phien) 2026-12-27.
// Ghim v0.2.8/commit/SHA, model q8, clone TAT mac dinh (khong tai
// tai nguyen clone, khong lenh clone trong CAI). Code Apache-2.0,
// model pnnbao-ump/VieNeu-TTS-v3-Turbo Apache-2.0. WS975C: chi bat
// 20 giong khop ten preset upstream (consent theo model card, cho
// hash-check embedding truoc phat hanh); 13 giong chi ban Rust co
// chua ro provenance/consent -> TAT, khong hien picker/phan vai.
// Khong dong goi vao ban chinh (~260MB),
// tai tu nguon chinh thuc khi nguoi dung bam, ngoai tuyen sau tai.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { voiceHomeFor } from './product-voice-native.mjs';

export const VIENEU_PIN = Object.freeze({
  version: 'v0.2.8',
  commit: 'ce1050160097a3ce7b9dddb4010910bd7901f3fb',
  asset: 'vieneu-linux-x86_64.tar.gz',
  url: 'https://github.com/vuisme/VieNeu-TTS-Rust/releases/download/v0.2.8/vieneu-linux-x86_64.tar.gz',
  sha256: '1388cd14ff746dd03c66ecc4c476dfe82ece663bac98a085bf3e64e357c6e9b0',
  model: 'q8',
  modelId: 'pnnbao-ump/VieNeu-TTS-v3-Turbo',
  modelSha256: 'a60569e5d7dd6f24cbb7bb2e7c472bb988ad19563a4e78f0cc67cc53fd189bb4',
  approxBytes: 260 * 1024 * 1024,
  sampleRate: 48000,
  cloneDefaultOff: true,
});

// 33 giong preset catalog Rust v0.2.8 (vung/gioi tinh nguyen catalog).
const V = (id, name, region, gender) => Object.freeze({ id, name, region, gender });
export const VIENEU_CATALOG_VOICES = Object.freeze([
  V('adam_bua', 'Adam bựa', 'bac', 'male'), V('thien_minh', 'Thiện Minh', 'bac', 'male'),
  V('hai_dang', 'Hải Đăng', 'bac', 'male'), V('thien_tam_duc', 'Thiền Tâm Đức', 'bac', 'male'),
  V('huu_duc', 'Hữu Đức', 'bac', 'male'), V('minh_duc', 'Minh Đức', 'bac', 'male'),
  V('pham_tuyen', 'Phạm Tuyên', 'bac', 'male'), V('quang_minh', 'Quang Minh', 'bac', 'male'),
  V('quoc_tuan', 'Quốc Tuấn', 'bac', 'male'), V('thanh_binh', 'Thanh Bình', 'bac', 'male'),
  V('tien_dat', 'Tiến Đạt', 'bac', 'male'), V('xuan_vinh', 'Xuân Vĩnh', 'bac', 'male'),
  V('truc_ly', 'Trúc Ly', 'bac', 'female'), V('mai_anh', 'Mai Anh', 'bac', 'female'),
  V('ngoc_huyen', 'Ngọc Huyền', 'bac', 'female'), V('bao_trang', 'Bảo Trang', 'bac', 'female'),
  V('ha_my', 'Hà My', 'bac', 'female'), V('mai_chi', 'Mai Chi', 'bac', 'female'),
  V('ngoc_linh', 'Ngọc Linh', 'bac', 'female'), V('quynh_anh', 'Quỳnh Anh', 'bac', 'female'),
  V('doan_trang', 'Đoan Trang', 'bac', 'female'),
  V('quang_son', 'Quang Sơn', 'trung', 'male'), V('ngoc_tran', 'Ngọc Trân', 'trung', 'female'),
  V('adam', 'Adam', 'nam', 'male'), V('gia_huy', 'Gia Huy', 'nam', 'male'),
  V('minh_triet', 'Minh Triết', 'nam', 'male'), V('thai_son', 'Thái Sơn', 'nam', 'male'),
  V('duc_tri', 'Đức Trí', 'nam', 'male'),
  V('thuy_dung', 'Thùy Dung', 'nam', 'female'), V('kim_oanh', 'Kim Oanh', 'nam', 'female'),
  V('kim_thanh', 'Kim Thanh', 'nam', 'female'), V('my_duyen', 'Mỹ Duyên', 'nam', 'female'),
  V('thuc_doan', 'Thục Đoan', 'nam', 'female'),
]);
// WS975C allowlist fail-closed: 20 giong khop ten 23 preset upstream
// pnnbao-ump/VieNeu-TTS-v3-Turbo (Apache-2.0, consent theo model card).
// Khop ten chua chac cung embedding: truoc phat hanh phai hash-check
// voices_v3_turbo.json upstream vs catalog Rust v0.2.8, lech thi tat.
export const VIENEU_ALLOWLIST = Object.freeze([
  'mai_anh', 'minh_duc', 'ngoc_huyen', 'ngoc_linh', 'pham_tuyen',
  'quynh_anh', 'thanh_binh', 'truc_ly', 'xuan_vinh', 'doan_trang',
  'ngoc_tran', 'quang_son', 'adam', 'kim_thanh', 'minh_triet',
  'my_duyen', 'thai_son', 'thuy_dung', 'thuc_doan', 'duc_tri',
]);
const ALLOW = new Set(VIENEU_ALLOWLIST);
export const VIENEU_VOICES = Object.freeze(
  VIENEU_CATALOG_VOICES.filter((v) => ALLOW.has(v.id))
    .map((v) => Object.freeze({ ...v, enabled: true, license: 'Apache-2.0', provenance: 'upstream-preset-name-match' })),
);
// 13 giong chi ban Rust co: chua ro nguon goc/giay phep/consent -> tat,
// khong hien trong picker, khong phan vai Doc sach, khong goi y. Mo lai
// chi khi co provenance+consent tung giong hoac hash khop preset upstream.
export const VIENEU_DISABLED_VOICES = Object.freeze(
  VIENEU_CATALOG_VOICES.filter((v) => !ALLOW.has(v.id))
    .map((v) => Object.freeze({ ...v, enabled: false, reason_vi: 'Chưa rõ nguồn gốc/giấy phép — tạm tắt' })),
);
// ~6 giong goi y can bang mien/gioi tinh, chi trong allowlist (WS975C
// bo hai_dang/gia_huy chua ro provenance khoi goi y).
export const VIENEU_SUGGESTED = Object.freeze(['minh_duc', 'truc_ly', 'quang_son', 'ngoc_tran', 'thai_son', 'thuy_dung']);

export function pickVieneuVoice({ voiceId = null, region = 'nam', gender = 'female' } = {}) {
  return VIENEU_VOICES.find((v) => v.id === voiceId)
    ?? VIENEU_VOICES.find((v) => v.region === region && v.gender === gender)
    ?? VIENEU_VOICES.find((v) => v.id === 'thuy_dung');
}

// Chia doan khong rot/trung: doan ngan giu nguyen, doan dai chia cau.
export function splitVieneuSegments(text, voiceIds = []) {
  const voices = (Array.isArray(voiceIds) ? voiceIds : []).filter((id) => VIENEU_VOICES.some((v) => v.id === id)).slice(0, 3);
  const use = voices.length ? voices : ['thuy_dung'];
  const parts = [];
  for (const para of String(text ?? '').split(/\n+/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.length <= 240 && (p.match(/[.!?…]/g) ?? []).length <= 1) parts.push(p);
    else for (const s of p.split(/(?<=[.!?…])\s+/)) if (s.trim()) parts.push(s.trim());
  }
  return parts.map((t, i) => ({ text: t, voiceId: use[i % use.length], index: i }));
}

function packAt(root, exists) {
  const bin = path.join(root, 'vieneu-linux-x86_64', 'vieneu');
  const home = path.join(root, 'home');
  const model = path.join(home, 'models', 'vieneu-tts-v3-turbo', 'gguf', 'vieneu-v3-turbo-q8_0.gguf');
  return exists(bin) && exists(model) ? { root, bin, home, model } : null;
}

export function discoverVieneu({ home = os.homedir(), env = process.env, cwd = process.cwd(), exists = fs.existsSync } = {}) {
  const installRoot = path.join(voiceHomeFor({ home, env }), 'vieneu');
  const candidates = [
    env?.CAI_VIENEU_HOME, installRoot,
    path.join(cwd, '.local-trial', 'vieneu-rust'),
    env?.CAI_ROOT ? path.join(env.CAI_ROOT, '.local-trial', 'vieneu-rust') : null,
    path.join(home, 'linux-setup', '.local-trial', 'vieneu-rust'),
  ].filter(Boolean);
  for (const root of candidates) {
    const found = packAt(root, exists);
    if (found) return { ...found, installRoot, ready: true };
  }
  return { root: null, bin: null, home: null, model: null, installRoot, ready: false };
}

export function vieneuStatus(opts = {}) {
  const d = discoverVieneu(opts);
  return {
    ready: d.ready, version: VIENEU_PIN.version, commit: VIENEU_PIN.commit,
    approxBytes: VIENEU_PIN.approxBytes, offlineAfterDownload: true,
    cloneDefaultOff: true, streaming: true, enhancedGatedExcluded: true, voicesProvenance: "WS975C: bat 20 giong khop ten preset upstream Apache-2.0/consent theo model card (cho hash-check embedding truoc phat hanh); tat 13 giong chi ban Rust co chua ro nguon goc/giay phep", disabledVoices: VIENEU_DISABLED_VOICES, sampleRate: VIENEU_PIN.sampleRate,
    voices: VIENEU_VOICES, suggested: VIENEU_SUGGESTED,
    notice: d.ready
      ? 'Giọng VieNeu đã sẵn sàng trên máy, đọc phát ngay và dùng ngoại tuyến. Chỉ bật 20 giọng khớp danh sách gốc; 13 giọng chưa rõ nguồn gốc/giấy phép đã tạm tắt.'
      : 'Chưa tải gói giọng VieNeu (khoảng 260 MB). Tải xong dùng ngoại tuyến; chưa tải thì CAI dùng giọng cũ.',
  };
}

// Stream PCM s16 48kHz mono theo tung doan, luan phien 1-3 giong.
// onChunk(Buffer) duoc goi ngay khi co tieng dau. signal huy -> giet tien trinh.
export async function streamVieneuSpeech(text, { voiceIds = [], segments: givenSegments = null, tools = null, env = process.env, spawnFn = spawn, onChunk = null, signal = null } = {}) {
  const d = tools ?? discoverVieneu({ env });
  if (!d.ready) return { ok: false, reason: 'VIENEU_NOT_DOWNLOADED', fallback: 'old-voice', notice: vieneuStatus({ env }).notice };
  const segments = Array.isArray(givenSegments) && givenSegments.length
    ? givenSegments.slice(0, 500).map((g, i) => ({ text: String(g?.text ?? '').slice(0, 1000), voiceId: VIENEU_VOICES.some((v) => v.id === g?.voiceId) ? g.voiceId : 'thuy_dung', index: i })).filter((g) => g.text.trim())
    : splitVieneuSegments(text, voiceIds);
  if (!segments.length) return { ok: false, reason: 'EMPTY_TEXT', fallback: 'text', notice: 'Chưa có câu để đọc.' };
  const started = Date.now();
  let bytes = 0; let chunks = 0; let firstAudioMs = null;
  let peakRamMb = 0;
  const ramTimer = setInterval(() => {
    try {
      for (const pid of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(pid)) continue;
        try {
          if (fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim() !== 'vieneu') continue;
          const m = fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmRSS:\s*(\d+) kB/);
          if (m) peakRamMb = Math.max(peakRamMb, Math.round(Number(m[1]) / 1024));
        } catch { /* tien trinh vua thoat */ }
      }
    } catch { /* khong co /proc */ }
  }, 100);
  ramTimer.unref?.();
  for (const seg of segments) {
    if (signal?.aborted) return { ok: false, reason: 'STOPPED', bytes, chunks, segments: segments.length };
    const code = await new Promise((resolve) => {
      // Monitor gioi han RAM 128M, VieNeu dinh ~438MB: chay scope rieng 768M nhu Piper/whisper.
      const scoped = spawnFn === spawn && fs.existsSync('/usr/bin/systemd-run');
      const child = scoped
        ? spawnFn('/usr/bin/systemd-run', ['--user', '--scope', '-q', '-p', 'MemoryMax=768M', d.bin, 'stream', '--raw-stdout', '--model', 'q8', '-v', seg.voiceId, '-t', seg.text], { env: { ...env, VIENEU_HOME: d.home } })
        : spawnFn(d.bin, ['stream', '--raw-stdout', '--model', 'q8', '-v', seg.voiceId, '-t', seg.text], { env: { ...env, VIENEU_HOME: d.home } });
      const kill = () => { try { child.kill('SIGTERM'); } catch { /* da dung */ } };
      signal?.addEventListener?.('abort', kill, { once: true });
      child.stdout.on('data', (buf) => {
        if (firstAudioMs === null) firstAudioMs = Date.now() - started;
        bytes += buf.length; chunks += 1; onChunk?.(buf, seg);
      });
      child.on('error', () => resolve(1));
      child.on('close', (c) => resolve(c ?? 1));
    });
    if (signal?.aborted) return { ok: false, reason: 'STOPPED', bytes, chunks, segments: segments.length };
    if (code !== 0 || bytes === 0) {
      return { ok: false, reason: 'VIENEU_FAILED', fallback: 'old-voice', bytes, chunks, notice: 'Giọng VieNeu chưa đọc được, CAI dùng giọng cũ.' };
    }
  }
  clearInterval(ramTimer);
  const elapsedMs = Date.now() - started;
  const audioSeconds = bytes / 2 / VIENEU_PIN.sampleRate;
  return {
    ok: true, engine: 'vieneu', model: VIENEU_PIN.model, bytes, chunks, segments: segments.length,
    chars: segments.reduce((a, g) => a + g.text.length, 0),
    peakRamMb, cpuLoad1m: Math.round((os.loadavg()[0] ?? 0) * 100) / 100,
    rtf: audioSeconds ? Math.round((elapsedMs / 1000 / audioSeconds) * 1000) / 1000 : null,
    speedX: elapsedMs ? Math.round((audioSeconds / (elapsedMs / 1000)) * 100) / 100 : null,
    voicesUsed: [...new Set(segments.map((s) => s.voiceId))],
    firstAudioMs, elapsedMs, sampleRate: VIENEU_PIN.sampleRate,
    audioSeconds, tokenCost: 0, stored: false,
  };
}

// Tai goi giong tu nguon chinh thuc, kiem SHA truoc khi giai nen.
// Khong tai tai nguyen clone. fetchFn/runner tiem duoc de test.
export async function downloadVieneuPack({ home = os.homedir(), env = process.env, fetchFn = fetch, runner = null } = {}) {
  const root = path.join(voiceHomeFor({ home, env }), 'vieneu');
  fs.mkdirSync(root, { recursive: true });
  const tarball = path.join(root, VIENEU_PIN.asset);
  const res = await fetchFn(VIENEU_PIN.url);
  if (!res?.ok) return { ok: false, reason: 'DOWNLOAD_FAILED', notice: 'Chưa tải được gói giọng, bạn kiểm tra mạng rồi thử lại. CAI vẫn dùng giọng cũ.' };
  const buf = Buffer.from(await res.arrayBuffer());
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (sha !== VIENEU_PIN.sha256) return { ok: false, reason: 'SHA_MISMATCH', notice: 'Gói giọng tải về không khớp mã kiểm tra, CAI đã bỏ và vẫn dùng giọng cũ.' };
  fs.writeFileSync(tarball, buf);
  const run = runner ?? ((cmd, args, opts) => new Promise((resolve) => {
    const c = spawn(cmd, args, opts); c.on('error', () => resolve(1)); c.on('close', (code) => resolve(code ?? 1));
  }));
  if (await run('tar', ['-xzf', tarball, '-C', root], { env }) !== 0) {
    return { ok: false, reason: 'EXTRACT_FAILED', notice: 'Chưa mở được gói giọng, CAI vẫn dùng giọng cũ.' };
  }
  const bin = path.join(root, 'vieneu-linux-x86_64', 'vieneu');
  const packHome = path.join(root, 'home');
  fs.mkdirSync(packHome, { recursive: true });
  const code = await run(bin, ['download', '--model', 'q8', '--home', packHome], { env: { ...env, VIENEU_HOME: packHome } });
  if (code !== 0 || !discoverVieneu({ home, env }).ready) {
    return { ok: false, reason: 'MODEL_DOWNLOAD_FAILED', notice: 'Chưa tải xong giọng đọc, bạn thử lại khi mạng ổn. CAI vẫn dùng giọng cũ.' };
  }
  return { ok: true, root, notice: 'Đã tải xong gói giọng VieNeu. Từ giờ đọc ngoại tuyến, không gửi chữ ra ngoài.' };
}

export function deleteVieneuPack({ home = os.homedir(), env = process.env } = {}) {
  const root = path.join(voiceHomeFor({ home, env }), 'vieneu');
  // Chi xoa dung thu muc goi giong cua CAI, khong xoa noi khac.
  if (!root.endsWith(path.join('cai-voice', 'vieneu')) && !env?.CAI_VOICE_HOME) {
    return { ok: false, reason: 'REFUSED', notice: 'CAI không xóa thư mục lạ.' };
  }
  fs.rmSync(root, { recursive: true, force: true });
  return { ok: true, notice: 'Đã xóa gói giọng VieNeu. CAI dùng lại giọng cũ; muốn nghe VieNeu thì tải lại.' };
}
