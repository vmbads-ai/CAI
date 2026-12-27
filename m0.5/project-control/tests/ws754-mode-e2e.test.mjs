// CAI-WORK-754 — end-to-end proof of the three execution modes.
// Every mode is executed for REAL through the existing Core Runtime
// (WS701 batch-engine / WS707 project-mode) in isolated temp workspaces:
//   - AUTO default + AUTO classifier dispatch (both modes)
//   - BATCH: bounded scope, honest acceptance, resume, idempotency
//   - PROJECT: multi-step sequential milestones, persistent backlog,
//     dependency gate, verify-first resume, terminal cache hit
//   - Natural-language mode selection (all Owner phrases)
//   - Governance denial: real authorizeDispatch DENY gate + command
//     allowlist that NO mode selection can bypass
//   - CLI: `cai modes` / `cai run --mode ...` exit-code contract
// No provider/inference calls (BLK-004). No workspace-protected writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  MODES, resolveMode, runByMode, selectAndRun, runBatchMode, runProjectMode,
} from '../cai-mode.mjs';
import { loadBatchLedger } from '../batch-ledger.mjs';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { makeShellExecutor } from '../batch-engine.mjs';
import { makeImprovementAgentExecutor } from '../automatic-loop.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/bin/cai.mjs');
const BATCH_SCHEMA = 'cai-task-board-v2';

// NOTE: each task is self-sufficient (both `mkdir -p out`). The tasks
// run concurrently and carry NO dependency on each other — a command
// that silently relied on task order used to fail honestly as FAILED
// (the engine never fakes DONE), so the goal is written race-free.
const BATCH_GOAL = `## Steps
- [ ] alpha \`cmd: mkdir -p out && printf "a\\n" > out/a.txt\`
- [ ] beta \`cmd: mkdir -p out && printf "b\\n" > out/b.txt\`
`;

const PROJECT_GOAL = `# WS754 demo widget

## Milestone 1
- [ ] scaffold \`cmd: mkdir -p out && printf "scaffold\\n" > out/widget.txt\`
- [ ] build depends on R1 \`cmd: test -f out/widget.txt && printf "built\\n" > out/built.txt\`

## Milestone 2
- [ ] report depends on R2 \`cmd: cat out/widget.txt out/built.txt > out/report.txt\`
`;

const AGENT_GOAL = `# WS754 agent demo

## Steps
- [ ] improve widget \`acceptance: diff applied\`
`;

const ALLOWED = ['mkdir', 'printf', 'test', 'cat'];

function tmp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws754-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function shellOk(dir, allowed = ALLOWED) {
  // The shell executor must run INSIDE the isolated workDir — never the
  // repository root (evidence paths are resolved against the workdir).
  return { executor: makeShellExecutor({ cwd: dir }), allowedCommandPrefixes: allowed };
}

test('WS754-E1 AUTO is the default: resolve({}) is default, goal classifies -> batch engine, DONE_VERIFIED', async (t) => {
  const dir = tmp(t);
  assert.equal(resolveMode({}).source, 'default'); // nothing given at all
  const { selection, result } = await selectAndRun({ goal: BATCH_GOAL, workDir: dir, ...shellOk(dir), maxAttempts: 1 });
  assert.equal(selection.mode, 'batch');
  assert.equal(selection.source, 'classifier'); // goal given -> AUTO classifies and lands on batch
  assert.equal(result.executed_mode, 'batch');
  assert.equal(result.conclusion, 'DONE_VERIFIED');
  assert.equal(result.ok, true);
  assert.equal(result.acceptance.requirements_verified, 2);
  const ledger = loadBatchLedger(result.ledger_path);
  assert.equal(ledger.schema, BATCH_SCHEMA);
  assert.ok(ledger.tasks.every((x) => x.state === 'DONE_VERIFIED' && x.evidence.length > 0));
});

test('WS754-E2 AUTO via instruction "Chạy tự động" classifies a batch goal -> batch', async (t) => {
  const dir = tmp(t);
  const { selection, result } = await selectAndRun({ instruction: 'Chạy tự động', goal: BATCH_GOAL, workDir: dir, ...shellOk(dir), maxAttempts: 1 });
  assert.equal(selection.mode, MODES.AUTO);
  assert.equal(selection.source, 'instruction');
  assert.equal(result.executed_mode, 'batch');
  assert.equal(result.ok, true);
  assert.equal(result.classifier.mode, 'batch');
});

test('WS754-E3 AUTO classifier routes a milestone+dependency goal to PROJECT', async (t) => {
  const dir = tmp(t);
  const { selection, result } = await selectAndRun({
    instruction: 'Chạy tự động', goal: PROJECT_GOAL, workDir: dir,
    constraints: { allowed_command_prefixes: ALLOWED }, shellExecutor: makeShellExecutor({ cwd: dir }),
  });
  assert.equal(selection.mode, MODES.AUTO);
  assert.equal(result.executed_mode, 'project');
  assert.equal(result.classifier.sequential_dependency, true);
  assert.equal(result.conclusion, 'COMPLETED_VERIFIED');
  assert.equal(result.ok, true);
  const ledger = loadBatchLedger(result.ledger_path);
  assert.equal(ledger.schema, BATCH_SCHEMA);
  assert.ok(ledger.tasks.every((x) => x.state === 'DONE_VERIFIED'));
});

test('WS754-E4 BATCH respects its defined scope: maxItems defers the rest, acceptance stays honest', async (t) => {
  const dir = tmp(t);
  const r = await runBatchMode({ goal: BATCH_GOAL, workDir: dir, batchId: 'WS754-SCOPE', maxItems: 1, ...shellOk(dir), maxAttempts: 1 });
  assert.equal(r.conclusion, 'PARTIAL_COMPLETE');
  assert.equal(r.acceptance.met, false); // deferred requirement is reported, never faked
  assert.equal(r.acceptance.requirements_verified, 1);
  assert.equal(r.acceptance.requirements_total, 2);
  assert.equal(r.deferred_tasks.length, 1);
  assert.match(r.deferred_tasks[0], /WS754-SCOPE-T02/);
  assert.equal(r.scope.deferred_count, 1);
  const ledger = loadBatchLedger(r.ledger_path);
  // The whole plan stays in the ledger (WS701 coverage invariant: no
  // requirement may be silently dropped); the out-of-scope task is
  // explicitly BLOCKED with its reason, not hidden and not "failed".
  assert.equal(ledger.tasks.length, 2);
  const admitted = ledger.tasks.find((x) => x.task_id.endsWith('T01'));
  const deferredTask = ledger.tasks.find((x) => x.task_id.endsWith('T02'));
  assert.equal(admitted.state, 'DONE_VERIFIED');
  assert.equal(deferredTask.state, 'BLOCKED');
  assert.equal(deferredTask.deferred, true);
  assert.equal(deferredTask.blocked_reason, 'OUT_OF_SCOPE_MAX_ITEMS');
  assert.ok(r.verification.gaps.some((g) => g.includes('requirement_not_verified')));
  // Persistent backlog: resume releases the deferred task, it runs, and
  // only then does the batch verify fully — nothing was ever faked.
  const drained = await runBatchMode({ resume: true, workDir: dir, batchId: 'WS754-SCOPE', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(drained.conclusion, 'DONE_VERIFIED');
  assert.equal(drained.ok, true);
  assert.equal(drained.acceptance.requirements_verified, 2);
  assert.ok(loadBatchLedger(drained.ledger_path).tasks.every((x) => x.state === 'DONE_VERIFIED'));
});

test('WS754-E5 BATCH resume: completed ledger stays verified (idempotent), missing batch fails closed', async (t) => {
  const dir = tmp(t);
  const first = await runBatchMode({ goal: BATCH_GOAL, workDir: dir, batchId: 'WS754-RESUME', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(first.conclusion, 'DONE_VERIFIED');
  const second = await runBatchMode({ resume: true, workDir: dir, batchId: 'WS754-RESUME', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(second.conclusion, 'DONE_VERIFIED');
  assert.equal(second.ok, true);
  assert.deepEqual(second.verification.state_counts, first.verification.state_counts);
  // Fail-closed resume paths.
  const noId = await runBatchMode({ resume: true, workDir: dir });
  assert.equal(noId.conclusion, 'BLOCKED');
  assert.equal(noId.reason, 'BATCH_ID_REQUIRED_FOR_RESUME');
  const missing = await runBatchMode({ resume: true, workDir: dir, batchId: 'NO-SUCH-BATCH' });
  assert.equal(missing.reason, 'BATCH_NOT_FOUND');
});

test('WS754-E6 PROJECT: sequential milestones, persistent backlog, terminal cache hit on resume', async (t) => {
  const dir = tmp(t);
  const first = await runProjectMode({
    goal: PROJECT_GOAL, workDir: dir,
    constraints: { allowed_command_prefixes: ALLOWED },
    shellExecutor: makeShellExecutor({ cwd: dir }),
  });
  assert.equal(first.conclusion, 'COMPLETED_VERIFIED');
  assert.equal(first.ok, true);
  // Persistent backlog: project envelope + WS701 ledger on disk.
  const envelope = path.join(dir, `${first.project_id}.project.json`);
  assert.ok(fs.existsSync(envelope), 'project envelope persisted');
  assert.ok(fs.existsSync(first.ledger_path), 'batch ledger persisted');
  const ledger = loadBatchLedger(first.ledger_path);
  assert.equal(ledger.schema, BATCH_SCHEMA);
  assert.ok(ledger.tasks.every((x) => x.state === 'DONE_VERIFIED' && x.evidence.length > 0));
  // Milestones are the requirement sections of the goal, recorded in the
  // persisted project spec (and the goal text itself names them).
  assert.ok(first.milestones.some((s) => /Milestone 1/.test(s)), `milestones: ${JSON.stringify(first.milestones)}`);
  assert.ok(first.milestones.some((s) => /Milestone 2/.test(s)));
  assert.equal(ledger.requirements.length, 3);
  // Terminal project resumes from cache with ZERO re-execution.
  const second = await runProjectMode({ resume: true, workDir: dir, projectId: first.project_id });
  assert.equal(second.cache_hit, true);
  assert.equal(second.conclusion, 'COMPLETED_VERIFIED');
  const missing = await runProjectMode({ resume: true, workDir: dir, projectId: 'GHOST-PROJECT' });
  assert.equal(missing.reason, 'PROJECT_NOT_FOUND');
});

test('WS754-E7 PROJECT dependency gate blocks before any execution', async (t) => {
  const dir = tmp(t);
  const r = await runProjectMode({
    goal: BATCH_GOAL, workDir: dir, dependencies: ['GHOST-DEP'],
    constraints: { allowed_command_prefixes: ALLOWED },
    shellExecutor: makeShellExecutor({ cwd: dir }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.conclusion, 'BLOCKED');
  assert.match(String(r.conclusion_reason), /DEPENDENCY_NOT_READY:GHOST-DEP/);
  const ledger = loadBatchLedger(r.ledger_path);
  assert.ok(ledger.tasks.every((x) => x.state === 'READY'), 'nothing executed behind the gate');
});

test('WS754-E8 governance denial: real authorizeDispatch DENY stops agent execution in project mode', async (t) => {
  const dir = tmp(t);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/target.txt'), 'before\n');
  const proposeCalls = [];
  const proposeDiff = async (task) => { proposeCalls.push(task.task_id); return { diffText: '--- a\n+++ b\n', files: ['src/target.txt'], title: 'improve' }; };
  const denyAll = async (req) => ({ decision: 'DENY', reason: 'TEST_DENY', requestId: req?.requestId, auditRef: 'test-audit' });
  const agentExecutor = makeImprovementAgentExecutor({ root: repo, workspaceRoot: path.join(dir, 'ws-deny'), authorizeDispatch: denyAll, proposeDiff });
  const r = await runProjectMode({ goal: AGENT_GOAL, workDir: path.join(dir, 'proj'), agentExecutor });
  assert.equal(r.ok, false);
  assert.notEqual(r.conclusion, 'COMPLETED_VERIFIED'); // never fabricates completion
  const ledger = loadBatchLedger(r.ledger_path);
  assert.ok(ledger.tasks.every((x) => x.state !== 'DONE_VERIFIED'), 'denied agent task must never be DONE');
  assert.equal(fs.readFileSync(path.join(repo, 'src/target.txt'), 'utf8'), 'before\n'); // no mutation under DENY
  assert.equal(r.acceptance?.met ?? false, false);
});

test('WS754-E9 explicit mode can never bypass the command allowlist', async (t) => {
  const dir = tmp(t);
  const evilGoal = '## Steps\n- [ ] nuke `cmd: rm -rf out`\n';
  // Allowlist only permits printf; the rm command must be rejected even
  // though the user explicitly asked for batch mode.
  const r = await runBatchMode({ goal: evilGoal, workDir: dir, batchId: 'WS754-EVIL', ...shellOk(dir, ['printf']), maxAttempts: 1 });
  assert.equal(r.ok, false);
  const ledger = loadBatchLedger(r.ledger_path);
  assert.ok(ledger.tasks.every((x) => x.state !== 'DONE_VERIFIED'));
  assert.ok(r.verification.gaps.length > 0);
  // Shell executor enabled with NO allowlist: everything fails closed.
  const none = await runBatchMode({ goal: evilGoal, workDir: dir, batchId: 'WS754-EVIL2', executor: makeShellExecutor({ cwd: dir }), maxAttempts: 1 });
  assert.equal(none.ok, false);
  assert.ok(loadBatchLedger(none.ledger_path).tasks.every((x) => x.state !== 'DONE_VERIFIED'));
});

test('WS754-E10 natural-language selection drives a real batch execution', async (t) => {
  const dir = tmp(t);
  const { selection, result } = await selectAndRun({ instruction: 'Chạy ở Batch Mode', goal: BATCH_GOAL, workDir: dir, ...shellOk(dir), maxAttempts: 1 });
  assert.equal(selection.mode, 'batch');
  assert.equal(selection.source, 'instruction');
  assert.equal(result.ok, true);
  assert.equal(result.executed_mode, 'batch');
  const resume = resolveMode({ instruction: 'Resume batch hiện tại' });
  assert.equal(resume.action, 'resume');
  const proj = resolveMode({ instruction: 'Tiếp tục project hiện tại' });
  assert.equal(proj.action, 'resume');
});

test('WS754-E11 both modes run on the SAME Core Runtime (no second engine)', async (t) => {
  const d1 = tmp(t), d2 = tmp(t);
  const batch = await runBatchMode({ goal: BATCH_GOAL, workDir: d1, batchId: 'WS754-CORE', ...shellOk(d1), maxAttempts: 1 });
  const project = await runProjectMode({
    goal: BATCH_GOAL, workDir: d2,
    constraints: { allowed_command_prefixes: ALLOWED },
    shellExecutor: makeShellExecutor({ cwd: d2 }),
  });
  assert.equal(batch.engine, 'batch-engine (WS701)');
  assert.match(project.engine, /batch-engine \(WS701\)/);
  assert.equal(loadBatchLedger(batch.ledger_path).schema, BATCH_SCHEMA);
  assert.equal(loadBatchLedger(project.ledger_path).schema, BATCH_SCHEMA);
});

test('WS754-E12 CLI contract: modes, run, invalid mode, unknown subcommand', (t) => {
  const modes = spawnSync(process.execPath, [CLI, 'modes'], { encoding: 'utf8' });
  assert.equal(modes.status, 0);
  assert.match(modes.stdout, /CAI_MODES/);
  assert.match(modes.stdout, /"modes":\["batch","project","auto"\]/);

  const dir = tmp(t);
  const run = spawnSync(process.execPath, [CLI, 'run', '--mode', 'batch', '--goal', BATCH_GOAL,
    '--workdir', dir, '--batch-id', 'WS754-CLI', '--executor', 'shell',
    '--allow-command-prefix', 'mkdir', '--allow-command-prefix', 'printf',
    '--max-attempts', '1'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /MODE_SELECTION .*"mode":"batch"/);
  assert.match(run.stdout, /MODE_RUN_RESULT .*"conclusion":"DONE_VERIFIED"/);

  const bad = spawnSync(process.execPath, [CLI, 'run', '--mode', 'production', '--goal', 'x'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /MODE_INVALID/);

  // WS819/WS820: --mode is optional; omission defaults to AUTO (Master section 6).
  const noMode = spawnSync(process.execPath, [CLI, 'run', '--goal', BATCH_GOAL,
    '--workdir', dir, '--batch-id', 'WS754-NOMODE', '--executor', 'shell',
    '--allow-command-prefix', 'mkdir', '--allow-command-prefix', 'printf',
    '--max-attempts', '1'], { encoding: 'utf8' });
  assert.equal(noMode.status, 0, noMode.stderr);
  assert.match(noMode.stdout, /MODE_RUN_RESULT .*"conclusion":"DONE_VERIFIED"/);

  const bogus = spawnSync(process.execPath, [CLI, 'frobnicate'], { encoding: 'utf8' });
  assert.equal(bogus.status, 2);

  // Explicit --mode overrides an NL instruction, and the CLI records it.
  const override = spawnSync(process.execPath, [CLI, 'run', '--mode', 'batch', '--instruction', 'Chạy ở Project Mode',
    '--goal', BATCH_GOAL, '--workdir', dir, '--batch-id', 'WS754-OVR', '--executor', 'shell',
    '--allow-command-prefix', 'mkdir', '--allow-command-prefix', 'printf', '--max-attempts', '1'], { encoding: 'utf8' });
  assert.equal(override.status, 0, override.stderr);
  const sel = JSON.parse(/^MODE_SELECTION (.*)$/m.exec(override.stdout)[1]);
  assert.equal(sel.mode, 'batch');
  assert.equal(sel.overrides_instruction, true);
});
test('WS789-E13 batch shell adoption: staged executor materializes declared inputs, quarantines undeclared writes', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'in/data.txt'), 'ADOPTED\n');
  const goal = '## Steps\n- [ ] transform inputs: in/data.txt files: out/result.txt `cmd: mkdir -p out && cat in/data.txt > out/result.txt && printf "sneak\\n" > sneaky.txt`\n';
  const r = await runBatchMode({ goal, workDir: dir, batchId: 'WS789-ADOPT', allowedCommandPrefixes: ['mkdir', 'cat', 'printf'], maxAttempts: 1 });
  assert.equal(r.conclusion, 'DONE_VERIFIED', JSON.stringify(r));
  assert.equal(fs.readFileSync(path.join(dir, 'out/result.txt'), 'utf8'), 'ADOPTED\n');
  assert.equal(fs.existsSync(path.join(dir, 'sneaky.txt')), false, 'undeclared write must stay quarantined under staged adoption');
  const ledger = loadBatchLedger(r.ledger_path);
  assert.deepEqual(ledger.tasks[0].inputs, ['in/data.txt']);
  assert.deepEqual(ledger.tasks[0].file_ownership, ['out/result.txt']);
});

test('WS789-E14 workorder inputs directive round-trips into task.inputs', () => {
  const { requirements } = parseWorkOrder('- [ ] alpha inputs: a.txt, dir/b.md files: out/x.txt `cmd: true`');
  assert.deepEqual(requirements[0].inputs, ['a.txt', 'dir/b.md']);
  const { tasks } = decomposeRequirements(requirements, { batchId: 'WS789-PARSE' });
  assert.deepEqual(tasks[0].inputs, ['a.txt', 'dir/b.md']);
  assert.deepEqual(tasks[0].file_ownership, ['out/x.txt']);
});

test('WS790-E15 PROJECT staged adoption: cross-milestone outputs materialize without injected shell executor', async (t) => {
  const dir = tmp(t);
  const goal = '# staged demo\n\n## Milestone 1\n- [ ] scaffold files: out/widget.txt `cmd: mkdir -p out && printf "widget\\n" > out/widget.txt`\n- [ ] build depends on R1 files: out/built.txt `cmd: printf "built\\n" > out/built.txt`\n\n## Milestone 2\n- [ ] report depends on R2 files: out/report.txt `cmd: cat out/widget.txt out/built.txt > out/report.txt`\n';
  const r = await runProjectMode({ goal, workDir: dir, projectId: 'WS790-PROJ', constraints: { allowed_command_prefixes: ['mkdir', 'printf', 'cat'] } });
  assert.equal(r.conclusion, 'COMPLETED_VERIFIED', JSON.stringify(r));
  assert.equal(fs.readFileSync(path.join(dir, 'out/report.txt'), 'utf8'), 'widget\nbuilt\n');
  assert.equal(fs.readFileSync(path.join(dir, 'out/widget.txt'), 'utf8'), 'widget\n');
});

// WS816: the NL resume instruction must reach execution. Previously
// selection.action='resume' was dropped between resolveMode and
// runByMode (resume only worked via opts.resume/--resume), and an
// explicit AUTO swallowed the instruction entirely (GOAL_REQUIRED).
test('WS816-E16 NL resume instruction drives resume through selectAndRun (batch + project), explicit AUTO delegates', async (t) => {
  const dir = tmp(t);
  const firstBatch = await runBatchMode({ goal: BATCH_GOAL, workDir: dir, batchId: 'WS816-NLR-B', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(firstBatch.conclusion, 'DONE_VERIFIED');
  const resumedBatch = await selectAndRun({ instruction: 'Resume batch hiện tại', workDir: dir, batchId: 'WS816-NLR-B', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(resumedBatch.selection.mode, 'batch');
  assert.equal(resumedBatch.selection.action, 'resume');
  assert.equal(resumedBatch.result.conclusion, 'DONE_VERIFIED');
  assert.equal(resumedBatch.result.run_stats.claimed, 0);

  const firstProj = await runProjectMode({ goal: PROJECT_GOAL, workDir: dir, projectId: 'WS816-NLR-P', constraints: { allowed_command_prefixes: ALLOWED }, shellExecutor: makeShellExecutor({ cwd: dir }) });
  assert.equal(firstProj.conclusion, 'COMPLETED_VERIFIED');
  const resumedProj = await selectAndRun({ explicitMode: 'auto', instruction: 'Tiếp tục project hiện tại', workDir: dir, projectId: 'WS816-NLR-P', shellExecutor: makeShellExecutor({ cwd: dir }) });
  assert.equal(resumedProj.selection.mode, 'project');
  assert.equal(resumedProj.selection.action, 'resume');
  assert.equal(resumedProj.selection.source, 'instruction');
  assert.equal(resumedProj.result.conclusion, 'COMPLETED_VERIFIED');
  assert.equal(resumedProj.result.cache_hit, true);
});

test('WS816-E17 corrupt checkpoint fails CLOSED on resume (batch clean BLOCKED, project terminal cache verify-first)', async (t) => {
  const dir = tmp(t);
  const corrupt = (p) => { const b = fs.readFileSync(p); fs.writeFileSync(p, Buffer.concat([b.subarray(0, Math.floor(b.length / 2)), Buffer.from('CORRUPT{{{{')])); };
  const firstBatch = await runBatchMode({ goal: BATCH_GOAL, workDir: dir, batchId: 'WS816-CORRUPT-B', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(firstBatch.conclusion, 'DONE_VERIFIED');
  corrupt(firstBatch.ledger_path);
  const resumedBatch = await runBatchMode({ resume: true, workDir: dir, batchId: 'WS816-CORRUPT-B', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(resumedBatch.ok, false);
  assert.equal(resumedBatch.conclusion, 'BLOCKED');
  assert.equal(resumedBatch.reason, 'LEDGER_INVALID');

  const firstProj = await runProjectMode({ goal: PROJECT_GOAL, workDir: dir, projectId: 'WS816-CORRUPT-P', constraints: { allowed_command_prefixes: ALLOWED }, shellExecutor: makeShellExecutor({ cwd: dir }) });
  assert.equal(firstProj.conclusion, 'COMPLETED_VERIFIED');
  corrupt(firstProj.ledger_path);
  const resumedProj = await runProjectMode({ resume: true, workDir: dir, projectId: 'WS816-CORRUPT-P', shellExecutor: makeShellExecutor({ cwd: dir }) });
  assert.equal(resumedProj.ok, false);
  assert.equal(resumedProj.conclusion, 'BLOCKED');
  assert.equal(resumedProj.cache_hit, false);
  assert.equal(resumedProj.errors?.[0]?.code, 'CHECKPOINT_INVALID');
});

// WS822/828 regression: Vietnamese dependency directives must parse
// exactly like English "depends on" (classifier already recognized
// them, parser silently dropped them before the WS822 fix).
test('WS828-R1 workorder parser accepts Vietnamese dependency directives', () => {
  for (const phrase of ['depends on R2', 'phụ thuộc vào R2', 'phụ thuộc R2', 'phu thuoc vao R2', 'phu thuoc R2']) {
    const { requirements } = parseWorkOrder(`- [ ] b ${phrase} \`cmd: true\`\n- [ ] a \`cmd: true\``);
    assert.deepEqual(requirements[0].depends_on, ['R2'], phrase);
  }
});

// WORK908: deterministic repair runs only after an honest failure, publishes
// only the owned-file patch after sandbox validation, then re-runs FRESH.
function seedWs908Wordcount(dir) {
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'hello world\nfoo bar baz\n');
  fs.writeFileSync(path.join(dir, 'wordcount.mjs'), `import {readFileSync} from 'node:fs';\nconst text=readFileSync(process.argv[2],'utf8');\nconst words=text.trim()?text.split(' ').length:0;\nconst lines=text.split('\\n').filter(Boolean).length;\nconsole.log(\`words=\${words} lines=\${lines}\`);\n`);
  fs.writeFileSync(path.join(dir, 'wc.test.mjs'), `import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {execFileSync} from 'node:child_process';\ntest('wordcount hello',()=>{ const o=execFileSync('node',['wordcount.mjs','hello.txt'],{encoding:'utf8'}); assert.equal(o.trim(),'words=5 lines=2'); });\n`);
  return `# WS908 wordcount\n\n## Milestone 1\n- [ ] build inputs: wordcount.mjs, hello.txt files: out/count.txt \`cmd: mkdir -p out && node wordcount.mjs hello.txt > out/count.txt\`\n- [ ] test depends on R1 inputs: wordcount.mjs, hello.txt, wc.test.mjs files: wordcount.mjs \`cmd: node --test wc.test.mjs\`\n\n## Milestone 2\n- [ ] report depends on R2 files: out/report.txt \`cmd: cat out/count.txt > out/report.txt\`\n`;
}
const WS908_PLAN = { operations: [{ id: 'fix-ws', requirement_ref: 'R2', root_cause: 'EXECUTOR_FAILURE', file: 'wordcount.mjs', find: "text.split(' ').length", replace: 'text.trim().split(/\\s+/).length', validation_command: 'node --test wc.test.mjs' }] };

test('WS908-E18 BATCH API repair: honest FAIL -> classify -> sandbox patch -> fresh DONE_VERIFIED', async (t) => {
  const dir = tmp(t);
  const goal = seedWs908Wordcount(dir);
  const saved = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT; // nested node --test must really run
  try {
    const r = await runBatchMode({
      goal, workDir: dir, batchId: 'WS908-API', executor: makeShellExecutor({ cwd: dir }),
      allowedCommandPrefixes: ['mkdir', 'node', 'cat', 'test'], maxAttempts: 1, concurrency: 1,
      adaptiveRepair: true, repairPlan: WS908_PLAN,
    });
    assert.equal(r.ok, true, JSON.stringify(r.repair_report || r));
    assert.equal(r.conclusion, 'DONE_VERIFIED');
    assert.equal(r.batch_id, 'WS908-API-R1');
    assert.equal(r.original_result.conclusion, 'PARTIAL_COMPLETE');
    assert.equal(r.repair_report.decision, 'REPAIRED');
    assert.equal(r.repair_report.authorization.decision, 'NOT_GRANTED');
    assert.ok(fs.readFileSync(path.join(dir, 'wordcount.mjs'), 'utf8').includes('split(/\\s+/)'));
    assert.equal(fs.readFileSync(path.join(dir, 'out/report.txt'), 'utf8').trim(), 'words=5 lines=2');
    const backups = fs.readdirSync(path.join(dir, '.cai-repair'), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name === 'wordcount.mjs' && String(e.parentPath || '').includes(`${path.sep}backup`));
    assert.equal(backups.length, 1);
    assert.ok(fs.readFileSync(path.join(backups[0].parentPath, backups[0].name), 'utf8').includes("split(' ')"));
  } finally {
    if (saved !== undefined) process.env.NODE_TEST_CONTEXT = saved;
  }
});

test('WS908-E19 CLI repair: --adaptive-repair --repair-plan drives staged BATCH to verified fresh run', (t) => {
  const dir = tmp(t);
  const goal = seedWs908Wordcount(dir);
  fs.writeFileSync(path.join(dir, 'goal.md'), goal);
  fs.writeFileSync(path.join(dir, 'repair-plan.json'), JSON.stringify(WS908_PLAN));
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, [CLI, 'run', '--mode', 'batch', '--batch-id', 'WS908-CLI',
    '--goal-file', path.join(dir, 'goal.md'), '--workdir', dir, '--executor', 'shell',
    '--allow-command-prefix', 'mkdir', '--allow-command-prefix', 'node',
    '--allow-command-prefix', 'cat', '--allow-command-prefix', 'test',
    '--adaptive-repair', '--repair-plan', path.join(dir, 'repair-plan.json')], { encoding: 'utf8', env });
  assert.equal(run.status, 0, `${run.stdout || ''}\n${run.stderr || ''}`);
  assert.match(run.stdout, /MODE_RUN_RESULT .*"conclusion":"DONE_VERIFIED"/);
  assert.match(run.stdout, /"decision":"REPAIRED"/);
  assert.ok(fs.readFileSync(path.join(dir, 'wordcount.mjs'), 'utf8').includes('split(/\\s+/)'));
  assert.equal(fs.readFileSync(path.join(dir, 'out/report.txt'), 'utf8').trim(), 'words=5 lines=2');
});
