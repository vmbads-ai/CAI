// WS1020: dong goi beta chia se loai noi dung rieng tu theo so PRIVATE_ONLY
// dung chung voi cai-test-mvp.mjs, quet fail-closed phan con lai.
// Cay gia co file rieng tu -> goi khong chua chung; dau hieu rieng tu chua
// dang ky / email ca nhan / secret that -> huy dong goi, bao ro file.
// Khong chua noi dung tinh nang rieng tu, chi duong dan va du lieu gia.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PRIVATE_ONLY_PATHS, isPrivateOnlyPath } from '../../../scripts/cai-test-mvp.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
let seq = 0;

function fixtureRepo(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws1020-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 'cai@local'); git('config', 'user.name', 'CAI');
  for (const f of ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  for (const f of ['cai-beta-freeze.mjs', 'cai-test-mvp.mjs']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(dir, 'scripts', f));
  }
  fs.writeFileSync(path.join(dir, 'app.txt'), 'cai\n');
  for (const [rel, content] of Object.entries(extra)) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  git('add', '-A'); git('commit', '-qm', 'fixture');
  return dir;
}

async function loadFreeze(repo) {
  return import(path.join(repo, 'scripts/cai-beta-freeze.mjs') + `?ws1020=${++seq}`);
}

test('WS1020 so dung chung: duong dan rieng tu suy ra tu PRIVATE_ONLY, khong so trung', () => {
  assert.ok(PRIVATE_ONLY_PATHS.includes('docs/shared-memory'));
  assert.ok(PRIVATE_ONLY_PATHS.includes('docs/WS971-EVIDENCE.md'));
  assert.ok(isPrivateOnlyPath('docs/shared-memory/README.md'));
  assert.ok(isPrivateOnlyPath('tools/shared-memory/shared-memory.mjs'));
  assert.ok(isPrivateOnlyPath('cloudflare/shared-memory-gateway/worker.mjs'));
  assert.ok(isPrivateOnlyPath('m0.5/project-control/tests/ws971-shared-memory.test.mjs'));
  assert.ok(!isPrivateOnlyPath('docs/WS1020-EVIDENCE.md'));
  assert.ok(!isPrivateOnlyPath('scripts/cai-beta-freeze.mjs'));
  const freezeSrc = fs.readFileSync(path.join(ROOT, 'scripts/cai-beta-freeze.mjs'), 'utf8');
  assert.match(freezeSrc, /from '\.\/cai-test-mvp\.mjs'/);
});

test('WS1020 cay co file rieng tu gia: goi khong chua chung, manifest ghi ro loai tru', async () => {
  const repo = fixtureRepo({
    'docs/shared-memory/README.md': 'ghi chu rieng gia\n',
    'docs/shared-memory/quyet-dinh.md': 'quyet dinh rieng gia\n',
    'tools/shared-memory/shared-memory.mjs': 'export const x = 1;\n',
    'cloudflare/shared-memory-gateway/worker.mjs': 'export default {};\n',
    'docs/WS971-EVIDENCE.md': 'evidence rieng gia\n',
    'm0.5/project-control/tests/ws971-shared-memory.test.mjs': 'test gia\n',
  });
  const { freezeBeta } = await loadFreeze(repo);
  const out = path.join(repo, '..', `ws1020-out-${Date.now()}`);
  const m = freezeBeta(repo, out, {});
  assert.equal(m.excluded_private_files.length, 6);
  const listing = execFileSync('tar', ['-tzf', path.join(out, m.artifact)], { encoding: 'utf8' });
  assert.ok(!/shared-memory|WS971/i.test(listing), 'goi khong chua rieng tu');
  assert.ok(listing.includes('app.txt'));
  assert.equal(m.tracked_files, 6); // LICENSE/NOTICE/THIRD-PARTY/app.txt/2 script
});

test('WS1020 dau hieu rieng tu chua dang ky: huy dong goi, bao ro file', async () => {
  const repo = fixtureRepo({ 'docs/shared-memory-extra/ghi-chu.md': 'rieng chua dang ky\n' });
  const { freezeBeta } = await loadFreeze(repo);
  assert.throws(
    () => freezeBeta(repo, path.join(repo, '..', `ws1020-bad1-${Date.now()}`)),
    /FREEZE_PRIVATE_OR_SECRET_IN_PACKAGE: docs\/shared-memory-extra\/ghi-chu\.md\(private-path-unregistered\)/,
  );
});

test('WS1020 email ca nhan trong phan chia se: huy dong goi, khong lo gia tri', async () => {
  const fakePersonal = ['nguoi.that', 'gmail.com'].join('@');
  const repo = fixtureRepo({ 'docs/ghi-chu.md': `lien he ${fakePersonal}\n` });
  const { freezeBeta } = await loadFreeze(repo);
  assert.throws(
    () => freezeBeta(repo, path.join(repo, '..', `ws1020-bad2-${Date.now()}`)),
    (e) => /FREEZE_PRIVATE_OR_SECRET_IN_PACKAGE: docs\/ghi-chu\.md\(personal-email\)/.test(e.message)
      && !e.message.includes(fakePersonal),
  );
});

test('WS1020 secret that: huy dong goi; canary gia va email gia khong chan', async () => {
  const realish = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
  const bad = fixtureRepo({ 'config.txt': `token=${realish}\n` });
  const { freezeBeta } = await loadFreeze(bad);
  assert.throws(
    () => freezeBeta(bad, path.join(bad, '..', `ws1020-bad3-${Date.now()}`)),
    (e) => /config\.txt\(secret\)/.test(e.message) && !e.message.includes(realish),
  );
  const ok = fixtureRepo({
    'mau.txt': 'canary ghp_abcdefghij1234567890abcd va lien he a@example.com, t@t.local\n',
  });
  const okFreeze = (await loadFreeze(ok)).freezeBeta;
  const m = okFreeze(ok, path.join(ok, '..', `ws1020-ok-${Date.now()}`), {});
  assert.equal(m.status, 'frozen-candidate-not-invited-not-sent');
});

test('WS1020 email he thong/mau WS1072 khong chan dong goi', async () => {
  const repo = fixtureRepo({
    'mau2.txt': 'noreply@mail.example.co.uk noreply@foo.github.io no-reply@evil.co.uk\n',
  });
  const { freezeBeta } = await loadFreeze(repo);
  const m = freezeBeta(repo, path.join(repo, '..', `ws1020-noreply-${Date.now()}`), {});
  assert.equal(m.status, 'frozen-candidate-not-invited-not-sent');
});

test('WS1020 cay that: phan chia se quet sach, loai dung file rieng tu neu co', async () => {
  const { scanShareableFiles } = await import(path.join(ROOT, 'scripts/cai-beta-freeze.mjs'));
  // Cay giai nen goi beta khong co .git: liet ke file tren dia thay git.
  let tracked;
  try {
    tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    const walk = (b = '') => fs.readdirSync(path.join(ROOT, b), { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(path.join(b, e.name)) : [path.join(b, e.name)]));
    tracked = walk();
  }
  const included = tracked.filter((f) => !isPrivateOnlyPath(f));
  assert.deepEqual(scanShareableFiles(ROOT, included), []);
  const excluded = tracked.filter((f) => isPrivateOnlyPath(f));
  if (excluded.length) assert.ok(excluded.every((f) => /shared-memory|WS971/i.test(f)));
});

test('WS1020 .env.example mau an toan duoc vao goi; .env.local bi chan', async () => {
  const ok = fixtureRepo({ '.env.example': 'API_KEY=\n' });
  const okFreeze = (await loadFreeze(ok)).freezeBeta;
  const out = path.join(ok, '..', `ws1020-env-${Date.now()}`);
  const m = okFreeze(ok, out, {});
  const listing = execFileSync('tar', ['-tzf', path.join(out, m.artifact)], { encoding: 'utf8' });
  assert.ok(listing.includes('.env.example'));
  const bad = fixtureRepo({ '.env.local': 'X=1\n' });
  const badFreeze = (await loadFreeze(bad)).freezeBeta;
  assert.throws(() => badFreeze(bad, path.join(bad, '..', `ws1020-envbad-${Date.now()}`)), /FREEZE_FORBIDDEN_TRACKED: \.env\.local/);
});
