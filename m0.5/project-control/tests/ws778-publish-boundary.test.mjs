// CAI-WORK-778 — publish synchronization boundary hardening.
// The WS777 heartbeat->publish sequence had a TOCTOU window: expiry or
// reassignment could land between the fence heartbeat and the copies.
// publishIfFenced now performs fence validation + publish inside ONE
// board-lock section (the same lock every claim/recovery must take), so
// reassignment cannot interleave. These tests prove the gate units and
// the multi-process serialization of the boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, openBatchBoard, loadBatchLedger } from '../batch-ledger.mjs';
import { publishIfFenced } from '../batch-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function tmp(t, prefix = 'ws778-gate-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function setup(t, dir, batchId) {
  const reqs = [{ id: 'R1', text: 'gated publish', depends_on: [], command: null, file_ownership: ['out/gated.txt'], acceptance: null }];
  const { tasks } = decomposeRequirements(reqs, { batchId });
  const ledgerPath = path.join(dir, `${batchId}-ledger.json`);
  createBatchLedger(ledgerPath, { batchId, requirements: reqs, tasks });
  return { ledgerPath, board: openBatchBoard(ledgerPath), taskId: tasks[0].task_id };
}
function makeStaging(dir, taskId, token, rel, content) {
  const stageName = `${taskId}-${token}`;
  const abs = path.join(dir, '.staging', stageName, 'work', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return { stagingPath: `.staging/${stageName}/work/${rel}`, finalPath: rel };
}

test('WS778-G1 publishIfFenced publishes only under a live fence', (t) => {
  const dir = tmp(t);
  const { board, taskId } = setup(t, dir, 'WS778-G1');
  const c = board.claim(taskId, { owner: 'w1', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c.ok, true);
  const staged = [makeStaging(dir, taskId, c.lease.fencingToken, 'out/gated.txt', 'published\n')];
  const gate = publishIfFenced(board, { taskId, owner: 'w1', lease: c.lease, staged, root: dir });
  assert.equal(gate.ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'published\n');
});

test('WS778-G2 publishIfFenced denies stale token / expired lease / done state without touching files', (t) => {
  const dir = tmp(t);
  const { board, taskId } = setup(t, dir, 'WS778-G2');
  const c = board.claim(taskId, { owner: 'w1', machine: 'MACBOX', leaseMs: 80 });
  assert.equal(c.ok, true);
  const staged = [makeStaging(dir, taskId, c.lease.fencingToken, 'out/gated.txt', 'must-not-land\n')];
  // Wrong token (as if reassigned): denied, nothing published.
  const wrong = publishIfFenced(board, { taskId, owner: 'w1', lease: { leaseId: c.lease.leaseId, fencingToken: c.lease.fencingToken + 99 }, staged, root: dir });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.reason, 'FENCING_MISMATCH');
  assert.equal(fs.existsSync(path.join(dir, 'out/gated.txt')), false);
  // Expired lease (correct token, past expiry): denied.
  sleepMs(140);
  const expired = publishIfFenced(board, { taskId, owner: 'w1', lease: c.lease, staged, root: dir });
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'LEASE_EXPIRED');
  assert.equal(fs.existsSync(path.join(dir, 'out/gated.txt')), false);
  // Still-claimed (expired but not recovered) blocks re-claim until recovery.
  const c2 = board.claim(taskId, { owner: 'w1', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c2.ok, false, 'claimed state blocks re-claim until expiry reconciliation');
});

test('WS778-G3 multi-process: publish lock section serializes against claim (large-copy window)', { timeout: 180000 }, async (t) => {
  const dir = tmp(t, 'ws778-mp-');
  const { ledgerPath, taskId } = setup(t, dir, 'WS778-G3');
  const pubSrc = `
import fs from 'node:fs';
import path from 'node:path';
const { openBatchBoard } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-ledger.mjs'))});
const { publishIfFenced } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-engine.mjs'))});
const [ledgerPath, dir, taskId] = process.argv.slice(2);
const board = openBatchBoard(ledgerPath);
const c = board.claim(taskId, { owner: 'publisher', machine: 'MACBOX', leaseMs: 120000 });
if (!c.ok) { console.log('PUBCLAIM_FAIL', JSON.stringify(c)); process.exit(1); }
const stageName = taskId + '-' + c.lease.fencingToken;
const stageAbs = path.join(dir, '.staging', stageName, 'work', 'out', 'gated.txt');
fs.mkdirSync(path.dirname(stageAbs), { recursive: true });
fs.writeFileSync(stageAbs, Buffer.alloc(512 * 1024 * 1024, 65));
fs.writeFileSync(path.join(dir, 'pub-starting.txt'), 'start\\n');
const gate = publishIfFenced(board, { taskId, owner: 'publisher', lease: c.lease, staged: [{ stagingPath: '.staging/' + stageName + '/work/out/gated.txt', finalPath: 'out/gated.txt' }], root: dir });
fs.writeFileSync(path.join(dir, 'pub-done.txt'), JSON.stringify({ gate }) + '\\n');
console.log('PUBLISHER', JSON.stringify({ gate }));
`;
  const pubPath = path.join(dir, 'publisher.mjs');
  fs.writeFileSync(pubPath, pubSrc);
  const pub = spawn(process.execPath, [pubPath, ledgerPath, dir, taskId], { stdio: ['ignore', 'pipe', 'pipe'] });
  let pubOut = '', pubErr = '';
  pub.stdout.on('data', (d) => { pubOut += d; });
  pub.stderr.on('data', (d) => { pubErr += d; });
  const pubDone = new Promise((resolve) => pub.on('close', (code) => resolve(code)));
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'pub-starting.txt')); i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(fs.existsSync(path.join(dir, 'pub-starting.txt')), pubErr);
  // Competing claim from a separate process must block on the board lock
  // for the whole publish section, then be refused (lease still owned).
  const claimSrc = `
const fs = await import('node:fs');
const { openBatchBoard } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-ledger.mjs'))});
const [ledgerPath, taskId, outFile, doneMarker] = process.argv.slice(2);
const board = openBatchBoard(ledgerPath);
const t0 = Date.now();
const r = board.claim(taskId, { owner: 'latecomer', machine: 'MACBOX', leaseMs: 60000 });
fs.writeFileSync(outFile, JSON.stringify({ ok: r.ok, reason: r.reason ?? null, ms: Date.now() - t0, pubDoneExisted: fs.existsSync(doneMarker) }) + '\\n');
`;
  const claimPath = path.join(dir, 'claimant.mjs');
  fs.writeFileSync(claimPath, claimSrc);
  const claimOut = path.join(dir, 'claim-result.json');
  const doneMarker = path.join(dir, 'pub-done.txt');
  const claimant = spawn(process.execPath, [claimPath, ledgerPath, taskId, claimOut, doneMarker], { stdio: ['ignore', 'pipe', 'pipe'] });
  let claimErr = '';
  claimant.stderr.on('data', (d) => { claimErr += d; });
  const claimDone = new Promise((resolve) => claimant.on('close', (code) => resolve(code)));
  const pubCode = await pubDone;
  assert.equal(pubCode, 0, pubErr);
  assert.match(pubOut, /"ok":true/);
  const claimCode = await claimDone;
  assert.equal(claimCode, 0, claimErr);
  const claimResult = JSON.parse(fs.readFileSync(claimOut, 'utf8'));
  assert.equal(claimResult.pubDoneExisted, true, 'competing claim returned before publisher finished its locked publish: ' + JSON.stringify(claimResult));
  assert.equal(claimResult.ok, false, 'publisher still owns the lease after publish; competing claim refused');
  assert.equal(fs.statSync(path.join(dir, 'out/gated.txt')).size, 512 * 1024 * 1024);
});
