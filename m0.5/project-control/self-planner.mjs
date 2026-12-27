/**
 * CAI Self-Planner (workspace-safe, no new queue/scheduler/ledger/state engine).
 * Observe -> Plan -> Validate -> Evaluate/Replan cycle integrated with existing backlog loop.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { discoverWork, prioritizeCandidates, buildDependencyGraph } from './continuous-autonomy.mjs';
import { loadExperiences, inspectExperienceStore, updatePolicy, deriveAdaptivePlan, resolveExperienceMode, evaluateExperienceGate } from './adaptive-experience.mjs';
import { contextProfileOf } from './local-resource-policy.mjs';

const nowIso = () => new Date().toISOString();
const sha1 = (x) => crypto.createHash('sha1').update(String(x)).digest('hex').slice(0, 12);

export function loadGoal(goalPath) {
  const raw = JSON.parse(fs.readFileSync(goalPath, 'utf8'));
  if (Array.isArray(raw)) return { version: 1, goals: raw };
  if (raw && Array.isArray(raw.goals)) return raw;
  if (raw && raw.goal) return { version: 1, goals: [raw.goal] };
  throw new Error('INVALID_GOAL');
}

export function observeState({ root, ledgerPath, completionGatePath, candidatesPath, blockerPath, progressPath }) {
  const read = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
  const ledger = read(ledgerPath) || { tasks: [] };
  const gate = read(completionGatePath);
  const candidates = read(candidatesPath);
  const progress = read(progressPath) || { items: {} };
  let blockers = '';
  try { blockers = fs.readFileSync(blockerPath, 'utf8'); } catch {}
  return { ledger, gate, candidates, progress, blockers, observed_at: nowIso() };
}

export function classifyBlocker(text='') {
  const t = String(text).toLowerCase();
  if (/change.?control|lease_refresh|lease_renew|grant_update/.test(t)) return 'BLOCKED_CHANGE_CONTROL';
  if (/owner|sudoers|key rotation|global opencode config|\/owner/.test(t)) return 'BLOCKED_OWNER';
  if (/adb|redbox|physical|device offline/.test(t)) return 'BLOCKED_DEVICE';
  if (/external|governance|r71|authoritative/.test(t)) return 'BLOCKED_EXTERNAL';
  if (/live|not_tested\/live|live-window/.test(t)) return 'BLOCKED_LIVE';
  return 'UNKNOWN';
}

export function analyzeProjectGaps(state) {
  const gaps = [];
  const gate = state.gate;
  if (gate?.summary) gaps.push({type:'gate', summary: gate.summary, projectCompleted: gate.projectCompleted, productionReadiness: gate.productionReadiness});
  const counts = state.candidates?.counts || {};
  for (const [k,v] of Object.entries(counts)) gaps.push({type:'candidate_count', status:k, count:v});
  const blockerLines = String(state.blockers||'').split('\n').filter(l=>/CAI-BLK|WS-GAP/.test(l));
  for (const l of blockerLines.slice(0,30)) gaps.push({type:'blocker', line:l.slice(0,200), classification: classifyBlocker(l)});
  return gaps;
}

export function planFromState({ state, goals, maxItems = 10, repoRoot = process.cwd(), experienceOpts = null, planningContext = null }) {
  // WS637: caller-supplied repoRoot for isolated fixtures/callers whose
  // cwd is not the repository root (default preserves existing behaviour).
  const disc = discoverWork({ repoRoot, ledger: state.ledger });
  const pri = prioritizeCandidates(disc.candidates).slice(0, maxItems);
  const items = [];
  const seen = new Set(Object.keys(state.progress?.items || {}));

  // goals to tasks
  for (const g of (goals || [])) {
    const id = `GOAL-${sha1(g.id || g.title || g)}`;
    if (seen.has(id)) continue;
    items.push({
      id,
      title: String(g.title || g.goal || g).slice(0, 120),
      deps: Array.isArray(g.deps) ? g.deps : [],
      priority: g.priority || 'P1',
      risk: g.risk || 'LOW',
      kind: g.kind || 'goal',
      acceptance: g.acceptance || 'Evidence recorded and tests pass',
      max_retries: 1,
      source: 'goal',
    });
    seen.add(id);
  }

  for (const c of pri) {
    const id = c.task_id;
    if (seen.has(id)) continue;
    if ((c.risk_level || 'LOW') === 'CRITICAL') continue;
    // skip owner/external/physical/live/change-control by heuristic + classification
    const txt = `${c.title} ${c.acceptance_criteria||''} ${c.kind||''} ${c.notes||''}`;
    const cls = classifyBlocker(txt);
    if (['BLOCKED_OWNER','BLOCKED_DEVICE','BLOCKED_EXTERNAL','BLOCKED_CHANGE_CONTROL','BLOCKED_LIVE'].includes(cls)) continue;
    if (/owner|physical|adb|governance|external|live-window|lease_refresh|sudoers/.test(txt.toLowerCase())) continue;
    items.push({
      id,
      title: c.title.slice(0, 120),
      deps: Array.isArray(c.dependencies) ? c.dependencies.filter(d => seen.has(d) || items.some(x=>x.id===d)) : [],
      priority: c.priority || 'P2',
      risk: c.risk_level || 'LOW',
      kind: c.kind || 'discovered',
      acceptance: c.acceptance_criteria || 'Evidence recorded',
      max_retries: 1,
      source: c.source || 'discovery',
      classification: cls,
    });
    seen.add(id);
    if (items.length >= maxItems) break;
  }
  const validated = validatePlan({ version: 1, generated_at: nowIso(), items });

  // WS676 persistent experience (opt-in): the planner READS the shared
  // bounded store and attaches the evidence-backed preference/hints to the
  // plan. Proposal-only: it never reorders, drops or adds items, never
  // changes acceptance criteria, and adopting anything is caller-controlled
  // (authorization NOT_GRANTED). Without experienceOpts the plan is
  // byte-identical to the pre-WS676 output.
  const plannerModeInfo = experienceOpts?.store ? resolveExperienceMode(experienceOpts) : null;
  if (experienceOpts?.store && plannerModeInfo?.mode !== 'OFF') {
    try {
      const health = inspectExperienceStore(experienceOpts.store, { limit: experienceOpts.limit });
      const gate = evaluateExperienceGate(plannerModeInfo, health);
      const loaded = gate.read
        ? loadExperiences(experienceOpts.store, { limit: experienceOpts.limit })
        : { ok: false, reason: gate.reason, file: experienceOpts.store, entries: [], corrupt: health.corrupt || 0, corruptReasons: health.corruptReasons || {} };
      // WS678: a LEGACY caller keeps its WS675–677 proposal output exactly
      // (planner has no `adaptive` flag: it always proposed hints from the
      // store); explicit RECORD/ADAPTIVE modes follow the gate instead.
      const legacyPlanner = plannerModeInfo.mode === 'LEGACY';
      if (loaded.ok) {
        const proposal = updatePolicy(loaded.entries, {}, {
          minRuns: experienceOpts.minRuns, maxModelsPerTask: experienceOpts.maxModelsPerTask,
        });
        const plan = deriveAdaptivePlan(loaded.entries, {
          minRuns: experienceOpts.minRuns, maxRepairs: experienceOpts.maxRepairs,
          servingContext: experienceOpts.servingContext, nowIso: experienceOpts.nowIso || null,
          // WS679: measured per-model ceiling bounds the proposed hint.
          maxServingContext: contextProfileOf(experienceOpts.modelRef || null)?.maxContext ?? null,
        });
        // Per-item preference only for items that DECLARE their taskType
        // (no invented mapping: absence keeps the caller's own selection).
        // WS678 gate: RECORD mode or a DEGRADED store suppresses preference
        // and hints (record/proposal visibility only).
        const itemsWithPref = validated.plan.items.map((it) => {
          if (!gate.preference) return it;
          const tt = it.taskType ? String(it.taskType).toUpperCase() : null;
          const pref = tt && proposal.policy[tt]?.preferred?.length ? proposal.policy[tt].preferred[0] : null;
          return pref ? { ...it, experience_preference: pref } : it;
        });
        validated.plan = {
          ...validated.plan,
          items: itemsWithPref,
          experience: {
            loaded: loaded.entries.length,
            corrupt: loaded.corrupt,
            corruptReasons: loaded.corruptReasons || {},
            health,
            ...(plannerModeInfo?.mode !== 'LEGACY' ? { mode: plannerModeInfo.mode, gate } : {}),
            policy: gate.preference ? proposal.policy : {},
            details: gate.preference ? proposal.details : {},
            hints: (gate.hints || legacyPlanner) ? plan.hints : deriveAdaptivePlan([], { minRuns: experienceOpts.minRuns }).hints,
            basis: plan.basis,
            changed: gate.preference || gate.hints ? plan.changed : false,
            authorization: { granted: false, decision: 'NOT_GRANTED' },
          },
        };
      } else {
        // WS677 readiness: an unreadable/oversized store is surfaced as a
        // BLOCKED health block with no proposal — planning keeps its own
        // defaults and never fails because experience is unavailable.
        const emptyPlan = deriveAdaptivePlan([], { minRuns: experienceOpts.minRuns });
        validated.plan = {
          ...validated.plan,
          experience: {
            loaded: 0,
            corrupt: loaded.corrupt || 0,
            corruptReasons: loaded.corruptReasons || {},
            health,
            ...(plannerModeInfo?.mode !== 'LEGACY' ? { mode: plannerModeInfo.mode, gate } : {}),
            policy: {},
            details: {},
            hints: emptyPlan.hints,
            basis: emptyPlan.basis,
            changed: false,
            authorization: { granted: false, decision: 'NOT_GRANTED' },
          },
        };
      }
    } catch { /* planning must never fail because experience is unreadable */ }
  }
  // WORK903 planning-start retrieval (opt-in, informational only): caller passes
  // planningContext {lessons:[ids]} retrieved via governance --planning. Attached
  // verbatim; never reorders/drops items. Without it, output is byte-identical.
  if (planningContext) {
    validated.plan = { ...validated.plan, planning_context: { lessons: [...(planningContext.lessons || [])], source: planningContext.source || 'governance' } };
  }
  return validated;
}

export function validatePlan(plan) {
  const items = Array.isArray(plan?.items) ? plan.items : [];
  const ids = new Set();
  const errors = [];
  const out = [];
  for (const it of items) {
    const id = String(it.id || '').trim();
    if (!id) { errors.push({ reason: 'MISSING_ID', it }); continue; }
    if (ids.has(id)) { errors.push({ reason: 'DUPLICATE_ID', id }); continue; }
    if (!it.acceptance) { errors.push({ reason: 'MISSING_ACCEPTANCE', id }); continue; }
    ids.add(id);
    out.push({ ...it, id, deps: [...new Set((it.deps || []).map(String).filter(d => d && d !== id))] });
  }
  // dep existence/cycle check
  const byId = new Map(out.map(i => [i.id, i]));
  for (const it of out) it.deps = it.deps.filter(d => byId.has(d));
  // orphaned dependency detection: tasks that depend on items with MISSING_ACCEPTANCE/MISSING_ID/DUPLICATE_ID
  const invalidDepIds = new Set();
  for (const e of errors) {
    if (e.reason === 'MISSING_ACCEPTANCE' || e.reason === 'MISSING_ID') {
      if (e.id) invalidDepIds.add(e.id);
      if (e.it && e.it.id) invalidDepIds.add(String(e.it.id).trim());
    }
    if (e.reason === 'DUPLICATE_ID' && e.id) invalidDepIds.add(e.id);
  }
  for (const it of out) {
    for (const d of it.deps) {
      if (invalidDepIds.has(d)) {
        errors.push({ reason: 'ORPHANED_DEPENDENCY', task_id: it.id, depends_on: d });
      }
    }
  }
  const visiting = new Set(), visited = new Set();
  function dfs(id, stack) {
    if (visiting.has(id)) { errors.push({ reason: 'DEPENDENCY_CYCLE', cycle: [...stack, id] }); return; }
    if (visited.has(id)) return;
    visiting.add(id); stack.push(id);
    for (const d of byId.get(id)?.deps || []) dfs(d, stack);
    stack.pop(); visiting.delete(id); visited.add(id);
  }
  for (const it of out) dfs(it.id, []);
  const hasCycle = errors.some(e => e.reason === 'DEPENDENCY_CYCLE');
  // ok if no cycle and no critical errors (excluding DUPLICATE_ID which is deduped)
  const criticalErrors = errors.filter(e => e.reason !== 'DUPLICATE_ID' && e.reason !== 'ORPHANED_DEPENDENCY');
  return { ok: !hasCycle && criticalErrors.length === 0, plan: { ...plan, items: out }, errors };
}

export function evaluateAndReplan({ plan, progress, maxNew = 3 }) {
  const items = [...(plan.items || [])];
  const byId = new Set(items.map(i => i.id));
  const additions = [];
  for (const it of items) {
    const st = progress?.items?.[it.id];
    if (!st) continue;
    if (st.status === 'FAILED' || st.status === 'FAILED_MAX_RETRIES' || (st.status === 'BLOCKED' && st.blocker_reason === 'UNKNOWN_FAIL_CLOSED')) {
      const priorRemediations = items.filter(x => x.source === 'replan' && x.id.startsWith('REM-') && x.title.includes(it.id)).length;
      if (priorRemediations >= 2) continue; // cap remediation loops
      const rid = `REM-${sha1(it.id + ':' + (st.last_error || st.blocker_reason || 'fail'))}`;
      if (byId.has(rid) || items.some(x=>x.id===rid)) continue;
      additions.push({
        id: rid, title: `Remediate ${it.id}: ${String(st.last_error||st.blocker_reason||'failure').slice(0,60)}`,
        deps: [], priority: 'P1', risk: 'LOW', kind: 'remediation', acceptance: `Root cause identified and evidence recorded for ${it.id}`, max_retries: 1, source: 'replan'
      });
      byId.add(rid);
      if (additions.length >= maxNew) break;
    }
  }
  const next = { ...plan, generated_at: nowIso(), revision: (plan.revision || 0) + 1, items: [...items, ...additions] };
  return validatePlan(next);
}

export function writePlanFile(planPath, plan) {
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  const tmp = planPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(plan, null, 2) + '\n');
  fs.renameSync(tmp, planPath);
}
