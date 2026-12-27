import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyArtifactChecksums } from '../board-transport.mjs';

test('G12: conflicting duplicate artifact checksum rejected', () => {
  const items=[
    {path:'out/a.txt', sha256:'a'.repeat(64), bytes_b64:Buffer.from('').toString('base64')},
    {path:'out/a.txt', sha256:'b'.repeat(64), bytes_b64:Buffer.from('x').toString('base64')},
  ];
  const r=verifyArtifactChecksums(items);
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.reason==='CONFLICTING_DUPLICATE_ARTIFACT' || e.reason==='CHECKSUM_MISMATCH'));
});

test('G12: identical artifact duplicate is idempotent-ok', () => {
  const b=Buffer.from('same'); const h=crypto.createHash('sha256').update(b).digest('hex');
  const items=[
    {path:'out/a.txt', sha256:h, bytes_b64:b.toString('base64')},
    {path:'out/a.txt', sha256:h, bytes_b64:b.toString('base64')},
  ];
  const r=verifyArtifactChecksums(items);
  assert.equal(r.ok,true);
});
