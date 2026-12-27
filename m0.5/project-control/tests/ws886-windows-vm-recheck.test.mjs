// WS886: o may ao Windows kiem chung lai o master hien tai; khoa
// evidence + sua P1 HOME/USERPROFILE/homedir cho monitor tren Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test.skip('ws886: evidence ghi do that Windows, SecureBoot False va gioi han [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fsp.readFile(path.join(ROOT, 'docs/WS886-EVIDENCE.md'), 'utf8');
  for (const needle of ['d53b668bf', 'CLIENTENTERPRISEEVAL', '35/35 pass',
    'done_verified', '707EAF51', 'SecureBootUEFI', 'False',
    '91–92%', 'Beta kín chưa mở', '798 MB']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws886: monitor lay nha theo HOME ?? USERPROFILE ?? homedir, khong gia dinh Unix', async () => {
  for (const rel of ['tools/cai-monitor/cai-monitor.mjs',
    'tools/cai-monitor/cai-monitor-boot.mjs']) {
    const src = await fsp.readFile(path.join(ROOT, rel), 'utf8');
    assert.ok(src.includes('process.env.USERPROFILE'), `${rel} thieu USERPROFILE`);
    if (rel.endsWith('cai-monitor.mjs')) assert.ok(src.includes('os.homedir()'), 'monitor thieu os.homedir()');
    assert.ok(!/process\.env\.HOME \?\? root/.test(src),
      `${rel} con roi thang ve root khi thieu HOME (Windows)`);
  }
  assert.ok(os.homedir().length > 0, 'os.homedir() phai co gia tri tren moi he');
});
