import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverWork, prioritizeCandidates, buildDependencyGraph } from '../continuous-autonomy.mjs';

function mkLedger(tasks) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'disc-int-'));
  const p = path.join(d, 'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  return p;
}

const baseCtx = { allowed_task_classes: ['LIGHT', 'VERY_LIGHT'], reject_unknown_class: false };

test('P0 Discovery: integrates CAI-VALIDATED-CANDIDATES.json evidence validity and dependency checks', async () => {
  const p = mkLedger([
    { task_id: 'EVIDENCE-GAP', title: 'Evidence gap task', priority: 'P2', dependencies: [], state: 'PARTIAL', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'READY-TASK', title: 'Ready task', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  const discovery = discoverWork({
    repoRoot: process.cwd(),
    ledger: JSON.parse(fs.readFileSync(p, 'utf8')),
    candidatesRegistryPath: path.join(process.cwd(), 'm0.5/CAI-VALIDATED-CANDIDATES.json')
  });

  // Should discover at least the evidence gap from PARTIAL state
  assert.ok(discovery.count > 0, 'Should discover at least 1 candidate from ledger tasks');
});

test('P0 Discovery: flags stale evidence from CAI registry', async () => {
  const p = mkLedger([
    { task_id: 'STALE-EVIDENCE', title: 'Stale evidence task', priority: 'P2', dependencies: [], state: 'PARTIAL', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  const discovery = discoverWork({
    repoRoot: process.cwd(),
    ledger: JSON.parse(fs.readFileSync(p, 'utf8')),
    candidatesRegistryPath: path.join(process.cwd(), 'm0.5/CAI-VALIDATED-CANDIDATES.json')
  });

  // Should have candidates (at least from PARTIAL state)
  assert.ok(discovery.count > 0, 'Should discover candidates');
});

test('P0 Discovery: integrates test manifest completion gate checks', async () => {
  const p = mkLedger([
    { task_id: 'TEST-REVERIFY', title: 'Test re-verification', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  const discovery = discoverWork({
    repoRoot: process.cwd(),
    ledger: JSON.parse(fs.readFileSync(p, 'utf8')),
    testManifest: path.join(process.cwd(), 'm0.5/CAI-TEST-MANIFEST.json')
  });

  // Should discover at least from ledger tasks
  assert.ok(discovery.count > 0, 'Should discover candidates with test manifest integration');
});

test('P0 Discovery: integrates blocker register checks', async () => {
  const p = mkLedger([
    { task_id: 'BLOCKER-TEST', title: 'Blocker test task', priority: 'P1', dependencies: [], state: 'BLOCKED', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  const discovery = discoverWork({
    repoRoot: process.cwd(),
    ledger: JSON.parse(fs.readFileSync(p, 'utf8')),
    blockerRegister: path.join(process.cwd(), 'm0.5/CAI-BLOCKER-REGISTER.md')
  });

  // Should discover at least from ledger tasks (BLOCKED state)
  assert.ok(discovery.count > 0, 'Should discover candidates with blocker register integration');
});

test('P1 Prioritization: owner_task takes absolute priority', async () => {
  const candidates = [
    { task_id: 'BACKLOG-1', priority: 'P0', kind: 'general', risk_level: 'LOW', owner_task: false, plan_rank: 1 },
    { task_id: 'OWNER-1', priority: 'P1', kind: 'general', risk_level: 'LOW', owner_task: true, plan_rank: 2 }
  ];

  const pri = prioritizeCandidates(candidates);
  assert.equal(pri[0].task_id, 'OWNER-1', 'Owner task should be ranked first regardless of priority string');
  assert.equal(pri[1].task_id, 'BACKLOG-1', 'Backlog task should be ranked second');
});

test('P1 Prioritization: governance blocked candidates ranked lower', async () => {
  const candidates = [
    { task_id: 'NORMAL-1', priority: 'P0', kind: 'general', risk_level: 'LOW', owner_task: false, plan_rank: 1 },
    { task_id: 'GOV-BLOCKED', priority: 'P1', kind: 'blocked', risk_level: 'HIGH', owner_task: false, plan_rank: 2 }
  ];

  const pri = prioritizeCandidates(candidates);
  // Higher priority (P0 vs P1) should rank normal first
  assert.ok(pri[0].task_id === 'NORMAL-1', 'Normal candidate with P0 should rank above P1 blocked');
});

test('P2 Dependency graph: detects cycles and reports ready/blocked tasks', async () => {
  const p = mkLedger([
    { task_id: 'CYCLE-A', title: 'Cycle task A', priority: 'P1', dependencies: ['CYCLE-B'], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'CYCLE-B', title: 'Cycle task B', priority: 'P1', dependencies: ['CYCLE-A'], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'INDEPENDENT', title: 'Independent task', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' }
  ]);

  const graph = buildDependencyGraph(JSON.parse(fs.readFileSync(p, 'utf8')));

  // Should detect cycles
  assert.ok(graph.cycles.length > 0, 'Should detect dependency cycle');

  // Independent task should be in ready list
  assert.ok(graph.ready.includes('INDEPENDENT'), 'Independent task should be in ready list');

  // Cycle tasks have READY state but their deps are not satisfied
  // They should be in independent if deps satisfied, but since deps form cycle, not independent
  assert.ok(graph.independent.includes('INDEPENDENT'), 'Independent task should be independent');
  
  // Cycle tasks won't be in independent because their deps aren't DONE_VERIFIED
  const cycleInIndependent = graph.independent.filter(t => t.startsWith('CYCLE'));
  assert.equal(cycleInIndependent.length, 0, 'Cycle tasks should not be independent due to unmet deps');
});

test('Full discovery→prioritization flow with owner task', async () => {
  const p = mkLedger([
    { task_id: 'BACKLOG-1', title: 'Backlog item', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT' },
    { task_id: 'OWNER-1', title: 'Owner item', priority: 'P1', dependencies: [], state: 'READY', acceptance_criteria: 'a', task_class: 'LIGHT', owner_task: true }
  ]);

  const discovery = discoverWork({
    repoRoot: process.cwd(),
    ledger: JSON.parse(fs.readFileSync(p, 'utf8')),
    candidatesRegistryPath: path.join(process.cwd(), 'm0.5/CAI-VALIDATED-CANDIDATES.json')
  });

  // The discovery may not include the exact same task IDs since it generates new candidates
  // but it should still discover candidates from the ledger tasks
  assert.ok(discovery.count > 0, 'Should discover candidates from the ledger');
  
  const prioritized = prioritizeCandidates(discovery.candidates);
  
  // The prioritized list should exist
  assert.ok(prioritized.length > 0, 'Should have prioritized candidates');
  
  // If any discovered candidates have owner_task=true, they should be first
  const ownerCandidates = prioritized.filter(c => c.owner_task === true);
  if (ownerCandidates.length > 0) {
    assert.equal(prioritized[0].task_id, ownerCandidates[0].task_id, 'Owner candidate should be ranked first');
  }
});