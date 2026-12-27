import fs from 'node:fs';
import path from 'node:path';
import { getCommand, classifyRequest, validateArgs, isProhibitedRequest, CLASS } from './policy.mjs';

const REQUIRED = ['request_id','requester_agent','task_id','operation_id','command_id','arguments','working_directory','requested_scope','impact_class','timeout','worker_identity','lease_id','fencing_token'];

export function validateRequest(req, { seenRequestIds=new Set(), nowMs=Date.now() } = {}) {
  const errors = [];
  if (!req || typeof req !== 'object' || Array.isArray(req)) return { ok:false, errors:['BAD_REQUEST'], class:CLASS.D };
  for (const k of REQUIRED) if (!(k in req)) errors.push(`MISSING:${k}`);
  if (errors.length) return { ok:false, errors, class:CLASS.D };

  if (typeof req.request_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(req.request_id)) errors.push('BAD:request_id');
  if (typeof req.requester_agent !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(req.requester_agent)) errors.push('BAD:requester_agent');
  if (typeof req.task_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(req.task_id)) errors.push('BAD:task_id');
  if (typeof req.operation_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(req.operation_id)) errors.push('BAD:operation_id');
  if (typeof req.command_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(req.command_id)) errors.push('BAD:command_id');
  if (!Array.isArray(req.arguments)) errors.push('BAD:arguments');
  if (typeof req.working_directory !== 'string' || !path.isAbsolute(req.working_directory)) errors.push('BAD:working_directory');
  if (typeof req.requested_scope !== 'string') errors.push('BAD:requested_scope');
  if (typeof req.impact_class !== 'string') errors.push('BAD:impact_class');
  if (!Number.isFinite(req.timeout) || req.timeout <= 0 || req.timeout > 120000) errors.push('BAD:timeout');
  if (typeof req.worker_identity !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(req.worker_identity)) errors.push('BAD:worker_identity');
  if (typeof req.lease_id !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(req.lease_id)) errors.push('BAD:lease_id');
  if (!Number.isFinite(Number(req.fencing_token)) || Number(req.fencing_token) < 0) errors.push('BAD:fencing_token');

  if (seenRequestIds.has(req.request_id)) errors.push('DUPLICATE:request_id');
  if (req.expiry_at) {
    const exp = Date.parse(req.expiry_at);
    if (!Number.isFinite(exp) || exp <= nowMs) errors.push('EXPIRED:authorization');
  }

  if (isProhibitedRequest(req)) errors.push('PROHIBITED_PATTERN');

  const cmd = getCommand(req.command_id);
  const cls = classifyRequest(req);
  if (cmd) {
    const av = validateArgs(cmd, req.arguments);
    if (!av.ok) errors.push(`ARGS:${av.reason}`);
    if (cmd.requireCwdPrefix) {
      const prefix = path.resolve(String(cmd.requireCwdPrefix));
      const wd = path.resolve(req.working_directory);
      if (!(wd === prefix || wd.startsWith(prefix + path.sep))) errors.push('CWD_OUT_OF_SCOPE');
    }
  }

  // path traversal in arguments
  for (const a of (req.arguments || [])) {
    if (typeof a === 'string' && (a.includes('..') || a.includes('\0'))) errors.push('PATH_TRAVERSAL_OR_NULL');
  }

  return { ok: errors.length === 0, errors, class: cls.class, reason: cls.reason, command: cmd };
}
