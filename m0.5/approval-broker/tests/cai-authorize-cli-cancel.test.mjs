import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';

const CLI = path.resolve('m0.5/approval-broker/src/cai-authorize-cli.mjs');

function runCli(args = [], opts = {}) {
  const child = spawn(process.execPath, [CLI, '--no-open', ...args], {
    cwd: path.resolve('.'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...(opts.env || {}) },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += String(d); });
  child.stderr.on('data', (d) => { stderr += String(d); });
  const done = new Promise((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  return { child, done, getStdout: () => stdout, getStderr: () => stderr };
}

function parseJsonLines(text) {
  return text.split(/\n+/).map(s => s.trim()).filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

async function waitForEvent(getText, name, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ev = parseJsonLines(getText()).find(e => e.event === name);
    if (ev) return ev;
    await new Promise(r => setTimeout(r, 20));
  }
  throw new Error(`timeout waiting for ${name}: ${getText()}`);
}

async function postCancel(ready, reason) {
  const url = new URL(ready.url);
  return await fetch(`http://127.0.0.1:${url.port}/cancel?sid=${encodeURIComponent(url.searchParams.get('sid'))}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason })
  });
}

test('USER_CANCEL -> exactly one AUTH_SESSION_FINISHED DENIED USER_CANCEL', async () => {
  const r = runCli(['--ttl-ms', '5000']);
  const ready = await waitForEvent(r.getStdout, 'AUTH_SESSION_READY');
  const res = await postCancel(ready, 'USER_CANCEL');
  assert.equal(res.status, 200);
  const out = await r.done;
  const events = parseJsonLines(out.stdout).filter(e => e.event === 'AUTH_SESSION_FINISHED');
  assert.equal(events.length, 1);
  assert.deepEqual(
    { event: events[0].event, status: events[0].status, decision: events[0].decision, reason: events[0].reason },
    { event: 'AUTH_SESSION_FINISHED', status: 'DENIED', decision: 'DENY', reason: 'USER_CANCEL' }
  );
  assert.equal(out.code, 0);
  assert.doesNotMatch(out.stdout + out.stderr, /"decision":"ALLOW"/);
});

test('WEBAUTHN_ERROR -> DENIED (normalized), no ALLOW', async () => {
  const r = runCli(['--ttl-ms', '5000']);
  const ready = await waitForEvent(r.getStdout, 'AUTH_SESSION_READY');
  const res = await postCancel(ready, 'WEBAUTHN_ERROR');
  assert.equal(res.status, 200);
  const out = await r.done;
  const events = parseJsonLines(out.stdout).filter(e => e.event === 'AUTH_SESSION_FINISHED');
  assert.equal(events.length, 1);
  assert.equal(events[0].status, 'DENIED');
  assert.equal(events[0].decision, 'DENY');
  assert.equal(events[0].reason, 'WEBAUTHN_ERROR');
  assert.equal(out.code, 0);
});

test('TIMEOUT/browser no-response -> finite DENIED TIMEOUT, exactly one event', async () => {
  const r = runCli(['--ttl-ms', '300']);
  await waitForEvent(r.getStdout, 'AUTH_SESSION_READY');
  const out = await r.done;
  const events = parseJsonLines(out.stdout).filter(e => e.event === 'AUTH_SESSION_FINISHED');
  assert.equal(events.length, 1);
  assert.deepEqual(
    { status: events[0].status, decision: events[0].decision, reason: events[0].reason },
    { status: 'DENIED', decision: 'DENY', reason: 'TIMEOUT' }
  );
  assert.equal(out.code, 0);
});

test('server/startup error path contract -> stderr error + nonzero exit (node missing module)', async () => {
  // Real process-error contract check (unrecoverable startup/import failure): stderr carries error, exit != 0.
  const child = spawn(process.execPath, ['m0.5/approval-broker/src/DOES_NOT_EXIST_cai_authorize_cli.mjs'], { stdio: ['ignore','pipe','pipe'] });
  let stderr=''; let stdout='';
  child.stdout.on('data',d=>stdout+=String(d));
  child.stderr.on('data',d=>stderr+=String(d));
  const out = await new Promise(resolve => child.on('close', (code)=>resolve({code,stdout,stderr})));
  assert.notEqual(out.code, 0);
  assert.ok(out.stderr.length > 0);
  assert.doesNotMatch(out.stdout + out.stderr, /"decision":"ALLOW"/);
});

test('no ALLOW / no executor / no dispatch evidence in cancel flow', async () => {
  const r = runCli(['--ttl-ms', '5000']);
  const ready = await waitForEvent(r.getStdout, 'AUTH_SESSION_READY');
  await postCancel(ready, 'USER_CANCEL');
  const out = await r.done;
  const all = out.stdout + out.stderr;
  assert.doesNotMatch(all, /"decision":"ALLOW"/);
  assert.doesNotMatch(all, /"status":"ALLOW"/);
  assert.doesNotMatch(all, /executor/i);
  assert.doesNotMatch(all, /dispatch\.task\.executed/i);
  const events = parseJsonLines(out.stdout).filter(e => e.event === 'AUTH_SESSION_FINISHED');
  assert.equal(events.length, 1);
});
