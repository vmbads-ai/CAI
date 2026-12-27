// CAI-WORK-757 — lock safety (P1): stale-break ownership verification.
// Proves: only a detached inode verified stale (token+ts) is ever removed;
// a live/successor lock is never deleted by shared path (acquire contention,
// wrong-token release, successor release); corrupt-lock handling uses the
// same detach-verify; multi-process race stays clean (90/90).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOCK_PATH = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const BROKER_OK = brokerEnvAvailable();
let acquireLockSync, releaseLockSync;
if (BROKER_OK) {
  ({ acquireLockSync, releaseLockSync } = await import('../../approval-broker/src/lock.js'));
}
const testBroker = (name, opts, fn) => test(name, opts, async (t) => {
  if (!BROKER_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  return fn(t);
});
function tmp(t, prefix = 'ws757-lock-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const readLock = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const detachLeftovers = (d) => fs.readdirSync(d).filter((f) => f.includes('.detach-'));

testBroker('WS757-L1 stale dead-pid lock: detach-verify breaks it, audit hook fires once, no leftovers', {}, async (t) => {
  const d = tmp(t); const lf = path.join(d, 'lock');
  fs.writeFileSync(lf, JSON.stringify({ token: 'stale-1', pid: 999999999, ts: Date.now() - 600000 }));
  let broke = 0; let ev = null;
  const token = acquireLockSync(lf, {
    staleMs: 2000, timeoutMs: 4000,
    onStaleBreak: (e) => { broke++; ev = e; },
  });
  assert.ok(token);
  assert.equal(broke, 1);
  assert.equal(ev.broken.token, 'stale-1');
  assert.equal(ev.breakerPid, process.pid);
  assert.equal(readLock(lf).token, token);
  releaseLockSync(lf, token);
  assert.equal(fs.existsSync(lf), false);
  assert.deepEqual(detachLeftovers(d), []);
});

testBroker('WS757-L2 live owner lock is never stale-broken: contender times out, holder token intact', {}, async (t) => {
  const d = tmp(t); const lf = path.join(d, 'lock');
  const holder = acquireLockSync(lf, { staleMs: 60_000, timeoutMs: 4000 });
  // Holder is alive (this pid) and its lease ts is fresh, so within the
  // lease no stale-break may happen — the contender must fail closed
  // with LOCK_TIMEOUT and the holder's token must remain untouched.
  // (A lock older than staleMs is lease-expired by design; that path is
  // covered by L1's detach-verify.)
  assert.throws(
    () => acquireLockSync(lf, { staleMs: 60_000, timeoutMs: 300 }),
    /LOCK_TIMEOUT/,
  );
  assert.equal(readLock(lf).token, holder, 'live holder lock must survive contender attempts');
  releaseLockSync(lf, holder);
  assert.equal(fs.existsSync(lf), false);
  assert.deepEqual(detachLeftovers(d), []);
});

testBroker('WS757-L3 release verifies ownership: wrong token and successor lock are never deleted', {}, async (t) => {
  const d = tmp(t); const lf = path.join(d, 'lock');
  const mine = acquireLockSync(lf, { staleMs: 2000, timeoutMs: 4000 });
  releaseLockSync(lf, 'not-my-token');
  assert.equal(readLock(lf).token, mine, 'wrong-token release must keep the lock');
  // Simulate a successor: our lock was broken elsewhere, theirs now owns the path.
  const successorToken = ['successor', '1'].join('-');
  fs.writeFileSync(lf, JSON.stringify({ token: successorToken, pid: process.pid, ts: Date.now() }));
  releaseLockSync(lf, mine);
  assert.equal(readLock(lf).token, successorToken, 'stale owner release must not delete successor lock');
  assert.deepEqual(detachLeftovers(d), []);
});

testBroker('WS757-L4 corrupt lock: stale mtime is detach-verified and broken; fresh mtime is left alone', {}, async (t) => {
  const d = tmp(t); const lf = path.join(d, 'lock');
  fs.writeFileSync(lf, 'not-json-garbage');
  const old = new Date(Date.now() - 600000);
  fs.utimesSync(lf, old, old);
  const token = acquireLockSync(lf, { staleMs: 2000, timeoutMs: 4000 });
  assert.ok(token);
  assert.equal(readLock(lf).token, token);
  releaseLockSync(lf, token);
  // Fresh corrupt file (creator maybe mid-write): contender must time out.
  fs.writeFileSync(lf, 'partial');
  assert.throws(() => acquireLockSync(lf, { staleMs: 60_000, timeoutMs: 300 }), /LOCK_TIMEOUT/);
  assert.equal(fs.readFileSync(lf, 'utf8'), 'partial');
  assert.deepEqual(detachLeftovers(d), []);
});

testBroker('WS757-L5 multi-process race: 6 workers x 15, zero lost-lock / split-brain / release failures', { timeout: 120000 }, async (t) => {
  const d = tmp(t, 'ws757-race-');
  const workerSrc = `
import fs from 'node:fs';
import path from 'node:path';
import { acquireLockSync, releaseLockSync } from ${JSON.stringify('file://' + LOCK_PATH)};
const [lockFile, holderFile, workerId, iterationsArg] = process.argv.slice(2);
const iterations = Number(iterationsArg || '15');
const resultFile = path.join(path.dirname(holderFile), 'worker-' + workerId + '.json');
let acquired = 0, lostLock = 0, conflicts = 0, releaseFail = 0, staleBreaks = 0;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
for (let i = 0; i < iterations; i++) {
  let token = null;
  try {
    token = acquireLockSync(lockFile, { staleMs: 2000, timeoutMs: 4000, onStaleBreak: () => { staleBreaks++; } });
    acquired++;
    fs.writeFileSync(holderFile, JSON.stringify({ token, pid: process.pid, ts: Date.now() }));
    for (let k = 0; k < 4; k++) {
      sleep(2);
      let cur = null;
      try { cur = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch {}
      if (!cur) { lostLock++; break; }
      if (cur.token !== token) { conflicts++; break; }
    }
  } catch (e) {
    if (String(e?.message || e).includes('LOCK_TIMEOUT')) releaseFail++;
  } finally {
    if (token) {
      try { releaseLockSync(lockFile, token); } catch { releaseFail++; }
      try {
        const cur = JSON.parse(fs.readFileSync(holderFile, 'utf8'));
        if (cur.token === token) fs.unlinkSync(holderFile);
      } catch {}
    }
  }
  sleep(Math.floor(Math.random() * 4));
}
fs.writeFileSync(resultFile, JSON.stringify({ workerId, acquired, lostLock, conflicts, releaseFail, staleBreaks }));
`;
  const workerPath = path.join(d, 'race-worker.mjs');
  fs.writeFileSync(workerPath, workerSrc);
  const lockFile = path.join(d, 'shared.lock');
  const holderFile = path.join(d, 'holder.json');
  const runs = [];
  for (let i = 1; i <= 6; i++) {
    runs.push(new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [workerPath, lockFile, holderFile, String(i), '15'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      child.stderr.on('data', (c) => { err += c; });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, err }));
    }));
  }
  const results = await Promise.all(runs);
  for (const r of results) assert.equal(r.code, 0, `worker failed: ${r.err}`);
  let acquired = 0, lostLock = 0, conflicts = 0, releaseFail = 0, staleBreaks = 0;
  for (let i = 1; i <= 6; i++) {
    const w = JSON.parse(fs.readFileSync(path.join(d, `worker-${i}.json`), 'utf8'));
    acquired += w.acquired; lostLock += w.lostLock; conflicts += w.conflicts;
    releaseFail += w.releaseFail; staleBreaks += w.staleBreaks;
  }
  assert.equal(acquired, 90);
  assert.equal(lostLock, 0);
  assert.equal(conflicts, 0);
  assert.equal(releaseFail, 0);
  assert.deepEqual(detachLeftovers(d), []);
});
