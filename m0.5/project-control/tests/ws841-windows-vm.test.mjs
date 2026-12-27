// WS841 (HY-8/HY-9) Windows VM: lifecycle theo platform that.
// P1 truoc day: product-lifecycle ghim platformPaths('linux') ke ca tren
// Windows -> du lieu vao ~/.local/share thay vi AppData. Test nay khoa:
// win32 -> AppData\Local\CAI + AppData\Roaming\CAI, darwin -> Library,
// linux -> XDG; ke hoach update/backup/uninstall cung platform; drill
// tron vong van giu du lieu tren platform cua may dang chay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { lifecyclePaths, runLifecycleDrill } from '../product-lifecycle.mjs';
import { updatePlan, backupPlan, uninstallPlan } from '../product-trust.mjs';
import { historyDirFor } from '../product-free-task.mjs';

test('WS841 lifecyclePaths win32 dung AppData Local/Roaming, khong XDG linux', () => {
  const { env, paths } = lifecyclePaths('win32', 'C:\\Users\\An');
  assert.equal(env.LOCALAPPDATA, 'C:\\Users\\An\\AppData\\Local');
  assert.equal(env.APPDATA, 'C:\\Users\\An\\AppData\\Roaming');
  assert.equal(paths.ok, true);
  assert.equal(paths.dataRoot, 'C:\\Users\\An\\AppData\\Local\\CAI');
  assert.equal(paths.configRoot, 'C:\\Users\\An\\AppData\\Roaming\\CAI');
  assert.equal(paths.repoDir, 'C:\\Users\\An\\AppData\\Local\\CAI\\chuong-trinh\\CAI');
  assert.ok(!paths.dataRoot.includes('.local'), 'khong duong linux tren Windows');
  assert.ok(!paths.configRoot.includes('.config'), 'khong duong linux tren Windows');
});

test('WS841 lifecyclePaths darwin/linux giu dung chuan tung he', () => {
  const mac = lifecyclePaths('darwin', '/Users/an');
  assert.equal(mac.paths.dataRoot, '/Users/an/Library/Application Support/CAI');
  assert.equal(mac.paths.configRoot, '/Users/an/Library/Application Support/CAI');
  const lin = lifecyclePaths('linux', '/home/an');
  assert.equal(lin.env.XDG_DATA_HOME, '/home/an/.local/share');
  assert.equal(lin.paths.dataRoot, '/home/an/.local/share/cai');
  assert.equal(lin.paths.configRoot, '/home/an/.config/cai');
  assert.equal(lifecyclePaths('plan9', '/home/an').paths.ok, false);
});

test('WS841 update/backup/uninstall plan win32 cung AppData, go giu du lieu', () => {
  const home = 'C:\\Users\\An';
  const { env } = lifecyclePaths('win32', home);
  const up = updatePlan({ platform: 'win32', home, env, currentRef: 'a', targetRef: 'b', repoClean: true });
  assert.equal(up.ok, true);
  assert.ok(up.untouched.every((d) => d.startsWith('C:\\Users\\An\\AppData\\')), JSON.stringify(up.untouched));
  const bp = backupPlan({ platform: 'win32', home, env, stamp: 'truoc-cap-nhat' });
  assert.equal(bp.ok, true);
  assert.ok(bp.destination.startsWith('C:\\Users\\An\\AppData\\Local\\CAI\\Sao luu'), bp.destination);
  const un = uninstallPlan({ platform: 'win32', home, env });
  assert.equal(un.ok, true);
  assert.deepEqual(un.remove, ['C:\\Users\\An\\AppData\\Local\\CAI\\chuong-trinh\\CAI']);
  assert.ok(un.keep.some((d) => d.includes('AppData\\Roaming\\CAI')));
  assert.ok(un.keep.some((d) => d.includes('Viec cua toi')));
});

test('WS841 drill tron vong tren platform that giu du lieu, bao platform/duong dan', async () => {
  const src = await mkdtemp(path.join(os.tmpdir(), 'cai-ws841-src-'));
  const env = { ...process.env, HOME: src, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@local', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@local' };
  const g = (...a) => execFileSync('git', a, { cwd: src, env, encoding: 'utf8' }).trim();
  g('init', '-q');
  await writeFile(path.join(src, 'version.txt'), 'ban cu\n');
  g('add', '.'); g('commit', '-qm', 'cu');
  const fromRef = g('rev-parse', 'HEAD');
  await writeFile(path.join(src, 'version.txt'), 'ban moi\n');
  g('add', '.'); g('commit', '-qm', 'moi');
  const toRef = g('rev-parse', 'HEAD');
  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'cai-ws841-box-'));
  const r = await runLifecycleDrill({ sandboxDir: sandbox, source: src, fromRef, toRef, allowLocalSource: true });
  assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.equal(r.platform, process.platform);
  assert.equal(r.dataIntact, true);
  if (process.platform === 'win32') {
    assert.ok(r.dataRoot.includes('AppData\\Local\\CAI'), r.dataRoot);
    assert.ok(r.configRoot.includes('AppData\\Roaming\\CAI'), r.configRoot);
  }
  const bad = await runLifecycleDrill({ sandboxDir: sandbox, source: src, fromRef, toRef, allowLocalSource: true, platform: 'plan9' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'PLATFORM_UNSUPPORTED');
});

test('WS841 historyDirFor theo platform dich ke ca may chay test khac he', () => {
  assert.equal(
    historyDirFor({ platform: 'win32', home: 'C:\\Users\\An', env: {} }),
    'C:\\Users\\An\\AppData\\Local\\CAI\\Viec cua toi\\Ket qua\\lich-su');
  assert.equal(
    historyDirFor({ platform: 'linux', home: '/home/an', env: {} }),
    '/home/an/.local/share/cai/Viec cua toi/Ket qua/lich-su');
});
