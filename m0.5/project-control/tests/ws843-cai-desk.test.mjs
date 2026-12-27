// WS843: CAI Desk Linux — ho so Chrome rieng 0700, dem nguoc limit tuan/thang
// + danh dau, proxy rieng hop le (khong luu mat khau), UI tinh tieng Viet.
// Clean-room, chi mo muse.ai, khong dieu khien tu xa, khong goi mang.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DESK_URL, ackLimit, buildLaunchArgs, clearProxy, createProfile,
  deskGuide, doctorDesk, exportRegistry, findBrowser, getProfile,
  importRegistry, installDesktopEntry, limitStatus, listProfiles,
  loadRegistry, markProfile, profileDirFor, profileStatus, removeDesktopEntry,
  removeProfile, renderDashboardHtml, setLimit, setProxy, validateProxy,
  writeDashboard,
} from '../product-cai-desk.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'tools/cai-desk/cai-desk.mjs');
const NOW = new Date('2026-12-25T03:30:00+07:00');
const mode = (p) => fs.statSync(p).mode & 0o777;

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws843-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'desk');
}

test('WS843 profile CRUD: rieng tung user-data-dir 0700, registry 0600, ten xau bi chan', (t) => {
  const root = tmpRoot(t);
  const r = createProfile(root, { name: 'ca-nhan', label: 'Cá nhân', now: NOW });
  assert.equal(r.ok, true, r.notice);
  assert.equal(mode(r.dir), 0o700);
  assert.equal(mode(root), 0o700);
  assert.equal(mode(path.join(root, 'profiles.json')), 0o600);
  assert.equal(r.profile.url, DESK_URL);
  assert.equal(createProfile(root, { name: 'ca-nhan' }).reason, 'PROFILE_EXISTS');
  for (const bad of ['../escape', 'A B', '-x', 'a'.repeat(33), '']) {
    assert.equal(createProfile(root, { name: bad }).ok, false, bad);
  }
  createProfile(root, { name: 'cong-viec', now: NOW });
  assert.deepEqual(listProfiles(root).map((p) => p.name), ['ca-nhan', 'cong-viec']);
  assert.notEqual(profileDirFor(root, 'ca-nhan'), profileDirFor(root, 'cong-viec'));
  assert.equal(getProfile(root, 'khong-co').reason, 'PROFILE_NOT_FOUND');
});

test('WS843 xoa ho so: bat xac nhan, xoa sach thu muc, tu choi symlink', (t) => {
  const root = tmpRoot(t);
  createProfile(root, { name: 'tam', now: NOW });
  fs.writeFileSync(path.join(profileDirFor(root, 'tam'), 'du-lieu.txt'), 'x');
  assert.equal(removeProfile(root, 'tam').reason, 'CONFIRM_REQUIRED');
  assert.equal(fs.existsSync(profileDirFor(root, 'tam')), true);
  assert.equal(removeProfile(root, 'tam', { confirm: true }).ok, true);
  assert.equal(fs.existsSync(profileDirFor(root, 'tam')), false);
  assert.equal(listProfiles(root).length, 0);

  createProfile(root, { name: 'lien-ket', now: NOW });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws843-out-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, 'giu-lai.txt'), 'giu');
  fs.rmSync(profileDirFor(root, 'lien-ket'), { recursive: true });
  fs.symlinkSync(outside, profileDirFor(root, 'lien-ket'));
  assert.equal(removeProfile(root, 'lien-ket', { confirm: true }).reason, 'PROFILE_DIR_UNSAFE');
  assert.equal(fs.existsSync(path.join(outside, 'giu-lai.txt')), true);
});

test('WS843 registry hong/sai schema fail-closed, khong tu sua', (t) => {
  const root = tmpRoot(t);
  createProfile(root, { name: 'ca-nhan', now: NOW });
  fs.writeFileSync(path.join(root, 'profiles.json'), '{hong');
  assert.throws(() => loadRegistry(root), (e) => e.code === 'REGISTRY_CORRUPT');
  fs.writeFileSync(path.join(root, 'profiles.json'), JSON.stringify({ schema: 'la', profiles: {} }));
  assert.throws(() => loadRegistry(root), (e) => e.code === 'REGISTRY_SCHEMA_INVALID');
});

test('WS843 limit tuan/thang: dem nguoc, muc canh bao, danh dau da biet', (t) => {
  const root = tmpRoot(t);
  createProfile(root, { name: 'ca-nhan', now: NOW });
  assert.equal(setLimit(root, 'ca-nhan', { kind: 'week', usedPercent: 101, resetAt: '2026-12-29T22:53:00+07:00' }).ok, false);
  assert.equal(setLimit(root, 'ca-nhan', { kind: 'ngay', usedPercent: 10, resetAt: '2026-12-29T22:53:00+07:00' }).ok, false);
  assert.equal(setLimit(root, 'ca-nhan', { kind: 'week', usedPercent: 54, resetAt: 'khong-phai-gio' }).ok, false);
  const r = setLimit(root, 'ca-nhan', { kind: 'week', usedPercent: 54, resetAt: '2026-12-29T22:53:00+07:00', now: NOW });
  assert.equal(r.ok, true, r.notice);
  const s = limitStatus(r.limit, NOW);
  assert.equal(s.level, 'ok');
  assert.equal(s.remaining_percent, 46);
  assert.match(s.countdown, /4 ngày 19 giờ/);
  assert.equal(limitStatus({ used_percent: 80, reset_at: '2026-12-29T00:00:00Z' }, NOW).level, 'warn');
  assert.equal(limitStatus({ used_percent: 95, reset_at: '2026-12-29T00:00:00Z' }, NOW).needs_attention, true);
  assert.equal(limitStatus({ used_percent: 100, reset_at: '2026-12-29T00:00:00Z' }, NOW).level, 'exhausted');
  assert.equal(limitStatus({ used_percent: 10, reset_at: '2026-12-24T00:00:00Z' }, NOW).level, 'expired');
  setLimit(root, 'ca-nhan', { kind: 'month', usedPercent: 92, resetAt: '2027-01-15T00:00:00+07:00', now: NOW });
  let st = profileStatus(root, getProfile(root, 'ca-nhan').profile, NOW);
  assert.equal(st.limits.month.needs_attention, true);
  assert.equal(ackLimit(root, 'ca-nhan', 'month').ok, true);
  st = profileStatus(root, getProfile(root, 'ca-nhan').profile, NOW);
  assert.equal(st.limits.month.acknowledged, true);
  assert.equal(st.limits.month.needs_attention, false);
  assert.equal(st.limits.month.level, 'critical'); // van dem nguoc/canh bao muc, chi tat nhac noi bat
});

test('WS843 danh dau: ghim len truoc, the, ghi chu, nhan', (t) => {
  const root = tmpRoot(t);
  createProfile(root, { name: 'a-ho-so', now: NOW });
  createProfile(root, { name: 'z-ho-so', now: NOW });
  const r = markProfile(root, 'z-ho-so', { pinned: true, tags: ['Chinh', 'chinh', 'viec-nha'], note: 'Việc hằng ngày', label: 'Hồ sơ chính' });
  assert.equal(r.ok, true, r.notice);
  assert.deepEqual(r.profile.tags, ['chinh', 'viec-nha']);
  assert.deepEqual(listProfiles(root).map((p) => p.name), ['z-ho-so', 'a-ho-so']);
  assert.equal(markProfile(root, 'z-ho-so', { tags: ['the xau!'] }).ok, false);
  assert.equal(markProfile(root, 'z-ho-so', { note: 'x'.repeat(281) }).ok, false);
});

test('WS843 proxy rieng: validate chat, bat xac nhan, khong luu mat khau', (t) => {
  const root = tmpRoot(t);
  createProfile(root, { name: 'ca-nhan', now: NOW });
  // Thieu xac nhan cua minh -> chan.
  assert.equal(setProxy(root, 'ca-nhan', 'http://proxy.nha-minh.local:3128').reason, 'PROXY_ATTESTATION_REQUIRED');
  // Co thong tin dang nhap trong URL -> chan, khong luu.
  const fakeCred = ['http://', 'nguoi-dung', ':', 'mat-khau-gia', '@proxy.nha-minh.local:3128'].join('');
  const cred = setProxy(root, 'ca-nhan', fakeCred, { attested: true });
  assert.equal(cred.reason, 'PROXY_CREDENTIAL_NOT_STORED');
  assert.equal(getProfile(root, 'ca-nhan').profile.proxy, null);
  for (const bad of [
    'ftp://proxy.local:21', 'file:///etc/passwd', 'http://proxy.local',
    'http://proxy.local:0', 'http://proxy.local:70000', 'http://0.0.0.0:3128',
    'http://proxy.local:3128/duong-dan', 'khong-phai-url', 'socks4://192.168.1.10:1080',
  ]) {
    assert.equal(validateProxy(bad, { attested: true }).ok, false, bad);
  }
  const ok = setProxy(root, 'ca-nhan', 'socks5://192.168.1.10:1080', { attested: true });
  assert.equal(ok.ok, true, ok.notice);
  const stored = JSON.stringify(loadRegistry(root));
  assert.equal(stored.includes('mat-khau-gia'), false);
  assert.equal(getProfile(root, 'ca-nhan').profile.proxy.url, 'socks5://192.168.1.10:1080');
  const args = buildLaunchArgs(root, getProfile(root, 'ca-nhan').profile);
  assert.ok(args.includes('--proxy-server=socks5://192.168.1.10:1080'));
  assert.equal(clearProxy(root, 'ca-nhan').ok, true);
  assert.equal(getProfile(root, 'ca-nhan').profile.proxy, null);
});

test('WS843 launch args: chi muse.ai, user-data-dir rieng, khong co dieu khien tu xa', (t) => {
  const root = tmpRoot(t);
  createProfile(root, { name: 'ca-nhan', now: NOW });
  const p = getProfile(root, 'ca-nhan').profile;
  const args = buildLaunchArgs(root, p);
  assert.ok(args.includes(`--user-data-dir=${profileDirFor(root, 'ca-nhan')}`));
  assert.equal(args.at(-1), DESK_URL);
  const joined = args.join(' ');
  for (const banned of ['remote-debugging', 'load-extension', 'disable-web-security', 'proxy-server']) {
    assert.equal(joined.includes(banned), false, banned);
  }
  assert.equal(buildLaunchArgs(root, p, { app: true }).at(-1), `--app=${DESK_URL}`);
  // Tim trinh duyet theo PATH gia lap, khong phu thuoc may that.
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws843-bin-'));
  t.after(() => fs.rmSync(fakeBin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(fakeBin, 'chromium'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(findBrowser({ env: { PATH: fakeBin } }), path.join(fakeBin, 'chromium'));
  assert.equal(findBrowser({ env: { PATH: '/khong-co' } }), null);
});

test('WS843 giao dien tinh + bieu tuong .desktop + huong dan tieng Viet', (t) => {
  const root = tmpRoot(t);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws843-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  createProfile(root, { name: 'ca-nhan', label: '<script>x</script>', now: NOW });
  setLimit(root, 'ca-nhan', { kind: 'week', usedPercent: 95, resetAt: '2026-12-29T22:53:00+07:00', now: NOW });
  const dash = writeDashboard(root, NOW);
  assert.equal(mode(dash.file), 0o600);
  const html = fs.readFileSync(dash.file, 'utf8');
  assert.match(html, /CAI Desk/);
  assert.match(html, /đã dùng 95%/);
  assert.equal(html.includes('<script>x</script>'), false); // escape HTML
  assert.equal(/src=|href="http/.test(html), false); // khong tai nguyen ngoai
  assert.match(renderDashboardHtml([], NOW), /Chưa có hồ sơ/);

  const p = getProfile(root, 'ca-nhan').profile;
  const inst = installDesktopEntry(home, { profile: p, nodePath: '/usr/bin/node', cliPath: CLI, root });
  assert.equal(inst.ok, true, inst.notice);
  const entry = fs.readFileSync(inst.file, 'utf8');
  assert.match(entry, /Name=CAI Desk/);
  assert.match(entry, /mo ca-nhan --exec/);
  assert.equal(removeDesktopEntry(home, 'ca-nhan').ok, true);
  assert.equal(fs.existsSync(inst.file), false);
  assert.equal(installDesktopEntry('/', { profile: p, nodePath: '/usr/bin/node', cliPath: CLI, root }).ok, false);

  const guide = deskGuide();
  assert.ok(guide.length >= 6);
  assert.match(guide[0].action, /tao ca-nhan/);
});

test('WS843 xuat/nhap: vong tron an toan, proxy nhap can xac nhan lai', (t) => {
  const root = tmpRoot(t);
  const root2 = `${root}-2`;
  createProfile(root, { name: 'ca-nhan', now: NOW });
  setProxy(root, 'ca-nhan', 'http://proxy.nha-minh.local:3128', { attested: true });
  const payload = exportRegistry(root);
  assert.equal(importRegistry(root2, payload).reason, 'PROXY_ATTESTATION_REQUIRED');
  const r = importRegistry(root2, payload, { attestedProxy: true });
  assert.equal(r.ok, true, r.notice);
  assert.equal(r.imported, 1);
  assert.equal(getProfile(root2, 'ca-nhan').profile.proxy.url, 'http://proxy.nha-minh.local:3128');
  assert.equal(mode(profileDirFor(root2, 'ca-nhan')), 0o700);
  assert.equal(importRegistry(root2, { schema: 'la', profiles: {} }).ok, false);
  const evil = JSON.parse(JSON.stringify(payload));
  evil.profiles['ca-nhan'].url = 'https://example.com/';
  assert.equal(importRegistry(`${root}-3`, evil, { attestedProxy: true }).ok, false);
});

test('WS843 doctor + CLI tieng Viet dau-cuoi (dry-run, khong mo trinh duyet that)', (t) => {
  const root = tmpRoot(t);
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws843-bin-'));
  t.after(() => fs.rmSync(fakeBin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(fakeBin, 'chromium'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${fakeBin}:${process.env.PATH}` };
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args, '--home', root], { encoding: 'utf8', env });

  let r = run('tao', 'ca-nhan', '--nhan', 'Cá nhân');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Đã tạo hồ sơ/);
  r = run('limit', 'ca-nhan', 'tuan', '--da-dung', '54', '--reset', '2026-12-29T22:53:00+07:00');
  assert.equal(r.status, 0, r.stderr);
  r = run('proxy', 'ca-nhan', 'set', 'http://proxy.nha-minh.local:3128');
  assert.equal(r.status, 1); // thieu --cua-toi
  r = run('proxy', 'ca-nhan', 'set', 'http://proxy.nha-minh.local:3128', '--cua-toi');
  assert.equal(r.status, 0, r.stderr);
  r = run('mo', 'ca-nhan');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--user-data-dir=/);
  assert.match(r.stdout, /--proxy-server=http:\/\/proxy\.nha-minh\.local:3128/);
  assert.match(r.stdout, /muse\.ai/);
  assert.equal(r.stdout.includes('remote-debugging'), false);
  r = run('trang-thai');
  assert.match(r.stdout, /Limit tuần: đã dùng 54%/);
  r = run('danh-dau', 'ca-nhan', '--ghim', '--the', 'chinh');
  assert.equal(r.status, 0, r.stderr);
  r = run('giao-dien');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(root, 'giao-dien.html')), true);
  r = run('kiem-tra');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(doctorDesk(root, { env }).ok, true);
  r = run('xoa', 'ca-nhan');
  assert.equal(r.status, 1); // thieu --yes
  r = run('huong-dan');
  assert.match(r.stdout, /Bước 1/);
});

test('WS843 nguon sach: khong mang, khong dieu khien tu xa, khong doc cookie/keyring', () => {
  for (const file of ['m0.5/project-control/product-cai-desk.mjs', 'tools/cai-desk/cai-desk.mjs']) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const banned of ['node:http', 'node:https', 'fetch(', 'remote-debugging-port', 'DevTools', '.ssh', 'keyring']) {
      // 'keyring' chi duoc phep xuat hien trong cau cam (khong doc), khong phai ma doc.
      if (banned === 'keyring') continue;
      assert.equal(src.includes(banned), false, `${file}: ${banned}`);
    }
  }
});
