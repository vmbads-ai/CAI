// WS808: scrub encoded + artifact scan fail-closed (finding WS800).
// Key gia dung trong test, khong phai credential that.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  createOpenCodeExecutor, createFreeLlmApiExecutor,
  scrubSecretValues, scanForSecretLeak, secretVariants,
} from '../local-task-dispatch.mjs';

const SECRET = ['xak', 'fake', 'ws808', 'value', '1234567890'].join('_');
const chunked = (v) => v.replace(/(.{4})/g, '$1 ').trim();

test('WS808 scrub: nguyen van + base64/hex/url/reverse deu bi thay', () => {
  const buf = Buffer.from(SECRET, 'utf8');
  const forms = [
    SECRET,
    buf.toString('base64'),
    buf.toString('base64').replace(/=+$/, ''),
    buf.toString('base64url'),
    buf.toString('hex'),
    buf.toString('hex').toUpperCase(),
    encodeURIComponent(SECRET),
    [...SECRET].reverse().join(''),
    // base64 ca cum chua key o giua (lech can le, khong khop bien the rieng)
    Buffer.from(`prefix ${SECRET} suffix`, 'utf8').toString('base64'),
    Buffer.from(`xx${SECRET}yy`, 'utf8').toString('hex'),
  ];
  for (const form of forms) {
    const out = scrubSecretValues(`leak ${form} end`, [SECRET]);
    assert.ok(!out.includes(form), `form con sot: ${form.slice(0, 24)}`);
    assert.ok(out.includes('[REDACTED-PROVIDER-KEY]'));
    assert.equal(scanForSecretLeak(out, [SECRET]).ok, true, out);
  }
  assert.ok(secretVariants(SECRET).length >= 6);
  assert.deepEqual(secretVariants('short'), []);
  assert.equal(scrubSecretValues('clean text', []), 'clean text');
  assert.equal(scrubSecretValues('clean text', ['short']), 'clean text');
});

test('WS808 scan: chunked/generic bi bat, text sach qua, khong false-positive hash/model', () => {
  assert.equal(scanForSecretLeak(`x ${chunked(SECRET)} y`, [SECRET]).kind, 'chunked');
  assert.equal(scanForSecretLeak(`x ${chunked(Buffer.from(SECRET).toString('base64'))} y`, [SECRET]).ok, false);
  assert.equal(scanForSecretLeak('done sk-CANARY123456', []).kind, 'generic-pattern');
  const clean = [
    'task=WS808-1 model=x-apikey/deepseek-v4.1-flash-1017 stage=execute',
    `sha256=${crypto.createHash('sha256').update('hello').digest('hex')}`,
    'tokens_in=123 tokens_out=45 duration_ms=999',
    'summary: fixed the parser and tests pass',
  ].join('\n');
  assert.equal(scanForSecretLeak(clean, [SECRET]).ok, true, clean);
});

function fakeSpawn(stdoutText, exit = 0) {
  return (command, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => { child.stdout.emit('data', stdoutText); child.emit('close', exit); });
    return child;
  };
}

async function runOpenCode(t, stdoutText) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws808-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const configPath = path.join(base, 'opencode.json');
  fs.writeFileSync(configPath, JSON.stringify({
    providers: { 'x-apikey': { settings: { baseURL: 'https://api.x-apikey.com/v1', apiKey: ['{env:', 'XAPIKEY_API_KEY}'].join('') } } },
  }));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(configPath)).digest('hex');
  process.env.XAPIKEY_API_KEY = SECRET;
  t.after(() => { delete process.env.XAPIKEY_API_KEY; });
  const executor = createOpenCodeExecutor({
    model: 'x-apikey/deepseek-v4.1-flash-1017',
    freeModels: ['x-apikey/deepseek-v4.1-flash-1017'],
    providerEnvAllow: ['XAPIKEY_API_KEY'],
    opencodeConfigPath: configPath, opencodeConfigSha256: sha, costClass: 'FREE',
    spawnImpl: fakeSpawn(stdoutText),
  });
  const ws = path.join(base, 'ws'); fs.mkdirSync(ws);
  const r = await executor(
    { task_id: 'WS808-1', description: 'x', acceptance_criteria: 'y', file_ownership: ['artifacts/'] },
    { workspace: ws, trace_id: 'trace-806' },
  );
  return { r, artifact: path.join(ws, 'artifacts', 'WS808-1-opencode-result.txt') };
}

test('WS808 executor OpenCode: key base64 trong stdout bi scrub, artifact sach', async (t) => {
  const b64 = Buffer.from(SECRET).toString('base64');
  const { r, artifact } = await runOpenCode(t, `{"usage":{"input":1,"output":1}}\nkey=${b64}\n`);
  assert.equal(r.ok, true, JSON.stringify(r));
  const text = fs.readFileSync(artifact, 'utf8');
  assert.ok(!text.includes(b64) && !text.includes(SECRET));
  assert.ok(text.includes('[REDACTED-PROVIDER-KEY]'));
});

test('WS808 executor OpenCode: key chunked -> SECRET_LEAK_BLOCKED, khong ghi artifact', async (t) => {
  const { r, artifact } = await runOpenCode(t, `result ${chunked(SECRET)} done\n`);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SECRET_LEAK_BLOCKED');
  assert.equal(fs.existsSync(artifact), false);
});

function mockFetch(content) {
  return async () => ({
    ok: true, status: 200,
    headers: { get: (n) => (n === 'x-routed-via' ? 'cloudflare/gpt-oss-20b' : null) },
    text: async () => JSON.stringify({
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 11, completion_tokens: 3 },
    }),
  });
}

test('WS808 executor FreeLLMAPI: key gateway base64 bi scrub, chunked bi chan artifact', async (t) => {
  const gatewayKey = ['gw', 'fake', 'ws808', 'key', '0987654321'].join('-');
  const b64 = Buffer.from(gatewayKey).toString('base64');
  const ws1 = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws808-f-'));
  t.after(() => fs.rmSync(ws1, { recursive: true, force: true }));
  const r1 = await createFreeLlmApiExecutor({
    profile: 'cai-small', fetchImpl: mockFetch(`answer ${b64}`), apiKey: gatewayKey,
  })({ task_id: 'WS808-F1', description: 'x', acceptance_criteria: 'y' }, { workspace: ws1, trace_id: 't1' });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const text1 = fs.readFileSync(path.join(ws1, 'artifacts', 'WS808-F1-freellmapi-result.txt'), 'utf8');
  assert.ok(!text1.includes(b64) && !text1.includes(gatewayKey));

  const ws2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws808-f-'));
  t.after(() => fs.rmSync(ws2, { recursive: true, force: true }));
  const r2 = await createFreeLlmApiExecutor({
    profile: 'cai-small', fetchImpl: mockFetch(`answer ${chunked(gatewayKey)}`), apiKey: gatewayKey,
  })({ task_id: 'WS808-F2', description: 'x', acceptance_criteria: 'y' }, { workspace: ws2, trace_id: 't2' });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'SECRET_LEAK_BLOCKED');
  assert.equal(fs.existsSync(path.join(ws2, 'artifacts', 'WS808-F2-freellmapi-result.txt')), false);
});
