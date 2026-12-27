// WS665 (CAI-WORK-665-AUTONOMOUS-DISCOVERY): capability registry v2
// integrity (schema version, benchmark history, freshness, cohere
// trial condition) and the pure multi-criteria model selection.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectModelForTask } from '../model-registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
const INV = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-provider-inventory.json'), 'utf8'));
const CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');

test('WS665 registry v2: versioned, history-tracked, freshness-dated, locals last', () => {
  assert.equal(REG.schema_version, 2);
  assert.equal(REG.models.length, 26);
  for (const m of REG.models) {
    assert.ok(m.cost_evidence?.source && m.cost_evidence?.accessed, m.ref);
    assert.ok(m.evidence_at && m.next_benchmark_due > m.evidence_at, `${m.ref} freshness`);
    assert.ok(m.benchmark_history && Number.isInteger(m.benchmark_history.runs), `${m.ref} history`);
    assert.ok(m.capability_evidence, `${m.ref} capability_evidence`);
  }
  const k2 = REG.models.find((m) => m.ref === 'llama-local/k2-horizon-1b');
  assert.ok(k2.benchmark_history.runs >= 10);
  assert.deepEqual(k2.capability_evidence.verified_capabilities_from_benchmark, ['read', 'report', 'test', 'write']);
  const cohere = REG.models.find((m) => m.ref === 'cohere/command-r-08-2024');
  assert.ok(cohere);
  assert.equal(cohere.cost_status, 'FREE_TIER_VERIFIED');
  assert.match(cohere.cost_evidence.condition, /trial/i);
  const ovh = INV.providers.find((p) => p.provider === 'ovh');
  assert.match(ovh.note, /404|UNKNOWN/);
  assert.ok(INV.summary.providers_with_verified_free >= 7);
});

test('WS665 selection: evidence+context+cost gates, hosted before local, privacy-sensitive excludes trial/data-use models', () => {
  const coding = selectModelForTask(REG.models, { taskType: 'CODING', contextRequired: 8192 });
  assert.ok(coding.selected, JSON.stringify(coding.ranked.slice(0, 3)));
  assert.equal(coding.selected.eligible, true);
  const research = selectModelForTask(REG.models, { taskType: 'RESEARCH', contextRequired: 8192 });
  assert.ok(research.selected);
  assert.equal(research.selected.isLocal, false, 'hosted must rank before local when both eligible');
  const tiny = selectModelForTask(REG.models, { taskType: 'TESTING', contextRequired: 10_000_000 });
  assert.equal(tiny.selected, null, 'no model fits a 10M context demand');
  const sensitive = selectModelForTask(REG.models, { taskType: 'PLAN', contextRequired: 8192, privacySensitive: true });
  if (sensitive.selected) {
    const sel = REG.models.find((m) => m.ref === sensitive.selected.ref);
    assert.doesNotMatch(JSON.stringify(sel.cost_evidence), /trial|improve our products/i);
  }
  if (fs.existsSync(CHAIN)) {
    const chain = JSON.parse(fs.readFileSync(CHAIN, 'utf8'));
    assert.notEqual(chain.sharedCore?.enabled, true);
  }
});
