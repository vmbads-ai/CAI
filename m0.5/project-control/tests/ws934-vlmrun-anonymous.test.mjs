// WS934: VLM Run Gateway anonymous free (khong tai khoan/key/the).
import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_KEY_PROVIDER_REGISTRY, validateNoKeyProviderRegistry,
  reserveNoKeyProviderSlot } from '../local-task-dispatch.mjs';
import { buildNoRegConfig } from '../product-noreg-providers.mjs';

test('ws934 vlmrun registry: FREE anonymous, tran noi bo 8/phut', () => {
  const e = NO_KEY_PROVIDER_REGISTRY.vlmrun;
  assert.equal(e.host, 'gateway.vlm.run');
  assert.equal(e.path, '/openai');
  assert.equal(e.cost_class, 'FREE');
  assert.equal(e.anonymous, true);
  assert.equal(e.rate_per_minute, 8);
  assert.equal(e.data_scope, 'public-filtered');
  assert.deepEqual([...e.model_ids], ['qwen/qwen3.5-0.8b']);
});
test('ws934 shipped config vlmrun: khong auth/key, cost 0', () => {
  const cfg = buildNoRegConfig();
  const p = cfg.providers.vlmrun;
  assert.equal(p.settings.baseURL, 'https://gateway.vlm.run/openai');
  assert.ok(!('apiKey' in p.settings));
  assert.deepEqual(Object.keys(p.models), ['qwen/qwen3.5-0.8b']);
  assert.deepEqual(p.models['qwen/qwen3.5-0.8b'].cost,
    { input: 0, output: 0 });
  assert.equal(p.models['qwen/qwen3.5-0.8b'].limit.context, 81920);
});
test('ws934 gate: model allowlist ok, ngoai allowlist/auth DENY', () => {
  const cfg = buildNoRegConfig();
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['vlmrun/qwen/qwen3.5-0.8b'], config: cfg }).ok, true);
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['vlmrun/google/gemini-3.7-flash'], config: cfg }).ok, false);
  const withKey = buildNoRegConfig();
  withKey.providers.vlmrun.settings.apiKey = 'literal';
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['vlmrun/qwen/qwen3.5-0.8b'], config: withKey }).ok, false);
});
test('ws934 tran noi bo: luot thu 9 trong phut bi DENY truoc mang', () => {
  const t0 = 1798268400000;
  for (let i = 0; i < 8; i++) {
    assert.equal(reserveNoKeyProviderSlot(
      'vlmrun', 'qwen/qwen3.5-0.8b', t0 + i).ok, true);
  }
  const ninth = reserveNoKeyProviderSlot(
    'vlmrun', 'qwen/qwen3.5-0.8b', t0 + 9);
  assert.equal(ninth.ok, false);
  assert.equal(ninth.reason, 'NO_KEY_RATE_LIMIT_LOCAL');
});
