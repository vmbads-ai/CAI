import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  appendCompletionManifest,
  buildEvidenceManifest,
  runEvidenceRetention,
} from '../evidence-retention.mjs';
import { executeItem } from '../backlog-executor.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';

// WS49 (CAI-GRANT-P2-WS49-EVIDENCE-RETENTION): retention is dry-run by default,
// completion evidence is protected, and apply-mode fails closed on integrity
// problems or missing operator-supplied retention criteria.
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws49-retention-'));
  const state = path.join(root, 'state');
  const evidenceDir = path.join(state, '.cai-backlog-evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const p = (name) => path.join(evidenceDir, name);
  writeAt(p('keep.log'), 'keep', new Date(NOW.getTime() - DAY_MS));
  writeAt(p('failed.log'), 'failed', new Date(NOW.getTime() - DAY_MS));
  writeAt(p('old.log'), 'old', new Date(NOW.getTime() - 2 * DAY_MS));
  writeAt(p('recent.log'), 'recent', new Date(NOW.getTime() - 60_000));
  const progress = {
    version: 1,
    updated_at: NOW.toISOString(),
    plan_fingerprint: 'fixture',
    items: {
      DONE: { status: 'COMPLETED', attempts: 1, evidence: [{ path: rel(root, p('keep.log')), sha256: sha('keep') }], last_error: null, blocker_reason: null },
      FAIL: { status: 'FAILED_MAX_RETRIES', attempts: 1, evidence: [{ path: rel(root, p('failed.log')), sha256: sha('failed') }], last_error: 'TEST_FAILED', blocker_reason: null },
    },
  };
  fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify(progress, null, 2));
  return { root, state, evidenceDir, p };
}
function readProgress(state) { return JSON.parse(fs.readFileSync(path.join(state, 'backlog-progress.json'), 'utf8')); }
function writeProgress(state, progress) { fs.writeFileSync(path.join(state, 'backlog-progress.json'), JSON.stringify(progress, null, 2)); }

test('WS49 retention dry-run classifies protected and candidate evidence without deleting', () => {
  const f = setupFixture();
  try {
    const r = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, olderThanMs: DAY_MS });
    assert.equal(r.ok, true);
    assert.equal(r.mode, 'dry-run');
    assert.deepEqual(r.candidates.map(c => path.basename(c.path)), ['old.log']);
    assert.equal(fs.existsSync(f.p('old.log')), true);
    const byName = Object.fromEntries(r.manifest.entries.map(e => [path.basename(e.path), e]));
    assert.equal(byName['keep.log'].protected, true);
    assert.equal(byName['keep.log'].completion_protected, true);
    assert.equal(byName['failed.log'].referenced, true);
    assert.equal(byName['failed.log'].completion_protected, false);
    assert.equal(byName['old.log'].referenced, false);
    assert.equal(byName['recent.log'].referenced, false);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS49 retention apply requires explicit criteria and then prunes only old unreferenced files', () => {
  const f = setupFixture();
  try {
    const refused = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, 'RETENTION_CRITERIA_REQUIRED');
    assert.equal(fs.existsSync(f.p('old.log')), true);

    const applied = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true, olderThanMs: DAY_MS, policy: { version: 1, enabled: true } });
    assert.equal(applied.ok, true);
    assert.deepEqual(applied.deleted.map(p => path.basename(p)), ['old.log']);
    assert.equal(fs.existsSync(f.p('old.log')), false);
    assert.equal(fs.existsSync(f.p('keep.log')), true);
    assert.equal(fs.existsSync(f.p('failed.log')), true);
    assert.equal(fs.existsSync(f.p('recent.log')), true);
    const audit = fs.readFileSync(applied.auditPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(audit.map(a => a.event), ['EVIDENCE_RETENTION_PRUNE_INTENT', 'EVIDENCE_RETENTION_PRUNE_RESULT']);
    assert.equal(fs.existsSync(applied.retentionManifestPath), true);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS49 retention apply fails closed on missing, mismatch, invalid refs and symlinks', () => {
  const f = setupFixture();
  try {
    const progress = readProgress(f.state);
    progress.items.MISSING = { status: 'COMPLETED', attempts: 1, evidence: [{ path: rel(f.root, f.p('missing.log')), sha256: sha('missing') }], last_error: null, blocker_reason: null };
    writeAt(f.p('bad.log'), 'actual', new Date(NOW.getTime() - 2 * DAY_MS));
    progress.items.BAD = { status: 'COMPLETED', attempts: 1, evidence: [{ path: rel(f.root, f.p('bad.log')), sha256: sha('declared') }], last_error: null, blocker_reason: null };
    progress.items.INVALID = { status: 'FAILED', attempts: 1, evidence: [{ path: '../outside.log', sha256: sha('outside') }], last_error: 'TEST_FAILED', blocker_reason: null };
    writeProgress(f.state, progress);
    const outside = path.join(f.root, 'outside.txt');
    fs.writeFileSync(outside, 'outside');
    fs.symlinkSync(outside, f.p('linked.log'));

    const dry = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, olderThanMs: DAY_MS });
    assert.equal(dry.ok, false);
    const codes = dry.issues.map(i => i.code);
    assert.ok(codes.includes('MISSING_COMPLETION_ARTIFACT'));
    assert.ok(codes.includes('EVIDENCE_SHA256_MISMATCH'));
    assert.ok(codes.includes('INVALID_EVIDENCE_REFERENCE'));
    assert.ok(codes.includes('EVIDENCE_FILE_SYMLINK'));

    const applied = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, apply: true, olderThanMs: DAY_MS, policy: { version: 1, enabled: true } });
    assert.equal(applied.ok, false);
    assert.equal(applied.reason, 'EVIDENCE_INTEGRITY_ISSUES');
    assert.equal(fs.existsSync(f.p('old.log')), true);
    assert.equal(fs.readFileSync(outside, 'utf8'), 'outside');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS49 completion manifest protects evidence even after progress evidence is trimmed', () => {
  const f = setupFixture();
  try {
    writeAt(f.p('historical.log'), 'historical', new Date(NOW.getTime() - 3 * DAY_MS));
    appendCompletionManifest({
      root: f.root,
      stateDir: f.state,
      itemId: 'HIST',
      evidence: [{ path: rel(f.root, f.p('historical.log')), sha256: sha('historical') }],
      now: NOW,
    });
    const manifest = buildEvidenceManifest({ root: f.root, stateDir: f.state, now: NOW });
    const entry = manifest.entries.find(e => e.path.endsWith('historical.log'));
    assert.equal(entry.referenced, true);
    assert.equal(entry.completion_protected, true);
    const dry = runEvidenceRetention({ root: f.root, stateDir: f.state, now: NOW, olderThanMs: DAY_MS });
    assert.equal(dry.candidates.some(c => c.path.endsWith('historical.log')), false);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('WS49 supervisor records completion manifest for accepted backlog evidence', async () => {
  const state = fs.mkdtempSync(path.join(ROOT, '.ws49-state-'));
  const planPath = path.join(state, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'M1', title: 'manifest', handler: 'custom.done', deps: [] }] }, null, 2));
  try {
    const executor = async () => {
      const abs = path.join(state, '.cai-backlog-evidence', 'done.log');
      writeAt(abs, 'done');
      return { ok: true, version: 'cai-result-v1', evidence: [{ path: rel(ROOT, abs), sha256: sha('done') }] };
    };
    const r = await runBacklogLoop({ allowLegacyExecutor: true,
      authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
      root: ROOT, stateDir: state, planPath, maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, executor,
    });
    assert.equal(r.summary.counts.COMPLETED, 1);
    const manifest = JSON.parse(fs.readFileSync(path.join(state, 'evidence-manifest.json'), 'utf8'));
    assert.equal(manifest.entries.length, 1);
    assert.equal(manifest.entries[0].refs[0].status, 'COMPLETED');
    const progress = readProgress(state);
    progress.items.M1.evidence = [];
    writeProgress(state, progress);
    const retention = buildEvidenceManifest({ root: ROOT, stateDir: state, now: new Date() });
    const entry = retention.entries.find(e => e.path === manifest.entries[0].path);
    assert.equal(entry.completion_protected, true);
  } finally { fs.rmSync(state, { recursive: true, force: true }); }
});

test('WS49 node.test.file evidence names do not collide for repeated direct calls', async () => {
  const probeRel = `m0.5/project-control/tests/ws49-tmp-pass-${process.pid}.test.mjs`;
  const probeAbs = path.join(ROOT, probeRel);
  const state = fs.mkdtempSync(path.join(ROOT, '.ws49-state-'));
  fs.writeFileSync(probeAbs, "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('probe', () => assert.equal(1, 1));\n");
  try {
    const a = await executeItem({ id: 'TCOL', handler: 'node.test.file', test_file: probeRel }, { root: ROOT, stateDir: state });
    const b = await executeItem({ id: 'TCOL', handler: 'node.test.file', test_file: probeRel }, { root: ROOT, stateDir: state });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.notEqual(a.evidence[0].path, b.evidence[0].path);
    assert.equal(a.evidence[0].sha256, sha(fs.readFileSync(path.join(ROOT, a.evidence[0].path), 'utf8')));
    assert.equal(b.evidence[0].sha256, sha(fs.readFileSync(path.join(ROOT, b.evidence[0].path), 'utf8')));
  } finally {
    try { fs.unlinkSync(probeAbs); } catch {}
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test('WS49 supervisor CLI defaults to dry-run and requires criteria for apply', () => {
  const f = setupFixture();
  try {
    // WS631: the CLI evaluates retention against the wall clock, while the
    // shared fixture pins timestamps to NOW (2026-12-10). Re-age recent.log
    // relative to real now so the 1-day boundary is deterministic whenever
    // this test runs; old.log remains >1 day old under either clock.
    const wallNow = new Date();
    fs.utimesSync(f.p('recent.log'), wallNow, new Date(wallNow.getTime() - 60_000));
    const dry = spawnSync(process.execPath, [SUPERVISOR, 'evidence-retention', '--root', f.root, '--state-dir', f.state, '--older-than-days', '1'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(dry.status, 0, dry.stderr || dry.stdout);
    const dryJson = JSON.parse(dry.stdout);
    assert.equal(dryJson.mode, 'dry-run');
    assert.deepEqual(dryJson.candidates.map(c => path.basename(c.path)), ['old.log']);
    assert.equal(fs.existsSync(f.p('old.log')), true);

    const refused = spawnSync(process.execPath, [SUPERVISOR, 'evidence-retention', '--root', f.root, '--state-dir', f.state, '--apply'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(refused.status, 2);
    assert.equal(JSON.parse(refused.stdout).reason, 'RETENTION_CRITERIA_REQUIRED');
    assert.equal(fs.existsSync(f.p('old.log')), true);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
