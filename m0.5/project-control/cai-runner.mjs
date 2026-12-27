#!/usr/bin/env node
/**
 * CAI minimal autonomous runner (workspace-safe).
 * - Reuses existing backlog-runner/supervisor state, no new queue/ledger/ownership engine.
 * - Invokes OpenCode CLI for task execution turns (default), with injectable executor for tests.
 * - No daemon install; active process only.
 * - Model contract (llama-local last-resort, 2026-12-10): `model` stays null by default so
 *   OpenCode uses its global default and the model-fallback plugin chain (online APIs first,
 *   ending in llama-local/k2-horizon-1b -> llama-local/llama3.2-1b-instruct-q4_0, which
 *   auto-starts llama-server inside the plugin). Pinning `--model` only sets the initial
 *   model; plugin failover still applies on failure. Do not add a CAI-side model list.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { runBacklogLoop, getBacklogStatus } from './cai-supervisor.mjs';
import { evaluateDispatchBoundary } from './local-resource-policy.mjs';
import { loadGoal, observeState, planFromState, evaluateAndReplan, writePlanFile } from './self-planner.mjs';
import { assertBwrapAvailable, buildBwrapArgs } from './sandbox-profile.mjs';
// CAI-WORK-700 (WS-A): shared crash-safe fs helpers (fsync temp + parent
// directory around rename) — previously an inline weaker copy.
import { nowIso, ensureDir, readJson, writeJsonAtomic, appendLog } from './fs-util.mjs';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function pidAlive(pid){ const n=Number(pid); if(!Number.isFinite(n)||n<=0) return false; try{process.kill(n,0); return true;}catch{return false;} }
function pidStartTime(pid){ try{ const stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8'); const rp=stat.lastIndexOf(')'); if(rp<0) return null; return stat.slice(rp+2).trim().split(/\s+/)[19]||null; }catch{return null;} }
function acquireRunnerLock(lockPath, meta={}){
  ensureDir(path.dirname(lockPath));
  const lock = {pid:process.pid, pid_start:pidStartTime(process.pid), created_at:nowIso(), ...meta};
  const data = JSON.stringify(lock,null,2)+'\n';
  for (let attempt=0; attempt<5; attempt++) {
    try {
      const fd = fs.openSync(lockPath,'wx');
      try { fs.writeFileSync(fd,data); fs.fsyncSync(fd); } finally { try{fs.closeSync(fd);}catch{} }
      const v = readJson(lockPath,{});
      if (v.pid !== process.pid) return {ok:false, reason:'LOCK_RACE', owner:v};
      return {ok:true, lock};
    } catch(e) {
      if (e?.code !== 'EEXIST') throw e;
      const cur = readJson(lockPath,{});
      if (cur && pidAlive(cur.pid)) {
        const nowStart=pidStartTime(cur.pid);
        if (cur.pid_start && nowStart && cur.pid_start !== nowStart) { try{fs.unlinkSync(lockPath);}catch{} continue; }
        return {ok:false, reason:'LOCK_HELD', owner:cur};
      }
      try { fs.unlinkSync(lockPath); } catch {}
    }
  }
  return {ok:false, reason:'LOCK_RACE_EXHAUSTED'};
}
function releaseRunnerLock(lockPath){
  const cur = readJson(lockPath,null);
  if (!cur) return;
  if (cur.pid !== process.pid) {
    let alive=false; try{process.kill(cur.pid,0);alive=true;}catch{}
    if (alive) return;
  }
  try { fs.unlinkSync(lockPath); } catch {}
}

function buildPrompt(item, ctx={}){
  return [
    'You are executing a CAI backlog task in workspace-safe mode.',
    `Task ID: ${item.id}`,
    `Title: ${item.title || ''}`,
    `Kind: ${item.kind||'general'}`,
    item.acceptance ? `Acceptance: ${item.acceptance}` : '',
    item.description ? `Description: ${item.description}` : '',
    'Rules: no sudo/root, no OS/systemd/daemon/startup, no protected/canonical ledger mutation, no secrets, no commit/push/deploy, no Gateway/TaskBoard/R76/R77 bypass.',
    'Complete the task if workspace-safe. If blocked, report BLOCKED with reason. If uncertain, report UNKNOWN.',
    'Return a short final result with: STATUS (COMPLETED|BLOCKED|UNKNOWN|FAILED), EVIDENCE paths, and NOTES.',
  ].filter(Boolean).join('\n');
}

export function parseOpenCodeJsonOutput(stdout=''){
  const lines = String(stdout).split(/\r?\n/).filter(Boolean);
  const events = [];
  let sessionID = null;
  let text = '';
  let finishReason = null;
  for (const line of lines) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    events.push(obj);
    if (obj.sessionID) sessionID = obj.sessionID;
    if (obj.type === 'text' && obj.part?.text) text += (text ? '\n' : '') + obj.part.text;
    if (obj.type === 'step_finish') finishReason = obj.part?.reason || finishReason;
    if (obj.type === 'error') events.push({ _error: obj });
  }
  return { events, sessionID, text, finishReason };
}

export function redactSecrets(s=''){
  return String(s)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,'[REDACTED_PRIVATE_KEY]')
    .replace(/(sk-[A-Za-z0-9_-]{8,})/g,'[REDACTED_KEY]')
    .replace(/(github_pat_[A-Za-z0-9_]{20,})/g,'[REDACTED_GH]')
    .replace(/(gh[pousr]_[A-Za-z0-9]{8,})/g,'[REDACTED_GH]')
    .replace(/(AIza[0-9A-Za-z_-]{8,})/g,'[REDACTED_GKEY]')
    .replace(/(AKIA[0-9A-Z]{16})/g,'[REDACTED_AWS]')
    .replace(/(xox[baprs]-[A-Za-z0-9-]{10,})/g,'[REDACTED_SLACK]')
    .replace(/(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g,'[REDACTED_JWT]')
    .replace(/(Bearer\s+[A-Za-z0-9._-]{8,})/gi,'Bearer [REDACTED]')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s\/@:]+:[^\s\/@]+@/gi,'$1[REDACTED]@')
    .replace(/((?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|auth[_-]?token|password|passwd)\s*[:=]\s*["\']?)[^"\'\s]+/ig,'$1[REDACTED]');
}

export function parseResult(stdout='', stderr=''){
  const json = parseOpenCodeJsonOutput(stdout);
  const combinedRaw = [json.text, stderr, stdout].filter(Boolean).join('\n');
  const combined = redactSecrets(combinedRaw).slice(-4000);
  const m = combined.match(/STATUS\s*[:\-]\s*(COMPLETED|BLOCKED|UNKNOWN|FAILED)/i);
  const status = m ? m[1].toUpperCase() : null;
  const evidence = [];
  const ev = combined.match(/EVIDENCE\s*[:\-]\s*([^\n]+)/i);
  if (ev) ev[1].split(/[, ]+/).map(x=>x.trim()).filter(Boolean).forEach(x=>evidence.push(x));
  return { status, evidence, raw: combined, sessionID: json.sessionID, finishReason: json.finishReason, jsonEvents: json.events.length };
}

export function classifyRunResult({exitCode, signal, timedOut, parsed}){
  if (timedOut) return { type:'TIMEOUT', retryable:true };
  if (signal) return { type:'PROCESS_SIGNAL', retryable:true, signal };
  if (exitCode === 0) {
    if (parsed?.status) return { type:'MODEL_STATUS', retryable: false };
    if (parsed?.finishReason === 'stop' || parsed?.finishReason === 'end_turn' || parsed?.finishReason == null) {
      return { type:'MODEL_NATURAL_TURN_END_UNPARSEABLE', retryable: false };
    }
    return { type:'MODEL_NATURAL_TURN_END', retryable: false };
  }
  return { type:'PROCESS_EXIT', retryable:true, exitCode };
}

// WS566: OpenCode reports evidence as plain paths in text. Convert a path
// entry to a DF-3 artifact object when it resolves to a real regular file.
// Missing/non-file entries are left untouched so downstream DF-3 validation
// fails closed instead of the adapter fabricating a checksum.
function enrichEvidenceEntries(entries, cwd){
  if (!Array.isArray(entries)) return entries;
  return entries.map((entry) => {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const p = entry.path || entry.filename || entry.name;
      if (typeof p === 'string' && typeof entry.sha256 === 'string') return entry;
      if (typeof p !== 'string') return entry;
    }
    const raw = typeof entry === 'string' ? entry : (entry?.path || entry?.filename || entry?.name);
    if (typeof raw !== 'string' || !raw.trim()) return entry;
    try {
      const abs = path.resolve(cwd, raw.trim());
      const real = fs.realpathSync(abs);
      if (!fs.statSync(real).isFile()) return entry;
      return { path: real, sha256: crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex') };
    } catch {
      return entry;
    }
  });
}

export function makeOpenCodeExecutor(opts={}){
  const cmd = opts.opencodeCmd || 'opencode';
  const baseArgs = Array.isArray(opts.opencodeArgs) ? opts.opencodeArgs : [];
  let sessionId = opts.sessionId || null;
  const agent = opts.agent || null;
  const model = opts.model || null;
  const timeoutMs = Number(opts.taskTimeoutMs || 300000);
  const cwd = opts.cwd || process.cwd();
  // WS569: never merge host process.env into the sandboxed child. Only the
  // caller's explicit opts.env is offered to buildSandboxEnv, which applies
  // the fixed sandbox HOME/XDG allowlist and drops everything else.
  const sandboxEnvInput = opts.env && typeof opts.env === 'object' && !Array.isArray(opts.env) ? opts.env : {};
  const logPath = opts.logPath;
  const continueOnTurnEnd = opts.continueOnTurnEnd !== false;
  const transientRetries = Math.max(0, Number(opts.transientRetries ?? 1));
  const backoffMs = Math.max(0, Number(opts.backoffMs ?? 1000));
  const sandbox = opts.sandbox && typeof opts.sandbox === 'object' ? opts.sandbox : null;
  const sandboxEnabled = sandbox?.enabled === true;
  const sandboxRequired = sandbox?.required === true;
  const intentAuditDir = typeof opts.intentAuditDir === 'string' && opts.intentAuditDir.trim() ? opts.intentAuditDir.trim() : null;

  // WS690 unified boundary: a pinned model must pass the shared policy
  // (hosted billing taxonomy / local last-resort) before any spawn.
  // No pin => the plugin decides (no repo-side classification possible).
  const dispatchPolicy = opts.dispatchPolicy && typeof opts.dispatchPolicy === 'object' ? opts.dispatchPolicy : null;

  return async function executeItem(item, ctx={}){
    if (model && dispatchPolicy) {
      const verdict = evaluateDispatchBoundary({
        taskType: dispatchPolicy.taskType || 'CODING',
        estimateTokens: dispatchPolicy.estimateTokens,
        fileCount: dispatchPolicy.fileCount,
        servingContext: dispatchPolicy.servingContext,
        hasCleanPassForTask: dispatchPolicy.hasCleanPassForTask === true,
        model,
        hosting: dispatchPolicy.hosting || null,
        memAvailableMiB: dispatchPolicy.memAvailableMiB,
        reserveMiB: dispatchPolicy.reserveMiB,
        complex: dispatchPolicy.complex === true,
        expectedRepairs: dispatchPolicy.expectedRepairs,
      });
      if (!verdict.ok) {
        return {ok:false, unknown:true, reason:verdict.code || 'DISPATCH_POLICY_DENIED', evidence:[verdict.code || 'DENIED'], meta:{classification:{type:verdict.code || 'DISPATCH_POLICY_DENIED',retryable:false}, dispatchPolicy:verdict}};
      }
    }
    // B-396A: fail-closed before spawn unless mandatory guard config is present.
    if (!sandboxEnabled || !sandboxRequired) {
      return {ok:false, unknown:true, reason:'RUNTIME_GUARD_REQUIRED', evidence:['SANDBOX_REQUIRED_AND_ENABLED'], meta:{classification:{type:'RUNTIME_GUARD_REQUIRED',retryable:false}}};
    }
    if (!intentAuditDir) {
      return {ok:false, unknown:true, reason:'RUNTIME_GUARD_REQUIRED', evidence:['INTENT_AUDIT_REQUIRED'], meta:{classification:{type:'RUNTIME_GUARD_REQUIRED',retryable:false}}};
    }
    let attempt = 0;
    while (true) {
      attempt++;
      const prompt = buildPrompt(item, ctx);
      const args = [...baseArgs, 'run', '--format', 'json', '--auto'];
      if (sessionId) args.push('--session', sessionId);
      else args.push('--continue');
      if (agent) args.push('--agent', agent);
      if (model) args.push('--model', model);
      args.push(prompt);
      const started = Date.now();
      let runCmd = cmd;
      let runArgs = args;
      {
        const bwrapPath = sandbox.bwrapPath || 'bwrap';
        const avail = assertBwrapAvailable(bwrapPath);
        if (!avail.ok) return {ok:false, unknown:true, reason:'SANDBOX_UNAVAILABLE', evidence:[avail.reason, avail.detail||''], meta:{classification:{type:'SANDBOX_UNAVAILABLE',retryable:false}}};
        const built = buildBwrapArgs({
          bwrapPath,
          sourceDir: sandbox.sourceDir || cwd,
          writableDir: sandbox.writableDir,
          command: cmd,
          commandArgs: args,
          env: sandboxEnvInput,
        });
        if (!built.ok) return {ok:false, unknown:true, reason:'SANDBOX_POLICY_INVALID', evidence:[built.reason], meta:{classification:{type:'SANDBOX_POLICY_INVALID',retryable:false}}};
        runCmd = bwrapPath;
        runArgs = built.args;
      }
      // CAI-WORK-700 (WS-A): keep the child's environment minimal but
      // usable — PATH alone stripped HOME/USER/LANG and broke UTF-8 and
      // $HOME-dependent tools. No secrets are copied from the host env.
      const childEnv = { PATH: process.env.PATH || '/usr/bin:/bin' };
      for (const k of ['HOME', 'USER', 'LANG', 'LC_ALL']) {
        if (process.env[k]) childEnv[k] = process.env[k];
      }
      const r = spawnSync(runCmd, runArgs, { cwd, env: childEnv, encoding:'utf8', timeout: timeoutMs, maxBuffer: 10*1024*1024 });
      const durationMs = Date.now() - started;
      const stdout = r.stdout || '';
      const stderr = r.stderr || '';
      const timedOut = !!r.error && r.error.code === 'ETIMEDOUT';
      const parsed = parseResult(stdout, stderr);
      if (parsed.sessionID) sessionId = parsed.sessionID; // reuse discovered session
      const classification = classifyRunResult({exitCode:r.status, signal:r.signal, timedOut, parsed});
      if (logPath) appendLog(logPath, {event:'OPENCODE_RUN', task:item.id, attempt, exit:r.status, signal:r.signal, timedOut, durationMs, classification:classification.type, status:parsed.status, sessionID:parsed.sessionID, finishReason:parsed.finishReason});

      if (r.error && !timedOut) {
        if (attempt <= transientRetries) { await sleep(backoffMs * attempt); continue; }
        return {ok:false, unknown:true, reason:'RUNNER_EXEC_ERROR', evidence:[String(r.error.message||r.error)], meta:{classification, sessionID:parsed.sessionID}};
      }
      if (classification.retryable) {
        if (attempt <= transientRetries) { await sleep(backoffMs * attempt); continue; }
        return {ok:false, unknown:true, reason:classification.type, evidence:[stderr.slice(-2000)||stdout.slice(-2000)], meta:{classification, sessionID:parsed.sessionID}};
      }

      if (parsed.status === 'COMPLETED') {
        // Fail-closed (CAI-WORK-531 S3/D5): a model claim without evidence is not completion.
        if (!Array.isArray(parsed.evidence) || parsed.evidence.length===0) return {ok:false, unknown:true, reason:'MISSING_MODEL_EVIDENCE', evidence:[], meta:{classification, sessionID:parsed.sessionID, finishReason:parsed.finishReason}};
        return {ok:true, evidence: enrichEvidenceEntries(parsed.evidence, cwd), note:'opencode-completed', meta:{classification, sessionID:parsed.sessionID, finishReason:parsed.finishReason}};
      }
      if (parsed.status === 'BLOCKED') return {ok:false, blocked:true, reason:'BLOCKED', evidence:enrichEvidenceEntries(parsed.evidence, cwd), meta:{classification, sessionID:parsed.sessionID}};
      if (parsed.status === 'UNKNOWN') return {ok:false, unknown:true, reason:'UNKNOWN', evidence:enrichEvidenceEntries(parsed.evidence, cwd), meta:{classification, sessionID:parsed.sessionID}};
      if (parsed.status === 'FAILED') return {ok:false, reason:parsed.evidence[0]||'FAILED', evidence:enrichEvidenceEntries(parsed.evidence, cwd), meta:{classification, sessionID:parsed.sessionID}};

      // Natural turn end but no parseable status: treat as UNKNOWN fail-closed; supervisor may continue session.
      return {ok:false, unknown:true, reason:'UNPARSEABLE_RESULT', evidence:[(parsed.text||stdout||stderr).slice(-1000)], meta:{classification, sessionID:parsed.sessionID, finishReason:parsed.finishReason, continueOnTurnEnd}};
    }
  };
}

export async function runCaiRunner(opts={}){
  const root = path.resolve(opts.root || process.cwd());
  const stateDir = path.resolve(opts.stateDir || path.join(root,'m0.5/project-control/supervisor-state'));
  const planPath = path.resolve(opts.planPath);
  const lockPath = path.join(stateDir, 'cai-runner.lock.json');
  const logPath = path.join(stateDir, 'cai-runner.log.jsonl');
  const statusPath = path.join(stateDir, 'cai-runner.status.json');
  const lock = acquireRunnerLock(lockPath, {planPath});
  if (!lock.ok) return {ok:false, reason:lock.reason, owner:lock.owner};
  writeJsonAtomic(statusPath, {pid:process.pid, status:'RUNNING', started_at:nowIso(), planPath});
  appendLog(logPath, {event:'START', planPath});
  try {
    let executor = opts.executor;
    if (!executor) {
      const sandbox = opts.sandbox && typeof opts.sandbox === 'object' ? opts.sandbox : null;
      const intentAuditDir = typeof opts.intentAuditDir === 'string' && opts.intentAuditDir.trim() ? opts.intentAuditDir.trim() : null;
      if (!(sandbox?.enabled === true && sandbox?.required === true) || !intentAuditDir) {
        return { ok:false, reason:'RUNTIME_GUARD_REQUIRED', evidence:['DEFAULT_RUNTIME_REQUIRES_SANDBOX_AND_INTENT_AUDIT'] };
      }
      executor = makeOpenCodeExecutor({ ...opts, cwd:root, logPath, sandbox, intentAuditDir });
    }
    let authorizeDispatch = opts.authorizeDispatch;
    if (!authorizeDispatch && process.env.CAI_DISPATCH_AUTHORIZER === 'broker') {
      const { createBrokerDispatchAuthorizer } = await import('./dispatch-authorizer.mjs');
      authorizeDispatch = await createBrokerDispatchAuthorizer({
        allowlistPath: path.join(root, 'm0.5/approval-broker/config/allowlist.json'),
        logDir: path.join(stateDir, 'approval-audit'),
        stateFile: path.join(stateDir, 'approval-broker-state.json'),
        lockFile: path.join(stateDir, 'approval-broker.lock'),
        walFile: path.join(stateDir, 'approval-broker.wal.jsonl'),
      });
    }
    const r = await runBacklogLoop({
      root, stateDir, planPath,
      maxCycles: opts.maxCycles ?? 0,
      maxItemsPerCycle: opts.maxItemsPerCycle ?? 1,
      intervalMs: opts.intervalMs ?? 1000,
      waitForTrigger: opts.waitForTrigger ?? false,
      waitingBackoffMs: opts.waitingBackoffMs ?? undefined,
      planner: opts.planner,
      executor,
      authorizeDispatch,
      // WS692/693: production composition always carries a dispatch
      // policy derived from opts (pin -> local/hosted classification;
      // no pin -> plugin mode). Caller-supplied dispatchPolicy wins.
      // An executor injected by the caller keeps the caller's contract
      // (library/test composition); production CLI never injects one.
      dispatchPolicy: opts.dispatchPolicy || {
        model: opts.model || null,
        hosting: opts.hosting || null,
        servingContext: opts.servingContext,
        taskType: opts.taskType,
        estimateTokens: opts.estimateTokens,
        fileCount: opts.fileCount,
        hasCleanPassForTask: opts.hasCleanPassForTask === true,
        memAvailableMiB: opts.memAvailableMiB,
        reserveMiB: opts.reserveMiB,
        complex: opts.complex === true,
        expectedRepairs: opts.expectedRepairs,
      },
      requireDispatchPolicy: !opts.executor,
      production: !opts.executor,
      ...(opts.allowLegacyExecutor === true ? { allowLegacyExecutor: true } : {}),
    });
    writeJsonAtomic(statusPath, {pid:process.pid, status:'STOPPED', ended_at:nowIso(), result:r});
    appendLog(logPath, {event:'STOP', ok:r.ok});
    return r;
  } finally {
    releaseRunnerLock(lockPath);
  }
}

function getArg(args,k,def=null){ const i=args.indexOf(k); return i>=0 ? args[i+1] : def; }
function hasFlag(args,k){ return args.includes(k); }
function main(){
  const args=process.argv.slice(2);
  const cmd=args[0];
  const root=path.resolve(getArg(args,'--root',process.cwd()));
  const stateDir=getArg(args,'--state-dir',path.join(root,'m0.5/project-control/supervisor-state'));
  if (cmd==='run') {
    const planPath=getArg(args,'--plan');
    if (!planPath) { console.error('missing --plan'); process.exit(2); }
    const goalPath=getArg(args,'--goal',null);
    let planner=null;
    if (goalPath) {
      const goalObj = loadGoal(path.resolve(goalPath));
      const goals = goalObj.goals || [];
      const stateDirAbs = path.resolve(stateDir);
      const planAbs = path.resolve(planPath);
      if (!fs.existsSync(planAbs)) {
        const state = observeState({ root, ledgerPath:path.join(root,'m0.5/project-control/TASK-LEDGER.json'), completionGatePath:null, candidatesPath:path.join(root,'m0.5/CAI-VALIDATED-CANDIDATES.json'), blockerPath:path.join(root,'m0.5/CAI-BLOCKER-REGISTER.md'), progressPath:path.join(stateDirAbs,'backlog-progress.json') });
        const initial = planFromState({ state, goals, maxItems: Number(getArg(args,'--max-plan-items','10')) });
        writePlanFile(planAbs, { version:1, generated_at:new Date().toISOString(), revision:1, items: initial.plan.items });
      }
      planner = async ({ root, stateDir, planPath, progressPath, plan, progress, summary, cycles, waiting }) => {
        const state = observeState({ root, ledgerPath:path.join(root,'m0.5/project-control/TASK-LEDGER.json'), completionGatePath:null, candidatesPath:path.join(root,'m0.5/CAI-VALIDATED-CANDIDATES.json'), blockerPath:path.join(root,'m0.5/CAI-BLOCKER-REGISTER.md'), progressPath });
        const current = { version:1, items: plan, revision: (progress?.revision||1) };
        const next = evaluateAndReplan({ plan: current, progress, maxNew: 2 });
        // also append goal-derived tasks if missing
        const goalPlan = planFromState({ state, goals, maxItems: Number(getArg(args,'--max-plan-items','10')) });
        const byId=new Set(next.plan.items.map(i=>i.id));
        for (const it of goalPlan.plan.items) { if(!byId.has(it.id)) { next.plan.items.push(it); byId.add(it.id); } }
        const validated = evaluateAndReplan({ plan: next.plan, progress, maxNew: 0 });
        return { plan: validated.plan };
      };
    }
    runCaiRunner({
      root, stateDir, planPath,
      maxCycles: Number(getArg(args,'--max-cycles','0')),
      maxItemsPerCycle: Number(getArg(args,'--max-items-per-cycle','1')),
      intervalMs: Number(getArg(args,'--interval-ms','1000')),
      waitForTrigger: hasFlag(args,'--wait-for-trigger'),
      waitingBackoffMs: getArg(args,'--waiting-backoff-ms', null)===null ? undefined : Number(getArg(args,'--waiting-backoff-ms')),
      sessionId: getArg(args,'--session',null),
      agent: getArg(args,'--agent',null),
      model: getArg(args,'--model',null),
      opencodeCmd: getArg(args,'--opencode-cmd','opencode'),
      taskTimeoutMs: Number(getArg(args,'--task-timeout-ms','300000')),
      transientRetries: Number(getArg(args,'--transient-retries','1')),
      backoffMs: Number(getArg(args,'--backoff-ms','1000')),
      planner,
    }).then(r=>{ console.log(JSON.stringify(r)); if(!r.ok) process.exit(1); }).catch(e=>{ console.error(e); process.exit(1); });
    return;
  }
  if (cmd==='status') {
    const planPath=getArg(args,'--plan');
    console.log(JSON.stringify(getBacklogStatus({root,stateDir,planPath})));
    return;
  }
  console.log('Usage: cai-runner.mjs run --plan <plan.json> [--state-dir ...] [--session ...] [--agent ...] [--model ...] [--max-cycles N] [--max-items-per-cycle N] [--interval-ms N] [--wait-for-trigger] [--waiting-backoff-ms N] [--opencode-cmd opencode] [--task-timeout-ms N] [--transient-retries N] [--backoff-ms N]\n       cai-runner.mjs status --plan <plan.json> [--state-dir ...]');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) main();
