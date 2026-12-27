// CAI client side: fetch catalog on app open + every 6h, verify, keep last
// good copy for rollback/offline. Selection: enabled no-signup routes first,
// ranked by score; candidates/deny are never routed automatically.
import { verifyCatalog } from './collector.mjs';

export const CATALOG_URL = 'https://raw.githubusercontent.com/vmbads-ai/cai-catalog/HEAD/catalog.json';
export const REFRESH_MS = 6 * 3600 * 1000;

export async function refreshCatalog({ url = CATALOG_URL, publicKeyPem, lastGood = null, fetchImpl = fetch, now = new Date() } = {}) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const catalog = await res.json();
    const check = verifyCatalog(catalog, publicKeyPem, { now, minVersion: lastGood?.version ?? 0 });
    if (!check.ok) return { catalog: lastGood, updated: false, reason: check.reason };
    return { catalog, updated: true, reason: 'ok' };
  } catch (err) {
    return { catalog: lastGood, updated: false, reason: `offline-or-error:${err.message || err}` };
  }
}

export function pickRoute(catalog, kind) {
  const enabled = (catalog?.entries ?? [])
    .filter((e) => e.status === 'enabled' && e.kind === kind && e.signup === 'none' && e.card === false)
    .sort((a, b) => b.score - a.score);
  return enabled[0] ?? null; // null => client falls back to local route
}
