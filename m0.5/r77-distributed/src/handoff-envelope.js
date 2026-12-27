import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildHandoffManifest, verifyHandoffManifest } from './handoff.js';
import { canonical } from './sign.js';

export const HANDOFF_ENVELOPE_VERSION = 'r77-handoff-envelope-v1';
export const HANDOFF_ALG = 'HMAC-SHA256';

export { canonical };

export function payloadHash(manifest) {
  return crypto.createHash('sha256').update(canonical(manifest)).digest('hex');
}

export function signHandoffEnvelope({ manifest, secret, handoffId, previousFencingToken, nextFencingToken, leaseState = null, replayNonce = null }) {
  if (!manifest || typeof manifest !== 'object') throw new Error('BAD_MANIFEST');
  if (typeof handoffId !== 'string' || !handoffId) throw new Error('BAD_HANDOFF_ID');
  if (!Number.isInteger(previousFencingToken) || previousFencingToken < 0) throw new Error('BAD_PREV_FT');
  if (!Number.isInteger(nextFencingToken) || nextFencingToken <= previousFencingToken) throw new Error('BAD_NEXT_FT');
  const secretBuf = Buffer.isBuffer(secret) ? secret : Buffer.from(secret);
  if (secretBuf.length < 32) throw new Error('SECRET_TOO_SHORT');
  const core = {
    version: HANDOFF_ENVELOPE_VERSION,
    alg: HANDOFF_ALG,
    handoffId,
    taskId: manifest.taskId,
    baseRevision: manifest.baseRevision,
    source: manifest.fromOwner,
    destination: manifest.toOwner,
    workspaceIdentity: manifest.workspaceIdentity || null,
    previousFencingToken,
    nextFencingToken,
    leaseState,
    checkpoint: manifest.checkpoint || null,
    completedWork: manifest.completedWork || manifest.checkpoint?.completed || null,
    unfinishedWork: manifest.unfinishedWork || manifest.checkpoint?.unfinished || null,
    artifactInventory: (manifest.files || []).map(f => ({ path: f.path, sha256: f.sha256, size: f.size })),
    manifestPayloadHash: payloadHash(manifest),
    replayNonce: replayNonce || handoffId,
  };
  const mac = crypto.createHmac('sha256', secretBuf).update(canonical(core)).digest('hex');
  return { ...core, manifest, mac };
}

export function verifyHandoffEnvelope(env, secret, { expectedTaskId = null, expectedDestination = null, maxAgeMs = 24 * 3600000, now = Date.now() } = {}) {
  if (!env || typeof env !== 'object') return { ok: false, reason: 'BAD_ENVELOPE' };
  if (env.version !== HANDOFF_ENVELOPE_VERSION) return { ok: false, reason: 'BAD_VERSION' };
  if (env.alg !== HANDOFF_ALG) return { ok: false, reason: 'BAD_ALG' };
  const { mac, manifest, ...core } = env;
  if (typeof mac !== 'string' || !/^[a-f0-9]{64}$/.test(mac)) return { ok: false, reason: 'BAD_MAC' };
  if (typeof core.handoffId !== 'string' || !core.handoffId) return { ok: false, reason: 'BAD_HANDOFF_ID' };
  if (typeof core.taskId !== 'string' || !core.taskId) return { ok: false, reason: 'BAD_TASK_ID' };
  if (expectedTaskId && core.taskId !== expectedTaskId) return { ok: false, reason: 'TASK_ID_MISMATCH' };
  if (expectedDestination && core.destination !== expectedDestination) return { ok: false, reason: 'DEST_MISMATCH' };
  if (!Number.isInteger(core.previousFencingToken) || !Number.isInteger(core.nextFencingToken) || core.nextFencingToken <= core.previousFencingToken) return { ok: false, reason: 'BAD_FENCING' };
  if (!manifest || manifest.taskId !== core.taskId) return { ok: false, reason: 'MANIFEST_TASK_MISMATCH' };
  if (payloadHash(manifest) !== core.manifestPayloadHash) return { ok: false, reason: 'MANIFEST_HASH_MISMATCH' };
  const inv = Array.isArray(core.artifactInventory) ? core.artifactInventory : [];
  const mf = Array.isArray(manifest.files) ? manifest.files : [];
  if (canonical(inv) !== canonical(mf.map(f => ({ path: f.path, sha256: f.sha256, size: f.size })))) return { ok: false, reason: 'INVENTORY_MISMATCH' };
  const secretBuf = Buffer.isBuffer(secret) ? secret : Buffer.from(secret);
  if (secretBuf.length < 32) return { ok: false, reason: 'SECRET_TOO_SHORT' };
  const expected = crypto.createHmac('sha256', secretBuf).update(canonical(core)).digest('hex');
  const a = Buffer.from(expected, 'hex'); const b = Buffer.from(mac, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'MAC_MISMATCH' };
  return { ok: true, core, manifest };
}

export function verifyHandoffEnvelopeAndArtifacts({ env, secret, pkgDir, expectedTaskId = null, expectedDestination = null }) {
  const v = verifyHandoffEnvelope(env, secret, { expectedTaskId, expectedDestination });
  if (!v.ok) return v;
  const mv = verifyHandoffManifest(pkgDir, v.manifest);
  if (!mv.ok) return { ok: false, reason: 'ARTIFACT_VERIFY_FAILED', errors: mv.errors };
  return { ok: true, core: v.core, manifest: v.manifest };
}

export { buildHandoffManifest, verifyHandoffManifest };
