#!/usr/bin/env node
/**
 * WS642B Shared Model Intelligence & Fallback Core (canonical source).
 *
 * ONE small, dependency-free core shared by CAI (this repo) and the
 * OpenCode model-fallback plugin (vendored byte-identical copy next to
 * the plugin; a CAI-side test pins the two hashes together):
 * - OpenCode ref <-> shared model identity (multi-slash model IDs safe)
 * - version pinning via registry pins + entry fingerprints (a version
 *   is NEVER inferred from a provider/model ref; unpinned != routable)
 * - WS641 task_type (8) -> plugin route (heavy/light) mapping
 * - bounded candidate-refs construction over plain registry entries,
 *   with optional runtime-profile evidence verdicts from the plugin's
 *   learned profiles (WS642B B2)
 *
 * This module is pure data/logic: no fs writes, no network, no spawn,
 * no authorization. Routing output is a *proposal* of ordered ref
 * strings; CAI must still pass its authorizeDispatch gate and the
 * plugin must still pass its availability/quota/context preflight.
 * Optimized for identical vendoring: imports nothing local.
 */
import crypto from 'node:crypto';

export const SHARED_SNAPSHOT_SCHEMA = 'cai-shared-snapshot-v1';
export const SHARED_CORE_VERSION = 'ws642b-1';

const SHA256_RE = /^[a-f0-9]{64}$/;

function sha256Hex(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

// ---------------------------------------------------------------------
// B0: OpenCode ref <-> Shared Model Identity
// OpenCode refs are `providerID/modelID`; modelID may itself contain
// '/' (e.g. freeaiapikey/anthropic/claude-opus-5). Split ONLY at the
// first slash, never guess a version from the ref.
// ---------------------------------------------------------------------
export function parseOpenCodeRef(ref) {
  if (typeof ref !== 'string') return { ok: false, reason: 'REF_NOT_STRING' };
  const trimmed = ref.trim();
  const i = trimmed.indexOf('/');
  if (i <= 0 || i === trimmed.length - 1) return { ok: false, reason: 'REF_MALFORMED', ref: trimmed };
  const provider = trimmed.slice(0, i);
  const modelIdRaw = trimmed.slice(i + 1);
  if (/\s/.test(provider) || /\s/.test(modelIdRaw) || modelIdRaw.includes('@')) {
    return { ok: false, reason: 'REF_MALFORMED', ref: trimmed };
  }
  return { ok: true, provider, model_id_raw: modelIdRaw, ref: trimmed };
}

export function refFromIdentity({ provider, model_id_raw } = {}) {
  if (typeof provider !== 'string' || !provider.trim() || /\s|\//.test(provider)) {
    return { ok: false, reason: 'PROVIDER_INVALID' };
  }
  if (typeof model_id_raw !== 'string' || !model_id_raw.trim() || /\s/.test(model_id_raw) || model_id_raw.startsWith('/')) {
    return { ok: false, reason: 'MODEL_ID_INVALID' };
  }
  return { ok: true, ref: `${provider.trim()}/${model_id_raw.trim()}` };
}

// Round-trip is the contract: ref -> identity -> ref must be identical,
// otherwise the mapping is ambiguous and must not be used for routing.
export function validateRefRoundTrip(ref) {
  const parsed = parseOpenCodeRef(ref);
  if (!parsed.ok) return parsed;
  const back = refFromIdentity(parsed);
  if (!back.ok) return { ok: false, reason: back.reason, ref };
  if (back.ref !== parsed.ref) return { ok: false, reason: 'REF_ROUND_TRIP_MISMATCH', ref, roundTripped: back.ref };
  return { ok: true, ref: parsed.ref, provider: parsed.provider, model_id_raw: parsed.model_id_raw };
}

// ---------------------------------------------------------------------
// Version pinning: a pin binds one exact OpenCode ref to one exact
// registry entry identity + fingerprint. No pin => not routable.
// ---------------------------------------------------------------------
export function entryKeyOf(entry) {
  return `${entry.provider}/${entry.model_id}@${entry.model_version}`;
}

// Fingerprint over the plain entry shape {provider,model_id,
// model_version,status,cost,context_limit,capabilities:[{name,
// verified}]}. Evidence paths/bytes are deliberately excluded here:
// pins bind identity+capability claims only, and evidence bytes are
// re-verified by the WS640 loader on the CAI side. (This is NOT the
// WS640 modelEntryFingerprint, which also covers evidence objects;
// pins must always be produced with this shared function.)
export function fingerprintSharedEntry(entry) {
  const canonical = {
    provider: entry.provider,
    model_id: entry.model_id,
    model_version: entry.model_version,
    status: entry.status,
    cost: entry.cost,
    context_limit: entry.context_limit,
    capabilities: [...(entry.capabilities || [])]
      .map((c) => ({ name: c.name, verified: c.verified === true }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
  return sha256Hex(JSON.stringify(canonical));
}

export function validatePins(pins) {
  const errors = [];
  if (!Array.isArray(pins)) {
    return { ok: false, errors: [{ code: 'PINS_NOT_ARRAY', message: 'pins must be an array' }], byRef: new Map() };
  }
  const byRef = new Map();
  pins.forEach((pin, i) => {
    const field = `pins[${i}]`;
    if (!isPlainObject(pin)) { errors.push({ code: 'PIN_NOT_OBJECT', field }); return; }
    const rt = validateRefRoundTrip(pin.ref);
    if (!rt.ok) { errors.push({ code: 'PIN_REF_INVALID', field, reason: rt.reason }); return; }
    if (typeof pin.provider !== 'string' || !pin.provider) errors.push({ code: 'PIN_PROVIDER_MISSING', field });
    if (typeof pin.model_id !== 'string' || !pin.model_id) errors.push({ code: 'PIN_MODEL_ID_MISSING', field });
    if (typeof pin.model_version !== 'string' || !pin.model_version) errors.push({ code: 'PIN_VERSION_MISSING', field });
    if (typeof pin.fingerprint !== 'string' || !SHA256_RE.test(pin.fingerprint)) {
      errors.push({ code: 'PIN_FINGERPRINT_INVALID', field });
    }
    if (byRef.has(pin.ref)) {
      errors.push({ code: 'DUPLICATE_REF_PIN', field, ref: pin.ref });
      return;
    }
    byRef.set(pin.ref, pin);
  });
  return { ok: errors.length === 0, errors, byRef };
}

// Resolve one ref against pins + plain registry entries.
// Fail-closed reasons: REF_MALFORMED, REF_UNPINNED (no version may be
// inferred), MODEL_NOT_IN_REGISTRY, FINGERPRINT_MISMATCH.
export function resolvePinnedRef(ref, pins, entries) {
  const rt = validateRefRoundTrip(ref);
  if (!rt.ok) return { ok: false, reason: 'REF_MALFORMED', ref: String(ref ?? '') };
  const pinCheck = validatePins(pins);
  if (!pinCheck.ok) return { ok: false, reason: 'PINS_INVALID', errors: pinCheck.errors };
  const pin = pinCheck.byRef.get(rt.ref);
  if (!pin) return { ok: false, reason: 'REF_UNPINNED', ref: rt.ref };
  const key = `${pin.provider}/${pin.model_id}@${pin.model_version}`;
  const entry = (entries || []).find((e) => entryKeyOf(e) === key);
  if (!entry) return { ok: false, reason: 'MODEL_NOT_IN_REGISTRY', ref: rt.ref, key };
  const fp = fingerprintSharedEntry(entry);
  if (fp !== pin.fingerprint) {
    return { ok: false, reason: 'FINGERPRINT_MISMATCH', ref: rt.ref, key, pinned: pin.fingerprint, actual: fp };
  }
  return { ok: true, ref: rt.ref, key, pin, entry, fingerprint: fp };
}

// ---------------------------------------------------------------------
// B0: WS641 task types (8) -> plugin routes (heavy/light)
// ---------------------------------------------------------------------
export const TASK_ROUTE_MAP = Object.freeze({
  CODING: 'heavy',
  DEBUGGING: 'heavy',
  CODE_REVIEW: 'heavy',
  REPOSITORY_ANALYSIS: 'heavy',
  RESEARCH: 'light',
  PLANNING: 'light',
  TESTING: 'light',
  DOCUMENTATION: 'light',
});
export const KNOWN_TASK_TYPES = Object.freeze(Object.keys(TASK_ROUTE_MAP));

export function taskTypeToRoute(taskType) {
  const t = typeof taskType === 'string' ? taskType.trim().toUpperCase() : null;
  if (!t || !(t in TASK_ROUTE_MAP)) return { ok: false, reason: 'UNKNOWN_TASK_TYPE', taskType: taskType ?? null };
  return { ok: true, task_type: t, route: TASK_ROUTE_MAP[t] };
}

export function taskTypesForRoute(route) {
  const r = typeof route === 'string' ? route.trim().toLowerCase() : null;
  if (r !== 'heavy' && r !== 'light') return { ok: false, reason: 'UNKNOWN_ROUTE', route: route ?? null };
  return { ok: true, route: r, task_types: KNOWN_TASK_TYPES.filter((t) => TASK_ROUTE_MAP[t] === r) };
}

// Representative verified-capability requirements per WS641 type
// (mirrors task-intelligence-router TYPE_CAPABILITIES; kept tiny and
// pinned by CAI-side tests against the canonical router).
export const TYPE_REQUIREMENTS = Object.freeze({
  RESEARCH: Object.freeze(['read', 'report']),
  REPOSITORY_ANALYSIS: Object.freeze(['read', 'report']),
  PLANNING: Object.freeze(['read', 'report']),
  CODING: Object.freeze(['read', 'write', 'test']),
  DEBUGGING: Object.freeze(['read', 'write', 'test']),
  TESTING: Object.freeze(['read', 'test']),
  CODE_REVIEW: Object.freeze(['read', 'report']),
  DOCUMENTATION: Object.freeze(['read', 'write', 'report']),
});

// ---------------------------------------------------------------------
// B2: runtime-profile evidence verdict (plugin learned profiles).
// A profile is evidence only when it is learned from real traffic;
// unlearned profiles are neutral (recorded, not excluding), learned
// but unhealthy profiles exclude. Thresholds are caller policy.
// ---------------------------------------------------------------------
export function assessRuntimeProfile(profile, { minSuccess = 3, minHealthScore = 0.6, maxFailureRate = 0.5 } = {}) {
  if (!isPlainObject(profile)) return { verdict: 'ABSENT', usable: true, reasons: [] };
  const learnedRaw = profile.learned;
  const learned = learnedRaw === true || (isPlainObject(learnedRaw) && Object.keys(learnedRaw).length > 0) || Number(profile.success) >= 1;
  if (!learned) return { verdict: 'UNLEARNED', usable: true, reasons: ['PROFILE_UNLEARNED_NEUTRAL'] };
  const success = Number(profile.success) || 0;
  const failure = Number(profile.failure) || 0;
  const total = success + failure;
  const failureRate = total > 0 ? failure / total : 0;
  const health = Number.isFinite(Number(profile.healthScore)) ? Number(profile.healthScore) : null;
  const reasons = [];
  if (success < minSuccess) reasons.push('PROFILE_INSUFFICIENT_SUCCESSES');
  if (failureRate > maxFailureRate) reasons.push('PROFILE_FAILURE_RATE_HIGH');
  if (health !== null && health < minHealthScore) reasons.push('PROFILE_HEALTH_LOW');
  return {
    verdict: reasons.length ? 'REJECTED' : 'VERIFIED_RUNTIME',
    usable: reasons.length === 0,
    reasons,
    stats: { success, failure, failureRate: Number(failureRate.toFixed(4)), healthScore: health },
  };
}

export function runtimeEvidenceClaim(ref, profile, policy) {
  const assessed = assessRuntimeProfile(profile, policy);
  if (assessed.verdict !== 'VERIFIED_RUNTIME') return null;
  return {
    source: 'model-fallback-runtime-profile',
    ref,
    success: assessed.stats.success,
    failure: assessed.stats.failure,
    healthScore: assessed.stats.healthScore,
    policy: policy || {},
  };
}

// ---------------------------------------------------------------------
// B1: bounded candidate refs over plain entries + pins.
// Entries: plain objects {provider,model_id,model_version,status,
// cost,context_limit,capabilities:[{name,verified}]} (WS640 rows).
// Pins: [{ref,provider,model_id,model_version,fingerprint}].
// Only pinned, FREE, AVAILABLE entries whose verified capabilities
// cover the task type's requirements and whose context_limit fits
// are candidates; runtime profiles (keyed by ref) can only exclude.
// ---------------------------------------------------------------------
export function buildCandidateRefs({
  entries = [], pins = [], taskType, contextRequired = 64000,
  runtimeProfiles = {}, profilePolicy = undefined,
} = {}) {
  const mapped = taskTypeToRoute(taskType);
  if (!mapped.ok) return { ok: false, reason: mapped.reason, taskType: taskType ?? null, refs: [], rejected: [] };
  const reqCaps = TYPE_REQUIREMENTS[mapped.task_type];
  const pinCheck = validatePins(pins);
  if (!pinCheck.ok) return { ok: false, reason: 'PINS_INVALID', errors: pinCheck.errors, refs: [], rejected: [] };
  const pinByKey = new Map();
  for (const pin of pinCheck.byRef.values()) {
    pinByKey.set(`${pin.provider}/${pin.model_id}@${pin.model_version}`, pin);
  }

  const rejected = [];
  const eligible = [];
  for (const entry of entries) {
    const key = entryKeyOf(entry);
    const pin = pinByKey.get(key);
    if (!pin) { rejected.push({ key, reason: 'REF_UNPINNED' }); continue; }
    if (fingerprintSharedEntry(entry) !== pin.fingerprint) {
      rejected.push({ key, reason: 'FINGERPRINT_MISMATCH' }); continue;
    }
    if (entry.status !== 'AVAILABLE') { rejected.push({ key, reason: `STATUS_NOT_AVAILABLE:${entry.status}` }); continue; }
    if (entry.cost !== 'FREE') { rejected.push({ key, reason: `COST_NOT_FREE:${entry.cost}` }); continue; }
    if (!(Number(entry.context_limit) >= contextRequired)) {
      rejected.push({ key, reason: 'CONTEXT_LIMIT_INSUFFICIENT' }); continue;
    }
    const verifiedCaps = (entry.capabilities || []).filter((c) => c.verified === true).map((c) => c.name);
    if (!reqCaps.every((c) => verifiedCaps.includes(c))) {
      rejected.push({ key, reason: 'VERIFIED_CAPABILITY_MISSING' }); continue;
    }
    const profile = runtimeProfiles[pin.ref];
    const assessed = assessRuntimeProfile(profile, profilePolicy);
    if (!assessed.usable) {
      rejected.push({ key, ref: pin.ref, reason: 'RUNTIME_PROFILE_REJECTED', detail: assessed.reasons });
      continue;
    }
    eligible.push({
      ref: pin.ref, key, surplus: verifiedCaps.length - reqCaps.length,
      context_limit: entry.context_limit,
      evidence: assessed.verdict === 'VERIFIED_RUNTIME' ? runtimeEvidenceClaim(pin.ref, profile, profilePolicy) : null,
    });
  }
  eligible.sort((a, b) => a.surplus - b.surplus || a.context_limit - b.context_limit || a.key.localeCompare(b.key));
  return {
    ok: eligible.length > 0,
    reason: eligible.length ? null : 'NO_ELIGIBLE_MODEL',
    task_type: mapped.task_type,
    route: mapped.route,
    required_capabilities: [...reqCaps],
    context_required: contextRequired,
    refs: eligible.map((e) => e.ref),
    candidates: eligible,
    rejected,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'candidate proposal only; CAI gate and plugin preflight still apply' },
  };
}

// Representative requirements used to precompute per-route candidate
// lists for the plugin snapshot (heavy=CODING-shaped, light=TESTING).
export const ROUTE_REPRESENTATIVES = Object.freeze({
  heavy: Object.freeze({ taskType: 'CODING', contextRequired: 64000 }),
  light: Object.freeze({ taskType: 'TESTING', contextRequired: 64000 }),
});

export function buildSharedSnapshot({ entries = [], pins = [], runtimeProfiles = {}, profilePolicy = undefined } = {}) {
  const routes = {};
  for (const route of ['heavy', 'light']) {
    const rep = ROUTE_REPRESENTATIVES[route];
    const built = buildCandidateRefs({
      entries, pins, taskType: rep.taskType, contextRequired: rep.contextRequired,
      runtimeProfiles, profilePolicy,
    });
    routes[route] = { refs: built.refs || [], requirements: { task_type: rep.taskType, context_required: rep.contextRequired, required_capabilities: [...TYPE_REQUIREMENTS[rep.taskType]] } };
  }
  return {
    schema: SHARED_SNAPSHOT_SCHEMA,
    core_version: SHARED_CORE_VERSION,
    generated_by: 'ws642b buildSharedSnapshot',
    routes,
    pins: [...validatePins(pins).byRef.values()],
    entries: entries.map((e) => ({ ...e, key: entryKeyOf(e), fingerprint: fingerprintSharedEntry(e) })),
  };
}

// WS798 plugin context guard: verify a shared snapshot against this core
// before the plugin trusts it. Pure, fail-closed: any drift (schema,
// core_version, pin/fingerprint, route requirements) returns ok=false
// with machine reasons; callers must not arm shared routing on !ok and
// must not treat ok as authorization or a distribution license.
export function verifyPluginContext(snapshot, { expectedCoreVersion = SHARED_CORE_VERSION } = {}) {
  const reasons = [];
  if (!isPlainObject(snapshot)) return { ok: false, reasons: ['SNAPSHOT_NOT_OBJECT'], core_version: null, pins: 0, entries: 0 };
  if (snapshot.schema !== SHARED_SNAPSHOT_SCHEMA) reasons.push('SCHEMA_MISMATCH');
  if (snapshot.core_version !== expectedCoreVersion) reasons.push('CORE_VERSION_MISMATCH');
  const pins = Array.isArray(snapshot.pins) ? snapshot.pins : [];
  const entries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
  if (!Array.isArray(snapshot.pins) || pins.length === 0) reasons.push('PINS_MISSING');
  if (!Array.isArray(snapshot.entries) || entries.length === 0) reasons.push('ENTRIES_MISSING');
  const pinCheck = validatePins(pins);
  if (!pinCheck.ok) reasons.push('PINS_INVALID');
  for (const pin of pins) {
    const resolved = resolvePinnedRef(pin?.ref, pins, entries);
    if (!resolved.ok) reasons.push(`PIN_UNRESOLVED:${resolved.reason}`);
  }
  for (const route of ['heavy', 'light']) {
    const req = snapshot.routes?.[route]?.requirements;
    if (!req || !KNOWN_TASK_TYPES.includes(req.task_type)) reasons.push(`ROUTE_REQUIREMENTS_INVALID:${route}`);
  }
  return {
    ok: reasons.length === 0,
    reasons: [...new Set(reasons)],
    core_version: typeof snapshot.core_version === 'string' ? snapshot.core_version : null,
    pins: pins.length,
    entries: entries.length,
    grants_authorization: false,
  };
}

function usage() {
  console.log([
    'Usage: node shared-model-core.mjs --self-check',
    '  Pure shared core: identity/pin/route/candidate helpers. No I/O besides this usage text.',
  ].join('\n'));
}
if (typeof process !== 'undefined' && process.argv?.[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  if (process.argv.includes('--self-check')) {
    const rt = validateRefRoundTrip('freeaiapikey/anthropic/claude-opus-5');
    console.log(rt.ok ? `SELF_CHECK_OK ${rt.ref}` : `SELF_CHECK_FAIL ${rt.reason}`);
    process.exitCode = rt.ok ? 0 : 1;
  } else usage();
}
