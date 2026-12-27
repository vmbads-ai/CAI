// WS796: env pass-through hep + config workspace co lap + cost TRIAL.
// Provider khai {env:NAME} (x-apikey FREE, Claudemi TRIAL, Malibu FREE)
// truoc day khong chay duoc qua task chuan: CHILD_ENV_ALLOW loc bo key
// va workspace co lap khong thay opencode.json cua operator.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  createOpenCodeExecutor, validateProviderEnvAllow, childEnv, runChildBounded,
} from '../local-task-dispatch.mjs';

const FAKE_KEY = ['cr', 'fake', 'ws796', 'key', 'value', '1234567890'].join('_'); // dung dong, tranh credential-shaped literal (WS734)
function fakeSpawn(captured, stdout) {
  return (command, args, opts) => {
    captured.command = command; captured.args = args; captured.cwd = opts.cwd; captured.env = opts.env; captured.stdio = opts.stdio;
    try { const snap = JSON.parse(fs.readFileSync(path.join(opts.cwd, 'opencode.json'), 'utf8')); captured.snapshotModel = snap.model; captured.snapshotSmallModel = snap.small_model; } catch {}
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => { child.stdout.emit('data', stdout); child.emit('close', 0); });
    return child;
  };
}
function tmpWs(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws796-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}

test('WS796 validateProviderEnvAllow: ten hop le qua, ten la/paid-FREE/trung/qua nhieu DENY', () => {
  assert.deepEqual(validateProviderEnvAllow(['CLAUDEMI_API_KEY', 'XAPIKEY_API_KEY']).names,
    ['CLAUDEMI_API_KEY', 'XAPIKEY_API_KEY']);
  assert.deepEqual(validateProviderEnvAllow(['CLAUDEMI_API_KEY', 'CLAUDEMI_API_KEY']).names, ['CLAUDEMI_API_KEY']);
  assert.equal(validateProviderEnvAllow(['PATH']).reason, 'PROVIDER_ENV_NAME_DENIED');
  assert.equal(validateProviderEnvAllow(['claudemi_api_key']).reason, 'PROVIDER_ENV_NAME_DENIED');
  assert.equal(validateProviderEnvAllow(['OPENAI_API_KEY'], 'FREE').reason, 'PROVIDER_ENV_PAID_DENIED');
  assert.equal(validateProviderEnvAllow(['ANTHROPIC_API_KEY'], 'FREE').reason, 'PROVIDER_ENV_PAID_DENIED');
  assert.equal(validateProviderEnvAllow(['A_API_KEY', 'B_API_KEY', 'C_API_KEY', 'D_API_KEY', 'E_API_KEY']).reason,
    'PROVIDER_ENV_TOO_MANY');
  // childEnv mac dinh khong lo key; chi ten khai tuong minh moi qua.
  const base = { PATH: '/usr/bin', CLAUDEMI_API_KEY: FAKE_KEY, OTHER_API_KEY: 'x' };
  assert.equal(childEnv(base).CLAUDEMI_API_KEY, undefined);
  assert.equal(childEnv(base, ['CLAUDEMI_API_KEY']).CLAUDEMI_API_KEY, FAKE_KEY);
  assert.equal(childEnv(base, ['CLAUDEMI_API_KEY']).OTHER_API_KEY, undefined);
});

test('WS796 executor TRIAL: env+config chi toi child opencode, key scrub khoi artifact, telemetry TRIAL', async (t) => {
  const base = tmpWs(t);
  fs.mkdirSync(path.join(base, 'operator'), { recursive: true }); fs.mkdirSync(path.join(base, 'ws'), { recursive: true });
  const configPath = path.join(base, 'operator', 'opencode.json');
  fs.writeFileSync(configPath, JSON.stringify({ provider: { claudemi: { options: { baseURL: 'https://crs.claudemi.com/api/v1', apiKey: ['{env:', 'CLAUDEMI_API_KEY}'].join('') } } } }));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(configPath)).digest('hex');
  process.env.CLAUDEMI_API_KEY = FAKE_KEY;
  t.after(() => { delete process.env.CLAUDEMI_API_KEY; });
  const captured = {};
  const executor = createOpenCodeExecutor({
    model: 'claudemi/claude-sonnet-5-5',
    freeModels: ['claudemi/claude-sonnet-5-5'],
    providerEnvAllow: ['CLAUDEMI_API_KEY'],
    opencodeConfigPath: configPath,
    opencodeConfigSha256: sha,
    costClass: 'TRIAL',
    trialExpiresAt: '2026-12-27T23:59:59+07:00',
    // WS809: TRIAL bat buoc tran chi cap+reserve+ledger.
    trialSpendCapTokens: 100000, trialReserveTokens: 10000,
    trialSpendLedgerPath: path.join(base, 'trial-ledger.json'),
    trialSpendLedgerInit: true,
    stage: 'review',
    spawnImpl: fakeSpawn(captured, `{"usage":{"input":100,"output":50}}\nleaked ${FAKE_KEY}\n`),
  });
  const r = await executor(
    { task_id: 'WS796-1', description: 'review', acceptance_criteria: 'ok', file_ownership: ['artifacts/'] },
    { workspace: path.join(base, 'ws'), trace_id: 'trace-796' },
  );
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(captured.env.CLAUDEMI_API_KEY, FAKE_KEY);
  assert.equal(captured.env.OPENCODE_CONFIG, fs.realpathSync(configPath));
  assert.equal(captured.env.OPENCODE_DISABLE_PROJECT_CONFIG, undefined);
  // WS798: snapshot config trong workspace luc spawn, sanitize model,
  // xoa sau khi chay; stdin child dong.
  assert.equal(captured.snapshotModel, 'claudemi/claude-sonnet-5-5');
  assert.equal(captured.snapshotSmallModel, 'claudemi/claude-sonnet-5-5');
  assert.deepEqual(captured.stdio, ['ignore', 'pipe', 'pipe']);
  assert.equal(fs.existsSync(path.join(base, 'ws', 'opencode.json')), false);
  assert.equal(r.telemetry.cost_class, 'TRIAL');
  assert.equal(r.telemetry.provider, 'claudemi');
  const artifact = fs.readFileSync(path.join(base, 'ws', r.evidence[0].path), 'utf8');
  assert.equal(artifact.includes(FAKE_KEY), false, 'key khong duoc nam trong artifact');
  assert.ok(artifact.includes('[REDACTED-PROVIDER-KEY]'));
});

test('WS796 thieu env provider -> fail truoc spawn, khong dot quota', async (t) => {
  const base = tmpWs(t);
  delete process.env.CLAUDEMI_API_KEY;
  let spawned = false;
  fs.mkdirSync(path.join(base, 'operator'), { recursive: true }); const cfgPath = path.join(base, 'operator', 'opencode.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ providers: { claudemi: { settings: { baseURL: 'https://crs.claudemi.com/api/v1', apiKey: ['{env:', 'CLAUDEMI_API_KEY}'].join('') } } } }));
  const executor = createOpenCodeExecutor({
    model: 'claudemi/claude-sonnet-5-5',
    freeModels: ['claudemi/claude-sonnet-5-5'],
    providerEnvAllow: ['CLAUDEMI_API_KEY'],
    opencodeConfigPath: cfgPath,
    opencodeConfigSha256: crypto.createHash('sha256').update(fs.readFileSync(cfgPath)).digest('hex'),
    costClass: 'TRIAL',
    trialExpiresAt: '2026-12-27T23:59:59+07:00',
    // WS809: TRIAL bat buoc tran chi cap+reserve+ledger.
    trialSpendCapTokens: 100000, trialReserveTokens: 10000,
    trialSpendLedgerPath: path.join(base, 'trial-ledger.json'),
    trialSpendLedgerInit: true,
    spawnImpl: () => { spawned = true; throw new Error('must not spawn'); },
  });
  const r = await executor({ task_id: 'WS796-2', description: 'x', acceptance_criteria: 'y' }, { workspace: base, trace_id: 't' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'PROVIDER_ENV_MISSING:CLAUDEMI_API_KEY');
  assert.equal(spawned, false);
});

test('WS796 gate fail-closed: PAID cost, TRIAL thieu han/allowlist, env khong gan allowlist, config sai', (t) => {
  const base = tmpWs(t);
  const future = '2026-12-27T23:59:59+07:00';
  assert.throws(() => createOpenCodeExecutor({ model: 'claudemi/claude-sonnet-5-5', freeModels: ['claudemi/claude-sonnet-5-5'], costClass: 'PAID' }), /COST_CLASS_DENIED/);
  assert.throws(() => createOpenCodeExecutor({ model: 'claudemi/claude-sonnet-5-5', freeModels: ['claudemi/claude-sonnet-5-5'], costClass: 'TRIAL' }), /TRIAL_EXPIRES_AT_INVALID/);
  assert.throws(() => createOpenCodeExecutor({ model: 'claudemi/claude-sonnet-5-5', freeModels: ['claudemi/claude-sonnet-5-5'], costClass: 'TRIAL', trialExpiresAt: '2020-01-01T00:00:00Z' }), /TRIAL_EXPIRES_AT_INVALID/);
  assert.throws(() => createOpenCodeExecutor({ model: 'claudemi/claude-sonnet-5-5', freeModels: ['claudemi/claude-sonnet-5-5'], costClass: 'TRIAL', trialExpiresAt: '2026-12-27' }), /TRIAL_EXPIRES_AT_INVALID/);
  // Env provider ma model chi dua hau to -free (khong allowlist) -> DENY.
  assert.throws(() => createOpenCodeExecutor({ model: 'custom/model-free', providerEnvAllow: ['CUSTOM_API_KEY'] }), /PROVIDER_ENV_MODEL_NOT_ALLOWLISTED/);
  // WS804: co key provider ma thieu config/pin -> DENY truoc spawn.
  assert.throws(() => createOpenCodeExecutor({ model: 'claudemi/claude-sonnet-5-5', freeModels: ['claudemi/claude-sonnet-5-5'], providerEnvAllow: ['CLAUDEMI_API_KEY'] }), /OPENCODE_CONFIG_PIN_REQUIRED/);
  const cfgOnly = path.join(base, 'cfg-only.json'); fs.writeFileSync(cfgOnly, '{}');
  assert.throws(() => createOpenCodeExecutor({ model: 'claudemi/claude-sonnet-5-5', freeModels: ['claudemi/claude-sonnet-5-5'], providerEnvAllow: ['CLAUDEMI_API_KEY'], opencodeConfigPath: cfgOnly }), /OPENCODE_CONFIG_PIN_REQUIRED/);
  assert.throws(() => createOpenCodeExecutor({ model: 'opencode/deepseek-v4.1-flash-free', opencodeConfigPath: 'relative/opencode.json' }), /OPENCODE_CONFIG_PATH_INVALID/);
  assert.throws(() => createOpenCodeExecutor({ model: 'opencode/deepseek-v4.1-flash-free', opencodeConfigPath: path.join(base, 'missing.json') }), /OPENCODE_CONFIG_NOT_FOUND/);
  const cfg = path.join(base, 'opencode.json');
  fs.writeFileSync(cfg, '{}');
  assert.throws(() => createOpenCodeExecutor({ model: 'opencode/deepseek-v4.1-flash-free', opencodeConfigPath: cfg, opencodeConfigSha256: '0'.repeat(64) }), /OPENCODE_CONFIG_SHA256_MISMATCH/);
  const link = path.join(base, 'link.json');
  fs.symlinkSync(cfg, link);
  assert.throws(() => createOpenCodeExecutor({ model: 'opencode/deepseek-v4.1-flash-free', opencodeConfigPath: link }), /OPENCODE_CONFIG_NOT_REGULAR_FILE/);
  void future;
});

test('WS796 verifier/child mac dinh khong thay key provider', async () => {
  process.env.CLAUDEMI_API_KEY = FAKE_KEY;
  try {
    const captured = {};
    const out = await runChildBounded({
      command: 'fake-verifier', args: [], cwd: process.cwd(), timeoutMs: 5000,
      spawnImpl: fakeSpawn(captured, 'ok\n'),
    });
    assert.equal(out.exit, 0);
    assert.equal(captured.env.CLAUDEMI_API_KEY, undefined);
    assert.equal(captured.env.OPENCODE_CONFIG, undefined);
  } finally { delete process.env.CLAUDEMI_API_KEY; }
});
