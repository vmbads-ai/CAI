// WS920: ung dung CAI thong nhat — mot bieu tuong, mot cua so, khay
// tuy chon, tu cap nhat chi keo thang. Test cach ly: HOME tam, cong
// rieng, repo git tam; khong dung monitor/bieu tuong that cua Owner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  unifiedDesktopEntry, installUnifiedApp, uninstallUnifiedApp,
  planWindow, openUnifiedApp, checkUpdate, updateUnifiedApp,
  statusUnifiedApp, probeMonitor,
} from '../product-unified-app.mjs';
import { parseDesktopEntry } from '../product-desktop-summon.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws920-home-'));

async function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

test('WS920 desktop entry: mot Exec duy nhat, quote duong dan la, chan chen dong', () => {
  const entry = unifiedDesktopEntry({
    nodePath: '/usr/bin/node',
    cliPath: '/home/user/My Apps/cai "x"/tools/cai-app/cai-app.mjs',
    iconPath: '/home/user/cai/tools/cai-browser-extension/icon128.png',
  });
  const parsed = parseDesktopEntry(entry);
  assert.equal(parsed.Name, 'CAI');
  assert.equal(parsed.Type, 'Application');
  assert.equal((entry.match(/^Exec=/gm) ?? []).length, 1);
  assert.ok(parsed.Exec.includes('\\"x\\"'), 'dau nhay trong duong dan phai duoc escape');
  assert.ok(parsed.Exec.endsWith(' open'));
  const auto = parseDesktopEntry(unifiedDesktopEntry({
    nodePath: '/usr/bin/node', cliPath: '/opt/cai/tools/cai-app/cai-app.mjs',
    iconPath: 'utilities-terminal', autostart: true,
  }));
  assert.ok(auto.Exec.endsWith(' open --background'));
  assert.equal(auto['X-GNOME-Autostart-enabled'], 'true');
  assert.throws(() => unifiedDesktopEntry({
    nodePath: '/usr/bin/node', cliPath: '/opt/cai/cai-app.mjs\nExec=rm -rf ~',
    iconPath: 'utilities-terminal',
  }), /DESKTOP_VALUE_UNSAFE/);
  assert.throws(() => unifiedDesktopEntry({
    nodePath: '/usr/bin/node', cliPath: 'relative/cai-app.mjs', iconPath: 'x',
  }), /absolute/);
});

test('WS920 install/uninstall: mot bieu tuong + tu khoi dong opt-in, go van giu du lieu', () => {
  const home = tmpHome();
  const dataFile = path.join(home, 'Du lieu cua toi', 'bao-cao.txt');
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.writeFileSync(dataFile, 'giu nguyen');
  const profileFile = path.join(home, '.local', 'share', 'cai', 'app-profile', 'Default', 'x');
  fs.mkdirSync(path.dirname(profileFile), { recursive: true });
  fs.writeFileSync(profileFile, 'ho so cua so');

  const plain = installUnifiedApp({ homeDir: home, root: ROOT });
  assert.equal(plain.ok, true);
  assert.equal(plain.autostart, false);
  const launcher = path.join(home, '.local', 'share', 'applications', 'cai.desktop');
  assert.equal(plain.launcherPath, launcher);
  const parsed = parseDesktopEntry(fs.readFileSync(launcher, 'utf8'));
  assert.equal(parsed.Name, 'CAI');
  assert.ok(parsed.Exec.includes('tools/cai-app/cai-app.mjs'));
  assert.ok(parsed.Icon.endsWith('icon128.png'));
  assert.equal(fs.existsSync(path.join(home, '.config', 'autostart', 'cai.desktop')), false,
    'mac dinh khong tu khoi dong');

  const withAuto = installUnifiedApp({ homeDir: home, root: ROOT, autostart: true });
  assert.equal(withAuto.autostart, true);
  const autoParsed = parseDesktopEntry(
    fs.readFileSync(path.join(home, '.config', 'autostart', 'cai.desktop'), 'utf8'));
  assert.ok(autoParsed.Exec.endsWith(' open --background'));

  const removed = uninstallUnifiedApp({ homeDir: home });
  assert.equal(removed.ok, true);
  assert.equal(removed.removed.length, 2);
  assert.equal(fs.existsSync(launcher), false);
  assert.equal(fs.readFileSync(dataFile, 'utf8'), 'giu nguyen');
  assert.equal(fs.readFileSync(profileFile, 'utf8'), 'ho so cua so');
  assert.equal(installUnifiedApp({ homeDir: '/etc', root: ROOT }).ok, false,
    'khong ghi vao thu muc he thong');
});

test('WS920 ke hoach cua so: app-window ho so rieng, khong trinh duyet thi xdg-open', () => {
  const home = tmpHome();
  const app = planWindow({ browser: '/usr/bin/chromium', homeDir: home, port: 49380 });
  assert.equal(app.mode, 'app-window');
  assert.ok(app.args.includes('--app=http://127.0.0.1:49380/bat-dau'));
  assert.ok(app.args.some((a) => a.startsWith('--user-data-dir=')
    && a.endsWith(path.join('.local', 'share', 'cai', 'app-profile'))));
  const fallback = planWindow({ browser: null, homeDir: home, port: 49380 });
  assert.equal(fallback.mode, 'xdg-open');
  assert.equal(planWindow({ browser: '/usr/bin/chromium', homeDir: home, noWindow: true }).mode, 'none');
});

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}
function makeRepos() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws920-git-'));
  const origin = path.join(base, 'origin.git');
  const seed = path.join(base, 'seed');
  const clone = path.join(base, 'clone');
  git(base, ['init', '--bare', '-b', 'master', origin]);
  git(base, ['clone', origin, seed]);
  for (const repo of [seed]) {
    git(repo, ['config', 'user.email', 'ws920@example.invalid']);
    git(repo, ['config', 'user.name', 'WS920']);
    git(repo, ['checkout', '-b', 'master']);
  }
  fs.writeFileSync(path.join(seed, 'app.txt'), 'v1\n');
  git(seed, ['add', 'app.txt']);
  git(seed, ['commit', '-m', 'v1']);
  git(seed, ['push', 'origin', 'master']);
  git(base, ['clone', origin, clone]);
  git(clone, ['config', 'user.email', 'ws920@example.invalid']);
  git(clone, ['config', 'user.name', 'WS920']);
  const advance = (text) => {
    fs.writeFileSync(path.join(seed, 'app.txt'), text);
    git(seed, ['add', 'app.txt']);
    git(seed, ['commit', '-m', text.trim()]);
    git(seed, ['push', 'origin', 'master']);
  };
  return { base, seed, clone, advance };
}

test('WS920 update: keo thang khi sach, ban/lech thi dung khong ghi de', () => {
  const { clone, advance } = makeRepos();
  const home = tmpHome();
  advance('v2\n');
  const check = checkUpdate({ root: clone, homeDir: home });
  assert.equal(check.ok, true);
  assert.equal(check.behind, 1);
  assert.equal(check.updateAvailable, true);
  assert.ok(fs.existsSync(path.join(home, '.local', 'share', 'cai', 'update-status.json')));

  const done = updateUnifiedApp({ root: clone, homeDir: home });
  assert.equal(done.ok, true);
  assert.equal(done.updated, true);
  assert.notEqual(done.from, done.to);
  assert.equal(fs.readFileSync(path.join(clone, 'app.txt'), 'utf8'), 'v2\n');
  assert.equal(updateUnifiedApp({ root: clone, homeDir: home }).updated, false);

  // Ban tracked: dung, khong ghi de file dang sua.
  advance('v3\n');
  fs.writeFileSync(path.join(clone, 'app.txt'), 'dang sua do\n');
  const dirty = updateUnifiedApp({ root: clone, homeDir: home });
  assert.equal(dirty.ok, false);
  assert.equal(dirty.reason, 'TRACKED_DIRTY');
  assert.equal(fs.readFileSync(path.join(clone, 'app.txt'), 'utf8'), 'dang sua do\n');
  git(clone, ['checkout', '--', 'app.txt']);

  // Lech nhanh (commit rieng + ban moi): dung, khong force.
  fs.writeFileSync(path.join(clone, 'rieng.txt'), 'rieng\n');
  git(clone, ['add', 'rieng.txt']);
  git(clone, ['commit', '-m', 'rieng']);
  const diverged = updateUnifiedApp({ root: clone, homeDir: home });
  assert.equal(diverged.ok, false);
  assert.equal(diverged.reason, 'NOT_FAST_FORWARD');
  assert.equal(fs.readFileSync(path.join(clone, 'app.txt'), 'utf8'), 'v2\n');

  // Khong o master: khong tu cap nhat.
  git(clone, ['checkout', '-b', 'thu-nghiem']);
  assert.equal(updateUnifiedApp({ root: clone, homeDir: home }).reason, 'NOT_ON_MASTER');
});

test('WS920 open: spawn monitor khi tat, dung lai khi dang chay, status json', { timeout: 60000 }, async () => {
  const home = tmpHome();
  const port = await freePort();
  assert.equal(await probeMonitor({ port, timeoutMs: 500 }), false);
  let spawnedPid = null;
  try {
    const first = await openUnifiedApp({
      root: ROOT, homeDir: home, port, noWindow: true, noTray: true, autoUpdate: false,
    });
    assert.equal(first.ok, true, first.notice);
    assert.equal(first.monitor, 'started');
    assert.equal(first.windowMode, 'none');
    spawnedPid = first.spawnedPid;
    assert.ok(spawnedPid > 0);
    assert.equal(await probeMonitor({ port }), true);

    const second = await openUnifiedApp({
      root: ROOT, homeDir: home, port, noWindow: true, noTray: true, autoUpdate: false,
    });
    assert.equal(second.ok, true);
    assert.equal(second.monitor, 'reused');
    assert.equal(second.spawnedPid, null);

    const status = await statusUnifiedApp({ root: ROOT, homeDir: home, port });
    assert.equal(status.monitor, 'up');
    assert.ok(status.head);
    assert.equal(status.launcher.installed, false);
    assert.equal(status.autostart.enabled, false);
    assert.ok(['tauri', 'app-window', 'xdg-open'].includes(status.windowMode)); // WS928: co vo Tauri thi status bao tauri

    const cli = execFileSync(process.execPath, [
      path.join(ROOT, 'tools', 'cai-app', 'cai-app.mjs'),
      'status', '--json', '--root', ROOT, '--home', home, '--port', String(port),
    ], { encoding: 'utf8' });
    const parsed = JSON.parse(cli);
    assert.equal(parsed.monitor, 'up');
    assert.equal(parsed.port, port);
  } finally {
    if (spawnedPid) { try { process.kill(spawnedPid, 'SIGTERM'); } catch { /* da tat */ } }
  }
});
