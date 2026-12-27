#!/usr/bin/env node
// WS843: CAI Desk Linux CLI tieng Viet. Module logic:
// m0.5/project-control/product-cai-desk.mjs (REUSE desktop-summon/onboarding).
// Mac dinh mo ho so la dry-run (chi in lenh); them --exec de mo that.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DESK_POLICY_VN, LIMIT_KIND_VN, ackLimit, buildLaunchArgs, clearProxy,
  createProfile, deskGuide, deskRootFor, doctorDesk, exportRegistry,
  findBrowser, getProfile, importRegistry, installDesktopEntry,
  limitStatus, listProfiles, markProfile, profileStatus, removeDesktopEntry,
  removeProfile, setLimit, setProxy, touchOpened, validateBrowserChoice,
  writeDashboard, ensureDesk, profileDirFor,
} from '../../m0.5/project-control/product-cai-desk.mjs';

const CLI_PATH = fileURLToPath(import.meta.url);
const KIND_ALIAS = { tuan: 'week', week: 'week', thang: 'month', month: 'month' };

const HELP = `CAI Desk (Linux) — hồ sơ Chrome/Chromium riêng cho Muse + đếm ngược limit

Cách dùng: node tools/cai-desk/cai-desk.mjs <lệnh> [tham số] [--home <thư-mục>]

Lệnh:
  tao <ten> [--nhan "Nhãn"]                 Tạo hồ sơ riêng (thư mục dữ liệu quyền 700)
  danh-sach [--json]                        Liệt kê hồ sơ (hồ sơ ghim hiện trước)
  xem <ten>                                 Xem chi tiết một hồ sơ
  xoa <ten> --yes                           Xóa hồ sơ + dữ liệu trình duyệt riêng của nó
  mo <ten> [--exec] [--app] [--browser <duong-dan>]
                                            Mở muse.ai trong hồ sơ (mặc định chỉ in lệnh;
                                            --exec mở thật; --app mở dạng cửa sổ ứng dụng)
  limit <ten> tuan|thang --da-dung <0-100> --reset <ISO>
                                            Ghi limit bạn thấy trên giao diện Muse
  trang-thai [--json]                       Đếm ngược limit tuần/tháng của mọi hồ sơ
  danh-dau <ten> [--ghim|--bo-ghim] [--the <the>]... [--ghi-chu "..."]
                 [--nhan "..."] [--xac-nhan-limit tuan|thang]
                                            Ghim/thẻ/ghi chú/xác nhận đã biết cảnh báo
  proxy <ten> set <http://may:cong> --cua-toi
  proxy <ten> xoa|xem                       Proxy riêng hợp lệ của bạn; không lưu mật khẩu
  giao-dien [--mo]                          Tạo trang HTML tĩnh trên máy (--mo để mở xem)
  bieu-tuong <ten> [--xoa]                  Tạo/gỡ biểu tượng trong danh sách ứng dụng
  xuat [tep.json]                           Xuất danh sách hồ sơ (không có mật khẩu/cookie)
  nhap <tep.json> [--cua-toi]               Nhập hồ sơ (có proxy thì cần --cua-toi)
  kiem-tra [--json]                         Kiểm tra trình duyệt, tệp hồ sơ, quyền thư mục
  huong-dan                                 Hướng dẫn từng bước cho người mới

Quy tắc an toàn:
${DESK_POLICY_VN.map((p) => `  - ${p}`).join('\n')}
`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) flags[key] = a.slice(eq + 1);
      else if (['yes', 'exec', 'app', 'json', 'ghim', 'bo-ghim', 'cua-toi', 'mo', 'xoa', 'help'].includes(key)) flags[key] = true;
      else { flags[key] = argv[i + 1]; i += 1; }
    } else positional.push(a);
  }
  return { positional, flags };
}

function fail(result) {
  console.error(`Chưa được: ${result.notice || result.reason}`);
  return 1;
}

function printStatus(root, now = new Date()) {
  const profiles = listProfiles(root);
  if (!profiles.length) {
    console.log('Chưa có hồ sơ nào. Tạo hồ sơ đầu tiên: tao ca-nhan --nhan "Cá nhân"');
    return [];
  }
  const statuses = profiles.map((p) => profileStatus(root, p, now));
  for (const s of statuses) {
    console.log(`${s.pinned ? '📌 ' : ''}[${s.name}] ${s.label}${s.tags.length ? ` · thẻ: ${s.tags.join(', ')}` : ''}`);
    if (s.note) console.log(`   Ghi chú: ${s.note}`);
    console.log(`   Proxy riêng: ${s.proxy || 'không (mạng trực tiếp)'}`);
    for (const kind of ['week', 'month']) {
      const l = s.limits[kind];
      if (l.level === 'none') console.log(`   Limit ${LIMIT_KIND_VN[kind]}: chưa ghi (lệnh limit ${s.name} ${kind === 'week' ? 'tuan' : 'thang'} ...)`);
      else {
        console.log(`   Limit ${LIMIT_KIND_VN[kind]}: đã dùng ${l.used_percent}% · còn ${l.remaining_percent}% · ${l.level_vn}${l.needs_attention ? ' ⚠' : ''}${l.acknowledged ? ' (đã đánh dấu đã biết)' : ''}`);
        console.log(`      Còn ${l.countdown} tới reset (${l.reset_at})`);
      }
    }
  }
  return statuses;
}

function main(argv = process.argv.slice(2)) {
  const { positional, flags } = parseArgs(argv);
  const cmd = positional[0];
  const root = flags.home ? path.resolve(String(flags.home)) : deskRootFor({ homeDir: os.homedir(), env: process.env });
  if (!cmd || cmd === 'help' || flags.help) { console.log(HELP); return cmd ? 0 : 2; }

  try {
    switch (cmd) {
      case 'tao': case 'add': {
        const r = createProfile(root, { name: positional[1], label: flags.nhan || '' });
        if (!r.ok) return fail(r);
        console.log(`${r.notice}\nThư mục dữ liệu riêng: ${r.dir} (quyền 700)\nMở thử (chỉ in lệnh): mo ${r.profile.name}   ·   Mở thật: mo ${r.profile.name} --exec`);
        return 0;
      }
      case 'danh-sach': case 'list': {
        const profiles = listProfiles(root);
        if (flags.json) { console.log(JSON.stringify(profiles.map((p) => profileStatus(root, p)), null, 2)); return 0; }
        if (!profiles.length) { console.log('Chưa có hồ sơ nào. Tạo hồ sơ đầu tiên: tao ca-nhan'); return 0; }
        for (const p of profiles) {
          console.log(`${p.pinned ? '📌 ' : ''}${p.name}\t${p.label}\t${p.proxy ? p.proxy.url : 'mạng trực tiếp'}\t${p.dir}`);
        }
        return 0;
      }
      case 'xem': case 'show': {
        const got = getProfile(root, positional[1]);
        if (!got.ok) return fail(got);
        console.log(JSON.stringify(profileStatus(root, got.profile), null, 2));
        return 0;
      }
      case 'xoa': case 'remove': case 'rm': {
        const r = removeProfile(root, positional[1], { confirm: flags.yes === true });
        if (!r.ok) return fail(r);
        removeDesktopEntry(os.homedir(), positional[1]);
        console.log(r.notice);
        return 0;
      }
      case 'mo': case 'open': case 'launch': {
        const got = getProfile(root, positional[1]);
        if (!got.ok) return fail(got);
        let browser = flags.browser ? String(flags.browser) : findBrowser({});
        if (flags.browser) {
          const v = validateBrowserChoice(browser);
          if (!v.ok) return fail(v);
        }
        if (!browser) {
          console.error('Chưa thấy Chromium/Chrome/Brave trong PATH. Cài một trình duyệt rồi thử lại (lệnh kiem-tra để xem).');
          return 1;
        }
        ensureDesk(root);
        if (!fs.existsSync(profileDirFor(root, got.profile.name))) {
          fs.mkdirSync(profileDirFor(root, got.profile.name), { recursive: true, mode: 0o700 });
        }
        const args = buildLaunchArgs(root, got.profile, { app: flags.app === true });
        console.log([browser, ...args].join(' '));
        if (flags.exec !== true) {
          console.log('(mới in lệnh; thêm --exec để mở thật. Bạn tự đăng nhập tài khoản của mình trong cửa sổ trình duyệt.)');
          return 0;
        }
        const child = spawn(browser, args, { detached: true, stdio: 'ignore' });
        child.unref();
        touchOpened(root, got.profile.name);
        console.log(`Đã mở hồ sơ "${got.profile.name}" (${got.profile.label}).`);
        return 0;
      }
      case 'limit': case 'set-limit': {
        const kind = KIND_ALIAS[String(positional[2] || '').toLowerCase()];
        const r = setLimit(root, positional[1], { kind, usedPercent: flags['da-dung'], resetAt: flags.reset });
        if (!r.ok) return fail(r);
        const s = limitStatus(r.limit);
        console.log(`${r.notice}\nCòn ${s.countdown} tới reset · ${s.level_vn}.`);
        return 0;
      }
      case 'trang-thai': case 'status': {
        if (flags.json) {
          console.log(JSON.stringify(listProfiles(root).map((p) => profileStatus(root, p)), null, 2));
          return 0;
        }
        printStatus(root);
        return 0;
      }
      case 'danh-dau': case 'mark': {
        const name = positional[1];
        if (flags['xac-nhan-limit']) {
          const kind = KIND_ALIAS[String(flags['xac-nhan-limit']).toLowerCase()];
          const r = ackLimit(root, name, kind);
          if (!r.ok) return fail(r);
          console.log(r.notice);
          if (!flags.ghim && !flags['bo-ghim'] && !flags.the && flags['ghi-chu'] === undefined && !flags.nhan) return 0;
        }
        const tags = flags.the === undefined ? undefined : String(flags.the).split(',').map((t) => t.trim()).filter(Boolean);
        const r = markProfile(root, name, {
          pinned: flags.ghim ? true : flags['bo-ghim'] ? false : undefined,
          tags, note: flags['ghi-chu'], label: flags.nhan,
        });
        if (!r.ok) return fail(r);
        console.log(r.notice);
        return 0;
      }
      case 'proxy': {
        const name = positional[1];
        const sub = positional[2];
        if (sub === 'set' || sub === 'dat') {
          const r = setProxy(root, name, positional[3], { attested: flags['cua-toi'] === true });
          if (!r.ok) return fail(r);
          console.log(r.notice);
          return 0;
        }
        if (sub === 'xoa' || sub === 'clear') {
          const r = clearProxy(root, name);
          if (!r.ok) return fail(r);
          console.log(r.notice);
          return 0;
        }
        if (sub === 'xem' || sub === 'show' || !sub) {
          const got = getProfile(root, name);
          if (!got.ok) return fail(got);
          console.log(got.profile.proxy
            ? `Hồ sơ "${name}" dùng proxy riêng ${got.profile.proxy.url} (không lưu mật khẩu).`
            : `Hồ sơ "${name}" không dùng proxy (mạng trực tiếp).`);
          return 0;
        }
        console.error('Lệnh proxy: proxy <ten> set <dia-chi> --cua-toi | proxy <ten> xoa | proxy <ten> xem');
        return 2;
      }
      case 'giao-dien': case 'ui': {
        const r = writeDashboard(root);
        console.log(`${r.notice}\nMở tệp này bằng trình duyệt để xem hồ sơ + đếm ngược limit (trang tĩnh, không gửi dữ liệu đi đâu).`);
        if (flags.mo === true) {
          const child = spawn('xdg-open', [r.file], { detached: true, stdio: 'ignore' });
          child.unref();
        }
        return 0;
      }
      case 'bieu-tuong': case 'desktop': {
        const got = getProfile(root, positional[1]);
        if (!got.ok) return fail(got);
        const r = flags.xoa === true
          ? removeDesktopEntry(os.homedir(), positional[1])
          : installDesktopEntry(os.homedir(), { profile: got.profile, nodePath: process.execPath, cliPath: CLI_PATH, root });
        if (!r.ok) return fail(r);
        console.log(r.notice);
        return 0;
      }
      case 'xuat': case 'export': {
        const payload = JSON.stringify(exportRegistry(root), null, 2);
        if (positional[1]) {
          fs.writeFileSync(positional[1], `${payload}\n`, { mode: 0o600 });
          console.log(`Đã xuất danh sách hồ sơ vào ${positional[1]} (không chứa mật khẩu/cookie/dữ liệu trình duyệt).`);
        } else console.log(payload);
        return 0;
      }
      case 'nhap': case 'import': {
        if (!positional[1]) { console.error('Thiếu tệp nhập: nhap <tep.json>'); return 2; }
        let payload;
        try { payload = JSON.parse(fs.readFileSync(positional[1], 'utf8')); } catch {
          console.error('Tệp nhập không đọc được hoặc không phải JSON hợp lệ.');
          return 1;
        }
        const r = importRegistry(root, payload, { attestedProxy: flags['cua-toi'] === true });
        if (!r.ok) return fail(r);
        console.log(r.notice);
        return 0;
      }
      case 'kiem-tra': case 'doctor': {
        const r = doctorDesk(root, {});
        if (flags.json) { console.log(JSON.stringify(r, null, 2)); return r.ok ? 0 : 1; }
        console.log(`Thư mục CAI Desk: ${r.root}`);
        for (const c of r.checks) console.log(`${c.ok ? '✓' : '✗'} ${c.notice}`);
        return r.ok ? 0 : 1;
      }
      case 'huong-dan': case 'guide': {
        console.log('Hướng dẫn CAI Desk cho người mới (làm lần lượt):\n');
        for (const s of deskGuide()) {
          console.log(`Bước ${s.step}. ${s.title}\n   Bạn làm: ${s.action}\n   Sẽ thấy: ${s.expected}\n`);
        }
        console.log('Quy tắc an toàn:');
        for (const p of DESK_POLICY_VN) console.log(`  - ${p}`);
        return 0;
      }
      default:
        console.error(`Chưa có lệnh "${cmd}".\n\n${HELP}`);
        return 2;
    }
  } catch (e) {
    console.error(`Lỗi: ${e.message}`);
    return 1;
  }
}

process.exitCode = main();
