#!/usr/bin/env node
import { startOneShotAuthServer, openInBrowser } from './one-shot-auth-session.mjs';

function arg(name, def = null) {
  const i = process.argv.indexOf(name);
  if (i === -1) return def;
  return process.argv[i + 1] ?? def;
}
const has = (name) => process.argv.includes(name);

function normalizeResult(result = {}) {
  const reason = result.reason || 'UNKNOWN';
  const rawStatus = String(result.status || '').toUpperCase();
  const isCancel = reason === 'USER_CANCEL' || rawStatus === 'CANCELLED' || rawStatus === 'CANCELED';
  const isTimeout = reason === 'TIMEOUT' || rawStatus === 'EXPIRED' || rawStatus === 'TIMEOUT';
  return {
    event: 'AUTH_SESSION_FINISHED',
    status: 'DENIED',
    decision: 'DENY',
    reason: isCancel ? 'USER_CANCEL' : (isTimeout ? 'TIMEOUT' : reason),
    sid: result.sid || null,
    requestId: result.requestId || null,
    actionId: result.actionId || null,
  };
}

let emitted = false;
function emitOnce(obj) {
  if (emitted) return;
  emitted = true;
  process.stdout.write(JSON.stringify(obj) + '\n');
}

try {
  const request = {
    requestId: `req_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`,
    actionId: arg('--action', 'dispatch.task'),
    taskId: arg('--task', 'TASK-MANUAL'),
    resource: arg('--task', 'TASK-MANUAL'),
    sessionId: arg('--session', 'NO_SESSION'),
    workspaceId: arg('--workspace', process.cwd()),
    requesterId: 'owner',
    policyVersion: arg('--policy-version', 'UNSPECIFIED'),
    paramsFingerprint: null,
    reason: 'CAI authorize (workspace slash command, fail-closed)',
  };

  const ttlMs = Number(arg('--ttl-ms', '120000'));
  const app = await startOneShotAuthServer({
    request,
    ttlMs,
    rpId: arg('--rp-id', 'localhost'),
    expectedOrigin: null,
    allowCredentials: [],
    verifierMode: 'DENY_NOT_VERIFIED_NO_CREDENTIAL_STORE',
  });

  console.log(JSON.stringify({ event: 'AUTH_SESSION_READY', url: app.url, sid: app.session.sid, requestId: request.requestId, actionId: request.actionId, workspaceId: request.workspaceId, expiresAt: new Date(app.session.expiresAt).toISOString() }));

  if (!has('--no-open')) {
    const opened = await openInBrowser(app.url);
    console.log(JSON.stringify({ event: 'BROWSER_OPEN', ...opened, url: app.url }));
  } else {
    console.log(JSON.stringify({ event: 'BROWSER_OPEN_SKIPPED' }));
  }

  const hardTimeoutMs = Math.max(5000, Math.min(Number.isFinite(ttlMs) ? ttlMs : 120000, 120000) + 2000);
  const timeoutResult = new Promise((resolve) => {
    const t = setTimeout(() => resolve({ status: 'EXPIRED', decision: 'DENY', reason: 'TIMEOUT', sid: app.session?.sid || null, requestId: request.requestId, actionId: request.actionId }), hardTimeoutMs);
    if (typeof t.unref === 'function') t.unref();
  });
  const result = await Promise.race([app.done, timeoutResult]);
  emitOnce(normalizeResult(result));
  // Exit 0: terminal DENY (including cancel/timeout) is expected fail-closed outcome.
  process.exit(0);
} catch (e) {
  const msg = String(e?.message || e);
  process.stderr.write(JSON.stringify({ event: 'AUTH_SESSION_ERROR', status: 'ERROR', decision: 'DENY', reason: 'CLI_ERROR', error: msg }) + '\n');
  process.exit(1);
}
