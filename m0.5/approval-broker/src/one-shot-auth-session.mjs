import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWebAuthnSessionAdapter, createChallengeStore, normalizeSessionRequest } from './webauthn-session-adapter.mjs';

const MAX_BODY = 32 * 1024;
const SESSION_TTL_MS = 120_000;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}
function randomId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}
function timingSafeEq(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}
function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}
async function readJson(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function isLoopback(remoteAddress) {
  return LOOPBACK.has(String(remoteAddress || ''));
}

function htmlPage() {
  // Bounded static UI. No secrets. No external assets.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>CAI Owner Authorization</title>
<style>
 body{font-family:system-ui,-apple-system,sans-serif;margin:24px;max-width:860px;line-height:1.4;background:#111;color:#eee}
 .card{background:#1b1b1b;border:1px solid #333;border-radius:10px;padding:16px;margin:12px 0}
 .k{color:#aaa;width:180px;display:inline-block}
 .warn{color:#ffcc66}
 .bad{color:#ff8a8a}
 .ok{color:#8dffb0}
 button{padding:10px 16px;border-radius:8px;border:1px solid #555;background:#2a2a2a;color:#eee;cursor:pointer;margin-right:8px}
 button.primary{background:#1f5f3a;border-color:#2f8f5a}
 button:disabled{opacity:.5;cursor:not-allowed}
 pre{white-space:pre-wrap;word-break:break-word;background:#0f0f0f;padding:10px;border-radius:8px}
</style></head><body>
<h1>CAI Owner Authorization</h1>
<p class="warn">Fail-closed: no real ALLOW is granted unless an approved WebAuthn verifier + credential store is configured. Missing/invalid proof = DENY.</p>
<div class="card" id="info">Loading...</div>
<div class="card">
  <button id="passkey" class="primary">Passkey</button>
  <button id="cancel">Cancel</button>
  <p id="status">Status: <b>PENDING</b></p>
  <pre id="detail"></pre>
</div>
<script>
const sid = new URLSearchParams(location.search).get('sid') || '';
const statusEl = document.getElementById('status');
const detailEl = document.getElementById('detail');
const infoEl = document.getElementById('info');
const passkeyBtn = document.getElementById('passkey');
const cancelBtn = document.getElementById('cancel');
let session = null;

function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
function setStatus(text, cls){ statusEl.innerHTML = 'Status: <b class="'+(cls||'')+'">'+esc(text)+'</b>'; }
function setDetail(obj){ detailEl.textContent = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2); }

async function load(){
  const r = await fetch('/session?sid='+encodeURIComponent(sid), {cache:'no-store'});
  const j = await r.json();
  if(!r.ok){ setStatus('DENIED','bad'); setDetail(j); passkeyBtn.disabled=true; return; }
  session = j;
  infoEl.innerHTML =
    '<div><span class="k">Request</span>'+esc(j.requestId)+'</div>'+
    '<div><span class="k">Action</span>'+esc(j.actionId)+'</div>'+
    '<div><span class="k">Workspace</span>'+esc(j.workspaceId||'(none)')+'</div>'+
    '<div><span class="k">Session</span>'+esc(j.boundSessionId||'(none)')+'</div>'+
    '<div><span class="k">Scope/Resource</span>'+esc(j.resource||'(none)')+'</div>'+
    '<div><span class="k">Expires</span>'+esc(j.expiresAt)+'</div>'+
    '<div><span class="k">Verifier</span>'+esc(j.verifierMode)+'</div>';
  setStatus(j.status,'warn');
  setDetail({note:'Passkey will request a browser assertion if supported, but server will DENY unless an approved verifier+credential store is configured.'});
}
function b64urlToBuf(s){
  s = String(s).replace(/-/g,'+').replace(/_/g,'/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length%4)) : '';
  const bin = atob(s+pad); const out = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i); return out.buffer;
}
function bufToB64url(buf){
  const bytes = new Uint8Array(buf); let bin='';
  for(const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
}
async function doPasskey(){
  if(!session) return;
  passkeyBtn.disabled = true; cancelBtn.disabled = true;
  setStatus('PENDING','warn');
  try {
    if(!window.PublicKeyCredential) {
      setStatus('DENIED','bad');
      setDetail({reason:'WEBAUTHN_UNAVAILABLE'});
      await fetch('/cancel?sid='+encodeURIComponent(sid), {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({reason:'WEBAUTHN_UNAVAILABLE'})});
      return;
    }
    const publicKey = {
      challenge: b64urlToBuf(session.challenge),
      timeout: Math.max(10000, Math.min(60000, session.ttlMs || 60000)),
      rpId: session.rpId,
      userVerification: 'required',
      allowCredentials: Array.isArray(session.allowCredentials) ? session.allowCredentials.map(id => ({type:'public-key', id: b64urlToBuf(id)})) : [],
    };
    const cred = await navigator.credentials.get({ publicKey });
    if(!cred) throw new Error('NO_CREDENTIAL');
    const payload = {
      sid,
      requestId: session.requestId,
      type: cred.type,
      id: cred.id,
      rawId: bufToB64url(cred.rawId),
      response: {
        clientDataJSON: bufToB64url(cred.response.clientDataJSON),
        authenticatorData: bufToB64url(cred.response.authenticatorData),
        signature: bufToB64url(cred.response.signature),
        userHandle: cred.response.userHandle ? bufToB64url(cred.response.userHandle) : null,
      }
    };
    const r = await fetch('/verify?sid='+encodeURIComponent(sid), {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(payload)});
    const j = await r.json();
    if(j && (j.status === 'VERIFIED_NOT_ACTIVATED' || j.verified === true)){
      setStatus(j.status || 'VERIFIED_NOT_ACTIVATED','ok'); setDetail(j);
    } else {
      setStatus(j.status || j.decision || 'DENIED','bad'); setDetail(j);
    }
  } catch (e) {
    setStatus('DENIED','bad'); setDetail({reason:'WEBAUTHN_ERROR', error:String(e && e.message || e)});
    try { await fetch('/cancel?sid='+encodeURIComponent(sid), {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({reason:'WEBAUTHN_ERROR'})}); } catch {}
  }
}
passkeyBtn.addEventListener('click', doPasskey);
cancelBtn.addEventListener('click', async () => {
  passkeyBtn.disabled=true; cancelBtn.disabled=true;
  try {
    const r = await fetch('/cancel?sid='+encodeURIComponent(sid), {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({reason:'USER_CANCEL'})});
    const j = await r.json(); setStatus(j.status||'DENIED','bad'); setDetail(j);
  } catch(e) { setStatus('DENIED','bad'); setDetail({reason:'CANCEL_FAILED', error:String(e&&e.message||e)}); }
});
load().catch(e => { setStatus('DENIED','bad'); setDetail({reason:'LOAD_FAILED', error:String(e&&e.message||e)}); });
</script></body></html>`;
}

function makeRequestSnapshot(request = {}) {
  const nowIso = new Date().toISOString();
  return {
    requestId: typeof request.requestId === 'string' ? request.requestId : randomId('req'),
    actionId: typeof request.actionId === 'string' ? request.actionId : 'unknown.action',
    taskId: request.taskId || null,
    sessionId: request.sessionId || null,
    workspaceId: request.workspaceId || null,
    requesterId: request.requesterId || null,
    policyVersion: request.policyVersion || null,
    paramsFingerprint: typeof request.paramsFingerprint === 'string' ? request.paramsFingerprint : null,
    issuedAt: typeof request.issuedAt === 'string' ? request.issuedAt : nowIso,
    expiresAt: typeof request.expiresAt === 'string' ? request.expiresAt : null,
    resource: request.resource || request.taskId || request.actionId || null,
    reason: request.reason || null,
  };
}

export function createOneShotAuthSession({
  request,
  ttlMs = SESSION_TTL_MS,
  rpId = 'localhost',
  expectedOrigin = null,
  allowCredentials = [],
  verifierMode = 'DENY_NOT_VERIFIED_NO_CREDENTIAL_STORE',
  now = () => Date.now(),
} = {}) {
  const sid = randomId('sid');
  const reqSnap = makeRequestSnapshot(request);
  const issuedAt = now();
  const expiresAt = issuedAt + Math.max(5_000, Math.min(ttlMs, SESSION_TTL_MS));
  const challengeValue = b64url(crypto.randomBytes(32));
  const challengeId = randomId('chal');
  const requestSnapshot = {
    requestId: reqSnap.requestId,
    actionId: reqSnap.actionId,
    workspaceId: reqSnap.workspaceId || null,
    sessionId: reqSnap.sessionId || null,
    requesterId: reqSnap.requesterId || null,
    policyVersion: reqSnap.policyVersion || null,
    issuedAt: new Date(issuedAt).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    paramsFingerprint: reqSnap.paramsFingerprint || reqSnap.actionId,
  };
  const norm = normalizeSessionRequest(requestSnapshot);
  return {
    sid,
    status: 'PENDING',
    consumed: false,
    decision: null,
    reason: null,
    requestId: reqSnap.requestId,
    actionId: reqSnap.actionId,
    resource: reqSnap.resource,
    boundSessionId: reqSnap.sessionId,
    workspaceId: reqSnap.workspaceId,
    requesterId: reqSnap.requesterId,
    policyVersion: reqSnap.policyVersion,
    createdAt: issuedAt,
    expiresAt,
    ttlMs: expiresAt - issuedAt,
    challenge: challengeValue,
    challengeId,
    challengeValue,
    requestFingerprint: norm.ok ? norm.requestFingerprint : null,
    requestSnapshot,
    rpId,
    expectedOrigin,
    allowCredentials,
    verifierMode,
  };
}

export function evaluateOneShotSession(session, { now = () => Date.now() } = {}) {
  if (!session) return { ok: false, status: 'DENIED', reason: 'SESSION_NOT_FOUND' };
  if (session.consumed) return { ok: false, status: session.status || 'DENIED', reason: session.reason || 'REPLAYED' };
  if (now() >= session.expiresAt) return { ok: false, status: 'DENIED', reason: 'EXPIRED' };
  if (!session.requestId || !session.actionId || !session.challenge || !session.sid) return { ok: false, status: 'DENIED', reason: 'SESSION_INVALID' };
  return { ok: true, status: 'PENDING' };
}

function resultBase(session, { status, decision = 'DENY', reason = null, verified = false, extra = {} }) {
  return {
    sid: session.sid,
    requestId: session.requestId,
    actionId: session.actionId,
    status,
    decision,
    reason,
    verified,
    auditRef: session.sid,
    execution: null,
    ...extra,
  };
}

export async function startOneShotAuthServer({
  request,
  ttlMs = SESSION_TTL_MS,
  rpId = 'localhost',
  expectedOrigin = null,
  allowCredentials = [],
  verifierMode = 'DENY_NOT_VERIFIED_NO_CREDENTIAL_STORE',
  verifier = null,
  authAdapter = null,
  challengeStore: providedChallengeStore = null,
  auditSink = null,
  auditRequired = false,
  handoffBroker = null,
  now = () => Date.now(),
} = {}) {
  const session = createOneShotAuthSession({ request, ttlMs, rpId, expectedOrigin, allowCredentials, verifierMode, now });
  let timer = null;
  let doneResolve;
  const done = new Promise((resolve) => { doneResolve = resolve; });
  const challengeStore = providedChallengeStore || createChallengeStore();
  const reg = challengeStore.register({
    challengeId: session.challengeId,
    requestFingerprint: session.requestFingerprint,
    expiresAt: new Date(session.expiresAt).toISOString(),
  });
  let startupFailure = null;
  if (!reg.ok) {
    session.consumed = true;
    session.status = 'DENIED';
    session.decision = 'DENY';
    session.reason = 'CHALLENGE_REGISTRATION_FAILED';
    startupFailure = resultBase(session, { status: 'DENIED', decision: 'DENY', reason: 'CHALLENGE_REGISTRATION_FAILED', verified: false });
    session.result = startupFailure;
  }

  const adapter = authAdapter || ((verifierMode !== 'DENY_NOT_VERIFIED_NO_CREDENTIAL_STORE' && expectedOrigin && (request?.credentialStorePath || process.env.CAI_OWNER_CREDENTIAL_STORE))
    ? createWebAuthnSessionAdapter({
        credentialStorePath: request?.credentialStorePath || process.env.CAI_OWNER_CREDENTIAL_STORE,
        expectedRpId: rpId,
        expectedOrigin,
        requireUserVerification: true,
        now,
        challengeStore,
        auditSink,
        auditRequired,
      })
    : null);

  function finish(result) {
    if (session.consumed) return session.result;
    session.consumed = true;
    session.status = result.status || (result.decision === 'ALLOW' ? 'ALLOWED' : 'DENIED');
    session.decision = result.decision || 'DENY';
    session.reason = result.reason || null;
    session.result = resultBase(session, {
      status: session.status,
      decision: session.decision,
      reason: session.reason,
      verified: result.verified === true,
      extra: result.extra || {},
    });
    clearTimeout(timer);
    doneResolve(session.result);
    // Close after response flush.
    setTimeout(() => { try { server.close(); } catch {} }, 50);
    return session.result;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (!isLoopback(req.socket.remoteAddress)) {
        return json(res, 403, { status: 'DENIED', decision: 'DENY', reason: 'LOOPBACK_ONLY' });
      }
      const sid = url.searchParams.get('sid') || '';
      if (req.method === 'GET' && url.pathname === '/') {
        const page = htmlPage();
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': Buffer.byteLength(page),
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
          'x-content-type-options': 'nosniff',
        });
        return res.end(page);
      }
      if (req.method === 'GET' && url.pathname === '/session') {
        if (!timingSafeEq(sid, session.sid)) return json(res, 404, { status: 'DENIED', decision: 'DENY', reason: 'SESSION_NOT_FOUND' });
        const check = evaluateOneShotSession(session, { now });
        if (!check.ok) return json(res, 410, finish({ status: 'DENIED', decision: 'DENY', reason: check.reason }));
        return json(res, 200, {
          sid: session.sid,
          status: session.status,
          requestId: session.requestId,
          actionId: session.actionId,
          resource: session.resource,
          boundSessionId: session.boundSessionId,
          workspaceId: session.workspaceId,
          requesterId: session.requesterId,
          policyVersion: session.policyVersion,
          challenge: session.challenge,
          challengeId: session.challengeId,
          rpId: session.rpId,
          allowCredentials: session.allowCredentials,
          verifierMode: session.verifierMode,
          expiresAt: new Date(session.expiresAt).toISOString(),
          ttlMs: session.ttlMs,
        });
      }
      if (req.method === 'POST' && url.pathname === '/cancel') {
        if (!timingSafeEq(sid, session.sid)) return json(res, 404, { status: 'DENIED', decision: 'DENY', reason: 'SESSION_NOT_FOUND' });
        const check = evaluateOneShotSession(session, { now });
        if (!check.ok) return json(res, 410, { ...session.result, ...(session.result ? {} : { status: 'DENIED', decision: 'DENY', reason: check.reason }) });
        const body = await readJson(req).catch(() => ({}));
        const reason = body.reason === 'WEBAUTHN_UNAVAILABLE' ? 'WEBAUTHN_UNAVAILABLE' : (body.reason === 'WEBAUTHN_ERROR' ? 'WEBAUTHN_ERROR' : 'USER_CANCEL');
        return json(res, 200, finish({ status: body.reason === 'WEBAUTHN_ERROR' ? 'DENIED' : 'CANCELLED', decision: 'DENY', reason }));
      }
      if (req.method === 'POST' && url.pathname === '/verify') {
        if (!timingSafeEq(sid, session.sid)) return json(res, 404, { status: 'DENIED', decision: 'DENY', reason: 'SESSION_NOT_FOUND' });
        const check = evaluateOneShotSession(session, { now });
        if (!check.ok) return json(res, 410, finish({ status: 'DENIED', decision: 'DENY', reason: check.reason }));
        let body;
        try { body = await readJson(req); } catch (e) {
          return json(res, 400, finish({ status: 'DENIED', decision: 'DENY', reason: 'INVALID_BODY' }));
        }
        // Binding checks (fail-closed).
        if (!body || !timingSafeEq(body.sid || '', session.sid) || !timingSafeEq(body.requestId || '', session.requestId)) {
          return json(res, 400, finish({ status: 'DENIED', decision: 'DENY', reason: 'BINDING_MISMATCH' }));
        }
        // Reject caller-supplied decision/verified/ALLOW fields.
        if ('decision' in body || 'verified' in body || 'ALLOW' in body || 'approved' in body || body.status === 'VERIFIED' || body.status === 'ALLOW') {
          return json(res, 400, finish({ status: 'DENIED', decision: 'DENY', reason: 'CALLER_SUPPLIED_DECISION_FORBIDDEN' }));
        }
        if (session.requestFingerprint == null) {
          return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: 'REQUEST_BINDING_INVALID' }));
        }

        // Preferred path: C2-1 adapter (server-side real verification). Never returns ALLOW.
        if (adapter && typeof adapter.verifySessionAssertion === 'function') {
          let v;
          try {
            v = await adapter.verifySessionAssertion({
              request: session.requestSnapshot,
              challenge: { challengeId: session.challengeId, challengeValue: session.challengeValue },
              assertion: body,
            });
          } catch (e) {
            return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: 'VERIFIER_ERROR' }));
          }
          if (v && v.verified === true) {
            // Terminal success label is VERIFIED_NOT_ACTIVATED. Still DENY / no activation / no dispatch.
            let handoff = null;
            if (handoffBroker && typeof handoffBroker.registerTrustedHandoff === 'function') {
              try {
                handoff = await handoffBroker.registerTrustedHandoff({
                  requestId: session.requestSnapshot.requestId,
                  actionId: session.requestSnapshot.actionId,
                  paramsFingerprint: session.requestSnapshot.paramsFingerprint,
                  workspaceId: session.requestSnapshot.workspaceId,
                  sessionId: session.requestSnapshot.sessionId,
                  requesterId: session.requestSnapshot.requesterId,
                  policyVersion: session.requestSnapshot.policyVersion,
                  issuedAt: session.requestSnapshot.issuedAt,
                  expiresAt: session.requestSnapshot.expiresAt,
                  challengeId: session.challengeId,
                  requestFingerprint: session.requestFingerprint,
                  source: { sessionSid: session.sid, verifiedBy: 'c2-1-adapter' },
                  credential_id: v.credential_id || null,
                  owner_ref: v.owner_ref || null,
                });
              } catch (e) {
                return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: 'HANDOFF_REGISTRATION_FAILED', verified: false }));
              }
              if (!handoff || handoff.ok !== true) {
                return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: handoff?.reason || 'HANDOFF_REGISTRATION_FAILED', verified: false }));
              }
            }
            return json(res, 200, finish({ status: 'VERIFIED_NOT_ACTIVATED', decision: 'DENY', reason: 'VERIFIED_NOT_ACTIVATED', verified: true, extra: { credential_id: v.credential_id || null, handoffId: handoff?.handoffId || null } }));
          }
          return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: v?.reason || 'DENIED', verified: false }));
        }

        // Legacy fallback: no approved verifier/credential store => fail-closed. NEVER ALLOW.
        if (typeof verifier !== 'function') {
          return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: 'PASSKEY_VERIFIER_NOT_CONFIGURED' }));
        }
        // Even with a verifier injected, only an explicit DENY/ALLOW object is accepted.
        let v;
        try { v = await verifier({ session, body }); }
        catch (e) { return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: 'VERIFIER_ERROR' })); }
        if (!v || v.decision !== 'ALLOW') {
          return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: v?.reason || 'DENIED' }));
        }
        // ALLOW is intentionally unreachable in Phase 1 (no approved verifier/credential store).
        return json(res, 200, finish({ status: 'DENIED', decision: 'DENY', reason: 'ALLOW_NOT_AUTHORIZED_IN_PHASE_1' }));
      }
      return json(res, 404, { status: 'DENIED', decision: 'DENY', reason: 'NOT_FOUND' });
    } catch (e) {
      return json(res, 500, { status: 'DENIED', decision: 'DENY', reason: 'INTERNAL_ERROR' });
    }
  });

  server.on('error', (e) => {
    if (!session.consumed) finish({ status: 'DENIED', decision: 'DENY', reason: 'SERVER_ERROR' });
  });

  await new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve());
    server.on('error', reject);
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/?sid=${encodeURIComponent(session.sid)}`;
  if (startupFailure) {
    clearTimeout(timer);
    try { doneResolve(startupFailure); } catch {}
    setTimeout(() => { try { server.close(); } catch {} }, 0);
    return { server, session, url, done, close: () => startupFailure };
  }
  timer = setTimeout(() => finish({ status: 'EXPIRED', decision: 'DENY', reason: 'TIMEOUT' }), session.ttlMs);
  if (typeof timer.unref === 'function') timer.unref();

  return { server, session, url, done, close: () => finish({ status: 'DENIED', decision: 'DENY', reason: 'CLOSED' }) };
}

export async function openInBrowser(url) {
  const { spawn } = await import('node:child_process');
  const cmd = process.platform === 'darwin' ? 'open' : (process.platform === 'win32' ? 'cmd' : 'xdg-open');
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, cmd };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
