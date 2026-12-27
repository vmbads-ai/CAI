#!/usr/bin/env node
// WS920: lenh duy nhat cua ung dung CAI thong nhat.
//   cai-app [open] [--background|--no-window] [--no-tray] [--no-update]
//   cai-app status [--json]
//   cai-app install [--autostart]
//   cai-app uninstall
//   cai-app update [--check]
// Mo len la dung: monitor chua chay thi tu khoi dong nen, da chay thi
// dung lai, cua so rieng khong dung cookie trinh duyet chinh, kiem tra
// cap nhat chay nen khong chan mo app.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MONITOR_PORT, openUnifiedApp, statusUnifiedApp,
  installUnifiedApp, uninstallUnifiedApp, checkUpdate, updateUnifiedApp,
} from '../../m0.5/project-control/product-unified-app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
// WS961 P1: --help truoc day bi coi la lenh open, mo luon may chu.
if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
  console.log([
    'CAI — cách dùng:',
    '  cai-app [open] [--background|--no-window] [--no-tray] [--no-update]  Mở CAI',
    '  cai-app status [--json]     Xem CAI đang chạy chưa',
    '  cai-app install [--autostart]  Cài biểu tượng CAI (tự mở khi đăng nhập nếu chọn)',
    '  cai-app uninstall           Gỡ biểu tượng CAI, giữ nguyên dữ liệu của bạn',
    '  cai-app update [--check]    Kiểm tra hoặc cập nhật CAI',
    '  cai-app --help              Xem hướng dẫn này, không mở CAI',
  ].join('\n'));
  process.exit(0);
}
const command = ['open', 'status', 'install', 'uninstall', 'update'].includes(args[0])
  ? args[0] : 'open';
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const root = path.resolve(valueOf('--root') ?? process.env.CAI_ROOT ?? path.join(here, '..', '..'));
const homeDir = valueOf('--home') ?? process.env.HOME ?? '';
const port = Number(valueOf('--port') ?? process.env.CAI_MONITOR_PORT ?? DEFAULT_MONITOR_PORT);
const json = has('--json');
const quiet = has('--quiet');

function report(result, { failCode = 2 } = {}) {
  if (json) console.log(JSON.stringify(result, null, 2));
  else if (!quiet && result.notice) console.log(result.notice);
  if (!result.ok) process.exitCode = failCode;
}

if (command === 'open') {
  const autoUpdate = !has('--no-update') && process.env.CAI_APP_NO_UPDATE !== '1';
  report(await openUnifiedApp({
    root, homeDir, port,
    noWindow: has('--no-window'),
    background: has('--background'),
    noTray: has('--no-tray'),
    autoUpdate,
  }));
} else if (command === 'status') {
  const status = await statusUnifiedApp({ root, homeDir, port });
  if (json) {
    console.log(JSON.stringify(status, null, 2));
  } else {
    console.log(status.monitor === 'up'
      ? `CAI đang chạy tại ${status.url}`
      : 'CAI chưa chạy. Mở biểu tượng CAI hoặc gõ: npm run cai:app');
    console.log(`Bản chương trình: ${status.head ? status.head.slice(0, 9) : 'chưa rõ'}${status.branch ? ` (nhánh ${status.branch})` : ''}`);
    console.log(`Biểu tượng ứng dụng: ${status.launcher.installed ? 'đã cài' : 'chưa cài'} · Tự mở khi đăng nhập: ${status.autostart.enabled ? 'đang bật' : 'đang tắt'}`);
    console.log(`Cửa sổ: ${status.windowMode === 'tauri' ? 'app CAI riêng, không qua trình duyệt' : status.windowMode === 'app-window' ? 'cửa sổ CAI riêng' : 'mở bằng trình duyệt mặc định'}`);
    if (status.update?.notice) console.log(`Cập nhật: ${status.update.notice}`);
  }
} else if (command === 'install') {
  report(installUnifiedApp({ homeDir, root, autostart: has('--autostart') }));
} else if (command === 'uninstall') {
  report(uninstallUnifiedApp({ homeDir }));
} else if (command === 'update') {
  report(has('--check')
    ? checkUpdate({ root, homeDir })
    : updateUnifiedApp({ root, homeDir }));
}
