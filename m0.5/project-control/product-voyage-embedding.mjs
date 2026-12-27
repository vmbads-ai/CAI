// WS859: Voyage AI embedding/rerank FREE (200M token free/model hien
// hanh, khong the thanh toan tren tai khoan Ethan). Chi model trong
// allowlist; model cu/Batch/multimodal/finance/law DENY truoc khi goi
// mang (khong co free token, co the tinh tien). Host co dinh
// api.voyageai.com, key chi tu env local, khong log key. Chi du lieu
// cong khai/da loc. Tran noi bo 190M token/model (duoi 200M free):
// cham tran thi DENY, khong paid fallback/top-up/gia han.
export const VOYAGE_HOST = 'api.voyageai.com';
export const VOYAGE_EMBEDDING_MODELS = Object.freeze([
  'voyage-4-large', 'voyage-4', 'voyage-4-lite', 'voyage-code-4',
]);
export const VOYAGE_RERANK_MODELS = Object.freeze(['rerank-3', 'rerank-3-lite']);
export const VOYAGE_FREE_TOKENS_PER_MODEL = 200_000_000;
export const VOYAGE_INTERNAL_CAP_PER_MODEL = 190_000_000;
const SECRET_RE = /(sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

function gate({ model, models, texts, dataClass, apiKey, usedTokens }) {
  if (!models.includes(model)) return { ok: false, reason: 'VOYAGE_MODEL_DENIED', model };
  if (!['public', 'filtered'].includes(dataClass)) return { ok: false, reason: 'VOYAGE_DATA_CLASS_DENIED' };
  if (!apiKey) return { ok: false, reason: 'VOYAGE_NO_KEY' };
  if (!Array.isArray(texts) || !texts.length || texts.some((t) => typeof t !== 'string' || !t.trim())) {
    return { ok: false, reason: 'VOYAGE_INPUT_INVALID' };
  }
  if (texts.some((t) => SECRET_RE.test(t))) return { ok: false, reason: 'VOYAGE_SECRET_DENIED' };
  if (Number(usedTokens || 0) >= VOYAGE_INTERNAL_CAP_PER_MODEL) {
    return { ok: false, reason: 'VOYAGE_FREE_CAP_REACHED', model };
  }
  return { ok: true };
}

async function callVoyage(path, payload, { apiKey, fetchFn = fetch, timeoutMs = 30000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(`https://${VOYAGE_HOST}/v1/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, reason: 'VOYAGE_HTTP_ERROR', status: res.status };
    const tokens = Number(data?.usage?.total_tokens || 0);
    return { ok: true, status: res.status, data, tokens, cost_usd: 0, cost_class: 'FREE' };
  } catch {
    return { ok: false, reason: 'VOYAGE_NETWORK_ERROR' };
  } finally { clearTimeout(timer); }
}

export async function voyageEmbed({ texts, model = 'voyage-4', inputType = 'document',
  dataClass = 'public', apiKey = process.env.VOYAGE_API_KEY, usedTokens = 0, fetchFn } = {}) {
  const g = gate({ model, models: VOYAGE_EMBEDDING_MODELS, texts, dataClass, apiKey, usedTokens });
  if (!g.ok) return g;
  if (!['document', 'query'].includes(inputType)) return { ok: false, reason: 'VOYAGE_INPUT_INVALID' };
  const r = await callVoyage('embeddings', { input: texts, model, input_type: inputType }, { apiKey, fetchFn });
  if (!r.ok) return r;
  const embeddings = [...(r.data.data || [])].sort((a, b) => a.index - b.index).map((d) => d.embedding);
  if (embeddings.length !== texts.length || embeddings.some((e) => !Array.isArray(e) || !e.length)) {
    return { ok: false, reason: 'VOYAGE_RESPONSE_INVALID' };
  }
  return { ok: true, model, embeddings, dims: embeddings[0].length, tokens: r.tokens,
    cost_usd: 0, cost_class: 'FREE', status: r.status };
}

export async function voyageRerank({ query, documents, model = 'rerank-3',
  dataClass = 'public', apiKey = process.env.VOYAGE_API_KEY, usedTokens = 0, fetchFn } = {}) {
  const texts = [query, ...(Array.isArray(documents) ? documents : [])];
  const g = gate({ model, models: VOYAGE_RERANK_MODELS, texts, dataClass, apiKey, usedTokens });
  if (!g.ok) return g;
  const r = await callVoyage('rerank', { query, documents, model }, { apiKey, fetchFn });
  if (!r.ok) return r;
  const results = [...(r.data.data || [])]
    .map((d) => ({ index: d.index, relevance_score: d.relevance_score }))
    .sort((a, b) => b.relevance_score - a.relevance_score);
  if (!results.length) return { ok: false, reason: 'VOYAGE_RESPONSE_INVALID' };
  return { ok: true, model, results, tokens: r.tokens, cost_usd: 0, cost_class: 'FREE', status: r.status };
}

export function cosineSimilarity(a, b) {
  let dot = 0; let na = 0; let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
