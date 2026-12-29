// WS1076: mot lenh canh han gop PSL (WS1073) + catalog ky (WS1074)
// cho lich theo gio, ma thoat xau nhat thang, fail-closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..', '..');
const script = path.join(root, 'scripts', 'cai-expiry-check.mjs');

// PSL ban 2026-12-23: tuoi 6 ngay o 2026-12-29 (con han),
// tuoi 91 ngay o 2027-03-24 (qua han 90 ngay).
function run({ expiresAt, now }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1076-'));
  try {
    const file = path.join(dir, 'catalog.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, expires_at: expiresAt }));
    return spawnSync(process.execPath,
      [script, `--catalog-file=${file}`, `--now=${now}`],
      { encoding: 'utf8', timeout: 60000 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('WS1076 ca hai con han: EXPIRY_OK ma 0', () => {
  const r = run({ expiresAt: '2027-02-10T00:00:00Z', now: '2026-12-29' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /PSL_OK/);
  assert.match(r.stdout, /CATALOG_OK/);
  assert.match(r.stdout, /EXPIRY_OK psl=0 catalog=0/);
});

test('WS1076 catalog sap het han: EXPIRY_WARN ma 1', () => {
  const r = run({ expiresAt: '2027-01-05T00:00:00Z', now: '2026-12-29' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /EXPIRY_WARN psl=0 catalog=1/);
});

test('WS1076 PSL qua han du catalog con han: EXPIRY_WARN ma 1', () => {
  const r = run({ expiresAt: '2027-12-31T00:00:00Z', now: '2027-03-24' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /PSL_STALE/);
  assert.match(r.stdout, /EXPIRY_WARN psl=1 catalog=0/);
});

test('WS1076 catalog qua han thang ca PSL qua han: EXPIRY_EXPIRED ma 3', () => {
  const r = run({ expiresAt: '2027-02-10T00:00:00Z', now: '2027-03-24' });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stdout, /EXPIRY_EXPIRED psl=1 catalog=3/);
});

test('WS1076 catalog hong: EXPIRY_INVALID ma 2 fail-closed', () => {
  const r = run({ expiresAt: 'khong-phai-ngay', now: '2026-12-29' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stdout, /EXPIRY_INVALID psl=0 catalog=2/);
});

test('WS1076 tham so la / ngay hong: ma 2, khong chay con', () => {
  for (const args of [['--la=1'], ['--now=29-12-2026'], ['--catalog-file=']]) {
    const r = spawnSync(process.execPath, [script, ...args],
      { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /EXPIRY_INVALID/);
    assert.doesNotMatch(r.stdout, /PSL_OK|CATALOG_OK/);
  }
});

test('WS1076 package.json co lenh cai:expiry-check', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['cai:expiry-check'],
    'node scripts/cai-expiry-check.mjs');
});
