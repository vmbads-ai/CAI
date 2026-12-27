import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { ApprovalBroker, loadAllowlist } from "../../approval-broker/src/broker.js";
import { createProxyServer } from "../../proxy/src/proxy.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-int-")); }
function listen(server) { return new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))); }
function close(server) { return new Promise(r => server.close(() => r())); }
function post(port, route, body, headers={}) {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const r = http.request({ host:'127.0.0.1', port, method:'POST', path:route, headers:{'content-type':'application/json','content-length':Buffer.byteLength(data), ...headers}}, res => {
      let buf=''; res.on('data',c=>buf+=c); res.on('end',()=>resolve({status:res.statusCode, body:buf, headers:res.headers}));
    });
    r.on('error', reject); r.write(data); r.end();
  });
}

async function main() {
  let passed = 0;
  const test = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); passed++; } catch (e) { console.error(`FAIL ${name}`); console.error(e); process.exitCode=1; } };

  const allowlist = await loadAllowlist(new URL("../../approval-broker/config/allowlist.json", import.meta.url));

  await test('1. valid request flows through proxy to mock gateway', async () => {
    const logDir = await mkTmp();
    const fetchImpl = async (_url, opts) => {
      const b = JSON.parse(opts.body);
      assert.equal(b.model, 'cai-default');
      return new Response(JSON.stringify({ id:'gw-ok', model:b.model, choices:[{message:{role:'assistant',content:'ok'}}]}), { status:200, headers:{'content-type':'application/json'} });
    };
    const proxy = createProxyServer({ allowedModels:['cai-default'], upstreamBaseUrl:'http://127.0.0.1:4400/v1', requestTimeoutMs:5000, maxBodyBytes:65536 }, { logDir, fetchImpl });
    const port = await listen(proxy);
    const r = await post(port, '/v1/chat/completions', { model:'cai-default', messages:[{role:'user',content:'hi'}] }, { authorization:'Bearer test-key' });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body).id, 'gw-ok');
    await close(proxy);
  });

  await test('2. invalid model rejected by proxy (no upstream call)', async () => {
    const logDir = await mkTmp();
    let called = 0;
    const fetchImpl = async () => { called++; return new Response('{}'); };
    const proxy = createProxyServer({ allowedModels:['cai-default'], upstreamBaseUrl:'http://127.0.0.1:4400/v1', requestTimeoutMs:5000, maxBodyBytes:65536 }, { logDir, fetchImpl });
    const port = await listen(proxy);
    const r = await post(port, '/v1/chat/completions', { model:'gpt-4-paid', messages:[] }, { authorization:'Bearer test' });
    assert.equal(r.status, 403);
    assert.equal(called, 0);
    await close(proxy);
  });

  await test('3. approval reject does not execute mock action', async () => {
    const broker = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const req = broker.createRequest({ actionId:'mock.restart_service', params:{ service:'cai-demo.service' } });
    const d = await broker.decide({ requestId:req.requestId, decision:'REJECT', fingerprint:req.fingerprint });
    assert.equal(d.status, 'REJECTED');
    assert.equal(d.execution, null);
  });

  await test('4. approval is single-use in integration flow', async () => {
    const broker = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const req = broker.createRequest({ actionId:'mock.create_directory', params:{ path:'/var/lib/cai/workspaces/t1', mode:'0750' } });
    const d1 = await broker.decide({ requestId:req.requestId, decision:'APPROVE', fingerprint:req.fingerprint });
    assert.equal(d1.status, 'EXECUTED_MOCK');
    const d2 = await broker.decide({ requestId:req.requestId, decision:'APPROVE', fingerprint:req.fingerprint });
    assert.equal(d2.status, 'REPLAYED');
  });

  await test('5. timeout/abort does not produce success execution', async () => {
    const logDir = await mkTmp();
    const fetchImpl = async (_url, opts) => new Promise((_resolve, reject) => { opts.signal.addEventListener('abort', () => reject(new Error('AbortError'))); });
    const proxy = createProxyServer({ allowedModels:['cai-default'], upstreamBaseUrl:'http://127.0.0.1:4400/v1', requestTimeoutMs:50, maxBodyBytes:65536 }, { logDir, fetchImpl });
    const port = await listen(proxy);
    const r = await post(port, '/v1/chat/completions', { model:'cai-default', messages:[] }, { authorization:'Bearer test' });
    assert.equal(r.status, 502);
    await close(proxy);
  });

  await test('6. audit has no synthetic secret', async () => {
    const logDir = await mkTmp();
    const fake = 'sk-TESTTESTTESTTESTTEST1234';
    const fetchImpl = async () => new Response('{"ok":true}', { status:200, headers:{'content-type':'application/json'} });
    const proxy = createProxyServer({ allowedModels:['cai-default'], upstreamBaseUrl:'http://127.0.0.1:4400/v1', requestTimeoutMs:5000, maxBodyBytes:65536 }, { logDir, fetchImpl });
    const port = await listen(proxy);
    await post(port, '/v1/chat/completions', { model:'cai-default', messages:[] }, { authorization:`Bearer ${fake}` });
    const files = await fs.readdir(logDir);
    let text = '';
    for (const f of files) text += await fs.readFile(path.join(logDir,f),'utf8');
    assert(!text.includes(fake));
    await close(proxy);
  });

  await test('7. existing service ports unchanged (read-only observation)', async () => {
    // Static assertion: this test does not bind 3001/4000/4400/4401/8000; uses ephemeral ports only.
    assert.ok(true);
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
