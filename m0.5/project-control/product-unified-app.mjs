// WS920: CAI thanh mot ung dung thong nhat — mot bieu tuong, mot cua so,
// khay tuy chon, tu cap nhat an toan. Module thuan (khong tu chay khi
// import): CLI o tools/cai-app/cai-app.mjs goi cac ham o day.
// Nguyen tac: chi ghi trong thu muc nha nguoi dung, chi noi chuyen voi
// monitor tren chinh may nay (127.0.0.1), cap nhat chi keo thang
// (fast-forward) khi cay sach + nhanh master, khong bao gio ghi de,
// khong force, khong dung du lieu viec/cai dat khi go cai dat.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import {
  guardHomeDir, quoteDesktopExecArg, sanitizeDesktopName,
  launcherPathFor, autostartPathFor, parseDesktopEntry,
} from './product-desktop-summon.mjs';

export const DEFAULT_MONITOR_PORT = 49380;
export const BROWSER_CANDIDATES = [
  'chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable',
  'brave', 'brave-browser',
];

export function monitorUrl(port = DEFAULT_MONITOR_PORT) {
  return `http://127.0.0.1:${port}/bat-dau`;
}
export function appProfileDir(homeDir) {
  return path.join(homeDir, '.local', 'share', 'cai', 'app-profile');
}
export function appStateDir(homeDir) {
  return path.join(homeDir, '.local', 'share', 'cai');
}
export function appCliPath(root) {
  return path.join(root, 'tools', 'cai-app', 'cai-app.mjs');
}
export function appIconPath(root) {
  const icon = path.join(root, 'tools', 'cai-browser-extension', 'icon128.png');
  return fs.existsSync(icon) ? icon : 'utilities-terminal';
}

function assertSafeDesktopValue(label, value) {
  const s = String(value ?? '');
  if (!s || /[\u0000-\u001f\u007f]/.test(s)) {
    throw new Error(`DESKTOP_VALUE_UNSAFE: ${label}`);
  }
  return s;
}

// Mot .desktop duy nhat cho ca bieu tuong ung dung lan tu khoi dong:
// Exec chay thang CLI cai-app (open / open --background), khong qua
// trinh duyet chinh, khong chen dong duoc (moi gia tri qua sanitize/
// quote, ky tu dieu khien bi tu choi thang).
export function unifiedDesktopEntry({ nodePath = 'node', cliPath, iconPath, autostart = false, name = 'CAI' } = {}) {
  if (!cliPath || !path.isAbsolute(cliPath)) throw new Error('cliPath must be absolute');
  assertSafeDesktopValue('nodePath', nodePath);
  assertSafeDesktopValue('cliPath', cliPath);
  const icon = assertSafeDesktopValue('iconPath', iconPath || 'utilities-terminal');
  const execArgs = [nodePath, cliPath, 'open', ...(autostart ? ['--background'] : [])];
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${sanitizeDesktopName(name)}`,
    autostart
      ? 'Comment=Mở CAI chạy nền khi bạn đăng nhập (chỉ khi bạn đã bật)'
      : 'Comment=Trợ lý làm việc trên máy này — mở lên là dùng',
    `Exec=${execArgs.map(quoteDesktopExecArg).join(' ')}`,
    `Icon=${icon}`,
    'Terminal=false',
    'Categories=Utility;',
    'StartupNotify=true',
  ];
  if (autostart) lines.push('X-GNOME-Autostart-enabled=true', 'X-CAI-Autostart=opt-in;default-off;revocable');
  lines.push('X-CAI-Unified-App=ws920', '');
  return lines.join('\n');
}

function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, { mode: 0o644 });
  fs.renameSync(tmp, file);
}

// Cai bieu tuong CAI (mot file duy nhat). Tu khoi dong chi ghi khi
// autostart=true (opt-in); khong bat thi khong dung file tu khoi dong cu.
export function installUnifiedApp({ homeDir, root, nodePath = process.execPath, autostart = false } = {}) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return guard;
  if (!root || !path.isAbsolute(root)) {
    return { ok: false, reason: 'ROOT_NOT_ABSOLUTE', notice: 'Chưa cài được biểu tượng CAI vì chưa rõ thư mục chương trình. Dữ liệu của bạn giữ nguyên.' };
  }
  let launcher; let auto = null;
  try {
    launcher = unifiedDesktopEntry({ nodePath, cliPath: appCliPath(root), iconPath: appIconPath(root) });
    if (autostart) {
      auto = unifiedDesktopEntry({ nodePath, cliPath: appCliPath(root), iconPath: appIconPath(root), autostart: true });
    }
  } catch {
    return { ok: false, reason: 'DESKTOP_VALUE_UNSAFE', notice: 'Chưa cài được biểu tượng CAI vì đường dẫn có ký tự lạ. Dữ liệu của bạn giữ nguyên.' };
  }
  const launcherFile = launcherPathFor(guard.home);
  writeFileAtomic(launcherFile, launcher);
  let autostartFile = null;
  if (auto) {
    autostartFile = autostartPathFor(guard.home);
    writeFileAtomic(autostartFile, auto);
  }
  return {
    ok: true, installed: true, launcherPath: launcherFile,
    autostart: Boolean(auto), autostartPath: autostartFile,
    notice: auto
      ? 'Đã cài biểu tượng CAI và bật tự mở khi đăng nhập. Bấm biểu tượng CAI là dùng ngay.'
      : 'Đã cài biểu tượng CAI vào danh sách ứng dụng. Bấm biểu tượng CAI là dùng ngay.',
  };
}

// Go bieu tuong + tu khoi dong. Khong xoa ho so cua so, trang thai hay
// bat ky du lieu nao cua nguoi dung.
export function uninstallUnifiedApp({ homeDir } = {}) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return guard;
  const removed = [];
  for (const file of [launcherPathFor(guard.home), autostartPathFor(guard.home)]) {
    if (fs.existsSync(file)) { fs.unlinkSync(file); removed.push(file); }
  }
  return {
    ok: true, installed: false, removed,
    notice: 'Đã gỡ biểu tượng CAI và tự khởi động. Việc, kết quả và cài đặt của bạn giữ nguyên.',
  };
}

// Hoi monitor tren chinh may nay con song khong (chi 127.0.0.1).
export function probeMonitor({ port = DEFAULT_MONITOR_PORT, timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/bat-dau', timeout: timeoutMs },
      (res) => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 500); },
    );
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

// WS928: vo app Tauri tach khoi trinh duyet. Tim ban chay theo thu
// tu: bien moi truong, ban bien dich trong repo, ban da cai cho
// nguoi dung. Khong thay thi quay ve cua so Chromium rieng (WS920).
export function tauriShellCandidates({ root = null, homeDir = null, env = process.env } = {}) {
  const list = [];
  if (env.CAI_TAURI_BIN) list.push(env.CAI_TAURI_BIN);
  if (root) list.push(path.join(root, 'tools', 'cai-app', 'tauri', 'src-tauri', 'target', 'release', 'cai'));
  if (homeDir) {
    list.push(path.join(homeDir, '.local', 'share', 'cai', 'bin', 'cai'));
    list.push(path.join(homeDir, '.local', 'bin', 'cai'));
  }
  return list;
}
export function findTauriShell({ root = null, homeDir = null, env = process.env } = {}) {
  if (env.CAI_APP_NO_TAURI === '1') return null;
  for (const cand of tauriShellCandidates({ root, homeDir, env })) {
    try { fs.accessSync(cand, fs.constants.X_OK); return cand; } catch { /* thu tiep */ }
  }
  return null;
}

export function findBrowser({ env = process.env } = {}) {
  const dirs = String(env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const name of BROWSER_CANDIDATES) {
    for (const dir of dirs) {
      const cand = path.join(dir, name);
      try { fs.accessSync(cand, fs.constants.X_OK); return cand; } catch { /* thu tiep */ }
    }
  }
  return null;
}

// Ke hoach cua so: uu tien cua so ung dung rieng (ho so rieng, khong
// dung cookie/dang nhap cua trinh duyet chinh), khong co thi xdg-open.
export function planWindow({ browser = null, homeDir, port = DEFAULT_MONITOR_PORT, noWindow = false, tauriShell = null } = {}) {
  const url = monitorUrl(port);
  if (noWindow) return { mode: 'none', url, command: null, args: [] };
  if (tauriShell) return { mode: 'tauri', url, command: tauriShell, args: [] };
  if (browser) {
    const profileDir = appProfileDir(homeDir);
    return {
      mode: 'app-window', url, command: browser, profileDir,
      args: [`--app=${url}`, `--user-data-dir=${profileDir}`, '--no-first-run'],
    };
  }
  return { mode: 'xdg-open', url, command: 'xdg-open', args: [url] };
}

function defaultSpawn(command, args, opts) {
  const child = spawn(command, args, opts);
  child.on('error', () => {});
  return child;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Mo CAI: monitor chua chay thi khoi dong nen roi cho san sang, da
// chay thi dung lai (khong chay trung). Khay la tuy chon, loi khong
// chan viec mo. Kiem tra cap nhat chay nen tach roi, khong chan mo app.
export async function openUnifiedApp({
  root, homeDir, port = DEFAULT_MONITOR_PORT,
  noWindow = false, background = false, noTray = false, autoUpdate = false,
  env = process.env, spawnImpl = defaultSpawn, probeImpl = probeMonitor,
  browser = undefined, tauriShell = undefined, waitMs = 20000, pollMs = 250,
} = {}) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return { ...guard, monitor: 'down' };
  const url = monitorUrl(port);
  let monitor = 'reused';
  let spawnedPid = null;
  if (!(await probeImpl({ port }))) {
    const boot = path.join(root, 'tools', 'cai-monitor', 'cai-monitor-boot.mjs');
    const nodeMajor = Number(String(process.versions.node || '0').split('.')[0]);
    const child = spawnImpl(process.execPath, nodeMajor >= 26 ? ['--jitless', '--expose-gc', '--max-old-space-size=64', '--max-semi-space-size=2', '--optimize-for-size', boot] : ['--expose-gc', '--max-old-space-size=64', '--max-semi-space-size=2', '--optimize-for-size', boot], {
      detached: true, stdio: 'ignore',
      env: { MALLOC_ARENA_MAX: '1', MALLOC_TRIM_THRESHOLD_: '65536', ...env, CAI_ROOT: root, CAI_MONITOR_PORT: String(port), HOME: guard.home }, // WS1057: it vung nho thua, env nguoi dung ghi de duoc
    });
    spawnedPid = child?.pid ?? null;
    child?.unref?.();
    monitor = 'started';
    const deadline = Date.now() + waitMs;
    let up = false;
    while (Date.now() < deadline) {
      if (await probeImpl({ port })) { up = true; break; }
      await sleep(pollMs);
    }
    if (!up) {
      return {
        ok: false, reason: 'MONITOR_NOT_READY', monitor: 'down', url, spawnedPid,
        notice: 'CAI chưa mở được trên máy này. Việc và dữ liệu của bạn giữ nguyên — bạn thử mở lại sau ít giây, hoặc bấm Tôi bị kẹt.',
      };
    }
  }

  const shell = tauriShell === undefined
    ? findTauriShell({ root, homeDir: guard.home, env }) : tauriShell;

  // Khay he thong: chi mot bieu tuong (pidfile), loi thi bao loi thuong
  // va van mo CAI binh thuong. Vo Tauri tu co khay rieng nen khong
  // chay them khay phu nua.
  let tray = shell ? 'shell' : 'skipped';
  if (!noTray && !shell) {
    const pidFile = path.join(appStateDir(guard.home), 'tray.pid');
    let alive = false;
    try {
      const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      if (pid > 0) { process.kill(pid, 0); alive = true; }
    } catch { alive = false; }
    if (alive) {
      tray = 'already-running';
    } else {
      try {
        const trayScript = path.join(root, 'tools', 'cai-tray', 'cai-tray.py');
        const child = spawnImpl('python3', [trayScript], {
          detached: true, stdio: 'ignore',
          env: { ...env, CAI_START_URL: url, HOME: guard.home },
        });
        child?.unref?.();
        if (child?.pid) {
          fs.mkdirSync(path.dirname(pidFile), { recursive: true, mode: 0o700 });
          fs.writeFileSync(pidFile, String(child.pid), { mode: 0o644 });
        }
        tray = 'started';
      } catch { tray = 'unavailable'; }
    }
  }

  let window = { mode: 'none', url };
  if (!noWindow && !background) {
    const found = browser === undefined ? findBrowser({ env }) : browser;
    window = planWindow({ browser: found, homeDir: guard.home, port, tauriShell: shell });
    try {
      if (window.profileDir) fs.mkdirSync(window.profileDir, { recursive: true, mode: 0o700 });
      const child = spawnImpl(window.command, window.args, {
        detached: true, stdio: 'ignore',
        env: { ...env, HOME: guard.home, CAI_ROOT: root, CAI_MONITOR_PORT: String(port) },
      });
      child?.unref?.();
    } catch {
      window = { ...window, mode: 'failed' };
    }
  }

  // Kiem tra cap nhat nen: tach thanh tien trinh rieng ghi trang thai
  // vao file, mo app khong cho. Tat bang --no-update / CAI_APP_NO_UPDATE=1
  // o CLI (autoUpdate=false).
  let updateCheck = 'skipped';
  if (autoUpdate) {
    try {
      const child = spawnImpl(process.execPath,
        [appCliPath(root), 'update', '--check', '--quiet', '--root', root, '--home', guard.home],
        { detached: true, stdio: 'ignore', env: { ...env, HOME: guard.home } });
      child?.unref?.();
      updateCheck = 'background';
    } catch { updateCheck = 'unavailable'; }
  }

  const notices = [monitor === 'started' ? 'Đã mở CAI.' : 'CAI đang chạy sẵn, đã mở lại cho bạn.'];
  if (tray === 'unavailable') notices.push('Biểu tượng khay chưa hiện được trên máy này, bạn vẫn dùng CAI bằng cửa sổ vừa mở.');
  if (window.mode === 'failed') notices.push(`Cửa sổ chưa tự mở được, bạn mở địa chỉ ${url} trên trình duyệt giúp CAI.`);
  return {
    ok: true, monitor, spawnedPid, url, tray,
    windowMode: window.mode, updateCheck, notice: notices.join(' '),
  };
}

// --- Cap nhat an toan: chi keo thang, ban/lech thi dung loi thuong ---
function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 120000 }).trim();
}
function gitOk(root, args) {
  try { git(root, args); return true; } catch { return false; }
}

export function readUpdateState(homeDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(appStateDir(homeDir), 'update-status.json'), 'utf8'));
  } catch { return null; }
}
function writeUpdateState(homeDir, state) {
  if (!homeDir) return;
  try {
    const file = path.join(appStateDir(homeDir), 'update-status.json');
    writeFileAtomic(file, JSON.stringify(state, null, 2) + '\n');
  } catch { /* trang thai cap nhat la phu, loi ghi khong chan gi */ }
}

export function checkUpdate({ root, homeDir = null, fetch = true } = {}) {
  let branch; let head;
  try {
    branch = git(root, ['branch', '--show-current']);
    head = git(root, ['rev-parse', 'HEAD']);
  } catch {
    return { ok: false, reason: 'NOT_A_GIT_REPO', notice: 'Chưa kiểm tra cập nhật được vì thư mục CAI không phải bản cài từ Git. Bản đang dùng vẫn nguyên.' };
  }
  const dirtyTracked = git(root, ['status', '--porcelain', '--untracked-files=no'])
    .split('\n').filter(Boolean);
  let fetched = false;
  if (fetch) {
    try { git(root, ['fetch', 'origin', 'master']); fetched = true; } catch { fetched = false; }
  }
  let remoteHead = null; let behind = null; let ahead = null; let fastForward = false;
  try {
    remoteHead = git(root, ['rev-parse', 'origin/master']);
    behind = Number(git(root, ['rev-list', '--count', 'HEAD..origin/master']));
    ahead = Number(git(root, ['rev-list', '--count', 'origin/master..HEAD']));
    fastForward = gitOk(root, ['merge-base', '--is-ancestor', 'HEAD', 'origin/master']);
  } catch { /* chua co origin/master: bao loi thuong o duoi */ }
  const result = {
    ok: true, branch, head, remoteHead, behind, ahead, fastForward,
    dirtyTracked: dirtyTracked.length, fetched,
    updateAvailable: Boolean(behind > 0 && fastForward),
    checkedAt: new Date().toISOString(),
  };
  if (remoteHead === null) {
    result.notice = 'Chưa kiểm tra được bản mới (mạng hoặc nguồn tải chưa sẵn sàng). Bản đang dùng vẫn nguyên.';
  } else if (branch !== 'master') {
    result.notice = 'Bản CAI này đang ở nhánh thử nghiệm nên CAI không tự cập nhật. Bản đang dùng vẫn nguyên.';
  } else if (dirtyTracked.length > 0) {
    result.notice = 'Có file chương trình đang sửa dở nên CAI dừng cập nhật để không ghi đè. Bản đang dùng vẫn nguyên.';
  } else if (behind > 0 && fastForward) {
    result.notice = `Có bản CAI mới hơn (${behind} bước). Gõ lệnh cập nhật hoặc mở lại CAI để lên bản mới.`;
  } else if (behind > 0) {
    result.notice = 'Bản trên máy và bản mới đã lệch nhau nên CAI không tự cập nhật để tránh mất việc. Bạn bấm Tôi bị kẹt giúp CAI.';
  } else {
    result.notice = 'CAI đang ở bản mới nhất.';
  }
  writeUpdateState(homeDir, result);
  return result;
}

export function updateUnifiedApp({ root, homeDir = null } = {}) {
  const check = checkUpdate({ root, homeDir, fetch: true });
  if (!check.ok) return check;
  if (check.branch !== 'master') {
    return { ...check, ok: false, reason: 'NOT_ON_MASTER', notice: check.notice };
  }
  if (check.dirtyTracked > 0) {
    return { ...check, ok: false, reason: 'TRACKED_DIRTY', notice: check.notice };
  }
  if (check.remoteHead === null) {
    return { ...check, ok: false, reason: 'REMOTE_UNAVAILABLE', notice: check.notice };
  }
  if (check.behind === 0) {
    return { ok: true, updated: false, from: check.head, to: check.head, notice: 'CAI đang ở bản mới nhất, không cần cập nhật.' };
  }
  if (!check.fastForward) {
    return { ...check, ok: false, reason: 'NOT_FAST_FORWARD', notice: check.notice };
  }
  // Ghi ma ban cu truoc khi keo de quay lui duoc (docs/user/CAI-DAT-VA-NANG-CAO.md).
  writeUpdateState(homeDir, { ...check, updatingFrom: check.head });
  try {
    git(root, ['pull', '--ff-only', 'origin', 'master']);
  } catch {
    return {
      ok: false, reason: 'PULL_FAILED', from: check.head,
      notice: 'Chưa cập nhật được (mạng hoặc file trùng tên). Bản cũ vẫn dùng được, dữ liệu giữ nguyên — bạn thử lại sau.',
    };
  }
  const to = git(root, ['rev-parse', 'HEAD']);
  const done = {
    ok: true, updated: true, from: check.head, to,
    notice: `Đã cập nhật CAI lên bản mới (${to.slice(0, 9)}). Việc, kết quả và cài đặt của bạn giữ nguyên.`,
  };
  writeUpdateState(homeDir, { ...check, ...done, head: to, behind: 0, updateAvailable: false });
  return done;
}

export async function statusUnifiedApp({
  root, homeDir, port = DEFAULT_MONITOR_PORT, env = process.env, probeImpl = probeMonitor,
} = {}) {
  const guard = guardHomeDir(homeDir);
  const home = guard.ok ? guard.home : String(homeDir ?? '');
  const up = await probeImpl({ port });
  let head = null; let branch = null;
  try {
    head = git(root, ['rev-parse', 'HEAD']);
    branch = git(root, ['branch', '--show-current']) || null;
  } catch { /* khong phai repo git: bao null */ }
  const launcherFile = launcherPathFor(home);
  const autostartFile = autostartPathFor(home);
  let autostartEnabled = false;
  if (fs.existsSync(autostartFile)) {
    const parsed = parseDesktopEntry(fs.readFileSync(autostartFile, 'utf8'));
    autostartEnabled = Boolean(parsed.Exec) && parsed.Hidden !== 'true'
      && parsed['X-GNOME-Autostart-enabled'] !== 'false';
  }
  const browser = findBrowser({ env });
  const shell = findTauriShell({ root, homeDir: home, env });
  return {
    ok: true,
    monitor: up ? 'up' : 'down',
    url: monitorUrl(port),
    port,
    head, branch,
    launcher: { installed: fs.existsSync(launcherFile), path: launcherFile },
    autostart: { enabled: autostartEnabled, path: autostartFile },
    windowMode: shell ? 'tauri' : (browser ? 'app-window' : 'xdg-open'),
    shell,
    browser,
    profileDir: appProfileDir(home),
    update: readUpdateState(home),
  };
}
