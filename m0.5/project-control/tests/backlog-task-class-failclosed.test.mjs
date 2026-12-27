import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { executeItem } from '../backlog-executor.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function tmp(pfx = 'cai-taskclass-') { return fs.mkdtempSync(path.join(os.tmpdir(), pfx)); }

function plan(dir, items) {
  const p = path.join(dir, 'plan.json');
  fs.writeFileSync(p, JSON.stringify({ items }, null, 2));
  return p;
}

test('backlog-run rejects task_class=UNKNOWN fail-closed; no dispatch', async () => {
  const d = tmp();
  const state = path.join(d, 'state');
  const p = plan(d, [{ id: 'U', title: 'unknown class', deps: [], handler: 'report.only', task_class: 'UNKNOWN', max_retries: 0 }]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root: ROOT, stateDir: state, planPath: p, maxItemsPerCycle: 1, intervalMs: 1, maxCycles: 1,
    executor: executeItem,
  });
  assert.equal(r.ok, true);
  assert.equal(r.summary.counts.COMPLETED, 0, 'UNKNOWN must not complete');
  const prog = JSON.parse(fs.readFileSync(path.join(state, 'backlog-progress.json'), 'utf8'));
  assert.notEqual(prog.items.U.status, 'COMPLETED');
  assert.ok(!prog.items.U.evidence.some(e => String(e).startsWith('report:')), 'report.only handler must not run for UNKNOWN');
});

test('backlog-run rejects task_class=AUDIT (no task_class=AUDIT); no dispatch', async () => {
  const d = tmp();
  const state = path.join(d, 'state');
  const p = plan(d, [{ id: 'A', title: 'audit class', deps: [], handler: 'report.only', task_class: 'AUDIT', max_retries: 0 }]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root: ROOT, stateDir: state, planPath: p, maxItemsPerCycle: 1, intervalMs: 1, maxCycles: 1,
    executor: executeItem,
  });
  assert.equal(r.summary.counts.COMPLETED, 0, 'AUDIT must not complete');
  const prog = JSON.parse(fs.readFileSync(path.join(state, 'backlog-progress.json'), 'utf8'));
  assert.notEqual(prog.items.A.status, 'COMPLETED');
  assert.ok(!prog.items.A.evidence.some(e => String(e).startsWith('report:')), 'report.only handler must not run for AUDIT');
});

test('backlog-run still accepts known task_class=LIGHT', async () => {
  const d = tmp();
  const state = path.join(d, 'state');
  // DF-5 option 2 (Owner-confirmed): report.only never completes; use the real
  // hashes.verify handler (artifact-emitting since WS46) to test class acceptance.
  const p = plan(d, [{ id: 'L', title: 'light', deps: [], handler: 'hashes.verify', files: ['m0.5/project-control/backlog-executor.mjs'], task_class: 'LIGHT' }]);
  const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    root: ROOT, stateDir: state, planPath: p, maxItemsPerCycle: 1, intervalMs: 1, maxCycles: 1,
    executor: executeItem,
  });
  assert.equal(r.summary.counts.COMPLETED, 1);
});
