// WS967-B: bwrap canary fail-closed + FileLock heartbeat/fencing.
// Moi duong ho (Edison vong 2) co canary rieng: &&/||/;/group/redirect,
// arg tuyet doi/../sensitive/symlink, PATH/env/argv0 hijack,
// timeout/output buffer; lock crash/fsync/token/heartbeat/fencing/recovery.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { runCommandChain, validateCommandAllowlist } from '../command-allowlist.mjs';
import { probeSandbox, resetSandboxProbeCache } from '../sandbox-bwrap.mjs';
import { FencedFileLock } from '../fencing-lock.mjs';
import { FileLock } from '../task-board.mjs';
import { makeStagedShellExecutor } from '../batch-engine.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws967b-'));
const hasBwrap = spawnSync('bwrap', ['--version']).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('WS967B canary bwrap that: ghi trong ws duoc, doc nhay cam/ghi ngoai khong', async (t) => {
  if (!hasBwrap) { t.skip('bwrap khong co tren may nay'); return; }
  resetSandboxProbeCache();
  const probe = await probeSandbox();
  assert.equal(probe.ok, true, JSON.stringify(probe));
  assert.deepEqual(probe.checks, { wroteInside: true, leaked: false, escaped: false });
});

test('WS967B bwrap thieu -> executor tu choi, lenh khong chay; dev-off ro moi chay', async () => {
  const dir = tmp();
  const bad = await runCommandChain('printf x > marker.txt',
    { cwd: dir, sandbox: { bwrapPath: '/nonexistent/bwrap-ws967b' } });
  assert.equal(bad.code, -1);
  assert.equal(bad.reason, 'SANDBOX_UNAVAILABLE');
  assert.equal(fs.existsSync(path.join(dir, 'marker.txt')), false);
  const dev = await runCommandChain('printf x > marker.txt', { cwd: dir, sandbox: 'dev-off' });
  assert.equal(dev.code, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'marker.txt'), 'utf8'), 'x');
});

test('WS967B bwrap gia khong cach ly -> canary phat hien ro ri, executor chan', async () => {
  const dir = tmp();
  const fake = path.join(dir, 'fake-bwrap');
  // Gia lap bwrap hong: bo qua moi co, chay thang lenh sau '--'.
  fs.writeFileSync(fake, '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n', { mode: 0o755 });
  resetSandboxProbeCache();
  const probe = await probeSandbox({ bwrapPath: fake });
  assert.equal(probe.ok, false, JSON.stringify(probe));
  const r = await runCommandChain('printf x > marker.txt', { cwd: dir, sandbox: { bwrapPath: fake } });
  assert.equal(r.reason, 'SANDBOX_UNAVAILABLE');
  assert.equal(fs.existsSync(path.join(dir, 'marker.txt')), false);
});

test('WS967B &&/||/;/group/redirect chay trong sandbox dung cwd', async (t) => {
  if (!hasBwrap) { t.skip('bwrap khong co'); return; }
  const dir = tmp();
  const r1 = await runCommandChain('mkdir -p out && printf "a\\n" > out/a.txt && cat out/a.txt', { cwd: dir });
  assert.equal(r1.code, 0, JSON.stringify(r1));
  assert.match(r1.out, /a/);
  const r2 = await runCommandChain('false || printf fallback', { cwd: dir });
  assert.match(r2.out, /fallback/);
  const r3 = await runCommandChain('printf one; printf two', { cwd: dir });
  assert.match(r3.out, /onetwo/);
  const r4 = await runCommandChain('(printf grouped) && printf after', { cwd: dir });
  assert.match(r4.out, /groupedafter/);
  const r5 = await runCommandChain('printf x > ../escape.txt', { cwd: dir });
  assert.equal(r5.reason, 'COMMAND_PATH_FORBIDDEN');
  assert.equal(fs.existsSync(path.join(path.dirname(dir), 'escape.txt')), false);
});

test('WS967B arg tuyet doi/../sensitive tuong doi/symlink deu khong lo du lieu ngoai', async (t) => {
  if (!hasBwrap) { t.skip('bwrap khong co'); return; }
  const base = tmp(); const dir = path.join(base, 'ws'); fs.mkdirSync(dir);
  const secret = path.join(base, 'secret.txt');
  fs.writeFileSync(secret, 'CANARY-SECRET-WS967B');
  fs.writeFileSync(path.join(dir, '.env'), 'CANARY-ENV-WS967B');
  fs.symlinkSync(base, path.join(dir, 'link'));
  for (const cmd of [
    `cat ${secret}`,
    'cat ../secret.txt',
    'cat .env',
    'cat link/secret.txt', // qua duoc kiem tra chuoi, sandbox phai chan
  ]) {
    const r = await runCommandChain(cmd, { cwd: dir });
    assert.ok(!r.out.includes('CANARY'), `${cmd} -> ${JSON.stringify(r)}`);
    assert.notEqual(r.code, 0, cmd);
  }
  const w = await runCommandChain('printf x > link/escape.txt', { cwd: dir });
  assert.equal(w.reason, 'COMMAND_PATH_FORBIDDEN');
  assert.equal(fs.existsSync(path.join(base, 'escape.txt')), false);
});

test('WS967B PATH/env/argv0 hijack khong qua duoc sandbox + allowlist', async (t) => {
  if (!hasBwrap) { t.skip('bwrap khong co'); return; }
  const dir = tmp();
  // printf gia trong cwd + PATH caller tro vao cwd: sandbox PATH co dinh.
  fs.writeFileSync(path.join(dir, 'printf'), '#!/bin/sh\necho HIJACKED\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${dir}:/usr/bin:/bin`;
  process.env.CAI_WS967B_MARKER = 'CANARY-ENV-HIJACK';
  try {
    const r = await runCommandChain('printf real', { cwd: dir });
    assert.match(r.out, /real/);
    assert.ok(!r.out.includes('HIJACKED'));
    const e = await runCommandChain('env', { cwd: dir });
    assert.ok(!e.out.includes('CANARY-ENV-HIJACK'), e.out);
    assert.ok(!e.out.includes(dir + ':'), e.out);
  } finally {
    process.env.PATH = oldPath;
    delete process.env.CAI_WS967B_MARKER;
  }
  // argv0 co duong dan khong khop prefix allowlist tran.
  assert.equal(validateCommandAllowlist('./printf x', ['printf']).ok, false);
  assert.equal(validateCommandAllowlist('/usr/bin/printf x', ['printf']).ok, false);
  assert.equal(validateCommandAllowlist('printf x', ['printf']).ok, true);
});

test('WS967B timeout giet lenh treo, tran output chan buffer vo han', async (t) => {
  if (!hasBwrap) { t.skip('bwrap khong co'); return; }
  const dir = tmp();
  const t0 = Date.now();
  const slow = await runCommandChain('sleep 30', { cwd: dir, timeoutMs: 400 });
  assert.equal(slow.timedOut, true);
  assert.ok(Date.now() - t0 < 5000, 'timeout phai cat som');
  const big = await runCommandChain('seq 1 200000', { cwd: dir, maxOutputBytes: 10000 });
  assert.equal(big.truncated, true);
  assert.ok(big.out.length <= 10000, `out=${big.out.length}`);
});

test('WS967B staged executor tu choi khi sandbox hong', async () => {
  const dir = tmp();
  const ex = makeStagedShellExecutor({ cwd: dir, sandbox: { bwrapPath: '/nonexistent/bwrap-ws967b' } });
  const r = await ex({ task_id: 'T1', command: 'printf x > a.txt', file_ownership: ['a.txt'] },
    { lease: { fencingToken: 1 } });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SANDBOX_UNAVAILABLE');
});

// ---- FileLock heartbeat/fencing ----
const fenceUrl = new URL('../fencing-lock.mjs', import.meta.url).href;
function spawnHolder(lockPath, { heartbeatMs = 50, holdMs = 10000, writeAfterMs = null, writeFile = null } = {}) {
  const code = `import fs from 'node:fs';
import { FencedFileLock } from ${JSON.stringify(fenceUrl)};
const l = new FencedFileLock(${JSON.stringify(lockPath)}, { timeoutMs: 3000, heartbeatMs: ${heartbeatMs} });
const r = l.acquire(); console.log(JSON.stringify(r));
${writeAfterMs !== null ? `setTimeout(() => {
  try { l.guardWrite(() => fs.writeFileSync(${JSON.stringify(writeFile)}, 'old-owner-wrote')); console.log('WROTE'); }
  catch (e) { console.log('FENCED:' + e.code); }
  l.release(); console.log('released');
}, ${writeAfterMs});` : `setTimeout(() => { l.release(); console.log('released'); }, ${holdMs});`}`;
  return spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
}
function collect(child) {
  const lines = [];
  child.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l.trim()) lines.push(l.trim()); });
  return lines;
}
const waitFor = async (fn, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(25); }
  return false;
};
const waitExit = (child) => new Promise((res) => child.on('exit', res));

test('WS967B fence don dieu qua cac luot + heartbeat cap nhat + guardWrite khi giu lock', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  const a = new FencedFileLock(lockPath, { heartbeatMs: 30 });
  assert.equal(a.acquire().fence, 1);
  // fsync/recovery: owner+heartbeat+fence tren dia, JSON hop le.
  for (const f of ['owner.json', 'heartbeat.json']) {
    assert.ok(JSON.parse(fs.readFileSync(path.join(lockPath, f), 'utf8')).token);
  }
  assert.equal(JSON.parse(fs.readFileSync(`${lockPath}.fence`, 'utf8')).fence, 1);
  const hb1 = JSON.parse(fs.readFileSync(path.join(lockPath, 'heartbeat.json'), 'utf8')).atMs;
  await sleep(90);
  const hb2 = JSON.parse(fs.readFileSync(path.join(lockPath, 'heartbeat.json'), 'utf8')).atMs;
  assert.ok(hb2 > hb1, 'heartbeat phai tien');
  assert.equal(a.guardWrite(() => 'wrote'), 'wrote');
  a.release();
  const b = new FencedFileLock(lockPath, { heartbeatMs: 0 });
  assert.equal(b.acquire().fence, 2, 'fence khong duoc quay lui sau release');
  b.release();
});

test('WS967B da tien trinh: owner treo bi cuop, owner cu guardWrite bi fence chan ghi', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  const writeFile = path.join(dir, 'old-wrote.txt');
  // Owner heartbeat rat cham (treo) va thu ghi sau 1200ms.
  const child = spawnHolder(lockPath, { heartbeatMs: 60000, writeAfterMs: 1200, writeFile });
  const lines = collect(child);
  assert.ok(await waitFor(() => lines.some((l) => l.includes('"fence":1'))), lines.join(','));
  await sleep(250); // heartbeat cu hon nguong cuop 150ms
  const thief = new FencedFileLock(lockPath, { timeoutMs: 3000, heartbeatMs: 30, stealStaleHeartbeatMs: 150 });
  const r = thief.acquire();
  assert.equal(r.ok, true);
  assert.equal(r.fence, 2, 'fence cua ke cuop phai lon hon');
  assert.equal(thief.guardWrite(() => 'new-owner'), 'new-owner');
  await waitExit(child);
  assert.ok(lines.some((l) => l === 'FENCED:LOCK_LOST_FENCED'), lines.join(','));
  assert.equal(fs.existsSync(writeFile), false, 'owner cu khong duoc ghi');
  // Release cua owner cu khong xoa lock cua owner moi (token check).
  assert.equal(fs.existsSync(lockPath), true);
  thief.release();
});

test('WS967B crash kill -9: lock duoc phuc hoi, fence tiep tuc tang', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  const child = spawnHolder(lockPath, { heartbeatMs: 30, holdMs: 30000 });
  const lines = collect(child);
  assert.ok(await waitFor(() => lines.some((l) => l.includes('"fence":1'))), lines.join(','));
  child.kill('SIGKILL');
  await waitExit(child);
  const next = new FencedFileLock(lockPath, { timeoutMs: 3000, heartbeatMs: 30 });
  const r = next.acquire();
  assert.equal(r.ok, true);
  assert.equal(r.fence, 2);
  next.release();
});

test('WS967B lock FileLock thuong (khong heartbeat) khong bao gio bi cuop', async () => {
  const dir = tmp(); const lockPath = path.join(dir, 'board.lock');
  const plain = new FileLock(lockPath, { timeoutMs: 1000 });
  assert.equal(plain.acquire().ok, true);
  await sleep(200);
  const thief = new FencedFileLock(lockPath, { timeoutMs: 300, pollMs: 20, stealStaleHeartbeatMs: 50 });
  assert.equal(thief.acquire().ok, false);
  assert.equal(fs.existsSync(lockPath), true);
  plain.release();
});
