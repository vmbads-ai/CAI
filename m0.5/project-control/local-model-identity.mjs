#!/usr/bin/env node
/**
 * WS645 Local Model Identity & Operational Pinning (offline, read-only audit).
 *
 * Establishes immutable identity for locally configured models from
 * evidence on disk only:
 * - alias/tag (config key, script MODEL_ID) -- mutable, NEVER treated
 *   as a version;
 * - artifact digest (SHA-256 recomputed over the model file; for
 *   content-addressed blob stores the filename digest must match) --
 *   immutable, used as the revision token `sha256-<first16>`;
 * - runtime version (llama-server binary) -- recorded separately and
 *   NEVER used as a model version;
 * - declared limits/capabilities from the local OpenCode config.
 *
 * Outputs (CLI --out-dir): identities audit, a WS640 registry with an
 * entry per identity-verified model (no task capabilities claimed --
 * capabilities stay empty rather than inferred), explicit pins with
 * the WS644-verified local FREE cost_source, and one identity
 * evidence record per model. Starts no runtime, downloads nothing,
 * calls no inference, touches no network.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseLocalJsonc } from './model-inventory.mjs';
import { fingerprintSharedEntry } from './shared-model-core.mjs';

export const LOCAL_IDENTITY_SCHEMA = 'cai-local-model-identities-v1';
export const LOCAL_FREE_COST_SOURCE = 'local-provider-config:local-runtime';

export function parseRuntimeProfiles(scriptText) {
  const text = String(scriptText);
  const varOf = (name) => {
    const m = text.match(new RegExp(`^${name}="([^"]+)"`, 'm'));
    return m ? m[1] : null;
  };
  const dirs = {
    MODELS_DIR: varOf('MODELS_DIR'),
    JAN_MODELS_DIR: varOf('JAN_MODELS_DIR'),
  };
  const profiles = [];
  const caseRe = /^\s{2}([A-Za-z0-9_.-]+)\)\s*\n\s*MODEL_FILE="([^"]+)"\s*\n\s*MODEL_ID="([^"]+)"/gm;
  let m;
  while ((m = caseRe.exec(text)) !== null) {
    const [, profile, fileExpr, modelId] = m;
    let filePath = fileExpr;
    for (const [varName, dir] of Object.entries(dirs)) {
      if (dir && fileExpr.startsWith(`$${varName}/`)) {
        filePath = path.join(dir.replace('$HOME', process.env.HOME || ''), fileExpr.slice(varName.length + 2));
      }
    }
    profiles.push({ profile, model_file_expr: fileExpr, model_file: filePath, runtime_model_id: modelId });
  }
  return { dirs, profiles };
}

export async function sha256FileStreaming(filePath) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => { bytes += chunk.length; hash.update(chunk); });
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return { sha256: hash.digest('hex'), bytes };
}

export function versionTokenForDigest(digest) {
  // Immutable revision token derived from the verified artifact
  // digest. This is an artifact revision, NOT an upstream release
  // version; callers must keep that distinction visible.
  return `sha256-${String(digest).slice(0, 16)}`;
}

export async function buildLocalIdentityAudit({
  configPath, scriptPath, providerId = 'llama-local', checkedAt = null,
} = {}) {
  const errors = [];
  let config = null;
  let scriptText = null;
  try { config = parseLocalJsonc(fs.readFileSync(configPath, 'utf8')); }
  catch (e) { errors.push({ code: 'CONFIG_UNREADABLE', message: String(e?.message || e).slice(0, 200) }); }
  try { scriptText = fs.readFileSync(scriptPath, 'utf8'); }
  catch (e) { errors.push({ code: 'SCRIPT_UNREADABLE', message: String(e?.message || e).slice(0, 200) }); }
  if (errors.length) return { ok: false, status: 'BLOCKED', errors, audit: null };

  const providerCfg = config?.providers?.[providerId] || {};
  const configModels = (providerCfg.models && typeof providerCfg.models === 'object') ? providerCfg.models : {};
  const { profiles } = parseRuntimeProfiles(scriptText);
  const byRuntimeId = new Map(profiles.map((p) => [p.runtime_model_id, p]));
  const byProfile = new Map(profiles.map((p) => [p.profile, p]));

  const identities = [];
  for (const [modelKey, mcfg] of Object.entries(configModels)) {
    const cfg = (mcfg && typeof mcfg === 'object') ? mcfg : {};
    const runtimeModelId = typeof cfg.modelID === 'string' ? cfg.modelID : modelKey;
    const profile = byRuntimeId.get(runtimeModelId) || byProfile.get(modelKey) || null;
    const base = {
      ref: `${providerId}/${modelKey}`,
      provider: providerId,
      model_id: modelKey,
      alias: { config_key: modelKey, config_modelID: cfg.modelID ?? null, runtime_model_id: profile?.runtime_model_id ?? null, profile: profile?.profile ?? null },
      display_name: typeof cfg.name === 'string' ? cfg.name : null,
      context_limit: Number.isFinite(Number(cfg.limit?.context)) ? Number(cfg.limit.context) : null,
      output_limit: Number.isFinite(Number(cfg.limit?.output)) ? Number(cfg.limit.output) : null,
      tool_calling_declared: typeof cfg.capabilities?.tools === 'boolean' ? cfg.capabilities.tools : null,
      input_modalities: Array.isArray(cfg.capabilities?.input) ? cfg.capabilities.input : null,
      cost_status: 'FREE',
      cost_source: LOCAL_FREE_COST_SOURCE,
      version: null,
      version_status: 'UNVERIFIED',
      classification: 'UNVERIFIED',
      artifact: null,
      checked_at: checkedAt,
    };
    if (!profile) {
      identities.push({ ...base, missing: 'no runtime profile in local launcher script' });
      continue;
    }
    let digestInfo = null;
    try { digestInfo = await sha256FileStreaming(profile.model_file); }
    catch (e) {
      identities.push({ ...base, missing: `artifact unreadable: ${String(e?.message || e).slice(0, 160)}` });
      continue;
    }
    const blobName = path.basename(profile.model_file);
    const blobDigest = blobName.startsWith('sha256-') ? blobName.slice('sha256-'.length) : null;
    const digestMatchesName = blobDigest ? blobDigest === digestInfo.sha256 : null;
    identities.push({
      ...base,
      version: versionTokenForDigest(digestInfo.sha256),
      version_status: 'VERIFIED_ARTIFACT_DIGEST',
      version_basis: 'recomputed sha256 over artifact file (immutable artifact revision; not an upstream release version)',
      classification: digestMatchesName === false ? 'UNVERIFIED' : 'IMMUTABLE_IDENTITY_VERIFIED',
      artifact: {
        path: profile.model_file,
        sha256: digestInfo.sha256,
        bytes: digestInfo.bytes,
        blob_name_digest: blobDigest,
        digest_matches_blob_name: digestMatchesName,
        runtime_version_note: 'llama-server runtime version is tracked separately and never used as model version',
      },
    });
  }

  identities.sort((a, b) => a.ref.localeCompare(b.ref));
  const audit = {
    schema: LOCAL_IDENTITY_SCHEMA,
    checked_at: checkedAt,
    provider: providerId,
    sources: {
      config: { path: path.basename(configPath) },
      launcher_script: { path: path.basename(scriptPath) },
    },
    summary: {
      total: identities.length,
      immutable_identity_verified: identities.filter((i) => i.classification === 'IMMUTABLE_IDENTITY_VERIFIED').length,
      unverified: identities.filter((i) => i.classification !== 'IMMUTABLE_IDENTITY_VERIFIED').length,
    },
    identities,
  };
  return { ok: true, status: 'BUILT', audit };
}

// WS640 entries for identity-verified models only. The single
// verified capability claimed is `read`, grounded in the identity
// evidence record (artifact digest + config-declared text input):
// it verifies the model exists as pinned and declares text input --
// it does NOT claim task competence beyond that. Write/test/report
// stay unclaimed, so these entries alone cannot satisfy heavy or
// light representative routes downstream.
export function identitiesToRegistryEntries(audit, evidenceShaByRef = {}) {
  return audit.identities
    .filter((i) => i.classification === 'IMMUTABLE_IDENTITY_VERIFIED')
    .map((i) => {
      const capabilities = [];
      const evSha = evidenceShaByRef[i.ref];
      if (evSha && i.evidence_file) {
        capabilities.push({ name: 'read', verified: true, evidence: { path: i.evidence_file, sha256: evSha } });
      }
      return {
        provider: i.provider,
        model_id: i.model_id,
        model_version: i.version,
        status: 'AVAILABLE',
        cost: i.cost_status,
        context_limit: i.context_limit,
        capabilities,
      };
    });
}

export function identitiesToPins(audit, entriesByKey) {
  const pins = [];
  for (const i of audit.identities) {
    if (i.classification !== 'IMMUTABLE_IDENTITY_VERIFIED') continue;
    const entry = entriesByKey.get(`${i.provider}/${i.model_id}@${i.version}`);
    if (!entry) continue;
    pins.push({
      ref: i.ref, provider: i.provider, model_id: i.model_id, model_version: i.version,
      fingerprint: fingerprintSharedEntry(entry), cost_source: i.cost_source,
    });
  }
  return pins;
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/local-model-identity.mjs --out-dir <dir> [--config <opencode.jsonc>] [--script <start_llama_server.sh>] [--checked-at <iso>]',
    '  Read-only audit + artifact generation. Hashes model files locally; starts nothing, downloads nothing.',
    '  Writes: identities.json, operational-registry.json, operational-pins.json, evidence/<model>.identity.json',
    '  Exit 0 = built, 1 = blocked, 2 = usage error.',
  ].join('\n'));
}
async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--help') || !get('--out-dir')) { usage(); return argv.includes('--help') ? 0 : 2; }
  const home = process.env.HOME || '';
  const result = await buildLocalIdentityAudit({
    configPath: get('--config') || path.join(home, '.config/opencode/opencode.jsonc'),
    scriptPath: get('--script') || path.join(home, 'linux-setup/cai-work-436-benchmark/start_llama_server.sh'),
    checkedAt: get('--checked-at'),
  });
  if (!result.ok) {
    console.log(`LOCAL_MODEL_IDENTITY: BLOCKED ${result.errors.map((e) => e.code).join(',')}`);
    return 1;
  }
  const outDir = path.resolve(get('--out-dir'));
  const evidenceDir = path.join(outDir, 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const evidenceShaByRef = {};
  for (const identity of result.audit.identities) {
    const name = `${identity.provider}-${identity.model_id}.identity.json`;
    identity.evidence_file = `evidence/${name}`;
    const content = `${JSON.stringify(identity, null, 2)}\n`;
    fs.writeFileSync(path.join(evidenceDir, name), content);
    evidenceShaByRef[identity.ref] = crypto.createHash('sha256').update(content).digest('hex');
  }
  const entries = identitiesToRegistryEntries(result.audit, evidenceShaByRef);
  const byKey = new Map(entries.map((e) => [`${e.provider}/${e.model_id}@${e.model_version}`, e]));
  const pins = identitiesToPins(result.audit, byKey);
  fs.writeFileSync(path.join(outDir, 'local-model-identities.json'), `${JSON.stringify(result.audit, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'operational-registry.json'), `${JSON.stringify({ schema: 'cai-model-registry-v1', models: entries }, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'operational-pins.json'), `${JSON.stringify({ pins }, null, 2)}\n`);
  console.log(`LOCAL_MODEL_IDENTITY: BUILT verified=${result.audit.summary.immutable_identity_verified}/${result.audit.summary.total} (written to ${get('--out-dir')})`);
  return 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
