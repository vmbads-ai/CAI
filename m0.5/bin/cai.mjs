#!/usr/bin/env node
/**
 * CAI-WORK-754 — `cai` CLI: execution-mode selection + delegation.
 *
 *   cai modes
 *   cai run --mode auto|batch|project [--instruction "<nl>"] [--goal <text> | --goal-file <path>]
 *            [--workdir <dir>] [--batch-id <id>] [--project-id <id>] [--max-items N]
 *            [--executor none|shell] [--allow-command-prefix <p> ...] [--resume]
 *            [--concurrency N] [--max-attempts N] [--adaptive-diagnose] [--adaptive-repair] [--repair-plan <path>]
 *
 * This CLI never creates an execution engine: `run` resolves the mode
 * and delegates to the existing Core Runtime (WS701 batch-engine /
 * WS707 project-mode). Shell execution is OFF by default and must be
 * enabled explicitly together with a command-prefix allowlist; a
 * natural-language instruction or `--mode` never overrides
 * authorization or safety policies.
 */
import fs from "node:fs";
import path from "node:path";
import {
  MODES, EXECUTION_MODES, MODE_SELECTION_SCHEMA, INSTRUCTION_CATALOG,
  resolveMode, runByMode, selectAndRun,
} from "../project-control/cai-mode.mjs";
import { makeShellExecutor } from "../project-control/batch-engine.mjs";

const USAGE = [
  "usage: cai modes",
  "       cai run --mode <auto|batch|project> [options]",
  "       cai resume (--batch-id <id> | --project-id <id>) [--workdir <dir>] [run options]  (WS790 one-command recovery-first resume)",
  "",
  "run options:",
  "  --instruction <text>     natural-language mode instruction (e.g. \"Chay tu dong\")",
  "  --goal <text>           goal / work-order text (batch) or goal text (project)",
  "  --goal-file <path>      read the goal text from a file instead",
  "  --workdir <dir>         execution workspace (default: cwd)",
  "  --batch-id <id>         batch id (batch mode)",
  "  --project-id <id>       project id (project mode, required with --resume)",
  "  --max-items <N>         batch scope cap; extra tasks stay deferred (READY)",
  "  --executor none|shell   executor for cmd: tasks (default: none = fail-closed)",
  "  --allow-command-prefix <p>   repeatable command allowlist for --executor shell",
  "  --resume                resume an existing batch/project run (a resume instruction such as 'Tiếp tục project hiện tại' also resumes)",
  "  --concurrency <N>       batch concurrency (default 2)",
  "  --max-attempts <N>      batch max attempts per task (default 3)",
  "  --steps-json <json>     project steps override (array of strings)",
  "  --adaptive-diagnose     attach failure_analysis (root-cause diagnosis, no patch)",
  "  --adaptive-repair       enable deterministic repair from --repair-plan (ownership/sandbox gates apply)",
  "  --repair-plan <path>    JSON deterministic repair plan ({operations:[...]} or one operation)",
  "",
  "examples:",
  "  cai run --mode auto --goal '## Steps\n- [ ] scaffold `cmd: mkdir -p out`' --executor shell --allow-command-prefix mkdir",
  "  cai run --mode batch --instruction \"Chạy ở Batch Mode\" --goal-file workorder.md",
  "  cai run --mode project --project-id DEMO-1 --resume",
  "  cai resume --batch-id DEMO-1 --workdir ./work",
].join("\n");

function parseArgs(argv) {
  const opts = {
    mode: null, instruction: null, goal: null, goalFile: null, workdir: process.cwd(),
    batchId: null, projectId: null, maxItems: null, executor: "none",
    allowCommandPrefixes: [], resume: false, concurrency: null, maxAttempts: null, stepsJson: null,
    help: false, cmd: null, adaptiveDiagnose: false, adaptiveRepair: false, repairPlanPath: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") { opts.help = true; continue; }
    if (a === "--mode") { opts.mode = argv[++i] ?? null; continue; }
    if (a?.startsWith("--mode=")) { opts.mode = a.slice(7); continue; }
    if (a === "--instruction") { opts.instruction = argv[++i] ?? null; continue; }
    if (a?.startsWith("--instruction=")) { opts.instruction = a.slice(15); continue; }
    if (a === "--goal") { opts.goal = argv[++i] ?? null; continue; }
    if (a?.startsWith("--goal=")) { opts.goal = a.slice(7); continue; }
    if (a === "--goal-file") { opts.goalFile = argv[++i] ?? null; continue; }
    if (a?.startsWith("--goal-file=")) { opts.goalFile = a.slice(12); continue; }
    if (a === "--workdir") { opts.workdir = argv[++i] ?? process.cwd(); continue; }
    if (a?.startsWith("--workdir=")) { opts.workdir = a.slice(10); continue; }
    if (a === "--batch-id") { opts.batchId = argv[++i] ?? null; continue; }
    if (a?.startsWith("--batch-id=")) { opts.batchId = a.slice(11); continue; }
    if (a === "--project-id") { opts.projectId = argv[++i] ?? null; continue; }
    if (a?.startsWith("--project-id=")) { opts.projectId = a.slice(13); continue; }
    if (a === "--max-items") { opts.maxItems = Number(argv[++i]); continue; }
    if (a?.startsWith("--max-items=")) { opts.maxItems = Number(a.slice(12)); continue; }
    if (a === "--executor") { opts.executor = argv[++i] ?? "none"; continue; }
    if (a?.startsWith("--executor=")) { opts.executor = a.slice(11); continue; }
    if (a === "--allow-command-prefix") { opts.allowCommandPrefixes.push(argv[++i] ?? ""); continue; }
    if (a?.startsWith("--allow-command-prefix=")) { opts.allowCommandPrefixes.push(a.slice(24)); continue; }
    if (a === "--resume") { opts.resume = true; continue; }
    if (a === "--adaptive-diagnose") { opts.adaptiveDiagnose = true; continue; } // WORK907
    if (a === "--adaptive-repair") { opts.adaptiveRepair = true; continue; } // WORK908
    if (a === "--repair-plan") { opts.repairPlanPath = argv[++i] ?? null; continue; } // WORK908
    if (a?.startsWith("--repair-plan=")) { opts.repairPlanPath = a.slice(14); continue; } // WORK908
    if (a === "--concurrency") { opts.concurrency = Number(argv[++i]); continue; }
    if (a?.startsWith("--concurrency=")) { opts.concurrency = Number(a.slice(14)); continue; }
    if (a === "--max-attempts") { opts.maxAttempts = Number(argv[++i]); continue; }
    if (a?.startsWith("--max-attempts=")) { opts.maxAttempts = Number(a.slice(15)); continue; }
    if (a === "--steps-json") { opts.stepsJson = argv[++i] ?? null; continue; }
    if (a?.startsWith("--steps-json=")) { opts.stepsJson = a.slice(13); continue; }
    if (!opts.cmd && !a.startsWith("-")) { opts.cmd = a; continue; }
    throw new Error(`unknown or misplaced argument: ${a}`);
  }
  return opts;
}

function printJson(label, obj) {
  process.stdout.write(`${label} ${JSON.stringify(obj)}\n`);
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help || !args.cmd) {
    process.stderr.write(USAGE + "\n");
    return args.help ? 0 : 2;
  }
  if (args.cmd === "modes") {
    printJson("CAI_MODES", {
      modes: [...EXECUTION_MODES, MODES.AUTO],
      default: MODES.AUTO,
      rules: [
        "AUTO is the default; it classifies the goal and selects a mode.",
        "Explicit --mode overrides classifier output and natural-language instructions.",
        "Mode selection never overrides authorization or safety policies (gates still apply).",
        "BATCH respects its defined scope (maxItems) and honest acceptance (verifyBatch).",
        "PROJECT supports multiple sequential steps/milestones, dependency gating and a persistent backlog.",
        "Both modes execute on the same Core Runtime: WS701 batch-engine.",
      ],
      instructions: INSTRUCTION_CATALOG,
    });
    return 0;
  }
  if (args.cmd !== "run" && args.cmd !== "resume") {
    process.stderr.write(`cai: unknown subcommand '${args.cmd}' (expected: modes|run|resume)\n${USAGE}\n`);
    return 2;
  }
  // WS790: one-command recovery-first resume. Mode is inferred from the
  // id given; authorization/executor gates below are unchanged.
  if (args.cmd === "resume") {
    args.resume = true;
    if (!args.mode) args.mode = args.projectId ? "project" : "batch";
  }
  let goal = args.goal;
  if (goal === null && args.goalFile) {
    try { goal = fs.readFileSync(path.resolve(args.goalFile), "utf8"); }
    catch (e) {
      process.stderr.write(`cai run: cannot read --goal-file ${args.goalFile}: ${e.message}\n`);
      return 2;
    }
  }
  if (goal === null) goal = "";

  // Resolve first: an invalid --mode must fail CLOSED before any execution.
  const selection = resolveMode({ explicitMode: args.mode, instruction: args.instruction, goal });
  printJson("MODE_SELECTION", selection);
  if (!selection.valid) {
    process.stderr.write(`cai run: invalid mode (${selection.code}); allowed: ${selection.allowed.join(", ")}\n`);
    return 2;
  }

  let repairPlan = null;
  if (args.repairPlanPath) {
    try { repairPlan = JSON.parse(fs.readFileSync(path.resolve(args.repairPlanPath), "utf8")); } catch (e) {
      process.stderr.write(`cai run: cannot read/parse --repair-plan ${args.repairPlanPath}: ${e.message}\n`);
      return 2;
    }
  }

  let steps = null;
  if (args.stepsJson) {
    try { steps = JSON.parse(args.stepsJson); } catch {
      process.stderr.write("cai run: --steps-json is not valid JSON\n");
      return 2;
    }
  }

  // WS789 staged adoption: for BATCH (and AUTO, which re-resolves inside
  // runByMode) a null executor + allowlist makes cai-mode construct the
  // STAGED shell executor. PROJECT keeps the legacy direct executor here
  // (sequential steps share one workspace by design).
  const executor = args.executor === "shell" && selection.mode === "project"
    ? makeShellExecutor({ cwd: path.resolve(args.workdir) })
    : null;

  const runOpts = {
    goal,
    workDir: args.workdir,
    batchId: args.batchId,
    maxItems: Number.isFinite(args.maxItems) ? args.maxItems : null,
    allowedCommandPrefixes: args.allowCommandPrefixes,
    executor,
    resume: args.resume,
    adaptiveDiagnose: args.adaptiveDiagnose, // WORK907
    adaptiveRepair: args.adaptiveRepair || !!args.repairPlanPath, // WORK908
    repairPlan, // WORK908
    projectId: args.projectId,
    steps,
  };
  if (args.concurrency !== null && Number.isFinite(args.concurrency)) runOpts.concurrency = args.concurrency;
  if (args.maxAttempts !== null && Number.isFinite(args.maxAttempts)) runOpts.maxAttempts = args.maxAttempts;

  const result = await runByMode(selection, runOpts);
  printJson("MODE_RUN_RESULT", result);
  const accepted = result.ok === true;
  return accepted ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`;
if (isMain) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((e) => {
      process.stderr.write(`cai: ${String(e?.message || e)}\n`);
      process.exitCode = 1;
    });
}

export { main as caiMain };