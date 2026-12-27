// WS691 (CAI-WORK-691 default policy wiring): every production CLI path
// must carry a dispatch policy by default — autonomous-coding derives it
// from the verified snapshot, supervisor backlog-run requires an explicit
// policy file when an executor module is injected, and injected
// executors are wrapped by the unified boundary. Denied paths must never
// spawn a model process. All fixtures are local temp dirs; no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { deriveRefDispatchPolicy, wrapExecutorWithDispatchPolicy } from '../local-resource-policy.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const NOW = '2026-12-13T00:00:00.000Z';

test('WS691 deriveRefDispatchPolicy: snapshot-verified local/hosted derivation, unknown ref fails closed', () => {
  const localEntry = { provider: 'llama-local', model_id: 'qwen2.5-coder-3b-instruct-q4km', cost: 'FREE', capabilities: [{ name: 'write', verified: true }] };
  const localPin = { ref: 'llama-local/qwen2.5-coder-3b-instruct-q4km', cost_source: 'fixture:ws691' };
  const okLocal = deriveRefDispatchPolicy({ ref: 'llama-local/qwen2.5-coder-3b-instruct-q4km', entries: [localEntry], pins: [localPin] });
  assert.equal(okLocal.ok, true, JSON.stringify(okLocal));
  assert.equal(okLocal.kind, 'local');
  assert.equal(okLocal.policy.servingContext, 8192);
  const tooBig = deriveRefDispatchPolicy({ ref: 'llama-local/qwen2.5-coder-3b-instruct-q4km', entries: [localEntry], pins: [localPin], servingContext: 16384 });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.code, 'LOCAL_CONTEXT_ABOVE_8192');

  const hostedEntry = { provider: 'prov', model_id: 'paid-x', cost: 'PAID', capabilities: [{ name: 'write', verified: true }] };
  const hosted = deriveRefDispatchPolicy({ ref: 'prov/paid-x', entries: [hostedEntry], pins: [{ ref: 'prov/paid-x', cost_source: 'fixture:ws691' }] });
  assert.equal(hosted.ok, true);
  assert.equal(hosted.kind, 'hosted');
  assert.equal(hosted.policy.hosting.billingTier, 'PAID', 'derivation records billing; the gate denies it at dispatch');

  const meta = deriveRefDispatchPolicy({ ref: 'prov/free-auto', entries: [{ provider: 'prov', model_id: 'free-auto', cost: 'FREE', capabilities: [] }], pins: [{ ref: 'prov/free-auto', cost_source: 'fixture:ws691' }] });
  assert.equal(meta.ok, true);
  assert.equal(meta.policy.hosting.mayEscalateToPaid, true, 'router/auto refs default to escalation risk');
  const metaOk = deriveRefDispatchPolicy({ ref: 'prov/free-auto', entries: [{ provider: 'prov', model_id: 'free-auto', cost: 'FREE', capabilities: [] }], pins: [{ ref: 'prov/free-auto', cost_source: 'fixture:ws691' }], noEscalation: true });
  assert.equal(metaOk.policy.hosting.mayEscalateToPaid, false);

  assert.equal(deriveRefDispatchPolicy({ ref: 'prov/ghost', entries: [], pins: [] }).code, 'REF_NOT_IN_VERIFIED_SNAPSHOT');
  assert.equal(deriveRefDispatchPolicy({ entries: [] }).code, 'REF_REQUIRED');
});

test('WS691 wrapExecutorWithDispatchPolicy: denied executor never invoked; allowed passes through', async () => {
  let calls = 0;
  const exec = async () => { calls++; return { ok: true }; };
  const deniedPaid = wrapExecutorWithDispatchPolicy(exec, {
    model: 'prov/paid-x', servingContext: 32768, hasCleanPassForTask: true,
    hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true },
  });
  const r1 = await deniedPaid({ id: 'A' }, {});
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'PAID_MODEL');
  assert.equal(calls, 0, 'wrapped executor must not run when denied');

  const allowedFree = wrapExecutorWithDispatchPolicy(exec, {
    model: 'prov/free-unknown', servingContext: 32768, hasCleanPassForTask: true, estimateTokens: 500,
    hosting: { billingTier: 'FREE', costVerified: true, identityKnown: false, capabilityKnown: true },
  });
  const r2 = await allowedFree({ id: 'B' }, {});
  assert.equal(r2.ok, true);
  assert.equal(calls, 1);

  // No executor at all -> contract denial, never a throw.
  const none = wrapExecutorWithDispatchPolicy(undefined, { model: 'prov/x' });
  const r3 = await none({ id: 'C' }, {});
  assert.equal(r3.reason, 'DISPATCH_POLICY_REQUIRED');
});

// --- CLI-level fixture helpers ---

function writeEntries(dir, entries) {
  const evDir = path.join(dir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const withEvidence = entries.map(e => ({
    ...e,
    capabilities: (e.capabilities || []).map(nm => ({ name: nm, verified: true, evidence: evFile(`${e.model_id}-${nm}.txt`) })),
  }));
  const pins = withEvidence.map(e => ({
    ref: `${e.provider}/${e.model_id}`, provider: e.provider, model_id: e.model_id, model_version: e.model_version || '1.0.0',
    fingerprint: fingerprintSharedEntry(e), cost_source: e.cost_source || 'fixture:ws691',
  }));
  const file = path.join(dir, 'entries.json');
  fs.writeFileSync(file, JSON.stringify({ entries: withEvidence, pins, evidenceRoot: dir }));
  return file;
}

function writeTask(dir) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/calc.mjs';\ntest('add', () => assert.equal(add(2,3),5));\n");
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws691-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const taskFile = path.join(dir, 'task.json');
  fs.writeFileSync(taskFile, JSON.stringify({
    id: 'WS691-1', title: 'Fix add() bug', description: 'add returns a-b; tests fail.',
    files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5',
  }));
  return { repo, taskFile };
}

test('WS691 autonomous CLI: local ref requesting >8192 fails closed before any cycle', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws691-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { repo, taskFile } = writeTask(dir);
  const entriesFile = writeEntries(dir, [
    { provider: 'llama-local', model_id: 'qwen2.5-coder-3b-instruct-q4km', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 32768, capabilities: ['read', 'write', 'test', 'report'] },
  ]);
  const cli = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
  const r = spawnSync(process.execPath, [cli, '--task', taskFile, '--root', repo, '--workspace', path.join(dir, 'ws'), '--model-ref', 'llama-local/qwen2.5-coder-3b-instruct-q4km', '--snapshot-entries', entriesFile, '--serving-context', '16384'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /BLOCKED LOCAL_CONTEXT_ABOVE_8192/);
});

test('WS691 autonomous CLI: PAID hosted ref is denied at dispatch without spawning a model', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws691-cli2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { repo, taskFile } = writeTask(dir);
  const entriesFile = writeEntries(dir, [
    { provider: 'prov', model_id: 'paid-x', model_version: '1.0.0', status: 'AVAILABLE', cost: 'PAID', context_limit: 128000, capabilities: ['read', 'write', 'test', 'report'] },
  ]);
  const cli = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
  const marker = path.join(dir, 'opencode-marker');
  const fakeBin = path.join(dir, 'fake-opencode');
  fs.writeFileSync(fakeBin, `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}` };
  // Point runner factories at the fake binary via PATH shadowing is not
  // how spawnSync('opencode') resolves (it uses env PATH) — denied paths
  // must return before any spawn, so the marker must stay absent.
  const r = spawnSync(process.execPath, [cli, '--task', taskFile, '--root', repo, '--workspace', path.join(dir, 'ws'), '--model-ref', 'prov/paid-x', '--snapshot-entries', entriesFile, '--no-consult'], { cwd: ROOT, encoding: 'utf8', timeout: 180000, env });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  const reportText = fs.readFileSync(path.join(dir, 'ws', 'autonomous-report.json'), 'utf8');
  assert.match(reportText, /PAID_MODEL/);
  assert.equal(fs.existsSync(marker), false, 'no model process may be spawned on denial');
});

test('WS691 supervisor CLI: executor module without dispatch policy file fails closed; with PAID policy executor never runs', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws691-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plan = path.join(dir, 'plan.json');
  fs.writeFileSync(plan, JSON.stringify({ items: [{ id: 'A', title: 'a', deps: [], priority: 'P1' }] }));
  const marker = path.join(dir, 'executor-called.txt');
  const execMod = path.join(dir, 'executor.mjs');
  fs.writeFileSync(execMod, `import fs from 'node:fs';\nexport async function executeItem(item) { fs.writeFileSync(${JSON.stringify(marker)}, item.id); return { ok: true, version: 'cai-result-v1', evidence: [] }; }\nexport default executeItem;\n`);
  const cli = path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs');
  const base = ['backlog-run', '--plan', plan, '--state-dir', path.join(dir, 'state'), '--executor-module', execMod, '--max-cycles', '1', '--max-items-per-cycle', '1', '--interval-ms', '10'];

  const noPolicy = spawnSync(process.execPath, [cli, ...base], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(noPolicy.status, 2, noPolicy.stdout + noPolicy.stderr);
  assert.match(noPolicy.stdout, /DISPATCH_POLICY_REQUIRED/);
  assert.equal(fs.existsSync(marker), false);

  const policyFile = path.join(dir, 'policy.json');
  fs.writeFileSync(policyFile, JSON.stringify({
    model: 'prov/paid-x', servingContext: 32768, hasCleanPassForTask: true, estimateTokens: 500,
    hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true },
  }));
  const withPolicy = spawnSync(process.execPath, [cli, ...base, '--dispatch-policy-file', policyFile], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
  assert.equal(withPolicy.status, 0, withPolicy.stdout + withPolicy.stderr);
  assert.equal(fs.existsSync(marker), false, 'PAID policy must deny the wrapped executor before it runs');
});
