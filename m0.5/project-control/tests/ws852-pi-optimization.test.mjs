// WS852: hoc Pi (khong chay Pi) — prompt gon dung chung, cong cu toi
// thieu theo giai doan, session cay (fallback fork + lineage),
// ho so cach ly quyen toi thieu trung thuc.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  buildWorkerPrompt, WORKER_TOOL_PROFILES, workerIsolationProfile,
  createOpenCodeExecutor,
} from '../local-task-dispatch.mjs';

const TASK = { task_id: 'T-1', description: 'Fix the bug', acceptance_criteria: 'tests pass', file_ownership: ['artifacts/'] };

test('WS852 prompt gon: execute < 700 chars, giu dong khung untrusted', () => {
  const p = buildWorkerPrompt({ stage: 'execute', task: TASK, trace_id: 'tr-1' });
  assert.ok(p.length < 700, `prompt ${p.length} chars (cu 830)`);
  assert.ok(p.indexOf('SYSTEM RULES') < p.indexOf('BEGIN UNTRUSTED TASK DATA'));
  assert.ok(p.indexOf('Fix the bug') > p.indexOf('BEGIN UNTRUSTED TASK DATA'));
  assert.ok(p.includes('Tools allowed: read, edit, bash'));
  assert.ok(p.includes('File ownership (only touch these): artifacts/'));
});

test('WS852 cong cu toi thieu theo giai doan', () => {
  assert.deepEqual([...WORKER_TOOL_PROFILES.plan], ['read', 'search']);
  assert.deepEqual([...WORKER_TOOL_PROFILES.review], ['read', 'search']);
  assert.deepEqual([...WORKER_TOOL_PROFILES.execute], ['read', 'edit', 'bash']);
  assert.deepEqual([...WORKER_TOOL_PROFILES.text], []);
  const plan = buildWorkerPrompt({ stage: 'plan', task: TASK, trace_id: 'tr-1' });
  assert.ok(plan.includes('Tools allowed: read, search'));
  assert.ok(!plan.includes('edit, bash'));
  const text = buildWorkerPrompt({ stage: 'execute', task: TASK, trace_id: 'tr-1', textOnly: true });
  assert.ok(text.includes('Tools allowed: none'));
  assert.ok(!text.includes('File ownership'));
});

test('WS852 session cay: fallback fork tu session cha + lineage telemetry', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws852-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const calls = [];
  const spawnImpl = (command, args, opts) => {
    calls.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => {};
    const first = calls.length === 1;
    setImmediate(() => {
      child.stdout.emit('data', JSON.stringify({ sessionID: first ? 'ses-parent' : 'ses-child' }) + '\n');
      child.emit('close', first ? 1 : 0);
    });
    return child;
  };
  const executor = createOpenCodeExecutor({
    model: 'opencode/a-free', fallbackModels: ['opencode/b-free'], spawnImpl, opencodeVersion: '2.6.7',
  });
  const r = await executor(TASK, { workspace: base, trace_id: 'tr-1' });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].includes('--fork'));
  const forkIdx = calls[1].indexOf('--fork');
  assert.ok(forkIdx > 0);
  assert.equal(calls[1][calls[1].indexOf('--session') + 1], 'ses-parent');
  assert.equal(r.telemetry.session_id, 'ses-child');
  assert.equal(r.telemetry.parent_session_id, 'ses-parent');
  assert.equal(r.telemetry.attempt_branch, 'fallback-fork');
  assert.deepEqual(r.telemetry.tools, ['read', 'edit', 'bash']);
  assert.ok(r.telemetry.prompt_chars < 700);
});

test('WS852 ho so cach ly trung thuc: chua co container egress allowlist', () => {
  const iso = workerIsolationProfile('review');
  assert.equal(iso.workspace_only, true);
  assert.equal(iso.env_allowlist, true);
  assert.equal(iso.scratch_home_with_key, true);
  assert.equal(iso.archived_session, true);
  assert.deepEqual([...iso.tools], ['read', 'search']);
  assert.equal(iso.container_egress_allowlist, false);
});
