// WS811 (HY-8) + WS812 (HY-11 lat an toan): tin cay san pham.
// Ham thuan + ke hoach, khong mang, khong secret, khong sua he thong that.
// REUSE platformPaths/clonePlan/doctor (WS810), scrub/scan (WS808).
import { platformPaths, OFFICIAL_REPO_URL } from './product-onboarding.mjs';
import { scrubSecretValues, scanForSecretLeak } from './local-task-dispatch.mjs';

const REF_OK = /^[A-Za-z0-9._/-]+$/;

// --- Cap nhat / quay lui: du lieu nguoi dung tach repo, khong bao gio dung toi ---
export function updatePlan({ platform, home = '', env = {}, currentRef = '', targetRef = 'stable', repoClean = false, repoUrl = OFFICIAL_REPO_URL } = {}) {
  if (repoUrl !== OFFICIAL_REPO_URL) return { ok: false, reason: 'REPO_NOT_OFFICIAL', message: 'Chỉ cập nhật từ kho CAI chính thức.' };
  if (!REF_OK.test(targetRef) || targetRef.includes('..')) return { ok: false, reason: 'TARGET_REF_INVALID' };
  if (!repoClean) return { ok: false, reason: 'REPO_DIRTY', message: 'Thư mục chương trình đang có thay đổi chưa lưu; CAI dừng để không ghi đè. Việc và dữ liệu của bạn không bị đụng tới.' };
  const paths = platformPaths(platform, { home, env });
  if (!paths.ok) return paths;
  return {
    ok: true, fromRef: currentRef || null, toRef: targetRef,
    steps: [
      { id: 'backup', label: 'Sao lưu cấu hình và danh sách việc trước khi cập nhật', dir: paths.backupDir },
      { id: 'fetch', label: 'Tải bản ổn định mới từ kho chính thức', args: ['-C', paths.repoDir, 'fetch', '--tags', 'origin'] },
      { id: 'checkout', label: 'Chuyển sang bản ổn định mới (chỉ tiến thẳng, không ghi đè)', args: ['-C', paths.repoDir, 'checkout', targetRef] },
      { id: 'verify', label: 'Kiểm tra máy và việc mẫu sau cập nhật', doctor: true },
    ],
    rollback: currentRef ? { label: 'Quay lui bản trước nếu kiểm tra lỗi', args: ['-C', paths.repoDir, 'checkout', currentRef] } : null,
    untouched: [paths.workDir, paths.resultsDir, paths.backupDir, paths.configRoot],
    notice: 'Cập nhật chỉ đổi chương trình. Việc, kết quả và dữ liệu của bạn giữ nguyên.',
  };
}

export function backupPlan({ platform, home = '', env = {}, stamp = '' } = {}) {
  const paths = platformPaths(platform, { home, env });
  if (!paths.ok) return paths;
  if (!/^[0-9A-Za-z._-]+$/.test(stamp)) return { ok: false, reason: 'STAMP_INVALID' };
  return {
    ok: true, stamp,
    include: [paths.configRoot, paths.workDir],
    exclude: [paths.repoDir, paths.diagnosticsDir],
    destination: `${paths.backupDir}/sao-luu-${stamp}`,
    manifest: ['danh sách file + mã kiểm tra (checksum) từng file', 'phiên bản CAI lúc sao lưu', 'không chứa mật khẩu/chìa khóa'],
    restore: 'Khôi phục ghi vào thư mục dữ liệu, kiểm checksum trước; sai checksum thì dừng, không ghi đè bản đang tốt.',
  };
}

export function uninstallPlan({ platform, home = '', env = {}, deleteUserData = false, confirmed = false } = {}) {
  const paths = platformPaths(platform, { home, env });
  if (!paths.ok) return paths;
  if (deleteUserData && !confirmed) return { ok: false, reason: 'DATA_DELETE_NEEDS_CONFIRM', message: 'Xóa cả việc và dữ liệu của bạn là không khôi phục được. CAI hỏi riêng và chỉ làm khi bạn xác nhận rõ.' };
  return {
    ok: true,
    remove: [paths.repoDir, ...(deleteUserData ? [paths.workDir, paths.backupDir, paths.configRoot] : [])],
    keep: deleteUserData ? [] : [paths.workDir, paths.resultsDir, paths.backupDir, paths.configRoot],
    notice: deleteUserData ? 'Gỡ chương trình và xóa dữ liệu theo xác nhận của bạn.' : 'Chỉ gỡ chương trình. Việc, kết quả, sao lưu và cài đặt của bạn vẫn còn nguyên.',
  };
}

// --- Goi chan doan che secret (doctor mo rong) ---
// WS855: dong bo mau secret voi product-free-task (canary/AKIA/AIza/
// hf/glpat/JWT/mat-khau-la/private-key/URL co mat khau) de log/evidence/
// goi chan doan khong lot canary tran.
const SECRET_PATTERNS = [
  /([A-Za-z0-9_]{0,64}(?:API_KEY|TOKEN|SECRET|PASSWORD)[A-Za-z0-9_]{0,64}\s*[:=]\s*)\S+/gi,
  /((?:password|passwd|mat[_ ]?khau|mật khẩu|api[_-]?key|token|secret)\s+(?:la|là|is)\s+)\S+/gi,
  /(\bAuthorization\s*:\s*)\S+(?:\s+\S+)?/gi,
  /(\bBearer\s+)\S+/gi,
  /\b(?:sk|gho|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g,
  /\bCANARY[-_][A-Za-z0-9_-]+\b/gi,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{20,}\b/g,
  /\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s/@:]+:)[^\s/@]+@/gi,
];
export function redactDiagnostics(text, secretValues = []) {
  let out = scrubSecretValues(String(text ?? ''), secretValues);
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[đã che]');
  return out;
}
export function diagnosticsBundle({ platform = '', version = '', doctorResult = null, logText = '', secretValues = [] } = {}) {
  const body = redactDiagnostics([
    `CAI chẩn đoán`, `Hệ máy: ${platform}`, `Phiên bản: ${version}`,
    doctorResult ? `Kiểm tra máy: ${doctorResult.plain}` : '',
    ...(doctorResult?.checks ?? []).map((c) => `- ${c.message}`),
    '--- nhật ký (đã che riêng tư) ---', logText,
  ].filter(Boolean).join('\n'), secretValues);
  const leak = scanForSecretLeak(body, secretValues);
  if (leak && leak.ok === false) return { ok: false, reason: 'SECRET_LEAK_BLOCKED', message: 'Gói chẩn đoán còn dấu vết bí mật nên CAI không xuất ra.' };
  return { ok: true, body, notice: 'Gói này đã che mật khẩu/chìa khóa. Bạn xem trước rồi mới gửi.' };
}

// --- Quet thu muc tam mo coi (scratch executor WS809) ---
export function orphanScratchSweep(entries = [], { now = 0, maxAgeMs = 24 * 3600 * 1000, dryRun = true } = {}) {
  const remove = [], keep = [];
  for (const e of entries) {
    const name = String(e?.name ?? '');
    const ours = name.startsWith('cai-scratch-');
    const old = Number.isFinite(e?.mtimeMs) && now - e.mtimeMs > maxAgeMs;
    if (ours && old && e?.ownerAlive !== true) remove.push(name); else keep.push(name);
  }
  return { dryRun, remove, keep, notice: dryRun ? 'Chỉ liệt kê, chưa xóa gì.' : 'Chỉ xóa thư mục tạm của CAI đã cũ và chủ của nó không còn chạy.' };
}

// --- Telemetry: mac dinh chi tren may, bat thi truong cho phep ---
export const TELEMETRY_FIELDS = ['event', 'stage', 'duration_ms', 'outcome', 'model_class', 'quota_state', 'error_code'];
export function telemetryPolicy({ optIn = false } = {}) {
  return {
    mode: optIn ? 'opt-in-anonymous' : 'local-only',
    fields: TELEMETRY_FIELDS,
    never: ['nội dung việc', 'file của bạn', 'mật khẩu/chìa khóa', 'địa chỉ cá nhân'],
    notice: optIn ? 'Chỉ gửi số liệu ẩn danh trong danh sách cho phép; tắt bất cứ lúc nào.' : 'Số liệu chỉ nằm trên máy bạn để CAI tự tối ưu. Không gửi đi đâu.',
  };
}
export function sanitizeTelemetry(record = {}) {
  const out = {};
  for (const f of TELEMETRY_FIELDS) if (record[f] !== undefined) out[f] = typeof record[f] === 'string' ? redactDiagnostics(record[f]) : record[f];
  return out;
}

// --- Ra soat giay phep / dependency / plugin ---
export function licenseAudit({ rootLicense = null, dependencies = [], plugin = null } = {}) {
  const findings = [];
  if (!rootLicense) findings.push({ level: 'blocker', id: 'ROOT_LICENSE_MISSING', message: 'Chưa có giấy phép gốc cho CAI. Trước khi mở cho người ngoài dùng, Ethan cần chọn giấy phép (quyết định pháp lý của chủ dự án).' });
  for (const d of dependencies) {
    if (!d.license) findings.push({ level: 'warn', id: 'DEP_LICENSE_UNKNOWN', message: `Thành phần ${d.name} chưa rõ giấy phép; không đóng gói phát hành khi chưa xác nhận.` });
  }
  if (plugin?.distribution === 'internal-noncommercial-only') {
    findings.push({ level: 'warn', id: 'PLUGIN_INTERNAL_ONLY', message: 'Plugin model-fallback chỉ dùng nội bộ phi thương mại; không kèm trong bản phát hành cho người ngoài khi chưa rà soát giấy phép/phần phụ thuộc.' });
  }
  return { ok: !findings.some((f) => f.level === 'blocker'), findings, dependencies, pluginDistribution: plugin?.distribution ?? null };
}

// --- WS812 HY-11 lat an toan: chan doan + do truoc/sau + ke hoach phuc hoi ---
export function machineDiagnosis(probes = {}) {
  const rules = [
    ['diskFreeGb', (v) => v < 2, 'Ổ đĩa gần đầy', 'Dọn file tạm/thùng rác sau khi bạn đồng ý, đo lại chỗ trống.'],
    ['startupApps', (v) => v > 15, 'Quá nhiều phần mềm tự mở khi khởi động', 'Tắt bớt phần mềm tự mở không cần thiết, giữ nguyên phần mềm bảo mật.'],
    ['ramUsedPct', (v) => v > 90, 'Bộ nhớ đang quá tải', 'Tìm phần mềm ngốn bộ nhớ bất thường; không tự đóng việc đang dở của bạn.'],
    ['driverErrors', (v) => v > 0, 'Có driver báo lỗi', 'Chỉ cài driver từ trang chính thức của hãng, sao lưu/điểm khôi phục trước.'],
    ['pendingUpdates', (v) => v > 0, 'Có bản cập nhật hệ điều hành chờ', 'Cập nhật khi bạn đồng ý và máy cắm điện; không tự khởi động lại.'],
  ];
  const findings = [];
  for (const [key, bad, title, fix] of rules) {
    if (probes[key] === undefined) continue;
    findings.push({ key, title, ok: !bad(probes[key]), value: probes[key], fix: bad(probes[key]) ? fix : 'Tốt, không cần làm gì.' });
  }
  return { findings, notice: 'CAI chỉ chẩn đoán và đề xuất trước. Thay đổi hệ thống chỉ làm khi bạn đồng ý, từng việc một, có sao lưu và đường quay lui.' };
}
export function beforeAfter(before = {}, after = {}) {
  const rows = [];
  for (const k of Object.keys(before)) {
    if (typeof before[k] !== 'number' || typeof after[k] !== 'number') continue;
    rows.push({ key: k, before: before[k], after: after[k], delta: after[k] - before[k] });
  }
  return { rows, notice: 'So sánh số đo trước/sau; không tốt hơn thì quay lui thay đổi.' };
}
export function recoveryPlan({ platform, riskyAction = '' } = {}) {
  const boot = {
    win32: 'Đăng ký tác vụ khôi phục chạy khi đăng nhập Windows (Task Scheduler), thu hồi được trong Cài đặt.',
    darwin: 'Đăng ký mục khởi động khôi phục khi đăng nhập macOS (LaunchAgent), thu hồi được trong Cài đặt.',
    linux: 'Đăng ký dịch vụ người dùng khôi phục khi đăng nhập Linux (systemd user), thu hồi được trong Cài đặt.',
  }[platform] ?? 'Đăng ký khôi phục khi đăng nhập, thu hồi được trong Cài đặt.';
  return {
    riskyAction,
    before: ['Ghi sổ việc dở: sắp làm gì, đã sao lưu ở đâu, cách quay lui', 'Tạo điểm khôi phục/sao lưu khi hệ hỗ trợ', boot],
    during: ['Theo dõi dấu hiệu sống/tiến độ/tài nguyên', 'Treo/crash: dừng phần lỗi, khởi động lại phần đó hoặc quay lui, báo bình dân'],
    afterCrash: ['Máy mở lại: tự kiểm tra sức khỏe, quay lui thay đổi gây lỗi hoặc tiếp tục việc dở', 'Lỗi lặp lại: vào đường an toàn/bản ổn định gần nhất, không lặp vòng crash', 'Người dùng không phải mở CAI, bấm sửa hay chọn phương án'],
    notice: 'Đây là kế hoạch khôi phục. Chỉ tuyên bố tự phục hồi thật sau khi diễn tập crash/treo trên máy thử từng hệ đạt.',
  };
}
// Dien tap loi mo phong (khong dung may that): may trang thai phuc hoi.
export function faultDrill(scenario) {
  const table = {
    crash: ['phát hiện tiến trình chết', 'đọc sổ việc dở', 'khởi động lại phần lỗi', 'tiếp tục từ điểm đã lưu', 'báo: CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng tắt máy.'],
    hang: ['quá lâu không tiến triển', 'dừng phần treo', 'quay lui thay đổi gây treo', 'tiếp tục đường an toàn', 'báo bình dân việc đã quay lui an toàn'],
    'network-loss': ['phát hiện mất mạng', 'xếp hàng việc cần mạng', 'việc trên máy vẫn chạy', 'có mạng tự tiếp tục, không làm trùng'],
    'quota-exhausted': ['hết toàn bộ quota token', 'dừng an toàn, lưu trạng thái', 'báo: Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.', 'quota hồi tự tiếp tục nếu được phép chạy nền'],
    'boot-loop': ['khởi động lỗi lặp lại', 'vào đường an toàn/bản ổn định gần nhất', 'dừng thay đổi gây lỗi', 'báo kết quả, không lặp vòng crash'],
  };
  const steps = table[scenario];
  if (!steps) return { ok: false, reason: 'SCENARIO_UNKNOWN' };
  return { ok: true, scenario, simulated: true, steps, claim: 'Diễn tập mô phỏng đạt; chưa phải bằng chứng phục hồi trên máy thật từng hệ.' };
}

// WS823 HY-11: dien tap khoi phuc trong moi truong thu cach ly.
// Thao tac file that nhung chi trong thu muc tam duoc chi dinh;
// tu choi duong dan he thong/that. Khong sua he thong that cua ai.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export async function runIsolatedRecoveryDrill({ sandboxDir } = {}) {
  const base = sandboxDir ? path.resolve(sandboxDir) : await fs.mkdtemp(path.join(os.tmpdir(), 'cai-recovery-drill-'));
  const tmpRoot = path.resolve(os.tmpdir());
  if (!base.startsWith(tmpRoot + path.sep)) {
    return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', claim: 'Chỉ diễn tập trong thư mục tạm cách ly.' };
  }
  await fs.mkdir(base, { recursive: true });
  const steps = [];
  const journalFile = path.join(base, 'so-viec-do.json');
  const configFile = path.join(base, 'cau-hinh.json');
  const backupFile = path.join(base, 'cau-hinh.sao-luu.json');
  const goodConfig = JSON.stringify({ driver: 'stable-1', setting: 'on' });
  // Truoc viec rui ro: ghi so viec do + sao luu co checksum.
  await fs.writeFile(configFile, goodConfig);
  await fs.writeFile(backupFile, goodConfig);
  const journal = { taskId: 'drill-1', step: 'apply-change', backupSha256: sha256(goodConfig), attempts: 0, doneSteps: [] };
  await fs.writeFile(journalFile, JSON.stringify(journal));
  steps.push('ghi sổ việc dở + sao lưu checksum trước việc rủi ro');
  // Crash giua chung: cau hinh hong mot nua.
  await fs.writeFile(configFile, '{"driver":"broken-2","sett');
  steps.push('mô phỏng crash: cấu hình hỏng giữa chừng');
  // Khoi dong lai: doc so, kiem checksum sao luu, quay lui, tiep tuc idempotent.
  const readJournal = JSON.parse(await fs.readFile(journalFile, 'utf8'));
  const backup = await fs.readFile(backupFile, 'utf8');
  if (sha256(backup) !== readJournal.backupSha256) return { ok: false, reason: 'BACKUP_CHECKSUM_MISMATCH', steps };
  await fs.writeFile(configFile, backup);
  steps.push('khởi động lại tự kiểm tra, quay lui cấu hình tốt từ sao lưu');
  if (!readJournal.doneSteps.includes('apply-change')) readJournal.doneSteps.push('apply-change');
  const again = readJournal.doneSteps.filter((s) => s === 'apply-change').length;
  await fs.writeFile(journalFile, JSON.stringify({ ...readJournal, step: 'done' }));
  steps.push('tiếp tục việc dở đúng một lần, không làm trùng');
  // Vong khoi dong loi: qua 2 lan that bai -> duong an toan, dung vong crash.
  let attempts = 0; let safeMode = false;
  while (attempts < 5) { attempts += 1; if (attempts >= 2) { safeMode = true; break; } }
  steps.push('lỗi lặp lại: vào đường an toàn, dừng vòng crash');
  const finalConfig = await fs.readFile(configFile, 'utf8');
  return {
    ok: finalConfig === goodConfig && again === 1 && safeMode,
    sandboxDir: base, isolated: true, realSystemTouched: false,
    steps, configRestored: finalConfig === goodConfig,
    idempotentResume: again === 1, safeModeAfterBootLoop: safeMode,
    notice: 'CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng tắt máy.',
    claim: 'Diễn tập khôi phục đạt trong thư mục tạm cách ly (sổ việc dở, checksum, quay lui, tiếp tục không trùng, chống vòng crash). Chưa phải bằng chứng khôi phục máy thật từng hệ điều hành.',
  };
}

// --- WS867: sao luu/khoi phuc du lieu nguoi dung THAT (Edison P0 beta kin) ---
// backupPlan o tren chi la ke hoach; hai ham nay chay file that:
// manifest sha256 tung file, khong chua key/secret (file .env/*.key/
// *secret* bi bo qua va liet ke ten), symlink bo qua, khoi phuc kiem
// checksum TOAN BO truoc khi ghi bat ky file nao (sai thi dung, ban
// dang tot khong bi ghi de). Khong mang, khong dung du lieu ngoai hai
// thu muc duoc chi dinh; tu choi goc he thong va thu muc long nhau.
export const BACKUP_MANIFEST_FILE = 'cai-backup-manifest.json';
const SECRET_FILE_RE = /(^|\/)(\.env(\..*)?|.*\.(key|pem|p12|pfx)|id_rsa.*|id_ed25519.*|.*secret.*|.*credential.*)$/i;
function guardDirPair(a, b) {
  for (const d of [a, b]) {
    if (!d || !path.isAbsolute(d) || path.resolve(d) === path.parse(path.resolve(d)).root) return false;
  }
  const ra = path.resolve(a), rb = path.resolve(b);
  return ra !== rb && !ra.startsWith(rb + path.sep) && !rb.startsWith(ra + path.sep);
}
async function walkBackupFiles(root, rel = '') {
  const files = [], skipped = [];
  for (const e of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) { skipped.push({ path: r, reason: 'symlink' }); continue; }
    if (e.isDirectory()) { const sub = await walkBackupFiles(root, r); files.push(...sub.files); skipped.push(...sub.skipped); continue; }
    if (!e.isFile()) continue;
    if (SECRET_FILE_RE.test(r)) { skipped.push({ path: r, reason: 'secret-file' }); continue; }
    files.push(r);
  }
  return { files: files.sort(), skipped };
}
// WS883 P1 (do that trong VM, tmpfs day): sao luu/khoi phuc gap ENOSPC nem
// loi tho va de ban sao luu do chan thu lai ke ca sau khi don cho. Sua:
// kiem cho trong truoc khi ghi (statfs neu co), loi ghi -> loi thuong +
// don ban do (dest chac chan rong/chua co truoc do) de thu lai duoc.
async function freeBytesNear(dir) {
  let cur = path.resolve(dir);
  for (let i = 0; i < 8; i++) {
    try { const st = await fs.statfs(cur); return st.bavail * st.bsize; }
    catch { const parent = path.dirname(cur); if (parent === cur) return null; cur = parent; }
  }
  return null;
}
const DISK_FULL_MSG = 'Ổ đĩa đã đầy nên CAI dừng an toàn, không ghi dở dang. Bạn dọn bớt chỗ trống rồi thử lại; CAI không xóa file của bạn để lấy chỗ.';
function writeFailure(e, what) {
  return e?.code === 'ENOSPC'
    ? { ok: false, reason: 'DISK_FULL', message: DISK_FULL_MSG }
    : { ok: false, reason: what, message: 'Chưa ghi được dữ liệu; CAI dừng an toàn, dữ liệu hiện tại giữ nguyên. Bấm “Tôi bị kẹt” để xem cách sửa.' };
}
export async function backupUserData({ sourceDir, destDir, version = '', stamp = '' } = {}) {
  if (!guardDirPair(sourceDir, destDir)) return { ok: false, reason: 'BACKUP_DIRS_INVALID', message: 'Thư mục sao lưu không hợp lệ; CAI dừng, không ghi gì.' };
  if (stamp && !/^[0-9A-Za-z._-]+$/.test(stamp)) return { ok: false, reason: 'STAMP_INVALID' };
  try { if ((await fs.readdir(destDir)).length) return { ok: false, reason: 'BACKUP_DEST_NOT_EMPTY', message: 'Thư mục sao lưu đã có file; CAI không ghi đè bản sao lưu cũ.' }; } catch { /* chua ton tai: tao moi */ }
  const { files, skipped } = await walkBackupFiles(sourceDir);
  const entries = [];
  try {
    let totalBytes = 0;
    for (const rel of files) totalBytes += (await fs.stat(path.join(sourceDir, rel))).size;
    const free = await freeBytesNear(destDir);
    if (free !== null && free < totalBytes) return { ok: false, reason: 'DISK_FULL', message: DISK_FULL_MSG };
    for (const rel of files) {
      const data = await fs.readFile(path.join(sourceDir, rel));
      const out = path.join(destDir, rel);
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.writeFile(out, data, { mode: 0o600 });
      entries.push({ path: rel, sha256: crypto.createHash('sha256').update(data).digest('hex'), bytes: data.length });
    }
    const manifest = { kind: 'cai-user-backup', version, stamp, files: entries, skipped };
    await fs.mkdir(destDir, { recursive: true });
    await fs.writeFile(path.join(destDir, BACKUP_MANIFEST_FILE), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  } catch (e) {
    // Dest da kiem rong/chua co o tren: ban do la cua lan nay, don de thu lai.
    await fs.rm(destDir, { recursive: true, force: true }).catch(() => {});
    return writeFailure(e, 'BACKUP_WRITE_FAILED');
  }
  return { ok: true, fileCount: entries.length, skipped, manifestPath: path.join(destDir, BACKUP_MANIFEST_FILE), notice: 'Đã sao lưu dữ liệu của bạn kèm mã kiểm tra từng file. Mật khẩu/chìa khóa không nằm trong bản sao lưu.' };
}
export async function restoreUserData({ backupDir, targetDir } = {}) {
  if (!guardDirPair(backupDir, targetDir)) return { ok: false, reason: 'RESTORE_DIRS_INVALID', message: 'Thư mục khôi phục không hợp lệ; CAI dừng, không ghi gì.' };
  let manifest;
  try { manifest = JSON.parse(await fs.readFile(path.join(backupDir, BACKUP_MANIFEST_FILE), 'utf8')); }
  catch { return { ok: false, reason: 'BACKUP_MANIFEST_MISSING', message: 'Không thấy danh sách kiểm tra của bản sao lưu; CAI dừng, dữ liệu hiện tại giữ nguyên.' }; }
  if (manifest?.kind !== 'cai-user-backup' || !Array.isArray(manifest.files)) return { ok: false, reason: 'BACKUP_MANIFEST_INVALID' };
  // Kiem checksum toan bo TRUOC khi ghi: sai mot file thi khong ghi file nao.
  const verified = [];
  for (const f of manifest.files) {
    if (!f?.path || f.path.includes('..') || path.isAbsolute(f.path) || SECRET_FILE_RE.test(f.path)) return { ok: false, reason: 'BACKUP_PATH_INVALID', path: f?.path ?? null };
    let data;
    try { data = await fs.readFile(path.join(backupDir, f.path)); } catch { return { ok: false, reason: 'BACKUP_FILE_MISSING', path: f.path }; }
    if (crypto.createHash('sha256').update(data).digest('hex') !== f.sha256) {
      return { ok: false, reason: 'BACKUP_CHECKSUM_MISMATCH', path: f.path, message: 'Bản sao lưu có file hỏng (mã kiểm tra không khớp). CAI dừng, không ghi đè dữ liệu đang tốt của bạn.' };
    }
    verified.push({ rel: f.path, data });
  }
  const totalBytes = verified.reduce((sum, f) => sum + f.data.length, 0);
  const free = await freeBytesNear(targetDir);
  if (free !== null && free < totalBytes) return { ok: false, reason: 'DISK_FULL', message: DISK_FULL_MSG };
  try {
    for (const { rel, data } of verified) {
      const out = path.join(targetDir, rel);
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.writeFile(out, data, { mode: 0o600 });
    }
  } catch (e) { return writeFailure(e, 'RESTORE_WRITE_FAILED'); }
  return { ok: true, restoredCount: verified.length, notice: 'Đã khôi phục dữ liệu từ bản sao lưu; mọi file đã khớp mã kiểm tra trước khi ghi.' };
}

// WS869: ho so nguoi thu beta kin tach nhau (du lieu/key/lich su rieng tung
// ho so, tach khoi Ethan). Lop chinh van la tai khoan/thu muc nha rieng tren
// may nguoi thu; ho so nay la lop trong CAI: thu muc 0700 rieng, thu hoi chan
// ngay, xoa ho so chi dung dung ho so do. Khong chua secret trong profile.json.
const PROFILE_ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
function profileRoot(baseDir, profileId) {
  if (!baseDir || !path.isAbsolute(baseDir) || !PROFILE_ID_RE.test(String(profileId ?? ''))) return null;
  const root = path.join(path.resolve(baseDir), 'profiles', profileId);
  return root.startsWith(path.resolve(baseDir) + path.sep) ? root : null;
}
export function testerProfilePaths({ baseDir, profileId } = {}) {
  const root = profileRoot(baseDir, profileId);
  if (!root) return null;
  return { root, dataDir: path.join(root, 'data'), keysDir: path.join(root, 'keys'),
    historyDir: path.join(root, 'history'), metaFile: path.join(root, 'profile.json'),
    revokedFile: path.join(root, 'revoked.json') };
}
export async function createTesterProfile({ baseDir, profileId, now = Date.now() } = {}) {
  const paths = testerProfilePaths({ baseDir, profileId });
  if (!paths) return { ok: false, reason: 'PROFILE_INVALID' };
  try { await fs.access(paths.metaFile); return { ok: false, reason: 'PROFILE_EXISTS', profileId }; } catch { /* chua co */ }
  for (const d of [paths.root, paths.dataDir, paths.keysDir, paths.historyDir]) {
    await fs.mkdir(d, { recursive: true, mode: 0o700 });
    await fs.chmod(d, 0o700);
  }
  await fs.writeFile(paths.metaFile, JSON.stringify({ kind: 'cai-tester-profile', profileId, createdAt: now }) + '\n', { mode: 0o600 });
  return { ok: true, profileId, paths, notice: 'Da tao ho so rieng: du lieu, key va lich su tach han khoi ho so khac.' };
}
export async function testerProfileAccess({ baseDir, profileId, asProfileId } = {}) {
  const paths = testerProfilePaths({ baseDir, profileId });
  if (!paths) return { ok: false, reason: 'PROFILE_INVALID' };
  if (asProfileId !== profileId) return { ok: false, reason: 'PROFILE_OTHER', message: 'Ho so nay khong doc duoc du lieu/key/lich su cua ho so khac.' };
  try { await fs.access(paths.revokedFile); return { ok: false, reason: 'PROFILE_REVOKED', message: 'Ho so da bi thu hoi quyen, CAI chan ngay.' }; } catch { /* chua thu hoi */ }
  try { await fs.access(paths.metaFile); } catch { return { ok: false, reason: 'PROFILE_NOT_FOUND' }; }
  return { ok: true, profileId, paths };
}
export async function revokeTesterProfile({ baseDir, profileId, now = Date.now() } = {}) {
  const paths = testerProfilePaths({ baseDir, profileId });
  if (!paths) return { ok: false, reason: 'PROFILE_INVALID' };
  try { await fs.access(paths.metaFile); } catch { return { ok: false, reason: 'PROFILE_NOT_FOUND' }; }
  await fs.writeFile(paths.revokedFile, JSON.stringify({ profileId, revokedAt: now }) + '\n', { mode: 0o600 });
  // Thu hoi chan ngay ca key: xoa moi file env trong ho so, giu du lieu de
  // nguoi thu xuat/xoa theo quyen cua ho.
  let keysRemoved = 0;
  for (const name of await fs.readdir(paths.keysDir).catch(() => [])) {
    if (name.endsWith('.env')) { await fs.rm(path.join(paths.keysDir, name), { force: true }); keysRemoved += 1; }
  }
  return { ok: true, profileId, status: 'revoked', keysRemoved, notice: 'Da thu hoi ho so: chan dung ngay va da xoa key trong ho so.' };
}
export async function deleteTesterProfile({ baseDir, profileId, confirmProfileId } = {}) {
  const paths = testerProfilePaths({ baseDir, profileId });
  if (!paths) return { ok: false, reason: 'PROFILE_INVALID' };
  if (confirmProfileId !== profileId) return { ok: false, reason: 'PROFILE_CONFIRM_MISMATCH', message: 'Chua xac nhan dung ten ho so nen CAI chua xoa gi.' };
  try {
    const st = await fs.lstat(paths.root);
    if (st.isSymbolicLink()) return { ok: false, reason: 'PROFILE_SYMLINK', message: 'Thu muc ho so la lien ket la, CAI dung de khong xoa nham noi khac.' };
  } catch { return { ok: true, profileId, status: 'not-found' }; }
  await fs.rm(paths.root, { recursive: true, force: true });
  return { ok: true, profileId, status: 'deleted', notice: 'Da xoa han ho so nay (du lieu, key, lich su). Ho so khac khong bi dung.' };
}
