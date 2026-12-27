// CAI-WORK-757 — WAL recovery integration (P0).
// Proves the recovery boundary: append() can never splice a new record
// onto a torn partial final line, torn tails are durably repaired before
// append (also via explicit recover() and broker startup), and interior
// corruption is never skipped — append refuses and recover() reports it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BROKER_OK = brokerEnvAvailable();
let MockWAL, ApprovalBroker, loadAllowlist;
if (BROKER_OK) {
  ({ MockWAL } = await import('../../approval-broker/src/wal.js'));
  ({ ApprovalBroker, loadAllowlist } = await import('../../approval-broker/src/broker.js'));
}
const testBroker = (name, fn) => test(name, async (t) => {
  if (!BROKER_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  return fn(t);
});
function tmp(t, prefix = 'ws757-wal-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

testBroker('WS757-W1 append auto-repairs torn tail: new record never splices onto partial line', async (t) => {
  const d = tmp(t); const p = path.join(d, 'wal.jsonl');
  const w = new MockWAL(p);
  await w.append({ event: 'e1' });
  await w.append({ event: 'e2' });
  // Simulate crash mid-append of e3: partial final line, no newline.
  fs.appendFileSync(p, '{"checksum":"deadbeef","entry":{"event":"e3"');
  const before = await new MockWAL(p).load();
  assert.equal(before.ok, true);
  assert.equal(before.entries.length, 2);
  assert.ok(before.tornTail);
  // Append via a FRESH instance (restart) — must repair first, then append.
  await new MockWAL(p).append({ event: 'e3' });
  const loaded = await new MockWAL(p).load();
  assert.equal(loaded.ok, true);
  assert.equal(loaded.tornTail, null);
  assert.deepEqual(loaded.entries.map((e) => e.event), ['e1', 'e2', 'e3']);
  // Every physical line is a complete parseable record (no spliced garbage).
  const lines = fs.readFileSync(p, 'utf8').trim().split('\n');
  assert.equal(lines.length, 3);
  for (const line of lines) JSON.parse(line);
});

testBroker('WS757-W2 recover() is explicit and idempotent across repeated crashes', async (t) => {
  const d = tmp(t); const p = path.join(d, 'wal.jsonl');
  const w = new MockWAL(p);
  await w.append({ event: 'a' });
  fs.appendFileSync(p, '{"checksum":"x","entry":{"event":"b"');
  const r1 = await new MockWAL(p).recover();
  assert.equal(r1.ok, true);
  assert.equal(r1.repaired, true);
  assert.equal(r1.tornTail.line, 2);
  const r2 = await new MockWAL(p).recover();
  assert.equal(r2.ok, true);
  assert.equal(r2.repaired, false); // second recovery is a no-op
  // Crash again; recovery + append still work and history is preserved.
  await new MockWAL(p).append({ event: 'b' });
  fs.appendFileSync(p, '{"checksum":"y","entry":{"event":"c"');
  const r3 = await new MockWAL(p).recover();
  assert.equal(r3.repaired, true);
  await new MockWAL(p).append({ event: 'c' });
  const loaded = await new MockWAL(p).load();
  assert.deepEqual(loaded.entries.map((e) => e.event), ['a', 'b', 'c']);
  assert.equal(loaded.tornTail, null);
});

testBroker('WS757-W3 interior corruption: append refuses without mutating the file; recover reports it', async (t) => {
  const d = tmp(t); const p = path.join(d, 'wal.jsonl');
  const w = new MockWAL(p);
  await w.append({ event: 'a', v: 1 });
  await w.append({ event: 'b', v: 2 });
  await w.append({ event: 'c', v: 3 });
  const lines = fs.readFileSync(p, 'utf8').trim().split('\n');
  const mid = JSON.parse(lines[1]); mid.checksum = 'deadbeefdeadbeef';
  lines[1] = JSON.stringify(mid);
  fs.writeFileSync(p, lines.join('\n') + '\n');
  const hashBefore = sha(p);
  await assert.rejects(
    () => new MockWAL(p).append({ event: 'd' }),
    (e) => e.code === 'WAL_CHECKSUM_MISMATCH',
  );
  assert.equal(sha(p), hashBefore, 'refused append must not mutate a corrupt WAL');
  const rec = await new MockWAL(p).recover();
  assert.equal(rec.ok, false);
  assert.equal(rec.error, 'WAL_CHECKSUM_MISMATCH');
  assert.equal(rec.line, 2);
  assert.equal(sha(p), hashBefore, 'recover() must never silently skip/rewrite interior corruption');
});

testBroker('WS757-W4 clean and missing WALs: recover() is a no-op, append unchanged', async (t) => {
  const d = tmp(t); const p = path.join(d, 'wal.jsonl');
  const missing = await new MockWAL(p).recover();
  assert.equal(missing.ok, true);
  assert.equal(missing.repaired, false);
  assert.deepEqual(missing.entries, []);
  await new MockWAL(p).append({ event: 'only' });
  const clean = await new MockWAL(p).recover();
  assert.equal(clean.ok, true);
  assert.equal(clean.repaired, false);
  assert.equal(clean.entries.length, 1);
});

testBroker('WS757-W5 broker startup recovery: ApprovalBroker.create repairs torn WAL under lock, APPROVE flow appends cleanly', async (t) => {
  const d = tmp(t);
  const wf = path.join(d, 'wal.jsonl');
  const seed = new MockWAL(wf);
  await seed.append({ kind: 'BEGIN', requestId: 'seed-1' });
  fs.appendFileSync(wf, '{"checksum":"x","entry":{"kind":"COM'); // crash-torn tail
  const allowlist = await loadAllowlist(new URL('../../approval-broker/config/allowlist.json', import.meta.url));
  const broker = await ApprovalBroker.create({
    allowlist, logDir: path.join(d, 'log'), lockFile: path.join(d, 'lock'), walFile: wf,
  });
  assert.equal(broker.walRecovery.ok, true);
  assert.equal(broker.walRecovery.repaired, true);
  assert.equal(broker.walRecovery.tornTail.line, 2);
  const req = await broker.createRequest({
    actionId: 'mock.create_directory',
    params: { path: '/var/lib/cai/workspaces/ws757-demo', mode: '0755' },
  });
  const dec = await broker.decide({ requestId: req.requestId, decision: 'APPROVE', fingerprint: req.fingerprint });
  assert.equal(dec.status, 'EXECUTED_MOCK');
  const loaded = await new MockWAL(wf).load();
  assert.equal(loaded.ok, true);
  assert.equal(loaded.tornTail, null);
  const kinds = loaded.entries.map((e) => e.kind);
  assert.ok(kinds.includes('BEGIN') && kinds.includes('COMMIT') && kinds.includes('APPLY'));
  assert.equal(kinds[0], 'BEGIN'); // seed record preserved, torn bytes gone
});

testBroker('WS757-W6 broker with walFile-as-directory: create tolerates, APPROVE fails closed at WAL', async (t) => {
  const d = tmp(t);
  const walDir = path.join(d, 'wal-is-a-dir');
  fs.mkdirSync(walDir);
  const allowlist = await loadAllowlist(new URL('../../approval-broker/config/allowlist.json', import.meta.url));
  const broker = await ApprovalBroker.create({
    allowlist, logDir: path.join(d, 'log'), lockFile: path.join(d, 'lock'), walFile: walDir,
  });
  assert.equal(broker.walRecovery.ok, false); // recorded, not thrown (existing tolerant semantics)
  const req = await broker.createRequest({
    actionId: 'mock.create_directory',
    params: { path: '/var/lib/cai/workspaces/ws757-demo', mode: '0755' },
  });
  const dec = await broker.decide({ requestId: req.requestId, decision: 'APPROVE', fingerprint: req.fingerprint });
  assert.equal(dec.status, 'ERROR_WAL_FAIL');
  assert.equal(dec.execution, null);
});
