// WS655 (CAI-WORK-655-CONTEXT-TIER-DECISION): fixture validation of the
// proposed context tiers against (a) WS641's per-task estimator on
// representative workload sizes, (b) the evidence matrix from WS654,
// and (c) the current 64000 representatives remaining unchanged.
// Research-only: no threshold in production code is altered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateContextRequired } from '../task-intelligence-router.mjs';
import { ROUTE_REPRESENTATIVES, buildCandidateRefs, fingerprintSharedEntry } from '../shared-model-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PC = path.join(HERE, '..');

// Proposed tiers (decision material for Owner; NOT applied anywhere).
const TIERS = [
  { id: 'A', minServing: 8192, tasks: ['READ', 'PLAN', 'RESEARCH', 'TESTING'] },
  { id: 'B', minServing: 16384, tasks: ['CODING', 'REPAIR'] },
  { id: 'C', minServing: 32768, tasks: ['CODING', 'REPAIR', 'RESEARCH'] },
  { id: 'L', minServing: 64000, tasks: ['RESEARCH', 'CODING', 'REPAIR', 'PLAN'] },
];

test('WS655 workload sizing: estimator outputs sit in tiers A/B for fixture-scale tasks, far below 64000', () => {
  // READ one small file (calc.mjs scale): floor-dominated estimate.
  assert.equal(estimateContextRequired({ textChars: 44, fileCount: 1 }), 4096 + 11 + 2048);
  // PLAN with a few files of context.
  const plan = estimateContextRequired({ textChars: 4000, fileCount: 3 });
  assert.equal(plan, 4096 + 1000 + 6144);
  assert.ok(plan <= 16384);
  // CODING at the coding-loop diff ceiling (64 KiB diff per WS623 constants).
  const codingMax = estimateContextRequired({ textChars: 65536, fileCount: 20 });
  assert.equal(codingMax, 4096 + 16384 + 40960);
  // RESEARCH over many files crosses into Tier C/L territory only at large scale.
  const research = estimateContextRequired({ textChars: 120000, fileCount: 20 });
  assert.ok(research > 64000, 'whole-repo research legitimately needs the large tier');
  // Representative fixture tasks (WS647 calc repo) stay in Tier A/B:
  // the estimator's per-file allowance puts even this tiny task just
  // over the 8192 Tier-A line (8245), i.e. Tier B by the estimator.
  const fixtureTask = estimateContextRequired({ textChars: 209, fileCount: 2 });
  assert.equal(fixtureTask, 8245);
  assert.ok(fixtureTask > 8192 && fixtureTask <= 16384);
});

test('WS655 tier eligibility on evidence-derived entries: Tier A admits k2-class evidence, 64000 admits none', () => {
  const identities = JSON.parse(fs.readFileSync(path.join(PC, 'local-models/local-model-identities.json'), 'utf8')).identities;
  const bench = JSON.parse(fs.readFileSync(path.join(PC, 'benchmark-results.json'), 'utf8'));
  const TASK_CAPS = { READ: ['read'], PLAN: ['read', 'report'], CODING: ['read', 'write', 'test'], REPAIR: ['write', 'test'] };
  const capsByRef = new Map();
  for (const r of bench.rows) {
    if (!r.pass_clean) continue;
    if (!capsByRef.has(r.ref)) capsByRef.set(r.ref, new Set());
    for (const c of TASK_CAPS[r.task]) capsByRef.get(r.ref).add(c);
  }
  const evSha = 'a'.repeat(64);
  const entries = identities.map((i) => ({
    provider: i.provider, model_id: i.model_id, model_version: i.version,
    status: 'AVAILABLE', cost: 'FREE', context_limit: i.context_limit,
    capabilities: [...(capsByRef.get(i.ref) || [])].map((c) => ({ name: c, verified: true, evidence: { path: 'benchmark-results.json', sha256: evSha } })),
  }));
  const pins = entries.map((e) => ({
    ref: `${e.provider}/${e.model_id}`, provider: e.provider, model_id: e.model_id,
    model_version: e.model_version, fingerprint: fingerprintSharedEntry(e), cost_source: 'local-provider-config:local-runtime',
  }));
  // Current production representatives unchanged.
  assert.equal(ROUTE_REPRESENTATIVES.heavy.contextRequired, 64000);
  assert.equal(buildCandidateRefs({ entries, pins, taskType: 'TESTING', contextRequired: 64000 }).ok, false);
  // Proposed Tier A (8192): exactly the evidence-backed set routes.
  const testing = buildCandidateRefs({ entries, pins, taskType: 'TESTING', contextRequired: 8192 });
  assert.deepEqual(testing.refs, ['llama-local/k2-horizon-1b']);
  const research = buildCandidateRefs({ entries, pins, taskType: 'RESEARCH', contextRequired: 8192 });
  assert.deepEqual(new Set(research.refs), new Set(['llama-local/k2-horizon-1b', 'llama-local/gemma-3-1b-it-q4km', 'llama-local/qwen2.5-0.5b-pollard-iq4xs']));
  const coding = buildCandidateRefs({ entries, pins, taskType: 'CODING', contextRequired: 8192 });
  assert.deepEqual(coding.refs, ['llama-local/k2-horizon-1b'], 'only k2 has write+test clean evidence');
  // Tier definitions used in the report are the ones asserted here.
  assert.deepEqual(TIERS.map((t) => t.minServing), [8192, 16384, 32768, 64000]);
});
