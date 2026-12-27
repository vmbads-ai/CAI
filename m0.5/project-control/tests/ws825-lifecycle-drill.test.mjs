import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runLifecycleDrill, plainLifecycleError, assertRepoClean } from '../product-lifecycle.mjs';

async function fixtureRepo() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cai-ws825-src-'));
  const env = { ...process.env, HOME: dir, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@local', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@local' };
  const g = (...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' }).trim();
  g('init', '-q');
  await writeFile(path.join(dir, 'version.txt'), 'ban cu\n');
  g('add', '.'); g('commit', '-qm', 'cu');
  const fromRef = g('rev-parse', 'HEAD');
  await writeFile(path.join(dir, 'version.txt'), 'ban moi\n');
  await writeFile(path.join(dir, 'tinh-nang-moi.txt'), 'moi\n');
  g('add', '.'); g('commit', '-qm', 'moi');
  const toRef = g('rev-parse', 'HEAD');
  return { dir, fromRef, toRef };
}

test('WS825 tron vong cai-nang cap-quay lui-go-cai lai giu du lieu, do thoi gian tung buoc', async () => {
  const src = await fixtureRepo();
  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'cai-ws825-box-'));
  const r = await runLifecycleDrill({ sandboxDir: sandbox, source: src.dir, fromRef: src.fromRef, toRef: src.toRef, allowLocalSource: true });
  assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.deepEqual(r.steps.map((s) => s.id), ['install', 'sample', 'upgrade', 'rollback', 'uninstall', 'reinstall']);
  assert.ok(r.steps.every((s) => s.ok && Number.isFinite(s.ms)));
  assert.equal(r.dataIntact, true);
  assert.equal(r.realSystemTouched, false);
  assert.equal(r.steps.at(-1).restoredUserData, true);
  assert.ok(r.totalMs < 15 * 60 * 1000, 'duoi cong beta 15 phut');
});

test('WS825 rao chan: ngoai thu muc tam, nguon khong chinh thuc, ref xau', async () => {
  const a = await runLifecycleDrill({ sandboxDir: '/home/ai-do', fromRef: 'a', toRef: 'b' });
  assert.equal(a.ok, false); assert.equal(a.reason, 'SANDBOX_OUTSIDE_TMP');
  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'cai-ws825-box-'));
  const b = await runLifecycleDrill({ sandboxDir: sandbox, source: 'https://example.com/gia.git', fromRef: 'a', toRef: 'b' });
  assert.equal(b.reason, 'SOURCE_NOT_OFFICIAL');
  const c = await runLifecycleDrill({ sandboxDir: sandbox, fromRef: '../x', toRef: 'b' });
  assert.equal(c.reason, 'REF_INVALID');
  assert.match(plainLifecycleError('REPO_DIRTY'), /không ghi đè/);
  assert.match(plainLifecycleError('GIT_MISSING'), /chưa có Git/);
  assert.match(plainLifecycleError('REPO_OTHER_OWNER'), /tài khoản khác/);
});

test('WS825 repo ban thi dung, khong ghi de', async () => {
  const src = await fixtureRepo();
  await writeFile(path.join(src.dir, 'version.txt'), 'sua chua luu\n');
  const r = await assertRepoClean(src.dir, { home: src.dir });
  assert.equal(r.ok, false); assert.equal(r.reason, 'REPO_DIRTY');
});
// (kiem tra thong bao binh dan chu thu muc khac o test rao chan bo sung)
