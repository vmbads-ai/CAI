// WS868: bang chung may ao Linux sach o master hien tai (9218cdf31)
// thay cho head cu WS826. Test nay khoa: (1) tai lieu bang chung ghi
// du so do that + gioi han, (2) cong beta Linux chi pass khi co so
// do may ao, thieu thi unverified (fail-closed), (3) canary sao luu
// khong lot nhu da do trong may ao.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linuxBetaGateAudit } from '../product-linux-beta.mjs';
import { backupUserData, restoreUserData } from '../product-trust.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws868: evidence ghi head hien tai, 6/6, canary, reboot, gioi han [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.readFile(path.join(ROOT, 'docs/WS868-EVIDENCE.md'), 'utf8');
  for (const needle of ['9218cdf31', 'Debian 13', '0,11', 'done_verified', '6/6',
    '15/15', 'canary', 'không lọt', 'Khởi động lại', 'bundle local',
    'Chưa có người thử thật', '91–92%']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws868: cong beta Linux pass voi so do may ao, thieu so do thi unverified', () => {
  const suite = { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true };
  const gate = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: 0.11, manualConfig: false, sampleVerified: true },
    suite, upgradeRollback: { isolatedLinux: true, ok: true },
  });
  assert.equal(gate.pass, 6);
  assert.equal(gate.readyForLinuxBeta, true);
  const bare = linuxBetaGateAudit({});
  assert.equal(bare.readyForLinuxBeta, false);
  assert.ok(bare.unverified >= 2, 'thieu bang chung may ao phai unverified, khong tu pass');
});

test('ws868: canary .env khong lot sao luu, khoi phuc nguyen ven', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'cai-ws868-'));
  const home = path.join(base, 'userdata');
  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(path.join(home, 'viec.txt'), 'du lieu ws868\n');
  await fs.writeFile(path.join(home, '.env'), 'FAKE_KEY=WS868-CANARY-TEST\n');
  const backup = path.join(base, 'backup');
  const bk = await backupUserData({ sourceDir: home, destDir: backup, version: 'ws868', stamp: '20261225' });
  assert.equal(bk.ok, true);
  assert.ok(bk.skipped.some((s) => s.path === '.env'));
  const manifest = await fs.readFile(path.join(backup, 'cai-backup-manifest.json'), 'utf8').catch(() => '');
  assert.ok(!manifest.includes('WS868-CANARY-TEST'));
  const target = path.join(base, 'restored');
  const rs = await restoreUserData({ backupDir: backup, targetDir: target });
  assert.equal(rs.ok, true);
  assert.ok((await fs.readFile(path.join(target, 'viec.txt'), 'utf8')).includes('ws868'));
});
