#!/usr/bin/env node
/**
 * WS623 first coding-assistant loop (offline, isolated, dry-run by default).
 *
 * Flow: validate a coding request -> analyse declared target files in the
 * repo (read-only, with SHA-256 evidence) -> emit a plan -> validate a
 * proposed unified diff against the declared files -> optionally apply it
 * ONLY inside an isolated copy of the tracked tree -> optionally run an
 * allowlisted test command inside that copy -> write a JSON report.
 *
 * Hard boundaries (unchanged from the MVP architecture):
 * - The origin repository is never written. Application happens solely in
 *   <workspace>/applied; merging anything back needs a separate Owner step.
 * - Direct mode invokes no coordinator and grants nothing (NOT_GRANTED,
 *   exactly like isolated submit/import). Optional --coordinator mode
 *   (WS632) instead submits the request to the existing isolated TaskBoard
 *   and runs the existing coordinator cycle with this loop as executor:
 *   the single authorizeDispatch gate runs first (default DENY, executor
 *   never called) and completion requires DF-3 evidence. No new
 *   coordinator/scheduler/queue/runner is created.
 * - Protected operational paths (canonical ledger, broker lock/wal,
 *   Governance Register, secrets) are refused as targets and never copied.
 * - Test execution is allowlist-only (npm run test:mvp, or node --test on
 *   in-repo .test.mjs files), shell-free, env-scrubbed, time-boxed.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { submitLocalTaskFile } from './local-task-submit.mjs';
import { runCoordinatorCycle } from './coordinator.mjs';
import { createCoordinatorModelExecutor } from './coordinator-model-executor.mjs';
import { defaultAuthorizeDispatch } from './controlled-executor.mjs';
import { TaskBoard } from './task-board.mjs';
import { checkPolicyDispatch, evaluateMeasuredAssignment, evaluateLocalLastResort, evaluateHostedAssignment, measureContextContent } from './local-resource-policy.mjs';
import { readAvailableRamMiB } from './local-resource-provider.mjs';
import { APPROVED_WRITABLE_DIR, assertBwrapAvailable, buildBwrapArgs, runSandboxedCommand } from './sandbox-profile.mjs';
import { appendExperiences, inspectExperienceStore, resolveExperienceMode, evaluateExperienceGate } from './adaptive-experience.mjs';

export const CODING_LOOP_SCHEMA = 'cai-coding-loop-report-v1';
const MAX_REQUEST_BYTES = 1_000_000;
const MAX_DIFF_BYTES = 65_536;
const MAX_FILES = 20;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const ALLOWED_REQUEST_FIELDS = new Set([
  'id', 'task_id', 'title', 'description', 'objective',
  'acceptance', 'acceptance_criteria', 'files', 'testCommand',
]);
const FORBIDDEN_REQUEST_FIELDS = new Set([
  'state', 'status', 'owner', 'lease_id', 'fencing_token', 'attempt_count',
  'checkpoint', 'evidence', 'authorization', 'decision', 'allow', 'approved',
  'dispatch', 'execute', 'provider', 'model', 'session', 'sessionId',
  'command', 'cmd', 'shell', 'script', 'scripts',
]);
const PROTECTED_BASENAMES = new Set(['TASK-LEDGER.json', 'CAI_WORK_032_OWNER_DECISION_REGISTER.md']);
const PROTECTED_RELS = new Set([
  'm0.5/approval-broker/src/lock.js',
  'm0.5/approval-broker/src/wal.js',
  'm0.5/project-control/lock.js',
  'm0.5/project-control/wal.js',
]);

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function shaFile(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function relPosix(root, abs) { return path.relative(root, abs).split(path.sep).join('/'); }
function isProtectedRel(rel) {
  const base = rel.split('/').pop();
  return PROTECTED_BASENAMES.has(base) || PROTECTED_RELS.has(rel)
    || rel.startsWith('secrets/') || rel.includes('/secrets/')
    || base.startsWith('.env');
}
function validateRelPath(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return 'EMPTY';
  if (rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return 'NOT_RELATIVE_POSIX';
  const parts = rel.split('/');
  if (parts.some((p) => p === '..' || p === '' || p === '.')) return 'PATH_TRAVERSAL_OR_EMPTY_SEGMENT';
  return null;
}
export function validateTestCommand(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim() || cmd.length > 500) return { ok: false, reason: 'TEST_COMMAND_INVALID' };
  if (/[\n\r;|&$`"'<>(){}*?~#!\\]/.test(cmd)) return { ok: false, reason: 'TEST_COMMAND_SHELL_META' };
  const trimmed = cmd.trim().replace(/\s+/g, ' ');
  if (trimmed === 'npm run test:mvp') return { ok: true, argv: ['npm', 'run', 'test:mvp'], kind: 'npm-test-mvp' };
  const m = trimmed.match(/^node --test((?: [A-Za-z0-9._/-]+\.test\.mjs)+)$/);
  if (!m) return { ok: false, reason: 'TEST_COMMAND_NOT_ALLOWLISTED' };
  const files = m[1].trim().split(' ');
  for (const f of files) {
    if (validateRelPath(f)) return { ok: false, reason: 'TEST_COMMAND_BAD_PATH', detail: f };
  }
  return { ok: true, argv: ['node', '--test', ...files], kind: 'node-test-files', files };
}
export function validateCodingRequest(input) {
  const errors = [];
  if (!isPlainObject(input)) return { ok: false, errors: ['request must be a JSON object'] };
  for (const k of Object.keys(input)) {
    if (FORBIDDEN_REQUEST_FIELDS.has(k)) errors.push(`forbidden field present: ${k}`);
    else if (!ALLOWED_REQUEST_FIELDS.has(k)) errors.push(`unknown field: ${k}`);
  }
  const title = input.title;
  if (typeof title !== 'string' || !title.trim() || title.length > 200) errors.push('title is required (<=200 chars)');
  const description = input.description ?? input.objective;
  if (typeof description !== 'string' || !description.trim() || description.length > 5000) errors.push('description is required (<=5000 chars)');
  const id = input.task_id ?? input.id;
  if (id !== undefined && (typeof id !== 'string' || !ID_RE.test(id))) errors.push('id/task_id has invalid format');
  const files = input.files;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) {
    errors.push(`files must be an array of 1..${MAX_FILES} relative paths`);
  } else {
    for (const f of files) {
      const bad = validateRelPath(f);
      if (bad) errors.push(`files entry invalid (${bad}): ${String(f)}`);
      else if (isProtectedRel(f)) errors.push(`files entry is a protected operational path: ${f}`);
    }
    if (new Set(files).size !== files.length) errors.push('files contains duplicates');
  }
  const tc = validateTestCommand(input.testCommand);
  if (!tc.ok) errors.push(`testCommand rejected (${tc.reason})${tc.detail ? `: ${tc.detail}` : ''}`);
  return {
    ok: errors.length === 0,
    errors,
    request: errors.length === 0 ? {
      id: id ?? null, title: title.trim(), description: description.trim(),
      acceptance: input.acceptance_criteria ?? input.acceptance ?? null,
      files: [...files], testCommand: input.testCommand.trim().replace(/\s+/g, ' '),
    } : null,
  };
}
export function parseUnifiedDiff(text) {
  const errors = [];
  if (typeof text !== 'string' || !text.trim()) return { ok: false, errors: ['diff is empty'], files: [] };
  if (text.length > MAX_DIFF_BYTES) errors.push('diff exceeds size limit');
  if (text.includes('\0')) errors.push('diff contains NUL bytes (binary unsupported)');
  const sections = text.split(/^diff --git /m).filter((s) => s.trim().length > 0);
  if (sections.length === 0 || sections.length > MAX_FILES) errors.push('diff must contain 1..20 file sections');
  const files = [];
  for (const sec of sections) {
    const lines = sec.split('\n');
    const minus = lines.find((l) => l.startsWith('--- '));
    const plus = lines.find((l) => l.startsWith('+++ '));
    if (!minus || !plus) { errors.push('file section missing ---/+++ headers'); continue; }
    const from = minus.slice(4).trim();
    const to = plus.slice(4).trim();
    if (from === '/dev/null' || to === '/dev/null') { errors.push('create/delete diffs are not supported (modify-only loop)'); continue; }
    const fm = from.match(/^a\/(.+)$/);
    const tm = to.match(/^b\/(.+)$/);
    if (!fm || !tm) { errors.push(`diff paths must be a/<rel> and b/<rel>: ${from} -> ${to}`); continue; }
    if (fm[1] !== tm[1]) { errors.push(`rename diffs are not supported: ${fm[1]} -> ${tm[1]}`); continue; }
    const rel = fm[1];
    const bad = validateRelPath(rel);
    if (bad) { errors.push(`diff path invalid (${bad}): ${rel}`); continue; }
    if (isProtectedRel(rel)) { errors.push(`diff touches protected operational path: ${rel}`); continue; }
    const hunks = lines.filter((l) => l.startsWith('@@')).length;
    if (hunks === 0) errors.push(`file section has no hunks: ${rel}`);
    files.push({ path: rel, hunks });
  }
  return { ok: errors.length === 0, errors, files };
}
// WS633/634: run an allowlisted test command inside the approved bwrap
// sandbox (source read-only, network disabled, fixed env). The node kind
// uses the approved node bind. The npm kind invokes npm-cli.js through
// node (usr/lib is already bound) plus minimal read-only file binds for
// sh (npm's run-script shell) and git (test suites that shell out to git);
// the sandbox profile itself is unchanged. No host fallback anywhere:
// any missing runtime piece fails closed with a coded reason.
const NPM_CLI_SANDBOX_PATH = '/usr/lib/node_modules/npm/bin/npm-cli.js';
function resolveNpmCliPath() {
  const candidates = [
    path.join(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
    NPM_CLI_SANDBOX_PATH,
    '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
  ];
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return path.resolve(c); } catch {}
  }
  return null;
}
// WS635: bind sources use /bin/sh (symlink to bash on the host) so the same
// binds also resolve when this code itself runs inside an outer sandbox
// (nested execution), where /usr/bin/bash may not be bound.
const NPM_EXTRA_BINDS = Object.freeze([
  Object.freeze({ source: '/bin/sh', dest: '/bin/sh' }),
  Object.freeze({ source: '/bin/sh', dest: '/usr/bin/sh' }),
  Object.freeze({ source: '/usr/bin/git', dest: '/usr/bin/git' }),
  Object.freeze({ source: '/usr/bin/bwrap', dest: '/usr/bin/bwrap' }),
  Object.freeze({ source: '/usr/bin/env', dest: '/usr/bin/env' }),
]);
function spawnBwrapWithExtraBinds(sourceDir, commandArgs, timeoutMs, extraBinds, { rwSource = false, npmCliPath = null } = {}) {
  const built = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '/usr/bin/node', commandArgs });
  if (!built.ok) return { ok: false, reason: built.reason, status: null, stdout: '', stderr: '' };
  const present = (extraBinds ?? []).filter((b) => { try { return fs.statSync(b.source).isFile(); } catch { return false; } });
  const flat = [];
  for (const b of present) flat.push('--ro-bind', b.source, b.dest);
  // Preserve npm's realpath-based module resolution for nested `npm` spawns.
  try { if (fs.statSync('/usr/lib64').isDirectory()) flat.push('--ro-bind', '/usr/lib64', '/usr/lib64'); } catch {}
  if (npmCliPath && npmCliPath !== NPM_CLI_SANDBOX_PATH) {
    flat.push('--dir', '/opt', '--ro-bind', path.dirname(path.dirname(npmCliPath)), '/opt/cai-npm');
  }
  try { flat.push('--ro-bind', fs.realpathSync(process.execPath), '/usr/bin/node'); } catch {}
  flat.push('--symlink', npmCliPath && npmCliPath !== NPM_CLI_SANDBOX_PATH ? '/opt/cai-npm/bin/npm-cli.js' : NPM_CLI_SANDBOX_PATH, '/usr/bin/npm');
  let args = [...built.args.slice(0, built.args.lastIndexOf('--')), ...flat, ...built.args.slice(built.args.lastIndexOf('--'))];
  if (rwSource) {
    // WS635: disposable copies/worktrees only — caller asserts the source
    // is throwaway. Swap exactly the source ro-bind for a rw bind.
    const si = args.indexOf(path.resolve(sourceDir));
    if (si > 0 && args[si - 1] === '--ro-bind') args[si - 1] = '--bind';
    else return { ok: false, reason: 'RW_BIND_NOT_FOUND', status: null, stdout: '', stderr: '' };
  }
  const r = spawnSync('bwrap', args, {
    cwd: built.policy.sourceDir, encoding: 'utf8', timeout: timeoutMs,
    env: { PATH: process.env.PATH || '/usr/bin:/bin' }, maxBuffer: 16 * 1024 * 1024,
  });
  if (r.error) return { ok: false, reason: 'SANDBOX_EXEC_ERROR', status: r.status ?? null, stdout: r.stdout || '', stderr: `${r.stderr || ''}\n${r.error.message || r.error}` };
  return { ok: r.status === 0, reason: r.status === 0 ? null : 'TESTS_FAILED', status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
export function runAllowlistedTests({ sourceDir, command, timeoutMs = 300000, rwSource = false } = {}) {
  const parsed = validateTestCommand(command);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, sandboxUsed: false, status: null, output: '' };
  fs.mkdirSync(APPROVED_WRITABLE_DIR, { recursive: true });
  const avail = assertBwrapAvailable();
  if (!avail.ok) return { ok: false, reason: avail.reason, sandboxUsed: false, status: null, output: String(avail.detail || '') };
  if (parsed.kind !== 'node-test-files') {
    const npmCliPath = resolveNpmCliPath();
    if (!npmCliPath) {
      return { ok: false, reason: 'NPM_CLI_NOT_FOUND', sandboxUsed: false, status: null, output: 'npm CLI not found beside node or in system locations; sandboxed npm execution is unavailable on this host' };
    }
    const r = spawnBwrapWithExtraBinds(sourceDir, [npmCliPath === NPM_CLI_SANDBOX_PATH ? NPM_CLI_SANDBOX_PATH : '/opt/cai-npm/bin/npm-cli.js', 'run', 'test:mvp'], timeoutMs, NPM_EXTRA_BINDS, { rwSource, npmCliPath });
    const output = `${r.stdout || ''}${r.stderr || ''}`;
    return { ok: r.ok === true && r.status === 0, reason: r.reason ?? null, sandboxUsed: true, status: r.status ?? null, output };
  }
  if (rwSource) {
    // WS635: disposable-copy execution — same extra-bind/RW path as npm kind.
    const r2 = spawnBwrapWithExtraBinds(sourceDir, ['--test', ...parsed.files], timeoutMs, [], { rwSource: true });
    return { ok: r2.ok === true && r2.status === 0, reason: r2.reason ?? null, sandboxUsed: true, status: r2.status ?? null, output: `${r2.stdout || ''}${r2.stderr || ''}` };
  }
  const r = runSandboxedCommand({
    sourceDir, writableDir: APPROVED_WRITABLE_DIR,
    command: '/usr/bin/node', commandArgs: ['--test', ...parsed.files],
    timeoutMs, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  const output = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error}` : ''}`;
  if (!r.ok && r.status === undefined) {
    return { ok: false, reason: r.reason || 'SANDBOX_EXEC_FAILED', sandboxUsed: true, status: null, output };
  }
  return { ok: r.ok === true && r.status === 0, reason: r.ok ? null : 'TESTS_FAILED', sandboxUsed: true, status: r.status ?? null, output };
}

export function scrubEnv(workspace) {
  const nodeDir = path.dirname(process.execPath);
  return {
    PATH: `${nodeDir}:/usr/bin:/bin`,
    HOME: path.join(workspace, 'home'),
    TMPDIR: path.join(workspace, 'tmp'),
    LANG: 'C.UTF-8',
  };
}
function runGit(args, cwd, env) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 60000, env });
}
function copyTrackedTree(root, dest, skipRel) {
  const copied = [];
  const skipped = [];
  const copyOne = (rel) => {
    if (skipRel(rel)) { skipped.push(rel); return; }
    const src = path.join(root, rel);
    const dst = path.join(dest, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    copied.push(rel);
  };
  const probe = spawnSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', timeout: 60000 });
  if (probe.status === 0 && probe.stdout.trim()) {
    for (const rel of probe.stdout.split('\0').filter(Boolean)) copyOne(rel);
  } else {
    const skipDirs = new Set(['.git', 'node_modules', '__pycache__']);
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        if (skipDirs.has(name) || name.includes('.bak-') || name.startsWith('.ws')) continue;
        const abs = path.join(dir, name);
        const st = fs.statSync(abs);
        if (st.isDirectory()) walk(abs);
        else if (st.isFile()) copyOne(relPosix(root, abs));
      }
    };
    walk(root);
  }
  return { copied, skipped };
}

export function runCodingLoop({ root, request, diffText = null, workspace, apply = false, runTests = false, timeoutMs = 300000 } = {}) {
  const stages = [];
  const fail = (stage, reason, detail = null) => {
    stages.push({ stage, ok: false, reason, detail });
    const authorization = { granted: false, decision: 'NOT_GRANTED' };
    // WS629 usability fix: early failures must carry a report object too,
    // otherwise the CLI summary lost stage/reason (printed `FAIL ERROR: null`).
    const report = { schema: CODING_LOOP_SCHEMA, ok: false, stages, authorization };
    return { ok: false, report, stages, authorization };
  };
  const rootAbs = path.resolve(root);
  const wsAbs = path.resolve(workspace);
  const wsRel = relPosix(rootAbs, wsAbs);
  if (wsRel === '' || !wsRel.startsWith('..')) {
    return fail('workspace', 'WORKSPACE_INSIDE_REPO', 'isolated workspace must be outside the repository');
  }
  const v = validateCodingRequest(request);
  if (!v.ok) return fail('validate-request', 'REQUEST_INVALID', v.errors);
  const req = v.request;
  stages.push({ stage: 'validate-request', ok: true, detail: { files: req.files, testCommand: req.testCommand } });

  // Analyse: declared files must exist in origin; record hashes (read-only).
  const analysis = [];
  for (const rel of req.files) {
    const abs = path.join(rootAbs, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return fail('analyse', 'TARGET_FILE_NOT_FOUND', rel);
    }
    analysis.push({ path: rel, sha256: shaFile(abs), bytes: fs.statSync(abs).size });
  }
  const tcFiles = validateTestCommand(req.testCommand).files ?? [];
  for (const rel of tcFiles) {
    if (!fs.existsSync(path.join(rootAbs, rel))) return fail('analyse', 'TEST_FILE_NOT_FOUND', rel);
  }
  stages.push({ stage: 'analyse', ok: true, detail: analysis });

  const plan = [
    `Modify ${req.files.length} declared file(s): ${req.files.join(', ')}`,
    'Validate the proposed unified diff touches only declared files',
    apply ? 'Apply the diff inside an isolated copy (origin untouched)' : 'Dry-run only: no application (pass --apply to apply in isolation)',
    runTests ? `Run allowlisted test command in the isolated copy: ${req.testCommand}` : 'No test execution requested',
    'Report evidence and wait for Owner approval before any origin change',
  ];
  stages.push({ stage: 'plan', ok: true, detail: plan });

  let parsed = null;
  if (diffText != null) {
    parsed = parseUnifiedDiff(diffText);
    if (!parsed.ok) return fail('validate-diff', 'DIFF_INVALID', parsed.errors);
    const declared = new Set(req.files);
    const undeclared = parsed.files.map((f) => f.path).filter((p) => !declared.has(p));
    if (undeclared.length) return fail('validate-diff', 'DIFF_UNDECLARED_FILE', undeclared);
    stages.push({ stage: 'validate-diff', ok: true, detail: parsed.files });
  } else {
    stages.push({ stage: 'validate-diff', ok: true, detail: 'no diff supplied (analysis/plan only)' });
  }

  const report = {
    schema: CODING_LOOP_SCHEMA,
    ok: true,
    request: req,
    analysis,
    plan,
    diff: parsed ? { files: parsed.files } : null,
    applied: null,
    tests: null,
    originUntouched: null,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'isolated copy only; applying to origin requires separate Owner approval' },
    stages,
  };
  if (!apply) {
    report.applied = { applied: false, reason: 'dry-run (pass --apply to apply inside an isolated copy)' };
    return { ok: true, report };
  }
  if (!parsed) return fail('apply', 'DIFF_REQUIRED', '--apply requires --diff');
  const appliedDir = path.join(wsAbs, 'applied');
  if (fs.existsSync(appliedDir)) return fail('apply', 'OUTPUT_ALREADY_EXISTS', appliedDir);
  fs.mkdirSync(path.join(wsAbs, 'home'), { recursive: true });
  fs.mkdirSync(path.join(wsAbs, 'tmp'), { recursive: true });
  fs.mkdirSync(appliedDir, { recursive: true });
  const env = scrubEnv(wsAbs);
  const { copied, skipped } = copyTrackedTree(rootAbs, appliedDir, (rel) => isProtectedRel(rel));
  const git = (args) => runGit(args, appliedDir, env);
  let r = git(['init', '-q']);
  if (r.status !== 0) return fail('apply', 'GIT_INIT_FAILED', r.stderr || r.stdout);
  git(['config', 'user.email', 'coding-loop@local']);
  git(['config', 'user.name', 'coding-loop']);
  r = git(['add', '-A']);
  if (r.status !== 0) return fail('apply', 'GIT_ADD_FAILED', r.stderr || r.stdout);
  r = git(['commit', '-qm', 'baseline (isolated copy)']);
  if (r.status !== 0) return fail('apply', 'GIT_COMMIT_FAILED', r.stderr || r.stdout);
  const patchPath = path.join(wsAbs, 'proposal.diff');
  fs.writeFileSync(patchPath, diffText.endsWith('\n') ? diffText : `${diffText}\n`);
  r = git(['apply', '--check', patchPath]);
  if (r.status !== 0) return fail('apply', 'PATCH_CHECK_FAILED', (r.stderr || r.stdout).trim());
  r = git(['apply', patchPath]);
  if (r.status !== 0) return fail('apply', 'PATCH_APPLY_FAILED', (r.stderr || r.stdout).trim());
  const after = req.files.map((rel) => ({ path: rel, sha256: shaFile(path.join(appliedDir, rel)) }));
  const stat = git(['diff', '--stat']);
  report.applied = {
    applied: true, dir: appliedDir, copiedCount: copied.length, skippedProtected: skipped,
    afterHashes: after, diffStat: (stat.stdout || '').trim(),
  };
  stages.push({ stage: 'apply', ok: true, detail: report.applied });
  report.originUntouched = req.files.every((rel, i) => shaFile(path.join(rootAbs, rel)) === analysis[i].sha256);
  stages.push({ stage: 'origin-untouched', ok: report.originUntouched, detail: report.originUntouched });

  if (runTests) {
    // WS633: sandboxed execution (fail-closed). The direct-mode test step
    // previously spawned on the host; it now goes through the approved
    // bwrap profile in the isolated copy. npm-kind commands fail closed
    // (see runAllowlistedTests) rather than falling back to the host.
    const parsedCmd = validateTestCommand(req.testCommand);
    const tr = runAllowlistedTests({ sourceDir: appliedDir, command: req.testCommand, timeoutMs, rwSource: true });
    const out = tr.output || '';
    const testOutPath = path.join(wsAbs, 'test-output.txt');
    fs.writeFileSync(testOutPath, out);
    const counts = {};
    for (const label of ['tests', 'pass', 'fail', 'skipped']) {
      const m = out.match(new RegExp(`(?:ℹ|#) ${label} (\\d+)`));
      counts[label] = m ? Number(m[1]) : null;
    }
    report.tests = {
      command: req.testCommand, kind: parsedCmd.kind,
      exitCode: tr.status, sandboxUsed: tr.sandboxUsed, sandboxReason: tr.reason ?? null,
      timedOut: /ETIMEDOUT|timeout/i.test(String(tr.reason || '')),
      counts, outputPath: testOutPath,
    };
    const testsOk = tr.ok === true && counts.fail === 0;
    stages.push({ stage: 'run-tests', ok: testsOk, ...(testsOk ? {} : { reason: tr.reason ?? 'TESTS_FAILED' }), detail: report.tests });
    report.ok = testsOk && report.originUntouched;
  }
  return { ok: report.ok, report };
}

// WS632 core integration: the coding loop as a coordinator executor.
// The executor runs ONLY after the coordinator's authorizeDispatch gate
// passes (default: DENY, executor never called). It reuses runCodingLoop
// verbatim (isolated copy + allowlisted tests) and translates its report
// into the coordinator result contract with hash-verified DF-3 evidence
// artifacts written inside the workspace (evidenceRoot containment).
export function createCodingExecutor({ root, request, diffText, workspace, runTests = true, timeoutMs = 300000 } = {}) {
  // WS633: attempt-scoped executor workspace (keyed by coordinator
  // requestId when present) so a retry after UNKNOWN/RELEASED never
  // collides with the previous attempt's applied copy.
  const execWsFor = (ctx) => {
    const rid = ctx?.requestId ? String(ctx.requestId).replace(/[^A-Za-z0-9._-]+/g, '-') : null;
    return path.join(path.resolve(workspace), rid ? `coding-executor-${rid}` : 'coding-executor');
  };
  return async function codingExecutor(task, lease, ctx = {}) {
    const expectedId = request?.id ?? request?.task_id ?? null;
    const taskId = task?.task_id ?? task?.id ?? null;
    if (expectedId && taskId && taskId !== expectedId) {
      return { ok: false, unknown: true, reason: 'CODING_TASK_MISMATCH', evidence: [], outputs: [] };
    }
    if (!diffText) {
      return { ok: false, unknown: true, reason: 'CODING_DIFF_REQUIRED', evidence: [], outputs: [] };
    }
    const execWs = execWsFor(ctx);
    const loopRes = runCodingLoop({ root, request, diffText, workspace: execWs, apply: true, runTests, timeoutMs });
    const loopReport = loopRes.report ?? null;
    const failedStage = [...(loopReport?.stages ?? [])].reverse().find((s) => !s.ok);
    if (!loopRes.ok) {
      if (failedStage?.stage === 'run-tests' || failedStage?.reason === 'TESTS_FAILED') {
        return { ok: false, unknown: false, reason: 'CODING_TESTS_FAILED', nextState: 'READY', evidence: [], outputs: [], note: 'see coding-executor/test-output.txt' };
      }
      return { ok: false, unknown: true, reason: failedStage?.reason ?? 'CODING_LOOP_FAILED', evidence: [], outputs: [] };
    }
    fs.mkdirSync(execWs, { recursive: true });
    const reportPath = path.join(execWs, 'report.json');
    fs.writeFileSync(reportPath, `${JSON.stringify(loopReport, null, 2)}\n`);
    const evidence = [{ path: reportPath, sha256: shaFile(reportPath) }];
    const testOut = path.join(execWs, 'test-output.txt');
    if (runTests && fs.existsSync(testOut)) evidence.push({ path: testOut, sha256: shaFile(testOut) });
    return {
      ok: true,
      version: 'cai-result-v1',
      evidence,
      outputs: [`applied:${(request.files ?? []).join(',')}`],
      note: 'coding-loop isolated apply+test via coordinator gate',
    };
  };
}

export async function runCodingCoordinatorCycle({
  root, request, diffText = null, workspace,
  authorizeDispatch = defaultAuthorizeDispatch,
  machine = 'MACBOX', owner = 'macbox-coordinator',
  runTests = true, timeoutMs = 300000,
  // WS657: optional Resource Policy dispatch (opt-in). When a
  // servingContext is supplied, the cycle is gated by
  // checkPolicyDispatch with scaffold+reserve accounting and the
  // coordinator backstop is set above the executor deadline.
  policyDispatch = null,
  // WS695: production compositions set this true; missing policyDispatch
  // then fails closed instead of silently running the legacy ungated path.
  requireDispatchPolicy = false,
  // WS677 coordinator outcomes (opt-in): append this cycle's outcome to the
  // shared bounded experience store after the coordinator verdict exists.
  // Recording only — never changes dispatch, verdict or authorization.
  experienceOpts = null,
} = {}) {
  const stages = [];
  const fail = (stage, reason, detail = null) => {
    stages.push({ stage, ok: false, reason, detail });
    return { ok: false, schema: 'cai-coding-coordinator-report-v1', stages, authorization: { granted: false, decision: 'NOT_GRANTED' } };
  };
  const rootAbs = path.resolve(root);
  const wsAbs = path.resolve(workspace);
  const wsRel = relPosix(rootAbs, wsAbs);
  if (wsRel === '' || !wsRel.startsWith('..')) return fail('workspace', 'WORKSPACE_INSIDE_REPO');
  const v = validateCodingRequest(request);
  if (!v.ok) return fail('validate-request', 'REQUEST_INVALID', v.errors);
  const req = { ...v.request };
  if (!req.id) {
    const digest = crypto.createHash('sha256')
      .update(Buffer.isBuffer(diffText) ? diffText : Buffer.from(String(diffText ?? ''), 'utf8'))
      .update(Buffer.from(req.title, 'utf8'))
      .digest('hex')
      .slice(0, 12)
      .toUpperCase();
    req.id = `CODING-${digest}`;
  }
  stages.push({ stage: 'validate-request', ok: true, detail: { id: req.id, files: req.files, testCommand: req.testCommand } });

  // Analyse first (read-only): declared files exist; capture before-hashes
  // as expected_hashes for the submitted board task.
  const expectedHashes = {};
  for (const rel of req.files) {
    const abs = path.join(rootAbs, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return fail('analyse', 'TARGET_FILE_NOT_FOUND', rel);
    expectedHashes[rel] = shaFile(abs);
  }
  stages.push({ stage: 'analyse', ok: true, detail: Object.entries(expectedHashes).map(([p, sha256]) => ({ path: p, sha256 })) });

  // WS657 Resource Policy gate (opt-in via policyDispatch): content
  // estimate from the declared files + diff, scaffold and output
  // reserve added by the gate. Failure here never submits anything.
  let policyGate = null;
  let effectiveTimeoutMs = timeoutMs;
  let execTimeoutMs = 0;
  if (requireDispatchPolicy === true && !policyDispatch) {
    return fail('policy-gate', 'DISPATCH_POLICY_REQUIRED', { requireDispatchPolicy: true });
  }
  if (policyDispatch) {
    const fileChars = req.files.reduce((n, rel) => {
      try { return n + fs.statSync(path.join(rootAbs, rel)).size; } catch { return n; }
    }, 0);
    const diffChars = diffText ? String(diffText).length : 0;
    const contentEstimate = Math.ceil((fileChars + diffChars) / 4) + 4096;
    // WS688: measured/hosted gates add scaffold+reserve themselves, so
    // they receive the raw content estimate (no double counting).
    const rawContentEstimate = Math.ceil((fileChars + diffChars) / 4);
    // WS692/693: actual context measured at dispatch from the real inputs
    // (declared files + diff + request text) via the shared conservative
    // estimator; invalid measurement -> NaN -> gate denies UNMEASURED.
    const measuredContent = measureContextContent({
      fileChars, diffChars,
      requestChars: String(req.title || '').length + String(req.description || '').length + String(req.acceptance || '').length,
    });
    const measuredContentTokens = measuredContent.ok ? measuredContent.contentTokens : NaN;
    // WS688 dispatch policy: a measured LOCAL model (modelId) is
    // last-resort only (<=8192 context, small tasks, memory gate);
    // a hostedRef goes through the FREE-billing gate. Neither present
    // keeps the historical WS657 policy gate below exactly.
    let measuredGate = null;
    if (policyDispatch.modelId) {
      const callerMem = Number(policyDispatch.memAvailableMiB);
      const memSample = Number.isFinite(callerMem) && callerMem > 0
        ? { ok: true, code: 'CALLER_SUPPLIED', memAvailableMiB: Math.floor(callerMem), source: 'caller' }
        : readAvailableRamMiB({ meminfoPath: policyDispatch.meminfoPath || undefined });
      measuredGate = {
        ...evaluateLocalLastResort({
          taskType: 'CODING', estimateTokens: rawContentEstimate, fileCount: req.files.length,
          checkpoint: policyDispatch.checkpoint ?? null,
          modelId: policyDispatch.modelId,
          requestedContext: Number(policyDispatch.servingContext) || undefined,
          memAvailableMiB: memSample.ok ? memSample.memAvailableMiB : undefined,
          reserveMiB: policyDispatch.reserveMiB,
          hasCleanPassForTask: policyDispatch.hasCleanPassForTask === true,
          measuredContentTokens,
          measuredProvenance: 'dispatch-site',
          complex: policyDispatch.complex === true,
          expectedRepairs: policyDispatch.expectedRepairs,
        }),
        memorySample: memSample,
      };
      if (!measuredGate.ok) return fail('measured-gate', measuredGate.code || measuredGate.reason || 'MEASURED_GATE_DENIED', measuredGate);
      policyGate = { ok: true, tier: measuredGate.tier, timeout_ms: measuredGate.timeout_ms, accounting: measuredGate.accounting, checkpoint_sha256: measuredGate.checkpoint_sha256, measured: measuredGate.measured };
      stages.push({ stage: 'measured-gate', ok: true, detail: { model: measuredGate.measured.modelId, context: measuredGate.measured.context, predicted_mib: measuredGate.measured.memory.predictedMiB, mem_source: memSample.source, mem_available_mib: memSample.memAvailableMiB } });
    } else if (policyDispatch.hostedRef) {
      const hostedGate = evaluateHostedAssignment({
        taskType: 'CODING', estimateTokens: rawContentEstimate, fileCount: req.files.length,
        checkpoint: policyDispatch.checkpoint ?? null,
        hosting: policyDispatch.hosting || {},
        model: { servingContext: Number(policyDispatch.servingContext) || 0, hasCleanPassForTask: policyDispatch.hasCleanPassForTask === true },
      });
      if (!hostedGate.ok) return fail('measured-gate', hostedGate.code || hostedGate.reason || 'HOSTED_GATE_DENIED', hostedGate);
      policyGate = { ...hostedGate, measured: { modelId: policyDispatch.hostedRef, context: Number(policyDispatch.servingContext) || 0, hostedCategory: hostedGate.hosted?.category } };
      stages.push({ stage: 'measured-gate', ok: true, detail: { model: policyDispatch.hostedRef, hosted_category: hostedGate.hosted?.category, code: hostedGate.code } });
    } else {
      policyGate = checkPolicyDispatch({
        taskType: 'CODING', estimateTokens: contentEstimate, fileCount: req.files.length,
        checkpoint: policyDispatch.checkpoint ?? null,
        model: {
          servingContext: Number(policyDispatch.servingContext) || 0,
          hasCleanPassForTask: policyDispatch.hasCleanPassForTask === true,
        },
      });
      if (!policyGate.ok) return fail('policy-gate', policyGate.reason, policyGate);
    }
    effectiveTimeoutMs = Math.min(Math.max(1, Number(policyGate.timeout_ms) || timeoutMs), timeoutMs);
    execTimeoutMs = effectiveTimeoutMs + 30000;
    stages.push({ stage: 'policy-gate', ok: true, detail: { tier: policyGate.tier, timeout_ms: policyGate.timeout_ms, effective_timeout_ms: effectiveTimeoutMs, exec_timeout_ms: execTimeoutMs, accounting: policyGate.accounting, checkpoint_sha256: policyGate.checkpoint_sha256, ...(policyGate.measured ? { measured_model: policyGate.measured.modelId, measured_context: policyGate.measured.context } : {}) } });
  }

  fs.mkdirSync(wsAbs, { recursive: true });
  const boardTask = {
    task_id: req.id,
    title: req.title,
    description: req.description,
    work_package: 'LOCAL-MVP',
    priority: 'P2',
    kind: 'coding',
    task_class: 'LIGHT',
    acceptance_criteria: req.acceptance ?? 'coding diff applied in isolation and allowlisted tests pass; evidence hash-verified',
    assigned_to: 'AUTO',
    dependencies: [],
    required_capabilities: [],
    required_tools: [],
    required_model_capabilities: [],
    resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
    estimated_duration_min: 5,
    estimated_duration_max: 30,
    files: [...req.files],
    expected_hashes: expectedHashes,
  };
  const tc = validateTestCommand(req.testCommand);
  if (tc.kind === 'node-test-files' && tc.files?.length === 1) boardTask.test_file = tc.files[0];
  const taskPath = path.join(wsAbs, 'coding-task.json');
  fs.writeFileSync(taskPath, `${JSON.stringify(boardTask, null, 2)}\n`);
  const sub = submitLocalTaskFile({ taskPath, workspacePath: wsAbs, cwd: rootAbs });
  if (!sub.ok) return fail('submit', sub.error?.code ?? 'SUBMIT_FAILED', sub.error?.message ?? null);
  const ledgerPath = sub.submission.ledger_path;
  stages.push({ stage: 'submit', ok: true, detail: { task_id: req.id, ledgerPath } });

  const codingExecutor = createCodingExecutor({ root: rootAbs, request: req, diffText, workspace: wsAbs, runTests, timeoutMs: effectiveTimeoutMs });
  // WS633: compose through the existing model-adapter/guarded-runtime path
  // (mutation mediation surface 5 + durable intent/result audit), with the
  // coding executor as the injected runtime. The coordinator's single
  // authorizeDispatch gate still runs first; sandbox config here satisfies
  // the guarded-runtime requirement (tests themselves run sandboxed too).
  const executor = createCoordinatorModelExecutor({
    runtimeExecutor: codingExecutor,
    sandbox: { enabled: true, required: true },
    intentAuditDir: path.join(wsAbs, 'intent-audit'),
  });
  const cycle = await runCoordinatorCycle({
    ledgerPath, machine, owner, ctx: {}, maxTasks: 1,
    executor, authorizeDispatch, evidenceRoot: wsAbs,
    execTimeoutMs,
  });
  const row = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === req.id) ?? null;
  const action = cycle.results?.[0]?.action ?? null;
  const outcome = action === 'DONE' ? 'DONE_VERIFIED'
    : action === 'DENY' ? 'DENIED'
    : action === 'UNKNOWN' ? 'UNKNOWN'
    : 'FAILED';
  // WS677: record the coordinator outcome into the shared experience store
  // (opt-in). DONE_VERIFIED is recorded as VERIFIED only with a real DF-3
  // evidence sha from the board row; otherwise it stays a REPORTED claim.
  let experience = null;
  // WS678 controlled rollout: an explicit mode gates this append (write).
  // No mode => LEGACY (WS675–677 semantics); OFF => the store is untouched.
  const loopModeInfo = experienceOpts?.store ? resolveExperienceMode(experienceOpts) : null;
  if (experienceOpts?.store && loopModeInfo?.mode === 'OFF') {
    experience = { ok: true, skipped: true, reason: 'MODE_OFF', mode: 'OFF', storeUntouched: true, authorization: { granted: false, decision: 'NOT_GRANTED' } };
    stages.push({ stage: 'experience-store', ok: true, detail: { skipped: true, reason: 'MODE_OFF' } });
  } else if (experienceOpts?.store) {
    try {
      const storePath = path.resolve(experienceOpts.store);
      const explicitMode = loopModeInfo.mode !== 'LEGACY';
      // Explicit modes: inspect first (read-only) and fail closed on a
      // BLOCKED store. LEGACY skips the pre-inspect so its behaviour and
      // report stay byte-identical to WS675–677.
      const gateHealth = explicitMode ? inspectExperienceStore(storePath, { limit: experienceOpts.limit }) : null;
      const loopGate = evaluateExperienceGate(loopModeInfo, gateHealth);
      if (!loopGate.write) {
        experience = { ok: false, reason: loopGate.reason, mode: loopModeInfo.mode, gate: loopGate, health: gateHealth, authorization: { granted: false, decision: 'NOT_GRANTED' } };
        stages.push({ stage: 'experience-store', ok: false, detail: { reason: loopGate.reason, mode: loopModeInfo.mode } });
      } else {
        const evidenceSha256 = (Array.isArray(row?.evidence) ? row.evidence : [])
          .map((e) => e?.sha256)
          .find((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) || null;
        const expOutcome = outcome === 'DONE_VERIFIED' ? (evidenceSha256 ? 'DONE_VERIFIED' : 'COMPLETED')
          : outcome === 'FAILED' ? 'FAILED' : 'UNKNOWN';
        const persisted = appendExperiences(storePath, [{
          taskType: 'CODING', modelRef: experienceOpts.modelRef || null, capabilities: [],
          outcome: expOutcome, evidenceSha256, at: experienceOpts.nowIso || null,
          source: 'coding-coordinator',
        }], { limit: experienceOpts.limit, nowIso: experienceOpts.nowIso || null });
        experience = {
          ok: persisted.ok, reason: persisted.reason || null,
          appended: persisted.appended, duplicates: persisted.duplicates,
          health: inspectExperienceStore(storePath, { limit: experienceOpts.limit }),
          authorization: { granted: false, decision: 'NOT_GRANTED' },
          ...(explicitMode ? { mode: loopModeInfo.mode, gate: loopGate } : {}),
        };
        stages.push({ stage: 'experience-store', ok: persisted.ok, detail: { appended: persisted.appended, duplicates: persisted.duplicates, outcome: expOutcome } });
      }
    } catch (e) {
      experience = { ok: false, error: String(e?.message || e).slice(0, 200), authorization: { granted: false, decision: 'NOT_GRANTED' } };
      stages.push({ stage: 'experience-store', ok: false, detail: { error: experience.error } });
    }
  }
  const report = {
    schema: 'cai-coding-coordinator-report-v1',
    ok: outcome === 'DONE_VERIFIED' || outcome === 'DENIED',
    outcome,
    taskId: req.id,
    submission: sub.submission,
    cycle,
    task: row ? { task_id: row.task_id, state: row.state, evidence: row.evidence ?? [], history: (row.history ?? []).map((h) => h.event) } : null,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'coordinator gate is the only dispatch authority; CLI defaults to DENY (AUTHORIZATION_NOT_CONFIGURED)' },
    stages: [...stages, { stage: 'coordinator-cycle', ok: true, detail: { action, outcome } }],
    ...(experience ? { experience } : {}),
  };
  try { fs.writeFileSync(path.join(wsAbs, 'coordinator-report.json'), `${JSON.stringify(report, null, 2)}\n`); } catch { /* returned report is authoritative */ }
  return { ok: report.ok, report };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/local-coding-loop.mjs --request <coding-request.json> --workspace <isolated-dir> [--root <repo>] [--diff <proposal.diff>] [--apply] [--run-tests] [--coordinator] [--json]',
    '  Dry-run by default: validates request, analyses declared files, emits a plan,',
    '  and (with --diff) validates the patch. --apply writes ONLY to <workspace>/applied.',
    '  --run-tests additionally runs the allowlisted testCommand inside that copy.',
    '  --coordinator (WS632): submit to the isolated TaskBoard and run the existing',
    '  coordinator cycle with this loop as executor (default authorizer DENY: nothing',
    '  executes; completion requires DF-3 evidence). Requires --diff.',
    '  Exit 0 = stage(s) OK, 1 = validation/apply/test failure, 2 = usage error.',
  ].join('\n'));
}
async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const root = path.resolve(get('--root') ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'));
  const requestPath = get('--request');
  const workspace = get('--workspace');
  const diffPath = get('--diff');
  if (!requestPath || !workspace || argv.includes('--help')) { usage(); return argv.includes('--help') ? 0 : 2; }
  let request;
  try {
    const raw = fs.readFileSync(requestPath, 'utf8');
    if (raw.length > MAX_REQUEST_BYTES) throw new Error('request exceeds size limit');
    request = JSON.parse(raw);
  } catch (e) {
    console.log(`LOCAL_CODING_LOOP: FAIL REQUEST_UNREADABLE: ${String(e.message || e).slice(0, 200)}`);
    return 1;
  }
  let diffText = null;
  if (diffPath) {
    try { diffText = fs.readFileSync(diffPath, 'utf8'); }
    catch (e) { console.log(`LOCAL_CODING_LOOP: FAIL DIFF_NOT_FOUND: ${diffPath}`); return 1; }
  }
  if (argv.includes('--coordinator')) {
    if (!diffText) { console.log('LOCAL_CODING_LOOP: FAIL DIFF_REQUIRED: --coordinator requires --diff'); return 1; }
    const res = await runCodingCoordinatorCycle({
      root, request, diffText, workspace: path.resolve(workspace),
      runTests: argv.includes('--run-tests'),
    });
    const full = res.report ?? { schema: 'cai-coding-coordinator-report-v1', ok: false, stages: [] };
    if (argv.includes('--json')) console.log(JSON.stringify(full, null, 2));
    else if (res.ok) console.log(`LOCAL_CODING_LOOP: COORDINATOR ${full.outcome} task=${full.taskId} state=${full.task?.state ?? 'n/a'}`);
    else {
      const bad = [...(full.stages ?? [])].reverse().find((s) => !s.ok);
      console.log(`LOCAL_CODING_LOOP: FAIL ${bad?.reason ?? 'ERROR'}: ${JSON.stringify(bad?.detail ?? null).slice(0, 300)}`);
    }
    return res.ok ? 0 : 1;
  }
  const { ok, report } = runCodingLoop({
    root, request, diffText, workspace: path.resolve(workspace),
    apply: argv.includes('--apply'), runTests: argv.includes('--run-tests'),
  });
  const full = report ?? { schema: CODING_LOOP_SCHEMA, ok: false, stages: [] };
  try {
    const wsAbs = path.resolve(workspace);
    const wsRel = relPosix(root, wsAbs);
    if (wsRel !== '' && wsRel.startsWith('..')) {
      fs.mkdirSync(wsAbs, { recursive: true });
      const plan = { schema: CODING_LOOP_SCHEMA, plan: full.plan ?? [], analysis: full.analysis ?? [] };
      fs.writeFileSync(path.join(wsAbs, 'plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
      fs.writeFileSync(path.join(wsAbs, 'report.json'), `${JSON.stringify(full, null, 2)}\n`);
    }
  } catch { /* report already printed below; workspace write is best-effort on failure paths */ }
  if (argv.includes('--json')) {
    console.log(JSON.stringify(full, null, 2));
  } else if (ok) {
    console.log(`LOCAL_CODING_LOOP: ${full.applied?.applied ? 'APPLIED' : 'DRY-RUN OK'} (isolated workspace only; origin untouched: ${full.originUntouched ?? 'n/a (dry-run)'})`);
    for (const s of full.stages) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.stage}`);
    if (full.tests) console.log(`  tests: exit=${full.tests.exitCode} counts=${JSON.stringify(full.tests.counts)}`);
  } else {
    const bad = [...full.stages].reverse().find((s) => !s.ok);
    console.log(`LOCAL_CODING_LOOP: FAIL ${bad?.reason ?? 'ERROR'}: ${JSON.stringify(bad?.detail ?? null).slice(0, 300)}`);
  }
  return ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
