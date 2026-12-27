#!/usr/bin/env node
/**
 * WS574 isolated local task submission (offline, storage only), hardened
 * into the minimal CAI intake gate: Task Intake -> Authorization/Governance
 * -> Core Runtime staging.
 *
 * Flow: user task JSON -> existing WS573 validation -> under the existing
 * TaskBoard lock: hash-chained intent audit (dispatch-intent-audit, fsync,
 * duplicate request_id/idempotency_key fails closed) recording the
 * fail-closed governance decision (NOT_GRANTED; approval_ref is provenance
 * only, never a grant) -> duplicate/dependency checks -> existing TaskBoard
 * persistence (load/validateBoard/save) as CREATED for Core Runtime ->
 * result audit record -> manifest evidence (task/ledger/audit hashes +
 * trace_id) returned to the caller. Dispatch/execution still requires an
 * authorizeDispatch ALLOW immediately before any side effect.
 *
 * This module stores exactly one task per invocation. It never claims,
 * authorizes, dispatches, or executes a task, and it never calls a
 * provider/model/OpenCode session. The workspace must resolve outside this
 * repository and outside any operational supervisor-state path; the
 * canonical operational TASK-LEDGER is never opened for writing here.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TaskBoard, validateBoard, BOARD_VERSION } from './task-board.mjs';
import { loadValidatedLocalTaskFile } from './local-task-intake.mjs';
import { appendIntentRecord, appendResultRecord, verifyIntentAuditStore } from './dispatch-intent-audit.mjs';

export const LOCAL_TASK_SUBMISSION_SCHEMA = 'cai-local-task-submission-v1';
export const ISOLATED_LEDGER_FILENAME = 'TASK-LEDGER.json';
export const INTAKE_AUDIT_DIRNAME = 'intake-audit';
export const INTAKE_MANIFEST_SCHEMA = 'cai-intake-manifest-v1';
const BOARD_SCHEMA = 'cai-task-board-v2';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function failure(code, message, errors = undefined, exitCode = 1) {
  const error = { code, message };
  if (errors) error.errors = errors;
  return { ok: false, error, exitCode };
}

function canonicalizePath(input, cwd = process.cwd()) {
  const resolved = path.resolve(cwd, String(input || ''));
  const missing = [];
  let existing = resolved;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    missing.unshift(path.basename(existing));
    existing = parent;
  }
  let real = existing;
  try { real = fs.realpathSync(existing); } catch { /* keep lexical ancestor */ }
  return missing.length ? path.join(real, ...missing) : real;
}

function isWithin(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

export function resolveIsolatedWorkspace(workspacePath, { cwd = process.cwd(), repoRoot = REPO_ROOT } = {}) {
  if (typeof workspacePath !== 'string' || !workspacePath.trim()) {
    return failure('WORKSPACE_REQUIRED', 'an isolated workspace path is required');
  }
  const workspace = canonicalizePath(workspacePath, cwd);
  const canonicalRepo = canonicalizePath(repoRoot, cwd);
  if (workspace === path.parse(workspace).root) {
    return failure('WORKSPACE_TOO_BROAD', 'the filesystem root is not an acceptable isolated workspace');
  }
  if (isWithin(workspace, canonicalRepo)) {
    return failure('WORKSPACE_INSIDE_REPO', 'isolated workspace must be outside the repository');
  }
  const segments = workspace.split(path.sep).map(s => s.toLowerCase());
  if (segments.includes('supervisor-state')) {
    return failure('WORKSPACE_OPERATIONAL_PATH', 'isolated workspace must not be an operational supervisor-state path');
  }
  if (path.basename(workspace).toLowerCase() === 'task-ledger.json') {
    return failure('WORKSPACE_PATH_IS_LEDGER_FILE', 'workspace must be a directory path, not a ledger file path');
  }
  let stat = null;
  try { stat = fs.statSync(workspace); } catch { /* absent is allowed */ }
  if (stat && !stat.isDirectory()) {
    return failure('WORKSPACE_NOT_DIRECTORY', 'isolated workspace path exists and is not a directory');
  }
  const ledgerPath = path.join(workspace, ISOLATED_LEDGER_FILENAME);
  // A pre-existing ledger symlink must not be followed outside the workspace.
  try {
    const lst = fs.lstatSync(ledgerPath);
    if (lst.isSymbolicLink()) return failure('ISOLATED_LEDGER_SYMLINK_REJECTED', 'isolated ledger must not be a symlink');
    if (!lst.isFile()) return failure('ISOLATED_LEDGER_NOT_FILE', 'isolated ledger path exists and is not a regular file');
    const realLedger = fs.realpathSync(ledgerPath);
    if (!isWithin(realLedger, workspace)) return failure('ISOLATED_LEDGER_ESCAPES_WORKSPACE', 'isolated ledger resolves outside the workspace');
  } catch (e) {
    if (e?.code !== 'ENOENT') {
      if (e && e.code && String(e.code).startsWith('ISOLATED_')) return e;
      return failure('WORKSPACE_STAT_FAILED', 'could not inspect the isolated workspace');
    }
  }
  const auditDir = path.join(workspace, INTAKE_AUDIT_DIRNAME);
  try {
    const lst = fs.lstatSync(auditDir);
    if (lst.isSymbolicLink()) return failure('INTAKE_AUDIT_SYMLINK_REJECTED', 'intake audit directory must not be a symlink');
    if (!lst.isDirectory()) return failure('INTAKE_AUDIT_NOT_DIRECTORY', 'intake audit path exists and is not a directory');
    if (!isWithin(fs.realpathSync(auditDir), workspace)) return failure('INTAKE_AUDIT_ESCAPES_WORKSPACE', 'intake audit directory resolves outside the workspace');
  } catch (e) {
    if (e?.code !== 'ENOENT') {
      if (e && e.code && String(e.code).startsWith('INTAKE_')) return e;
      return failure('WORKSPACE_STAT_FAILED', 'could not inspect the isolated workspace');
    }
  }
  return { ok: true, workspace, ledgerPath, auditDir };
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}
function sha256Text(text) { return crypto.createHash('sha256').update(text).digest('hex'); }
function sha256File(file) { return sha256Text(fs.readFileSync(file)); }

export function buildSubmittedBoardTask(task, nowIso = new Date().toISOString(), trace = null) {
  const row = {
    task_id: task.task_id,
    title: task.title,
    description: task.description,
    work_package: task.work_package,
    priority: task.priority,
    kind: task.kind,
    task_class: task.task_class || 'UNKNOWN',
    estimated_duration_min: task.estimated_duration_min,
    estimated_duration_max: task.estimated_duration_max,
    actual_duration: null,
    dependencies: [...(task.dependencies || [])],
    assigned_to: task.assigned_to,
    owner: null,
    required_capabilities: [...(task.required_capabilities || [])],
    required_tools: [...(task.required_tools || [])],
    required_model_capabilities: [...(task.required_model_capabilities || [])],
    resource_requirements: { ...(task.resource_requirements || {}) },
    acceptance_criteria: task.acceptance_criteria,
    risk_level: task.risk_level,
    handler: task.handler ?? null,
    max_retries: task.max_retries,
    source: task.source,
    request_id: trace?.request_id ?? task.request_id ?? null,
    idempotency_key: task.idempotency_key ?? null,
    approval_ref: task.approval_ref ?? null,
    trace_id: trace?.trace_id ?? null,
    file_ownership: [...(task.file_ownership || [])],
    lease_id: null,
    lease_expires_at: null,
    heartbeat_at: null,
    attempt_count: 0,
    checkpoint: null,
    outputs: [],
    evidence: [],
    tests: [],
    created_at: nowIso,
    updated_at: nowIso,
    completed_at: null,
    state: 'CREATED',
    legacy_state: 'CREATED',
    history: [{ at: nowIso, event: 'SUBMITTED', actor: 'local-task-submit', source: task.source || 'local-intake', trace_id: trace?.trace_id ?? null, request_id: trace?.request_id ?? task.request_id ?? null, approval_ref: task.approval_ref ?? null, authorization_decision: 'NOT_GRANTED' }],
  };
  for (const k of ['test_file', 'files', 'expected_hashes']) {
    if (task[k] !== undefined) row[k] = task[k];
  }
  return row;
}

function emptyBoard(nowIso) {
  return { schema: BOARD_SCHEMA, version: BOARD_VERSION, updatedAt: nowIso, tasks: [] };
}

export function submitValidatedLocalTask(task, resolvedWorkspace) {
  const { workspace, ledgerPath } = resolvedWorkspace;
  const auditDir = resolvedWorkspace.auditDir || path.join(workspace, INTAKE_AUDIT_DIRNAME);
  const board = new TaskBoard(ledgerPath);
  const nowIso = new Date().toISOString();
  const traceId = `trace_${crypto.randomUUID()}`;
  const requestId = task.idempotency_key || task.request_id || `req_${crypto.randomUUID()}`;
  const intentId = `intake_${crypto.randomUUID()}`;
  const taskSha256 = sha256Text(canonicalJson(task));
  const governanceReasons = ['AUTHORIZATION_NOT_GRANTED'];
  if (!task.task_class) governanceReasons.push('TASK_CLASS_UNKNOWN');
  if (['HIGH', 'CRITICAL'].includes(task.risk_level)) governanceReasons.push(`RISK_${task.risk_level}_REQUIRES_OWNER_REVIEW`);
  const trace = { trace_id: traceId, request_id: requestId };
  const newRow = buildSubmittedBoardTask(task, nowIso, trace);

  // Fast fail before creating anything when a brand-new workspace cannot
  // possibly satisfy declared dependencies (create-nothing error path).
  // The authoritative check is repeated under the TaskBoard lock below,
  // where a blocked attempt against an existing ledger is audit-logged.
  if (!fs.existsSync(ledgerPath) && (task.dependencies || []).length) {
    return failure('MISSING_DEPENDENCY', 'declared dependencies do not exist in the isolated workspace', task.dependencies.map(d => ({ code: 'MISSING_DEPENDENCY', field: 'dependencies', message: `missing dependency: ${d}` })));
  }

  let outcome;
  try {
    outcome = board.withLock(() => {
      let ledger;
      const ledgerExisted = fs.existsSync(ledgerPath);
      if (!ledgerExisted) {
        ledger = emptyBoard(new Date().toISOString());
      } else {
        try { ledger = board.load(); }
        catch { return failure('ISOLATED_LEDGER_CORRUPT', 'existing isolated ledger is not readable JSON'); }
        if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger) || ledger.schema !== BOARD_SCHEMA) {
          return failure('ISOLATED_LEDGER_SCHEMA_UNSUPPORTED', `existing isolated ledger must use schema ${BOARD_SCHEMA}`);
        }
        const existingCheck = validateBoard(ledger);
        if (!existingCheck.ok) {
          return failure('ISOLATED_LEDGER_INVALID', 'existing isolated ledger failed TaskBoard validation', existingCheck.errors.map(message => ({ code: 'BOARD_INVALID', field: null, message })));
        }
      }

      // Intake gate step 1 (durable intent before any board mutation):
      // hash-chained audit records trace + governance decision. A replayed
      // request_id/idempotency_key fails closed here, before the board write.
      const intent = appendIntentRecord(auditDir, {
        intent_id: intentId,
        request_id: requestId,
        task_id: task.task_id,
        action: 'intake_gate_submit',
        meta: {
          trace_id: traceId,
          source: task.source || 'local-intake',
          approval_ref: task.approval_ref ?? null,
          task_sha256: taskSha256,
          authorization_decision: 'NOT_GRANTED',
          governance_reasons: governanceReasons,
          file_ownership: [...(task.file_ownership || [])],
        },
      });
      if (!intent.ok) {
        const code = intent.reason === 'DUPLICATE_REQUEST_ID' ? 'DUPLICATE_REQUEST_ID' : 'INTAKE_AUDIT_INTENT_FAILED';
        return failure(code, code === 'DUPLICATE_REQUEST_ID'
          ? `request_id/idempotency_key already recorded in the intake audit: ${requestId}`
          : `intake intent audit failed closed: ${intent.reason}`);
      }
      const recordResult = (status, meta) => appendResultRecord(auditDir, {
        intent_id: intentId, status,
        meta: { trace_id: traceId, request_id: requestId, task_id: task.task_id, authorization_decision: 'NOT_GRANTED', dispatched: false, executed: false, ...meta },
      });
      const blocked = (code, message, errors = undefined) => {
        const res = recordResult('BLOCKED', { reason: code });
        if (!res.ok) return failure('INTAKE_AUDIT_RESULT_FAILED', `submission blocked (${code}) and result audit failed: ${res.reason}; reconcile intent ${intentId}`);
        return failure(code, message, errors);
      };

      const ids = new Set((ledger.tasks || []).map(x => x.task_id));
      if (ids.has(task.task_id)) {
        return blocked('DUPLICATE_TASK_ID', `task_id already exists in the isolated workspace: ${task.task_id}`);
      }
      const missingDeps = (task.dependencies || []).filter(d => !ids.has(d));
      if (missingDeps.length) {
        return blocked('MISSING_DEPENDENCY', 'declared dependencies do not exist in the isolated workspace', missingDeps.map(d => ({ code: 'MISSING_DEPENDENCY', field: 'dependencies', message: `missing dependency: ${d}` })));
      }

      ledger.tasks.push(newRow);
      const candidateCheck = validateBoard(ledger);
      if (!candidateCheck.ok) {
        return blocked('TASKBOARD_SCHEMA_INVALID', 'candidate ledger failed TaskBoard validation', candidateCheck.errors.map(message => ({ code: 'BOARD_INVALID', field: null, message })));
      }
      try { board.save(ledger); }
      catch {
        const res = recordResult('FAILED', { reason: 'ISOLATED_SAVE_FAILED' });
        if (!res.ok) return failure('INTAKE_AUDIT_RESULT_FAILED', `isolated save failed and result audit failed: ${res.reason}; reconcile intent ${intentId}`);
        return failure('ISOLATED_SAVE_FAILED', 'TaskBoard atomic save failed; the previous ledger was left unchanged');
      }

      // Reload under the same lock and prove exactly the submitted row landed.
      let reloaded;
      try { reloaded = board.load(); }
      catch {
        recordResult('UNKNOWN', { reason: 'ISOLATED_RELOAD_FAILED' });
        return failure('ISOLATED_RELOAD_FAILED', 'submitted ledger could not be reloaded for confirmation; reconcile via intake audit');
      }
      const reloadCheck = validateBoard(reloaded);
      const found = (reloaded.tasks || []).filter(x => x.task_id === task.task_id);
      if (!reloadCheck.ok || found.length !== 1 || found[0].state !== 'CREATED' || found[0].owner !== null || found[0].lease_id !== null || found[0].attempt_count !== 0 || (found[0].evidence || []).length !== 0 || found[0].trace_id !== traceId) {
        recordResult('UNKNOWN', { reason: 'SUBMIT_CONFIRMATION_FAILED' });
        return failure('SUBMIT_CONFIRMATION_FAILED', 'reloaded isolated ledger did not confirm the submitted task shape; reconcile via intake audit');
      }

      const ledgerSha256 = sha256File(ledgerPath);
      const result = recordResult('COMPLETED', {
        board_state: found[0].state, task_sha256: taskSha256, ledger_sha256: ledgerSha256,
      });
      if (!result.ok) {
        return failure('INTAKE_AUDIT_RESULT_FAILED', `task stored as CREATED but result audit failed: ${result.reason}; reconcile intent ${intentId} before any dispatch`);
      }
      const auditVerify = verifyIntentAuditStore(auditDir);
      const manifest = {
        schema: INTAKE_MANIFEST_SCHEMA,
        trace_id: traceId,
        request_id: requestId,
        idempotency_key: task.idempotency_key ?? null,
        approval_ref: task.approval_ref ?? null,
        task_id: task.task_id,
        task_sha256: taskSha256,
        ledger_path: ledgerPath,
        ledger_sha256: ledgerSha256,
        board_state: found[0].state,
        audit: {
          dir: auditDir,
          intent_record_id: intent.record.record_id,
          result_record_id: result.record.record_id,
          record_count: auditVerify.record_count,
          last_hash: auditVerify.last_hash,
          verified: auditVerify.ok === true,
        },
        authorization: { required: true, granted: false, decision: 'NOT_GRANTED', reason: 'AUTHORIZATION_NOT_CONFIGURED' },
        dispatchable: false,
        governance_reasons: governanceReasons,
        dispatched: false,
        executed: false,
      };
      return {
        ok: true,
        exitCode: 0,
        submission: {
          ok: true,
          schema: LOCAL_TASK_SUBMISSION_SCHEMA,
          mode: 'isolated_submit',
          status: 'SUBMITTED',
          board_state: found[0].state,
          task_id: task.task_id,
          trace_id: traceId,
          request_id: requestId,
          workspace,
          ledger_path: ledgerPath,
          ledger_created: !ledgerExisted,
          audit_dir: auditDir,
          manifest,
          authorization: {
            required: true,
            granted: false,
            decision: 'NOT_GRANTED',
            reason: 'AUTHORIZATION_NOT_CONFIGURED',
            gate: 'existing coordinator/controlled-executor authorizeDispatch gate (immediately before any side effect)',
          },
          claimed: false,
          dispatched: false,
          executed: false,
          execution: {
            provider_called: false,
            opencode_spawned: false,
            model_session_started: false,
            sandbox_used: false,
          },
        },
      };
    });
  } catch (e) {
    if (e?.code === 'LOCK_TIMEOUT') return failure('ISOLATED_LOCK_TIMEOUT', 'timed out acquiring the isolated TaskBoard lock');
    return failure('ISOLATED_SUBMIT_FAILED', 'isolated submission failed unexpectedly');
  }
  return outcome;
}

export function submitLocalTaskFile({ taskPath, workspacePath, cwd = process.cwd() } = {}) {
  const loaded = loadValidatedLocalTaskFile(taskPath, { cwd });
  if (!loaded.ok) return loaded;
  const resolved = resolveIsolatedWorkspace(workspacePath, { cwd });
  if (!resolved.ok) return resolved;
  return submitValidatedLocalTask(loaded.task, resolved);
}

const USAGE = [
  'Usage: npm run mvp:submit -- --task <task.json> --workspace <isolated-dir> [--json]',
  '       node m0.5/project-control/local-task-submit.mjs --task <task.json> --workspace <isolated-dir> [--json]',
  '  Intake gate: stores one validated task (CREATED) in an isolated',
  '  TaskBoard workspace outside this repository, with hash-chained intent/',
  '  result audit, trace_id and manifest evidence. Governance decision is',
  '  NOT_GRANTED (fail-closed); it never claims, dispatches, or executes.',
  '  Exit 0 = SUBMITTED, 1 = invalid input/workspace/ledger, 2 = usage error.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') continue;
    if (a === '--help' || a === '-h') return { help: true };
    const aliases = {
      '--task': 'taskPath', '--file': 'taskPath', '--input': 'taskPath',
      '--workspace': 'workspacePath', '--workdir': 'workspacePath',
    };
    let key = null;
    let value = null;
    if (aliases[a]) {
      key = aliases[a];
      value = args[i + 1];
      if (!value || value.startsWith('--')) return { usageError: `missing value for ${a}` };
      i++;
    } else if (a.startsWith('--task=')) { key = 'taskPath'; value = a.slice('--task='.length); }
    else if (a.startsWith('--file=')) { key = 'taskPath'; value = a.slice('--file='.length); }
    else if (a.startsWith('--input=')) { key = 'taskPath'; value = a.slice('--input='.length); }
    else if (a.startsWith('--workspace=')) { key = 'workspacePath'; value = a.slice('--workspace='.length); }
    else if (a.startsWith('--workdir=')) { key = 'workspacePath'; value = a.slice('--workdir='.length); }
    else if (a.startsWith('-')) return { usageError: `unknown option: ${a}` };
    else return { usageError: `unexpected positional argument: ${a}` };
    if (!value) return { usageError: `missing value for ${a}` };
    if (values[key]) return { usageError: `duplicate option for ${key}` };
    values[key] = value;
  }
  if (!values.taskPath) return { usageError: 'missing --task <task.json>' };
  if (!values.workspacePath) return { usageError: 'missing --workspace <isolated-dir>' };
  return { ...values, json };
}

function formatHuman(s) {
  return [
    'LOCAL_TASK_SUBMIT: PASS (submitted to isolated workspace; not claimed/dispatched)',
    `Task ID: ${s.task_id}`,
    `Status: ${s.status}`,
    `Board state: ${s.board_state}`,
    `Workspace: ${s.workspace}`,
    `Ledger: ${s.ledger_path}`,
    `Authorization: required (decision: ${s.authorization.decision}; granted: ${s.authorization.granted})`,
    `Trace: ${s.trace_id}  Request: ${s.request_id}`,
    `Manifest: task_sha256=${s.manifest.task_sha256} ledger_sha256=${s.manifest.ledger_sha256} audit_records=${s.manifest.audit.record_count} verified=${s.manifest.audit.verified}`,
    `Claimed: ${s.claimed}  Dispatched: ${s.dispatched}  Executed: ${s.executed}`,
  ].join('\n');
}

function formatErrorHuman(error) {
  const lines = [`LOCAL_TASK_SUBMIT: FAIL ${error.code}: ${error.message}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_TASK_SUBMIT: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_TASK_SUBMIT: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = submitLocalTaskFile({ taskPath: parsed.taskPath, workspacePath: parsed.workspacePath });
  if (!result.ok) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.submission, null, 2));
  else console.log(formatHuman(result.submission));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
