// WS829 (HY-6/HY-8/HY-12): gian doan tu tiep tuc + quyen Don gian/Nang cao
// do that trong sandbox. REUSE product-onboarding platformPaths/stripAccents/
// quotaNotice/recoveryNotice, product-trust redactDiagnostics,
// product-free-task containsSecretPattern. Khong trung intake/governance:
// day la so viec do cua lop san pham cho nguoi moi, chi du lieu cong khai/
// gia lap, 0 paid fallback, khong secret/rieng tu that.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { platformPaths, stripAccents, quotaNotice, recoveryNotice } from './product-onboarding.mjs';
import { redactDiagnostics } from './product-trust.mjs';
import { containsSecretPattern } from './product-free-task.mjs';

export const INTERRUPTIONS = ['quota', 'network', 'power', 'closed'];
export const PERMISSION_PARTS = ['micro', 'wake', 'background', 'bootRecovery'];
export const ADVANCED_TOGGLES = ['folder', 'network', 'model', 'background', 'update', 'micro', 'wake', 'bootRecovery'];
export const MAX_FAILURES = 3;

const CANARY_RE = /\bCANARY[-_][A-Za-z0-9_-]+\b/gi;
export function scrubForLog(text = '') {
  return redactDiagnostics(String(text ?? '')).replace(CANARY_RE, '[da che]');
}
function hasSecret(text = '') {
  return containsSecretPattern(String(text ?? '')) || /\bCANARY[-_][A-Za-z0-9_-]+\b/i.test(String(text ?? ''));
}
const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

export function interruptionNotice(kind, { stoppedAt = '' } = {}) {
  if (kind === 'quota') {
    const q = quotaNotice({ stoppedAt });
    return { kind, title: q.title, detail: q.detail, stoppedAt: q.stoppedAt, paidFallback: false,
      notice: `${q.title} ${q.stoppedAt}` };
  }
  if (kind === 'network') return { kind, paidFallback: false,
    title: 'Mất mạng. CAI đã lưu việc và sẽ tự làm tiếp khi có mạng lại.',
    notice: 'Mất mạng. CAI đã lưu việc và sẽ tự làm tiếp khi có mạng lại. Bạn không cần làm gì thêm.' };
  if (kind === 'power') return { kind, paidFallback: false,
    title: recoveryNotice('recovering'),
    notice: `${recoveryNotice('recovering')} Việc đã lưu tới bước xong gần nhất, mở lại CAI sẽ làm tiếp đúng chỗ.` };
  if (kind === 'closed') return { kind, paidFallback: false,
    title: 'Bạn đã đóng CAI giữa việc. Việc đã được lưu, mở lại CAI sẽ làm tiếp đúng chỗ.',
    notice: 'Bạn đã đóng CAI giữa việc. Việc đã được lưu, mở lại CAI sẽ làm tiếp đúng chỗ, không làm lại bước đã xong.' };
  return { kind: 'unknown', paidFallback: false, title: recoveryNotice('recovering'), notice: recoveryNotice('recovering') };
}

export function resilienceDirFor({ platform = process.platform, home = os.homedir(), env = process.env, dataDir = '' } = {}) {
  if (dataDir) return dataDir;
  if (env?.CAI_RESILIENCE_DIR) return env.CAI_RESILIENCE_DIR;
  const paths = platformPaths(platform, { home, env });
  if (!paths.ok) return path.join(home, '.local', 'share', 'cai', 'Viec cua toi', 'viec-do');
  return path.join(paths.resultsDir, 'viec-do');
}

function insideRepo(dir, repoRoot) {
  if (!repoRoot) return false;
  let d = path.resolve(dir); const r = path.resolve(repoRoot);
  try { d = fs.realpathSync(d); } catch { /* chua ton tai: dung duong dan da chuan hoa */ }
  let rr = r; try { rr = fs.realpathSync(r); } catch { /* giu nguyen */ }
  return d === rr || d.startsWith(rr + path.sep);
}
const inRepoResult = () => ({ ok: false, reason: 'RESILIENCE_IN_REPO',
  notice: 'CAI không lưu sổ việc dở trong thư mục chương trình. Sổ nằm ở thư mục dữ liệu của bạn.' });

// Ghi nguyen tu tmp+fsync+rename, file 0600, thu muc 0700 (mau WS827).
function writeJsonAtomic(dir, fileName, data, repoRoot) {
  if (insideRepo(dir, repoRoot)) return inRepoResult();
  const tmp = path.join(dir, `.${fileName}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch { /* best effort */ }
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(tmp, path.join(dir, fileName));
    try { fs.chmodSync(path.join(dir, fileName), 0o600); } catch { /* best effort */ }
    try { const dfd = fs.openSync(dir, 'r'); fs.fsyncSync(dfd); fs.closeSync(dfd); } catch { /* best effort */ }
    return { ok: true };
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    return { ok: false, reason: e.code === 'EACCES' || e.code === 'EPERM' ? 'RESILIENCE_NOT_WRITABLE' : 'RESILIENCE_WRITE_FAILED',
      notice: 'CAI chưa lưu được sổ việc dở trên máy này. Bạn bấm Cần giúp đỡ để CAI chỉ cách sửa.' };
  }
}
function readJsonFile(file) {
  try { return { ok: true, data: JSON.parse(fs.readFileSync(file, 'utf8')) }; }
  catch (e) {
    if (e.code === 'ENOENT') return { ok: true, data: null };
    return { ok: false, data: null, reason: 'CORRUPT' };
  }
}

// ---------- So viec do ben ----------
const JOB_ID_OK = /^[A-Za-z0-9_-]{1,64}$/;
const jobFile = (id) => `viec-${id}.json`;
export const DEFAULT_STEPS = [
  { id: 'buoc-1', label: 'Đọc yêu cầu', input: 'yeu-cau-mau' },
  { id: 'buoc-2', label: 'Lập dàn ý', input: 'dan-y-mau' },
  { id: 'buoc-3', label: 'Làm nội dung', input: 'noi-dung-mau' },
  { id: 'buoc-4', label: 'Kiểm chứng', input: 'kiem-chung-mau' },
  { id: 'buoc-5', label: 'Lưu kết quả', input: 'ket-qua-mau' },
];

export function createJob(dir, { id = '', title = 'Việc mẫu', steps = DEFAULT_STEPS, repoRoot = '' } = {}) {
  const jobId = id || randomUUID().slice(0, 12);
  if (!JOB_ID_OK.test(jobId)) return { ok: false, reason: 'JOB_ID_INVALID', notice: 'Mã việc không hợp lệ.' };
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > 50) {
    return { ok: false, reason: 'STEPS_INVALID', notice: 'Việc cần ít nhất một bước rõ ràng.' };
  }
  const cleanSteps = steps.map((s, i) => ({
    id: JOB_ID_OK.test(String(s?.id ?? '')) ? String(s.id) : `buoc-${i + 1}`,
    label: scrubForLog(String(s?.label ?? `Bước ${i + 1}`)).slice(0, 120),
    input: String(s?.input ?? ''),
    status: 'pending', output: null, checksum: null, runs: 0,
  }));
  if (hasSecret(title) || cleanSteps.some((s) => hasSecret(s.input) || hasSecret(s.label))) {
    return { ok: false, reason: 'SECRET_BLOCKED',
      notice: 'CAI thấy dấu vết mật khẩu hoặc chìa khóa nên đã dừng, không lưu nguyên văn. Bạn xóa phần đó rồi giao lại giúp CAI.' };
  }
  const existing = readJob(dir, jobId);
  if (existing.ok && existing.job) return { ok: true, job: existing.job, existed: true };
  const job = { version: 1, id: jobId, title: scrubForLog(title).slice(0, 160),
    status: 'pending', steps: cleanSteps, failures: 0, safeMode: false,
    interruption: null, finalChecksum: null, paidFallback: false,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const w = writeJsonAtomic(dir, jobFile(jobId), job, repoRoot);
  return w.ok ? { ok: true, job } : w;
}

export function readJob(dir, id) {
  if (!JOB_ID_OK.test(String(id ?? ''))) return { ok: false, job: null, reason: 'JOB_ID_INVALID' };
  const r = readJsonFile(path.join(dir, jobFile(id)));
  if (!r.ok) return { ok: false, job: null, reason: 'JOB_CORRUPT',
    notice: 'Sổ việc dở bị hỏng nên CAI chưa đọc được. CAI dừng an toàn, không đoán bừa.' };
  return { ok: true, job: r.data };
}
export function listJobs(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => /^viec-[A-Za-z0-9_-]+\.json$/.test(f))
      .map((f) => readJob(dir, f.slice(5, -5)).job).filter(Boolean);
  } catch { return []; }
}

function stepOutput(step, prevChecksum) {
  return `${step.id}:${step.input}:${prevChecksum.slice(0, 12)}`;
}
export function verifyJob(job) {
  if (!job || !Array.isArray(job.steps)) return { ok: false, reason: 'JOB_INVALID' };
  let prev = sha256(`cai-job:${job.id}`);
  for (const s of job.steps) {
    if (s.status !== 'verified') return { ok: false, reason: 'STEP_NOT_VERIFIED', step: s.id, checksum: prev };
    const expected = sha256(`${prev}\n${s.id}\n${s.input}\n${s.output}`);
    if (expected !== s.checksum) return { ok: false, reason: 'CHECKSUM_MISMATCH', step: s.id, checksum: prev };
    prev = s.checksum;
  }
  return { ok: job.finalChecksum === prev, reason: job.finalChecksum === prev ? null : 'FINAL_MISMATCH', checksum: prev };
}

// Khoa resume: chi mot luot chay; khoa cu cua tien trinh da chet (mat dien/
// crash) duoc thu hoi, khoa cua tien trinh con song thi chan luot thu hai.
function acquireLock(dir, id, repoRoot) {
  if (insideRepo(dir, repoRoot)) return inRepoResult();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lockPath = path.join(dir, `viec-${id}.lock`);
  const token = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() }));
      fs.closeSync(fd);
      return { ok: true, lockPath, token };
    } catch (e) {
      if (e.code !== 'EEXIST') return { ok: false, reason: 'LOCK_FAILED' };
      let owner = null;
      try { owner = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch { owner = null; }
      let alive = false;
      if (owner?.pid) { try { process.kill(owner.pid, 0); alive = true; } catch { alive = false; } }
      if (alive) return { ok: false, reason: 'ALREADY_RUNNING',
        notice: 'CAI đang làm tiếp việc này rồi, bạn chờ ít giây. Bấm nhiều lần cũng chỉ chạy một lượt.' };
      try { fs.rmSync(lockPath, { force: true }); } catch { /* thu lai vong sau */ }
    }
  }
  return { ok: false, reason: 'ALREADY_RUNNING', notice: 'CAI đang làm tiếp việc này rồi, bạn chờ ít giây.' };
}
function releaseLock(lock) {
  if (!lock?.ok) return;
  try {
    const owner = JSON.parse(fs.readFileSync(lock.lockPath, 'utf8'));
    if (owner.token === lock.token) fs.rmSync(lock.lockPath, { force: true });
  } catch { /* da duoc thu hoi */ }
}

// WS880: phan loai loi buoc chay tu ma loi that (fetch/Node) de dung
// dung mau thong bao gian doan; khong ro thi 'crash' (mau tu phuc hoi).
export function classifyStepError(e) {
  const code = String(e?.cause?.code ?? e?.code ?? '');
  const msg = `${e?.message ?? ''} ${e?.cause?.message ?? ''}`.toLowerCase();
  if (e?.status === 429 || /quota|rate.?limit|too many requests|het quota/.test(msg)) return 'quota';
  if (['ENETUNREACH', 'ENETDOWN', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND',
    'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(code)
    || /fetch failed|network|mat mang/.test(msg)) return 'network';
  return 'crash';
}

// Chay/lam tiep viec: buoc da verified khong chay lai (idempotent), moi buoc
// ghi so nguyen tu ngay khi xong. interruptAt mo phong ngat truoc buoc do.
export async function runJob(dir, id, { repoRoot = '', interruptAt = null, interruptKind = 'closed', stepRunner = null } = {}) {
  const cur = readJob(dir, id);
  if (!cur.ok) return cur;
  if (!cur.job) return { ok: false, reason: 'JOB_NOT_FOUND', notice: 'CAI không tìm thấy việc dở này.' };
  const job = cur.job;
  if (job.status === 'done_verified') {
    const v = verifyJob(job);
    return { ok: v.ok, job, alreadyDone: true, checksum: job.finalChecksum,
      notice: 'Việc này đã xong và đã kiểm chứng, CAI không làm lại.' };
  }
  if (job.safeMode) return { ok: false, job, reason: 'SAFE_MODE', notice: recoveryNotice('safe-mode') };
  const lock = acquireLock(dir, id, repoRoot);
  if (!lock.ok) return { ...lock, job };
  try {
    let prev = sha256(`cai-job:${job.id}`);
    for (let i = 0; i < job.steps.length; i++) {
      const step = job.steps[i];
      if (step.status === 'verified') { prev = step.checksum; continue; }
      if (interruptAt === i) {
        job.status = 'paused'; job.interruption = interruptKind;
        job.updatedAt = new Date().toISOString();
        const w = writeJsonAtomic(dir, jobFile(id), job, repoRoot);
        if (!w.ok) return { ...w, job };
        const n = interruptionNotice(interruptKind, { stoppedAt: step.label });
        return { ok: false, paused: true, job, ...n };
      }
      step.runs += 1;
      // WS880 (do that VM kill -9): ghi so TRUOC khi chay buoc de crash
      // giua buoc van con dau vet lan chay do (runs trung thuc, buoc chua
      // verified se chay lai khi resume = at-least-once, khong giau).
      job.status = 'running'; job.interruption = null; job.updatedAt = new Date().toISOString();
      const wPre = writeJsonAtomic(dir, jobFile(id), job, repoRoot);
      if (!wPre.ok) return { ...wPre, job };
      let output;
      try {
        output = stepRunner ? String(await stepRunner(step, i)) : stepOutput(step, prev);
      } catch (e) {
        job.failures += 1; job.updatedAt = new Date().toISOString();
        if (job.failures >= MAX_FAILURES) {
          job.safeMode = true; job.status = 'safe_mode';
          writeJsonAtomic(dir, jobFile(id), job, repoRoot);
          return { ok: false, job, reason: 'SAFE_MODE', notice: recoveryNotice('safe-mode') };
        }
        // WS880: phan loai loi that de bao dung mau (mat mang/het quota)
        // thay vi mau chung; khong paid fallback o moi nhanh.
        const kind = classifyStepError(e);
        job.status = 'paused'; job.interruption = kind;
        writeJsonAtomic(dir, jobFile(id), job, repoRoot);
        const n = interruptionNotice(kind, { stoppedAt: step.label });
        return { ok: false, paused: true, job, reason: 'STEP_FAILED', kind,
          paidFallback: false, notice: n.notice };
      }
      if (hasSecret(output)) {
        job.status = 'paused'; job.updatedAt = new Date().toISOString();
        writeJsonAtomic(dir, jobFile(id), job, repoRoot);
        return { ok: false, job, reason: 'SECRET_BLOCKED',
          notice: 'Kết quả có dấu vết mật khẩu hoặc chìa khóa nên CAI đã dừng, không lưu nguyên văn.' };
      }
      step.output = output;
      step.checksum = sha256(`${prev}\n${step.id}\n${step.input}\n${output}`);
      step.status = 'verified';
      prev = step.checksum;
      job.status = 'running'; job.interruption = null; job.updatedAt = new Date().toISOString();
      const w = writeJsonAtomic(dir, jobFile(id), job, repoRoot);
      if (!w.ok) return { ...w, job };
    }
    job.finalChecksum = prev; job.status = 'done_verified'; job.interruption = null;
    job.updatedAt = new Date().toISOString();
    const w = writeJsonAtomic(dir, jobFile(id), job, repoRoot);
    if (!w.ok) return { ...w, job };
    const v = verifyJob(job);
    return { ok: v.ok, job, checksum: prev, paidFallback: false,
      notice: 'Việc đã xong và đã kiểm chứng. Bước đã xong trước đó không bị làm lại.' };
  } finally { releaseLock(lock); }
}
export const resumeJob = runJob;

export function clearSafeMode(dir, id, { confirmed = false, repoRoot = '' } = {}) {
  if (!confirmed) return { ok: false, reason: 'CONFIRM_REQUIRED',
    notice: 'CAI đang ở trạng thái an toàn vì lỗi lặp lại. Bạn xác nhận rõ thì CAI mới thử làm tiếp.' };
  const cur = readJob(dir, id);
  if (!cur.job) return { ok: false, reason: 'JOB_NOT_FOUND' };
  cur.job.safeMode = false; cur.job.failures = 0; cur.job.status = 'paused';
  cur.job.updatedAt = new Date().toISOString();
  const w = writeJsonAtomic(dir, jobFile(id), cur.job, repoRoot);
  return w.ok ? { ok: true, job: cur.job, notice: 'Đã rời trạng thái an toàn theo xác nhận của bạn.' } : w;
}

// ---------- Quyen Don gian / Nang cao ----------
const PERM_FILE = 'quyen.json';
export function defaultPermissions() {
  return { version: 1, mode: 'simple', granted: false, viewOnly: false, askAgain: true,
    parts: { micro: false, wake: false, background: false, bootRecovery: false },
    advanced: { folder: true, network: true, model: true, background: true, update: true, micro: true, wake: true, bootRecovery: true },
    updatedAt: null };
}
export function readPermissions(dir) {
  const r = readJsonFile(path.join(dir, PERM_FILE));
  if (!r.ok) return { ok: false, corrupt: true, permissions: defaultPermissions(),
    notice: 'File quyền bị hỏng nên CAI về mức Đơn giản an toàn và chưa cấp quyền. Dữ liệu của bạn giữ nguyên; bạn cấp lại một lần giúp CAI.' };
  if (!r.data) return { ok: true, permissions: defaultPermissions() };
  const d = defaultPermissions();
  const p = { ...d, ...r.data,
    mode: r.data.mode === 'advanced' ? 'advanced' : 'simple',
    parts: { ...d.parts, ...(r.data.parts ?? {}) },
    advanced: { ...d.advanced, ...(r.data.advanced ?? {}) } };
  return { ok: true, permissions: p };
}
function savePermissions(dir, permissions, repoRoot) {
  permissions.updatedAt = new Date().toISOString();
  const w = writeJsonAtomic(dir, PERM_FILE, permissions, repoRoot);
  return w.ok ? { ok: true, permissions } : w;
}
export function grantSimple(dir, { repoRoot = '' } = {}) {
  const { permissions: p } = readPermissions(dir);
  p.mode = 'simple'; p.granted = true; p.viewOnly = false; p.askAgain = false;
  p.parts = { micro: true, wake: false, background: true, bootRecovery: true };
  p.advanced = { ...p.advanced, micro: true, wake: false, background: true, bootRecovery: true };
  const r = savePermissions(dir, p, repoRoot);
  return r.ok ? { ...r, notice: 'Đã cấp quyền một lần. CAI nhớ lựa chọn, việc thường không hỏi lại; bỏ quyền bất cứ lúc nào bằng nút Bỏ quyền đã cho ở mục cấp quyền.' } : r;
}
export function revokeAll(dir, { repoRoot = '' } = {}) {
  const { permissions: p } = readPermissions(dir);
  p.granted = false; p.viewOnly = true; p.askAgain = true;
  p.parts = { micro: false, wake: false, background: false, bootRecovery: false };
  const r = savePermissions(dir, p, repoRoot);
  return r.ok ? { ...r, notice: 'Đã thu hồi quyền, hiệu lực ngay. Việc và dữ liệu của bạn vẫn còn nguyên, không bị xóa.' } : r;
}
export function revokePart(dir, part, { repoRoot = '' } = {}) {
  if (!PERMISSION_PARTS.includes(part)) return { ok: false, reason: 'PART_INVALID' };
  const { permissions: p } = readPermissions(dir);
  p.parts[part] = false;
  if (part in p.advanced) p.advanced[part] = false;
  const r = savePermissions(dir, p, repoRoot);
  const label = { micro: 'micro', wake: 'gọi bằng giọng nói', background: 'chạy nền', bootRecovery: 'tự phục hồi khi mở máy' }[part];
  return r.ok ? { ...r, notice: `Đã tắt quyền ${label}, hiệu lực ngay. Các quyền khác và dữ liệu của bạn giữ nguyên.` } : r;
}
export function setMode(dir, mode, { repoRoot = '' } = {}) {
  if (mode !== 'simple' && mode !== 'advanced') return { ok: false, reason: 'MODE_INVALID' };
  const { permissions: p } = readPermissions(dir);
  p.mode = mode;
  const r = savePermissions(dir, p, repoRoot);
  return r.ok ? { ...r, notice: mode === 'advanced'
    ? 'Đã chuyển sang mức Nâng cao: bạn tự bật tắt từng quyền. Dữ liệu giữ nguyên.'
    : 'Đã về mức Đơn giản: cấp một lần, việc thường không hỏi lại. Dữ liệu giữ nguyên.' } : r;
}
export function setAdvancedToggle(dir, key, value, { repoRoot = '' } = {}) {
  if (!ADVANCED_TOGGLES.includes(key)) return { ok: false, reason: 'TOGGLE_INVALID' };
  const { permissions: p } = readPermissions(dir);
  p.advanced[key] = value === true;
  if (key in p.parts) p.parts[key] = value === true;
  const r = savePermissions(dir, p, repoRoot);
  return r.ok ? { ...r, notice: value === true ? `Đã bật quyền ${key}.` : `Đã tắt quyền ${key}, CAI sẽ chặn thật việc cần quyền này.` } : r;
}

const ACTION_TOGGLE = {
  'folder-read': 'folder', 'folder-write': 'folder', network: 'network', model: 'model',
  background: 'background', update: 'update', micro: 'micro', wake: 'wake', 'boot-recovery': 'bootRecovery',
};
const ACTION_PART = { micro: 'micro', wake: 'wake', background: 'background', 'boot-recovery': 'bootRecovery' };
const ACTION_LABEL = { folder: 'thư mục', network: 'mạng', model: 'bộ não AI', background: 'chạy nền',
  update: 'cập nhật', micro: 'micro', wake: 'gọi bằng giọng nói', bootRecovery: 'tự phục hồi khi mở máy' };

export function checkPermission(dir, action, { targetPath = '', allowedRoot = '' } = {}) {
  const toggle = ACTION_TOGGLE[action];
  if (!toggle) return { allowed: false, reason: 'ACTION_UNKNOWN', askAgain: true, notice: 'Việc này chưa rõ quyền nên CAI dừng và hỏi riêng.' };
  const { permissions: p, corrupt } = readPermissions(dir);
  if (corrupt) return { allowed: false, reason: 'PERMISSION_CORRUPT_SAFE', mode: 'simple', askAgain: true,
    notice: 'File quyền bị hỏng nên CAI về mức Đơn giản an toàn và chưa cấp quyền. Bạn cấp lại một lần giúp CAI.' };
  if ((action === 'folder-read' || action === 'folder-write') && targetPath && allowedRoot) {
    const g = guardPath({ allowedRoot, targetPath });
    if (!g.ok) return { allowed: false, reason: g.reason, mode: p.mode, askAgain: false, notice: g.notice };
  }
  if (p.mode === 'advanced' && p.advanced[toggle] !== true) {
    return { allowed: false, reason: 'ADVANCED_TOGGLE_OFF', mode: p.mode, askAgain: false,
      notice: `Bạn đã tắt quyền ${ACTION_LABEL[toggle]} ở mức Nâng cao nên CAI chặn việc này. Bật lại trong Cài đặt nếu muốn.` };
  }
  const part = ACTION_PART[action];
  if (part && p.parts[part] !== true) {
    return { allowed: false, reason: 'PART_REVOKED', mode: p.mode, askAgain: false,
      notice: `Quyền ${ACTION_LABEL[toggle]} đang tắt nên CAI không làm việc này. Bật lại trong Cài đặt nếu muốn.` };
  }
  if (!p.granted) {
    if (action === 'folder-read') return { allowed: true, reason: 'VIEW_ONLY', mode: p.mode, askAgain: true,
      notice: 'CAI chỉ xem trong phạm vi đã chọn, không sửa gì.' };
    return { allowed: false, reason: 'NOT_GRANTED', mode: p.mode, askAgain: true,
      notice: 'Bạn chưa cấp quyền hoặc đã thu hồi nên CAI dừng việc này. Dữ liệu của bạn giữ nguyên.' };
  }
  return { allowed: true, reason: null, mode: p.mode, askAgain: false,
    notice: p.mode === 'simple' ? 'Đã cấp quyền một lần, việc thường CAI không hỏi lại.' : 'Quyền này đang bật ở mức Nâng cao.' };
}

// Chan doc ngoai pham vi: ../ va symlink tro ra ngoai deu bi chan that bang
// duong dan that (realpath), file .env/bi mat khong bao gio lo noi dung.
// WS966 bo sung: duong dan that cua dich ke ca khi dich chua ton
// tai (realpath thu muc cha gan nhat con ton tai roi ghep phan con
// lai), de symlink long nhau khong lot. Null khi khong xac dinh.
export function resolveWithinRoot(rootDir, targetPath) {
  if (!rootDir || !targetPath) return null;
  let realRoot;
  try { realRoot = fs.realpathSync(path.resolve(String(rootDir))); } catch { return null; }
  const target = path.resolve(realRoot, String(targetPath));
  const inside = (p) => p === realRoot || p.startsWith(realRoot + path.sep);
  if (!inside(target)) return null;
  let cur = target; const rest = [];
  for (;;) {
    try {
      const realCur = fs.realpathSync(cur);
      const resolved = rest.length ? path.join(realCur, ...rest) : realCur;
      return inside(resolved) ? resolved : null;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return null;
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

export function guardPath({ allowedRoot = '', targetPath = '' } = {}) {
  if (!allowedRoot || !targetPath) return { ok: false, reason: 'PATH_INVALID', notice: 'Chưa rõ thư mục được phép nên CAI dừng.' };
  const root = path.resolve(allowedRoot);
  const target = path.resolve(root, targetPath);
  let realRoot = root; try { realRoot = fs.realpathSync(root); } catch { /* giu nguyen */ }
  const realTarget = resolveWithinRoot(realRoot, target);
  const inside = (p, r) => p === r || p.startsWith(r + path.sep);
  if (!inside(target, root) || !realTarget) {
    return { ok: false, reason: 'OUTSIDE_SCOPE',
      notice: 'Đường dẫn này nằm ngoài thư mục bạn đã cho phép nên CAI chặn, không đọc.' };
  }
  const base = path.basename(realTarget).toLowerCase();
  if (base === '.env' || base.startsWith('.env.') || /\.(pem|key)$/.test(base)) {
    return { ok: false, reason: 'SECRET_FILE_BLOCKED',
      notice: 'Đây là file chứa mật khẩu hoặc chìa khóa nên CAI không đọc, không hiện nội dung.' };
  }
  return { ok: true, path: realTarget };
}
export function guardRead(dir, { allowedRoot = '', targetPath = '' } = {}) {
  const perm = checkPermission(dir, 'folder-read', { targetPath, allowedRoot });
  if (!perm.allowed) return { ok: false, reason: perm.reason, notice: perm.notice };
  const g = guardPath({ allowedRoot, targetPath });
  if (!g.ok) return g;
  let content;
  try { content = fs.readFileSync(g.path, 'utf8'); }
  catch { return { ok: false, reason: 'READ_FAILED', notice: 'CAI chưa đọc được file này.' }; }
  if (hasSecret(content)) {
    return { ok: false, reason: 'SECRET_CONTENT_BLOCKED',
      notice: 'File có dấu vết mật khẩu hoặc chìa khóa nên CAI chặn, không hiện nội dung và không ghi vào nhật ký.' };
  }
  return { ok: true, content: scrubForLog(content) };
}

export function resilienceSummary(dir) {
  const jobs = listJobs(dir);
  const { permissions: p, corrupt } = readPermissions(dir);
  const byStatus = {};
  for (const j of jobs) byStatus[j.status] = (byStatus[j.status] ?? 0) + 1;
  const paused = jobs.filter((j) => j.status === 'paused');
  // WS961 P1: bi kill -9 giua viec thi so con ghi status running;
  // truoc day tom tat chi dem paused nen bao "khong co viec do" im lang.
  const interrupted = jobs.filter((j) => j.status === 'running');
  return {
    ok: true, paidFallback: false,
    jobs: { total: jobs.length, byStatus,
      paused: paused.length, interrupted: interrupted.length,
      safeMode: jobs.filter((j) => j.safeMode).length,
      doneVerified: jobs.filter((j) => j.status === 'done_verified').length },
    permission: { mode: p.mode, granted: p.granted === true, viewOnly: p.viewOnly === true, corrupt: corrupt === true,
      parts: { ...p.parts }, advancedOff: ADVANCED_TOGGLES.filter((k) => p.advanced[k] !== true) },
    // WS859: truoc day notices luon bao het quota + loi dang phuc hoi
    // ke ca khi khong co viec nao (thong bao sai). Nay chi trang thai
    // that: viec do dang cho (neu co) + file quyen hong (neu co).
    notices: [
      ...(interrupted.length ? [`CAI vừa bị đóng đột ngột giữa ${interrupted.length} việc. Tiến độ đã lưu tới bước xong gần nhất; bạn bấm làm tiếp, CAI đi tiếp đúng chỗ, không làm lại bước đã xong.`] : []),
      paused.length ? `Có ${paused.length} việc đang dở, CAI sẽ làm tiếp đúng chỗ, không làm lại bước đã xong.`
        : (interrupted.length ? 'Việc bị ngắt ở trên đang chờ bạn bấm làm tiếp.' : 'Không có việc dở nào đang chờ.'),
      ...(corrupt ? ['File quyền bị hỏng nên CAI coi như chưa cấp quyền; bạn bấm Đồng ý hoặc Chỉ xem, không sửa để chọn lại.'] : []),
    ],
    searchHint: stripAccents('gian doan quyen don gian nang cao'),
  };
}
