import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluateCompletionGate } from '../completion-gate.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// WS618: the pinned-hash PASS assertion below is canonical-bound (the
// protected ledger/lock/wal are never committed). Where they are absent
// (clean clone/CI) skip transparently instead of failing; on the canonical
// checkout the full assertions run unchanged.
const CANONICAL_PROTECTED_PRESENT = [
  'm0.5/project-control/TASK-LEDGER.json',
  'm0.5/approval-broker/src/lock.js',
  'm0.5/approval-broker/src/wal.js',
].every((rel) => fs.existsSync(path.join(ROOT, rel)));

test('completion gate returns honest NO when blockers remain', (t) => {
  if (!CANONICAL_PROTECTED_PRESENT) {
    t.skip('WS618_SKIP_CANONICAL_PROTECTED: protected ledger/lock/wal absent (clean clone/CI); pinned-hash assertions run on the canonical checkout');
    return;
  }
  const r = evaluateCompletionGate({root:ROOT});
  assert.equal(r.projectCompleted,'NO');
  assert.equal(r.productionReadiness,'NO_GO');
  assert.ok(r.checks.some(c=>c.id==='hash:m0.5/project-control/TASK-LEDGER.json' && c.status==='PASS'));
  assert.ok(r.summary.total > 0);
});
