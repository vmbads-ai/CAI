#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { runContinuousCycle } from './continuous-autonomy.mjs';
import { TaskBoard } from './task-board.mjs';
import { dispatchControlledTask, defaultAuthorizeDispatch, isAuthorized } from './controlled-executor.mjs';
import { validateTaskResult, validateLocalEvidenceArtifacts, validateCompletionResult, RESULT_SCHEMA_VERSION } from './result-schema.mjs';
import { appendCompletionManifest, runEvidenceRetention } from './evidence-retention.mjs';
import { canonicalHandlerParams, handlerParamAuditContext, normalizeHandlerParams } from './handler-params.mjs';
// WS676 shared experience (opt-in): the supervisor READS and APPENDS the same
// bounded store every other CAI component uses. Hydration reuses the
// operational history CAI already writes (backlog-progress); nothing new is
// stored, no scheduler/event bus is added, and supervisor behaviour is
// unchanged when opts.experienceStore is not provided.
import { hydrateExperienceStore, experiencesFromBacklogProgress, appendExperiences, inspectExperienceStore, resolveExperienceMode, evaluateExperienceGate } from './adaptive-experience.mjs';
import { wrapExecutorWithDispatchPolicy } from './local-resource-policy.mjs';
// CAI-WORK-700 (WS-A): shared crash-safe fs helpers (same implementation
// cai-runner now uses; behaviour identical to the previous inline copy).
import { nowIso, ensureDir, readJson, writeJsonAtomic, appendLog, sha256File } from './fs-util.mjs';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function paths(root, stateDirOverride=null){
  const stateDir = stateDirOverride ? path.resolve(stateDirOverride) : path.join(root,'m0.5/project-control/supervisor-state');
  return {
    root, stateDir,
    lock: path.join(stateDir,'supervisor.lock.json'),
    heartbeat: path.join(stateDir,'heartbeat.json'),
    status: path.join(stateDir,'status.json'),
    log: path.join(stateDir,'supervisor.log.jsonl'),
    pid: path.join(stateDir,'supervisor.pid'),
    stop: path.join(stateDir,'stop.request'),
  };
}

function pidAlive(pid){
  if (!Number.isFinite(pid) || pid<=0) return false;
  try { process.kill(pid,0); return true; } catch { return false; }
}

// Linux process start time (field 22 of /proc/<pid>/stat). Used to distinguish a
// genuine live owner from an unrelated process that reused the same PID.
function pidStartTime(pid){
  if (!Number.isFinite(pid) || pid<=0) return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`,'utf8');
    const rp = stat.lastIndexOf(')');
    if (rp < 0) return null;
    const rest = stat.slice(rp+2).trim().split(/\s+/);
    return rest[19] || null;
  } catch { return null; }
}

function acquireLock(p, meta={}){
  ensureDir(path.dirname(p.lock));
  const lock = { pid:process.pid, pid_start:pidStartTime(process.pid), created_at:nowIso(), host:process.env.HOSTNAME||'unknown', ...meta };
  const data = JSON.stringify(lock, null, 2) + '\n';
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const fd = fs.openSync(p.lock, 'wx');
      try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); }
      finally { try { fs.closeSync(fd); } catch {} }
      const dfd=fs.openSync(path.dirname(p.lock),'r'); try{fs.fsyncSync(dfd);}finally{fs.closeSync(dfd);}
      const v = readJson(p.lock, {});
      if (v.pid !== process.pid) return { ok:false, reason:'LOCK_RACE', owner:v };
      return { ok:true, lock };
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e;
      const cur = readJson(p.lock, {});
      if (cur && cur.pid && pidAlive(cur.pid)) {
        const nowStart = pidStartTime(cur.pid);
        // If the recorded start time does not match the live process, the PID was
        // reused by an unrelated process: the original owner is gone (reclaim).
        if (cur.pid_start && nowStart && cur.pid_start !== nowStart) {
          appendLog(p.log,{event:'PID_REUSE_DETECTED',owner:cur,observed_pid_start:nowStart});
          try { fs.unlinkSync(p.lock); } catch {}
          continue;
        }
        return { ok:false, reason:'LOCK_HELD', owner:cur };
      }
      if (cur && cur.pid) appendLog(p.log,{event:'STALE_LOCK_DETECTED',owner:cur});
      else appendLog(p.log,{event:'STALE_LOCK_DETECTED',owner:cur,reason:'missing_or_invalid_lock'});
      try { fs.unlinkSync(p.lock); } catch {}
    }
  }
  return { ok:false, reason:'LOCK_RACE_EXHAUSTED' };
}

function releaseLock(p){
  const cur = readJson(p.lock,null);
  if (!cur) return { ok:true, released:false };
  if (cur.pid !== process.pid && pidAlive(cur.pid)) return { ok:false, reason:'NOT_OWNER' };
  try { fs.unlinkSync(p.lock); } catch {}
  const dfd=fs.openSync(path.dirname(p.lock),'r'); try{fs.fsyncSync(dfd);}finally{fs.closeSync(dfd);}
  return { ok:true, released:true };
}

function writeHeartbeat(p, extra={}){
  const hb = { pid:process.pid, ts:nowIso(), ...extra };
  writeJsonAtomic(p.heartbeat, hb);
  return hb;
}

function writeStatus(p, status, extra={}){
  const s = { pid:process.pid, status, ts:nowIso(), ...extra };
  writeJsonAtomic(p.status, s);
  return s;
}

function hashProtected(root){
  const files = ['m0.5/approval-broker/src/lock.js','m0.5/approval-broker/src/wal.js','m0.5/project-control/TASK-LEDGER.json'];
  const out={};
  for (const f of files) out[f]=sha256File(path.join(root,f));
  return out;
}

async function runOnce({ root, ledgerPath, reportPath, intervalMs=0, maxTasks=1, mode='observe', stateDir=null }){
  const p = paths(root,stateDir);
  const beforeHashes = hashProtected(root);
  const report = await runContinuousCycle({
    ledgerPath,
    repoRoot: root,
    machine:'MACBOX',
    owner:'cai-supervisor',
    ctx:{},
    maxTasks,
    dryRun: mode!=='execute',
    reportPath,
    executor: undefined, // safe default: observe-only; execute mode requires explicit future wiring
  });
  const afterHashes = hashProtected(root);
  report.integrity = { beforeHashes, afterHashes, protected_unchanged: JSON.stringify(beforeHashes)===JSON.stringify(afterHashes) };
  writeJsonAtomic(reportPath, report);
  appendLog(p.log,{event:'CYCLE',mode,reportPath,protected_unchanged:report.integrity.protected_unchanged,ready_before:report.before?.ready,discovery:report.discovery?.count});
  return report;
}

async function runLoop(opts){
  const p = paths(opts.root, opts.stateDir||null);
  const acq = acquireLock(p,{mode:'loop'});
  if (!acq.ok) { console.error(JSON.stringify(acq)); process.exit(2); }
  writeJsonAtomic(p.pid, {pid:process.pid, started_at:nowIso()});
  appendLog(p.log,{event:'START',pid:process.pid,opts:{intervalMs:opts.intervalMs,maxCycles:opts.maxCycles}});
  writeStatus(p,'RUNNING',{started_at:nowIso(),cycles:0});
  let stopping=false;
  const onStop = (sig)=>{ stopping=true; appendLog(p.log,{event:'SIGNAL',signal:sig}); writeStatus(p,'STOPPING',{signal:sig}); };
  process.on('SIGTERM',()=>onStop('SIGTERM'));
  process.on('SIGINT',()=>onStop('SIGINT'));
  let cycles=0;
  let lastDispatch=null;
  try {
    while (!stopping) {
      if (fs.existsSync(p.stop)) { stopping=true; appendLog(p.log,{event:'STOP_REQUEST_FILE'}); try{fs.unlinkSync(p.stop);}catch{} break; }
      cycles++;
      writeHeartbeat(p,{cycles,status:'RUNNING'});
      const reportPath = path.join(p.stateDir,'reports',`cycle-${Date.now()}.json`);
      try {
        const r = await runOnce({ root:opts.root, ledgerPath:opts.ledgerPath, reportPath, maxTasks:opts.maxTasks, mode:opts.mode==='controlled'?'observe':opts.mode, stateDir:opts.stateDir });
        let dispatchResult=null;
        if (opts.mode==='controlled' && opts.controlledEnabled) {
          // find READY tasks and attempt controlled dispatch through adapter (all gates enforced)
          try {
            let ownershipEvidence = opts.ownershipEvidence || null;
            if (!ownershipEvidence && opts.ownershipEvidencePath) {
              try { ownershipEvidence = JSON.parse(fs.readFileSync(path.resolve(opts.ownershipEvidencePath),'utf8')); } catch {}
            }
            const board = new TaskBoard(path.resolve(opts.ledgerPath));
            const ready = board.listReady({ machine: opts.machine||'MACBOX', ctx: opts.ctx||{} });
            if (ready.length > 0) {
              const task = ready[0];
              dispatchResult = await dispatchControlledTask({
                ledgerPath: path.resolve(opts.ledgerPath),
                taskId: task.task_id,
                workerId: opts.workerId||'macbox-worker',
                machine: opts.machine||'MACBOX',
                ctx: opts.ctx||{},
                executor: opts.executor || (async (t)=>({ok:false,unknown:true,reason:'NO_EXECUTOR_CONFIGURED',outputs:[],note:'fail-closed-default'})),
                auditPath: path.join(p.stateDir,'controlled-audit.jsonl'),
                ownershipEvidence,
                requireGateway: !!opts.requireGateway,
                dryRun: !!opts.dryRunDispatch,
                authorizeDispatch: opts.authorizeDispatch,
              });
              appendLog(p.log,{event:'CONTROLLED_DISPATCH',task_id:task.task_id,decision:dispatchResult.decision,ok:dispatchResult.ok});
            } else {
              dispatchResult = {ok:true,decision:'NO_READY_TASKS'};
            }
          } catch (e) {
            dispatchResult = {ok:false,decision:'DISPATCH_ERROR',error:String(e?.message||e)};
            appendLog(p.log,{event:'CONTROLLED_DISPATCH_ERROR',error:String(e?.message||e)});
          }
        } else if (opts.mode==='controlled' && !opts.controlledEnabled) {
          dispatchResult = {ok:false,decision:'CONTROLLED_NOT_ENABLED'};
        }
        lastDispatch = dispatchResult?.decision || lastDispatch;
        writeStatus(p,'RUNNING',{cycles,last_report:reportPath,protected_unchanged:r.integrity?.protected_unchanged,dispatch:dispatchResult?.decision||null});
      } catch (e) {
        appendLog(p.log,{event:'CYCLE_ERROR',error:String(e?.message||e)});
        writeStatus(p,'RUNNING_WITH_ERRORS',{cycles,error:String(e?.message||e)});
      }
      if (opts.maxCycles && cycles >= opts.maxCycles) break;
      const waitMs = Math.max(1000, Number(opts.intervalMs||5000));
      const end = Date.now()+waitMs;
      while (Date.now()<end) {
        if (stopping || fs.existsSync(p.stop)) { stopping=true; try{fs.unlinkSync(p.stop);}catch{} break; }
        await sleep(Math.min(500,end-Date.now()));
      }
    }
  } finally {
    writeStatus(p,'STOPPED',{cycles,stopped_at:nowIso(),dispatch:lastDispatch});
    appendLog(p.log,{event:'STOPPED',cycles});
    releaseLock(p);
    try { fs.unlinkSync(p.pid); } catch {}
  }
}

function cmdStart(args){
  const root=process.cwd();
  const p=paths(root, getArg(args,"--state-dir",null));
  const cur=readJson(p.lock,null);
  if (cur && pidAlive(cur.pid)) { console.log(JSON.stringify({ok:false,reason:'ALREADY_RUNNING',pid:cur.pid})); process.exit(2); }
  const intervalMs = Number(getArg(args,'--interval-ms','5000'));
  const maxCycles = getArg(args,'--max-cycles','');
  const ledgerPath = getArg(args,'--ledger','m0.5/project-control/TASK-LEDGER.json');
  const mode = getArg(args,'--mode','observe');
  const childArgs = [path.resolve('m0.5/project-control/cai-supervisor.mjs'),'run-loop','--interval-ms',String(intervalMs),'--ledger',ledgerPath,'--mode',mode];
  const sd=getArg(args,"--state-dir",null); if(sd) childArgs.push("--state-dir",sd);
  if (maxCycles) childArgs.push('--max-cycles',String(maxCycles));
  if (args.includes('--enable-controlled-dispatch')) childArgs.push('--enable-controlled-dispatch');
  if (args.includes('--dry-run-dispatch')) childArgs.push('--dry-run-dispatch');
  const oe=getArg(args,'--ownership-evidence',null); if (oe) { childArgs.push('--ownership-evidence', oe); }
  const wm=getArg(args,'--worker',null); if (wm) { childArgs.push('--worker', wm); }
  const mm=getArg(args,'--machine',null); if (mm) { childArgs.push('--machine', mm); }
  const child = spawn(process.execPath, childArgs, { cwd: root, detached:true, stdio:'ignore' });
  child.unref();
  writeJsonAtomic(p.pid,{pid:child.pid,started_at:nowIso(),detached:true});
  console.log(JSON.stringify({ok:true,status:'START_REQUESTED',pid:child.pid,mode,intervalMs}));
}

function cmdStop(args=[]){
  const root=process.cwd(); const p=paths(root,getArg(args,"--state-dir",null));
  const lock=readJson(p.lock,null);
  const pidf=readJson(p.pid,null);
  const pid = lock?.pid || pidf?.pid;
  if (!pid) { console.log(JSON.stringify({ok:false,reason:'NO_PID'})); process.exit(2); }
  if (!pidAlive(pid)) { console.log(JSON.stringify({ok:false,reason:'NOT_RUNNING',pid})); process.exit(2); }
  writeJsonAtomic(p.stop,{requested_at:nowIso(),by:process.pid});
  try { process.kill(pid,'SIGTERM'); } catch {}
  console.log(JSON.stringify({ok:true,status:'STOP_REQUESTED',pid}));
}

function cmdStatus(args=[]){
  const root=process.cwd(); const p=paths(root,getArg(args,"--state-dir",null));
  const lock=readJson(p.lock,null);
  const hb=readJson(p.heartbeat,null);
  const st=readJson(p.status,null);
  const pid=lock?.pid || st?.pid || null;
  const alive=pidAlive(pid);
  const stale = hb?.ts ? (Date.now()-Date.parse(hb.ts) > 30000) : true;
  console.log(JSON.stringify({ok:true,alive,stale,pid,lock,hb_last:hb?.ts||null,status:st}));
}

function cmdHealth(args=[]){
  const root=process.cwd(); const p=paths(root,getArg(args,"--state-dir",null));
  const st=readJson(p.status,null);
  const hb=readJson(p.heartbeat,null);
  const lock=readJson(p.lock,null);
  const pid=lock?.pid || st?.pid;
  const alive=pidAlive(pid);
  const stale = hb?.ts ? (Date.now()-Date.parse(hb.ts) > 30000) : true;
  const hashes=hashProtected(root);
  const ok = alive && !stale && st?.status && st.status!=='STOPPED';
  console.log(JSON.stringify({ok:!!ok,alive,stale,pid,status:st?.status||null,heartbeat_ts:hb?.ts||null,protected_hashes:hashes}));
  process.exit(ok?0:1);
}

function cmdRecoverDryRun(args=[]){
  const root=process.cwd(); const p=paths(root,getArg(args,"--state-dir",null));
  const ledgerPath=getArg(process.argv.slice(2),'--ledger','m0.5/project-control/TASK-LEDGER.json');
  let ledger=null;
  try { const lp = path.isAbsolute(ledgerPath) ? ledgerPath : path.join(root,ledgerPath); ledger=JSON.parse(fs.readFileSync(lp,'utf8')); } catch(e){ console.log(JSON.stringify({ok:false,reason:'LEDGER_READ_FAIL',error:String(e)})); process.exit(2); }
  const tasks=ledger.tasks||[];
  const decisions=tasks.map(t=>{
    const state=String(t.state||'').toUpperCase();
    if (state==='UNKNOWN') return {task_id:t.task_id,state,decision:'QUARANTINE',reason:'UNKNOWN_FAIL_CLOSED'};
    if (state==='RUNNING' || state==='CLAIMED') return {task_id:t.task_id,state,decision:'NO_AUTO_RESUME',reason:'REQUIRES_LEASE_OWNERSHIP_PROCESS_VERIFICATION'};
    if (state==='READY') return {task_id:t.task_id,state,decision:'ELIGIBLE_FOR_NEXT_CYCLE',reason:'READY'};
    return {task_id:t.task_id,state,decision:'NO_ACTION',reason:'NOT_ACTIVE'};
  });
  const out={ok:true,mode:'DRY_RUN',ts:nowIso(),ledgerPath,decisions,owner_session_restore:'DISABLED'};
  writeJsonAtomic(path.join(p.stateDir,'recover-dry-run.json'),out);
  appendLog(p.log,{event:'RECOVER_DRY_RUN',count:decisions.length});
  console.log(JSON.stringify(out,null,2));
}

function getArg(argv,k,d=null){ const i=argv.indexOf(k); return i>=0?argv[i+1]:d; }


// --- Continuous Backlog Runner (no new ledger/queue/scheduler/ownership engine) ---
// WS47/WS553: handler parameters are validated/canonicalized by the shared
// handler-params module (`test_file`, `files`, `expected_hashes`) so plan
// fingerprints and stableItem equality stay consistent and path parameters
// cannot escape the workspace root.
function backlogPlanFingerprint(planPath, plan){
  // Param-less items keep the exact pre-WS47 fingerprint shape, so an existing
  // checkpoint does not become "changed" merely because the supervisor upgraded.
  const items = plan.map(it=>{
    const base = {id:it.id,title:it.title,deps:it.deps,blocked:!!it.blocked,kind:it.kind,handler:it.handler||null};
    const hp = canonicalHandlerParams(it);
    return Object.keys(hp).length ? {...base, handler_params:hp} : base;
  });
  const norm = JSON.stringify({planPath:path.resolve(planPath), items});
  return crypto.createHash('sha256').update(norm).digest('hex');
}
function loadBacklogPlan(planPath){
  let raw;
  try { raw = JSON.parse(fs.readFileSync(planPath,'utf8')); } catch (e) { throw Object.assign(new Error('MALFORMED_PLAN_JSON'), {code:'MALFORMED_PLAN_JSON', cause:String(e?.message||e)}); }
  if (!raw || (typeof raw !== 'object')) throw Object.assign(new Error('MALFORMED_PLAN'), {code:'MALFORMED_PLAN'});
  const items = Array.isArray(raw) ? raw : raw.items;
  if (!Array.isArray(items)) throw Object.assign(new Error('MALFORMED_PLAN_ITEMS'), {code:'MALFORMED_PLAN_ITEMS'});
  return items.map((it,i)=>{
    if (!it || typeof it !== 'object') throw Object.assign(new Error('MALFORMED_PLAN_ITEM'), {code:'MALFORMED_PLAN_ITEM', index:i});
    const id = String(it.id || it.task_id || '').trim();
    if (!id) throw Object.assign(new Error('MALFORMED_PLAN_ITEM_ID'), {code:'MALFORMED_PLAN_ITEM_ID', index:i});
    if (it.command || it.shell || it.cmd) throw Object.assign(new Error('PLAN_ARBITRARY_SHELL_REJECTED'), {code:'PLAN_ARBITRARY_SHELL_REJECTED', id});
    const item = {
      id,
      title: String(it.title || it.id || `item-${i+1}`),
      deps: Array.isArray(it.deps) ? it.deps.map(String) : (Array.isArray(it.dependencies) ? it.dependencies.map(String) : []),
      priority: it.priority || 'P2',
      risk: it.risk || it.risk_level || 'LOW',
      kind: it.kind || 'general',
      handler: it.handler || null,
      task_class: it.task_class ? String(it.task_class).toUpperCase() : null,
      required_capabilities: Array.isArray(it.required_capabilities) ? it.required_capabilities.map(String) : [],
      required_tools: Array.isArray(it.required_tools) ? it.required_tools.map(String) : [],
      required_model_capabilities: Array.isArray(it.required_model_capabilities) ? it.required_model_capabilities.map(String) : [],
      resource_requirements: it.resource_requirements && typeof it.resource_requirements === 'object' ? it.resource_requirements : {},
      acceptance: it.acceptance || it.acceptance_criteria || '',
      blocked: !!it.blocked,
      blocker_reason: it.blocker_reason || null,
      max_retries: Number.isFinite(Number(it.max_retries)) ? Math.max(0, Number(it.max_retries)) : 2,
    };
    // WS47: carry validated handler params through so the executor receives them.
    return Object.assign(item, normalizeHandlerParams({ ...it, id }));
  });
}
function validateBacklogPlan(plan){
  const ids=new Set();
  for (const it of plan) {
    if (ids.has(it.id)) throw Object.assign(new Error('DUPLICATE_PLAN_ID'), {code:'DUPLICATE_PLAN_ID', id:it.id});
    ids.add(it.id);
  }
  for (const it of plan) {
    for (const d of (it.deps||[])) {
      if (!ids.has(d)) throw Object.assign(new Error('UNKNOWN_PLAN_DEP'), {code:'UNKNOWN_PLAN_DEP', id:it.id, dep:d});
    }
  }
  return plan;
}

function loadBacklogProgress(progressPath){
  return readJson(progressPath, {version:1,updated_at:null,items:{}});
}
// Durability: a present-but-unparsable checkpoint must fail closed. Silently
// falling back to an empty progress would re-run items that already completed.
// WS557: backlog-progress status vocabulary. This is intentionally separate
// from TaskBoard BOARD_STATES: CLAIMED is a recognised in-flight backlog
// status (quarantined at startup), while TaskBoard-only states are invalid
// here and must fail closed rather than become executor-eligible.
const BACKLOG_PROGRESS_STATUSES = Object.freeze([
  'PENDING', 'CLAIMED', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED',
  'SKIPPED', 'FAILED_MAX_RETRIES', 'UNKNOWN',
]);
const BACKLOG_PROGRESS_STATUS_SET = new Set(BACKLOG_PROGRESS_STATUSES);
function validateBacklogProgressItems(prog){
  const invalid = [];
  for (const [id, st] of Object.entries(prog.items || {})) {
    if (!st || typeof st !== 'object' || Array.isArray(st)) {
      invalid.push({ id, status: st?.status ?? null, reason: 'ITEM_NOT_OBJECT' });
      continue;
    }
    if (typeof st.status !== 'string' || !BACKLOG_PROGRESS_STATUS_SET.has(st.status)) {
      invalid.push({ id, status: st.status ?? null, reason: 'STATUS_NOT_IN_VOCABULARY' });
    }
    if (st.attempts !== undefined && (!Number.isInteger(st.attempts) || st.attempts < 0)) {
      invalid.push({ id, status: st.status ?? null, reason: 'ATTEMPTS_INVALID' });
    }
    if (st.evidence !== undefined && !Array.isArray(st.evidence)) {
      invalid.push({ id, status: st.status ?? null, reason: 'EVIDENCE_NOT_ARRAY' });
    }
  }
  return invalid;
}
function loadBacklogProgressStrict(progressPath){
  if (!fs.existsSync(progressPath)) return { ok:true, prog:{version:1,updated_at:null,items:{}} };
  try {
    const prog = JSON.parse(fs.readFileSync(progressPath,'utf8'));
    if (!prog || typeof prog !== 'object' || Array.isArray(prog) || !prog.items || typeof prog.items !== 'object' || Array.isArray(prog.items)) {
      return { ok:false, reason:'PROGRESS_CORRUPT' };
    }
    const invalidStatuses = validateBacklogProgressItems(prog);
    if (invalidStatuses.length) return { ok:false, reason:'PROGRESS_CORRUPT', invalid_statuses: invalidStatuses };
    return { ok:true, prog };
  } catch { return { ok:false, reason:'PROGRESS_CORRUPT' }; }
}
function saveBacklogProgress(progressPath, prog){
  prog.updated_at = nowIso();
  writeJsonAtomic(progressPath, prog);
}
// WS554 snapshot/fingerprint version contract:
// - v1 (legacy): snapshot is a bare plan-item array; progress has no
//   fingerprint_version. Param-less v1 fingerprints are identical to v2.
// - v2: snapshot is an envelope {version:2, snapshot_version:2,
//   fingerprint_version:2, plan_fingerprint, updated_at, items}; progress
//   carries fingerprint_version/snapshot_version=2. Pre-WS47 code expects an
//   array and rejects this envelope on fingerprint mismatch, which prevents
//   silent downgrade stripping of handler params. New code reads both v1
//   and v2, rejects unsupported future versions, and never auto-migrates a
//   checkpoint whose handler params differ.
const SNAPSHOT_VERSION = 2;
const FINGERPRINT_VERSION = 2;
function snapshotPathFor(stateDir){ return path.join(stateDir, 'backlog-plan.snapshot.json'); }
function writeSnapshotPlan(stateDir, plan, fp){
  const payload = {
    version: SNAPSHOT_VERSION,
    snapshot_version: SNAPSHOT_VERSION,
    fingerprint_version: FINGERPRINT_VERSION,
    plan_fingerprint: fp,
    updated_at: nowIso(),
    items: plan,
  };
  writeJsonAtomic(snapshotPathFor(stateDir), payload);
}
function readSnapshotPlan(stateDir){
  const snapshotPath = snapshotPathFor(stateDir);
  if (!fs.existsSync(snapshotPath)) return { ok:false, reason:'SNAPSHOT_MISSING', version:1, legacy:true, items:null, plan_fingerprint:null };
  let value;
  try { value = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')); }
  catch(e) { return { ok:false, reason:'SNAPSHOT_CORRUPT', detail:String(e?.message||e), version:1, legacy:true, items:null, plan_fingerprint:null }; }
  if (Array.isArray(value)) return { ok:true, version:1, legacy:true, items:value, plan_fingerprint:null };
  if (value && typeof value === 'object' && Array.isArray(value.items)) {
    const version = Number(value.snapshot_version ?? value.version ?? 1);
    if (!Number.isInteger(version) || version < 1) return { ok:false, reason:'SNAPSHOT_CORRUPT', detail:'invalid snapshot version', version:null, legacy:true, items:value.items, plan_fingerprint:value.plan_fingerprint || null };
    if (version > SNAPSHOT_VERSION) return { ok:false, reason:'SNAPSHOT_VERSION_UNSUPPORTED', version, legacy:false, items:value.items, plan_fingerprint:value.plan_fingerprint || null };
    return { ok:true, version, legacy:version < SNAPSHOT_VERSION, items:value.items, plan_fingerprint:value.plan_fingerprint || null };
  }
  return { ok:false, reason:'SNAPSHOT_CORRUPT', detail:'snapshot must be a v1 array or versioned envelope', version:1, legacy:true, items:null, plan_fingerprint:null };
}
function progressVersionProblem(prog){
  for (const field of ['fingerprint_version', 'snapshot_version']) {
    const v = prog?.[field];
    if (v === undefined || v === null) continue;
    if (!Number.isInteger(Number(v)) || Number(v) < 1) return { field, value:v, detail:'version must be a positive integer' };
    if (Number(v) > SNAPSHOT_VERSION) return { field, value:Number(v), detail:'unsupported future snapshot/fingerprint version' };
  }
  return null;
}
function planHasHandlerParams(plan){
  return (plan || []).some(it => Object.keys(canonicalHandlerParams(it)).length > 0);
}
function stampProgressVersions(prog, fp){
  prog.plan_fingerprint = fp;
  prog.fingerprint_version = FINGERPRINT_VERSION;
  prog.snapshot_version = SNAPSHOT_VERSION;
}
function itemState(prog, id){ return prog.items[id] || {status:'PENDING',attempts:0}; }

function selectNextBacklogItem(plan, prog){
  const byId = new Map(plan.map(it=>[it.id,it]));
  for (const it of plan) {
    const st = itemState(prog,it.id);
    // WS557 defense-in-depth: CLAIMED is in-flight and never executor-eligible.
    if (['COMPLETED','BLOCKED','SKIPPED','UNKNOWN','CLAIMED'].includes(st.status)) continue;
    if (it.blocked) continue;
    if (st.status === 'FAILED_MAX_RETRIES') continue;
    if (st.attempts >= (it.max_retries ?? 2) && st.status === 'FAILED') continue;
    const depsOk = (it.deps||[]).every(d => {
      const ds = itemState(prog,d).status;
      return ds === 'COMPLETED';
    });
    if (!depsOk) continue;
    // deps blocked/failed-max means this item may be blocked later, but skip for now
    const depBlocked = (it.deps||[]).some(d => ['BLOCKED','FAILED_MAX_RETRIES','SKIPPED','UNKNOWN','CLAIMED'].includes(itemState(prog,d).status));
    if (depBlocked) continue;
    return it;
  }
  return null;
}

function backlogSummary(plan, prog){
  const counts={PENDING:0,CLAIMED:0,RUNNING:0,COMPLETED:0,FAILED:0,BLOCKED:0,SKIPPED:0,FAILED_MAX_RETRIES:0};
  for (const it of plan) { const s=itemState(prog,it.id).status; counts[s]=(counts[s]||0)+1; }
  const done = counts.COMPLETED + counts.BLOCKED + counts.SKIPPED + counts.FAILED_MAX_RETRIES + (counts.UNKNOWN||0);
  return {total:plan.length,counts,done,remaining:plan.length-done};
}

function stableItem(it){
  const base = {id:it.id,title:it.title,deps:it.deps,priority:it.priority,risk:it.risk,kind:it.kind,handler:it.handler,task_class:it.task_class||null,required_capabilities:it.required_capabilities||[],required_tools:it.required_tools||[],required_model_capabilities:it.required_model_capabilities||[],resource_requirements:it.resource_requirements||{},acceptance:it.acceptance,blocked:!!it.blocked,blocker_reason:it.blocker_reason||null,max_retries:it.max_retries};
  const hp = canonicalHandlerParams(it);
  // WS47: handler params are part of item identity, so editing test_file/files/
  // expected_hashes on an existing item is a mutation (not an append) and is
  // rejected by reconcilePlanExtension instead of silently re-running the item.
  return Object.keys(hp).length ? JSON.stringify({...base, handler_params:hp}) : JSON.stringify(base);
}
function reconcilePlanExtension(oldPlan, newPlan, prog, p){
  // Allow append-only extension: same prefix IDs/order/content. No removal/reorder/mutation of existing.
  if (newPlan.length < oldPlan.length) return {ok:false, reason:'PLAN_SHRUNK'};
  for (let i=0;i<oldPlan.length;i++) {
    if (oldPlan[i].id !== newPlan[i].id) return {ok:false, reason:'PLAN_REORDERED_OR_CHANGED', index:i};
    if (stableItem(oldPlan[i]) !== stableItem(newPlan[i])) return {ok:false, reason:'PLAN_ITEM_MODIFIED', index:i, id:oldPlan[i].id};
  }
  for (let i=oldPlan.length;i<newPlan.length;i++) {
    const it = newPlan[i];
    if (!prog.items[it.id]) prog.items[it.id] = {status: it.blocked?'BLOCKED':'PENDING', attempts:0, evidence:[], last_error:null, blocker_reason:it.blocker_reason||null};
  }
  return {ok:true, appended:newPlan.length-oldPlan.length};
}

/**
 * Backlog loop — Path 1 of the three dispatch paths (CAI-WORK-700 WS-A).
 *
 * EXECUTOR CONTRACT (deliberately different from runCoordinatorCycle's):
 *   executor(item, { root, stateDir, progress, plan }) -> result object, one of
 *     { ok:true, evidence?, outputs?, version?, note? }  -> schema + DF-3 checked
 *     { ok:false, blocked:true, reason }                 -> BLOCKED
 *     { ok:false, unknown:true, reason }                 -> fail-closed BLOCKED
 *     { ok:false, reason }                               -> FAILED / retry budget
 * A coordinator-style executor passed here returns a shape the result schema
 * rejects (INVALID_RESULT_SHAPE), so misuse fails closed rather than silently.
 */
export async function runBacklogLoop(opts){
  const root = opts.root || process.cwd();
  const p = paths(root, opts.stateDir||null);
  ensureDir(p.stateDir);
  const acq = acquireLock(p,{mode:'backlog'});
  if (!acq.ok) return { ok:false, ...acq };
  const planPath = path.resolve(opts.planPath);
  let plan;
  try { plan = validateBacklogPlan(loadBacklogPlan(planPath)); } catch(e) { releaseLock(p); return { ok:false, reason:e.code||'MALFORMED_PLAN', error:String(e?.message||e) }; }
  const progressPath = path.join(p.stateDir, 'backlog-progress.json');
  const loadedProgress = loadBacklogProgressStrict(progressPath);
  if (!loadedProgress.ok) {
    appendLog(p.log,{event:'BACKLOG_PROGRESS_CORRUPT',reason:loadedProgress.reason,invalid_statuses:loadedProgress.invalid_statuses||[]});
    releaseLock(p);
    return { ok:false, reason:loadedProgress.reason, ...(loadedProgress.invalid_statuses ? { invalid_statuses: loadedProgress.invalid_statuses } : {}) };
  }
  const prog = loadedProgress.prog;
  // WS676 persistent experience (opt-in): hydrate the shared bounded store
  // from the operational history this supervisor already writes. Idempotent
  // (dedup by evidence/timestamp): a re-run records nothing new.
  let experienceStoreReport = null;
  // WS678 controlled rollout: an explicit experience mode gates hydration and
  // append. Key `experienceMode` (not `mode`: that key is the supervisor's
  // run-mode `controlled|observe` elsewhere in this module). Absent => LEGACY
  // (WS675–677 semantics exactly); `OFF` => the store is never touched.
  const experienceModeInfo = (opts.experienceStore || (opts.experienceMode !== undefined && opts.experienceMode !== null))
    ? resolveExperienceMode({ mode: opts.experienceMode, store: opts.experienceStore, limit: opts.experienceLimit })
    : null;
  if (opts.experienceStore && experienceModeInfo?.mode === 'OFF') {
    appendLog(p.log, { event: 'EXPERIENCE_MODE_OFF', store: path.resolve(opts.experienceStore) });
  } else if (experienceModeInfo && !opts.experienceStore && (experienceModeInfo.mode === 'RECORD' || experienceModeInfo.mode === 'ADAPTIVE' || experienceModeInfo.invalidMode)) {
    // WS680 F1: explicit mode without a store fails closed, visibly —
    // never a silent OFF. Nothing is read or written in this branch.
    const f1Reason = experienceModeInfo.invalidMode ? 'INVALID_EXPERIENCE_MODE' : 'STORE_PATH_REQUIRED';
    experienceStoreReport = { ok: false, reason: f1Reason, mode: experienceModeInfo.mode, gate: { mode: experienceModeInfo.mode, allowed: false, reason: f1Reason, read: false, write: false, hints: false, preference: false, authorization: { granted: false, decision: 'NOT_GRANTED' } } };
    appendLog(p.log, { event: 'EXPERIENCE_STORE_GATE_SKIP', phase: 'hydrate', mode: experienceModeInfo.mode, reason: f1Reason });
  } else if (opts.experienceStore) {
    try {
      const storePath = path.resolve(opts.experienceStore);
      const explicitMode = experienceModeInfo.mode !== 'LEGACY';
      // Explicit modes: inspect first (read-only) and fail closed on a
      // BLOCKED/DEGRADED store. LEGACY skips the pre-inspect so its
      // behaviour and report stay byte-identical to WS675–677.
      const gateHealth = explicitMode ? inspectExperienceStore(storePath, { limit: opts.experienceLimit }) : null;
      const gate = evaluateExperienceGate(experienceModeInfo, gateHealth);
      if (!gate.write) {
        experienceStoreReport = { ok: false, reason: gate.reason, mode: experienceModeInfo.mode, gate, health: gateHealth };
        appendLog(p.log, { event: 'EXPERIENCE_STORE_GATE_SKIP', phase: 'hydrate', mode: experienceModeInfo.mode, reason: gate.reason });
      } else {
        const hydrated = hydrateExperienceStore(storePath, [
          { type: 'backlogProgress', progress: prog, taskType: opts.experienceTaskType || 'BACKLOG' },
        ], { limit: opts.experienceLimit, source: 'supervisor-backlog' });
        experienceStoreReport = { ok: hydrated.ok, reason: hydrated.reason || null, appended: hydrated.appended, duplicates: hydrated.duplicates, skipped: hydrated.skipped, health: inspectExperienceStore(storePath, { limit: opts.experienceLimit }), ...(explicitMode ? { mode: experienceModeInfo.mode, gate } : {}) };
        appendLog(p.log, { event: 'EXPERIENCE_STORE_HYDRATED', ...experienceStoreReport });
      }
    } catch (e) {
      const f2Explicit = experienceModeInfo && experienceModeInfo.mode !== 'LEGACY';
      experienceStoreReport = { ok: false, reason: 'EXPERIENCE_STORE_ERROR', error: String(e?.message || e).slice(0, 200), ...(f2Explicit ? { mode: experienceModeInfo.mode, gate: evaluateExperienceGate(experienceModeInfo, { status: 'BLOCKED', reason: 'STORE_ACCESS_ERROR' }) } : {}) };
      appendLog(p.log, { event: 'EXPERIENCE_STORE_HYDRATE_FAILED', ...experienceStoreReport });
    }
  }
  const versionProblem = progressVersionProblem(prog);
  if (versionProblem) {
    appendLog(p.log,{event:'BACKLOG_SNAPSHOT_VERSION_UNSUPPORTED',...versionProblem});
    releaseLock(p);
    return { ok:false, reason:'SNAPSHOT_VERSION_UNSUPPORTED', detail:versionProblem.detail, field:versionProblem.field, version:versionProblem.value };
  }
  const fp = backlogPlanFingerprint(planPath, plan);
  // WS559 continuity guard: whenever a snapshot exists it is the identity
  // record for this checkpoint, even if progress plan_fingerprint is missing
  // or happens to match. Reconcile/validate it before stamping a new
  // fingerprint or dispatching anything; never overwrite a mismatched
  // snapshot silently, and never inherit params/evidence across a change.
  const snap = readSnapshotPlan(p.stateDir);
  if (snap.reason === 'SNAPSHOT_MISSING') {
    if (prog.plan_fingerprint) {
      releaseLock(p);
      return { ok:false, reason:'PLAN_CHANGED_AFTER_EXECUTION_BEGAN', detail:'SNAPSHOT_MISSING', expected:prog.plan_fingerprint, actual:fp };
    }
  } else {
    if (!snap.ok) {
      const reason = snap.reason === 'SNAPSHOT_VERSION_UNSUPPORTED' ? 'SNAPSHOT_VERSION_UNSUPPORTED' : 'PLAN_CHANGED_AFTER_EXECUTION_BEGAN';
      releaseLock(p);
      return { ok:false, reason, detail:snap.reason, expected:prog.plan_fingerprint || null, actual:fp, snapshot_version:snap.version ?? null };
    }
    if (snap.plan_fingerprint && prog.plan_fingerprint && snap.plan_fingerprint !== prog.plan_fingerprint) {
      releaseLock(p);
      return { ok:false, reason:'PLAN_CHANGED_AFTER_EXECUTION_BEGAN', detail:'SNAPSHOT_PROGRESS_MISMATCH', expected:prog.plan_fingerprint, actual:fp, snapshot_fingerprint:snap.plan_fingerprint };
    }
    if (prog.plan_fingerprint && fp === prog.plan_fingerprint) {
      const exact = snap.items.length === plan.length && snap.items.every((it, i) => stableItem(it) === stableItem(plan[i]));
      if (!exact) {
        appendLog(p.log,{event:'BACKLOG_SNAPSHOT_PROGRESS_MISMATCH',snapshot_version:snap.version});
        releaseLock(p);
        return { ok:false, reason:'PLAN_CHANGED_AFTER_EXECUTION_BEGAN', detail:'SNAPSHOT_PROGRESS_MISMATCH', expected:prog.plan_fingerprint, actual:fp };
      }
    } else if (!prog.plan_fingerprint) {
      const rec = reconcilePlanExtension(snap.items, plan, prog, p);
      if (!rec.ok) { releaseLock(p); return { ok:false, reason:'PLAN_CHANGED_AFTER_EXECUTION_BEGAN', detail:rec.reason, expected:null, actual:fp }; }
      if (rec.appended > 0) appendLog(p.log,{event:'BACKLOG_PLAN_APPENDED',appended:rec.appended,snapshot_version:snap.version});
    }
  }
  if (prog.plan_fingerprint && prog.plan_fingerprint !== fp) {
    // Allow append-only extension on restart (including moved plan paths,
    // where fingerprint changes only because the resolved path changed).
    if (Number(prog.fingerprint_version) === FINGERPRINT_VERSION && snap.legacy && planHasHandlerParams(plan)) {
      // A v2 progress rewritten as a legacy array snapshot is the signature of
      // a downgrade run (or manual tampering). Fail closed explicitly so the
      // operator uses a fresh stateDir instead of silently losing params.
      appendLog(p.log,{event:'BACKLOG_SNAPSHOT_DOWNGRADE_SUSPECTED',snapshot_version:snap.version});
      releaseLock(p);
      return { ok:false, reason:'PLAN_CHANGED_AFTER_EXECUTION_BEGAN', detail:'SNAPSHOT_DOWNGRADE_SUSPECTED', expected:prog.plan_fingerprint, actual:fp };
    }
    const rec = reconcilePlanExtension(snap.items, plan, prog, p);
    if (!rec.ok) { releaseLock(p); return { ok:false, reason:'PLAN_CHANGED_AFTER_EXECUTION_BEGAN', detail:rec.reason, expected:prog.plan_fingerprint, actual:fp }; }
    appendLog(p.log,{event:'BACKLOG_PLAN_APPENDED',appended:rec.appended,snapshot_version:snap.version});
  }
  stampProgressVersions(prog, fp);
  try { writeSnapshotPlan(p.stateDir, plan, fp); }
  catch(e) {
    appendLog(p.log,{event:'BACKLOG_SNAPSHOT_WRITE_FAILED',error:String(e?.message||e)});
    releaseLock(p);
    return { ok:false, reason:'SNAPSHOT_WRITE_FAILED', error:String(e?.message||e) };
  }
  // Crash-orphan / in-flight handling: a persisted RUNNING or CLAIMED item
  // means a previous process may have died after claiming/starting a side
  // effect. Its outcome is UNKNOWN, so it must not be blindly re-executed.
  // Explicit opt-in requeue is allowed only for known-idempotent executors.
  // RUNNING uses the historic requeueRunningOnStart opt-in; CLAIMED requires
  // its own requeueClaimedOnStart opt-in so enabling one never enables both.
  const requeueRunning = opts.requeueRunningOnStart === true;
  const requeueClaimed = opts.requeueClaimedOnStart === true;
  const quarantinedOnStart = [];
  for (const [id, st] of Object.entries(prog.items || {})) {
    if (st && st.status === 'RUNNING') {
      if (requeueRunning) {
        st.status = 'PENDING'; st.last_error = 'REQUEUED_AFTER_CRASH';
        appendLog(p.log,{event:'BACKLOG_CRASH_ORPHAN_REQUEUED',id});
      } else {
        st.status = 'BLOCKED'; st.blocker_reason = 'CRASH_DURING_EXECUTION_UNKNOWN';
        st.last_error = 'CRASH_DURING_EXECUTION_UNKNOWN';
        quarantinedOnStart.push(id);
        appendLog(p.log,{event:'BACKLOG_CRASH_ORPHAN_QUARANTINED',id});
      }
      prog.items[id] = st;
    } else if (st && st.status === 'CLAIMED') {
      if (requeueClaimed) {
        st.status = 'PENDING'; st.last_error = 'REQUEUED_AFTER_CRASH';
        appendLog(p.log,{event:'BACKLOG_CLAIMED_ORPHAN_REQUEUED',id});
      } else {
        st.status = 'BLOCKED'; st.blocker_reason = 'CLAIMED_IN_FLIGHT_QUARANTINED';
        st.last_error = 'CLAIMED_IN_FLIGHT_QUARANTINED';
        quarantinedOnStart.push(id);
        appendLog(p.log,{event:'BACKLOG_CLAIMED_ORPHAN_QUARANTINED',id});
      }
      prog.items[id] = st;
    }
  }
  // initialize
  for (const it of plan) {
    if (!prog.items[it.id]) prog.items[it.id] = {status: it.blocked?'BLOCKED':'PENDING', attempts:0, evidence:[], last_error:null, blocker_reason:it.blocker_reason||null};
    if (it.blocked && prog.items[it.id].status !== 'COMPLETED') prog.items[it.id].status = 'BLOCKED';
  }
  saveBacklogProgress(progressPath, prog);
  writeJsonAtomic(p.pid, {pid:process.pid, started_at:nowIso(), mode:'backlog'});
  appendLog(p.log,{event:'BACKLOG_START',planPath,total:plan.length});
  writeStatus(p,'RUNNING',{started_at:nowIso(),mode:'backlog',cycles:0});
  let stopping=false;
  const onSigTerm=()=>{ stopping=true; appendLog(p.log,{event:'SIGNAL',signal:'SIGTERM'}); writeStatus(p,'STOPPING',{signal:'SIGTERM'}); };
  const onSigInt =()=>{ stopping=true; appendLog(p.log,{event:'SIGNAL',signal:'SIGINT'});  writeStatus(p,'STOPPING',{signal:'SIGINT'});  };
  process.on('SIGTERM',onSigTerm);
  process.on('SIGINT',onSigInt);
  let cycles=0;
  let authDenied=false;
  const maxCycles = Number(opts.maxCycles||0); // 0 means until exhausted/stopped
  const maxItemsPerCycle = Math.max(1, Number(opts.maxItemsPerCycle||1));
  const intervalMs = Math.max(0, Number(opts.intervalMs||1000));
  const waitForTrigger = opts.waitForTrigger === true; // keep process alive on exhaustion for new tasks
  const rawExecutor = typeof opts.executor === 'function' ? opts.executor : async (it)=>({ok:false,blocked:true,reason:'NO_EXECUTOR'});
  // WS691: opt-in unified boundary around the injected executor. With
  // requireDispatchPolicy and no policy, every item fails closed
  // (UNKNOWN_BILLING) instead of running an ungated executor.
  // WS693: production composition (opts.production === true, set by
  // cai-runner when it creates the executor itself) requires a dispatch
  // policy by default; library/test callers opt out only via the legacy
  // default (no production flag, no require flag).
  // WS696: an injected executor is a production model path by default —
  // it requires a dispatch policy unless the caller explicitly opts into
  // legacy in-process mode (allowLegacyExecutor, tests/dev only).
  const requirePolicy = opts.requireDispatchPolicy === true || opts.production === true
    || (typeof opts.executor === 'function' && opts.allowLegacyExecutor !== true);
  const executor = (opts.dispatchPolicy || requirePolicy) && typeof opts.executor === 'function'
    ? wrapExecutorWithDispatchPolicy(rawExecutor, opts.dispatchPolicy || { model: '__unverified__', hosting: null })
    : rawExecutor;
  // WS695 trust marking: every run is labelled so reports never present
  // legacy in-process composition as policy-enforced production.
  const dispatchTrust = opts.dispatchPolicy ? 'policy-provided'
    : requirePolicy ? 'policy-required-denied'
    : (typeof opts.executor === 'function' ? 'legacy-in-process' : 'no-executor');
  if (dispatchTrust === 'legacy-in-process') {
    try { appendLog(p.log, { event: 'DISPATCH_TRUST_LEGACY', note: 'executor injected without dispatchPolicy (library/test composition)' }); } catch {}
  }
  try {
    while (!stopping) {
      if (fs.existsSync(p.stop)) { stopping=true; try{fs.unlinkSync(p.stop);}catch{} break; }
      // Reload plan to detect safe append-only extensions (trigger resume)
      try {
        const nextPlan = validateBacklogPlan(loadBacklogPlan(planPath));
        const nextFp = backlogPlanFingerprint(planPath, nextPlan);
        if (nextFp !== prog.plan_fingerprint) {
          const rec = reconcilePlanExtension(plan, nextPlan, prog, p);
          if (rec.ok) {
            plan = nextPlan;
            stampProgressVersions(prog, nextFp);
            try { writeSnapshotPlan(p.stateDir, plan, nextFp); }
            catch(e) {
              appendLog(p.log,{event:'BACKLOG_SNAPSHOT_WRITE_FAILED',error:String(e?.message||e)});
              writeStatus(p,'FAILED',{reason:'SNAPSHOT_WRITE_FAILED',error:String(e?.message||e)});
              return { ok:false, reason:'SNAPSHOT_WRITE_FAILED', error:String(e?.message||e) };
            }
            saveBacklogProgress(progressPath, prog);
            appendLog(p.log,{event:'BACKLOG_PLAN_APPENDED',appended:rec.appended, total:plan.length});
          } else {
            appendLog(p.log,{event:'BACKLOG_PLAN_CHANGE_REJECTED',reason:rec.reason});
            writeStatus(p,'FAILED',{reason:'PLAN_CHANGED_UNSAFE',detail:rec.reason});
            return { ok:false, reason:'PLAN_CHANGED_UNSAFE', detail:rec.reason };
          }
        }
      } catch(e) {
        appendLog(p.log,{event:'BACKLOG_PLAN_RELOAD_ERROR',error:String(e?.message||e)});
      }

      cycles++;
      writeHeartbeat(p,{cycles,status:'RUNNING',mode:'backlog'});
      let executedThisCycle=0;
      while (executedThisCycle < maxItemsPerCycle && !stopping) {
        if (fs.existsSync(p.stop)) { stopping=true; try{fs.unlinkSync(p.stop);}catch{} break; }
        const item = selectNextBacklogItem(plan, prog);
        if (!item) break;
        const st = itemState(prog,item.id);
        st.status='RUNNING'; st.started_at=nowIso(); st.attempts=(st.attempts||0)+1; prog.items[item.id]=st; saveBacklogProgress(progressPath,prog);
        // WS553: authorization receives a deterministic handler-parameter
        // context, and the supervisor log records the same keys for audit.
        const handlerAudit = handlerParamAuditContext(item);
        appendLog(p.log,{event:'BACKLOG_ITEM_START',id:item.id,attempt:st.attempts,handler:handlerAudit.handler,handler_param_keys:handlerAudit.param_keys});
        // F: single authorization gate immediately before the side effect.
        const authRequestId = 'blg-' + crypto.randomUUID();
        let authResult;
        try {
          authResult = await (opts.authorizeDispatch || defaultAuthorizeDispatch)({
            kind: 'plan_item', actionId: 'dispatch.plan_item', resource: item.id,
            params: {
              item_id: item.id,
              handler: handlerAudit.handler,
              handler_param_keys: handlerAudit.param_keys,
              handler_params: handlerAudit.handler_params,
              ...(handlerAudit.test_file ? { test_file: handlerAudit.test_file } : {}),
              ...(Number.isInteger(handlerAudit.files_count) ? { files_count: handlerAudit.files_count } : {}),
              ...(Number.isInteger(handlerAudit.expected_hashes_count) ? { expected_hashes_count: handlerAudit.expected_hashes_count, expected_hashes_fingerprint: handlerAudit.expected_hashes_fingerprint } : {}),
              ...(typeof item.kind === 'string' && item.kind ? { kind: item.kind } : {}),
              ...(typeof item.capability === 'string' && item.capability ? { capability: item.capability } : {}),
            },
            requestId: authRequestId, taskId: item.id, workerId: 'macbox-backlog', machine: 'MACBOX',
            sessionId: null, workspaceId: null, requesterId: 'cai-supervisor', policyVersion: null,
          });
        } catch (e) {
          authResult = { decision: 'DENY', reason: 'AUTHORIZATION_ERROR', error: String(e?.message || e) };
        }
        if (!isAuthorized(authResult)) {
          const reason = authResult?.reason || 'AUTHORIZATION_DENIED';
          const blocked = itemState(prog,item.id);
          blocked.status='BLOCKED'; blocked.blocker_reason='AUTHORIZATION_DENIED'; blocked.last_error=reason;
          blocked.finished_at=nowIso();
          prog.items[item.id]=blocked; saveBacklogProgress(progressPath,prog);
          appendLog(p.log,{event:'BACKLOG_ITEM_DENIED_AUTH',id:item.id,reason,handler:handlerAudit.handler,handler_param_keys:handlerAudit.param_keys});
          authDenied=true;
          executedThisCycle++;
          break;
        }
        let result;
        try {
          result = await executor(item, { root, stateDir:p.stateDir, progress:prog, plan });
        } catch (e) {
          result = { ok:false, reason:String(e?.message||e), error:true };
        }
        const cur = itemState(prog,item.id);
        cur.finished_at = nowIso();
        cur.last_result = { ok:!!result?.ok, blocked:!!result?.blocked, unknown:!!result?.unknown, reason:result?.reason||null };
        if (result?.evidence) cur.evidence = [...(cur.evidence||[]), ...[].concat(result.evidence)].slice(-20);
        if (result?.unknown) {
          cur.status='BLOCKED'; cur.blocker_reason='UNKNOWN_FAIL_CLOSED'; cur.last_error=result.reason||'UNKNOWN';
          appendLog(p.log,{event:'BACKLOG_ITEM_UNKNOWN',id:item.id,reason:result.reason});
        } else if (result?.blocked) {
          cur.status='BLOCKED'; cur.blocker_reason=result.reason||'BLOCKED'; cur.last_error=result.reason||null;
          appendLog(p.log,{event:'BACKLOG_ITEM_BLOCKED',id:item.id,reason:result.reason});
        } else if (result?.ok) {
          const evidence = Array.isArray(result?.evidence)?result.evidence:[];
          const outputs = Array.isArray(result?.outputs)?result.outputs:[];
          const shapeReasons = validateCompletionResult({
            version: result?.version || result?.result_schema_version,
            evidence, outputs, taskId: item.id,
            evidenceRoot: root, readFile: (abs)=>fs.readFileSync(abs),
          }).reasons;
          if (shapeReasons.length) {
            cur.status='UNKNOWN'; cur.blocker_reason='INVALID_RESULT_SHAPE'; cur.last_error=shapeReasons.join(',');
            appendLog(p.log,{event:'BACKLOG_ITEM_INVALID_RESULT',id:item.id,reasons:shapeReasons});
          } else {
            cur.status='COMPLETED'; cur.last_error=null;
            appendLog(p.log,{event:'BACKLOG_ITEM_COMPLETED',id:item.id});
          }
        } else {
          cur.last_error = result?.reason || 'FAILED';
          if (cur.attempts >= (item.max_retries ?? 2)) { cur.status='FAILED_MAX_RETRIES'; appendLog(p.log,{event:'BACKLOG_ITEM_FAILED_MAX',id:item.id,reason:cur.last_error}); }
          else { cur.status='FAILED'; appendLog(p.log,{event:'BACKLOG_ITEM_FAILED',id:item.id,reason:cur.last_error,attempt:cur.attempts}); }
        }
        // WS49: durably protect completion evidence before progress is saved.
        // If this fails, fail closed to UNKNOWN rather than completing with
        // evidence that later retention cannot distinguish from disposable logs.
        if (cur.status === 'COMPLETED') {
          try {
            appendCompletionManifest({ root, stateDir: p.stateDir, itemId: item.id, evidence: Array.isArray(result?.evidence) ? result.evidence : [], status: 'COMPLETED' });
          } catch (e) {
            cur.status = 'UNKNOWN';
            cur.blocker_reason = 'EVIDENCE_MANIFEST_WRITE_FAILED';
            cur.last_error = e?.code || 'EVIDENCE_MANIFEST_WRITE_FAILED';
            appendLog(p.log,{event:'BACKLOG_ITEM_EVIDENCE_MANIFEST_FAILED',id:item.id,reason:cur.last_error});
          }
        }
        prog.items[item.id]=cur; saveBacklogProgress(progressPath,prog);
        executedThisCycle++;
      }
      let summary = backlogSummary(plan, prog);
      let noRunnable = executedThisCycle === 0 && summary.remaining > 0;
      let exhausted = summary.remaining === 0;
      let waiting = (exhausted && waitForTrigger) || noRunnable;

      // Optional self-planning hook (observe/replan) before stop/wait decision.
      if (typeof opts.planner === 'function') {
        try {
          const planResult = await opts.planner({ root, stateDir:p.stateDir, planPath, progressPath, plan, progress:prog, summary, cycles, waiting });
          if (planResult && planResult.plan) {
            const rawPlan = planResult.plan;
            const validated = validateBacklogPlan(rawPlan.items ? rawPlan.items : rawPlan);
            // WS47: planner-supplied items must keep handler params too, otherwise a
            // replan would silently strip them and break the next execution.
            const nextPlan = validated.map(it => Object.assign({
              id: it.id,
              title: String(it.title || it.id),
              deps: Array.isArray(it.deps) ? it.deps.map(String) : [],
              priority: it.priority || 'P2',
              risk: it.risk || 'LOW',
              kind: it.kind || 'general',
              handler: it.handler || null,
              acceptance: it.acceptance || it.acceptance_criteria || '',
              blocked: !!it.blocked,
              blocker_reason: it.blocker_reason || null,
              max_retries: Number.isFinite(Number(it.max_retries)) ? Math.max(0, Number(it.max_retries)) : 2,
            }, normalizeHandlerParams({ ...it, id: it.id })));
            const rec = reconcilePlanExtension(plan, nextPlan, prog, p);
            if (rec.ok) {
              plan = nextPlan;
              const replannedFp = backlogPlanFingerprint(planPath, plan);
              stampProgressVersions(prog, replannedFp);
              try { writeJsonAtomic(planPath, {version:1, generated_at:nowIso(), revision:rawPlan.revision||null, items:plan}); } catch {}
              try { writeSnapshotPlan(p.stateDir, plan, replannedFp); }
              catch(e) {
                appendLog(p.log,{event:'BACKLOG_SNAPSHOT_WRITE_FAILED',error:String(e?.message||e)});
                writeStatus(p,'FAILED',{reason:'SNAPSHOT_WRITE_FAILED',error:String(e?.message||e)});
                return { ok:false, reason:'SNAPSHOT_WRITE_FAILED', error:String(e?.message||e) };
              }
              saveBacklogProgress(progressPath, prog);
              appendLog(p.log,{event:'BACKLOG_PLAN_REPLANNED',appended:rec.appended,total:plan.length,revision:rawPlan.revision||null});
              summary = backlogSummary(plan, prog);
              noRunnable = executedThisCycle === 0 && summary.remaining > 0;
              exhausted = summary.remaining === 0;
              waiting = (exhausted && waitForTrigger) || noRunnable;
            } else {
              appendLog(p.log,{event:'BACKLOG_PLAN_REPLAN_REJECTED',reason:rec.reason});
            }
          }
        } catch(e) { appendLog(p.log,{event:'BACKLOG_PLANNER_ERROR',error:String(e?.message||e)}); }
      }

      if (exhausted && !waitForTrigger) {
        writeStatus(p,'RUNNING',{cycles,mode:'backlog',summary,last_progress:progressPath});
        appendLog(p.log,{event:'BACKLOG_EXHAUSTED',summary});
        break;
      }
      if (exhausted && waitForTrigger) {
        writeStatus(p,'WAITING_FOR_TRIGGER',{cycles,mode:'backlog',summary,last_progress:progressPath,reason:'EXHAUSTED_WAITING_FOR_NEW_TASKS'});
        appendLog(p.log,{event:'BACKLOG_WAITING_FOR_TRIGGER',cycles,summary,reason:'EXHAUSTED'});
      } else if (noRunnable) {
        writeStatus(p,'WAITING_FOR_TRIGGER',{cycles,mode:'backlog',summary,last_progress:progressPath,reason:'NO_SAFE_RUNNABLE_TASKS'});
        appendLog(p.log,{event:'BACKLOG_WAITING_FOR_TRIGGER',cycles,summary});
      } else {
        writeStatus(p,'RUNNING',{cycles,mode:'backlog',summary,last_progress:progressPath});
      }
      if (maxCycles && cycles >= maxCycles) { appendLog(p.log,{event:'BACKLOG_MAX_CYCLES',cycles}); break; }
      // F: a denial is terminal for this run. Waiting out the backoff would burn
      // cycles while every remaining item is unauthorized, so stop fail-closed.
      if (authDenied) { appendLog(p.log,{event:'BACKLOG_STOP_AUTHORIZATION_DENIED',cycles}); break; }
      const waitMs = waiting ? Math.min(Math.max(Number(opts.waitingBackoffMs ?? (Math.max(intervalMs, 1000) * 5)), 0), 30000) : intervalMs;
      const end = Date.now()+waitMs;
      while (Date.now()<end) {
        if (stopping || fs.existsSync(p.stop)) { stopping=true; try{fs.unlinkSync(p.stop);}catch{} break; }
        await sleep(Math.min(250,end-Date.now()));
      }
    }
  } finally {
    process.off('SIGTERM',onSigTerm);
    process.off('SIGINT',onSigInt);
    const summary = backlogSummary(plan, prog);
    writeStatus(p,'STOPPED',{cycles,mode:'backlog',summary,stopped_at:nowIso()});
    appendLog(p.log,{event:'BACKLOG_STOPPED',cycles,summary});
    releaseLock(p);
    try { fs.unlinkSync(p.pid); } catch {}
  }
  // WS676 persistent experience (opt-in): append THIS RUN's outcomes. The
  // final progress snapshot is the same operational history the hydration
  // reads, so appending it here records every terminal item; dedup by
  // evidence/timestamp makes the mid-run hydration and this append
  // idempotent (a second run appends only genuinely new outcomes).
  // WS678: gated by the same mode as hydration — OFF never touches the store,
  // a BLOCKED/DEGRADED gate skips the append (record-only still writes).
  if (opts.experienceStore && experienceModeInfo?.mode !== 'OFF') {
    try {
      const storePath = path.resolve(opts.experienceStore);
      const explicitMode = experienceModeInfo.mode !== 'LEGACY';
      const gateHealth = explicitMode ? inspectExperienceStore(storePath, { limit: opts.experienceLimit }) : null;
      const gate = evaluateExperienceGate(experienceModeInfo, gateHealth);
      if (explicitMode) experienceStoreReport = { ...(experienceStoreReport || { ok: true }), mode: experienceModeInfo.mode, gate };
      if (!gate.write) {
        experienceStoreReport = { ...experienceStoreReport, ok: false, reason: gate.reason, health: gateHealth };
        appendLog(p.log, { event: 'EXPERIENCE_STORE_GATE_SKIP', phase: 'append', mode: experienceModeInfo.mode, reason: gate.reason });
      } else {
        const finalProg = loadBacklogProgress(progressPath);
        const appended = appendExperiences(
          storePath,
          experiencesFromBacklogProgress(finalProg, { taskType: opts.experienceTaskType || 'BACKLOG' }),
          { limit: opts.experienceLimit, source: 'supervisor-backlog' },
        );
        const health = inspectExperienceStore(storePath, { limit: opts.experienceLimit });
        if (appended.ok && appended.appended > 0) {
          appendLog(p.log, { event: 'EXPERIENCE_STORE_APPENDED', appended: appended.appended, duplicates: appended.duplicates });
          experienceStoreReport = { ...experienceStoreReport, appended: (experienceStoreReport?.appended || 0) + appended.appended, duplicates: (experienceStoreReport?.duplicates || 0) + appended.duplicates, health };
        } else if (!appended.ok) {
          appendLog(p.log, { event: 'EXPERIENCE_STORE_APPEND_FAILED', reason: appended.reason || null, error: appended.error || null });
          experienceStoreReport = { ...experienceStoreReport, ok: false, reason: appended.reason || 'EXPERIENCE_STORE_APPEND_FAILED', health };
        } else {
          experienceStoreReport = { ...experienceStoreReport, health };
        }
      }
    } catch (e) {
      appendLog(p.log, { event: 'EXPERIENCE_STORE_APPEND_FAILED', error: String(e?.message || e).slice(0, 200) });
    }
  }
  const summary = backlogSummary(loadBacklogPlan(planPath), loadBacklogProgress(progressPath));
  // WS676 persistent experience (opt-in): this run's outcomes were appended
  // to the shared store above (hydration) so the next CAI session inherits
  // them. Report-only: never changes the backlog summary or the return shape.
  return { ok:true, cycles, summary, crash_orphans: quarantinedOnStart, progressPath: path.join(p.stateDir,'backlog-progress.json'), dispatchTrust, ...(experienceStoreReport ? { experienceStore: experienceStoreReport } : {}) };
}

export function getBacklogStatus({root=process.cwd(), stateDir=null, planPath=null}){
  const p = paths(root,stateDir);
  const loaded = loadBacklogProgressStrict(path.join(p.stateDir,'backlog-progress.json'));
  const prog = loaded.ok ? loaded.prog : {version:1,updated_at:null,items:{}};
  const plan = planPath ? loadBacklogPlan(path.resolve(planPath)) : [];
  return { ok:true, progress:prog, progress_corrupt: !loaded.ok, corrupt_reason: loaded.ok?null:loaded.reason, invalid_statuses: loaded.invalid_statuses||[], summary: plan.length?backlogSummary(plan,prog):null, status:readJson(p.status,null) };
}

async function main(){
  const args=process.argv.slice(2);
  const cmd=args[0];
  if (cmd==='start') return cmdStart(args.slice(1));
  if (cmd==='stop') return cmdStop(args.slice(1));
  if (cmd==='status') return cmdStatus(args.slice(1));
  if (cmd==='health') return cmdHealth(args.slice(1));
  if (cmd==='once') {
    const root=process.cwd(); const p=paths(root,getArg(args,"--state-dir",null));
    const ledgerPath=getArg(args,'--ledger','m0.5/project-control/TASK-LEDGER.json');
    const reportPath=getArg(args,'--report', path.join(p.stateDir,'once-report.json'));
    const mode=getArg(args,"--mode","observe");
    const controlledEnabled = args.includes('--enable-controlled-dispatch');
    const taskId=getArg(args,'--task-id',null);
    if (mode==='controlled') {
      if (!controlledEnabled) { console.log(JSON.stringify({ok:false,reason:'CONTROLLED_MODE_REQUIRES_EXPLICIT_FLAG'})); process.exit(2); }
      if (!taskId) { console.log(JSON.stringify({ok:false,reason:'CONTROLLED_MODE_REQUIRES_TASK_ID'})); process.exit(2); }
      const auditPath=path.join(p.stateDir,'controlled-audit.jsonl');
      const ownershipEvidencePath=getArg(args,'--ownership-evidence',null);
      let ownershipEvidence=null;
      if (ownershipEvidencePath) try { ownershipEvidence=JSON.parse(fs.readFileSync(ownershipEvidencePath,'utf8')); } catch {}
      const r = await dispatchControlledTask({
        ledgerPath: path.resolve(ledgerPath),
        taskId,
        workerId: getArg(args,'--worker','macbox-worker'),
        machine: getArg(args,'--machine','MACBOX'),
        ctx: {},
        executor: async (task)=>({ok:false,unknown:true,reason:'NO_EXECUTOR_CONFIGURED',outputs:[],note:'fail-closed-default'}),
        auditPath,
        ownershipEvidence,
        requireGateway: args.includes('--require-gateway'),
        dryRun: args.includes('--dry-run'),
      });
      writeJsonAtomic(reportPath, {mode:'controlled', ...r});
      console.log(JSON.stringify({ok:r.ok,mode:'controlled',reportPath,...r}));
      return;
    }
    const r=await runOnce({root,ledgerPath,reportPath,maxTasks:Number(getArg(args,"--max-tasks","1")),mode,stateDir:getArg(args,"--state-dir",null)});
    console.log(JSON.stringify({ok:true,reportPath,integrity:r.integrity,discovery:r.discovery?.count,execution:r.execution?.mode}));
    return;
  }
  if (cmd==='recover' && args.includes('--dry-run')) return cmdRecoverDryRun(args.slice(1));
  if (cmd==='backlog-run') {
    const root=process.cwd();
    const planPath=getArg(args,'--plan',null);
    if (!planPath) { console.error('missing --plan'); process.exit(2); }
    const sd=getArg(args,'--state-dir',null);
    const execMod=getArg(args,'--executor-module',null);
    let executor=undefined;
    if (execMod) {
      let mod;
      try { mod=await import(pathToFileURL(path.resolve(execMod)).href); } catch(e) { console.log(JSON.stringify({ok:false,reason:'INVALID_EXECUTOR_MODULE',error:String(e?.message||e)})); process.exit(2); }
      executor = mod.executeItem || mod.default;
      if (typeof executor !== 'function') { console.log(JSON.stringify({ok:false,reason:'INVALID_EXECUTOR_MODULE_EXPORT'})); process.exit(2); }
    }
    // WS680 Phase A RECORD wiring: explicit mode requires an explicit
    // store (F1 fail-closed). Absent mode/store the loop is untouched.
    const expModeRaw = getArg(args,'--experience-mode',null);
    const expMode = expModeRaw ? String(expModeRaw).toUpperCase() : null;
    if (expMode !== null && !['OFF','RECORD','ADAPTIVE'].includes(expMode)) { console.log(JSON.stringify({ok:false,reason:'INVALID_EXPERIENCE_MODE'})); process.exit(2); }
    const expStoreArg = getArg(args,'--experience-store',null);
    const expDirArg = getArg(args,'--experience-store-dir',null);
    const experienceStore = expStoreArg ? path.resolve(expStoreArg) : (expDirArg ? path.resolve(expDirArg,'experience-log.jsonl') : null);
    if (expMode && expMode !== 'OFF' && !experienceStore) { console.log(JSON.stringify({ok:false,reason:'STORE_PATH_REQUIRED',mode:expMode})); process.exit(2); }
    const expLimitRaw = getArg(args,'--experience-limit',null);
    // WS691: an injected executor module is a production model path —
    // it requires an explicit dispatch policy file (fail-closed).
    const dispatchPolicyFile = getArg(args,'--dispatch-policy-file',null);
    let dispatchPolicy = null;
    if (dispatchPolicyFile) {
      try { dispatchPolicy = JSON.parse(fs.readFileSync(path.resolve(dispatchPolicyFile),'utf8')); }
      catch(e) { console.log(JSON.stringify({ok:false,reason:'DISPATCH_POLICY_UNREADABLE',error:String(e?.message||e)})); process.exit(2); }
      if (!dispatchPolicy || typeof dispatchPolicy !== 'object') { console.log(JSON.stringify({ok:false,reason:'DISPATCH_POLICY_INVALID'})); process.exit(2); }
    }
    if (executor && !dispatchPolicy) { console.log(JSON.stringify({ok:false,reason:'DISPATCH_POLICY_REQUIRED'})); process.exit(2); }
    const r=await runBacklogLoop({
      root, stateDir: sd, planPath,
      ...(dispatchPolicy ? { dispatchPolicy } : {}),
      maxCycles:getArg(args,'--max-cycles','')?Number(getArg(args,'--max-cycles')):0,
      maxItemsPerCycle:Number(getArg(args,'--max-items-per-cycle','1')),
      intervalMs:Number(getArg(args,'--interval-ms','1000')),
      executor,
      ...(expMode ? { experienceMode: expMode } : {}),
      ...(experienceStore ? { experienceStore } : {}),
      ...(expLimitRaw ? { experienceLimit: Number(expLimitRaw) } : {}),
    });
    console.log(JSON.stringify(r));
    return;
  }
  if (cmd==='backlog-status') {
    const root=process.cwd();
    const r=getBacklogStatus({root,stateDir:getArg(args,'--state-dir',null),planPath:getArg(args,'--plan',null)});
    console.log(JSON.stringify(r));
    return;
  }
  if (cmd==='evidence-retention') {
    const root=getArg(args,'--root',process.cwd());
    const p=paths(root,getArg(args,'--state-dir',null));
    const olderThanMsRaw=getArg(args,'--older-than-ms',null);
    const olderThanDaysRaw=getArg(args,'--older-than-days',null);
    const olderThanMs = olderThanMsRaw !== null && olderThanMsRaw !== undefined
      ? Number(olderThanMsRaw)
      : (olderThanDaysRaw !== null && olderThanDaysRaw !== undefined ? Math.round(Number(olderThanDaysRaw) * 86400000) : null);
    const maxRaw=getArg(args,'--max-unreferenced-bytes',null);
    const maxEvidenceRaw=getArg(args,'--max-evidence-bytes',null);
    const r=runEvidenceRetention({
      root,
      stateDir:p.stateDir,
      apply:args.includes('--apply'),
      olderThanMs,
      maxUnreferencedBytes:maxRaw === null || maxRaw === undefined ? null : Number(maxRaw),
      maxEvidenceBytes:maxEvidenceRaw === null || maxEvidenceRaw === undefined ? null : Number(maxEvidenceRaw),
      policyPath:getArg(args,'--policy-file',null),
      requireExplicitCriteria:args.includes('--require-explicit-criteria') ? true : null,
      writeManifest:args.includes('--write-manifest'),
    });
    console.log(JSON.stringify(r));
    if (!r.ok) process.exit(2);
    return;
  }
  if (cmd==='run-loop') {
    const root=process.cwd();
    const sd=getArg(args,"--state-dir",null);
    await runLoop({
      root, stateDir: sd,
      ledgerPath:getArg(args,'--ledger','m0.5/project-control/TASK-LEDGER.json'),
      intervalMs:Number(getArg(args,'--interval-ms','5000')),
      maxCycles:getArg(args,'--max-cycles','')?Number(getArg(args,'--max-cycles')):0,
      maxTasks:Number(getArg(args,'--max-tasks','1')),
      mode:getArg(args,'--mode','observe'),
      controlledEnabled: args.includes('--enable-controlled-dispatch'),
      dryRunDispatch: args.includes('--dry-run-dispatch'),
      machine: getArg(args,'--machine','MACBOX'),
      workerId: getArg(args,'--worker','macbox-worker'),
      ownershipEvidencePath: getArg(args,'--ownership-evidence',null),
    });
    return;
  }
  console.error('usage: cai-supervisor.mjs start|stop|status|health|once|recover --dry-run|run-loop|backlog-run|backlog-status|evidence-retention');
  process.exit(2);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) main().catch(e=>{ console.error(e); process.exit(1); });
