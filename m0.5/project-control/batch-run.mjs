#!/usr/bin/env node
// CAI-WORK-701 — batch execution CLI.
//
//   node batch-run.mjs plan    <workorder.md> <ledger.json> [--batch-id ID]
//   node batch-run.mjs run     <ledger.json> [--cwd DIR] [--concurrency N]
//                              [--max-attempts N] [--exec-timeout-ms N] [--lease-ms N]
//   node batch-run.mjs resume  <ledger.json> [--cwd DIR] [--concurrency N]
//                              [--max-attempts N] [--exec-timeout-ms N] [--lease-ms N]
//                              [--offline-probe]  (resume: stale-lease recovery +
//                              UNKNOWN requeue + network gate for HOSTED tasks)
//   node batch-run.mjs recover <ledger.json>
//   node batch-run.mjs status  <ledger.json>
//   node batch-run.mjs verify  <ledger.json>   (exit 0 iff DONE_VERIFIED)
//   node batch-run.mjs report  <ledger.json>   (writes <ledger>.report.json)
//   node batch-run.mjs evaluate <ledger.json> [--out FILE] [--workorder FILE]
//                              [--events FILE] [--budget-ms N]
//                              (CAI-WORK-703 read-only 0-100 evaluation:
//                              dimensions, bottlenecks, improvement work order)
//   node batch-run.mjs solve   <ledger.json> [--cwd DIR] [--sandbox DIR]
//                              [--max-strategies N] [--max-experiments N]
//                              [--execute-winners] [--out FILE]
//                              (CAI-WORK-704 adaptive problem solving:
//                              difficulty -> root cause -> strategies ->
//                              sandbox experiments -> evidence selection)
//   node batch-run.mjs loop    <ledger.json> [--work-dir DIR]
//                              [--cycles N] [--agent-calls N] [--wall-clock-ms N]
//                              [--out FILE]
//                              (CAI-WORK-706 automatic evaluation +
//                              improvement execution: sidecar evaluation,
//                              improvement batch via existing gates,
//                              VERIFIED-only learning)
//   node batch-run.mjs project create <goal.md> --project-id ID --work-dir DIR
//   node batch-run.mjs project run    <project.json> --work-dir DIR [--out FILE]
//   node batch-run.mjs project status <project.json> --work-dir DIR
//   node batch-run.mjs project report <project.json> --work-dir DIR [--out FILE]
//                              (CAI-WORK-707 Project Mode: goal -> spec ->
//                              batch -> evaluation/improvement -> verify ->
//                              project report; orchestrates WS701-706,
//                              no new coordinator)
//   node batch-run.mjs ops inspect  <workDir>
//   node batch-run.mjs ops recover  <workDir> [--wall-clock-ms N] [--out FILE]
//   node batch-run.mjs ops status   <workDir>
//                              (CAI-WORK-708 autonomous operations:
//                              START->RECOVER->RECONCILE->RESUME->EXECUTE->
//                              VERIFY->EVALUATE->CHECKPOINT over projects)
//   node batch-run.mjs perf measure <ledger.json> [--reps N]
//   node batch-run.mjs perf report  [--file samples.jsonl]
//                              (CAI-WORK-716 passive performance
//                              observability: timed summaries, budgets,
//                              bottleneck ranking; measures only)
//
// The shell executor runs each task's `cmd:` directive in --cwd and keeps
// the captured output as a checksum-verified evidence artifact. Nothing
// here touches the protected canonical TASK-LEDGER.json, the live plugin,
// or any production store.
import fs from 'node:fs';
import path from 'node:path';
import { parseWorkOrder, decomposeRequirements } from './batch-workorder.mjs';
import { createBatchLedger, batchStatus, verifyBatch, reconcileBatch } from './batch-ledger.mjs';
import { runBatch, makePolicyExecutorForLedger, recoverBatch } from './batch-engine.mjs';
import { resumeBatch, probeConnectivityDefault } from './batch-continuity.mjs';
import { evaluateBatchFile } from './evaluation-engine.mjs';
import { solveBatch, makeSandboxShellRunner } from './adaptive-problem-solving.mjs';
import { runImprovementLoop, loopSummary } from './automatic-loop.mjs';
import { buildProjectSpec, createProject, loadProject, runProject, buildProjectReportMarkdown } from './project-mode.mjs';
import { inspectWorkspace, recoverWorkspace, readCheckpoint, checkpointPath, buildOperationsReportMarkdown } from './autonomous-operations.mjs';
import { PerfCollector, defaultCollector, summarizeSamples, checkBudgets, topBottlenecks, loadSamples } from './performance-observability.mjs';

function arg(args, flag, dflt = null) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : dflt;
}
function out(obj) { console.log(JSON.stringify(obj, null, 2)); }

async function main(argv) {
  const [cmd, target, ...rest] = argv;
  if (!cmd || !target) {
    console.error('usage: batch-run.mjs <plan|run|resume|recover|status|verify|report|evaluate|solve|loop|project|ops|perf> <file> [...]');
    return 2;
  }
  if (cmd === 'plan') {
    const ledgerPath = rest[0];
    if (!ledgerPath) { console.error('plan needs <workorder.md> <ledger.json>'); return 2; }
    const batchId = arg(rest, '--batch-id', 'BATCH');
    const text = fs.readFileSync(target, 'utf8');
    const { requirements, warnings: parseWarnings } = parseWorkOrder(text);
    const { tasks, warnings: decompWarnings } = decomposeRequirements(requirements, { batchId });
    createBatchLedger(path.resolve(ledgerPath), {
      batchId, workOrderPath: path.resolve(target), requirements, tasks,
    });
    out({ ok: true, batch_id: batchId, requirements: requirements.length, tasks: tasks.length, warnings: [...parseWarnings, ...decompWarnings] });
    return 0;
  }
  const ledgerPath = path.resolve(target);
  if (cmd === 'status') { out(batchStatus(ledgerPath)); return 0; }
  if (cmd === 'recover') { out(recoverBatch(ledgerPath)); return 0; }
  if (cmd === 'verify') {
    const v = verifyBatch(ledgerPath);
    out(v);
    return v.conclusion === 'DONE_VERIFIED' ? 0 : 1;
  }
  if (cmd === 'report') {
    const v = verifyBatch(ledgerPath);
    const reportPath = ledgerPath + '.report.json';
    fs.writeFileSync(reportPath, JSON.stringify(v, null, 2) + '\n');
    out({ report: reportPath, conclusion: v.conclusion, gaps: v.gaps });
    return v.conclusion === 'DONE_VERIFIED' ? 0 : 1;
  }
  if (cmd === 'evaluate') {
    // CAI-WORK-703: read-only continuous evaluation. Prints a summary;
    // --out writes the full JSON report, --workorder writes the
    // improvement markdown (plannable by `plan`). Never mutates the
    // ledger or its event log. Exit 1 iff no evaluable ledger.
    const report = evaluateBatchFile(ledgerPath, {
      eventsPath: arg(rest, '--events', null),
      budgetMs: Number(arg(rest, '--budget-ms', '60000')) || 60000,
    });
    const outPath = arg(rest, '--out', null);
    if (outPath) fs.writeFileSync(path.resolve(outPath), JSON.stringify(report, null, 2) + '\n');
    const woPath = arg(rest, '--workorder', null);
    if (woPath && report.improvement_workorder) fs.writeFileSync(path.resolve(woPath), report.improvement_workorder.markdown);
    out({
      conclusion: report.conclusion,
      batch_id: report.batch_id,
      overall: report.overall,
      dimensions: Object.fromEntries(Object.entries(report.dimensions || {}).map(([k, v]) => [k, v.score])),
      bottlenecks: (report.bottlenecks || []).map((b) => ({ id: b.id, kind: b.kind, severity: b.severity, subject: b.subject })),
      improvement_batch_id: report.improvement_workorder?.batch_id ?? null,
      improvement_tasks: report.improvement_workorder?.task_count ?? 0,
      report_file: outPath ? path.resolve(outPath) : null,
      workorder_file: woPath ? path.resolve(woPath) : null,
    });
    return report.conclusion === 'BLOCKED' ? 1 : 0;
  }
  if (cmd === 'solve') {
    // CAI-WORK-704: adaptive problem solving. Detects HARD tasks in the
    // source batch (read-only), classifies root causes from recorded
    // evidence, generates materially different strategies, experiments
    // in per-strategy sandboxes, selects on VERIFIED evidence only.
    // --execute-winners additionally plans+runs the winning strategy as
    // a fresh WS701 batch in --cwd. Exit 1 iff BLOCKED or any hard task
    // stopped with NO_SAFE_SOLUTION.
    const cwd = path.resolve(arg(rest, '--cwd', process.cwd()));
    const sandboxRoot = path.resolve(arg(rest, '--sandbox', path.join(cwd, 'ws704-sandbox')));
    const report = await solveBatch({
      ledgerPath,
      sandboxRoot,
      runner: makeSandboxShellRunner(),
      maxStrategies: Number(arg(rest, '--max-strategies', '4')) || 4,
      maxExperiments: Number(arg(rest, '--max-experiments', '4')) || 4,
      executeWinners: rest.includes('--execute-winners'),
      solutionCwd: cwd,
    });
    const outPath = arg(rest, '--out', null);
    if (outPath) fs.writeFileSync(path.resolve(outPath), JSON.stringify(report, null, 2) + '\n');
    out({
      conclusion: report.conclusion,
      batch_id: report.batch_id,
      hard_tasks: report.hard_tasks,
      solutions: (report.solutions || []).map((s) => ({
        task_id: s.task_id, root_cause: s.root_cause,
        strategies: (s.strategies || []).map((x) => x.kind),
        strategies_excluded: s.strategies_excluded,
        experiments: (s.experiments || []).map((e) => ({ strategy: e.strategy, ok: e.ok, quality: e.quality, reason: e.reason })),
        decision: s.selection.decision, winner: s.selection.winner,
        execution: s.execution ? { batch_id: s.execution.batch_id, conclusion: s.execution.conclusion } : null,
      })),
      learning: { entries_before: report.learning?.entries_before, entries_after: report.learning?.entries_after },
      report_file: outPath ? path.resolve(outPath) : null,
    });
    return report.conclusion === 'BLOCKED' || report.conclusion === 'STOPPED_NO_SAFE_SOLUTION' ? 1 : 0;
  }
  if (cmd === 'loop') {
    // CAI-WORK-706: automatic evaluation + improvement execution.
    // Sidecar (idempotent, read-only) evaluation of the source batch;
    // improvement tasks execute via existing gates (shell executor for
    // cmd tasks; agent tasks require an injected agent executor and
    // stop honestly without one). Agent execution is API-only (needs
    // an injected proposeDiff + authorizeDispatch ALLOW) — the CLI
    // never fabricates either. Exit 1 iff the loop stopped (budget,
    // evaluability, agent executor required, incomplete improvement).
    const workDir = path.resolve(arg(rest, '--work-dir', path.join(path.dirname(ledgerPath), 'ws706-loop')));
    const report = await runImprovementLoop({
      ledgerPath,
      workDir,
      cyclesMax: Number(arg(rest, '--cycles', '2')) || 2,
      agentCallsMax: Number(arg(rest, '--agent-calls', '4')) || 4,
      wallClockMsMax: Number(arg(rest, '--wall-clock-ms', '600000')) || 600000,
    });
    const outPath = arg(rest, '--out', null);
    if (outPath) fs.writeFileSync(path.resolve(outPath), JSON.stringify(report, null, 2) + '\n');
    out({ ...loopSummary(report), ledger_path: report.ledger_path, report_file: outPath ? path.resolve(outPath) : null });
    return report.conclusion.startsWith('COMPLETED') ? 0 : 1;
  }
  if (cmd === 'project') {
    // CAI-WORK-707: `project <create|run|status|report> <file>`.
    // Orchestrates WS701-706 end-to-end; agent execution stays
    // API-only (injected executor behind existing gates).
    const action = target;
    const file = rest[0];
    const workDir = path.resolve(arg(rest, '--work-dir', process.cwd()));
    if (!file) { console.error('usage: batch-run.mjs project <create|run|status|report> <file> --work-dir DIR [...]'); return 2; }
    if (action === 'create') {
      const goalText = fs.readFileSync(path.resolve(file), 'utf8');
      const spec = buildProjectSpec({ goal: goalText, projectId: arg(rest, '--project-id', null) });
      const created = createProject(spec, { workDir });
      out({ ok: created.ok, created: created.created, project_id: spec.project_id, errors: created.errors, project_file: created.ok ? path.join(workDir, `${spec.project_id}.project.json`) : null });
      return created.ok ? 0 : 1;
    }
    const projectId = path.basename(path.resolve(file)).replace(/\.project\.json$/, '');
    const proj = loadProject(workDir, projectId);
    if (!proj) { out({ ok: false, error: 'PROJECT_NOT_FOUND', project_id: projectId }); return 1; }
    if (action === 'status') {
      out({ project_id: proj.spec.project_id, status: proj.spec.status, goal: proj.spec.goal, history: proj.history.map((h) => `${h.at}:${h.status}`) });
      return 0;
    }
    if (action === 'run') {
      const result = await runProject({ workDir, projectId });
      const outPath = arg(rest, '--out', null);
      if (outPath) fs.writeFileSync(path.resolve(outPath), JSON.stringify(result.report, null, 2) + '\n');
      out({ ok: result.ok, conclusion: result.conclusion, cache_hit: result.cache_hit || false, report_file: outPath ? path.resolve(outPath) : null });
      return result.ok ? 0 : 1;
    }
    if (action === 'report') {
      const md = buildProjectReportMarkdown(proj.last_report);
      const outPath = arg(rest, '--out', null);
      if (outPath) fs.writeFileSync(path.resolve(outPath), md);
      console.log(md);
      return proj.last_report ? 0 : 1;
    }
    console.error(`unknown project action: ${action}`);
    return 2;
  }
  if (cmd === 'ops') {
    // CAI-WORK-708: autonomous operations over a workspace of projects.
    //   ops inspect <workDir>                 (read-only classification)
    //   ops recover <workDir> [--out FILE]    (resume interrupted work in
    //                                          dependency order + checkpoint)
    //   ops status  <workDir>                 (checkpoint summary)
    const action = target;
    const workDir = path.resolve(rest.find((a) => !a.startsWith('--')) || target);
    if (action === 'inspect') {
      const insp = inspectWorkspace(workDir);
      out({
        work_dir: insp.work_dir,
        projects: insp.projects.map((p) => ({ project_id: p.project_id, state: p.state, envelope_status: p.envelope_status, verification: p.verification, task_counts: p.task_counts, signals: p.signals })),
        orphans: insp.orphans,
        checkpoint: insp.checkpoint,
      });
      return 0;
    }
    if (action === 'status') {
      const cp = readCheckpoint(workDir);
      if (!cp) { out({ ok: false, error: 'NO_CHECKPOINT' }); return 1; }
      out({ ok: true, integrity_ok: cp.integrity_ok, created_at: cp.doc?.created_at || null, projects: (cp.doc?.projects || []).map((p) => ({ project_id: p.project_id, state: p.state, verification: p.verification })), checkpoint_file: checkpointPath(workDir) });
      return cp.integrity_ok ? 0 : 1;
    }
    if (action === 'recover') {
      const report = await recoverWorkspace(workDir, {
        wallClockMsMax: Number(arg(rest, '--wall-clock-ms', '600000')) || 600000,
      });
      const outPath = arg(rest, '--out', null);
      if (outPath) fs.writeFileSync(path.resolve(outPath), JSON.stringify(report, null, 2) + '\n');
      out({
        conclusion: report.conclusion,
        checkpoint_tampered: report.checkpoint_tampered,
        drifted_projects: report.drifted_projects,
        projects: report.projects.map((p) => ({ project_id: p.project_id, before_state: p.before_state, action: p.action, after_status: p.after_status, conclusion: p.conclusion || null })),
        checkpoint_file: checkpointPath(workDir),
        report_markdown: buildOperationsReportMarkdown(report),
      });
      return report.conclusion === 'RECOVERED_ALL' ? 0 : 1;
    }
    console.error(`unknown ops action: ${action}`);
    return 2;
  }
  if (cmd === 'perf') {
    // CAI-WORK-716: passive performance observability (measure only).
    //   perf measure <ledger.json> [--reps N]  — times evaluate / verify /
    //     reconcile / verify-with-reuse over the given ledger.
    //   perf report [--file samples.jsonl]    — summarize accumulated
    //     samples + budget check + bottleneck ranking.
    const action = target;
    if (action === 'measure') {
      const measureLedger = path.resolve(rest.find((a) => !a.startsWith('--')) || '');
      const reps = Math.max(1, Math.min(20, Number(arg(rest, '--reps', '5')) || 5));
      const collector = new PerfCollector();
      for (let i = 0; i < reps; i++) {
        await collector.timed('evaluate', () => evaluateBatchFile(measureLedger));
        await collector.timed('verify', () => verifyBatch(measureLedger));
        let rec = null;
        await collector.timed('reconcile', () => { rec = reconcileBatch(measureLedger, { recover: false }); return rec; });
        await collector.timed('verify+reuse-reconcile', () => verifyBatch(measureLedger, { reconcile: rec }));
      }
      const summary = summarizeSamples(collector.samples);
      out({
        schema: summary.schema, ledger_path: measureLedger, reps,
        labels: summary.labels,
        bottlenecks: topBottlenecks(summary, { limit: 4 }),
        budgets: checkBudgets(summary, { evaluate: 250, verify: 250, reconcile: 250 }).results,
      });
      return 0;
    }
    if (action === 'report') {
      const file = arg(rest, '--file', null);
      const samples = file ? loadSamples(file) : defaultCollector.samples;
      const summary = summarizeSamples(samples);
      out({ schema: summary.schema, samples: samples.length, labels: summary.labels, bottlenecks: topBottlenecks(summary, { limit: 5 }) });
      return 0;
    }
    console.error(`unknown perf action: ${action}`);
    return 2;
  }
  if (cmd === 'run' || cmd === 'resume') {
    const cwd = path.resolve(arg(rest, '--cwd', process.cwd()));
    // WS792 migration: `run` omits the executor so runBatch's unified
    // policy applies (staged when contract-complete, else legacy direct);
    // `resume` resolves the same policy explicitly because resumeBatch
    // requires an executor argument.
    const common = {
      ledgerPath,
      concurrency: Number(arg(rest, '--concurrency', '2')) || 2,
      maxAttempts: Number(arg(rest, '--max-attempts', '3')) || 3,
      execTimeoutMs: Number(arg(rest, '--exec-timeout-ms', '0')) || 0,
      leaseMs: Number(arg(rest, '--lease-ms', '0')) || undefined,
      evidenceRoot: cwd,
    };
    if (cmd === 'run') {
      const result = await runBatch(common);
      out({ recovered: result.recovered, stats: result.stats, conclusion: result.verification.conclusion, gaps: result.verification.gaps });
      return result.verification.conclusion === 'DONE_VERIFIED' ? 0 : 1;
    }
    const result = await resumeBatch({
      ...common,
      executor: makePolicyExecutorForLedger(ledgerPath, cwd),
      probe: rest.includes('--offline-probe') ? null : probeConnectivityDefault,
    });
    out({
      recovered_stale: result.recovered_stale,
      requeued_unknown: result.requeued_unknown,
      network: result.network,
      stats: result.run.stats,
      conclusion: result.run.verification.conclusion,
      gaps: result.run.verification.gaps,
    });
    return result.run.verification.conclusion === 'DONE_VERIFIED' ? 0 : 1;
  }
  console.error(`unknown command: ${cmd}`);
  return 2;
}

main(process.argv.slice(2)).then((code) => process.exit(code ?? 0)).catch((e) => {
  console.error(JSON.stringify({ ok: false, error: String(e?.message || e) }));
  process.exit(1);
});
