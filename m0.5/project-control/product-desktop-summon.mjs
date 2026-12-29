// WS836: goi CAI tren Linux do that — tien ich trinh duyet quyen bang khong
// (WS823), widget/launcher + nut noi (WS815), khay he thong, phim tat toan
// cuc GNOME, tu khoi dong .desktop mac dinh tat va thu hoi duoc.
// Nguyen tac: chi ghi trong thu muc nha nguoi dung (user-local), khong sudo,
// khong sua he thong, bat/tat deu hoan tac duoc, khong dung du lieu viec.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { START_URL, linuxDesktopEntry, sanitizeDesktopName } from './product-launcher.mjs';

export { sanitizeDesktopName };
export const DESKTOP_HOTKEY = '<Primary><Alt>c';
export const DESKTOP_HOTKEY_DISPLAY = 'Ctrl+Alt+C';
export const GNOME_CUSTOM_KEYBINDINGS_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys';
export const GNOME_CUSTOM_KEYBINDING_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys.custom-keybinding';
export const GNOME_CAI_KEYBINDING_PATH = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/cai/';

const SYSTEM_DIRS = ['/', '/etc', '/usr', '/bin', '/sbin', '/var', '/root', '/home'];

export function guardHomeDir(homeDir) {
  const home = String(homeDir ?? '');
  if (!path.isAbsolute(home) || SYSTEM_DIRS.includes(home)) {
    return { ok: false, reason: 'HOME_NOT_USER_LOCAL', notice: 'CAI chỉ ghi trong thư mục nhà của bạn, không ghi vào thư mục hệ thống.' };
  }
  return { ok: true, home };
}

export function quoteDesktopExecArg(arg) {
  const s = String(arg);
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s;
  return '"' + s.replace(/(["`$\\])/g, '\\$1') + '"';
}

export function linuxAutostartEntry({ name = 'CAI', nodePath = 'node', monitorPath, rootPath } = {}) {
  if (!monitorPath || !path.isAbsolute(monitorPath)) throw new Error('monitorPath must be absolute');
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${sanitizeDesktopName(name)} — Tự khởi động`,
    'Comment=Mở trợ lý CAI trên máy này khi bạn đăng nhập (chỉ khi bạn đã bật)',
    `Exec=${quoteDesktopExecArg(nodePath)} --jitless --expose-gc --max-old-space-size=64 --max-semi-space-size=2 --optimize-for-size ${quoteDesktopExecArg(monitorPath)}`,
  ];
  if (rootPath && path.isAbsolute(rootPath)) lines.push(`Path=${rootPath}`);
  lines.push(
    'Icon=utilities-terminal',
    'Terminal=false',
    'Categories=Utility;',
    'X-GNOME-Autostart-enabled=true',
    'X-CAI-Autostart=opt-in;default-off;revocable',
    '',
  );
  return lines.join('\n');
}

export function parseDesktopEntry(content) {
  const out = {};
  let inEntry = false;
  for (const raw of String(content ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '[Desktop Entry]') { inEntry = true; continue; }
    if (line.startsWith('[')) { inEntry = false; continue; }
    if (!inEntry || !line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

export function autostartPathFor(homeDir) {
  return path.join(homeDir, '.config', 'autostart', 'cai.desktop');
}
export function launcherPathFor(homeDir) {
  return path.join(homeDir, '.local', 'share', 'applications', 'cai.desktop');
}

function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content, { mode: 0o644 });
  fs.renameSync(tmp, file);
}

// Bat = ghi file autostart; tat = xoa dung file do (thu hoi sach, idempotent).
// Khong bao gio dung toi du lieu viec/cai dat khac trong thu muc nha.
export function setLinuxAutostart({ homeDir, enabled, entry } = {}) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return guard;
  const file = autostartPathFor(guard.home);
  const existedBefore = fs.existsSync(file);
  if (enabled) {
    if (!entry || !parseDesktopEntry(entry).Exec) {
      return { ok: false, reason: 'ENTRY_INVALID', notice: 'Chưa bật được tự khởi động vì thiếu thông tin chạy CAI. Việc của bạn giữ nguyên.' };
    }
    writeFileAtomic(file, entry);
    return { ok: true, enabled: true, path: file, existedBefore, notice: 'Đã bật tự khởi động. Lần sau đăng nhập, CAI sẽ tự mở trên máy này. Tắt lại bất cứ lúc nào.' };
  }
  if (existedBefore) fs.unlinkSync(file);
  return { ok: true, enabled: false, path: file, existedBefore, notice: 'Đã tắt tự khởi động. CAI không tự mở nữa; việc và dữ liệu của bạn giữ nguyên.' };
}

export function installLinuxLauncher({ homeDir, name = 'CAI', url = START_URL } = {}) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return guard;
  const file = launcherPathFor(guard.home);
  writeFileAtomic(file, linuxDesktopEntry({ name, url }));
  return { ok: true, installed: true, path: file, notice: 'Đã thêm biểu tượng CAI vào danh sách ứng dụng. Bấm biểu tượng là mở trang Bắt đầu.' };
}

export function removeLinuxLauncher({ homeDir } = {}) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return guard;
  const file = launcherPathFor(guard.home);
  const existedBefore = fs.existsSync(file);
  if (existedBefore) fs.unlinkSync(file);
  return { ok: true, installed: false, path: file, existedBefore, notice: 'Đã gỡ biểu tượng CAI khỏi danh sách ứng dụng. Dữ liệu của bạn giữ nguyên.' };
}

export function desktopSummonStatus({ homeDir } = {}) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return { ok: false, reason: guard.reason };
  const autoFile = autostartPathFor(guard.home);
  const launchFile = launcherPathFor(guard.home);
  let autostartEnabled = false;
  if (fs.existsSync(autoFile)) {
    const parsed = parseDesktopEntry(fs.readFileSync(autoFile, 'utf8'));
    autostartEnabled = Boolean(parsed.Exec) && parsed.Hidden !== 'true'
      && parsed['X-GNOME-Autostart-enabled'] !== 'false';
  }
  return {
    ok: true,
    autostart: { enabled: autostartEnabled, default: 'off', path: '~/.config/autostart/cai.desktop' },
    launcher: { installed: fs.existsSync(launchFile), path: '~/.local/share/applications/cai.desktop' },
    hotkey: { display: DESKTOP_HOTKEY_DISPLAY, binding: DESKTOP_HOTKEY, default: 'off-until-consent' },
  };
}

// --- Audit tien ich trinh duyet: quyen bang khong, chi mo loopback ---
export function auditBrowserExtension({ manifest, popupJs = '', popupHtml = '' } = {}) {
  const checks = [];
  const add = (id, ok, plain) => checks.push({ id, ok: Boolean(ok), plain });
  add('mv3', manifest?.manifest_version === 3, 'Tiện ích đúng chuẩn Manifest V3 hiện hành.');
  add('no-permissions', Array.isArray(manifest?.permissions) && manifest.permissions.length === 0,
    'Không xin quyền nào của trình duyệt.');
  add('no-host-permissions', Array.isArray(manifest?.host_permissions) && manifest.host_permissions.length === 0,
    'Không xin quyền đọc trang web nào.');
  add('no-content-script', manifest?.content_scripts === undefined, 'Không chèn mã vào trang web bạn xem.');
  add('no-background', manifest?.background === undefined, 'Không chạy nền khi bạn không bấm.');
  const banned = ['cookies', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'eval(', 'localStorage',
    'chrome.storage', 'tabs.query', 'scripting', 'history', 'bookmarks', 'downloads'];
  const found = banned.filter((b) => popupJs.includes(b));
  add('no-dangerous-api', found.length === 0, 'Mã tiện ích không đọc cookie/trang, không gửi mạng, không lưu dữ liệu.');
  const urls = [...String(popupJs).matchAll(/https?:\/\/[^\s'")]+/g)].map((m) => m[0]);
  add('loopback-only', urls.length > 0 && urls.every((u) => u === START_URL),
    'Địa chỉ duy nhất tiện ích mở là trang CAI trên chính máy này.');
  add('popup-plain', /không đọc cookie/i.test(popupHtml), 'Popup nói rõ bằng lời thường là không đọc cookie.');
  return {
    ok: checks.every((c) => c.ok), checks, bannedFound: found, urls,
    permissions: manifest?.permissions ?? null, hostPermissions: manifest?.host_permissions ?? null,
    readsPageContent: false, readsCookies: false, networkEgress: false, storesData: false,
    target: START_URL,
  };
}

// --- Phim tat toan cuc GNOME: khong ghi de phim tat san co cua nguoi dung ---
export function parseGVariantStringArray(text) {
  const s = String(text ?? '').trim();
  if (s === '@as []' || s === '[]' || s === '') return [];
  return [...s.matchAll(/'([^']*)'/g)].map((m) => m[1]);
}
export function formatGVariantStringArray(arr) {
  return '[' + arr.map((x) => `'${String(x).replace(/'/g, "\\'")}'`).join(', ') + ']';
}
function normalizeBinding(b) {
  return String(b ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

export function planGnomeHotkey({ existingPaths = [], existingBindings = {}, binding = DESKTOP_HOTKEY } = {}) {
  for (const p of existingPaths) {
    if (p === GNOME_CAI_KEYBINDING_PATH) continue;
    if (normalizeBinding(existingBindings[p]?.binding) === normalizeBinding(binding)) {
      return {
        ok: false, reason: 'HOTKEY_CONFLICT', conflictPath: p,
        notice: `Phím tắt ${DESKTOP_HOTKEY_DISPLAY} đang được một việc khác dùng. CAI không cướp phím tắt đó; bạn đổi phím tắt của việc kia hoặc chọn phím khác giúp CAI.`,
      };
    }
  }
  const pathsAfter = existingPaths.includes(GNOME_CAI_KEYBINDING_PATH)
    ? [...existingPaths] : [...existingPaths, GNOME_CAI_KEYBINDING_PATH];
  return { ok: true, pathsBefore: [...existingPaths], pathsAfter, preservedOthers: existingPaths.filter((p) => p !== GNOME_CAI_KEYBINDING_PATH) };
}

function defaultGsettingsRunner(args, env) {
  return new Promise((resolve, reject) => {
    execFile('gsettings', args, { env: env ?? process.env, timeout: 10000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()));
      else resolve(String(stdout).trim());
    });
  });
}

export async function applyGnomeHotkey({ runner = defaultGsettingsRunner, env, binding = DESKTOP_HOTKEY, command, name = 'CAI — Gọi trợ lý' } = {}) {
  if (!command) return { ok: false, reason: 'COMMAND_MISSING' };
  const listText = await runner(['get', GNOME_CUSTOM_KEYBINDINGS_SCHEMA, 'custom-keybindings'], env);
  const existingPaths = parseGVariantStringArray(listText);
  const existingBindings = {};
  for (const p of existingPaths) {
    try {
      const b = await runner(['get', `${GNOME_CUSTOM_KEYBINDING_SCHEMA}:${p}`, 'binding'], env);
      existingBindings[p] = { binding: b.replace(/^'|'$/g, '') };
    } catch { existingBindings[p] = { binding: '' }; }
  }
  const plan = planGnomeHotkey({ existingPaths, existingBindings, binding });
  if (!plan.ok) return plan;
  const child = `${GNOME_CUSTOM_KEYBINDING_SCHEMA}:${GNOME_CAI_KEYBINDING_PATH}`;
  await runner(['set', child, 'name', name], env);
  await runner(['set', child, 'command', command], env);
  await runner(['set', child, 'binding', binding], env);
  await runner(['set', GNOME_CUSTOM_KEYBINDINGS_SCHEMA, 'custom-keybindings', formatGVariantStringArray(plan.pathsAfter)], env);
  return { ok: true, binding, display: DESKTOP_HOTKEY_DISPLAY, pathsAfter: plan.pathsAfter, preservedOthers: plan.preservedOthers,
    notice: `Đã đặt phím tắt ${DESKTOP_HOTKEY_DISPLAY} để gọi CAI. Phím tắt cũ của bạn giữ nguyên; gỡ lại bất cứ lúc nào.` };
}

export async function removeGnomeHotkey({ runner = defaultGsettingsRunner, env } = {}) {
  const listText = await runner(['get', GNOME_CUSTOM_KEYBINDINGS_SCHEMA, 'custom-keybindings'], env);
  const existingPaths = parseGVariantStringArray(listText);
  const pathsAfter = existingPaths.filter((p) => p !== GNOME_CAI_KEYBINDING_PATH);
  await runner(['set', GNOME_CUSTOM_KEYBINDINGS_SCHEMA, 'custom-keybindings', formatGVariantStringArray(pathsAfter)], env);
  const child = `${GNOME_CUSTOM_KEYBINDING_SCHEMA}:${GNOME_CAI_KEYBINDING_PATH}`;
  for (const key of ['name', 'command', 'binding']) {
    try { await runner(['reset', child, key], env); } catch { /* da sach */ }
  }
  return { ok: true, pathsAfter, preservedOthers: pathsAfter, notice: 'Đã gỡ phím tắt gọi CAI. Phím tắt khác của bạn giữ nguyên.' };
}

// --- Nhan dien moi truong desktop Linux that ---
export function detectLinuxDesktop(env = process.env) {
  const desktop = String(env.XDG_CURRENT_DESKTOP || env.XDG_SESSION_DESKTOP || env.DESKTOP_SESSION || '').trim();
  const sessionType = String(env.XDG_SESSION_TYPE || '').trim();
  const isGnome = /gnome/i.test(desktop);
  const isWayland = /wayland/i.test(sessionType);
  return {
    desktop: desktop || 'chưa rõ (phiên không đồ họa hoặc chưa đăng nhập)',
    sessionType: sessionType || 'chưa rõ',
    isGnome, isWayland,
    tray: isGnome
      ? { native: false, via: 'appindicator-extension-or-fallback',
          note: 'GNOME không có khay hệ thống gốc; biểu tượng khay chỉ hiện khi có tiện ích AppIndicator/KStatusNotifierItem. Không có tiện ích đó thì dùng biểu tượng ứng dụng, nút nổi Ê CAI và phím tắt.' }
      : { native: null, via: 'status-notifier',
          note: 'Môi trường có khay StatusNotifier thì biểu tượng CAI hiện ở khay; chưa kiểm chứng trên môi trường này.' },
    hotkey: isGnome
      ? { supported: true, via: 'gsettings custom-keybindings', display: DESKTOP_HOTKEY_DISPLAY }
      : { supported: null, via: 'desktop-environment-settings', display: DESKTOP_HOTKEY_DISPLAY,
          note: 'Môi trường khác GNOME đặt phím tắt trong Cài đặt của môi trường đó; chưa kiểm chứng tại đây.' },
  };
}

export function desktopSummonPlan({ homeDir, name = 'CAI', env = process.env } = {}) {
  const status = homeDir ? desktopSummonStatus({ homeDir }) : { ok: false };
  return {
    kind: 'linux-desktop-summon', target: START_URL, loopbackOnly: true,
    environment: detectLinuxDesktop(env),
    extension: { dir: 'tools/cai-browser-extension', permissions: [], hostPermissions: [],
      readsPageContent: false, readsCookies: false, networkEgress: false, storesData: false },
    widget: { kind: 'desktop-entry', path: '~/.local/share/applications/cai.desktop' },
    floatingButton: { inPage: true, label: `Ê ${sanitizeDesktopName(name)}`, target: '#mic' },
    tray: { kind: 'status-notifier-appindicator', script: 'tools/cai-tray/cai-tray.py', default: 'off-until-consent' },
    hotkey: { display: DESKTOP_HOTKEY_DISPLAY, binding: DESKTOP_HOTKEY, default: 'off-until-consent',
      conflictGuard: 'Không ghi đè phím tắt sẵn có; trùng phím thì dừng và báo lời thường.' },
    autostart: { default: 'off', path: '~/.config/autostart/cai.desktop', revocable: true,
      enabled: status.ok ? status.autostart.enabled : null },
    launcherInstalled: status.ok ? status.launcher.installed : null,
    notice: 'Tự khởi động và phím tắt mặc định tắt, chỉ bật khi bạn đồng ý và tắt lại được ngay. CAI chỉ ghi file trong thư mục nhà của bạn.',
  };
}
