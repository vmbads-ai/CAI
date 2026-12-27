// CAI-WORK-702 — offline continuity, crash recovery & automatic resume.
//
// Startup/resume layer over the WS701 batch engine. It does NOT duplicate
// TaskBoard: detection reuses reconcileBatch, execution reuses runBatch
// (which itself re-verifies checkpoints before re-executing — see
// IDEMPOTENT_REPLAY in batch-engine.mjs).
//
// Guarantees provided here:
//   * interrupted tasks are detected and classified (stale lease / UNKNOWN
//     with verifiable checkpoint / UNKNOWN without proof / live-claimed)
//   * UNKNOWN tasks are requeued for a budgeted retry ONLY after the
//     checkpoint check is recorded (never blind)
//   * HOSTED-bound work waits for connectivity instead of burning attempts;
//     LOCAL work keeps flowing offline
//   * idle waiting backs off exponentially (no busy-poll CPU burn)
//   * no model (local or hosted) is needed for correctness of resume
//     bookkeeping: planning/reconcile/replay are pure local file checks.
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { openBatchBoard, reconcileBatch } from './batch-ledger.mjs';
import { runBatch, batchEventsPath } from './batch-engine.mjs';
import { validateCompletionResult, RESULT_SCHEMA_VERSION } from './result-schema.mjs';
import { appendLog, nowIso } from './fs-util.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function isNetworkBoundTask(task) {
  return task?.network === 'HOSTED' || task?.requires_network === true;
}

/**
 * Default connectivity probe: one DNS lookup with a hard timeout.
 * Returns false on ANY error (offline, captive portal DNS failure, ...)
 * and never throws. Tests inject their own probe.
 */
export async function probeConnectivityDefault({ host = 'one.one.one.one', timeoutMs = 2000 } = {}) {
  try {
    await Promise.race([
      dns.promises.lookup(host),
      sleep(timeoutMs).then(() => { throw new Error('PROBE_TIMEOUT'); }),
    ]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Exponential-backoff wait until the probe reports online.
 * Returns { online, waitedMs, probes }. Honors AbortSignal and an
 * optional total budget (0 = wait until online/aborted).
 */
export async function waitForNetwork({ probe, signal = null, maxWaitMs = 0, initialMs = 250, maxMs = 5000 } = {}) {
  const probeFn = probe || probeConnectivityDefault;
  const start = Date.now();
  let delay = initialMs;
  let probes = 0;
  while (true) {
    if (signal?.aborted) return { online: false, waitedMs: Date.now() - start, probes, aborted: true };
    probes += 1;
    let online = false;
    try { online = !!(await probeFn()); } catch { online = false; }
    if (online) return { online: true, waitedMs: Date.now() - start, probes };
    if (maxWaitMs > 0 && Date.now() - start >= maxWaitMs) return { online: false, waitedMs: Date.now() - start, probes };
    await sleep(Math.min(delay, maxMs));
    delay = Math.min(delay * 2, maxMs);
  }
}

let eventLogFailures = 0;
function logEvent(ledgerPath, entry) {
  try { appendLog(batchEventsPath(ledgerPath), entry); return true; } catch { eventLogFailures += 1; return false; }
}

/**
 * Classify every non-terminal task so an operator (or the resume report)
 * can see exactly what an interruption left behind. Pure/read-only except
 * for the checkpoint verification reads.
 */
export function classifyInterrupted(ledger, { nowMs = Date.now(), evidenceRoot = null, readFile = null } = {}) {
  const root = evidenceRoot ? path.resolve(evidenceRoot) : null;
  const read = readFile || ((abs) => fs.readFileSync(abs));
  const out = { stale_leases: [], unknown_with_checkpoint: [], unknown_without_proof: [], claimed_live: [], ready: [] };
  for (const t of ledger?.tasks || []) {
    if (['CLAIMED', 'RUNNING', 'VERIFYING'].includes(t.state)) {
      const expired = !t.lease_expires_at || Date.parse(t.lease_expires_at) <= nowMs;
      if (expired) out.stale_leases.push({ task_id: t.task_id, state: t.state, attempt_count: t.attempt_count });
      else out.claimed_live.push({ task_id: t.task_id, state: t.state, lease_expires_at: t.lease_expires_at });
    } else if (t.state === 'UNKNOWN') {
      let proof = false;
      const cp = t.checkpoint;
      if (cp && Array.isArray(cp.evidence) && cp.evidence.length && root) {
        try {
          proof = validateCompletionResult({
            version: RESULT_SCHEMA_VERSION, evidence: cp.evidence, outputs: cp.outputs || [],
            taskId: t.task_id, evidenceRoot: root, readFile: read,
          }).ok;
        } catch { proof = false; }
      }
      (proof ? out.unknown_with_checkpoint : out.unknown_without_proof)
        .push({ task_id: t.task_id, attempt_count: t.attempt_count, checkpoint: proof ? 'VALID' : 'NONE_OR_INVALID' });
    } else if (['READY', 'CREATED', 'RELEASED'].includes(t.state)) {
      out.ready.push(t.task_id);
    }
  }
  return out;
}

/**
 * Automatic resume entry point (used at process start / by the CLI):
 *   1. classify + recover stale leases (attempt already counted)
 *   2. requeue UNKNOWN tasks to READY with backoff (checkpoint preserved;
 *      the engine re-verifies it after claim and replays without
 *      re-executing when valid — verify-before-retry)
 *   3. probe connectivity once; HOSTED-bound tasks wait inside the engine
 *   4. run the remainder of the batch
 * Live-claimed tasks (lease still valid, presumably another worker) are
 * never stolen.
 */
export async function resumeBatch({
  ledgerPath,
  executor,
  probe = null,
  evidenceRoot = null,
  owner = 'batch-continuity',
  machine = 'MACBOX',
  concurrency = 2,
  maxAttempts = 3,
  backoffMs,
  leaseMs,
  execTimeoutMs = 0,
  networkWaitMaxMs = 0,
  signal = null,
} = {}) {
  if (!executor) throw new Error('resumeBatch requires an executor');
  const board = openBatchBoard(ledgerPath);
  const root = evidenceRoot ? path.resolve(evidenceRoot) : path.dirname(path.resolve(ledgerPath));
  const startedAt = nowIso();

  const before = classifyInterrupted(board.load(), { evidenceRoot: root });
  const recovery = reconcileBatch(ledgerPath, { recover: true });
  logEvent(ledgerPath, { event: 'RESUME_START', recovered_stale: recovery.recovered, unknown_with_checkpoint: before.unknown_with_checkpoint.map((x) => x.task_id), unknown_without_proof: before.unknown_without_proof.map((x) => x.task_id), live_claimed: before.claimed_live.map((x) => x.task_id) });
  for (const id of recovery.recovered) logEvent(ledgerPath, { event: 'BATCH_RECOVERED_TASK', task_id: id });

  // Requeue UNKNOWN (checkpoint preserved for verify-before-retry).
  const requeued = [];
  board.withLock(() => {
    const ledger = board.load();
    for (const t of ledger.tasks) {
      if (t.state === 'UNKNOWN') {
        t.state = 'READY';
        t.next_attempt_at = new Date(Date.now() + 200).toISOString();
        t.updated_at = nowIso();
        t.history = Array.isArray(t.history) ? t.history : [];
        t.history.push({ at: nowIso(), event: 'RESUME_REQUEUE_UNKNOWN', checkpoint: t.checkpoint ? 'PRESENT' : 'NONE', attempt_count: t.attempt_count });
        requeued.push(t.task_id);
      }
    }
    if (requeued.length) board.save(ledger);
  });
  for (const id of requeued) logEvent(ledgerPath, { event: 'RESUME_REQUEUED_UNKNOWN', task_id: id });

  const boundTasks = (board.load().tasks || []).filter(isNetworkBoundTask).map((t) => t.task_id);
  let onlineAtStart = null;
  if (probe) {
    try { onlineAtStart = !!(await probe()); } catch { onlineAtStart = false; }
    logEvent(ledgerPath, { event: 'RESUME_CONNECTIVITY', online: onlineAtStart, network_bound_tasks: boundTasks });
  }

  const run = await runBatch({
    ledgerPath, executor, concurrency, maxAttempts, backoffMs, leaseMs,
    execTimeoutMs, machine, owner, evidenceRoot: root, signal,
    networkProbe: probe, networkWaitMaxMs,
  });

  return {
    started_at: startedAt,
    finished_at: nowIso(),
    classification_before: before,
    recovered_stale: recovery.recovered,
    requeued_unknown: requeued,
    network: { probed: !!probe, online_at_start: onlineAtStart, bound_tasks: boundTasks },
    run,
  };
}
