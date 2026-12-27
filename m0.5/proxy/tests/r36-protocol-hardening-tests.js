import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createProxyServer } from "../src/proxy.js";
import { hasDuplicateKeys } from "../src/json-guard.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-r36-")); }
function listen(server) { return new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))); }
function close(server) { return new Promise(r => server.close(() => r())); }
async function readAudit(logDir) {
  const files = await fs.readdir(logDir).catch(() => []);
  const all = [];
  for (const f of files.filter(x => x.endsWith('.jsonl'))) {
    const txt = await fs.readFile(path.join(logDir, f), 'utf8');
    for (const line of txt.trim().split(/\n+/).filter(Boolean)) all.push(JSON.parse(line));
  }
  return all;
}
function rawReq(port, { method='POST', pathName='/v1/chat/completions', headers={}, body='' }) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host:'127.0.0.1', port, method, path: pathName, headers: { ...(body?{'content-length':Buffer.byteLength(body)}:{}), ...headers } }, res => {
      let buf=''; res.on('data', c=>buf+=c); res.on('end', ()=>resolve({ status: res.statusCode, body: buf }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

async function main() {
  let passed = 0;
  const test = async (id, name, fn) => { try { await fn(); console.log(`PASS [${id}] ${name}`); passed++; } catch (e) { console.error(`FAIL [${id}] ${name}`); console.error(e); process.exitCode=1; } };
  const baseCfg = { listenHost:'127.0.0.1', listenPort:4401, upstreamBaseUrl:'http://127.0.0.1:4400/v1', allowedModels:['cai-default'], requestTimeoutMs:1000, maxBodyBytes:4096, maxRetries:0, allowPaidFallback:false, allowTrialCredits:false };

  await test('R36-1', 'duplicate JSON keys rejected before normal parsing', async () => {
    assert.equal(hasDuplicateKeys('{"a":1,"a":2}'), true);
    const s = createProxyServer(baseCfg, { logDir: await mkTmp(), fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    const body = '{"model":"cai-default","model":"gpt-4","messages":[]}';
    const r = await rawReq(port, { headers:{'content-type':'application/json', authorization:'Bearer t'}, body });
    assert.equal(r.status, 400);
    await close(s);
  });

  await test('R36-2', 'malformed/ambiguous JSON rejected', async () => {
    const s = createProxyServer(baseCfg, { logDir: await mkTmp(), fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    for (const bad of ['{"model":"cai-default",}', '{"model":}', 'null', '[]', '"string"', '42', 'true']) {
      const r = await rawReq(port, { headers:{'content-type':'application/json', authorization:'Bearer t'}, body: bad });
      assert.ok([400,403].includes(r.status), `bad=${bad} status=${r.status}`);
    }
    await close(s);
  });

  await test('R36-3', 'Unicode NFC/NFD handled without crash', async () => {
    const s = createProxyServer(baseCfg, { logDir: await mkTmp(), fetchImpl: async () => new Response(JSON.stringify({ok:true}), {status:200, headers:{'content-type':'application/json'}}) });
    const port = await listen(s);
    const nfc = JSON.stringify({model:'cai-default', messages:[{role:'user', content:'caf\u00e9'}]});
    const nfd = JSON.stringify({model:'cai-default', messages:[{role:'user', content:'cafe\u0301'}]});
    const r1 = await rawReq(port, { headers:{'content-type':'application/json', authorization:'Bearer t'}, body: nfc });
    const r2 = await rawReq(port, { headers:{'content-type':'application/json', authorization:'Bearer t'}, body: nfd });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    await close(s);
  });

  await test('R36-4', 'nested error/secret redaction in audit (synthetic)', async () => {
    const logDir = await mkTmp();
    const secret = 'sk-SYNTHETIC_R36_SECRET_1234567890';
    const s = createProxyServer(baseCfg, { logDir, fetchImpl: async () => new Response(JSON.stringify({error:{message:`bad ${secret}`}}), {status:500, headers:{'content-type':'application/json'}}) });
    const port = await listen(s);
    await rawReq(port, { headers:{'content-type':'application/json', authorization:`Bearer ${secret}`}, body: JSON.stringify({model:'cai-default', messages:[]}) });
    const audit = JSON.stringify(await readAudit(logDir));
    assert(!audit.includes(secret));
    await close(s);
  });

  await test('R36-5', 'unsafe POST not retried on upstream failure', async () => {
    let calls = 0;
    const s = createProxyServer(baseCfg, { logDir: await mkTmp(), fetchImpl: async () => { calls++; throw new Error('up'); } });
    const port = await listen(s);
    const r = await rawReq(port, { headers:{'content-type':'application/json', authorization:'Bearer t'}, body: JSON.stringify({model:'cai-default', messages:[]}) });
    assert.equal(r.status, 502);
    assert.equal(calls, 1);
    await close(s);
  });

  await test('R36-6', 'allowlist bypass attempts rejected', async () => {
    let calls = 0;
    const s = createProxyServer(baseCfg, { logDir: await mkTmp(), fetchImpl: async () => { calls++; return new Response('{}'); } });
    const port = await listen(s);
    for (const model of ['CAI-DEFAULT', 'cai-default ', ' cai-default', 'gpt-4']) {
      const r = await rawReq(port, { headers:{'content-type':'application/json', authorization:'Bearer t'}, body: JSON.stringify({model, messages:[]}) });
      assert.equal(r.status, 403, `model ${model} should be rejected`);
    }
    assert.equal(calls, 0);
    await close(s);
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
