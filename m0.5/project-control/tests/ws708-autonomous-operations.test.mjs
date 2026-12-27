// CAI-WORK-708 (Autonomous Operations Foundation): proves the
// application lifecycle START -> RECOVER -> RECONCILE -> RESUME ->
// EXECUTE -> VERIFY -> EVALUATE -> CHECKPOINT over WS701–707: read-only
// inspect classification, crash recovery without evidence loss or
// duplicate execution, checkpoint integrity/tamper detection,
// dependency-ordered multi-project recovery, offline hold, budget
// stops, and exact post-recovery reporting. Isolated workspaces only;
// no inference, no production store, no new engine.
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openBatchBoard, loadBatchLedger } from '../batch-ledger.mjs';
import { makeImprovementAgentExecutor } from '../automatic-loop.mjs';
import { buildProjectSpec, createProject, runProject } from '../project-mode.mjs';
import {
  OPS_RULES, inspectWorkspace, writeCheckpoint, readCheckpoint, checkpointDrift,
  recoverWorkspace, buildOperationsReportMarkdown, checkpointPath,
} from '../autonomous-operations.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws708-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const allowAll = async (req) => ({ decision: 'ALLOW', reason: 'TEST_ALLOW', requestId: req?.requestId, auditRef: 'test-audit', auditIntegrityOk: true });
const shellSpec = (pid, over = {}) => buildProjectSpec({
  goal: 'g', projectId: pid,
  steps: [
    { text: 'step a', command: 'mkdir -p out && printf "a\\n" > out/a.txt' },
    { text: 'step b', depends_on: ['R1'], command: 'test -f out/a.txt && printf "b\\n" > out/b.txt' },
  ],
  ...over,
});
function makeFixtureRepo(dir) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/target.txt'), 'before\n');
  fs.writeFileSync(path.join(dir, 'target.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\ntest('target updated', () => { assert.equal(fs.readFileSync('src/target.txt', 'utf8'), 'after\\n'); });\n");
  return dir;
}
const leaseKill = (ledgerPath, taskId) => {
  const board = openBatchBoard(ledgerPath);
  return board.claim(taskId, { owner: 'dead-worker', machine: 'MACBOX', ctx: {}, leaseMs: 1 });
};

test('WS708 rules are documented and locked', () => {
  for (const k of ['inspect', 'recover', 'checkpoint', 'evidence'])
    assert.ok(OPS_RULES[k], `missing rule ${k}`);
});

test('WS708 inspect classification: fresh/stale/unknown/checkpointed states read-only', async (t) => {
  const dir = tmpDir(t);
  createProject(shellSpec('P-FRESH'), { workDir: dir });
  createProject(shellSpec('P-STALE'), { workDir: dir });
  createProject(shellSpec('P-UNKN'), { workDir: dir });
  createProject(shellSpec('P-CP'), { workDir: dir });
  // stale lease on P-STALE
  assert.equal(leaseKill(path.join(dir, 'P-STALE-ledger.json'), 'P-STALE-T01').ok, true);
  // unknown without proof on P-UNKN
  const board2 = openBatchBoard(path.join(dir, 'P-UNKN-ledger.json'));
  board2.withLock(() => { const l = board2.load(); const tk = l.tasks.find((x) => x.task_id === 'P-UNKN-T01'); tk.state = 'UNKNOWN'; tk.checkpoint = null; board2.save(l); });
  // unknown WITH valid checkpoint on P-CP (real artifact under workDir)
  fs.writeFileSync(path.join(dir, 'cp-evidence.txt'), 'checkpoint-proof\n');
  const evSha = sha(path.join(dir, 'cp-evidence.txt'));
  const board3 = openBatchBoard(path.join(dir, 'P-CP-ledger.json'));
  board3.withLock(() => { const l = board3.load(); const tk = l.tasks.find((x) => x.task_id === 'P-CP-T01'); tk.state = 'UNKNOWN'; tk.checkpoint = { evidence: [{ path: 'cp-evidence.txt', sha256: evSha }], outputs: [], at: new Date().toISOString() }; board3.save(l); });
  await sleep(40); // let the 1ms lease expire
  const bytes = new Map();
  for (const id of ['P-FRESH', 'P-STALE', 'P-UNKN', 'P-CP']) bytes.set(id, fs.readFileSync(path.join(dir, `${id}-ledger.json`)));
  const insp = inspectWorkspace(dir);
  const byId = Object.fromEntries(insp.projects.map((p) => [p.project_id, p]));
  assert.equal(byId['P-FRESH'].state, 'NOT_STARTED_OR_PARTIAL', JSON.stringify(byId['P-FRESH']));
  assert.equal(byId['P-STALE'].state, 'INTERRUPTED_STALE');
  assert.equal(byId['P-UNKN'].state, 'INTERRUPTED_UNKNOWN');
  assert.equal(byId['P-CP'].state, 'RESUMABLE_CHECKPOINT', JSON.stringify(byId['P-CP'].signals));
  // read-only: ledgers byte-identical after inspect
  for (const id of ['P-FRESH', 'P-STALE', 'P-UNKN', 'P-CP']) assert.deepEqual(fs.readFileSync(path.join(dir, `${id}-ledger.json`)), bytes.get(id));
});

test('WS708 recover: interrupted project completes; prior evidence intact; no duplicate execution', async (t) => {
  const dir = tmpDir(t);
  createProject(shellSpec('P-CRASH'), { workDir: dir });
  // Simulate: T01 already DONE_VERIFIED with real evidence, T02 killed.
  fs.writeFileSync(path.join(dir, 'preexisting.txt'), 'already done earlier\n');
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out', 'a.txt'), 'a\n'); // T01's real output, which T02 consumes
  const board = openBatchBoard(path.join(dir, 'P-CRASH-ledger.json'));
  board.withLock(() => {
    const l = board.load();
    const t1 = l.tasks.find((x) => x.task_id === 'P-CRASH-T01');
    t1.state = 'DONE_VERIFIED';
    t1.evidence = [{ path: 'preexisting.txt', sha256: sha(path.join(dir, 'preexisting.txt')) }];
    t1.final_result = { conclusion: 'DONE_VERIFIED' };
    board.save(l);
  });
  assert.equal(leaseKill(path.join(dir, 'P-CRASH-ledger.json'), 'P-CRASH-T02').ok, true);
  await sleep(40);
  const evBefore = sha(path.join(dir, 'preexisting.txt'));
  const rec = await recoverWorkspace(dir, {});
  const row = rec.projects.find((p) => p.project_id === 'P-CRASH');
  assert.equal(row.after_status, 'COMPLETED_VERIFIED', JSON.stringify(row));
  assert.equal(rec.conclusion, 'RECOVERED_ALL');
  // prior evidence untouched + still valid
  assert.equal(sha(path.join(dir, 'preexisting.txt')), evBefore);
  const led = loadBatchLedger(path.join(dir, 'P-CRASH-ledger.json'));
  const t1 = led.tasks.find((x) => x.task_id === 'P-CRASH-T01');
  assert.equal(t1.attempt_count, 0, 'DONE task must not be re-executed');
  assert.ok(fs.existsSync(path.join(dir, 'out', 'b.txt')), 'resumed step produced its output');
  assert.ok(fs.existsSync(checkpointPath(dir)), 'checkpoint written after recovery');
});

test('WS708 checkpoint: round-trip, drift detection, tamper discard with fresh-inspect recovery', async (t) => {
  const dir = tmpDir(t);
  createProject(shellSpec('P-CP2'), { workDir: dir });
  const insp1 = inspectWorkspace(dir);
  writeCheckpoint(dir, insp1);
  const cp = readCheckpoint(dir);
  assert.equal(cp.integrity_ok, true);
  const drift1 = checkpointDrift(dir, inspectWorkspace(dir));
  assert.deepEqual(drift1.drifted, []);
  // tamper: flip a stored hash
  const raw = JSON.parse(fs.readFileSync(checkpointPath(dir), 'utf8'));
  raw.projects[0].ledger_sha256 = 'f'.repeat(64);
  fs.writeFileSync(checkpointPath(dir), JSON.stringify(raw, null, 2) + '\n');
  const cp2 = readCheckpoint(dir);
  assert.equal(cp2.integrity_ok, false, 'tampered checkpoint must fail integrity');
  // recovery still succeeds from fresh ledger truth and rewrites checkpoint
  const rec = await recoverWorkspace(dir, {});
  assert.equal(rec.checkpoint_tampered, true);
  assert.equal(rec.conclusion, 'RECOVERED_ALL', JSON.stringify(rec.projects));
  assert.equal(readCheckpoint(dir).integrity_ok, true, 'fresh checkpoint rewritten after recovery');
  const drift2 = checkpointDrift(dir, inspectWorkspace(dir));
  assert.deepEqual(drift2.drifted, []);
});

test('WS708 multi-project dependency order: P2 waits for crashed P1, both complete in one recover', async (t) => {
  const dir = tmpDir(t);
  createProject(shellSpec('P-BASE'), { workDir: dir });
  const depSpec = buildProjectSpec({
    goal: 'g', projectId: 'P-TOP', dependencies: ['P-BASE'],
    steps: [
      { text: 'top step', command: 'mkdir -p out && printf "top\\n" > out/top.txt' },
    ],
  });
  createProject(depSpec, { workDir: dir });
  // crash P-BASE mid-flight
  assert.equal(leaseKill(path.join(dir, 'P-BASE-ledger.json'), 'P-BASE-T01').ok, true);
  await sleep(40);
  const insp = inspectWorkspace(dir);
  const byId = Object.fromEntries(insp.projects.map((p) => [p.project_id, p]));
  assert.equal(byId['P-TOP'].state, 'BLOCKED_BY_DEPENDENCY', JSON.stringify(byId['P-TOP']));
  const rec = await recoverWorkspace(dir, {});
  assert.equal(rec.conclusion, 'RECOVERED_ALL', JSON.stringify(rec.projects));
  const order = rec.projects.map((p) => p.project_id);
  assert.ok(order.indexOf('P-BASE') < order.indexOf('P-TOP'), 'topological order respected');
  assert.equal(inspectWorkspace(dir).projects.find((p) => p.project_id === 'P-TOP').state, 'DONE');
});

test('WS708 network continuity: offline holds HOSTED work; back online completes', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'P-NET',
    steps: [{ text: 'hosted step', command: 'mkdir -p out && printf "net\\n" > out/net.txt', network: 'HOSTED' }],
  });
  // markdown path keeps network:HOSTED only via parser directive; use API steps + override task flag
  createProject(spec, { workDir: dir });
  const board = openBatchBoard(path.join(dir, 'P-NET-ledger.json'));
  board.withLock(() => { const l = board.load(); for (const tk of l.tasks) { tk.network = 'HOSTED'; tk.requires_network = true; } board.save(l); });
  let online = false;
  const probe = async () => online;
  const rec1 = await recoverWorkspace(dir, { probe, networkWaitMaxMs: 250 });
  const row1 = rec1.projects[0];
  assert.equal(row1.action, 'HELD_OFFLINE', JSON.stringify(row1));
  assert.equal(fs.existsSync(path.join(dir, 'out', 'net.txt')), false, 'hosted step must not run offline');
  online = true;
  const rec2 = await recoverWorkspace(dir, { probe, networkWaitMaxMs: 250 });
  assert.equal(rec2.conclusion, 'RECOVERED_ALL', JSON.stringify(rec2.projects));
  assert.equal(fs.existsSync(path.join(dir, 'out', 'net.txt')), true);
});

test('WS708 budget stop + live lease never stolen', async (t) => {
  const dir = tmpDir(t);
  createProject(shellSpec('P-BUD'), { workDir: dir });
  createProject(shellSpec('P-LIVE'), { workDir: dir });
  // live lease (long TTL) on P-LIVE
  const board = openBatchBoard(path.join(dir, 'P-LIVE-ledger.json'));
  const live = board.claim('P-LIVE-T01', { owner: 'other-worker', machine: 'MACBOX', ctx: {}, leaseMs: 600000 });
  assert.equal(live.ok, true);
  const insp = inspectWorkspace(dir);
  assert.equal(insp.projects.find((p) => p.project_id === 'P-LIVE').state, 'RUNNING_OTHER_WORKER');
  const rec = await recoverWorkspace(dir, { wallClockMsMax: 600000 });
  const liveRow = rec.projects.find((p) => p.project_id === 'P-LIVE');
  assert.equal(liveRow.action, 'SKIPPED_LIVE_LEASE');
  const budRow = rec.projects.find((p) => p.project_id === 'P-BUD');
  assert.equal(budRow.after_status, 'COMPLETED_VERIFIED');
  // budget exhausted immediately on a fresh workspace
  const dir2 = tmpDir(t);
  createProject(shellSpec('P-BUD2'), { workDir: dir2 });
  const recB = await recoverWorkspace(dir2, { wallClockMsMax: -1 });
  assert.equal(recB.conclusion, 'STOPPED_BUDGET_EXHAUSTED');
  assert.equal(recB.projects[0].action, 'NOT_ATTEMPTED_BUDGET');
  const led = loadBatchLedger(path.join(dir2, 'P-BUD2-ledger.json'));
  assert.ok(led.tasks.every((x) => x.attempt_count === 0), 'nothing executed under exhausted budget');
});

test('WS708 UNKNOWN without proof: resume re-executes through engine verify-first path', async (t) => {
  const dir = tmpDir(t);
  createProject(shellSpec('P-UNKN2'), { workDir: dir });
  const board = openBatchBoard(path.join(dir, 'P-UNKN2-ledger.json'));
  board.withLock(() => { const l = board.load(); const t1 = l.tasks.find((x) => x.task_id === 'P-UNKN2-T01'); t1.state = 'UNKNOWN'; t1.checkpoint = null; t1.attempt_count = 1; board.save(l); });
  const rec = await recoverWorkspace(dir, {});
  assert.equal(rec.projects[0].after_status, 'COMPLETED_VERIFIED', JSON.stringify(rec.projects));
  assert.equal(fs.existsSync(path.join(dir, 'out', 'a.txt')), true);
  assert.equal(fs.existsSync(path.join(dir, 'out', 'b.txt')), true);
});

test('WS708 CLI ops: inspect/recover/status with exit codes; report markdown', (t) => {
  const dir = tmpDir(t);
  createProject(shellSpec('P-CLI708'), { workDir: dir });
  const pc = path.join(PC, 'batch-run.mjs');
  const insp = spawnSync(process.execPath, [pc, 'ops', 'inspect', dir], { encoding: 'utf8' });
  assert.equal(insp.status, 0, insp.stderr);
  assert.equal(JSON.parse(insp.stdout).projects[0].state, 'NOT_STARTED_OR_PARTIAL');
  const rec = spawnSync(process.execPath, [pc, 'ops', 'recover', dir], { encoding: 'utf8' });
  assert.equal(rec.status, 0, rec.stderr);
  const rj = JSON.parse(rec.stdout);
  assert.equal(rj.conclusion, 'RECOVERED_ALL');
  assert.match(rj.report_markdown, /Operations Report/);
  const st = spawnSync(process.execPath, [pc, 'ops', 'status', dir], { encoding: 'utf8' });
  assert.equal(st.status, 0, st.stderr);
  assert.equal(JSON.parse(st.stdout).integrity_ok, true);
  // markdown builder sanity on a minimal report
  assert.match(buildOperationsReportMarkdown({ conclusion: 'RECOVERED_ALL', started_at: new Date().toISOString(), projects: [] }), /RECOVERED_ALL/);
});

test('WS708 wiring + governance: CLI ops wired, tier manifest, protected invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  assert.match(cli, /cmd === 'ops'/);
  assert.match(cli, /recoverWorkspace/);
  const mod = fs.readFileSync(path.join(PC, 'autonomous-operations.mjs'), 'utf8');
  assert.match(mod, /inspectWorkspace/);
  assert.match(mod, /writeCheckpoint/);
  assert.match(mod, /NOT_GRANTED/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  assert.ok(handoff.includes("'m0.5/project-control/autonomous-operations.mjs'"), 'module must be in HANDOFF_TIERS.mvp');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
});
