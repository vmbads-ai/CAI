// WS912: OVH SDXL tao anh anonymous ban nguoi dung, cong cung
// ZERO-PAYMENT: chi model free duy nhat, khong auth, EOL tu tat.
import test from "node:test";
import assert from "node:assert/strict";
import { ovhAnonymousImage, OVH_IMAGE_MODEL, OVH_IMAGE_EOL_MS }
  from "../product-noreg-providers.mjs";

const PNG_B64 = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3])
  .toString("base64");

test("ws912 OVH SDXL: goi anh khong auth, PNG hop le, cost 0", async () => {
  let seen;
  const okFetch = async (url, opts) => {
    seen = { url, headers: opts.headers, body: JSON.parse(opts.body) };
    return { ok: true, status: 200,
      json: async () => ({ data: [{ b64_json: PNG_B64 }] }) };
  };
  const r = await ovhAnonymousImage({ prompt: "a red paper boat",
    fetchImpl: okFetch, now: Date.parse("2026-12-26T00:00:00Z") });
  assert.equal(r.ok, true);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.anonymous, true);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.model, OVH_IMAGE_MODEL);
  assert.ok(r.image_bytes > 8);
  assert.match(r.image_sha256, /^[0-9a-f]{64}$/);
  assert.equal(seen.headers.Authorization, undefined);
  assert.equal(seen.url,
    "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/images/generations");
  assert.equal(seen.body.model, "stable-diffusion-xl-base-v10");
  assert.equal(seen.body.n, 1);
});

test("ws912 OVH SDXL: model khac/private/secret/dai/EOL DENY truoc mang", async () => {
  const noFetch = async () => { throw new Error("must not fetch"); };
  for (const bad of [
    { prompt: "x", model: "Qwen3.8-27B" },
    { prompt: "x", model: "stable-diffusion-xl" },
    { prompt: "x", dataClass: "private" },
    { prompt: "x", dataClass: "secret" },
    { prompt: "x".repeat(951) },
    { prompt: "key " + ["sk","abcdefghijklmnop1234"].join("-") },
    { prompt: "x", now: OVH_IMAGE_EOL_MS },
    { prompt: "x", now: OVH_IMAGE_EOL_MS + 86400000 },
  ]) {
    const d = await ovhAnonymousImage({ fetchImpl: noFetch, ...bad });
    assert.equal(d.ok, false, JSON.stringify(bad).slice(0, 80));
    assert.equal(d.paid_fallback, false);
  }
});

test("ws912 OVH SDXL: 429/anh hong/cost>0 fail-closed khong paid", async () => {
  const now = Date.parse("2027-01-15T00:00:00Z");
  const r429 = await ovhAnonymousImage({ prompt: "x", now,
    fetchImpl: async () => ({ ok: false, status: 429,
      json: async () => ({}) }) });
  assert.equal(r429.ok, false);
  assert.equal(r429.reason, "OVH_RATE_LIMITED");
  const bad = await ovhAnonymousImage({ prompt: "x", now: now + 61000,
    fetchImpl: async () => ({ ok: true, status: 200,
      json: async () => ({ data: [{ b64_json:
        Buffer.from("notpng").toString("base64") }] }) }) });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "OVH_IMAGE_INVALID");
  const paid = await ovhAnonymousImage({ prompt: "x", now: now + 122000,
    fetchImpl: async () => ({ ok: true, status: 200,
      json: async () => ({ data: [{ b64_json: PNG_B64 }],
        usage: { cost: 0.01 } }) }) });
  assert.equal(paid.ok, false);
  assert.equal(paid.reason, "OVH_COST_NONZERO_DENIED");
});
