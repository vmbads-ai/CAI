import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as grantContractApi from '../src/owner-grant-contract.mjs';
import {
  parseStrictJson,
  canonicalJson,
  canonicalBytes,
  sha256Hex,
  parseAndVerifyGrantEnvelope,
  StrictJsonError,
} from '../src/owner-grant-contract.mjs';

function b(hex) { return Buffer.from(hex, 'hex'); }
function sha(hexOrBuf) { return crypto.createHash('sha256').update(Buffer.isBuffer(hexOrBuf) ? hexOrBuf : Buffer.from(hexOrBuf, 'hex')).digest('hex'); }

const ACCEPT_VECTORS = [
  { id:'GV-N1', in:'7b226e223a307d', canon:'7b226e223a307d', sha:'f3013f933b9fb80ab6d995e7ad9da36f683837ba1d81e950c943d40111eac2f0' },
  { id:'GV-N2', in:'7b226e223a2d307d', canon:'7b226e223a307d', sha:'f3013f933b9fb80ab6d995e7ad9da36f683837ba1d81e950c943d40111eac2f0' },
  { id:'GV-N3', in:'7b226e223a393232333337323033363835343737353830377d', canon:'7b226e223a393232333337323033363835343737353830377d', sha:'faf5d00c8f17856eac0c8cae6eae118ca936a9ae1af9de80da15dcc33e844a9d' },
  { id:'GV-N4', in:'7b226e223a2d393232333337323033363835343737353830387d', canon:'7b226e223a2d393232333337323033363835343737353830387d', sha:'bef2d002efa1e5cb6c97e2738e7f311f87d3bbb75dd3a860d55052aa0128e978' },
  { id:'GV-U1', in:'7b2262223a312c2261223a327d', canon:'7b2261223a322c2262223a317d', sha:'d3626ac30a87e6f7a6428233b3c68299976865fa5508e4267c5415c76af7a772' },
  { id:'GV-U2', in:'7b22f0908080223a312c2261223a327d', canon:'7b2261223a322c22f0908080223a317d', sha:'d14db97ecb85e53d1c6ac2cff7362f359bd67c8614196621ce92a641f4461e13' },
  { id:'GV-U3b', in:'7b2273223a22e280a8227d', canon:'7b2273223a22e280a8227d', sha:'d2dcdddd0f4b645daac78de5e4c6e8eb33b01c4aab0266e49f8c8ccc7f945d99' },
  { id:'GV-U4b', in:'7b2273223a22e280a9227d', canon:'7b2273223a22e280a9227d', sha:'2682e063829f3b5c727751e81384399c9378d70f39093b62387d0985ba394e1c' },
  { id:'GV-U5', in:'7b2273223a225c7530303031227d', canon:'7b2273223a225c7530303031227d', sha:'8d4f0e5fe4a5bba1edb70f8fefc66bfede576b92884d96ea3f2e58f099712594' },
  { id:'GV-U6', in:'7b22c3a9223a312c2265223a327d', canon:'7b2265223a322c22c3a9223a317d', sha:'ae0cc153856ae8fdab2420c8f8e36a9f9cd47c4b1a73531be4bd7dc8092fa69e' },
];

const REJECT_VECTORS = [
  { id:'GV-N5', in:'7b226e223a393232333337323033363835343737353830387d', reason:'INT64_RANGE' },
  { id:'GV-N6', in:'7b226e223a2b317d', reason:null },
  { id:'GV-N7', in:'7b226e223a30317d', reason:null },
  { id:'GV-N8', in:'7b226e223a312e307d', reason:'NUMBER_GRAMMAR' },
  { id:'GV-N9', in:'7b226e223a3165327d', reason:'NUMBER_GRAMMAR' },
  { id:'GV-D1', in:'7b2261223a312c2261223a327d', reason:'DUPLICATE_KEY' },
  { id:'GV-D2', in:'7b2261223a7b2278223a312c2278223a327d7d', reason:'DUPLICATE_KEY' },
  { id:'GV-B1', in:'efbbbf7b2261223a317d', reason:'BOM_REJECTED' },
  { id:'GV-B2', in:'7b2261223a22ff227d', reason:'INVALID_UTF8' },
];

for (const v of ACCEPT_VECTORS) {
  test(`golden accept ${v.id}`, () => {
    const obj = parseStrictJson(b(v.in));
    const canon = canonicalBytes(obj);
    assert.equal(canon.toString('hex'), v.canon);
    assert.equal(sha256Hex(canon), v.sha);
  });
}

for (const v of REJECT_VECTORS) {
  test(`golden reject ${v.id}`, () => {
    assert.throws(() => parseStrictJson(b(v.in)), (e) => {
      assert.equal(e.name, 'StrictJsonError');
      if (v.reason) assert.equal(e.code, v.reason);
      return true;
    });
  });
}

// Edge cases
test('reject leading plus +1', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":+1}')), /StrictJsonError|NUMBER_GRAMMAR|invalid/);
});
test('reject leading zero 01', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":01}')), (e) => e instanceof StrictJsonError);
});
test('reject float 1.', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":1.}')), (e) => e.code === 'NUMBER_GRAMMAR');
});
test('reject .1', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":.1}')), (e) => e instanceof StrictJsonError);
});
test('reject -1e2', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":-1e2}')), (e) => e.code === 'NUMBER_GRAMMAR');
});
test('reject 1E+1', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":1E+1}')), (e) => e.code === 'NUMBER_GRAMMAR');
});
test('reject -01', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":-01}')), (e) => e.code === 'NUMBER_GRAMMAR');
});
test('reject 00', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"n":00}')), (e) => e.code === 'NUMBER_GRAMMAR');
});
test('reject lone surrogate escape', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"s":"\\uD800"}')), (e) => e.code === 'LONE_SURROGATE');
});
test('reject invalid surrogate pair', () => {
  assert.throws(() => parseStrictJson(Buffer.from('{"s":"\\uD800\\u0041"}')), (e) => e.code === 'LONE_SURROGATE');
});
test('reject truncated multibyte UTF-8', () => {
  assert.throws(() => parseStrictJson(Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc3])), (e) => e.code === 'INVALID_UTF8');
});
test('depth 100 accepted', () => {
  const nested = '{"a":'.repeat(100) + '1' + '}'.repeat(100);
  const obj = parseStrictJson(Buffer.from(nested));
  assert.equal(typeof obj, 'object');
});
test('depth 101 rejected', () => {
  const nested = '{"a":'.repeat(101) + '1' + '}'.repeat(101);
  assert.throws(() => parseStrictJson(Buffer.from(nested)), (e) => e.code === 'DEPTH_LIMIT');
});
test('unicode key ordering by code point (supplementary)', () => {
  const obj = parseStrictJson(Buffer.from('{"' + '\uD83D\uDE00' + '":1,"a":2}', 'utf8'));
  const canon = canonicalJson(obj);
  assert.equal(canon, '{"a":2,"😀":1}');
});
test('unknown field rejected by grant verifier schema path (bytes boundary)', () => {
  const bytes = Buffer.from(JSON.stringify({ schema:'cai-owner-grant-envelope-v1', payload:{}, signature:{}, extra:1 }));
  const res = parseAndVerifyGrantEnvelope(bytes, { trustRoot:{status:'TRUST_ROOT_VALID'}, nowMs: Date.parse('2026-06-01T00:00:00Z') });
  assert.equal(res.status, 'INVALID');
  assert.equal(res.reason, 'UNKNOWN_FIELD');
});

test('T-B01 object-verifier bypass unavailable (no public export)', () => {
  assert.equal('verifyGrantEnvelopeObject' in grantContractApi, false);
  assert.equal('verifyTrustRootObject' in grantContractApi, false);
  assert.equal(typeof grantContractApi.parseAndVerifyGrantEnvelope, 'function');
  assert.equal(typeof grantContractApi.parseAndVerifyTrustRoot, 'function');
});

test('T-H01 missing nowMs rejected (grant bytes boundary)', () => {
  const bytes = Buffer.from(JSON.stringify({ schema:'cai-owner-grant-envelope-v1', payload:{}, signature:{} }));
  const res = parseAndVerifyGrantEnvelope(bytes, { trustRoot:{status:'TRUST_ROOT_VALID'} });
  assert.equal(res.status, 'BLOCKED');
  assert.equal(res.reason, 'CLOCK_TIME_REQUIRED');
});
