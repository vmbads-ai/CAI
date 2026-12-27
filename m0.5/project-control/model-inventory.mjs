#!/usr/bin/env node
/**
 * WS644 Model Inventory (offline, local sources only).
 *
 * Builds a model inventory from sources already on this machine --
 * the OpenCode config (provider/model structure only), the
 * model-fallback plugin chain, and its learned runtime profiles --
 * WITHOUT any inference/provider API call and without reading any
 * credential material (provider settings/env values are never read).
 *
 * Evidence discipline (fail-closed, no guessing):
 * - A `:free`/`-free` name suffix is NOT cost evidence: cost stays
 *   UNKNOWN unless a local source actually declares it. The one
 *   locally verifiable FREE class is a local-runtime provider
 *   (llama-local in the OpenCode config: models served by a local
 *   server script, no API billing path), recorded with its source.
 * - Version/revision stays UNVERIFIED (null) unless a source states
 *   one; such rows cannot enter the WS640 registry (which requires
 *   an explicit version) -- that is intended, not a bug.
 * - Context/output limits prefer the config declaration, falling
 *   back to the plugin profile (labelled by source; the profile
 *   default of 64000 is marked as such when nothing was learned).
 * - Tool calling is only claimed when the config declares it.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const MODEL_INVENTORY_SCHEMA = 'cai-model-inventory-v1';
const LOCAL_FREE_PROVIDERS = new Set(['llama-local']);

function sha256Hex(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function shaFile(p) { return sha256Hex(fs.readFileSync(p)); }

// Minimal JSONC reader for the local OpenCode config shape: strips
// full-line comments and trailing commas, then JSON.parse. Only
// provider/model structure is ever extracted from the result.
export function parseLocalJsonc(text) {
  const noComments = String(text)
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n');
  const noTrailingCommas = noComments.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(noTrailingCommas);
}

function readJsonFile(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function buildModelInventory({ configPath, chainPath, profilesPath, checkedAt = null } = {}) {
  const errors = [];
  const read = (p, label) => {
    try { return label === 'config' ? parseLocalJsonc(fs.readFileSync(p, 'utf8')) : readJsonFile(p); }
    catch (e) { errors.push({ code: `${label.toUpperCase()}_UNREADABLE`, message: String(e?.message || e).slice(0, 200) }); return null; }
  };
  const config = configPath ? read(configPath, 'config') : null;
  const chain = chainPath ? read(chainPath, 'chain') : null;
  const profiles = profilesPath ? read(profilesPath, 'profiles') : null;
  if (errors.length > 0) return { ok: false, status: 'BLOCKED', errors, inventory: null };

  const rowsByRef = new Map();
  const ensure = (ref) => {
    if (!rowsByRef.has(ref)) {
      const i = ref.indexOf('/');
      rowsByRef.set(ref, {
        ref,
        provider: i > 0 ? ref.slice(0, i) : ref,
        model_id_raw: i > 0 ? ref.slice(i + 1) : ref,
        version: null,
        version_status: 'UNVERIFIED',
        cost_status: 'UNKNOWN',
        cost_source: null,
        context_limit: null,
        context_source: null,
        output_limit: null,
        quota: null,
        tool_calling: null,
        structured_output: null,
        coding_capability: 'UNVERIFIED',
        in_config: false,
        in_plugin_chain: [],
        runtime_profile: null,
        sources: [],
        checked_at: null,
        status: 'UNVERIFIED',
      });
    }
    return rowsByRef.get(ref);
  };

  // Source 1: OpenCode config provider/model structure (names +
  // declared limits/capabilities only; credential-bearing fields
  // such as settings/env are never accessed).
  const providers = (config && typeof config.providers === 'object' && config.providers) || {};
  for (const [providerId, pcfg] of Object.entries(providers)) {
    const models = (pcfg && typeof pcfg === 'object' && pcfg.models && typeof pcfg.models === 'object') ? pcfg.models : {};
    for (const [modelId, mcfg] of Object.entries(models)) {
      const row = ensure(`${providerId}/${modelId}`);
      row.in_config = true;
      row.sources.push('opencode-config');
      if (LOCAL_FREE_PROVIDERS.has(providerId)) {
        row.cost_status = 'FREE';
        row.cost_source = 'local-provider-config:local-runtime';
      }
      if (mcfg && typeof mcfg === 'object') {
        if (mcfg.limit && Number.isFinite(Number(mcfg.limit.context))) {
          row.context_limit = Number(mcfg.limit.context);
          row.context_source = 'opencode-config.limit.context';
        }
        if (mcfg.limit && Number.isFinite(Number(mcfg.limit.output))) {
          row.output_limit = Number(mcfg.limit.output);
        }
        if (mcfg.capabilities && typeof mcfg.capabilities === 'object') {
          if (typeof mcfg.capabilities.tools === 'boolean') row.tool_calling = mcfg.capabilities.tools;
        }
      }
      row.status = 'VERIFIED_LOCAL';
    }
  }

  // Source 2: plugin fallback chain membership (which refs the live
  // router actually considers, per tier).
  for (const tier of ['chain', 'overflow', 'bigContext']) {
    const refs = chain && Array.isArray(chain[tier]) ? chain[tier] : [];
    for (const ref of refs) {
      if (typeof ref !== 'string') continue;
      const row = ensure(ref);
      if (!row.in_plugin_chain.includes(tier)) row.in_plugin_chain.push(tier);
      if (!row.sources.includes('model-fallback-chain')) row.sources.push('model-fallback-chain');
    }
  }

  // Source 3: plugin learned runtime profiles (observed locally).
  const profs = profiles && typeof profiles === 'object' ? profiles.profiles : null;
  const profilesCheckedAt = profiles && typeof profiles.updatedAt === 'string' ? profiles.updatedAt : null;
  if (profs && typeof profs === 'object') {
    for (const [ref, p] of Object.entries(profs)) {
      if (!p || typeof p !== 'object') continue;
      const row = ensure(ref);
      row.sources.push('model-fallback-profiles');
      const learned = p.learned && typeof p.learned === 'object' && Object.keys(p.learned).length > 0;
      row.runtime_profile = {
        success: Number(p.success) || 0,
        failure: Number(p.failure) || 0,
        health_score: Number.isFinite(Number(p.healthScore)) ? Number(p.healthScore) : null,
        learned: Boolean(learned),
        context_tokens: Number.isFinite(Number(p.contextTokens)) ? Number(p.contextTokens) : null,
        max_output_tokens: Number.isFinite(Number(p.maxOutputTokens)) ? Number(p.maxOutputTokens) : null,
        quota_tokens_cap: p.quotaTokensCap ?? null,
        quota_calls_cap: p.quotaCallsCap ?? null,
        updated_at: typeof p.updatedAt === 'string' ? p.updatedAt : null,
      };
      if (row.context_limit === null && row.runtime_profile.context_tokens !== null) {
        row.context_limit = row.runtime_profile.context_tokens;
        row.context_source = learned ? 'model-fallback-profile.contextTokens (learned)' : 'model-fallback-profile.contextTokens (default, unlearned)';
      }
      if (row.output_limit === null && row.runtime_profile.max_output_tokens !== null) {
        row.output_limit = row.runtime_profile.max_output_tokens;
      }
      if (p.quotaTokensCap != null || p.quotaCallsCap != null) {
        row.quota = { tokens_cap: p.quotaTokensCap ?? null, calls_cap: p.quotaCallsCap ?? null, source: 'model-fallback-profile' };
      }
      if (row.checked_at === null && row.runtime_profile.updated_at) row.checked_at = row.runtime_profile.updated_at;
      if (row.in_config || row.in_plugin_chain.length > 0) row.status = 'VERIFIED_LOCAL';
    }
  }

  const rows = [...rowsByRef.values()].sort((a, b) => a.ref.localeCompare(b.ref));
  for (const row of rows) {
    if (row.checked_at === null) row.checked_at = checkedAt || profilesCheckedAt || null;
  }
  const freeRows = rows.filter((r) => r.cost_status === 'FREE');
  const inventory = {
    schema: MODEL_INVENTORY_SCHEMA,
    generated_at: checkedAt || profilesCheckedAt || null,
    sources: {
      config: configPath ? { path: path.basename(configPath), sha256: shaFile(configPath) } : null,
      chain: chainPath ? { path: path.basename(chainPath), sha256: shaFile(chainPath) } : null,
      profiles: profilesPath ? { path: path.basename(profilesPath), sha256: shaFile(profilesPath) } : null,
    },
    summary: {
      total: rows.length,
      free_verified_local: freeRows.length,
      free_refs: freeRows.map((r) => r.ref),
      unknown_cost: rows.filter((r) => r.cost_status === 'UNKNOWN').length,
      unverified_version: rows.filter((r) => r.version_status === 'UNVERIFIED').length,
      in_plugin_chain: rows.filter((r) => r.in_plugin_chain.length > 0).length,
    },
    rows,
  };
  return { ok: true, status: 'BUILT', inventory };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/model-inventory.mjs --out <inventory.json> [--config <opencode.jsonc>] [--chain <fallback-chain.json>] [--profiles <model-profiles.json>] [--checked-at <iso>]',
    '  Defaults read the local OpenCode config + model-fallback plugin files. Offline; reads no credentials; calls no provider.',
    '  Exit 0 = built, 1 = blocked, 2 = usage error.',
  ].join('\n'));
}
function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--help') || !get('--out')) { usage(); return argv.includes('--help') ? 0 : 2; }
  const home = process.env.HOME || '';
  const result = buildModelInventory({
    configPath: get('--config') || path.join(home, '.config/opencode/opencode.jsonc'),
    chainPath: get('--chain') || path.join(home, '.config/opencode/plugins/model-fallback/fallback-chain.json'),
    profilesPath: get('--profiles') || path.join(home, '.config/opencode/plugins/model-fallback/model-profiles.json'),
    checkedAt: get('--checked-at'),
  });
  if (!result.ok) {
    console.log(`MODEL_INVENTORY: BLOCKED ${result.errors.map((e) => e.code).join(',')}`);
    return 1;
  }
  const outAbs = path.resolve(get('--out'));
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.writeFileSync(outAbs, `${JSON.stringify(result.inventory, null, 2)}\n`);
  console.log(`MODEL_INVENTORY: BUILT rows=${result.inventory.summary.total} free_verified_local=${result.inventory.summary.free_verified_local} (written to ${get('--out')})`);
  return 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
