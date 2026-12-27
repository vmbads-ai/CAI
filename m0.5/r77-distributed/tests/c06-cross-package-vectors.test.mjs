import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { canonical, signEnvelope, verifyEnvelope } from '../src/sign.js';

test('C06: canonical bytes deterministic for object key order', () => {
  const a = canonical({b:1,a:2});
  const b = canonical({a:2,b:1});
  assert.equal(a,b);
  assert.equal(a,'{"a":2,"b":1}');
});

test('C06: HMAC sign/verify roundtrip', () => {
  const secret = Buffer.from('0123456789abcdef0123456789abcdef');
  const env = signEnvelope({taskId:'T1',task:{x:1},taskScriptB64:'YWJj',secret});
  const v = verifyEnvelope(env, secret);
  assert.equal(v.ok,true);
});

test('C06: tamper detected', () => {
  const secret = Buffer.from('0123456789abcdef0123456789abcdef');
  const env = signEnvelope({taskId:'T1',task:{x:1},taskScriptB64:'YWJj',secret});
  const bad = {...env, task:{x:2}};
  const v = verifyEnvelope(bad, secret);
  assert.equal(v.ok,false);
});

test('C06: malformed envelope rejected', () => {
  const secret = Buffer.from('0123456789abcdef0123456789abcdef');
  assert.equal(verifyEnvelope(null,secret).ok,false);
  assert.equal(verifyEnvelope({},secret).ok,false);
  assert.equal(verifyEnvelope({version:'r76-hmac-v1',alg:'HMAC-SHA256',taskId:'T1',task:{},taskScriptB64:'',mac:'bad'},secret).ok,false);
});
