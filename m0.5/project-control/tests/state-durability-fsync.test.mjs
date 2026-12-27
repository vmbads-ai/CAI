import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS619: wal.js/lock.js are protected and never committed; dynamic-import
// only where they exist (canonical checkout), skip transparently elsewhere.
const BROKER_ENV_OK = brokerEnvAvailable();
let MockWAL, acquireLockSync, releaseLockSync;
if (BROKER_ENV_OK) {
  ({ MockWAL } = await import('../../approval-broker/src/wal.js'));
  ({ acquireLockSync, releaseLockSync } = await import('../../approval-broker/src/lock.js'));
}
const testBroker = (name, fn) => test(name, async (t) => {
  if (!BROKER_ENV_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  return fn(t);
});
import { TaskBoard } from '../task-board.mjs';

function tmp(prefix = 'cai-state-durability-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

testBroker('MockWAL append+compact survive restart with checksums and invalid WAL fails closed', async () => {
  const d = tmp();
  const walPath = path.join(d, 'wal.ndjson');
  const wal = new MockWAL(walPath);

  await wal.append({ id: 'e1', state: 'CLAIMED' });
  await wal.append({ id: 'e2', state: 'RUNNING' });

  // New instance = restart; no in-memory state reuse.
  const restarted = new MockWAL(walPath);
  const loaded = await restarted.load();
  assert.equal(loaded.ok, true);
  assert.equal(loaded.entries.length, 2);
  assert.equal(loaded.entries[0].id, 'e1');
  assert.equal(loaded.entries[1].id, 'e2');

  const compacted = await restarted.compact(e => e.id !== 'e2');
  assert.equal(compacted.ok, true);
  assert.equal(compacted.entries.length, 1);

  const afterCompact = await new MockWAL(walPath).load();
  assert.equal(afterCompact.ok, true);
  assert.equal(afterCompact.entries.length, 1);
  assert.equal(afterCompact.entries[0].id, 'e1');

  fs.appendFileSync(walPath, '{"bad json"\n');
  const invalid = await new MockWAL(walPath).load();
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error, 'WAL_INVALID_JSON');
});

testBroker('MockWAL checksum mismatch fails closed', async () => {
  const d = tmp();
  const walPath = path.join(d, 'wal.ndjson');
  const wal = new MockWAL(walPath);
  await wal.append({ id: 'e1' });
  const raw = fs.readFileSync(walPath, 'utf8').trim().split('\n');
  const rec = JSON.parse(raw[0]);
  rec.entry.id = 'tampered';
  fs.writeFileSync(walPath, JSON.stringify(rec) + '\n');
  const r = await new MockWAL(walPath).load();
  assert.equal(r.ok, false);
  assert.equal(r.error, 'WAL_CHECKSUM_MISMATCH');
});

testBroker('acquireLockSync/releaseLockSync persist lock file with token and release safely', () => {
  const d = tmp();
  const lock = path.join(d, 'sub', 'lock.json');
  const token = acquireLockSync(lock);
  assert.ok(token);
  assert.ok(fs.existsSync(lock));
  const obj = JSON.parse(fs.readFileSync(lock, 'utf8'));
  assert.equal(obj.token, token);
  releaseLockSync(lock, token);
  assert.equal(fs.existsSync(lock), false);
});

testBroker('TaskBoard FileLock mkdir + fsync path can acquire/release and preserve canonical temp board', () => {
  const d = tmp();
  const boardPath = path.join(d, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  fs.writeFileSync(boardPath, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now, tasks: [] }, null, 2));
  const board = new TaskBoard(boardPath);
  const before = fs.readFileSync(boardPath, 'utf8');
  const r = board.withLock(() => 'ok');
  assert.equal(r, 'ok');
  assert.equal(fs.readFileSync(boardPath, 'utf8'), before);
  assert.equal(fs.existsSync(boardPath + '.lock'), false);
});
