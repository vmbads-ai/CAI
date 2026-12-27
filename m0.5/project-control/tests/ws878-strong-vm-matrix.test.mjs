// WS878: o container bi chan quyen socket docker (khong tu nang quyen);
// o may manh ma tran Debian 13, 4 CPU / 4 GB RAM o master 79bc621134de.
// Khoa evidence + cong beta voi so do may manh.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linuxBetaGateAudit } from '../product-linux-beta.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws878: evidence ghi blocker container, 4 CPU/4 GB, checksum, 6/6, canary, reboot [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.readFile(path.join(ROOT, 'docs/WS878-EVIDENCE.md'), 'utf8');
  for (const needle of ['79bc621134de', '4 CPU / 4 GB', 'SHA-512',
    '0,14', 'done_verified', '6/6', '21 đạt / 0 fail', 'canary',
    'không lọt', 'boot_id', 'giống hệt trước khi khởi động lại',
    'root:docker', 'không tuyên bố đạt', '91–92%']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws878: cong beta Linux pass voi so do may manh 0,14 phut, thieu so do thi unverified', () => {
  const gate = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: 0.14, manualConfig: false, sampleVerified: true },
    suite: { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true },
    upgradeRollback: { isolatedLinux: true, ok: true },
  });
  assert.equal(gate.pass, 6);
  assert.equal(gate.readyForLinuxBeta, true);
  assert.equal(linuxBetaGateAudit({}).readyForLinuxBeta, false);
});
