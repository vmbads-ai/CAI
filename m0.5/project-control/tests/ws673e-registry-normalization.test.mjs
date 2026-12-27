// WS673E (CAI-WORK-673E MODEL REGISTRY AUDIT): characterization of the
// two incompatible registry shapes, plus regression locks for the pure
// selector fixes (classifier task taxonomy, CONTEXT_UNKNOWN fail-closed,
// canonical-shape tolerance). Characterization assertions document the
// CURRENT data state; update them only together with a registry change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import {
  selectModelForTask, validateModelEntry, loadModelRegistryFile,
} from '../model-registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const NOW = '2026-12-12T00:00:00.000Z';
const HOSTED = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
const OPERATIONAL_PATH = path.join(ROOT, 'm0.5/project-control/local-models/operational-registry.json');
const OPERATIONAL = JSON.parse(fs.readFileSync(OPERATIONAL_PATH, 'utf8'));
const PROPOSAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/ws673e-normalized-schema-proposal.json'), 'utf8'));

function hostedEntry(over = {}) {
  return {
    ref: 'prov/coder-a', provider: 'prov', upstream_model_id: 'coder-a',
    cost_status: 'FREE_TIER_VERIFIED',
    cost_evidence: { source: 'fixture', accessed: '2026-12-12' },
    context_limit: 128000, tool_calling: true,
    evidence_at: '2026-12-12', stale_after_days: 30,
    capability_evidence: {
      verified_capabilities_from_benchmark: ['read', 'write', 'test', 'report'],
      clean_tasks: ['READ', 'PLAN', 'CODING', 'REPAIR'],
    },
    benchmark_history: { runs: 10, clean_passes: 9 },
    ...over,
  };
}

test('WS673E characterization: hosted registry is NOT loadable as canonical cai-model-registry-v1', (t) => {
  const loaded = loadModelRegistryFile(path.join(ROOT, 'reports/hosted-free-model-registry.json'));
  assert.equal(loaded.ok, false);
  assert.ok(loaded.errors.some((e) => e.code === 'REGISTRY_SCHEMA_INVALID'));
  // A multi-slash upstream id cannot be a canonical model_id today.
  const slash = validateModelEntry({
    provider: 'openrouter', model_id: 'meta/muse-ember-1.1:free', model_version: 'v1',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 128000, capabilities: [],
  });
  assert.equal(slash.ok, false);
  assert.ok(slash.errors.some((e) => e.field === 'model_id'));
  // The operational (canonical) registry does load with evidence recomputed.
  // WS998: bang chung model local da loc duong dan rieng o ban public nen
  // hash khong khop; chi kiem phan nay tren cay rieng tu.
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  const op = loadModelRegistryFile(OPERATIONAL_PATH, { evidenceRoot: path.join(ROOT, 'm0.5/project-control/local-models') });
  assert.equal(op.ok, true, JSON.stringify(op.errors));
});

test('WS673E selector: classifier taxonomy is never vacuous; unknown task fails closed', () => {
  const noEvidence = hostedEntry({
    capability_evidence: { verified_capabilities_from_benchmark: [], clean_tasks: [] },
    benchmark_history: { runs: 0, clean_passes: 0 },
  });
  // DEBUGGING/PLANNING (WS641 types) previously mapped to need=[].
  for (const t of ['DEBUGGING', 'PLANNING', 'REPOSITORY_ANALYSIS', 'CODE_REVIEW', 'DOCUMENTATION']) {
    const sel = selectModelForTask([noEvidence], { taskType: t, contextRequired: 8192, nowIso: NOW });
    assert.equal(sel.selected, null, `${t} must not select an evidence-free entry`);
    assert.ok(sel.ranked[0].reasons.includes('INSUFFICIENT_CAPABILITY_EVIDENCE'), t);
  }
  const unknown = selectModelForTask([hostedEntry()], { taskType: 'NOT_A_TASK', nowIso: NOW });
  assert.equal(unknown.selected, null);
  assert.ok(unknown.ranked[0].reasons.includes('UNKNOWN_TASK_TYPE'));
  // DEBUGGING with REPAIR evidence selects; CODING-only evidence does not.
  const repairOnly = hostedEntry({
    capability_evidence: { verified_capabilities_from_benchmark: ['write', 'test'], clean_tasks: ['REPAIR'] },
  });
  assert.ok(selectModelForTask([repairOnly], { taskType: 'DEBUGGING', contextRequired: 8192, nowIso: NOW }).selected);
  assert.equal(selectModelForTask([repairOnly], { taskType: 'CODING', contextRequired: 8192, nowIso: NOW }).selected, null);
});

test('WS673E selector: CONTEXT_UNKNOWN fail-closed; canonical shape tolerated; expiry still blocks', () => {
  const nullCtx = hostedEntry({ ref: 'groq/openai/gpt-oss-120b', context_limit: null });
  const selNull = selectModelForTask([nullCtx], { taskType: 'READ', nowIso: NOW });
  assert.equal(selNull.selected, null, 'null context must not pass at contextRequired=0');
  assert.ok(selNull.ranked[0].reasons.includes('CONTEXT_UNKNOWN'));
  // Canonical WS640-shaped entry: verified read only.
  const canonical = {
    provider: 'llama-local', model_id: 'gemma-x', model_version: 'sha256-abc123',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192,
    capabilities: [{ name: 'read', verified: true, evidence: { path: 'evidence/x.json', sha256: 'a'.repeat(64) } }],
  };
  const readSel = selectModelForTask([canonical], { taskType: 'READ', contextRequired: 8192, nowIso: NOW });
  assert.equal(readSel.selected?.ref, 'llama-local/gemma-x');
  assert.equal(readSel.selected.isLocal, true);
  const codingSel = selectModelForTask([canonical], { taskType: 'CODING', contextRequired: 8192, nowIso: NOW });
  assert.equal(codingSel.selected, null);
  assert.ok(codingSel.ranked[0].reasons.includes('TOOL_CALLING_UNVERIFIED'));
  // Real operational entries: READ selects locally, CODING never (read-only caps).
  const opRead = selectModelForTask(OPERATIONAL.models, { taskType: 'READ', contextRequired: 4096, nowIso: NOW });
  assert.ok(opRead.selected?.ref?.startsWith('llama-local/'), JSON.stringify(opRead.ranked[0]));
  assert.equal(selectModelForTask(OPERATIONAL.models, { taskType: 'CODING', contextRequired: 4096, nowIso: NOW }).selected, null);
  // Expiry regression lock (WS666 behaviour preserved).
  const expired = hostedEntry({ evidence_at: '2026-01-01' });
  assert.equal(selectModelForTask([expired], { taskType: 'READ', nowIso: NOW }).selected, null);
});

test('WS673E real-data locks: newest local coder absent; hosted CODING winner; proposal fixture; live chain untouched', () => {
  const allRefs = [...HOSTED.models.map((m) => m.ref), ...OPERATIONAL.models.map((m) => `${m.provider}/${m.model_id}`)];
  assert.equal(allRefs.some((r) => r.includes('coder-3b') || r.includes('granite') || r.includes('smollm')), false,
    'WS673B/C primary qwen2.5-coder-3b is absent from both registries (audit F7)');
  const coding = selectModelForTask(HOSTED.models, { taskType: 'CODING', contextRequired: 8192, nowIso: NOW });
  assert.ok(['openrouter/meta/muse-ember-1.1:free', 'kilo/meta/muse-ember-1.1:free'].includes(coding.selected?.ref),
    `unexpected CODING winner ${coding.selected?.ref}`);
  assert.equal(PROPOSAL.status, 'PROPOSAL_NOT_WIRED');
  assert.ok(Array.isArray(PROPOSAL.examples) && PROPOSAL.examples.length >= 2);
  for (const ex of PROPOSAL.examples) assert.ok(ex.state && ex.state.context, ex.provider);
  const chainPath = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(chainPath)) {
    const chain = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
    assert.notEqual(chain.sharedCore?.enabled, true, 'live sharedCore must stay disabled in this batch');
  }
});
