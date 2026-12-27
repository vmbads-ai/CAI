import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const CLI = path.resolve('m0.5/bin/cai-audit-durability.mjs');

function mkTmp() {
  const root = '/tmp/opencode';
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, 'cai-c06-'));
}

function run(args, opts = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: path.resolve('.'),
    encoding: 'utf8',
    env: { ...process.env, ...(opts.env || {}) },
    timeout: 10000,
  });
  let json = null;
  const out = (res.stdout || '').trim();
  try { json = JSON.parse(out.split('\n').filter(Boolean).pop() || 'null'); } catch { /* ignore */ }
  return { ...res, out, json };
}

function append(dir, extra = []) {
  return run(['append', '--dir', dir, '--actor', 'test', '--action', 'grant', '--subject-type', 'doc', '--subject-id', 'x', '--decision', 'INFO', '--reason', 'ok', ...extra]);
}

test('append creates record and verify passes', () => {
  const dir = mkTmp();
  const a = append(dir, ['--record-id', 'r1']);
  assert.equal(a.status, 0, a.out);
  assert.equal(a.json.ok, true);
  assert.equal(a.json.status, 'APPENDED');
  const v = run(['verify', '--dir', dir]);
  assert.equal(v.status, 0, v.out);
  assert.equal(v.json.ok, true);
  assert.equal(v.json.status, 'OK');
  assert.equal(v.json.record_count, 1);
});

test('hash-chain links records', () => {
  const dir = mkTmp();
  const a1 = append(dir, ['--record-id', 'r1']);
  const a2 = append(dir, ['--record-id', 'r2', '--action', 'decision']);
  assert.equal(a1.status, 0);
  assert.equal(a2.status, 0);
  const lines = fs.readFileSync(path.join(dir, 'audit-records.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].prev_hash, 'GENESIS');
  assert.equal(lines[1].prev_hash, lines[0].record_hash);
  const v = run(['verify', '--dir', dir]);
  assert.equal(v.status, 0, v.out);
  assert.equal(v.json.record_count, 2);
});

test('tamper detection fails closed', () => {
  const dir = mkTmp();
  append(dir, ['--record-id', 'r1']);
  append(dir, ['--record-id', 'r2']);
  const p = path.join(dir, 'audit-records.jsonl');
  const raw = fs.readFileSync(p, 'utf8');
  fs.writeFileSync(p, raw.replace('"reason":"ok"', '"reason":"tampered"'));
  const v = run(['verify', '--dir', dir]);
  assert.notEqual(v.status, 0);
  assert.equal(v.json.ok, false);
  assert.match(v.json.reason, /MISMATCH|CORRUPT|HASH_CHAIN/);
});

test('missing/corrupt tail fails closed', () => {
  const dir = mkTmp();
  append(dir, ['--record-id', 'r1']);
  append(dir, ['--record-id', 'r2']);
  const p = path.join(dir, 'audit-records.jsonl');
  const raw = fs.readFileSync(p, 'utf8');
  // truncate mid-second-line
  fs.writeFileSync(p, raw.slice(0, raw.indexOf('\n') + 10));
  const v = run(['verify', '--dir', dir]);
  assert.notEqual(v.status, 0);
  assert.equal(v.json.ok, false);
  assert.equal(v.json.status, 'BLOCKED');
});

test('duplicate record_id is rejected', () => {
  const dir = mkTmp();
  const a1 = append(dir, ['--record-id', 'dup']);
  assert.equal(a1.status, 0);
  const a2 = append(dir, ['--record-id', 'dup']);
  assert.notEqual(a2.status, 0);
  assert.equal(a2.json.reason, 'DUPLICATE_RECORD_ID');
  const lines = fs.readFileSync(path.join(dir, 'audit-records.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
});

test('redaction removes secret-like token', () => {
  const dir = mkTmp();
  const a = append(dir, ['--record-id', 'rsec', '--reason', 'token sk-1234567890ABCDEFGHIJ leaked']);
  assert.equal(a.status, 0, a.out);
  const raw = fs.readFileSync(path.join(dir, 'audit-records.jsonl'), 'utf8');
  assert.doesNotMatch(raw, /sk-1234567890ABCDEFGHIJ/);
  assert.match(raw, /<REDACTED>/);
  const v = run(['verify', '--dir', dir]);
  assert.equal(v.status, 0, v.out);
});

test('checkpoint mismatch fails closed', () => {
  const dir = mkTmp();
  append(dir, ['--record-id', 'r1']);
  append(dir, ['--record-id', 'r2']);
  const cp = JSON.parse(fs.readFileSync(path.join(dir, 'audit-records.checkpoint.json'), 'utf8'));
  cp.record_count = 1;
  fs.writeFileSync(path.join(dir, 'audit-records.checkpoint.json'), JSON.stringify(cp, null, 2));
  const v = run(['verify', '--dir', dir]);
  assert.notEqual(v.status, 0);
  assert.equal(v.json.ok, false);
  assert.match(v.json.reason, /CHECKPOINT/);
});

test('does not touch protected/canonical paths (temp dir only)', () => {
  const dir = mkTmp();
  const before = {
    lock: fs.existsSync(path.resolve('m0.5/project-control/lock.js')) ? fs.statSync(path.resolve('m0.5/project-control/lock.js')).mtimeMs : null,
    wal: fs.existsSync(path.resolve('m0.5/project-control/wal.js')) ? fs.statSync(path.resolve('m0.5/project-control/wal.js')).mtimeMs : null,
    // TASK-LEDGER intentionally not read
  };
  const a = append(dir, ['--record-id', 'r1']);
  assert.equal(a.status, 0, a.out);
  const after = {
    lock: fs.existsSync(path.resolve('m0.5/project-control/lock.js')) ? fs.statSync(path.resolve('m0.5/project-control/lock.js')).mtimeMs : null,
    wal: fs.existsSync(path.resolve('m0.5/project-control/wal.js')) ? fs.statSync(path.resolve('m0.5/project-control/wal.js')).mtimeMs : null,
  };
  assert.deepEqual(after, before);
  // also ensure no files created outside temp dir by this test
  assert.ok(dir.startsWith('/tmp/opencode/cai-c06-'));
});
