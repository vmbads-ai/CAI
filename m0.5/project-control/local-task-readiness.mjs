#!/usr/bin/env node
/**
 * WS576 isolated task readiness check (offline, read-only).
 *
 * Reads an isolated TaskBoard workspace through the WS575 read-only loader
 * (WS574 path confinement + TaskBoard.load/validateBoard) and evaluates
 * each task's stored data only: field/handler shape, dependency states,
 * and whether capability/tool/model/resource sufficiency can be judged at
 * all. This command has no trusted worker inventory, so sufficiency that
 * depends on one is reported NOT_EVALUATED rather than guessed. It never
 * creates or writes a ledger, changes task state/history, evaluates any
 * authorization, or starts any external process.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BOARD_STATES } from './task-board.mjs';
import { loadIsolatedBoardLedger } from './local-task-board-view.mjs';
import { getKnownCapabilities } from './capability-profile.mjs';
import { normalizeHandlerParams } from './handler-params.mjs';
import { redactSecrets } from './cai-runner.mjs';

export const LOCAL_READINESS_SCHEMA = 'cai-local-readiness-check-v1';
const KNOWN_CAPABILITIES = new Set(getKnownCapabilities());
const ACCEPTED_TASK_CLASSES = new Set(['LIGHT', 'VERY_LIGHT', 'MEDIUM', 'HEAVY', 'REPORT', 'VERIFY', 'GOVERNANCE']);
const ASSIGNED_VALUES = new Set(['AUTO', 'MACBOX', 'TVBOX', 'BOTH']);
const RESOURCE_KEYS = new Set(['ram_mb', 'cpu_cores', 'disk_mb']);
const HANDLER_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;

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
    reason: 'NO_AUTHORIZATION_EVALUATION_IN_READINESS_CHECK',
  };
}
function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function nonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function reason(list, code, field, message) {
  list.push({ code, field: field || null, message: redactSecrets(String(message)) });
}
function check(name, status, reasons, extra = {}) {
  return { check: name, status, reasons, ...extra };
}

function schemaCheck(row) {
  const blocked = [];
  const unknown = [];

  if (!nonEmptyString(row.task_id)) reason(blocked, 'MISSING_FIELD', 'task_id', 'task_id must be a non-empty string');
  const description = row.description ?? row.title;
  if (!nonEmptyString(description)) reason(blocked, 'MISSING_FIELD', 'description', 'description (or title) must be a non-empty string');
  const acceptance = row.acceptance_criteria ?? row.acceptance;
  if (!nonEmptyString(acceptance)) reason(blocked, 'MISSING_FIELD', 'acceptance_criteria', 'acceptance_criteria (or acceptance) must be a non-empty string');
  if (!['P0', 'P1', 'P2', 'P3'].includes(row.priority)) reason(blocked, 'INVALID_VALUE', 'priority', 'priority must be one of P0, P1, P2, P3');
  if (!BOARD_STATES.includes(row.state)) reason(blocked, 'INVALID_VALUE', 'state', 'state is outside the TaskBoard state vocabulary');
  if (row.work_package !== undefined && row.work_package !== null && !nonEmptyString(row.work_package)) {
    reason(blocked, 'INVALID_TYPE', 'work_package', 'work_package must be a non-empty string when present');
  }
  if (row.assigned_to !== undefined && row.assigned_to !== null) {
    if (typeof row.assigned_to !== 'string' || !ASSIGNED_VALUES.has(row.assigned_to.trim().toUpperCase())) {
      reason(blocked, 'INVALID_VALUE', 'assigned_to', 'assigned_to must be AUTO, MACBOX, TVBOX or BOTH when present');
    }
  }

  const tc = row.task_class;
  if (tc === undefined || tc === null || (typeof tc === 'string' && tc.trim() === '') || (typeof tc === 'string' && tc.trim().toUpperCase() === 'UNKNOWN')) {
    reason(unknown, 'TASK_CLASS_UNSPECIFIED', 'task_class', 'task_class is unspecified, so the task cannot be classified from stored data');
  } else if (typeof tc !== 'string') {
    reason(blocked, 'INVALID_TYPE', 'task_class', 'task_class must be a string when present');
  } else if (!ACCEPTED_TASK_CLASSES.has(tc.trim().toUpperCase())) {
    reason(blocked, 'UNKNOWN_TASK_CLASS', 'task_class', 'task_class is outside the accepted task-class vocabulary');
  }

  for (const field of ['estimated_duration_min', 'estimated_duration_max']) {
    const v = row[field];
    if (v !== undefined && v !== null && (!Number.isInteger(v) || v < 0)) {
      reason(blocked, 'INVALID_VALUE', field, `${field} must be a non-negative integer when present`);
    }
  }
  if (Number.isInteger(row.estimated_duration_min) && Number.isInteger(row.estimated_duration_max)
    && row.estimated_duration_min >= 0 && row.estimated_duration_max >= 0
    && row.estimated_duration_min > row.estimated_duration_max) {
    reason(blocked, 'INVALID_VALUE', 'estimated_duration_min', 'estimated_duration_min must not exceed estimated_duration_max');
  }

  if (!Array.isArray(row.dependencies)) {
    reason(blocked, 'INVALID_TYPE', 'dependencies', 'dependencies must be an array');
  } else {
    const seen = new Set();
    for (const d of row.dependencies) {
      if (!nonEmptyString(d)) { reason(blocked, 'INVALID_TYPE', 'dependencies', 'dependencies entries must be non-empty strings'); continue; }
      const depId = d.trim();
      if (seen.has(depId)) reason(blocked, 'DUPLICATE_DEPENDENCY', 'dependencies', 'dependencies contains a duplicate entry');
      seen.add(depId);
      if (row.task_id && depId === row.task_id) reason(blocked, 'SELF_DEPENDENCY', 'dependencies', 'a task must not depend on itself');
    }
  }

  if (blocked.length) return check('schema', 'BLOCKED', blocked);
  if (unknown.length) return check('schema', 'NOT_EVALUATED', unknown);
  return check('schema', 'PASS', []);
}

function capabilityCheck(row) {
  const blocked = [];
  const needyFields = [];
  const fields = [
    ['required_capabilities', true],
    ['required_tools', false],
    ['required_model_capabilities', false],
  ];
  for (const [field, knownOnly] of fields) {
    const v = row[field];
    if (v === undefined || v === null) continue;
    if (!Array.isArray(v)) { reason(blocked, 'INVALID_TYPE', field, `${field} must be an array when present`); continue; }
    let entries = 0;
    for (const entry of v) {
      if (!nonEmptyString(entry)) { reason(blocked, 'INVALID_TYPE', field, `${field} entries must be non-empty strings`); continue; }
      entries++;
      if (knownOnly && !KNOWN_CAPABILITIES.has(entry.trim())) {
        reason(blocked, 'UNKNOWN_CAPABILITY', field, 'required_capabilities contains a value outside the known capability vocabulary');
      }
    }
    if (entries > 0) needyFields.push(field);
  }
  if (blocked.length) return check('capabilities', 'BLOCKED', blocked);
  if (needyFields.length) {
    const reasons = [];
    for (const field of needyFields) reason(reasons, 'NO_WORKER_INVENTORY', field, `${field} cannot be judged without a trusted worker inventory (none selected here)`);
    return check('capabilities', 'NOT_EVALUATED', reasons);
  }
  return check('capabilities', 'PASS', []);
}

function resourceCheck(row) {
  const rr = row.resource_requirements;
  if (rr === undefined || rr === null) {
    const reasons = [];
    reason(reasons, 'MISSING_RESOURCE_REQUIREMENTS', 'resource_requirements', 'resource_requirements is absent, so resource sufficiency cannot be judged from stored data');
    return check('resources', 'NOT_EVALUATED', reasons);
  }
  const blocked = [];
  if (!isPlainObject(rr)) {
    reason(blocked, 'INVALID_TYPE', 'resource_requirements', 'resource_requirements must be an object when present');
    return check('resources', 'BLOCKED', blocked);
  }
  for (const key of Object.keys(rr)) {
    if (!RESOURCE_KEYS.has(key)) reason(blocked, 'UNKNOWN_RESOURCE_FIELD', 'resource_requirements', 'resource_requirements contains an unsupported key');
    else if (!Number.isFinite(rr[key]) || rr[key] < 0) reason(blocked, 'INVALID_RESOURCE_VALUE', `resource_requirements.${key}`, `resource_requirements.${key} must be a finite number >= 0`);
  }
  if (blocked.length) return check('resources', 'BLOCKED', blocked);
  const anyPositive = ['ram_mb', 'cpu_cores', 'disk_mb'].some(k => Number(rr[k]) > 0);
  if (!anyPositive) return check('resources', 'PASS', []);
  const reasons = [];
  reason(reasons, 'NO_WORKER_INVENTORY', 'resource_requirements', 'resource sufficiency cannot be judged without a trusted worker inventory (none selected here)');
  return check('resources', 'NOT_EVALUATED', reasons);
}

function handlerCheck(row) {
  const blocked = [];
  const h = row.handler;
  if (h !== undefined && h !== null && h !== '') {
    if (typeof h !== 'string' || !HANDLER_RE.test(h.trim())) {
      reason(blocked, 'INVALID_HANDLER', 'handler', 'handler must be a dotted handler name when present');
    }
  }
  let effective = row;
  if (row.handler_params !== undefined) {
    if (!isPlainObject(row.handler_params)) {
      reason(blocked, 'INVALID_HANDLER_PARAMS', 'handler_params', 'handler_params must be an object when present');
      return check('handler', 'BLOCKED', blocked);
    }
    effective = { ...row, ...row.handler_params };
    delete effective.handler_params;
  }
  try {
    normalizeHandlerParams(effective);
  } catch (e) {
    reason(blocked, e?.code || 'INVALID_HANDLER_PARAM', e?.param || 'handler_params', e?.detail || String(e?.message || e));
  }
  if (blocked.length) return check('handler', 'BLOCKED', blocked);
  return check('handler', 'PASS', []);
}

function dependencyCheck(row, byId) {
  const deps = (Array.isArray(row.dependencies) ? row.dependencies : []).filter(nonEmptyString).map(d => d.trim());
  const unique = [...new Set(deps)];
  const details = unique.map(depId => {
    const dep = byId.get(depId);
    return {
      task_id: redactSecrets(depId),
      present: !!dep,
      state: dep ? String(dep.state || '') : null,
      done_verified: dep ? dep.state === 'DONE_VERIFIED' : false,
    };
  });
  const reasons = [];
  for (const d of details) {
    if (!d.present) reason(reasons, 'DEPENDENCY_MISSING', 'dependencies', `dependency does not exist in the isolated board: ${d.task_id}`);
    else if (!d.done_verified) reason(reasons, 'DEPENDENCY_NOT_DONE', 'dependencies', `dependency is not DONE_VERIFIED: ${d.task_id} (${d.state || 'no state'})`);
  }
  return check('dependencies', reasons.length ? 'BLOCKED' : 'PASS', reasons, { dependencies: details });
}

export function evaluateTaskReadiness(row, byId) {
  const checks = [
    schemaCheck(row),
    dependencyCheck(row, byId),
    capabilityCheck(row),
    resourceCheck(row),
    handlerCheck(row),
  ];
  let readiness = 'READY_FOR_REVIEW';
  if (checks.some(c => c.status === 'BLOCKED')) readiness = 'BLOCKED';
  else if (checks.some(c => c.status === 'NOT_EVALUATED')) readiness = 'NOT_EVALUATED';

  const reasons = checks.flatMap(c => c.reasons);
  const indeterminateFields = [...new Set(
    checks.filter(c => c.status === 'NOT_EVALUATED').flatMap(c => c.reasons.map(r => r.field).filter(Boolean)),
  )];
  const description = row.description ?? row.title;
  return {
    task_id: redactSecrets(String(row.task_id || '')),
    description: nonEmptyString(description) ? redactSecrets(description.trim()) : '',
    priority: typeof row.priority === 'string' ? row.priority : '',
    state: typeof row.state === 'string' ? row.state : '',
    readiness,
    checks,
    reasons,
    indeterminate_fields: indeterminateFields,
    authorization: notGrantedAuthorization(),
  };
}

export function checkIsolatedBoard({ workspacePath, taskId = null, cwd = process.cwd() } = {}) {
  const loaded = loadIsolatedBoardLedger({ workspacePath, cwd });
  if (!loaded.ok) return loaded;
  const { workspace, ledgerPath, ledger } = loaded;
  const byId = new Map(ledger.tasks.map(t => [t.task_id, t]));
  const base = {
    ok: true,
    schema: LOCAL_READINESS_SCHEMA,
    mode: 'readiness_check',
    read_only: true,
    workspace,
    ledger_path: ledgerPath,
    authorization: notGrantedAuthorization(),
  };
  if (taskId !== null && taskId !== undefined) {
    const row = byId.get(String(taskId));
    if (!row) return failure('TASK_NOT_FOUND', `task not found in isolated workspace: ${redactSecrets(String(taskId))}`);
    return { ok: true, exitCode: 0, report: { ...base, task: evaluateTaskReadiness(row, byId) } };
  }
  const tasks = ledger.tasks.map(row => evaluateTaskReadiness(row, byId));
  return { ok: true, exitCode: 0, report: { ...base, count: tasks.length, tasks } };
}

const USAGE = [
  'Usage: npm run mvp:check -- --workspace <isolated-dir> [--task <task-id>] [--json]',
  '       node m0.5/project-control/local-task-readiness.mjs --workspace <isolated-dir> [--task <task-id>] [--json]',
  '  Offline readiness check of stored task data in an isolated workspace.',
  '  Results are READY_FOR_REVIEW, BLOCKED or NOT_EVALUATED and describe',
  '  data readiness only; authorization is always NOT_GRANTED here.',
  '  Exit 0 = check completed, 1 = workspace/ledger/task error, 2 = usage error.',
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

function reasonText(result) {
  return result.reasons.map(r => `${r.code}(${r.field || 'root'})`).join(', ') || 'none';
}
function formatListHuman(report) {
  const lines = [
    'LOCAL_READINESS_CHECK: DONE (read-only offline check)',
    `Workspace: ${report.workspace}`,
    `Ledger: ${report.ledger_path}`,
    `Tasks: ${report.count}`,
    'Authorization: NOT_GRANTED (granted: false)',
  ];
  if (!report.tasks.length) lines.push('(no tasks)');
  for (const t of report.tasks) {
    lines.push(`- ${t.task_id} | ${t.readiness} | ${t.state} | ${t.priority} | ${t.description}`);
    lines.push(`  reasons: ${reasonText(t)}`);
    if (t.indeterminate_fields.length) lines.push(`  not evaluated fields: ${t.indeterminate_fields.join(', ')}`);
  }
  return lines.join('\n');
}
function formatDetailHuman(report) {
  const t = report.task;
  const lines = [
    'LOCAL_READINESS_CHECK: DONE (read-only offline check)',
    `Workspace: ${report.workspace}`,
    `Ledger: ${report.ledger_path}`,
    `Task ID: ${t.task_id}`,
    `Description: ${t.description}`,
    `State: ${t.state}  Priority: ${t.priority}`,
    `Readiness: ${t.readiness}`,
    'Checks:',
    ...t.checks.map(c => `  - ${c.check}: ${c.status}`),
    `Reasons: ${reasonText(t)}`,
  ];
  if (t.indeterminate_fields.length) lines.push(`Not evaluated fields: ${t.indeterminate_fields.join(', ')}`);
  lines.push('Authorization: NOT_GRANTED (granted: false)');
  return lines.join('\n');
}
function formatErrorHuman(error) {
  const lines = [`LOCAL_READINESS_CHECK: FAIL ${error.code}: ${redactSecrets(error.message)}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_READINESS_CHECK: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_READINESS_CHECK: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = checkIsolatedBoard({ workspacePath: parsed.workspacePath, taskId: parsed.taskId ?? null });
  if (!result.ok) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.report, null, 2));
  else console.log(result.report.task ? formatDetailHuman(result.report) : formatListHuman(result.report));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
