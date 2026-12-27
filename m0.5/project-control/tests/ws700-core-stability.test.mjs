// WS700 (CAI-WORK-700 core stability): verifies the safe WS-A changes —
// the shared completion validator used by all four dispatch paths, the
// shared crash-safe fs helpers, the runner child-env fix, and the
// executor-contract documentation. Pure/source-level; no live plugin,
// no network, no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateTaskResult, validateCompletionResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { writeJsonAtomic, appendLog, readJson, ensureDir, sha256File } from '../fs-util.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('WS700 validateCompletionResult matches the inline two-step check it replaced', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws700-ev-'));
  try {
    const abs = path.join(dir, 'artifact.txt');
    fs.writeFileSync(abs, 'evidence-bytes');
    const good = [{ path: 'artifact.txt', sha256: sha(abs) }];
    // 1) valid completion passes
    const ok = validateCompletionResult({ version: RESULT_SCHEMA_VERSION, evidence: good, outputs: [], taskId: 'T1', evidenceRoot: dir, readFile: (p) => fs.readFileSync(p) });
    assert.equal(ok.ok, true, JSON.stringify(ok.reasons));
    assert.deepEqual(ok.reasons, []);
    // 2) schema failures surface with their original codes
    assert.equal(validateCompletionResult({ version: RESULT_SCHEMA_VERSION, evidence: [], outputs: [], taskId: 'T1', evidenceRoot: dir, readFile: (p) => fs.readFileSync(p) }).reasons.includes('MISSING_EVIDENCE'), true);
    assert.equal(validateCompletionResult({ version: 'other', evidence: good, outputs: [], taskId: 'T1', evidenceRoot: dir, readFile: (p) => fs.readFileSync(p) }).reasons.includes('BAD_VERSION'), true);
    // 3) DF-3 runs only after the shape passed, and rejects bad checksums
    const bad = validateCompletionResult({ version: RESULT_SCHEMA_VERSION, evidence: [{ path: 'artifact.txt', sha256: '0'.repeat(64) }], outputs: [], taskId: 'T1', evidenceRoot: dir, readFile: (p) => fs.readFileSync(p) });
    assert.equal(bad.ok, false);
    assert.equal(bad.reasons.includes('EVIDENCE_SHA256_MISMATCH'), true);
    // 4) parity with the raw two-step sequence
    const shape = validateTaskResult({ version: RESULT_SCHEMA_VERSION, status: 'COMPLETED', evidence: good, outputs: [], task_id: 'T1' });
    assert.equal(shape.ok, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS700 fs-util: atomic write survives round-trip, appendLog stamps ts, no tmp leftovers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws700-fs-'));
  try {
    const p = path.join(dir, 'nested', 'state.json');
    writeJsonAtomic(p, { a: 1 });
    assert.deepEqual(readJson(p), { a: 1 });
    const log = path.join(dir, 'nested', 'run.jsonl');
    appendLog(log, { event: 'X' });
    const line = JSON.parse(fs.readFileSync(log, 'utf8').trim());
    assert.equal(line.event, 'X');
    assert.ok(line.ts, 'appendLog must stamp ts');
    // crash-safety contract: rename leaves no .tmp.* behind
    assert.equal(fs.readdirSync(path.dirname(p)).some((n) => n.includes('.tmp.')), false);
    assert.equal(sha256File(p).length, 64);
    ensureDir(path.join(dir, 'deep', 'deeper'));
    assert.ok(fs.existsSync(path.join(dir, 'deep', 'deeper')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS700 all four dispatch paths call the shared validator (no inline duplicate left)', () => {
  const files = ['coordinator.mjs', 'cai-supervisor.mjs', 'controlled-executor.mjs', 'worker-autonomy.mjs'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(PC, f), 'utf8');
    assert.match(src, /validateCompletionResult\(/, `${f} must call the shared validator`);
    assert.doesNotMatch(src, /const evd = shape\.ok \? validateLocalEvidenceArtifacts\(/, `${f} must not keep the inline DF-3 copy`);
  }
  // supervisor and runner share one crash-safe implementation now
  for (const f of ['cai-supervisor.mjs', 'cai-runner.mjs']) {
    const src = fs.readFileSync(path.join(PC, f), 'utf8');
    assert.match(src, /from '\.\/fs-util\.mjs'/, `${f} must import fs-util`);
    assert.doesNotMatch(src, /function writeJsonAtomic/, `${f} must not keep an inline atomic writer`);
  }
});

test('WS700 runner child env keeps PATH/HOME/USER/locale, copies nothing else', () => {
  const src = fs.readFileSync(path.join(PC, 'cai-runner.mjs'), 'utf8');
  assert.match(src, /const childEnv = \{ PATH: process\.env\.PATH \|\| '\/usr\/bin:\/bin' \}/);
  assert.match(src, /\['HOME', 'USER', 'LANG', 'LC_ALL'\]/);
  assert.doesNotMatch(src, /env: \{ PATH: process\.env\.PATH \|\| '\/usr\/bin:\/bin' \}, encoding/, 'bare-PATH-only spawn must be gone');
  assert.doesNotMatch(src, /\{\s*\.\.\.process\.env\s*\}/, 'never inherit the full host env');
});

test('WS700 executor contracts documented on both composition entry points', () => {
  const sup = fs.readFileSync(path.join(PC, 'cai-supervisor.mjs'), 'utf8');
  const cor = fs.readFileSync(path.join(PC, 'coordinator.mjs'), 'utf8');
  assert.match(sup, /EXECUTOR CONTRACT[\s\S]*executor\(item, \{ root, stateDir, progress, plan \}\)/, 'runBacklogLoop must document its executor signature');
  assert.match(cor, /EXECUTOR CONTRACT[\s\S]*executor\(task, lease, \{ signal, owner, machine, claim, requestId \}\)/, 'runCoordinatorCycle must document its executor signature');
});

test('WS700 live plugin/config/ledger untouched by the WS-A refactor', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
});
