// CAI-WORK-701 (WS-C) — batch execution engine.
//
// Runs a planned batch ledger (see batch-ledger.mjs) to completion on top
// of TaskBoard: dependency-ordered waves, bounded parallelism, per-task
// leases with heartbeat, fail-closed timeouts, bounded retries with
// persisted backoff (next_attempt_at), stale-lease recovery at start, and
// an honest verifyBatch() conclusion. Evidence is real: a task completes
// only with checksum-verified artifacts (validateCompletionResult, WS700).
//
// Executor contract:
//   executor(task, { signal, lease }) ->
//     { ok:true, evidence:[{path,sha256}], outputs?, note? }   verified completion
//     { ok:false, reason, blocked?:true, unknown?:true }       release path
//   Throwing is treated as { ok:false, reason:<message> }.
// Claiming/attempts/leases/fencing all reuse TaskBoard — no second engine.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { openBatchBoard, reconcileBatch, verifyBatch } from './batch-ledger.mjs';
import { validateCompletionResult, RESULT_SCHEMA_VERSION } from './result-schema.mjs';
import { appendLog, nowIso } from './fs-util.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

export function batchEventsPath(ledgerPath) {
  return ledgerPath + '.events.jsonl';
}

function logEvent(ledgerPath, entry) {
  try { appendLog(batchEventsPath(ledgerPath), entry); } catch { /* events are best-effort; ledger is truth */ }
}

function mutateTask(board, taskId, fn) {
  return board.withLock(() => {
    const ledger = board.load();
    const t = ledger.tasks.find((x) => x.task_id === taskId);
    if (!t) return { ok: false };
    fn(t);
    board.save(ledger);
    return { ok: true, task: t };
  });
}

function fsyncDirectory(dir) {
  let fd = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch { /* best-effort */ }
  finally { if (fd !== null) { try { fs.closeSync(fd); } catch {} } }
}

/**
 * WS777 fenced publish: copy staged executor outputs to their final
 * workspace paths via temp-file + rename (per-file atomic), fsyncing the
 * file and its directory. The caller MUST have re-verified the lease
 * fence (heartbeat) immediately before calling this — publishing is the
 * commit point of a staged result.
 */
/** WS785 P-D: sweep stale `.publish-*` temps for the given targets.
 * Safe only under the board lock (publishIfFenced): every publisher holds
 * the lock while its temp exists, so any temp visible under the lock is
 * debris from a crashed process, never a live copy. */
function cleanupStalePublishTemps(staged, root) {
  for (const e of staged) {
    const dst = path.join(root, e.finalPath);
    const dir = path.dirname(dst);
    const prefix = `${path.basename(dst)}.publish-`;
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.startsWith(prefix)) continue;
      try { fs.rmSync(path.join(dir, n), { force: true }); } catch { /* best-effort */ }
    }
  }
}
// WS793-C publication metadata: copyFileSync creates destinations with
// default modes, silently dropping the source mode bits (e.g. executable
// staged outputs would lose +x). Preserve mode bits across publish,
// backup and rollback copies. mtime deliberately becomes publish time
// (the publication instant), not the staging instant.
// WS794 permission policy: special bits (setuid/setgid/sticky) are
// STRIPPED when untrusted staged output crosses into the workspace
// (stripSpecial) — an executor must never plant privileged modes.
// Backup copies and rollback restores preserve the full mode of the
// pre-existing destination file: those bits predate the publish and
// rollback must restore the exact prior state, introducing nothing new.
function preserveMode(srcAbs, dstAbs, { stripSpecial = false } = {}) {
  try {
    const m = fs.statSync(srcAbs).mode & 0o7777;
    fs.chmodSync(dstAbs, stripSpecial ? (m & 0o0777) : m);
  } catch { /* best-effort */ }
}
function publishStagedFiles(staged, root) {
  for (const e of staged) {
    const src = path.join(root, e.stagingPath);
    const dst = path.join(root, e.finalPath);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const tmp = `${dst}.publish-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.copyFileSync(src, tmp);
      preserveMode(src, tmp, { stripSpecial: true });
      const fd = fs.openSync(tmp, 'r+');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, dst);
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort */ }
      throw err;
    }
    fsyncDirectory(path.dirname(dst));
  }
}

/**
 * WS779: like publishStagedFiles, but first backs up every destination it
 * is about to overwrite (into backupDir mirror paths) and returns backup
 * records [{finalPath, existed, publishedHash, backupPath}] so an
 * unaccepted publish (complete() rejects on fencing/expiry) can be
 * rolled back to the exact pre-publish state.
 */
function publishStagedFilesWithBackups(staged, root, backupDir, backupsOut = []) {
  const backups = backupsOut;
  for (const e of staged) {
    const src = path.join(root, e.stagingPath);
    const dst = path.join(root, e.finalPath);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const existed = fs.existsSync(dst);
    let backupPath = null;
    if (existed) {
      backupPath = path.join(backupDir, e.finalPath); // relative to root
      const backupAbs = path.join(root, backupPath);
      fs.mkdirSync(path.dirname(backupAbs), { recursive: true });
      fs.copyFileSync(dst, backupAbs);
      preserveMode(dst, backupAbs);
    }
    const tmp = `${dst}.publish-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.copyFileSync(src, tmp);
      preserveMode(src, tmp, { stripSpecial: true });
      const fd = fs.openSync(tmp, 'r+');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, dst);
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort */ }
      throw err;
    }
    fsyncDirectory(path.dirname(dst));
    backups.push({ finalPath: e.finalPath, existed, publishedHash: sha256File(dst), backupPath });
  }
  return backups;
}

/**
 * WS779/WS780: conditional rollback of a publish whose complete() was
 * rejected. Runs inside ONE board-lock section. Ownership is decided by
 * publication generation (taskId:fencingToken recorded on the task at
 * publish time), NOT by content hash alone: if a newer rightful owner
 * has published since (generation moved on), nothing is touched — even
 * when the newer content happens to be byte-identical to ours. Within
 * the still-current generation, a destination is restored only if it
 * still holds exactly the bytes this attempt published (or, for
 * crash-intent records without a published hash, unconditionally).
 */
export function rollbackIfUnchanged(board, { taskId = null, backups, root, generation = undefined }) {
  return board.withLock(() => {
    // WS782 fail-closed: rollback requires PROVEN current ownership via
    // the ledger publication registry. Missing generation argument,
    // missing/malformed registry entry, or a superseded generation all
    // skip without touching files — content hash alone is never enough
    // evidence (identical bytes from a newer rightful owner must never
    // be rolled back). The legacy task-record fallback of WS781 is gone.
    if (generation === undefined) {
      return {
        rolledBack: [],
        skipped: (backups || []).map((b) => ({ path: b.finalPath, reason: 'GENERATION_NOT_PROVEN' })),
      };
    }
    const ledger = board.load();
    const reg = ledger.publications || {};
    const allowFile = (b) => {
      const entry = reg[b.finalPath];
      if (!entry || typeof entry.generation !== 'string') return { allow: false, reason: 'GENERATION_NOT_PROVEN' };
      return entry.generation === generation ? { allow: true } : { allow: false, reason: 'GENERATION_SUPERSEDED' };
    };
    return rollbackPublishedFiles(backups, root, allowFile);
  });
}

function rollbackPublishedFiles(backups, root, allowFile = null) {
  const rolledBack = [];
  const skipped = [];
  for (const b of backups || []) {
    if (allowFile) {
      const g = allowFile(b);
      if (!g.allow) { skipped.push({ path: b.finalPath, reason: g.reason }); continue; }
    }
    const dst = path.join(root, b.finalPath);
    const nowHash = fs.existsSync(dst) ? sha256File(dst) : null;
    // publishedHash==null only for crash-intent records (copy may not have
    // reached this file): generation guard above already proved ownership,
    // so restore/unlink unconditionally.
    const ours = b.publishedHash == null ? true : nowHash === b.publishedHash;
    if (!ours) {
      skipped.push({ path: b.finalPath, reason: nowHash === null ? 'ALREADY_ABSENT' : 'CHANGED_BY_OTHER' });
      continue;
    }
    if (!b.existed) {
      if (nowHash !== null) {
        fs.unlinkSync(dst);
        fsyncDirectory(path.dirname(dst));
        rolledBack.push(b.finalPath);
      } else {
        skipped.push({ path: b.finalPath, reason: 'ALREADY_ABSENT' });
      }
      continue;
    }
    const tmp = `${dst}.rollback-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    fs.copyFileSync(path.join(root, b.backupPath), tmp);
    preserveMode(path.join(root, b.backupPath), tmp);
    const fd = fs.openSync(tmp, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, dst);
    fsyncDirectory(path.dirname(dst));
    rolledBack.push(b.finalPath);
  }
  return { rolledBack, skipped };
}

function cleanupStagingDir(stagingDir, root) {
  if (!stagingDir) return;
  try { fs.rmSync(path.join(root, stagingDir), { recursive: true, force: true }); } catch { /* best-effort */ }
  // Walk up: remove now-empty staging parents (e.g. .staging/backups, then
  // .staging) — stop at the first non-empty directory.
  let parent = path.dirname(stagingDir);
  while (parent && parent !== '.') {
    try { fs.rmdirSync(path.join(root, parent)); } catch { break; }
    parent = path.dirname(parent);
  }
}

/**
 * WS778 publish gate: fence validation + staged publish inside ONE
 * board-lock section. TaskBoard claim/recovery also take this lock, so
 * lease expiry + reassignment cannot interleave between the fence check
 * above and the copies below (closing the heartbeat->publish TOCTOU of
 * WS777). Publish errors propagate to the caller (lock released by
 * withLock's finally); fence denials return {ok:false, reason}.
 * board.complete() afterwards re-checks fencing as defence in depth.
 */
export function publishIfFenced(board, { taskId, owner, lease, staged, root, backupDir = null }) {
  return board.withLock(() => {
    const ledger = board.load();
    const t = ledger.tasks.find((x) => x.task_id === taskId);
    if (!t) return { ok: false, reason: 'NOT_FOUND' };
    if (t.owner !== owner || t.lease_id !== lease.leaseId || t.fencing_token !== lease.fencingToken) {
      return { ok: false, reason: 'FENCING_MISMATCH' };
    }
    if (!['CLAIMED', 'RUNNING', 'VERIFYING'].includes(t.state)) {
      return { ok: false, reason: `INVALID_SOURCE_STATE:${t.state}` };
    }
    if (!t.lease_expires_at || Date.parse(t.lease_expires_at) <= Date.now()) {
      return { ok: false, reason: 'LEASE_EXPIRED' };
    }
    // WS785 P-D: under this lock section no live publisher temp can exist;
    // sweep debris from crashed publishers before writing new temps.
    cleanupStalePublishTemps(staged, root);
    // WS780: record publication intent BEFORE any copy (same lock section),
    // so a crash mid-publish leaves a recoverable 'publishing' record with
    // per-file backup locations for the startup sweep to roll back.
    const generation = `${taskId}:${lease.fencingToken}`;
    t.publication = {
      generation,
      fencingToken: lease.fencingToken,
      state: 'publishing',
      at: nowIso(),
      files: staged.map((e) => ({
        finalPath: e.finalPath,
        existed: fs.existsSync(path.join(root, e.finalPath)),
        backupPath: backupDir ? path.join(backupDir, e.finalPath) : null,
        publishedHash: null,
      })),
    };
    // WS781: ledger-wide publication registry keyed by target path — the
    // cross-task authority for rollback. Written in the same lock section
    // and same save as the task intent, before any copy.
    ledger.publications ??= {};
    for (const f of t.publication.files) {
      ledger.publications[f.finalPath] = {
        generation,
        taskId,
        fencingToken: lease.fencingToken,
        state: 'publishing',
        at: t.publication.at,
        existed: f.existed,
        backupPath: f.backupPath,
        publishedHash: null,
      };
    }
    board.save(ledger);
    // WS779: with backups requested, a mid-publish failure rolls back the
    // files already copied (still inside this lock section) before the
    // error propagates — partial publishes never remain visible.
    const backups = backupDir ? [] : null;
    try {
      if (backupDir) publishStagedFilesWithBackups(staged, root, backupDir, backups);
      else publishStagedFiles(staged, root);
    } catch (e) {
      if (backups) {
        try { rollbackPublishedFiles(backups, root); } catch { /* best-effort partial rollback */ }
      }
      const l2 = board.load();
      const t2 = l2.tasks.find((x) => x.task_id === taskId);
      let dirty = false;
      if (t2?.publication?.generation === generation) {
        t2.publication.state = 'rolledback';
        dirty = true;
      }
      for (const reg of Object.values(l2.publications || {})) {
        if (reg?.generation === generation) { reg.state = 'rolledback'; dirty = true; }
      }
      if (dirty) board.save(l2);
      throw e;
    }
    for (const f of t.publication.files) {
      const b = backups ? backups.find((x) => x.finalPath === f.finalPath) : null;
      f.publishedHash = b ? b.publishedHash : (fs.existsSync(path.join(root, f.finalPath)) ? sha256File(path.join(root, f.finalPath)) : null);
      const reg = ledger.publications?.[f.finalPath];
      if (reg?.generation === generation) {
        reg.state = 'published';
        reg.publishedHash = f.publishedHash;
      }
    }
    t.publication.state = 'published';
    board.save(ledger);
    return { ok: true, backups, generation };
  });
}

/**
 * Shell executor for CLI-demonstrated batches: runs `task.command` in cwd,
 * captures output to `artifacts/<task_id>.log`, and returns that file as
 * the DF-3 evidence artifact. Non-zero exit = failure (retryable); no
 * command = unknown (fail-closed, never a silent pass).
 */
export function makeShellExecutor({ cwd = process.cwd(), artifactDir = 'artifacts' } = {}) {
  return async function shellExecutor(task, { signal } = {}) {
    if (!task.command) return { ok: false, unknown: true, reason: 'NO_COMMAND_CONFIGURED' };
    const dir = path.join(cwd, artifactDir);
    fs.mkdirSync(dir, { recursive: true });
    const rel = path.join(artifactDir, `${task.task_id}.log`);
    const abs = path.join(cwd, rel);
    let out = '';
    const { code, timedOut } = await new Promise((resolve) => {
      const child = spawn('bash', ['-lc', task.command], { cwd, env: { ...process.env }, signal });
      const onData = (d) => { out += d; };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', () => resolve({ code: -1, timedOut: false }));
      child.on('close', (c) => resolve({ code: c ?? -1, timedOut: false }));
      if (signal) signal.addEventListener('abort', () => resolve({ code: -1, timedOut: true }), { once: true });
    });
    fs.writeFileSync(abs, out);
    if (signal?.aborted || timedOut) return { ok: false, reason: 'EXEC_ABORTED' };
    if (code !== 0) return { ok: false, reason: `COMMAND_EXIT_${code}`, outputs: [`artifact:${rel}`] };
    return { ok: true, evidence: [{ path: rel, sha256: sha256File(abs) }], outputs: [`artifact:${rel}`], note: `exit 0` };
  };
}

/**
 * WS777 staged shell executor: runs `task.command` inside a per-claim
 * staging directory (`<stagingRoot>/<task_id>-<fencingToken>/work`), so a
 * worker that loses its lease can only scribble in quarantine. Only the
 * task's declared `file_ownership` outputs (relative paths) are staged
 * for publication; undeclared writes never reach the workspace. The
 * engine publishes them (fenced) at settle time — see TASK_PUBLISHED.
 * `stagingRoot` should live under `cwd` (the evidence root) so staging
 * evidence paths resolve during validation.
 */
export function makeStagedShellExecutor({ cwd = process.cwd(), stagingRoot = path.join(cwd, '.staging'), artifactDir = 'artifacts', inputPaths = [], optionalInputPaths = [] } = {}) {
  return async function stagedShellExecutor(task, { signal, lease } = {}) {
    if (!task.command) return { ok: false, unknown: true, reason: 'NO_COMMAND_CONFIGURED' };
    const token = lease?.fencingToken ?? 0;
    const stageName = `${task.task_id}-${token}`;
    const stageAbs = path.join(stagingRoot, stageName);
    const workAbs = path.join(stageAbs, 'work');
    fs.mkdirSync(workAbs, { recursive: true });
    // WS788-B materialize-inputs: copy declared read-only inputs from the
    // workspace into quarantine so commands that READ existing files work
    // staged. A missing declared input fails closed (never silently empty).
    const materialized = [];
    for (const rel of inputPaths) {
      const src = path.join(cwd, rel);
      if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
        return { ok: false, reason: `INPUT_MISSING:${rel}`, stagingDir: relToCwd(stageAbs) };
      }
      const dst = path.join(workAbs, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      materialized.push(rel);
    }
    // WS790: optional inputs (prior tasks' declared outputs) copy only
    // when they exist at invocation time — this is what lets a later
    // wave/milestone read an earlier task's published output staged.
    for (const rel of optionalInputPaths) {
      const src = path.join(cwd, rel);
      if (!fs.existsSync(src) || !fs.statSync(src).isFile()) continue;
      const dst = path.join(workAbs, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      materialized.push(rel);
    }
    const relToCwd = (abs) => path.relative(cwd, abs);
    let out = '';
    const { code, timedOut } = await new Promise((resolve) => {
      const child = spawn('bash', ['-lc', task.command], { cwd: workAbs, env: { ...process.env }, signal });
      const onData = (d) => { out += d; };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', () => resolve({ code: -1, timedOut: false }));
      child.on('close', (c) => resolve({ code: c ?? -1, timedOut: false }));
      if (signal) signal.addEventListener('abort', () => resolve({ code: -1, timedOut: true }), { once: true });
    });
    const logRel = path.join(artifactDir, `${task.task_id}.log`);
    const logAbs = path.join(stageAbs, logRel);
    fs.mkdirSync(path.dirname(logAbs), { recursive: true });
    fs.writeFileSync(logAbs, out);
    const stagingDir = relToCwd(stageAbs);
    if (signal?.aborted || timedOut) return { ok: false, reason: 'EXEC_ABORTED', stagingDir };
    if (code !== 0) return { ok: false, reason: `COMMAND_EXIT_${code}`, outputs: [`artifact:${relToCwd(logAbs)}`], stagingDir };
    const staged = [{ stagingPath: relToCwd(logAbs), finalPath: logRel }];
    const evidence = [{ path: relToCwd(logAbs), sha256: sha256File(logAbs) }];
    const outputs = [`artifact:${relToCwd(logAbs)}`];
    const declared = Array.isArray(task.file_ownership) ? task.file_ownership : [];
    for (const rel of declared) {
      // WS792: a task may declare its own artifact log as its output
      // (adaptive record step); it is already staged above from stageAbs.
      if (rel === logRel) continue;
      const abs = path.join(workAbs, rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        return { ok: false, reason: `DECLARED_OUTPUT_MISSING:${rel}`, stagingDir };
      }
      staged.push({ stagingPath: relToCwd(abs), finalPath: rel });
      evidence.push({ path: relToCwd(abs), sha256: sha256File(abs) });
      outputs.push(rel);
    }
    return { ok: true, evidence, outputs, staged, stagingDir, materialized, note: 'exit 0 (staged)' };
  };
}

// WS788-C direct-write detector (advisory, opt-in): hash-snapshot the
// workspace tree (excluding staging/ledger/events) before a legacy
// executor runs and diff afterwards. Writes outside the task's declared
// file_ownership are reported as DIRECT_WRITE_DETECTED events; detection
// never blocks settlement. Known limits: exact attribution only at
// concurrency 1 (concurrent tasks pollute each other's diffs); symlinks
// are skipped; byte-identical rewrites are invisible; trees over
// maxFiles truncate and are reported as unreliable by the caller.
const SNAPSHOT_SKIP_DIRS = new Set(['.staging', 'node_modules', '.git']);
export function snapshotWorkspaceHashes(root, { maxFiles = 5000 } = {}) {
  const map = new Map();
  let truncated = false;
  const walk = (dirAbs, relBase) => {
    let entries;
    try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (truncated) return;
      const rel = relBase ? `${relBase}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SNAPSHOT_SKIP_DIRS.has(e.name)) continue;
        walk(path.join(dirAbs, e.name), rel);
      } else if (e.isFile()) {
        if (e.name.endsWith('.events.jsonl') || /ledger.*\.json$/i.test(e.name)) continue;
        if (map.size >= maxFiles) { truncated = true; return; }
        try { map.set(rel, sha256File(path.join(dirAbs, e.name))); } catch { /* raced deletion */ }
      }
    }
  };
  walk(path.resolve(root), '');
  map.truncated = truncated;
  return map;
}
export function diffSnapshots(before, after) {
  const changed = [];
  for (const [rel, h] of after) if (!before.has(rel) || before.get(rel) !== h) changed.push(rel);
  for (const rel of before.keys()) if (!after.has(rel)) changed.push(rel);
  changed.sort();
  return { changed, truncated: !!(before.truncated || after.truncated) };
}

/**
 * WS790 unified execution policy helpers. A batch is "contract-complete"
 * when every shell (cmd:) task declares file_ownership outputs. The
 * ledger-staged executor materializes, per invocation, the union of all
 * declared inputs (fail-closed when missing) plus other tasks' declared
 * outputs when present (cross-task/milestone reads), excluding the
 * executing task's own outputs so stale copies cannot masquerade as
 * fresh results.
 */
export function executionContractComplete(tasks) {
  return (tasks || []).filter((t) => t.command)
    .every((t) => Array.isArray(t.file_ownership) && t.file_ownership.length > 0);
}
/**
 * WS792 (2026-12-24) legacy-direct narrowing: per-task contract report.
 * Before, one shell task without declared outputs forced the WHOLE batch
 * onto the legacy direct executor. Now contract-complete tasks run staged
 * even in a mixed batch; only the incomplete tasks stay legacy, each with
 * a recorded reason and removal condition (declare files: outputs).
 */
export function executionContractReport(tasks) {
  const shell = (tasks || []).filter((t) => t.command);
  const staged = shell.filter((t) => Array.isArray(t.file_ownership) && t.file_ownership.length > 0);
  const legacy = shell.filter((t) => !(Array.isArray(t.file_ownership) && t.file_ownership.length > 0))
    .map((t) => ({
      task_id: t.task_id,
      reason: 'MISSING_FILE_OWNERSHIP',
      removal_condition: 'declare files: outputs (contract-complete) to run staged',
    }));
  return {
    complete: legacy.length === 0,
    shell_tasks: shell.length,
    staged_task_ids: staged.map((t) => t.task_id),
    legacy,
    policy: legacy.length === 0 ? 'STAGED_DEFAULT'
      : staged.length === 0 ? 'LEGACY_DIRECT_DEFAULT' : 'LEGACY_DIRECT_MIXED',
  };
}
export function makeStagedExecutorForLedger(ledgerPath, root) {
  const tasks = openBatchBoard(ledgerPath).load().tasks || [];
  const inputPaths = [...new Set(tasks.flatMap((t) => (Array.isArray(t.inputs) ? t.inputs : [])))];
  const allOutputs = [...new Set(tasks.flatMap((t) => (Array.isArray(t.file_ownership) ? t.file_ownership : [])))];
  return async (task, ctx) => {
    const own = new Set(Array.isArray(task.file_ownership) ? task.file_ownership : []);
    // WS791 provenance gate for cross-task outputs: another task's output
    // may materialize only when the publication registry proves the
    // current bytes are that producer's published publication and the
    // producer task is DONE_VERIFIED. Outputs declared by a (transitive)
    // dependency are strict: unverified/tampered -> PROVENANCE_UNVERIFIED,
    // produced by a different task -> PROVENANCE_SUPERSEDED (both fail
    // closed before the command runs). Other producers' paths are
    // skipped silently when unproven. Declared inputs keep plain
    // workspace-seeded semantics (existence + hash recorded).
    const ledgerNow = openBatchBoard(ledgerPath).load();
    const byId = new Map((ledgerNow.tasks || []).map((t) => [t.task_id, t]));
    const depClosure = new Set();
    const stack = [...(Array.isArray(task.dependencies) ? task.dependencies : [])];
    while (stack.length) {
      const d = stack.pop();
      if (depClosure.has(d)) continue;
      depClosure.add(d);
      const dt = byId.get(d);
      if (dt) stack.push(...(Array.isArray(dt.dependencies) ? dt.dependencies : []));
    }
    const reg = ledgerNow.publications || {};
    const verifiedOptional = [];
    const skippedOptional = [];
    for (const p of allOutputs) {
      if (own.has(p)) continue;
      const depProducers = [...depClosure].filter((id) => (byId.get(id)?.file_ownership || []).includes(p));
      const entry = reg[p];
      const producer = entry ? byId.get(entry.taskId) : null;
      let hashOk = false;
      if (entry?.publishedHash) {
        try { hashOk = sha256File(path.join(root, p)) === entry.publishedHash; } catch { hashOk = false; }
      }
      const proven = !!entry && entry.state === 'published' && !!producer && producer.state === 'DONE_VERIFIED' && hashOk;
      if (depProducers.length) {
        if (!proven) return { ok: false, reason: `PROVENANCE_UNVERIFIED:${p}` };
        if (!depProducers.includes(entry.taskId)) return { ok: false, reason: `PROVENANCE_SUPERSEDED:${p}` };
        verifiedOptional.push(p);
      } else if (proven) {
        verifiedOptional.push(p);
      } else {
        skippedOptional.push(p);
      }
    }
    const inner = makeStagedShellExecutor({
      cwd: root, inputPaths,
      optionalInputPaths: verifiedOptional,
    });
    const result = await inner(task, ctx);
    if (result && typeof result === 'object') {
      result.provenance = { verified: verifiedOptional, skipped: skippedOptional, inputs: [...inputPaths] };
    }
    return result;
  };
}

/** WS792: per-task policy executor (staged vs legacy direct). */
export function makePolicyExecutorForLedger(ledgerPath, root) {
  const staged = makeStagedExecutorForLedger(ledgerPath, root);
  const legacy = makeShellExecutor({ cwd: root });
  return async (task, ctx) => {
    if (task.command && Array.isArray(task.file_ownership) && task.file_ownership.length > 0) {
      return staged(task, ctx);
    }
    const result = await legacy(task, ctx);
    if (task.command && result && typeof result === 'object') {
      result.legacy_direct = {
        reason: 'MISSING_FILE_OWNERSHIP',
        removal_condition: 'declare files: outputs (contract-complete) to run staged',
      };
    }
    return result;
  };
}

export async function runBatch({
  ledgerPath,
  executor,
  concurrency = 2,
  maxAttempts = 3,
  backoffMs = (attempt) => Math.min(100 * 2 ** (attempt - 1), 2000),
  leaseMs = 15 * 60 * 1000,
  execTimeoutMs = 0,
  machine = 'MACBOX',
  owner = 'batch-engine',
  evidenceRoot = null,
  signal = null,
  // CAI-WORK-702: optional connectivity gate. When provided, HOSTED-bound
  // tasks are not claimed while offline (no attempt burned); local tasks
  // keep running. `networkWaitMaxMs=0` waits until online or aborted.
  networkProbe = null,
  networkProbeTtlMs = 1000,
  networkWaitMaxMs = 0,
  detectDirectWrites = false,
} = {}) {
  // WS790: executor is optional. Without injection the unified policy
  // applies below (staged when contract-complete, else legacy direct).
  // WS786-D: hard worker ceiling (max 4 parallel workers). Clamp any
  // caller-supplied concurrency into [1,4] before the run is logged/run,
  // so CLI/API callers cannot exceed the Owner limit.
  concurrency = Number.isFinite(concurrency) ? Math.max(1, Math.min(4, Math.floor(concurrency))) : 2;
  const board = openBatchBoard(ledgerPath);
  const root = evidenceRoot ? path.resolve(evidenceRoot) : path.dirname(path.resolve(ledgerPath));
  let executionPolicy = 'INJECTED';
  let contractReport = null;
  if (!executor) {
    contractReport = executionContractReport(board.load().tasks || []);
    executionPolicy = contractReport.policy;
    executor = makePolicyExecutorForLedger(ledgerPath, root);
  }
  const startedAt = nowIso();
  logEvent(ledgerPath, {
    event: 'EXECUTION_POLICY', policy: executionPolicy,
    ...(contractReport ? {
      staged_tasks: contractReport.staged_task_ids.length,
      legacy_tasks: contractReport.legacy.length,
    } : {}),
  });
  if (contractReport && contractReport.legacy.length) {
    logEvent(ledgerPath, {
      event: 'LEGACY_DIRECT_WARNING', advisory: true,
      legacy: contractReport.legacy,
    });
  }
  logEvent(ledgerPath, { event: 'BATCH_RUN_START', owner, concurrency, maxAttempts });
  // Recovery first: stale leases from an interrupted run return to READY.
  const recovery = reconcileBatch(ledgerPath, { recover: true });
  for (const id of recovery.recovered) logEvent(ledgerPath, { event: 'BATCH_RECOVERED_TASK', task_id: id });
  if (recovery.lost_tasks.length) logEvent(ledgerPath, { event: 'BATCH_LOST_TASKS', task_ids: recovery.lost_tasks });
  // WS780 publish reconciliation: an attempt that crashed mid-publish leaves
  // publication.state==='publishing'. Roll its files back to the recorded
  // backups (generation-guarded) before any new claim builds on them.
  try {
    const ledgerNow = board.load();
    // WS781 registry sweep (authoritative, cross-task): 'publishing'
    // registry intents whose owning task never completed are rolled back
    // from their recorded backups before the task-based legacy sweep below.
    for (const [finalPath, entry] of Object.entries(ledgerNow.publications || {})) {
      if (entry?.state !== 'publishing') continue;
      const ownerTask = (ledgerNow.tasks || []).find((x) => x.task_id === entry.taskId);
      if (ownerTask?.state === 'DONE_VERIFIED') continue;
      const rb = rollbackIfUnchanged(board, {
        taskId: entry.taskId,
        backups: [{ finalPath, existed: entry.existed, backupPath: entry.backupPath, publishedHash: entry.publishedHash }],
        root,
        generation: entry.generation,
      });
      logEvent(ledgerPath, { event: 'PUBLISH_RECOVERY_ROLLBACK', task_id: entry.taskId, generation: entry.generation, path: finalPath, rolledBack: rb.rolledBack, skipped: rb.skipped, registry: true });
      board.withLock(() => {
        const l3 = board.load();
        const e3 = l3.publications?.[finalPath];
        if (e3?.generation === entry.generation) {
          e3.state = rb.rolledBack.length ? 'rolledback' : 'superseded';
          board.save(l3);
        }
      });
    }
    for (const t of ledgerNow.tasks || []) {
      const pub = t.publication;
      if (pub?.state === 'publishing' && t.state !== 'DONE_VERIFIED') {
        const rb = rollbackIfUnchanged(board, { taskId: t.task_id, backups: pub.files || [], root, generation: pub.generation });
        logEvent(ledgerPath, { event: 'PUBLISH_RECOVERY_ROLLBACK', task_id: t.task_id, generation: pub.generation, rolledBack: rb.rolledBack, skipped: rb.skipped });
        mutateTask(board, t.task_id, (tt) => {
          if (tt.publication?.generation === pub.generation) {
            tt.publication = { ...tt.publication, state: rb.rolledBack.length ? 'rolledback' : 'superseded', at: nowIso() };
          }
        });
      }
    }
  } catch (e) {
    logEvent(ledgerPath, { event: 'PUBLISH_RECOVERY_SWEEP_FAILED', reason: String(e?.message || e) });
  }

  const running = new Map(); // taskId -> Promise<outcome>
  const stats = { claimed: 0, completed: 0, retried: 0, failed: 0, blocked: 0, unknown: 0, invalidShape: 0, networkWait: 0, idempotentReplay: 0 };
  let seq = 0;

  async function executeClaimed(task, lease) {
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    signal?.addEventListener?.('abort', onAbort, { once: true });
    const hb = setInterval(() => {
      try { board.heartbeat(task.task_id, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, leaseMs, seq: seq++, worker: owner }); } catch {}
    }, Math.max(20, Math.floor(leaseMs / 3)));
    let timedOut = false;
    const preSnapshot = detectDirectWrites && Array.isArray(task.file_ownership) && task.file_ownership.length
      ? snapshotWorkspaceHashes(root) : null;
    try {
      const execP = Promise.resolve().then(() => executor(task, { signal: ac.signal, lease }));
      let result;
      if (execTimeoutMs > 0) {
        const timeoutP = sleep(execTimeoutMs).then(() => { timedOut = true; ac.abort(); return { ok: false, reason: 'EXEC_TIMEOUT' }; });
        result = await Promise.race([execP, timeoutP]);
      } else {
        result = await execP;
      }
      return { task, lease, result, timedOut, preSnapshot };
    } catch (e) {
      return { task, lease, result: { ok: false, reason: String(e?.message || e) }, timedOut, preSnapshot };
    } finally {
      clearInterval(hb);
      signal?.removeEventListener?.('abort', onAbort);
    }
  }

  function settle({ task, lease, result, timedOut, preSnapshot = null }) {
    const taskId = task.task_id;
    try { board.recordEvent(taskId, { event: 'EXECUTOR_RESULT', actor: owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, details: { ok: !!result?.ok, reason: result?.reason || null } }); } catch {}
    // WS788-C: advisory direct-write report for legacy (non-staged) results.
    if (preSnapshot && !Array.isArray(result?.staged)) {
      try {
        if (preSnapshot.truncated) {
          logEvent(ledgerPath, { event: 'DIRECT_WRITE_DETECTOR_TRUNCATED', task_id: taskId, advisory: true });
        } else {
          const owned = new Set((task.file_ownership || []).map((p) => p.split('\\').join('/')));
          const diff = diffSnapshots(preSnapshot, snapshotWorkspaceHashes(root));
          const unowned = diff.changed.filter((p) => !owned.has(p) && !p.startsWith('artifacts/'));
          if (unowned.length) logEvent(ledgerPath, { event: 'DIRECT_WRITE_DETECTED', task_id: taskId, paths: unowned, advisory: true });
        }
      } catch { /* detector is advisory; never break settle */ }
    }
    if (result?.stagingDir && !result?.ok) cleanupStagingDir(result.stagingDir, root);
    if (timedOut) {
      board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason: 'EXEC_TIMEOUT', nextState: 'UNKNOWN' });
      stats.unknown += 1;
      logEvent(ledgerPath, { event: 'TASK_UNKNOWN', task_id: taskId, reason: 'EXEC_TIMEOUT' });
      return;
    }
    if (result?.ok) {
      const evidence = Array.isArray(result.evidence) ? result.evidence : [];
      const outputs = Array.isArray(result.outputs) ? result.outputs : [];
      const check = validateCompletionResult({
        version: RESULT_SCHEMA_VERSION, evidence, outputs, taskId,
        evidenceRoot: root, readFile: (abs) => fs.readFileSync(abs),
      });
      if (!check.ok) {
        stats.invalidShape += 1;
        // Same attempt budget as executor failures — a persistently wrong
        // shape must terminate FAILED, never loop forever.
        const cur = board.load().tasks.find((t) => t.task_id === taskId);
        const attemptsNow = cur?.attempt_count ?? 1;
        const capNow = task.max_attempts ?? maxAttempts;
        const why = `INVALID_RESULT_SHAPE:${check.reasons.join(',')}`;
        if (attemptsNow >= capNow) {
          board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason: why, nextState: 'FAILED' });
          stats.failed += 1;
          logEvent(ledgerPath, { event: 'TASK_FAILED_MAX_ATTEMPTS', task_id: taskId, reason: why, attempts: attemptsNow });
        } else {
          const wait = backoffMs(attemptsNow);
          mutateTask(board, taskId, (t) => { t.next_attempt_at = new Date(Date.now() + wait).toISOString(); });
          board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason: why, nextState: 'READY' });
          stats.retried += 1;
          logEvent(ledgerPath, { event: 'TASK_INVALID_SHAPE', task_id: taskId, reasons: check.reasons, attempt: attemptsNow, wait_ms: wait });
        }
        return;
      }
      // WS778 fenced publish: staged outputs are quarantined in a per-claim
      // staging dir. Fence validation + publish run inside ONE board-lock
      // section (publishIfFenced): lease expiry/reassignment needs the same
      // board lock, so it cannot interleave between check and copies.
      // board.complete() below re-checks fencing as defence in depth.
      const staged = Array.isArray(result.staged) ? result.staged : [];
      let finalEvidence = evidence;
      const backupDirRel = staged.length ? `.staging/backups/${taskId}-${lease?.fencingToken ?? 0}` : null;
      if (staged.length) {
        let gate;
        try {
          gate = publishIfFenced(board, { taskId, owner, lease, staged, root, backupDir: backupDirRel });
        } catch (e) {
          gate = { ok: false, reason: `PUBLISH_FAILED:${String(e?.message || e).slice(0, 120)}`, publishError: true };
        }
        if (!gate.ok && !gate.publishError) {
          logEvent(ledgerPath, { event: 'TASK_PUBLISH_DENIED_FENCED', task_id: taskId, reason: gate.reason, attempts: task.attempt_count ?? null });
          stats.unknown += 1;
          cleanupStagingDir(result.stagingDir, root);
          return;
        }
        if (!gate.ok) {
          const why = gate.reason;
          const cur = board.load().tasks.find((t) => t.task_id === taskId);
          const attemptsNow = cur?.attempt_count ?? 1;
          const capNow = task.max_attempts ?? maxAttempts;
          if (attemptsNow >= capNow) {
            board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason: why, nextState: 'FAILED' });
            stats.failed += 1;
          } else {
            const wait = backoffMs(attemptsNow);
            mutateTask(board, taskId, (t) => { t.next_attempt_at = new Date(Date.now() + wait).toISOString(); });
            board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason: why, nextState: 'READY' });
            stats.retried += 1;
          }
          logEvent(ledgerPath, { event: 'TASK_PUBLISH_FAILED', task_id: taskId, reason: why, attempts: attemptsNow });
          cleanupStagingDir(result.stagingDir, root);
          return;
        }
        const byStaging = new Map(staged.map((s) => [s.stagingPath, s.finalPath]));
        finalEvidence = evidence.map((e) => (byStaging.has(e.path) ? { ...e, path: byStaging.get(e.path) } : e));
        logEvent(ledgerPath, { event: 'TASK_PUBLISHED', task_id: taskId, files: staged.length });
      }
      // CAI-WORK-702: persist the verified result as a checkpoint BEFORE
      // completing. A crash in this window is healed by idempotent replay
      // on resume (below) instead of re-executing side effects.
      mutateTask(board, taskId, (t) => { t.checkpoint = { evidence: finalEvidence, stagedEvidence: evidence, staged, stagingDir: result.stagingDir ?? null, outputs, at: nowIso() }; });
      const done = board.complete(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, evidence: finalEvidence, outputs, note: result.note || '' });
      if (!done.ok) {
        // WS779: publish landed but acceptance was refused (expiry/fencing
        // changed between gate and complete). Roll back exactly the files
        // this attempt published — only where they still hold our content.
        if (staged.length && gate?.backups) {
          try {
            const rb = rollbackIfUnchanged(board, { taskId, backups: gate.backups, root, generation: gate.generation });
            logEvent(ledgerPath, { event: 'TASK_PUBLISH_ROLLED_BACK', task_id: taskId, restored: rb.rolledBack, skipped: rb.skipped });
          } catch (e) {
            logEvent(ledgerPath, { event: 'TASK_PUBLISH_ROLLBACK_FAILED', task_id: taskId, reason: String(e?.message || e) });
          }
          cleanupStagingDir(backupDirRel, root);
        }
        logEvent(ledgerPath, { event: 'TASK_COMPLETE_FAILED', task_id: taskId, reason: done.reason });
        return;
      }
      mutateTask(board, taskId, (t) => {
        t.checkpoint = null;
        t.final_result = { conclusion: 'DONE', at: nowIso(), note: result.note || '', evidence_refs: finalEvidence.map((e) => e.path || e.filename || e.name) };
        t.next_attempt_at = null;
      });
      if (staged.length) cleanupStagingDir(result.stagingDir, root);
      if (backupDirRel) cleanupStagingDir(backupDirRel, root);
      stats.completed += 1;
      logEvent(ledgerPath, { event: 'TASK_DONE', task_id: taskId, attempts: done.task?.attempt_count ?? null });
      return;
    }
    const reason = result?.reason || 'EXEC_FAILED';
    if (result?.unknown) {
      board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason, nextState: 'UNKNOWN' });
      stats.unknown += 1;
      logEvent(ledgerPath, { event: 'TASK_UNKNOWN', task_id: taskId, reason });
      return;
    }
    if (result?.blocked) {
      board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason, nextState: 'BLOCKED' });
      stats.blocked += 1;
      logEvent(ledgerPath, { event: 'TASK_BLOCKED', task_id: taskId, reason });
      return;
    }
    // Retryable failure with persisted backoff, until attempts are spent.
    const current = board.load().tasks.find((t) => t.task_id === taskId);
    const attempts = current?.attempt_count ?? 1;
    const cap = task.max_attempts ?? maxAttempts;
    if (attempts >= cap) {
      board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason, nextState: 'FAILED' });
      stats.failed += 1;
      logEvent(ledgerPath, { event: 'TASK_FAILED_MAX_ATTEMPTS', task_id: taskId, reason, attempts });
    } else {
      const wait = backoffMs(attempts);
      mutateTask(board, taskId, (t) => { t.next_attempt_at = new Date(Date.now() + wait).toISOString(); });
      board.release(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, reason, nextState: 'READY' });
      stats.retried += 1;
      logEvent(ledgerPath, { event: 'TASK_RETRY_SCHEDULED', task_id: taskId, reason, attempt: attempts, wait_ms: wait });
    }
  }

  // CAI-WORK-702 connectivity gate (cached probe; failures never throw).
  let probeCache = { at: 0, online: true };
  const networkLogged = new Set();
  const isBound = (task) => task.network === 'HOSTED' || task.requires_network === true;
  async function isOnline() {
    if (!networkProbe) return true;
    if (Date.now() - probeCache.at < networkProbeTtlMs) return probeCache.online;
    let online = false;
    try { online = !!(await networkProbe()); } catch { online = false; }
    probeCache = { at: Date.now(), online };
    return online;
  }

  let iterations = 0;
  let netBackoffMs = 250;
  let emptyPasses = 0;
  const netWaitStart = Date.now();
  while (true) {
    if (signal?.aborted) { logEvent(ledgerPath, { event: 'BATCH_ABORTED', at: nowIso() }); break; }
    iterations += 1;
    if (iterations > 100000) throw new Error('BATCH_ITERATION_LIMIT');
    const networkHeld = new Set();
    // Fill free slots from the ready wave (dependency-gated by TaskBoard).
    if (running.size < concurrency) {
      const ready = board.listReady({ machine, ctx: {} });
      for (const task of ready) {
        if (running.size >= concurrency) break;
        // WS709 fix: evaluate backoff against a FRESH clock per task. A
        // single `now` captured before the fill wave goes stale under
        // load; the termination check below (fresh clock) would then
        // see an overdue task as due-and-unheld and break early with
        // attempt budget unspent (observed as stats.failed===0 flakes
        // in WS703/WS704 suites under parallel test load).
        if (task.next_attempt_at && Date.parse(task.next_attempt_at) > Date.now()) continue; // backoff hold
        if (isBound(task) && networkProbe && !(await isOnline())) {
          networkHeld.add(task.task_id);
          stats.networkWait += 1;
          if (!networkLogged.has(task.task_id)) {
            networkLogged.add(task.task_id);
            mutateTask(board, task.task_id, (t) => { t.next_attempt_at = new Date(Date.now() + 1000).toISOString(); });
            logEvent(ledgerPath, { event: 'NETWORK_WAIT', task_id: task.task_id, reason: 'OFFLINE_HOSTED_TASK_HELD' });
          }
          continue;
        }
        const claim = board.claim(task.task_id, { owner, machine, leaseMs, ctx: {} });
        if (!claim.ok) continue;
        emptyPasses = 0;
        stats.claimed += 1;
        logEvent(ledgerPath, { event: 'TASK_CLAIMED', task_id: task.task_id, attempt: claim.task.attempt_count, fencing: claim.lease.fencingToken });
        // CAI-WORK-702 verify-before-retry: a checkpoint from a crashed
        // attempt whose evidence still verifies completes WITHOUT
        // re-executing the side effect. Invalid checkpoint is discarded.
        const cp = claim.task.checkpoint;
        if (cp && Array.isArray(cp.evidence) && cp.evidence.length) {
          // WS777: staged checkpoint — publish (fenced) BEFORE replay
          // validation of the final-path evidence; idempotent on replays.
          const backupDirRel = Array.isArray(cp.staged) && cp.staged.length
            ? `.staging/backups/${task.task_id}-${claim.lease.fencingToken}` : null;
          if (Array.isArray(cp.staged) && cp.staged.length) {
            // WS778: same locked gate as settle() — fence + publish atomically.
            let gate;
            try { gate = publishIfFenced(board, { taskId: task.task_id, owner, lease: claim.lease, staged: cp.staged, root, backupDir: backupDirRel }); }
            catch (e) { gate = { ok: false, reason: `PUBLISH_FAILED:${String(e?.message || e).slice(0, 120)}`, publishError: true }; }
            if (!gate.ok && !gate.publishError) {
              logEvent(ledgerPath, { event: 'CHECKPOINT_PUBLISH_DENIED_FENCED', task_id: task.task_id, reason: gate.reason });
              mutateTask(board, task.task_id, (t) => { t.checkpoint = null; });
              logEvent(ledgerPath, { event: 'CHECKPOINT_INVALID_DISCARDED', task_id: task.task_id, reasons: ['PUBLISH_FENCE_DENIED'] });
            } else if (!gate.ok) {
              logEvent(ledgerPath, { event: 'CHECKPOINT_PUBLISH_FAILED', task_id: task.task_id, reason: gate.reason });
              mutateTask(board, task.task_id, (t) => { t.checkpoint = null; });
              logEvent(ledgerPath, { event: 'CHECKPOINT_INVALID_DISCARDED', task_id: task.task_id, reasons: ['PUBLISH_FAILED'] });
            } else {
              logEvent(ledgerPath, { event: 'TASK_PUBLISHED', task_id: task.task_id, files: cp.staged.length, replay: true });
            }
          }
          const chk = validateCompletionResult({
            version: RESULT_SCHEMA_VERSION, evidence: cp.evidence, outputs: cp.outputs || [],
            taskId: task.task_id, evidenceRoot: root, readFile: (abs) => fs.readFileSync(abs),
          });
          if (chk.ok) {
            const doneReplay = board.complete(task.task_id, {
              owner, leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken,
              evidence: cp.evidence, outputs: cp.outputs || [], note: 'idempotent-replay',
            });
            if (doneReplay.ok) {
              mutateTask(board, task.task_id, (t) => {
                t.checkpoint = null;
                t.final_result = { conclusion: 'DONE', at: nowIso(), note: 'idempotent-replay', evidence_refs: cp.evidence.map((e) => e.path || e.filename || e.name) };
                t.next_attempt_at = null;
              });
              if (Array.isArray(cp.staged) && cp.staged.length) cleanupStagingDir(cp.stagingDir, root);
              cleanupStagingDir(backupDirRel, root);
              stats.completed += 1;
              stats.idempotentReplay += 1;
              logEvent(ledgerPath, { event: 'IDEMPOTENT_REPLAY', task_id: task.task_id, attempt: claim.task.attempt_count });
              continue;
            }
            // WS779: replay publish landed but complete was refused — roll
            // back exactly what this replay published (still-unchanged only).
            if (Array.isArray(cp.staged) && cp.staged.length && gate?.backups) {
              try {
                const rb = rollbackIfUnchanged(board, { taskId: task.task_id, backups: gate.backups, root, generation: gate.generation });
                logEvent(ledgerPath, { event: 'TASK_PUBLISH_ROLLED_BACK', task_id: task.task_id, restored: rb.rolledBack, skipped: rb.skipped, replay: true });
              } catch (e) {
                logEvent(ledgerPath, { event: 'TASK_PUBLISH_ROLLBACK_FAILED', task_id: task.task_id, reason: String(e?.message || e), replay: true });
              }
              cleanupStagingDir(backupDirRel, root);
            }
            logEvent(ledgerPath, { event: 'CHECKPOINT_COMPLETE_FAILED', task_id: task.task_id, reason: doneReplay.reason });
          } else {
            mutateTask(board, task.task_id, (t) => { t.checkpoint = null; });
            logEvent(ledgerPath, { event: 'CHECKPOINT_INVALID_DISCARDED', task_id: task.task_id, reasons: chk.reasons });
          }
        }
        const p = executeClaimed(claim.task, claim.lease).then((outcome) => { settle(outcome); running.delete(task.task_id); });
        running.set(task.task_id, p);
      }
    }
    if (running.size === 0) {
      // Nothing running: either done, or everything left is in backoff hold,
      // network-held, or blocked by unfinished dependencies. Progress is
      // possible iff some held task is currently eligible (deps satisfied)
      // but is being held by time (backoff) or by the network gate.
      const ledger = board.load();
      const held = (ledger.tasks || []).filter((t) => ['READY', 'CREATED', 'RELEASED'].includes(t.state));
      if (held.length === 0) break;
      const readyIds = new Set(board.listReady({ machine, ctx: {} }).map((t) => t.task_id));
      const eligibleHeld = held.filter((t) => readyIds.has(t.task_id));
      if (eligibleHeld.length === 0) break; // deps blocked (FAILED/BLOCKED/external)
      const nowMs = Date.now();
      const anyFuture = eligibleHeld.some((t) => t.next_attempt_at && Date.parse(t.next_attempt_at) > nowMs);
      const anyBound = eligibleHeld.some((t) => isBound(t));
      const offline = anyBound && !!networkProbe && !(await isOnline());
      if (!anyFuture && !offline) {
        // Eligible and unheld per the fresh clock, yet the fill wave did
        // not claim it (stale-clock skip or a transient claim failure).
        // Do NOT break with budget unspent: loop for a fresh fill pass.
        // Guard against claim-failure spinning via emptyPasses.
        emptyPasses += 1;
        if (emptyPasses >= 3) break;
        continue;
      }
      emptyPasses = 0;
      if (offline && networkWaitMaxMs > 0 && Date.now() - netWaitStart > networkWaitMaxMs) {
        logEvent(ledgerPath, { event: 'NETWORK_WAIT_TIMEOUT', held: eligibleHeld.map((t) => t.task_id) });
        break;
      }
      let waitMs = 250;
      if (offline) { waitMs = netBackoffMs; netBackoffMs = Math.min(netBackoffMs * 2, 5000); }
      else {
        netBackoffMs = 250;
        const future = eligibleHeld.map((t) => t.next_attempt_at ? Date.parse(t.next_attempt_at) : 0).filter((x) => x > nowMs);
        if (future.length) waitMs = Math.min(...future) - nowMs;
      }
      await sleep(Math.max(20, Math.min(waitMs, 5000)));
      continue;
    }
    await Promise.race(running.values());
  }

  const verification = verifyBatch(ledgerPath);
  logEvent(ledgerPath, { event: 'BATCH_RUN_FINISH', conclusion: verification.conclusion, gaps: verification.gaps.length });
  return {
    started_at: startedAt,
    finished_at: nowIso(),
    recovered: recovery.recovered,
    reconcile_at_start: recovery,
    stats,
    verification,
  };
}

export function recoverBatch(ledgerPath) {
  const report = reconcileBatch(ledgerPath, { recover: true });
  for (const id of report.recovered) logEvent(ledgerPath, { event: 'BATCH_RECOVERED_TASK', task_id: id });
  return report;
}
