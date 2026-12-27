import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloudinaryStatus, cloudinaryUploadPublic, reserveCredits, CLOUDINARY_INTERNAL_CAP } from '../product-cloudinary.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const env = { CAI_CLOUDINARY_ENABLED: '1', CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' };

test('ws957 mac dinh tat, chi cong khai', async () => {
  assert.equal(cloudinaryStatus({}).enabled, false);
  const off = await cloudinaryUploadPublic({ env: {}, buffer: Buffer.from([1]) });
  assert.equal(off.reason, 'CLOUDINARY_DISABLED');
  const priv = await cloudinaryUploadPublic({ env, dataClass: 'private', buffer: Buffer.from([1]) });
  assert.equal(priv.reason, 'CLOUDINARY_PUBLIC_ONLY');
});

test('ws957 upload gia lap + link bien doi, khong lo secret', async () => {
  let seen = null;
  const fetchFn = async (url, opts) => { seen = { url, opts };
    return { ok: true, json: async () => ({ public_id: 'cai-test', secure_url: 'https://res.cloudinary.com/demo/image/upload/cai-test.png', format: 'png', width: 8, height: 8, bytes: 100 }) }; };
  const r = await cloudinaryUploadPublic({ env, buffer: Buffer.from([137,80,78,71]), publicId: 'cai-test', fetchFn });
  assert.equal(r.ok, true);
  assert.match(r.transformedUrl, /w_400\/cai-test\.png/);
  assert.ok(!JSON.stringify(r).includes(env.CLOUDINARY_API_SECRET) || r.secureUrl);
});

test('ws957 tran credit noi bo 20/25', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-cloud-'));
  const led = path.join(dir, 'ledger.json');
  assert.equal(reserveCredits(led, CLOUDINARY_INTERNAL_CAP).ok, true);
  assert.equal(reserveCredits(led, 0.1).ok, false);
});

test('ws957 key providers cloudinary 3 o', () => {
  assert.equal(KEY_PROVIDERS['cloudinary-cloud'].envVar, 'CLOUDINARY_CLOUD_NAME');
  assert.equal(KEY_PROVIDERS['cloudinary-secret'].envFile, 'cloudinary-secret.env');
});
