// WS861: o nhap key hien len tren may Ethan, khong copy script chay tay.
// Khoa: yeu cau khong chua key + het han 15 phut; luu key dung id vao env
// 600, ket qua khong chua key; sai id/key rong khong ghi; huy sach; agent
// python voi yad gia ghi env 600 + ACL; monitor /api/key-entry GET/POST
// loopback; trang Bat dau co o nhap an chi hien khi co yeu cau.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  KEY_PROVIDERS, KEY_MULTI_REQUEST_FILE, deriveKeyProvider, requestKeyEntry,
  requestKeyEntries, readKeyRequest, readKeyResult, submitKey, submitKeys,
  cancelKeyEntry, keyAgentAutostartEntry,
} from '../product-key-entry.mjs';
import { createMonitorServer, renderStartHtml, API_ROUTES } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-key-'));
const mode = (f) => fs.statSync(f).mode & 0o777;

test('ws861: yeu cau nhap key khong chua key, han 15 phut, provider la bi chan', () => {
  const dir = tmp();
  const req = requestKeyEntry({ dir, provider: 'voyage' });
  assert.equal(req.envVar, 'VOYAGE_API_KEY');
  assert.equal(req.expiresAt - req.createdAt, 15 * 60 * 1000);
  const raw = fs.readFileSync(path.join(dir, 'key-request.json'), 'utf8');
  assert.doesNotMatch(raw, /key"\s*:/i);
  assert.equal(mode(path.join(dir, 'key-request.json')), 0o660, 'WS863: yeu cau 660 de agent user khac doc duoc (600 giet ACL mask)');
  assert.equal(readKeyRequest({ dir }).id, req.id);
  assert.throws(() => requestKeyEntry({ dir, provider: '../etc' }), /KEY_REQUEST_INVALID/);
  assert.throws(() => requestKeyEntry({ dir, provider: 'la', envVar: 'x', envFile: 'x.env' }), /KEY_REQUEST_INVALID/);
  // Het han thi yeu cau bi xoa, khong hien o nhap nua.
  assert.equal(readKeyRequest({ dir, now: req.expiresAt + 1 }), null);
  assert.equal(fs.existsSync(path.join(dir, 'key-request.json')), false);
  assert.ok(Object.keys(KEY_PROVIDERS).length >= 16);
  assert.deepEqual(deriveKeyProvider('provider-moi'), { provider: 'provider-moi', label: 'Provider Moi', envVar: 'PROVIDER_MOI_API_KEY', envFile: 'provider-moi.env' });
  const future = requestKeyEntry({ dir, provider: 'provider-moi' });
  assert.equal(future.envVar, 'PROVIDER_MOI_API_KEY');
  assert.equal(future.envFile, 'provider-moi.env');
  assert.equal(deriveKeyProvider('../etc'), null);
});

test('ws861: luu key dung id vao env 600, ket qua khong chua key, sai id/key rong khong ghi', () => {
  const dir = tmp();
  const req = requestKeyEntry({ dir, provider: 'tavily' });
  assert.equal(submitKey({ dir, id: '0'.repeat(32), key: 'tvly' + '-gia' }).ok, false);
  assert.equal(fs.existsSync(path.join(dir, 'tavily.env')), false);
  assert.equal(submitKey({ dir, id: req.id, key: '   ' }).reason, 'KEY_EMPTY');
  const r = submitKey({ dir, id: req.id, key: 'tvly' + "-gia'123" });
  assert.equal(r.ok, true);
  const env = fs.readFileSync(path.join(dir, 'tavily.env'), 'utf8');
  assert.match(env, /^TAVILY_API_KEY[=]'tvly-gia'\\''123'\n$/);
  assert.equal(mode(path.join(dir, 'tavily.env')), 0o600);
  assert.equal(fs.existsSync(path.join(dir, 'key-request.json')), false);
  const result = readKeyResult({ dir });
  assert.equal(result.status, 'saved');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'key-result.json'), 'utf8'), /tvly/);
  assert.doesNotMatch(JSON.stringify(r), /tvly/);
});

test('ws861: huy yeu cau thi khong ghi env, ket qua cancelled', () => {
  const dir = tmp();
  const req = requestKeyEntry({ dir, provider: 'exa' });
  assert.equal(cancelKeyEntry({ dir, id: req.id }).ok, true);
  assert.equal(fs.existsSync(path.join(dir, 'exa.env')), false);
  assert.equal(readKeyResult({ dir }).status, 'cancelled');
});

test('ws861: muc tu khoi dong agent dung duong dan tuyet doi, thu hoi duoc', () => {
  const entry = keyAgentAutostartEntry({
    agentPath: '/home/ban/linux-setup/tools/cai-key/cai-key-agent.py',
    rootPath: '/home/ban/linux-setup',
  });
  assert.match(entry, /Exec=\/usr\/bin\/python3 \/home\/ban\/linux-setup\/tools\/cai-key\/cai-key-agent\.py/);
  assert.match(entry, /X-CAI-KeyAgent=opt-in;revocable/);
  assert.throws(() => keyAgentAutostartEntry({ agentPath: 'tuong-doi.py' }), /absolute/);
  const install = fs.readFileSync(path.join(ROOT, 'tools/cai-key/install-cai-key-agent.sh'), 'utf8');
  assert.match(install, /\.config\/autostart\/cai-key-agent\.desktop/);
  assert.doesNotMatch(install, /sudo|curl|wget/);
  // WS862: khong chmod file agent (chu muse-cai, mee khong co quyen; chay bang python3 nen thua).
  assert.doesNotMatch(install, /chmod/);
});

test('ws861: agent python voi yad gia ghi env 600, ket qua saved, khong in key', async () => {
  const dir = tmp();
  const bin = tmp();
  fs.writeFileSync(path.join(bin, 'yad'),
    '#!/bin/sh\necho "jina-gia-456"\n', { mode: 0o755 });
  const req = requestKeyEntry({ dir, provider: 'jina' });
  const agent = spawn('python3', [path.join(ROOT, 'tools/cai-key/cai-key-agent.py')], {
    env: { ...process.env, CAI_KEY_DIR: dir, PATH: bin + ':' + process.env.PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  agent.stdout.on('data', (d) => { out += d; });
  agent.stderr.on('data', (d) => { out += d; });
  try {
    const deadline = Date.now() + 15000;
    let result = null;
    while (Date.now() < deadline) {
      result = readKeyResult({ dir });
      if (result && result.id === req.id) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(result?.status, 'saved');
    assert.equal(fs.readFileSync(path.join(dir, 'jina.env'), 'utf8'), "JINA_API_KEY" + "='jina-gia-456'\n");
    // ACL muse-cai:r lam mask hien o bit nhom; ban chat: chu rw, nguoi khac 0.
    assert.equal(mode(path.join(dir, 'jina.env')) & 0o607, 0o600);
    assert.doesNotMatch(out, /jina-gia/);
  } finally {
    agent.kill('SIGTERM');
  }
});

test('ws861: monitor /api/key-entry hien yeu cau dang cho va luu key qua loopback', async () => {
  assert.deepEqual(API_ROUTES['/api/key-entry'], ['GET', 'POST']);
  const root = tmp();
  const dir = path.join(root, '.cai-agy-bridge');
  const req = requestKeyEntry({ dir, provider: 'cohere' });
  const server = createMonitorServer(root, { resilienceDir: tmp() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(base + '/api/resilience', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'grant' }) });
    const pending = await (await fetch(base + '/api/key-entry')).json();
    assert.equal(pending.pending.provider, 'cohere');
    assert.equal(pending.pending.id, req.id);
    const bad = await (await fetch(base + '/api/key-entry', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ id: 'f'.repeat(32), key: 'co' + '-gia' }),
    })).json();
    assert.equal(bad.ok, false);
    const saved = await (await fetch(base + '/api/key-entry', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ id: req.id, key: 'co' + '-gia-789' }),
    })).json();
    assert.equal(saved.ok, true);
    assert.doesNotMatch(JSON.stringify(saved), /co-gia/);
    assert.equal(fs.readFileSync(path.join(dir, 'cohere.env'), 'utf8'), "COHERE_API_KEY" + "='co-gia-789'\n");
    const after = await (await fetch(base + '/api/key-entry')).json();
    assert.equal(after.pending, null);
  } finally {
    server.close();
  }
});

test('ws861: trang Bat dau co o nhap key an, chi hien khi co yeu cau, autocomplete off', () => {
  const html = renderStartHtml('linux');
  assert.match(html, /id="keyEntry"[^>]*hidden/);
  assert.match(html, /id="keyInputs"/);
  assert.match(html, /input\.type="password"/);
  assert.match(html, /input\.autocomplete="off"/);
  assert.match(html, /Lưu các mã/);
  assert.match(html, /\/api\/key-entry/);
  assert.match(html, /Key chỉ lưu trên máy này/);
});


test('ws865: mot form nhap nhieu key, o trong bo qua, moi env 600, ket qua khong chua key', () => {
  const dir = tmp();
  const req = requestKeyEntries({
    dir,
    providers: ['langsearch', 'duang', 'serper', 'firecrawl'],
  });
  assert.equal(req.providers.length, 4);
  assert.equal(fs.existsSync(path.join(dir, KEY_MULTI_REQUEST_FILE)), true);
  assert.equal(mode(path.join(dir, KEY_MULTI_REQUEST_FILE)), 0o660);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, KEY_MULTI_REQUEST_FILE), 'utf8'), /gia-/);
  assert.deepEqual(readKeyRequest({ dir }).providers.map((x) => x.provider),
    ['langsearch', 'duang', 'serper', 'firecrawl']);
  const r = submitKeys({
    dir,
    id: req.id,
    keys: {
      langsearch: 'lang' + '-gia-1',
      duang: '   ',
      serper: 'serper' + '-gia-2',
      firecrawl: 'fire' + '-gia-3',
    },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.providers, [
    { provider: 'langsearch', status: 'saved', backend: 'file-0600' },
    { provider: 'duang', status: 'skipped' },
    { provider: 'serper', status: 'saved', backend: 'file-0600' },
    { provider: 'firecrawl', status: 'saved', backend: 'file-0600' },
  ]);
  for (const file of ['langsearch.env', 'serper.env', 'firecrawl.env']) {
    assert.equal(mode(path.join(dir, file)), 0o600);
  }
  assert.equal(fs.existsSync(path.join(dir, 'duang.env')), false);
  assert.equal(fs.existsSync(path.join(dir, KEY_MULTI_REQUEST_FILE)), false);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'key-result.json'), 'utf8'), /gia-/);
  assert.doesNotMatch(JSON.stringify(r), /gia-/);
  assert.deepEqual(readKeyResult({ dir }).providers, r.providers);
});

test('ws865: trung provider/qua nhieu/key hong bi chan truoc khi ghi bat ky env nao', () => {
  const dir = tmp();
  assert.throws(() => requestKeyEntries({ dir, providers: ['exa', 'exa'] }), /KEY_REQUEST_INVALID/);
  assert.throws(() => requestKeyEntries({
    dir,
    providers: Array.from({ length: 21 }, (_, i) => 'provider-' + i),
  }), /KEY_REQUEST_INVALID/);
  const req = requestKeyEntries({ dir, providers: ['tavily', 'exa'] });
  const bad = submitKeys({
    dir,
    id: req.id,
    keys: { tavily: 'tvly' + '-gia', exa: 'exa' + '-gia\nxau' },
  });
  assert.equal(bad.reason, 'KEY_INVALID');
  assert.equal(fs.existsSync(path.join(dir, 'tavily.env')), false);
  assert.equal(fs.existsSync(path.join(dir, 'exa.env')), false);
  assert.equal(readKeyRequest({ dir }).id, req.id);
});

test('ws865: agent python mot form yad nhieu o ghi tung env 600, khong in key', async () => {
  const dir = tmp();
  const bin = tmp();
  fs.writeFileSync(path.join(bin, 'yad'),
    '#!/bin/sh\nprintf "%s\\037%s\\037%s\\n" "lang-gia-a" "" "serper-gia-b"\n',
    { mode: 0o755 });
  const req = requestKeyEntries({ dir, providers: ['langsearch', 'duang', 'serper'] });
  const agent = spawn('python3', [path.join(ROOT, 'tools/cai-key/cai-key-agent.py')], {
    env: { ...process.env, CAI_KEY_DIR: dir, PATH: bin + ':' + process.env.PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  agent.stdout.on('data', (d) => { out += d; });
  agent.stderr.on('data', (d) => { out += d; });
  try {
    const deadline = Date.now() + 15000;
    let result = null;
    while (Date.now() < deadline) {
      result = readKeyResult({ dir });
      if (result && result.id === req.id) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(result?.status, 'saved');
    assert.deepEqual(result.providers, [
      { provider: 'langsearch', status: 'saved', backend: 'file-0600' },
      { provider: 'duang', status: 'skipped' },
      { provider: 'serper', status: 'saved', backend: 'file-0600' },
    ]);
    assert.equal(mode(path.join(dir, 'langsearch.env')) & 0o607, 0o600);
    assert.equal(mode(path.join(dir, 'serper.env')) & 0o607, 0o600);
    assert.equal(fs.existsSync(path.join(dir, 'duang.env')), false);
    assert.doesNotMatch(out, /gia-/);
  } finally {
    agent.kill('SIGTERM');
  }
});

test('ws865: monitor form du phong nhan nhieu key mot lan qua loopback', async () => {
  const root = tmp();
  const dir = path.join(root, '.cai-agy-bridge');
  const req = requestKeyEntries({ dir, providers: ['langsearch', 'serper', 'firecrawl'] });
  const server = createMonitorServer(root, { resilienceDir: tmp() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(base + '/api/resilience', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'grant' }) });
    const pending = await (await fetch(base + '/api/key-entry')).json();
    assert.deepEqual(pending.pending.providers.map((x) => x.provider),
      ['langsearch', 'serper', 'firecrawl']);
    const saved = await (await fetch(base + '/api/key-entry', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({
        id: req.id,
        keys: { langsearch: 'lang' + '-gia-m', serper: '', firecrawl: 'fire' + '-gia-m' },
      }),
    })).json();
    assert.equal(saved.ok, true);
    assert.doesNotMatch(JSON.stringify(saved), /gia-m/);
    assert.equal(mode(path.join(dir, 'langsearch.env')), 0o600);
    assert.equal(mode(path.join(dir, 'firecrawl.env')), 0o600);
    assert.equal(fs.existsSync(path.join(dir, 'serper.env')), false);
  } finally {
    server.close();
  }
});
