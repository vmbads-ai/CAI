#!/usr/bin/env node
/**
 * WS577 isolated task export (offline, read-only).
 *
 * Exports one stored task from an isolated TaskBoard workspace through the
 * WS575/WS576 read-only loader and readiness evaluation. With
 * --include-dependencies it emits the transitive dependency closure in
 * declared order, de-duplicated; a cycle or a missing dependency fails
 * closed with no partial export. Exported text is secret-redacted and
 * operational lease/checkpoint/history fields are not copied. This command
 * writes nothing and starts no external process.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadIsolatedBoardLedger } from './local-task-board-view.mjs';
import { evaluateTaskReadiness } from './local-task-readiness.mjs';
import { normalizeHandlerParams } from './handler-params.mjs';
import { redactSecrets } from './cai-runner.mjs';

export const LOCAL_TASK_EXPORT_SCHEMA = 'cai-isolated-task-export-v1';
export const LOCAL_TASK_EXPORT_SCHEMA_VERSION = 1;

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
    reason: 'NO_AUTHORIZATION_EVALUATION_IN_TASK_EXPORT',
  };
}
function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function text(v, fallback = '') {
  return typeof v === 'string' ? redactSecrets(v.trim()) : fallback;
}
function strArray(v) {
  return Array.isArray(v) ? v.filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean) : [];
}
function redactedStrings(v) {
  return Array.isArray(v) ? v.filter(x => typeof x === 'string').map(x => redactSecrets(x.trim())) : [];
}
function sanitizeParamValue(v) {
  if (typeof v === 'string') return redactSecrets(v.trim());
  if (Array.isArray(v)) return v.map(sanitizeParamValue);
  if (isPlainObject(v)) {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sanitizeParamValue(v[k]);
    return out;
  }
  return v;
}
function handlerParamsOf(row) {
  const hasNested = isPlainObject(row.handler_params);
  const effective = hasNested ? { ...row, ...row.handler_params } : { ...row };
  delete effective.handler_params;
  try {
    const normalized = normalizeHandlerParams(effective);
    return Object.keys(normalized).length ? normalized : null;
  } catch {
    const raw = {};
    for (const k of ['test_file', 'files', 'expected_hashes']) {
      if (effective[k] !== undefined) raw[k] = sanitizeParamValue(effective[k]);
    }
    return Object.keys(raw).length ? raw : null;
  }
}
function readinessSummary(full) {
  return {
    readiness: full.readiness,
    checks: full.checks.map(c => ({ check: c.check, status: c.status })),
    reasons: full.reasons,
    indeterminate_fields: full.indeterminate_fields,
  };
}
function exportedTask(row, byId) {
  const full = evaluateTaskReadiness(row, byId);
  const task = {
    task_id: typeof row.task_id === 'string' ? row.task_id.trim() : '',
    title: text(row.title ?? row.description ?? ''),
    description: text(row.description ?? row.title ?? ''),
    priority: typeof row.priority === 'string' ? row.priority : '',
    state: typeof row.state === 'string' ? row.state : '',
    kind: typeof row.kind === 'string' ? redactSecrets(row.kind.trim()) : null,
    task_class: typeof row.task_class === 'string' ? row.task_class : null,
    work_package: text(row.work_package ?? ''),
    assigned_to: text(row.assigned_to ?? ''),
    risk_level: typeof (row.risk_level ?? row.risk) === 'string' ? redactSecrets(String(row.risk_level ?? row.risk).trim()) : null,
    acceptance_criteria: text(row.acceptance_criteria ?? row.acceptance ?? ''),
    dependencies: strArray(row.dependencies),
    required_capabilities: redactedStrings(row.required_capabilities),
    required_tools: redactedStrings(row.required_tools),
    required_model_capabilities: redactedStrings(row.required_model_capabilities),
    resource_requirements: isPlainObject(row.resource_requirements) ? { ...row.resource_requirements } : null,
    estimated_duration_min: Number.isFinite(row.estimated_duration_min) ? row.estimated_duration_min : null,
    estimated_duration_max: Number.isFinite(row.estimated_duration_max) ? row.estimated_duration_max : null,
    handler: typeof row.handler === 'string' ? redactSecrets(row.handler.trim()) : null,
    max_retries: Number.isInteger(row.max_retries) ? row.max_retries : null,
    source: text(row.source ?? ''),
    created_at: typeof row.created_at === 'string' ? row.created_at : null,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : null,
    readiness: readinessSummary(full),
  };
  const hp = handlerParamsOf(row);
  if (hp) task.handler_params = hp;
  return { task, full };
}

export function exportIsolatedTask({ workspacePath, taskId, includeDependencies = false, cwd = process.cwd() } = {}) {
  const loaded = loadIsolatedBoardLedger({ workspacePath, cwd });
  if (!loaded.ok) return loaded;
  const { workspace, ledgerPath, ledger } = loaded;
  const byId = new Map(ledger.tasks.map(t => [t.task_id, t]));

  const rootId = String(taskId ?? '');
  const root = byId.get(rootId);
  if (!root) {
    return failure('TASK_NOT_FOUND', `task not found in isolated workspace: ${redactSecrets(rootId)}`);
  }

  const orderedRows = [];
  const visited = new Set();
  const stack = [];
  let closureError = null;

  const visit = (id) => {
    if (closureError) return;
    if (stack.includes(id)) {
      const cycle = [...stack.slice(stack.indexOf(id)), id];
      closureError = failure(
        'DEPENDENCY_CYCLE',
        `dependency cycle detected in the exported closure: ${cycle.join(' -> ')}`,
        cycle.map(x => ({ code: 'DEPENDENCY_CYCLE', field: 'dependencies', message: `dependency cycle includes ${x}` })),
      );
      return;
    }
    if (visited.has(id)) return;
    const row = byId.get(id);
    if (!row) {
      closureError = failure(
        'DEPENDENCY_MISSING',
        `dependency does not exist in the isolated board: ${redactSecrets(id)}`,
        [{ code: 'DEPENDENCY_MISSING', field: 'dependencies', message: `missing dependency: ${id}` }],
      );
      return;
    }
    visited.add(id);
    orderedRows.push(row);
    if (!includeDependencies) return;
    stack.push(id);
    for (const dep of strArray(row.dependencies)) {
      visit(dep);
      if (closureError) break;
    }
    stack.pop();
  };
  visit(rootId);
  if (closureError) return closureError;

  const exported = orderedRows.map(row => exportedTask(row, byId));
  const rootExport = exported[0];
  const base = {
    ok: true,
    schema: LOCAL_TASK_EXPORT_SCHEMA,
    export_schema_version: LOCAL_TASK_EXPORT_SCHEMA_VERSION,
    mode: 'task_export',
    read_only: true,
    workspace,
    ledger_path: ledgerPath,
    authorization: notGrantedAuthorization(),
  };
  return {
    ok: true,
    exitCode: 0,
    export: {
      ...base,
      task: rootExport.task,
      dependencies: exported.slice(1).map(x => x.task),
      dependency_closure: {
        included: !!includeDependencies,
        root_task_id: rootExport.task.task_id,
        task_ids: exported.map(x => x.task.task_id),
        count: exported.length,
      },
      readiness: rootExport.full,
    },
  };
}

const USAGE = [
  'Usage: npm run mvp:export -- --workspace <isolated-dir> --task <task-id> [--include-dependencies] [--json]',
  '       node m0.5/project-control/local-task-export.mjs --workspace <isolated-dir> --task <task-id> [--include-dependencies] [--json]',
  '  Read-only export of one task from an isolated TaskBoard workspace.',
  '  With --include-dependencies, the transitive dependency closure is',
  '  exported once per task; a cycle or missing dependency fails closed.',
  '  Exit 0 = export OK, 1 = workspace/ledger/task/closure error, 2 = usage error.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  const includeDependencies = args.includes('--include-dependencies') || args.includes('--include-deps');
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json' || a === '--include-dependencies' || a === '--include-deps') continue;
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
    else if (a.startsWith('-')) return { usageError: `missing value or unknown option: ${a}` };
    else return { usageError: `unexpected positional argument: ${a}` };
    if (!value) return { usageError: `missing value for ${a}` };
    if (values[key]) return { usageError: `duplicate option for ${key}` };
    values[key] = value;
  }
  if (!values.workspacePath) return { usageError: 'missing --workspace <isolated-dir>' };
  if (!values.taskId || !String(values.taskId).trim()) return { usageError: 'missing --task <task-id>' };
  return { ...values, json, includeDependencies };
}

function formatHuman(exp) {
  const lines = [
    'LOCAL_TASK_EXPORT: PASS (read-only export)',
    `Workspace: ${exp.workspace}`,
    `Ledger: ${exp.ledger_path}`,
    `Export schema: ${exp.schema} (version ${exp.export_schema_version})`,
    `Task ID: ${exp.task.task_id}`,
    `Description: ${exp.task.description}`,
    `State: ${exp.task.state}  Priority: ${exp.task.priority}`,
    `Readiness: ${exp.readiness.readiness}`,
    `Dependencies in export: ${exp.dependency_closure.included ? exp.dependency_closure.count - 1 : 0} (closure included: ${exp.dependency_closure.included})`,
  ];
  if (exp.dependency_closure.included) {
    for (const d of exp.dependencies) lines.push(`- dependency ${d.task_id} | ${d.state} | readiness ${d.readiness.readiness}`);
  } else if (exp.task.dependencies.length) {
    lines.push(`Declared dependencies (not expanded): ${exp.task.dependencies.join(', ')}`);
  }
  lines.push('Authorization: NOT_GRANTED (granted: false)');
  return lines.join('\n');
}
function formatErrorHuman(error) {
  const lines = [`LOCAL_TASK_EXPORT: FAIL ${error.code}: ${redactSecrets(error.message)}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_TASK_EXPORT: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_TASK_EXPORT: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = exportIsolatedTask({
    workspacePath: parsed.workspacePath,
    taskId: parsed.taskId,
    includeDependencies: parsed.includeDependencies,
  });
  if (!result.ok) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.export, null, 2));
  else console.log(formatHuman(result.export));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
