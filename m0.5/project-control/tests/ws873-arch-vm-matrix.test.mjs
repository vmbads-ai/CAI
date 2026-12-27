// WS873: o ma tran may ao Arch Linux o master 2d2061486aa3 + sua P1
// PATH OpenCode (~/.opencode/bin). Khoa evidence + resolveOpenCodeBin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linuxBetaGateAudit } from '../product-linux-beta.mjs';
import { resolveOpenCodeBin } from '../product-sample-task.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws873: evidence Arch ghi head, checksum, P1 PATH, 6/6, canary, reboot, ma tran 4 distro [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.readFile(path.join(ROOT, 'docs/WS873-EVIDENCE.md'), 'utf8');
  for (const needle of ['2d2061486aa3', 'Arch', 'SHA-256', '0,15',
    'done_verified', '6/6', '26 đạt / 0 fail', 'canary',
    'không lọt', 'boot_id', 'Debian 13 đạt', 'Fedora 45 đạt (WS872)',
    'Arch đạt (WS873)', 'resolveOpenCodeBin', '91–92%']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws873: resolveOpenCodeBin tim ~/.opencode/bin khi PATH thieu, PATH truoc', () => {
  const home = '/home/cai';
  const exists = (p) => p === '/home/cai/.opencode/bin/opencode' || p === '/usr/bin/opencode';
  assert.equal(resolveOpenCodeBin({ env: { PATH: '/usr/local/bin' }, home, exists, trusted: () => true }),
    '/home/cai/.opencode/bin/opencode');
  assert.equal(resolveOpenCodeBin({ env: { PATH: '/usr/bin' }, home, exists, trusted: () => true }),
    '/usr/bin/opencode');
  // WS885: khong binary dang tin thi null (DENY), khong chay mu theo PATH.
  assert.equal(resolveOpenCodeBin({ env: { PATH: '' }, home, exists: () => false }), null);
});

test('ws873: cong beta Linux pass voi so do Arch, thieu so do thi unverified', () => {
  const gate = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: 0.15, manualConfig: false, sampleVerified: true },
    suite: { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true },
    upgradeRollback: { isolatedLinux: true, ok: true },
  });
  assert.equal(gate.pass, 6);
  assert.equal(gate.readyForLinuxBeta, true);
  assert.equal(linuxBetaGateAudit({}).readyForLinuxBeta, false);
});
