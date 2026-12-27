// WS859: Voyage embedding/rerank FREE allowlist + gate truoc mang.
import test from 'node:test';
import assert from 'node:assert/strict';
import { voyageEmbed, voyageRerank, cosineSimilarity,
  VOYAGE_EMBEDDING_MODELS, VOYAGE_RERANK_MODELS, VOYAGE_INTERNAL_CAP_PER_MODEL }
  from '../product-voyage-embedding.mjs';
import { PROVIDER_ENV_REGISTRY, validateProviderEnvRegistry } from '../local-task-dispatch.mjs';

const envRef = (n) => ['{env:', n, '}'].join('');
const fakeFetch = (body) => async (url, opts) => {
  assert.equal(url.startsWith('https://api.voyageai.com/v1/'), true);
  assert.equal(opts.headers.Authorization.startsWith('Bearer '), true);
  return { ok: true, status: 200, json: async () => body };
};

test('ws859 registry Voyage FREE host api.voyageai.com, host la DENY', () => {
  assert.deepEqual({ ...PROVIDER_ENV_REGISTRY.VOYAGE_API_KEY },
    { provider: 'voyage', host: 'api.voyageai.com', cost_class: 'FREE' });
  const cfg = (baseURL) => ({ provider: { voyage: { options: { baseURL, apiKey: envRef('VOYAGE_API_KEY') } } } });
  assert.equal(validateProviderEnvRegistry({ envNames: ['VOYAGE_API_KEY'],
    models: ['voyage/voyage-4'], costClass: 'FREE', config: cfg('https://api.voyageai.com/v1') }).ok, true);
  assert.equal(validateProviderEnvRegistry({ envNames: ['VOYAGE_API_KEY'],
    models: ['voyage/voyage-4'], costClass: 'FREE', config: cfg('https://evil.example.com/v1') }).reason,
    'PROVIDER_CONFIG_HOST_MISMATCH');
});

test('ws859 embed allowlist: model cu/batch/private/secret/tran DENY khong goi mang', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('must not call'); };
  for (const model of ['voyage-3', 'voyage-code-2', 'voyage-multimodal-3', 'voyage-finance-2']) {
    assert.equal((await voyageEmbed({ texts: ['x'], model, apiKey: 'k', fetchFn })).reason, 'VOYAGE_MODEL_DENIED');
  }
  assert.equal((await voyageEmbed({ texts: ['x'], dataClass: 'private', apiKey: 'k', fetchFn })).reason,
    'VOYAGE_DATA_CLASS_DENIED');
  assert.equal((await voyageEmbed({ texts: ['sk-1234567890abcdefghij'], apiKey: 'k', fetchFn })).reason,
    'VOYAGE_SECRET_DENIED');
  assert.equal((await voyageEmbed({ texts: ['x'], apiKey: 'k', fetchFn,
    usedTokens: VOYAGE_INTERNAL_CAP_PER_MODEL })).reason, 'VOYAGE_FREE_CAP_REACHED');
  assert.equal((await voyageEmbed({ texts: ['x'], apiKey: '', fetchFn })).reason, 'VOYAGE_NO_KEY');
  assert.equal(calls, 0);
  assert.deepEqual([...VOYAGE_EMBEDDING_MODELS],
    ['voyage-4-large', 'voyage-4', 'voyage-4-lite', 'voyage-code-4']);
});

test('ws859 embed + rerank thanh cong cost 0, cosine verifier', async () => {
  const emb = await voyageEmbed({ texts: ['a', 'b'], apiKey: 'k',
    fetchFn: fakeFetch({ model: 'voyage-4', usage: { total_tokens: 7 },
      data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }) });
  assert.equal(emb.ok, true); assert.equal(emb.cost_usd, 0); assert.equal(emb.tokens, 7);
  assert.deepEqual(emb.embeddings, [[1, 0], [0, 1]]);
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  const rr = await voyageRerank({ query: 'q', documents: ['d0', 'd1'], apiKey: 'k',
    fetchFn: fakeFetch({ usage: { total_tokens: 9 },
      data: [{ index: 0, relevance_score: 0.2 }, { index: 1, relevance_score: 0.9 }] }) });
  assert.equal(rr.ok, true); assert.equal(rr.results[0].index, 1); assert.equal(rr.cost_usd, 0);
  assert.deepEqual([...VOYAGE_RERANK_MODELS], ['rerank-3', 'rerank-3-lite']);
  assert.equal((await voyageRerank({ query: 'q', documents: ['d'], model: 'rerank-2',
    apiKey: 'k', fetchFn: fakeFetch({}) })).reason, 'VOYAGE_MODEL_DENIED');
});
