import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverWork, prioritizeCandidates, buildDependencyGraph, idleOptimization, runContinuousCycle, detectDependencyCycles } from '../continuous-autonomy.mjs';
import { TaskBoard } from '../task-board.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

function tmp(pfx='ca-cont-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function mkLedger(tasks){
  const d=tmp(); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2));
  const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p,d};
}
function baseTask(over={}){
  return {task_id:'T1',title:'t1',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT',resource_requirements:{ram_mb:64,disk_mb:16},...over};
}

test('WP02/WP04: READY=0 still discovers candidate work', () => {
  const ledger={tasks:[baseTask({state:'DONE'})]};
  const d=tmp();
  fs.mkdirSync(path.join(d,'m0.5/cpea-v2/privileged-gateway'),{recursive:true});
  fs.writeFileSync(path.join(d,'m0.5/cpea-v2/privileged-gateway/gateway.test.mjs'),'//test');
  const disc = discoverWork({repoRoot:d, ledger, monitorSnapshot:{generated_at:new Date(Date.now()-7*3600*1000).toISOString()}});
  assert.ok(disc.count >= 1);
  assert.ok(disc.candidates.every(c=>c.task_id && c.title && c.source && c.acceptance_criteria));
});

test('WP03: dependency cycle detected', () => {
  const ledger={tasks:[baseTask({task_id:'A',dependencies:['B']}), baseTask({task_id:'B',dependencies:['A']})]};
  const cycles = detectDependencyCycles(ledger);
  assert.ok(cycles.length >= 1);
});

test('WP03: dependency graph identifies parallelizable independent tasks', () => {
  const ledger={tasks:[
    baseTask({task_id:'A',dependencies:[]}),
    baseTask({task_id:'B',dependencies:[]}),
    baseTask({task_id:'C',dependencies:['A']}),
  ]};
  const g=buildDependencyGraph(ledger);
  assert.ok(g.independent.includes('A'));
  assert.ok(g.independent.includes('B'));
  assert.ok(g.parallelizable.includes('A'));
  assert.ok(g.parallelizable.includes('B'));
});

test('WP05: prioritization orders correctness/security before maintainability', () => {
  const ranked=prioritizeCandidates([
    {task_id:'D1',title:'doc',priority:'P2',kind:'documentation',risk_level:'LOW'},
    {task_id:'S1',title:'sec',priority:'P1',kind:'security',risk_level:'HIGH'},
    {task_id:'C1',title:'fix',priority:'P0',kind:'correctness',risk_level:'HIGH'},
  ]);
  assert.equal(ranked[0].task_id,'C1');
  assert.equal(ranked[1].task_id,'S1');
});

test('WP01: continuous cycle observes and produces report without mutating canonical ledger file path outside temp', async () => {
  const {p,d}=mkLedger([baseTask({task_id:'T1',state:'READY'})]);
  const reportPath=path.join(d,'report.json');
  const r = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p, repoRoot:d, machine:'MACBOX', owner:'coord', ctx:{}, maxTasks:1, dryRun:false, reportPath,
    executor: async (task)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(`e:${task.task_id}`)],outputs:[],note:'ok'}) });
  assert.equal(r.execution.count,1);
  assert.equal(r.execution.results[0].action,'DONE');
  assert.ok(fs.existsSync(reportPath));
  // second cycle: READY=0, discovery still works
  const r2 = await runContinuousCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p, repoRoot:d, machine:'MACBOX', owner:'coord', ctx:{}, maxTasks:1, dryRun:true, reportPath:path.join(d,'r2.json')});
  assert.equal(r2.before.ready,0);
  assert.ok(Array.isArray(r2.discovery.candidates));
});

test('WP04/WP08: idle optimizer does not create fake work - only evidence-based candidates/findings', () => {
  const ledger={tasks:[baseTask({state:'DONE',task_id:'D1'})]};
  const d=tmp();
  const opt=idleOptimization({repoRoot:d, ledger, monitorSnapshot:null});
  assert.ok(Array.isArray(opt.findings));
  assert.ok(Array.isArray(opt.actions));
  // no duplicate/no cycle in clean ledger
  assert.ok(!opt.findings.some(f=>f.type==='DEPENDENCY_CYCLE'));
});

test('WP08: duplicate task candidates not created', () => {
  const ledger={tasks:[baseTask({task_id:'DISC-abc',title:'Gateway security regression sweep',state:'READY'})]};
  const d=tmp();
  fs.mkdirSync(path.join(d,'m0.5/cpea-v2/privileged-gateway'),{recursive:true});
  fs.writeFileSync(path.join(d,'m0.5/cpea-v2/privileged-gateway/gateway.test.mjs'),'//test');
  const disc=discoverWork({repoRoot:d, ledger, monitorSnapshot:null});
  const titles=disc.candidates.map(c=>c.title.toLowerCase());
  assert.equal(titles.filter(t=>t==='gateway security regression sweep').length,0);
});

test('WP08: unknown/not-ready worker state is not dispatched by autonomy policy (guarded by canWorkerClaimTask)', async () => {
  // reuse worker-autonomy behavior via direct check
  const { canWorkerClaimTask } = await import('../worker-autonomy.mjs');
  const r = canWorkerClaimTask({ capabilityReport: { worker_id:'w1', status:'UNKNOWN', heartbeat_ts:new Date().toISOString(), capabilities:['LIGHT'] }, task: baseTask({task_class:'LIGHT'}) });
  assert.equal(r.ok,false);
});
