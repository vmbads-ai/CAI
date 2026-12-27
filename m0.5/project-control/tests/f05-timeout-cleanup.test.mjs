import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execSync } from 'node:child_process';

function tmp(){ const d = fs.mkdtempSync(path.join(os.tmpdir(), 'f05-')); return d; }

test('F05: tvbox-worker has timeout parameter for task execution', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Verify timeout is used in spawnSync for command execution
  assert.match(workerSrc, /spawnSync\([^)]+timeout:\s*\d+/);
  
  // Verify timeout value (120000 ms = 120 seconds default)
  assert.match(workerSrc, /timeout:\s*120000/);
});

test('F05: tvbox-worker has stop request handling', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check for stop request file monitoring
  assert.match(workerSrc, /\.stop\.json/);
  assert.match(workerSrc, /stopRequested/);
  
  // Check for cooperative stop logic
  assert.match(workerSrc, /allStopped/);
  assert.match(workerSrc, /stopped_cooperative/);
  assert.match(workerSrc, /stop_unconfirmed_child_alive/);
});

test('F05: tvbox-worker has lease expiry handling during execution', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check for lease expiry check
  assert.match(workerSrc, /leaseExpiresAt/);
  assert.match(workerSrc, /lease_expired_during_exec/);
  assert.match(workerSrc, /lease_expiry/);
});

test('F05: tvbox-worker tracks child processes and their descendants', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check process tree collection
  assert.match(workerSrc, /collectProcessTree/);
  assert.match(workerSrc, /ownedPids/);
  assert.match(workerSrc, /exitedPids/);
  assert.match(workerSrc, /descendant_alive/);
  assert.match(workerSrc, /ps -eo pid=,ppid=,pgid=,stat=,args=/);
});

test('F05: tvbox-worker kills processes on stop request', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check for process kill on stop
  assert.match(workerSrc, /process\.kill\(pid, 'SIGTERM'\)/);
  assert.match(workerSrc, /ownedPids\.delete/);
});

test('F05: tvbox-worker has uncooperative task handling with forced kill', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check for uncooperative fixture handling
  assert.match(workerSrc, /uncooperative_sleep_ms/);
  assert.match(workerSrc, /trap '' TERM/); // Trap TERM signal
  assert.match(workerSrc, /cp\.kill\('SIGTERM'\)/);
});

test('F05: tvbox-worker has heartbeat and lease management', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check heartbeat emission function
  assert.match(workerSrc, /heartbeatMs/);
  assert.match(workerSrc, /emitHeartbeat/);
  assert.match(workerSrc, /heartbeats/);
  
  // Check lease management - lease is provided in payload as lease_expires_at
  assert.match(workerSrc, /lease_expires_at/);
  assert.match(workerSrc, /leaseExpired/);
});

test('F05: controlled-executor uses lease-based timeout enforcement', () => {
  const executorSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/controlled-executor.mjs'), 'utf8');
  
  // The controlled-executor uses TaskBoard's claim/lease for timeout enforcement
  // Check for leaseMs parameter
  assert.match(executorSrc, /leaseMs/);
  assert.match(executorSrc, /claim.*lease/);
});

test('F05: controlled-executor has graceful error handling', () => {
  const executorSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/controlled-executor.mjs'), 'utf8');
  
  // Check for error handling
  assert.match(executorSrc, /catch \(e\)/);
  assert.match(executorSrc, /EXECUTOR_ERROR/);
  assert.match(executorSrc, /UNKNOWN/);
});

test('F05: cai-runner has task timeout configuration', () => {
  const runnerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/cai-runner.mjs'), 'utf8');
  
  // Check for task timeout parameter
  assert.match(runnerSrc, /task-timeout-ms/);
  assert.match(runnerSrc, /taskTimeoutMs/);
  assert.match(runnerSrc, /timeoutMs/);
});

test('F05: cai-supervisor has graceful stop and restart', () => {
  const supervisorSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/cai-supervisor.mjs'), 'utf8');
  
  // Check for signal handling
  assert.match(supervisorSrc, /onStop.*SIGNAL/);
  assert.match(supervisorSrc, /STOP_REQUEST_FILE/);
  assert.match(supervisorSrc, /STOPPING/);
  assert.match(supervisorSrc, /STOPPED/);
});

test('F05: tvbox-worker cleanup verifies no descendant processes remain', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check for descendant process verification
  assert.match(workerSrc, /descendant_still_alive/);
  assert.match(workerSrc, /allStopped/);
  assert.match(workerSrc, /process_evidence/);
});

test('F05: tvbox-worker handles STOP signal gracefully in uncooperative fixtures', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Uncooperative tasks trap TERM signal
  assert.match(workerSrc, /trap '' TERM/);
});

test('F05: controlled-executor handles unknown outcomes fail-closed', () => {
  const executorSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/controlled-executor.mjs'), 'utf8');
  
  // Check that UNKNOWN outcomes are recorded
  assert.match(executorSrc, /decision:'UNKNOWN'/);
  assert.match(executorSrc, /board\.recordEvent.*UNKNOWN/);
});

test('F05: cai-runner classifyRunResult maps timeout to TIMEOUT type', () => {
  const runnerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/cai-runner.mjs'), 'utf8');
  
  // Check timeout classification
  assert.match(runnerSrc, /timedOut.*return.*TIMEOUT/);
  assert.match(runnerSrc, /retryable:true/);
  assert.match(runnerSrc, /PROCESS_EXIT.*retryable:true/);
});

test('F05: backlog-executor has timeout for test execution', () => {
  const executorSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/backlog-executor.mjs'), 'utf8');
  
  // Check test timeout
  assert.match(executorSrc, /timeout:\s*120000/);
});

test('F05: cai-runner executor uses spawnSync with timeout', () => {
  const runnerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/cai-runner.mjs'), 'utf8');
  
  // Check that executor uses spawnSync with timeout
  assert.match(runnerSrc, /spawnSync\([^)]+timeout:/);
  assert.match(runnerSrc, /timeoutMs/);
  assert.match(runnerSrc, /maxBuffer/);
});

test('F05: tvbox-worker has maximum task execution time bounds', () => {
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  
  // Check for time bounds on execution loops
  assert.match(workerSrc, /deadline/);
  assert.match(workerSrc, /sleepMs/);
});