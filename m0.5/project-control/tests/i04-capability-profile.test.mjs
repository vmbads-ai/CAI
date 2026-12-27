import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCapabilityProfile } from '../capability-profile.mjs';

test('I04: missing capability fails closed', () => {
  const r = validateCapabilityProfile({required_capabilities:['write'],task_class:'LIGHT'}, {capabilities:['read']});
  assert.equal(r.ok,false);
  assert.ok(r.reasons.includes('MISSING_CAPABILITY:write'));
});

test('I04: unknown capability fails closed', () => {
  const r = validateCapabilityProfile({required_capabilities:['root:all']}, {capabilities:['root:all']});
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>x.startsWith('UNKNOWN_CAPABILITY')));
});

test('I04: known capabilities satisfied passes', () => {
  const r = validateCapabilityProfile({required_capabilities:['read','test'],task_class:'LIGHT',resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16}}, {capabilities:['read','test','write']});
  assert.equal(r.ok,true);
});
