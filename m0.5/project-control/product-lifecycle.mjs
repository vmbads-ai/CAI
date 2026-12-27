// WS825 (HY-8/HY-5): dien tap vong doi that trong moi truong cach ly.
// EXTEND product-onboarding (platformPaths/OFFICIAL_REPO_URL) + product-trust
// (updatePlan/uninstallPlan/backupPlan). Chi chay trong thu muc tam cach ly,
// HOME trong, khong dung he thong that, khong secret, khong mang ngoai nguon.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { platformPaths, OFFICIAL_REPO_URL } from './product-onboarding.mjs';
import { updatePlan, uninstallPlan, backupPlan } from './product-trust.mjs';

const REF_OK = /^[A-Za-z0-9._/-]+$/;
const plain = {
  SANDBOX_OUTSIDE_TMP: 'Diễn tập chỉ chạy trong thư mục tạm cách ly để không đụng máy thật.',
  SOURCE_NOT_OFFICIAL: 'Chỉ lấy CAI từ kho chính thức để tránh phần mềm giả.',
  REF_INVALID: 'Phiên bản cần chuyển tới không hợp lệ; CAI dừng, dữ liệu của bạn nguyên vẹn.',
  REPO_DIRTY: 'Thư mục chương trình đang có thay đổi chưa lưu; CAI dừng để không ghi đè. Việc và dữ liệu của bạn không bị đụng tới.',
  CLONE_FAILED: 'Chưa tải được CAI về máy. Kiểm tra mạng rồi thử lại; việc cũ của bạn vẫn nguyên.',
  CHECKOUT_FAILED: 'Chưa chuyển được sang phiên bản đó. CAI giữ nguyên bản đang chạy và dữ liệu của bạn.',
  DATA_CHANGED: 'Dữ liệu của bạn khác trước khi cập nhật; CAI dừng và báo rõ thay vì im lặng đi tiếp.',
  VERIFY_FAILED: 'Bản mới kiểm tra chưa đạt; CAI quay lui bản trước, dữ liệu của bạn giữ nguyên.',
  REPO_OTHER_OWNER: 'Thư mục CAI đang thuộc tài khoản khác trên máy nên Git chưa cho tải. CAI không tự đổi quyền; hãy cài vào thư mục của tài khoản bạn đang dùng.',
  PLATFORM_UNSUPPORTED: 'Hệ máy này CAI chưa hỗ trợ diễn tập vòng đời; dữ liệu của bạn nguyên vẹn.',
  DISK_FULL: 'Ổ đĩa đã đầy nên CAI dừng an toàn, dữ liệu của bạn giữ nguyên. Dọn bớt chỗ trống rồi thử lại.',
  GIT_MISSING: 'Máy chưa có Git (công cụ tải bản sao CAI). Cài Git một lần theo minh họa rồi thử lại.',
};
export function plainLifecycleError(code) {
  return plain[code] ?? 'Có lỗi khi cài/cập nhật. Dữ liệu của bạn vẫn nguyên; bấm “Cần giúp đỡ” để xem cách sửa.';
}

// WS841 P1: duong dan theo platform THAT, khong ghim linux. Windows dung
// AppData\\Local (du lieu/chuong trinh) + AppData\\Roaming (cau hinh) trong
// home cach ly; macOS Library/Application Support; Linux XDG. Env tra ve
// dung chung cho platformPaths/updatePlan/backupPlan/uninstallPlan va git.
export function lifecyclePaths(platform, home) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const env = platform === 'win32'
    ? { LOCALAPPDATA: p.join(home, 'AppData', 'Local'), APPDATA: p.join(home, 'AppData', 'Roaming') }
    : platform === 'linux'
      ? { XDG_DATA_HOME: p.join(home, '.local', 'share'), XDG_CONFIG_HOME: p.join(home, '.config') }
      : {};
  return { env, paths: platformPaths(platform, { home, env }) };
}

function gitEnv(home, extraEnv = {}) {
  return { ...process.env, ...extraEnv, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'cai-drill', GIT_AUTHOR_EMAIL: 'cai-drill@local',
    GIT_COMMITTER_NAME: 'cai-drill', GIT_COMMITTER_EMAIL: 'cai-drill@local' };
}
function runGit(args, { home, gitBin = 'git', env = {} } = {}) {
  return new Promise((resolve) => {
    execFile(gitBin, args, { env: gitEnv(home, env), timeout: 300000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout), stderr: String(stderr) }));
  });
}

export async function checksumTree(dir) {
  const out = {};
  async function walk(cur, rel) {
    let entries;
    try { entries = await readdir(cur, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path.join(cur, e.name), r);
      else if (e.isFile()) out[r] = createHash('sha256').update(await readFile(path.join(cur, e.name))).digest('hex');
    }
  }
  await walk(dir, '');
  return out;
}
const sameManifest = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export async function assertRepoClean(repoDir, opts = {}) {
  const r = await runGit(['-C', repoDir, 'status', '--porcelain'], opts);
  if (!r.ok) return { ok: false, reason: 'CHECKOUT_FAILED', message: plainLifecycleError('CHECKOUT_FAILED') };
  if (r.stdout.trim()) return { ok: false, reason: 'REPO_DIRTY', message: plainLifecycleError('REPO_DIRTY') };
  return { ok: true };
}

// Tron vong: cai ban cu -> viec mau -> nang cap -> du lieu nguyen -> quay lui
// -> go giu du lieu -> cai lai nhan du lieu cu. Moi buoc do thoi gian.
export async function runLifecycleDrill({ sandboxDir, source = OFFICIAL_REPO_URL, fromRef, toRef, allowLocalSource = false, gitBin = 'git', platform = process.platform } = {}) {
  const steps = [];
  const fail = (id, label, reason, ms = 0) => {
    steps.push({ id, label, ok: false, ms, reason, message: plainLifecycleError(reason) });
    return { ok: false, failedStep: id, reason, message: plainLifecycleError(reason), steps,
      totalMs: steps.reduce((s, x) => s + x.ms, 0), isolated: true, realSystemTouched: false };
  };
  const root = path.resolve(String(sandboxDir ?? ''));
  const tmp = path.resolve(os.tmpdir());
  if (!root.startsWith(tmp + path.sep)) return fail('guard', 'Kiểm tra vùng cách ly', 'SANDBOX_OUTSIDE_TMP');
  const localSource = source.startsWith('file://') || path.isAbsolute(String(source));
  if (source !== OFFICIAL_REPO_URL && !(allowLocalSource && localSource)) return fail('guard', 'Kiểm tra nguồn chính thức', 'SOURCE_NOT_OFFICIAL');
  for (const ref of [fromRef, toRef]) {
    if (!REF_OK.test(String(ref ?? '')) || String(ref).includes('..')) return fail('guard', 'Kiểm tra phiên bản', 'REF_INVALID');
  }
  const home = path.join(root, 'home');
  const { env: platEnv, paths } = lifecyclePaths(platform, home);
  if (!paths.ok) return fail('guard', 'Kiểm tra hệ máy', 'PLATFORM_UNSUPPORTED');
  for (const d of [home, paths.workDir, paths.resultsDir, paths.backupDir, paths.configRoot]) await mkdir(d, { recursive: true });
  const opts = { home, gitBin, env: platEnv };
  const timed = async (id, label, fn) => {
    const t0 = Date.now();
    let r;
    try { r = await fn(); }
    catch (e) { // WS883: ENOSPC/loi ghi khong nem tho ra ngoai dien tap
      const reason = e?.code === 'ENOSPC' ? 'DISK_FULL' : 'VERIFY_FAILED';
      return { ok: false, reason, ms: Date.now() - t0, id, label };
    }
    const ms = Date.now() - t0;
    if (!r.ok) return { ...r, ms, id, label };
    steps.push({ id, label, ok: true, ms, ...(r.detail ?? {}) });
    return { ok: true, ms, value: r.value };
  };
  const cloneSource = async () => {
    const srcPath = String(source).replace(/^file:\/\//, '');
    const pre = localSource ? ['-c', `safe.directory=${srcPath}`, '-c', `safe.directory=${srcPath}/.git`] : [];
    const c = await runGit([...pre, 'clone', '--no-hardlinks', '--quiet', source, paths.repoDir], opts);
    if (!c.ok) return { ok: false, reason: c.code === 'ENOENT' ? 'GIT_MISSING'
      : /dubious ownership/i.test(c.stderr) ? 'REPO_OTHER_OWNER' : 'CLONE_FAILED' };
    return { ok: true };
  };
  const headOf = async () => (await runGit(['-C', paths.repoDir, 'rev-parse', 'HEAD'], opts)).stdout.trim();
  const resolveRef = async (ref) => (await runGit(['-C', paths.repoDir, 'rev-parse', `${ref}^{commit}`], opts)).stdout.trim();
  const userManifest = async () => ({
    work: await checksumTree(paths.workDir), config: await checksumTree(paths.configRoot) });

  // 1. Cai ban on dinh cu (clone + checkout fromRef)
  let r = await timed('install', 'Cài CAI bản ổn định', async () => {
    const c = await cloneSource();
    if (!c.ok) return c;
    const co = await runGit(['-C', paths.repoDir, 'checkout', '--quiet', fromRef], opts);
    if (!co.ok) return { ok: false, reason: 'CHECKOUT_FAILED' };
    return { ok: true, detail: { head: (await headOf()).slice(0, 8) } };
  });
  if (!r.ok) return fail(r.id, r.label, r.reason, r.ms);

  // 2. Viec mau + cai dat nguoi dung (du lieu tach repo)
  r = await timed('sample', 'Giao việc mẫu và lưu cài đặt', async () => {
    await writeFile(path.join(paths.resultsDir, 'ket-qua-viec-mau.txt'),
      'Việc mẫu: tóm tắt 3 dòng.\nKết quả đã kiểm chứng bằng mã kiểm tra.\n');
    await writeFile(path.join(paths.workDir, 'viec-dang-lam.txt'), 'Việc đang làm dở, không được mất khi cập nhật.\n');
    await writeFile(path.join(paths.configRoot, 'cai-dat.json'),
      JSON.stringify({ tenTroLy: 'CAI', giong: 'nam', caKhia: 'nhe' }, null, 2));
    await writeFile(paths.consentFile, JSON.stringify({ mode: 'simple', granted: true }));
    return { ok: true };
  });
  if (!r.ok) return fail(r.id, r.label, r.reason ?? 'VERIFY_FAILED', r.ms);
  const before = await userManifest();

  // 3. Nang cap: ke hoach WS811 + sao luu checksum + fetch/checkout + kiem chung
  r = await timed('upgrade', 'Nâng cấp bản mới, dữ liệu giữ nguyên', async () => {
    const clean = await assertRepoClean(paths.repoDir, opts);
    if (!clean.ok) return clean;
    const plan = updatePlan({ platform, home, env: platEnv,
      currentRef: fromRef, targetRef: toRef, repoClean: true });
    if (!plan.ok) return { ok: false, reason: plan.reason ?? 'VERIFY_FAILED' };
    const bp = backupPlan({ platform, home, env: platEnv, stamp: 'truoc-cap-nhat' });
    if (!bp.ok) return { ok: false, reason: 'VERIFY_FAILED' };
    await mkdir(bp.destination, { recursive: true });
    await cp(paths.workDir, path.join(bp.destination, 'Viec cua toi'), { recursive: true });
    await cp(paths.configRoot, path.join(bp.destination, 'cau-hinh'), { recursive: true });
    await writeFile(path.join(bp.destination, 'manifest.json'), JSON.stringify(before, null, 2));
    const f = await runGit(['-C', paths.repoDir, 'fetch', '--quiet', 'origin'], opts);
    if (!f.ok) return { ok: false, reason: 'CLONE_FAILED' };
    const co = await runGit(['-C', paths.repoDir, 'checkout', '--quiet', toRef], opts);
    if (!co.ok) return { ok: false, reason: 'CHECKOUT_FAILED' };
    if ((await headOf()) !== (await resolveRef(toRef))) return { ok: false, reason: 'VERIFY_FAILED' };
    if (!sameManifest(before, await userManifest())) return { ok: false, reason: 'DATA_CHANGED' };
    return { ok: true, detail: { head: (await headOf()).slice(0, 8), backup: 'manifest.json checksum' } };
  });
  if (!r.ok) return fail(r.id, r.label, r.reason, r.ms);

  // 4. Quay lui ban truoc
  r = await timed('rollback', 'Quay lui bản trước', async () => {
    const co = await runGit(['-C', paths.repoDir, 'checkout', '--quiet', fromRef], opts);
    if (!co.ok) return { ok: false, reason: 'CHECKOUT_FAILED' };
    if ((await headOf()) !== (await resolveRef(fromRef))) return { ok: false, reason: 'VERIFY_FAILED' };
    if (!sameManifest(before, await userManifest())) return { ok: false, reason: 'DATA_CHANGED' };
    return { ok: true, detail: { head: (await headOf()).slice(0, 8) } };
  });
  if (!r.ok) return fail(r.id, r.label, r.reason, r.ms);

  // 5. Go cai dat, giu du lieu (mac dinh WS811)
  r = await timed('uninstall', 'Gỡ chương trình, giữ việc và dữ liệu', async () => {
    const plan = uninstallPlan({ platform, home, env: platEnv });
    if (!plan.ok || plan.keep.length === 0) return { ok: false, reason: 'VERIFY_FAILED' };
    await rm(paths.repoDir, { recursive: true, force: true });
    try { await stat(paths.repoDir); return { ok: false, reason: 'VERIFY_FAILED' }; } catch { /* da go */ }
    if (!sameManifest(before, await userManifest())) return { ok: false, reason: 'DATA_CHANGED' };
    return { ok: true };
  });
  if (!r.ok) return fail(r.id, r.label, r.reason, r.ms);

  // 6. Cai lai ban moi, nhan du lieu cu
  r = await timed('reinstall', 'Cài lại và nhận dữ liệu cũ', async () => {
    const c = await cloneSource();
    if (!c.ok) return c;
    const co = await runGit(['-C', paths.repoDir, 'checkout', '--quiet', toRef], opts);
    if (!co.ok) return { ok: false, reason: 'CHECKOUT_FAILED' };
    const restored = sameManifest(before, await userManifest());
    if (!restored) return { ok: false, reason: 'DATA_CHANGED' };
    return { ok: true, detail: { head: (await headOf()).slice(0, 8), restoredUserData: true } };
  });
  if (!r.ok) return fail(r.id, r.label, r.reason, r.ms);

  return { ok: true, isolated: true, realSystemTouched: false, platform,
    dataRoot: paths.dataRoot, configRoot: paths.configRoot, repoDir: paths.repoDir, steps,
    totalMs: steps.reduce((s, x) => s + x.ms, 0),
    dataIntact: true, userFiles: Object.keys(before.work).length + Object.keys(before.config).length,
    notice: 'Cài, nâng cấp, quay lui, gỡ và cài lại đều giữ nguyên việc, kết quả và cài đặt của bạn.' };
}
