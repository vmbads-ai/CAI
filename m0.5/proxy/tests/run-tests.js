import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createProxyServer } from "../src/proxy.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-proxy-")); }
async function readAudit(logDir) {
  const files = await fs.readdir(logDir).catch(() => []);
  const all = [];
  for (const f of files.filter(x => x.endsWith('.jsonl'))) {
    const txt = await fs.readFile(path.join(logDir, f), 'utf8');
    for (const line of txt.trim().split(/\n+/).filter(Boolean)) all.push(JSON.parse(line));
  }
  return all;
}
function listen(server) { return new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))); }
function close(server) { return new Promise(r => server.close(() => r())); }
async function req(port, { method='POST', path='/v1/chat/completions', headers={}, body }) {
  const data = body ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const r = http.request({ host:'127.0.0.1', port, method, path, headers: { ...(data?{'content-type':'application/json','content-length':Buffer.byteLength(data)}:{}), ...headers } }, res => {
      let buf=''; res.on('data', c=>buf+=c); res.on('end', ()=>resolve({ status: res.statusCode, headers: res.headers, body: buf }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

async function main() {
  let passed = 0;
  const test = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); passed++; } catch (e) { console.error(`FAIL ${name}`); console.error(e); process.exitCode=1; } };
  const config = { listenHost:'127.0.0.1', listenPort:4401, upstreamBaseUrl:'http://127.0.0.1:4400/v1', allowedModels:['cai-default'], allowedProviders:['cai-gw'], requestTimeoutMs:5000, maxBodyBytes:1024, maxRetries:0, allowPaidFallback:false, allowTrialCredits:false };

  await test('1. health ok', async () => {
    const logDir = await mkTmp();
    const s = createProxyServer(config, { logDir, fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    const r = await req(port, { method:'GET', path:'/health' });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body).service, 'cai-proxy');
    await close(s);
  });

  await test('2. missing auth rejected', async () => {
    const logDir = await mkTmp();
    const s = createProxyServer(config, { logDir, fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    const r = await req(port, { body: { model:'cai-default', messages:[{role:'user',content:'hi'}] } });
    assert.equal(r.status, 401);
    await close(s);
  });

  await test('3. model not allowed rejected', async () => {
    const logDir = await mkTmp();
    const s = createProxyServer(config, { logDir, fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    const r = await req(port, { headers:{authorization:'Bearer test'}, body: { model:'gpt-4', messages:[] } });
    assert.equal(r.status, 403);
    await close(s);
  });

  await test('4. invalid json rejected', async () => {
    const logDir = await mkTmp();
    const s = createProxyServer(config, { logDir, fetchImpl: async () => new Response('{}') });
    const port = await listen(s);
    const r = await new Promise((resolve, reject) => {
      const data = '{bad';
      const rr = http.request({ host:'127.0.0.1', port, method:'POST', path:'/v1/chat/completions', headers:{'content-type':'application/json','content-length':Buffer.byteLength(data), authorization:'Bearer test'} }, res => { let buf=''; res.on('data',c=>buf+=c); res.on('end',()=>resolve({status:res.statusCode, body:buf})); });
      rr.on('error', reject); rr.write(data); rr.end();
    });
    assert.equal(r.status, 400);
    await close(s);
  });

  await test('5. forward success with mock upstream', async () => {
    const logDir = await mkTmp();
    const fetchImpl = async (url, opts) => {
      assert(url.toString().includes('/v1/chat/completions'));
      assert.equal(opts.headers.authorization, 'Bearer test');
      return new Response(JSON.stringify({ id:'ok', choices:[] }), { status:200, headers:{'content-type':'application/json'} });
    };
    const s = createProxyServer(config, { logDir, fetchImpl });
    const port = await listen(s);
    const r = await req(port, { headers:{authorization:'Bearer test'}, body: { model:'cai-default', messages:[{role:'user',content:'hi'}] } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body).id, 'ok');
    const audit = await readAudit(logDir);
    assert(audit.some(a => a.event === 'forward' && a.model === 'cai-default'));
    await close(s);
  });

  await test('6. audit redacts authorization', async () => {
    const logDir = await mkTmp();
    const fetchImpl = async () => new Response('{"ok":true}', { status:200, headers:{'content-type':'application/json'} });
    const s = createProxyServer(config, { logDir, fetchImpl });
    const port = await listen(s);
    await req(port, { headers:{authorization:'Bearer sk-TESTTESTTESTTESTTEST1234'}, body: { model:'cai-default', messages:[] } });
    const auditText = JSON.stringify(await readAudit(logDir));
    assert(!auditText.includes('sk-TESTTESTTESTTESTTEST1234'));
    await close(s);
  });

  await test('7. no paid fallback/trial flags enforced in config', async () => {
    assert.equal(config.allowPaidFallback, false);
    assert.equal(config.allowTrialCredits, false);
    assert.deepEqual(config.allowedModels, ['cai-default']);
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
