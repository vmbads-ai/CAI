// WS645 (CAI-WORK-645-LOCAL-MODEL-IDENTITY): local llama models gain
// immutable identity from recomputed artifact digests (never from
// mutable tags or runtime version), enter the WS640 registry and
// pinned snapshots with evidence, and are rejected from routes when
// capability/context evidence is insufficient. Fixture artifacts are
// tiny; the operational artifacts are validated without re-hashing
// multi-GB model files in the suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import {
  buildLocalIdentityAudit, parseRuntimeProfiles, versionTokenForDigest,
  identitiesToRegistryEntries, identitiesToPins, LOCAL_FREE_COST_SOURCE,
} from '../local-model-identity.mjs';
import { loadModelRegistryFile } from '../model-registry.mjs';
import { buildVerifiedSnapshot, verifyVerifiedSnapshot, consumeVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { classifyTask } from '../task-intelligence-router.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE = path.join(HERE, '../local-model-identity.mjs');
const OPERATIONAL_DIR = path.join(HERE, '../local-models');
const PLUGIN_CHAIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const CHECKED_AT = '2026-12-12T00:00:00.000Z';

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws645-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const blobs = path.join(dir, 'blobs');
  const jan = path.join(dir, 'jan');
  fs.mkdirSync(blobs, { recursive: true });
  fs.mkdirSync(jan, { recursive: true });
  const blobContent = 'fake-gguf-blob-bytes-for-digest-test';
  const blobDigest = crypto.createHash('sha256').update(blobContent).digest('hex');
  fs.writeFileSync(path.join(blobs, `sha256-${blobDigest}`), blobContent);
  fs.writeFileSync(path.join(jan, 'tiny-0.6b-q8_0.gguf'), 'fake-jan-gguf-bytes');
  const scriptPath = path.join(dir, 'start_llama_server.sh');
  fs.writeFileSync(scriptPath, [
    '#!/usr/bin/env bash',
    `MODELS_DIR="${blobs}"`,
    `JAN_MODELS_DIR="${jan}"`,
    'case "$PROFILE" in',
    '  fast)',
    `    MODEL_FILE="$MODELS_DIR/sha256-${blobDigest}"`,
    '    MODEL_ID="tiny:1b-q4_0"',
    '    ;;',
    '  tiny-0.6b-q8_0)',
    '    MODEL_FILE="$JAN_MODELS_DIR/tiny-0.6b-q8_0.gguf"',
    '    MODEL_ID="tiny-0.6b-q8_0"',
    '    ;;',
    'esac',
    '',
  ].join('\n'));
  const configPath = path.join(dir, 'opencode.jsonc');
  fs.writeFileSync(configPath, JSON.stringify({
    providers: {
      'llama-local': {
        models: {
          'tiny-1b-q4_0': { modelID: 'tiny:1b-q4_0', name: 'Tiny 1B', limit: { context: 6144, output: 1024 }, capabilities: { tools: true, input: ['text'], output: ['text'] } },
          'tiny-0.6b-q8_0': { modelID: 'tiny-0.6b-q8_0', name: 'Tiny 0.6B', limit: { context: 4096, output: 768 }, capabilities: { tools: true, input: ['text'], output: ['text'] } },
          'ghost-model': { modelID: 'ghost:9b', name: 'Ghost', limit: { context: 8192, output: 512 }, capabilities: { tools: false, input: ['text'], output: ['text'] } },
        },
      },
    },
  }, null, 2));
  return { dir, blobs, jan, scriptPath, configPath, blobDigest };
}

test('WS645 identity audit derives immutable version tokens from recomputed digests, distinguishes alias/runtime', async (t) => {
  const fx = makeFixture(t);
  const profiles = parseRuntimeProfiles(fs.readFileSync(fx.scriptPath, 'utf8'));
  assert.equal(profiles.profiles.length, 2);
  const built = await buildLocalIdentityAudit({ configPath: fx.configPath, scriptPath: fx.scriptPath, checkedAt: CHECKED_AT });
  assert.equal(built.ok, true, JSON.stringify(built.errors));
  const byRef = Object.fromEntries(built.audit.identities.map((i) => [i.ref, i]));
  const tiny = byRef['llama-local/tiny-1b-q4_0'];
  assert.equal(tiny.classification, 'IMMUTABLE_IDENTITY_VERIFIED');
  assert.equal(tiny.artifact.sha256, fx.blobDigest);
  assert.equal(tiny.artifact.digest_matches_blob_name, true);
  assert.equal(tiny.version, versionTokenForDigest(fx.blobDigest));
  assert.match(tiny.version_basis, /artifact/);
  assert.equal(tiny.alias.runtime_model_id, 'tiny:1b-q4_0');
  assert.equal(tiny.cost_status, 'FREE');
  assert.equal(tiny.cost_source, LOCAL_FREE_COST_SOURCE);
  const janModel = byRef['llama-local/tiny-0.6b-q8_0'];
  assert.equal(janModel.classification, 'IMMUTABLE_IDENTITY_VERIFIED');
  assert.equal(janModel.artifact.digest_matches_blob_name, null);
  const ghost = byRef['llama-local/ghost-model'];
  assert.equal(ghost.classification, 'UNVERIFIED', 'config-only model with no artifact/profile must stay UNVERIFIED');
  assert.equal(ghost.version, null);
});

test('WS645 registry entries + pins carry evidence; tampered identity evidence is detected on disk', async (t) => {
  const fx = makeFixture(t);
  const built = await buildLocalIdentityAudit({ configPath: fx.configPath, scriptPath: fx.scriptPath, checkedAt: CHECKED_AT });
  const outDir = path.join(fx.dir, 'out');
  fs.mkdirSync(path.join(outDir, 'evidence'), { recursive: true });
  const shaByRef = {};
  for (const identity of built.audit.identities) {
    identity.evidence_file = `evidence/${identity.provider}-${identity.model_id}.identity.json`;
    const content = `${JSON.stringify(identity, null, 2)}\n`;
    fs.writeFileSync(path.join(outDir, identity.evidence_file), content);
    shaByRef[identity.ref] = crypto.createHash('sha256').update(content).digest('hex');
  }
  const entries = identitiesToRegistryEntries(built.audit, shaByRef);
  assert.equal(entries.length, 2, 'only identity-verified models become registry entries');
  const registryPath = path.join(outDir, 'operational-registry.json');
  fs.writeFileSync(registryPath, JSON.stringify({ schema: 'cai-model-registry-v1', models: entries }, null, 2));
  const loaded = loadModelRegistryFile(registryPath, { evidenceRoot: outDir });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  const pins = identitiesToPins(built.audit, new Map(entries.map((e) => [`${e.provider}/${e.model_id}@${e.model_version}`, e])));
  assert.equal(pins.length, 2);
  assert.ok(pins.every((p) => p.cost_source === LOCAL_FREE_COST_SOURCE));
  // Stamp one evidence file: WS640 loader must now refuse the registry.
  const evFile = path.join(outDir, entries[0].capabilities[0].evidence.path);
  fs.writeFileSync(evFile, '{"tampered":true}\n');
  const bad = loadModelRegistryFile(registryPath, { evidenceRoot: outDir });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.code === 'EVIDENCE_HASH_MISMATCH'));
});

test('WS645 operational artifacts validate end-to-end (registry+pins+snapshot) with honestly empty routes', (t) => {
  const registryPath = path.join(OPERATIONAL_DIR, 'operational-registry.json');
  const pinsPath = path.join(OPERATIONAL_DIR, 'operational-pins.json');
  if (!fs.existsSync(registryPath)) { t.skip('operational local-models artifacts not generated on this machine'); return; }
  // WS998: bang chung model local chua duong dan may rieng, ban public da
  // loc nen hash bang chung khong con khop so dang ky; chi kiem tren cay rieng tu.
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  const loaded = loadModelRegistryFile(registryPath, { evidenceRoot: OPERATIONAL_DIR });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  assert.equal(loaded.registry.models.length, 8);
  for (const m of loaded.registry.models) {
    assert.equal(m.provider, 'llama-local');
    assert.equal(m.cost, 'FREE');
    assert.match(m.model_version, /^sha256-[a-f0-9]{16}$/);
    // Only the grounded 'read' claim (declared text input + identity record).
    assert.deepEqual(m.capabilities.map((c) => c.name), ['read']);
    assert.equal(m.capabilities[0].verified, true);
  }
  const pins = JSON.parse(fs.readFileSync(pinsPath, 'utf8')).pins;
  assert.equal(pins.length, 8);
  assert.ok(pins.every((p) => p.cost_source === LOCAL_FREE_COST_SOURCE));
  // Snapshot verifies; representatives need test/write + 64k context, so
  // operational routes are correctly empty today (readiness, not routes).
  const snap = buildVerifiedSnapshot({ registryFile: registryPath, pins, evidenceRoot: OPERATIONAL_DIR, createdAt: CHECKED_AT });
  assert.equal(snap.ok, true, JSON.stringify(snap));
  assert.deepEqual(snap.envelope.snapshot.routes.heavy.refs, []);
  assert.deepEqual(snap.envelope.snapshot.routes.light.refs, []);
  const consumed = consumeVerifiedSnapshot(snap.envelope, { registryFile: registryPath, pins, evidenceRoot: OPERATIONAL_DIR });
  assert.equal(consumed.ok, true, JSON.stringify(consumed));
  assert.equal(consumed.authorization.decision, 'NOT_GRANTED');
  // Checkpoint continuity on the operational path (classification is pure).
  const classified = classifyTask({
    title: 'Fix the failing test bug', task_state: 'READY', checkpoint: { step: 'ws645' },
  });
  assert.equal(classified.ok, true);
  assert.deepEqual(classified.classification.checkpoint, { step: 'ws645' });
  if (fs.existsSync(PLUGIN_CHAIN)) {
    const chain = JSON.parse(fs.readFileSync(PLUGIN_CHAIN, 'utf8'));
    assert.notEqual(chain.sharedCore?.enabled, true);
  }
});

test('WS645 CLI builds identities into an out-dir offline; usage errors exit 2', (t) => {
  const fx = makeFixture(t);
  const outDir = path.join(fx.dir, 'cli-out');
  const r = spawnSync(process.execPath, [MODULE, '--out-dir', outDir, '--config', fx.configPath, '--script', fx.scriptPath, '--checked-at', CHECKED_AT], { cwd: fx.dir, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /verified=2\/3/);
  assert.ok(fs.existsSync(path.join(outDir, 'operational-registry.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'operational-pins.json')));
  const usage = spawnSync(process.execPath, [MODULE], { cwd: fx.dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(usage.status, 2);
});
