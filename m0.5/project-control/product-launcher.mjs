// WS815: widget/nut noi + phim tat + khay he thong (Linux nhe, goi /bat-dau),
// thiet ke Win/mac tuong duong chua tuyen bo dat; de tiep can + che do nhe.
// Chi tao ke hoach/noi dung file, khong tu sua he thong that cua nguoi dung:
// nguoi dung bam Dong y o ban Don gian moi ghi file khoi dong.
import { summonPlan } from './product-onboarding.mjs';

export const START_URL = 'http://127.0.0.1:49380/bat-dau';

// WS836: ten nguoi dung dat khong duoc chen dong/khoa moi vao file .desktop.
export function sanitizeDesktopName(name = 'CAI') {
  const clean = String(name ?? 'CAI').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  return clean || 'CAI';
}

export function linuxDesktopEntry({ name = 'CAI', url = START_URL } = {}) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${sanitizeDesktopName(name)} — Trợ lý làm việc`,
    'Comment=Giao việc bằng lời thường hoặc giọng nói, miễn phí mặc định',
    `Exec=xdg-open ${url}`,
    'Icon=utilities-terminal',
    'Terminal=false',
    'Categories=Utility;',
    'StartupNotify=true',
    'X-CAI-Summon=widget;tray;hotkey',
    '',
  ].join('\n');
}

export function launcherPlan(platform = 'linux', { name = 'CAI' } = {}) {
  const base = summonPlan(platform);
  if (platform === 'linux') {
    return {
      ...base, verified: 'linux-file-content',
      widget: { kind: 'desktop-entry', path: '~/.local/share/applications/cai.desktop', content: linuxDesktopEntry({ name }) },
      tray: { kind: 'status-notifier', script: 'tools/cai-tray/cai-tray.py', note: 'GNOME không có khay gốc: biểu tượng khay cần tiện ích AppIndicator/KStatusNotifierItem; không có thì dùng widget/nút nổi/phím tắt.' },
      hotkeySetup: { command: 'applyGnomeHotkey (gsettings custom-keybindings, giữ nguyên phím tắt cũ, trùng phím thì dừng; chỉ chạy khi người dùng đồng ý)', keys: base.hotkey },
      floatingButton: { inPage: true, label: `Ê ${name}`, target: '#mic' },
      autostart: { default: 'off', path: '~/.config/autostart/cai.desktop', revocable: true, note: 'Chỉ bật khi người dùng chọn; tắt là xóa đúng file này, dữ liệu giữ nguyên.' },
    };
  }
  if (platform === 'win32') {
    return {
      ...base, verified: false,
      widget: { kind: 'start-menu-shortcut', path: '%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\CAI.lnk', target: START_URL },
      tray: { kind: 'notification-area', note: 'Thiết kế tương đương, chờ máy Windows sạch kiểm chứng.' },
      hotkeySetup: { keys: base.hotkey, note: 'Đăng ký phím tắt toàn cục khi người dùng đồng ý.' },
      floatingButton: { inPage: true, label: `Ê ${name}`, target: '#mic' },
      autostart: { default: 'off', note: 'Thư mục Startup, chỉ khi người dùng chọn.' },
    };
  }
  return {
    ...base, verified: false,
    widget: { kind: 'dock-app', path: '~/Applications/CAI.app', target: START_URL },
    tray: { kind: 'menu-bar', note: 'Thiết kế tương đương, chờ máy macOS sạch kiểm chứng.' },
    hotkeySetup: { keys: base.hotkey, note: 'Đăng ký phím tắt toàn cục khi người dùng đồng ý.' },
    floatingButton: { inPage: true, label: `Ê ${name}`, target: '#mic' },
    autostart: { default: 'off', note: 'Login Items/LaunchAgent, chỉ khi người dùng chọn.' },
  };
}

// --- De tiep can + che do nhe ---
export const A11Y_COLORS = {
  normal: { fg: '#1a1a1a', bg: '#ffffff' },
  highContrast: { fg: '#000000', bg: '#ffffff' },
  dark: { fg: '#f5f5f5', bg: '#161616' },
};

function luminance(hex) {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(fg, bg) {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
}

export const KEYBOARD_SHORTCUTS = [
  { keys: 'Alt+M', action: 'Bấm để nói (micro)' },
  { keys: 'Alt+S', action: 'Cần giúp đỡ' },
  { keys: 'Alt+V', action: 'Việc mẫu model miễn phí' },
  { keys: 'Alt++', action: 'Chữ to hơn' },
  { keys: 'Alt+-', action: 'Chữ nhỏ lại' },
  { keys: 'Tab / Shift+Tab', action: 'Di chuyển giữa các nút, vòng sáng rõ chỗ đang đứng' },
];

export function accessibilityProfile({ fontScale = 1, highContrast = false, reducedMotion = false, lightMode = false } = {}) {
  const scale = Math.min(1.6, Math.max(0.9, Number(fontScale) || 1));
  const colors = highContrast ? A11Y_COLORS.highContrast : A11Y_COLORS.normal;
  return {
    fontScale: scale,
    fontSizeRem: Math.round(1.15 * scale * 100) / 100,
    buttonMinHeightPx: Math.round(48 * scale),
    colors,
    contrastRatio: contrastRatio(colors.fg, colors.bg),
    wcagAA: contrastRatio(colors.fg, colors.bg) >= 4.5,
    focusVisible: '4px solid #b35c00',
    reducedMotion: reducedMotion || lightMode,
    lightMode,
    // Che do nhe: giam tan suat lam moi, khong hieu ung, 1 viec mot luc.
    refreshMs: lightMode ? 120000 : 30000,
    maxConcurrentTasks: 1,
    animations: lightMode || reducedMotion ? 'none' : 'minimal',
    screenReader: { liveRegions: ['polite'], labelsOnAllButtons: true, notColorOnly: true },
    shortcuts: KEYBOARD_SHORTCUTS,
    css: `body{font-size:${(1.15 * scale).toFixed(2)}rem;color:${colors.fg};background:${colors.bg}}`
      + `button{min-height:${Math.round(48 * scale)}px}:focus-visible{outline:4px solid #b35c00;outline-offset:2px}`
      + ((lightMode || reducedMotion) ? '*{animation:none!important;transition:none!important}' : ''),
  };
}

// WS823: tien ich trinh duyet prototype quyen toi thieu (bang khong).
// Bam bieu tuong chi mo /bat-dau loopback; khong doc trang/cookie/mang.
export function browserExtensionPlan({ name = 'CAI' } = {}) {
  return {
    kind: 'browser-extension', verified: 'clean-chromium-profile-measured-ws836',
    dir: 'tools/cai-browser-extension',
    target: START_URL, loopbackOnly: true,
    manifest: {
      manifest_version: 3, name: `${sanitizeDesktopName(name)} — Gọi trợ lý`, version: '0.2.0',
      icons: { 128: 'icon128.png' },
      action: { default_title: `Gọi ${sanitizeDesktopName(name)}`, default_popup: 'popup.html', default_icon: 'icon128.png' },
      permissions: [], host_permissions: [],
    },
    readsPageContent: false, readsCookies: false, networkEgress: false, storesData: false,
    install: [
      'Mở trang tiện ích của trình duyệt (chrome://extensions)',
      'Bật Chế độ nhà phát triển',
      'Bấm Tải tiện ích đã giải nén, chọn thư mục tools/cai-browser-extension',
      'Ghim biểu tượng lên thanh công cụ rồi bấm thử',
    ],
    firefox: 'about:debugging → Load Temporary Add-on → manifest.json (bản thử tạm thời).',
    note: 'Bản thử cài tay; phát hành qua cửa hàng tiện ích chờ quyết định phát hành riêng.',
  };
}
