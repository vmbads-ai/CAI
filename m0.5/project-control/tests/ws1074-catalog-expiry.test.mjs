// WS1074: canh han catalog ky. Script cu chi doc mang, khong co
// lenh npm, tham so/cau hinh hong khong fail-closed ro rang.
// Nay: npm run cai:catalog-check, --file/--now cho kiem thu ngoai
// tuyen, ma thoat 0 con han / 1 sap het / 2 hong / 3 qua han.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..', '..');
const script = path.join(root, 'scripts', 'cai-catalog-expiry-check.mjs');

function run(catalog, extra = [], env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1074-'));
  try {
    const file = path.join(dir, 'catalog.json');
    fs.writeFileSync(file,
      typeof catalog === 'string' ? catalog : JSON.stringify(catalog));
    return spawnSync(process.execPath,
      [script, `--file=${file}`, '--now=2026-12-29T00:00:00Z', ...extra],
      { encoding: 'utf8', timeout: 30000, env: { ...process.env, ...env } });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('WS1074 con han xa: CATALOG_OK ma 0', () => {
  const r = run({ version: 1, expires_at: '2027-02-10T21:59:22.833Z' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /CATALOG_OK con 43 ngay/);
  assert.match(r.stdout, /"days_left":43/);
});

test('WS1074 sap het han <=14 ngay: ma 1 nhac ky lai', () => {
  const r = run({ version: 1, expires_at: '2027-01-05T00:00:00Z' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /CAN KY LAI CATALOG: con 7 ngay/);
});

test('WS1074 qua han: CATALOG_EXPIRED ma 3 fail-closed', () => {
  const r = run({ version: 1, expires_at: '2026-12-20T00:00:00Z' });
  assert.equal(r.status, 3);
  assert.match(r.stderr, /CATALOG_EXPIRED/);
});

test('WS1074 catalog hong/tham so sai: ma 2 fail-closed', () => {
  for (const bad of ['khong-phai-json', {}, { expires_at: 'mai' },
    { expires_at: null }, []]) {
    const r = run(bad);
    assert.equal(r.status, 2, JSON.stringify(bad));
    assert.match(r.stderr, /CATALOG_(INVALID|FETCH_FAIL)/);
  }
  const missing = spawnSync(process.execPath,
    [script, '--file=/khong/co/catalog.json'],
    { encoding: 'utf8', timeout: 30000 });
  assert.equal(missing.status, 2);
  const badArg = run({ expires_at: '2027-02-10T00:00:00Z' }, ['--la']);
  assert.equal(badArg.status, 2);
  const badWarn = run({ expires_at: '2027-02-10T00:00:00Z' }, [],
    { CAI_CATALOG_WARN_DAYS: 'abc' });
  assert.equal(badWarn.status, 2);
});

test('WS1074 co lenh npm cai:catalog-check', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['cai:catalog-check'],
    'node scripts/cai-catalog-expiry-check.mjs');
});
