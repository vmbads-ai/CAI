// WS802 FROZEN (2026-12-24): m0.5/proxy/src/proxy.js was never tracked,
// so this suite cannot run. Kept as historical evidence, not deleted.
// Reopen only when proxy src is restored under a separate Owner-gated
// review; ws802 test fails if src reappears without that review.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createProxyServer } from "../src/proxy.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-proxy-sec-")); }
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
async function req(port, { method='POST', path='/v1/chat/completions', headers={}, body, rawBody }) {
  const data = rawBody !== undefined ? rawBody : (body ? JSON.stringify(body) : undefined);
  return new Promise((resolve, reject) => {
    const r = http.request({ host:'127.0.0.1', port, method, path, headers: { ...(data!==undefined?{'content-type':'application/json','content-length':Buffer.byteLength(data)}:{}), ...headers } }, res => {
      let buf=''; res.on('data', c=>buf+=c); res.on('end', ()=>resolve({ status: res.statusCode, headers: res.headers, body: buf }));
    });
    r.on('error', reject);
    if (data !== undefined) r.write(data);
    r.end();
  });
}

async function main() {
  let passed = 0;
  const test = async (id, name, fn) => { try { await fn(); console.log(`PASS [${id}] ${name}`); passed++; } catch (e) { console.error(`FAIL [${id}] ${name}`); console.error(e); process.exitCode=1; } };
  const config = { listenHost:'127.0.0.1', listenPort:4401, upstreamBaseUrl:'http://127.0.0.1:4400/v1', allowedModels:['cai-default'], requestTimeoutMs:5000, maxBodyBytes:128, maxRetries:0, allowPaidFallback:false, allowTrialCredits:false };

  await test('PX1', '405 method not allowed', async () => {
    const logDir = await mkTmp();
    const s = createProxyServer(config, { logDir, fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    const r = await req(port, { method:'PUT', body:{ model:'cai-default' }, headers:{authorization:'Bearer t'} });
    assert.equal(r.status, 405);
    await close(s);
  });

  await test('PX2', '413 body too large', async () => {
    const logDir = await mkTmp();
    const s = createProxyServer(config, { logDir, fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    const big = JSON.stringify({ model:'cai-default', messages:[{role:'user', content:'x'.repeat(300)}] });
    const r = await req(port, { rawBody: big, headers:{authorization:'Bearer t'} });
    assert.equal(r.status, 413);
    await close(s);
  });

  await test('PX3', 'upstream 5xx forwarded as-is (no retry)', async () => {
    const logDir = await mkTmp();
    let calls = 0;
    const fetchImpl = async () => { calls++; return new Response(JSON.stringify({error:'upstream'}), { status:503, headers:{'content-type':'application/json'} }); };
    const s = createProxyServer(config, { logDir, fetchImpl });
    const port = await listen(s);
    const r = await req(port, { headers:{authorization:'Bearer t'}, body:{ model:'cai-default', messages:[] } });
    assert.equal(r.status, 503);
    assert.equal(calls, 1);
    await close(s);
  });

  await test('PX4', 'upstream failure 502 and no retry', async () => {
    const logDir = await mkTmp();
    let calls = 0;
    const fetchImpl = async () => { calls++; throw new Error('boom'); };
    const s = createProxyServer(config, { logDir, fetchImpl });
    const port = await listen(s);
    const r = await req(port, { headers:{authorization:'Bearer t'}, body:{ model:'cai-default', messages:[] } });
    assert.equal(r.status, 502);
    assert.equal(calls, 1);
    await close(s);
  });

  await test('PX5', 'timeout abort returns 502 and no retry', async () => {
    const logDir = await mkTmp();
    let calls = 0;
    const fetchImpl = async (_url, opts) => { calls++; return new Promise((_res, rej) => { opts.signal.addEventListener('abort', () => rej(new Error('AbortError'))); }); };
    const s = createProxyServer({ ...config, requestTimeoutMs: 50 }, { logDir, fetchImpl });
    const port = await listen(s);
    const r = await req(port, { headers:{authorization:'Bearer t'}, body:{ model:'cai-default', messages:[] } });
    assert.equal(r.status, 502);
    assert.equal(calls, 1);
    await close(s);
  });

  await test('PX6', 'audit redacts Bearer and api key patterns in nested object', async () => {
    const logDir = await mkTmp();
    const fetchImpl = async () => new Response('{"ok":true}', { status:200, headers:{'content-type':'application/json'} });
    const s = createProxyServer({ ...config, maxBodyBytes: 4096 }, { logDir, fetchImpl });
    const port = await listen(s);
    await req(port, { headers:{authorization:'Bearer sk-TESTTESTTESTTESTTEST1234'}, body:{ model:'cai-default', messages:[] } });
    const audit = JSON.stringify(await readAudit(logDir));
    assert(!audit.includes('sk-TESTTESTTESTTESTTEST1234'));
    await close(s);
  });

  await test('PX7', 'model allowlist enforced (no fallback)', async () => {
    const logDir = await mkTmp();
    let calls = 0;
    const fetchImpl = async () => { calls++; return new Response('{}'); };
    const s = createProxyServer(config, { logDir, fetchImpl });
    const port = await listen(s);
    const r = await req(port, { headers:{authorization:'Bearer t'}, body:{ model:'gpt-4o', messages:[] } });
    assert.equal(r.status, 403);
    assert.equal(calls, 0);
    await close(s);
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
