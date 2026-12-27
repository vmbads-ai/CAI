#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { TaskBoard } from './task-board.mjs';
import { signBoardMessage, verifyBoardMessage, applyVerifiedReport, applyVerifiedHeartbeat } from './board-transport.mjs';
import { FileReplayStore } from './replay-store.mjs';
import { validateCapabilityProfile } from './capability-profile.mjs';
import { validateTaskResult, validateLocalEvidenceArtifacts, validateCompletionResult, RESULT_SCHEMA_VERSION } from './result-schema.mjs';
import { defaultAuthorizeDispatch, isAuthorized } from './controlled-executor.mjs';

function nowIso() { return new Date().toISOString(); }
function nowMs() { return Date.now(); }

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function writeCheckpoint(ledgerPath, cp) {
  try {
    const p = ledgerPath + '.checkpoint.json';
    const tmp = p + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ ts: nowIso(), ...cp }, null, 2));
    fs.renameSync(tmp, p);
  } catch {}
}

async function withTimeout(promiseFactory, ms, label) {
  if (!ms || ms <= 0) return { ok: true, value: await promiseFactory(null), signal: null };
  const ac = new AbortController();
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => { try { ac.abort(new Error('EXEC_TIMEOUT')); } catch {} rej(Object.assign(new Error('EXEC_TIMEOUT'), { code:'EXEC_TIMEOUT', label })); }, ms); });
  try {
    const value = await Promise.race([Promise.resolve().then(() => promiseFactory(ac.signal)), timeout]);
    return { ok: true, value, signal: ac.signal };
  } catch (e) {
    if (e && e.code === 'EXEC_TIMEOUT') return { ok: false, timeout: true, error: e, signal: ac.signal };
    throw e;
  } finally { clearTimeout(timer); }
}

/**
 * TaskBoard coordinator cycle — Path 3 of the three dispatch paths
 * (CAI-WORK-700 WS-A).
 *
 * EXECUTOR CONTRACT (deliberately different from runBacklogLoop's):
 *   executor(task, lease, { signal, owner, machine, claim, requestId })
 *     -> awaited via withTimeout, expects { ok:true, value } or
 *        { ok:false, timeout } / { ok:false, error }.
 * The default executor is fail-closed (NO_EXECUTOR_CONFIGURED). Passing a
 * backlog-style executor here yields a shape the result schema rejects
 * (INVALID_RESULT_SHAPE), so misuse fails closed rather than silently.
 */
export async function runCoordinatorCycle({
  ledgerPath,
  machine='MACBOX',
  owner='macbox-coordinator',
  ctx={},
  executor=async (task)=>({ok:false, unknown:true, reason:'NO_EXECUTOR_CONFIGURED', outputs:[], evidence:[], note:'fail-closed-default'}),
  maxTasks=1,
  dryRun=false,
  execTimeoutMs=0,
  preDispatchHook=null,
  authorizeDispatch=defaultAuthorizeDispatch,
  evidenceRoot=process.cwd(),
}) {
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  const reconciled = board.reconcileExpiredLeases({ actor: owner });
  writeCheckpoint(ledgerPath, { phase:'reconciled', owner, machine, changes: reconciled.changes });
  const ready = board.listReady({ machine, ctx }).slice(0, maxTasks);
  const results = [];
  for (const task of ready) {
    if (dryRun) { results.push({task_id:task.task_id, action:'DRY_RUN'}); continue; }
    const claim = board.claim(task.task_id, { owner, machine, ctx, leaseMs: 15*60*1000 });
    if (!claim.ok) { results.push({task_id:task.task_id, action:'CLAIM_FAILED', reason:claim.reason, reasons:claim.reasons}); continue; }
    // D07 TOCTOU pre-dispatch recheck before execution.
    if (typeof preDispatchHook === 'function') await preDispatchHook({board, task, claim, owner, machine, ledgerPath});
    const pre = board.load().tasks.find(x=>x.task_id===task.task_id);
    const preBad = !pre || !['CLAIMED','RUNNING'].includes(String(pre.state||'').toUpperCase()) || pre.owner!==owner || pre.lease_id!==claim.lease.leaseId || pre.fencing_token!==claim.lease.fencingToken || (pre.lease_expires_at && Date.parse(pre.lease_expires_at)<=Date.now());
    if (preBad) {
      const canRelease = pre && pre.owner===owner && pre.lease_id===claim.lease.leaseId && pre.fencing_token===claim.lease.fencingToken;
      if (canRelease) { try { const rel = board.release(task.task_id,{owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'TOCTOU_PRECHECK_FAILED',nextState:'READY'}); if (!rel.ok) { try { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'RELEASE_FAILED',detail:rel.reason||null}}); } catch {} } } catch {} }
      results.push({task_id:task.task_id, action:'DENY', reason:'TOCTOU_PRECHECK_FAILED', fencingDrift: !canRelease});
      continue;
    }
    // F: single authorization gate immediately before the side effect.
    const authRequestId = 'cdr-' + crypto.randomUUID();
    let authResult;
    try {
      authResult = await authorizeDispatch({
        kind: 'task', actionId: 'dispatch.task', resource: task.task_id,
        params: { task_id: task.task_id, worker_id: owner, machine },
        requestId: authRequestId, taskId: task.task_id, workerId: owner, machine,
        sessionId: ctx?.sessionId ?? null, workspaceId: ctx?.workspaceId ?? null,
        requesterId: ctx?.requesterId ?? owner, policyVersion: ctx?.policyVersion ?? null,
      });
    } catch (e) {
      authResult = { decision: 'DENY', reason: 'AUTHORIZATION_ERROR', error: String(e?.message || e) };
    }
    if (!isAuthorized(authResult)) {
      const reason = authResult?.reason || 'AUTHORIZATION_DENIED';
      board.recordEvent(task.task_id,{event:'DISPATCH_DENIED_AUTH',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId:authRequestId,reason}});
      try { const rel = board.release(task.task_id,{owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'AUTHORIZATION_DENIED',nextState:'READY'}); if (!rel.ok) { try { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId:authRequestId,reason:'RELEASE_FAILED',detail:rel.reason||null}}); } catch {} } } catch {}
      results.push({task_id:task.task_id, action:'DENY', reason, decision:'DENY'});
      continue;
    }
    writeCheckpoint(ledgerPath, { phase:'claimed', task_id:task.task_id, lease:claim.lease, owner, machine });
    board.recordEvent(task.task_id,{event:'STARTED',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken});
    const monoStart = performance.now();
    try {
      const ex = await withTimeout((signal)=>executor(task, claim.lease, { signal, owner, machine, claim: claim.lease, requestId: authRequestId }), execTimeoutMs, task.task_id);
      const monoMs = Math.round(performance.now() - monoStart);
      if (!ex.ok) {
        if (ex.timeout) {
          board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'EXEC_TIMEOUT',monoMs}});
          results.push({task_id:task.task_id, action:'UNKNOWN', reason:'EXEC_TIMEOUT', monoMs, signalAborted: !!ex.signal?.aborted});
        } else {
          throw ex.error || new Error('EXEC_FAILED');
        }
      } else {
        const r = ex.value;
        if (r && r.ok === false) {
          if (r.unknown) {
            board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:r.reason||'UNKNOWN',monoMs}});
            results.push({task_id:task.task_id, action:'UNKNOWN', reason:r.reason, monoMs});
          } else {
            const allowed = new Set(['CREATED','READY','CLAIMED','RUNNING','VERIFYING','DONE_VERIFIED','BLOCKED','BLOCKED_USER_ACTION','BLOCKED_EXTERNAL','BLOCKED_AUTHORIZATION','BLOCKED_MODEL','FAILED','CANCELLED','REJECTED','UNKNOWN','RELEASED','PARTIAL','VERIFIED']);
            const requested = (typeof r.nextState === 'string' && allowed.has(r.nextState)) ? r.nextState : 'READY';
            const nextState = r.blocked === true ? 'BLOCKED' : requested;
            const rel = board.release(task.task_id,{owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:r.reason||'EXEC_FAIL',nextState});
            if (!rel.ok) {
              try { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId:authRequestId,reason:'RELEASE_FAILED',detail:rel.reason||null}}); } catch {}
              results.push({task_id:task.task_id, action:'UNKNOWN', reason:'RELEASE_FAILED', monoMs});
            } else {
              results.push({task_id:task.task_id, action: nextState === 'BLOCKED' ? 'BLOCKED' : 'RELEASED', reason:r.reason, monoMs, nextState});
            }
          }
        } else {
          const ev = r?.evidence ?? [];
          const outs = r?.outputs ?? [];
          const shapeReasons = validateCompletionResult({
            version: r?.version || r?.result_schema_version,
            evidence: ev, outputs: outs, taskId: task.task_id,
            evidenceRoot, readFile: (abs)=>fs.readFileSync(abs),
          }).reasons;
          if (shapeReasons.length) {
            board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'INVALID_RESULT_SHAPE',reasons:shapeReasons}});
            results.push({task_id:task.task_id, action:'UNKNOWN', reason:'INVALID_RESULT_SHAPE', reasons:shapeReasons, monoMs});
          } else {
            board.complete(task.task_id,{owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,evidence:ev,outputs:outs,note:r?.note||''});
            results.push({task_id:task.task_id, action:'DONE', monoMs});
          }
        }
      }
    } catch (e) {
      const monoMs = Math.round(performance.now() - monoStart);
      // WS657: a user cancellation is terminal, not a model failure:
      // release back to READY (checkpoint preserved), never UNKNOWN,
      // and never a candidate for policy redispatch upstream.
      if (e && e.code === 'USER_CANCEL') {
        const rel = board.release(task.task_id,{owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'USER_CANCELLED',nextState:'READY'});
        if (!rel.ok) { try { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'RELEASE_FAILED',detail:rel.reason||null,monoMs}}); } catch {} }
        results.push({task_id:task.task_id, action:'RELEASED', reason:'USER_CANCELLED', monoMs});
      } else {
        board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{error:String(e.message||e),monoMs}});
        results.push({task_id:task.task_id, action:'UNKNOWN', error:String(e.message||e), monoMs});
      }
    }
    writeCheckpoint(ledgerPath, { phase:'post-task', task_id:task.task_id, result:results[results.length-1], owner, machine });
  }
  writeCheckpoint(ledgerPath, { phase:'idle', owner, machine, count: results.length });
  return { ok:true, machine, owner, at: nowIso(), count: results.length, results, reconciled: reconciled.changes };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const get = (k, d=null) => { const i=args.indexOf('--'+k); return i>=0 ? args[i+1] : d; };
  const ledgerPath = get('ledger', 'project-control/TASK-LEDGER.json');
  if (args.includes('--pull')) {
    const localSecretPath = get('secret');
    const tvboxSecretPath = get('tvbox-secret');
    if (!localSecretPath || !tvboxSecretPath) { console.error('p0: --secret and --tvbox-secret required'); process.exit(2); }
    const r = runTvboxPullLoop({
      ledgerPath,
      tvboxHost: get('tvbox-host','tvbox-admin'),
      tvboxStaging: get('tvbox-staging','/tmp/p0-board-staging'),
      localSecretPath,
      tvboxSecretPath,
      workerLocalPath: get('worker-local','project-control/tvbox-worker.mjs'),
      maxIterations: parseInt(get('max-iterations','5'),10),
      maxTasksPerIter: parseInt(get('max-tasks-per-iter','5'),10),
      leaseMs: parseInt(get('lease-ms','900000'),10),
      diskReserveMB: parseInt(get('disk-reserve-mb','256'),10),
      minRamMB: parseInt(get('min-ram-mb','200'),10),
      livePreflight: get('live-preflight','1') !== '0',
      replayStorePath: get('replay-store'),
    });
    process.stdout.write(JSON.stringify(r, null, 2) + '\n');
    process.exit(r.ok ? 0 : 1);
  }
  if (args.includes('--publish-candidates')) {
    const secretPath = get('secret');
    const outPath = get('out', '/tmp/p0-candidates.json');
    if (!secretPath) { console.error('p0: --secret required'); process.exit(2); }
    const r = publishCandidateList({ ledgerPath, machine: get('machine','TVBOX'), outPath, secretPath, limit: parseInt(get('limit','20'),10) });
    process.stdout.write(JSON.stringify(r, null, 2) + '\n');
    process.exit(r.ok ? 0 : 1);
  }
  if (args.includes('--process-claim')) {
    const secretPath = get('secret');
    const requestPath = get('request');
    if (!secretPath || !requestPath) { console.error('p0: --secret and --request required'); process.exit(2); }
    const r = processClaimRequest({ ledgerPath, requestPath, secretPath, replayStorePath: get('replay-store') });
    process.stdout.write(JSON.stringify(r, null, 2) + '\n');
    process.exit(r.ok ? 0 : 1);
  }
  runCoordinatorCycle({ ledgerPath, machine: get('machine','MACBOX'), dryRun: args.includes('--dry-run') }).then(r => {
    process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  }).catch(e => { console.error(e); process.exit(1); });
}

export function dispatchTvboxTasks({
  ledgerPath,
  owner='macbox-coordinator',
  tvboxHost='tvbox-admin',
  tvboxStaging='/tmp/p0-board-staging',
  localSecretPath,        // MacBox-only path to read secret for signing/verifying; NEVER scp'd
  tvboxSecretPath,        // path already present on TVBox; worker reads it locally
  workerLocalPath='project-control/tvbox-worker.mjs',
  maxTasks=1,
  leaseMs=15*60*1000,
  diskReserveMB=256,
  minRamMB=200,
  tvboxCtx={ capabilities:['shell','node'], tools:['bash','node','python3'], resources:{available_ram_mb:686,free_disk_mb:872,cpu_cores:2,load_1m:0}, max_concurrent:1, running_count:0, disk_reserve_mb:256, allowed_task_classes:['LIGHT','VERY_LIGHT'], reject_unknown_class:true, prefer_task_class:'LIGHT_FIRST' },
  dryRun=false,
  preDispatchHook=null,
  replayStorePath=null,
  replayStore=null,
}) {
  if (!localSecretPath) throw new Error('LOCAL_SECRET_PATH_REQUIRED');
  if (!tvboxSecretPath) throw new Error('TVBOX_SECRET_PATH_REQUIRED');
  const secret = fs.readFileSync(localSecretPath);
  const replay = replayStore || (replayStorePath ? new FileReplayStore(replayStorePath) : null);
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  const reconciled = board.reconcileExpiredLeases({ actor: owner });
  const results = [];
  let dispatched = 0;
  const seen = new Set();
  while (dispatched < maxTasks) {
    const ready = board.listReady({ machine:'TVBOX', ctx: tvboxCtx }).filter(t => !seen.has(t.task_id));
    if (ready.length === 0) break;
    const task = ready[0];
    if (dryRun) { results.push({task_id:task.task_id, action:'DRY_RUN'}); seen.add(task.task_id); dispatched++; continue; }
    const capCheck = validateCapabilityProfile(task, { capabilities: tvboxCtx.capabilities||[], tools: tvboxCtx.tools||[] });
    const capReasons = (capCheck.reasons||[]).filter(r => !String(r).startsWith('UNKNOWN_TASK_CLASS') || tvboxCtx.reject_unknown_class === true);
    if (capReasons.length > 0) { results.push({task_id:task.task_id, action:'CAPABILITY_DENIED', reasons:capReasons}); seen.add(task.task_id); dispatched++; continue; }
    const claim = board.claim(task.task_id, { owner, machine:'TVBOX', ctx: tvboxCtx, leaseMs });
    if (!claim.ok) { results.push({task_id:task.task_id, action:'CLAIM_FAILED', reason:claim.reason, reasons:claim.reasons}); seen.add(task.task_id); dispatched++; continue; }
    // D07 TOCTOU pre-dispatch revalidation: verify claimed state/lease/fencing before any remote dispatch.
    if (typeof preDispatchHook === 'function') preDispatchHook({board, task, claim, owner, ledgerPath});
    const pre = board.load().tasks.find(x=>x.task_id===task.task_id);
    const preBad = !pre || !['CLAIMED','RUNNING'].includes(String(pre.state||'').toUpperCase()) || pre.owner!==owner || pre.lease_id!==claim.lease.leaseId || pre.fencing_token!==claim.lease.fencingToken || (pre.lease_expires_at && Date.parse(pre.lease_expires_at)<=Date.now());
    if (preBad) {
      const canRelease = pre && pre.owner===owner && pre.lease_id===claim.lease.leaseId && pre.fencing_token===claim.lease.fencingToken;
      if (canRelease) { try { const rel = board.release(task.task_id,{owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'TOCTOU_PRECHECK_FAILED',nextState:'READY'}); if (!rel.ok) { try { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'RELEASE_FAILED',detail:rel.reason||null}}); } catch {} } } catch {} }
      results.push({task_id:task.task_id, action:'DENY', reason:'TOCTOU_PRECHECK_FAILED', fencingDrift: !canRelease});
      seen.add(task.task_id); dispatched++; continue;
    }
    const assignment = signBoardMessage({
      type:'CLAIM_ACK', taskId: task.task_id, secret,
      payload:{ leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken, lease_expires_at: claim.lease.expiresAt, owner: claim.task.owner, task: { task_id: task.task_id, resource_requirements: task.resource_requirements, fixture: task.fixture, required_capabilities: task.required_capabilities, required_tools: task.required_tools } }
    });
    const tmpDir = fs.mkdtempSync(path.join('/tmp','p0-tx-'));
    const assignPath = path.join(tmpDir, `${task.task_id}.assignment.json`);
    fs.writeFileSync(assignPath, JSON.stringify(assignment));
    // stage on TVBox
    let r = spawnSync('ssh',[tvboxHost,`mkdir -p ${tvboxStaging}/reports ${tvboxStaging}/processed`],{encoding:'utf8',timeout:15000});
    if (r.status !== 0) { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'TVBOX_STAGE_FAIL',stderr:(r.stderr||'').slice(0,200)}}); results.push({task_id:task.task_id,action:'UNKNOWN',reason:'TVBOX_STAGE_FAIL'}); seen.add(task.task_id); dispatched++; continue; }
    const replayStoreLocalPath = path.join(path.dirname(workerLocalPath),'replay-store.mjs');
    r = spawnSync('scp',['-q',workerLocalPath,replayStoreLocalPath,assignPath,`${tvboxHost}:${tvboxStaging}/`],{encoding:'utf8',timeout:30000});
    if (r.status !== 0) { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'TVBOX_SCP_FAIL',stderr:(r.stderr||'').slice(0,200)}}); results.push({task_id:task.task_id,action:'UNKNOWN',reason:'TVBOX_SCP_FAIL'}); seen.add(task.task_id); dispatched++; continue; }
    // run worker bounded (secret stays on TVBox; never scp'd)
    const workerBase = path.basename(workerLocalPath);
    const assignBase = path.basename(assignPath);
    // WS-GAP-04: run worker in background and consume heartbeats asynchronously (poll loop)
    // to extend lease while task runs. No new engine; polling stays inside this dispatch call.
    const hbLog = path.join(tmpDir, 'heartbeats.jsonl');
    const workerCmd = `cd ${tvboxStaging} && nohup node ${workerBase} --staging ${tvboxStaging} --secret ${tvboxSecretPath} --once --drain --heartbeat-ms 1000 --max-tasks 1 --disk-reserve-mb ${diskReserveMB} --min-ram-mb ${minRamMB} > ${tvboxStaging}/${task.task_id}.worker.log 2>&1 < /dev/null & echo $!`;
    r = spawnSync('ssh',[tvboxHost, workerCmd],{encoding:'utf8',timeout:20000});
    const workerPid = (r.stdout||'').trim().split(/\s+/).pop();
    if (r.status !== 0 || !/^\d+$/.test(workerPid||'')) {
      board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'TVBOX_WORKER_START_FAIL',stderr:(r.stderr||'').slice(0,200),stdout:(r.stdout||'').slice(0,200)}});
      results.push({task_id:task.task_id,action:'UNKNOWN',reason:'TVBOX_WORKER_START_FAIL'}); seen.add(task.task_id); dispatched++; continue;
    }
    // poll loop: consume heartbeats (lease extension) and check for report
    const pollDeadline = Date.now() + Math.max(30000, Math.min(leaseMs - 5000, 300000));
    let reportPulled = false;
    const reportLocal = path.join(tmpDir, `${task.task_id}.report.json`);
    let hbAppliedTotal = 0, hbRejectedTotal = 0;
    const hbSeen = new Set();
    while (Date.now() < pollDeadline) {
      // consume heartbeats before checking report
      try {
        const hbRes = consumeTvboxHeartbeats({
          board, secret, replayStore: replay, tvboxHost, tvboxStaging, taskId: task.task_id,
          expectedOwner: claim.task.owner, expectedLeaseId: claim.lease.leaseId, expectedFencingToken: claim.lease.fencingToken,
          localDir: path.join(tmpDir, 'hb'), seenFiles: hbSeen,
        });
        if (hbRes && hbRes.results) {
          for (const hr of hbRes.results) {
            if (hr.ok) hbAppliedTotal++; else hbRejectedTotal++;
            try { fs.appendFileSync(hbLog, JSON.stringify({at:nowIso(),...hr})+'\n'); } catch {}
          }
        }
      } catch {}
      // check report
      const probe = spawnSync('ssh',[tvboxHost,`test -f ${tvboxStaging}/reports/${task.task_id}.report.json && echo EXISTS || echo NO`],{encoding:'utf8',timeout:15000});
      if ((probe.stdout||'').includes('EXISTS')) {
        const rp = spawnSync('scp',['-q',`${tvboxHost}:${tvboxStaging}/reports/${task.task_id}.report.json`,reportLocal],{encoding:'utf8',timeout:30000});
        if (rp.status === 0 && fs.existsSync(reportLocal)) { reportPulled = true; break; }
      }
      // check if worker still alive; if dead and no report, give one last grace pull
      const alive = spawnSync('ssh',[tvboxHost,`kill -0 ${workerPid} 2>/dev/null && echo ALIVE || echo DEAD`],{encoding:'utf8',timeout:10000});
      if ((alive.stdout||'').includes('DEAD')) {
        // grace: consume heartbeats once more and try report pull
        try {
          const hbGrace = consumeTvboxHeartbeats({ board, secret, replayStore: replay, tvboxHost, tvboxStaging, taskId: task.task_id, expectedOwner: claim.task.owner, expectedLeaseId: claim.lease.leaseId, expectedFencingToken: claim.lease.fencingToken, localDir: path.join(tmpDir, 'hb'), seenFiles: hbSeen });
          if (hbGrace && hbGrace.results) { for (const hr of hbGrace.results) { if (hr.ok) hbAppliedTotal++; else hbRejectedTotal++; } }
        } catch {}
        const rp2 = spawnSync('scp',['-q',`${tvboxHost}:${tvboxStaging}/reports/${task.task_id}.report.json`,reportLocal],{encoding:'utf8',timeout:30000});
        if (rp2.status === 0 && fs.existsSync(reportLocal)) { reportPulled = true; }
        break;
      }
      spawnSync('sleep',['1']);
    }
    if (!reportPulled) {
      board.recordEvent(task.task_id,{event:'UNKNOWN',actor:owner,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'REPORT_PULL_FAIL',note:'worker_timeout_or_no_report',hbApplied:hbAppliedTotal,hbRejected:hbRejectedTotal}});
      results.push({task_id:task.task_id,action:'UNKNOWN',reason:'REPORT_PULL_FAIL',hbApplied:hbAppliedTotal,hbRejected:hbRejectedTotal});
      seen.add(task.task_id); dispatched++; continue;
    }
    const report = JSON.parse(fs.readFileSync(reportLocal,'utf8'));
    const applied = applyVerifiedReport(board, report, { secret, actor:'tvbox-worker', replayStore: replay, ownershipOpts: { mode:'strict', sourceKind:'remote-untrusted', expectedOwner: claim.task.owner, expectedLeaseId: claim.lease.leaseId, expectedFencingToken: claim.lease.fencingToken } });
    // cleanup remote temp assignment copy (best-effort) - keep staging dir; never touch secret
    spawnSync('ssh',[tvboxHost,`rm -f ${tvboxStaging}/${assignBase}`],{encoding:'utf8',timeout:15000});
    // best-effort pull worker log
    let workerOut = '';
    try { const wl = spawnSync('ssh',[tvboxHost,`tail -20 ${tvboxStaging}/${task.task_id}.worker.log 2>/dev/null`],{encoding:'utf8',timeout:10000}); workerOut = (wl.stdout||'').slice(0,500); } catch {}
    results.push({task_id:task.task_id, action:'DISPATCHED', workerOut, applied:applied.ok, appliedReason:applied.reason, finalState:applied.task?.state, hbApplied:hbAppliedTotal, hbRejected:hbRejectedTotal});
    seen.add(task.task_id); dispatched++;
  }
  return { ok:true, machine:'MACBOX', dispatched:results.length, results, reconciled: reconciled.changes };
}

export function consumeTvboxHeartbeats({
  board,
  secret,
  replayStore,
  tvboxHost='tvbox-admin',
  tvboxStaging='/tmp/p0-board-staging',
  taskId,
  expectedOwner=null,
  expectedLeaseId=null,
  expectedFencingToken=null,
  localDir=null,
  seenFiles=null,
}) {
  if (!board || !secret || !taskId) return { ok:false, reason:'MISSING_ARGS' };
  if (!replayStore) return { ok:false, reason:'REPLAY_STORE_REQUIRED' };
  const tmp = localDir || fs.mkdtempSync(path.join('/tmp','p0-hb-'));
  fs.mkdirSync(tmp, { recursive: true });
  const pull = spawnSync('scp', ['-q', `${tvboxHost}:${tvboxStaging}/heartbeats/${taskId}.*.heartbeat.json`, tmp + '/'], { encoding:'utf8', timeout:30000 });
  // scp returns nonzero when no files match; treat as no heartbeats
  let files = [];
  try { files = fs.readdirSync(tmp).filter(f => f.startsWith(taskId + '.') && f.endsWith('.heartbeat.json')); } catch { files = []; }
  if (files.length === 0) return { ok:true, applied:0, rejected:0, results:[], note: pull.status === 0 ? 'NO_HEARTBEATS' : 'NO_HEARTBEATS_OR_PULL_EMPTY' };
  // sort by seq in filename: <task>.<seq>.heartbeat.json
  files.sort((a,b) => {
    const sa = Number(a.split('.')[1]); const sb = Number(b.split('.')[1]);
    return (Number.isFinite(sa)?sa:0) - (Number.isFinite(sb)?sb:0);
  });
  const results = [];
  let applied = 0, rejected = 0;
  for (const f of files) {
    if (seenFiles && seenFiles.has(f)) continue;
    let env;
    try { env = JSON.parse(fs.readFileSync(path.join(tmp,f),'utf8')); } catch { if (seenFiles) seenFiles.add(f); rejected++; results.push({file:f,ok:false,reason:'BAD_JSON'}); continue; }
    const pld = env?.payload || {};
    if (expectedOwner && pld.owner !== expectedOwner) { if (seenFiles) seenFiles.add(f); rejected++; results.push({file:f,ok:false,reason:'OWNER_MISMATCH'}); continue; }
    if (expectedLeaseId && pld.leaseId !== expectedLeaseId) { if (seenFiles) seenFiles.add(f); rejected++; results.push({file:f,ok:false,reason:'LEASE_MISMATCH'}); continue; }
    if (expectedFencingToken != null && pld.fencingToken !== expectedFencingToken) { if (seenFiles) seenFiles.add(f); rejected++; results.push({file:f,ok:false,reason:'FENCING_MISMATCH'}); continue; }
    const r = applyVerifiedHeartbeat(board, env, { secret, actor: pld.owner || 'tvbox-worker', replayStore, sourceKind:'remote-untrusted' });
    if (seenFiles) seenFiles.add(f);
    if (r.ok) applied++; else rejected++;
    results.push({file:f,ok:!!r.ok,reason:r.reason||null,duplicate:!!r.duplicate,seq:pld.seq});
  }
  return { ok:true, applied, rejected, results };
}

export function publishCandidateList({ ledgerPath, machine='TVBOX', ctx={}, outPath, secretPath, limit=20 }) {
  const secret = fs.readFileSync(secretPath);
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  board.reconcileExpiredLeases({ actor: 'macbox-coordinator' });
  const ready = board.listReady({ machine, ctx }).slice(0, limit);
  const candidates = ready.map(t => ({ task_id: t.task_id, task_class: t.task_class||'UNKNOWN', priority: t.priority, dependencies: t.dependencies, resource_requirements: t.resource_requirements, required_capabilities: t.required_capabilities, required_tools: t.required_tools, required_model_capabilities: t.required_model_capabilities, assigned_to: t.assigned_to, acceptance_criteria: t.acceptance_criteria, fixture: t.fixture }));
  const msg = signBoardMessage({ type:'CANDIDATE_LIST', taskId:'__candidates__', payload:{ machine, candidates, generated_at: nowIso() }, secret });
  fs.mkdirSync(path.dirname(outPath), { recursive:true });
  fs.writeFileSync(outPath, JSON.stringify(msg, null, 2));
  return { ok:true, count:candidates.length, outPath };
}

export function processClaimRequest({ ledgerPath, requestPath, secretPath, owner='tvbox-worker', machine='TVBOX', ctx={}, leaseMs=15*60*1000, replayStorePath=null, replayStore=null, requireReplayStore=true }) {
  const secret = fs.readFileSync(secretPath);
  const replay = replayStore || (replayStorePath ? new FileReplayStore(replayStorePath) : null);
  // Claim requests are remote-untrusted inputs; replay protection is mandatory unless explicitly opted out with justification.
  if (requireReplayStore && !replay) return { ok:false, reason:'REPLAY_STORE_REQUIRED' };
  const board = new TaskBoard(ledgerPath);
  const req = JSON.parse(fs.readFileSync(requestPath,'utf8'));
  const v = verifyBoardMessage(req, secret, { replayStore: replay });
  if (!v.ok) return { ok:false, reason:'VERIFY_FAILED', detail:v.reason };
  if (v.type !== 'CLAIM_REQUEST') return { ok:false, reason:'BAD_TYPE' };
  const taskId = v.taskId;
  // MacBox authoritative claim
  const taskRow = board.load().tasks.find(t=>t.task_id===taskId);
  if (taskRow) {
    const capCheck = validateCapabilityProfile(taskRow, { capabilities: ctx.capabilities||[], tools: ctx.tools||[] });
    const capReasons = (capCheck.reasons||[]).filter(r => !String(r).startsWith('UNKNOWN_TASK_CLASS') || ctx.reject_unknown_class === true);
    if (capReasons.length > 0) {
      const reject = signBoardMessage({ type:'CLAIM_REJECT', taskId, payload:{ reason:'CAPABILITY_DENIED', reasons:capReasons }, secret });
      return { ok:false, reason:'CAPABILITY_DENIED', reject, detail:capReasons };
    }
  }
  const claim = board.claim(taskId, { owner, machine, ctx, leaseMs });
  if (!claim.ok) {
    const reject = signBoardMessage({ type:'CLAIM_REJECT', taskId, payload:{ reason: claim.reason, reasons: claim.reasons||[], state: claim.state }, secret });
    return { ok:false, reason:'CLAIM_REJECTED', reject, detail: claim.reasons||claim.reason };
  }
  const grantTask = claim.task || {};
  const grant = signBoardMessage({ type:'CLAIM_GRANT', taskId, payload:{ leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken, owner, task_id: taskId, lease_expires_at: claim.lease.expiresAt, task: { task_id: taskId, task_class: grantTask.task_class, resource_requirements: grantTask.resource_requirements, required_capabilities: grantTask.required_capabilities, required_tools: grantTask.required_tools, fixture: grantTask.fixture, acceptance_criteria: grantTask.acceptance_criteria } }, secret });
  return { ok:true, grant, lease: claim.lease };
}

export function evaluateTvboxPreflight({ memMB, diskMB, load1, load5, load15, minMemMB=200, heavyMemMB=300, criticalMemMB=120, minDiskMB=256 } = {}) {
  const reasons = [];
  if (!Number.isFinite(memMB)) reasons.push('MEM_PARSE_FAIL');
  if (Number.isFinite(memMB) && memMB < criticalMemMB) reasons.push(`MEM_CRITICAL_${criticalMemMB}:${memMB}`);
  if (Number.isFinite(memMB) && memMB < minMemMB) reasons.push(`MEM_BELOW_${minMemMB}:${memMB}`);
  if (!Number.isFinite(diskMB) || diskMB < minDiskMB) reasons.push(`DISK_LOW:${diskMB}`);
  return { ok:reasons.length===0, reasons, memMB, diskMB, load1, load5, load15, allowHeavy: Number.isFinite(memMB) ? memMB >= heavyMemMB : false, critical: Number.isFinite(memMB) ? memMB < criticalMemMB : false };
}

export async function runMacboxAutonomousCycle({
  ledgerPath,
  workerId = 'macbox-worker-local',
  capabilityReport = {},
  ctx = {},
  leaseMs = 15*60*1000,
  maxTasks = 1,
  executor,
  authorizeDispatch = defaultAuthorizeDispatch,
  evidenceRoot = process.cwd(),
}) {
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  board.reconcileExpiredLeases({ actor: workerId });
  const { runAutonomousWorkerCycle } = await import('./worker-autonomy.mjs');
  const cap = {
    worker_id: workerId,
    worker_type: 'macbox-local',
    transport: 'local',
    capabilities: capabilityReport.capabilities || ['*'],
    status: capabilityReport.status || 'IDLE',
    heartbeat_ts: capabilityReport.heartbeat_ts || new Date().toISOString(),
    lease_support: 'taskboard-local',
    ownership_support: 'taskboard-fencing',
    resources: capabilityReport.resources || { cpu:'UNKNOWN', ram_mb:'UNKNOWN', storage_mb:'UNKNOWN' },
    evidence: capabilityReport.evidence || 'macbox-local',
    ...capabilityReport,
    worker_id: workerId,
  };
  return runAutonomousWorkerCycle({ board, workerId, machine:'MACBOX', capabilityReport: cap, ctx, leaseMs, maxTasks, executor, authorizeDispatch, evidenceRoot });
}

export function preflightTvbox({ tvboxHost='tvbox-admin', minMemMB=200, heavyMemMB=300, criticalMemMB=120 } = {}) {
  const r = spawnSync('ssh', [tvboxHost, "awk '/MemAvailable:/ {printf \"%d\\n\", $2/1024}' /proc/meminfo; df -Pm / | tail -1 | awk '{print $4}'; cat /proc/loadavg | awk '{print $1,$2,$3}'"], { encoding:'utf8', timeout:15000 });
  if (r.status !== 0) return { ok:false, reason:'PREFLIGHT_SSH_FAIL', detail:(r.stderr||'').slice(0,200) };
  const lines = (r.stdout||'').trim().split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const memMB = parseInt(lines[0],10);
  const diskMB = parseInt(lines[1],10);
  const load = (lines[2]||'').split(/\s+/).map(Number);
  return evaluateTvboxPreflight({ memMB, diskMB, load1:load[0], load5:load[1], load15:load[2], minMemMB, heavyMemMB, criticalMemMB });
}

export function runTvboxPullLoop({
  ledgerPath,
  owner='macbox-coordinator',
  tvboxHost='tvbox-admin',
  tvboxStaging='/tmp/p0-board-staging',
  localSecretPath,
  tvboxSecretPath,
  workerLocalPath='project-control/tvbox-worker.mjs',
  maxIterations=5,
  maxTasksPerIter=5,
  leaseMs=15*60*1000,
  diskReserveMB=256,
  minRamMB=200,
  livePreflight=true,
  tvboxCtx={ capabilities:['shell','node'], tools:['bash','node','python3'], resources:{available_ram_mb:686,free_disk_mb:872,cpu_cores:2,load_1m:0}, max_concurrent:1, running_count:0, disk_reserve_mb:256, allowed_task_classes:['LIGHT','VERY_LIGHT'], reject_unknown_class:true, prefer_task_class:'LIGHT_FIRST' },
  replayStorePath=null,
  replayStore=null,
}) {
  if (!localSecretPath) throw new Error('LOCAL_SECRET_PATH_REQUIRED');
  if (!tvboxSecretPath) throw new Error('TVBOX_SECRET_PATH_REQUIRED');
  const secret = fs.readFileSync(localSecretPath);
  const replay = replayStore || (replayStorePath ? new FileReplayStore(replayStorePath) : null);
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  const summary = [];
  let totalApplied = 0;
  const ssh = (cmd, timeout=30000) => spawnSync('ssh', [tvboxHost, cmd], { encoding:'utf8', timeout });
  const scpTo = (src, dst, timeout=30000) => spawnSync('scp', ['-q', src, `${tvboxHost}:${dst}`], { encoding:'utf8', timeout });
  const scpFrom = (src, dst, timeout=30000) => spawnSync('scp', ['-q', `${tvboxHost}:${src}`, dst], { encoding:'utf8', timeout });
  const stageSetup = ssh(`mkdir -p ${tvboxStaging}/reports ${tvboxStaging}/processed ${tvboxStaging}/claims ${tvboxStaging}/grants ${tvboxStaging}/heartbeats`);
  if (stageSetup.status !== 0) return { ok:false, reason:'TVBOX_STAGE_FAIL', detail:(stageSetup.stderr||'').slice(0,200) };
  const replayStoreLocalPath = path.join(path.dirname(workerLocalPath),'replay-store.mjs');
  const workerCopy = scpTo(workerLocalPath, `${tvboxStaging}/`, 30000);
  scpTo(replayStoreLocalPath, `${tvboxStaging}/`, 30000);
  if (workerCopy.status !== 0) return { ok:false, reason:'WORKER_SCP_FAIL', detail:(workerCopy.stderr||'').slice(0,200) };

  for (let iter=1; iter<=maxIterations; iter++) {
    if (livePreflight) {
      const pf = preflightTvbox({ tvboxHost, minMemMB:200, heavyMemMB:300 });
      if (!pf.ok) { summary.push({ iter, action:'PREFLIGHT_BLOCK', preflight:pf }); break; }
    }
    const tmpDir = fs.mkdtempSync(path.join('/tmp','p0-pull-'));
    const candPath = path.join(tmpDir, `candidates.${iter}.json`);
    const pub = publishCandidateList({ ledgerPath, machine:'TVBOX', ctx:tvboxCtx, outPath:candPath, secretPath:localSecretPath, limit:maxTasksPerIter });
    if (!pub.ok) { summary.push({ iter, action:'PUBLISH_FAIL', reason:pub.reason }); break; }
    if (pub.count === 0) { summary.push({ iter, action:'NO_CANDIDATES' }); break; }
    const candScp = scpTo(candPath, `${tvboxStaging}/candidates.json`);
    if (candScp.status !== 0) { summary.push({ iter, action:'CANDIDATE_SCP_FAIL' }); break; }

    const w1 = ssh(`cd ${tvboxStaging} && node ${path.basename(workerLocalPath)} --staging ${tvboxStaging} --secret ${tvboxSecretPath} --once --drain --heartbeat-ms 300 --disk-reserve-mb ${diskReserveMB} --min-ram-mb ${minRamMB} --allowed-classes ${(tvboxCtx.allowed_task_classes||['LIGHT','VERY_LIGHT']).join(',')} --max-tasks ${maxTasksPerIter} 2>&1 | tail -20`, 120000);
    if (w1.status !== 0) { summary.push({ iter, action:'WORKER_CLAIM_FAIL', rc:w1.status }); break; }

    const claimLs = ssh(`ls ${tvboxStaging}/claims 2>/dev/null`);
    const claims = (claimLs.stdout||'').trim().split('\n').map(s=>s.trim()).filter(Boolean);
    let granted=0, rejected=0;
    for (const cf of claims) {
      const localReq = path.join(tmpDir, cf);
      const got = scpFrom(`${tvboxStaging}/claims/${cf}`, localReq);
      if (got.status !== 0) continue;
      const res = processClaimRequest({ ledgerPath, requestPath:localReq, secretPath:localSecretPath, owner:'tvbox-worker', machine:'TVBOX', ctx:tvboxCtx, leaseMs, replayStore: replay });
      ssh(`rm -f ${tvboxStaging}/claims/${cf}`);
      if (res.ok) {
        const grantPath = path.join(tmpDir, cf.replace('.claim.json','.grant.json'));
        fs.writeFileSync(grantPath, JSON.stringify(res.grant));
        scpTo(grantPath, `${tvboxStaging}/${path.basename(grantPath)}`);
        granted++;
      } else {
        rejected++;
      }
    }

    const w2 = ssh(`cd ${tvboxStaging} && node ${path.basename(workerLocalPath)} --staging ${tvboxStaging} --secret ${tvboxSecretPath} --once --drain --heartbeat-ms 300 --disk-reserve-mb ${diskReserveMB} --min-ram-mb ${minRamMB} --allowed-classes ${(tvboxCtx.allowed_task_classes||['LIGHT','VERY_LIGHT']).join(',')} --max-tasks ${maxTasksPerIter} 2>&1 | tail -20`, 180000);
    if (w2.status !== 0) { summary.push({ iter, action:'WORKER_EXEC_FAIL', rc:w2.status, granted, rejected }); break; }

    // WS-GAP-04 (pull-loop): consume heartbeats post-exec (best-effort). Synchronous pull loop cannot
    // extend leases mid-exec without background worker; this at least applies/rejects signed heartbeats.
    let hbAppliedIter=0, hbRejectedIter=0;
    try {
      const hbLs = ssh(`ls ${tvboxStaging}/heartbeats 2>/dev/null`);
      const hbFiles = (hbLs.stdout||'').trim().split('\n').map(s=>s.trim()).filter(Boolean);
      const hbTmp = path.join(tmpDir, 'hb');
      fs.mkdirSync(hbTmp, { recursive: true });
      for (const hf of hbFiles) {
        const gotHb = scpFrom(`${tvboxStaging}/heartbeats/${hf}`, path.join(hbTmp,hf));
        if (gotHb.status !== 0) continue;
      }
      for (const hf of hbFiles) {
        let henv; try { henv = JSON.parse(fs.readFileSync(path.join(hbTmp,hf),'utf8')); } catch { hbRejectedIter++; continue; }
        const taskRowHb = board.load().tasks.find(t=>t.task_id===henv.taskId);
        const pld = henv?.payload||{};
        const hbOpts = { secret, actor: pld.owner||'tvbox-worker', replayStore: replay, sourceKind:'remote-untrusted' };
        // enforce lease/fencing match against board task if still claimed by same owner
        if (taskRowHb && taskRowHb.owner && pld.owner && pld.owner !== taskRowHb.owner) { hbRejectedIter++; continue; }
        if (taskRowHb && taskRowHb.lease_id && pld.leaseId && pld.leaseId !== taskRowHb.lease_id) { hbRejectedIter++; continue; }
        if (taskRowHb && taskRowHb.fencing_token != null && pld.fencingToken != null && pld.fencingToken !== taskRowHb.fencing_token) { hbRejectedIter++; continue; }
        const hr = applyVerifiedHeartbeat(board, henv, hbOpts);
        if (hr.ok) hbAppliedIter++; else hbRejectedIter++;
      }
    } catch {}

    const repLs = ssh(`ls ${tvboxStaging}/reports 2>/dev/null`);
    const reps = (repLs.stdout||'').trim().split('\n').map(s=>s.trim()).filter(Boolean);
    let applied=0;
    for (const rf of reps) {
      const localRep = path.join(tmpDir, rf);
      const got = scpFrom(`${tvboxStaging}/reports/${rf}`, localRep);
      if (got.status !== 0) continue;
      try {
        const env = JSON.parse(fs.readFileSync(localRep,'utf8'));
        const taskRow = board.load().tasks.find(t=>t.task_id===env.taskId);
        const ownershipOpts = { mode:'strict', sourceKind:'remote-untrusted' };
        if (taskRow) { ownershipOpts.expectedOwner = taskRow.owner; ownershipOpts.expectedLeaseId = taskRow.lease_id; ownershipOpts.expectedFencingToken = taskRow.fencing_token; }
        const ap = applyVerifiedReport(board, env, { secret, actor:'tvbox-worker', replayStore: replay, ownershipOpts });
        if (ap.ok) applied++;
      } catch {}
      ssh(`rm -f ${tvboxStaging}/reports/${rf}`);
    }
    totalApplied += applied;
    const snap = board.load().tasks.map(t=>({id:t.task_id,s:t.state}));
    summary.push({ iter, published:pub.count, claims:claims.length, granted, rejected, reports:reps.length, applied, hbApplied:hbAppliedIter, hbRejected:hbRejectedIter, snap });
    if (applied === 0 && granted === 0) break;
  }
  const final = board.load().tasks.map(t=>({id:t.task_id,s:t.state}));
  return { ok:true, iterations:summary.length, totalApplied, summary, final };
}
