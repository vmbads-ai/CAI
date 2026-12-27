// WS888: khoa script dong bang goi beta kin (sach moi dong, chan secret, hash khop).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

function fixtureRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws888-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'cai@local'); git('config', 'user.name', 'CAI');
  for (const f of ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(path.join(ROOT, 'scripts/cai-beta-freeze.mjs'), path.join(dir, 'scripts/cai-beta-freeze.mjs'));
  fs.copyFileSync(path.join(ROOT, 'scripts/cai-test-mvp.mjs'), path.join(dir, 'scripts/cai-test-mvp.mjs'));
  fs.writeFileSync(path.join(dir, 'app.txt'), 'cai\n');
  git('add', '-A'); git('commit', '-qm', 'fixture');
  return dir;
}

test('WS888 dong bang: manifest/hash/SHA256SUMS khop, README du canh bao', async () => {
  const repo = fixtureRepo();
  const { freezeBeta } = await import(path.join(repo, 'scripts/cai-beta-freeze.mjs'));
  const out = path.join(repo, '..', `ws888-out-${Date.now()}`);
  const m = freezeBeta(repo, out, { supersedes: 'abc123', pr: 141, ciRun: 1 });
  assert.equal(m.status, 'frozen-candidate-not-invited-not-sent');
  assert.equal(m.tracked_files, 6); // +scripts/cai-test-mvp.mjs (so rieng tu dung chung WS1020)
  assert.equal(m.artifact_sha256, sha256(fs.readFileSync(path.join(out, m.artifact))));
  for (const line of fs.readFileSync(path.join(out, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
    const [h, f] = line.split('  ');
    assert.equal(sha256(fs.readFileSync(path.join(out, f))), h, f);
  }
  const readme = fs.readFileSync(path.join(out, 'README-BETA.md'), 'utf8');
  for (const s of ['CHUA moi ai', '0600', 'ZERO-PAYMENT', 'abc123', 'best-effort', m.commit]) assert.ok(readme.includes(s), s);
  const listing = execFileSync('tar', ['-tzf', path.join(out, m.artifact)], { encoding: 'utf8' });
  assert.ok(!/\.env$|\.pem$|\.key$/m.test(listing), 'khong secret trong goi');
  assert.throws(() => freezeBeta(repo, out), /FREEZE_OUT_EXISTS/);
});

test('WS888 cay ban / file cam tracked: tu choi dong bang', async () => {
  const repo = fixtureRepo();
  const { freezeBeta } = await import(path.join(repo, 'scripts/cai-beta-freeze.mjs') + '?dirty');
  fs.writeFileSync(path.join(repo, 'app.txt'), 'doi chua commit\n');
  assert.throws(() => freezeBeta(repo, path.join(repo, '..', `ws888-dirty-${Date.now()}`)), /FREEZE_DIRTY_TREE/);
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('checkout', '--', 'app.txt');
  fs.writeFileSync(path.join(repo, '.env'), 'X=1\n'); git('add', '-f', '.env'); git('commit', '-qm', 'bad');
  assert.throws(() => freezeBeta(repo, path.join(repo, '..', `ws888-bad-${Date.now()}`)), /FREEZE_FORBIDDEN_TRACKED/);
});
