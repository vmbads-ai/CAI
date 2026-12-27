#!/usr/bin/env node
/**
 * WS575 isolated TaskBoard view (offline, read-only).
 *
 * Reads exactly `<isolated-workspace>/TASK-LEDGER.json` through the existing
 * TaskBoard.load()/validateBoard() APIs after the WS574 workspace resolver
 * has canonicalized and confined the path. It never creates or migrates a
 * workspace/ledger, never acquires the board lock for writing, and never
 * claims, authorizes, dispatches, or executes a task. Authorization is
 * always reported NOT_GRANTED: this view performs no authorization
 * evaluation and infers no dispatch eligibility from board state.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TaskBoard, validateBoard } from './task-board.mjs';
import { resolveIsolatedWorkspace, ISOLATED_LEDGER_FILENAME } from './local-task-submit.mjs';
import { redactSecrets } from './cai-runner.mjs';

export const LOCAL_BOARD_VIEW_SCHEMA = 'cai-local-board-view-v1';
const BOARD_SCHEMA = 'cai-task-board-v2';

function failure(code, message, errors = undefined, exitCode = 1) {
  const error = { code, message };
  if (errors) error.errors = errors;
  return { ok: false, error, exitCode };
}
function notGrantedAuthorization() {
  return {
    required: true,
    granted: false,
    decision: 'NOT_GRANTED',
    reason: 'NO_AUTHORIZATION_EVALUATION_IN_BOARD_VIEW',
  };
}
function text(v, fallback = '') {
  if (typeof v !== 'string') return fallback;
  return redactSecrets(v.trim());
}
function strArray(v) {
  return Array.isArray(v) ? v.filter(x => typeof x === 'string').map(x => redactSecrets(x.trim())) : [];
}

function dependencyViews(row, byId) {
  const deps = Array.isArray(row.dependencies) ? row.dependencies : [];
  return deps.map(d => {
    const depId = String(d);
    const dep = byId.get(depId);
    return {
      task_id: redactSecrets(depId),
      present: !!dep,
      resolved: !!dep,
      state: dep ? String(dep.state || '') : null,
      done_verified: dep ? dep.state === 'DONE_VERIFIED' : false,
    };
  });
}
function dependencySummary(row, byId) {
  const views = dependencyViews(row, byId);
  return {
    dependencies: views.map(v => v.task_id),
    dependencies_resolved: views.every(v => v.present),
    dependencies_satisfied: views.length > 0 ? views.every(v => v.done_verified) : true,
    resolved_count: views.filter(v => v.present).length,
    total_count: views.length,
  };
}

function listItem(row, byId) {
  return {
    task_id: redactSecrets(String(row.task_id || '')),
    description: text(row.description ?? row.title ?? ''),
    priority: typeof row.priority === 'string' ? row.priority : '',
    state: typeof row.state === 'string' ? row.state : '',
    ...dependencySummary(row, byId),
  };
}

function detailItem(row, byId) {
  const depSummary = dependencySummary(row, byId);
  return {
    task_id: redactSecrets(String(row.task_id || '')),
    title: text(row.title ?? row.description ?? ''),
    description: text(row.description ?? row.title ?? ''),
    priority: typeof row.priority === 'string' ? row.priority : '',
    state: typeof row.state === 'string' ? row.state : '',
    kind: typeof row.kind === 'string' ? redactSecrets(row.kind) : null,
    task_class: typeof row.task_class === 'string' ? row.task_class : null,
    work_package: text(row.work_package ?? ''),
    assigned_to: text(row.assigned_to ?? ''),
    acceptance_criteria: text(row.acceptance_criteria ?? row.acceptance ?? ''),
    required_capabilities: strArray(row.required_capabilities),
    required_tools: strArray(row.required_tools),
    required_model_capabilities: strArray(row.required_model_capabilities),
    estimated_duration_min: Number.isFinite(row.estimated_duration_min) ? row.estimated_duration_min : null,
    estimated_duration_max: Number.isFinite(row.estimated_duration_max) ? row.estimated_duration_max : null,
    owner: typeof row.owner === 'string' ? redactSecrets(row.owner) : null,
    lease_present: !!(row.lease_id || row.lease_expires_at),
    dependencies: dependencyViews(row, byId),
    dependencies_resolved: depSummary.dependencies_resolved,
    dependencies_satisfied: depSummary.dependencies_satisfied,
    authorization: notGrantedAuthorization(),
    eligibility: 'NOT_EVALUATED',
    dispatch_evaluated: false,
  };
}

export function loadIsolatedBoardLedger({ workspacePath, cwd = process.cwd() } = {}) {
  const resolved = resolveIsolatedWorkspace(workspacePath, { cwd });
  if (!resolved.ok) return resolved;

  const { workspace, ledgerPath } = resolved;
  let workspaceStat;
  try { workspaceStat = fs.statSync(workspace); }
  catch { return failure('WORKSPACE_NOT_FOUND', 'isolated workspace does not exist; board view does not create it'); }
  if (!workspaceStat.isDirectory()) return failure('WORKSPACE_NOT_DIRECTORY', 'isolated workspace path is not a directory');

  let ledgerStat;
  try { ledgerStat = fs.lstatSync(ledgerPath); }
  catch (e) {
    if (e?.code === 'ENOENT') return failure('LEDGER_NOT_FOUND', 'isolated ledger does not exist in the workspace; board view does not create it');
    return failure('LEDGER_STAT_FAILED', 'could not inspect the isolated ledger');
  }
  if (ledgerStat.isSymbolicLink()) return failure('ISOLATED_LEDGER_SYMLINK_REJECTED', 'isolated ledger must not be a symlink');
  if (!ledgerStat.isFile()) return failure('ISOLATED_LEDGER_NOT_FILE', 'isolated ledger path is not a regular file');

  let ledger;
  try { ledger = new TaskBoard(ledgerPath).load(); }
  catch { return failure('BOARD_CORRUPT', 'isolated ledger is not readable JSON'); }

  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger) || ledger.schema !== BOARD_SCHEMA) {
    return failure('BOARD_SCHEMA_UNSUPPORTED', `isolated ledger must use schema ${BOARD_SCHEMA}; board view does not migrate it`);
  }
  if (!Array.isArray(ledger.tasks)) {
    return failure('BOARD_INVALID', 'isolated ledger failed TaskBoard validation', [{ code: 'BOARD_INVALID', field: 'tasks', message: 'tasks must be an array' }]);
  }

  // validateBoard treats a dependency absent from the board as a missing-dep
  // error. For a *view*, that exact condition is representable data
  // (dependency unresolved), so only non-dependency validation errors fail
  // closed here. No task is ever inferred dispatchable from this view.
  const check = validateBoard(ledger);
  const structuralErrors = (check.errors || []).filter(e => !String(e).startsWith('missing dep:'));
  if (structuralErrors.length) {
    return failure('BOARD_INVALID', 'isolated ledger failed TaskBoard validation', structuralErrors.map(message => ({ code: 'BOARD_INVALID', field: null, message: String(message) })));
  }

  return { ok: true, workspace, ledgerPath, ledger };
}

export function readIsolatedBoard({ workspacePath, taskId = null, cwd = process.cwd() } = {}) {
  const loaded = loadIsolatedBoardLedger({ workspacePath, cwd });
  if (!loaded.ok) return loaded;
  const { workspace, ledgerPath, ledger } = loaded;
  const byId = new Map(ledger.tasks.map(t => [t.task_id, t]));
  const base = {
    ok: true,
    schema: LOCAL_BOARD_VIEW_SCHEMA,
    mode: 'board_view',
    read_only: true,
    workspace,
    ledger_path: ledgerPath,
    ledger_filename: ISOLATED_LEDGER_FILENAME,
    board_schema: ledger.schema,
    board_version: typeof ledger.version === 'string' ? ledger.version : null,
    authorization: notGrantedAuthorization(),
  };

  if (taskId !== null && taskId !== undefined) {
    const row = byId.get(String(taskId));
    if (!row) return failure('TASK_NOT_FOUND', `task not found in isolated workspace: ${String(taskId)}`);
    return { ok: true, exitCode: 0, view: { ...base, task: detailItem(row, byId) } };
  }

  const tasks = ledger.tasks.map(row => listItem(row, byId));
  return { ok: true, exitCode: 0, view: { ...base, count: tasks.length, tasks } };
}

const USAGE = [
  'Usage: npm run mvp:board -- --workspace <isolated-dir> [--task <task-id>] [--json]',
  '       node m0.5/project-control/local-task-board-view.mjs --workspace <isolated-dir> [--task <task-id>] [--json]',
  '  Read-only view of an isolated TaskBoard workspace. It never creates,',
  '  migrates, claims, authorizes, dispatches, or executes anything.',
  '  Exit 0 = view OK, 1 = workspace/ledger/task error, 2 = usage error.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') continue;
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
  if (!values.workspacePath) return { usageError: 'missing --workspace <isolated-dir>' };
  if (values.taskId !== undefined && !String(values.taskId).trim()) return { usageError: 'missing value for --task' };
  return { ...values, json };
}

function formatListHuman(view) {
  const lines = [
    'LOCAL_BOARD_VIEW: PASS (read-only)',
    `Workspace: ${view.workspace}`,
    `Ledger: ${view.ledger_path}`,
    `Tasks: ${view.count}`,
    `Authorization: NOT_GRANTED (granted: false)`,
  ];
  if (!view.tasks.length) lines.push('(no tasks)');
  for (const t of view.tasks) {
    const deps = t.total_count === 0
      ? 'deps: none'
      : `deps: ${t.dependencies_resolved ? 'resolved' : 'unresolved'} (${t.resolved_count}/${t.total_count})`;
    lines.push(`- ${t.task_id} | ${t.priority} | ${t.state} | ${t.description} | ${deps}`);
  }
  return lines.join('\n');
}

function formatDetailHuman(view) {
  const t = view.task;
  const lines = [
    'LOCAL_BOARD_VIEW: PASS (read-only)',
    `Workspace: ${view.workspace}`,
    `Ledger: ${view.ledger_path}`,
    `Task ID: ${t.task_id}`,
    `Description: ${t.description}`,
    `Priority: ${t.priority}`,
    `State: ${t.state}`,
    `Kind: ${t.kind || '(none)'}  Task class: ${t.task_class || '(none)'}`,
    `Acceptance criteria: ${t.acceptance_criteria}`,
    'Dependencies:',
  ];
  if (!t.dependencies.length) lines.push('  - (none)');
  for (const d of t.dependencies) {
    lines.push(d.present
      ? `  - ${d.task_id}: present (${d.state})${d.done_verified ? ', DONE_VERIFIED' : ''}`
      : `  - ${d.task_id}: missing (unresolved)`);
  }
  lines.push(`Authorization: NOT_GRANTED (granted: false)`);
  lines.push(`Eligibility: ${t.eligibility} (state alone never implies dispatchable)`);
  return lines.join('\n');
}

function formatErrorHuman(error) {
  const lines = [`LOCAL_BOARD_VIEW: FAIL ${error.code}: ${error.message}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_BOARD_VIEW: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_BOARD_VIEW: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = readIsolatedBoard({ workspacePath: parsed.workspacePath, taskId: parsed.taskId ?? null });
  if (!result.ok) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.view, null, 2));
  else console.log(result.view.task ? formatDetailHuman(result.view) : formatListHuman(result.view));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
