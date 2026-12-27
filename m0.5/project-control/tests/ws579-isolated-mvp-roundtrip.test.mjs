import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { TaskBoard } from '../task-board.mjs';

// WS579 (CAI-GRANT-P2-WS579-MVP-ROUNDTRIP-E2E): one offline end-to-end pass
// through the real CLIs — INTAKE -> SUBMIT -> BOARD -> CHECK -> EXPORT ->
// IMPORT — using only temporary isolated workspaces outside the repo. The
// operational ledger is only ever hash-compared, never read or written.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const cli = (name) => path.join(PC, name);
const LEDGER = path.join(PC, 'TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws579-roundtrip-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runCli(script, args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [cli(script), ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}
function expectOk(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr || r.stdout}`);
  return r.stdout;
}
function writeJson(dir, name, value) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  return p;
}
function intakeTask(task_id, dependencies = []) {
  return {
    task_id,
    description: `${task_id} description`,
    work_package: 'LOCAL-MVP',
    priority: 'P2',
    task_class: 'LIGHT',
    assigned_to: 'AUTO',
    dependencies,
    required_capabilities: [],
    required_tools: [],
    required_model_capabilities: [],
    resource_requirements: {},
    estimated_duration_min: 5,
    estimated_duration_max: 30,
    acceptance_criteria: `${task_id} stored and round-tripped`,
  };
}
function protectedHashes() {
  return [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];
}
function loadBoard(workspace) {
  return new TaskBoard(path.join(workspace, 'TASK-LEDGER.json')).load();
}
// Full CLI flow: intake x3 -> submit LEAF/MID/ROOT -> board -> check ->
// export closure -> import into a fresh destination. Returns artifacts.
function runRoundtrip(t, { tamperPackage = false } = {}) {
  const base = tmpRoot(t);
  const sourceWs = path.join(base, 'source-ws');
  const destWs = path.join(base, 'dest-ws');
  const inputs = path.join(base, 'inputs');
  fs.mkdirSync(inputs, { recursive: true });

  const leafFile = writeJson(inputs, 'leaf.json', intakeTask('LEAF'));
  const midFile = writeJson(inputs, 'mid.json', intakeTask('MID', ['LEAF']));
  const rootFile = writeJson(inputs, 'root.json', intakeTask('ROOT', ['MID']));

  // 1) INTAKE (preview only, nothing persisted yet).
  const preview = JSON.parse(expectOk(
    runCli('local-task-intake.mjs', [rootFile, '--json'], { cwd: base }),
    'intake ROOT',
  ));
  assert.equal(preview.current_status, 'NOT_SUBMITTED');
  assert.equal(preview.submitted, false);
  assert.equal(preview.authorization.granted, false);
  assert.equal(fs.existsSync(sourceWs), false);

  // 2) SUBMIT in dependency order into the source workspace.
  for (const [file, id] of [[leafFile, 'LEAF'], [midFile, 'MID'], [rootFile, 'ROOT']]) {
    const out = expectOk(runCli('local-task-submit.mjs', ['--task', file, '--workspace', sourceWs]), `submit ${id}`);
    assert.match(out, new RegExp(`Task ID: ${id}`));
    assert.match(out, /Status: SUBMITTED/);
  }

  // 3) BOARD view of the source.
  const boardView = JSON.parse(expectOk(
    runCli('local-task-board-view.mjs', ['--workspace', sourceWs, '--json']),
    'board source',
  ));
  assert.deepEqual(boardView.tasks.map(x => x.task_id), ['LEAF', 'MID', 'ROOT']);
  assert.ok(boardView.tasks.every(x => x.state === 'CREATED'));

  // Seed source completion of LEAF through the real TaskBoard lifecycle on
  // the isolated source board only (claim -> complete with evidence).
  const board = new TaskBoard(path.join(sourceWs, 'TASK-LEDGER.json'));
  const claim = board.claim('LEAF', { owner: 'ws579-seed', machine: 'MACBOX', ctx: {} });
  assert.equal(claim.ok, true, JSON.stringify(claim));
  const completed = board.complete('LEAF', {
    owner: 'ws579-seed',
    leaseId: claim.lease.leaseId,
    fencingToken: claim.lease.fencingToken,
    evidence: [{ path: 'ws579-seed-evidence.txt', sha256: '0'.repeat(64) }],
    note: 'seeded source completion',
  });
  assert.equal(completed.ok, true, JSON.stringify(completed));

  // 4) CHECK source ROOT: MID is CREATED (not DONE_VERIFIED) -> BLOCKED.
  const sourceCheck = JSON.parse(expectOk(
    runCli('local-task-readiness.mjs', ['--workspace', sourceWs, '--task', 'ROOT', '--json']),
    'check source ROOT',
  ));
  assert.equal(sourceCheck.task.readiness, 'BLOCKED');

  // 5) EXPORT closure.
  const exportStdout = expectOk(
    runCli('local-task-export.mjs', ['--workspace', sourceWs, '--task', 'ROOT', '--include-dependencies', '--json']),
    'export ROOT closure',
  );
  const pkg = JSON.parse(exportStdout);
  assert.equal(pkg.schema, 'cai-isolated-task-export-v1');
  assert.equal(pkg.export_schema_version, 1);
  assert.deepEqual(pkg.dependency_closure.task_ids, ['ROOT', 'MID', 'LEAF']);
  assert.equal(pkg.dependencies.find(d => d.task_id === 'LEAF').state, 'DONE_VERIFIED');
  if (tamperPackage) {
    // A forged readiness claim in the package must never be trusted.
    pkg.readiness.readiness = 'READY_FOR_REVIEW';
    pkg.task.readiness.readiness = 'READY_FOR_REVIEW';
  }
  const pkgFile = writeJson(base, 'roundtrip-package.json', pkg);
  const pkgHashBeforeImport = shaFile(pkgFile);
  const sourceHashBeforeImport = shaFile(path.join(sourceWs, 'TASK-LEDGER.json'));

  // 6) IMPORT into the fresh destination workspace.
  const importOut = expectOk(
    runCli('local-task-import.mjs', ['--workspace', destWs, '--file', pkgFile, '--json']),
    'import package',
  );
  const imp = JSON.parse(importOut);
  assert.equal(imp.status, 'IMPORTED');
  assert.deepEqual(imp.imported_task_ids, ['ROOT', 'MID', 'LEAF']);
  assert.equal(imp.authorization.granted, false);
  assert.equal(imp.claimed, false);
  assert.equal(imp.dispatched, false);
  assert.equal(imp.executed, false);

  return { base, sourceWs, destWs, pkgFile, pkgHashBeforeImport, sourceHashBeforeImport, pkg };
}

test('WS579 happy path: INTAKE -> SUBMIT -> BOARD -> CHECK -> EXPORT -> IMPORT round-trip', (t) => {
  const protectedBefore = protectedHashes();
  const { base, sourceWs, destWs, pkgFile, pkgHashBeforeImport, sourceHashBeforeImport } = runRoundtrip(t, { tamperPackage: true });

  // Package and source board untouched by export/import.
  assert.equal(shaFile(pkgFile), pkgHashBeforeImport);
  assert.equal(shaFile(path.join(sourceWs, 'TASK-LEDGER.json')), sourceHashBeforeImport);

  // 7) Read destination back through BOARD + CHECK CLIs.
  const destView = JSON.parse(expectOk(
    runCli('local-task-board-view.mjs', ['--workspace', destWs, '--json']),
    'board destination',
  ));
  assert.deepEqual(destView.tasks.map(x => x.task_id), ['ROOT', 'MID', 'LEAF']);
  assert.ok(destView.tasks.every(x => x.state === 'CREATED'));

  const destCheck = JSON.parse(expectOk(
    runCli('local-task-readiness.mjs', ['--workspace', destWs, '--task', 'ROOT', '--json']),
    'check destination ROOT',
  ));
  // Readiness is re-evaluated on the destination: MID was reset to CREATED,
  // so the forged READY_FOR_REVIEW in the package is not trusted.
  assert.equal(destCheck.task.readiness, 'BLOCKED');
  assert.equal(destCheck.task.authorization.granted, false);

  const ledger = loadBoard(destWs);
  const byId = new Map(ledger.tasks.map(x => [x.task_id, x]));
  for (const id of ['ROOT', 'MID', 'LEAF']) {
    const r = byId.get(id);
    assert.equal(r.state, 'CREATED', id);
    assert.equal(r.owner, null, id);
    assert.equal(r.lease_id, null, id);
    assert.equal(r.attempt_count, 0, id);
    assert.deepEqual(r.evidence, [], id);
    assert.equal(r.completed_at, null, id);
    assert.equal(r.history.at(-1).event, 'IMPORTED', id);
  }
  // Source completion is recorded as provenance only, never as state.
  assert.equal(byId.get('LEAF').history.at(-1).source_state, 'DONE_VERIFIED');
  assert.equal(byId.get('ROOT').history.at(-1).source_state, 'CREATED');
  assert.deepEqual(byId.get('ROOT').dependencies, ['MID']);
  assert.deepEqual(byId.get('MID').dependencies, ['LEAF']);
  assert.deepEqual(protectedHashes(), protectedBefore);
  assert.equal(fs.existsSync(base), true); // cleaned by t.after
});

test('WS579 duplicate import is rejected without overwriting the destination', (t) => {
  const { destWs, pkgFile } = runRoundtrip(t);
  const ledgerPath = path.join(destWs, 'TASK-LEDGER.json');
  const before = shaFile(ledgerPath);
  const r = runCli('local-task-import.mjs', ['--workspace', destWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DUPLICATE_TASK_ID/);
  assert.equal(r.stdout, '');
  assert.equal(shaFile(ledgerPath), before);
});

test('WS579 root-only package with unsatisfied dependency cannot import into an empty workspace', (t) => {
  const base = tmpRoot(t);
  const sourceWs = path.join(base, 'source');
  const destWs = path.join(base, 'dest');
  // Seed a complete source board directly (fixture), export MID root-only.
  fs.mkdirSync(sourceWs, { recursive: true });
  const ts = new Date().toISOString();
  const baseRow = {
    work_package: 'WP', priority: 'P2', kind: 'general', task_class: 'LIGHT',
    estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
    assigned_to: 'AUTO', owner: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, lease_id: null,
    lease_expires_at: null, heartbeat_at: null, attempt_count: 0, checkpoint: null,
    acceptance_criteria: 'acc', outputs: [], evidence: [], tests: [],
    created_at: ts, updated_at: ts, completed_at: null, legacy_state: 'CREATED', history: [],
  };
  fs.writeFileSync(path.join(sourceWs, 'TASK-LEDGER.json'), JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: ts,
    tasks: [
      { ...baseRow, task_id: 'LEAF', title: 'leaf', description: 'leaf', dependencies: [], state: 'DONE_VERIFIED' },
      { ...baseRow, task_id: 'MID', title: 'mid', description: 'mid', dependencies: ['LEAF'], state: 'CREATED' },
    ],
  }, null, 2));

  const pkg = JSON.parse(expectOk(
    runCli('local-task-export.mjs', ['--workspace', sourceWs, '--task', 'MID', '--json']),
    'export MID root-only',
  ));
  assert.equal(pkg.dependency_closure.included, false);
  const pkgFile = writeJson(base, 'mid-root-only.json', pkg);

  const r = runCli('local-task-import.mjs', ['--workspace', destWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DEPENDENCY_MISSING/);
  assert.equal(fs.existsSync(path.join(destWs, 'TASK-LEDGER.json')), false);
});

test('WS579 tampered package schema/state is rejected and creates no destination', (t) => {
  const base = tmpRoot(t);
  const { pkgFile } = runRoundtrip(t);
  const destWs = path.join(base, 'tamper-dest');
  const original = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));

  const wrongVersion = structuredClone(original);
  wrongVersion.export_schema_version = 99;
  const f1 = writeJson(base, 'tampered-version.json', wrongVersion);
  let r = runCli('local-task-import.mjs', ['--workspace', destWs, '--file', f1, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PACKAGE_SCHEMA_UNSUPPORTED/);
  assert.equal(fs.existsSync(destWs), false);

  const wrongState = structuredClone(original);
  wrongState.task.state = 'HACKED';
  const f2 = writeJson(base, 'tampered-state.json', wrongState);
  r = runCli('local-task-import.mjs', ['--workspace', destWs, '--file', f2, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INVALID_VALUE/);
  assert.equal(fs.existsSync(destWs), false);

  const wrongAuth = structuredClone(original);
  wrongAuth.authorization = { required: true, granted: true, decision: 'ALLOW' };
  const f3 = writeJson(base, 'tampered-auth.json', wrongAuth);
  r = runCli('local-task-import.mjs', ['--workspace', destWs, '--file', f3, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FORBIDDEN_AUTHORIZATION_CLAIM/);
  assert.equal(fs.existsSync(destWs), false);
});

test('WS579 invalid workspace paths are rejected at submit and import; operational state untouched', (t) => {
  const base = tmpRoot(t);
  const protectedBefore = protectedHashes();
  const taskFile = writeJson(base, 'task.json', intakeTask('SOLO'));

  const inRepoWs = path.join(ROOT, '.ws579-reject-ws');
  try {
    const r1 = runCli('local-task-submit.mjs', ['--task', taskFile, '--workspace', inRepoWs, '--json']);
    assert.equal(r1.status, 1);
    assert.match(r1.stderr, /WORKSPACE_INSIDE_REPO/);
    assert.equal(fs.existsSync(inRepoWs), false);
  } finally {
    fs.rmSync(inRepoWs, { recursive: true, force: true });
  }

  const { pkgFile } = runRoundtrip(t);
  const r2 = runCli('local-task-import.mjs', ['--workspace', path.join(base, 'supervisor-state', 'ws'), '--file', pkgFile, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /WORKSPACE_OPERATIONAL_PATH/);

  const r3 = runCli('local-task-import.mjs', ['--workspace', '/', '--file', pkgFile, '--json']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /WORKSPACE_TOO_BROAD/);

  assert.deepEqual(protectedHashes(), protectedBefore);
});

test('WS579 failure cleanup: invalid intake creates no workspace and temp dir is removable on failure', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'never-created');
  const badFile = writeJson(base, 'bad.json', { task_id: 'BAD', description: 'x' }); // missing acceptance
  const r = runCli('local-task-submit.mjs', ['--task', badFile, '--workspace', ws, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INVALID_TASK_INPUT/);
  assert.equal(fs.existsSync(ws), false);

  // Explicit failure-path cleanup proof: even after a failed CLI run, the
  // whole temporary tree can be removed and is gone afterwards.
  const failDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws579-failcleanup-'));
  try {
    const badPkg = writeJson(failDir, 'broken.json', '{broken');
    const rr = runCli('local-task-import.mjs', ['--workspace', path.join(failDir, 'ws'), '--file', badPkg, '--json']);
    assert.equal(rr.status, 1);
    assert.match(rr.stderr, /INVALID_JSON/);
  } finally {
    fs.rmSync(failDir, { recursive: true, force: true });
  }
  assert.equal(fs.existsSync(failDir), false);
});

test('WS579 npm scripts are wired and no CLI in the loop invokes an external executor', (t) => {
  tmpRoot(t);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const name of ['mvp:intake', 'mvp:submit', 'mvp:board', 'mvp:check', 'mvp:export', 'mvp:import']) {
    assert.equal(typeof pkg.scripts[name], 'string', name);
    assert.match(pkg.scripts[name], /^node m0\.5\/project-control\/local-task-/);
  }
  assert.match(pkg.scripts['test:mvp'], /ws579-isolated-mvp-roundtrip\.test\.mjs/);

  for (const file of [
    'local-task-intake.mjs', 'local-task-submit.mjs', 'local-task-board-view.mjs',
    'local-task-readiness.mjs', 'local-task-export.mjs', 'local-task-import.mjs',
  ]) {
    const src = fs.readFileSync(path.join(PC, file), 'utf8');
    assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/, file);
  }
});
