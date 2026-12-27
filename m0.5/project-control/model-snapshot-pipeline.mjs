#!/usr/bin/env node
/**
 * WS643 Registry -> Verified Snapshot pipeline (CAI side, offline).
 *
 *   Model Registry (WS640) -> identity/version + capability evidence
 *   -> explicit pins (WS642B shared core) -> context/cost/availability
 *   -> Shared Snapshot -> fingerprint verification -> consume.
 *
 * A *verified* snapshot is an envelope {schema, schema_version,
 * created_at, producer, registry_fingerprint, pins_fingerprint,
 * content_hash, snapshot} where content_hash is the SHA-256 of the
 * canonical (key-sorted) JSON of everything except itself. Any tamper,
 * schema drift, stale registry/pins, missing pin, invalid evidence or
 * non-FREE routed model is rejected with a coded reason.
 *
 * Boundaries: pure CAI-side preparation. It reads a registry file +
 * evidence files, writes nothing unless the CLI --out is given by the
 * operator, calls no provider, and never touches the live plugin
 * (sharedCore stays disabled there). Versions are never inferred from
 * refs; FREE requires an explicit pin cost_source; a capability is
 * only verified with evidence (WS640 rules, re-checked on disk when
 * an evidence root is supplied -- required for a verified snapshot).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadModelRegistryFile, createModelRegistry, verifyRegistryEvidence } from './model-registry.mjs';
import {
  validatePins, resolvePinnedRef, buildSharedSnapshot, buildCandidateRefs,
  fingerprintSharedEntry, entryKeyOf, SHARED_SNAPSHOT_SCHEMA,
} from './shared-model-core.mjs';

export const VERIFIED_SNAPSHOT_SCHEMA = 'cai-verified-snapshot-v1';
export const VERIFIED_SNAPSHOT_VERSION = 1;

function sha256Hex(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}
export function canonicalHash(value) { return sha256Hex(canonicalStringify(value)); }

// Registry fingerprint: binds the exact normalized entries (WS640
// fingerprints, which include evidence objects) in key order.
export function registryFingerprint(registry) {
  const rows = [...registry.models]
    .map((m) => ({ key: m.key, fingerprint: m.fingerprint }))
    .sort((a, b) => a.key.localeCompare(b.key));
  return canonicalHash(rows);
}

// Pins fingerprint: binds ref -> identity+fingerprint+cost_source.
export function pinsFingerprint(pins) {
  const rows = [...pins]
    .map((p) => ({ ref: p.ref, provider: p.provider, model_id: p.model_id, model_version: p.model_version, fingerprint: p.fingerprint, cost_source: p.cost_source ?? null }))
    .sort((a, b) => a.ref.localeCompare(b.ref));
  return canonicalHash(rows);
}

function contentHashOf(envelopeWithoutHash) {
  return canonicalHash(envelopeWithoutHash);
}

function resolveRegistry({ registryFile = null, registryEntries = null, evidenceRoot = null } = {}) {
  if (registryFile) {
    const loaded = loadModelRegistryFile(registryFile, { evidenceRoot });
    if (!loaded.ok) return { ok: false, reason: 'REGISTRY_INVALID', errors: loaded.errors };
    return { ok: true, registry: loaded.registry };
  }
  if (Array.isArray(registryEntries)) {
    const created = createModelRegistry(registryEntries);
    if (!created.ok) return { ok: false, reason: 'REGISTRY_INVALID', errors: created.errors };
    if (evidenceRoot) {
      const ev = verifyRegistryEvidence(created.registry, evidenceRoot);
      if (!ev.ok) return { ok: false, reason: ev.reason, detail: ev.detail };
    }
    return { ok: true, registry: created.registry };
  }
  return { ok: false, reason: 'REGISTRY_SOURCE_REQUIRED' };
}

// Validate pipeline pins: shared-core pin rules PLUS explicit
// cost_source for every pin (FREE must have a stated source).
function validatePipelinePins(pins) {
  const base = validatePins(pins);
  const errors = [...base.errors];
  if (Array.isArray(pins)) {
    pins.forEach((pin, i) => {
      if (pin && typeof pin === 'object' && (typeof pin.cost_source !== 'string' || !pin.cost_source.trim())) {
        errors.push({ code: 'COST_SOURCE_MISSING', field: `pins[${i}].cost_source`, ref: pin.ref ?? null });
      }
    });
  }
  return { ok: errors.length === 0, errors, byRef: base.byRef };
}

export function buildVerifiedSnapshot({
  registryFile = null, registryEntries = null, pins = [],
  evidenceRoot = null, runtimeProfiles = {}, profilePolicy = undefined,
  createdAt = null, producer = 'cai-model-snapshot-pipeline-ws643',
} = {}) {
  const stages = [];
  const fail = (reason, detail = null) => ({
    ok: false, status: 'BLOCKED', reason, detail, stages,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  });

  if (!evidenceRoot) return fail('EVIDENCE_ROOT_REQUIRED', 'a verified snapshot requires an evidence root to recompute capability evidence hashes');
  const resolved = resolveRegistry({ registryFile, registryEntries, evidenceRoot });
  if (!resolved.ok) return fail(resolved.reason, resolved.errors || resolved.detail || null);
  stages.push({ stage: 'registry+evidence', ok: true, detail: { models: resolved.registry.models.length } });
  const registry = resolved.registry;

  const pinCheck = validatePipelinePins(pins);
  if (!pinCheck.ok) return fail('PINS_INVALID', pinCheck.errors);
  stages.push({ stage: 'pins', ok: true, detail: { pins: pins.length } });

  // Every pin must resolve exactly against the registry (version is
  // pinned, never inferred); unresolved pins are pipeline failures.
  for (const pin of pins) {
    const r = resolvePinnedRef(pin.ref, pins, registry.models);
    if (!r.ok) return fail('PIN_RESOLUTION_FAILED', { ref: pin.ref, reason: r.reason });
    if (r.entry.cost === 'FREE' && !String(pin.cost_source || '').trim()) {
      return fail('COST_SOURCE_MISSING', { ref: pin.ref });
    }
  }
  stages.push({ stage: 'pin-resolution', ok: true, detail: { resolved: pins.length } });

  // Shared routes are built only from entries passing the core gates
  // (pinned + FREE + AVAILABLE + verified caps + context). PAID and
  // UNKNOWN cost entries can never enter a route: they are recorded
  // in the snapshot's rejected evidence via the core builder result.
  const snapshot = buildSharedSnapshot({ entries: registry.models, pins, runtimeProfiles, profilePolicy });
  stages.push({
    stage: 'shared-snapshot',
    ok: true,
    detail: {
      heavy: snapshot.routes.heavy.refs,
      light: snapshot.routes.light.refs,
    },
  });

  const envelope = {
    schema: VERIFIED_SNAPSHOT_SCHEMA,
    schema_version: VERIFIED_SNAPSHOT_VERSION,
    created_at: createdAt || new Date().toISOString(),
    producer,
    registry_fingerprint: registryFingerprint(registry),
    pins_fingerprint: pinsFingerprint(pins),
    evidence_mode: 'recomputed-on-disk',
    counts: { models: registry.models.length, pins: pins.length },
    snapshot,
    stages,
  };
  envelope.content_hash = contentHashOf(envelope);
  return {
    ok: true, status: 'VERIFIED', envelope,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
}

export function verifyVerifiedSnapshot(envelope, {
  registryFile = null, registryEntries = null, pins = null, evidenceRoot = null,
} = {}) {
  const fail = (reason, detail = null) => ({ ok: false, status: 'BLOCKED', reason, detail, authorization: { granted: false, decision: 'NOT_GRANTED' } });
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return fail('ENVELOPE_INVALID');
  if (envelope.schema !== VERIFIED_SNAPSHOT_SCHEMA) return fail('SCHEMA_INVALID', envelope.schema ?? null);
  if (envelope.schema_version !== VERIFIED_SNAPSHOT_VERSION) return fail('SCHEMA_VERSION_UNSUPPORTED', envelope.schema_version ?? null);
  const { content_hash: claimedHash, ...rest } = envelope;
  if (typeof claimedHash !== 'string' || contentHashOf(rest) !== claimedHash) {
    return fail('CONTENT_HASH_MISMATCH', { claimed: claimedHash ?? null });
  }
  const snap = envelope.snapshot;
  if (!snap || snap.schema !== SHARED_SNAPSHOT_SCHEMA) return fail('SNAPSHOT_SCHEMA_INVALID');
  const snapPins = snap.pins || [];
  const effectivePins = pins ?? snapPins;
  const pinCheck = validatePipelinePins(effectivePins);
  if (!pinCheck.ok) return fail('PINS_INVALID', pinCheck.errors);
  if (pins && pinsFingerprint(pins) !== envelope.pins_fingerprint) {
    return fail('PINS_FINGERPRINT_MISMATCH', { envelope: envelope.pins_fingerprint });
  }

  // Every routed ref must resolve against the snapshot's own entries
  // with a matching fingerprint, and its entry must be FREE with an
  // explicit cost_source pin.
  const routedRefs = [...(snap.routes?.heavy?.refs || []), ...(snap.routes?.light?.refs || [])];
  for (const ref of routedRefs) {
    const r = resolvePinnedRef(ref, effectivePins, snap.entries || []);
    if (!r.ok) return fail('ROUTE_REF_UNRESOLVED', { ref, reason: r.reason });
    if (r.entry.cost !== 'FREE') return fail('ROUTED_MODEL_NOT_FREE', { ref, key: r.key, cost: r.entry.cost });
    const pin = pinCheck.byRef.get(ref);
    if (!pin || !String(pin.cost_source || '').trim()) return fail('COST_SOURCE_MISSING', { ref });
  }

  // Optional freshness: supplied registry must be the one the snapshot
  // was built from (else the snapshot is stale).
  if (registryFile || registryEntries) {
    const resolved = resolveRegistry({ registryFile, registryEntries, evidenceRoot });
    if (!resolved.ok) return fail(resolved.reason, resolved.errors || resolved.detail || null);
    if (registryFingerprint(resolved.registry) !== envelope.registry_fingerprint) {
      return fail('REGISTRY_FINGERPRINT_MISMATCH', { envelope: envelope.registry_fingerprint });
    }
    // Snapshot entries must match current registry fingerprints.
    const currentByKey = new Map(resolved.registry.models.map((m) => [m.key, m]));
    for (const e of snap.entries || []) {
      const cur = currentByKey.get(e.key);
      if (!cur) return fail('SNAPSHOT_ENTRY_STALE', { key: e.key });
      if (fingerprintSharedEntry(cur) !== e.fingerprint) return fail('SNAPSHOT_ENTRY_STALE', { key: e.key });
    }
  } else if (evidenceRoot) {
    // Evidence-only re-verification against the snapshot's own entries.
    const rebuilt = createModelRegistry((snap.entries || []).map((e) => {
      const { key, fingerprint, ...restEntry } = e;
      return restEntry;
    }));
    if (!rebuilt.ok) return fail('SNAPSHOT_REGISTRY_INVALID', rebuilt.errors);
    const ev = verifyRegistryEvidence(rebuilt.registry, evidenceRoot);
    if (!ev.ok) return fail(ev.reason, ev.detail);
  }

  return {
    ok: true, status: 'VERIFIED',
    routes: { heavy: snap.routes.heavy.refs, light: snap.routes.light.refs },
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
}

// Consume: verify, then recompute candidate refs from the snapshot's
// entries+pins (with optional runtime profiles). Recomputation must
// agree with the snapshot routes for the no-profile case; with runtime
// profiles, unhealthy primaries drop out and fallbacks advance.
export function consumeVerifiedSnapshot(envelope, { runtimeProfiles = {}, profilePolicy = undefined, ...verifyOpts } = {}) {
  const verified = verifyVerifiedSnapshot(envelope, verifyOpts);
  if (!verified.ok) return verified;
  const snap = envelope.snapshot;
  const recomputed = {};
  for (const route of ['heavy', 'light']) {
    const rep = snap.routes[route].requirements;
    const built = buildCandidateRefs({
      entries: snap.entries, pins: snap.pins, taskType: rep.task_type,
      contextRequired: rep.context_required, runtimeProfiles, profilePolicy,
    });
    recomputed[route] = built.refs || [];
  }
  return {
    ok: true, status: 'CONSUMED',
    routes: recomputed,
    snapshot_routes: verified.routes,
    registry_fingerprint: envelope.registry_fingerprint,
    pins_fingerprint: envelope.pins_fingerprint,
    content_hash: envelope.content_hash,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/model-snapshot-pipeline.mjs build --registry <registry.json> --pins <pins.json> --evidence-root <dir> [--out <snapshot.json>] [--created-at <iso>]',
    '       node m0.5/project-control/model-snapshot-pipeline.mjs verify --snapshot <verified.json> [--registry <registry.json>] [--pins <pins.json>] [--evidence-root <dir>]',
    '  Offline pipeline: validates registry/evidence/pins, builds or verifies a fingerprinted snapshot. Calls no provider.',
    '  Exit 0 = ok, 1 = blocked/failed, 2 = usage error.',
  ].join('\n'));
}
function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const cmd = argv[0];
  if (argv.includes('--help') || !['build', 'verify'].includes(cmd)) { usage(); return argv.includes('--help') ? 0 : 2; }
  if (cmd === 'build') {
    if (!get('--registry') || !get('--pins') || !get('--evidence-root')) { usage(); return 2; }
    let pins;
    try { pins = JSON.parse(fs.readFileSync(get('--pins'), 'utf8')); }
    catch (e) { console.log(`SNAPSHOT_PIPELINE: BLOCKED PINS_UNREADABLE: ${String(e.message || e).slice(0, 200)}`); return 1; }
    if (pins && !Array.isArray(pins) && Array.isArray(pins.pins)) pins = pins.pins;
    const built = buildVerifiedSnapshot({
      registryFile: path.resolve(get('--registry')), pins,
      evidenceRoot: path.resolve(get('--evidence-root')), createdAt: get('--created-at'),
    });
    if (get('--out')) {
      const outAbs = path.resolve(get('--out'));
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, `${JSON.stringify(built.envelope ?? built, null, 2)}\n`);
      console.log(`SNAPSHOT_PIPELINE: ${built.status} (written to ${get('--out')})`);
    } else {
      console.log(JSON.stringify(built, null, 2));
    }
    return built.ok ? 0 : 1;
  }
  // verify
  if (!get('--snapshot')) { usage(); return 2; }
  let envelope;
  try { envelope = JSON.parse(fs.readFileSync(get('--snapshot'), 'utf8')); }
  catch (e) { console.log(`SNAPSHOT_PIPELINE: BLOCKED SNAPSHOT_UNREADABLE: ${String(e.message || e).slice(0, 200)}`); return 1; }
  let pins = null;
  if (get('--pins')) {
    try { pins = JSON.parse(fs.readFileSync(get('--pins'), 'utf8')); if (pins && !Array.isArray(pins) && Array.isArray(pins.pins)) pins = pins.pins; }
    catch (e) { console.log(`SNAPSHOT_PIPELINE: BLOCKED PINS_UNREADABLE: ${String(e.message || e).slice(0, 200)}`); return 1; }
  }
  const res = consumeVerifiedSnapshot(envelope, {
    registryFile: get('--registry') ? path.resolve(get('--registry')) : null,
    pins, evidenceRoot: get('--evidence-root') ? path.resolve(get('--evidence-root')) : null,
  });
  console.log(JSON.stringify(res, null, 2));
  return res.ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
