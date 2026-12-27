/**
 * CAI TUI plugin (workspace module) — OFFICIAL TUI PLUGIN SURFACE.
 * Activation: command palette / keymap command (api.command.register).
 * Flow: start one-shot localhost auth session -> open browser -> Passkey/Cancel -> DENY by default.
 *
 * No ALLOW. No verifier/credential store. No broker bypass. No daemon.
 */
import { startOneShotAuthServer, openInBrowser } from './one-shot-auth-session.mjs';

function makeDemoRequest(meta = {}) {
  return {
    requestId: `req_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`,
    actionId: 'dispatch.task',
    taskId: meta.taskId || 'TASK-DEMO',
    resource: meta.taskId || 'TASK-DEMO',
    sessionId: meta.sessionID || 'NO_SESSION',
    workspaceId: meta.workspaceId || process.cwd(),
    requesterId: 'owner',
    policyVersion: 'UNSPECIFIED',
    paramsFingerprint: null,
    reason: 'CAI authorize (fail-closed demo)',
  };
}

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

function notify(api, level, title, message) {
  // Primary completion signal is the resolved app.done result (no Toast dependency).
  try {
    const msg = `[${title}] ${message}`;
    if (typeof api?.app?.log === 'function') api.app.log({ service: 'cai-authorize', level, message: msg });
    else if (typeof api?.client?.app?.log === 'function') api.client.app.log({ body: { service: 'cai-authorize', level, message: msg } });
  } catch {}
  // Toast is supplemental UX only.
  try { api?.ui?.toast?.({ variant: level === 'error' ? 'error' : 'warning', title, message, duration: 8000 }); } catch {}
}

export default {
  id: 'cai-authorize',
  tui: async (api, options, meta) => {
    const unregister = api.command?.register?.(() => [{
      title: 'CAI: Authorize (Passkey)',
      value: 'cai.authorize',
      description: 'Open one-shot localhost Passkey authorization (DENY unless approved verifier configured)',
      category: 'CAI',
      keybind: 'ctrl+alt+a',
      slash: { name: 'cai-authorize', aliases: ['authorize'] },
      onSelect: async () => {
        const request = makeDemoRequest({ workspaceId: api.app?.cwd?.() || process.cwd() });
        let app;
        try {
          app = await startOneShotAuthServer({
            request,
            ttlMs: 120000,
            rpId: 'localhost',
            expectedOrigin: null,
            allowCredentials: [],
            verifierMode: 'DENY_NOT_VERIFIED_NO_CREDENTIAL_STORE',
          });
          notify(api, 'warn', 'CAI Authorization', `Auth session opened (fail-closed). ${app.url}`);
          await openInBrowser(app.url);
          const result = normalizeResult(await app.done);
          notify(api, 'warn', 'CAI Authorization Result', `${result.status}: ${result.reason}`);
          return result;
        } catch (e) {
          try { app?.server?.close(); } catch {}
          notify(api, 'error', 'CAI Authorization Error', String(e?.message || e));
          return { event: 'AUTH_SESSION_FINISHED', status: 'DENIED', decision: 'DENY', reason: 'CLI_ERROR' };
        }
      },
    }]) || (() => {});

    return () => { try { unregister(); } catch {} };
  },
};
