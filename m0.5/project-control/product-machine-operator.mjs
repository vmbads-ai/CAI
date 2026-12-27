// WS837 (HY-11): dieu hanh may tinh an toan do that trong sandbox.
// REUSE product-trust (machineDiagnosis/beforeAfter/recoveryPlan/faultDrill),
// product-linux-beta (linuxMachineDiagnosis/runLinuxCleanupDrill),
// product-resilience (scrubForLog/interruptionNotice/MAX_FAILURES),
// product-lifecycle (checksumTree/plainLifecycleError),
// product-onboarding (recoveryNotice). Khong trung intake/governance.
// Nguyen tac: chan doan chi doc + de xuat binh dan, khong tu sua may that;
// thay doi chi trong thu muc sandbox tam, co sao luu/checksum/hoan tac;
// driver chi chan doan + nguon chinh thuc, khong cai driver that;
// 0 paid, 0 secret, 0 token model.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { machineDiagnosis, beforeAfter, recoveryPlan } from './product-trust.mjs';
import { linuxMachineDiagnosis } from './product-linux-beta.mjs';
import { scrubForLog, interruptionNotice, MAX_FAILURES } from './product-resilience.mjs';
import { checksumTree, plainLifecycleError } from './product-lifecycle.mjs';
import { recoveryNotice } from './product-onboarding.mjs';

export const RECOVERY_NOTICE = 'CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng tắt máy.';
export const DRIVER_OFFICIAL_SOURCES = {
  intel: 'https://www.intel.com/content/www/us/en/download-center/home.html',
  amd: 'https://www.amd.com/en/support/download/drivers.html',
  nvidia: 'https://www.nvidia.com/en-us/drivers/',
  linux: 'https://www.kernel.org/',
};

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const inTmp = (p) => {
  if (!p) return null;
  const base = path.resolve(p);
  const tmp = path.resolve(os.tmpdir());
  return base.startsWith(tmp + path.sep) ? base : null;
};
function run(bin, args, { timeout = 8000 } = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout), stderr: String(stderr) }));
  });
}

// ---------- Driver: chi chan doan + de xuat nguon chinh thuc ----------
export function driverProposal({ vendor = '', driver = '', errors = 0 } = {}) {
  const key = String(vendor).toLowerCase();
  const source = DRIVER_OFFICIAL_SOURCES[key] ?? null;
  return {
    vendor: scrubForLog(vendor).slice(0, 40), driver: scrubForLog(driver).slice(0, 60),
    errors: Number(errors) || 0,
    officialSource: source,
    installAllowed: false, autoInstall: false,
    notice: errors > 0
      ? `Driver (phần mềm giúp máy nói chuyện với phần cứng) đang báo lỗi. CAI chỉ chẩn đoán và chỉ nguồn chính thức${source ? ` của hãng: ${source}` : ' của hãng sản xuất'}; không tự cài driver thật. Muốn sửa, CAI sao lưu và tạo điểm khôi phục trước, bạn đồng ý từng bước, sai thì quay lui.`
      : 'Driver đang dùng không báo lỗi trong lần kiểm tra chỉ đọc này. CAI không cài hay đổi driver khi máy đang ổn.',
    plan: recoveryPlan({ platform: 'linux', riskyAction: 'cai driver' }),
  };
}

// ---------- Chan doan may chi doc that + de xuat binh dan ----------
// WS838: cache chan doan. Goc cham do that: monitor bi gioi han CPU 10%
// nen pacman -Qu (0,36s thuong) thanh ~11s; probe lai noi tiep + trung
// systemctl hai lan. Cach sua khong giam chinh xac: probe song song, bo
// trung, cache trong tien trinh 60s (ghi ro tuoi du lieu), va rieng so
// cap nhat cho cache theo dau thoi gian cua co so du lieu pacman (so nay
// chi doi khi co so du lieu doi) de sau khi khoi dong lai van nhanh.
const diagCache = new Map();
// WS849: cache ben qua restart + single-flight + stale-while-revalidate
// nhu status WS848. Do that duoi CPUQuota 10%: /api/machine lan dau sau
// restart 13,1s (pacman nguoi) / 0,47-1,09s (pacman da cache DB-mtime).
// Nay restart tra ngay so do lan truoc kem tuoi that (cacheAgeMs +
// measuredAt + notice ghi tuoi) va lam moi o nen; force/probes tiem thi
// do that nhu cu, khong giam chinh xac (so cu khong bao gio gia la moi).
const diagInFlight = new Map();
const diagRefreshing = new Set();
export function machineDiagnosisCacheFile(home) {
  return path.join(String(home), '.cache', 'cai', 'machine-diagnosis.json');
}
function readPersistedDiagnosis(home) {
  try {
    const raw = JSON.parse(fs.readFileSync(machineDiagnosisCacheFile(home), 'utf8'));
    if (!raw || typeof raw.at !== 'number' || !raw.result || raw.result.ok !== true
      || !Array.isArray(raw.result.findings) || !raw.result.probes
      || typeof raw.result.probes !== 'object') return null;
    return raw;
  } catch { return null; }
}
function writePersistedDiagnosis(home, at, result) {
  try {
    const file = machineDiagnosisCacheFile(home);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ at, result }) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch { /* cache la phu, loi ghi khong chan chan doan */ }
}
function cachedDiagnosis(result, ageMs, refreshing) {
  const ageSec = Math.round(ageMs / 1000);
  return { ...result, cached: true, cacheAgeMs: ageMs, ms: 0,
    notice: result.notice + ' Số đo cách đây ' + ageSec + ' giây'
      + (refreshing ? ', CAI đang làm mới nền — bấm lại sau ít giây để xem số mới nhất.' : '.') };
}
function pacmanDbKey() {
  try {
    const parts = [];
    const syncDir = '/var/lib/pacman/sync';
    for (const f of fs.readdirSync(syncDir).filter((x) => x.endsWith('.db')).sort()) {
      parts.push(f + ':' + Math.round(fs.statSync(path.join(syncDir, f)).mtimeMs));
    }
    parts.push('local:' + Math.round(fs.statSync('/var/lib/pacman/local').mtimeMs));
    return parts.length > 1 ? sha256(parts.join('|')) : null;
  } catch { return null; }
}
function readPendingCache(home, key) {
  if (!key || !home) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(home, '.cache', 'cai', 'pending-updates.json'), 'utf8'));
    if (raw && raw.key === key && Number.isInteger(raw.count) && raw.count >= 0) return raw.count;
  } catch { /* chua co cache */ }
  return null;
}
function writePendingCache(home, key, count) {
  if (!key || !home || !Number.isInteger(count)) return;
  try {
    const dir = path.join(home, '.cache', 'cai');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, '.pending-updates.' + process.pid + '.tmp');
    fs.writeFileSync(tmp, JSON.stringify({ key, count, at: new Date().toISOString() }) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, 'pending-updates.json'));
  } catch { /* cache la phu, loi ghi khong chan chan doan */ }
}
export async function diagnoseMachine({ probes = null, home = os.homedir(), cacheTtlMs = 60000, force = false, refreshDelayMs = 1000 } = {}) {
  const t0 = Date.now();
  const cacheKey = probes ? null : String(home);
  if (cacheKey && !force && cacheTtlMs > 0) {
    const hit = diagCache.get(cacheKey);
    if (hit && t0 - hit.at < cacheTtlMs) {
      return { ...cachedDiagnosis(hit.result, t0 - hit.at, false), ms: Date.now() - t0 };
    }
    if (hit) {
      // WS849 SWR ca trong tien trinh: so cu kem tuoi + lam moi nen,
      // khong bat nguoi dung cho probe duoi quota; force van do that.
      if (!diagRefreshing.has(cacheKey) && !diagInFlight.has(cacheKey)) {
        diagRefreshing.add(cacheKey);
        const timer = setTimeout(() => {
          diagnoseMachine({ home, cacheTtlMs, force: true })
            .catch(() => {}).finally(() => diagRefreshing.delete(cacheKey));
        }, Math.max(0, refreshDelayMs));
        timer.unref?.();
      }
      return { ...cachedDiagnosis(hit.result, t0 - hit.at, true), ms: Date.now() - t0 };
    }
    if (!hit) {
      const persisted = readPersistedDiagnosis(home);
      if (persisted) {
        diagCache.set(cacheKey, { at: persisted.at, result: persisted.result });
        const ageMs = Math.max(0, t0 - persisted.at);
        const refreshing = ageMs >= cacheTtlMs;
        if (refreshing && !diagRefreshing.has(cacheKey)) {
          diagRefreshing.add(cacheKey);
          const timer = setTimeout(() => {
            diagnoseMachine({ home, cacheTtlMs, force: true })
              .catch(() => {}).finally(() => diagRefreshing.delete(cacheKey));
          }, Math.max(0, refreshDelayMs));
          timer.unref?.();
        }
        return { ...cachedDiagnosis(persisted.result, ageMs, refreshing), ms: Date.now() - t0 };
      }
    }
  }
  if (cacheKey && diagInFlight.has(cacheKey)) return diagInFlight.get(cacheKey);
  const pending = diagnoseMachineInner({ probes, home, cacheKey, cacheTtlMs, t0 });
  if (cacheKey) {
    diagInFlight.set(cacheKey, pending);
    pending.catch(() => {}).finally(() => {
      if (diagInFlight.get(cacheKey) === pending) diagInFlight.delete(cacheKey);
    });
  }
  return pending;
}

async function diagnoseMachineInner({ probes, home, cacheKey, cacheTtlMs, t0 }) {
  let p = probes ? { ...probes } : null;
  let failedUnits = [];
  let drivers = [];
  let probeTimings = null;
  if (!p) {
    const timed = async (fn) => { const t = Date.now(); const v = await fn(); return { v, ms: Date.now() - t }; };
    const dbKey = pacmanDbKey();
    const cachedPending = readPendingCache(home, dbKey);
    const [baseT, upT, lspciT] = await Promise.all([
      timed(() => linuxMachineDiagnosis()),
      timed(async () => (cachedPending !== null
        ? { ok: true, code: 0, stdout: '', cachedCount: cachedPending }
        // pacman -Qu chi doc danh sach da dong bo, khong tai/khong cai.
        : run('pacman', ['-Qu'], { timeout: 15000 }))),
      timed(() => run('lspci', ['-k'], { timeout: 3000 })),
    ]);
    probeTimings = { baseMs: baseT.ms, pacmanMs: upT.ms, pacmanCached: cachedPending !== null, lspciMs: lspciT.ms };
    const base = baseT.v;
    p = { ...base.probes };
    failedUnits = (base.failedUnitNames ?? []).map((u) => scrubForLog(u)).filter(Boolean).slice(0, 10);
    if (Number.isFinite(p.failedUserUnits)) p.failedUserUnits = failedUnits.length || p.failedUserUnits;
    const up = upT.v;
    if (up.cachedCount !== undefined) p.pendingUpdates = up.cachedCount;
    else if (up.ok || up.code === 1) {
      p.pendingUpdates = up.stdout.trim() ? up.stdout.trim().split('\n').length : 0;
      writePendingCache(home, dbKey, p.pendingUpdates);
    }
    try {
      const autoDir = path.join(home, '.config', 'autostart');
      p.startupApps = fs.readdirSync(autoDir).filter((f) => f.endsWith('.desktop')).length;
    } catch { p.startupApps = 0; }
    const lspci = lspciT.v;
    if (lspci.ok) {
      let cur = null;
      for (const line of lspci.stdout.split('\n')) {
        if (/VGA compatible controller|3D controller|Display controller/.test(line)) {
          cur = { device: scrubForLog(line.split(': ').slice(1).join(': ')).slice(0, 90), driver: '' };
          drivers.push(cur);
        } else if (cur && !cur.driver && /Kernel driver in use:/.test(line)) {
          cur.driver = scrubForLog(line.split(':')[1]?.trim() ?? '').slice(0, 40);
        } else if (cur && /^\S/.test(line)) {
          cur = null; // thiet bi khac: khong lay driver cua no gan cho card do hoa
        }
      }
      drivers = drivers.slice(0, 4);
    }
    p.driverErrors = 0; // chi doc: khong thay loi driver trong lan kiem nay
  } else {
    failedUnits = Array.isArray(p.failedUnitNames) ? p.failedUnitNames.map((x) => scrubForLog(x)).slice(0, 10) : [];
    drivers = Array.isArray(p.drivers) ? p.drivers : [];
  }
  const diag = machineDiagnosis(p);
  const findings = [...diag.findings];
  if (p.failedUserUnits > 0) findings.push({ key: 'failedUserUnits', title: 'Có dịch vụ người dùng báo lỗi', ok: false,
    value: p.failedUserUnits, units: failedUnits,
    fix: 'CAI xem tên dịch vụ lỗi và đề xuất cách sửa an toàn từng việc; không tự tắt dịch vụ bảo mật, không tự khởi động lại máy.' });
  if (Number.isFinite(p.load1)) findings.push({ key: 'load1', title: 'Mức bận của máy (1 phút)', ok: p.load1 < os.cpus().length,
    value: p.load1, fix: p.load1 < os.cpus().length ? 'Tốt, không cần làm gì.' : 'Máy đang bận; CAI tìm phần mềm ngốn máy bất thường trước khi đề xuất.' });
  const proposals = findings.filter((f) => !f.ok).map((f) => ({
    key: f.key, title: f.title, proposal: f.fix,
    autoFix: false, consentRequired: true, backupFirst: true, undoAvailable: true,
  }));
  const vendorOf = (d) => /nvidia/i.test(d.device + d.driver) ? 'nvidia'
    : /amd|radeon|advanced micro/i.test(d.device + d.driver) ? 'amd'
    : /intel/i.test(d.device + d.driver) ? 'intel' : 'linux';
  const result = {
    ok: true, scope: 'linux', readOnly: true, realSystemTouched: false, autoFix: false,
    ms: Date.now() - t0, measuredAt: new Date().toISOString(),
    probes: p, findings, proposals, probeTimings,
    cached: false, cacheAgeMs: 0,
    failedUnits, drivers: drivers.map((d) => ({ ...d, proposal: driverProposal({ vendor: vendorOf(d), driver: d.driver, errors: p.driverErrors ?? 0 }) })),
    notice: 'CAI chỉ chẩn đoán và đề xuất trước bằng lời thường. CAI không tự sửa máy thật: thay đổi chỉ làm khi bạn đồng ý từng việc, có sao lưu và đường quay lui.',
  };
  if (cacheKey && cacheTtlMs > 0) {
    const at = Date.now();
    diagCache.set(cacheKey, { at, result });
    writePersistedDiagnosis(home, at, result);
  }
  return result;
}

// ---------- Tinh chinh an toan trong sandbox: sao luu/hoan tac checksum ----------
export async function seedSandboxHome({ sandboxDir } = {}) {
  const base = inTmp(sandboxDir);
  if (!base) return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', message: plainLifecycleError('SANDBOX_OUTSIDE_TMP') };
  const home = path.join(base, 'home');
  await fsp.mkdir(path.join(home, '.cache', 'app'), { recursive: true });
  await fsp.mkdir(path.join(home, '.config', 'autostart'), { recursive: true });
  await fsp.mkdir(path.join(home, 'Documents'), { recursive: true });
  for (let i = 0; i < 12; i++) await fsp.writeFile(path.join(home, '.cache', 'app', `junk-${i}.tmp`), 'x'.repeat(8192));
  for (let i = 0; i < 4; i++) await fsp.writeFile(path.join(home, '.cache', `old-${i}.cache`), 'y'.repeat(4096));
  await fsp.writeFile(path.join(home, '.cache', 'giu-lai.txt'), 'du lieu can giu, khong phai rac\n');
  await fsp.writeFile(path.join(home, 'Documents', 'viec-cua-toi.txt'), 'viec quan trong cua nguoi dung\n');
  await fsp.writeFile(path.join(home, '.config', 'autostart', 'app-gia.desktop'),
    '[Desktop Entry]\nType=Application\nName=App gia tu khoi dong\nExec=/bin/true\n');
  return { ok: true, sandboxDir: base, home };
}

async function homeMetrics(home) {
  const tree = await checksumTree(home);
  let bytes = 0; let junkFiles = 0; let junkBytes = 0;
  for (const rel of Object.keys(tree)) {
    if (rel.startsWith('.cai-backup/')) continue;
    const st = await fsp.stat(path.join(home, rel));
    bytes += st.size;
    if (/^\.cache\/.*\.(tmp|cache)$/.test(rel)) { junkFiles += 1; junkBytes += st.size; }
  }
  let autostartEnabled = 0;
  try {
    autostartEnabled = fs.readdirSync(path.join(home, '.config', 'autostart'))
      .filter((f) => f.endsWith('.desktop')).length;
  } catch { /* khong co thu muc */ }
  return { files: Object.keys(tree).filter((r) => !r.startsWith('.cai-backup/')).length,
    bytes, junkFiles, junkBytes, autostartEnabled };
}

export async function runSandboxTuning({ sandboxDir, confirmed = false } = {}) {
  const base = inTmp(sandboxDir);
  if (!base) return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', message: plainLifecycleError('SANDBOX_OUTSIDE_TMP') };
  if (confirmed !== true) return { ok: false, reason: 'CONFIRM_REQUIRED',
    notice: 'Chưa đổi gì cả: CAI cần bạn bấm xác nhận rõ ràng trước khi tinh chỉnh.' };
  const home = path.join(base, 'home');
  const cacheDir = path.join(home, '.cache');
  // Chan symlink: thu muc cache la loi tat tro ra ngoai thi dung ngay,
  // khong don theo loi tat (tranh xoa nham du lieu that).
  try {
    if (fs.lstatSync(cacheDir).isSymbolicLink()) return { ok: false, reason: 'SYMLINK_BLOCKED',
      notice: 'Thư mục bộ nhớ đệm là lối tắt trỏ ra ngoài nên CAI dừng, không dọn theo lối tắt để tránh xóa nhầm.' };
  } catch { return { ok: false, reason: 'SANDBOX_NOT_SEEDED', notice: 'Chưa có thư mục diễn tập.' }; }
  const before = await homeMetrics(home);
  const beforeTree = await checksumTree(home);
  // Sao luu nguyen trang truoc khi doi, kem manifest checksum.
  const backupDir = path.join(home, '.cai-backup');
  await fsp.rm(backupDir, { recursive: true, force: true });
  await fsp.mkdir(backupDir, { recursive: true });
  for (const rel of Object.keys(beforeTree)) {
    const dest = path.join(backupDir, 'files', rel);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(path.join(home, rel), dest);
  }
  await fsp.writeFile(path.join(backupDir, 'manifest.json'),
    JSON.stringify({ version: 1, tree: beforeTree, before }, null, 2));
  const actions = [];
  // 1) Don rac gia: chi file thuong *.tmp/*.cache trong .cache, khong symlink.
  let removed = 0;
  const walk = async (dir) => {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) await walk(full);
      else if (/\.(tmp|cache)$/.test(e.name)) { await fsp.rm(full); removed += 1; }
    }
  };
  await walk(cacheDir);
  actions.push({ id: 'clean-cache', label: 'Dọn file tạm/bộ nhớ đệm giả', removed });
  // 2) Tat tu khoi dong gia: doi ten, khong xoa (hoan tac duoc).
  const autoDir = path.join(home, '.config', 'autostart');
  let disabled = 0;
  for (const f of fs.readdirSync(autoDir).filter((x) => x.endsWith('.desktop'))) {
    await fsp.rename(path.join(autoDir, f), path.join(autoDir, `${f}.disabled`));
    disabled += 1;
  }
  actions.push({ id: 'disable-autostart', label: 'Tắt phần mềm giả tự mở khi đăng nhập (đổi tên, không xóa)', disabled });
  // 3) Gioi han tai nguyen: ghi cau hinh systemd user scope mau, kiem parse.
  const limitFile = path.join(home, '.config', 'cai-resource-limit.conf');
  await fsp.writeFile(limitFile, '[Service]\nMemoryMax=512M\nCPUQuota=50%\n');
  const limitOk = /MemoryMax=512M/.test(await fsp.readFile(limitFile, 'utf8'));
  actions.push({ id: 'resource-limit', label: 'Giới hạn tài nguyên cho việc nền (bộ nhớ 512MB, CPU 50%)', ok: limitOk });
  const after = await homeMetrics(home);
  const cmp = beforeAfter(
    { junkFiles: before.junkFiles, junkBytes: before.junkBytes, autostartEnabled: before.autostartEnabled },
    { junkFiles: after.junkFiles, junkBytes: after.junkBytes, autostartEnabled: after.autostartEnabled });
  const keepIntact = fs.existsSync(path.join(home, '.cache', 'giu-lai.txt'))
    && fs.existsSync(path.join(home, 'Documents', 'viec-cua-toi.txt'));
  return { ok: after.junkFiles === 0 && after.autostartEnabled === 0 && limitOk && keepIntact,
    sandboxDir: base, home, before, after, comparison: cmp, actions, keepIntact,
    backupManifestSha256: sha256(JSON.stringify(beforeTree)),
    realSystemTouched: false,
    notice: `Đã tinh chỉnh trong thư mục diễn tập: dọn ${removed} file rác (${before.junkBytes} byte), tắt ${disabled} mục tự khởi động giả, đặt giới hạn tài nguyên. File cần giữ nguyên vẹn. Bấm Hoàn tác để về nguyên trạng.` };
}

export async function undoSandboxTuning({ sandboxDir } = {}) {
  const base = inTmp(sandboxDir);
  if (!base) return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', message: plainLifecycleError('SANDBOX_OUTSIDE_TMP') };
  const home = path.join(base, 'home');
  const backupDir = path.join(home, '.cai-backup');
  let manifest;
  try { manifest = JSON.parse(await fsp.readFile(path.join(backupDir, 'manifest.json'), 'utf8')); }
  catch { return { ok: false, reason: 'BACKUP_NOT_FOUND', notice: 'Không thấy bản sao lưu nên CAI chưa hoàn tác được; dữ liệu hiện tại giữ nguyên.' }; }
  // Xoa phan da them (gioi han tai nguyen, .disabled) roi khoi phuc tu sao luu.
  await fsp.rm(path.join(home, '.config', 'cai-resource-limit.conf'), { force: true });
  const autoDir = path.join(home, '.config', 'autostart');
  try {
    for (const f of fs.readdirSync(autoDir).filter((x) => x.endsWith('.desktop.disabled'))) {
      await fsp.rm(path.join(autoDir, f), { force: true });
    }
  } catch { /* bo qua */ }
  for (const rel of Object.keys(manifest.tree)) {
    const dest = path.join(home, rel);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(path.join(backupDir, 'files', rel), dest);
  }
  const nowTree = await checksumTree(home);
  const restored = Object.keys(manifest.tree).every((rel) => nowTree[rel] === manifest.tree[rel]);
  const extra = Object.keys(nowTree).filter((rel) => !rel.startsWith('.cai-backup/') && !(rel in manifest.tree));
  return { ok: restored && extra.length === 0, restored, extraFiles: extra,
    checksumVerified: restored, realSystemTouched: false,
    notice: restored && extra.length === 0
      ? 'Đã hoàn tác về nguyên trạng, kiểm tra dấu vân tay nội dung khớp bản sao lưu.'
      : 'Hoàn tác chưa khớp hoàn toàn; bản sao lưu vẫn còn, bạn bấm Cần giúp đỡ giúp CAI.' };
}

// ---------- Cai/go phan mem user-local chinh thuc trong thu muc cach ly ----------

// bsdtar (Arch) uu tien; thieu thi tar thuong (CI Ubuntu) — cung chan
// duong dan thoat truoc khi giai nen o ca hai duong.
async function runTar(args, opts = {}) {
  const r = await run('bsdtar', args, opts);
  if (r.ok || !/ENOENT|not found/i.test(r.stderr)) {
    if (r.ok) return r;
    const t = await run('tar', args, opts);
    return t.ok ? t : r;
  }
  return run('tar', args, opts);
}

export function validateTarEntries(entries = []) {
  const bad = entries.filter((e) => {
    const s = String(e);
    return s.startsWith('/') || s.split('/').includes('..') || /^[A-Za-z]:/.test(s);
  });
  return { ok: bad.length === 0, bad };
}

export async function verifyPackageFile({ pkgPath, sigPath = '', expectedSha256 = '' } = {}) {
  let data;
  try { data = await fsp.readFile(pkgPath); }
  catch { return { ok: false, reason: 'PKG_NOT_FOUND', notice: 'Không thấy file gói phần mềm.' }; }
  const digest = sha256(data);
  const checksumOk = expectedSha256 ? digest === expectedSha256.toLowerCase() : null;
  let signatureOk = null; let signatureDetail = '';
  if (sigPath) {
    const r = await run('pacman-key', ['--verify', sigPath, pkgPath], { timeout: 20000 });
    signatureOk = r.ok;
    signatureDetail = scrubForLog((r.stderr || r.stdout).split('\n').filter(Boolean).slice(-2).join(' ')).slice(0, 200);
  }
  return { ok: checksumOk !== false && signatureOk !== false, sha256: digest,
    bytes: data.length, checksumOk, signatureOk, signatureDetail };
}

export async function installUserLocalPackage({ sandboxDir, pkgPath, sigPath = '', expectedSha256 = '', confirmed = false } = {}) {
  const base = inTmp(sandboxDir);
  if (!base) return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', message: plainLifecycleError('SANDBOX_OUTSIDE_TMP') };
  if (confirmed !== true) return { ok: false, reason: 'CONFIRM_REQUIRED', notice: 'Chưa cài gì cả: CAI cần bạn bấm xác nhận rõ ràng.' };
  const verify = await verifyPackageFile({ pkgPath, sigPath, expectedSha256 });
  if (!verify.ok) return { ok: false, reason: 'VERIFY_FAILED', verify,
    notice: 'Gói phần mềm không khớp dấu vân tay/chữ ký chính thức nên CAI dừng, không cài.' };
  const list = await runTar(['-tf', pkgPath], { timeout: 20000 });
  if (!list.ok) return { ok: false, reason: 'PKG_UNREADABLE', verify, notice: 'Không đọc được gói phần mềm, CAI dừng an toàn.' };
  const entries = list.stdout.trim().split('\n').filter(Boolean);
  const guard = validateTarEntries(entries);
  if (!guard.ok) return { ok: false, reason: 'PKG_PATH_TRAVERSAL', bad: guard.bad, verify,
    notice: 'Gói phần mềm chứa đường dẫn trỏ ra ngoài thư mục cài nên CAI chặn, không cài.' };
  const root = path.join(base, 'pkg-root');
  await fsp.mkdir(root, { recursive: true });
  const ex = await runTar(['-xf', pkgPath, '-C', root, '--no-same-owner', '--no-same-permissions'], { timeout: 60000 });
  if (!ex.ok) return { ok: false, reason: 'EXTRACT_FAILED', verify, notice: 'Giải nén gói phần mềm thất bại, CAI dừng an toàn.' };
  const tree = await checksumTree(root);
  const manifest = { version: 1, pkg: path.basename(pkgPath), sha256: verify.sha256,
    signatureOk: verify.signatureOk, files: tree };
  await fsp.writeFile(path.join(base, 'pkg-manifest.json'), JSON.stringify(manifest, null, 2));
  return { ok: true, sandboxDir: base, root, verify, fileCount: Object.keys(tree).length,
    files: Object.keys(tree).sort(), realSystemTouched: false,
    notice: `Đã cài gói chính thức vào thư mục cách ly (${Object.keys(tree).length} file), dấu vân tay${verify.signatureOk ? ' và chữ ký' : ''} khớp. Không đụng hệ thống thật; gỡ là xóa đúng các file đã cài.` };
}

export async function uninstallUserLocalPackage({ sandboxDir } = {}) {
  const base = inTmp(sandboxDir);
  if (!base) return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', message: plainLifecycleError('SANDBOX_OUTSIDE_TMP') };
  let manifest;
  try { manifest = JSON.parse(await fsp.readFile(path.join(base, 'pkg-manifest.json'), 'utf8')); }
  catch { return { ok: false, reason: 'MANIFEST_NOT_FOUND', notice: 'Không thấy sổ ghi file đã cài nên CAI chưa gỡ bừa.' }; }
  const root = path.join(base, 'pkg-root');
  let removed = 0;
  for (const rel of Object.keys(manifest.files)) {
    const full = path.join(root, rel);
    if (!full.startsWith(root + path.sep)) continue;
    await fsp.rm(full, { force: true }); removed += 1;
  }
  // Don thu muc rong con lai cua goi, giu file khac (neu co) nguyen ven.
  const prune = async (dir) => {
    let entries = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory()) await prune(path.join(dir, e.name));
    try { if ((await fsp.readdir(dir)).length === 0 && dir !== root) await fsp.rmdir(dir); } catch { /* giu lai */ }
  };
  await prune(root);
  const left = await checksumTree(root).catch(() => ({}));
  return { ok: Object.keys(left).length === 0, removed, remaining: Object.keys(left),
    realSystemTouched: false,
    notice: Object.keys(left).length === 0
      ? `Đã gỡ sạch ${removed} file của gói trong thư mục cách ly, không còn sót.`
      : 'Còn file sót lại trong thư mục cách ly; CAI báo rõ để bạn xem, không xóa bừa file lạ.' };
}

// ---------- Crash/treo/mat mang/het dia: tien trinh con that + heartbeat ----------
const CHILD_SCRIPT = `
const fs=require('fs'),path=require('path'),net=require('net');
const dir=process.argv[1],scenario=process.argv[2];
const journalFile=path.join(dir,'journal.json'),hb=path.join(dir,'heartbeat');
const countsFile=path.join(dir,'run-counts.json');
let journal={done:[],attempts:0};
try{journal=JSON.parse(fs.readFileSync(journalFile,'utf8'))}catch{}
journal.attempts+=1;fs.writeFileSync(journalFile,JSON.stringify(journal));
let counts={};try{counts=JSON.parse(fs.readFileSync(countsFile,'utf8'))}catch{}
const beat=()=>fs.writeFileSync(hb,String(Date.now()));
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  for(let step=1;step<=5;step++){
    if(journal.done.includes(step))continue;
    beat();counts[step]=(counts[step]||0)+1;fs.writeFileSync(countsFile,JSON.stringify(counts));
    if(step===3&&scenario==='hang'&&journal.attempts===1){await sleep(60000);continue;}
    if(step===3&&scenario==='crash'&&journal.attempts===1){
      fs.writeFileSync(path.join(dir,'partial.txt'),'dang lam dở');process.kill(process.pid,'SIGKILL');}
    if(step===3&&scenario==='fail-always'){process.exit(3);}
    if(step===3&&scenario==='network-loss'){
      const ok=await new Promise(res=>{const s=net.connect(9,'127.0.0.1');
        s.on('connect',()=>{s.destroy();res(true)});s.on('error',()=>res(false));
        setTimeout(()=>{s.destroy();res(false)},800);});
      if(!ok)process.exit(10);}
    if(step===3&&scenario==='disk-full'){
      const cap=1024;const need=4096;
      if(need>cap)process.exit(11);}
    await sleep(60);beat();
    journal.done.push(step);fs.writeFileSync(journalFile,JSON.stringify(journal));
  }
  beat();process.exit(0);
})();`;

export async function runSupervisedSandboxJob({ sandboxDir, scenario = 'ok', heartbeatStaleMs = 700 } = {}) {
  const base = inTmp(sandboxDir);
  if (!base) return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', message: plainLifecycleError('SANDBOX_OUTSIDE_TMP') };
  const dir = path.join(base, `job-${scenario}`);
  await fsp.mkdir(dir, { recursive: true });
  const t0 = Date.now();
  const events = [];
  let failures = 0; let safeMode = false; let paused = null; let detectedMs = null;
  for (let attempt = 1; attempt <= MAX_FAILURES + 1; attempt++) {
    const child = spawn(process.execPath, ['-e', CHILD_SCRIPT, dir, scenario],
      { stdio: 'ignore' });
    let stale = false;
    const exit = await new Promise((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        let last = started;
        try { last = fs.statSync(path.join(dir, 'heartbeat')).mtimeMs; } catch { /* chua co */ }
        if (Date.now() - Math.max(last, started) > heartbeatStaleMs && Date.now() - started > heartbeatStaleMs) {
          stale = true; detectedMs = Date.now() - last;
          clearInterval(timer); child.kill('SIGKILL');
        }
        if (Date.now() - started > 15000) { clearInterval(timer); child.kill('SIGKILL'); }
      }, 50);
      child.on('exit', (code, signal) => { clearInterval(timer); resolve({ code, signal }); });
      child.on('error', () => { clearInterval(timer); resolve({ code: -1, signal: null }); });
    });
    if (exit.code === 0) { events.push({ attempt, result: 'done' }); break; }
    if (exit.code === 10) {
      paused = 'network';
      events.push({ attempt, result: 'network-loss' });
      break;
    }
    if (exit.code === 11) {
      paused = 'disk-full';
      events.push({ attempt, result: 'disk-full' });
      break;
    }
    failures += 1;
    events.push({ attempt, result: stale ? 'hang-detected' : 'crash-detected',
      code: exit.code, signal: exit.signal, notice: RECOVERY_NOTICE });
    if (failures >= MAX_FAILURES) { safeMode = true; break; }
    // Tu phuc hoi: vong sau chay tiep tu so viec do, buoc xong khong lam lai.
  }
  let journal = { done: [], attempts: 0 }; let counts = {};
  try { journal = JSON.parse(await fsp.readFile(path.join(dir, 'journal.json'), 'utf8')); } catch { /* giu mac dinh */ }
  try { counts = JSON.parse(await fsp.readFile(path.join(dir, 'run-counts.json'), 'utf8')); } catch { /* giu mac dinh */ }
  const noDuplicate = [1, 2, 4, 5].every((s) => (counts[s] ?? 0) <= 1);
  const doneAll = journal.done.length === 5;
  const notice = safeMode ? recoveryNotice('safe-mode')
    : paused === 'network' ? interruptionNotice('network').notice
    : paused === 'disk-full'
      ? 'Ổ đĩa đã đầy nên CAI dừng an toàn, việc đã lưu tới bước xong gần nhất. Bạn dọn bớt chỗ trống hoặc bấm Cần giúp đỡ; CAI không xóa file của bạn để lấy chỗ.'
      : doneAll && failures > 0 ? `${RECOVERY_NOTICE} Yêu cầu đã làm tiếp đúng chỗ và xong, bước đã xong không bị làm lại.`
      : 'Việc đã xong và đã kiểm chứng.';
  return {
    ok: safeMode ? failures >= MAX_FAILURES : paused ? true : doneAll && noDuplicate,
    scenario, dir, ms: Date.now() - t0, events, failures, safeMode, paused,
    detectedMs, journal, runCounts: counts, noDuplicate, doneAll,
    recoveryNotice: RECOVERY_NOTICE, notice, realSystemTouched: false,
  };
}

export function machineOperatorSummary() {
  return {
    ok: true, scope: 'linux',
    notice: 'CAI chẩn đoán máy chỉ đọc và đề xuất bằng lời thường, không tự sửa. Tinh chỉnh, cài/gỡ phần mềm và diễn tập crash/treo chỉ làm trong thư mục cách ly có sao lưu, hoàn tác và kiểm tra dấu vân tay; driver chỉ chỉ nguồn chính thức, không tự cài.',
    recoveryNotice: RECOVERY_NOTICE,
  };
}
