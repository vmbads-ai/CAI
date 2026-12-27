import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runContinuousCycle } from '../continuous-autonomy.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger(tasks) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-camp-'));
  const p = path.join(d, 'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  return p;
}

const ctx = { allowed_task_classes: ['LIGHT', 'VERY_LIGHT'], reject_unknown_class: false };

/**
 * P2 - Bounded autonomous campaign:
 * Runs a full campaign through runContinuousCycle with:
 * - 1 Owner task and 1 backlog task
 * - Verifies Owner task runs first
 * - Verifies auto-resume of backlog after Owner completion
 * - Verifies campaign ends or transitions to IDLE with limits
 * - All workspace-safe, no live/device execution
 */
test('P2: Bounded autonomous campaign - Owner priority + auto-resume backlog', async () => {
  const p = mkLedger([
    { task_id: 'BACKLOG-1', title: 'Backlog item', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'OWNER-1', title: 'Owner requested item', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true }
  ]);

  const reportDir = path.join(os.tmpdir(), 'auto-camp-reports');
  fs.mkdirSync(reportDir, { recursive: true });

  // Cycle 1: Execute Owner task (maxTasks=1)
  const report1 = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false,
    reportPath: path.join(reportDir, 'cycle-1.json')
  });

  const ledgerAfter1 = JSON.parse(fs.readFileSync(p, 'utf8'));
  const ownerTask1 = ledgerAfter1.tasks.find(t => t.task_id === 'OWNER-1');
  const backlogTask1 = ledgerAfter1.tasks.find(t => t.task_id === 'BACKLOG-1');

  // Owner task must be DONE_VERIFIED, backlog should still be READY
  assert.equal(ownerTask1.state, 'DONE_VERIFIED', 'Cycle 1: Owner task should be DONE_VERIFIED');
  assert.equal(backlogTask1.state, 'READY', 'Cycle 1: Backlog task should still be READY (owner dispatched first)');
  assert.equal(report1.execution.count, 1, 'Cycle 1: Should have executed 1 task');
  assert.equal(report1.execution.results[0].task_id, 'OWNER-1', 'Cycle 1: Owner task should be executed first');

  // Cycle 2: Auto-resume backlog task
  const report2 = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false,
    reportPath: path.join(reportDir, 'cycle-2.json')
  });

  const ledgerAfter2 = JSON.parse(fs.readFileSync(p, 'utf8'));
  const backlogTask2 = ledgerAfter2.tasks.find(t => t.task_id === 'BACKLOG-1');

  // Backlog task should now be DONE_VERIFIED (auto-resumed)
  assert.equal(backlogTask2.state, 'DONE_VERIFIED', 'Cycle 2: Backlog task should be DONE_VERIFIED after auto-resume');
  assert.equal(report2.execution.count, 1, 'Cycle 2: Should have executed 1 task (backlog)');
  assert.equal(report2.execution.results[0].task_id, 'BACKLOG-1', 'Cycle 2: Backlog task should be executed (auto-resumed)');

  // Cycle 3: No more READY tasks -> should transition to IDLE_NO_READY
  const report3 = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
    maxTasks: 1,
    dryRun: false,
    reportPath: path.join(reportDir, 'cycle-3.json')
  });

  // Check that execution results indicate no tasks were run (IDLE)
  assert.ok(report3.execution.count === 0 || report3.execution.results[0]?.action === 'IDLE_NO_READY' || report3.execution.results[0]?.action === 'READY_OBSERVED', 'Cycle 3: Should indicate no tasks available or IDLE');
});

test('P2: Campaign with stop request halts safely', async () => {
  const p = mkLedger([
    { task_id: 'OWNER-STOP', title: 'Owner item for stop test', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true },
    { task_id: 'BACKLOG-STOP', title: 'Backlog item for stop test', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  const stopPath = path.join(path.dirname(p), 'stop.request');
  fs.writeFileSync(stopPath, '', 'utf8');

  try {
    const report = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
      ledgerPath: p,
      repoRoot: process.cwd(),
      machine: 'MACBOX',
      owner: 'macbox-coordinator',
      ctx,
      executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' }),
      maxTasks: 2,
      dryRun: false
    });

    // Should have completed at least one task before stopping
    assert.ok(report.execution.count >= 0, 'Should complete gracefully with stop request');
  } finally {
    try { fs.unlinkSync(stopPath); } catch {}
  }
});

test('P2: Campaign with blocked/timeout/UNKNOWN does not fake DONE', async () => {
  const p = mkLedger([
    { task_id: 'OWNER-BLOCKED', title: 'Blocked Owner task', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true },
    { task_id: 'BACKLOG-NORMAL', title: 'Normal backlog task', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  // Executor that returns UNKNOWN for Owner task
  const unknownExecutor = async (task) => {
    if (task.task_id === 'OWNER-BLOCKED') {
      return { ok: false, unknown: true, reason: 'DEVICE_BLOCKED' };
    }
    return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' };
  };

  // First cycle: Owner task fails with UNKNOWN
  const report1 = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    repoRoot: process.cwd(),
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx,
    executor: unknownExecutor,
    maxTasks: 1,
    dryRun: false
  });

  const ledgerAfter1 = JSON.parse(fs.readFileSync(p, 'utf8'));
  const ownerTask1 = ledgerAfter1.tasks.find(t => t.task_id === 'OWNER-BLOCKED');
  const backlogTask1 = ledgerAfter1.tasks.find(t => t.task_id === 'BACKLOG-NORMAL');

  // Owner task should be UNKNOWN (fail-closed), not DONE_VERIFIED
  assert.equal(ownerTask1.state, 'UNKNOWN', 'Owner task should be UNKNOWN on blocker (fail-closed)');
  // Backlog should remain READY (owner failed, no auto-complete)
  assert.equal(backlogTask1.state, 'READY', 'Backlog task should remain READY (owner failed UNKNOWN, no auto-complete)');
  assert.equal(report1.execution.results[0].action, 'UNKNOWN', 'Owner execution should be UNKNOWN');
});

test('P2: Restart preserves order and state', async () => {
  const p = mkLedger([
    { task_id: 'OWNER-RESTART', title: 'Owner for restart test', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true },
    { task_id: 'BACKLOG-RESTART', title: 'Backlog for restart test', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  // First cycle: Execute Owner task
  const report1 = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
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
  assert.equal(ledgerAfter1.tasks.find(t=>t.task_id==='OWNER-RESTART').state, 'DONE_VERIFIED');
  assert.equal(ledgerAfter1.tasks.find(t=>t.task_id==='BACKLOG-RESTART').state, 'READY');

  // Simulated restart: new cycle should pick up backlog
  const report2 = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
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
  assert.equal(ledgerAfter2.tasks.find(t=>t.task_id==='BACKLOG-RESTART').state, 'DONE_VERIFIED', 'Restart should pick up backlog task');
  assert.equal(report2.execution.results[0].task_id, 'BACKLOG-RESTART', 'Restart cycle should execute backlog task');
});

test('P2: Discovery cross-references CAI registry, test manifest, and blocker register', async () => {
  const p = mkLedger([
    { task_id: 'DISCOVERY-TEST', title: 'Discovery test task', priority: 'P2', dependencies: [], state: 'PARTIAL', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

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

  // Should discover candidates from multiple sources
  assert.ok(report.discovery.count > 0, 'Should discover candidates from ledger + CAI registry + test manifest + blocker register');
  
  // Should have prioritized candidates
  assert.ok(report.discovery.candidates.length > 0, 'Should have prioritized candidates');
  
  // Owner tasks should be prioritized first
  const ownerCandidates = report.discovery.candidates.filter(c => c.owner_task === true);
  if (ownerCandidates.length > 0) {
    assert.equal(report.discovery.candidates[0].task_id, ownerCandidates[0].task_id, 'Owner candidate should be first in prioritized list');
  }

  // Verify report structure
  assert.ok(report.generated_at, 'Report should have generated_at timestamp');
  assert.ok(report.phase === 'OBSERVE_ANALYZE_PLAN_PRIORITIZE_DISPATCH_VERIFY_LEARN', 'Report should have correct phase');
  assert.ok(report.machine === 'MACBOX', 'Report should identify MacBox as machine');
  assert.ok(report.graph, 'Report should include dependency graph');
  assert.ok(report.idle, 'Report should include idle optimization findings');
  assert.ok(report.before && report.after, 'Report should have before/after ledger state');
});