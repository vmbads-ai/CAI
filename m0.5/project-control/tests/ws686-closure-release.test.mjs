// WS686 (CAI-WORK-686 completion & closure): machine-checked Phase A
// commit list. Computes the import closure of the MVP tier manifest from
// the actual sources and asserts every closure file that differs from
// HEAD (modified or untracked) is on the Phase A commit list — so a clean
// clone + this list is sufficient to run the tier. Also locks the two
// WS681 audit fixes and governance invariants. Read-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PROD_STORE_DIR = path.join(os.homedir(), '.local/share/cai/experience');

// The Phase A commit list from WS685 (+ WS686 closure additions below).
const COMMIT_LIST = new Set([
  // WS682 candidate (applied) + WS679 modules
  'm0.5/project-control/cai-supervisor.mjs',
  'm0.5/project-control/autonomous-coding.mjs',
  'm0.5/project-control/cai-runner.mjs',
  'm0.5/project-control/local-coding-loop.mjs',
  'm0.5/project-control/local-resource-policy.mjs',
  'm0.5/project-control/local-resource-provider.mjs',
  'm0.5/project-control/local-context-dryrun.mjs',
  'm0.5/project-control/local-experience-store-admin.mjs',
  'm0.5/project-control/adaptive-experience.mjs',
  'm0.5/project-control/self-planner.mjs',
  // dependency companions (WS640-643)
  'm0.5/project-control/model-registry.mjs',
  'm0.5/project-control/model-snapshot-pipeline.mjs',
  'm0.5/project-control/shared-model-core.mjs',
  'm0.5/project-control/task-intelligence-router.mjs',
  // WS686 closure additions: tier-manifest modules missing from HEAD
  'm0.5/project-control/coordinator.mjs',
  'm0.5/project-control/fs-util.mjs',
  // CAI-WORK-701 batch execution foundation.
  'm0.5/project-control/batch-workorder.mjs',
  'm0.5/project-control/batch-ledger.mjs',
  'm0.5/project-control/batch-engine.mjs',
  'm0.5/project-control/batch-run.mjs',
  'm0.5/project-control/batch-continuity.mjs',
  'm0.5/project-control/evaluation-engine.mjs',
  'm0.5/project-control/adaptive-problem-solving.mjs',
  'm0.5/project-control/model-intelligence.mjs',
  'm0.5/project-control/automatic-loop.mjs',
  'm0.5/project-control/project-mode.mjs',
  'm0.5/project-control/autonomous-operations.mjs',
  'm0.5/project-control/performance-observability.mjs',
  'm0.5/project-control/model-allocation.mjs',
  'm0.5/project-control/allocation-evaluation.mjs',
  'm0.5/project-control/allocation-reliability.mjs',
  'm0.5/project-control/sandbox-allocation-adapter.mjs',
  'm0.5/project-control/provider-ref-contract.mjs',
  // WS710 (B-709-4): dynamic-import closure additions to the MVP tier.
  'm0.5/project-control/worker-autonomy.mjs',
  'm0.5/project-control/dispatch-authorizer.mjs',
  'm0.5/approval-broker/src/broker.js',
  'm0.5/redbox-adapter/worker-capability-report.mjs',
  // CAI-WORK-700 (WS-A): shared completion validator refactor.
  'm0.5/project-control/controlled-executor.mjs',
  'm0.5/project-control/result-schema.mjs',
  'm0.5/project-control/freellm-optimization.mjs',
  'm0.5/project-control/gguf-metadata.mjs',
  'm0.5/project-control/local-cognitive-core.mjs',
  'm0.5/project-control/local-model-identity.mjs',
  'm0.5/project-control/model-inventory.mjs',
  'm0.5/project-control/local-coding-promotion.mjs',
  'AGENTS.md',
  'README.md',
  'docs/LOCAL-MVP-HANDOFF.md',
  'reports/ws673c-raw-results.json',
  'reports/ws673d-context-results.json',
  // manifest / registration
  'm0.5/project-control/local-handoff-check.mjs',
  'package.json',
  'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs',
  'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs',
  'm0.5/project-control/tests/ws602-commit-readiness.test.mjs',
  'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs',
  // tests Phase A + helper
  'm0.5/project-control/tests/ws679-context-policy.test.mjs',
  'm0.5/project-control/tests/ws680-phaseA-rollout.test.mjs',
  'm0.5/project-control/tests/ws681-integrated-readiness.test.mjs',
  'm0.5/project-control/tests/ws682-measured-resource-provider.test.mjs',
  'm0.5/project-control/tests/helpers/ws44-evidence.mjs',
  // evidence / reports / patches
  'reports/CAI-WORK-679-CONTEXT-POLICY-HARDENING.md',
  'reports/CAI-WORK-679-OWNER-DECISION.md',
  'reports/CAI-WORK-680-PHASE-A-ROLLOUT.md',
  'reports/CAI-WORK-681-INTEGRATED-READINESS.md',
  'reports/CAI-WORK-682-MEASURED-RESOURCE-PROVIDER.md',
  'reports/CAI-WORK-683-FINAL-CANDIDATE-PREFLIGHT.md',
  'reports/CAI-WORK-684-APPLY-AND-VERIFY.md',
  'reports/ws679-phaseA-dryrun.json',
  'm0.5/project-control/patches/ws680-phasea-record-rollout.patch',
  'm0.5/project-control/patches/ws681-integrated-phaseA.patch',
  'm0.5/project-control/patches/ws682-final-phaseA.patch',
]);

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
}

test('WS686 closure: every tier-closure file differing from HEAD is on the Phase A commit list', () => {
  const headFiles = new Set(git(['ls-tree', '-r', '--name-only', 'HEAD']).stdout.split('\n').filter(Boolean));
  const status = git(['status', '--porcelain']).stdout;
  const untracked = new Set();
  const modified = new Set();
  for (const line of status.split('\n')) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2);
    const p = line.slice(3).trim().replace(/^"|"$/g, '');
    if (code === '??') untracked.add(p);
    else if (code.includes('M')) modified.add(p);
  }
  const importsOf = (rel) => {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) return [];
    const txt = fs.readFileSync(abs, 'utf8');
    return [...txt.matchAll(/from\s+'(\.[^']+)'/g)].map(m => path.relative(ROOT, path.resolve(path.dirname(abs), m[1])));
  };
  const seen = new Set();
  const stack = [...HANDOFF_TIERS.mvp];
  while (stack.length) {
    const rel = stack.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `closure file must exist on disk: ${rel}`);
    for (const t of importsOf(rel)) if (!seen.has(t)) stack.push(t);
  }
  const missing = [...seen].filter(x => (untracked.has(x) || modified.has(x)) && !COMMIT_LIST.has(x));
  assert.deepEqual(missing, [], `closure files differing from HEAD but not on the commit list: ${missing.join(', ')}`);
  // And every commit-list module exists.
  for (const rel of COMMIT_LIST) {
    if (rel.startsWith('reports/')) continue; // WS959: report da loai khoi cay, con trong lich su Git
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `commit-list file missing on disk: ${rel}`);
  }
});

test('WS686 coordinator closure: USER_CANCEL handling present (WS657 provenance, required by the loop)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/coordinator.mjs'), 'utf8');
  assert.match(src, /USER_CANCEL/);
  assert.match(src, /RELEASED/);
  assert.ok(COMMIT_LIST.has('m0.5/project-control/coordinator.mjs'));
});

test('WS686 tier manifest includes the provider and Phase A modules', () => {
  const tier = HANDOFF_TIERS.mvp;
  assert.ok(tier.includes('m0.5/project-control/local-resource-provider.mjs'));
  assert.ok(tier.includes('m0.5/project-control/local-resource-policy.mjs'));
  assert.ok(tier.includes('m0.5/project-control/local-coding-loop.mjs'));
  assert.ok(tier.includes('m0.5/project-control/coordinator.mjs'));
});

test('WS686 governance: no production store, live plugin unchanged', () => {
  assert.equal(fs.existsSync(PROD_STORE_DIR), false, 'production experience store must not exist');
  const live = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
  if (fs.existsSync(live)) {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(live)).digest('hex');
    assert.equal(sha, 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  }
});
