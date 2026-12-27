import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  loadRetentionPolicy,
  runEvidenceRetention,
} from '../evidence-retention.mjs';

// WS555 (CAI-GRANT-P2-WS555-EVIDENCE-RETENTION-POLICY): explicit policy is
// required to enable prune; thresholds are never invented by the code.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SUPERVISOR = path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs');
const NOW = new Date('2026-12-10T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rel = (root, abs) => path.relative(root, abs).split(path.sep).join('/');

function writeAt(abs, content, when) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  if (when) fs.utimesSync(abs, when, when);
}
function setupFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws555-retention-'));
  const state = path.join(root, 'state');
  const evidenceDir = path.join(state, '.cai-backlog-evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const p = (name) => path.join(evidenceDir, name);
  writeAt(p('keep.log'), 'keep', new Date(NOW.getTime() - DAY_MS));
  writeAt(p('failed.log'), 'failed!', new Date(NOW.getTime() - DAY_MS));
  writeAt(p('old1.log'), '0123456789', new Date(NOW.getTime() - 3 * DAY_MS));
  writeAt(p('old2.log'), '01234567890123456789', new Date(NOW.getTime() - 2 * DAY_MS));
  writeAt(p('recent.log'), 'recent', new Date(NOW.getTime() - 60_000));
  const progress = {
    version: 1,
    updated_at: NOW.toISOString(),
    plan_fingerprint: 'fixture',
    items: {
      DONE: { status: 'COMPLETED', attempts: 1, evidence: [
        { path: rel(root, p('keep.log')), sha256: sha('keep') },
        { path: 'src/external.txt', sha256: sha('external') },
      ], last_error: null, blocker_reason: null },
      FAIL: { status: 'FAILED_MAX_RETRIES', attempts: 1, evidence: [{ path: rel(root, p('failed.log')), sha256: sha('failed!') }], last_error: 'TEST_FAILED', blocker_reason: null },
    },
  };
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify(progress, null, 2));
  return { root, state, evidenceDir, p };
}

test('WS555 default policy is disabled; inline enabled policy still needs explicit criteria by default', () => {
  const f = setupFixture();
  try {
    const disabled = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true, olderThanMs: DAY_MS });
    assert.equal(disabled.ok, false);
    assert.equal(disabled.reason, 'RETENTION_POLICY_DISABLED');
    assert.equal(disabled.policy.enabled, false);
    assert.equal(fs.existsSync(f.p('old1.log')), true);

    const noCriteria = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true, policy: { version: 1, enabled: true, olderThanDays: 1 } });
    assert.equal(noCriteria.ok, false);
    assert.equal(noCriteria.reason, 'RETENTION_CRITERIA_REQUIRED');
    assert.equal(fs.existsSync(f.p('old1.log')), true);

    const applied = runEvidenceRetention({
      root: f.root, stateDir: f.state, now: NOW, apply: true, olderThanMs: DAY_MS,
      policy: { version: 1, enabled: true, olderThanDays: 1 },
    });
    assert.equal(applied.ok, true);
    assert.deepEqual(applied.deleted.map(x => path.basename(x)), ['old1.log', 'old2.log']);
    assert.equal(applied.policy.policy_source, 'inline');
    assert.deepEqual(applied.criteria_explicit, { olderThanMs: DAY_MS, maxUnreferencedBytes: null, maxEvidenceBytes: null });
    const audit = fs.readFileSync(applied.auditPath, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.equal(audit[0].policy.enabled, true);
    assert.ok(Number.isInteger(audit[0].totals_before.total_evidence_bytes));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS555 stateDir policy file supplies thresholds when explicit-criteria is not required', () => {
  const f = setupFixture();
  try {
    fs.writeFileSync(path.join(f.state, 'evidence-retention-policy.json'), JSON.stringify({
      version: 1,
      enabled: true,
      applyRequiresExplicitCriteria: false,
      olderThanDays: 1,
    }, null, 2));
    const loaded = loadRetentionPolicy({ stateDir: f.state });
    assert.equal(loaded.ok, true);
    assert.equal(loaded.policy.olderThanMs, DAY_MS);
    assert.equal(loaded.policy.policy_source, 'stateDir');

    const dry = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW });
    assert.equal(dry.ok, true);
    assert.equal(dry.mode, 'dry-run');
    assert.deepEqual(dry.candidates.map(c => path.basename(c.path)), ['old1.log', 'old2.log']);
    assert.deepEqual(dry.criteria_from_policy, { olderThanMs: DAY_MS });
    assert.equal(dry.totals.total_unreferenced_bytes, 36);

    const applied = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true });
    assert.equal(applied.ok, true);
    assert.deepEqual(applied.deleted.map(x => path.basename(x)), ['old1.log', 'old2.log']);
    assert.equal(fs.existsSync(f.p('recent.log')), true);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS555 requireExplicitCriteria overrides a permissive policy file', () => {
  const f = setupFixture();
  try {
    fs.writeFileSync(path.join(f.state, 'evidence-retention-policy.json'), JSON.stringify({
      version: 1, enabled: true, applyRequiresExplicitCriteria: false, olderThanDays: 1,
    }, null, 2));
    const refused = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true, requireExplicitCriteria: true });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, 'RETENTION_CRITERIA_REQUIRED');
    assert.equal(fs.existsSync(f.p('old1.log')), true);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS555 invalid policy file fails closed in dry-run and apply', () => {
  const f = setupFixture();
  try {
    fs.writeFileSync(path.join(f.state, 'evidence-retention-policy.json'), JSON.stringify({
      version: 1, enabled: true, olderThanDays: 1, surpriseField: true,
    }, null, 2));
    const dry = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, olderThanMs: DAY_MS });
    assert.equal(dry.ok, false);
    assert.equal(dry.reason, 'RETENTION_POLICY_INVALID');
    assert.ok(dry.issues.some(i => i.code === 'RETENTION_POLICY_INVALID'));
    const applied = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true, olderThanMs: DAY_MS });
    assert.equal(applied.ok, false);
    assert.equal(fs.existsSync(f.p('old1.log')), true);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS555 maxEvidenceBytes selects oldest unreferenced only and reports totals', () => {
  const f = setupFixture();
  try {
    const dry = runEvidenceRetention({
      root: f.root, stateDir: f.state, now: NOW,
      policy: { version: 1, enabled: true },
      maxEvidenceBytes: 17,
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.totals.total_evidence_bytes, 47);
    assert.equal(dry.totals.total_unreferenced_bytes, 36);
    assert.deepEqual(dry.candidates.map(c => path.basename(c.path)), ['old1.log', 'old2.log']);
    assert.deepEqual(dry.manifest.summary.external_references, 1);
    const external = dry.manifest.entries.find(e => e.path === 'src/external.txt');
    assert.equal(external.exists, null);
    assert.equal(external.referenced, true);

    const applied = runEvidenceRetention({
      root: f.root, stateDir: f.state, now: NOW, apply: true,
      policy: { version: 1, enabled: true },
      maxEvidenceBytes: 17,
    });
    assert.equal(applied.ok, true);
    assert.equal(fs.existsSync(f.p('keep.log')), true);
    assert.equal(fs.existsSync(f.p('failed.log')), true);
    assert.equal(fs.existsSync(f.p('recent.log')), true);
    assert.equal(fs.existsSync(f.p('old1.log')), false);
    assert.equal(fs.existsSync(f.p('old2.log')), false);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS555 CLI accepts --policy-file and --max-evidence-bytes', () => {
  const f = setupFixture();
  const policyPath = path.join(f.root, 'policy.json');
  try {
    fs.writeFileSync(policyPath, JSON.stringify({ version: 1, enabled: true, applyRequiresExplicitCriteria: true }, null, 2));
    const dry = spawnSync(process.execPath, [
      SUPERVISOR, 'evidence-retention', '--root', f.root, '--state-dir', f.state,
      '--policy-file', policyPath, '--max-evidence-bytes', '17',
    ], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(dry.status, 0, dry.stderr || dry.stdout);
    const dryJson = JSON.parse(dry.stdout);
    assert.equal(dryJson.mode, 'dry-run');
    assert.equal(dryJson.policy.enabled, true);
    assert.deepEqual(dryJson.candidates.map(c => path.basename(c.path)), ['old1.log', 'old2.log']);
    assert.equal(fs.existsSync(f.p('old1.log')), true);

    const applied = spawnSync(process.execPath, [
      SUPERVISOR, 'evidence-retention', '--root', f.root, '--state-dir', f.state,
      '--policy-file', policyPath, '--max-evidence-bytes', '17', '--apply',
    ], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(applied.status, 0, applied.stderr || applied.stdout);
    assert.equal(fs.existsSync(f.p('old1.log')), false);
    assert.equal(fs.existsSync(f.p('keep.log')), true);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
