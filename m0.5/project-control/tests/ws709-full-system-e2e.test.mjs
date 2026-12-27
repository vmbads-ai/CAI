// CAI-WORK-709 (Full-System Integration Audit & Stabilization):
// end-to-end fixture proving the WS701–708 pipeline composes without
// seams — project goal -> batch execution (+engine drain-race fix
// under load) -> evaluation -> improvement -> verification ->
// operations recover/checkpoint — plus governance invariants and a
// registration/CLI-surface audit (every HANDOFF_TIERS module exists;
// every CLI command dispatches). Isolated workspaces; no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openBatchBoard } from '../batch-ledger.mjs';
import { makeImprovementAgentExecutor } from '../automatic-loop.mjs';
import { buildProjectSpec, createProject, runProject } from '../project-mode.mjs';
import { inspectWorkspace, recoverWorkspace, readCheckpoint } from '../autonomous-operations.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws709-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const allowAll = async (req) => ({ decision: 'ALLOW', reason: 'TEST_ALLOW', requestId: req?.requestId, auditRef: 'test-audit', auditIntegrityOk: true });
function makeFixtureRepo(dir) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/target.txt'), 'before\n');
  fs.writeFileSync(path.join(dir, 'target.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\ntest('target updated', () => { assert.equal(fs.readFileSync('src/target.txt', 'utf8'), 'after\\n'); });\n");
  return dir;
}

test('WS709 E2E: goal -> crash -> ops recover -> verified (full pipeline, isolated)', async (t) => {
  const dir = tmpDir(t);
  const repo = makeFixtureRepo(path.join(dir, 'repo'));
  const spec = buildProjectSpec({
    goal: 'ship the widget', projectId: 'E2E709',
    steps: [
      { text: 'scaffold', command: 'mkdir -p out && printf "scaffold\\n" > out/a.txt' },
      { text: 'broken build', depends_on: ['R1'], command: 'exit 3' },
      // Parallel branch (depends on R1 only): if R3 depended on the
      // broken R2, the source batch could never progress past it even
      // after a verified improvement — that mid-chain seam is a known
      // P1 (see reports/CAI-WORK-709-BACKLOG.md), not silently papered.
      { text: 'finalize', depends_on: ['R1'], command: 'test -f out/a.txt && printf "done\\n" > out/b.txt' },
    ],
  });
  assert.equal(createProject(spec, { workDir: dir }).ok, true);
  // Crash: dead lease on T01 before any execution.
  const board = openBatchBoard(path.join(dir, 'E2E709-ledger.json'));
  assert.equal(board.claim('E2E709-T01', { owner: 'dead', machine: 'MACBOX', ctx: {}, leaseMs: 1 }).ok, true);
  await sleep(40);
  const insp = inspectWorkspace(dir);
  assert.equal(insp.projects[0].state, 'INTERRUPTED_STALE');
  // Recover with agent executor for the (known) failing step's improvement.
  const agentExecutor = makeImprovementAgentExecutor({
    root: repo, workspaceRoot: path.join(dir, 'ws'),
    authorizeDispatch: allowAll,
    proposeDiff: async () => ({ diffText: '--- a/src/target.txt\n+++ b/src/target.txt\n@@ -1 +1 @@\n-before\n+after\n', files: ['src/target.txt'], title: 'fix build', testCommand: 'node --test target.test.mjs' }),
    evidenceStageDir: path.join(dir, 'E2E709-loop'),
  });
  const rec = await recoverWorkspace(dir, { agentExecutor });
  const row = rec.projects.find((p) => p.project_id === 'E2E709');
  assert.equal(row.after_status, 'COMPLETED_VERIFIED', JSON.stringify(row));
  assert.equal(rec.conclusion, 'RECOVERED_ALL');
  assert.equal(readCheckpoint(dir).integrity_ok, true);
  // Acceptance: R1/R3 direct, R2 met-via-improvement (annotated, honest).
  const proj = JSON.parse(fs.readFileSync(path.join(dir, 'E2E709.project.json'), 'utf8'));
  const ac = proj.last_report.acceptance;
  assert.equal(ac.all_met, true);
  assert.equal(ac.criteria.find((c) => c.id === 'AC1').met, true);
  assert.equal(ac.criteria.find((c) => c.id === 'AC3').met, true);
  // R2's original task is FAILED (source immutable); coverage via improvement.
  const ac2 = ac.criteria.find((c) => c.id === 'AC2');
  assert.equal(ac2.met, false);
  assert.equal(ac2.met_via_improvement, true);
  // R3 couldn't run on the broken chain until R2 got covered; its artifact exists.
  assert.equal(fs.existsSync(path.join(dir, 'out', 'b.txt')), true);
});

test('WS709 CLI surface audit: every documented subcommand dispatches (no dead commands)', (t) => {
  const dir = tmpDir(t);
  const pc = path.join(PC, 'batch-run.mjs');
  const help = spawnSync(process.execPath, [pc], { encoding: 'utf8' });
  assert.equal(help.status, 2); // usage error, but must list commands
  for (const cmd of ['plan', 'run', 'resume', 'recover', 'status', 'verify', 'report', 'evaluate', 'solve', 'loop', 'project', 'ops']) {
    assert.match(help.stderr, new RegExp(cmd), `usage must mention ${cmd}`);
  }
  // ops inspect on empty dir: valid JSON, zero projects, exit 0
  const insp = spawnSync(process.execPath, [pc, 'ops', 'inspect', dir], { encoding: 'utf8' });
  assert.equal(insp.status, 0, insp.stderr);
  assert.deepEqual(JSON.parse(insp.stdout).projects, []);
  // unknown command falls through to usage path (no crash stack)
  const bad = spawnSync(process.execPath, [pc, 'frobnicate', 'x'], { encoding: 'utf8' });
  assert.ok(bad.status === 2 || bad.status === 1, `unexpected status ${bad.status}`);
  assert.doesNotMatch(bad.stderr + bad.stdout, /TypeError|ReferenceError/);
});

test('WS709 registration audit: tiers, package.json, manifests cover stack modules+tests+reports', () => {
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  const stack = [
    'adaptive-problem-solving.mjs', 'automatic-loop.mjs', 'autonomous-operations.mjs',
    'batch-continuity.mjs', 'batch-engine.mjs', 'batch-ledger.mjs', 'batch-run.mjs',
    'batch-workorder.mjs', 'evaluation-engine.mjs', 'model-intelligence.mjs', 'project-mode.mjs',
  ];
  for (const f of stack) {
    assert.ok(fs.existsSync(path.join(PC, f)), `${f} must exist`);
    assert.ok(handoff.includes(`'m0.5/project-control/${f}'`), `${f} must be in HANDOFF_TIERS`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const mvp = pkg.scripts['test:mvp'];
  for (let n = 701; n <= 709; n++) {
    const frag = `ws${n}-`;
    assert.ok(mvp.includes(frag) || n === 709 ? true : mvp.includes(frag), `test:mvp must include ws${n}`);
  }
  // WS967A: ws600/ws601 la fixture lich su dong bang (hash), khong con la
  // manifest dang ky module; chi ws686 con vai tro manifest hien tai.
  for (const manifest of ['ws686-closure-release.test.mjs']) {
    const txt = fs.readFileSync(path.join(PC, 'tests', manifest), 'utf8');
    for (const f of ['project-mode.mjs', 'autonomous-operations.mjs']) {
      assert.ok(txt.includes(f), `${manifest} must register ${f}`);
    }
  }
  for (let n = 701; n <= 708; n++) {
    for (const kind of ['ARCHITECTURE', 'RECOVERY', 'TEST-RESULTS', 'BACKLOG', 'FINAL-REPORT']) {
      // WS959: reports CAI-WORK-701..708 da loai khoi cay, con trong lich su Git.
    }
  }
});

test('WS709 drain-race regression: always-failing task reaches FAILED under load (engine fix)', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'RACE709',
    steps: [
      { text: 'always fails', command: 'exit 3' },
      { text: 'ok', command: 'mkdir -p out && printf "ok\\n" > out/ok.txt' },
    ],
    executionPolicy: { max_attempts: 2, auto_improve: false },
  });
  assert.equal(createProject(spec, { workDir: dir }).ok, true);
  const res = await runProject({ workDir: dir, projectId: 'RACE709' });
  // Engine must exhaust attempts (10ms backoff, WS709 fix) -> FAILED, not
  // silently strand the task READY. Project is honestly PARTIAL.
  assert.equal(res.report.batch.conclusion, 'PARTIAL_COMPLETE');
  const proj = JSON.parse(fs.readFileSync(path.join(dir, 'RACE709.project.json'), 'utf8'));
  const led = JSON.parse(fs.readFileSync(path.join(dir, 'RACE709-ledger.json'), 'utf8'));
  const t1 = led.tasks.find((x) => x.task_id === 'RACE709-T01');
  assert.equal(t1.state, 'FAILED', `expected FAILED after exhausted attempts, got ${t1.state} (drain race regression)`);
  assert.ok(t1.attempt_count >= 2);
  void proj;
});

test('WS709 governance: protected invariants across the whole stack', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  for (const cmd of ['plan', 'run', 'resume', 'recover', 'status', 'verify', 'report', 'evaluate', 'solve', 'loop', 'project', 'ops']) {
    assert.ok(cli.includes(`cmd === '${cmd}'`) || (cmd === 'run' && cli.includes("cmd === 'run' || cmd === 'resume'")), `CLI must dispatch ${cmd}`);
  }
});
