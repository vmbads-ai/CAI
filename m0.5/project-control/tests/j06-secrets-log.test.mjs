import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { redactSecrets, parseResult } from '../cai-runner.mjs';

function nowIso(){ return new Date().toISOString(); }

test('J06: redactSecrets redacts common secret formats in long output', () => {
  // OpenAI key (sk- + 8+ chars)
  assert.equal(redactSecrets('key sk-abcdefgh12'), 'key [REDACTED_KEY]');
  // GitHub PAT (ghp_ + 8+ chars)
  assert.equal(redactSecrets('token ghp_abcdefgh12'), 'token [REDACTED_GH]');
  // Google API key (AIza + 8+ chars)
  assert.equal(redactSecrets('key AIzaSyB12345678'), 'key [REDACTED_GKEY]');
  // Bearer token (case-insensitive)
  assert.equal(redactSecrets('Authorization: Bearer abcdefgh12'), 'Authorization: Bearer [REDACTED]');
  assert.equal(redactSecrets('bearer abcdefgh12'), 'Bearer [REDACTED]');
  // api_key / apikey patterns
  assert.equal(redactSecrets('api_key: "secret1234"'), 'api_key: "[REDACTED]"');
  assert.equal(redactSecrets("api-key = 'secret1234'"), "api-key = '[REDACTED]'");
  assert.equal(redactSecrets('apikey=secret1234'), 'apikey=[REDACTED]');
});

test('J06: redactSecrets handles multiple secrets in long output', () => {
  // Use secrets that meet minimum length requirements (≥8 chars after prefix)
  const input = 'sk-abcdefgh12 and ghp_abcdefgh12 and AIzaSyB1234567 and Bearer tokenabcde and api_key=keyabcde and apikey=yetanother';
  const out = redactSecrets(input);
  assert.ok(out.includes('[REDACTED_KEY]'), 'should redact sk- key');
  assert.ok(out.includes('[REDACTED_GH]'), 'should redact ghp_ token');
  assert.ok(out.includes('[REDACTED_GKEY]'), 'should redact AIza key');
  assert.ok(out.includes('[REDACTED]'), 'should redact Bearer token');
  assert.ok(out.includes('[REDACTED]'), 'should redact api_key value');
  assert.ok(out.includes('[REDACTED]'), 'should redact apikey value');
  assert.ok(!out.includes('sk-abcdefgh12'), 'original sk- key should be gone');
  assert.ok(!out.includes('ghp_abcdefgh12'), 'original ghp_ token should be gone');
  assert.ok(!out.includes('AIzaSyB1234567'), 'original AIza key should be gone');
  assert.ok(!out.includes('tokenabcde'), 'original Bearer token should be gone');
  assert.ok(!out.includes('keyabcde'), 'original api_key value should be gone');
  assert.ok(!out.includes('yetanother'), 'original apikey value should be gone');
});

test('J06: parseResult redacts secrets and caps output', () => {
  // Status line with secret in stdout
  const stdout = 'STATUS: COMPLETED\nEVIDENCE: ok\nAPI_KEY=sk-abcdefgh12\nSome other output line';
  const result = parseResult(stdout, '');
  // Evidence should not contain the secret
  const evidenceStr = JSON.stringify(result.evidence);
  assert.ok(!evidenceStr.includes('sk-abcdefgh12'), 'evidence should not contain secret');
  // Status should be extractable
  assert.equal(result.status, 'COMPLETED', 'status should be COMPLETED');
  // Raw output should have secret redacted
  assert.ok(result.raw.includes('[REDACTED]'), 'raw output should have redaction marker');
  // Raw should be capped (last 4000 chars)
  assert.ok(result.raw.length <= 4000, 'raw output should be capped at 4000 chars');
});

test('J06: parseResult handles Bearer token redaction', () => {
  const stdout = 'Authorization: Bearer abcdefgh12xy.3456.tampered\nSTATUS: COMPLETED';
  const result = parseResult(stdout, '');
  const evidenceStr = JSON.stringify(result.evidence);
  assert.ok(!evidenceStr.includes('abcdefgh12xy'), 'evidence should not contain Bearer token');
  assert.equal(result.status, 'COMPLETED', 'status should still be COMPLETED');
});

test('J06: parseResult handles api_key/apikey patterns', () => {
  const stdout = 'STATUS: COMPLETED\napi_key=secret1234\napikey=another1234\nEVIDENCE: done';
  const result = parseResult(stdout, '');
  const evidenceStr = JSON.stringify(result.evidence);
  assert.ok(!evidenceStr.includes('secret1234'), 'evidence should not contain api_key secret');
  assert.ok(!evidenceStr.includes('another1234'), 'evidence should not contain apikey secret');
  assert.equal(result.status, 'COMPLETED', 'status should be COMPLETED');
});

test('J06: parseResult with empty/whitespace stdout', () => {
  const result = parseResult('', '');
  assert.equal(result.status, null, 'no status should give null');
  assert.equal(result.evidence.length, 0, 'no evidence should give empty array');
});

test('J06: parseResult with no STATUS line', () => {
  const stdout = 'Just some random output without status\nEVIDENCE: ok';
  const result = parseResult(stdout, '');
  // No STATUS line, so status should be null
  assert.equal(result.status, null, 'no STATUS line should give null status');
  // But evidence might be extractable
  assert.ok(Array.isArray(result.evidence), 'evidence should be an array');
});
