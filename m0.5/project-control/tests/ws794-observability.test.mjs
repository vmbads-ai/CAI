// WS794: quan sat xuyen suot — chain truy vet gon + monitor-status writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import { dispatchCreatedTask, buildTraceReport, executeLeasedTask } from '../local-task-dispatch.mjs';
import { writeMonitorStatus, collectStatus } from '../../../tools/cai-monitor/cai-monitor.mjs';

const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws794-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('WS794 chain: request -> worker -> model -> test -> result trong mot ban ghi gon', async (t) => {
  const base = tmp(t);
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: 'OBS-1', description: 'Observability task', acceptance_criteria: 'Chain complete',
    task_class: 'LIGHT', request_id: 'req-obs-1', idempotency_key: 'idem-obs-1',
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: ['docs/LOCAL-MVP-HANDOFF.md'],
  }));
  const sub = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(sub.ok, true, JSON.stringify(sub.error || {}));
  const ws = fs.realpathSync(workspace);
  const allowFor = (req) => ({ decision: 'ALLOW', granted: true, decision_id: 'dec-obs-1',
    request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
    expires_at: new Date(Date.now() + 60000).toISOString() });
  const d = await dispatchCreatedTask({ workspacePath: ws, taskId: 'OBS-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  const executor = async (task, { workspace: w }) => {
    const rel = `artifacts/${task.task_id}-result.txt`;
    const abs = path.join(w, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, 'done\n');
    return { ok: true, evidence: [{ path: rel, sha256: sha256File(abs) }],
      outputs: [`artifact:${rel}`], tests: [{ name: 'unit', ok: true }], note: 'ok',
      telemetry: { provider: 'opencode', model_id: 'deepseek-v4.1-flash-free', stage: 'execute', cost_class: 'FREE' } };
  };
  const r = await executeLeasedTask({ workspacePath: ws, taskId: 'OBS-1', workerId: 'worker-a',
    leaseId: d.dispatch.lease.leaseId, fencingToken: d.dispatch.lease.fencingToken,
    authorizeDispatch: allowFor, executor });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  const trace = buildTraceReport({ workspacePath: ws, taskId: 'OBS-1' });
  assert.equal(trace.ok, true);
  const chain = trace.report.tasks[0].chain;
  assert.equal(chain.request_id, 'idem-obs-1');
  assert.ok(chain.trace_id);
  assert.equal(chain.worker_id, 'worker-a');
  assert.equal(chain.model.model_id, 'deepseek-v4.1-flash-free');
  assert.equal(chain.model.cost_class, 'FREE');
  assert.equal(chain.tests.count, 1);
  assert.equal(chain.tests.passed, 1);
  assert.equal(chain.result.conclusion, 'DONE_VERIFIED');
  assert.ok(chain.stage_counts.BOARD >= 1);
  assert.ok(JSON.stringify(chain).length < 800, 'chain gon, khong log tho');
});

test('WS794 monitor writer: nguyen tu, redact, state sai fail-closed, collectStatus doc trace/task', async (t) => {
  const root = tmp(t);
  const bad = writeMonitorStatus(root, { state: 'bogus' });
  assert.equal(bad.ok, false);
  const w = writeMonitorStatus(root, { state: 'running', task: 'WS794 token=abc123', model: 'agy',
    percent: 50, trace_id: 'trace-1', task_id: 'OBS-1' }, { now: new Date('2026-12-24T06:00:00Z') });
  assert.equal(w.ok, true, JSON.stringify(w));
  const raw = fs.readFileSync(path.join(root, '.cai-agy', 'monitor-status.json'), 'utf8');
  assert.ok(!raw.includes('abc123'));
  const s = await collectStatus(root, { now: new Date('2026-12-24T06:00:10Z'),
    head: 'a1832f67', branch: 'master', dirty: 0, docker: 'active', tailscale: 'active',
    sshd: 'active', freellmapi: true, opencode: true });
  assert.equal(s.state, 'running');
  assert.equal(s.trace_id, 'trace-1');
  assert.equal(s.task_id, 'OBS-1');
});
