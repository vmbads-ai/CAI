import crypto from 'node:crypto';

export class StrictJsonError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'StrictJsonError';
    this.code = code;
  }
}

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = (2n ** 63n) - 1n;
const MAX_DEPTH = 100;

function reject(code, message) { throw new StrictJsonError(code, message); }

function utf8Bytes(input) {
  if (input instanceof Uint8Array) return Buffer.from(input);
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  reject('INPUT_TYPE', 'input must be UTF-8 bytes or string');
}

function decodeUtf8Strict(bytes) {
  const buf = Buffer.from(bytes);
  // BOM
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    reject('BOM_REJECTED', 'input must not start with a UTF-8 BOM');
  }
  // strict UTF-8 decode
  try {
    const td = new TextDecoder('utf-8', { fatal: true });
    const s = td.decode(buf);
    // also reject lone surrogates (TextDecoder may map some? fatal should catch invalid sequences)
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) {
        const n = s.charCodeAt(i + 1);
        if (!(n >= 0xDC00 && n <= 0xDFFF)) reject('LONE_SURROGATE', 'lone surrogate in string');
        i++;
      } else if (c >= 0xDC00 && c <= 0xDFFF) {
        reject('LONE_SURROGATE', 'lone surrogate in string');
      }
    }
    return s;
  } catch (e) {
    if (e instanceof StrictJsonError) throw e;
    reject('INVALID_UTF8', `input is not valid UTF-8: ${e.message}`);
  }
}

function isWs(ch) { return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t'; }

function parseHex4(s, i) {
  let v = 0;
  for (let k = 0; k < 4; k++) {
    const c = s.charCodeAt(i + k);
    let d;
    if (c >= 48 && c <= 57) d = c - 48;
    else if (c >= 65 && c <= 70) d = c - 55;
    else if (c >= 97 && c <= 102) d = c - 87;
    else reject('BAD_UNICODE_ESCAPE', 'invalid unicode escape');
    v = (v << 4) | d;
  }
  return v;
}

export function parseStrictJson(input) {
  const bytes = utf8Bytes(input);
  const s = decodeUtf8Strict(bytes);
  let i = 0;

  function skipWs() { while (i < s.length && isWs(s[i])) i++; }

  function parseValue(depth) {
    if (depth > MAX_DEPTH) reject('DEPTH_LIMIT', 'JSON nesting exceeds maximum depth');
    skipWs();
    if (i >= s.length) reject('UNEXPECTED_EOF', 'unexpected end of JSON');
    const ch = s[i];
    if (ch === '{') return parseObject(depth + 1);
    if (ch === '[') return parseArray(depth + 1);
    if (ch === '"') return parseString();
    if (ch === 't') return parseLiteral('true', true);
    if (ch === 'f') return parseLiteral('false', false);
    if (ch === 'n') return parseLiteral('null', null);
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber();
    if (ch === '+') reject('NUMBER_GRAMMAR', 'leading plus is not allowed');
    if (ch === 'N') reject('CONSTANT_REJECTED', 'NaN is not allowed');
    if (ch === 'I') reject('CONSTANT_REJECTED', 'Infinity is not allowed');
    reject('UNEXPECTED_TOKEN', `unexpected token at ${i}`);
  }

  function parseLiteral(lit, value) {
    if (s.slice(i, i + lit.length) !== lit) reject('BAD_LITERAL', `invalid literal near ${i}`);
    i += lit.length;
    return value;
  }

  function parseNumber() {
    const start = i;
    if (s[i] === '-') i++;
    if (i >= s.length || s[i] < '0' || s[i] > '9') reject('NUMBER_GRAMMAR', 'invalid number');
    if (s[i] === '0') {
      i++;
      if (i < s.length && s[i] >= '0' && s[i] <= '9') reject('NUMBER_GRAMMAR', 'leading zero is not allowed');
    } else {
      while (i < s.length && s[i] >= '0' && s[i] <= '9') i++;
    }
    if (i < s.length && (s[i] === '.' || s[i] === 'e' || s[i] === 'E')) {
      reject('NUMBER_GRAMMAR', 'float/exponent is not allowed');
    }
    const tok = s.slice(start, i);
    // validate grammar -?(0|[1-9][0-9]*)
    if (!/^-?(0|[1-9][0-9]*)$/.test(tok)) reject('NUMBER_GRAMMAR', `invalid number grammar: ${tok}`);
    let n;
    try { n = BigInt(tok); } catch { reject('NUMBER_GRAMMAR', `invalid integer: ${tok}`); }
    if (n < INT64_MIN || n > INT64_MAX) reject('INT64_RANGE', `integer out of int64 range: ${tok}`);
    if (n === 0n) return 0; // normalize -0
    // return Number for safe range? canonicalization must emit decimal; keep as Number when safe
    const num = Number(n);
    // int64 range is larger than safe integer; but for our vectors safe. Store as object marker? 
    // Better store as special integer object to preserve exactness.
    if (Object.is(num, -0)) return 0;
    // preserve exact int64 by returning a boxed value
    if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) {
      return { __int64__: n.toString() };
    }
    return num;
  }

  function parseString() {
    if (s[i] !== '"') reject('STRING_EXPECTED', 'expected string');
    i++;
    let out = '';
    while (i < s.length) {
      const ch = s[i];
      if (ch === '"') { i++; return out; }
      const code = s.charCodeAt(i);
      if (code < 0x20) reject('CONTROL_CHAR', 'unescaped control character in string');
      if (ch === '\\') {
        i++;
        if (i >= s.length) reject('BAD_ESCAPE', 'unterminated escape');
        const e = s[i];
        if (e === '"' || e === '\\' || e === '/') { out += e; i++; continue; }
        if (e === 'b') { out += '\b'; i++; continue; }
        if (e === 'f') { out += '\f'; i++; continue; }
        if (e === 'n') { out += '\n'; i++; continue; }
        if (e === 'r') { out += '\r'; i++; continue; }
        if (e === 't') { out += '\t'; i++; continue; }
        if (e === 'u') {
          if (i + 5 > s.length) reject('BAD_UNICODE_ESCAPE', 'short unicode escape');
          const v = parseHex4(s, i + 1);
          i += 5;
          if (v >= 0xD800 && v <= 0xDBFF) {
            // expect low surrogate
            if (i + 2 <= s.length && s[i] === '\\' && s[i + 1] === 'u') {
              if (i + 6 > s.length) reject('BAD_UNICODE_ESCAPE', 'short unicode surrogate');
              const v2 = parseHex4(s, i + 2);
              if (v2 < 0xDC00 || v2 > 0xDFFF) reject('LONE_SURROGATE', 'lone high surrogate');
              out += String.fromCodePoint(((v - 0xD800) * 0x400) + (v2 - 0xDC00) + 0x10000);
              i += 6;
              continue;
            }
            reject('LONE_SURROGATE', 'lone high surrogate');
          }
          if (v >= 0xDC00 && v <= 0xDFFF) reject('LONE_SURROGATE', 'lone low surrogate');
          out += String.fromCharCode(v);
          continue;
        }
        reject('BAD_ESCAPE', `invalid escape \\${e}`);
      }
      // normal char (including raw U+2028/U+2029)
      // handle surrogate pair in source
      if (code >= 0xD800 && code <= 0xDBFF) {
        const next = s.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) { out += s.slice(i, i + 2); i += 2; continue; }
        reject('LONE_SURROGATE', 'lone high surrogate in source');
      }
      if (code >= 0xDC00 && code <= 0xDFFF) reject('LONE_SURROGATE', 'lone low surrogate in source');
      out += ch;
      i++;
    }
    reject('UNTERMINATED_STRING', 'unterminated string');
  }

  function parseArray(depth) {
    if (s[i] !== '[') reject('ARRAY_EXPECTED', 'expected [');
    i++;
    const arr = [];
    skipWs();
    if (i < s.length && s[i] === ']') { i++; return arr; }
    while (true) {
      arr.push(parseValue(depth));
      skipWs();
      if (i >= s.length) reject('UNEXPECTED_EOF', 'unterminated array');
      if (s[i] === ',') { i++; skipWs(); continue; }
      if (s[i] === ']') { i++; return arr; }
      reject('ARRAY_SYNTAX', 'expected , or ]');
    }
  }

  function parseObject(depth) {
    if (s[i] !== '{') reject('OBJECT_EXPECTED', 'expected {');
    i++;
    const obj = Object.create(null);
    const seen = new Set();
    skipWs();
    if (i < s.length && s[i] === '}') { i++; return obj; }
    while (true) {
      skipWs();
      if (i >= s.length || s[i] !== '"') reject('OBJECT_KEY_EXPECTED', 'expected object key string');
      const key = parseString();
      if (seen.has(key)) reject('DUPLICATE_KEY', `duplicate JSON key: "${key}"`);
      seen.add(key);
      skipWs();
      if (i >= s.length || s[i] !== ':') reject('OBJECT_COLON_EXPECTED', 'expected :');
      i++;
      const val = parseValue(depth);
      obj[key] = val;
      skipWs();
      if (i >= s.length) reject('UNEXPECTED_EOF', 'unterminated object');
      if (s[i] === ',') { i++; skipWs(); if (i < s.length && s[i] === '}') reject('TRAILING_COMMA', 'trailing comma'); continue; }
      if (s[i] === '}') { i++; return obj; }
      reject('OBJECT_SYNTAX', 'expected , or }');
    }
  }

  const v = parseValue(0);
  skipWs();
  if (i !== s.length) reject('TRAILING_CONTENT', 'trailing content after JSON value');
  return v;
}

function isInt64Marker(v) {
  return v && typeof v === 'object' && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, '__int64__') && Object.keys(v).length === 1;
}

function codePointCompare(a, b) {
  const aa = Array.from(a);
  const bb = Array.from(b);
  const len = Math.min(aa.length, bb.length);
  for (let i = 0; i < len; i++) {
    const ca = aa[i].codePointAt(0);
    const cb = bb[i].codePointAt(0);
    if (ca !== cb) return ca - cb;
  }
  return aa.length - bb.length;
}

function escapeString(s) {
  let out = '"';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (cp < 0x20) out += '\\u' + cp.toString(16).padStart(4, '0');
    else out += ch; // includes U+2028/U+2029 raw
  }
  out += '"';
  return out;
}

function canonicalizeValue(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) reject('UNSUPPORTED_NUMBER', 'only finite integers supported');
    if (Object.is(value, -0)) return '0';
    if (!Number.isSafeInteger(value)) {
      // should not happen for our parsed values, but be safe
      reject('UNSAFE_NUMBER', 'number is not a safe integer');
    }
    return String(value);
  }
  if (t === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) reject('INT64_RANGE', 'integer out of int64 range');
    if (value === 0n) return '0';
    return value.toString();
  }
  if (t === 'string') return escapeString(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalizeValue).join(',') + ']';
  if (t === 'object') {
    if (isInt64Marker(value)) {
      const n = BigInt(value.__int64__);
      if (n < INT64_MIN || n > INT64_MAX) reject('INT64_RANGE', 'integer out of int64 range');
      if (n === 0n) return '0';
      return n.toString();
    }
    const keys = Object.keys(value).sort(codePointCompare);
    return '{' + keys.map(k => escapeString(k) + ':' + canonicalizeValue(value[k])).join(',') + '}';
  }
  reject('UNSUPPORTED_TYPE', `unsupported type: ${t}`);
}

export function canonicalJson(value) {
  return canonicalizeValue(value);
}

export function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value), 'utf8');
}

export function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

// --- Grant / Trust Root helpers (minimal, G0 contract) ---

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !isInt64Marker(v);
}

function expectString(obj, field) {
  if (typeof obj[field] !== 'string' || obj[field].length === 0) reject('SCHEMA_INVALID', `${field} must be non-empty string`);
  return obj[field];
}

function expectNoUnknown(obj, allowed, name) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) reject('UNKNOWN_FIELD', `unknown field ${name}.${k}`);
  }
}

export function normalizeFingerprint(fp) {
  if (typeof fp !== 'string') reject('FINGERPRINT_INVALID', 'fingerprint must be string');
  let t = fp.trim().toLowerCase();
  if (t.startsWith('sha256:')) t = t.slice(7);
  t = t.replace(/:/g, '').replace(/\s+/g, '');
  if (!/^[0-9a-f]{64}$/.test(t)) reject('FINGERPRINT_INVALID', 'fingerprint must be 64 hex chars');
  return t;
}

export function computeSpkiFingerprintSha256(publicKeyPem) {
  if (typeof publicKeyPem !== 'string' || !publicKeyPem.includes('BEGIN PUBLIC KEY')) {
    reject('PUBLIC_KEY_INVALID', 'public key must be SPKI PEM');
  }
  if (/PRIVATE KEY/i.test(publicKeyPem)) reject('PRIVATE_KEY_MATERIAL', 'private key material forbidden');
  let key;
  try { key = crypto.createPublicKey(publicKeyPem); } catch (e) { reject('PUBLIC_KEY_INVALID', `invalid public key: ${e.message}`); }
  const spkiDer = key.export({ type: 'spki', format: 'der' });
  return sha256Hex(spkiDer);
}

function assertEd25519Spki(publicKeyPem) {
  let key;
  try { key = crypto.createPublicKey(publicKeyPem); } catch (e) { reject('PUBLIC_KEY_INVALID', `invalid public key: ${e.message}`); }
  if (key.asymmetricKeyType !== 'ed25519') reject('KEY_TYPE_INVALID', `expected ed25519, got ${key.asymmetricKeyType}`);
  const spkiDer = key.export({ type: 'spki', format: 'der' });
  return { key, spkiDer };
}

function parseIsoUtc(name, value) {
  if (typeof value !== 'string') reject('TIME_INVALID', `${name} must be ISO-8601 string`);
  // require explicit UTC Z or +00:00
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value)) {
    reject('TIME_INVALID', `${name} must be UTC ISO-8601`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) reject('TIME_INVALID', `${name} invalid`);
  return ms;
}

const TRUST_ROOT_ALLOWED = new Set(['schema','version','trust_root_id','key_id','algorithm','public_key_pem','fingerprint_sha256','status','not_before','expires_at','revoked_at','revocation_reason','source']);

function requireNowMs(nowMs) {
  if (nowMs === undefined || nowMs === null) return { ok: false, reason: 'CLOCK_TIME_REQUIRED', message: 'nowMs is required' };
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || !Number.isInteger(nowMs)) return { ok: false, reason: 'CLOCK_TIME_INVALID', message: 'nowMs must be finite integer epoch ms' };
  if (Math.abs(nowMs) > 8640000000000000) return { ok: false, reason: 'CLOCK_TIME_INVALID', message: 'nowMs out of range' };
  return { ok: true, value: nowMs };
}

function _verifyTrustRootObjectInternal(obj, opts = {}) {
  const { nowMs, expectedFingerprint = null } = opts;
  const t = requireNowMs(nowMs);
  if (!t.ok) return { status: 'BLOCKED', reason: t.reason, message: t.message };
  const now = t.value;
  if (!isPlainObject(obj)) return { status: 'INVALID', reason: 'TRUST_ROOT_NOT_OBJECT' };
  try {
    expectNoUnknown(obj, TRUST_ROOT_ALLOWED, 'trust_root');
    if (obj.schema !== 'cai-owner-trust-root-v1') return { status: 'INVALID', reason: 'SCHEMA_INVALID' };
    if (obj.version !== 1) return { status: 'BLOCKED', reason: 'VERSION_UNSUPPORTED' };
    expectString(obj, 'trust_root_id');
    expectString(obj, 'key_id');
    if (obj.algorithm !== 'Ed25519') return { status: 'INVALID', reason: 'ALGORITHM_INVALID' };
    const pem = expectString(obj, 'public_key_pem');
    const { spkiDer } = assertEd25519Spki(pem);
    const fp = normalizeFingerprint(obj.fingerprint_sha256);
    const computed = sha256Hex(spkiDer);
    if (fp !== computed) return { status: 'INVALID', reason: 'FINGERPRINT_MISMATCH' };
    if (expectedFingerprint) {
      const expected = normalizeFingerprint(expectedFingerprint);
      if (fp !== expected) return { status: 'INVALID', reason: 'FINGERPRINT_PIN_MISMATCH' };
    }
    if (obj.status !== 'ACTIVE') return { status: obj.status === 'REVOKED' ? 'BLOCKED' : 'INVALID', reason: 'STATUS_NOT_ACTIVE' };
    const notBefore = parseIsoUtc('not_before', obj.not_before);
    let expiresAt = null;
    if (obj.expires_at !== null && obj.expires_at !== undefined) expiresAt = parseIsoUtc('expires_at', obj.expires_at);
    if (obj.revoked_at !== null && obj.revoked_at !== undefined) return { status: 'BLOCKED', reason: 'REVOKED' };
    if (now < notBefore) return { status: 'BLOCKED', reason: 'NOT_BEFORE' };
    if (expiresAt !== null && now >= expiresAt) return { status: 'BLOCKED', reason: 'EXPIRED' };
    return { status: 'TRUST_ROOT_VALID', trust_root_id: obj.trust_root_id, key_id: obj.key_id, fingerprint_sha256: fp, public_key_pem: pem };
  } catch (e) {
    if (e instanceof StrictJsonError) return { status: 'INVALID', reason: e.code, message: e.message };
    return { status: 'BLOCKED', reason: 'TRUST_ROOT_EVAL_ERROR', message: String(e.message || e) };
  }
}

export function parseAndVerifyTrustRoot(inputBytes, opts = {}) {
  let obj;
  try { obj = parseStrictJson(inputBytes); } catch (e) {
    return { status: 'INVALID', reason: e instanceof StrictJsonError ? e.code : 'PARSE_ERROR', message: String(e.message || e) };
  }
  return _verifyTrustRootObjectInternal(obj, opts || {});
}

const GRANT_PAYLOAD_ALLOWED = new Set(['schema','grant_id','trust_root_id','key_id','algorithm','issued_at','not_before','expires_at','nonce','scope','manifest_sha256','manifest','dependency_hashes','revocation_ref']);
const GRANT_SCOPE_ALLOWED = new Set(['workspace','phase','mode','allowed_actions']);
const MANIFEST_ENTRY_ALLOWED = new Set(['path','action','precondition']);
const DEP_HASH_ALLOWED = new Set(['path','sha256']);
const ENVELOPE_ALLOWED = new Set(['schema','payload','signature']);
const SIGNATURE_ALLOWED = new Set(['algorithm','key_id','trust_root_id','value_b64']);

function ensureNoSignatureFieldsInPayload(payload) {
  for (const k of ['signature','sig','signature_b64','signature_value','envelope']) {
    if (Object.prototype.hasOwnProperty.call(payload, k)) reject('SIGNATURE_IN_PAYLOAD', `${k} must not appear in payload`);
  }
}

function parseB64(s) {
  if (typeof s !== 'string' || s.length === 0) reject('SIGNATURE_INVALID', 'signature value_b64 required');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) reject('SIGNATURE_INVALID', 'signature is not valid base64');
  const buf = Buffer.from(s, 'base64');
  // re-encode check
  const norm = buf.toString('base64').replace(/=+$/, '');
  const inNorm = s.replace(/=+$/, '');
  if (norm !== inNorm) reject('SIGNATURE_INVALID', 'signature base64 not canonical');
  return buf;
}

function _verifyGrantEnvelopeObjectInternal(envelope, opts = {}) {
  const { trustRoot, nowMs, expectedManifest = null, expectedDependencyHashes = null } = opts;
  const t = requireNowMs(nowMs);
  if (!t.ok) return { status: 'BLOCKED', reason: t.reason, message: t.message };
  const now = t.value;
  if (!isPlainObject(envelope)) return { status: 'INVALID', reason: 'ENVELOPE_NOT_OBJECT' };
  try {
    expectNoUnknown(envelope, ENVELOPE_ALLOWED, 'envelope');
    if (envelope.schema !== 'cai-owner-grant-envelope-v1') return { status: 'INVALID', reason: 'SCHEMA_INVALID' };
    const payload = envelope.payload;
    const signature = envelope.signature;
    if (!isPlainObject(payload)) return { status: 'INVALID', reason: 'PAYLOAD_NOT_OBJECT' };
    if (!isPlainObject(signature)) return { status: 'INVALID', reason: 'SIGNATURE_NOT_OBJECT' };
    expectNoUnknown(payload, GRANT_PAYLOAD_ALLOWED, 'payload');
    expectNoUnknown(signature, SIGNATURE_ALLOWED, 'signature');
    ensureNoSignatureFieldsInPayload(payload);

    if (payload.schema !== 'cai-owner-grant-payload-v1') return { status: 'INVALID', reason: 'SCHEMA_INVALID' };
    expectString(payload, 'grant_id');
    expectString(payload, 'trust_root_id');
    expectString(payload, 'key_id');
    if (payload.algorithm !== 'Ed25519') return { status: 'INVALID', reason: 'ALGORITHM_INVALID' };
    if (signature.algorithm !== payload.algorithm) return { status: 'INVALID', reason: 'ALGORITHM_MISMATCH' };
    if (signature.key_id !== payload.key_id) return { status: 'INVALID', reason: 'KEY_ID_MISMATCH' };
    if (signature.trust_root_id !== payload.trust_root_id) return { status: 'INVALID', reason: 'TRUST_ROOT_ID_MISMATCH' };

    const notBefore = parseIsoUtc('not_before', payload.not_before);
    const expiresAt = parseIsoUtc('expires_at', payload.expires_at);
    parseIsoUtc('issued_at', payload.issued_at);
    if (expiresAt <= notBefore) return { status: 'INVALID', reason: 'TIME_WINDOW_INVALID' };

    const nonce = expectString(payload, 'nonce');
    if (!/^[0-9a-fA-F]{16,128}$/.test(nonce)) return { status: 'INVALID', reason: 'NONCE_INVALID' };

    if (!isPlainObject(payload.scope)) return { status: 'INVALID', reason: 'SCOPE_INVALID' };
    expectNoUnknown(payload.scope, GRANT_SCOPE_ALLOWED, 'scope');
    expectString(payload.scope, 'workspace');
    expectString(payload.scope, 'phase');
    expectString(payload.scope, 'mode');
    if (!Array.isArray(payload.scope.allowed_actions) || payload.scope.allowed_actions.length === 0) return { status: 'INVALID', reason: 'SCOPE_ACTIONS_INVALID' };
    for (const a of payload.scope.allowed_actions) if (typeof a !== 'string') return { status: 'INVALID', reason: 'SCOPE_ACTIONS_INVALID' };

    if (!Array.isArray(payload.manifest)) return { status: 'INVALID', reason: 'MANIFEST_INVALID' };
    for (const m of payload.manifest) {
      if (!isPlainObject(m)) return { status: 'INVALID', reason: 'MANIFEST_ENTRY_INVALID' };
      expectNoUnknown(m, MANIFEST_ENTRY_ALLOWED, 'manifest');
      expectString(m, 'path'); expectString(m, 'action'); expectString(m, 'precondition');
    }
    const manifestSha = normalizeFingerprint(payload.manifest_sha256);
    const computedManifestSha = sha256Hex(canonicalBytes(payload.manifest));
    if (manifestSha !== computedManifestSha) return { status: 'INVALID', reason: 'MANIFEST_SHA256_MISMATCH' };

    if (!Array.isArray(payload.dependency_hashes)) return { status: 'INVALID', reason: 'DEPENDENCY_HASHES_INVALID' };
    for (const d of payload.dependency_hashes) {
      if (!isPlainObject(d)) return { status: 'INVALID', reason: 'DEPENDENCY_HASH_INVALID' };
      expectNoUnknown(d, DEP_HASH_ALLOWED, 'dependency_hash');
      expectString(d, 'path');
      normalizeFingerprint(d.sha256);
    }

    if (expectedManifest) {
      const expectedBytes = canonicalBytes(expectedManifest);
      const gotBytes = canonicalBytes(payload.manifest);
      if (!expectedBytes.equals(gotBytes)) return { status: 'INVALID', reason: 'MANIFEST_MISMATCH' };
    }
    if (expectedDependencyHashes) {
      const expectedBytes = canonicalBytes(expectedDependencyHashes);
      const gotBytes = canonicalBytes(payload.dependency_hashes);
      if (!expectedBytes.equals(gotBytes)) return { status: 'INVALID', reason: 'DEPENDENCY_HASHES_MISMATCH' };
    }

    // Trust root checks (independent of signature)
    if (!trustRoot || trustRoot.status !== 'TRUST_ROOT_VALID') {
      return { status: 'BLOCKED', reason: 'TRUST_ROOT_NOT_VALID' };
    }
    if (payload.trust_root_id !== trustRoot.trust_root_id) return { status: 'INVALID', reason: 'TRUST_ROOT_ID_MISMATCH' };
    if (payload.key_id !== trustRoot.key_id) return { status: 'INVALID', reason: 'KEY_ID_MISMATCH' };

    // Signature verification over canonical payload bytes only
    const payloadBytes = canonicalBytes(payload);
    const sig = parseB64(signature.value_b64);
    let key;
    try { key = crypto.createPublicKey(trustRoot.public_key_pem); } catch (e) { return { status: 'BLOCKED', reason: 'TRUST_ROOT_KEY_INVALID' }; }
    let sigOk = false;
    try { sigOk = crypto.verify(null, payloadBytes, key, sig); } catch (e) { sigOk = false; }
    if (!sigOk) return { status: 'INVALID', reason: 'SIGNATURE_INVALID' };

    // Time checks (contract validity window) - still do not confer EXECUTION_VALID
    if (now < notBefore) return { status: 'BLOCKED', reason: 'NOT_BEFORE' };
    if (now >= expiresAt) return { status: 'INVALID', reason: 'EXPIRED' };

    return {
      status: 'CONTRACT_VALID',
      signature_valid: true,
      contract_valid: true,
      execution_valid: false,
      execution_status: 'NOT_EVALUATED',
      grant_id: payload.grant_id,
      trust_root_id: payload.trust_root_id,
      key_id: payload.key_id,
      manifest_sha256: manifestSha,
      nonce: payload.nonce,
      scope: { workspace: payload.scope.workspace, phase: payload.scope.phase, mode: payload.scope.mode, allowed_actions: [...payload.scope.allowed_actions] },
      not_before: payload.not_before,
      expires_at: payload.expires_at,
    };
  } catch (e) {
    if (e instanceof StrictJsonError) return { status: 'INVALID', reason: e.code, message: e.message };
    return { status: 'BLOCKED', reason: 'GRANT_EVAL_ERROR', message: String(e.message || e) };
  }
}

export function parseAndVerifyGrantEnvelope(inputBytes, opts = {}) {
  let obj;
  try { obj = parseStrictJson(inputBytes); } catch (e) {
    return { status: 'INVALID', reason: e instanceof StrictJsonError ? e.code : 'PARSE_ERROR', message: String(e.message || e) };
  }
  return _verifyGrantEnvelopeObjectInternal(obj, opts || {});
}
