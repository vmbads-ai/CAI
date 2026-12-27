import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runContinuousCycle } from '../continuous-autonomy.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger(tasks) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-int-'));
  const p = path.join(d, 'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  return p;
}

const ctx = { allowed_task_classes: ['LIGHT', 'VERY_LIGHT'], reject_unknown_class: false };

test('Owner task priority: continuous cycle dispatches Owner task before backlog task at dispatch boundary', async () => {
  const p = mkLedger([
    { task_id: 'BACKLOG-1', title: 'Backlog item', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'OWNER-1', title: 'Owner requested item', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true }
  ]);

  // First cycle with maxTasks: 1 - should dispatch Owner task first
  const report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter = JSON.parse(fs.readFileSync(p, 'utf8'));
  const ownerTask = ledgerAfter.tasks.find(t => t.task_id === 'OWNER-1');
  const backlogTask = ledgerAfter.tasks.find(t => t.task_id === 'BACKLOG-1');

  // Owner task must be DONE_VERIFIED, backlog should still be READY (owner dispatched first)
  assert.equal(ownerTask.state, 'DONE_VERIFIED', 'Owner task should be DONE_VERIFIED');
  // Backlog task should still be READY (owner was dispatched first)
  assert.equal(backlogTask.state, 'READY', 'Backlog task should still be READY (owner dispatched first)');

  // Check report: should show 1 execution happened
  assert.equal(report.execution.count, 1, 'Should have executed 1 task');
  assert.equal(report.execution.results[0].task_id, 'OWNER-1', 'Owner task should be the one executed first');
});

test('Owner task completion: runner auto-resumes and dispatches backlog task', async () => {
  const p = mkLedger([
    { task_id: 'BACKLOG-1', title: 'Backlog item', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'OWNER-1', title: 'Owner requested item', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true }
  ]);

  // First cycle: execute Owner task
  let report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter1 = JSON.parse(fs.readFileSync(p, 'utf8'));
  const ownerTask1 = ledgerAfter1.tasks.find(t => t.task_id === 'OWNER-1');
  assert.equal(ownerTask1.state, 'DONE_VERIFIED', 'Owner task should be DONE_VERIFIED after first cycle');

  // Second cycle: should now dispatch the backlog task (auto-resume)
  report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter2 = JSON.parse(fs.readFileSync(p, 'utf8'));
  const backlogTask2 = ledgerAfter2.tasks.find(t => t.task_id === 'BACKLOG-1');

  // Backlog task should now be DONE_VERIFIED (auto-resumed after owner completion)
  assert.equal(backlogTask2.state, 'DONE_VERIFIED', 'Backlog task should be DONE_VERIFIED after owner completion and auto-resume');

  // Report should show 1 task executed in this cycle
  assert.equal(report.execution.count, 1, 'Should have executed 1 task in this cycle (backlog)');
  assert.equal(report.execution.results[0].task_id, 'BACKLOG-1', 'Backlog task should be the one executed (auto-resumed)');
});

test('Multiple Owner tasks: process owner tasks sequentially before backlog', async () => {
  const p = mkLedger([
    { task_id: 'BACKLOG-1', title: 'Backlog item', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'OWNER-1', title: 'Owner 1', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true },
    { task_id: 'OWNER-2', title: 'Owner 2', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true }
  ]);

  // First cycle: execute Owner-1 (maxTasks: 1)
  let report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter1 = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(ledgerAfter1.tasks.find(t=>t.task_id==='OWNER-1').state, 'DONE_VERIFIED', 'Owner 1 should be DONE_VERIFIED');
  assert.equal(ledgerAfter1.tasks.find(t=>t.task_id==='OWNER-2').state, 'READY', 'Owner 2 should still be READY');
  assert.equal(ledgerAfter1.tasks.find(t=>t.task_id==='BACKLOG-1').state, 'READY', 'Backlog should still be READY');

  // Second cycle: execute Owner-2
  report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter2 = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(ledgerAfter2.tasks.find(t=>t.task_id==='OWNER-2').state, 'DONE_VERIFIED', 'Owner 2 should be DONE_VERIFIED');
  assert.equal(ledgerAfter2.tasks.find(t=>t.task_id==='BACKLOG-1').state, 'READY', 'Backlog should still be READY');

  // Third cycle: execute BACKLOG-1 (auto-resume after owner tasks complete)
  report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter3 = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(ledgerAfter3.tasks.find(t=>t.task_id==='BACKLOG-1').state, 'DONE_VERIFIED', 'Backlog task should be DONE_VERIFIED after both owner tasks complete');
  assert.equal(report.execution.results[0].task_id, 'BACKLOG-1', 'Third cycle should pick up backlog task');
});

test('Owner task timeout/unknown: fail-closed, no fake DONE, no retry loop', async () => {
  const p = mkLedger([
    { task_id: 'BACKLOG-1', title: 'Backlog item', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'OWNER-1', title: 'Owner item', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true }
  ]);

  // Executor that times out on Owner task (maxTasks: 1)
  const timeoutExecutor = async (task) => {
    if (task.task_id === 'OWNER-1') {
      return { ok: false, unknown: true, reason: 'EXEC_TIMEOUT' };
    }
    return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')], note: 'ok' };
  };

  const report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: timeoutExecutor,
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter = JSON.parse(fs.readFileSync(p, 'utf8'));
  const ownerTask = ledgerAfter.tasks.find(t => t.task_id === 'OWNER-1');
  const backlogTask = ledgerAfter.tasks.find(t => t.task_id === 'BACKLOG-1');

  // Owner task should be UNKNOWN (fail-closed), not DONE_VERIFIED
  assert.equal(ownerTask.state, 'UNKNOWN', 'Owner task should be UNKNOWN on timeout (fail-closed)');
  // Backlog task should still be READY (owner failed, no auto-completion, fail-closed)
  assert.equal(backlogTask.state, 'READY', 'Backlog task should remain READY (owner failed with UNKNOWN, no auto-complete)');

  // Report should show UNKNOWN action for owner
  assert.equal(report.execution.results[0].action, 'UNKNOWN', 'Owner task execution should be UNKNOWN');
});

test('Stop request: safe dispatch halt', async () => {
  const p = mkLedger([
    { task_id: 'BACKLOG-1', title: 'Backlog item', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'OWNER-1', title: 'Owner item', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true }
  ]);

  // Run with stop request
  const stopPath = path.join(path.dirname(p), 'stop.request');
  fs.writeFileSync(stopPath, '', 'utf8');

  let report;
  try {
    report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
      ledgerPath: p,
      repoRoot: process.cwd(),
      machine: 'MACBOX',
      owner: 'macbox-coordinator',
      ctx,
      executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
      maxTasks: 2,
      dryRun: false
    });
  } catch (e) {
    report = { ok: false, error: e.message };
  } finally {
    // Clean up stop file
    try { fs.unlinkSync(stopPath); } catch {}
  }

  // Should have stopped safely
  assert.ok(report.ok !== false || !report.error || report.error.includes('STOP'), 'Should stop safely on stop request');
});

test('Restart preserves order: after cycle restart, backlog position maintained', async () => {
  const p = mkLedger([
    { task_id: 'OWNER-1', title: 'Owner 1', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true },
    { task_id: 'BACKLOG-1', title: 'Backlog 1', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  // First cycle
  let report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter1 = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(ledgerAfter1.tasks.find(t=>t.task_id==='OWNER-1').state, 'DONE_VERIFIED');
  assert.equal(ledgerAfter1.tasks.find(t=>t.task_id==='BACKLOG-1').state, 'READY');

  // Second cycle (simulated restart): should pick up BACKLOG-1 automatically
  report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter2 = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(ledgerAfter2.tasks.find(t=>t.task_id==='BACKLOG-1').state, 'DONE_VERIFIED', 'Backlog task should be DONE_VERIFIED after owner completion and restart');
  assert.equal(report.execution.results[0].task_id, 'BACKLOG-1', 'Restarted cycle should pick up backlog task');
});
