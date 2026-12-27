// T-10 — turn-scoped AUTO-REPORT trigger.
//
// Proves that the plugin writes exactly ONE report when the turn ends, driven by
// session.execution.{succeeded,failed,interrupted} (session.idle is not emitted
// by this server), and that it writes nothing while the turn is still running.
//
// The plugin lives outside the repo (global OpenCode plugin dir); the test skips
// when it is absent so a fresh checkout stays green.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PLUGIN_PATH = path.join(process.env.HOME || '', '.config/opencode/plugins/cai-auto-report/index.js');
const HAS_PLUGIN = fs.existsSync(PLUGIN_PATH);

function fakeCtx(options) {
  const hooks = { before: [], after: [] };
  const queue = [];
  const waiters = [];
  const push = (event) => (waiters.length ? waiters.shift()(event) : queue.push(event));
  return {
    options,
    location: { directory: process.cwd() },
    tool: {
      async hook(name, cb) {
        if (name === 'execute.before') hooks.before.push(cb);
        if (name === 'execute.after') hooks.after.push(cb);
        return { dispose() {} };
      },
    },
    session: {
      async hook() {
        throw new Error('session.hook must not be used when the event stream exists');
      },
    },
    event: {
      subscribe() {
        return {
          async *[Symbol.asyncIterator]() {
            for (;;) {
              if (queue.length) { yield queue.shift(); continue; }
              yield await new Promise((resolve) => waiters.push(resolve));
            }
          },
        };
      },
    },
    emit: push,
    hooks,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tool(ctx, id, sessionID, { tool: name = 'shell', command = 'true', output = '', exit = 0, status = 'completed', error = null } = {}) {
  const input = { command };
  ctx.hooks.before[0]({ tool: name, id, sessionID, input });
  const event = { tool: name, id, sessionID, status, input };
  if (status === 'completed') event.result = { output, metadata: { source: 'shell', exit } };
  else event.error = { message: error };
  ctx.hooks.after[0](event);
}

function reports(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort() : [];
}

test('T-10 turn-end trigger writes one report per finished turn', { skip: !HAS_PLUGIN && 'cai-auto-report plugin not installed' }, async (t) => {
  const { default: plugin } = await import(pathToFileURL(PLUGIN_PATH).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-t10-'));
  const ctx = fakeCtx({ enabled: true, reportsDir: dir, clipboard: false });
  const cleanup = await plugin.setup(ctx);
  t.after(() => {
    try { cleanup(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });

  // Turn 1 — tools buffered, nothing written yet.
  tool(ctx, 'a1', 'ses_t10_a', { command: 'echo one', output: 'one\n' });
  tool(ctx, 'a2', 'ses_t10_a', { command: 'false', exit: 1, output: '' });
  ctx.emit({ type: 'session.execution.started', data: { sessionID: 'ses_t10_a' } });
  await sleep(500);
  assert.equal(reports(dir).length, 0, 'started must not flush');

  // Turn 1 ends successfully.
  ctx.emit({ type: 'session.execution.succeeded', data: { sessionID: 'ses_t10_a' } });
  await sleep(700);
  assert.equal(reports(dir).length, 1, 'succeeded must flush exactly once');

  // Duplicate end signal for the same turn is a no-op.
  ctx.emit({ type: 'session.execution.succeeded', data: { sessionID: 'ses_t10_a' } });
  await sleep(500);
  assert.equal(reports(dir).length, 1, 'duplicate turn-end must not duplicate the report');

  // Turn 2 ends with failure.
  tool(ctx, 'b1', 'ses_t10_b', { command: 'exit 7', exit: 7 });
  ctx.emit({ type: 'session.execution.failed', data: { sessionID: 'ses_t10_b' } });
  await sleep(700);
  assert.equal(reports(dir).length, 2, 'failed must flush');

  // Turn 3 ends interrupted.
  tool(ctx, 'c1', 'ses_t10_c', { command: 'sleep 5' });
  ctx.emit({ type: 'session.execution.interrupted', data: { sessionID: 'ses_t10_c' } });
  await sleep(700);
  assert.equal(reports(dir).length, 3, 'interrupted must flush');

  // Turn 4 — payload without a session id must still flush (flush-all fallback).
  tool(ctx, 'd1', 'ses_t10_d', { command: 'echo four', output: 'four\n' });
  ctx.emit({ type: 'session.execution.succeeded', data: {} });
  await sleep(700);
  assert.equal(reports(dir).length, 4, 'session-less payload must flush buffered work');

  const files = reports(dir);
  const body = fs.readFileSync(path.join(dir, files[0]), 'utf8');
  assert.match(body, /turn_summary: tools=2 failed=1/, 'first report aggregates both tools of turn 1');
  assert.match(body, /exit_code_source/);

  const status = JSON.parse(fs.readFileSync(path.join(dir, '.cai-auto-report.status.json'), 'utf8'));
  assert.equal(status.trigger, 'event:session.execution.*');
  assert.equal(typeof status.last_turn_end?.type, 'string');
});
