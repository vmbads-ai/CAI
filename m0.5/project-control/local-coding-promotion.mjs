#!/usr/bin/env node
/**
 * WS624 owner-approved isolated promotion for the coding loop (WS623).
 *
 * Two steps, both operating only on an isolated workspace produced by
 * local-coding-loop.mjs (report.json + proposal.diff + applied/):
 *
 * 1. `package` — freeze a review package: task id, source commit (origin
 *    HEAD now), proposal diff hash, per-file before/after hashes from the
 *    loop report, and the loop's test evidence. The package carries an
 *    evidence hash over its canonical JSON; any later edit breaks it.
 * 2. `promote` — verify package integrity, verify a SEPARATE Owner
 *    approval document bound to (task_id, package_hash, source_commit)
 *    with an expiry, refuse replays via a consumed-hash ledger in the
 *    workspace, check the source commit has not moved, apply the exact
 *    approved diff in a fresh git worktree on a dedicated branch, re-run
 *    the allowlisted tests there, commit on that branch only, and emit a
 *    PR-ready report. The origin branch (master) is never touched and
 *    nothing is pushed; merging stays an Owner decision.
 *
 * Reuses local-coding-loop.mjs (test-command allowlist, env scrubbing).
 * No coordinator/queue/scheduler is created; ApprovalBroker production
 * state is not touched; authorization here is a local approval document
 * verified by hash binding, NOT a production ALLOW (DF-1 stays OFF).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateTestCommand, runAllowlistedTests, scrubEnv, CODING_LOOP_SCHEMA } from './local-coding-loop.mjs';

export const REVIEW_PACKAGE_SCHEMA = 'cai-coding-review-package-v1';
export const APPROVAL_SCHEMA = 'cai-coding-approval-v1';
export const PROMOTION_REPORT_SCHEMA = 'cai-coding-promotion-report-v1';
const MAX_PACKAGE_BYTES = 1_000_000;

function sha256Hex(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function shaFile(p) { return sha256Hex(fs.readFileSync(p)); }
function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
}
export function evidenceHashOf(pkg) {
  const { evidenceHash, ...rest } = pkg;
  return sha256Hex(canonicalJson(rest));
}
function git(args, cwd, env, timeout = 120000) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', timeout, env });
}
function gitHead(root, env) {
  const r = git(['-C', root, 'rev-parse', 'HEAD'], root, env, 30000);
  return r.status === 0 ? r.stdout.trim() : null;
}
function relPosix(root, abs) { return path.relative(root, abs).split(path.sep).join('/'); }

export function buildReviewPackage({ root, workspace }) {
  const rootAbs = path.resolve(root);
  const wsAbs = path.resolve(workspace);
  const env = scrubEnv(wsAbs);
  const reportPath = path.join(wsAbs, 'report.json');
  const diffPath = path.join(wsAbs, 'proposal.diff');
  if (!fs.existsSync(reportPath)) return { ok: false, reason: 'REPORT_NOT_FOUND', detail: reportPath };
  if (!fs.existsSync(diffPath)) return { ok: false, reason: 'DIFF_NOT_FOUND', detail: diffPath };
  let report;
  try { report = JSON.parse(fs.readFileSync(reportPath, 'utf8')); }
  catch (e) { return { ok: false, reason: 'REPORT_INVALID_JSON', detail: String(e.message || e) }; }
  if (report.schema !== CODING_LOOP_SCHEMA || report.ok !== true || report.applied?.applied !== true) {
    return { ok: false, reason: 'REPORT_NOT_PROMOTABLE', detail: 'coding loop report must be schema-ok with applied=true' };
  }
  const taskId = report.request?.id ?? report.request?.task_id;
  if (!taskId || typeof taskId !== 'string') return { ok: false, reason: 'TASK_ID_MISSING' };
  const sourceCommit = gitHead(rootAbs, env);
  if (!sourceCommit) return { ok: false, reason: 'SOURCE_HEAD_UNREADABLE' };
  const afterByPath = new Map((report.applied.afterHashes ?? []).map((f) => [f.path, f.sha256]));
  const files = (report.analysis ?? []).map((a) => ({
    path: a.path, beforeHash: a.sha256, afterHash: afterByPath.get(a.path) ?? null,
  }));
  if (files.some((f) => !f.afterHash)) return { ok: false, reason: 'PACKAGE_INCOMPLETE', detail: 'missing after-hash for a declared file' };
  const testOutputPath = report.tests?.outputPath;
  const pkg = {
    schema: REVIEW_PACKAGE_SCHEMA,
    taskId,
    sourceCommit,
    diffHash: shaFile(diffPath),
    files,
    testReport: {
      command: report.tests?.command ?? null,
      exitCode: report.tests?.exitCode ?? null,
      counts: report.tests?.counts ?? null,
      outputHash: testOutputPath && fs.existsSync(testOutputPath) ? shaFile(testOutputPath) : null,
    },
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'package is a proposal until an Owner approval document binds to its evidence hash' },
  };
  pkg.evidenceHash = evidenceHashOf(pkg);
  return { ok: true, package: pkg };
}

export function validateApprovalDocument(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, reason: 'APPROVAL_NOT_OBJECT' };
  const allowed = new Set(['schema', 'task_id', 'package_hash', 'source_commit', 'approved_by', 'expires_at']);
  for (const k of Object.keys(doc)) if (!allowed.has(k)) return { ok: false, reason: 'APPROVAL_UNKNOWN_FIELD', detail: k };
  if (doc.schema !== APPROVAL_SCHEMA) return { ok: false, reason: 'APPROVAL_SCHEMA_MISMATCH' };
  if (typeof doc.task_id !== 'string' || !doc.task_id) return { ok: false, reason: 'APPROVAL_TASK_MISSING' };
  if (typeof doc.package_hash !== 'string' || !/^[a-f0-9]{64}$/.test(doc.package_hash)) return { ok: false, reason: 'APPROVAL_HASH_MALFORMED' };
  if (typeof doc.source_commit !== 'string' || !/^[a-f0-9]{40}$/.test(doc.source_commit)) return { ok: false, reason: 'APPROVAL_SOURCE_MALFORMED' };
  if (typeof doc.approved_by !== 'string' || !doc.approved_by.trim()) return { ok: false, reason: 'APPROVAL_APPROVER_MISSING' };
  const exp = Date.parse(doc.expires_at ?? '');
  if (!Number.isFinite(exp)) return { ok: false, reason: 'APPROVAL_EXPIRY_MALFORMED' };
  return { ok: true, expiresAtMs: exp };
}

function consumedPath(wsAbs) { return path.join(wsAbs, 'promotion-consumed.json'); }
function loadConsumed(wsAbs) {
  const p = consumedPath(wsAbs);
  if (!fs.existsSync(p)) return [];
  try {
    const v = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(v.consumedHashes) ? v.consumedHashes : null;
  } catch { return null; }
}
function consumeApproval(wsAbs, packageHash) {
  const p = consumedPath(wsAbs);
  const prev = loadConsumed(wsAbs) ?? [];
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ consumedHashes: [...prev, packageHash] }, null, 2)}\n`);
  fs.renameSync(tmp, p);
}

export function promote({
  root, workspace, approvalPath, runTests = true, nowMs = Date.now(), timeoutMs = 300000,
} = {}) {
  const stages = [];
  const deny = (stage, reason, detail = null) => {
    stages.push({ stage, ok: false, reason, detail });
    return { ok: false, schema: PROMOTION_REPORT_SCHEMA, stages, authorization: { granted: false, decision: 'NOT_GRANTED' } };
  };
  const rootAbs = path.resolve(root);
  const wsAbs = path.resolve(workspace);
  const wsRel = relPosix(rootAbs, wsAbs);
  if (wsRel === '' || !wsRel.startsWith('..')) return deny('workspace', 'WORKSPACE_INSIDE_REPO');
  const env = scrubEnv(wsAbs);

  // 1) Load + integrity-check the frozen review package.
  const pkgPath = path.join(wsAbs, 'review-package.json');
  if (!fs.existsSync(pkgPath)) return deny('load-package', 'PACKAGE_NOT_FOUND', pkgPath);
  let pkg;
  try {
    const raw = fs.readFileSync(pkgPath, 'utf8');
    if (raw.length > MAX_PACKAGE_BYTES) return deny('load-package', 'PACKAGE_TOO_LARGE');
    pkg = JSON.parse(raw);
  } catch (e) { return deny('load-package', 'PACKAGE_INVALID_JSON', String(e.message || e).slice(0, 200)); }
  if (pkg.schema !== REVIEW_PACKAGE_SCHEMA) return deny('load-package', 'PACKAGE_SCHEMA_MISMATCH');
  if (!pkg.evidenceHash || evidenceHashOf(pkg) !== pkg.evidenceHash) {
    return deny('package-integrity', 'PACKAGE_TAMPERED', 'evidence hash mismatch');
  }
  stages.push({ stage: 'package-integrity', ok: true, detail: { taskId: pkg.taskId, evidenceHash: pkg.evidenceHash } });

  // 2) Approval document: separate file, bound to task+package+source, unexpired, unreplayed.
  if (!approvalPath || !fs.existsSync(approvalPath)) return deny('approval', 'APPROVAL_NOT_FOUND', approvalPath ?? null);
  let approval;
  try { approval = JSON.parse(fs.readFileSync(approvalPath, 'utf8')); }
  catch (e) { return deny('approval', 'APPROVAL_INVALID_JSON', String(e.message || e).slice(0, 200)); }
  const av = validateApprovalDocument(approval);
  if (!av.ok) return deny('approval', av.reason, av.detail ?? null);
  if (approval.task_id !== pkg.taskId) return deny('approval', 'APPROVAL_TASK_MISMATCH', approval.task_id);
  if (approval.package_hash !== pkg.evidenceHash) return deny('approval', 'APPROVAL_HASH_MISMATCH', 'approval is bound to a different package/diff');
  if (approval.source_commit !== pkg.sourceCommit) return deny('approval', 'APPROVAL_SOURCE_MISMATCH');
  if (nowMs > av.expiresAtMs) return deny('approval', 'APPROVAL_EXPIRED', approval.expires_at);
  const consumed = loadConsumed(wsAbs);
  if (consumed === null) return deny('approval', 'CONSUMED_STATE_CORRUPT');
  if (consumed.includes(pkg.evidenceHash)) return deny('approval', 'APPROVAL_REPLAYED', 'this package hash was already consumed');
  stages.push({ stage: 'approval', ok: true, detail: { approved_by: approval.approved_by } });

  // 3) Source commit must not have moved since packaging.
  const headNow = gitHead(rootAbs, env);
  if (headNow !== pkg.sourceCommit) {
    return deny('source-check', 'SOURCE_COMMIT_CHANGED', { packaged: pkg.sourceCommit, current: headNow });
  }
  // 4) The exact approved diff bytes must still be present.
  const diffPath = path.join(wsAbs, 'proposal.diff');
  if (!fs.existsSync(diffPath)) return deny('diff-check', 'DIFF_NOT_FOUND');
  if (shaFile(diffPath) !== pkg.diffHash) return deny('diff-check', 'DIFF_HASH_MISMATCH', 'proposal.diff changed after approval');
  stages.push({ stage: 'source-and-diff', ok: true, detail: { sourceCommit: pkg.sourceCommit, diffHash: pkg.diffHash } });

  // 5) Consume the approval BEFORE any mutation (a failed promotion still burns it).
  consumeApproval(wsAbs, pkg.evidenceHash);
  stages.push({ stage: 'approval-consumed', ok: true });

  // 6) Isolated worktree on a dedicated branch; origin branches untouched.
  const branch = `coding-promotion/${pkg.taskId.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`;
  const worktreeDir = path.join(wsAbs, 'promotion-worktree');
  if (fs.existsSync(worktreeDir)) return deny('worktree', 'WORKTREE_ERROR', 'promotion worktree already exists');
  let r = git(['-C', rootAbs, 'worktree', 'add', '-b', branch, worktreeDir, pkg.sourceCommit], rootAbs, env);
  if (r.status !== 0) return deny('worktree', 'WORKTREE_ERROR', (r.stderr || r.stdout || '').trim().slice(0, 300));
  const gitWt = (args, timeout = 120000) => git(args, worktreeDir, env, timeout);
  r = gitWt(['apply', '--check', diffPath]);
  if (r.status !== 0) return deny('apply', 'PATCH_CHECK_FAILED', (r.stderr || r.stdout || '').trim().slice(0, 300));
  r = gitWt(['apply', diffPath]);
  if (r.status !== 0) return deny('apply', 'PATCH_APPLY_FAILED', (r.stderr || r.stdout || '').trim().slice(0, 300));
  for (const f of pkg.files) {
    const abs = path.join(worktreeDir, f.path);
    if (!fs.existsSync(abs) || shaFile(abs) !== f.afterHash) {
      return deny('apply', 'APPLIED_HASH_MISMATCH', f.path);
    }
  }
  stages.push({ stage: 'apply', ok: true, detail: { branch, worktreeDir } });

  // 7) Re-run the package's allowlisted tests inside the worktree.
  let testResult = null;
  if (runTests) {
    const cmd = pkg.testReport?.command;
    const parsed = cmd ? validateTestCommand(cmd) : { ok: false };
    if (!parsed.ok) return deny('run-tests', 'TEST_COMMAND_NOT_ALLOWLISTED', cmd ?? null);
    // WS633: retest runs under the same approved bwrap sandbox as the
    // coding executor (fail-closed for the npm kind; see runAllowlistedTests).
    const tr = runAllowlistedTests({ sourceDir: worktreeDir, command: cmd, timeoutMs, rwSource: true });
    const out = tr.output || '';
    const counts = {};
    for (const label of ['tests', 'pass', 'fail', 'skipped']) {
      const m = out.match(new RegExp(`(?:ℹ|#) ${label} (\\d+)`));
      counts[label] = m ? Number(m[1]) : null;
    }
    testResult = { command: cmd, exitCode: tr.status, sandboxUsed: tr.sandboxUsed, sandboxReason: tr.reason ?? null, counts };
    const testOutPath = path.join(wsAbs, 'promotion-test-output.txt');
    fs.writeFileSync(testOutPath, out);
    testResult.outputPath = testOutPath;
    if (tr.status !== 0 || counts.fail !== 0) {
      return { ok: false, schema: PROMOTION_REPORT_SCHEMA, stages: [...stages, { stage: 'run-tests', ok: false, reason: 'TESTS_FAILED', detail: testResult }], authorization: { granted: false, decision: 'NOT_GRANTED' }, promotion: { branch, worktreeDir, committed: false, tests: testResult } };
    }
    stages.push({ stage: 'run-tests', ok: true, detail: testResult });
  }

  // 8) Commit on the promotion branch only (never master, never pushed).
  gitWt(['config', 'user.email', 'coding-promotion@local']);
  gitWt(['config', 'user.name', 'coding-promotion']);
  r = gitWt(['add', '-A']);
  if (r.status !== 0) return deny('commit', 'PROMOTION_COMMIT_FAILED', (r.stderr || '').trim().slice(0, 300));
  r = gitWt(['commit', '-qm', `Promote ${pkg.taskId} (approved package ${pkg.evidenceHash.slice(0, 12)})`]);
  if (r.status !== 0) return deny('commit', 'PROMOTION_COMMIT_FAILED', (r.stderr || '').trim().slice(0, 300));
  const promotionCommit = gitWt(['rev-parse', 'HEAD']).stdout.trim();
  const originHead = gitHead(rootAbs, env);
  const promotion = {
    branch, worktreeDir, promotionCommit, committed: true,
    originHeadUnchanged: originHead === pkg.sourceCommit,
    tests: testResult,
  };
  stages.push({ stage: 'commit', ok: true, detail: promotion });
  return {
    ok: promotion.originHeadUnchanged,
    schema: PROMOTION_REPORT_SCHEMA,
    taskId: pkg.taskId,
    packageHash: pkg.evidenceHash,
    promotion,
    stages,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'promotion branch only; merging to master remains a separate Owner decision' },
  };
}

function usage() {
  console.log([
    'Usage:',
    '  node m0.5/project-control/local-coding-promotion.mjs package --workspace <ws> [--root <repo>]',
    '  node m0.5/project-control/local-coding-promotion.mjs promote --workspace <ws> --approval <approval.json> [--root <repo>] [--json]',
    '  package: freeze review-package.json from a coding-loop workspace (report.json + proposal.diff).',
    '  promote: verify package + Owner approval (hash-bound, expiring, single-use), apply the exact',
    '           approved diff in an isolated git worktree branch, re-run allowlisted tests, commit there.',
    '           Origin branches are never modified and nothing is pushed.',
    '  Exit 0 = ok, 1 = DENY/failure, 2 = usage error.',
  ].join('\n'));
}
function main(argv) {
  const cmd = argv[0];
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (!['package', 'promote'].includes(cmd) || !get('--workspace') || argv.includes('--help') || (cmd === 'promote' && !get('--approval'))) {
    usage();
    return argv.includes('--help') ? 0 : 2;
  }
  const root = path.resolve(get('--root') ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'));
  const workspace = path.resolve(get('--workspace'));
  if (cmd === 'package') {
    const built = buildReviewPackage({ root, workspace });
    if (!built.ok) { console.log(`LOCAL_CODING_PROMOTION: FAIL ${built.reason}: ${JSON.stringify(built.detail ?? null).slice(0, 300)}`); return 1; }
    fs.writeFileSync(path.join(workspace, 'review-package.json'), `${JSON.stringify(built.package, null, 2)}\n`);
    console.log(`LOCAL_CODING_PROMOTION: PACKAGE OK task=${built.package.taskId} evidenceHash=${built.package.evidenceHash}`);
    return 0;
  }
  const result = promote({ root, workspace, approvalPath: path.resolve(get('--approval')) });
  try { fs.writeFileSync(path.join(workspace, 'promotion-report.json'), `${JSON.stringify(result, null, 2)}\n`); } catch { /* printed report is authoritative */ }
  if (argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) console.log(`LOCAL_CODING_PROMOTION: PROMOTED branch=${result.promotion.branch} commit=${result.promotion.promotionCommit}`);
  else {
    const bad = [...(result.stages ?? [])].reverse().find((s) => !s.ok);
    console.log(`LOCAL_CODING_PROMOTION: DENY ${bad?.reason ?? 'ERROR'}: ${JSON.stringify(bad?.detail ?? null).slice(0, 300)}`);
  }
  return result.ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
