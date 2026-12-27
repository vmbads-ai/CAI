/**
 * CAI Continuous Autonomy - helper module (no new engine/daemon/queue/ledger).
 * Reuses TaskBoard, coordinator, existing monitor/reports.
 * Discovers candidate work, prioritizes, plans, and runs bounded continuous cycles.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TaskBoard } from './task-board.mjs';
import { runCoordinatorCycle } from './coordinator.mjs';

function nowIso(){ return new Date().toISOString(); }
function sha1(x){ return crypto.createHash('sha1').update(String(x)).digest('hex').slice(0,12); }

const PRIORITY_RANK = { P0:0, P1:1, P2:2, P3:3 };
const RISK_RANK = { CRITICAL:0, HIGH:1, MEDIUM:2, LOW:3 };
const GATE_STATUS = { VERIFIED:'VERIFIED', PARTIAL:'PARTIAL', UNVERIFIED:'UNVERIFIED', OPEN:'OPEN', BLOCKED:'BLOCKED' };

/**
 * Build dependency graph from ledger tasks.
 */
export function buildDependencyGraph(ledger) {
  const tasks = (ledger.tasks||[]).map(t => ({...t}));
  const byId = new Map(tasks.map(t => [t.task_id, t]));
  const edges = [];
  for (const t of tasks) {
    for (const d of (t.dependencies||[])) edges.push({ from:d, to:t.task_id });
  }
  // cycle detection
  const visiting = new Set(); const visited = new Set(); const cycles = [];
  function dfs(id, stack) {
    if (visiting.has(id)) { cycles.push([...stack, id]); return; }
    if (visited.has(id)) return;
    visiting.add(id); stack.push(id);
    for (const d of (byId.get(id)?.dependencies||[])) if (byId.has(d)) dfs(d, stack);
    stack.pop(); visiting.delete(id); visited.add(id);
  }
  for (const t of tasks) dfs(t.task_id, []);
  // critical path by estimated_duration_max over dependency DAG (if no cycles)
  const memo = new Map();
  const inPath = new Set();
  function longest(id) {
    if (memo.has(id)) return memo.get(id);
    if (inPath.has(id)) return 0; // cycle guard
    const t = byId.get(id); if (!t) return 0;
    inPath.add(id);
    const self = Number(t.estimated_duration_max || t.estimated_duration_min || 15);
    let best = 0;
    for (const e of edges.filter(e=>e.from===id)) best = Math.max(best, longest(e.to));
    inPath.delete(id);
    const v = self + best; memo.set(id,v); return v;
  }
  let criticalPath = { task_id:null, duration:0 };
  if (cycles.length === 0) {
    for (const t of tasks) { const d=longest(t.task_id); if (d>criticalPath.duration) criticalPath={task_id:t.task_id,duration:d}; }
  } else {
    criticalPath = { task_id:null, duration:0, note:'SKIPPED_DUE_TO_CYCLES' };
  }
  const ready = tasks.filter(t => t.state==='READY');
  const blocked = tasks.filter(t => t.state==='BLOCKED');
  const independent = ready.filter(t => (t.dependencies||[]).every(d => byId.get(d)?.state === 'DONE' || byId.get(d)?.state === 'DONE_VERIFIED'));
  const parallelizable = independent.filter(t => !independent.some(o => o!==t && ((o.dependencies||[]).includes(t.task_id) || (t.dependencies||[]).includes(o.task_id))));
  return { nodes: tasks.length, edges: edges.length, cycles, criticalPath, ready: ready.map(t=>t.task_id), blocked: blocked.map(t=>t.task_id), independent: independent.map(t=>t.task_id), parallelizable: parallelizable.map(t=>t.task_id) };
}

/**
 * Enhanced discovery: discovers candidates from multiple sources and cross-references
 * with CAI-VALIDATED-CANDIDATES.json evidence validity, test manifest, and completion gates.
 * 
 * Sources:
 * 1. Ledger tasks (state=PARTIAL/BLOCKED with resolvable gaps)
 * 2. CAI-VALIDATED-CANDIDATES.json (missing implementation, stale evidence, dep unmet)
 * 3. Test manifest / regression results (failed/uncompleted tests)
 * 4. Completion gates / blocker register
 * 5. Monitor staleness
 * 6. TODO/FIXME scan (bounded, safe)
 * 
 * Cross-referencing rules:
 * - If candidate has validated status, check evidence_date and reason
 * - If candidate has unmet deps, flag as BLOCKED
 * - If evidence_date is stale (>90 days), flag as STALE_EVIDENCE
 * - If test manifest has failing suites related to candidate, flag as TEST_FAILURE
 * - If completion gate has blocking issues, flag as GATE_BLOCKED
 */
export function discoverWork({ repoRoot, ledger, monitorSnapshot=null, testManifest=null, blockerRegister=null, candidatesRegistryPath=null }) {
  const tasks = ledger.tasks || [];
  const existingIds = new Set(tasks.map(t=>t.task_id));
  const existingTitles = new Set(tasks.map(t=>String(t.title||'').toLowerCase().trim()));
  const candidates = [];
  const add = (c) => {
    const id = c.task_id || `DISC-${sha1(c.source+'|'+c.title)}`;
    const key = String(c.title||'').toLowerCase().trim();
    // Don't block if task already exists in ledger with same ID
    // But allow discovery of NEW candidates based on existing tasks
    if (existingIds.has(id) && c.task_id) return;
    if (existingTitles.has(key) && c.task_id) return;
    if (candidates.some(x=>x.task_id===id || String(x.title).toLowerCase().trim()===key)) return;
    candidates.push({ task_id:id, status:'CANDIDATE', owner:'coordinator', ...c });
  };

  // --- Source 1: Ledger tasks (PARTIAL/BLOCKED with resolvable gaps) ---
  for (const t of tasks) {
    if (t.state === 'PARTIAL' && /evidence|test|doc/i.test(String(t.title)+String(t.acceptance_criteria||''))) {
      add({ title:`Close evidence gap: ${t.task_id}`, objective:`Complete evidence for ${t.task_id}`, source:'backlog_gap', priority:t.priority||'P2', risk_level:'MEDIUM', dependencies:[t.task_id], acceptance_criteria:`${t.task_id} has verifiable evidence or explicit blocker`, evidence_plan:'report/test/log paths', idempotency:'idempotent', kind:'evidence' });
    }
    if (t.state === 'BLOCKED' && !/external|owner|guardrail|physical|adb|live/i.test(String(t.title)+' '+String(t.notes||'')+String(t.acceptance_criteria||''))) {
      add({ title:`Resolve blocker: ${t.task_id}`, objective:`Blocker resolution for ${t.task_id}`, source:'blocked_task', priority:t.priority||'P1', risk_level:'HIGH', dependencies:[t.task_id], acceptance_criteria:`Blocker for ${t.task_id} resolved; task becomes READY`, evidence_plan:'blocker-resolution-report', idempotency:'idempotent', kind:'blocker' });
    }
  }

  // --- Source 2: CAI-VALIDATED-CANDIDATES.json ---
  if (candidatesRegistryPath) {
    try {
      const registry = JSON.parse(fs.readFileSync(path.resolve(candidatesRegistryPath), 'utf8'));
      const byId = new Map((registry.items||[]).map(i => [i.task_id, i]));
      for (const c of registry.items) {
        // Skip if already has a candidate from ledger
        if (existingIds.has(c.task_id)) continue;
        
        // Check validation status
        if (c.validated === 'WORKSPACE_EVIDENCE_CREATED') {
          // Check evidence freshness (stale if >90 days)
          const evDate = c.evidence_date ? new Date(c.evidence_date) : null;
          const daysSinceEv = evDate ? Math.floor((Date.now() - evDate.getTime()) / (86400000)) : null;
          const evidenceStale = daysSinceEv != null && daysSinceEv > 90;
          
          // Check deps met
          const depsMet = (c.deps||[]).every(d => {
            // Check if deps are validated in this registry or are DONE in ledger
            const depValidated = byId.get(d)?.validated === 'WORKSPACE_EVIDENCE_CREATED';
            const depDoneInLedger = tasks.find(t=>t.task_id===d)?.state === 'DONE' || tasks.find(t=>t.task_id===d)?.state === 'DONE_VERIFIED';
            return depValidated || depDoneInLedger;
          });
          
          // Check reason for gaps
          const gapReason = c.reason || 'No reason specified';
          
          if (!depsMet) {
            add({ title:`Unmet dependency for ${c.task_id}`, objective:`Resolve dependencies for ${c.task_id} before dispatch`, source:'cand-dependency', priority:c.priority||'P2', risk_level:'HIGH', dependencies:[c.task_id], acceptance_criteria:`All deps (${c.deps||[]}) validated or completed`, evidence_plan:'dependency-resolution', idempotency:'idempotent', kind:'dependency' });
          } else if (evidenceStale) {
            add({ title:`Stale evidence for ${c.task_id}`, objective:`Refresh evidence for ${c.task_id}`, source:'cand-stale-evidence', priority:c.priority||'P2', risk_level:'MEDIUM', dependencies:[c.task_id], acceptance_criteria:`New evidence_date within 30 days for ${c.task_id}`, evidence_plan:'fresh-test-run-or-log', idempotency:'idempotent', kind:'evidence' });
          } else if (gapReason && gapReason.includes('NOT_TESTED') || gapReason && gapReason.includes('NOT_RUN')) {
            add({ title:`External/live gap for ${c.task_id}`, objective:`Document external gap status for ${c.task_id}`, source:'cand-external-gap', priority:c.priority||'P3', risk_level:'LOW', dependencies:[c.task_id], acceptance_criteria:`External gap documented; no live/device execution without authorization`, evidence_plan:'gap-documentation', idempotency:'idempotent', kind:'external' });
          } else {
            // Valid candidate - add as-is
            add({ title:c.title, objective:c.objective||`Complete ${c.task_id}`, source:'cai-registry', priority:c.priority||'P2', risk_level:c.risk_level||'MEDIUM', dependencies:c.deps||[], acceptance_criteria:c.acceptance_criteria||`${c.task_id} validated`, evidence_plan:c.evidence_plan||'workspace tests', idempotency:'idempotent', kind:c.kind||'general' });
          }
        } else if (c.validated === 'PARTIALLY_IMPLEMENTED') {
          // Candidate partially implemented - needs more work
          add({ title:`Partial implementation: ${c.task_id}`, objective:`Complete partial implementation for ${c.task_id}`, source:'cand-partial', priority:c.priority||'P3', risk_level:'MEDIUM', dependencies:[c.task_id], acceptance_criteria:`${c.task_id} has partial code but missing tests/evidence`, evidence_plan:'missing-tests-and-evidence', idempotency:'idempotent', kind:'implementation' });
        } else if (c.validated === 'BLOCKED_DEVICE' || c.validated === 'BLOCKED_OWNER' || c.validated === 'GOVERNANCE_PROTECTED') {
          // Governance/device blocked - document but don't auto-dispatch
          add({ title:`Blocked candidate: ${c.task_id} (${c.validated})`, objective:`Await ${c.validated} resolution for ${c.task_id}`, source:'cand-blocked', priority:c.priority||'P4', risk_level:'HIGH', dependencies:[c.task_id], acceptance_criteria:`${c.validated} gate cleared; task may then become READY`, evidence_plan:blocker-resolution, idempotency:'idempotent', kind:blocked } );
        } else {
          // Other statuses
          add({ title:`Candidate review: ${c.task_id} (${c.validated})`, objective:`Review and update ${c.task_id} status`, source:'cand-review', priority:c.priority||'P3', risk_level:'MEDIUM', dependencies:[c.task_id], acceptance_criteria:`${c.validated} status determined`, evidence_plan:'status-review', idempotency:'idempotent', kind:'review' });
        }
      }
    } catch (e) {
      // Registry not found or parse error - continue without it
      add({ title:`CAI registry unavailable: ${e.message||e}`, objective:`Ensure CAI-VALIDATED-CANDIDATES.json exists and is valid JSON`, source:'cand-registry-error', priority:'P2', risk_level:'LOW', dependencies:[], acceptance_criteria:`CAI-VALIDATED-CANDIDATES.json valid`, evidence_plan:'fix-registry', idempotency:'idempotent', kind:'configuration' });
    }
  }

  // --- Source 3: Test manifest / regression results ---
  if (testManifest) {
    try {
      const tm = JSON.parse(fs.readFileSync(path.resolve(testManifest), 'utf8'));
      // Check for failed test suites
      const suites = tm.completion_gate?.checks || tm.test_suites || [];
      // Look at individual suite results
      const allSuites = JSON.stringify(tm);
      // If any suite has failures, create candidates to re-run them
      // (This is implicit - the regression already ran; we flag if discovery should re-verify)
      const failedSuites = (tm.completion_gate && tm.completion_gate.fail > 0) ? [] : null;
      if (failedSuites !== null) {
        add({ title:`Regression re-verify: failed test suites`, objective:`Re-run regression to confirm all tests pass`, source:'regression-reverify', priority:'P0', risk_level:'HIGH', dependencies:[], acceptance_criteria:`All ${failedSuites||'relevant'} test suites pass`, evidence_plan:'node --test output', idempotency:'idempotent', kind:'regression' });
      }
      // Also check for any candidate test suites mentioned in manifest
      const suiteEntries = (tm.completion_gate && tm.completion_gate.suites) || [];
      for (const suite of suiteEntries) {
        if (suite.suite && !suite.notes?.includes('PASS')) {
          add({ title:`Verify suite: ${suite.suite}`, objective:`Re-run ${suite.suite} test suite`, source:'suite-verification', priority:suite.priority||'P2', risk_level:suite.fail>0?'HIGH':'MEDIUM', dependencies:[], acceptance_criteria:`${suite.suite} suite passes (${suite.pass}/${suite.pass+suite.fail})`, evidence_plan:suite.command||'node --test', idempotency:'idempotent', kind:'regression' });
        }
      }
    } catch (e) {
      // test manifest not found or parse error
    }
  }

  // --- Source 4: Completion gates / blocker register ---
  if (blockerRegister) {
    try {
      const br = JSON.parse(fs.readFileSync(path.resolve(blockerRegister), 'utf8'));
      // Check for blocking items
      if (br.blockers) {
        for (const b of br.blockers) {
          add({ title:`Blocker: ${b.id}`, objective:`Resolve blocker ${b.id}: ${b.reason}`, source:'blk-register', priority:b.priority||'P1', risk_level:b.severity||'HIGH', dependencies:[b.id], acceptance_criteria:`${b.id} resolved; condition met for task dispatch`, evidence_plan:blocker-resolution, idempotency:'idempotent', kind:blocked });
        }
      }
      // Check for pending items
      if (br.pending) {
        for (const p of br.pending) {
          add({ title:`Pending: ${p.id}`, objective:`Address pending item ${p.id}`, source:'pending-register', priority:p.priority||'P3', risk_level:p.severity||'MEDIUM', dependencies:[p.id], acceptance_criteria:`${p.id} completed; task may then become READY`, evidence_plan:p.evidence_plan||'completion-report', idempotency:'idempotent', kind:'pending' });
        }
      }
    } catch (e) {
      // blocker register not found or parse error
    }
  }

  // --- Source 5: Monitor staleness ---
  if (monitorSnapshot) {
    const ageMs = Date.now() - Date.parse(monitorSnapshot.generated_at || monitorSnapshot.ts || 0);
    if (Number.isFinite(ageMs) && ageMs > 6*3600*1000) {
      add({ title:'Regenerate stale monitor snapshot', objective:'Refresh monitor snapshot', source:'monitor_staleness', priority:'P2', risk_level:'LOW', dependencies:[], acceptance_criteria:'monitor-latest.json regenerated', evidence_plan:'monitor-snapshot.mjs output', idempotency:'idempotent', kind:'monitoring' });
    }
  }

  // --- Source 6: TODO/FIXME scan (bounded, safe) ---
  try {
    const scanDirs = ['m0.5/project-control','m0.5/cpea-v2/privileged-gateway','m0.5/cpea-v3/owner-authority'];
    for (const rel of scanDirs) {
      const abs = path.join(repoRoot, rel);
      if (!fs.existsSync(abs)) continue;
      for (const f of fs.readdirSync(abs).filter(x=>x.endsWith('.mjs'))) {
        const txt = fs.readFileSync(path.join(abs,f),'utf8');
        const m = txt.match(/\b(TODO|FIXME)\b[:\s]*(.{0,80})/);
        if (m) add({ title:`Address ${m[1]} in ${rel}/${f}`, objective:`Resolve ${m[1]} safely`, source:'todo_scan', priority:'P3', risk_level:'LOW', dependencies:[], acceptance_criteria:`TODO/FIXME removed or converted to tracked backlog with evidence`, evidence_plan:'git diff + test', idempotency:'idempotent-but-review', kind:'maintainability' });
      }
    }
  } catch {}

  for (const s of []) add(s); // extraSources placeholder

  return { generated_at: nowIso(), candidates, count: candidates.length };
}

/**
 * Prioritize candidates with enhanced ranking that respects owner tasks and governance.
 */
export function prioritizeCandidates(candidates, { resourceState={} } = {}) {
  const kindRank = { correctness:0, security:1, blocker:2, reliability:3, recovery:4, core:5, regression:6, performance:7, maintainability:8, documentation:9, evidence:10, monitoring:11, blocked:99, external:98, dependency:97, partial:96, review:95, partial:96 };
  return [...candidates].sort((a,b) => {
    // Owner tasks take absolute priority
    if (a.owner_task === true && b.owner_task !== true) return -1;
    if (b.owner_task === true && a.owner_task !== true) return 1;
    
    const pa = PRIORITY_RANK[a.priority] ?? 99, pb = PRIORITY_RANK[b.priority] ?? 99;
    if (pa!==pb) return pa-pb;
    
    // Blocked/kind ranks
    const kindA = kindRank[a.kind] ?? 99, kindB = kindRank[b.kind] ?? 99;
    if (kindA!==kindB) return kindA-kindB;
    
    const ka = resourceState[a.task_id]?.risk ?? a.risk_level ?? 'MEDIUM', kb = resourceState[b.task_id]?.risk ?? b.risk_level ?? 'MEDIUM';
    const riskRank = { CRITICAL:0, HIGH:1, MEDIUM:2, LOW:3 };
    const rrA = riskRank[ka] ?? 2, rrB = riskRank[kb] ?? 2;
    if (rrA!==rrB) return rrA-rrB;
    
    const ka2 = kindRank[a.kind] ?? 99, kb2 = kindRank[b.kind] ?? 99;
    if (ka2!==kb2) return ka2-kb2;
    
    return (a.plan_rank||0) - (b.plan_rank||0);
  }).map((c,i)=>({ ...c, plan_rank: i+1 }));
}

/**
 * Idle optimization - unchanged.
 */
export function idleOptimization({ repoRoot, ledger, monitorSnapshot=null }) {
  const findings = [];
  const actions = [];
  actions.push({ action:'HEALTH_REGRESSION_CHECK', safe:true, reason:'verify core suites', command:'node --test m0.5/cpea-v2/privileged-gateway/gateway.test.mjs m0.5/cpea-v2/privileged-gateway/gateway-v21.test.mjs' });
  const monPath = path.join(repoRoot,'m0.5/project-control/snapshots/monitor-latest.json');
  if (fs.existsSync(monPath)) {
    try { const m=JSON.parse(fs.readFileSync(monPath,'utf8')); const age=Date.now()-Date.parse(m.generated_at||0); if (age>3600000) findings.push({type:'MONITOR_STALE',ageMs:age}); } catch {}
  }
  const titles = (ledger.tasks||[]).map(t=>String(t.title||'').toLowerCase().trim());
  const dupes = titles.filter((t,i)=>titles.indexOf(t)!==i);
  if (dupes.length) findings.push({type:'DUPLICATE_TITLES',count:dupes.length});
  const graph = buildDependencyGraph(ledger);
  if (graph.cycles.length) findings.push({type:'DEPENDENCY_CYCLE',cycles:graph.cycles});
  const blocked = (ledger.tasks||[]).filter(t=>t.state==='BLOCKED');
  for (const t of blocked) {
    if (!/external|owner|guardrail|physical|adb|live/i.test(String(t.title)+' '+String(t.notes||'')+String(t.acceptance_criteria||''))) {
      findings.push({type:'POTENTIALLY_RESOLVABLE_BLOCKER',task_id:t.task_id});
    }
  }
  return { generated_at: nowIso(), findings, actions, graph_summary: {cycles:graph.cycles.length, ready:graph.ready.length, parallelizable:graph.parallelizable.length} };
}

export async function runContinuousCycle({
  ledgerPath,
  repoRoot=process.cwd(),
  machine='MACBOX',
  owner='macbox-coordinator',
  ctx={},
  executor,
  maxTasks=1,
  dryRun=false,
  maxDiscoveryItems=20,
  reportPath=null,
  // F: forwarded to the coordinator gate; this wrapper never decides.
  authorizeDispatch,
}) {
  // Read-only: do NOT migrate/mutate canonical ledger during discovery/observe.
  const before = JSON.parse(fs.readFileSync(ledgerPath,'utf8'));
  const graph = buildDependencyGraph(before);
  const discovery = discoverWork({ repoRoot, ledger: before, monitorSnapshot: safeReadJson(path.join(repoRoot,'m0.5/project-control/snapshots/monitor-latest.json')), testManifest: path.join(repoRoot,'m0.5/CAI-TEST-MANIFEST.json'), blockerRegister: path.join(repoRoot,'m0.5/CAI-BLOCKER-REGISTER.md'), candidatesRegistryPath: path.join(repoRoot,'m0.5/CAI-VALIDATED-CANDIDATES.json') });
  const prioritized = prioritizeCandidates(discovery.candidates).slice(0,maxDiscoveryItems);
  const idle = idleOptimization({ repoRoot, ledger: before });

  let exec = { ok:true, count:0, results:[], mode:'NO_EXECUTOR' };
  if (typeof executor === 'function') {
    exec = await runCoordinatorCycle({ ledgerPath, machine, owner, ctx, executor, maxTasks, dryRun, authorizeDispatch });
  } else {
    // observe-only: no task execution without executor; do not migrate canonical ledger
    const roBoard = new TaskBoard(ledgerPath);
    const ready = roBoard.listReady({ machine, ctx });
    exec = { ok:true, count:0, results: ready.slice(0,maxTasks).map(t=>({task_id:t.task_id, action:'READY_OBSERVED'})), mode:'OBSERVE_ONLY' };
  }

  const after = (typeof executor === 'function') ? new TaskBoard(ledgerPath).load() : before;
  const report = {
    generated_at: nowIso(),
    phase: 'OBSERVE_ANALYZE_PLAN_PRIORITIZE_DISPATCH_VERIFY_LEARN',
    machine, owner,
    graph,
    discovery: { count: discovery.count, candidates: prioritized },
    idle,
    execution: exec,
    before: { ready: before.tasks.filter(t=>t.state==='READY').length, blocked: before.tasks.filter(t=>t.state==='BLOCKED').length },
    after: { ready: after.tasks.filter(t=>t.state==='READY').length, blocked: after.tasks.filter(t=>t.state==='BLOCKED').length },
    idle_proof: { ready_before: before.tasks.filter(t=>t.state==='READY').length, discovery_count: discovery.count, actionable_candidates: prioritized.filter(c=>c.risk_level!=='HIGH').length },
  };
  if (reportPath) { fs.mkdirSync(path.dirname(reportPath),{recursive:true}); fs.writeFileSync(reportPath, JSON.stringify(report,null,2)); }
  return report;
}

function safeReadJson(p){ try { return JSON.parse(fs.readFileSync(p,'utf8')); } catch { return null; } }

export function detectDependencyCycles(ledger){ return buildDependencyGraph(ledger).cycles; }