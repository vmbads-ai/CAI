import fs from 'node:fs';
import path from 'node:path';
import { handleRequest } from '../../cpea-v2/privileged-gateway/gateway.mjs';
import { assessImpact } from './impact-warning.mjs';

export function ownerExecuteCommand({
  auth, commandTokenStore, sessionStore,
  ownerSignature, // {body,signature}
  purpose='OWNER_COMMAND',
  command,
  gatewayRequest,
  gatewayOpts={},
  sessionId=null,
  impact=null,
  ownerConfirmation=null,
  preVerified=null,
}) {
  // 1. verify owner (or accept pre-verified to avoid replay double-consume)
  const v = preVerified && preVerified.ok ? preVerified : auth.verify(ownerSignature, { purpose });
  if (!v.ok) return { ok:false, status:'DENIED_OWNER_AUTH', reason:v.reason };

  // 2. session or command token
  let session = null;
  let cmdToken = null;
  if (sessionId) {
    const ss = sessionStore.assertActive(sessionId);
    if (!ss.ok) return { ok:false, status:'DENIED_SESSION', reason:ss.reason };
    session = ss.session;
  } else if (ownerSignature.body.command_token_id) {
    cmdToken = { id: ownerSignature.body.command_token_id };
  } else {
    return { ok:false, status:'DENIED_NO_AUTHORITY', reason:'COMMAND_TOKEN_OR_SESSION_REQUIRED' };
  }

  // 3. impact assessment
  const imp = assessImpact(impact || { description: String(command||''), device: gatewayRequest?.device || 'MACBOX' });
  if (imp.requiresOwnerConfirmation) {
    const conf = ownerConfirmation || ownerSignature.body.confirmation;
    if (!conf || conf.level !== imp.level || conf.request_id !== gatewayRequest?.request_id) {
      return { ok:false, status:'OWNER_CONFIRMATION_REQUIRED', impact:imp };
    }
  }

  // 4. consume command token if used (single use)
  if (cmdToken) {
    const consumed = commandTokenStore.consume(cmdToken.id, { requestId: gatewayRequest?.request_id });
    if (!consumed.ok) return { ok:false, status:'DENIED_COMMAND_TOKEN', reason:consumed.reason };
  }

  // 5. pass through gateway (mandatory TaskBoard/R77/dedup/audit inside)
  const res = handleRequest(gatewayRequest, gatewayOpts);
  auth.audit({event:'OWNER_COMMAND_EXECUTED',owner:v.body.owner,session_id:sessionId,request_id:gatewayRequest?.request_id,status:res.status,ok:res.ok});
  return { ok: res.ok, status: res.status, impact: imp, session_id: sessionId, result: res };
}
