// WS790 recovery-first drill on fake isolated data: one-command resume,
// clear recovery status + duration, no replay of completed side effects,
// corrupt checkpoint fails closed BLOCKED (never fake DONE).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBatchMode } from '../cai-mode.mjs';
import { makeShellExecutor } from '../batch-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/bin/cai.mjs');
const GOAL = '## Steps\n- [ ] alpha `cmd: mkdir -p out && printf "a\\n" > out/a.txt`\n';
function tmp(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws790-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
const shellOk = (dir) => ({ executor: makeShellExecutor({ cwd: dir }), allowedCommandPrefixes: ['mkdir', 'printf'] });
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('WS790 drill: resume verified, no side-effect replay, duration measured', async (t) => {
  const dir = tmp(t);
  const first = await runBatchMode({ goal: GOAL, workDir: dir, batchId: 'WS790-DRILL', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(first.conclusion, 'DONE_VERIFIED');
  const out = path.join(dir, 'out/a.txt');
  const before = { hash: sha(out), mtime: fs.statSync(out).mtimeMs };
  const t0 = Date.now();
  const r = await runBatchMode({ resume: true, workDir: dir, batchId: 'WS790-DRILL', ...shellOk(dir), maxAttempts: 1 });
  const wall = Date.now() - t0;
  assert.equal(r.ok, true);
  assert.equal(r.recovery.action, 'resume');
  assert.equal(r.recovery.status, 'RECOVERED_VERIFIED');
  assert.equal(r.recovery.side_effects, 'unfinished_tasks_only');
  assert.ok(Number.isFinite(r.recovery.duration_ms) && r.recovery.duration_ms <= wall + 50);
  assert.equal(sha(out), before.hash);
  assert.equal(fs.statSync(out).mtimeMs, before.mtime);
});

test('WS790 corrupt checkpoint: BLOCKED, no fake DONE, next action clear', async (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'WS790-BAD-ledger.json'), '{"truncated":');
  const r = await runBatchMode({ resume: true, workDir: dir, batchId: 'WS790-BAD' });
  assert.equal(r.ok, false);
  assert.equal(r.conclusion, 'BLOCKED');
  assert.equal(r.reason, 'LEDGER_INVALID');
  assert.equal(r.recovery.status, 'BLOCKED');
  assert.equal(r.recovery.side_effects, 'none');
  assert.match(r.recovery.next_action, /backup/);
  const missing = await runBatchMode({ resume: true, workDir: dir, batchId: 'NOPE' });
  assert.equal(missing.recovery.status, 'BLOCKED');
  assert.equal(missing.reason, 'BATCH_NOT_FOUND');
});

test('WS790 one-command CLI: cai resume --batch-id infers batch mode', async (t) => {
  const dir = tmp(t);
  const first = await runBatchMode({ goal: GOAL, workDir: dir, batchId: 'WS790-CLI', ...shellOk(dir), maxAttempts: 1 });
  assert.equal(first.conclusion, 'DONE_VERIFIED');
  const cli = spawnSync(process.execPath, [CLI, 'resume', '--batch-id', 'WS790-CLI', '--workdir', dir], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  const line = cli.stdout.split('\n').find((l) => l.startsWith('MODE_RUN_RESULT '));
  const result = JSON.parse(line.slice('MODE_RUN_RESULT '.length));
  assert.equal(result.conclusion, 'DONE_VERIFIED');
  assert.equal(result.recovery.status, 'RECOVERED_VERIFIED');
  const bad = spawnSync(process.execPath, [CLI, 'resume', '--batch-id', 'NOPE', '--workdir', dir], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  const badResult = JSON.parse(bad.stdout.split('\n').find((l) => l.startsWith('MODE_RUN_RESULT ')).slice(16));
  assert.equal(badResult.recovery.status, 'BLOCKED');
});
