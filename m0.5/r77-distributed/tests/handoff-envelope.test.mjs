import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildHandoffManifest } from '../src/handoff.js';
import { signHandoffEnvelope, verifyHandoffEnvelope, verifyHandoffEnvelopeAndArtifacts } from '../src/handoff-envelope.js';

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-env-')); }
function mkPkg() {
  const d = mk(); const pkg = path.join(d, 'pkg'); fs.mkdirSync(pkg, {recursive:true});
  fs.writeFileSync(path.join(pkg,'checkpoint.json'), JSON.stringify({step:1,completed:['s1'],unfinished:['s2']}));
  fs.writeFileSync(path.join(pkg,'step1.txt'), 'ok\n');
  const manifest = buildHandoffManifest({ taskId:'t1', baseRevision:'HEAD', fromOwner:'tvbox', toOwner:'macbox', fencingToken:2, files:[{rel:'checkpoint.json',abs:path.join(pkg,'checkpoint.json')},{rel:'step1.txt',abs:path.join(pkg,'step1.txt')}], checkpoint:{step:1,completed:['s1'],unfinished:['s2']} });
  return {d,pkg,manifest};
}

test('handoff envelope valid sign+verify', () => {
  const {pkg,manifest} = mkPkg();
  const secret = crypto.randomBytes(32);
  const env = signHandoffEnvelope({ manifest, secret, handoffId:'h1', previousFencingToken:1, nextFencingToken:2 });
  const v = verifyHandoffEnvelope(env, secret, { expectedTaskId:'t1', expectedDestination:'macbox' });
  assert.equal(v.ok, true);
  const va = verifyHandoffEnvelopeAndArtifacts({ env, secret, pkgDir:pkg, expectedTaskId:'t1', expectedDestination:'macbox' });
  assert.equal(va.ok, true);
});

test('handoff envelope rejects invalid signature', () => {
  const {manifest} = mkPkg();
  const secret = crypto.randomBytes(32);
  const env = signHandoffEnvelope({ manifest, secret, handoffId:'h1', previousFencingToken:1, nextFencingToken:2 });
  env.mac = '0'.repeat(64);
  const v = verifyHandoffEnvelope(env, secret);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'MAC_MISMATCH');
});

test('handoff envelope rejects manifest modification', () => {
  const {manifest} = mkPkg();
  const secret = crypto.randomBytes(32);
  const env = signHandoffEnvelope({ manifest, secret, handoffId:'h1', previousFencingToken:1, nextFencingToken:2 });
  env.manifest.baseRevision = 'evil';
  const v = verifyHandoffEnvelope(env, secret);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'MANIFEST_HASH_MISMATCH');
});

test('handoff envelope rejects stale fencing generation', () => {
  const {manifest} = mkPkg();
  const secret = crypto.randomBytes(32);
  assert.throws(() => signHandoffEnvelope({ manifest, secret, handoffId:'h1', previousFencingToken:2, nextFencingToken:2 }), /BAD_NEXT_FT/);
});

test('handoff envelope rejects missing artifact', () => {
  const {pkg,manifest} = mkPkg();
  const secret = crypto.randomBytes(32);
  const env = signHandoffEnvelope({ manifest, secret, handoffId:'h1', previousFencingToken:1, nextFencingToken:2 });
  fs.rmSync(path.join(pkg,'step1.txt'));
  const v = verifyHandoffEnvelopeAndArtifacts({ env, secret, pkgDir:pkg });
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'ARTIFACT_VERIFY_FAILED');
});

test('handoff envelope rejects destination mismatch', () => {
  const {manifest} = mkPkg();
  const secret = crypto.randomBytes(32);
  const env = signHandoffEnvelope({ manifest, secret, handoffId:'h1', previousFencingToken:1, nextFencingToken:2 });
  const v = verifyHandoffEnvelope(env, secret, { expectedDestination:'tvbox' });
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'DEST_MISMATCH');
});
