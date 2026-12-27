import test from 'node:test'; import assert from 'node:assert/strict';
import { validateTaskResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
test('J01: COMPLETED requires evidence', () => {
  assert.equal(validateTaskResult({version:RESULT_SCHEMA_VERSION,status:'COMPLETED',evidence:[]}).ok,false);
  assert.equal(validateTaskResult({version:RESULT_SCHEMA_VERSION,status:'COMPLETED',evidence:['a']}).ok,true);
});
test('J01: schema version is required and must match', () => {
  const missing=validateTaskResult({status:'COMPLETED',evidence:['a']});
  assert.equal(missing.ok,false);
  assert.ok(missing.reasons.includes('MISSING_VERSION'));
  const bad=validateTaskResult({version:'cai-result-v0',status:'COMPLETED',evidence:['a']});
  assert.equal(bad.ok,false);
  assert.ok(bad.reasons.includes('BAD_VERSION'));
});
test('J01: bad status rejected', () => {
  assert.equal(validateTaskResult({version:RESULT_SCHEMA_VERSION,status:'MAYBE'}).ok,false);
});
test('J01: UNKNOWN/BLOCKED allowed without evidence', () => {
  assert.equal(validateTaskResult({version:RESULT_SCHEMA_VERSION,status:'UNKNOWN',evidence:[]}).ok,true);
  assert.equal(validateTaskResult({version:RESULT_SCHEMA_VERSION,status:'BLOCKED'}).ok,true);
});
