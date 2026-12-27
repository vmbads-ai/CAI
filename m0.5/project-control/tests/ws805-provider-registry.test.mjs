// WS805: registry dong env-name -> provider -> baseURL host ->
// cost-class trong local-task-dispatch (finding WS800). Env/provider/
// host/cost lech registry -> fail-closed truoc spawn, khong dot quota,
// khong gui key toi host khac. Khong key thi hanh vi cu giu nguyen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  createOpenCodeExecutor, validateProviderEnvRegistry, PROVIDER_ENV_REGISTRY,
  validateNoKeyProviderRegistry, NO_KEY_PROVIDER_REGISTRY, validateFreeModel,
  pruneExpiredTrialProviders, pruneExpiredTrialConfigFile, planExpiringFreeQuotaUse,
} from '../local-task-dispatch.mjs';

const envRef = (n) => ['{env:', n, '}'].join('');
const cfgX = (baseURL = 'https://api.x-apikey.com/v1', apiKey = envRef('XAPIKEY_API_KEY')) => ({
  providers: { 'x-apikey': { settings: { baseURL, apiKey } } },
});
const X_MODEL = 'x-apikey/deepseek-v4.1-flash-1017';

test('WS805 registry dong: 3 provider da kiem chung, frozen', () => {
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.MALIBU_API_KEY },
    { provider: 'malibu', host: 'api.malibu.tech', cost_class: 'FREE' });
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.XAPIKEY_API_KEY },
    { provider: 'x-apikey', host: 'api.x-apikey.com', cost_class: 'FREE' });
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.CLAUDEMI_API_KEY },
    { provider: 'claudemi', host: 'crs.claudemi.com', cost_class: 'TRIAL', trial_expires_at: '2026-12-27T23:59:59+07:00' });
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.INFERAFT_API_KEY },
    { provider: 'inferaft', host: 'inferaft.com', cost_class: 'FREE', trial_expires_at: '2027-03-31T00:00:00Z' });
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.INCEPTION_API_KEY },
    { provider: 'inception', host: 'api.inceptionlabs.ai', cost_class: 'TRIAL', trial_expires_at: '2026-12-29T00:00:00Z' });
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.PLUGSKY_API_KEY },
    { provider: 'plugsky', host: 'api.plugsky.com', cost_class: 'FREE' });
  // WS841: Plugsky khop registry qua; model paid/host la DENY.
  assert.equal(validateProviderEnvRegistry({
    envNames: ['PLUGSKY_API_KEY'], models: ['plugsky/plugsky-micro'], costClass: 'FREE',
    config: { provider: { plugsky: { options: { baseURL: 'https://api.plugsky.com/v1', apiKey: envRef('PLUGSKY_API_KEY') } } } },
  }).ok, true);
  assert.equal(validateProviderEnvRegistry({
    envNames: ['PLUGSKY_API_KEY'], models: ['plugsky/plugsky-micro'], costClass: 'FREE',
    config: { provider: { plugsky: { options: { baseURL: 'https://evil.example.com/v1', apiKey: envRef('PLUGSKY_API_KEY') } } } },
  }).reason, 'PROVIDER_CONFIG_HOST_MISMATCH');
  // WS842: Alibaba Singapore TRIAL free quota, han 2027-03-24.
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.ALIBABA_API_KEY },
    { provider: 'alibaba', host: 'dashscope-intl.aliyuncs.com', cost_class: 'TRIAL', trial_expires_at: '2027-03-24T23:59:59+07:00', models: ['qwen3.8-flash', 'qwen3.8-max'] });
  const aliCfg = { provider: { alibaba: { options: { baseURL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', apiKey: envRef('ALIBABA_API_KEY') } } } };
  assert.equal(validateProviderEnvRegistry({
    envNames: ['ALIBABA_API_KEY'], models: ['alibaba/qwen3.8-flash'], costClass: 'TRIAL',
    config: aliCfg, nowMs: Date.parse('2026-12-25T03:07:00+07:00'),
  }).ok, true);
  assert.equal(validateProviderEnvRegistry({
    envNames: ['ALIBABA_API_KEY'], models: ['alibaba/qwen3.8-flash'], costClass: 'FREE',
    config: aliCfg, nowMs: Date.parse('2026-12-25T03:07:00+07:00'),
  }).reason, 'PROVIDER_ENV_COST_MISMATCH');
  assert.equal(validateProviderEnvRegistry({
    envNames: ['ALIBABA_API_KEY'], models: ['alibaba/qwen3.8-flash'], costClass: 'TRIAL',
    config: { provider: { alibaba: { options: { baseURL: 'https://evil.example.com/v1', apiKey: envRef('ALIBABA_API_KEY') } } } },
    nowMs: Date.parse('2026-12-25T03:07:00+07:00'),
  }).reason, 'PROVIDER_CONFIG_HOST_MISMATCH');
  assert.equal(validateProviderEnvRegistry({
    envNames: ['ALIBABA_API_KEY'], models: ['alibaba/qwen3.8-flash'], costClass: 'TRIAL',
    config: aliCfg, nowMs: Date.parse('2027-03-25T00:00:00+07:00'),
  }).reason, 'TRIAL_EXPIRED');
  // WS1021: quota free qwen3.7-plus/qwen3.7-max da bi go tu
  // 2026-12-23 -> DENY truoc spawn; qwen3.8-max con trong allowlist.
  for (const m of ['alibaba/qwen3.7-plus', 'alibaba/qwen3.7-max']) {
    assert.equal(validateProviderEnvRegistry({
      envNames: ['ALIBABA_API_KEY'], models: [m], costClass: 'TRIAL',
      config: aliCfg, nowMs: Date.parse('2026-12-28T00:00:00+07:00'),
    }).reason, 'PROVIDER_ENV_MODEL_NOT_ALLOWED', m);
  }
  assert.equal(validateProviderEnvRegistry({
    envNames: ['ALIBABA_API_KEY'], models: ['alibaba/qwen3.8-max'], costClass: 'TRIAL',
    config: aliCfg, nowMs: Date.parse('2026-12-28T00:00:00+07:00'),
  }).ok, true);
  // WS845: NVIDIA NIM TRIAL, han noi bo 2027-03-24.
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.NVIDIA_API_KEY },
    { provider: 'nvidia', host: 'integrate.api.nvidia.com', cost_class: 'TRIAL', trial_expires_at: '2027-03-24T23:59:59+07:00' });
  const nvCfg = { provider: { nvidia: { options: { baseURL: 'https://integrate.api.nvidia.com/v1', apiKey: envRef('NVIDIA_API_KEY') } } } };
  assert.equal(validateProviderEnvRegistry({
    envNames: ['NVIDIA_API_KEY'], models: ['nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'], costClass: 'TRIAL',
    config: nvCfg, nowMs: Date.parse('2026-12-25T04:12:00+07:00'),
  }).ok, true);
  assert.equal(validateProviderEnvRegistry({
    envNames: ['NVIDIA_API_KEY'], models: ['nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'], costClass: 'FREE',
    config: nvCfg, nowMs: Date.parse('2026-12-25T04:12:00+07:00'),
  }).reason, 'PROVIDER_ENV_COST_MISMATCH');
  assert.equal(validateProviderEnvRegistry({
    envNames: ['NVIDIA_API_KEY'], models: ['nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'], costClass: 'TRIAL',
    config: { provider: { nvidia: { options: { baseURL: 'https://evil.example.com/v1', apiKey: envRef('NVIDIA_API_KEY') } } } },
    nowMs: Date.parse('2026-12-25T04:12:00+07:00'),
  }).reason, 'PROVIDER_CONFIG_HOST_MISMATCH');
  assert.equal(validateProviderEnvRegistry({
    envNames: ['NVIDIA_API_KEY'], models: ['nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'], costClass: 'TRIAL',
    config: nvCfg, nowMs: Date.parse('2027-03-25T00:00:00+07:00'),
  }).reason, 'TRIAL_EXPIRED');
  assert.equal(Object.isFrozen(PROVIDER_ENV_REGISTRY), true);
  assert.equal(validateProviderEnvRegistry({}).ok, true);
});

test('WS805 validate: khop registry qua ca 2 schema config, lech thi DENY dung reason', () => {
  const ok1 = validateProviderEnvRegistry({
    envNames: ['XAPIKEY_API_KEY'], models: [X_MODEL], costClass: 'FREE', config: cfgX(),
  });
  assert.equal(ok1.ok, true, JSON.stringify(ok1));
  const ok2 = validateProviderEnvRegistry({
    envNames: ['CLAUDEMI_API_KEY'], models: ['claudemi/claude-sonnet-5-5'], costClass: 'TRIAL',
    config: { provider: { claudemi: { options: { baseURL: 'https://crs.claudemi.com/api/v1', apiKey: envRef('CLAUDEMI_API_KEY') } } } },
    nowMs: Date.parse('2026-12-25T00:00:00+07:00'),
  });
  assert.equal(ok2.ok, true, JSON.stringify(ok2));
  const deny = (input, reason) => assert.equal(validateProviderEnvRegistry(input).reason, reason, reason);
  deny({ envNames: ['CUSTOM_API_KEY'], models: ['custom/m'], costClass: 'FREE', config: cfgX() },
    'PROVIDER_ENV_NOT_IN_REGISTRY');
  // Khai FREE cho key TRIAL (Claudemi) va TRIAL cho key FREE deu lech.
  deny({ envNames: ['CLAUDEMI_API_KEY'], models: ['claudemi/m'], costClass: 'FREE', config: cfgX() },
    'PROVIDER_ENV_COST_MISMATCH');
  deny({ envNames: ['XAPIKEY_API_KEY'], models: [X_MODEL], costClass: 'TRIAL', config: cfgX() },
    'PROVIDER_ENV_COST_MISMATCH');
  // Key provider nay gan model provider khac; them env thua cung DENY.
  deny({ envNames: ['XAPIKEY_API_KEY'], models: ['malibu/glm-5.3-flash-uncensored'], costClass: 'FREE', config: cfgX() },
    'PROVIDER_ENV_PROVIDER_MISMATCH');
  deny({ envNames: ['XAPIKEY_API_KEY', 'MALIBU_API_KEY'], models: [X_MODEL], costClass: 'FREE', config: cfgX() },
    'PROVIDER_ENV_PROVIDER_MISMATCH');
  deny({ envNames: ['XAPIKEY_API_KEY'], models: [X_MODEL], costClass: 'FREE', config: {} },
    'PROVIDER_CONFIG_MISSING');
  deny({ envNames: ['XAPIKEY_API_KEY'], models: [X_MODEL], costClass: 'FREE', config: null },
    'PROVIDER_CONFIG_MISSING');
  deny({ envNames: ['XAPIKEY_API_KEY'], models: [X_MODEL], costClass: 'FREE', config: cfgX('https://api.x-apikey.com/v1', envRef('MALIBU_API_KEY')) },
    'PROVIDER_CONFIG_ENV_MISMATCH');
  deny({ envNames: ['XAPIKEY_API_KEY'], models: [X_MODEL], costClass: 'FREE', config: cfgX('https://api.x-apikey.com/v1', 'literal-key-value') },
    'PROVIDER_CONFIG_ENV_MISMATCH');
  for (const bad of [
    'https://evil.example.com/v1',
    'https://api.x-apikey.com.evil.example.com/v1',
    'http://api.x-apikey.com/v1',
    'https://user:pass@api.x-apikey.com/v1',
    'https://api.x-apikey.com:8443/v1',
    'not-a-url',
  ]) {
    deny({ envNames: ['XAPIKEY_API_KEY'], models: [X_MODEL], costClass: 'FREE', config: cfgX(bad) },
      'PROVIDER_CONFIG_HOST_MISMATCH');
  }
});

function writeCfg(t, cfg) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws805-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const configPath = path.join(base, 'opencode.json');
  fs.writeFileSync(configPath, JSON.stringify(cfg));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(configPath)).digest('hex');
  return { base, configPath, sha };
}

test('WS805 executor: host/env lech registry DENY truoc spawn; khop thi chay', async (t) => {
  const bad = writeCfg(t, cfgX('https://evil.example.com/v1'));
  assert.throws(() => createOpenCodeExecutor({
    model: X_MODEL, freeModels: [X_MODEL], providerEnvAllow: ['XAPIKEY_API_KEY'],
    opencodeConfigPath: bad.configPath, opencodeConfigSha256: bad.sha, costClass: 'FREE',
    spawnImpl: () => { throw new Error('must not spawn'); },
  }), /PROVIDER_CONFIG_HOST_MISMATCH/);
  const unknown = writeCfg(t, cfgX());
  assert.throws(() => createOpenCodeExecutor({
    model: 'custom/model-x', freeModels: ['custom/model-x'], providerEnvAllow: ['CUSTOM_API_KEY'],
    opencodeConfigPath: unknown.configPath, opencodeConfigSha256: unknown.sha, costClass: 'FREE',
    spawnImpl: () => { throw new Error('must not spawn'); },
  }), /PROVIDER_ENV_NOT_IN_REGISTRY/);
  const good = writeCfg(t, cfgX());
  const fakeKey = ['xak', 'fake', 'ws805', 'value', '1234567890'].join('_');
  process.env.XAPIKEY_API_KEY = fakeKey;
  t.after(() => { delete process.env.XAPIKEY_API_KEY; });
  let capturedEnv = null;
  const executor = createOpenCodeExecutor({
    model: X_MODEL, freeModels: [X_MODEL], providerEnvAllow: ['XAPIKEY_API_KEY'],
    opencodeConfigPath: good.configPath, opencodeConfigSha256: good.sha, costClass: 'FREE',
    spawnImpl: (command, args, opts) => {
      capturedEnv = opts.env;
      const child = new EventEmitter();
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => { child.stdout.emit('data', '{"usage":{"input":1,"output":1}}\n'); child.emit('close', 0); });
      return child;
    },
  });
  const ws = path.join(good.base, 'ws'); fs.mkdirSync(ws);
  const r = await executor(
    { task_id: 'WS805-1', description: 'x', acceptance_criteria: 'y', file_ownership: ['artifacts/'] },
    { workspace: ws, trace_id: 'trace-805' },
  );
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(capturedEnv.XAPIKEY_API_KEY, fakeKey);
  assert.equal(r.telemetry.cost_class, 'FREE');
  assert.equal(r.telemetry.provider, 'x-apikey');
});


test('WS835 trial het han: DENY TRIAL_EXPIRED + prune go provider/model, FREE giu nguyen', (t) => {
  const cfg = { provider: { claudemi: { options: { baseURL: 'https://crs.claudemi.com/api/v1', apiKey: envRef('CLAUDEMI_API_KEY') } } } };
  const after = Date.parse('2026-12-28T00:00:00+07:00');
  assert.equal(validateProviderEnvRegistry({
    envNames: ['CLAUDEMI_API_KEY'], models: ['claudemi/claude-sonnet-5-5'],
    costClass: 'TRIAL', config: cfg, nowMs: after,
  }).reason, 'TRIAL_EXPIRED');
  const full = {
    model: 'claudemi/claude-sonnet-5-5', small_model: 'malibu/glm-5.3-flash-uncensored',
    providers: { claudemi: {}, malibu: {}, 'x-apikey': {} },
    provider: { claudemi: {} },
  };
  const before = pruneExpiredTrialProviders(structuredClone(full), Date.parse('2026-12-25T00:00:00+07:00'));
  assert.deepEqual(before.removed, []);
  const pruned = pruneExpiredTrialProviders(full, after);
  assert.deepEqual(pruned.removed, ['claudemi']);
  assert.deepEqual(Object.keys(full.providers).sort(), ['malibu', 'x-apikey']);
  assert.deepEqual(Object.keys(full.provider), []);
  assert.equal(full.model, undefined);
  assert.equal(full.small_model, 'malibu/glm-5.3-flash-uncensored');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws835-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = path.join(base, 'opencode.json');
  fs.writeFileSync(file, JSON.stringify({ model: 'claudemi/m', providers: { claudemi: {}, malibu: {} } }));
  assert.deepEqual(pruneExpiredTrialConfigFile(file, after), { ok: true, removed: ['claudemi'], changed: true });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(saved.providers), ['malibu']);
  assert.equal(saved.model, undefined);
  assert.equal(fs.existsSync(file + '.bak-trial-prune'), true);
  assert.deepEqual(pruneExpiredTrialConfigFile(file, after), { ok: true, removed: [], changed: false });
});

test('WS836 Inferaft FREE co han: truoc han qua, het han DENY + prune loai', () => {
  const cfg = { providers: { inferaft: { settings: { baseURL: 'https://inferaft.com/v1', apiKey: envRef('INFERAFT_API_KEY') } } } };
  const base = { envNames: ['INFERAFT_API_KEY'], models: ['inferaft/deepseek-v4.1-flash'], costClass: 'FREE', config: cfg };
  assert.equal(validateProviderEnvRegistry({ ...base, nowMs: Date.parse('2027-03-30T00:00:00Z') }).ok, true);
  assert.equal(validateProviderEnvRegistry({ ...base, nowMs: Date.parse('2027-03-31T00:00:00Z') }).reason, 'TRIAL_EXPIRED');
  const before = pruneExpiredTrialProviders(JSON.parse(JSON.stringify(cfg)), Date.parse('2027-03-30T00:00:00Z'));
  assert.deepEqual(before.removed, []);
  const after = pruneExpiredTrialProviders(JSON.parse(JSON.stringify(cfg)), Date.parse('2027-03-31T00:00:00Z'));
  assert.deepEqual(after.removed, ['inferaft']);
  assert.equal(after.config.providers.inferaft, undefined);
});


test('WS840 Inception TRIAL: truoc han qua, sau 28/12 DENY + prune loai', () => {
  const cfg = { provider: { inception: { options: { baseURL: 'https://api.inceptionlabs.ai/v1', apiKey: envRef('INCEPTION_API_KEY') } } } };
  const base = { envNames: ['INCEPTION_API_KEY'], models: ['inception/mercury-3'], costClass: 'TRIAL', config: cfg };
  assert.equal(validateProviderEnvRegistry({ ...base, nowMs: Date.parse('2026-12-28T23:59:59Z') }).ok, true);
  assert.equal(validateProviderEnvRegistry({ ...base, nowMs: Date.parse('2026-12-29T00:00:00Z') }).reason, 'TRIAL_EXPIRED');
  assert.deepEqual(pruneExpiredTrialProviders(JSON.parse(JSON.stringify(cfg)), Date.parse('2026-12-28T23:59:59Z')).removed, []);
  const after = pruneExpiredTrialProviders(JSON.parse(JSON.stringify(cfg)), Date.parse('2026-12-29T00:00:00Z'));
  assert.deepEqual(after.removed, ['inception']);
  assert.equal(after.config.provider.inception, undefined);
});

test('WS838 Kilo anonymous FREE: registry dong, auth/host/model lech DENY', () => {
  const model = 'kilo/kilo-auto/free';
  assert.equal(validateFreeModel(model, [model]).ok, true);
  assert.equal(validateFreeModel(model).reason, 'MODEL_COST_UNKNOWN_DENIED');
  assert.deepEqual({ ...NO_KEY_PROVIDER_REGISTRY.kilo }, {
    provider: 'kilo', host: 'ai-gateway.kilo.ai', path: '/api/v1',
    model_id: 'kilo-auto/free', cost_class: 'FREE', anonymous: true,
    rate_limit: '200 requests/hour/IP',
  });
  const cfg = () => ({ providers: { kilo: {
    name: 'Kilo Gateway (anonymous free only)',
    package: '@opencode/ai/providers/openai-compatible',
    settings: { baseURL: 'https://ai-gateway.kilo.ai/api/v1' },
    models: { 'kilo-auto/free': { name: 'Kilo Auto Free' } },
  } } });
  assert.equal(validateNoKeyProviderRegistry({ models: [model], config: cfg() }).ok, true);
  const deny = (input, reason) => assert.equal(
    validateNoKeyProviderRegistry(input).reason, reason, reason);
  deny({ models: [model], config: cfg(), envNames: ['KILO_API_KEY'] },
    'NO_KEY_PROVIDER_ENV_DENIED');
  deny({ models: ['kilo/kilo-auto/efficient'], config: cfg() },
    'NO_KEY_PROVIDER_MODEL_MISMATCH');
  const withKey = cfg(); withKey.providers.kilo.settings.apiKey = 'literal';
  deny({ models: [model], config: withKey }, 'NO_KEY_PROVIDER_AUTH_DENIED');
  const wrongHost = cfg(); wrongHost.providers.kilo.settings.baseURL = 'https://evil.example.com/api/v1';
  deny({ models: [model], config: wrongHost }, 'NO_KEY_PROVIDER_HOST_MISMATCH');
  const extraModel = cfg(); extraModel.providers.kilo.models['kilo-auto/efficient'] = {};
  deny({ models: [model], config: extraModel }, 'NO_KEY_PROVIDER_MODEL_MISMATCH');
});

test('WS838 executor Kilo: config pin + scratch HOME + cost 0 moi DONE', async (t) => {
  const model = 'kilo/kilo-auto/free';
  const cfg = { model: 'malibu/glm-5.3-flash-uncensored', providers: {
    malibu: { settings: { baseURL: 'https://api.malibu.tech/v1', apiKey: envRef('MALIBU_API_KEY') } },
    kilo: {
      package: '@opencode/ai/providers/openai-compatible',
      settings: { baseURL: 'https://ai-gateway.kilo.ai/api/v1' },
      models: { 'kilo-auto/free': { name: 'Kilo Auto Free' } },
    },
  } };
  assert.throws(() => createOpenCodeExecutor({
    model, freeModels: [model], spawnImpl: () => { throw new Error('must not spawn'); },
  }), /OPENCODE_CONFIG_PIN_REQUIRED/);
  const good = writeCfg(t, cfg);
  let captured = null;
  const run = async (cost) => {
    const executor = createOpenCodeExecutor({
      model, freeModels: [model],
      opencodeConfigPath: good.configPath, opencodeConfigSha256: good.sha,
      spawnImpl: (command, args, opts) => {
        captured = {
          env: opts.env,
          snapshot: JSON.parse(fs.readFileSync(path.join(opts.cwd, 'opencode.json'), 'utf8')),
        };
        const child = new EventEmitter();
        child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
        child.kill = () => {};
        const ev = { type: 'step_finish', part: {
          type: 'step-finish', cost, tokens: { input: 10, output: 2 },
        } };
        setImmediate(() => {
          child.stdout.emit('data', JSON.stringify(ev) + '\n');
          child.emit('close', 0);
        });
        return child;
      },
    });
    const ws = fs.mkdtempSync(path.join(good.base, 'ws-'));
    return executor(
      { task_id: 'WS838-1', description: 'public', acceptance_criteria: 'ok', file_ownership: ['artifacts/'] },
      { workspace: ws, trace_id: 'trace-838' },
    );
  };
  const ok = await run(0);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.telemetry.provider, 'kilo');
  assert.equal(ok.telemetry.model_id, 'kilo-auto/free');
  assert.equal(ok.telemetry.observed_cost_usd, 0);
  assert.notEqual(captured.env.HOME, process.env.HOME);
  assert.deepEqual(Object.keys(captured.snapshot.providers), ['kilo']);
  assert.equal(captured.snapshot.model, model);
  assert.equal(captured.snapshot.small_model, model);
  const paid = await run(0.01);
  assert.equal(paid.ok, false);
  assert.equal(paid.unknown, true);
  assert.equal(paid.reason, 'NO_KEY_PROVIDER_COST_NONZERO');
});

test('WS839 quota free co han: dung het truoc cho viec that, khong dot viec nho vo ich/paid', () => {
  const nowMs = Date.parse('2026-12-25T01:00:00+07:00');
  const candidates = [
    { provider:'inferaft', model_id:'deepseek-v4.1-flash', cost_class:'FREE', expires_at:'2027-03-31T00:00:00Z', reset_at:'2026-12-26T00:00:00Z', quota_remaining:4000000, window_remaining:2000000, suitable_stages:['execute','plan'], data_classes:['public'] },
    { provider:'claudemi', model_id:'claude-sonnet-5-5', cost_class:'TRIAL', expires_at:'2026-12-27T23:59:59+07:00', quota_remaining:100000, suitable_stages:['review','plan'], data_classes:['public'] },
    { provider:'paid', model_id:'x', cost_class:'PAID', expires_at:'2026-12-25T02:00:00+07:00', quota_remaining:999999, suitable_stages:['plan'] },
  ];
  const plan = planExpiringFreeQuotaUse({ candidates, nowMs, task:{ stage:'plan', estimated_tokens:20000, useful:true, data_class:'public' } });
  assert.equal(plan.status, 'USE_EXPIRING_FREE_FIRST');
  assert.equal(plan.selected.provider, 'inferaft'); // reset ngay + quota lon: burn/hour cao nhat
  assert.equal(plan.selected.max_tokens_this_task, 20000);
  assert.equal(plan.paid_fallback, false);
  assert.ok(plan.candidates.find(c=>c.provider==='paid').reasons.includes('PAID_OR_UNKNOWN_DENY'));
  const review = planExpiringFreeQuotaUse({ candidates, nowMs, task:{ stage:'review', estimated_tokens:20000, useful:true, data_class:'public' } });
  assert.equal(review.selected.provider, 'claudemi');
  const useless = planExpiringFreeQuotaUse({ candidates, nowMs, task:{ stage:'plan', estimated_tokens:20000, useful:false } });
  assert.equal(useless.status, 'HOLD_NO_USEFUL_WORK');
  const small = planExpiringFreeQuotaUse({ candidates:[candidates[0]], nowMs, task:{ stage:'plan', estimated_tokens:100, useful:true, data_class:'public' } });
  assert.equal(small.status, 'HOLD_NO_ELIGIBLE_FREE_QUOTA');
  assert.ok(small.candidates[0].reasons.includes('SMALL_TASK_HOLD_QUOTA'));
  const overWindow = planExpiringFreeQuotaUse({ candidates, nowMs, task:{ stage:'execute', estimated_tokens:3000000, useful:true, data_class:'public' } });
  assert.equal(overWindow.status, 'HOLD_NO_ELIGIBLE_FREE_QUOTA');
});
