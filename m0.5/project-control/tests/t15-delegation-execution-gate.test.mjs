import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask, defaultAuthorizeDispatch } from '../controlled-executor.mjs';
import { runAutonomousWorkerCycle } from '../worker-autonomy.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';

function tmpDir(){ return fs.mkdtempSync(path.join(os.tmpdir(),'cai-s6-')); }
function writeJson(p,obj){ fs.mkdirSync(path.dirname(p),{recursive:true}); fs.writeFileSync(p, JSON.stringify(obj,null,2)); }

function makeTaskBoard(dir){
  const ledgerPath = path.join(dir,'ledger.json');
  const now = new Date().toISOString();
  const task = {
    task_id:'T1', description:'t', work_package:'WP', priority:'P1',
    estimated_duration_min:5, estimated_duration_max:10, actual_duration:null,
    dependencies:[], assigned_to:'AUTO', owner:null,
    required_capabilities:[], required_tools:[], required_model_capabilities:[],
    resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},
    task_class:'LIGHT', lease_id:null, lease_expires_at:null, heartbeat_at:null,
    attempt_count:0, checkpoint:null, acceptance_criteria:'a', outputs:[], evidence:[],
    tests:[], created_at:now, updated_at:now, completed_at:null,
    state:'READY', legacy_state:'READY', history:[],
    capability_tags:['fs_read','fs_write'], machine:'MACBOX'
  };
  const ledger = { schema:'cai-task-board-v2', version:'2.0.0', updatedAt:now, tasks:[task] };
  writeJson(ledgerPath, ledger);
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  return { board, ledgerPath };
}

function makeBacklogPlan(dir){
  const planPath = path.join(dir,'plan.json');
  writeJson(planPath,{ version:1, plan_id:'p1', goal:'g', items:[{id:'B1', kind:'action', action:'noop', status:'PENDING'}] });
  return planPath;
}

async function deny(authorizerLabel, authorizeDispatch){
  const dir = tmpDir();
  const { board, ledgerPath } = makeTaskBoard(dir);
  let execCount = 0;
  const executor = async ()=>{ execCount++; return { ok:true, outputs:[], evidence:['x'] }; };

  // controlled-executor
  const r1 = await dispatchControlledTask({ ledgerPath, taskId:'T1', workerId:'w1', machine:'MACBOX', ctx:{}, executor, authorizeDispatch, auditPath:path.join(dir,'audit.jsonl') });
  assert.notEqual(r1.decision, 'ALLOW');
  assert.equal(execCount, 0);

  // worker-autonomy (fresh board/task)
  const dir2 = tmpDir();
  const { board: board2 } = makeTaskBoard(dir2);
  let execCount2 = 0;
  const r2 = await runAutonomousWorkerCycle({ board: board2, workerId:'w1', machine:'MACBOX', capabilityReport:{fs_read:true,fs_write:true,net:false,exec:false}, ctx:{}, leaseMs:60000, maxTasks:1, executor: async ()=>{ execCount2++; return {ok:true,version:'cai-result-v1', evidence:['x'], outputs:[]}; }, authorizeDispatch });
  assert.equal(execCount2, 0);
  const res2 = Array.isArray(r2) ? r2 : (r2?.results || []);
  assert.ok(res2.length >= 1);
  assert.notEqual(res2[0]?.action, 'DONE');

  // coordinator
  const dir3 = tmpDir();
  const { ledgerPath: lp3 } = makeTaskBoard(dir3);
  let execCount3 = 0;
  const r3 = await runCoordinatorCycle({ ledgerPath: lp3, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, executor: async ()=>{ execCount3++; return {ok:true,version:'cai-result-v1', evidence:['x'], outputs:[]}; }, maxTasks:1, dryRun:false, execTimeoutMs:1000, authorizeDispatch });
  assert.equal(execCount3, 0);
  const res3 = Array.isArray(r3?.results) ? r3.results : [];
  assert.ok(res3.some(x => ['DENY','BLOCKED','UNKNOWN','SKIP'].includes(x.action) || x.decision === 'DENY' || x.reason));

  // supervisor backlog
  const dir4 = tmpDir();
  const planPath = makeBacklogPlan(dir4);
  let execCount4 = 0;
  const r4 = await runBacklogLoop({ allowLegacyExecutor: true,
    root: dir4,
    stateDir: path.join(dir4,'state'),
    planPath,
    maxCycles: 1,
    maxItemsPerCycle: 1,
    intervalMs: 0,
    executor: async ()=>{ execCount4++; return {ok:true}; },
    authorizeDispatch,
  });
  assert.equal(execCount4, 0);
  // supervisor may end cleanly after denied item; critical invariant is zero executor side effects
  assert.notEqual(r4?.status, 'EXECUTED');
}

const cases = [
  ['default DENY', defaultAuthorizeDispatch],
  ['missing delegation context (broker-style DENY)', async () => ({ decision:'DENY', reason:'OWNER_APPROVAL_REQUIRED' })],
  ['PENDING_AUTH (non-ALLOW)', async () => ({ decision:'PENDING_AUTH', reason:'OWNER_APPROVAL_REQUIRED' })],
  ['DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED', async () => ({ decision:'DENY', reason:'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED', status:'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED' })],
  ['revoked grant', async () => ({ decision:'DENY', reason:'GRANT_REVOKED' })],
  ['expired grant', async () => ({ decision:'DENY', reason:'GRANT_EXPIRED' })],
  ['kill-switch active/unreadable', async () => ({ decision:'DENY', reason:'KILL_SWITCH_ACTIVE' })],
  ['invalid bridge-origin delegation', async () => ({ decision:'DENY', reason:'UNTRUSTED_BRIDGE_SOURCE' })],
  ['scope mismatch', async () => ({ decision:'DENY', reason:'PERMISSION_RESOURCE_MISMATCH' })],
];

for (const [name, fn] of cases) {
  test(`zero side effects: ${name}`, async () => {
    await deny(name, fn);
  });
}
