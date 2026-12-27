// WS963: API tra phi cua nguoi dung, tat mac dinh, tran chi phi,
// tuyen mien phi truoc, Ethan/du an van DENY paid. Mock fetch,
// khong goi tra phi that, key gia.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { userPaidStatus, saveUserPaidConfig, setUserPaidKey,
  deleteUserPaidKey, userPaidRouteOrder, routeUserPaidChat,
  validateUserPaidBaseUrl } from '../product-user-paid-api.mjs';

const NOW = Date.parse('2026-12-27T01:00:00Z');
function dirs(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws963-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { dataDir: path.join(base, 'data'), keyDir: path.join(base, 'keys') };
}
const CFG = { baseUrl: 'https://api.example.com/v1', model: 'model-x',
  monthlyCapUsd: 5, priceInPer1M: 1, priceOutPer1M: 2 };
function mockFetch(calls, usage = { prompt_tokens: 100, completion_tokens: 50 }) {
  return async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({
      choices: [{ message: { content: 'xin chào' } }], usage }) };
  };
}
const MSG = [{ role: 'user', content: 'chào bạn' }];

test('ws963 mac dinh tat, khong key, chi tuyen mien phi, khong goi mang', async (t) => {
  const d = dirs(t);
  const st = userPaidStatus({ ...d, now: NOW });
  assert.equal(st.enabled, false); assert.equal(st.hasKey, false);
  assert.deepEqual(userPaidRouteOrder({ ...d, now: NOW }), ['free']);
  const calls = [];
  const r = await routeUserPaidChat({ ...d, messages: MSG, owner: 'user',
    fetchFn: mockFetch(calls), dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }], now: NOW });
  assert.equal(r.ok, false); assert.equal(r.reason, 'USER_PAID_DISABLED');
  assert.equal(r.network_calls, 0); assert.equal(calls.length, 0);
});

test('ws963 co key nhung chua bat thi khong goi; bat can xac nhan + tran', async (t) => {
  const d = dirs(t);
  assert.equal(setUserPaidKey({ keyDir: d.keyDir, key: 'fake-key-123' }).ok, true);
  const mode = fs.statSync(path.join(d.keyDir, 'user-paid.env')).mode & 0o777;
  assert.equal(mode, 0o600);
  let r = saveUserPaidConfig({ ...d, ...CFG, enabled: true, now: NOW });
  assert.equal(r.ok, false); assert.equal(r.reason, 'USER_PAID_ACK_REQUIRED');
  r = saveUserPaidConfig({ ...d, ...CFG, monthlyCapUsd: 0,
    enabled: true, acknowledged: true, now: NOW });
  assert.equal(r.ok, false); assert.equal(r.reason, 'USER_PAID_CAP_OR_PRICE_INVALID');
  r = saveUserPaidConfig({ ...d, ...CFG, enabled: false, now: NOW });
  assert.equal(r.ok, true); assert.equal(r.enabled, false); assert.equal(r.hasKey, true);
  const calls = [];
  const denied = await routeUserPaidChat({ ...d, messages: MSG, owner: 'user',
    fetchFn: mockFetch(calls), dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }], now: NOW });
  assert.equal(denied.reason, 'USER_PAID_DISABLED'); assert.equal(calls.length, 0);
});

test('ws963 bat + duoi tran route duoc, mien phi truoc, log khong key/noi dung', async (t) => {
  const d = dirs(t);
  setUserPaidKey({ keyDir: d.keyDir, key: 'fake-key-123' });
  const saved = saveUserPaidConfig({ ...d, ...CFG, enabled: true,
    acknowledged: true, now: NOW });
  assert.equal(saved.ok, true); assert.equal(saved.enabled, true);
  assert.deepEqual(userPaidRouteOrder({ ...d, now: NOW }), ['free', 'user-paid']);
  const calls = [];
  const r = await routeUserPaidChat({ ...d, messages: MSG, owner: 'user',
    fetchFn: mockFetch(calls), dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }], now: NOW });
  assert.equal(r.ok, true); assert.equal(r.text, 'xin chào');
  assert.equal(r.cost_class, 'USER_PAID');
  assert.equal(r.cost_est_usd, 0.0002);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions');
  const log = fs.readFileSync(path.join(d.dataDir, 'user-paid-usage.jsonl'), 'utf8');
  assert.ok(!log.includes('fake-key-123')); assert.ok(!log.includes('chào bạn'));
  assert.match(log, /cost_est_usd/);
  const st = userPaidStatus({ ...d, now: NOW });
  assert.equal(st.spentUsd, 0.0002);
});

test('ws963 uu tien tra phi chi khi nguoi dung tu chon', (t) => {
  const d = dirs(t);
  setUserPaidKey({ keyDir: d.keyDir, key: 'fake-key-123' });
  saveUserPaidConfig({ ...d, ...CFG, enabled: true, acknowledged: true,
    priority: 'paid-first', now: NOW });
  assert.deepEqual(userPaidRouteOrder({ ...d, now: NOW }), ['user-paid', 'free']);
});

test('ws963 cham tran dung truoc mang; xoa key het route va tu tat', async (t) => {
  const d = dirs(t);
  setUserPaidKey({ keyDir: d.keyDir, key: 'fake-key-123' });
  saveUserPaidConfig({ ...d, ...CFG, monthlyCapUsd: 0.0001, enabled: true,
    acknowledged: true, now: NOW });
  const calls = [];
  const r = await routeUserPaidChat({ ...d, messages: MSG, owner: 'user',
    fetchFn: mockFetch(calls), dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }], now: NOW, maxTokens: 512 });
  assert.equal(r.ok, false); assert.equal(r.reason, 'USER_PAID_CAP_REACHED');
  assert.equal(calls.length, 0);
  const del = deleteUserPaidKey({ ...d, now: NOW });
  assert.equal(del.ok, true);
  const st = userPaidStatus({ ...d, now: NOW });
  assert.equal(st.hasKey, false); assert.equal(st.enabled, false);
  assert.deepEqual(userPaidRouteOrder({ ...d, now: NOW }), ['free']);
});

test('ws963 Ethan/du an van DENY paid ke ca khi nguoi dung da bat', async (t) => {
  const d = dirs(t);
  setUserPaidKey({ keyDir: d.keyDir, key: 'fake-key-123' });
  saveUserPaidConfig({ ...d, ...CFG, enabled: true, acknowledged: true, now: NOW });
  for (const owner of [undefined, 'project', 'ethan']) {
    const calls = [];
    const r = await routeUserPaidChat({ ...d, messages: MSG, owner,
      fetchFn: mockFetch(calls), dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }], now: NOW });
    assert.equal(r.ok, false); assert.equal(r.reason, 'PROJECT_PAID_DENIED');
    assert.equal(calls.length, 0);
  }
});

test('ws963 dia chi noi bo/http bi chan, secret trong noi dung bi chan', async (t) => {
  assert.equal(validateUserPaidBaseUrl('http://api.example.com/v1'), null);
  assert.equal(validateUserPaidBaseUrl('https://127.0.0.1/v1'), null);
  assert.equal(validateUserPaidBaseUrl('https://192.168.1.5/v1'), null);
  assert.equal(validateUserPaidBaseUrl('https://api.example.com/v1/'),
    'https://api.example.com/v1');
  const d = dirs(t);
  setUserPaidKey({ keyDir: d.keyDir, key: 'fake-key-123' });
  saveUserPaidConfig({ ...d, ...CFG, enabled: true, acknowledged: true, now: NOW });
  const calls = [];
  const r = await routeUserPaidChat({ ...d, owner: 'user', now: NOW,
    messages: [{ role: 'user', content: 'api_key=abcdefgh12345678' }],
    fetchFn: mockFetch(calls) });
  assert.equal(r.reason, 'USER_PAID_SECRET_DENIED'); assert.equal(calls.length, 0);
});
