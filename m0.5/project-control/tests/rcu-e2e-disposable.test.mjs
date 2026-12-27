// CAI-WORK-531 Phase D E2E (CAI-GRANT-P2-WS26-RCU) — DISPOSABLE, TEST_ONLY.
// Disposable ledger in /tmp, TEST_ONLY authorizer + stub runtime executor.
// No broker, no model spawn, no live dispatch. Passing this test does NOT
// claim production dispatch works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { createCoordinatorModelExecutor } from '../coordinator-model-executor.mjs';
import { verifyIntentAuditStore, reconcileIntentAuditStore } from '../dispatch-intent-audit.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

const ALLOW_TEST = async () => ({ decision: 'ALLOW', reason: 'TEST_ONLY_ALLOW', auditIntegrityOk: true }); // TEST_ONLY

function baseTask(id, deps = []) {
  const now = new Date().toISOString();
  return {
    task_id: id, state: 'READY', task_class: 'LIGHT', priority: 'P2',
    dependencies: deps, assigned_to: 'AUTO', owner: null, lease_id: null,
    lease_expires_at: null, fencing_token: 0, attempt_count: 0,
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: { ram_mb: 256, cpu_cores: 1, disk_mb: 256 },
    acceptance_criteria: '', evidence: [], outputs: [], history: [],
    created_at: now, updated_at: now,
  };
}

test('E2E TEST_ONLY: adapter->coordinator->complete() chain reaches DONE_VERIFIED twice with audited outcomes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcu531-e2e-'));
  const ledgerPath = path.join(dir, 'ledger.json');
  const auditDir = path.join(dir, 'intent-audit');
  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(),
    tasks: [baseTask('T1'), baseTask('T2', ['T1'])], duration_samples: [],
  }, null, 2) + '\n');

  const stubRuntime = async (item) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`stub-evidence:${item.id}`)], outputs: [], note: 'TEST_ONLY stub' });
  const executor = createCoordinatorModelExecutor({
    runtimeExecutor: stubRuntime, // TEST_ONLY stub (test injection short-circuits the OpenCode spawn)
    sandbox: { enabled: true, required: true },
    intentAuditDir: auditDir,
  });
  const cycleArgs = { ledgerPath, machine: 'MACBOX', owner: 'test-coordinator', executor, authorizeDispatch: ALLOW_TEST, maxTasks: 1 };

  const r1 = await runCoordinatorCycle(cycleArgs);
  assert.equal(r1.results[0].action, 'DONE');
  let tasks = new TaskBoard(ledgerPath).load().tasks;
  assert.equal(tasks.find(t => t.task_id === 'T1').state, 'DONE_VERIFIED');
  assert.equal(tasks.find(t => t.task_id === 'T2').state, 'READY'); // dep gate held in cycle 1

  const r2 = await runCoordinatorCycle(cycleArgs);
  assert.equal(r2.results[0].action, 'DONE');
  tasks = new TaskBoard(ledgerPath).load().tasks;
  assert.equal(tasks.find(t => t.task_id === 'T2').state, 'DONE_VERIFIED');

  // Audit linkage: store verifies, outcome audit COMPLETED x2, reconcile clean.
  const store = verifyIntentAuditStore(auditDir);
  assert.equal(store.ok, true, JSON.stringify(store));
  const rec = reconcileIntentAuditStore(auditDir);
  assert.equal(rec.ok, true);
  assert.deepEqual(rec.unknown_needs_reconcile, []);
  const lines = fs.readFileSync(path.join(auditDir, 'dispatch-intent-audit.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const results = lines.filter(l => l.kind === 'RESULT');
  assert.equal(results.length, 2);
  assert.ok(results.every(l => l.status === 'COMPLETED'));
  const intents = lines.filter(l => l.kind === 'INTENT');
  for (const res of results) {
    const intent = intents.find(i => i.intent_id === res.intent_id);
    assert.ok(intent, 'RESULT without INTENT');
    assert.equal(res.meta.request_id, intent.request_id);
  }
});
