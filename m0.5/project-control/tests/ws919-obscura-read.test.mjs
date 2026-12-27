// WS919: Obscura ban ghim v0.2.9 doc trang cong khai trong hop cach ly.
// Wrapper chi https cong khai, ton trong robots, home trong, khong
// stealth/mo mang rieng/dang nhap. Binary o .local-tools (khong commit),
// cai bang scripts/cai-obscura-install.sh co kiem SHA-256 ban ghim.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = fs.readFileSync(path.join(ROOT, 'scripts/cai-obscura-read.sh'), 'utf8');
const install = fs.readFileSync(path.join(ROOT, 'scripts/cai-obscura-install.sh'), 'utf8');

test('ws919 wrapper: hop cach ly + robots + khong co nguy hiem', () => {
  assert.match(read, /bwrap/);
  assert.match(read, /--clearenv/);
  assert.match(read, /--obey-robots/);
  assert.match(read, /HOME \/tmp\/home/);
  assert.doesNotMatch(read, /obscura[^\n]*--stealth/);
  assert.doesNotMatch(read, /obscura[^\n]*--allow-private-network/);
  assert.doesNotMatch(read, /OBSCURA_WEB_SEARCH|keenable/i);
});

test('ws919 wrapper chan truoc mang: http/noi bo/dang nhap', () => {
  for (const url of [
    'http://vnexpress.net/',
    'https://localhost/',
    'https://192.168.1.1/',
    'https://10.0.0.5/',
    'https://172.16.0.5/',
    'https://100.64.0.1/',
    'https://user:pass@vnexpress.net/',
    'https://may.tail32773c.ts.net/',
  ]) {
    const r = spawnSync('bash', [path.join(ROOT, 'scripts/cai-obscura-read.sh'), url],
      { encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 2, url);
  }
});

test('ws919 install ghim dung ban + SHA-256, binary khong commit', () => {
  assert.match(install, /VERSION="v0\.2\.9"/);
  assert.match(install, /c96b3997f6a9993b113d3f680d4c0799583dace51bc6329803b34d9ec9c71b25/);
  assert.match(install, /sha256sum -c/);
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(ignore, /^\/\.local-tools\/$/m);
});
