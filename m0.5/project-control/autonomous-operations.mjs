#!/usr/bin/env node
/**
 * CAI-WORK-708 — Autonomous Operations Foundation.
 *
 * Application-level lifecycle over the finished WS701–707 stack:
 *
 *   START -> RECOVER -> RECONCILE -> RESUME -> EXECUTE -> VERIFY
 *     -> EVALUATE -> CHECKPOINT
 *
 * This module adds NO new engine: recovery is WS702 resumeBatch,
 * execution/verification are WS701/707, evaluation/improvement are
 * WS706, learning guards are WS675/676. What WS708 adds is the
 * *operations discipline* around them:
 *   - inspect: classify every project in a workspace from ledger +
 *     checkpoint + evidence (done / running / stale-lease / unknown
 *     with-or-without proof / inconsistent / blocked-by-dependency),
 *     read-only;
 *   - recover: resume interrupted projects in dependency order,
 *     never stealing live leases, never re-executing terminal work,
 *     holding HOSTED work while offline (WS702 probe), stopping
 *     honestly on budget exhaustion;
 *   - checkpoint: a tamper-evident snapshot (hashes of ledgers +
 *     events + statuses) written atomically; a tampered checkpoint
 *     is detected and discarded, never trusted;
 *   - report: exact post-recovery state per project (Vietnamese).
 *
 * Hard boundaries:
 * - Default DENY posture inherited: agent tasks still need an injected
 *   executor behind the existing authorizeDispatch gate; this module
 *   never authorizes anything (NOT_GRANTED on every output).
 * - Evidence is never destroyed by recovery: DONE_VERIFIED tasks are
 *   not re-executed; UNKNOWN with a VALID checkpoint replays
 *   idempotently (WS702 verify-before-retry); unproven UNKNOWN is
 *   re-executed only through the engine's own path.
 * - No new ledger/coordinator/scheduler: the checkpoint is a derived
 *   snapshot, never a source of truth — ledgers always win.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadBatchLedger, verifyBatch, reconcileBatch } from './batch-ledger.mjs';
import { classifyInterrupted, isNetworkBoundTask } from './batch-continuity.mjs';
import { parseEvents } from './evaluation-engine.mjs';
import { loadProject, runProject, projectFilePath } from './project-mode.mjs';

export const OPS_SCHEMA = 'cai-autonomous-operations-v1';
export const CHECKPOINT_SCHEMA = 'cai-operations-checkpoint-v1';
const sha256Hex = (d) => crypto.createHash('sha256').update(d).digest('hex');
const readOrNull = (p) => { try { return fs.readFileSync(p); } catch { return null; } };

export const OPS_RULES = Object.freeze({
  inspect: 'Read-only classification per project from envelope + ledger: DONE (envelope terminal-verified), RUNNING_OTHER_WORKER (live lease — never steal), INTERRUPTED_STALE (expired lease), INTERRUPTED_UNKNOWN (no valid checkpoint proof), RESUMABLE_CHECKPOINT (valid checkpoint — replay without re-execution), INCONSISTENT (lost tasks or DONE_WITHOUT_EVIDENCE gaps), VERIFIABLE_DONE (ledger complete, envelope lagging), NOT_STARTED_OR_PARTIAL, BLOCKED_BY_DEPENDENCY. Priority: INCONSISTENT > stale > unknown > checkpoint > live > ready.',
  recover: 'Topological order over spec.dependencies. Terminal projects are skipped untouched; live-leased projects are never stolen; dependency-blocked projects wait. Interrupted projects resume through WS702 (runProject); HOSTED tasks hold while the probe reports offline. Budget (wall-clock across the whole recover) stops further execution with STOPPED_BUDGET_EXHAUSTED.',
  checkpoint: 'Snapshot = sha256(ledger bytes) + sha256(events bytes) + status + acceptance per project, integrity = sha256(canonical JSON). Written atomically (tmp+rename). Tamper (integrity mismatch) => detected, discarded, fresh inspect wins; the checkpoint never overrides ledger truth.',
  evidence: 'Recovery never deletes or rewrites evidence: DONE_VERIFIED tasks keep their artifacts; UNKNOWN replay uses WS702 checkpoint verification; a task whose evidence vanished surfaces as done_without_evidence (INCONSISTENT), never as silent success.',
});

/* ------------------------------------------------------------------ *
 * Discovery + classification (read-only).                             *
 * ------------------------------------------------------------------ */

function discoverProjectIds(workDir) {
  const abs = path.resolve(workDir);
  let names = [];
  try { names = fs.readdirSync(abs); } catch { return []; }
  return names.filter((n) => n.endsWith('.project.json')).map((n) => n.replace(/\.project\.json$/, '')).sort();
}

function projectStateFor({ proj, ledger, classified, reconcile, verification, depStates }) {
  const status = proj?.spec?.status || 'MISSING_ENVELOPE';
  if (status === 'COMPLETED_VERIFIED') return 'DONE';
  if (status === 'BLOCKED' || status === 'STOPPED_BUDGET_EXHAUSTED' || status === 'STOPPED_INVALID_SPEC') return 'BLOCKED';
  if (reconcile.lost_tasks.length || reconcile.done_without_evidence.length) return 'INCONSISTENT';
  if ((depStates || []).some((d) => d !== 'DONE')) return 'BLOCKED_BY_DEPENDENCY';
  if (classified.claimed_live.length) return 'RUNNING_OTHER_WORKER';
  if (classified.stale_leases.length) return 'INTERRUPTED_STALE';
  if (classified.unknown_without_proof.length) return 'INTERRUPTED_UNKNOWN';
  if (classified.unknown_with_checkpoint.length) return 'RESUMABLE_CHECKPOINT';
  if (verification?.conclusion === 'DONE_VERIFIED') return 'VERIFIABLE_DONE';
  if (status === 'COMPLETED_PARTIAL') return 'PARTIAL_TERMINAL';
  return 'NOT_STARTED_OR_PARTIAL';
}

export function inspectWorkspace(workDir, { nowMs = Date.now() } = {}) {
  const abs = path.resolve(workDir);
  const ids = discoverProjectIds(abs);
  const envelopes = new Map();
  for (const id of ids) envelopes.set(id, loadProject(abs, id));
  const depStatusOf = (pid, seen = new Set()) => {
    if (seen.has(pid)) return 'CYCLE';
    seen.add(pid);
    const p = envelopes.get(pid);
    if (!p) return 'MISSING';
    if (p.spec.status === 'COMPLETED_VERIFIED') return 'DONE';
    return p.spec.status;
  };
  const projects = [];
  for (const id of ids) {
    const proj = envelopes.get(id);
    const ledgerPath = proj?.batch?.ledger_path || path.join(abs, `${id}-ledger.json`);
    const ledgerBytes = readOrNull(ledgerPath);
    const eventsBytes = readOrNull(`${ledgerPath}.events.jsonl`) || Buffer.alloc(0);
    let ledger = null; let classified = { stale_leases: [], unknown_with_checkpoint: [], unknown_without_proof: [], claimed_live: [], ready: [] };
    let reconcile = { lost_tasks: [], done_without_evidence: [], dangling_dependencies: [], stale_leases: [] };
    let verification = null; let malformed = 0;
    if (ledgerBytes) {
      try { ledger = loadBatchLedger(ledgerPath); } catch { ledger = null; }
      if (ledger) {
        classified = classifyInterrupted(ledger, { nowMs, evidenceRoot: abs });
        try { reconcile = reconcileBatch(ledgerPath, { recover: false, nowMs }); } catch { /* keep defaults */ }
        // WS716: reuse the reconcile computed just above (verifyBatch
        // would otherwise re-run it — measured ~60% of verify cost).
        verification = verifyBatch(ledgerPath, { reconcile });
        try { malformed = parseEvents(eventsBytes.toString('utf8')).malformed_lines || 0; } catch { malformed = 0; }
      }
    }
    const depStates = (proj?.spec?.dependencies || []).map((d) => depStatusOf(d));
    const state = !proj ? 'CORRUPT_PROJECT_FILE'
      : !ledger ? 'LEDGER_MISSING'
        : projectStateFor({ proj, ledger, classified, reconcile, verification, depStates });
    const counts = {};
    for (const t of ledger?.tasks || []) counts[t.state] = (counts[t.state] || 0) + 1;
    projects.push({
      project_id: id,
      state,
      envelope_status: proj?.spec?.status || null,
      ledger_sha256: ledgerBytes ? sha256Hex(ledgerBytes) : null,
      events_sha256: sha256Hex(eventsBytes),
      malformed_event_lines: malformed,
      task_counts: counts,
      signals: {
        stale_leases: classified.stale_leases.map((s) => s.task_id),
        unknown_without_proof: classified.unknown_without_proof.map((s) => s.task_id),
        unknown_with_checkpoint: classified.unknown_with_checkpoint.map((s) => s.task_id),
        claimed_live: classified.claimed_live.map((s) => s.task_id),
        lost_tasks: reconcile.lost_tasks,
        done_without_evidence: reconcile.done_without_evidence,
        dangling_dependencies: reconcile.dangling_dependencies.length,
      },
      verification: verification ? verification.conclusion : null,
      dependencies: proj?.spec?.dependencies || [],
      has_network_tasks: (ledger?.tasks || []).some((t) => isNetworkBoundTask(t)),
    });
  }
  // Orphan ledgers: *-ledger.json without a project envelope (reported, not executed).
  let orphans = [];
  try {
    orphans = fs.readdirSync(abs)
      .filter((n) => n.endsWith('-ledger.json'))
      .map((n) => n.replace(/-ledger\.json$/, ''))
      .filter((id) => !envelopes.has(id))
      .sort();
  } catch { orphans = []; }
  const cp = readCheckpoint(abs);
  return {
    schema: OPS_SCHEMA, generated_at: new Date(nowMs).toISOString(),
    work_dir: abs, projects, orphans,
    checkpoint: cp ? { exists: true, integrity_ok: cp.integrity_ok, created_at: cp.doc?.created_at || null } : { exists: false, integrity_ok: null },
  };
}

/* ------------------------------------------------------------------ *
 * Checkpoint (derived snapshot, tamper-evident, never truth).         *
 * ------------------------------------------------------------------ */

export const checkpointPath = (workDir) => path.join(path.resolve(workDir), 'operations-checkpoint.json');

function checkpointIntegrity(projects) {
  const canon = JSON.stringify(projects.map((p) => ({
    project_id: p.project_id, state: p.state,
    ledger_sha256: p.ledger_sha256, events_sha256: p.events_sha256,
  })));
  return sha256Hex(canon);
}

export function writeCheckpoint(workDir, inspection) {
  const doc = {
    schema: CHECKPOINT_SCHEMA,
    created_at: inspection.generated_at,
    work_dir: inspection.work_dir,
    projects: inspection.projects.map((p) => ({
      project_id: p.project_id, state: p.state, envelope_status: p.envelope_status,
      ledger_sha256: p.ledger_sha256, events_sha256: p.events_sha256,
      verification: p.verification,
    })),
  };
  doc.integrity_sha256 = checkpointIntegrity(doc.projects);
  const target = checkpointPath(workDir);
  // WS712 multi-process guard: never overwrite a NEWER valid
  // checkpoint with an older snapshot (concurrent recoveries). The
  // checkpoint is a derived snapshot — ledger truth still wins on
  // read — but stale-overwrite would manufacture false drift/tamper
  // signals for the next reader.
  const existing = readCheckpoint(workDir);
  if (existing?.doc?.created_at && existing.doc.created_at > doc.created_at) return existing.doc;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
  fs.renameSync(tmp, target);
  return doc;
}

export function readCheckpoint(workDir) {
  const raw = readOrNull(checkpointPath(workDir));
  if (!raw) return null;
  let doc;
  try { doc = JSON.parse(raw.toString('utf8')); } catch { return { doc: null, integrity_ok: false, corrupt: true }; }
  if (doc?.schema !== CHECKPOINT_SCHEMA || !Array.isArray(doc.projects)) return { doc, integrity_ok: false, corrupt: true };
  return { doc, integrity_ok: checkpointIntegrity(doc.projects) === doc.integrity_sha256, corrupt: false };
}

/** Compare checkpoint snapshot vs fresh inspection: ids whose hashes changed. */
export function checkpointDrift(workDir, inspection) {
  const cp = readCheckpoint(workDir);
  if (!cp?.doc) return { checked: false, drifted: [] };
  const before = new Map(cp.doc.projects.map((p) => [p.project_id, p]));
  const drifted = [];
  for (const p of inspection.projects) {
    const b = before.get(p.project_id);
    if (!b || b.ledger_sha256 !== p.ledger_sha256 || b.events_sha256 !== p.events_sha256) drifted.push(p.project_id);
  }
  return { checked: true, integrity_ok: cp.integrity_ok, drifted };
}

/* ------------------------------------------------------------------ *
 * Recover: topological resume across projects.                        *
 * ------------------------------------------------------------------ */

export function topoOrder(projects) {
  const byId = new Map(projects.map((p) => [p.project_id, p]));
  const out = []; const seen = new Set(); const stack = new Set();
  const visit = (id) => {
    if (seen.has(id)) return;
    if (stack.has(id)) return; // cycle: leave in place; gate reports it
    stack.add(id);
    for (const d of byId.get(id)?.dependencies || []) if (byId.has(d)) visit(d);
    stack.delete(id); seen.add(id); out.push(byId.get(id));
  };
  for (const p of projects) visit(p.project_id);
  return out.filter(Boolean);
}

export async function recoverWorkspace(workDir, {
  agentExecutor = null, shellExecutor = null, probe = null, networkWaitMaxMs = 0,
  wallClockMsMax = 600000, entries = [], writeCheckpointAfter = true,
} = {}) {
  const abs = path.resolve(workDir);
  const started = Date.now();
  const before = inspectWorkspace(abs);
  const cpBefore = readCheckpoint(abs);
  const drift = checkpointDrift(abs, before);
  const report = {
    schema: OPS_SCHEMA,
    started_at: new Date(started).toISOString(),
    finished_at: null,
    checkpoint_before: cpBefore ? { integrity_ok: cpBefore.integrity_ok, corrupt: !!cpBefore.corrupt } : { exists: false },
    checkpoint_tampered: cpBefore ? cpBefore.integrity_ok === false : false,
    drifted_projects: drift.drifted || [],
    connectivity: probe ? 'PROBED' : 'NOT_PROBED',
    projects: [],
    conclusion: 'RUNNING',
  };
  let nextEntries = entries;
  const ordered = topoOrder(before.projects);
  const finalStatus = new Map(ordered.map((p) => [p.project_id, p.envelope_status]));
  let budgetStop = false;
  for (const p of ordered) {
    const row = { project_id: p.project_id, before_state: p.state, action: null, after_status: null };
    report.projects.push(row);
    if (budgetStop) { row.action = 'NOT_ATTEMPTED_BUDGET'; continue; }
    if ((Date.now() - started) > wallClockMsMax) { budgetStop = true; row.action = 'NOT_ATTEMPTED_BUDGET'; continue; }
    if (p.state === 'DONE') { row.action = 'SKIPPED_TERMINAL'; row.after_status = 'COMPLETED_VERIFIED'; continue; }
    if (p.state === 'RUNNING_OTHER_WORKER') { row.action = 'SKIPPED_LIVE_LEASE'; row.after_status = p.envelope_status; continue; }
    if (p.state === 'CORRUPT_PROJECT_FILE' || p.state === 'LEDGER_MISSING') { row.action = 'BLOCKED_CORRUPT'; continue; }
    if (p.state === 'INCONSISTENT') {
      // Lost tasks / evidence-less DONE are ledger-integrity faults:
      // never paper over them by execution; report for Owner action.
      row.action = 'BLOCKED_INCONSISTENT';
      continue;
    }
    const unmetDeps = (p.dependencies || []).filter((d) => finalStatus.get(d) !== 'COMPLETED_VERIFIED');
    if (unmetDeps.length) { row.action = 'BLOCKED_BY_DEPENDENCY'; row.after_status = p.envelope_status; continue; }
    // Offline hold: probe says offline and project has network-bound tasks.
    if (probe && p.has_network_tasks) {
      let online = false;
      try { online = !!(await probe()); } catch { online = false; }
      if (!online) { row.action = 'HELD_OFFLINE'; row.after_status = p.envelope_status; continue; }
    }
    const res = await runProject({
      workDir: abs, projectId: p.project_id,
      agentExecutor, shellExecutor, entries: nextEntries,
      probe, networkWaitMaxMs: Math.max(0, wallClockMsMax - (Date.now() - started)),
    });
    if (res.project?.entries) nextEntries = res.project.entries;
    row.action = res.cache_hit ? 'SKIPPED_TERMINAL' : 'EXECUTED';
    row.after_status = res.project?.spec?.status || res.conclusion;
    row.conclusion = res.conclusion;
    row.acceptance = res.report?.acceptance ? { all_met: res.report.acceptance.all_met, met_count: res.report.acceptance.met_count, total: res.report.acceptance.criteria.length } : null;
    row.evaluation_overall = res.report?.evaluation?.overall?.score ?? null;
    finalStatus.set(p.project_id, row.after_status);
  }
  report.entries = nextEntries;
  report.finished_at = new Date().toISOString();
  report.wall_clock_ms = Date.now() - started;
  if (budgetStop) report.conclusion = 'STOPPED_BUDGET_EXHAUSTED';
  else if (report.projects.every((r) => r.after_status === 'COMPLETED_VERIFIED' || r.action === 'SKIPPED_TERMINAL')) report.conclusion = 'RECOVERED_ALL';
  else report.conclusion = 'PARTIALLY_RECOVERED';
  if (writeCheckpointAfter) {
    const after = inspectWorkspace(abs);
    report.checkpoint_written = writeCheckpoint(abs, after).integrity_sha256;
    report.after = after.projects.map((p) => ({ project_id: p.project_id, state: p.state }));
  }
  report.authorization = { granted: false, decision: 'NOT_GRANTED', note: 'operations orchestrates existing gates; dispatch authority unchanged' };
  return report;
}

export function buildOperationsReportMarkdown(report) {
  if (!report) return '# Operations Report\n\n(Chưa có báo cáo recover.)\n';
  const lines = [
    `# Operations Report — ${new Date(report.finished_at || report.started_at).toISOString()}`,
    '',
    `- **Kết luận:** ${report.conclusion}`,
    `- **Checkpoint trước đó:** ${report.checkpoint_before?.exists === false ? 'không có' : report.checkpoint_before?.integrity_ok ? 'nguyên vẹn' : 'BỊ CAN THIỆP (đã bỏ qua, dùng inspect tươi)'}`,
    `- **Drift so checkpoint:** ${report.drifted_projects?.length ? report.drifted_projects.join(', ') : 'không có'}`,
    `- **Kết nối:** ${report.connectivity}`,
    `- **Thời gian:** ${report.wall_clock_ms ?? '?'}ms`,
    '',
    '## Projects',
  ];
  for (const p of report.projects || []) {
    lines.push(`- **${p.project_id}**: trước=${p.before_state} → hành động=${p.action} → sau=${p.after_status || '-'}${p.conclusion ? ` (${p.conclusion})` : ''}${p.evaluation_overall != null ? ` overall=${p.evaluation_overall}` : ''}`);
  }
  lines.push('', '## Governance', '- Authorization: NOT_GRANTED (operations không tự cấp quyền dispatch).', '- Evidence: recovery không xóa artifact; DONE_VERIFIED giữ nguyên bằng chứng.');
  return lines.join('\n') + '\n';
}
