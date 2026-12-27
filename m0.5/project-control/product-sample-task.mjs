// WS815: viec mau tron vong qua OpenCode model free mac dinh, khong key.
// Du lieu cong khai co dinh (khong nhan du lieu nguoi dung), HOME cach ly
// trong (khong key rieng), verifier doc lap tat dinh, het quota thi dung
// an toan bao binh dan, khong paid fallback. REUSE quotaNotice/stripAccents.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { quotaNotice, stripAccents } from './product-onboarding.mjs';

export const DEFAULT_FREE_MODEL = 'opencode/deepseek-v4.1-flash-free';
// Chi model free mac dinh cua OpenCode; model/key nguoi dung tu them sau
// khong nam trong duong viec mau nay.
export function isDefaultFreeModel(model = '') {
  return /^opencode\/[a-z0-9._-]*free[a-z0-9._-]*$/i.test(String(model).trim());
}

export const SAMPLE_TASK = {
  id: 'may-tinh-cham',
  title: 'Máy tính chậm, lập kế hoạch kiểm tra an toàn',
  dataClass: 'public',
  prompt: 'Trả lời tiếng Việt bình dân, đúng 4 dòng, mỗi dòng một câu ngắn, bắt đầu đúng như sau: '
    + '"1. Kiểm tra: ..." kế hoạch kiểm tra máy tính chậm an toàn cho người mới; '
    + '"2. Sao lưu: ..." sao lưu trước khi thay đổi; "3. Làm từng bước: ..." làm từng bước một; '
    + '"4. Kiểm chứng: ..." kiểm chứng kết quả. Không hỏi thêm, không dùng thuật ngữ khó.',
};

const SECRET_RE = /\b(sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b|\bCANARY[-_][A-Za-z0-9_-]+\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{20,}\b|\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|(api[_-]?key|token|secret|password|mật khẩu)\s*[:=]\s*\S+|(password|mật khẩu)\s+(la|là|is)\s+\S{6,}/i; // WS855 dong bo mau secret

// Verifier doc lap: khong hoi model, kiem tra tat dinh tren ket qua.
export function verifySampleOutput(text = '') {
  const clean = String(text).replace(/\x1b\[[0-9;]*m/g, '').trim();
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  const numbered = lines.filter((l) => /^[1-4][.)]\s+\S/.test(l));
  const plain = stripAccents(clean);
  const checks = [
    ['Đủ 4 dòng đánh số', numbered.length >= 4],
    ['Có bước kiểm tra', /kiem tra/.test(plain)],
    ['Có sao lưu trước khi thay đổi', /(sao luu|luu lai|ban sao)/.test(plain)],
    ['Có kiểm chứng kết quả', /(kiem chung|kiem tra lai|so sanh ket qua|chay thu lai)/.test(plain)],
    ['Không chứa mật khẩu/chìa khóa', !SECRET_RE.test(clean)],
    ['Độ dài vừa phải, dễ đọc', clean.length >= 80 && clean.length <= 4000],
  ];
  return {
    ok: checks.every(([, ok]) => ok),
    checks: checks.map(([label, ok]) => `${ok ? 'Đạt' : 'Chưa đạt'}: ${label}`),
    sha256: createHash('sha256').update(clean).digest('hex'),
    text: clean,
  };
}

export function classifySampleFailure(message = '') {
  const m = String(message).toLowerCase();
  // WS961 P1: thieu OpenCode truoc day roi vao thong bao chung, mat
  // nguyen nhan goc. Nhan dien ca loi spawn ENOENT lan thong bao
  // "khong tim thay OpenCode dang tin" cua resolveOpenCodeBin.
  if (/opencode/.test(m) && /(not found|enoent|không tìm thấy|chưa cài|đáng tin|command not found)/.test(m)) {
    return { status: 'failed', paidFallback: false, reason: 'OPENCODE_MISSING',
      notice: 'Máy chưa có OpenCode đáng tin để chạy việc mẫu nên CAI dừng an toàn, không sửa gì trên máy. Bạn cài OpenCode chính thức rồi mở lại CAI; CAI không xin chìa khóa và không chuyển sang model trả tiền.' };
  }
  if (/\bnpm\b/.test(m) && /(not found|enoent|command not found|không tìm thấy)/.test(m)) {
    return { status: 'failed', paidFallback: false, reason: 'NPM_MISSING',
      notice: 'Máy chưa có npm (công cụ đi kèm Node.js để mở CAI bằng lệnh npm). Bạn cài Node.js bản LTS từ trang chính thức nodejs.org (npm đi kèm sẵn, không cài npm riêng từ nguồn lạ), đóng mở lại cửa sổ lệnh rồi thử lại.' };
  }
  if (/\bgit\b/.test(m) && /(not found|enoent|command not found|không tìm thấy)/.test(m)) {
    return { status: 'failed', paidFallback: false, reason: 'GIT_MISSING',
      notice: 'Máy chưa có Git (công cụ tải bản sao chương trình). Bạn không cần Git nếu dùng gói CAI đóng sẵn dạng file nén; muốn tải bằng Git thì cài Git chính thức một lần rồi thử lại.' };
  }
  if (/eacces|eperm|permission denied/.test(m)) {
    return { status: 'failed', paidFallback: false, reason: 'PERMISSION_DENIED',
      notice: 'CAI chưa được phép đọc/ghi ở chỗ cần thiết nên đã dừng an toàn, không sửa gì. Bạn kiểm tra quyền của thư mục CAI, hoặc bấm Cần giúp đỡ để CAI chỉ đúng chỗ.' };
  }
  if (/quota|rate.?limit|429|too many requests|usage limit|limit reached/.test(m)) {
    const n = quotaNotice({ stoppedAt: 'việc mẫu đầu tiên' });
    return { status: 'quota-paused', notice: `${n.title} ${n.detail} ${n.stoppedAt}`, paidFallback: false };
  }
  if (/auth|api.?key|unauthorized|401|403|login/.test(m)) {
    return { status: 'failed', paidFallback: false,
      notice: 'Model miễn phí mặc định chưa sẵn sàng trên máy này. CAI không xin chìa khóa và không chuyển sang model trả tiền; bạn bấm Cần giúp đỡ để CAI chỉ cách sửa.' };
  }
  if (/enospc|no space|disk full|het dung luong|dia day/.test(m)) {
    return { status: 'failed', paidFallback: false,
      notice: 'Ổ đĩa đang gần đầy nên CAI dừng an toàn, không sửa gì trên máy. Bạn dọn bớt chỗ trống rồi thử lại giúp CAI.' };
  }
  if (/timeout|timed out|etimedout|econnreset|enotfound|eai_again|network|fetch failed|socket/.test(m)) {
    return { status: 'failed', paidFallback: false,
      notice: 'Mạng hoặc model miễn phí trả lời quá lâu. Việc mẫu đã dừng an toàn, bạn thử lại sau ít phút.' };
  }
  return { status: 'failed', paidFallback: false,
    notice: 'Việc mẫu chưa chạy được. CAI đã dừng an toàn, không sửa gì trên máy; bạn bấm Cần giúp đỡ để xem cách sửa.' };
}

// Moi truong sach: bo moi bien key/token, HOME/XDG/AppData cach ly trong.
export function sampleEnv(scratch, baseEnv = process.env, platform = process.platform) {
  const env = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (/api[_-]?key|token|secret|password|credential|authorization/i.test(k)) continue;
    env[k] = v;
  }
  env.HOME = scratch;
  env.XDG_CONFIG_HOME = path.join(scratch, '.config');
  env.XDG_DATA_HOME = path.join(scratch, '.local', 'share');
  env.XDG_CACHE_HOME = path.join(scratch, '.cache');
  if (platform === 'win32') {
    env.APPDATA = path.join(scratch, 'AppData', 'Roaming');
    env.LOCALAPPDATA = path.join(scratch, 'AppData', 'Local');
    env.USERPROFILE = scratch;
  }
  return env;
}

// WS848 P0 do that: monitor chay CPUQuota=10%/MemoryMax=128M; OpenCode
// spawn thang lam con cua monitor thi ke thua gioi han do va bi OOM-kill
// cung monitor sau ~46s (dien tap hang ngay, journal oom-kill). Tren
// Linux chay OpenCode trong scope systemd rieng co tran tai nguyen rieng
// (1G/200% CPU) de viec mau/tu do khong giet monitor; khong co systemd
// user bus thi lui ve spawn thang nhu cu.
export function sampleSpawnCommand({ platform = process.platform, systemdRun = '/usr/bin/systemd-run', exists = fs.existsSync } = {}) {
  if (platform === 'linux' && exists(systemdRun)) {
    return { cmd: systemdRun, prefix: ['--user', '--scope', '-q', '-p', 'MemoryMax=1G', '-p', 'CPUQuota=200%', '--'] };
  }
  return { cmd: 'opencode', prefix: [] };
}

// WS873 P1 do that tren Arch VM: OpenCode chinh thuc cai vao
// ~/.opencode/bin va chi them PATH trong .bashrc; phien SSH/systemd
// khong doc .bashrc nen spawn 'opencode' ENOENT, viec mau fail 12ms.
// Tu tim binary: PATH truoc, roi ~/.opencode/bin, ~/.local/bin.
// WS885 (Edison P0): binary chi duoc chay khi dang tin: file thuong,
// co quyen thuc thi, chu so huu la nguoi dung hien tai hoac root,
// khong ghi duoc boi nhom/nguoi khac. Symlink tro toi file khong
// dang tin (sai chu/quyen ghi mo) bi DENY, khong chay theo.
export function isTrustedBin(candidate, { uid = (process.getuid ? process.getuid() : -1) } = {}) {
  try {
    const real = fs.realpathSync(candidate);
    const st = fs.statSync(real);
    if (!st.isFile()) return false;
    if (!(st.mode & 0o111)) return false;
    if (st.mode & 0o022) return false;
    if (uid >= 0 && st.uid !== uid && st.uid !== 0) return false;
    return true;
  } catch { return false; }
}
export function resolveOpenCodeBin({ env = process.env, home = os.homedir(), exists = fs.existsSync, trusted = isTrustedBin } = {}) {
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = [...dirs.map((d) => path.join(d, 'opencode')),
    path.join(home, '.opencode', 'bin', 'opencode'),
    path.join(home, '.local', 'bin', 'opencode')];
  for (const c of candidates) if (exists(c) && trusted(c)) return c;
  return null;
}

export function opencodeSampleRunner({ model = DEFAULT_FREE_MODEL, prompt = SAMPLE_TASK.prompt, timeoutMs = 180000 } = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-scratch-sample-'));
  const args = ['run', '--standalone', '--archived', '--agent', 'plan', '--model', model,
    '--title', 'cai-sample-task', prompt];
  const bin = resolveOpenCodeBin();
  if (!bin) return Promise.resolve({ ok: false, error: 'Không tìm thấy OpenCode đáng tin trên máy (thiếu, sai chủ sở hữu, quyền ghi mở hoặc liên kết lạ). Cài lại OpenCode chính thức rồi thử lại.' });
  const attempt = (cmd, cmdArgs) => new Promise((resolve) => {
    const env = sampleEnv(scratch);
    if (path.isAbsolute(bin)) env.PATH = path.dirname(bin) + path.delimiter + (env.PATH || '');
    const child = spawn(cmd, cmdArgs,
      { cwd: scratch, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = ''; let capped = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    // WS848: chan output phinh lam day RAM monitor (tran 256KB moi dong).
    const cap = (cur, d) => {
      const next = cur + d;
      if (next.length > 262144 && !capped) { capped = true; child.kill('SIGKILL'); }
      return next.slice(0, 262144);
    };
    child.stdout.on('data', (d) => { out = cap(out, d); });
    child.stderr.on('data', (d) => { err = cap(err, d); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, spawnError: true, error: String(e.message || e) }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve({ ok: true, text: out });
      else resolve({ ok: false, error: (err || out || `exit ${code}`).slice(-800) });
    });
  });
  return (async () => {
    try {
      const { cmd, prefix } = sampleSpawnCommand();
      let r = await attempt(prefix.length ? cmd : bin, prefix.length ? [...prefix, bin, ...args] : args);
      if (!r.ok && prefix.length
        && /failed to (connect|create)|no medium found|dbus|systemd-run/i.test(r.error)) {
        r = await attempt(bin, args);
      }
      return r;
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  })();
}

export async function runSampleTask({ runner = opencodeSampleRunner, model = DEFAULT_FREE_MODEL } = {}) {
  if (!isDefaultFreeModel(model)) {
    return { status: 'blocked', paidFallback: false, keyUsed: false,
      notice: 'Việc mẫu chỉ dùng model miễn phí mặc định của OpenCode, không dùng model trả tiền hay chìa khóa riêng.' };
  }
  const started = Date.now();
  // WS854: runner nem loi (scratch ENOSPC khi dia day, spawn loi...) phai
  // thanh ket qua failed/quota-paused binh dan, khong nem len monitor.
  let r;
  try { r = await runner({ model, prompt: SAMPLE_TASK.prompt }); }
  catch (e) { r = { ok: false, error: String(e?.code || '') + ' ' + String(e?.message || e) }; }
  const durationMs = Date.now() - started;
  if (!r.ok) return { ...classifySampleFailure(r.error), model, durationMs, keyUsed: false, dataClass: 'public' };
  const v = verifySampleOutput(r.text);
  if (!v.ok) {
    return { status: 'failed', model, durationMs, keyUsed: false, dataClass: 'public', paidFallback: false,
      evidence: { sha256: v.sha256, checks: v.checks },
      notice: 'Model miễn phí đã trả lời nhưng kiểm chứng chưa đạt, CAI không nhận kết quả này. Bạn thử lại hoặc bấm Cần giúp đỡ.' };
  }
  return { status: 'done_verified', model, durationMs, keyUsed: false, dataClass: 'public', paidFallback: false,
    result: v.text, evidence: { sha256: v.sha256, checks: v.checks },
    notice: 'Đã xong việc mẫu bằng model miễn phí mặc định, không cần chìa khóa. Kết quả đã qua kiểm chứng độc lập.' };
}

if (process.argv[1] && process.argv[1].endsWith('product-sample-task.mjs')) {
  const r = await runSampleTask();
  console.log(JSON.stringify({ status: r.status, model: r.model, durationMs: r.durationMs,
    keyUsed: r.keyUsed, dataClass: r.dataClass, paidFallback: r.paidFallback,
    evidence: r.evidence ?? null, notice: r.notice, result: r.result ?? null }, null, 2));
  process.exit(r.status === 'done_verified' ? 0 : 2);
}
