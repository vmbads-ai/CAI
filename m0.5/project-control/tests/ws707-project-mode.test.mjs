// CAI-WORK-707 (Project Mode Foundation): proves the full chain
// OWNER GOAL -> analysis -> requirements -> decomposition -> batch
// execution -> evaluation -> improvement -> verification -> project
// report, running end-to-end in isolated workspaces on the EXISTING
// WS701-706 stack (no new coordinator). Covers shell tasks, agent
// tasks behind the WS706 adapter + authorizeDispatch gate, acceptance
// honesty, dependency/allowlist/budget gates, WS702 resume, and
// idempotent re-runs. No inference, no production store.
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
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
import {
  PROJECT_RULES, analyzeGoal, validateProjectSpec, buildProjectSpec,
  createProject, loadProject, runProject, buildProjectReportMarkdown, evaluateAcceptance,
} from '../project-mode.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws707-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const allowAll = async (req) => ({ decision: 'ALLOW', reason: 'TEST_ALLOW', requestId: req?.requestId, auditRef: 'test-audit', auditIntegrityOk: true });
const denyAll = async (req) => ({ decision: 'DENY', reason: 'TEST_DENY', requestId: req?.requestId, auditRef: 'test-audit' });
function makeFixtureRepo(dir) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/target.txt'), 'before\n');
  fs.writeFileSync(path.join(dir, 'target.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\ntest('target updated', () => { assert.equal(fs.readFileSync('src/target.txt', 'utf8'), 'after\\n'); });\n");
  return dir;
}
const GOOD_GOAL = `# Demo widget

## Steps
- [ ] scaffold \`cmd: mkdir -p out && printf "scaffold\\n" > out/widget.txt\`
- [ ] build depends on R1 \`cmd: test -f out/widget.txt && printf "built\\n" > out/built.txt\`
`;

test('WS707 rules are documented and locked', () => {
  for (const k of ['goal_analysis', 'acceptance', 'execution', 'resume', 'budgets', 'dependencies'])
    assert.ok(PROJECT_RULES[k], `missing rule ${k}`);
});

test('WS707 spec validation: valid passes; goal/deps/cycle/budget faults fail closed', () => {
  const good = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-OK' });
  assert.equal(validateProjectSpec(good).ok, true, JSON.stringify(validateProjectSpec(good).errors));
  const noGoal = buildProjectSpec({ goal: '', projectId: 'P-X', steps: [{ text: 'x' }] });
  noGoal.goal = '';
  assert.ok(validateProjectSpec(noGoal).errors.some((e) => e.code === 'GOAL_REQUIRED'));
  const dangling = buildProjectSpec({ goal: 'g', projectId: 'P-D', steps: [{ text: 'a', depends_on: ['R9'] }] });
  assert.ok(validateProjectSpec(dangling).errors.some((e) => e.code === 'DEPENDENCY_CYCLE') === false);
  assert.ok(validateProjectSpec(dangling).errors.some((e) => e.code === 'DANGLING_DEPENDENCY'));
  const cycle = buildProjectSpec({ goal: 'g', projectId: 'P-C', steps: [{ text: 'a', depends_on: ['R2'] }, { text: 'b', depends_on: ['R1'] }] });
  assert.ok(validateProjectSpec(cycle).errors.some((e) => e.code === 'DEPENDENCY_CYCLE'));
  const badBudget = buildProjectSpec({ goal: 'g', projectId: 'P-B', steps: [{ text: 'a' }], budget: { cycles_max: -1 } });
  assert.ok(validateProjectSpec(badBudget).errors.some((e) => e.code === 'BUDGET_INVALID'));
  const badRef = buildProjectSpec({ goal: 'g', projectId: 'P-R', steps: [{ text: 'a' }], acceptance: [{ id: 'AC1', text: 'x', requirement_ref: 'R9' }] });
  assert.ok(validateProjectSpec(badRef).errors.some((e) => e.code === 'ACCEPTANCE_REF_UNKNOWN'));
});

test('WS707 goal analysis: markdown steps+deps parsed; plain text -> single requirement; steps[] wins', () => {
  const a = analyzeGoal(GOOD_GOAL);
  assert.equal(a.requirements.length, 2);
  assert.deepEqual(a.requirements[1].depends_on, ['R1']);
  assert.equal(a.requirements[0].command.includes('widget.txt'), true);
  const b = analyzeGoal('just do the thing');
  assert.equal(b.requirements.length, 1);
  assert.equal(b.requirements[0].text, 'just do the thing');
  const c = analyzeGoal('ignored', { steps: [{ text: 'one' }, { text: 'two', depends_on: ['R1'] }] });
  assert.equal(c.requirements.length, 2);
  assert.deepEqual(c.requirements[1].depends_on, ['R1']);
});

test('WS707 end-to-end (shell): goal -> COMPLETED_VERIFIED with acceptance + evaluation + report', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-E2E' });
  const created = createProject(spec, { workDir: dir });
  assert.equal(created.ok, true, JSON.stringify(created.errors));
  // Regression: the generated work order must not re-parse the goal's own
  // checklist (would duplicate requirements/tasks).
  const ledE2E = JSON.parse(fs.readFileSync(path.join(dir, 'P-E2E-ledger.json'), 'utf8'));
  assert.equal(ledE2E.tasks.length, 2, 'exactly one task per goal step, no duplicates');
  const res = await runProject({ workDir: dir, projectId: 'P-E2E' });
  assert.equal(res.conclusion, 'COMPLETED_VERIFIED', JSON.stringify(res.report));
  assert.equal(res.report.batch.conclusion, 'DONE_VERIFIED');
  assert.equal(res.report.acceptance.all_met, true);
  assert.equal(res.report.evaluation.conclusion, 'EVALUATED');
  assert.ok(res.report.evaluation.overall.score >= 90);
  assert.equal(fs.existsSync(path.join(dir, 'P-E2E-ledger.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'out', 'built.txt')), true, 'steps must really execute in workDir');
  const md = buildProjectReportMarkdown(res.report);
  assert.match(md, /COMPLETED_VERIFIED/);
  assert.match(md, /\[x\] AC1/);
  // project file persisted with terminal status
  assert.equal(loadProject(dir, 'P-E2E').spec.status, 'COMPLETED_VERIFIED');
});

test('WS707 partial honesty: failing step -> COMPLETED_PARTIAL, unmet criterion named', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'P-PART',
    steps: [
      { text: 'ok step', command: 'mkdir -p out && printf "ok\\n" > out/ok.txt' },
      { text: 'bad step', depends_on: ['R1'], command: 'exit 3' },
    ],
  });
  createProject(spec, { workDir: dir });
  const res = await runProject({ workDir: dir, projectId: 'P-PART' });
  assert.equal(res.conclusion, 'COMPLETED_PARTIAL', JSON.stringify(res.report?.improvement?.conclusion));
  assert.equal(res.report.acceptance.all_met, false);
  const unmet = res.report.acceptance.criteria.filter((c) => !c.met);
  assert.equal(unmet.length, 1);
  assert.equal(unmet[0].requirement_ref, 'R2');
});

test('WS707 agent tasks: ALLOW completes verified; DENY stops partial without mutation', async (t) => {
  const dir = tmpDir(t);
  const repo = makeFixtureRepo(path.join(dir, 'repo'));
  const proposeDiff = async () => ({ diffText: '--- a/src/target.txt\n+++ b/src/target.txt\n@@ -1 +1 @@\n-before\n+after\n', files: ['src/target.txt'], title: 'update target', testCommand: 'node --test target.test.mjs' });
  const mkSpec = (pid) => buildProjectSpec({
    goal: 'g', projectId: pid,
    steps: [{ text: 'update the target file', file_ownership: ['src/target.txt'] }],
  });
  // ALLOW
  createProject(mkSpec('P-AGENT-OK'), { workDir: dir });
  const okExec = makeImprovementAgentExecutor({ root: repo, workspaceRoot: path.join(dir, 'ws-ok'), authorizeDispatch: allowAll, proposeDiff, evidenceStageDir: dir });
  const ok = await runProject({ workDir: dir, projectId: 'P-AGENT-OK', agentExecutor: okExec });
  assert.equal(ok.conclusion, 'COMPLETED_VERIFIED', JSON.stringify(ok.report));
  // DENY (fresh repo so 'before' is the start state)
  const repo2 = makeFixtureRepo(path.join(dir, 'repo2'));
  createProject(mkSpec('P-AGENT-DENY'), { workDir: dir });
  const denyExec = makeImprovementAgentExecutor({ root: repo2, workspaceRoot: path.join(dir, 'ws-deny'), authorizeDispatch: denyAll, proposeDiff, evidenceStageDir: dir });
  const denied = await runProject({ workDir: dir, projectId: 'P-AGENT-DENY', agentExecutor: denyExec });
  assert.equal(denied.conclusion, 'COMPLETED_PARTIAL', JSON.stringify(denied.report));
  assert.equal(fs.readFileSync(path.join(repo2, 'src/target.txt'), 'utf8'), 'before\n');
});

test('WS707 resume: interrupted (dead lease) project resumes via WS702 and completes', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-RESUME' });
  createProject(spec, { workDir: dir });
  const ledgerPath = path.join(dir, 'P-RESUME-ledger.json');
  const board = openBatchBoard(ledgerPath);
  const claim = board.claim('P-RESUME-T01', { owner: 'dead-worker', machine: 'MACBOX', ctx: {}, leaseMs: 1 });
  assert.equal(claim.ok, true);
  await sleep(40);
  const res = await runProject({ workDir: dir, projectId: 'P-RESUME' });
  assert.equal(res.conclusion, 'COMPLETED_VERIFIED', JSON.stringify(res.report?.batch));
  assert.equal(fs.existsSync(path.join(dir, 'out', 'built.txt')), true);
});

test('WS707 idempotent re-run: terminal project returns cached report, no re-execution', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-IDEM' });
  createProject(spec, { workDir: dir });
  const first = await runProject({ workDir: dir, projectId: 'P-IDEM' });
  assert.equal(first.conclusion, 'COMPLETED_VERIFIED');
  const ledgerAfter = fs.readFileSync(path.join(dir, 'P-IDEM-ledger.json'));
  const second = await runProject({ workDir: dir, projectId: 'P-IDEM' });
  assert.equal(second.cache_hit, true);
  assert.equal(second.conclusion, 'COMPLETED_VERIFIED');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'P-IDEM-ledger.json')), ledgerAfter, 'no re-execution may touch the ledger');
});

test('WS707 gates: unmet project dependency BLOCKED; disallowed command BLOCKED; budget stop', async (t) => {
  const dir = tmpDir(t);
  const depSpec = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-DEP', dependencies: ['P-MISSING'] });
  createProject(depSpec, { workDir: dir });
  const r1 = await runProject({ workDir: dir, projectId: 'P-DEP' });
  assert.equal(r1.conclusion, 'BLOCKED');
  assert.match(r1.report.reason, /DEPENDENCY_NOT_READY/);

  const allowSpec = buildProjectSpec({
    goal: 'g', projectId: 'P-ALLOW',
    steps: [{ text: 'x', command: 'exit 3' }],
    constraints: { allowed_command_prefixes: ['mkdir -p'] },
  });
  createProject(allowSpec, { workDir: dir });
  const r2 = await runProject({ workDir: dir, projectId: 'P-ALLOW' });
  assert.equal(r2.conclusion, 'BLOCKED');
  assert.equal(r2.report.reason, 'COMMAND_NOT_ALLOWLISTED');

  const budgetSpec = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-BUDGET', budget: { wall_clock_ms_max: -1 } });
  budgetSpec.budget.wall_clock_ms_max = -1;
  // validate would reject negative; runProject still honors elapsed>max
  const spec2 = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-BUDGET2' });
  createProject(spec2, { workDir: dir });
  const proj = loadProject(dir, 'P-BUDGET2');
  proj.spec.budget.wall_clock_ms_max = -1;
  fs.writeFileSync(path.join(dir, 'P-BUDGET2.project.json'), JSON.stringify(proj, null, 2) + '\n');
  const r3 = await runProject({ workDir: dir, projectId: 'P-BUDGET2' });
  assert.equal(r3.conclusion, 'STOPPED_BUDGET_EXHAUSTED', JSON.stringify(r3.report));
});

test('WS707 CLI project: create/run/status/report end-to-end with exit codes', (t) => {
  const dir = tmpDir(t);
  const goalPath = path.join(dir, 'goal.md');
  fs.writeFileSync(goalPath, GOOD_GOAL);
  const pc = path.join(PC, 'batch-run.mjs');
  const create = spawnSync(process.execPath, [pc, 'project', 'create', goalPath, '--project-id', 'P-CLI', '--work-dir', dir], { encoding: 'utf8' });
  assert.equal(create.status, 0, create.stderr);
  assert.equal(JSON.parse(create.stdout).ok, true);
  const run = spawnSync(process.execPath, [pc, 'project', 'run', 'P-CLI.project.json', '--work-dir', dir], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).conclusion, 'COMPLETED_VERIFIED');
  const st = spawnSync(process.execPath, [pc, 'project', 'status', 'P-CLI.project.json', '--work-dir', dir], { encoding: 'utf8' });
  assert.equal(st.status, 0);
  assert.equal(JSON.parse(st.stdout).status, 'COMPLETED_VERIFIED');
  const rep = spawnSync(process.execPath, [pc, 'project', 'report', 'P-CLI.project.json', '--work-dir', dir], { encoding: 'utf8' });
  assert.equal(rep.status, 0);
  assert.match(rep.stdout, /Project Report — P-CLI/);
  assert.match(rep.stdout, /COMPLETED_VERIFIED/);
  // missing project fails closed
  const bad = spawnSync(process.execPath, [pc, 'project', 'run', 'NOPE.project.json', '--work-dir', dir], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
});

test('WS707 improvement-covered acceptance: failed step fixed by verified improvement -> COMPLETED_VERIFIED with met_via_improvement annotation', async (t) => {
  const dir = tmpDir(t);
  const repo = makeFixtureRepo(path.join(dir, 'repo'));
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'P-IMP',
    steps: [
      { text: 'ok step', command: 'mkdir -p out && printf "ok\\n" > out/ok.txt' },
      { text: 'broken step', depends_on: ['R1'], command: 'exit 3' },
    ],
  });
  createProject(spec, { workDir: dir });
  const agentExecutor = makeImprovementAgentExecutor({
    root: repo, workspaceRoot: path.join(dir, 'ws'),
    authorizeDispatch: allowAll,
    proposeDiff: async () => ({ diffText: '--- a/src/target.txt\n+++ b/src/target.txt\n@@ -1 +1 @@\n-before\n+after\n', files: ['src/target.txt'], title: 'fix it', testCommand: 'node --test target.test.mjs' }),
    evidenceStageDir: path.join(dir, 'P-IMP-loop'),
  });
  const res = await runProject({ workDir: dir, projectId: 'P-IMP', agentExecutor });
  assert.equal(res.conclusion, 'COMPLETED_VERIFIED', JSON.stringify(res.report));
  const ac2 = res.report.acceptance.criteria.find((c) => c.id === 'AC2');
  assert.equal(ac2.met, false, 'original task stays FAILED (source immutable)');
  assert.equal(ac2.met_via_improvement, true, 'covered by verified improvement of its bottleneck');
  const md = buildProjectReportMarkdown(res.report);
  assert.match(md, /đạt qua improvement đã verify/);
});

test('WS707 wiring + governance: CLI wired, tier manifest, protected invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  assert.match(cli, /cmd === 'project'/);
  assert.match(cli, /runProject/);
  const mod = fs.readFileSync(path.join(PC, 'project-mode.mjs'), 'utf8');
  assert.match(mod, /buildProjectSpec/);
  assert.match(mod, /evaluateAcceptance/);
  assert.match(mod, /NOT_GRANTED/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  assert.ok(handoff.includes("'m0.5/project-control/project-mode.mjs'"), 'module must be in HANDOFF_TIERS.mvp');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
  // acceptance evaluator sanity (exported surface)
  assert.equal(typeof evaluateAcceptance, 'function');
});

// WORK921 long-run persistence: COMPLETED_PARTIAL and STOPPED_BUDGET_EXHAUSTED
// are resumable across invocations (not cache-terminal), while
// COMPLETED_VERIFIED keeps the WS816 verify-first cache semantics above.
test('WS921 budget-stopped project resumes in a later invocation and completes', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({ goal: GOOD_GOAL, projectId: 'P-LONGRUN' });
  createProject(spec, { workDir: dir });
  const projPath = path.join(dir, 'P-LONGRUN.project.json');
  const proj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
  proj.spec.budget.wall_clock_ms_max = -1; // force exhaustion on first invocation
  fs.writeFileSync(projPath, `${JSON.stringify(proj, null, 2)}\n`);
  const first = await runProject({ workDir: dir, projectId: 'P-LONGRUN' });
  assert.equal(first.conclusion, 'STOPPED_BUDGET_EXHAUSTED', JSON.stringify(first.report));
  // Later invocation (new session) with a fresh wall budget must CONTINUE,
  // not replay the cached budget verdict.
  const proj2 = JSON.parse(fs.readFileSync(projPath, 'utf8'));
  proj2.spec.budget.wall_clock_ms_max = 600000;
  fs.writeFileSync(projPath, `${JSON.stringify(proj2, null, 2)}\n`);
  const second = await runProject({ workDir: dir, projectId: 'P-LONGRUN' });
  assert.notEqual(second.cache_hit, true, 'budget-stopped project must not be cache-terminal');
  assert.equal(second.conclusion, 'COMPLETED_VERIFIED', JSON.stringify(second.report));
  assert.equal(fs.existsSync(path.join(dir, 'out', 'built.txt')), true);
});

test('WS921 partial project re-entry does not cache-terminal (still honest PARTIAL, no loop)', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'P-LONGRUN2',
    steps: [
      { text: 'ok step', command: 'mkdir -p out && printf "ok\\n" > out/ok.txt' },
      { text: 'bad step', depends_on: ['R1'], command: 'exit 3' },
    ],
  });
  createProject(spec, { workDir: dir });
  const first = await runProject({ workDir: dir, projectId: 'P-LONGRUN2' });
  assert.equal(first.conclusion, 'COMPLETED_PARTIAL');
  const second = await runProject({ workDir: dir, projectId: 'P-LONGRUN2' });
  assert.notEqual(second.cache_hit, true, 'partial project must re-enter execution on resume');
  assert.equal(second.conclusion, 'COMPLETED_PARTIAL', 'still honestly partial: deterministic failure is not retried into a fake DONE');
});
