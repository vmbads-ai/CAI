#!/usr/bin/env node
/**
 * WS640 Model Registry & evidence-based Capability Profile (offline-first).
 *
 * One registry, many models, one CAI runtime: a strict, fail-closed
 * catalog of model identities (provider + model_id + model_version)
 * with availability/cost status, context limits and capabilities.
 * A capability counts as *verified* only when it carries evidence
 * ({path, sha256}); unverified capabilities never satisfy a task.
 *
 * Hard boundaries:
 * - No provider/API/network call of any kind: this module reads only a
 *   local registry JSON (and, optionally, evidence files under a caller
 *   supplied root to recompute hashes). It spawns nothing.
 * - No new coordinator/runner/scheduler/adapter: task-side checks reuse
 *   the existing capability-profile validator; authorization/dispatch
 *   are untouched (a usable model is NOT an authorization grant).
 * - Cost policy is offline-first (WS759): FREE passes; GIFTED/TRIAL pass
 *   only with explicit billing-safety evidence (authorized, no payment
 *   method, no auto-charge, terms snapshot hash); PAID and UNKNOWN are
 *   blocked with coded reasons (unknown is never assumed free).
 * - Missing/invalid/duplicate/version-mismatched data fails closed with
 *   coded errors; nothing is silently defaulted.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { getKnownCapabilities, validateCapabilityProfile } from './capability-profile.mjs';
import { normalizeRootRelativePath } from './handler-params.mjs';

export const MODEL_REGISTRY_SCHEMA = 'cai-model-registry-v1';

const KNOWN_CAPABILITIES = new Set(getKnownCapabilities());
const STATUSES = new Set(['AVAILABLE', 'UNAVAILABLE', 'UNKNOWN']);
export const COST_CLASSES = Object.freeze(['FREE', 'GIFTED', 'TRIAL', 'PAID', 'UNKNOWN']);
const COSTS = new Set(COST_CLASSES);
const ALLOWED_ENTRY_FIELDS = new Set([
  'provider', 'model_id', 'model_version', 'status', 'cost', 'context_limit', 'capabilities',
  // WS759 billing-safety fields (handoff-03): bắt buộc với GIFTED/TRIAL.
  'authorization_status', 'billing_risk', 'payment_method_required',
  'auto_charge_possible', 'terms_snapshot_sha256', 'quota_limit', 'quota_unit',
]);
const AUTHORIZATION_STATUSES = new Set(['AUTHORIZED', 'NOT_AUTHORIZED', 'UNKNOWN']);
const BILLING_RISKS = new Set(['NONE', 'LOW', 'MEDIUM', 'HIGH', 'UNKNOWN']);
const MAX_EVIDENCE_BYTES = 16 * 1024 * 1024;
const PROVIDER_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const MAX_CONTEXT_LIMIT = 1_000_000_000;

function err(errors, code, field, message) { errors.push({ code, field: field || null, message }); }
function sha256Hex(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function entryKey(provider, modelId, version) { return `${provider}/${modelId}@${version}`; }

function validateCapability(errors, raw, idx) {
  const field = `capabilities[${idx}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    err(errors, 'INVALID_TYPE', field, 'capability must be an object');
    return null;
  }
  for (const k of Object.keys(raw)) {
    if (!['name', 'verified', 'evidence'].includes(k)) err(errors, 'UNKNOWN_FIELD', `${field}.${k}`, `${k} is not part of the capability schema`);
  }
  let name = null;
  if (typeof raw.name !== 'string' || !raw.name.trim()) err(errors, 'MISSING_FIELD', `${field}.name`, 'capability name is required');
  else if (!KNOWN_CAPABILITIES.has(raw.name.trim())) err(errors, 'UNKNOWN_CAPABILITY', `${field}.name`, `unknown capability: ${raw.name}`);
  else name = raw.name.trim();
  if (typeof raw.verified !== 'boolean') err(errors, 'INVALID_TYPE', `${field}.verified`, 'verified must be a boolean');
  let evidence = null;
  if (raw.evidence !== undefined && raw.evidence !== null) {
    const ev = raw.evidence;
    if (typeof ev !== 'object' || Array.isArray(ev)) {
      err(errors, 'INVALID_TYPE', `${field}.evidence`, 'evidence must be an object');
    } else {
      for (const k of Object.keys(ev)) {
        if (!['path', 'sha256'].includes(k)) err(errors, 'UNKNOWN_FIELD', `${field}.evidence.${k}`, `${k} is not part of the evidence schema`);
      }
      let evPath = null;
      try { evPath = normalizeRootRelativePath(ev.path, `${field}.evidence.path`); }
      catch { err(errors, 'INVALID_VALUE', `${field}.evidence.path`, 'evidence path must be a root-relative POSIX path'); }
      const evSha = typeof ev.sha256 === 'string' ? ev.sha256.trim().toLowerCase() : null;
      if (!evSha || !SHA256_RE.test(evSha)) err(errors, 'INVALID_VALUE', `${field}.evidence.sha256`, 'evidence sha256 must be 64 hex characters');
      if (evPath && evSha) evidence = { path: evPath, sha256: evSha };
    }
  }
  // Evidence-based profile: claiming verification without evidence (or
  // evidence without the verified claim, which would be ambiguous) is
  // rejected rather than silently downgraded.
  if (raw.verified === true && !evidence) {
    err(errors, 'EVIDENCE_REQUIRED', `${field}.evidence`, 'a verified capability must carry evidence {path, sha256}');
  }
  if (raw.verified === false && evidence) {
    err(errors, 'EVIDENCE_WITHOUT_VERIFIED', `${field}.evidence`, 'evidence is only meaningful for a verified capability; set verified=true or drop the evidence');
  }
  return name ? { name, verified: raw.verified === true, evidence } : null;
}

export function validateModelEntry(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: [{ code: 'ENTRY_OBJECT_REQUIRED', field: null, message: 'model entry must be a JSON object' }], entry: null };
  }
  for (const k of Object.keys(input).sort()) {
    if (!ALLOWED_ENTRY_FIELDS.has(k)) err(errors, 'UNKNOWN_FIELD', k, `${k} is not part of the model registry schema`);
  }
  const provider = typeof input.provider === 'string' ? input.provider.trim() : null;
  if (!provider) err(errors, 'MISSING_FIELD', 'provider', 'provider is required');
  else if (!PROVIDER_RE.test(provider)) err(errors, 'INVALID_VALUE', 'provider', 'provider must be a lowercase token (letters/digits/underscore/hyphen, max 64)');
  const modelId = typeof input.model_id === 'string' ? input.model_id.trim() : null;
  if (!modelId) err(errors, 'MISSING_FIELD', 'model_id', 'model_id is required');
  else if (!MODEL_ID_RE.test(modelId)) err(errors, 'INVALID_VALUE', 'model_id', 'model_id must start alphanumeric and contain only letters/digits/dot/underscore/hyphen (max 128)');
  const version = typeof input.model_version === 'string' ? input.model_version.trim() : null;
  if (!version) err(errors, 'MISSING_FIELD', 'model_version', 'model_version is required (version identity is mandatory)');
  else if (!VERSION_RE.test(version)) err(errors, 'INVALID_VALUE', 'model_version', 'model_version must be a version token without spaces (max 64)');
  let status = null;
  if (typeof input.status !== 'string' || !STATUSES.has(input.status.trim().toUpperCase())) {
    err(errors, 'INVALID_VALUE', 'status', `status must be one of ${[...STATUSES].join(', ')}`);
  } else status = input.status.trim().toUpperCase();
  let cost = null;
  if (typeof input.cost !== 'string' || !COSTS.has(input.cost.trim().toUpperCase())) {
    err(errors, 'INVALID_VALUE', 'cost', `cost must be one of ${[...COSTS].join(', ')} (UNKNOWN is never assumed free)`);
  } else cost = input.cost.trim().toUpperCase();
  // WS759: trường billing an toàn; GIFTED/TRIAL thiếu bất kỳ bằng chứng
  // nào cũng invalid (không suy đoán miễn phí), FREE không bắt buộc
  // nhưng nếu khai thì phải hợp lệ và không mâu thuẫn ZERO-PAYMENT.
  const billing = {};
  if (input.authorization_status !== undefined) {
    const v = typeof input.authorization_status === 'string' ? input.authorization_status.trim().toUpperCase() : null;
    if (!AUTHORIZATION_STATUSES.has(v)) err(errors, 'INVALID_VALUE', 'authorization_status', `authorization_status must be one of ${[...AUTHORIZATION_STATUSES].join(', ')}`);
    else billing.authorization_status = v;
  }
  if (input.billing_risk !== undefined) {
    const v = typeof input.billing_risk === 'string' ? input.billing_risk.trim().toUpperCase() : null;
    if (!BILLING_RISKS.has(v)) err(errors, 'INVALID_VALUE', 'billing_risk', `billing_risk must be one of ${[...BILLING_RISKS].join(', ')}`);
    else billing.billing_risk = v;
  }
  for (const f of ['payment_method_required', 'auto_charge_possible']) {
    if (input[f] !== undefined) {
      if (typeof input[f] !== 'boolean') err(errors, 'INVALID_TYPE', f, `${f} must be a boolean`);
      else billing[f] = input[f];
    }
  }
  if (input.terms_snapshot_sha256 !== undefined) {
    const v = typeof input.terms_snapshot_sha256 === 'string' ? input.terms_snapshot_sha256.trim().toLowerCase() : null;
    if (!v || !SHA256_RE.test(v)) err(errors, 'INVALID_VALUE', 'terms_snapshot_sha256', 'terms_snapshot_sha256 must be 64 hex characters');
    else billing.terms_snapshot_sha256 = v;
  }
  if (input.quota_limit !== undefined) {
    if (!Number.isInteger(input.quota_limit) || input.quota_limit < 0 || input.quota_limit > 1_000_000_000) err(errors, 'INVALID_VALUE', 'quota_limit', 'quota_limit must be a non-negative integer');
    else billing.quota_limit = input.quota_limit;
  }
  if (input.quota_unit !== undefined) {
    const v = typeof input.quota_unit === 'string' ? input.quota_unit.trim() : null;
    if (!v || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(v)) err(errors, 'INVALID_VALUE', 'quota_unit', 'quota_unit must be a simple token');
    else billing.quota_unit = v;
  }
  if (cost === 'GIFTED' || cost === 'TRIAL') {
    if (billing.authorization_status !== 'AUTHORIZED') err(errors, 'BILLING_EVIDENCE_REQUIRED', 'authorization_status', `${cost} requires authorization_status=AUTHORIZED`);
    if (!['NONE', 'LOW'].includes(billing.billing_risk)) err(errors, 'BILLING_EVIDENCE_REQUIRED', 'billing_risk', `${cost} requires billing_risk NONE or LOW`);
    if (billing.payment_method_required !== false) err(errors, 'BILLING_EVIDENCE_REQUIRED', 'payment_method_required', `${cost} requires payment_method_required=false`);
    if (billing.auto_charge_possible !== false) err(errors, 'BILLING_EVIDENCE_REQUIRED', 'auto_charge_possible', `${cost} requires auto_charge_possible=false`);
    if (!billing.terms_snapshot_sha256) err(errors, 'BILLING_EVIDENCE_REQUIRED', 'terms_snapshot_sha256', `${cost} requires a terms/pricing snapshot hash`);
  }
  if ((cost === 'FREE' || cost === 'GIFTED' || cost === 'TRIAL')
    && (billing.payment_method_required === true || billing.auto_charge_possible === true)) {
    err(errors, 'BILLING_RISK_CONTRADICTION', 'cost', 'a zero-payment cost class cannot require a payment method or allow auto-charge');
  }
  let contextLimit = null;
  if (!Number.isInteger(input.context_limit) || input.context_limit < 1 || input.context_limit > MAX_CONTEXT_LIMIT) {
    err(errors, 'INVALID_VALUE', 'context_limit', `context_limit must be an integer between 1 and ${MAX_CONTEXT_LIMIT}`);
  } else contextLimit = input.context_limit;
  const capabilities = [];
  if (!Array.isArray(input.capabilities)) {
    err(errors, 'INVALID_TYPE', 'capabilities', 'capabilities must be an array');
  } else {
    const seen = new Set();
    input.capabilities.forEach((raw, i) => {
      const cap = validateCapability(errors, raw, i);
      if (!cap) return;
      if (seen.has(cap.name)) { err(errors, 'DUPLICATE_CAPABILITY', `capabilities[${i}].name`, `duplicate capability: ${cap.name}`); return; }
      seen.add(cap.name);
      capabilities.push(cap);
    });
  }
  if (errors.length > 0) return { ok: false, errors, entry: null };
  capabilities.sort((a, b) => a.name.localeCompare(b.name));
  const entry = {
    provider, model_id: modelId, model_version: version, status, cost,
    context_limit: contextLimit, capabilities, ...billing,
  };
  return { ok: true, errors: [], entry, key: entryKey(provider, modelId, version) };
}

// Canonical fingerprint of a normalized entry: changing version, cost,
// status or any capability/evidence changes the identity. Callers pin
// this to detect registry drift between planning and execution.
export function modelEntryFingerprint(entry) {
  const canonical = {
    provider: entry.provider, model_id: entry.model_id, model_version: entry.model_version,
    status: entry.status, cost: entry.cost, context_limit: entry.context_limit,
    authorization_status: entry.authorization_status ?? null,
    billing_risk: entry.billing_risk ?? null,
    payment_method_required: entry.payment_method_required ?? null,
    auto_charge_possible: entry.auto_charge_possible ?? null,
    terms_snapshot_sha256: entry.terms_snapshot_sha256 ?? null,
    quota_limit: entry.quota_limit ?? null, quota_unit: entry.quota_unit ?? null,
    capabilities: [...entry.capabilities].sort((a, b) => a.name.localeCompare(b.name)),
  };
  return sha256Hex(JSON.stringify(canonical));
}

export function createModelRegistry(entries = []) {
  const errors = [];
  if (!Array.isArray(entries)) {
    return { ok: false, errors: [{ code: 'INVALID_TYPE', field: 'models', message: 'models must be an array' }], registry: null };
  }
  const byKey = new Map();
  entries.forEach((raw, i) => {
    const v = validateModelEntry(raw);
    if (!v.ok) {
      for (const e of v.errors) errors.push({ ...e, field: e.field ? `models[${i}].${e.field}` : `models[${i}]` });
      return;
    }
    if (byKey.has(v.key)) {
      errors.push({ code: 'DUPLICATE_MODEL', field: `models[${i}]`, message: `duplicate model identity: ${v.key} (same provider+model_id+version)` });
      return;
    }
    byKey.set(v.key, { ...v.entry, key: v.key, fingerprint: modelEntryFingerprint(v.entry) });
  });
  if (errors.length > 0) return { ok: false, errors, registry: null };
  return { ok: true, errors: [], registry: { schema: MODEL_REGISTRY_SCHEMA, models: [...byKey.values()] } };
}

// Optionally recompute every declared evidence hash under evidenceRoot.
// Any missing/mismatched evidence file rejects the whole registry:
// a capability profile is only as good as its evidence.
export function verifyRegistryEvidence(registry, evidenceRoot) {
  const rootAbs = path.resolve(evidenceRoot);
  for (const entry of registry.models) {
    for (const cap of entry.capabilities) {
      if (!cap.verified || !cap.evidence) continue;
      const abs = path.join(rootAbs, cap.evidence.path);
      let actual = null;
      try {
        // WS759: symlink trỏ ra ngoài evidence root / file khổng lồ bị chặn.
        const real = fs.realpathSync(abs);
        const rel = path.relative(fs.realpathSync(rootAbs), real);
        const st = fs.statSync(real);
        if (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)
          && st.isFile() && st.size <= MAX_EVIDENCE_BYTES) actual = sha256Hex(fs.readFileSync(real));
      } catch { /* missing */ }
      if (actual === null) {
        return { ok: false, reason: 'EVIDENCE_FILE_NOT_FOUND', detail: { model: entry.key, capability: cap.name, path: cap.evidence.path } };
      }
      if (actual !== cap.evidence.sha256) {
        return { ok: false, reason: 'EVIDENCE_HASH_MISMATCH', detail: { model: entry.key, capability: cap.name, path: cap.evidence.path, claimed: cap.evidence.sha256, actual } };
      }
    }
  }
  return { ok: true };
}

export function loadModelRegistryFile(filePath, { evidenceRoot = null } = {}) {
  let raw;
  try {
    if (fs.statSync(filePath).size > 4 * 1024 * 1024) return { ok: false, errors: [{ code: 'REGISTRY_TOO_LARGE', field: null, message: 'registry file exceeds 4MB' }], registry: null };
    raw = fs.readFileSync(filePath, 'utf8');
  }
  catch (e) { return { ok: false, errors: [{ code: 'REGISTRY_UNREADABLE', field: null, message: String(e?.message || e).slice(0, 200) }], registry: null }; }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { return { ok: false, errors: [{ code: 'REGISTRY_INVALID_JSON', field: null, message: 'registry file is not valid JSON' }], registry: null }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.schema !== MODEL_REGISTRY_SCHEMA) {
    return { ok: false, errors: [{ code: 'REGISTRY_SCHEMA_INVALID', field: 'schema', message: `registry schema must be ${MODEL_REGISTRY_SCHEMA}` }], registry: null };
  }
  for (const k of Object.keys(parsed)) {
    if (!['schema', 'models'].includes(k)) {
      return { ok: false, errors: [{ code: 'UNKNOWN_FIELD', field: k, message: `${k} is not part of the registry schema` }], registry: null };
    }
  }
  const created = createModelRegistry(parsed.models);
  if (!created.ok) return created;
  if (evidenceRoot) {
    const ev = verifyRegistryEvidence(created.registry, evidenceRoot);
    if (!ev.ok) {
      return { ok: false, errors: [{ code: ev.reason, field: 'evidence', message: JSON.stringify(ev.detail) }], registry: null };
    }
  }
  return { ok: true, errors: [], registry: created.registry };
}

export function listModels(registry, { status = null, cost = null } = {}) {
  if (!registry || !Array.isArray(registry.models)) return [];
  return registry.models
    .filter((m) => (!status || m.status === String(status).toUpperCase()) && (!cost || m.cost === String(cost).toUpperCase()))
    .map((m) => ({ key: m.key, provider: m.provider, model_id: m.model_id, model_version: m.model_version, status: m.status, cost: m.cost, billing_risk: m.billing_risk ?? null, context_limit: m.context_limit, fingerprint: m.fingerprint }));
}

// Version identity is exact: a requested version must match the entry.
export function getModel(registry, { provider, modelId, modelVersion = null } = {}) {
  if (!registry || !Array.isArray(registry.models)) return { ok: false, reason: 'REGISTRY_INVALID' };
  const candidates = registry.models.filter((m) => m.provider === provider && m.model_id === modelId);
  if (candidates.length === 0) return { ok: false, reason: 'MODEL_NOT_FOUND' };
  if (modelVersion != null) {
    const hit = candidates.find((m) => m.model_version === modelVersion);
    if (!hit) {
      return { ok: false, reason: 'MODEL_VERSION_MISMATCH', detail: { requested: modelVersion, available: candidates.map((c) => c.model_version) } };
    }
    return { ok: true, model: hit };
  }
  if (candidates.length > 1) {
    return { ok: false, reason: 'MODEL_VERSION_AMBIGUOUS', detail: { available: candidates.map((c) => c.model_version) } };
  }
  return { ok: true, model: candidates[0] };
}

export function capabilityProfileOf(entry) {
  const verified = entry.capabilities.filter((c) => c.verified).map((c) => c.name).sort();
  const unverified = entry.capabilities.filter((c) => !c.verified).map((c) => c.name).sort();
  return {
    key: entry.key, fingerprint: entry.fingerprint,
    verified_capabilities: verified, unverified_capabilities: unverified,
    evidence: entry.capabilities.filter((c) => c.verified && c.evidence).map((c) => ({ capability: c.name, path: c.evidence.path, sha256: c.evidence.sha256 })),
  };
}

// Offline-first usability check for a task-like requirement. Reuses the
// existing capability validator against VERIFIED capabilities only.
// This never grants authorization; it only answers "could this model,
// on evidence, do this task if separately authorized?".
// WS665: multi-criteria selection over a registry-like model list.
// Ranking inputs are all evidence fields, never a single score:
// capability evidence for the task type, context fit, verified cost
// status, tool calling, benchmark reliability (clean pass rate from
// recorded history), latency, and privacy eligibility. Hosted models
// rank before local (local is last resort); models without clean
// evidence for the task's capabilities are never selected.
export function selectModelForTask(models, { taskType, requiredCapabilities = [], contextRequired = 0, privacySensitive = false, nowIso = null } = {}) {
  // WS673E: TASK_CAPS now also covers the WS641 classifier vocabulary
  // (DEBUGGING/PLANNING/REPOSITORY_ANALYSIS/CODE_REVIEW/DOCUMENTATION)
  // so a classifier task type can never produce an empty requirement
  // set (vacuously eligible). DEBUGGING uses the REPAIR capability set.
  const TASK_CAPS = { READ: ['read'], PLAN: ['read', 'report'], CODING: ['read', 'write', 'test'], REPAIR: ['write', 'test'], TESTING: ['read', 'test'], RESEARCH: ['read', 'report'], DEBUGGING: ['write', 'test'], PLANNING: ['read', 'report'], REPOSITORY_ANALYSIS: ['read', 'report'], CODE_REVIEW: ['read', 'report'], DOCUMENTATION: ['read', 'write', 'report'] };
  const CLEAN_TASK_ALIAS = { DEBUGGING: 'REPAIR', PLANNING: 'PLAN' };
  const taskUpper = String(taskType || '').toUpperCase();
  const need = requiredCapabilities.length ? requiredCapabilities : (TASK_CAPS[taskUpper] || []);
  const ranked = [];
  for (const m of models || []) {
    if (!m || typeof m !== 'object') {
      ranked.push({ ref: null, eligible: false, reasons: ['ENTRY_INVALID'], reliability: 0, isLocal: false, context_limit: null });
      continue;
    }
    const reasons = [];
    if (!need.length) reasons.push('UNKNOWN_TASK_TYPE');
    // WS673E: accept either registry shape's verified-capability list
    // (hosted benchmark evidence, or canonical WS640 capabilities[]
    // with verified=true). Unverified capabilities never count.
    const benchCaps = m.capability_evidence?.verified_capabilities_from_benchmark;
    const caps = new Set(
      Array.isArray(benchCaps) ? benchCaps
        : Array.isArray(m.verified_capabilities) ? m.verified_capabilities
          : Array.isArray(m.capabilities) ? m.capabilities.filter((c) => c && c.verified === true && typeof c.name === 'string').map((c) => c.name)
            : [],
    );
    if (need.some((c) => !caps.has(c))) { reasons.push('INSUFFICIENT_CAPABILITY_EVIDENCE'); }
    // WS666: task-specific evidence is not inherited across task types
    // (REPAIR does not inherit CODING, PLAN does not imply READ/CODING)
    // when the entry carries an explicit clean-task list.
    // WS673E: DEBUGGING/PLANNING alias to REPAIR/PLAN in that check.
    const cleanTasks = m.capability_evidence?.clean_tasks;
    const cleanTaskWanted = CLEAN_TASK_ALIAS[taskUpper] || taskUpper;
    if (Array.isArray(cleanTasks) && cleanTaskWanted && ['READ', 'PLAN', 'CODING', 'REPAIR'].includes(cleanTaskWanted) && !cleanTasks.includes(cleanTaskWanted)) {
      if (!reasons.includes('INSUFFICIENT_CAPABILITY_EVIDENCE')) reasons.push('INSUFFICIENT_CAPABILITY_EVIDENCE');
    }
    // WS666: expired evidence is not verified evidence.
    if (nowIso && m.evidence_at && Number.isInteger(m.stale_after_days)) {
      const expiry = Date.parse(m.evidence_at) + m.stale_after_days * 86400000;
      const now = Date.parse(nowIso);
      if (Number.isFinite(expiry) && Number.isFinite(now) && now > expiry) reasons.push('EVIDENCE_EXPIRED');
    }
    // WS673E: a missing/non-positive context_limit is CONTEXT_UNKNOWN,
    // never a pass at contextRequired=0 (cf. WS673A guard philosophy).
    const ctxRaw = Number(m.context_limit);
    const ctx = Number.isFinite(ctxRaw) && ctxRaw > 0 ? ctxRaw : 0;
    if (!ctx) reasons.push('CONTEXT_UNKNOWN');
    else if (contextRequired && ctx < contextRequired) reasons.push('CONTEXT_LIMIT_INSUFFICIENT');
    // WS673E: canonical WS640 entries (cost/status) are accepted as
    // verified-free only when cost=FREE and status=AVAILABLE; hosted
    // entries keep the cost_status gate. UNKNOWN/PAID never pass.
    const billingSafe = m.authorization_status === 'AUTHORIZED'
      && ['NONE', 'LOW'].includes(m.billing_risk)
      && m.payment_method_required === false && m.auto_charge_possible === false
      && typeof m.terms_snapshot_sha256 === 'string' && SHA256_RE.test(m.terms_snapshot_sha256);
    const costOk = ['FREE_TIER_VERIFIED', 'FREE_VERIFIED_LOCAL'].includes(m.cost_status)
      || (m.cost === 'FREE' && m.status === 'AVAILABLE')
      || ((m.cost === 'GIFTED' || m.cost === 'TRIAL') && m.status === 'AVAILABLE' && billingSafe);
    if (!costOk) reasons.push('COST_NOT_VERIFIED_FREE');
    if (m.status && m.status !== 'AVAILABLE') reasons.push(`MODEL_NOT_AVAILABLE:${m.status}`);
    if (m.tool_calling !== true && need.includes('write')) reasons.push('TOOL_CALLING_UNVERIFIED');
    if (privacySensitive && m.cost_evidence?.condition && /trial|improve our products/i.test(JSON.stringify(m.cost_evidence))) reasons.push('PRIVACY_CONDITION');
    if (privacySensitive && m.privacy_sensitive_ok === false) reasons.push('PRIVACY_CONDITION');
    const hist = m.benchmark_history || {};
    const reliability = hist.runs > 0 ? (hist.clean_passes || 0) / hist.runs : 0;
    const isLocal = m.cost_status === 'FREE_VERIFIED_LOCAL' || m.provider === 'llama-local' || m.deployment === 'local';
    ranked.push({
      ref: typeof m.ref === 'string' ? m.ref : (m.provider && m.model_id ? `${m.provider}/${m.model_id}` : m.ref),
      eligible: reasons.length === 0,
      reasons,
      reliability: Number(reliability.toFixed(3)),
      isLocal,
      context_limit: ctx || null,
    });
  }
  ranked.sort((a, b) =>
    (a.eligible === b.eligible ? 0 : a.eligible ? -1 : 1) ||
    (a.isLocal === b.isLocal ? 0 : a.isLocal ? 1 : -1) ||
    b.reliability - a.reliability ||
    String(a.ref).localeCompare(b.ref));
  return { selected: ranked.find((r) => r.eligible) || null, ranked, authorization: { granted: false, decision: 'NOT_GRANTED' } };
}

export function checkModelUsable(registry, { provider, modelId, modelVersion = null, task = {} } = {}) {
  const got = getModel(registry, { provider, modelId, modelVersion });
  if (!got.ok) return { ok: false, reasons: [got.reason], detail: got.detail ?? null };
  const entry = got.model;
  const reasons = [];
  if (entry.status !== 'AVAILABLE') reasons.push(`MODEL_NOT_AVAILABLE:${entry.status}`);
  if (entry.cost === 'PAID') reasons.push('MODEL_COST_PAID_OFFLINE_BLOCKED');
  else if (entry.cost === 'GIFTED' || entry.cost === 'TRIAL') {
    const safe = entry.authorization_status === 'AUTHORIZED'
      && ['NONE', 'LOW'].includes(entry.billing_risk)
      && entry.payment_method_required === false && entry.auto_charge_possible === false
      && typeof entry.terms_snapshot_sha256 === 'string';
    if (!safe) reasons.push('MODEL_COST_BILLING_EVIDENCE_MISSING');
  } else if (entry.cost !== 'FREE') reasons.push('MODEL_COST_UNKNOWN_BLOCKED');
  const profile = capabilityProfileOf(entry);
  const capCheck = validateCapabilityProfile(
    { required_capabilities: task.required_capabilities ?? [], task_class: task.task_class ?? null },
    { capabilities: profile.verified_capabilities },
  );
  reasons.push(...capCheck.reasons);
  return {
    ok: reasons.length === 0,
    reasons,
    model: { key: entry.key, fingerprint: entry.fingerprint, status: entry.status, cost: entry.cost, context_limit: entry.context_limit },
    profile,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'usability is not authorization; dispatch still requires the existing authorizeDispatch gate' },
  };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/model-registry.mjs --file <registry.json> [--list [--status AVAILABLE] [--cost FREE]] [--evidence-root <dir>]',
    '       node m0.5/project-control/model-registry.mjs --file <registry.json> --usable <provider/model_id[@version]> [--capability read,test] [--task-class LIGHT]',
    '  Offline-first registry: validates entries/evidence locally, calls no provider.',
    '  Exit 0 = ok, 1 = invalid/not usable, 2 = usage error.',
  ].join('\n'));
}
function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--help') || !get('--file')) { usage(); return argv.includes('--help') ? 0 : 2; }
  const loaded = loadModelRegistryFile(get('--file'), { evidenceRoot: get('--evidence-root') });
  if (!loaded.ok) {
    console.log(`MODEL_REGISTRY: BLOCKED ${loaded.errors.map((e) => `${e.code}:${e.field ?? ''} ${e.message}`).join('; ').slice(0, 400)}`);
    return 1;
  }
  if (argv.includes('--list')) {
    const rows = listModels(loaded.registry, { status: get('--status'), cost: get('--cost') });
    console.log(JSON.stringify(rows, null, 2));
    return 0;
  }
  const usableSpec = get('--usable');
  if (usableSpec) {
    const m = String(usableSpec).match(/^([^/@]+)\/([^/@]+)(?:@([^/@]+))?$/);
    if (!m) { usage(); return 2; }
    const caps = get('--capability') ? get('--capability').split(',').map((s) => s.trim()).filter(Boolean) : [];
    const res = checkModelUsable(loaded.registry, {
      provider: m[1], modelId: m[2], modelVersion: m[3] ?? null,
      task: { required_capabilities: caps, task_class: get('--task-class') },
    });
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  usage();
  return 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
