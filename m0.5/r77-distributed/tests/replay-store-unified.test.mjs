import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UnifiedReplayStore, HandoffReplayAdapter, ReplayLedgerAdapter, createReplayStore } from '../src/replay-store.js';

function tmp(n){ return path.join(fs.mkdtempSync(path.join(os.tmpdir(),'rs-')), n); }

test('unified replay store records once and rejects replay', () => {
  const f = tmp('r.json');
  const s = new UnifiedReplayStore(f, { namespace:'test' });
  const a = s.record('h1', { taskId:'t1', fencingToken:2 });
  assert.equal(a.ok, true);
  const b = s.record('h1', { taskId:'t1', fencingToken:2 });
  assert.equal(b.ok, false);
  assert.equal(b.reason, 'REPLAY_DETECTED');
});

test('handoff adapter preserves REPLAY_HANDOFF_ID reason', () => {
  const f = tmp('h.json');
  const s = new HandoffReplayAdapter(f);
  assert.equal(s.record('h1', { taskId:'t1' }).ok, true);
  const r = s.record('h1', { taskId:'t1' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'REPLAY_HANDOFF_ID');
});

test('task mismatch is fail-closed', () => {
  const f = tmp('m.json');
  const s = createReplayStore(f, 'generic');
  s.record('id1', { taskId:'t1' });
  const r = s.record('id1', { taskId:'t2' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'REPLAY_ID_TASK_MISMATCH');
});

test('mark updates existing entry', () => {
  const f = tmp('u.json');
  const s = createReplayStore(f, 'ledger');
  s.record('id1', { taskId:'t1', state:'IN_PROGRESS' });
  const m = s.mark('id1', { state:'DONE' });
  assert.equal(m.ok, true);
  assert.equal(s.get('id1').state, 'DONE');
});
