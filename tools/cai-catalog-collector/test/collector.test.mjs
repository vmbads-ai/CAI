import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { evaluate, signCatalog, verifyCatalog, secretScan } from '../src/collector.mjs';
import { pickRoute, refreshCatalog } from '../src/client.mjs';

const now = new Date('2026-12-26T15:00:00Z');
const payloads = [
  { id: 'a', payload: { providers: [{ name: 'NewFree' }, { name: 'Ollama Cloud' }, { name: 'Solo' }] } },
  { id: 'b', payload: [{ name: 'NewFree' }, { name: 'Ollama Cloud' }] },
];

test('consensus candidate, deny stays deny, single-source dropped, vetted enabled', () => {
  const c = evaluate(payloads, now);
  const byId = Object.fromEntries(c.entries.map((e) => [e.id, e]));
  assert.equal(byId['newfree'].status, 'candidate');
  assert.equal(byId['ollama-cloud'].status, 'deny');
  assert.equal(byId['solo'], undefined);
  assert.equal(byId['open-meteo'].status, 'enabled');
  assert.equal(pickRoute(c, 'weather').id, 'open-meteo');
  assert.equal(pickRoute(c, 'llm'), null); // WS1028: AI anonymous ha candidate, khong tu route
});

test('sign + verify, tamper and downgrade and expiry rejected', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const signed = signCatalog(evaluate(payloads, now), priv);
  assert.equal(verifyCatalog(signed, pub, { now }).ok, true);
  const tampered = { ...signed, entries: signed.entries.map((e) => e.id === 'newfree' ? { ...e, status: 'enabled', signup: 'none', card: false, cost_class: 'FREE' } : e) };
  assert.equal(verifyCatalog(tampered, pub, { now }).ok, false);
  assert.equal(verifyCatalog(signed, pub, { now, minVersion: signed.version }).reason, 'downgrade');
  assert.equal(verifyCatalog(signed, pub, { now: new Date(now.getTime() + 8 * 864e5) }).reason, 'expired');
});

test('secret scan fail-closed', () => {
  assert.equal(secretScan('key ' + 'sk-' + 'a'.repeat(20)), true);
  assert.equal(secretScan('open-meteo weather free'), false);
  const bad = evaluate([{ id: 'a', payload: [{ name: 'x@y.com' }] }, { id: 'b', payload: [{ name: 'x@y.com' }] }], now);
  assert.throws(() => signCatalog(bad, null), /secret-scan/);
});

test('refresh keeps last good on bad catalog', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const good = signCatalog(evaluate(payloads, now), privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const fetchImpl = async () => ({ ok: true, json: async () => ({ ...good, version: good.version - 1 }) });
  const r = await refreshCatalog({ publicKeyPem: pub, lastGood: good, fetchImpl, now });
  assert.equal(r.updated, false);
  assert.equal(r.catalog, good);
});
