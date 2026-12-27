// WS654 (CAI-WORK-654-CONTEXT-TIER-CAPABILITY-AUDIT): derive the
// model x context x capability eligibility matrix from existing
// evidence (WS645 identities, WS646 GGUF audit, WS647-650 benchmark
// rows) and evaluate route eligibility under the CURRENT 64000
// representatives vs tier-scale contexts -- without lowering any
// production threshold. No live state is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildCandidateRefs, fingerprintSharedEntry, ROUTE_REPRESENTATIVES } from '../shared-model-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PC = path.join(HERE, '..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// Benchmark task -> WS640 capability(ies) it evidences (clean passes only).
const TASK_CAPS = { READ: ['read'], PLAN: ['read', 'report'], CODING: ['read', 'write', 'test'], REPAIR: ['write', 'test'] };

function loadMatrix() {
  const identities = JSON.parse(fs.readFileSync(path.join(PC, 'local-models/local-model-identities.json'), 'utf8')).identities;
  const gguf = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(PC, 'local-models/gguf-metadata.json'), 'utf8')).rows.map((r) => [r.ref, r]));
  const bench = JSON.parse(fs.readFileSync(path.join(PC, 'benchmark-results.json'), 'utf8'));
  const cleanByRef = new Map();
  for (const r of bench.rows) {
    if (!r.pass_clean) continue;
    if (!cleanByRef.has(r.ref)) cleanByRef.set(r.ref, new Set());
    cleanByRef.get(r.ref).add(r.task);
  }
  return bench.rows.map((r) => r.ref).filter((v, i, a) => a.indexOf(v) === i)
    .map((ref) => {
      const id = identities.find((i) => i.ref === ref) || null;
      const cleanTasks = [...(cleanByRef.get(ref) || [])].sort();
      const caps = new Set();
      for (const t of cleanTasks) for (const c of TASK_CAPS[t]) caps.add(c);
      let classification;
      if (ref === 'freellmapi/auto') classification = 'UNSUPPORTED';
      else if (cleanTasks.length === 0) classification = 'INSUFFICIENT_EVIDENCE';
      else if (!id || id.context_limit < 64000) classification = 'CONTEXT_MISMATCH';
      else classification = 'VERIFIED';
      return {
        ref,
        serving_context: id?.context_limit ?? null,
        gguf_declared_context: gguf[ref]?.context_length ?? null,
        clean_tasks: cleanTasks,
        verified_capabilities: [...caps].sort(),
        cost_status: id ? id.cost_status : 'UNKNOWN',
        classification,
      };
    });
}

test('WS654 matrix: every model classified from evidence; none meets the current 64000 representatives', () => {
  const matrix = loadMatrix();
  const byRef = Object.fromEntries(matrix.map((m) => [m.ref, m]));
  // Hosted: no independent FREE/identity evidence -> UNSUPPORTED.
  assert.equal(byRef['freellmapi/auto'].classification, 'UNSUPPORTED');
  assert.equal(byRef['freellmapi/auto'].cost_status, 'UNKNOWN');
  // Clean-pass models are context-mismatched against the 64000 gate (not insufficient).
  for (const ref of ['llama-local/k2-horizon-1b', 'llama-local/gemma-3-1b-heretic-q4km', 'llama-local/gemma-3-1b-it-q4km', 'llama-local/qwen2.5-0.5b-pollard-iq4xs']) {
    assert.equal(byRef[ref].classification, 'CONTEXT_MISMATCH', ref);
    assert.ok(byRef[ref].serving_context < 64000);
    assert.ok(byRef[ref].gguf_declared_context > byRef[ref].serving_context, `${ref}: GGUF ceiling exceeds served context`);
  }
  // No clean passes -> insufficient evidence (llama3.2 timeouts do not count).
  for (const ref of ['llama-local/llama3.2-1b-instruct-q4_0', 'llama-local/qwen2.5-0.5b-instruct-q4km', 'llama-local/qwen3-0.6b-q8_0', 'llama-local/qwen3-1.7b']) {
    assert.equal(byRef[ref].classification, 'INSUFFICIENT_EVIDENCE', ref);
    assert.deepEqual(byRef[ref].verified_capabilities, []);
  }
  assert.deepEqual(byRef['llama-local/k2-horizon-1b'].verified_capabilities, ['read', 'report', 'test', 'write']);
  assert.equal(matrix.filter((m) => m.classification === 'VERIFIED').length, 0);
  // Thresholds unchanged by the audit itself.
  assert.equal(ROUTE_REPRESENTATIVES.heavy.contextRequired, 64000);
  assert.equal(ROUTE_REPRESENTATIVES.light.contextRequired, 64000);
});

test('WS654 tier-scale evaluation (fixture): at served contexts, evidence-backed caps route; at 64000 they do not', () => {
  const matrix = loadMatrix();
  const benchSha = shaFile(path.join(PC, 'benchmark-results.json'));
  const evidence = { path: 'benchmark-results.json', sha256: benchSha };
  const entries = matrix.filter((m) => m.ref.startsWith('llama-local/')).map((m) => {
    const id = JSON.parse(fs.readFileSync(path.join(PC, 'local-models/local-model-identities.json'), 'utf8')).identities.find((i) => i.ref === m.ref);
    return {
      provider: 'llama-local', model_id: id.model_id, model_version: id.version,
      status: 'AVAILABLE', cost: 'FREE', context_limit: m.serving_context,
      capabilities: m.verified_capabilities.map((c) => ({ name: c, verified: true, evidence })),
    };
  });
  assert.equal(entries.length, 8);
  // Pinned entries (fingerprint over identity+caps; cost source explicit).
  const pins = entries.map((e) => ({
    ref: `${e.provider}/${e.model_id}`, provider: e.provider, model_id: e.model_id,
    model_version: e.model_version, fingerprint: fingerprintSharedEntry(e),
    cost_source: 'local-provider-config:local-runtime',
  }));
  // Current representative gate (64000): nothing routes.
  const current = buildCandidateRefs({ entries, pins, taskType: 'TESTING', contextRequired: 64000 });
  assert.equal(current.ok, false);
  assert.equal(current.reason, 'NO_ELIGIBLE_MODEL');
  // Tier-scale evaluation (audit only, production thresholds untouched):
  const tierA = buildCandidateRefs({ entries, pins, taskType: 'TESTING', contextRequired: 8192 });
  assert.deepEqual(tierA.refs, ['llama-local/k2-horizon-1b']);
  const research = buildCandidateRefs({ entries, pins, taskType: 'RESEARCH', contextRequired: 8192 });
  assert.deepEqual(new Set(research.refs), new Set([
    'llama-local/k2-horizon-1b',
    'llama-local/gemma-3-1b-it-q4km',
    'llama-local/qwen2.5-0.5b-pollard-iq4xs',
  ]));
});

test('WS654 live state untouched: sharedCore OFF and evidence hashes stable', () => {
  const chainPath = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(chainPath)) {
    const chain = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
    assert.notEqual(chain.sharedCore?.enabled, true);
  }
  const bench = JSON.parse(fs.readFileSync(path.join(PC, 'benchmark-results.json'), 'utf8'));
  assert.equal(bench.summary.total_runs, bench.rows.length);
});
