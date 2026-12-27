// WS883: dieu hanh may trong VM Linux sach do that o master daa402043;
// sua P1 dia day sao luu nem ENOSPC tho + ban do chan thu lai. Khoa
// evidence + hanh vi loi ghi tra loi thuong, khong nem, thu lai duoc.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupUserData, restoreUserData } from '../product-trust.mjs';
import { plainLifecycleError } from '../product-lifecycle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws883: evidence ghi so do VM that, gioi han chua do ro rang [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fsp.readFile(path.join(ROOT, 'docs/WS883-EVIDENCE.md'), 'utf8');
  for (const needle of ['daa402043', 'sau 2 commit', 'done_verified',
    'BACKUP_CHECKSUM_MISMATCH', '725 ms', '3 lần thử', 'ENOSPC',
    'BACKUP_DEST_NOT_EMPTY', 'DISK_FULL', '65.536 byte',
    'Chưa đo mất điện thật', '91–92%', 'Beta kín chưa mở']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws883: sao luu/khoi phuc loi ghi tra loi thuong, khong nem, khong de ban do', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ws883-'));
  try {
    const src = path.join(tmp, 'data');
    await fsp.mkdir(src, { recursive: true });
    await fsp.writeFile(path.join(src, 'viec.txt'), 'du lieu ws883\n');
    await fsp.writeFile(path.join(src, '.env'), 'FAKE=canary\n');
    // Dich nam duoi mot FILE: ghi that bai chac chan (ENOTDIR) nhu dia day.
    const blocker = path.join(tmp, 'blocker');
    await fsp.writeFile(blocker, 'x');
    const bad = await backupUserData({ sourceDir: src, destDir: path.join(blocker, 'backup'), stamp: 'ws883' });
    assert.equal(bad.ok, false);
    assert.match(bad.message, /dừng an toàn|giữ nguyên/);
    // Thu lai vao dich tot: dat ngay, .env bi bo qua.
    const good = await backupUserData({ sourceDir: src, destDir: path.join(tmp, 'backup'), stamp: 'ws883' });
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.ok(good.skipped.some((s) => s.path === '.env'));
    // Khoi phuc vao dich khong ghi duoc: tu choi loi thuong, khong nem.
    const badRestore = await restoreUserData({ backupDir: path.join(tmp, 'backup'), targetDir: path.join(blocker, 'target') });
    assert.equal(badRestore.ok, false);
    assert.match(badRestore.message, /đầy|dừng an toàn|giữ nguyên/);
    // Khoi phuc tot van dat, checksum khop.
    const okRestore = await restoreUserData({ backupDir: path.join(tmp, 'backup'), targetDir: path.join(tmp, 'restored') });
    assert.equal(okRestore.ok, true);
    assert.equal(await fsp.readFile(path.join(tmp, 'restored', 'viec.txt'), 'utf8'), 'du lieu ws883\n');
    assert.equal(fs.existsSync(path.join(tmp, 'restored', '.env')), false);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('ws883: loi dia day vong doi co loi thuong', () => {
  assert.match(plainLifecycleError('DISK_FULL'), /Ổ đĩa đã đầy/);
});
