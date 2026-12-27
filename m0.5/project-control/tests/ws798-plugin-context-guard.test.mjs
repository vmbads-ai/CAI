// WS798 plugin context guard / sharedCore snapshot pin.
// Vendor plugin copy and project-control core must stay byte-identical,
// plugin-pin.json must match the tracked plugin files, and a drifted
// snapshot (schema/core_version/fingerprint/route) must fail closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { verifyPluginContext, SHARED_CORE_VERSION } from '../shared-model-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const VENDOR = path.join(ROOT, 'vendor-model-fallback');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const snapshot = () => JSON.parse(fs.readFileSync(path.join(VENDOR, 'shared-snapshot.json'), 'utf8'));

test('WS798 shared core copies are byte-identical (no live/vendor drift)', () => {
  assert.equal(
    shaFile(path.join(ROOT, 'm0.5/project-control/shared-model-core.mjs')),
    shaFile(path.join(VENDOR, 'shared-model-core.mjs')),
  );
});

test('WS798 plugin-pin.json matches tracked plugin files, PolyForm Noncommercial', () => {
  const pin = JSON.parse(fs.readFileSync(path.join(VENDOR, 'plugin-pin.json'), 'utf8'));
  assert.equal(pin.schema, 'cai-plugin-pin-v1');
  assert.equal(pin.distribution, 'PolyForm-Noncommercial-1.0.0');
  assert.equal(pin.core_version, SHARED_CORE_VERSION);
  assert.equal(pin.shared_core_enabled_default, false);
  for (const [file, expected] of Object.entries(pin.files)) {
    assert.equal(shaFile(path.join(VENDOR, file)), expected, file);
  }
  const chain = JSON.parse(fs.readFileSync(path.join(VENDOR, 'fallback-chain.json'), 'utf8'));
  assert.equal(chain.sharedCore?.enabled, false, 'sharedCore stays off until pin verified on live copy');
});

test('WS798 verifyPluginContext accepts the pinned snapshot', () => {
  const result = verifyPluginContext(snapshot());
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  assert.equal(result.grants_authorization, false);
});

test('WS798 verifyPluginContext fails closed on drift', () => {
  const cases = [
    [{ schema: 'other' }, 'SCHEMA_MISMATCH'],
    [{ core_version: 'ws9999-9' }, 'CORE_VERSION_MISMATCH'],
    [{ pins: [] }, 'PINS_MISSING'],
    [{ routes: {} }, 'ROUTE_REQUIREMENTS_INVALID:heavy'],
  ];
  for (const [patch, reason] of cases) {
    const result = verifyPluginContext({ ...snapshot(), ...patch });
    assert.equal(result.ok, false, reason);
    assert.ok(result.reasons.includes(reason), JSON.stringify(result.reasons));
  }
  const tampered = snapshot();
  tampered.entries = tampered.entries.map((e) => ({ ...e, context_limit: e.context_limit + 1 }));
  const result = verifyPluginContext(tampered);
  assert.equal(result.ok, false);
  assert.ok(result.reasons.some((r) => r.startsWith('PIN_UNRESOLVED:')), JSON.stringify(result.reasons));
  assert.equal(verifyPluginContext(null).ok, false);
});
