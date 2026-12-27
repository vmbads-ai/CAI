#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { validateRequest } from './validator.mjs';
import { classifyRequest, CLASS } from './policy.mjs';
import { executeAllowed } from './executor.mjs';
import { appendAudit } from './audit.mjs';
import { RequestStore } from './request-store.mjs';
import { verifyTaskAuthority } from './cai-integration.mjs';

const seen = new Set();

export function handleRequest(req, opts = {}) {
  const { auditPath=null, nowMs=Date.now(), requestStore=null, requestStorePath=null } = opts;
  const store = requestStore || (requestStorePath ? new RequestStore(requestStorePath) : null);
  const seenIds = store ? new Set([...seen, ...store.entries.keys()]) : seen;
  const v = validateRequest(req, { seenRequestIds: seenIds, nowMs });
  const base = {
    request_id: req?.request_id,
    task_id: req?.task_id,
    requester: req?.requester_agent,
    command_id: req?.command_id,
    operation_id: req?.operation_id,
    requested_scope: req?.requested_scope,
    impact_class: req?.impact_class,
  };

  if (!v.ok) {
    // distinguish previous PENDING unknown from normal duplicate
    if (store && req?.request_id && store.has(req.request_id)) {
      const prev = store.get(req.request_id);
      if (prev?.status === 'PENDING') {
        const result = { ok:false, status:'DENIED_PREVIOUS_PENDING_UNKNOWN', reason:'Previous execution outcome unknown; fail-closed, no rerun', ...base, errors:v.errors };
        if (auditPath) appendAudit(auditPath, { ...result, decision:result.status });
        return result;
      }
    }
    const status = v.errors.some(e=>e.startsWith('DUPLICATE')) ? 'DENIED_DUPLICATE'
      : v.errors.some(e=>e.startsWith('EXPIRED')) ? 'DENIED_EXPIRED'
      : v.errors.some(e=>e.includes('PROHIBITED')) ? 'DENIED_PROHIBITED'
      : 'DENIED_INVALID';
    const result = { ok:false, status, errors:v.errors, class:v.class, ...base };
    if (auditPath) appendAudit(auditPath, { ...result, decision:status });
    return result;
  }

  // store replay check (defense in depth)
  if (store) {
    const rep = store.isReplay(req.request_id);
    if (rep.replay) {
      const status = rep.reason === 'PREVIOUS_PENDING_UNKNOWN' ? 'DENIED_PREVIOUS_PENDING_UNKNOWN' : 'DENIED_DUPLICATE';
      const result = { ok:false, status, reason:rep.reason, previous:rep.entry?.status, ...base };
      if (auditPath) appendAudit(auditPath, { ...result, decision:status });
      return result;
    }
  }

  // WP02 CAI TaskBoard/R77 enforcement (MANDATORY - no bypass)
  if (!opts.ledgerPath && !opts.taskBoard) {
    const status = 'DENIED_TASK_AUTHORITY';
    const result = { ok:false, status, reason:'TASK_AUTHORITY_REQUIRED', ...base };
    if (store) store.markFinal(req.request_id, status, { reason:'TASK_AUTHORITY_REQUIRED' });
    if (auditPath) appendAudit(auditPath, { ...result, decision:status });
    return result;
  }
  const taskAuth = verifyTaskAuthority(req, { ledgerPath: opts.ledgerPath, taskBoard: opts.taskBoard });
  if (!taskAuth.ok) {
    const status = 'DENIED_TASK_AUTHORITY';
    const result = { ok:false, status, reason: taskAuth.reason, ...base };
    if (store) store.markFinal(req.request_id, status, { reason: taskAuth.reason });
    if (auditPath) appendAudit(auditPath, { ...result, decision:status });
    return result;
  }

  seen.add(req.request_id);
  const cls = v.class;
  if (cls === CLASS.D) {
    const result = { ok:false, status:'DENIED_PROHIBITED', reason:v.reason, ...base };
    if (store) store.markFinal(req.request_id, result.status, { reason:result.reason });
    if (auditPath) appendAudit(auditPath, { ...result, decision:result.status });
    return result;
  }
  if (cls === CLASS.C) {
    const result = { ok:false, status:'OWNER_APPROVAL_REQUIRED', reason:v.reason, ...base };
    if (store) store.markFinal(req.request_id, result.status, { reason:result.reason });
    if (auditPath) appendAudit(auditPath, { ...result, decision:result.status });
    return result;
  }
  if (cls === CLASS.B) {
    const result = { ok:false, status:'DENIED_GATEWAY_HELPER_NOT_CONFIGURED', reason:'Exact sudo helper/policy not configured; CLASS C approval required before any privileged execution', ...base };
    if (store) store.markFinal(req.request_id, result.status, { reason:result.reason });
    if (auditPath) appendAudit(auditPath, { ...result, decision:result.status });
    return result;
  }

  // CLASS A - mark pending before execution for crash safety
  if (store) {
    const p = store.markPending(req, { requester:req.requester_agent });
    if (!p.ok) {
      const status = p.existing?.status === 'PENDING' ? 'DENIED_PREVIOUS_PENDING_UNKNOWN' : 'DENIED_DUPLICATE';
      const result = { ok:false, status, reason:p.reason, ...base };
      if (auditPath) appendAudit(auditPath, { ...result, decision:status });
      return result;
    }
  }
  const exec = executeAllowed(v.command, req);
  const finalStatus = exec.ok ? 'EXECUTED' : 'FAILED';
  if (store) store.markFinal(req.request_id, finalStatus, { exitCode: exec.exitCode });
  const result = { ...base, ...exec, class:cls, decision: exec.ok ? 'ALLOWED_EXECUTED' : 'ALLOWED_EXECUTION_FAILED' };
  if (auditPath) appendAudit(auditPath, { ...result, sanitized_args: req.arguments });
  return result;
}

function readStdin() { return fs.readFileSync(0,'utf8'); }

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const get = (k) => { const i=args.indexOf(k); return i>=0 ? args[i+1] : null; };
  const reqPath = get('--request');
  const auditPath = get('--audit');
  const raw = reqPath ? fs.readFileSync(reqPath,'utf8') : readStdin();
  const req = JSON.parse(raw);
  const res = handleRequest(req, { auditPath });
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  process.exit(res.ok ? 0 : 1);
}
