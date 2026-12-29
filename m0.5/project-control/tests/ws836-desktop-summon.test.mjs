import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  auditBrowserExtension, setLinuxAutostart, installLinuxLauncher, removeLinuxLauncher,
  linuxAutostartEntry, parseDesktopEntry, autostartPathFor, launcherPathFor,
  desktopSummonStatus, desktopSummonPlan, planGnomeHotkey, applyGnomeHotkey,
  removeGnomeHotkey, parseGVariantStringArray, formatGVariantStringArray,
  detectLinuxDesktop, sanitizeDesktopName, DESKTOP_HOTKEY,
} from '../product-desktop-summon.mjs';
import { linuxDesktopEntry, launcherPlan, browserExtensionPlan, START_URL } from '../product-launcher.mjs';
import { createMonitorServer, renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';

const EXT = path.resolve('tools/cai-browser-extension');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('WS836 tien ich: audit quyen bang khong, chi loopback, co icon', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  const popupJs = fs.readFileSync(path.join(EXT, 'popup.js'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(EXT, 'popup.html'), 'utf8');
  const audit = auditBrowserExtension({ manifest, popupJs, popupHtml });
  assert.equal(audit.ok, true, JSON.stringify(audit.checks));
  assert.deepEqual(audit.permissions, []); assert.deepEqual(audit.hostPermissions, []);
  assert.deepEqual(audit.urls, [START_URL]);
  assert.ok(fs.existsSync(path.join(EXT, 'icon128.png')));
  assert.equal(manifest.action.default_icon, 'icon128.png');
  const plan = browserExtensionPlan();
  assert.equal(plan.verified, 'clean-chromium-profile-measured-ws836');
  // Audit phai bat duoc ban xau: them quyen cookie / mang ngoai.
  const bad = auditBrowserExtension({
    manifest: { ...manifest, permissions: ['cookies'] },
    popupJs: popupJs + "\nfetch('https://example.org')",
    popupHtml,
  });
  assert.equal(bad.ok, false);
});

test('WS836 ten nguoi dung khong chen duoc dong/khoa vao .desktop', () => {
  const evil = 'Mit\nExec=rm -rf ~\nHidden=true';
  assert.ok(!sanitizeDesktopName(evil).includes('\n'));
  const entry = linuxDesktopEntry({ name: evil });
  const parsed = parseDesktopEntry(entry);
  assert.equal(parsed.Exec, `xdg-open ${START_URL}`);
  assert.equal(parsed.Hidden, undefined);
  const auto = linuxAutostartEntry({ name: evil, nodePath: '/usr/bin/node', monitorPath: '/opt/cai/tools/cai-monitor/cai-monitor.mjs', rootPath: '/opt/cai' });
  assert.equal(parseDesktopEntry(auto).Exec, '/usr/bin/node --jitless --expose-gc --max-old-space-size=64 --max-semi-space-size=2 --optimize-for-size /opt/cai/tools/cai-monitor/cai-monitor.mjs');
  assert.equal(parseDesktopEntry(auto)['X-GNOME-Autostart-enabled'], 'true');
});

test('WS836 autostart mac dinh tat, bat/tat thu hoi sach, du lieu nguyen', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws836-test-'));
  const data = path.join(home, 'viec.txt');
  fs.writeFileSync(data, 'viec quan trong\n');
  const before = sha(fs.readFileSync(data));
  assert.equal(desktopSummonStatus({ homeDir: home }).autostart.enabled, false);
  const entry = linuxAutostartEntry({ nodePath: '/usr/bin/node', monitorPath: '/opt/cai/monitor.mjs', rootPath: '/opt/cai' });
  const on = setLinuxAutostart({ homeDir: home, enabled: true, entry });
  assert.equal(on.ok, true); assert.ok(fs.existsSync(autostartPathFor(home)));
  assert.equal(desktopSummonStatus({ homeDir: home }).autostart.enabled, true);
  const off = setLinuxAutostart({ homeDir: home, enabled: false });
  assert.equal(off.ok, true); assert.equal(fs.existsSync(autostartPathFor(home)), false);
  assert.equal(setLinuxAutostart({ homeDir: home, enabled: false }).ok, true, 'tat lai idempotent');
  assert.equal(sha(fs.readFileSync(data)), before);
  // Chan ghi vao thu muc he thong / duong tuong doi.
  assert.equal(setLinuxAutostart({ homeDir: '/etc', enabled: true, entry }).ok, false);
  assert.equal(setLinuxAutostart({ homeDir: 'relative/home', enabled: true, entry }).ok, false);
  assert.equal(setLinuxAutostart({ homeDir: home, enabled: true, entry: 'khong co exec' }).ok, false);
});

test('WS836 launcher cai/go trong nha nguoi dung', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws836-test-'));
  const inst = installLinuxLauncher({ homeDir: home });
  assert.equal(inst.ok, true); assert.ok(fs.existsSync(launcherPathFor(home)));
  assert.equal(parseDesktopEntry(fs.readFileSync(launcherPathFor(home), 'utf8')).Exec, `xdg-open ${START_URL}`);
  assert.equal(desktopSummonStatus({ homeDir: home }).launcher.installed, true);
  assert.equal(removeLinuxLauncher({ homeDir: home }).ok, true);
  assert.equal(fs.existsSync(launcherPathFor(home)), false);
  assert.equal(launcherPlan('linux').autostart.default, 'off');
  assert.equal(launcherPlan('linux').autostart.revocable, true);
});

test('WS836 phim tat GNOME: giu binding cu, trung phim thi dung, go sach', async () => {
  const other = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/other/';
  const plan = planGnomeHotkey({ existingPaths: [other], existingBindings: { [other]: { binding: '<Primary><Alt>x' } } });
  assert.equal(plan.ok, true); assert.deepEqual(plan.preservedOthers, [other]);
  assert.equal(plan.pathsAfter.length, 2);
  const conflict = planGnomeHotkey({ existingPaths: [other], existingBindings: { [other]: { binding: DESKTOP_HOTKEY } } });
  assert.equal(conflict.ok, false); assert.equal(conflict.reason, 'HOTKEY_CONFLICT');
  assert.match(conflict.notice, /không cướp/);
  assert.deepEqual(parseGVariantStringArray('@as []'), []);
  assert.deepEqual(parseGVariantStringArray(`['${other}']`), [other]);
  assert.equal(formatGVariantStringArray([other]), `['${other}']`);

  // Fake gsettings: apply roi remove, binding cu con nguyen.
  const store = new Map();
  const listKey = 'org.gnome.settings-daemon.plugins.media-keys custom-keybindings';
  store.set(listKey, `['${other}']`);
  store.set(`org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:${other} binding`, "'<Primary><Alt>x'");
  const runner = async (args) => {
    const [op, schema, key, value] = args;
    const k = `${schema} ${key}`;
    if (op === 'get') return store.get(k) ?? "''";
    if (op === 'set') { store.set(k, value); return ''; }
    if (op === 'reset') { store.delete(k); return ''; }
    throw new Error(op);
  };
  const applied = await applyGnomeHotkey({ runner, command: `xdg-open ${START_URL}` });
  assert.equal(applied.ok, true); assert.deepEqual(applied.preservedOthers, [other]);
  assert.equal(parseGVariantStringArray(store.get(listKey)).length, 2);
  const removed = await removeGnomeHotkey({ runner });
  assert.equal(removed.ok, true);
  assert.deepEqual(parseGVariantStringArray(store.get(listKey)), [other]);
});

test('WS836 nhan dien GNOME Wayland: khay khong goc, phim tat gsettings', () => {
  const gnome = detectLinuxDesktop({ XDG_CURRENT_DESKTOP: 'GNOME', XDG_SESSION_TYPE: 'wayland' });
  assert.equal(gnome.isGnome, true); assert.equal(gnome.isWayland, true);
  assert.equal(gnome.tray.native, false);
  assert.match(gnome.tray.note, /AppIndicator/);
  assert.equal(gnome.hotkey.supported, true);
  const plan = desktopSummonPlan({ env: { XDG_CURRENT_DESKTOP: 'GNOME', XDG_SESSION_TYPE: 'wayland' } });
  assert.equal(plan.autostart.default, 'off');
  assert.equal(plan.hotkey.display, 'Ctrl+Alt+C');
  assert.deepEqual(plan.extension.permissions, []);
});

test('WS836 khay: chi mo loopback, thieu thu vien bao loi thuong', () => {
  const tray = fs.readFileSync(path.resolve('tools/cai-tray/cai-tray.py'), 'utf8');
  assert.ok(tray.includes('http://127.0.0.1:49380/bat-dau'));
  assert.ok(tray.includes('AppIndicator3'));
  for (const banned of ['urllib', 'requests', 'socket', 'cookies']) {
    assert.ok(!tray.includes(banned), banned);
  }
  assert.match(tray, /chưa có thư viện khay/);
  assert.ok(fs.existsSync(path.resolve('tools/cai-tray/status-notifier-watcher-measure.py')));
  assert.ok(fs.existsSync(path.resolve('m0.5/project-control/desktop-summon-measure.mjs')));
});

test('WS836 monitor: /api/desktop-summon + bat/tat autostart, chan Origin la', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws836-test-'));
  const html = renderStartHtml('linux');
  for (const id of ['goi-cai', 'autostartOn', 'autostartOff', 'desktopMsg']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.match(html, /Ctrl\+Alt\+C/);
  // Script client phai parse duoc (hoi quy WS832).
  const script = html.split('<script>')[1].split('</script>')[0];
  assert.doesNotThrow(() => new Function(script));
  const server = createMonitorServer(process.cwd(), { desktopHome: home, resilienceDir: fs.mkdtempSync(path.join(os.tmpdir(),'cai-ws836-')) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/api/resilience`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'grant'})});
    const plan = await (await fetch(`${base}/api/desktop-summon`)).json();
    assert.equal(plan.autostart.enabled, false);
    assert.equal(plan.hotkey.display, 'Ctrl+Alt+C');
    const post = (body, headers = {}) => fetch(`${base}/api/desktop-summon/autostart`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const noConfirm = await (await post({ enabled: true })).json();
    assert.equal(noConfirm.ok, false);
    assert.equal(fs.existsSync(autostartPathFor(home)), false);
    const cross = await post({ enabled: true, confirmed: true }, { origin: 'https://example.org' });
    assert.equal(cross.status, 403);
    assert.equal(fs.existsSync(autostartPathFor(home)), false);
    const on = await (await post({ enabled: true, confirmed: true }, { origin: base })).json();
    assert.equal(on.ok, true); assert.ok(fs.existsSync(autostartPathFor(home)));
    const plan2 = await (await fetch(`${base}/api/desktop-summon`)).json();
    assert.equal(plan2.autostart.enabled, true);
    const off = await (await post({ enabled: false, confirmed: true })).json();
    assert.equal(off.ok, true); assert.equal(fs.existsSync(autostartPathFor(home)), false);
  } finally { server.close(); }
});
