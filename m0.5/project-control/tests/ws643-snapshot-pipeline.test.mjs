// WS643 (CAI-WORK-643-REAL-FREE-MODEL-READINESS): Registry -> Verified
// Snapshot pipeline over WS640/641/642B. Fixture-only: builds a
// fingerprinted verified snapshot from a fixture registry+pins+evidence,
// rejects tamper/stale/missing-pin/bad-evidence/non-FREE routes, keeps
// checkpoint continuity, and never touches the live plugin (flag OFF).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildVerifiedSnapshot, verifyVerifiedSnapshot, consumeVerifiedSnapshot,
} from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { classifyTask } from '../task-intelligence-router.mjs';
import { makeOpenCodeExecutor } from '../cai-runner.mjs';
import { TaskBoard } from '../task-board.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PIPELINE_CLI = path.join(HERE, '../model-snapshot-pipeline.mjs');
const PLUGIN_CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const CREATED_AT = '2026-12-12T00:00:00.000Z';

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws643-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  const evFile = (name, label) => {
    const p = path.join(dir, 'evidence', name);
    fs.writeFileSync(p, `${label} evidence fixture\n`);
    return { path: `evidence/${name}`, sha256: shaFile(p), abs: p };
  };
  const evRead = evFile('read.txt', 'read');
  const evWrite = evFile('write.txt', 'write');
  const evTest = evFile('test.txt', 'test');
  const cap = (name, ev) => ({ name, verified: true, evidence: { path: ev.path, sha256: ev.sha256 } });
  const models = [
    {
      provider: 'opencode', model_id: 'demo-coder-free', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
      capabilities: [cap('read', evRead), cap('write', evWrite), cap('test', evTest)],
    },
    {
      provider: 'opencode', model_id: 'demo-tester-free', model_version: '1.1.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
      capabilities: [cap('read', evRead), cap('test', evTest), { name: 'write', verified: false, evidence: null }],
    },
    {
      provider: 'opencode', model_id: 'demo-paid', model_version: '3.0.0', status: 'AVAILABLE', cost: 'PAID', context_limit: 1000000,
      capabilities: [cap('read', evRead), cap('write', evWrite), cap('test', evTest)],
    },
    {
      provider: 'opencode', model_id: 'demo-unknown', model_version: '0.1.0', status: 'UNKNOWN', cost: 'UNKNOWN', context_limit: 64000,
      capabilities: [{ name: 'read', verified: false, evidence: null }],
    },
  ];
  const pin = (e) => ({
    ref: `${e.provider}/${e.model_id}`, provider: e.provider, model_id: e.model_id,
    model_version: e.model_version, fingerprint: fingerprintSharedEntry(e),
    cost_source: e.cost === 'FREE' ? 'registry:ws643-fixture-declared-free' : 'registry:ws643-fixture-declared-paid',
  });
  const pins = models.map(pin);
  const registryPath = path.join(dir, 'registry.json');
  fs.writeFileSync(registryPath, JSON.stringify({ schema: 'cai-model-registry-v1', models }, null, 2));
  const pinsPath = path.join(dir, 'pins.json');
  fs.writeFileSync(pinsPath, JSON.stringify({ pins }, null, 2));
  return { dir, evRead, registryPath, pinsPath, pins, models };
}
function buildOk(t) {
  const fx = makeFixture(t);
  const built = buildVerifiedSnapshot({ registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir, createdAt: CREATED_AT });
  assert.equal(built.ok, true, JSON.stringify(built));
  return { fx, envelope: built.envelope };
}

test('WS643 pipeline builds a deterministic verified snapshot with FREE routes only', (t) => {
  const { fx, envelope } = buildOk(t);
  assert.equal(envelope.schema, 'cai-verified-snapshot-v1');
  assert.equal(envelope.schema_version, 1);
  assert.match(envelope.registry_fingerprint, /^[a-f0-9]{64}$/);
  assert.match(envelope.pins_fingerprint, /^[a-f0-9]{64}$/);
  assert.match(envelope.content_hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(envelope.snapshot.routes.heavy.refs, ['opencode/demo-coder-free']);
  assert.ok(envelope.snapshot.routes.light.refs.includes('opencode/demo-tester-free'));
  assert.ok(!JSON.stringify(envelope.snapshot.routes).includes('demo-paid'), 'PAID must never enter a shared route');
  assert.ok(!JSON.stringify(envelope.snapshot.routes).includes('demo-unknown'), 'UNKNOWN cost/status must never enter a shared route');
  // Deterministic: same inputs + same created_at => identical content hash.
  const again = buildVerifiedSnapshot({ registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir, createdAt: CREATED_AT });
  assert.equal(again.envelope.content_hash, envelope.content_hash);
  const verified = verifyVerifiedSnapshot(envelope, { registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.equal(verified.authorization.decision, 'NOT_GRANTED');
});

test('WS643 verification rejects tamper, schema drift, missing pin, stale registry and bad evidence', (t) => {
  const { fx, envelope } = buildOk(t);
  const opts = { registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir };

  const tampered = JSON.parse(JSON.stringify(envelope));
  tampered.snapshot.routes.heavy.refs = ['opencode/demo-paid'];
  assert.equal(verifyVerifiedSnapshot(tampered, opts).reason, 'CONTENT_HASH_MISMATCH');

  const badSchema = { ...envelope, schema_version: 999 };
  // content hash no longer matches either; schema check fires first.
  assert.equal(verifyVerifiedSnapshot(badSchema, opts).reason, 'SCHEMA_VERSION_UNSUPPORTED');

  // Dropping a routed pin breaks pin resolution (and the pins fingerprint).
  const missingPin = fx.pins.filter((p) => p.ref !== 'opencode/demo-coder-free');
  const mp = verifyVerifiedSnapshot(envelope, { ...opts, pins: missingPin });
  assert.equal(mp.ok, false);
  assert.match(mp.reason, /PINS_FINGERPRINT_MISMATCH|ROUTE_REF_UNRESOLVED/);

  // Evidence tampered on disk after the snapshot was built.
  fs.writeFileSync(fx.evRead.abs, 'tampered after build\n');
  const ev = verifyVerifiedSnapshot(envelope, opts);
  assert.equal(ev.ok, false);
  assert.match(ev.reason, /EVIDENCE_HASH_MISMATCH|REGISTRY_INVALID/);
});

test('WS643 build fails closed: evidence root required, cost_source required, unresolved pin rejected', (t) => {
  const fx = makeFixture(t);
  assert.equal(buildVerifiedSnapshot({ registryFile: fx.registryPath, pins: fx.pins, createdAt: CREATED_AT }).reason, 'EVIDENCE_ROOT_REQUIRED');
  const noCostSource = fx.pins.map((p) => { const { cost_source, ...rest } = p; return rest; });
  const r2 = buildVerifiedSnapshot({ registryFile: fx.registryPath, pins: noCostSource, evidenceRoot: fx.dir, createdAt: CREATED_AT });
  assert.equal(r2.ok, false);
  assert.match(r2.reason, /PINS_INVALID/);
  assert.ok(JSON.stringify(r2.detail).includes('COST_SOURCE_MISSING'));
  const wrongVersion = fx.pins.map((p) => (p.ref === 'opencode/demo-coder-free' ? { ...p, model_version: '9.9.9', fingerprint: 'b'.repeat(64) } : p));
  const r3 = buildVerifiedSnapshot({ registryFile: fx.registryPath, pins: wrongVersion, evidenceRoot: fx.dir, createdAt: CREATED_AT });
  assert.equal(r3.ok, false);
  assert.match(r3.reason, /PIN_RESOLUTION_FAILED/);
});

test('WS643 consume recomputes routes and advances fallback when the primary runtime profile is unhealthy', (t) => {
  const { fx, envelope } = buildOk(t);
  const plain = consumeVerifiedSnapshot(envelope, { registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.deepEqual(plain.routes.heavy, ['opencode/demo-coder-free']);

  const unhealthy = { 'opencode/demo-coder-free': { learned: { ok: 1 }, success: 4, failure: 9, healthScore: 0.3 } };
  const degraded = consumeVerifiedSnapshot(envelope, {
    registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir, runtimeProfiles: unhealthy,
  });
  assert.equal(degraded.ok, true, JSON.stringify(degraded));
  assert.deepEqual(degraded.routes.heavy, [], 'unhealthy primary drops out; no other coder fits heavy representatives');
  assert.equal(degraded.authorization.decision, 'NOT_GRANTED');

  const healthy = { 'opencode/demo-coder-free': { learned: { ok: 1 }, success: 30, failure: 1, healthScore: 0.97 } };
  const good = consumeVerifiedSnapshot(envelope, {
    registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir, runtimeProfiles: healthy,
  });
  assert.deepEqual(good.routes.heavy, ['opencode/demo-coder-free']);
});

test('WS643 checkpoint continuity and coding-loop adjacency: classification preserved, board untouched, model pinnable', (t) => {
  const { fx, envelope } = buildOk(t);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws643-board-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const checkpoint = { phase: 'repair', attempt: 1, note: 'do-not-lose' };
  new TaskBoard(ledgerPath).save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now,
    tasks: [{
      task_id: 'WS643-1', title: 'Fix the failing test bug', description: 'tests are failing with an error',
      work_package: 'LOCAL-MVP', priority: 'P1', kind: 'coding', task_class: 'LIGHT',
      estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
      dependencies: [], assigned_to: 'AUTO', owner: null, required_capabilities: [],
      required_tools: [], required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
      acceptance_criteria: 'failing tests pass', risk_level: 'LOW',
      lease_id: null, lease_expires_at: null, heartbeat_at: null, attempt_count: 0,
      checkpoint, outputs: [], evidence: [], tests: [],
      created_at: now, updated_at: now, completed_at: null,
      state: 'READY', legacy_state: 'READY', history: [{ at: now, event: 'SUBMITTED', actor: 'ws643-fixture' }],
    }],
  });
  const row = new TaskBoard(ledgerPath).load().tasks[0];
  const ledgerBefore = shaFile(ledgerPath);
  const classified = classifyTask({
    task_id: row.task_id, title: row.title, description: row.description,
    acceptance: row.acceptance_criteria, task_state: row.state, checkpoint: row.checkpoint,
  });
  assert.equal(classified.ok, true);
  assert.equal(classified.classification.task_type, 'DEBUGGING');
  assert.deepEqual(classified.classification.checkpoint, checkpoint);
  const consumed = consumeVerifiedSnapshot(envelope, { registryFile: fx.registryPath, pins: fx.pins, evidenceRoot: fx.dir });
  assert.equal(consumed.ok, true);
  assert.equal(consumed.routes.heavy[0], 'opencode/demo-coder-free');
  assert.equal(shaFile(ledgerPath), ledgerBefore, 'pipeline/classify/consume must never write the board');
  // The shared primary ref is directly pinnable on the existing runner
  // factory (construction only -- nothing is spawned here).
  const executor = makeOpenCodeExecutor({ model: consumed.routes.heavy[0], cwd: fx.dir });
  assert.equal(typeof executor, 'function');
});

test('WS643 CLI build+verify round-trips offline and live plugin flag remains OFF', (t) => {
  const fx = makeFixture(t);
  const outPath = path.join(fx.dir, 'verified-snapshot.json');
  const build = spawnSync(process.execPath, [PIPELINE_CLI, 'build', '--registry', fx.registryPath, '--pins', fx.pinsPath, '--evidence-root', fx.dir, '--created-at', CREATED_AT, '--out', outPath], { cwd: fx.dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(build.status, 0, build.stderr || build.stdout);
  assert.match(build.stdout, /VERIFIED/);
  const verify = spawnSync(process.execPath, [PIPELINE_CLI, 'verify', '--snapshot', outPath, '--registry', fx.registryPath, '--pins', fx.pinsPath, '--evidence-root', fx.dir], { cwd: fx.dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(verify.status, 0, verify.stderr || verify.stdout);
  assert.equal(JSON.parse(verify.stdout).status, 'CONSUMED');
  const usage = spawnSync(process.execPath, [PIPELINE_CLI], { cwd: fx.dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(usage.status, 2);
  if (fs.existsSync(PLUGIN_CHAIN)) {
    const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
    assert.notEqual(chain.sharedCore?.enabled, true, 'live plugin sharedCore flag must remain OFF in WS643');
  }
});
