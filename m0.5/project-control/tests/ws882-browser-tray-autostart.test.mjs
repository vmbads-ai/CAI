// WS882: trinh duyet sach + khay/phim tat/tu khoi dong do that o
// master 3bcebe56a; sua P1 mo monitor trung sap EADDRINUSE -> thoat
// sach ma 0. Khoa evidence + hanh vi mo trung ca hai duong vao.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { auditBrowserExtension, planGnomeHotkey, DESKTOP_HOTKEY }
  from '../product-desktop-summon.mjs';
import { START_URL } from '../product-launcher.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws882: evidence ghi so do that, gioi han GNOME that cho Ethan [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.promises.readFile(path.join(ROOT, 'docs/WS882-EVIDENCE.md'), 'utf8');
  for (const needle of ['3bcebe56a', '43 nút', '0 lỗi console', '0 request ngoài',
    'desktop-file-validate', 'RegisterStatusNotifierItem', 'HOTKEY_CONFLICT',
    '1.353 ms', 'EADDRINUSE', 'không chạy trùng', 'chờ Ethan bấm',
    '91–92%', 'Beta kín chưa mở']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws882: tien ich trinh duyet quyen rong, chi mo loopback', () => {
  const ext = path.join(ROOT, 'tools/cai-browser-extension');
  const audit = auditBrowserExtension({
    manifest: JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8')),
    popupJs: fs.readFileSync(path.join(ext, 'popup.js'), 'utf8'),
    popupHtml: fs.readFileSync(path.join(ext, 'popup.html'), 'utf8'),
  });
  assert.equal(audit.ok, true, JSON.stringify(audit.checks));
  assert.deepEqual(audit.permissions, []);
  assert.deepEqual(audit.urls, [START_URL]);
  assert.ok(START_URL.startsWith('http://127.0.0.1:'));
});

test('ws882: phim tat trung bi chan kem canh bao, phim pho bien khac ok', () => {
  const p = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/x/';
  const conflict = planGnomeHotkey({ existingPaths: [p], existingBindings: { [p]: { binding: DESKTOP_HOTKEY } } });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.reason, 'HOTKEY_CONFLICT');
  for (const b of ['<Primary><Alt>t', '<Super>d', '<Alt>F4']) {
    assert.equal(planGnomeHotkey({ existingPaths: [p], existingBindings: { [p]: { binding: b } } }).ok, true, b);
  }
});

test('ws882: mo monitor trung thoat sach ma 0, khong stack trace (ca hai duong vao)', async () => {
  const holder = net.createServer();
  await new Promise((r) => holder.listen(0, '127.0.0.1', r));
  const port = holder.address().port;
  try {
    for (const file of ['tools/cai-monitor/cai-monitor-boot.mjs', 'tools/cai-monitor/cai-monitor.mjs']) {
      const r = spawnSync(process.execPath, [path.join(ROOT, file)], {
        cwd: ROOT, encoding: 'utf8', timeout: 60000,
        env: { ...process.env, CAI_ROOT: ROOT, CAI_MONITOR_PORT: String(port) },
      });
      assert.equal(r.status, 0, `${file}: ${r.stdout} ${r.stderr}`);
      assert.match(r.stdout, /đã chạy rồi/);
      assert.ok(!/EADDRINUSE|at Server/.test(r.stderr || ''), `${file} con stack trace`);
    }
  } finally {
    await new Promise((r) => holder.close(r));
  }
});
