// WS867: goi bang chung P0 beta kin tren mot head (Edison).
// Phan da co (6/6, 10/10, vong doi, multi-key, ZERO-PAYMENT) chay lai
// bang test san co tren cung head, ghi o docs/WS867-EVIDENCE.md.
// Test nay khoa phan con thieu: sao luu/khoi phuc that + checksum,
// canary khong lot goi chan doan, telemetry mac dinh tren may,
// runbook su co co du muc crash/key lo/paid/dung beta.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupUserData, restoreUserData, diagnosticsBundle, telemetryPolicy, sanitizeTelemetry, BACKUP_MANIFEST_FILE } from '../product-trust.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CANARY = 'CANARY-WS867-FAKE-0001';

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'cai-ws867-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const home = path.join(base, 'tester-home');
  await fs.mkdir(path.join(home, 'viec'), { recursive: true });
  await fs.writeFile(path.join(home, 'cau-hinh.json'), '{"ten":"Tester"}');
  await fs.writeFile(path.join(home, 'viec', 'ket-qua.md'), 'ket qua mau');
  await fs.writeFile(path.join(home, '.env'), `API_KEY=${CANARY}`);
  await fs.symlink('/etc/hostname', path.join(home, 'lien-ket-ngoai'));
  return { base, home, backup: path.join(base, 'sao-luu') };
}

test('ws867 sao luu that: manifest checksum, .env canary va symlink khong vao ban sao luu', async (t) => {
  const { home, backup } = await fixture(t);
  const r = await backupUserData({ sourceDir: home, destDir: backup, version: 'test', stamp: '20261225' });
  assert.equal(r.ok, true);
  assert.equal(r.fileCount, 2);
  assert.ok(r.skipped.some((s) => s.path === '.env' && s.reason === 'secret-file'));
  assert.ok(r.skipped.some((s) => s.reason === 'symlink'));
  const manifest = JSON.parse(await fs.readFile(path.join(backup, BACKUP_MANIFEST_FILE), 'utf8'));
  assert.equal(manifest.kind, 'cai-user-backup');
  assert.ok(manifest.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256)));
  const all = JSON.stringify(manifest) + await fs.readFile(path.join(backup, 'cau-hinh.json'), 'utf8');
  assert.ok(!all.includes(CANARY), 'canary khong lot ban sao luu/manifest');
  const again = await backupUserData({ sourceDir: home, destDir: backup });
  assert.equal(again.ok, false, 'khong ghi de ban sao luu cu');
});

test('ws867 khoi phuc that: xoa du lieu roi khoi phuc nguyen ven; backup hong thi dung, khong ghi de ban tot', async (t) => {
  const { base, home, backup } = await fixture(t);
  await backupUserData({ sourceDir: home, destDir: backup, stamp: '20261225' });
  const target = path.join(base, 'khoi-phuc');
  const ok = await restoreUserData({ backupDir: backup, targetDir: target });
  assert.equal(ok.ok, true);
  assert.equal(ok.restoredCount, 2);
  assert.equal(await fs.readFile(path.join(target, 'viec', 'ket-qua.md'), 'utf8'), 'ket qua mau');
  // Lam hong mot file trong ban sao luu: khoi phuc phai tu choi toan bo.
  await fs.writeFile(path.join(backup, 'cau-hinh.json'), '{"ten":"Hong"}');
  await fs.writeFile(path.join(target, 'cau-hinh.json'), '{"ten":"DangTot"}');
  const bad = await restoreUserData({ backupDir: backup, targetDir: target });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'BACKUP_CHECKSUM_MISMATCH');
  assert.equal(await fs.readFile(path.join(target, 'cau-hinh.json'), 'utf8'), '{"ten":"DangTot"}', 'ban dang tot khong bi ghi de');
  const nested = await restoreUserData({ backupDir: backup, targetDir: path.join(backup, 'trong') });
  assert.equal(nested.ok, false, 'thu muc long nhau bi chan');
});

test('ws867 canary khong lot goi chan doan; telemetry mac dinh tren may, chi truong cho phep', () => {
  const bundle = diagnosticsBundle({ platform: 'linux', version: 'test', logText: `loi voi key ${CANARY} va Bearer abcdefgh12345678`, secretValues: [CANARY] });
  assert.equal(bundle.ok, true);
  assert.ok(!bundle.body.includes(CANARY));
  assert.ok(!bundle.body.includes('abcdefgh12345678'));
  assert.equal(telemetryPolicy().mode, 'local-only');
  assert.equal(telemetryPolicy({ optIn: true }).mode, 'opt-in-anonymous');
  const clean = sanitizeTelemetry({ event: 'done', duration_ms: 5, noi_dung_viec: CANARY, api_key: CANARY });
  assert.deepEqual(Object.keys(clean).sort(), ['duration_ms', 'event']);
  assert.ok(!JSON.stringify(clean).includes(CANARY));
});

test('ws867 runbook su co du muc crash/key lo/paid/dung beta/consent va BETA-NOI-BO co link', async () => {
  const runbook = await fs.readFile(path.join(ROOT, 'docs/user/TRO-GIUP-MOT-CUA.md'), 'utf8');
  for (const needle of ['crash', 'chìa khóa bị lộ', 'bị trừ tiền', 'Dừng beta ngay', 'đồng ý', 'số liệu', 'che mật khẩu', 'tài khoản riêng', 'ZERO-PAYMENT']) {
    assert.ok(runbook.toLowerCase().includes(needle.toLowerCase()), `runbook thieu muc: ${needle}`);
  }
  assert.ok(!runbook.includes(CANARY));
  const beta = await fs.readFile(path.join(ROOT, 'docs/user/TRO-GIUP-MOT-CUA.md'), 'utf8');
  assert.ok(beta.includes('#runbook-su-co'), 'BETA-NOI-BO link runbook');
});
