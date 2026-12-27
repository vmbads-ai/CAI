// WS809: tran chi TRIAL/GIFTED fail-closed (cap+reserve+ledger ben
// vung, khoa doc quyen) + scratch HOME/XDG theo platform cho duong
// tuy chon co key. Duong mac dinh OpenCode FREE khong key: khong
// cap/ledger/scratch, mo len chay ngay (chot san pham 2026-12-24).
// Key gia, spawn gia, khong mang.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createOpenCodeExecutor, validateTrialSpendConfig, validateTrialSpendLedger,
  reserveTrialSpend, settleTrialSpend, readTrialSpendLedger,
  buildScratchEnv, TRIAL_SPEND_LEDGER_SCHEMA, TRIAL_SPEND_CAP_USER_MESSAGE, PROVIDER_ENV_REGISTRY,
} from '../local-task-dispatch.mjs';

const envRef = (n) => ['{env:', n, '}'].join('');
// WS1017: claudemi het han that 2026-12-27 (WS835 tu tat dung), test
// chon nha cung cap TRIAL con han lau nhat trong so dang ky de khong
// do lai moi lan mot trial het han; khong con ai con han thi loi ro.
const TRIAL_ENTRY = Object.entries(PROVIDER_ENV_REGISTRY)
  .filter(([, e]) => e.cost_class === 'TRIAL' && Date.parse(e.trial_expires_at) > Date.now() + 30 * 864e5)
  .sort((a, b) => Date.parse(b[1].trial_expires_at) - Date.parse(a[1].trial_expires_at))[0];
if (!TRIAL_ENTRY) throw new Error('WS809: khong con nha cung cap TRIAL con han >30 ngay trong so dang ky');
const [TRIAL_ENV, TRIAL_REG] = TRIAL_ENTRY;
const TRIAL_PROVIDER = TRIAL_REG.provider;
const TRIAL_MODEL = `${TRIAL_PROVIDER}/ws809-trial-model`;
const X_MODEL = 'x-apikey/deepseek-v4.1-flash-1017';
const expiry = () => new Date(Date.now() + 7 * 864e5).toISOString().replace(/\.\d{3}Z$/, 'Z');
const task = (id) => ({
  task_id: id, description: 'x', acceptance_criteria: 'y', file_ownership: ['artifacts/'],
});

function tmpBase(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws809-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const ws = path.join(base, 'ws'); fs.mkdirSync(ws);
  return { base, ws };
}
function writeCfg(base, cfg) {
  const configPath = path.join(base, 'opencode.json');
  fs.writeFileSync(configPath, JSON.stringify(cfg));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(configPath)).digest('hex');
  return { configPath, sha };
}
const trialCfg = () => ({
  provider: {
    [TRIAL_PROVIDER]: {
      options: { baseURL: `https://${TRIAL_REG.host}/v1`, apiKey: envRef(TRIAL_ENV) },
    },
  },
});
const xCfg = () => ({
  providers: { 'x-apikey': { settings: { baseURL: 'https://api.x-apikey.com/v1', apiKey: envRef('XAPIKEY_API_KEY') } } },
});
function fakeSpawn({ usage = { input: 100, output: 50 }, exit = 0, delayMs = 0, capture = null } = {}) {
  const state = { count: 0, envs: [] };
  const spawnImpl = (command, args, opts) => {
    state.count++;
    state.envs.push(opts.env);
    if (capture) capture(opts);
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    const timer = setTimeout(() => {
      if (usage) child.stdout.emit('data', `${JSON.stringify({ usage })}\n`);
      child.emit('close', exit);
    }, delayMs);
    child.kill = () => { clearTimeout(timer); setImmediate(() => child.emit('close', null)); };
    return child;
  };
  return { spawnImpl, state };
}
function setEnv(t, vars) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) { saved[k] = process.env[k]; process.env[k] = v; }
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v == null) delete process.env[k]; else process.env[k] = v;
    }
  });
}
function trialExecutor(t, { base, cap = 1000, reserve = 400, ledgerPath, spawnImpl, timeoutMs, ledgerInit = true } = {}) {
  setEnv(t, { [TRIAL_ENV]: ['cr', 'fake', 'ws809', 'value', '1234567890'].join('_') });
  const { configPath, sha } = writeCfg(base, trialCfg());
  return createOpenCodeExecutor({
    model: TRIAL_MODEL, freeModels: [TRIAL_MODEL], providerEnvAllow: [TRIAL_ENV],
    opencodeConfigPath: configPath, opencodeConfigSha256: sha,
    costClass: 'TRIAL', trialExpiresAt: expiry(),
    trialSpendCapTokens: cap, trialReserveTokens: reserve,
    trialSpendLedgerPath: ledgerPath || path.join(base, 'trial-ledger.json'),
    trialSpendLedgerInit: ledgerInit,
    spawnImpl, ...(timeoutMs ? { timeoutMs } : {}),
  });
}

test('WS809 buildScratchEnv: win32/darwin/linux dung dang tung he', () => {
  const win = buildScratchEnv('C:\\Users\\u\\AppData\\Local\\Temp\\cai-scratch-a', 'win32');
  assert.equal(win.HOME, 'C:\\Users\\u\\AppData\\Local\\Temp\\cai-scratch-a\\home');
  assert.equal(win.USERPROFILE, win.HOME);
  assert.equal(win.APPDATA, `${win.HOME}\\AppData\\Roaming`);
  assert.equal(win.LOCALAPPDATA, `${win.HOME}\\AppData\\Local`);
  assert.equal(win.TEMP, 'C:\\Users\\u\\AppData\\Local\\Temp\\cai-scratch-a\\Temp');
  assert.equal(win.TMP, win.TEMP);
  for (const platform of ['darwin', 'linux']) {
    const env = buildScratchEnv('/tmp/cai-scratch-a', platform);
    assert.deepEqual(env, {
      HOME: '/tmp/cai-scratch-a/home',
      XDG_CONFIG_HOME: '/tmp/cai-scratch-a/xdg-config',
      XDG_DATA_HOME: '/tmp/cai-scratch-a/xdg-data',
      XDG_CACHE_HOME: '/tmp/cai-scratch-a/xdg-cache',
      XDG_STATE_HOME: '/tmp/cai-scratch-a/xdg-state',
      XDG_RUNTIME_DIR: '/tmp/cai-scratch-a/xdg-runtime',
      XDG_CONFIG_DIRS: '/tmp/cai-scratch-a/xdg-config-dirs',
      XDG_DATA_DIRS: '/tmp/cai-scratch-a/xdg-data-dirs',
      TMPDIR: '/tmp/cai-scratch-a/tmp',
    }, platform);
  }
});

test('WS809 ham thuan ledger: reserve/settle/cap/validate', () => {
  const r1 = reserveTrialSpend(null, {
    id: 'a', at: '2026-12-24T00:00:00Z', provider: 'claudemi', model: 'm',
    stage: 'review', reserveTokens: 400, capTokens: 1000,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.ledger.schema, TRIAL_SPEND_LEDGER_SCHEMA);
  assert.equal(r1.pending_tokens, 400);
  // Vuot tran: 400 pending + 700 > 1000 -> DENY, ledger goc khong doi.
  const over = reserveTrialSpend(r1.ledger, {
    id: 'b', at: '2026-12-24T00:01:00Z', provider: 'claudemi', model: 'm',
    stage: 'review', reserveTokens: 700, capTokens: 1000,
  });
  assert.equal(over.reason, 'TRIAL_SPEND_CAP_EXCEEDED');
  assert.equal(r1.ledger.entries.length, 1);
  // Settle du token that; thieu mot phia -> tinh du reserve.
  const s1 = settleTrialSpend(r1.ledger, { id: 'a', tokensIn: 100, tokensOut: 50 });
  assert.equal(s1.settled_tokens, 150);
  assert.equal(s1.committed_tokens, 150);
  assert.equal(s1.pending_tokens, 0);
  const r2 = reserveTrialSpend(s1.ledger, {
    id: 'c', at: '2026-12-24T00:02:00Z', provider: 'claudemi', model: 'm',
    stage: 'plan', reserveTokens: 400, capTokens: 1000,
  });
  assert.equal(settleTrialSpend(r2.ledger, { id: 'c', tokensIn: 10, tokensOut: null }).settled_tokens, 400);
  assert.equal(settleTrialSpend(r2.ledger, { id: 'c' }).settled_tokens, 400);
  // Settle lai cung entry: idempotent, tong khong doi.
  const again = settleTrialSpend(s1.ledger, { id: 'a', tokensIn: 999, tokensOut: 999 });
  assert.equal(again.ok, true);
  assert.equal(again.idempotent, true);
  assert.equal(again.settled_tokens, 150);
  assert.equal(again.committed_tokens, 150);
  // HY-3: tokens_in gan 0 khong dang tin -> max(reported, ceil(prompt/4)+out).
  const r3 = reserveTrialSpend(s1.ledger, {
    id: 'd', at: '2026-12-24T00:03:00Z', provider: 'claudemi', model: 'm',
    stage: 'review', reserveTokens: 400, capTokens: 1000,
  });
  assert.equal(settleTrialSpend(r3.ledger,
    { id: 'd', tokensIn: 10, tokensOut: 50, promptChars: 4000 }).settled_tokens, 1050);
  assert.equal(settleTrialSpend(r3.ledger,
    { id: 'd', tokensIn: null, tokensOut: 50, promptChars: 400 }).settled_tokens, 150);
  assert.equal(settleTrialSpend(r3.ledger,
    { id: 'd', tokensIn: 10, tokensOut: null, promptChars: 4000 }).settled_tokens, 400);
  // Ledger hong/sai schema/so am/totals lech/trung id -> INVALID.
  for (const bad of [
    null, {}, { schema: 'khac', entries: [] },
    { schema: TRIAL_SPEND_LEDGER_SCHEMA, entries: [{ id: 'x', at: '2026-12-24T00:00:00Z', provider: 'p', model: 'm', stage: 'plan', reserved: -5, settled_tokens: null, status: 'reserved' }] },
    { schema: TRIAL_SPEND_LEDGER_SCHEMA, entries: [{ id: 'x', at: '2026-12-24T00:00:00Z', provider: 'p', model: 'm', stage: 'plan', reserved: 5, settled_tokens: -1, status: 'settled' }] },
    { schema: TRIAL_SPEND_LEDGER_SCHEMA, entries: [], totals: { committed_tokens: 9, pending_tokens: 0, total_tokens: 9 } },
    { schema: TRIAL_SPEND_LEDGER_SCHEMA, entries: [
      { id: 'x', at: '2026-12-24T00:00:00Z', provider: 'p', model: 'm', stage: 'plan', reserved: 5, settled_tokens: null, status: 'reserved' },
      { id: 'x', at: '2026-12-24T00:00:00Z', provider: 'p', model: 'm', stage: 'plan', reserved: 5, settled_tokens: null, status: 'reserved' },
    ] },
  ]) {
    assert.equal(validateTrialSpendLedger(bad).reason, 'TRIAL_SPEND_LEDGER_INVALID', JSON.stringify(bad));
  }
});

test('WS809 FREE mac dinh khong key/cap/ledger: tao va chay binh thuong, HOME cu', async (t) => {
  const { ws } = tmpBase(t);
  setEnv(t, { HOME: '/real-home-marker', XDG_CONFIG_HOME: '/real-xdg-marker' });
  const fake = fakeSpawn();
  // Khong model (routing FREE mac dinh), khong key, khong cap/ledger;
  // tham so trial rac cung khong chan duong mac dinh.
  const executor = createOpenCodeExecutor({
    spawnImpl: fake.spawnImpl,
    trialSpendCapTokens: 'rac', trialSpendLedgerPath: 'tuong-doi.json',
  });
  const r = await executor(task('WS809-FREE'), { workspace: ws, trace_id: 'tr-free' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(fake.state.count, 1);
  assert.equal(fake.state.envs[0].HOME, '/real-home-marker');
  assert.equal(fake.state.envs[0].XDG_CONFIG_HOME, '/real-xdg-marker');
  assert.ok(!JSON.stringify(fake.state.envs[0]).includes('cai-scratch'));
});

test('WS809 TRIAL thieu/sai cap/reserve/ledger -> DENY luc tao executor', (t) => {
  const { base } = tmpBase(t);
  const ledgerPath = path.join(base, 'ledger.json');
  const baseOpts = {
    model: TRIAL_MODEL, freeModels: [TRIAL_MODEL],
    costClass: 'TRIAL', trialExpiresAt: expiry(),
    spawnImpl: () => { throw new Error('must not spawn'); },
  };
  const deny = (extra, reason) => assert.throws(
    () => createOpenCodeExecutor({ ...baseOpts, ...extra }),
    (e) => e.code === reason, reason);
  deny({}, 'TRIAL_SPEND_CAP_REQUIRED');
  deny({ trialSpendCapTokens: 1000 }, 'TRIAL_RESERVE_REQUIRED');
  deny({ trialSpendCapTokens: 1000, trialReserveTokens: 400 }, 'TRIAL_SPEND_LEDGER_REQUIRED');
  for (const cap of [0, -1, 1.5, Number.NaN, 100_000_001]) {
    deny({ trialSpendCapTokens: cap, trialReserveTokens: 400, trialSpendLedgerPath: ledgerPath },
      'TRIAL_SPEND_CAP_INVALID');
  }
  deny({ trialSpendCapTokens: 1000, trialReserveTokens: 0, trialSpendLedgerPath: ledgerPath },
    'TRIAL_RESERVE_INVALID');
  deny({ trialSpendCapTokens: 300, trialReserveTokens: 400, trialSpendLedgerPath: ledgerPath },
    'TRIAL_RESERVE_EXCEEDS_CAP');
  deny({ trialSpendCapTokens: 1000, trialReserveTokens: 400, trialSpendLedgerPath: 'ledger.json' },
    'TRIAL_SPEND_LEDGER_INVALID');
  deny({ trialSpendCapTokens: 1000, trialReserveTokens: 400, trialSpendLedgerPath: path.join(base, 'khong-co', 'ledger.json') },
    'TRIAL_SPEND_LEDGER_PARENT_MISSING');
  const target = path.join(base, 'target.json'); fs.writeFileSync(target, '{}');
  const link = path.join(base, 'link.json'); fs.symlinkSync(target, link);
  deny({ trialSpendCapTokens: 1000, trialReserveTokens: 400, trialSpendLedgerPath: link },
    'TRIAL_SPEND_LEDGER_SYMLINK');
  // GIFTED cung bi gate nhu TRIAL; FREE thi khong.
  assert.equal(validateTrialSpendConfig({ costClass: 'GIFTED' }).reason, 'TRIAL_SPEND_CAP_REQUIRED');
  assert.equal(validateTrialSpendConfig({ costClass: 'FREE' }).ok, true);
});

test('WS809 TRIAL reserve/settle ben vung qua 2 executor, vuot tran khong spawn', async (t) => {
  const { base, ws } = tmpBase(t);
  const ledgerPath = path.join(base, 'trial-ledger.json');
  const fake1 = fakeSpawn({ usage: { input: 1000, output: 50 } });
  const ex1 = trialExecutor(t, { base, cap: 4000, reserve: 1000, ledgerPath, spawnImpl: fake1.spawnImpl });
  const r1 = await ex1(task('WS809-T1'), { workspace: ws, trace_id: 'tr1' });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  let read = readTrialSpendLedger(ledgerPath);
  assert.equal(read.ok, true);
  assert.equal(read.committed_tokens, 1050);
  assert.equal(read.pending_tokens, 0);
  assert.equal(read.ledger.entries[0].status, 'settled');
  assert.equal(read.ledger.entries[0].provider, TRIAL_PROVIDER);
  // Executor thu hai doc cung ledger: thieu usage -> settle du reserve 400.
  const fake2 = fakeSpawn({ usage: null });
  const ex2 = trialExecutor(t, { base, cap: 4000, reserve: 1000, ledgerPath, spawnImpl: fake2.spawnImpl });
  const r2 = await ex2(task('WS809-T2'), { workspace: ws, trace_id: 'tr2' });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  read = readTrialSpendLedger(ledgerPath);
  assert.equal(read.committed_tokens, 2050);
  assert.equal(read.ledger.entries[1].settled_tokens, 1000);
  // 2050+1000 <= 4000 van chay settle 1000 -> 3050;
  // lan tiep 3050+1000 > 4000 -> DENY khong spawn.
  const fake3 = fakeSpawn({ usage: null });
  const ex3 = trialExecutor(t, { base, cap: 4000, reserve: 1000, ledgerPath, spawnImpl: fake3.spawnImpl });
  assert.equal((await ex3(task('WS809-T3'), { workspace: ws, trace_id: 'tr3' })).ok, true);
  const fake4 = fakeSpawn();
  const ex4 = trialExecutor(t, { base, cap: 4000, reserve: 1000, ledgerPath, spawnImpl: fake4.spawnImpl });
  const r4 = await ex4(task('WS809-T4'), { workspace: ws, trace_id: 'tr4' });
  assert.equal(r4.ok, false);
  assert.equal(r4.reason, 'TRIAL_SPEND_CAP_EXCEEDED');
  assert.equal(r4.user_message, 'Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.');
  assert.equal(r4.note, TRIAL_SPEND_CAP_USER_MESSAGE);
  assert.equal(fake4.state.count, 0, 'vuot tran thi khong spawn');
  assert.equal(fs.existsSync(`${ledgerPath}.lock`), false, 'lock da nha');
});

test('WS809 ledger hong -> DENY khong spawn; timeout settle du reserve', async (t) => {
  const { base, ws } = tmpBase(t);
  const ledgerPath = path.join(base, 'trial-ledger.json');
  fs.writeFileSync(ledgerPath, 'khong-phai-json{');
  const fake = fakeSpawn();
  const ex = trialExecutor(t, { base, ledgerPath, spawnImpl: fake.spawnImpl });
  const r = await ex(task('WS809-BAD'), { workspace: ws, trace_id: 'tr-bad' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'TRIAL_SPEND_LEDGER_INVALID');
  assert.equal(r.user_message, 'CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng tắt máy.');
  assert.equal(fake.state.count, 0);
  // Timeout: khong ro da goi provider chua -> settle du reserve.
  fs.rmSync(ledgerPath);
  const slow = fakeSpawn({ usage: null, delayMs: 60_000 });
  const ex2 = trialExecutor(t, { base, ledgerPath, spawnImpl: slow.spawnImpl, timeoutMs: 200 });
  const r2 = await ex2(task('WS809-TO'), { workspace: ws, trace_id: 'tr-to' });
  assert.equal(r2.reason, 'OPENCODE_TIMEOUT');
  const read = readTrialSpendLedger(ledgerPath);
  assert.equal(read.committed_tokens, 400);
  assert.equal(read.pending_tokens, 0);
});

test('WS809 song song cung ledger khong vuot tran', async (t) => {
  const { base, ws } = tmpBase(t);
  const ledgerPath = path.join(base, 'trial-ledger.json');
  const ws2 = path.join(base, 'ws2'); fs.mkdirSync(ws2);
  const fakeA = fakeSpawn({ delayMs: 80 });
  const fakeB = fakeSpawn({ delayMs: 80 });
  const exA = trialExecutor(t, { base, cap: 500, reserve: 500, ledgerPath, spawnImpl: fakeA.spawnImpl });
  const exB = trialExecutor(t, { base, cap: 500, reserve: 500, ledgerPath, spawnImpl: fakeB.spawnImpl });
  const [rA, rB] = await Promise.all([
    exA(task('WS809-PA'), { workspace: ws, trace_id: 'tr-pa' }),
    exB(task('WS809-PB'), { workspace: ws2, trace_id: 'tr-pb' }),
  ]);
  assert.equal(fakeA.state.count + fakeB.state.count, 1, 'chi mot ben duoc spawn');
  const reasons = [rA, rB].map(r => (r.ok ? 'OK' : r.reason)).sort();
  assert.deepEqual(reasons, ['OK', 'TRIAL_SPEND_CAP_EXCEEDED']);
  const read = readTrialSpendLedger(ledgerPath);
  assert.equal(read.ok, true);
  assert.ok(read.committed_tokens + read.pending_tokens <= 500);
});

test('WS809 co key -> scratch HOME/XDG dung, HOME that khong lot, xoa sau chay', async (t) => {
  const { base, ws } = tmpBase(t);
  const realTmp = path.join(base, 'real-tmp-marker'); fs.mkdirSync(realTmp);
  const sentinel = path.join(base, 'user-data-sentinel.txt');
  fs.writeFileSync(sentinel, 'du lieu nguoi dung, khong duoc xoa');
  setEnv(t, {
    HOME: '/real-home-marker', XDG_CONFIG_HOME: '/real-xdg-marker',
    XDG_DATA_HOME: '/real-xdg-marker', XDG_CACHE_HOME: '/real-xdg-marker',
    XDG_STATE_HOME: '/real-xdg-marker', TMPDIR: realTmp,
    XAPIKEY_API_KEY: ['xak', 'fake', 'ws809', 'value', '1234567890'].join('_'),
  });
  const { configPath, sha } = writeCfg(base, xCfg());
  let during = null;
  const fake = fakeSpawn({
    capture: (opts) => {
      during = {
        env: opts.env,
        homeExists: fs.existsSync(opts.env.HOME),
        rootMode: fs.statSync(path.dirname(opts.env.HOME)).mode & 0o777,
      };
    },
  });
  const executor = createOpenCodeExecutor({
    model: X_MODEL, freeModels: [X_MODEL], providerEnvAllow: ['XAPIKEY_API_KEY'],
    opencodeConfigPath: configPath, opencodeConfigSha256: sha, costClass: 'FREE',
    spawnImpl: fake.spawnImpl,
  });
  const r = await executor(task('WS809-SCRATCH'), { workspace: ws, trace_id: 'tr-scratch' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const env = during.env;
  assert.ok(env.HOME.includes('cai-scratch-'), env.HOME);
  assert.equal(during.homeExists, true);
  if (process.platform !== 'win32') assert.equal(during.rootMode, 0o700);
  for (const k of ['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_DIRS', 'XDG_DATA_DIRS', 'TMPDIR']) {
    assert.ok(env[k].includes('cai-scratch-'), `${k}=${env[k]}`);
    assert.ok(!env[k].includes('real-home-marker') && !env[k].includes('real-xdg-marker'), `${k} lot duong dan that`);
  }
  const scratchRoot = path.dirname(env.HOME);
  assert.equal(fs.existsSync(scratchRoot), false, 'scratch bi xoa sau chay');
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'du lieu nguoi dung, khong duoc xoa',
    'file ngoai scratch giu nguyen');
  assert.notEqual(env.TMPDIR, realTmp);
  // Duong loi exit != 0 cung xoa scratch.
  const fakeFail = fakeSpawn({ exit: 3 });
  const executor2 = createOpenCodeExecutor({
    model: X_MODEL, freeModels: [X_MODEL], providerEnvAllow: ['XAPIKEY_API_KEY'],
    opencodeConfigPath: configPath, opencodeConfigSha256: sha, costClass: 'FREE',
    spawnImpl: fakeFail.spawnImpl,
  });
  const r2 = await executor2(task('WS809-SCRATCH2'), { workspace: ws, trace_id: 'tr-scratch2' });
  assert.equal(r2.ok, false);
  assert.equal(fs.existsSync(path.dirname(fakeFail.state.envs[0].HOME)), false);
});

test('WS809 CLI co flag tran chi trong usage', () => {
  const dispatchPath = fileURLToPath(new URL('../local-task-dispatch.mjs', import.meta.url));
  const out = spawnSync(process.execPath, [dispatchPath, 'execute', '--help'], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  for (const flag of ['--trial-spend-cap-tokens', '--trial-reserve-tokens', '--trial-spend-ledger', '--trial-spend-ledger-init']) {
    assert.ok(out.stdout.includes(flag), flag);
  }
});

test('WS809 ledger thieu: khong init -> DENY, init tuong minh moi tao, xoa ledger khong reset tran', async (t) => {
  const { base, ws } = tmpBase(t);
  const ledgerPath = path.join(base, 'trial-ledger.json');
  const fake = fakeSpawn();
  const noInit = trialExecutor(t, { base, ledgerPath, spawnImpl: fake.spawnImpl, ledgerInit: false });
  const r1 = await noInit(task('WS809-NOINIT'), { workspace: ws, trace_id: 'tr-noinit' });
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'TRIAL_SPEND_LEDGER_MISSING');
  assert.equal(fake.state.count, 0);
  assert.equal(fs.existsSync(ledgerPath), false);
  const withInit = trialExecutor(t, { base, ledgerPath, spawnImpl: fake.spawnImpl, ledgerInit: true });
  assert.equal((await withInit(task('WS809-INIT'), { workspace: ws, trace_id: 'tr-init' })).ok, true);
  assert.equal(fs.existsSync(ledgerPath), true);
  // Da co ledger: khong can init nua.
  const after = trialExecutor(t, { base, ledgerPath, spawnImpl: fake.spawnImpl, ledgerInit: false });
  assert.equal((await after(task('WS809-AFTER'), { workspace: ws, trace_id: 'tr-after' })).ok, true);
  // Xoa ledger de reset tran: khong init -> DENY lai.
  fs.rmSync(ledgerPath);
  const reset = trialExecutor(t, { base, ledgerPath, spawnImpl: fake.spawnImpl, ledgerInit: false });
  const r2 = await reset(task('WS809-RESET'), { workspace: ws, trace_id: 'tr-reset' });
  assert.equal(r2.reason, 'TRIAL_SPEND_LEDGER_MISSING');
});

test('WS809 tien trinh that: 2 process tranh reserve khong vuot cap, crash sau reserve khong hoan', async (t) => {
  const { base } = tmpBase(t);
  const ledgerPath = path.join(base, 'trial-ledger.json');
  const dispatchUrl = new URL('../local-task-dispatch.mjs', import.meta.url).href;
  const childScript = `
    import { reserveTrialSpendDurable } from ${JSON.stringify('DISPATCH_URL')};
    const r = await reserveTrialSpendDurable({
      ledgerPath: process.argv[1], capTokens: 500, reserveTokens: 500,
      provider: 'claudemi', model: 'm', stage: 'review', ledgerInit: true,
    });
    console.log(JSON.stringify({ ok: r.ok, reason: r.reason || null }));
    // Thoat ngay khong settle = mo phong crash sau reserve.
  `.replace('DISPATCH_URL', dispatchUrl);
  const runChild = () => new Promise((resolve, reject) => {
    execFile(process.execPath, ['--input-type=module', '-e', childScript, ledgerPath],
      { encoding: 'utf8', timeout: 30000 }, (err, stdout) => {
        if (err) reject(new Error(`${err.message} ${stdout}`));
        else resolve(JSON.parse(stdout.trim().split('\n').pop()));
      });
  });
  const [a, b] = await Promise.all([runChild(), runChild()]);
  assert.deepEqual([a, b].map(r => (r.ok ? 'OK' : r.reason)).sort(),
    ['OK', 'TRIAL_SPEND_CAP_EXCEEDED']);
  // Reserve mo coi khong chan vinh vien viec khac trong tran:
  // pending 400/1000 thi reserve tiep 400 van qua, 700 thi DENY.
  const orphan = reserveTrialSpend(null, {
    id: 'orphan', at: '2026-12-24T00:04:00Z', provider: 'claudemi', model: 'm',
    stage: 'review', reserveTokens: 400, capTokens: 1000,
  });
  assert.equal(reserveTrialSpend(orphan.ledger, {
    id: 'next', at: '2026-12-24T00:05:00Z', provider: 'claudemi', model: 'm',
    stage: 'review', reserveTokens: 400, capTokens: 1000,
  }).ok, true);
  // Reserve mo coi sau crash: pending tinh du 500, khong hoan tran.
  const read = readTrialSpendLedger(ledgerPath);
  assert.equal(read.ok, true);
  assert.equal(read.pending_tokens, 500);
  assert.equal(read.committed_tokens, 0);
  const c = await runChild();
  assert.equal(c.reason, 'TRIAL_SPEND_CAP_EXCEEDED');
});
