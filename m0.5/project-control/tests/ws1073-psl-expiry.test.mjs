// WS1073: canh han Public Suffix List dong bang (WS1071). Ban PSL
// qua cu xep sai mien dang ky (ranh gioi an toan tu dang nhap/hop
// thu dang ky) ma khong ai biet. --check khong mang, khong ghi
// file: con han (<=90 ngay) PSL_OK ma 0, qua han PSL_STALE ma 1,
// metadata thieu/hong PSL_META_INVALID ma 2 (fail-closed).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PUBLIC_SUFFIX_META } from '../product-public-suffix.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..', '..');
const script = path.join(root, 'scripts', 'cai-update-public-suffix.mjs');
const dataFile = path.join(here, '..', 'product-public-suffix-data.mjs');

function runCheck(extra = []) {
  return spawnSync(process.execPath, [script, '--check', ...extra],
    { encoding: 'utf8', timeout: 30000 });
}

test('WS1073 ban PSL hien tai con han, --check khong ghi file', () => {
  const before = crypto.createHash('sha256')
    .update(fs.readFileSync(dataFile)).digest('hex');
  // Ban 2026-12-23, kiem 2026-12-29: tuoi 6 ngay, han 90.
  const fresh = runCheck(['--now=2026-12-29']);
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.match(fresh.stdout, /PSL_OK/);
  assert.match(fresh.stdout, /ageDays=6/);
  assert.match(fresh.stdout, /maxAgeDays=90/);
  assert.match(fresh.stdout, new RegExp(`version=${PUBLIC_SUFFIX_META.version}`));
  const after = crypto.createHash('sha256')
    .update(fs.readFileSync(dataFile)).digest('hex');
  assert.equal(after, before, '--check khong duoc ghi de du lieu PSL');
});

test('WS1073 dung bien 90 ngay dat, 91 ngay do PSL_STALE', () => {
  const edge = runCheck(['--now=2027-03-23']); // tuoi dung 90
  assert.equal(edge.status, 0, edge.stderr);
  assert.match(edge.stdout, /ageDays=90/);
  assert.match(edge.stderr, /PSL_WARN/, 'sap qua han phai canh bao som');
  const stale = runCheck(['--now=2027-03-24']); // tuoi 91
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /PSL_STALE/);
  assert.match(stale.stderr, /ageDays=91/);
  assert.match(stale.stderr, /cai-update-public-suffix\.mjs/,
    'qua han phai chi ro lenh cap nhat');
  const muchLater = runCheck(['--now=2027-12-31']);
  assert.equal(muchLater.status, 1);
  assert.match(muchLater.stderr, /PSL_STALE/);
});

test('WS1073 metadata thieu/hong fail-closed PSL_META_INVALID ma 2', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1073-'));
  try {
    const good = { ...PUBLIC_SUFFIX_META };
    const cases = {
      'thieu-meta': 'export const KHAC = 1;\n',
      'version-hong': { ...good, version: 'khong-phai-ngay' },
      'version-ngay-hong': { ...good, version: '2026-02-31_00-00-00_UTC' },
      'nguon-la': { ...good, sourceUrl: 'https://example.com/psl.dat' },
      'sha-hong': { ...good, sourceSha256: 'abc' },
      'commit-hong': { ...good, commit: 'xyz' },
      'it-luat': { ...good, ruleCount: 12 },
      'fetched-hong': { ...good, fetchedAt: '29/12/2026' },
      'fetched-truoc-ban': { ...good, fetchedAt: '2026-12-01' },
      'ban-tuong-lai': {
        ...good, version: '2027-06-01_00-00-00_UTC', fetchedAt: '2027-06-02',
      },
      'license-la': { ...good, license: 'MIT' },
    };
    for (const [name, value] of Object.entries(cases)) {
      const file = path.join(dir, `${name}.mjs`);
      fs.writeFileSync(file, typeof value === 'string'
        ? value
        : `export const PUBLIC_SUFFIX_META = ${JSON.stringify(value)};\n`);
      const run = runCheck(['--now=2026-12-29', `--data=${file}`]);
      assert.equal(run.status, 2, `${name}: phai ma 2, duoc ${run.status}`);
      assert.match(run.stderr, /PSL_META_INVALID/, name);
      assert.doesNotMatch(run.stdout, /PSL_OK/, name);
    }
    const missing = runCheck(['--now=2026-12-29',
      `--data=${path.join(dir, 'khong-co.mjs')}`]);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /PSL_META_INVALID/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS1073 tham so sai fail-closed, khong tu cap nhat qua mang', () => {
  for (const args of [
    ['--now=29-12-2026'],
    ['--max-age-days=0'],
    ['--max-age-days=abc'],
    ['--tham-so-la'],
  ]) {
    const run = runCheck(args);
    assert.equal(run.status, 2, args.join(' '));
    assert.match(run.stderr, /PSL_META_INVALID/);
  }
  const unknown = spawnSync(process.execPath, [script, '--update-ngay'],
    { encoding: 'utf8', timeout: 30000 });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /PSL_META_INVALID/);
});

test('WS1073 package.json co lenh cai:psl-check khong mang', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['cai:psl-check'],
    'node scripts/cai-update-public-suffix.mjs --check');
});
