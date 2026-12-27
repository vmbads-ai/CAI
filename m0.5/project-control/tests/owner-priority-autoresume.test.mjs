import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMacboxAutonomousCycle } from '../coordinator.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function mkLedger(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'owner-pri-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return p;
}
const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT'],reject_unknown_class:false};

test('Owner task prioritization: Owner task runs before backlog task even if backlog task has higher priority string', async () => {
  const p = mkLedger([
    {task_id:'BACKLOG-1', title:'Backlog item', priority:'P0', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT'},
    {task_id:'OWNER-1', title:'Owner requested item', priority:'P2', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT', owner_task:true}
  ]);

  const executed = [];
  const r = await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    workerId: 'macbox-w1',
    ctx,
    maxTasks: 2,
    executor: async (task) => {
      executed.push(task.task_id);
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' };
    }
  });

  assert.equal(r.ok, true);
  // Owner task must execute first
  assert.equal(executed[0], 'OWNER-1');
  assert.equal(executed[1], 'BACKLOG-1');
});

test('Multiple Owner tasks sequence correctly, then auto-resume backlog', async () => {
  const p = mkLedger([
    {task_id:'B-1', title:'Backlog 1', priority:'P1', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT'},
    {task_id:'O-1', title:'Owner 1', priority:'P3', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT', owner_task:true},
    {task_id:'O-2', title:'Owner 2', priority:'P3', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT', owner_task:true},
  ]);

  const executed = [];
  const r = await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    workerId: 'macbox-w1',
    ctx,
    maxTasks: 3,
    executor: async (task) => {
      executed.push(task.task_id);
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' };
    }
  });

  assert.equal(r.ok, true);
  assert.deepEqual(executed, ['O-1', 'O-2', 'B-1']);
});

test('Blocked Owner task does not fake completion; fails closed or releases, does not complete', async () => {
  const p = mkLedger([
    {task_id:'O-BLOCKED', title:'Blocked Owner Task', priority:'P0', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT', owner_task:true},
    {task_id:'B-RESUME', title:'Backlog resume candidate', priority:'P1', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT'}
  ]);

  const executed = [];
  const r = await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    workerId: 'macbox-w1',
    ctx,
    maxTasks: 2,
    executor: async (task) => {
      executed.push(task.task_id);
      if (task.task_id === 'O-BLOCKED') {
        return { ok: false, unknown: true, reason: 'DEVICE_BLOCKED' };
      }
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' };
    }
  });

  assert.equal(r.ok, true);
  // O-BLOCKED fails with UNKNOWN
  assert.equal(r.results[0].action, 'UNKNOWN');
  // Backlog task should NOT be auto-resumed because owner task failed with unknown (fail-closed, no auto-retry loop)
  assert.equal(executed.length, 1);
  assert.equal(executed[0], 'O-BLOCKED');
});

test('Restart between tasks preserves order/state and does not lose queue position', async () => {
  const p = mkLedger([
    {task_id:'O-1', title:'Owner 1', priority:'P0', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT', owner_task:true},
    {task_id:'B-1', title:'Backlog 1', priority:'P1', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT'}
  ]);

  // Run 1 task (Owner-1)
  const r1 = await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    workerId: 'macbox-w1',
    ctx,
    maxTasks: 1,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' })
  });
  assert.equal(r1.results[0].task_id, 'O-1');
  assert.equal(r1.results[0].action, 'DONE');

  // Verify ledger state: O-1 is DONE, B-1 is still READY
  const ledgerMid = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(ledgerMid.tasks.find(t=>t.task_id==='O-1').state, 'DONE_VERIFIED');
  assert.equal(ledgerMid.tasks.find(t=>t.task_id==='B-1').state, 'READY');

  // Run next cycle (simulated restart/resume) - should pick up B-1 automatically
  const r2 = await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    workerId: 'macbox-w1',
    ctx,
    maxTasks: 1,
    executor: async (task) => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' })
  });
  assert.equal(r2.results[0].task_id, 'B-1');
  assert.equal(r2.results[0].action, 'DONE');
});

test('Backlog empty transitions safely to IDLE_NO_READY, no fake tasks created', async () => {
  const p = mkLedger([
    {task_id:'B-DONE', title:'Done task', priority:'P1', dependencies:[], state:'DONE_VERIFIED', acceptance_criteria:'a', task_class:'LIGHT'}
  ]);

  const r = await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    workerId: 'macbox-w1',
    ctx,
    maxTasks: 2,
    executor: async () => ({ ok: true, version:'cai-result-v1', evidence: [__ws44Evidence('ok')] })
  });

  assert.equal(r.ok, true);
  assert.equal(r.results[0].action, 'IDLE_NO_READY');
  const ledgerAfter = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(ledgerAfter.tasks.length, 1);
});

test('Dependency blocked task is skipped by autonomy policy', async () => {
  const p = mkLedger([
    {task_id:'DEP-PARENT', title:'Parent task', priority:'P1', dependencies:[], state:'READY', acceptance_criteria:'a', task_class:'LIGHT'},
    {task_id:'DEP-CHILD', title:'Child task', priority:'P0', dependencies:['DEP-PARENT'], state:'READY', acceptance_criteria:'a', task_class:'LIGHT'}
  ]);

  const executed = [];
  const r = await runMacboxAutonomousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath: p,
    workerId: 'macbox-w1',
    ctx,
    maxTasks: 1,
    executor: async (task) => {
      executed.push(task.task_id);
      return { ok: true, version:'cai-result-v1', evidence: [__ws44Evidence(`ev:${task.task_id}`)], note: 'ok' };
    }
  });

  assert.equal(r.ok, true);
  // Only DEP-PARENT should be run because DEP-CHILD is blocked by dependency DEP-PARENT not being DONE_VERIFIED
  assert.equal(executed.length, 1);
  assert.equal(executed[0], 'DEP-PARENT');
});

