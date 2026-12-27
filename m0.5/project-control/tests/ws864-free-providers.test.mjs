// WS864: 5 provider free/trial (SambaNova/Tavily/Cohere/Exa/Jina)
// registry + gate ZERO-PAYMENT truoc mang, fetch gia, khong key that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FREE_PROVIDER_CATALOG, sambanovaChat, tavilySearch, cohereEmbed,
  cohereRerank, exaSearch, jinaEmbed, jinaRerank } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY, validateProviderEnvRegistry,
  pruneExpiredTrialProviders } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// WS866: 5 provider Edison P0 can xac nhan payment + ledger reserve.
const LEDGER = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ws864-')), 'quota');
const P0 = { paymentStateConfirmed: true, ledgerPath: LEDGER, ledgerInit: true };

const envRef = (n) => ['{env:', n, '}'].join('');
const EXPECT = {
  sambanova: ['SAMBANOVA_API_KEY', 'api.sambanova.ai', 'FREE'],
  tavily: ['TAVILY_API_KEY', 'api.tavily.com', 'FREE'],
  cohere: ['COHERE_API_KEY', 'api.cohere.com', 'TRIAL'],
  exa: ['EXA_API_KEY', 'api.exa.ai', 'GIFTED'], // WS866 Edison P0
  jina: ['JINA_API_KEY', 'api.jina.ai', 'GIFTED'],
};

test('ws864 registry + catalog + hop nhap key khop nhau, host la/het han DENY', () => {
  for (const [provider, [envVar, host, cost]] of Object.entries(EXPECT)) {
    const reg = PROVIDER_ENV_REGISTRY[envVar];
    assert.equal(reg.provider, provider);
    assert.equal(reg.host, host);
    assert.equal(reg.cost_class, cost);
    assert.ok(Date.parse(reg.trial_expires_at) > Date.parse('2026-12-25T00:00:00+07:00'));
    const cat = FREE_PROVIDER_CATALOG[provider];
    assert.equal(cat.envVar, envVar);
    assert.equal(cat.host, host);
    assert.equal(cat.cost_class, cost);
    assert.equal(cat.recheck_by, reg.trial_expires_at);
    assert.equal(KEY_PROVIDERS[provider].envVar, envVar);
    const cfg = (baseURL) => ({ provider: { [provider]: { options: { baseURL, apiKey: envRef(envVar) } } } });
    assert.equal(validateProviderEnvRegistry({ envNames: [envVar],
      models: [`${provider}/x`], costClass: cost,
      config: cfg(`https://${host}/v1`) }).ok, true, provider);
    assert.equal(validateProviderEnvRegistry({ envNames: [envVar],
      models: [`${provider}/x`], costClass: cost,
      config: cfg('https://evil.example.com/v1') }).reason,
      'PROVIDER_CONFIG_HOST_MISMATCH', provider);
    assert.equal(validateProviderEnvRegistry({ envNames: [envVar],
      models: [`${provider}/x`], costClass: cost,
      config: cfg(`https://${host}/v1`),
      nowMs: Date.parse(reg.trial_expires_at) + 1 }).reason, 'TRIAL_EXPIRED', provider);
  }
  const cfg = { provider: { jina: { options: {} }, voyage: { options: {} } },
    model: 'jina/jina-reranker-v3.5' };
  const pruned = pruneExpiredTrialProviders(cfg, Date.parse('2027-03-26T00:00:00+07:00'));
  assert.deepEqual(pruned.removed, ['jina']);
  assert.ok(pruned.config.provider.voyage);
});

test('ws864 DENY truoc mang: private/secret/paid/model la/tran/het han, 0 call', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('must not call'); };
  const msg = [{ role: 'user', content: 'ke hoach cong khai' }];
  assert.equal((await sambanovaChat({ messages: msg, model: 'Meta-Llama-3.3-70B-Instruct', apiKey: 'k', ...P0, fetchFn })).reason, 'SAMBANOVA_MODEL_DENIED');
  assert.equal((await sambanovaChat({ messages: msg, purpose: 'code', apiKey: 'k', ...P0, fetchFn })).reason, 'SAMBANOVA_PURPOSE_DENIED');
  assert.equal((await sambanovaChat({ messages: msg, usedRequestsToday: 16, apiKey: 'k', ...P0, fetchFn })).reason, 'SAMBANOVA_FREE_CAP_REACHED');
  assert.equal((await sambanovaChat({ messages: msg, dataClass: 'private', apiKey: 'k', ...P0, fetchFn })).reason, 'SAMBANOVA_DATA_CLASS_DENIED');
  assert.equal((await tavilySearch({ query: 'x', searchDepth: 'advanced', apiKey: 'k', ...P0, fetchFn })).reason, 'TAVILY_DEPTH_DENIED');
  assert.equal((await tavilySearch({ query: 'x', usedCreditsThisMonth: 800, apiKey: 'k', ...P0, fetchFn })).reason, 'TAVILY_FREE_CAP_REACHED');
  assert.equal((await tavilySearch({ query: 'x', payAsYouGo: true, apiKey: 'k', ...P0, fetchFn })).reason, 'TAVILY_PAID_DENIED');
  assert.equal((await cohereEmbed({ texts: ['x'], model: 'embed-english-v3.0', apiKey: 'k', ...P0, fetchFn })).reason, 'COHERE_MODEL_DENIED');
  assert.equal((await cohereEmbed({ texts: ['x'], use: 'production', apiKey: 'k', ...P0, fetchFn })).reason, 'COHERE_USE_DENIED');
  assert.equal((await cohereRerank({ query: 'q', documents: ['d'], usedCallsThisMonth: 800, apiKey: 'k', ...P0, fetchFn })).reason, 'COHERE_FREE_CAP_REACHED');
  assert.equal((await exaSearch({ query: 'x', type: 'deep', apiKey: 'k', ...P0, fetchFn })).reason, 'EXA_TYPE_DENIED');
  assert.equal((await exaSearch({ query: 'x', usedSearchesThisMonth: 2000, apiKey: 'k', ...P0, fetchFn })).reason, 'EXA_FREE_CAP_REACHED');
  assert.equal((await jinaEmbed({ texts: ['x'], model: 'jina-embeddings-v3', apiKey: 'k', ...P0, fetchFn })).reason, 'JINA_MODEL_DENIED');
  assert.equal((await jinaRerank({ query: 'q', documents: ['d'], usedTokens: 9_500_000, apiKey: 'k', ...P0, fetchFn })).reason, 'JINA_FREE_CAP_REACHED');
  assert.equal((await jinaEmbed({ texts: ['x'], autoTopUp: true, apiKey: 'k', ...P0, fetchFn })).reason, 'JINA_PAID_DENIED');
  const secret = ['sk-', 'a'.repeat(20)].join('');
  assert.equal((await exaSearch({ query: secret, apiKey: 'k', ...P0, fetchFn })).reason, 'EXA_SECRET_DENIED');
  assert.equal((await tavilySearch({ query: 'x', apiKey: '', ...P0, fetchFn })).reason, 'TAVILY_NO_KEY');
  assert.equal((await sambanovaChat({ messages: msg, apiKey: 'k', ...P0, fetchFn,
    now: Date.parse('2027-02-24T00:00:00+07:00') })).reason, 'SAMBANOVA_RECHECK_EXPIRED');
  assert.equal(calls, 0);
});

test('ws864 thanh cong fetch gia: host co dinh, cost 0, dung hinh dang tung provider', async () => {
  const seen = [];
  const mk = (body) => async (url, opts) => {
    seen.push([url, opts]);
    return { ok: true, status: 200, json: async () => body };
  };
  const chat = await sambanovaChat({ messages: [{ role: 'user', content: 'review cong khai' }],
    model: 'gemma-4-31B-it', purpose: 'review', apiKey: 'k', ...P0,
    fetchFn: mk({ choices: [{ message: { content: 'ok' } }], usage: { total_tokens: 9 } }) });
  assert.equal(chat.ok, true); assert.equal(chat.cost_usd, 0); assert.equal(chat.content, 'ok');
  const tav = await tavilySearch({ query: 'linux', apiKey: 'k', ...P0,
    fetchFn: mk({ results: [{ title: 't', url: 'https://example.com', content: 'c', score: 0.9 }] }) });
  assert.equal(tav.ok, true); assert.equal(tav.credits, 1);
  const emb = await cohereEmbed({ texts: ['a', 'b'], apiKey: 'k', ...P0,
    fetchFn: mk({ embeddings: { float: [[1, 0], [0, 1]] } }) });
  assert.equal(emb.ok, true); assert.equal(emb.dims, 2); assert.equal(emb.cost_class, 'TRIAL');
  const rr = await cohereRerank({ query: 'q', documents: ['d0', 'd1'], apiKey: 'k', ...P0,
    fetchFn: mk({ results: [{ index: 1, relevance_score: 0.9 }] }) });
  assert.equal(rr.results[0].index, 1);
  const exa = await exaSearch({ query: 'linux', apiKey: 'k', ...P0,
    fetchFn: mk({ results: [{ title: 't', url: 'https://example.com', highlights: ['h'] }] }) });
  assert.equal(exa.ok, true);
  const je = await jinaEmbed({ texts: ['a'], apiKey: 'k', ...P0,
    fetchFn: mk({ data: [{ index: 0, embedding: [0.1, 0.2] }], usage: { total_tokens: 3 } }) });
  assert.equal(je.ok, true); assert.equal(je.cost_class, 'GIFTED');
  const jr = await jinaRerank({ query: 'q', documents: ['d0', 'd1'], apiKey: 'k', ...P0,
    fetchFn: mk({ results: [{ index: 0, relevance_score: 0.2 },
      { index: 1, relevance_score: 0.8 }], usage: { total_tokens: 4 } }) });
  assert.equal(jr.results[0].index, 1);
  assert.deepEqual(seen.map(([u]) => u), [
    'https://api.sambanova.ai/v1/chat/completions',
    'https://api.tavily.com/search',
    'https://api.cohere.com/v2/embed',
    'https://api.cohere.com/v2/rerank',
    'https://api.exa.ai/search',
    'https://api.jina.ai/v1/embeddings',
    'https://api.jina.ai/v1/rerank',
  ]);
  assert.equal(seen[4][1].headers['x-api-key'], 'k');
  assert.equal(JSON.parse(seen[1][1].body).search_depth, 'basic');
  assert.equal(JSON.parse(seen[4][1].body).type, 'lite');
});
