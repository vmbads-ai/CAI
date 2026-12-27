#!/usr/bin/env node
/**
 * WS580 MVP workflow guide (offline, read-only).
 *
 * Inspects an isolated workspace through the existing WS575 loader and
 * WS576 readiness evaluation, then prints which lifecycle steps are done,
 * what the next exact commands are, and nothing else. It creates nothing,
 * writes nothing, and never claims, authorizes, dispatches, or executes.
 * `--sample-task` prints the bundled sample task JSON to stdout (the
 * caller may redirect it to a file themselves).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveIsolatedWorkspace } from './local-task-submit.mjs';
import { loadIsolatedBoardLedger } from './local-task-board-view.mjs';
import { evaluateTaskReadiness } from './local-task-readiness.mjs';
import { redactSecrets } from './cai-runner.mjs';

export const LOCAL_WORKFLOW_SCHEMA = 'cai-mvp-workflow-guide-v1';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');
export const SAMPLE_TASK_PATH = path.join(REPO_ROOT, 'docs/examples/local-task.sample.json');
export const SAMPLE_TASK = Object.freeze({
  task_id: 'SAMPLE-001',
  title: 'Summarize the local MVP handoff',
  description: 'Read the local MVP handoff and produce a short summary',
  kind: 'documentation',
  task_class: 'LIGHT',
  work_package: 'LOCAL-MVP',
  priority: 'P2',
  assigned_to: 'AUTO',
  dependencies: [],
  required_capabilities: [],
  required_tools: [],
  required_model_capabilities: [],
  resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
  estimated_duration_min: 5,
  estimated_duration_max: 30,
  acceptance_criteria: 'A short summary is recorded as task evidence in a future step',
  source: 'local-task-sample',
  request_id: 'req-sample-001',
  idempotency_key: 'idem-sample-001',
  approval_ref: 'owner-bundle-2026-12-23',
  file_ownership: ['docs/LOCAL-MVP-HANDOFF.md'],
});

function fixFor(code) {
  const fixes = {
    WORKSPACE_REQUIRED: 'pass --workspace <isolated-dir> outside the repository, e.g. a fresh /tmp directory',
    WORKSPACE_INSIDE_REPO: 'choose a workspace outside this repository, e.g. /tmp/my-isolated-workspace',
    WORKSPACE_TOO_BROAD: 'choose a dedicated subdirectory, not the filesystem root',
    WORKSPACE_OPERATIONAL_PATH: 'choose a non-operational directory; supervisor-state paths are refused',
    WORKSPACE_NOT_DIRECTORY: 'point --workspace at a directory path',
    ISOLATED_LEDGER_SYMLINK_REJECTED: 'replace the ledger symlink with a regular file inside the workspace',
    LEDGER_NOT_FOUND: 'submit a task first (see intake/submit commands), or check the workspace path',
    BOARD_CORRUPT: 'restore or recreate the isolated workspace ledger; this guide never repairs it',
    BOARD_SCHEMA_UNSUPPORTED: 'use a cai-task-board-v2 isolated ledger; this guide never migrates it',
    BOARD_INVALID: 'inspect the isolated ledger with mvp:board; this guide never rewrites it',
    TASK_NOT_FOUND: 'list tasks with mvp:board, then copy an existing task ID',
    INPUT_NOT_FOUND: 'check the task file path passed to intake/submit',
  };
  return fixes[code] || 'run with --help and check the workspace/task arguments';
}
function failure(code, message, exitCode = 1) {
  return { ok: false, error: { code, message: redactSecrets(String(message)), fix: fixFor(code) }, exitCode };
}
function notGrantedAuthorization() {
  return {
    required: true,
    granted: false,
    decision: 'NOT_GRANTED',
    reason: 'NO_AUTHORIZATION_EVALUATION_IN_WORKFLOW_GUIDE',
  };
}
function quoteArg(v) {
  const s = String(v);
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\"'\"'`)}'`;
}
function nodeCmd(script, args) {
  return ['node', quoteArg(path.join(SCRIPT_DIR, script)), ...args.map(quoteArg)].join(' ');
}
function plannedSteps({ workspace, taskId, stage, hasTasks }) {
  const q = (v) => quoteArg(v);
  const steps = [
    {
      step: 'intake',
      status: stage === 'NOT_CREATED' || stage === 'WORKSPACE_EMPTY' || stage === 'EMPTY_BOARD' ? 'current' : 'done',
      command: nodeCmd('local-task-intake.mjs', [SAMPLE_TASK_PATH]),
      purpose: 'preview a task JSON file (bundled sample task shown)',
    },
    {
      step: 'submit',
      status: hasTasks ? 'done' : 'pending',
      command: nodeCmd('local-task-submit.mjs', ['--task', SAMPLE_TASK_PATH, '--workspace', workspace]),
      purpose: 'store a validated task in the isolated workspace',
    },
    {
      step: 'board',
      status: hasTasks ? 'done' : 'pending',
      command: nodeCmd('local-task-board-view.mjs', ['--workspace', workspace]),
      purpose: 'list tasks and board states (read-only)',
    },
    {
      step: 'check',
      status: hasTasks ? 'done' : 'pending',
      command: nodeCmd('local-task-readiness.mjs', ['--workspace', workspace, ...(taskId ? ['--task', taskId] : [])]),
      purpose: 'evaluate stored task data offline (readiness only)',
    },
    {
      step: 'export',
      status: hasTasks ? 'current' : 'pending',
      command: nodeCmd('local-task-export.mjs', ['--workspace', workspace, '--task', taskId || '<TASK_ID>', '--include-dependencies']),
      purpose: 'export one task (plus dependency closure) as JSON to stdout',
    },
    {
      step: 'import',
      status: 'pending',
      command: `${nodeCmd('local-task-export.mjs', ['--workspace', workspace, '--task', taskId || '<TASK_ID>', '--include-dependencies', '--json'])} > export.json && ${nodeCmd('local-task-import.mjs', ['--workspace', '<DEST_WORKSPACE>', '--file', 'export.json'])}`,
      purpose: 'redirect the export to a file yourself, then import it into a different isolated workspace',
    },
  ];
  return steps;
}

export function guideIsolatedWorkflow({ workspacePath, taskId = null, cwd = process.cwd() } = {}) {
  const resolved = resolveIsolatedWorkspace(workspacePath, { cwd });
  if (!resolved.ok) return resolved;
  const { workspace, ledgerPath } = resolved;

  const workspaceExists = fs.existsSync(workspace);
  const ledgerExists = workspaceExists && fs.existsSync(ledgerPath);

  let stage;
  let tasks = [];
  let selected = null;
  if (!workspaceExists) {
    stage = 'NOT_CREATED';
    if (taskId) return failure('TASK_NOT_FOUND', `workspace does not exist yet, so task ${redactSecrets(String(taskId))} cannot be found; submit it first`);
  } else if (!ledgerExists) {
    stage = 'WORKSPACE_EMPTY';
    if (taskId) return failure('TASK_NOT_FOUND', `no ledger in the workspace yet, so task ${redactSecrets(String(taskId))} cannot be found; submit it first`);
  } else {
    const loaded = loadIsolatedBoardLedger({ workspacePath: workspace, cwd });
    if (!loaded.ok) return loaded;
    const byId = new Map(loaded.ledger.tasks.map(t => [t.task_id, t]));
    tasks = loaded.ledger.tasks.map(row => {
      const r = evaluateTaskReadiness(row, byId);
      return {
        task_id: String(row.task_id || ''),
        state: typeof row.state === 'string' ? row.state : '',
        priority: typeof row.priority === 'string' ? row.priority : '',
        description: redactSecrets(String(row.description ?? row.title ?? '')),
        readiness: r.readiness,
      };
    });
    stage = tasks.length ? 'HAS_TASKS' : 'EMPTY_BOARD';
    if (taskId) {
      selected = tasks.find(x => x.task_id === String(taskId)) || null;
      if (!selected) return failure('TASK_NOT_FOUND', `task not found in isolated workspace: ${redactSecrets(String(taskId))}; list tasks with mvp:board`);
      stage = 'HAS_TASKS';
    }
  }

  const readinessCounts = {};
  for (const t of tasks) readinessCounts[t.readiness] = (readinessCounts[t.readiness] || 0) + 1;

  return {
    ok: true,
    exitCode: 0,
    guide: {
      ok: true,
      schema: LOCAL_WORKFLOW_SCHEMA,
      mode: 'workflow_guide',
      read_only: true,
      workspace,
      ledger_path: ledgerPath,
      workspace_exists: workspaceExists,
      board_found: ledgerExists,
      stage,
      task_count: tasks.length,
      tasks,
      selected_task: selected,
      readiness_counts: readinessCounts,
      steps: plannedSteps({ workspace, taskId: selected?.task_id || (taskId ? String(taskId) : null), stage, hasTasks: tasks.length > 0 }),
      sample_task_path: SAMPLE_TASK_PATH,
      authorization: notGrantedAuthorization(),
    },
  };
}

const USAGE = [
  'Usage: npm run mvp:workflow -- --workspace <isolated-dir> [--task <task-id>] [--json]',
  '       node m0.5/project-control/local-mvp-workflow.mjs --workspace <isolated-dir> [--task <task-id>] [--json]',
  '       node m0.5/project-control/local-mvp-workflow.mjs --sample-task',
  '  Read-only guide: shows lifecycle progress for an isolated workspace',
  '  and the exact next commands. It creates, writes, claims, and runs',
  '  nothing. --sample-task prints the bundled sample task JSON.',
  '  Exit 0 = guide/sample OK, 1 = workspace/ledger/task error, 2 = usage error.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  const sample = args.includes('--sample-task') || args.includes('--sample');
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json' || a === '--sample-task' || a === '--sample') continue;
    if (a === '--help' || a === '-h') return { help: true };
    const aliases = { '--workspace': 'workspacePath', '--workdir': 'workspacePath', '--task': 'taskId' };
    let key = null;
    let value = null;
    if (aliases[a]) {
      key = aliases[a];
      value = args[i + 1];
      if (!value || value.startsWith('--')) return { usageError: `missing value for ${a}` };
      i++;
    } else if (a.startsWith('--workspace=')) { key = 'workspacePath'; value = a.slice('--workspace='.length); }
    else if (a.startsWith('--workdir=')) { key = 'workspacePath'; value = a.slice('--workdir='.length); }
    else if (a.startsWith('--task=')) { key = 'taskId'; value = a.slice('--task='.length); }
    else if (a.startsWith('-')) return { usageError: `unknown option: ${a}` };
    else return { usageError: `unexpected positional argument: ${a}` };
    if (!value) return { usageError: `missing value for ${a}` };
    if (values[key]) return { usageError: `duplicate option for ${key}` };
    values[key] = value;
  }
  if (sample) return { sample: true, json };
  if (!values.workspacePath) return { usageError: 'missing --workspace <isolated-dir>' };
  if (values.taskId !== undefined && !String(values.taskId).trim()) return { usageError: 'missing value for --task' };
  return { ...values, json, sample: false };
}

function formatHuman(guide) {
  const lines = [
    'LOCAL_MVP_WORKFLOW: GUIDE (read-only; nothing was run or written)',
    `Workspace: ${guide.workspace}`,
    `Stage: ${guide.stage}`,
    `Tasks: ${guide.task_count}`,
  ];
  for (const t of guide.tasks) lines.push(`- ${t.task_id} | ${t.state} | ${t.readiness} | ${t.description}`);
  if (guide.selected_task) lines.push(`Selected task: ${guide.selected_task.task_id} (${guide.selected_task.readiness})`);
  lines.push('Steps:');
  for (const s of guide.steps) {
    lines.push(`  [${s.status}] ${s.step}: ${s.purpose}`);
    lines.push(`      ${s.command}`);
  }
  lines.push(`Sample task: ${guide.sample_task_path}`);
  lines.push('Authorization: NOT_GRANTED (granted: false)');
  return lines.join('\n');
}
function formatErrorHuman(error) {
  return [
    `LOCAL_MVP_WORKFLOW: FAIL ${error.code}: ${redactSecrets(error.message)}`,
    `Fix: ${error.fix}`,
  ].join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_MVP_WORKFLOW: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError, fix: fixFor('WORKSPACE_REQUIRED') } }, null, 2));
    else console.error(`LOCAL_MVP_WORKFLOW: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  if (parsed.sample) {
    console.log(JSON.stringify(SAMPLE_TASK, null, 2));
    return 0;
  }
  const result = guideIsolatedWorkflow({ workspacePath: parsed.workspacePath, taskId: parsed.taskId ?? null });
  if (!result.ok) {
    const error = result.error.fix ? result.error : { ...result.error, fix: fixFor(result.error.code) };
    if (parsed.json) console.error(JSON.stringify({ ok: false, error }, null, 2));
    else console.error(formatErrorHuman(error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.guide, null, 2));
  else console.log(formatHuman(result.guide));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
