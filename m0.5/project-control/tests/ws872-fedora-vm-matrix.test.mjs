// WS872: o ma tran may ao Fedora 45 o master 7fde79822b8d.
// Khoa: evidence ghi du so do that + ma tran Debian/Ubuntu/Fedora dat,
// Arch chua; cong beta chi pass khi co so do may ao.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linuxBetaGateAudit } from '../product-linux-beta.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws872: evidence Fedora ghi head, checksum, 6/6, canary, reboot, ma tran [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.readFile(path.join(ROOT, 'docs/WS872-EVIDENCE.md'), 'utf8');
  for (const needle of ['7fde79822b8d', 'Fedora 45', 'SHA-256', '0,13',
    'done_verified', '6/6', '24 đạt / 0 fail', 'canary',
    'không lọt', 'boot_id', 'Debian 13 đạt', 'Fedora 45 đạt (WS872)',
    'Arch chưa thử', 'Enforcing', '91–92%']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws872: cong beta Linux pass voi so do Fedora, thieu so do thi unverified', () => {
  const gate = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: 0.13, manualConfig: false, sampleVerified: true },
    suite: { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true },
    upgradeRollback: { isolatedLinux: true, ok: true },
  });
  assert.equal(gate.pass, 6);
  assert.equal(gate.readyForLinuxBeta, true);
  assert.equal(linuxBetaGateAudit({}).readyForLinuxBeta, false);
});
