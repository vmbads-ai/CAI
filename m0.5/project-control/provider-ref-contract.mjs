#!/usr/bin/env node
/**
 * CAI-WORK-726 — Provider Ref Recognition Contract.
 *
 * Closes B-725-1: the allocation layer and the model-fallback plugin use
 * different ref vocabularies, and recognition in the plugin is by EXACT
 * ref string against its chain lists (chain/overflow/bigContext).
 * WS725 measured only 6/26 registry refs are plugin-recognized — notably
 * `openrouter/meta/muse-ember-1.1:free` is NOT, while the same model via
 * the kilo route IS. This contract makes that gap explicit and safe:
 *
 * - Model identity = the model id part of a ref ('meta/muse-ember-1.1:free').
 * - Provider route identity = the provider prefix ('kilo' vs 'openrouter').
 *   Two routes of the same model are NEVER merged.
 * - Recognition is exact-match only (Set membership). No fuzzy matching,
 *   no case folding, no prefix/substring rules.
 * - Aliases are explicit, per-ref, and same-provider only: an alias may
 *   rename a ref within its own provider route, never across providers.
 *   Cross-provider alias targets are rejected, so quota_scope and
 *   billing_scope (route properties) cannot be silently rewritten.
 * - Default alias table is EMPTY and frozen: no alias is approved until
 *   the Owner attests one. Unrecognized refs resolve to NONE and must be
 *   blocked before any executor call (adapter gate, WS726).
 *
 * This module is pure: it reads no files and holds no state. Callers
 * supply the recognized-ref set (e.g. parsed from the plugin chain).
 */

export const REF_CONTRACT_VERSION = 'cai-provider-ref-contract-v1';

/**
 * Approved allocationRef -> pluginRef aliases. Empty by design: WS726
 * found no same-provider rename that is safe to assert without Owner
 * attestation (e.g. plugin's 'openrouter/openrouter/free' is a different
 * model id, not a rename of 'openrouter/meta/muse-ember-1.1:free').
 */
export const PLUGIN_REF_ALIASES = Object.freeze({});

/**
 * Split a ref into provider route identity and model identity.
 * 'kilo/meta/muse-ember-1.1:free' -> { provider:'kilo', modelId:'meta/muse-ember-1.1:free' }
 * Returns null for malformed refs (non-string, empty, no '/').
 */
export function splitRefIdentity(ref) {
  if (typeof ref !== 'string' || ref.length === 0) return null;
  const idx = ref.indexOf('/');
  if (idx <= 0 || idx === ref.length - 1) return null;
  return { provider: ref.slice(0, idx), modelId: ref.slice(idx + 1) };
}

function toRefSet(recognizedRefs) {
  if (recognizedRefs instanceof Set) return recognizedRefs;
  if (Array.isArray(recognizedRefs)) return new Set(recognizedRefs.filter((x) => typeof x === 'string'));
  return null;
}

/**
 * Resolve an allocation ref to the exact ref the plugin will recognize.
 * recognizedRefs: Set<string> | string[] of plugin chain refs (required).
 * aliases: allocationRef -> pluginRef (default PLUGIN_REF_ALIASES).
 * Returns { recognized, via: 'IDENTITY'|'ALIAS'|'NONE', pluginRef|null, reason }.
 * Never throws on predictable bad input; never fuzzy-matches.
 */
export function resolvePluginRef(allocationRef, { recognizedRefs = null, aliases = PLUGIN_REF_ALIASES, contractVersion = null } = {}) {
  const none = (reason) => ({ recognized: false, via: 'NONE', pluginRef: null, reason });
  if (contractVersion != null && contractVersion !== REF_CONTRACT_VERSION) return none('CONTRACT_VERSION_MISMATCH');
  const identity = splitRefIdentity(allocationRef);
  if (!identity) return none('INVALID_REF');
  const recognized = toRefSet(recognizedRefs);
  if (!recognized) return none('NO_RECOGNITION_SET');

  // 1) Exact identity recognition.
  if (recognized.has(allocationRef)) {
    return { recognized: true, via: 'IDENTITY', pluginRef: allocationRef, reason: 'EXACT_CHAIN_MEMBER' };
  }

  // 2) Explicit same-provider alias only.
  const aliasTable = (aliases && typeof aliases === 'object' && !Array.isArray(aliases)) ? aliases : {};
  const target = aliasTable[allocationRef];
  if (target === undefined) return none('NOT_IN_PLUGIN_CHAIN');
  const targetIdentity = splitRefIdentity(target);
  if (!targetIdentity) return none('ALIAS_INVALID');
  if (targetIdentity.provider !== identity.provider) return none('ALIAS_CROSS_PROVIDER_FORBIDDEN');
  // WS728: two allocation refs aliasing one plugin target is a route
  // collision — the target's identity would be ambiguous, so neither
  // ref may resolve through it.
  const collides = Object.entries(aliasTable).some(([k, v]) => k !== allocationRef && v === target);
  if (collides) return none('ALIAS_COLLISION');
  if (!recognized.has(target)) return none('ALIAS_TARGET_UNRECOGNIZED');
  return { recognized: true, via: 'ALIAS', pluginRef: target, reason: 'EXPLICIT_SAME_PROVIDER_ALIAS' };
}

/**
 * Recognition verdict for a whole allocation (reads primary ref only;
 * never mutates the allocation — quota/billing scopes are route
 * properties and stay exactly as the allocator derived them).
 */
export function checkAllocationRecognition(allocation, options = {}) {
  const allocationRef = allocation?.primary?.ref ?? null;
  if (!allocationRef) {
    return { checked: true, recognized: false, via: 'NONE', pluginRef: null, allocationRef: null, reason: 'NO_PRIMARY' };
  }
  const r = resolvePluginRef(allocationRef, options);
  return { checked: true, recognized: r.recognized, via: r.via, pluginRef: r.pluginRef, allocationRef, reason: r.reason };
}

// WS729: ordered plugin candidate refs for the allocation result.
// Walks [primary, ...fallbacks] in allocator order, resolves each by
// exact identity or approved same-provider alias, dedupes pluginRefs,
// and records every skipped ref with its reason. This is the ONLY
// shape the sandbox plugin seam consumes — allocation order preserved,
// unrecognized refs never silently included.
export function buildPluginCandidateOrder(allocation, { recognizedRefs = null, aliases = PLUGIN_REF_ALIASES, contractVersion = null } = {}) {
  const refs = [];
  const skipped = [];
  const consider = (entry) => {
    const allocationRef = entry?.ref ?? null;
    const r = resolvePluginRef(allocationRef, { recognizedRefs, aliases, contractVersion });
    if (r.recognized) {
      if (!refs.includes(r.pluginRef)) refs.push(r.pluginRef);
    } else {
      skipped.push({ ref: allocationRef, reason: r.reason });
    }
  };
  if (allocation?.primary) consider(allocation.primary);
  for (const f of allocation?.fallbacks || []) consider(f);
  return { refs, skipped, contractVersion: REF_CONTRACT_VERSION };
}

// WS727: four-group candidate classification (§B). Only RECOGNIZED and
// VERIFIED_ALIAS may become dispatch candidates. INCOMPATIBLE means the
// ref is structurally unusable (malformed, cross-provider alias,
// contract version mismatch, or identity/provider expectation mismatch)
// — adding it to the plugin chain alone would not fix it.
export function classifyRef(ref, {
  recognizedRefs = null, aliases = PLUGIN_REF_ALIASES, contractVersion = null,
  expectedModelId = null, expectedProvider = null,
} = {}) {
  const mk = (group, recognized, via, pluginRef, reason) => ({ group, recognized, via, pluginRef, reason, ref });
  if (contractVersion != null && contractVersion !== REF_CONTRACT_VERSION) return mk('INCOMPATIBLE', false, 'NONE', null, 'CONTRACT_VERSION_MISMATCH');
  const identity = splitRefIdentity(ref);
  if (!identity) return mk('INCOMPATIBLE', false, 'NONE', null, 'INVALID_REF');
  if (expectedModelId != null && identity.modelId !== expectedModelId) return mk('INCOMPATIBLE', false, 'NONE', null, 'MODEL_ID_MISMATCH');
  if (expectedProvider != null && identity.provider !== expectedProvider) return mk('INCOMPATIBLE', false, 'NONE', null, 'PROVIDER_MISMATCH');
  const r = resolvePluginRef(ref, { recognizedRefs, aliases, contractVersion });
  if (r.recognized) return mk(r.via === 'ALIAS' ? 'VERIFIED_ALIAS' : 'RECOGNIZED', true, r.via, r.pluginRef, r.reason);
  if (r.reason === 'ALIAS_CROSS_PROVIDER_FORBIDDEN' || r.reason === 'ALIAS_INVALID' || r.reason === 'ALIAS_COLLISION') return mk('INCOMPATIBLE', false, 'NONE', null, r.reason);
  return mk('UNRECOGNIZED', false, 'NONE', null, r.reason);
}

// WS727: structural consistency of a catalog row's scopes with its own
// ref/route identity. A recognized ref whose quota/billing scope does
// not belong to its provider route is INCOMPATIBLE, not dispatchable:
// aliasing must never rewrite scopes, and a corrupted scope must never
// be routed around silently.
export function checkCandidateCompatibility(row) {
  const bad = (reason) => ({ ok: false, reason });
  if (!row || typeof row !== 'object') return bad('ROW_MISSING');
  const identity = splitRefIdentity(row.ref);
  if (!identity) return bad('INVALID_REF');
  const p = identity.provider;
  const quotaOk = row.quota_scope === `provider-pool:${p}`
    || row.quota_scope === `shared-pool:${p}`
    || (row.quota_scope === 'quota:none' && row.route === 'route:local-compute');
  if (!quotaOk) return bad('QUOTA_SCOPE_MISMATCH');
  const billing = row.billing_scope ?? row.cost ?? null;
  const billingOk = row.route === 'route:local-compute'
    ? billing === 'local-compute'
    : (billing === 'free-tier' || billing === 'owner-attested-free');
  if (!billingOk) return bad('BILLING_SCOPE_MISMATCH');
  return { ok: true, reason: 'OK' };
}
