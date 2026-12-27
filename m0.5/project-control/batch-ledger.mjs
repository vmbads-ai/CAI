// CAI-WORK-701 (WS-A) — master batch ledger on top of TaskBoard.
//
// The durable source of truth for one batch: requirements, tasks, and a
// `task_manifest` snapshot taken at plan time. Persistence, locking, leases
// and fencing are TaskBoard's (atomic write + FileLock); this module adds
// the batch-level invariants TaskBoard does not check:
//
//   * every task carries requirement_ref / acceptance_criteria /
//     assigned_worker / file_ownership / attempts / evidence / final_result
//   * every requirement is referenced by at least one task (coverage)
//   * DONE_VERIFIED requires recorded evidence (never silent completion)
//   * reconcile() detects what could otherwise disappear silently:
//     LOST tasks (in manifest, absent from board), ORPHANED requirements
//     (no task), DANGLING dependencies, STALE leases (claimed/running but
//     the lease expired -> recovered to READY), UNRECORDED results.
//
// The protected canonical TASK-LEDGER.json is never written by this module;
// each batch lives in its own ledger file.
import fs from 'node:fs';
import path from 'node:path';
import { TaskBoard, BOARD_VERSION, validateBoard } from './task-board.mjs';
import { writeJsonAtomic, readJson, nowIso } from './fs-util.mjs';

export const BATCH_SCHEMA = 'cai-task-board-v2';

export function createBatchLedger(ledgerPath, { batchId, workOrderPath = null, requirements = [], tasks = [], now = null } = {}) {
  const ts = now ?? nowIso();
  const ledger = {
    version: BOARD_VERSION,
    schema: BATCH_SCHEMA,
    updatedAt: ts,
    batch: { id: batchId, created_at: ts, work_order_path: workOrderPath, status: 'PLANNED' },
    requirements: requirements.map((r) => ({ ...r })),
    task_manifest: tasks.map((t) => t.task_id),
    tasks: tasks.map((t) => ({ ...t })),
  };
  const v = validateBatchLedger(ledger);
  if (!v.ok) throw Object.assign(new Error(`BATCH_LEDGER_INVALID: ${v.errors.join('; ')}`), { code: 'BATCH_LEDGER_INVALID', errors: v.errors });
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  writeJsonAtomic(ledgerPath, ledger);
  return ledger;
}

export function openBatchBoard(ledgerPath) {
  return new TaskBoard(ledgerPath, { lockTimeoutMs: 30000 });
}

export function loadBatchLedger(ledgerPath) {
  return readJson(ledgerPath, null);
}

const REQUIRED_TASK_FIELDS = ['task_id', 'requirement_ref', 'description', 'acceptance_criteria', 'assigned_worker', 'state'];

export function validateBatchLedger(ledger) {
  const errors = [];
  if (!ledger || typeof ledger !== 'object') return { ok: false, errors: ['ledger must be object'] };
  const boardV = validateBoard({ tasks: ledger.tasks || [] });
  for (const e of boardV.errors) errors.push(`board:${e}`);
  if (!Array.isArray(ledger.requirements)) errors.push('requirements must be array');
  if (!Array.isArray(ledger.task_manifest)) errors.push('task_manifest must be array');
  const reqIds = new Set((ledger.requirements || []).map((r) => r.id));
  for (const r of ledger.requirements || []) {
    if (!r.id || !r.text) errors.push(`bad requirement:${JSON.stringify(r).slice(0, 80)}`);
  }
  const covered = new Set();
  for (const t of ledger.tasks || []) {
    for (const f of REQUIRED_TASK_FIELDS) {
      if (t[f] === undefined || t[f] === null || t[f] === '') errors.push(`missing ${f}:${t.task_id || '?'}`);
    }
    if (t.requirement_ref && !reqIds.has(t.requirement_ref)) errors.push(`unknown requirement_ref:${t.task_id}:${t.requirement_ref}`);
    if (t.requirement_ref) covered.add(t.requirement_ref);
    if (!Array.isArray(t.file_ownership)) errors.push(`bad file_ownership:${t.task_id}`);
    if (!Number.isInteger(t.attempt_count)) errors.push(`bad attempt_count:${t.task_id}`);
    if (t.state === 'DONE_VERIFIED') {
      if (!Array.isArray(t.evidence) || t.evidence.length === 0) errors.push(`done_without_evidence:${t.task_id}`);
      if (!t.final_result) errors.push(`done_without_final_result:${t.task_id}`);
    }
  }
  for (const r of ledger.requirements || []) {
    if (!covered.has(r.id)) errors.push(`uncovered_requirement:${r.id}`);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Read-only inspection first; with `{ recover: true }` stale leases are
 * released back to READY under the board lock (attempt already counted at
 * claim time, so recovery never grants a free retry).
 */
export function reconcileBatch(ledgerPath, { recover = false, nowMs = Date.now() } = {}) {
  const board = openBatchBoard(ledgerPath);
  const ledger = board.load();
  const report = {
    checked_at: new Date(nowMs).toISOString(),
    recovered: [],
    lost_tasks: [],
    orphaned_requirements: [],
    dangling_dependencies: [],
    done_without_evidence: [],
    unrecorded_results: [],
    stale_leases: [],
  };
  const byId = new Map((ledger.tasks || []).map((t) => [t.task_id, t]));
  for (const id of ledger.task_manifest || []) {
    if (!byId.has(id)) report.lost_tasks.push(id);
  }
  const covered = new Set((ledger.tasks || []).map((t) => t.requirement_ref));
  for (const r of ledger.requirements || []) {
    if (!covered.has(r.id)) report.orphaned_requirements.push(r.id);
  }
  for (const t of ledger.tasks || []) {
    for (const d of t.dependencies || []) {
      if (!byId.has(d)) report.dangling_dependencies.push({ task_id: t.task_id, missing: d });
    }
    if (t.state === 'DONE_VERIFIED') {
      if (!Array.isArray(t.evidence) || t.evidence.length === 0) report.done_without_evidence.push(t.task_id);
      else if (!t.final_result) report.unrecorded_results.push(t.task_id);
    }
    if (['CLAIMED', 'RUNNING', 'VERIFYING'].includes(t.state)) {
      const expired = !t.lease_expires_at || Date.parse(t.lease_expires_at) <= nowMs;
      if (expired) report.stale_leases.push({ task_id: t.task_id, state: t.state, attempt_count: t.attempt_count, lease_id: t.lease_id || null, lease_expires_at: t.lease_expires_at || null });
    }
  }
  if (recover && report.stale_leases.length) {
    board.withLock(() => {
      const fresh = board.load();
      const fById = new Map(fresh.tasks.map((t) => [t.task_id, t]));
      for (const s of report.stale_leases) {
        const t = fById.get(s.task_id);
        if (!t) continue;
        // WS712 multi-process race fix: the stale list was computed from
        // an earlier dry read. Another process may have reclaimed this
        // task in between (new lease). Re-verify INSIDE the lock: only
        // reset when the task is still claimed AND its lease is still
        // the same expired lease — never clobber a live claim.
        if (!['CLAIMED', 'RUNNING', 'VERIFYING'].includes(t.state)) continue;
        if (s.lease_id && t.lease_id !== s.lease_id) continue;
        const stillExpired = !t.lease_expires_at || Date.parse(t.lease_expires_at) <= nowMs;
        if (!stillExpired) continue;
        t.state = 'READY';
        t.owner = null; t.lease_id = null; t.lease_expires_at = null; t.heartbeat_at = null;
        t.next_attempt_at = null;
        t.updated_at = nowIso();
        t.history = Array.isArray(t.history) ? t.history : [];
        t.history.push({ at: nowIso(), event: 'RECOVERED_STALE_LEASE', from_state: s.state, attempt_count: t.attempt_count });
        report.recovered.push(s.task_id);
      }
      board.save(fresh);
    });
  }
  report.ok = report.lost_tasks.length === 0 && report.orphaned_requirements.length === 0
    && report.dangling_dependencies.length === 0 && report.done_without_evidence.length === 0
    && report.unrecorded_results.length === 0 && (recover || report.stale_leases.length === 0);
  return report;
}

/**
 * Honest completion: DONE_VERIFIED only when every requirement is covered
 * by a verified task, nothing is lost/orphaned/dangling, and reconcile is
 * clean. Anything else is PARTIAL_COMPLETE with the gaps named.
 */
export function verifyBatch(ledgerPath, { reconcile: precomputedReconcile = null } = {}) {
  const ledger = loadBatchLedger(ledgerPath);
  if (!ledger) return { conclusion: 'BLOCKED', reason: 'LEDGER_NOT_FOUND', gaps: [`no ledger at ${ledgerPath}`] };
  // WS716: callers that already reconciled this ledger (e.g. ops
  // inspect) may pass the report in instead of paying a second
  // reconcile pass. Default behavior is unchanged.
  const rec = precomputedReconcile || reconcileBatch(ledgerPath, { recover: false });
  const gaps = [];
  const byReq = new Map();
  for (const t of ledger.tasks || []) {
    if (!byReq.has(t.requirement_ref)) byReq.set(t.requirement_ref, []);
    byReq.get(t.requirement_ref).push(t);
  }
  const requirementStatus = [];
  for (const r of ledger.requirements || []) {
    const ts = byReq.get(r.id) || [];
    const done = ts.some((t) => t.state === 'DONE_VERIFIED' && Array.isArray(t.evidence) && t.evidence.length > 0);
    requirementStatus.push({ requirement: r.id, tasks: ts.map((t) => t.task_id), verified: done, states: ts.map((t) => t.state) });
    if (!done) gaps.push(`requirement_not_verified:${r.id} (states: ${ts.map((t) => `${t.task_id}=${t.state}`).join(', ') || 'no task'})`);
  }
  for (const id of rec.lost_tasks) gaps.push(`lost_task:${id}`);
  for (const id of rec.orphaned_requirements) gaps.push(`orphaned_requirement:${id}`);
  for (const d of rec.dangling_dependencies) gaps.push(`dangling_dep:${d.task_id}->${d.missing}`);
  for (const id of rec.done_without_evidence) gaps.push(`done_without_evidence:${id}`);
  for (const s of rec.stale_leases) gaps.push(`stale_lease:${s.task_id} (${s.state})`);
  const counts = {};
  for (const t of ledger.tasks || []) counts[t.state] = (counts[t.state] || 0) + 1;
  return {
    conclusion: gaps.length === 0 ? 'DONE_VERIFIED' : 'PARTIAL_COMPLETE',
    batch_id: ledger.batch?.id ?? null,
    requirements_total: (ledger.requirements || []).length,
    requirements_verified: requirementStatus.filter((x) => x.verified).length,
    tasks_total: (ledger.tasks || []).length,
    state_counts: counts,
    requirement_status: requirementStatus,
    reconcile: rec,
    gaps,
  };
}

export function batchStatus(ledgerPath) {
  const ledger = loadBatchLedger(ledgerPath);
  if (!ledger) return null;
  const counts = {};
  for (const t of ledger.tasks || []) counts[t.state] = (counts[t.state] || 0) + 1;
  return {
    batch_id: ledger.batch?.id ?? null,
    batch_status_field: ledger.batch?.status ?? null,
    requirements: (ledger.requirements || []).length,
    tasks: (ledger.tasks || []).length,
    state_counts: counts,
  };
}
