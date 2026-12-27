// WS762: offline Git/PR/CI evidence manifest (mvp:manifest).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildManifest, verifyManifest, readManifestFile, manifestHash,
  MANIFEST_SCHEMA, PROTECTED_TRIO,
} from '../git-evidence-manifest.mjs';

const MODULE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../git-evidence-manifest.mjs');

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws762-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  g('init', '-q', '-b', 'master');
  g('config', 'user.email', 'ws762@example.invalid');
  g('config', 'user.name', 'WS762');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
  for (const rel of PROTECTED_TRIO) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), `protected ${rel}\n`);
  }
  g('add', 'a.txt');
  g('commit', '-qm', 'init');
  return { dir, g, head: g('rev-parse', 'HEAD').trim() };
}

test('WS762 manifest sạch: schema/head/branch/census/trio hash, verify qua', (t) => {
  const { dir, head } = makeRepo(t);
  const m = buildManifest({ repoRoot: dir, pr: 18, ciRun: '51430000000', ciNode18: 'pass', ciNode26: 'pending', env: {} });
  assert.equal(m.schema, MANIFEST_SCHEMA);
  assert.equal(m.head, head);
  assert.equal(m.branch, 'master');
  assert.equal(m.branch_source, 'git');
  assert.equal(m.detached, false);
  assert.equal(m.clean, false); // trio files untracked in fixture
  assert.equal(m.tracked_files, 1);
  assert.equal(m.divergence, null); // no origin/master locally
  assert.deepEqual(m.operator, { pr: 18, ci_run: '51430000000', ci_node18: 'pass', ci_node26: 'pending' });
  for (const entry of m.protected_trio) {
    assert.equal(entry.present, true);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
  }
  assert.equal(m.manifest_sha256, manifestHash(m));
  assert.equal(verifyManifest(m, { repoRoot: dir }).ok, true);
  // Không rò env/secret: manifest không chứa nội dung file protected.
  assert.equal(JSON.stringify(m).includes('protected m0.5'), false);
});

test('WS762 dirty ghi nhận tên file; secret-like filename bị redact', (t) => {
  const { dir } = makeRepo(t);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(dir, 'api-token.txt'), 'x');
  fs.writeFileSync(path.join(dir, '.env'), 'x');
  const m = buildManifest({ repoRoot: dir, env: {} });
  assert.equal(m.clean, false);
  assert.ok(m.changed_files.includes('a.txt'));
  assert.ok(m.changed_files.includes('[redacted]'));
  assert.equal(m.changed_files.some((p) => p.includes('token') || p === '.env'), false);
  assert.equal(verifyManifest(m, { repoRoot: dir }).ok, true);
});

test('WS762 verify tamper/head lệch -> fail-closed', (t) => {
  const { dir, g } = makeRepo(t);
  const m = buildManifest({ repoRoot: dir, env: {} });
  const tampered = { ...m, tracked_files: 999 };
  const r1 = verifyManifest(tampered, { repoRoot: dir });
  assert.equal(r1.ok, false);
  assert.ok(r1.reasons.includes('MANIFEST_HASH_MISMATCH'));
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  g('add', 'b.txt');
  g('commit', '-qm', 'second');
  const r2 = verifyManifest(m, { repoRoot: dir });
  assert.equal(r2.ok, false);
  assert.ok(r2.reasons.includes('HEAD_MISMATCH'));
});

test('WS762 PR/CI enum sai -> fail; CLI exit khác 0', (t) => {
  const { dir } = makeRepo(t);
  assert.throws(() => buildManifest({ repoRoot: dir, pr: 'abc', env: {} }), /INVALID_OPERATOR_FIELD:pr/);
  assert.throws(() => buildManifest({ repoRoot: dir, ciRun: '12x', env: {} }), /INVALID_OPERATOR_FIELD:ci-run/);
  assert.throws(() => buildManifest({ repoRoot: dir, ciNode18: 'green', env: {} }), /INVALID_OPERATOR_FIELD:ci-node18/);
  assert.throws(() => buildManifest({ repoRoot: dir, ciNode26: 'success', env: {} }), /INVALID_OPERATOR_FIELD:ci-node26/);
  const cli = spawnSync(process.execPath, [MODULE, '--repo', dir, '--ci-node18', 'green'], { encoding: 'utf8' });
  assert.notEqual(cli.status, 0);
  assert.ok(cli.stdout.includes('INVALID_OPERATOR_FIELD'));
});

test('WS762 detached HEAD fallback GITHUB_HEAD_REF; symlink/oversize verify input chặn', (t) => {
  const { dir, g, head } = makeRepo(t);
  g('checkout', '-q', head);
  const m = buildManifest({ repoRoot: dir, env: { GITHUB_HEAD_REF: 'cai/p2-manifest-retention-01' } });
  assert.equal(m.branch, 'cai/p2-manifest-retention-01');
  assert.equal(m.branch_source, 'GITHUB_HEAD_REF');
  assert.equal(m.detached, true);
  const file = path.join(dir, 'manifest.json');
  fs.writeFileSync(file, JSON.stringify(m));
  assert.equal(verifyManifest(readManifestFile(file), { repoRoot: dir }).ok, true);
  const link = path.join(dir, 'manifest-link.json');
  fs.symlinkSync(file, link);
  assert.throws(() => readManifestFile(link), /MANIFEST_SYMLINK_BLOCKED/);
  const big = path.join(dir, 'big.json');
  fs.writeFileSync(big, ' '.repeat(1024 * 1024 + 1));
  assert.throws(() => readManifestFile(big), /MANIFEST_OVERSIZE/);
  const cli = spawnSync(process.execPath, [MODULE, '--repo', dir, '--verify', file], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
});
