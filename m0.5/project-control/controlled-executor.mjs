/**
 * Controlled executor adapter - thin wrapper over existing TaskBoard/Coordinator.
 * No new executor engine. All dispatch goes through existing TaskBoard gates.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TaskBoard } from './task-board.mjs';
import { handleRequest } from '../cpea-v2/privileged-gateway/gateway.mjs';
import { verifyOwnershipForAcceptance } from './ownership-adapter.mjs';
import { validateTaskResult, validateLocalEvidenceArtifacts, validateCompletionResult, RESULT_SCHEMA_VERSION } from './result-schema.mjs';
import { validateCapabilityProfile } from './capability-profile.mjs';
import { authorizeSurfaceSideEffect } from './mutation-mediation.mjs';
import { appendIntentRecord, appendResultRecord } from './dispatch-intent-audit.mjs';
import { validateSandboxPolicy } from './sandbox-profile.mjs';

function nowIso(){ return new Date().toISOString(); }
function rid(){ return 'cdr-'+crypto.randomUUID(); }

/**
 * F — single authorization gate.
 *
 * Every real dispatch must pass through `authorizeDispatch` immediately before
 * the side effect. There is exactly one decision per requestId and the decision
 * is never taken here: the injected authorizer owns it.
 *
 * Default is DENY. Until the ApprovalBroker is wired (phase D) and an Owner
 * decision exists (WebAuthn), no dispatch is authorized — fail-closed.
 */
export const AUTHORIZATION_NOT_CONFIGURED = 'AUTHORIZATION_NOT_CONFIGURED';

export async function defaultAuthorizeDispatch(request) {
  return {
    decision: 'DENY',
    reason: AUTHORIZATION_NOT_CONFIGURED,
    requestId: request?.requestId ?? null,
    auditRef: null,
  };
}

export function isAuthorized(result) {
  // S4/D6(c): an ALLOW whose broker dispatch-audit integrity failed must never authorize.
  return !!(result && result.decision === 'ALLOW' && result.auditIntegrityOk !== false);
}

function appendAudit(auditPath, rec){ fs.mkdirSync(path.dirname(auditPath),{recursive:true}); fs.appendFileSync(auditPath, JSON.stringify({ts:nowIso(),...rec})+'\n'); }

// DF-7 (CAI-WORK-542 LIFE grant): release failures must not be silently swallowed.
function releaseChecked(board, taskId, { owner, leaseId, fencingToken, reason, nextState, actor, requestId }) {
  try {
    const rel = board.release(taskId, { owner, leaseId, fencingToken, reason, nextState });
    if (!rel.ok) {
      try { board.recordEvent(taskId, { event:'UNKNOWN', actor, leaseId, fencingToken, details:{ requestId, reason:'RELEASE_FAILED', detail:rel.reason||null, releaseReason:reason } }); } catch {}
    }
    return rel;
  } catch { return { ok:false, reason:'RELEASE_THREW' }; }
}
function capabilityFingerprint(task, caps){
  const norm=(a)=>Array.isArray(a)?a.map(String).slice().sort():[];
  const payload={
    task_id: task?.task_id ?? null,
    fencing_token: task?.fencing_token ?? null,
    required_capabilities: norm(task?.required_capabilities),
    required_tools: norm(task?.required_tools),
    required_model_capabilities: norm(task?.required_model_capabilities),
    worker_capabilities: norm(caps?.capabilities),
    worker_tools: norm(caps?.tools),
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function evaluateDispatchGates({
  task, board, workerId, machine='MACBOX', ctx={}, nowMs=Date.now(),
  ownershipEvidence=null, requireGateway=false, gatewayReq=null, gatewayOpts={},
}) {
  const reasons = [];
  if (!task) return { ok:false, decision:'DENY', reasons:['TASK_NOT_FOUND'] };
  const state = String(task.state||'').toUpperCase();
  if (state !== 'READY') reasons.push(`TASK_NOT_READY:${state}`);
  if (String(task.task_class||'UNKNOWN').toUpperCase() === 'UNKNOWN') reasons.push('TASK_CLASS_UNKNOWN');
  if (!workerId) reasons.push('WORKER_ID_MISSING');
  // lease/fencing/ownership evidence
  if (!ownershipEvidence) reasons.push('OWNERSHIP_EVIDENCE_MISSING');
  else {
    const own = verifyOwnershipForAcceptance({ ownershipEvidence }, { mode:'strict', sourceKind:'local', expectedOwner: workerId, nowMs });
    if (!own.ok) reasons.push(`OWNERSHIP_${own.reason}`);
  }
  // resource guard via TaskBoard evaluateTask
  try {
    const ev = board.evaluateTask(task.task_id, { machine, ctx, now: nowMs });
    if (!ev.ok) reasons.push(...(ev.reasons||[ev.reason||'EVALUATE_FAIL']).map(r=>'EVAL:'+r));
  } catch (e) { reasons.push('EVAL_ERROR'); }
  // gateway gate if requested
  let gatewayResult = null;
  if (requireGateway) {
    if (!gatewayReq) reasons.push('GATEWAY_REQUEST_MISSING');
    else {
      gatewayResult = handleRequest(gatewayReq, gatewayOpts);
      if (!gatewayResult.ok) reasons.push(`GATEWAY_${gatewayResult.status}`);
    }
  }
  const decision = reasons.length ? (reasons.some(r=>r.includes('UNKNOWN')||r.includes('MISSING')) ? 'DENY_OR_QUARANTINE' : 'DENY') : 'ALLOW';
  return { ok: reasons.length===0, decision, reasons, gatewayResult };
}

export async function dispatchControlledTask({
  ledgerPath, taskId, workerId='macbox-worker', machine='MACBOX', ctx={},
  executor, leaseMs=15*60*1000, auditPath=null, requestId=rid(),
  ownershipEvidence=null, requireGateway=false, gatewayReq=null, gatewayOpts={},
  dryRun=false, preDispatchHook=null, workerCaps=null,
  authorizeDispatch=defaultAuthorizeDispatch,
  guard=null,
  evidenceRoot=process.cwd(),
}) {
  const board = new TaskBoard(ledgerPath);
  const ledger = board.load();
  if (ledger.schema !== 'cai-task-board-v2') {
    const reason = 'LEDGER_NOT_V2_SCHEMA';
    if (auditPath) appendAudit(auditPath, { ts:nowIso(), requestId, taskId, workerId, machine, event:'DISPATCH_DENIED', decision:'DENY', reasons:[reason] });
    return { ok:false, requestId, decision:'DENY', reasons:[reason] };
  }
  const task = (ledger.tasks||[]).find(t=>t.task_id===taskId);
  const gates = evaluateDispatchGates({ task, board, workerId, machine, ctx, ownershipEvidence, requireGateway, gatewayReq, gatewayOpts });
  const baseAudit = { requestId, taskId, workerId, machine, decision:gates.decision, reasons:gates.reasons };
  if (!gates.ok) {
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'DISPATCH_DENIED' });
    // No ledger mutation on deny - audit only. Quarantine decisions are reported, not silently written to canonical ledger.
    return { ok:false, requestId, decision:gates.decision, reasons:gates.reasons, gateway:gates.gatewayResult };
  }
  // Immutable snapshot: caller mutation after this point cannot alter the capability decision.
  const caps = JSON.parse(JSON.stringify(workerCaps || { capabilities: ctx.capabilities||[], tools: ctx.tools||[] }));
  const capCheck = validateCapabilityProfile(task||{}, caps);
  const capReasons = (capCheck.reasons||[]).filter(r => !String(r).startsWith('UNKNOWN_TASK_CLASS') || ctx.reject_unknown_class === true);
  if (capReasons.length > 0) {
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'DISPATCH_DENIED', reason:'CAPABILITY_PROFILE_FAIL', reasons:capReasons });
    return { ok:false, requestId, decision:'DENY', reasons:capReasons };
  }
  if (dryRun) {
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'DISPATCH_DRY_RUN_ALLOWED' });
    return { ok:true, requestId, decision:'ALLOW_DRY_RUN', reasons:[] };
  }
  // claim via existing TaskBoard
  const claim = board.claim(taskId, { owner: workerId, machine, ctx, leaseMs });
  if (!claim.ok) {
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'CLAIM_FAILED', reason:claim.reason });
    return { ok:false, requestId, decision:'DENY', reasons:[claim.reason||'CLAIM_FAILED'] };
  }
  if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'CLAIMED', leaseId:claim.lease.leaseId, fencingToken:claim.lease.fencingToken });
  // D07 TOCTOU recheck immediately before dispatch: revalidate ownership, lease/fencing, and task state under fresh read.
  if (typeof preDispatchHook === 'function') await preDispatchHook({board, taskId, claim, workerId, requestId});
  const pre = board.load().tasks.find(t=>t.task_id===taskId);
  const preReasons = [];
  if (!pre) preReasons.push('TASK_MISSING_BEFORE_DISPATCH');
  else {
    if (String(pre.state||'').toUpperCase() !== 'CLAIMED') preReasons.push(`STATE_CHANGED:${pre.state}`);
    if (pre.owner !== workerId) preReasons.push('OWNER_CHANGED');
    if (pre.lease_id !== claim.lease.leaseId) preReasons.push('LEASE_CHANGED');
    if (pre.fencing_token !== claim.lease.fencingToken) preReasons.push('FENCING_CHANGED');
    if (pre.lease_expires_at && Date.parse(pre.lease_expires_at) <= Date.now()) preReasons.push('LEASE_EXPIRED_BEFORE_DISPATCH');
  }
  // Revalidate ownership evidence freshness/validity (owner bound; lease/fencing bound to claim checked via board state).
  const ownRe = verifyOwnershipForAcceptance({ ownershipEvidence }, { mode:'strict', sourceKind:'local', expectedOwner: workerId, nowMs: Date.now() });
  if (!ownRe.ok) preReasons.push(`OWNERSHIP_RECHECK_${ownRe.reason}`);
  // Revalidate capability profile immediately before side effect (context/task may have drifted).
  const capRe = validateCapabilityProfile(pre || task || {}, caps);
  const capReReasons = (capRe.reasons||[]).filter(r => !String(r).startsWith('UNKNOWN_TASK_CLASS') || ctx.reject_unknown_class === true);
  if (capReReasons.length) preReasons.push(...capReReasons.map(r=>`CAPABILITY_RECHECK_${r}`));
  if (preReasons.length) {
    board.recordEvent(taskId,{event:'DISPATCH_PRECHECK_FAILED',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reasons:preReasons}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'TOCTOU_PRECHECK_FAILED',nextState:'READY',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'DISPATCH_PRECHECK_FAILED', reasons:preReasons });
    return { ok:false, requestId, decision:'DENY', reasons:preReasons };
  }
  const capFp = capabilityFingerprint(pre || task || {}, caps);
  // Final fresh read immediately before side effect: capability/ownership/lease must be unchanged.
  const execPre = board.load().tasks.find(t=>t.task_id===taskId);
  const execPreReasons = [];
  if (!execPre) execPreReasons.push('TASK_MISSING_BEFORE_EXEC');
  else {
    if (execPre.owner !== workerId || execPre.lease_id !== claim.lease.leaseId || execPre.fencing_token !== claim.lease.fencingToken) execPreReasons.push('OWNERSHIP_DRIFT_BEFORE_EXEC');
    if (capabilityFingerprint(execPre, caps) !== capFp) execPreReasons.push('CAPABILITY_DRIFT_BEFORE_EXEC');
    if (execPre.lease_expires_at && Date.parse(execPre.lease_expires_at) <= Date.now()) execPreReasons.push('LEASE_EXPIRED_BEFORE_EXEC');
  }
  if (execPreReasons.length) {
    board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'PRE_EXEC_DRIFT',reasons:execPreReasons,capability_fingerprint:capFp}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'PRE_EXEC_DRIFT',nextState:'UNKNOWN',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'PRE_EXEC_DRIFT', reasons:execPreReasons, capability_fingerprint:capFp });
    return { ok:false, requestId, decision:'UNKNOWN', reasons:execPreReasons };
  }
  // F: the single authorization gate. Deny releases the lease and never calls
  // the executor. The authorizer is injected; this function never decides.
  let authResult;
  try {
    authResult = await authorizeDispatch({
      kind: 'task',
      actionId: 'dispatch.task',
      resource: taskId,
      params: { task_id: taskId, worker_id: workerId, machine, capability_fingerprint: capFp },
      requestId,
      taskId,
      workerId,
      machine,
      sessionId: ctx?.sessionId ?? null,
      workspaceId: ctx?.workspaceId ?? null,
      requesterId: ctx?.requesterId ?? workerId,
      policyVersion: ctx?.policyVersion ?? null,
    });
  } catch (e) {
    authResult = { decision: 'DENY', reason: 'AUTHORIZATION_ERROR', requestId, error: String(e?.message || e) };
  }
  if (!isAuthorized(authResult)) {
    const reason = authResult?.reason || 'AUTHORIZATION_DENIED';
    board.recordEvent(taskId,{event:'DISPATCH_DENIED_AUTH',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'AUTHORIZATION_DENIED',nextState:'READY',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath,{...baseAudit,event:'DISPATCH_DENIED_AUTH',decision:'DENY',reason});
    return { ok:false, requestId, decision:'DENY', reasons:[reason] };
  }

  // B-402: mandatory fail-closed guard before side effect.
  // No broker decision is made here. Mediation may only deny.
  const guardCfg = (guard && typeof guard === 'object') ? guard : null;
  const sideEffectClass = guardCfg?.sideEffectClass || null;
  const intentAuditDir = (typeof guardCfg?.intentAuditDir === 'string' && guardCfg.intentAuditDir.trim()) ? guardCfg.intentAuditDir.trim() : null;
  const sandboxCfg = (guardCfg?.sandbox && typeof guardCfg.sandbox === 'object') ? guardCfg.sandbox : null;
  const sandboxEnforced = sandboxCfg?.enabled === true && sandboxCfg?.required === true;
  if (!guardCfg || !intentAuditDir) {
    board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP'}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP',nextState:'UNKNOWN',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath,{...baseAudit,event:'DISPATCH_DENIED_GUARD',decision:'DENY',reason:'CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP'});
    return { ok:false, requestId, decision:'DENY', reasons:['CONTROLLED_EXECUTOR_RUNTIME_UNWIRED_MVP'] };
  }
  if (sideEffectClass !== 'opencode_runtime') {
    board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'GENERIC_EXECUTOR_CALLBACK_DENIED'}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'GENERIC_EXECUTOR_CALLBACK_DENIED',nextState:'UNKNOWN',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath,{...baseAudit,event:'DISPATCH_DENIED_GUARD',decision:'DENY',reason:'GENERIC_EXECUTOR_CALLBACK_DENIED'});
    return { ok:false, requestId, decision:'DENY', reasons:['GENERIC_EXECUTOR_CALLBACK_DENIED'] };
  }
  const mediation = authorizeSurfaceSideEffect({ surfaceId: 2, brokerDecision: authResult, sandboxEnforced });
  if (!mediation.ok) {
    board.recordEvent(taskId,{event:'DISPATCH_DENIED_AUTH',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:mediation.reason||'MUTATION_MEDIATION_DENY'}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'MUTATION_MEDIATION_DENY',nextState:'READY',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath,{...baseAudit,event:'DISPATCH_DENIED_MEDIATION',decision:'DENY',reason:mediation.reason||'MUTATION_MEDIATION_DENY'});
    return { ok:false, requestId, decision:'DENY', reasons:[mediation.reason||'MUTATION_MEDIATION_DENY'] };
  }
  if (!sandboxEnforced) {
    board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'SANDBOX_REQUIRED'}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'SANDBOX_REQUIRED',nextState:'UNKNOWN',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath,{...baseAudit,event:'DISPATCH_DENIED_GUARD',decision:'DENY',reason:'SANDBOX_REQUIRED'});
    return { ok:false, requestId, decision:'DENY', reasons:['SANDBOX_REQUIRED'] };
  }
  // Mandatory sandbox config contract (fail-closed). validateSandboxPolicy enforces network disabled,
  // source read-only, writableDir === APPROVED_WRITABLE_DIR, and that both dirs exist on disk.
  // NOTE (P0-5): /tmp/cai-mvp-sandbox-test is not provisioned in this batch; when missing, the gate
  // fails closed with WRITABLE_DIR_MISSING. Actual bwrap spawn is enforced by the runner.
  const sandboxPolicy = validateSandboxPolicy({
    sourceDir: sandboxCfg.sourceDir,
    writableDir: sandboxCfg.writableDir,
    network: 'disabled',
    sourceMode: 'ro',
  });
  if (!sandboxPolicy.ok) {
    board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'SANDBOX_POLICY_INVALID',detail:sandboxPolicy.reason}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'SANDBOX_POLICY_INVALID',nextState:'UNKNOWN',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath,{...baseAudit,event:'DISPATCH_DENIED_GUARD',decision:'DENY',reason:'SANDBOX_POLICY_INVALID',detail:sandboxPolicy.reason});
    return { ok:false, requestId, decision:'DENY', reasons:['SANDBOX_POLICY_INVALID', sandboxPolicy.reason] };
  }
  const intentId = `intent_${requestId}_${taskId}`;
  let intent;
  try {
    intent = appendIntentRecord(intentAuditDir, { intent_id:intentId, request_id:requestId, task_id:taskId, action:'controlled_executor_dispatch', meta:{ surface:2, sideEffectClass, sandboxEnforced } });
  } catch (e) {
    intent = { ok: false, reason: 'INTENT_AUDIT_THREW', detail: String(e?.message || e) };
  }
  if (!intent.ok) {
    board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'INTENT_AUDIT_FAILED',detail:intent.reason}});
    releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'INTENT_AUDIT_FAILED',nextState:'UNKNOWN',actor:workerId,requestId});
    if (auditPath) appendAudit(auditPath,{...baseAudit,event:'INTENT_AUDIT_FAILED',decision:'UNKNOWN',reason:intent.reason});
    return { ok:false, requestId, decision:'UNKNOWN', reasons:['INTENT_AUDIT_FAILED', intent.reason] };
  }
  board.recordEvent(taskId,{event:'STARTED',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,capability_fingerprint:capFp}});
  try {
    const ex = await executor(claim.task, claim.lease, { requestId, capabilityFingerprint: capFp });
    const resultStatus = ex?.ok === true ? 'COMPLETED' : ex?.blocked === true ? 'BLOCKED' : ex?.unknown === true ? 'UNKNOWN' : 'FAILED';
    // S4/D6(a): result audit is appended only after the board outcome is known (below),
    // so a COMPLETED audit record always corresponds to a board-verified completion.
    const auditResult = (status, meta={}) => appendResultRecord(intentAuditDir, { intent_id:intentId, status, meta:{ reason: ex?.reason || null, ...meta } });
    if (ex?.ok) {
      const evidence = Array.isArray(ex.evidence) ? ex.evidence : [];
      const outputs = Array.isArray(ex.outputs) ? ex.outputs : [];
      // Post-exec drift guard: capability-affecting fields must be unchanged since final check.
      const post = board.load().tasks.find(t=>t.task_id===taskId);
      if (!post || capabilityFingerprint(post, caps) !== capFp) {
        board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'CAPABILITY_DRIFT_DURING_EXECUTION',capability_fingerprint:capFp}});
        try { auditResult('UNKNOWN', {board_ok:false, reason:'CAPABILITY_DRIFT_DURING_EXECUTION'}); } catch {}
        if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'DENY', reason:'CAPABILITY_DRIFT_DURING_EXECUTION' });
        return { ok:false, requestId, decision:'UNKNOWN', reasons:['CAPABILITY_DRIFT_DURING_EXECUTION'] };
      }
      const shapeReasons = validateCompletionResult({
        version: ex.version || ex.result_schema_version,
        evidence, outputs, taskId,
        evidenceRoot, readFile: (abs)=>fs.readFileSync(abs),
      }).reasons;
      if (shapeReasons.length) {
        board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'INVALID_RESULT_SHAPE',reasons:shapeReasons}});
        try { auditResult('UNKNOWN', {board_ok:false, reason:'INVALID_RESULT_SHAPE'}); } catch {}
        if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'DENY', reason:'INVALID_RESULT_SHAPE', reasons:shapeReasons });
        return { ok:false, requestId, decision:'DENY', reasons:['INVALID_RESULT_SHAPE', ...shapeReasons] };
      }
      const done = board.complete(taskId,{owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,evidence,outputs,note:ex.note||'controlled'});
      if (!done.ok) {
        try { auditResult('UNKNOWN', {board_ok:false, reason:'COMPLETE_FAILED', complete_reason:done.reason||null}); } catch {}
        if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'UNKNOWN', ok:false, reason:'COMPLETE_FAILED' });
        return { ok:false, requestId, decision:'UNKNOWN', reasons:['COMPLETE_FAILED', done.reason||'COMPLETE_FAILED'] };
      }
      const resultAudit = auditResult('COMPLETED', {board_ok:true, task_id:taskId, capability_fingerprint:capFp});
      if (!resultAudit.ok) {
        board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'RESULT_AUDIT_FAILED',detail:resultAudit.reason}});
        if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'RESULT_AUDIT_FAILED', reason:resultAudit.reason, decision:'UNKNOWN' });
        return { ok:false, requestId, decision:'UNKNOWN', reasons:['RESULT_AUDIT_FAILED', resultAudit.reason] };
      }
      if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'COMPLETED', ok:true });
      return { ok:true, requestId, decision:'COMPLETED', lease:claim.lease, result:ex };
    }
    if (ex?.unknown) {
      board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:ex.reason}});
      const ua = auditResult('UNKNOWN', {board_ok:false});
      if (!ua.ok) {
        if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'RESULT_AUDIT_FAILED', reason:ua.reason, decision:'UNKNOWN' });
        return { ok:false, requestId, decision:'UNKNOWN', reasons:['RESULT_AUDIT_FAILED', ua.reason] };
      }
      if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'UNKNOWN', reason:ex.reason });
      return { ok:false, requestId, decision:'UNKNOWN', reason:ex.reason };
    }
    const allowed = new Set(['CREATED','READY','CLAIMED','RUNNING','VERIFYING','DONE_VERIFIED','BLOCKED','BLOCKED_USER_ACTION','BLOCKED_EXTERNAL','BLOCKED_AUTHORIZATION','BLOCKED_MODEL','FAILED','CANCELLED','REJECTED','UNKNOWN','RELEASED','PARTIAL','VERIFIED']);
    const requested = (typeof ex?.nextState === 'string' && allowed.has(ex.nextState)) ? ex.nextState : 'READY';
    const nextState = ex?.blocked === true ? 'BLOCKED' : requested;
    const rel = releaseChecked(board, taskId, {owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:ex?.reason||'FAILED',nextState,actor:workerId,requestId});
    if (!rel.ok) {
      try { auditResult('UNKNOWN', {board_ok:false, reason:'RELEASE_FAILED'}); } catch {}
      if (auditPath) appendAudit(auditPath,{...baseAudit,event:'UNKNOWN',reason:'RELEASE_FAILED'});
      return { ok:false, requestId, decision:'UNKNOWN', reasons:['RELEASE_FAILED', rel.reason||'RELEASE_FAILED'] };
    }
    const ra = auditResult(resultStatus, {board_ok:false, released:true, next_state:nextState});
    if (!ra.ok) {
      board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,reason:'RESULT_AUDIT_FAILED',detail:ra.reason}});
      if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'RESULT_AUDIT_FAILED', reason:ra.reason, decision:'UNKNOWN' });
      return { ok:false, requestId, decision:'UNKNOWN', reasons:['RESULT_AUDIT_FAILED', ra.reason] };
    }
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event: nextState === 'BLOCKED' ? 'BLOCKED' : 'RELEASED', reason:ex?.reason, nextState });
    return { ok:false, requestId, decision: nextState === 'BLOCKED' ? 'BLOCKED' : 'RELEASED', reason:ex?.reason, nextState };
  } catch (e) {
    board.recordEvent(taskId,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId,error:String(e?.message||e)}});
    if (auditPath) appendAudit(auditPath, { ...baseAudit, event:'EXECUTOR_ERROR', error:String(e?.message||e) });
    // Best-effort durable result audit for ambiguous crash; failure remains UNKNOWN.
    try { appendResultRecord(intentAuditDir, { intent_id:intentId, status:'UNKNOWN', meta:{ error:String(e?.message||e) } }); } catch {}
    return { ok:false, requestId, decision:'UNKNOWN', error:String(e?.message||e) };
  }
}
