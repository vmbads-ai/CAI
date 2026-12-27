// WS696 (CAI-WORK-696 final enforcement): supervisor library default-deny
// for injected executors (legacy only via explicit allowLegacyExecutor),
// the env-gated ungated-fixture CLI path, and registry pool verification
// against the real evidence file. No inference runs here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { verifiedFreeRefsFromRegistry, rankFreePool } from '../local-resource-policy.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { makeEvidence as ws44Evidence } from './helpers/ws44-evidence.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

async function supRun(t, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws696-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [
    { id: 'A', title: 'a', deps: [], priority: 'P1' },
    { id: 'B', title: 'b', deps: [], priority: 'P1' },
  ] }));
  const calls = [];
  const r = await runBacklogLoop({
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS696_STUB' }),
    root: ROOT, stateDir: path.join(dir, 'state'), planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 10,
    executor: async (item) => { calls.push(item.id); return { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence(`done:${item.id}`)] }; },
    ...extra,
  });
  return { r, calls };
}

test('WS696 supervisor: injected executor without policy DENIES by default (no silent legacy)', async (t) => {
  const { r, calls } = await supRun(t, {});
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [], 'default library path must fail closed for injected executors');
  assert.equal(r.dispatchTrust, 'policy-required-denied');
});

test('WS696 supervisor: explicit allowLegacyExecutor marks legacy trust boundary and runs', async (t) => {
  const { r, calls } = await supRun(t, { allowLegacyExecutor: true });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.sort(), ['A', 'B']);
  assert.equal(r.dispatchTrust, 'legacy-in-process');
});

test('WS696 supervisor: dispatchPolicy FREE runs executor (policy-provided trust)', async (t) => {
  const { r, calls } = await supRun(t, {
    dispatchPolicy: {
      model: 'prov/free-x', servingContext: 32768, hasCleanPassForTask: true, estimateTokens: 500,
      hosting: { billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: true },
    },
  });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  assert.deepEqual(calls.sort(), ['A', 'B']);
  assert.equal(r.dispatchTrust, 'policy-provided');
});

test('WS696 registry pool: exactly the evidence-backed usable set (17 incl. attested meta), cohere excluded', () => {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
  const refs = verifiedFreeRefsFromRegistry(registry);
  assert.equal(refs.length, 17, refs.join(','));
  assert.ok(refs.includes('openrouter/meta/muse-ember-1.1:free'));
  assert.equal(refs.includes('cohere/command-r-08-2024'), false);
  assert.equal(refs.includes('freellmapi/auto'), true, 'WS698: owner-attested meta-router is in the derived pool');
  const strong = refs.filter(r => {
    const p = registry.models.find(m => m.ref === r)?.cost_evidence?.pricing;
    return p && String(p.prompt) === '0' && String(p.completion) === '0';
  });
  assert.equal(strong.length, 9);
  const pool = rankFreePool(refs.map(r => ({
    ref: r,
    verifiedFreeRefs: refs,
    pricing: registry.models.find(m => m.ref === r)?.cost_evidence?.pricing || null,
  })), { nowMs: Date.now(), entries: [] });
  assert.equal(pool.ordered.length, 17);
  assert.equal(pool.excluded.length, 0);
});

const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
function writeCliFixture(dir) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/calc.mjs';\ntest('add', () => assert.equal(add(2,3),5));\n");
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws696-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const evDir = path.join(dir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const entry = {
    provider: 'prov', model_id: 'free-x', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test')],
  };
  const pins = [{ ref: 'prov/free-x', provider: 'prov', model_id: 'free-x', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(entry), cost_source: 'fixture:ws696' }];
  const entriesFile = path.join(dir, 'entries.json');
  fs.writeFileSync(entriesFile, JSON.stringify({ entries: [entry], pins, evidenceRoot: dir }));
  const taskFile = path.join(dir, 'task.json');
  fs.writeFileSync(taskFile, JSON.stringify({ id: 'WS696-CLI', title: 'Fix add()', description: 'add returns a-b', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' }));
  return { repo, taskFile, entriesFile };
}

test('WS696 autonomous CLI: --allow-ungated-fixture without env confirmation is BLOCKED', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws696-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { repo, taskFile, entriesFile } = writeCliFixture(dir);
  const cli = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
  const env = { ...process.env };
  delete env.CAI_UNGATED_FIXTURE;
  const r = spawnSync(process.execPath, [cli, '--task', taskFile, '--root', repo, '--workspace', path.join(dir, 'ws'), '--model-ref', 'prov/free-x', '--snapshot-entries', entriesFile, '--no-policy', '--allow-ungated-fixture'], { cwd: ROOT, encoding: 'utf8', timeout: 120000, env });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /allow-ungated-fixture/);
  assert.equal(fs.existsSync(path.join(dir, 'ws', 'autonomous-report.json')), false);
});
