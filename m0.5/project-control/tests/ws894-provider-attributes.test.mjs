// WS894: thuoc tinh provider/model + hoc tu so lieu that +
// loc cung truoc/xep hang mem sau + chia se opt-in mac dinh tat.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTRIBUTE_FIELDS, providerAttributes, recordObservation,
  learnedAttributes, rankProviders, buildSharePreview,
} from '../product-provider-attributes.mjs';

const NOW = Date.parse('2026-12-25T21:00:00+07:00');
const at = (h) => new Date(NOW - h * 3600e3).toISOString();

test('WS894 backfill catalog that, khong bia so', () => {
  const rows = providerAttributes();
  assert.ok(rows.length >= 11);
  for (const r of rows) {
    for (const f of ATTRIBUTE_FIELDS) assert.ok(f in r.attributes, f);
    assert.equal(r.attributes.data_class, 'public-filtered');
    assert.equal(r.attributes.context_tokens, 'unknown');
  }
  const zai = rows.find((r) => r.provider === 'zai');
  assert.equal(zai.attributes.kind, 'chat');
  assert.equal(zai.attributes.cost_class, 'FREE');
  const steel = rows.find((r) => r.provider === 'steel');
  assert.equal(steel.attributes.kind, 'scrape');
  assert.equal(steel.attributes.cost_class, 'GIFTED');
  assert.equal(rows.find((r) => r.provider === 'cohere')
    .attributes.commercial_use, 'prototype-only');
});

test('WS894 hoc tu quan sat: tin cay/decay/suspect/quota', () => {
  let s = {};
  for (let i = 0; i < 25; i += 1) {
    s = recordObservation(s, { provider: 'zai',
      model: 'glm-4.5-flash', task: 'plan', ok: i < 23,
      latency_ms: 800, tool_ok: true, cost_usd: 0, at: at(1) });
  }
  s = recordObservation(s, { provider: 'zai',
    model: 'glm-4.5-flash', task: 'plan', ok: false,
    quota_hit: true, at: at(1) });
  const l = learnedAttributes(s, 'zai', 'glm-4.5-flash', NOW);
  assert.equal(l.sample_count, 26);
  assert.equal(l.trusted, true);
  assert.equal(l.success_rate, 0.92);
  assert.equal(l.latency_ms_avg, 800);
  assert.ok(l.quota_hit_rate > 0);
  assert.equal(l.suspect, false);
  // Cu 120 ngay: decay ha tin cay, khong con trusted.
  const old = learnedAttributes(s, 'zai', 'glm-4.5-flash',
    NOW + 120 * 86400e3);
  assert.equal(old.trusted, false);
  assert.ok(old.confidence < l.confidence / 3);
  // Chi phi >0 tren provider FREE: suspect, cong cung khong doi.
  const s2 = recordObservation(s, { provider: 'zai',
    model: 'glm-4.5-flash', ok: true, cost_usd: 0.01, at: at(0) });
  assert.equal(learnedAttributes(s2, 'zai', 'glm-4.5-flash', NOW)
    .suspect, true);
  // Tran prompt hoc tu loi tu choi that (mau OVH 1000 ky tu).
  const s3 = recordObservation({}, { provider: 'zai',
    model: 'glm-4.7-flash', ok: false, prompt_chars: 1000,
    prompt_rejected_too_long: true, at: at(0) });
  assert.equal(learnedAttributes(s3, 'zai', 'glm-4.7-flash', NOW)
    .prompt_cap_chars, 1000);
});

test('WS894 loc cung thang xep hang mem, giai thich loi thuong', () => {
  let s = {};
  for (let i = 0; i < 25; i += 1) {
    s = recordObservation(s, { provider: 'sambanova',
      model: 'gpt-oss-120b', task: 'plan', ok: true,
      latency_ms: 500, cost_usd: 0, at: at(1) });
  }
  const r = rankProviders({ task: { kind: 'chat',
    data_class: 'public' }, learned: s, now: NOW });
  assert.equal(r.chosen.provider, 'sambanova');
  assert.match(r.chosen.explanation, /thanh cong 100%/);
  assert.ok(r.excluded.some((x) => x.provider === 'steel'
    && /khong dung loai viec/.test(x.explanation)));
  // Du lieu private: tat ca bi cong cung chan, hoc tot cung khong mo.
  const priv = rankProviders({ task: { kind: 'chat',
    data_class: 'private' }, learned: s, now: NOW });
  assert.equal(priv.chosen, null);
  assert.ok(priv.excluded.every((x) => /cong khai/.test(x.explanation)
    || /khong dung loai/.test(x.explanation)
    || /chi phi/.test(x.explanation)));
  // Qua han kiem tra lai: tam tat du FREE.
  const late = rankProviders({ task: { kind: 'chat' },
    learned: s, now: Date.parse('2027-06-01T00:00:00+07:00') });
  assert.equal(late.chosen, null);
});

test('WS894 chia se opt-in mac dinh tat, xem truoc an danh', () => {
  let s = {};
  for (let i = 0; i < 30; i += 1) {
    s = recordObservation(s, { provider: 'zai',
      model: 'glm-4.5-flash', task: 'plan', ok: true,
      latency_ms: 800, cost_usd: 0, at: at(2) });
  }
  assert.equal(buildSharePreview(s).enabled, false);
  assert.equal(buildSharePreview(s, { optIn: false })
    .entries.length, 0);
  const p = buildSharePreview(s, { optIn: true, now: NOW });
  assert.equal(p.enabled, true);
  assert.equal(p.entries.length, 1);
  const e = p.entries[0];
  assert.equal(e.latency_bucket, '<1s');
  assert.equal(e.success_bucket, '>=90%');
  assert.match(e.week, /^\d{4}-\d{2}-\d{2}$/);
  const blob = JSON.stringify(p);
  for (const bad of ['prompt"', 'api_key', 'ip', 'user', 'T21:']) {
    assert.ok(!blob.toLowerCase().includes(bad), bad);
  }
  // It mau: khong vao ban tong hop.
  const few = recordObservation({}, { provider: 'zai',
    model: 'glm-4.7-flash', ok: true, at: at(0) });
  assert.equal(buildSharePreview(few, { optIn: true, now: NOW })
    .entries.length, 0);
});
