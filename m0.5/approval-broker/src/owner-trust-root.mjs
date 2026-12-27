import {
  parseStrictJson,
  canonicalBytes,
  sha256Hex,
  normalizeFingerprint,
  computeSpkiFingerprintSha256,
  parseAndVerifyTrustRoot,
} from './owner-grant-contract.mjs';

export {
  parseStrictJson,
  canonicalBytes,
  sha256Hex,
  normalizeFingerprint,
  computeSpkiFingerprintSha256,
  parseAndVerifyTrustRoot,
};

// Safe bytes-only boundary. opts.nowMs is required (fail-closed).
export function verifyTrustRootJson(inputBytes, opts = {}) {
  return parseAndVerifyTrustRoot(inputBytes, opts);
}
