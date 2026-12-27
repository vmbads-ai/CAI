// WS874: o may yeu ma tran Debian 13, 1 CPU / 1 GB RAM o master
// 5911d08362fc. Khoa evidence + cong beta voi so do may yeu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linuxBetaGateAudit } from '../product-linux-beta.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws874: evidence may yeu ghi head, 1 CPU/1 GB, checksum, 6/6, canary, reboot, nguong [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.readFile(path.join(ROOT, 'docs/WS874-EVIDENCE.md'), 'utf8');
  for (const needle of ['5911d08362fc', '1 CPU / 1 GB', 'SHA-512',
    '0,24', 'done_verified', '6/6', '22 đạt / 0 fail', 'canary',
    'không lọt', 'boot_id', 'giống hệt trước khi khởi động lại',
    '1 CPU /\n  1 GB RAM / đĩa 8 GB chạy được', '91–92%']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws874: cong beta Linux pass voi so do may yeu 0,24 phut, thieu so do thi unverified', () => {
  const gate = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: 0.24, manualConfig: false, sampleVerified: true },
    suite: { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true },
    upgradeRollback: { isolatedLinux: true, ok: true },
  });
  assert.equal(gate.pass, 6);
  assert.equal(gate.readyForLinuxBeta, true);
  assert.equal(linuxBetaGateAudit({}).readyForLinuxBeta, false);
});
