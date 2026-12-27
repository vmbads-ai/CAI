import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { OwnerAuth } from './owner-auth.mjs';
import { OwnerSessionStore } from './session-authority.mjs';
import { CommandAuthorityStore } from './command-authority.mjs';
import { ownerExecuteCommand } from './owner-gateway.mjs';

export function buildRuntime({ rootDir, keyPath, ledgerPath=null, taskBoard=null }) {
  const stateDir = path.join(rootDir, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const auth = new OwnerAuth({
    keyPath,
    auditPath: path.join(stateDir, 'owner-audit.jsonl'),
    replayStorePath: path.join(stateDir, 'owner-replay.jsonl'),
  });
  const sessions = new OwnerSessionStore(path.join(stateDir, 'sessions.json'), { bootId: process.env.CPEA_BOOT_ID || `rt-${process.pid}-${Date.now()}`, autoRestoreAfterRestart: false });
  const commands = new CommandAuthorityStore(path.join(stateDir, 'command-tokens.json'));
  return { rootDir, stateDir, auth, sessions, commands, ledgerPath, taskBoard };
}

export function handleOwnerCommand(rt, input) {
  // input: { command: '/owner session start', signature:{body,signature}, gatewayRequest?, gatewayOpts?, impact?, ownerConfirmation? }
  const cmd = String(input.command || '').trim();
  const sig = input.signature;
  if (!sig) return { ok:false, status:'DENIED_OWNER_AUTH', reason:'MISSING_SIGNATURE' };

  if (cmd === '/owner session start') {
    const v = rt.auth.verify(sig, { purpose:'OWNER_SESSION_START' });
    if (!v.ok) return { ok:false, status:'DENIED_OWNER_AUTH', reason:v.reason };
    const session = rt.sessions.create({ ownerIdentity: v.body.owner || 'owner', deviceScope: v.body.device_scope || ['MACBOX','TVBOX','REDBOX'], authorizedScope: v.body.authorized_scope || ['L4_PROJECT','L3_GATEWAY'] });
    rt.auth.audit({event:'OWNER_SESSION_START',owner:v.body.owner,session_id:session.session_id});
    return { ok:true, status:'SESSION_STARTED', session };
  }

  if (cmd === '/owner session status') {
    const v = rt.auth.verify(sig, { purpose:'OWNER_SESSION_STATUS' });
    if (!v.ok) return { ok:false, status:'DENIED_OWNER_AUTH', reason:v.reason };
    const sessionId = v.body.session_id || input.sessionId;
    const st = rt.sessions.status(sessionId);
    return st.ok ? { ok:true, status:'SESSION_STATUS', session: st.session } : { ok:false, status:'SESSION_NOT_FOUND', reason: st.reason };
  }

  if (cmd === '/owner session end') {
    const v = rt.auth.verify(sig, { purpose:'OWNER_SESSION_END' });
    if (!v.ok) return { ok:false, status:'DENIED_OWNER_AUTH', reason:v.reason };
    const sessionId = v.body.session_id || input.sessionId;
    const r = rt.sessions.end(sessionId, 'OWNER_END');
    if (r.ok) rt.auth.audit({event:'OWNER_SESSION_END',owner:v.body.owner,session_id:sessionId});
    return r.ok ? { ok:true, status:'SESSION_ENDED', session:r.session } : { ok:false, status:'SESSION_END_FAILED', reason:r.reason };
  }

  if (cmd === '/owner revoke') {
    const v = rt.auth.verify(sig, { purpose:'OWNER_REVOKE' });
    if (!v.ok) return { ok:false, status:'DENIED_OWNER_AUTH', reason:v.reason };
    const sessionId = v.body.session_id || input.sessionId || 'ALL_ACTIVE';
    const r = rt.sessions.revoke(sessionId, 'OWNER_REVOKE');
    if (r.ok) rt.auth.audit({event:'OWNER_REVOKE',owner:v.body.owner,session_id:sessionId});
    return r.ok ? { ok:true, status:'REVOKED', result:r } : { ok:false, status:'REVOKE_FAILED', reason:r.reason };
  }

  if (cmd.startsWith('/owner execute')) {
    const commandText = cmd.slice('/owner execute'.length).trim() || vBodyString(sig, 'command');
    // verify with purpose OWNER_COMMAND
    const v = rt.auth.verify(sig, { purpose:'OWNER_COMMAND' });
    if (!v.ok) return { ok:false, status:'DENIED_OWNER_AUTH', reason:v.reason };
    const sessionId = v.body.session_id || input.sessionId || null;
    const gwReq = input.gatewayRequest;
    if (!gwReq) return { ok:false, status:'DENIED_INVALID', reason:'MISSING_GATEWAY_REQUEST' };
    const gwOpts = { ...(input.gatewayOpts||{}), ledgerPath: rt.ledgerPath, taskBoard: rt.taskBoard };
    return ownerExecuteCommand({
      auth: rt.auth,
      commandTokenStore: rt.commands,
      sessionStore: rt.sessions,
      ownerSignature: sig,
      purpose: 'OWNER_COMMAND',
      command: commandText,
      gatewayRequest: gwReq,
      gatewayOpts: gwOpts,
      sessionId,
      impact: input.impact,
      ownerConfirmation: input.ownerConfirmation,
      preVerified: v,
    });
  }

  return { ok:false, status:'DENIED_UNKNOWN_COMMAND', reason:'UNSUPPORTED_OWNER_COMMAND' };
}

function vBodyString(sig, key){ return sig?.body && typeof sig.body[key]==='string' ? sig.body[key] : ''; }
