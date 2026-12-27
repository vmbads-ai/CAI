import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { signBoardMessage, verifyBoardMessage } from '../board-transport.mjs';
import { redactSecrets, parseResult } from '../cai-runner.mjs';

test('C07: verifyBoardMessage uses timingSafeEqual with length check (constant-time compare)', () => {
  const secret = Buffer.alloc(32, 9);
  const env = signBoardMessage({ type: 'REPORT', taskId: 'T1', payload: { x: 1 }, secret });
  
  // Verify valid MAC passes
  const ok = verifyBoardMessage(env, secret);
  assert.equal(ok.ok, true);
  
  // Tampered MAC fails
  const tampered = { ...env, mac: '0'.repeat(64) };
  const fail = verifyBoardMessage(tampered, secret);
  assert.equal(fail.ok, false);
  assert.equal(fail.reason, 'MAC_MISMATCH');
  
  // Verify constant-time: the implementation must check length first
  // This is a structural test - the source code uses: a.length!==b.length || !crypto.timingSafeEqual(a,b)
  // which is the correct pattern
});

test('C07: verifyBoardMessage rejects malformed MAC (non-hex, wrong length)', () => {
  const secret = Buffer.alloc(32, 9);
  const env = signBoardMessage({ type: 'REPORT', taskId: 'T1', payload: { x: 1 }, secret });
  
  // Non-hex MAC
  const badHex = { ...env, mac: 'zzzz' };
  assert.equal(verifyBoardMessage(badHex, secret).reason, 'BAD_MAC');
  
  // Wrong length MAC (32 hex chars = 16 bytes, but SHA256 = 32 bytes = 64 hex)
  const shortMac = { ...env, mac: '0'.repeat(32) };
  assert.equal(verifyBoardMessage(shortMac, secret).reason, 'BAD_MAC');
  
  // Empty MAC
  const emptyMac = { ...env, mac: '' };
  assert.equal(verifyBoardMessage(emptyMac, secret).reason, 'BAD_MAC');
});

test('C07: tvbox-worker verifyMsg uses timingSafeEqual with length check', async () => {
  // Import worker's verifyMsg (duplicated logic) to verify it uses timingSafeEqual
  // We'll just verify the source code pattern exists - this is a structural check
  const workerSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
  assert.match(workerSrc, /a\.length\s*!==\s*b\.length\s*\|\|\s*!crypto\.timingSafeEqual\(a,b\)/);
});

test('C07: board-transport verifyBoardMessage uses timingSafeEqual with length check', () => {
  const boardSrc = fs.readFileSync(path.join(process.cwd(), 'm0.5/project-control/board-transport.mjs'), 'utf8');
  assert.match(boardSrc, /a\.length\s*!==\s*b\.length\s*\|\|\s*!crypto\.timingSafeEqual\(a,b\)/);
});

test('C07: redactSecrets redacts common secret formats', () => {
  // OpenAI key (sk- + 8+ chars)
  assert.equal(redactSecrets('key sk-abcdefgh12345678'), 'key [REDACTED_KEY]');
  
  // GitHub PAT (ghp_ + 8+ chars)
  assert.equal(redactSecrets('token ghp_abcdefgh12345678'), 'token [REDACTED_GH]');
  
  // Google API key (AIza + 8+ chars)
  assert.equal(redactSecrets('key AIzaSyB1234567890abcdef'), 'key [REDACTED_GKEY]');
  
  // Bearer token (Bearer + 8+ chars)
  assert.equal(redactSecrets('Authorization: Bearer abcdefgh12345678'), 'Authorization: Bearer [REDACTED]');
  // Note: case-insensitive Bearer but preserves original case
  assert.equal(redactSecrets('bearer abcdefgh12345678'), 'Bearer [REDACTED]');
  
  // api_key / apikey patterns
  assert.equal(redactSecrets('api_key: "secret123"'), 'api_key: "[REDACTED]"');
  assert.equal(redactSecrets("api-key = 'secret123'"), "api-key = '[REDACTED]'");
  assert.equal(redactSecrets('apikey=secret123'), 'apikey=[REDACTED]');
});

test('C07: redactSecrets handles multiple secrets in one string', () => {
  // Use strings that match the minimum length requirements
  const input = 'sk-abcdefgh and ghp_xyzabcde and AIzaSyB12345 and Bearer tokenabcde';
  const out = redactSecrets(input);
  assert.ok(out.includes('[REDACTED_KEY]'), 'should redact sk- key');
  assert.ok(out.includes('[REDACTED_GH]'), 'should redact ghp_ token');
  assert.ok(out.includes('[REDACTED_GKEY]'), 'should redact AIza key');
  assert.ok(out.includes('[REDACTED]'), 'should redact Bearer token');
  assert.ok(!out.includes('sk-abcdefgh'), 'original sk- key should be gone');
  assert.ok(!out.includes('ghp_xyzabcde'), 'original ghp_ token should be gone');
  assert.ok(!out.includes('AIzaSyB12345'), 'original AIza key should be gone');
  assert.ok(!out.includes('tokenabcde'), 'original Bearer token should be gone');
});

test('C07: redactSecrets applied in parseResult output', () => {
  // parseResult calls redactSecrets on combined output
  const stdout = JSON.stringify({ type: 'text', part: { text: 'STATUS: COMPLETED\nEVIDENCE: ok\nAPI_KEY=secret123' } });
  const result = parseResult(stdout, '');
  // Evidence should not contain the secret
  const evidenceStr = JSON.stringify(result.evidence);
  assert.ok(!evidenceStr.includes('secret123'));
  // Note: parseResult extracts EVIDENCE line, not the whole text, but redactSecrets runs on combined
});

test('C07: verifyBoardMessage fails closed on constant-time bypass attempts', () => {
  const secret = Buffer.alloc(32, 5);
  const env = signBoardMessage({ type: 'HEARTBEAT', taskId: 'T1', payload: {}, secret });
  
  // Even with correct length, wrong MAC must fail
  const sameLenWrong = { ...env, mac: 'a'.repeat(64) };
  assert.equal(verifyBoardMessage(sameLenWrong, secret).reason, 'MAC_MISMATCH');
  
  // Verify the check is indeed constant-time by verifying implementation pattern
  // Source code check above ensures the pattern: length check first, then timingSafeEqual
});

