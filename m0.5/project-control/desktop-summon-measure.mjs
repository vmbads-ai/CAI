// WS836 measure that tren Linux: tien ich Chromium profile sach, autostart
// .desktop bat/tat + phien gia lap, systemd user unit rieng, phim tat GNOME
// (gsettings keyfile cach ly), launcher, khay StatusNotifier qua D-Bus/Xvfb.
// Chi dung HOME/profile/cang cach ly; khong dung monitor chinh 49380,
// khong sua phien do hoa that. In JSON mot dong cuoi cung.
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  auditBrowserExtension, setLinuxAutostart, installLinuxLauncher, removeLinuxLauncher,
  linuxAutostartEntry, parseDesktopEntry, autostartPathFor, launcherPathFor,
  applyGnomeHotkey, removeGnomeHotkey, parseGVariantStringArray, detectLinuxDesktop,
  GNOME_CUSTOM_KEYBINDINGS_SCHEMA, GNOME_CUSTOM_KEYBINDING_SCHEMA,
} from './product-desktop-summon.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 49436; const AUTO_PORT = 49437; const SYSTEMD_PORT = 49438;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const run = (cmd, args, env) => new Promise((resolve) => {
  execFile(cmd, args, { env: env ?? process.env, timeout: 20000 }, (err, stdout, stderr) =>
    resolve({ ok: !err, stdout: String(stdout).trim(), stderr: String(stderr).trim() }));
});
async function waitHttp(url, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(url); if (r.ok) return Date.now() - t0; } catch { /* chua len */ }
    await sleep(200);
  }
  return null;
}
async function portClosed(port) {
  try { await fetch(`http://127.0.0.1:${port}/bat-dau`, { signal: AbortSignal.timeout(1500) }); return false; }
  catch { return true; }
}

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws836-home-'));
const dataFile = path.join(tmpHome, 'viec-cua-toi.txt');
fs.writeFileSync(dataFile, 'viec quan trong, khong duoc dung toi\n');
const dataShaBefore = sha(fs.readFileSync(dataFile));
const result = { repo: REPO, tmpHome, environment: detectLinuxDesktop() };

// monitor cach ly dung chung cho tien ich + khay
const monitor = spawn('node', ['tools/cai-monitor/cai-monitor.mjs'], {
  cwd: REPO, env: { ...process.env, CAI_MONITOR_PORT: String(PORT), CAI_ROOT: REPO },
  stdio: ['ignore', 'pipe', 'pipe'],
});
result.isolatedMonitorMs = await waitHttp(`http://127.0.0.1:${PORT}/bat-dau`);

try {
  // ---------- 1. Tien ich trinh duyet profile sach ----------
  const extSrc = path.join(REPO, 'tools/cai-browser-extension');
  const manifest = JSON.parse(fs.readFileSync(path.join(extSrc, 'manifest.json'), 'utf8'));
  const popupJs = fs.readFileSync(path.join(extSrc, 'popup.js'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(extSrc, 'popup.html'), 'utf8');
  const audit = auditBrowserExtension({ manifest, popupJs, popupHtml });
  const extCopy = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ext-'));
  const substituted = [];
  for (const f of fs.readdirSync(extSrc)) {
    const buf = fs.readFileSync(path.join(extSrc, f));
    if (f.endsWith('.js') || f.endsWith('.md') || f.endsWith('.html') || f.endsWith('.json')) {
      const orig = buf.toString('utf8');
      const sub = orig.replaceAll('49380', String(PORT));
      if (sub !== orig) substituted.push(f);
      fs.writeFileSync(path.join(extCopy, f), sub);
    } else fs.writeFileSync(path.join(extCopy, f), buf);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-chrome-profile-'));
  const chrome = spawn('chromium', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, `--load-extension=${extCopy}`,
    '--remote-debugging-port=0', '--remote-allow-origins=*',
    '--window-size=420,560', 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let dp = null;
    for (let i = 0; i < 75 && !dp; i++) {
      const f = path.join(profile, 'DevToolsActivePort');
      if (fs.existsSync(f)) dp = Number(fs.readFileSync(f, 'utf8').split('\n')[0]);
      else await sleep(200);
    }
    const listTargets = async () => (await (await fetch(`http://127.0.0.1:${dp}/json/list`)).json());
    const prefsPath = path.join(profile, 'Default/Preferences');
    for (let i = 0; i < 50 && !fs.existsSync(prefsPath); i++) await sleep(200);
    await sleep(1000);
    const prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    const settings = prefs?.extensions?.settings || {};
    const extId = Object.keys(settings).find((id) => settings[id]?.path === extCopy);
    const granted = extId ? settings[extId]?.active_permissions : null;
    const popupTarget = await (await fetch(
      `http://127.0.0.1:${dp}/json/new?${encodeURIComponent(`chrome-extension://${extId}/popup.html`)}`,
      { method: 'PUT' })).json();
    await sleep(800);
    const client = await new Promise((resolve, reject) => {
      const ws = new WebSocket(popupTarget.webSocketDebuggerUrl);
      let id = 0; const pending = new Map(); const events = [];
      ws.onopen = () => resolve({ events, close: () => ws.close(),
        send: (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); }) });
      ws.onerror = reject;
      ws.onmessage = (m) => { const msg = JSON.parse(m.data);
        if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg); };
    });
    await client.send('Network.enable'); await client.send('Page.enable'); await client.send('Runtime.enable');
    const titleRes = await client.send('Runtime.evaluate',
      { expression: 'document.title + "|" + document.getElementById("open").textContent', returnByValue: true });
    const shot = await client.send('Page.captureScreenshot', { format: 'png' });
    let popupPng = null;
    if (shot.result?.data) {
      popupPng = Buffer.from(shot.result.data, 'base64');
      if (process.env.CAI_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.CAI_SCREENSHOT_DIR, { recursive: true });
        fs.writeFileSync(path.join(process.env.CAI_SCREENSHOT_DIR, 'cai-extension-popup.png'), popupPng);
      }
    }
    const t0 = Date.now();
    await client.send('Runtime.evaluate', { expression: 'document.getElementById("open").click(); "clicked"', returnByValue: true });
    let opened = null;
    for (let i = 0; i < 50 && !opened; i++) {
      await sleep(200);
      opened = (await listTargets()).find((t) => t.type === 'page' && t.url === `http://127.0.0.1:${PORT}/bat-dau`);
    }
    const netUrls = client.events.filter((e) => e.method === 'Network.requestWillBeSent').map((e) => e.params.request.url);
    const version = await (await fetch(`http://127.0.0.1:${dp}/json/version`)).json();
    result.extension = {
      ok: audit.ok && Boolean(extId) && Boolean(opened)
        && granted?.api?.length === 0 && granted?.explicit_host?.length === 0
        && granted?.scriptable_host?.length === 0 && netUrls.length === 0,
      browser: version.Browser, auditOk: audit.ok, checks: audit.checks.map((c) => `${c.id}:${c.ok}`),
      portSubstitutedFiles: substituted, grantedPermissions: granted,
      popupTitleButton: titleRes.result?.result?.value,
      openedBatDau: Boolean(opened), openMs: Date.now() - t0,
      popupNetworkUrls: netUrls, popupPngBytes: popupPng?.length ?? 0,
      popupPngSha256: popupPng ? sha(popupPng).slice(0, 16) : null,
    };
    client.close();
  } finally { chrome.kill('SIGTERM'); await sleep(500); chrome.kill('SIGKILL'); }

  // ---------- 2. Autostart bat -> phien gia lap -> monitor len; tat -> khong len ----------
  const entry = linuxAutostartEntry({
    nodePath: process.execPath,
    monitorPath: path.join(REPO, 'tools/cai-monitor/cai-monitor.mjs'), rootPath: REPO,
  });
  const on = setLinuxAutostart({ homeDir: tmpHome, enabled: true, entry });
  const validate = await run('desktop-file-validate', [autostartPathFor(tmpHome)]);
  const parsed = parseDesktopEntry(fs.readFileSync(autostartPathFor(tmpHome), 'utf8'));
  const sim = spawn('/bin/sh', ['-c', parsed.Exec], {
    cwd: parsed.Path || REPO, detached: true,
    env: { ...process.env, HOME: tmpHome, CAI_MONITOR_PORT: String(AUTO_PORT), CAI_ROOT: REPO },
    stdio: 'ignore',
  });
  const autoMs = await waitHttp(`http://127.0.0.1:${AUTO_PORT}/bat-dau`);
  try { process.kill(-sim.pid, 'SIGTERM'); } catch { sim.kill('SIGTERM'); }
  await sleep(700);
  const off = setLinuxAutostart({ homeDir: tmpHome, enabled: false });
  const offAgain = setLinuxAutostart({ homeDir: tmpHome, enabled: false });
  result.autostart = {
    ok: on.ok && validate.ok && autoMs !== null && off.ok && offAgain.ok
      && !fs.existsSync(autostartPathFor(tmpHome)) && await portClosed(AUTO_PORT),
    validateOk: validate.ok, validateStderr: validate.stderr,
    exec: parsed.Exec, gnomeEnabled: parsed['X-GNOME-Autostart-enabled'],
    simulatedSessionMonitorMs: autoMs, fileAfterOff: fs.existsSync(autostartPathFor(tmpHome)),
    portClosedAfterOff: await portClosed(AUTO_PORT),
  };

  // ---------- 3. Launcher/widget ----------
  const captureFile = path.join(tmpHome, 'browser-capture.txt');
  const captureScript = path.join(tmpHome, 'capture-browser.sh');
  fs.writeFileSync(captureScript, `#!/bin/sh\necho "$@" >> ${captureFile}\n`, { mode: 0o755 });
  const inst = installLinuxLauncher({ homeDir: tmpHome });
  const launchValidate = await run('desktop-file-validate', [launcherPathFor(tmpHome)]);
  const launchParsed = parseDesktopEntry(fs.readFileSync(launcherPathFor(tmpHome), 'utf8'));
  const launchRun = await run('/bin/sh', ['-c', launchParsed.Exec],
    { ...process.env, HOME: tmpHome, BROWSER: captureScript, DISPLAY: '', XDG_CURRENT_DESKTOP: '' });
  await sleep(500);
  const captured = fs.existsSync(captureFile) ? fs.readFileSync(captureFile, 'utf8').trim() : '';
  const removed = removeLinuxLauncher({ homeDir: tmpHome });
  result.launcher = {
    ok: inst.ok && launchValidate.ok && captured.includes('/bat-dau') && removed.ok
      && !fs.existsSync(launcherPathFor(tmpHome)),
    validateOk: launchValidate.ok, exec: launchParsed.Exec, capturedUrl: captured,
    launchRunOk: launchRun.ok, removed: !fs.existsSync(launcherPathFor(tmpHome)),
  };

  // ---------- 4. Phim tat GNOME (keyfile cach ly, giu binding cu) ----------
  const gEnv = { ...process.env, HOME: tmpHome, XDG_CONFIG_HOME: path.join(tmpHome, '.config'), GSETTINGS_BACKEND: 'keyfile' };
  const otherPath = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/other/';
  const otherChild = `${GNOME_CUSTOM_KEYBINDING_SCHEMA}:${otherPath}`;
  await run('gsettings', ['set', otherChild, 'name', 'Việc cũ của bạn'], gEnv);
  await run('gsettings', ['set', otherChild, 'command', 'xdg-open https://example.org'], gEnv);
  await run('gsettings', ['set', otherChild, 'binding', '<Primary><Alt>x'], gEnv);
  await run('gsettings', ['set', GNOME_CUSTOM_KEYBINDINGS_SCHEMA, 'custom-keybindings', `['${otherPath}']`], gEnv);
  const conflict = await applyGnomeHotkey({ env: gEnv, binding: '<Primary><Alt>x', command: 'xdg-open http://127.0.0.1:49380/bat-dau' });
  const applied = await applyGnomeHotkey({ env: gEnv, command: 'xdg-open http://127.0.0.1:49380/bat-dau' });
  const listAfter = parseGVariantStringArray(
    (await run('gsettings', ['get', GNOME_CUSTOM_KEYBINDINGS_SCHEMA, 'custom-keybindings'], gEnv)).stdout);
  const caiBinding = (await run('gsettings',
    ['get', `${GNOME_CUSTOM_KEYBINDING_SCHEMA}:/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/cai/`, 'binding'], gEnv)).stdout;
  const removedHotkey = await removeGnomeHotkey({ env: gEnv });
  const listFinal = parseGVariantStringArray(
    (await run('gsettings', ['get', GNOME_CUSTOM_KEYBINDINGS_SCHEMA, 'custom-keybindings'], gEnv)).stdout);
  result.hotkey = {
    ok: conflict.ok === false && conflict.reason === 'HOTKEY_CONFLICT' && applied.ok
      && listAfter.length === 2 && listAfter.includes(otherPath)
      && caiBinding.includes('<Primary><Alt>c')
      && removedHotkey.ok && listFinal.length === 1 && listFinal[0] === otherPath,
    backend: 'keyfile-isolated', conflictRefused: conflict.ok === false,
    listAfterApply: listAfter, caiBinding, listAfterRemove: listFinal,
    preservedOther: listFinal.includes(otherPath),
  };

  // ---------- 5. systemd user unit rieng (khong dung cai-monitor.service) ----------
  const unit = `cai-ws836-measure-${process.pid}`;
  const sysRun = await run('systemd-run', ['--user', `--unit=${unit}`, '--collect',
    `-E`, `CAI_MONITOR_PORT=${SYSTEMD_PORT}`, '-E', `CAI_ROOT=${REPO}`,
    `--working-directory=${REPO}`, process.execPath,
    path.join(REPO, 'tools/cai-monitor/cai-monitor.mjs')]);
  const sysMs = sysRun.ok ? await waitHttp(`http://127.0.0.1:${SYSTEMD_PORT}/bat-dau`) : null;
  const sysState = (await run('systemctl', ['--user', 'show', unit, '-p', 'ActiveState', '--value'])).stdout;
  await run('systemctl', ['--user', 'stop', unit]);
  await sleep(700);
  result.systemdUser = {
    ok: sysRun.ok && sysMs !== null && sysState === 'active' && await portClosed(SYSTEMD_PORT),
    unit, monitorMs: sysMs, activeState: sysState,
    portClosedAfterStop: await portClosed(SYSTEMD_PORT), stderr: sysRun.stderr.slice(0, 300),
  };

  // ---------- 6. Khay he thong qua D-Bus + Xvfb ----------
  const xvfb = [process.env.CAI_XVFB, path.join(os.homedir(), '.local/cai-tools/orca-root/usr/bin/Xvfb'), '/usr/bin/Xvfb']
    .find((p) => p && fs.existsSync(p));
  if (xvfb) {
    const trayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws836-tray-'));
    const trayCapture = path.join(trayDir, 'capture.txt');
    const trayCaptureScript = path.join(trayDir, 'capture.sh');
    fs.writeFileSync(trayCaptureScript, `#!/bin/sh\necho "$@" >> ${trayCapture}\n`, { mode: 0o755 });
    const script = [
      `${xvfb} :97 -screen 0 800x600x24 >/dev/null 2>&1 & XVFB_PID=$!`,
      'export DISPLAY=:97',
      `python3 ${path.join(REPO, 'tools/cai-tray/status-notifier-watcher-measure.py')} ${trayDir}/watcher.txt >${trayDir}/watcher.log 2>&1 & WATCHER_PID=$!`,
      'sleep 1',
      `CAI_START_URL=http://127.0.0.1:${PORT}/bat-dau BROWSER=${trayCaptureScript} CAI_TRAY_READY_FILE=${trayDir}/ready.txt python3 ${path.join(REPO, 'tools/cai-tray/cai-tray.py')} >${trayDir}/tray.log 2>&1 & TRAY_PID=$!`,
      'sleep 3',
      `gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.ListNames > ${trayDir}/names.txt 2>&1`,
      `NAME=$(grep -o "org.kde.StatusNotifierItem[^']*" ${trayDir}/names.txt | head -1); echo "$NAME" > ${trayDir}/sni.txt`,
      `if [ -n "$NAME" ]; then gdbus introspect --session --dest "$NAME" --object-path / > ${trayDir}/introspect.txt 2>&1; fi`,
      'kill $TRAY_PID $WATCHER_PID $XVFB_PID 2>/dev/null; sleep 1; exit 0',
    ].join('\n');
    const scriptFile = path.join(trayDir, 'run-tray.sh');
    fs.writeFileSync(scriptFile, script, { mode: 0o755 });
    const trayRun = await run('dbus-run-session', ['--', '/bin/sh', scriptFile]);
    const read = (f) => fs.existsSync(path.join(trayDir, f)) ? fs.readFileSync(path.join(trayDir, f), 'utf8').trim() : '';
    const sniName = read('sni.txt');
    result.tray = {
      ok: trayRun.ok && read('ready.txt') === 'ready' && (sniName.startsWith('org.kde.StatusNotifierItem') || read('watcher.txt').includes('RegisterStatusNotifierItem')),
      watcherRegistrations: read('watcher.txt'),
      xvfb, ready: read('ready.txt') === 'ready', statusNotifierName: sniName,
      introspectHasMenu: /dbusmenu|Menu/i.test(read('introspect.txt')),
      trayLog: read('tray.log').slice(0, 300),
      note: 'Do giao thuc khay qua D-Bus/Xvfb; hien thi tren GNOME that can tien ich AppIndicator, chua kiem chung phien do hoa cua Ethan.',
    };
  } else {
    result.tray = { ok: false, reason: 'XVFB_NOT_FOUND', note: 'Chua do khay: khong tim thay Xvfb user-local.' };
  }

  // phien do hoa that (chi doc)
  const sessions = await run('loginctl', ['list-sessions', '--no-pager']);
  const shell = await run('/bin/sh', ['-c', 'ps -eo user,comm | grep -E "gnome-shell|plasmashell|sway" | head -3']);
  result.realSessionProbe = { sessions: sessions.stdout.split('\n').slice(0, 8), shellProcesses: shell.stdout };
} finally {
  monitor.kill('SIGTERM');
  await sleep(500);
  monitor.kill('SIGKILL');
}
result.dataPreserved = sha(fs.readFileSync(dataFile)) === dataShaBefore;
result.ok = ['extension', 'autostart', 'launcher', 'hotkey', 'systemdUser', 'tray']
  .every((k) => result[k]?.ok) && result.dataPreserved;
console.log(JSON.stringify(result, null, 1));
process.exit(result.ok ? 0 : 1);
