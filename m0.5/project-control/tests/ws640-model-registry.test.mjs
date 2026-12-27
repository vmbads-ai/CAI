// WS640 (CAI-WORK-640-MODEL-REGISTRY): one offline Model Registry with
// evidence-based capability profiles. Fixture-only: no provider is ever
// contacted (asserted structurally), PAID/UNKNOWN cost models are blocked
// by the offline policy, and unverified capabilities never satisfy tasks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createModelRegistry, validateModelEntry, loadModelRegistryFile,
  getModel, listModels, checkModelUsable, capabilityProfileOf, modelEntryFingerprint,
} from '../model-registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MODULE = path.join(ROOT, 'm0.5/project-control/model-registry.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws640-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  const evRead = path.join(dir, 'evidence/read-report.txt');
  const evTest = path.join(dir, 'evidence/test-report.txt');
  fs.writeFileSync(evRead, 'read capability evidence fixture\n');
  fs.writeFileSync(evTest, 'test capability evidence fixture\n');
  const ev = (p) => ({ path: path.relative(dir, p), sha256: shaFile(p) });
  const freeCoder = {
    provider: 'fixture', model_id: 'free-coder', model_version: '1.2.0',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [
      { name: 'read', verified: true, evidence: ev(evRead) },
      { name: 'test', verified: true, evidence: ev(evTest) },
      { name: 'write', verified: false, evidence: null },
    ],
  };
  const paidCoder = {
    provider: 'fixture', model_id: 'paid-coder', model_version: '2.0.0',
    status: 'AVAILABLE', cost: 'PAID', context_limit: 200000,
    capabilities: [{ name: 'read', verified: true, evidence: ev(evRead) }],
  };
  const unknownCoder = {
    provider: 'fixture', model_id: 'mystery-coder', model_version: '0.9.1',
    status: 'UNKNOWN', cost: 'UNKNOWN', context_limit: 32000,
    capabilities: [{ name: 'report', verified: false, evidence: null }],
  };
  const coderV2 = { ...freeCoder, model_version: '1.3.0' };
  const registryPath = path.join(dir, 'registry.json');
  fs.writeFileSync(registryPath, JSON.stringify({ schema: 'cai-model-registry-v1', models: [freeCoder, coderV2, paidCoder, unknownCoder] }, null, 2));
  return { dir, evRead, evTest, freeCoder, paidCoder, unknownCoder, registryPath };
}

test('WS640 registry loads fixture, versions coexist, fingerprints pin identity', (t) => {
  const fx = makeFixture(t);
  const loaded = loadModelRegistryFile(fx.registryPath, { evidenceRoot: fx.dir });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  assert.equal(loaded.registry.models.length, 4);
  const v1 = getModel(loaded.registry, { provider: 'fixture', modelId: 'free-coder', modelVersion: '1.2.0' });
  const v2 = getModel(loaded.registry, { provider: 'fixture', modelId: 'free-coder', modelVersion: '1.3.0' });
  assert.equal(v1.ok, true);
  assert.equal(v2.ok, true);
  assert.notEqual(v1.model.fingerprint, v2.model.fingerprint);
  // Fingerprint is stable across re-validation of the same entry.
  const revalidated = validateModelEntry(fx.freeCoder);
  assert.equal(revalidated.ok, true);
  assert.equal(modelEntryFingerprint(revalidated.entry), v1.model.fingerprint);
  // Exact version identity: no version requested + 2 versions = ambiguous.
  assert.equal(getModel(loaded.registry, { provider: 'fixture', modelId: 'free-coder' }).reason, 'MODEL_VERSION_AMBIGUOUS');
  const mismatch = getModel(loaded.registry, { provider: 'fixture', modelId: 'free-coder', modelVersion: '9.9.9' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'MODEL_VERSION_MISMATCH');
  assert.deepEqual(listModels(loaded.registry, { cost: 'FREE' }).map((m) => m.key).sort(),
    ['fixture/free-coder@1.2.0', 'fixture/free-coder@1.3.0']);
});

test('WS640 invalid or incomplete entries are rejected fail-closed (no silent defaults)', (t) => {
  const fx = makeFixture(t);
  const cases = [
    [{ ...fx.freeCoder, model_version: undefined }, 'model_version'],
    [{ ...fx.freeCoder, context_limit: 0 }, 'context_limit'],
    [{ ...fx.freeCoder, context_limit: 1.5 }, 'context_limit'],
    [{ ...fx.freeCoder, cost: 'SOMETIMES' }, 'cost'],
    [{ ...fx.freeCoder, status: 'MAYBE' }, 'status'],
    [{ ...fx.freeCoder, provider: 'Bad Provider!' }, 'provider'],
    [{ ...fx.freeCoder, surprise_field: true }, 'surprise_field'],
    [{ ...fx.freeCoder, capabilities: [{ name: 'teleport', verified: false, evidence: null }] }, 'UNKNOWN_CAPABILITY'],
    [{ ...fx.freeCoder, capabilities: [{ name: 'read', verified: true, evidence: null }] }, 'EVIDENCE_REQUIRED'],
    [{ ...fx.freeCoder, capabilities: [{ name: 'read', verified: false, evidence: { path: 'evidence/x.txt', sha256: 'a'.repeat(64) } }] }, 'EVIDENCE_WITHOUT_VERIFIED'],
    [{ ...fx.freeCoder, capabilities: [{ name: 'read', verified: true, evidence: { path: '../escape.txt', sha256: 'a'.repeat(64) } }] }, 'evidence.path'],
  ];
  for (const [entry, needle] of cases) {
    const v = validateModelEntry(entry);
    assert.equal(v.ok, false, `entry should be rejected (${needle})`);
    assert.ok(JSON.stringify(v.errors).includes(needle), `errors should mention ${needle}: ${JSON.stringify(v.errors)}`);
  }
  // Duplicate identity (same provider+model+version) is rejected.
  const dup = createModelRegistry([fx.freeCoder, fx.freeCoder]);
  assert.equal(dup.ok, false);
  assert.ok(dup.errors.some((e) => e.code === 'DUPLICATE_MODEL'));
});

test('WS640 evidence hashes are recomputed on disk when an evidence root is supplied', (t) => {
  const fx = makeFixture(t);
  // Tamper with the evidence file after the registry declares its hash.
  fs.writeFileSync(fx.evRead, 'tampered evidence\n');
  const loaded = loadModelRegistryFile(fx.registryPath, { evidenceRoot: fx.dir });
  assert.equal(loaded.ok, false);
  assert.ok(loaded.errors.some((e) => e.code === 'EVIDENCE_HASH_MISMATCH'), JSON.stringify(loaded.errors));
  // Without an evidence root the same file loads from declared hashes only
  // (callers then get declared-evidence profiles, still no network).
  const declared = loadModelRegistryFile(fx.registryPath);
  assert.equal(declared.ok, true);
});

test('WS640 usability: verified capabilities only, FREE only, version-exact, never authorization', (t) => {
  const fx = makeFixture(t);
  const loaded = loadModelRegistryFile(fx.registryPath, { evidenceRoot: fx.dir });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  const reg = loaded.registry;

  const ok = checkModelUsable(reg, {
    provider: 'fixture', modelId: 'free-coder', modelVersion: '1.2.0',
    task: { required_capabilities: ['read', 'test'], task_class: 'LIGHT' },
  });
  assert.equal(ok.ok, true, JSON.stringify(ok.reasons));
  assert.equal(ok.authorization.granted, false);
  assert.equal(ok.authorization.decision, 'NOT_GRANTED');
  assert.deepEqual(ok.profile.verified_capabilities, ['read', 'test']);
  assert.deepEqual(ok.profile.unverified_capabilities, ['write']);

  // Unverified capability (write) must not satisfy a task.
  const unverified = checkModelUsable(reg, {
    provider: 'fixture', modelId: 'free-coder', modelVersion: '1.2.0',
    task: { required_capabilities: ['write'] },
  });
  assert.equal(unverified.ok, false);
  assert.ok(unverified.reasons.some((r) => r.includes('MISSING_CAPABILITY:write')));

  // PAID is blocked offline; UNKNOWN cost/status is never assumed usable.
  const paid = checkModelUsable(reg, { provider: 'fixture', modelId: 'paid-coder', task: { required_capabilities: ['read'] } });
  assert.equal(paid.ok, false);
  assert.ok(paid.reasons.includes('MODEL_COST_PAID_OFFLINE_BLOCKED'));
  const unknown = checkModelUsable(reg, { provider: 'fixture', modelId: 'mystery-coder', task: {} });
  assert.equal(unknown.ok, false);
  assert.ok(unknown.reasons.includes('MODEL_COST_UNKNOWN_BLOCKED'));
  assert.ok(unknown.reasons.some((r) => r.startsWith('MODEL_NOT_AVAILABLE')));

  // Version mismatch fails before any capability reasoning.
  const wrongVersion = checkModelUsable(reg, { provider: 'fixture', modelId: 'free-coder', modelVersion: '0.0.1', task: {} });
  assert.equal(wrongVersion.ok, false);
  assert.deepEqual(wrongVersion.reasons, ['MODEL_VERSION_MISMATCH']);
});

test('WS640 module makes no provider/network calls and CLI list/usable stay offline', (t) => {
  const src = fs.readFileSync(MODULE, 'utf8');
  assert.doesNotMatch(src, /fetch\s*\(|https?:\/\/|child_process|spawnSync|\bexec\s*\(/);
  const fx = makeFixture(t);
  const env = { ...process.env };
  delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
  const list = spawnSync(process.execPath, [MODULE, '--file', fx.registryPath, '--list', '--evidence-root', fx.dir], { cwd: fx.dir, encoding: 'utf8', timeout: 60000, env });
  assert.equal(list.status, 0, list.stderr || list.stdout);
  assert.equal(JSON.parse(list.stdout).length, 4);
  const usable = spawnSync(process.execPath, [MODULE, '--file', fx.registryPath, '--usable', 'fixture/free-coder@1.2.0', '--capability', 'read,test', '--evidence-root', fx.dir], { cwd: fx.dir, encoding: 'utf8', timeout: 60000, env });
  assert.equal(usable.status, 0, usable.stderr || usable.stdout);
  assert.equal(JSON.parse(usable.stdout).ok, true);
  const blocked = spawnSync(process.execPath, [MODULE, '--file', fx.registryPath, '--usable', 'fixture/paid-coder', '--capability', 'read', '--evidence-root', fx.dir], { cwd: fx.dir, encoding: 'utf8', timeout: 60000, env });
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /MODEL_COST_PAID_OFFLINE_BLOCKED/);
  const usage = spawnSync(process.execPath, [MODULE], { cwd: fx.dir, encoding: 'utf8', timeout: 60000, env });
  assert.equal(usage.status, 2);
});
