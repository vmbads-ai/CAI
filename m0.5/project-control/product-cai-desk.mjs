// WS843: CAI Desk tren Linux — viet lai sach (clean-room) y tuong quan ly
// ho so trinh duyet rieng + dem nguoc limit, khong sao chep ma/tai san cua
// bat ky san pham nao khac. REUSE product-desktop-summon (guardHomeDir,
// quoteDesktopExecArg) va product-onboarding (platformPaths).
//
// Pham vi hop le toi da, fail-closed:
// - Moi ho so la mot thu muc du lieu trinh duyet rieng (0700) cho tai khoan
//   cua chinh nguoi dung / ngu canh viec khac nhau; chi mo https://muse.ai/.
// - Limit tuan/thang do nguoi dung tu ghi so lieu thay tren giao dien san
//   pham; cong cu chi dem nguoc + canh bao + danh dau, khong tu doc quota.
// - Proxy rieng do nguoi dung tu khai chi khi xac nhan la proxy hop le cua
//   minh (vd proxy nha/truong/cong ty): validate scheme/host/port, TU CHOI
//   thong tin dang nhap trong URL, khong luu mat khau proxy o dang nao.
// - Khong VPN/proxy ne vung, khong nhieu tai khoan lach quota, khong dieu
//   khien trinh duyet tu xa (remote debugging/CDP), khong tu dang nhap/bam,
//   khong doc cookie/keyring, khong goi mang, khong telemetry.
import fs from 'node:fs';
import path from 'node:path';
import { guardHomeDir, quoteDesktopExecArg } from './product-desktop-summon.mjs';
import { sanitizeDesktopName } from './product-launcher.mjs';
import { platformPaths } from './product-onboarding.mjs';

export const DESK_SCHEMA = 'cai-desk-v1';
export const DESK_URL = 'https://muse.ai/';
export const DESK_BROWSERS = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'brave-browser', 'brave'];
export const LIMIT_KINDS = ['week', 'month'];
export const LIMIT_KIND_VN = { week: 'tuần', month: 'tháng' };
export const PROXY_SCHEMES = ['http', 'https', 'socks5'];
export const MAX_PROFILES = 32;
export const MAX_TAGS = 8;

export const DESK_POLICY_VN = [
  'CAI Desk chỉ mở https://muse.ai/ trong hồ sơ trình duyệt riêng của chính bạn.',
  'Hồ sơ riêng để tách ngữ cảnh việc (ví dụ cá nhân / công việc), không dùng để tạo nhiều tài khoản lách quota hay limit.',
  'Proxy chỉ dùng khi là proxy hợp lệ của bạn (nhà, trường, công ty) và bạn xác nhận điều đó; không dùng proxy/VPN để né vùng.',
  'CAI Desk không lưu mật khẩu proxy: nếu proxy cần đăng nhập, hãy đăng nhập trong trình duyệt khi được hỏi.',
  'Số limit tuần/tháng do bạn tự ghi từ giao diện Muse; CAI Desk chỉ đếm ngược và nhắc, không tự đọc quota.',
  'CAI Desk không tự đăng nhập, không tự bấm, không đọc cookie hay mật khẩu đã lưu trong trình duyệt.',
];

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const TAG_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;

export function deskRootFor({ homeDir = '', env = {} } = {}) {
  if (env.CAI_DESK_HOME) return path.resolve(String(env.CAI_DESK_HOME));
  const p = platformPaths('linux', { home: homeDir, env });
  return path.join(p.dataRoot, 'cai-desk');
}

export function validateProfileName(name) {
  const n = String(name ?? '');
  if (!NAME_RE.test(n)) {
    return { ok: false, reason: 'PROFILE_NAME_INVALID', notice: 'Tên hồ sơ chỉ gồm chữ thường a-z, số, dấu - hoặc _, tối đa 32 ký tự, bắt đầu bằng chữ hoặc số. Ví dụ: ca-nhan, cong-viec.' };
  }
  return { ok: true, name: n };
}

function cleanShortText(value, max) {
  const s = String(value ?? '').trim();
  if (!s || s.length > max || /[\0-\x1f\x7f]/.test(s)) return null;
  return s;
}

export function validateProxy(raw, { attested = false } = {}) {
  const fail = (reason, notice) => ({ ok: false, reason, notice });
  if (attested !== true) {
    return fail('PROXY_ATTESTATION_REQUIRED', 'Bạn cần xác nhận đây là proxy hợp lệ của mình (thêm --cua-toi). CAI Desk không hỗ trợ proxy/VPN né vùng hay lách quota.');
  }
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch {
    return fail('PROXY_URL_INVALID', 'Địa chỉ proxy chưa đúng dạng. Ví dụ đúng: http://proxy.nha-minh.local:3128 hoặc socks5://192.168.1.10:1080');
  }
  const scheme = u.protocol.replace(/:$/, '').toLowerCase();
  if (!PROXY_SCHEMES.includes(scheme)) {
    return fail('PROXY_SCHEME_NOT_ALLOWED', `Chỉ nhận proxy http, https hoặc socks5; không nhận "${scheme}".`);
  }
  if (u.username || u.password) {
    return fail('PROXY_CREDENTIAL_NOT_STORED', 'Không ghi tên đăng nhập/mật khẩu proxy vào CAI Desk. Hãy bỏ phần đăng nhập khỏi địa chỉ proxy; khi trình duyệt hỏi thì bạn tự nhập.');
  }
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) {
    return fail('PROXY_URL_INVALID', 'Địa chỉ proxy chỉ gồm giao thức, máy chủ và cổng, không kèm đường dẫn hay tham số.');
  }
  const host = u.hostname.toLowerCase();
  if (!host || host === '0.0.0.0' || host === '::' || /[\s_]/.test(host)) {
    return fail('PROXY_HOST_INVALID', 'Máy chủ proxy chưa hợp lệ.');
  }
  const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) && host.split('.').every((o) => Number(o) <= 255);
  const isIpv6 = host.includes(':') && /^[0-9a-f:]+$/i.test(host);
  const isName = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host);
  if (!isIpv4 && !isIpv6 && !isName) {
    return fail('PROXY_HOST_INVALID', 'Máy chủ proxy chưa hợp lệ.');
  }
  const port = Number(u.port);
  if (!u.port || !Number.isInteger(port) || port < 1 || port > 65535) {
    return fail('PROXY_PORT_INVALID', 'Proxy cần cổng rõ ràng từ 1 đến 65535. Ví dụ: http://proxy.nha-minh.local:3128');
  }
  const hostForUrl = isIpv6 ? `[${host}]` : host;
  return {
    ok: true,
    proxy: { scheme, host, port, url: `${scheme}://${hostForUrl}:${port}`, attested: true },
    notice: 'Đã ghi proxy riêng của bạn (không lưu mật khẩu).',
  };
}

function registryPath(root) { return path.join(root, 'profiles.json'); }
function profilesDir(root) { return path.join(root, 'profiles'); }
export function profileDirFor(root, name) { return path.join(profilesDir(root), name); }

function ensureDir0700(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* he thong file khong ho tro quyen */ }
}

export function ensureDesk(root) {
  ensureDir0700(root);
  ensureDir0700(profilesDir(root));
  return root;
}

export function loadRegistry(root) {
  const file = registryPath(root);
  if (!fs.existsSync(file)) return { schema: DESK_SCHEMA, profiles: {} };
  const st = fs.lstatSync(file);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw Object.assign(new Error('Tệp hồ sơ profiles.json không an toàn (liên kết tượng trưng hoặc không phải tệp thường); CAI Desk dừng để bảo vệ dữ liệu.'), { code: 'REGISTRY_UNSAFE' });
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    throw Object.assign(new Error('Tệp hồ sơ profiles.json bị hỏng; CAI Desk không tự sửa/xóa. Hãy sao lưu rồi kiểm tra lại.'), { code: 'REGISTRY_CORRUPT' });
  }
  if (!data || data.schema !== DESK_SCHEMA || typeof data.profiles !== 'object' || data.profiles === null || Array.isArray(data.profiles)) {
    throw Object.assign(new Error('Tệp hồ sơ profiles.json sai định dạng; CAI Desk dừng (fail-closed).'), { code: 'REGISTRY_SCHEMA_INVALID' });
  }
  return data;
}

export function saveRegistry(root, data) {
  ensureDesk(root);
  const file = registryPath(root);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* bo qua */ }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* bo qua */ }
}

function nowIso(now) { return (now instanceof Date ? now : new Date(now ?? Date.now())).toISOString(); }

export function createProfile(root, { name, label = '', now } = {}) {
  const v = validateProfileName(name);
  if (!v.ok) return v;
  const cleanLabel = label ? cleanShortText(label, 64) : v.name;
  if (!cleanLabel) return { ok: false, reason: 'LABEL_INVALID', notice: 'Nhãn hồ sơ tối đa 64 ký tự, không chứa ký tự điều khiển.' };
  ensureDesk(root);
  const data = loadRegistry(root);
  if (data.profiles[v.name]) return { ok: false, reason: 'PROFILE_EXISTS', notice: `Hồ sơ "${v.name}" đã có rồi.` };
  if (Object.keys(data.profiles).length >= MAX_PROFILES) {
    return { ok: false, reason: 'PROFILE_LIMIT', notice: `Đã đủ ${MAX_PROFILES} hồ sơ; hãy xóa hồ sơ không dùng trước.` };
  }
  const dir = profileDirFor(root, v.name);
  if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) {
    return { ok: false, reason: 'PROFILE_DIR_UNSAFE', notice: 'Thư mục hồ sơ là liên kết tượng trưng; CAI Desk từ chối dùng để tránh ghi nhầm chỗ.' };
  }
  ensureDir0700(dir);
  const profile = {
    name: v.name, label: cleanLabel, url: DESK_URL,
    created_at: nowIso(now), last_opened_at: null,
    pinned: false, tags: [], note: '', limits: {}, proxy: null,
  };
  data.profiles[v.name] = profile;
  saveRegistry(root, data);
  return { ok: true, profile, dir, notice: `Đã tạo hồ sơ "${v.name}" (${cleanLabel}).` };
}

export function listProfiles(root) {
  const data = loadRegistry(root);
  return Object.values(data.profiles)
    .map((p) => ({ ...p, dir: profileDirFor(root, p.name), dir_exists: fs.existsSync(profileDirFor(root, p.name)) }))
    .sort((a, b) => (b.pinned === a.pinned ? a.name.localeCompare(b.name) : b.pinned ? 1 : -1));
}

export function getProfile(root, name) {
  const v = validateProfileName(name);
  if (!v.ok) return v;
  const data = loadRegistry(root);
  const profile = data.profiles[v.name];
  if (!profile) return { ok: false, reason: 'PROFILE_NOT_FOUND', notice: `Chưa có hồ sơ "${v.name}". Xem danh sách bằng lệnh: danh-sach` };
  return { ok: true, profile, dir: profileDirFor(root, v.name) };
}

export function removeProfile(root, name, { confirm = false } = {}) {
  const got = getProfile(root, name);
  if (!got.ok) return got;
  if (confirm !== true) {
    return { ok: false, reason: 'CONFIRM_REQUIRED', notice: `Xóa hồ sơ "${name}" sẽ xóa cả đăng nhập/dữ liệu trình duyệt riêng của hồ sơ đó. Chắc chắn thì thêm --yes.` };
  }
  const dir = profileDirFor(root, name);
  const base = path.resolve(profilesDir(root));
  if (path.resolve(dir) !== path.join(base, name)) {
    return { ok: false, reason: 'PROFILE_DIR_UNSAFE', notice: 'Đường dẫn hồ sơ không an toàn; không xóa.' };
  }
  if (fs.existsSync(dir)) {
    if (fs.lstatSync(dir).isSymbolicLink()) {
      return { ok: false, reason: 'PROFILE_DIR_UNSAFE', notice: 'Thư mục hồ sơ là liên kết tượng trưng; CAI Desk không xóa theo liên kết.' };
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const data = loadRegistry(root);
  delete data.profiles[name];
  saveRegistry(root, data);
  return { ok: true, notice: `Đã xóa hồ sơ "${name}" và dữ liệu trình duyệt riêng của nó.` };
}

export function markProfile(root, name, { pinned, tags, note, label } = {}) {
  const got = getProfile(root, name);
  if (!got.ok) return got;
  const data = loadRegistry(root);
  const p = data.profiles[name];
  if (pinned !== undefined) p.pinned = pinned === true;
  if (tags !== undefined) {
    const clean = [...new Set(tags.map((t) => String(t).trim().toLowerCase()))];
    if (clean.length > MAX_TAGS || clean.some((t) => !TAG_RE.test(t))) {
      return { ok: false, reason: 'TAG_INVALID', notice: `Thẻ (tag) tối đa ${MAX_TAGS} thẻ, mỗi thẻ a-z0-9_- tối đa 24 ký tự.` };
    }
    p.tags = clean;
  }
  if (note !== undefined) {
    const n = note === '' ? '' : cleanShortText(note, 280);
    if (n === null) return { ok: false, reason: 'NOTE_INVALID', notice: 'Ghi chú tối đa 280 ký tự, không chứa ký tự điều khiển.' };
    p.note = n;
  }
  if (label !== undefined) {
    const l = cleanShortText(label, 64);
    if (!l) return { ok: false, reason: 'LABEL_INVALID', notice: 'Nhãn hồ sơ tối đa 64 ký tự.' };
    p.label = l;
  }
  saveRegistry(root, data);
  return { ok: true, profile: p, notice: `Đã đánh dấu hồ sơ "${name}".` };
}

export function setLimit(root, name, { kind, usedPercent, resetAt, now } = {}) {
  const got = getProfile(root, name);
  if (!got.ok) return got;
  if (!LIMIT_KINDS.includes(kind)) {
    return { ok: false, reason: 'LIMIT_KIND_INVALID', notice: 'Loại limit chỉ là tuan (week) hoặc thang (month).' };
  }
  const used = Number(usedPercent);
  if (!Number.isFinite(used) || used < 0 || used > 100) {
    return { ok: false, reason: 'LIMIT_USED_INVALID', notice: 'Phần trăm đã dùng phải từ 0 đến 100 (số bạn thấy trên giao diện Muse).' };
  }
  const reset = new Date(resetAt);
  if (Number.isNaN(reset.getTime())) {
    return { ok: false, reason: 'LIMIT_RESET_INVALID', notice: 'Giờ reset chưa đúng dạng. Ví dụ: 2026-12-29T22:53:00+07:00' };
  }
  const nowMs = (now instanceof Date ? now : new Date(now ?? Date.now())).getTime();
  if (reset.getTime() - nowMs > 366 * 86400_000) {
    return { ok: false, reason: 'LIMIT_RESET_TOO_FAR', notice: 'Giờ reset xa hơn 1 năm, có thể bạn gõ nhầm năm.' };
  }
  const data = loadRegistry(root);
  data.profiles[name].limits[kind] = {
    used_percent: Math.round(used * 10) / 10,
    reset_at: reset.toISOString(),
    recorded_at: nowIso(now),
    acknowledged: false,
  };
  saveRegistry(root, data);
  return { ok: true, limit: data.profiles[name].limits[kind], notice: `Đã ghi limit ${LIMIT_KIND_VN[kind]} cho "${name}": đã dùng ${used}%, reset ${reset.toISOString()}.` };
}

export function ackLimit(root, name, kind) {
  const got = getProfile(root, name);
  if (!got.ok) return got;
  if (!LIMIT_KINDS.includes(kind) || !got.profile.limits?.[kind]) {
    return { ok: false, reason: 'LIMIT_NOT_FOUND', notice: 'Chưa ghi limit này nên chưa có cảnh báo để xác nhận.' };
  }
  const data = loadRegistry(root);
  data.profiles[name].limits[kind].acknowledged = true;
  saveRegistry(root, data);
  return { ok: true, notice: `Đã đánh dấu đã biết cảnh báo limit ${LIMIT_KIND_VN[kind]} của "${name}" (vẫn đếm ngược, chỉ tắt nhắc nổi bật).` };
}

export function formatCountdown(ms) {
  if (!Number.isFinite(ms)) return 'chưa rõ';
  if (ms <= 0) return 'đã tới lúc reset — hãy xem lại số liệu trên giao diện Muse rồi ghi lại';
  const totalMin = Math.floor(ms / 60000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d} ngày ${h} giờ ${m} phút`;
  if (h > 0) return `${h} giờ ${m} phút`;
  return `${m} phút`;
}

export function limitStatus(limit, now = new Date()) {
  if (!limit) return { level: 'none', notice: 'chưa ghi limit' };
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const resetMs = new Date(limit.reset_at).getTime();
  const remainingMs = resetMs - nowMs;
  let level = 'ok';
  if (remainingMs <= 0) level = 'expired';
  else if (limit.used_percent >= 100) level = 'exhausted';
  else if (limit.used_percent >= 90) level = 'critical';
  else if (limit.used_percent >= 75) level = 'warn';
  const levelVn = {
    ok: 'còn thoải mái', warn: 'sắp chạm limit', critical: 'gần hết limit',
    exhausted: 'đã hết limit', expired: 'đã qua giờ reset, cần ghi lại số mới',
  }[level];
  // WS967d: used_percent tu so dang ky bi sua thanh chuoi payload truoc
  // day vao thang HTML dashboard (XSS). Ep so + kep 0..100 o nguon.
  const usedPercent = Number.isFinite(Number(limit.used_percent))
    ? Math.min(100, Math.max(0, Math.round(Number(limit.used_percent) * 10) / 10)) : 0;
  return {
    level, level_vn: levelVn,
    used_percent: usedPercent,
    remaining_percent: Math.max(0, Math.round((100 - usedPercent) * 10) / 10),
    reset_at: limit.reset_at, remaining_ms: remainingMs,
    countdown: formatCountdown(remainingMs),
    acknowledged: limit.acknowledged === true,
    needs_attention: ['warn', 'critical', 'exhausted', 'expired'].includes(level) && limit.acknowledged !== true,
  };
}

export function profileStatus(root, profile, now = new Date()) {
  return {
    name: profile.name, label: profile.label, pinned: profile.pinned === true,
    tags: profile.tags || [], note: profile.note || '',
    dir: profileDirFor(root, profile.name),
    proxy: profile.proxy ? profile.proxy.url : null,
    last_opened_at: profile.last_opened_at || null,
    limits: {
      week: limitStatus(profile.limits?.week, now),
      month: limitStatus(profile.limits?.month, now),
    },
  };
}

export function setProxy(root, name, raw, { attested = false } = {}) {
  const got = getProfile(root, name);
  if (!got.ok) return got;
  const v = validateProxy(raw, { attested });
  if (!v.ok) return v;
  const data = loadRegistry(root);
  data.profiles[name].proxy = v.proxy;
  saveRegistry(root, data);
  return { ok: true, proxy: v.proxy, notice: `Hồ sơ "${name}" sẽ đi qua proxy riêng ${v.proxy.url} (không lưu mật khẩu).` };
}

export function clearProxy(root, name) {
  const got = getProfile(root, name);
  if (!got.ok) return got;
  const data = loadRegistry(root);
  data.profiles[name].proxy = null;
  saveRegistry(root, data);
  return { ok: true, notice: `Đã bỏ proxy của hồ sơ "${name}"; hồ sơ đi mạng trực tiếp như bình thường.` };
}

export function buildLaunchArgs(root, profile, { app = false } = {}) {
  // Co y KHONG co co dieu khien tu xa, khong nap extension, khong tat bao mat.
  const args = [
    `--user-data-dir=${profileDirFor(root, profile.name)}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (profile.proxy?.url) {
    const v = validateProxy(profile.proxy.url, { attested: profile.proxy.attested === true });
    if (!v.ok) throw Object.assign(new Error(v.notice), { code: v.reason });
    args.push(`--proxy-server=${v.proxy.url}`);
    args.push('--proxy-bypass-list=localhost;127.0.0.1');
  }
  args.push(app ? `--app=${DESK_URL}` : DESK_URL);
  return args;
}

export function findBrowser({ env = process.env, exists = null } = {}) {
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean);
  const check = exists || ((p) => {
    try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; }
  });
  for (const name of DESK_BROWSERS) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      if (check(candidate)) return candidate;
    }
  }
  return null;
}

export function validateBrowserChoice(choice) {
  const base = path.basename(String(choice ?? ''));
  if (!DESK_BROWSERS.includes(base)) {
    return { ok: false, reason: 'BROWSER_NOT_ALLOWED', notice: `Chỉ mở bằng Chromium/Chrome/Brave (${DESK_BROWSERS.join(', ')}).` };
  }
  return { ok: true, browser: String(choice) };
}

export function touchOpened(root, name, now) {
  const data = loadRegistry(root);
  if (!data.profiles[name]) return;
  data.profiles[name].last_opened_at = nowIso(now);
  saveRegistry(root, data);
}

export function desktopEntryForProfile({ profile, nodePath, cliPath, root }) {
  if (!path.isAbsolute(nodePath) || !path.isAbsolute(cliPath) || !path.isAbsolute(root)) {
    throw new Error('nodePath/cliPath/root phai la duong dan tuyet doi');
  }
  const label = sanitizeDesktopName(profile.label || profile.name);
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=CAI Desk — ${label}`,
    `Comment=Mở Muse trong hồ sơ riêng "${profile.name}" (chỉ muse.ai)`,
    `Exec=${quoteDesktopExecArg(nodePath)} ${quoteDesktopExecArg(cliPath)} mo ${profile.name} --exec --home ${quoteDesktopExecArg(root)}`,
    'Icon=utilities-terminal',
    'Terminal=false',
    'Categories=Utility;Network;',
    'X-CAI-Desk=profile;opt-in;revocable',
    '',
  ].join('\n');
}

export function desktopEntryPathFor(homeDir, name) {
  return path.join(homeDir, '.local', 'share', 'applications', `cai-desk-${name}.desktop`);
}

export function installDesktopEntry(homeDir, { profile, nodePath, cliPath, root }) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return guard;
  const file = desktopEntryPathFor(homeDir, profile.name);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, desktopEntryForProfile({ profile, nodePath, cliPath, root }), { mode: 0o644 });
  fs.renameSync(tmp, file);
  return { ok: true, file, notice: `Đã tạo biểu tượng "CAI Desk — ${profile.label}" trong danh sách ứng dụng. Xóa bằng lệnh bieu-tuong ${profile.name} --xoa.` };
}

export function removeDesktopEntry(homeDir, name) {
  const guard = guardHomeDir(homeDir);
  if (!guard.ok) return guard;
  const v = validateProfileName(name);
  if (!v.ok) return v;
  const file = desktopEntryPathFor(homeDir, name);
  if (fs.existsSync(file)) fs.rmSync(file);
  return { ok: true, file, notice: `Đã gỡ biểu tượng của hồ sơ "${name}" (hồ sơ và dữ liệu vẫn còn).` };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderDashboardHtml(statuses, now = new Date()) {
  const cards = statuses.map((s) => {
    const limitRow = (kind) => {
      const l = s.limits[kind];
      if (l.level === 'none') return `<p>Limit ${LIMIT_KIND_VN[kind]}: chưa ghi. Ghi bằng lệnh <code>limit ${escapeHtml(s.name)} ${kind === 'week' ? 'tuan' : 'thang'} --da-dung &lt;%&gt; --reset &lt;giờ&gt;</code></p>`;
      const width = Number.isFinite(Number(l.used_percent)) ? Math.min(100, Math.max(0, Number(l.used_percent))) : 0;
      const cls = l.needs_attention ? 'attn' : 'ok';
      return `<div class="limit ${cls}"><p><strong>${LIMIT_KIND_VN[kind]}</strong>: đã dùng ${escapeHtml(l.used_percent)}% · còn ${escapeHtml(l.remaining_percent)}% · ${escapeHtml(l.level_vn)}${l.acknowledged ? ' · đã đánh dấu đã biết' : ''}</p>`
        + `<div class="bar"><div class="fill" style="width:${width}%"></div></div>`
        + `<p>Còn <strong>${escapeHtml(l.countdown)}</strong> tới reset (${escapeHtml(l.reset_at)})</p></div>`;
    };
    return `<section class="card"><h2>${s.pinned ? '📌 ' : ''}${escapeHtml(s.label)} <small>(${escapeHtml(s.name)})</small></h2>`
      + (s.tags.length ? `<p>Thẻ: ${s.tags.map(escapeHtml).join(', ')}</p>` : '')
      + (s.note ? `<p>Ghi chú: ${escapeHtml(s.note)}</p>` : '')
      + `<p>Proxy riêng: ${s.proxy ? escapeHtml(s.proxy) : 'không (đi mạng trực tiếp)'}</p>`
      + limitRow('week') + limitRow('month')
      + `<p>Mở hồ sơ: <code>node tools/cai-desk/cai-desk.mjs mo ${escapeHtml(s.name)} --exec</code></p></section>`;
  }).join('\n');
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CAI Desk — hồ sơ và limit</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;line-height:1.5;background:#fafafa;color:#111}
.card{background:#fff;border:1px solid #ddd;border-radius:12px;padding:1rem 1.25rem;margin:1rem 0}
.bar{background:#e5e5e5;border-radius:999px;height:14px;overflow:hidden}.fill{background:#2563eb;height:100%}
.limit.attn .fill{background:#dc2626}code{background:#f1f1f1;padding:.1rem .3rem;border-radius:4px}
@media(prefers-color-scheme:dark){body{background:#111;color:#eee}.card{background:#1c1c1c;border-color:#333}code{background:#2a2a2a}}</style>
</head><body>
<h1>CAI Desk — hồ sơ và limit</h1>
<p>Trang tĩnh trên máy của bạn, tạo lúc ${escapeHtml(now.toISOString())}. Không gửi dữ liệu đi đâu. Muốn số mới, chạy lại lệnh <code>giao-dien</code>.</p>
${cards || '<p>Chưa có hồ sơ nào. Tạo hồ sơ đầu tiên bằng lệnh <code>tao ca-nhan</code>.</p>'}
<h2>Quy tắc an toàn</h2><ul>${DESK_POLICY_VN.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
</body></html>
`;
}

export function writeDashboard(root, now = new Date()) {
  ensureDesk(root);
  const statuses = listProfiles(root).map((p) => profileStatus(root, p, now));
  const file = path.join(root, 'giao-dien.html');
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, renderDashboardHtml(statuses, now), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* bo qua */ }
  return { ok: true, file, statuses, notice: `Đã tạo giao diện tĩnh: ${file}` };
}

export function exportRegistry(root) {
  const data = loadRegistry(root);
  return { schema: DESK_SCHEMA, exported_at: new Date().toISOString(), profiles: data.profiles };
}

export function importRegistry(root, payload, { attestedProxy = false, now } = {}) {
  if (!payload || payload.schema !== DESK_SCHEMA || typeof payload.profiles !== 'object' || payload.profiles === null) {
    return { ok: false, reason: 'IMPORT_SCHEMA_INVALID', notice: 'Tệp nhập không đúng định dạng CAI Desk.' };
  }
  const entries = Object.entries(payload.profiles);
  if (entries.length > MAX_PROFILES) return { ok: false, reason: 'PROFILE_LIMIT', notice: `Tệp nhập có hơn ${MAX_PROFILES} hồ sơ.` };
  // Kiem tra toan bo truoc khi ghi bat ky thu gi (fail-closed, khong nhap nua voi).
  for (const [name, p] of entries) {
    if (!validateProfileName(name).ok || !p || p.name !== name || p.url !== DESK_URL) {
      return { ok: false, reason: 'IMPORT_PROFILE_INVALID', notice: `Hồ sơ "${name}" trong tệp nhập không hợp lệ.` };
    }
    if (p.proxy) {
      const v = validateProxy(p.proxy.url, { attested: attestedProxy === true });
      if (!v.ok) return { ...v, notice: `Hồ sơ "${name}": ${v.notice}` };
    }
    for (const kind of LIMIT_KINDS) {
      const l = p.limits?.[kind];
      if (l && (!Number.isFinite(l.used_percent) || l.used_percent < 0 || l.used_percent > 100 || Number.isNaN(new Date(l.reset_at).getTime()))) {
        return { ok: false, reason: 'IMPORT_LIMIT_INVALID', notice: `Limit ${LIMIT_KIND_VN[kind]} của "${name}" không hợp lệ.` };
      }
    }
  }
  ensureDesk(root);
  const data = loadRegistry(root);
  let imported = 0;
  for (const [name, p] of entries) {
    if (data.profiles[name]) continue;
    ensureDir0700(profileDirFor(root, name));
    data.profiles[name] = {
      name, label: cleanShortText(p.label, 64) || name, url: DESK_URL,
      created_at: p.created_at || nowIso(now), last_opened_at: null,
      pinned: p.pinned === true,
      tags: Array.isArray(p.tags) ? p.tags.filter((t) => TAG_RE.test(String(t))).slice(0, MAX_TAGS) : [],
      note: cleanShortText(p.note, 280) || '',
      limits: p.limits || {},
      proxy: p.proxy ? validateProxy(p.proxy.url, { attested: true }).proxy : null,
    };
    imported += 1;
  }
  saveRegistry(root, data);
  return { ok: true, imported, notice: `Đã nhập ${imported} hồ sơ (hồ sơ đã có được giữ nguyên, dữ liệu trình duyệt không đi kèm tệp nhập).` };
}

export function doctorDesk(root, { env = process.env } = {}) {
  const checks = [];
  const browser = findBrowser({ env });
  checks.push({
    id: 'browser', ok: !!browser,
    notice: browser ? `Thấy trình duyệt: ${browser}` : 'Chưa thấy Chromium/Chrome/Brave trong PATH; cài một trình duyệt rồi thử lại.',
  });
  let registryOk = true; let count = 0;
  try { count = Object.keys(loadRegistry(root).profiles).length; } catch (e) { registryOk = false; checks.push({ id: 'registry', ok: false, notice: e.message }); }
  if (registryOk) checks.push({ id: 'registry', ok: true, notice: `Tệp hồ sơ hợp lệ, có ${count} hồ sơ.` });
  const modeOf = (p) => { try { return fs.statSync(p).mode & 0o777; } catch { return null; } };
  if (fs.existsSync(root)) {
    const m = modeOf(root);
    checks.push({ id: 'root-perms', ok: m === 0o700, notice: `Thư mục CAI Desk quyền ${m?.toString(8)} (mong đợi 700).` });
  } else {
    checks.push({ id: 'root-perms', ok: true, notice: 'Chưa tạo thư mục CAI Desk; sẽ tạo với quyền 700 khi tạo hồ sơ đầu tiên.' });
  }
  for (const p of registryOk ? listProfiles(root) : []) {
    if (!p.dir_exists) checks.push({ id: `dir-${p.name}`, ok: false, notice: `Hồ sơ "${p.name}" thiếu thư mục dữ liệu; mở hồ sơ sẽ tạo lại (đăng nhập cũ không còn).` });
  }
  return { ok: checks.every((c) => c.ok), root, browser, profile_count: count, checks };
}

export function deskGuide() {
  return [
    { step: 1, title: 'Tạo hồ sơ riêng', action: 'node tools/cai-desk/cai-desk.mjs tao ca-nhan --nhan "Cá nhân"', expected: 'Thấy thông báo đã tạo hồ sơ; dữ liệu trình duyệt nằm riêng, quyền 700.' },
    { step: 2, title: 'Mở Muse trong hồ sơ đó', action: 'node tools/cai-desk/cai-desk.mjs mo ca-nhan --exec', expected: 'Chromium/Chrome mở muse.ai; bạn tự đăng nhập tài khoản của mình một lần, lần sau hồ sơ nhớ sẵn.' },
    { step: 3, title: 'Ghi limit bạn thấy trên giao diện Muse', action: 'node tools/cai-desk/cai-desk.mjs limit ca-nhan tuan --da-dung 54 --reset 2026-12-29T22:53:00+07:00', expected: 'CAI Desk đếm ngược tới giờ reset và nhắc khi sắp hết.' },
    { step: 4, title: 'Xem trạng thái / giao diện', action: 'node tools/cai-desk/cai-desk.mjs trang-thai  (hoặc: giao-dien --mo)', expected: 'Thấy % đã dùng, còn bao lâu tới reset, hồ sơ nào cần chú ý.' },
    { step: 5, title: 'Đánh dấu hồ sơ quan trọng', action: 'node tools/cai-desk/cai-desk.mjs danh-dau ca-nhan --ghim --the chinh --ghi-chu "Việc hằng ngày"', expected: 'Hồ sơ ghim hiện trước trong danh sách và giao diện.' },
    { step: 6, title: 'Proxy riêng nếu bạn có (không bắt buộc)', action: 'node tools/cai-desk/cai-desk.mjs proxy ca-nhan set http://proxy.nha-minh.local:3128 --cua-toi', expected: 'Hồ sơ đi qua proxy hợp lệ của bạn; không lưu mật khẩu proxy.' },
    { step: 7, title: 'Biểu tượng trong danh sách ứng dụng (không bắt buộc)', action: 'node tools/cai-desk/cai-desk.mjs bieu-tuong ca-nhan', expected: 'Bấm biểu tượng "CAI Desk — Cá nhân" là mở đúng hồ sơ.' },
  ];
}
