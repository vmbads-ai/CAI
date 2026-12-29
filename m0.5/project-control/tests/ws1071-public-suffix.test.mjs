// WS1071: hau to cong cong day du (PSL Mozilla, ngoai tuyen) cho
// kiem mien tu dang nhap/hop thu dang ky. Truoc day chi co tap hau
// to pho bien (WS1068): thieu private (github.io), wildcard/
// exception, hau to hiem; trang la hau to cong cong (co.uk) van
// duoc nhan lam trang dang nhap.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registrableDomain, publicSuffix, sameRegistrableDomain,
  PUBLIC_SUFFIX_META,
} from '../product-public-suffix.mjs';
import { extractEmailCode } from '../product-auto-login.mjs';
import { extractActivationLink } from '../product-signup-mailbox.mjs';
import { hostWithinSite, validateLoginRequest } from '../product-browser-login.mjs';

test('WS1071 du lieu PSL ghim nguon chinh thuc, MPL-2.0, gon', () => {
  assert.equal(PUBLIC_SUFFIX_META.sourceUrl,
    'https://publicsuffix.org/list/public_suffix_list.dat');
  assert.equal(PUBLIC_SUFFIX_META.license, 'MPL-2.0');
  assert.match(PUBLIC_SUFFIX_META.version, /^\d{4}-\d{2}-\d{2}/);
  assert.match(PUBLIC_SUFFIX_META.sourceSha256, /^[0-9a-f]{64}$/);
  assert.ok(PUBLIC_SUFFIX_META.ruleCount > 9000);
  assert.ok(PUBLIC_SUFFIX_META.wildcardCount > 0);
  assert.ok(PUBLIC_SUFFIX_META.exceptionCount > 0);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const size = fs.statSync(path.join(here, '..', 'product-public-suffix-data.mjs')).size;
  assert.ok(size < 120 * 1024, `du lieu PSL qua nang: ${size}`);
  const notices = fs.readFileSync(path.join(here, '..', '..', '..', 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /Public Suffix List/);
  assert.match(notices, /MPL-2\.0/);
});

test('WS1071 mien dang ky: co.uk, com.vn, github.io, mien con sau', () => {
  assert.equal(registrableDomain('www.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('login.example.com.vn'), 'example.com.vn');
  assert.equal(registrableDomain('foo.github.io'), 'foo.github.io');
  assert.equal(registrableDomain('www.foo.github.io'), 'foo.github.io');
  assert.equal(registrableDomain('a.b.c.d.example.com'), 'example.com');
  assert.equal(registrableDomain('example.com.'), 'example.com');
  assert.equal(publicSuffix('foo.github.io'), 'github.io');
  // Host chinh la hau to cong cong: khong phai mien dang ky duoc
  assert.equal(registrableDomain('co.uk'), null);
  assert.equal(registrableDomain('github.io'), null);
  assert.equal(registrableDomain('com.vn'), null);
  // Cuc bo giu nguyen cho kiem thu/trang may nha
  assert.equal(registrableDomain('localhost'), 'localhost');
  assert.equal(registrableDomain('127.0.0.1'), '127.0.0.1');
  assert.equal(registrableDomain('khong phai host'), null);
  assert.equal(registrableDomain(''), null);
});

test('WS1071 wildcard va exception PSL (*.kawasaki.jp, !city.kawasaki.jp)', () => {
  assert.equal(publicSuffix('a.kawasaki.jp'), 'a.kawasaki.jp');
  assert.equal(registrableDomain('a.kawasaki.jp'), null);
  assert.equal(registrableDomain('b.a.kawasaki.jp'), 'b.a.kawasaki.jp');
  assert.equal(publicSuffix('city.kawasaki.jp'), 'kawasaki.jp');
  assert.equal(registrableDomain('city.kawasaki.jp'), 'city.kawasaki.jp');
  assert.equal(registrableDomain('www.city.kawasaki.jp'), 'city.kawasaki.jp');
  assert.equal(sameRegistrableDomain('mail.city.kawasaki.jp', 'city.kawasaki.jp'), true);
  assert.equal(sameRegistrableDomain('b.a.kawasaki.jp', 'c.a.kawasaki.jp'), false);
});

test('WS1071 IDN/punycode cung mot mien dang ky', () => {
  assert.equal(registrableDomain('www.münchen.de'), 'xn--mnchen-3ya.de');
  assert.equal(registrableDomain('xn--mnchen-3ya.de'), 'xn--mnchen-3ya.de');
  assert.equal(sameRegistrableDomain('mail.münchen.de', 'xn--mnchen-3ya.de'), true);
  // Hau to IDN trong PSL (cong ty .cn) doi punycode khi sinh du lieu
  assert.equal(registrableDomain('sub.公司.cn'), 'sub.xn--55qx5d.cn');
});

test('WS1071 ma email: mien gia mao bi chan, dung mien dang ky moi nhan', () => {
  const mail = (from, site) => extractEmailCode({
    subject: 'Xac minh', body: 'Ma xac minh cua ban la 483920',
    from, site, receivedAt: Date.now(),
  });
  assert.equal(mail('no-reply@mail.example.co.uk', 'example.co.uk').ok, true);
  assert.equal(mail('no-reply@evil.co.uk', 'example.co.uk').reason, 'sender-mismatch');
  assert.equal(mail('no-reply@foo.github.io', 'foo.github.io').ok, true);
  assert.equal(mail('no-reply@bar.github.io', 'foo.github.io').reason, 'sender-mismatch');
  assert.equal(mail('no-reply@login-example.com.evil.com', 'example.com').reason,
    'sender-mismatch');
  assert.equal(mail('no-reply@example.com.evil.com', 'example.com').reason,
    'sender-mismatch');
  // Nguoi gui la hau to cong cong tran: fail-closed
  assert.equal(mail('no-reply@co.uk', 'example.co.uk').reason, 'sender-mismatch');
});

test('WS1071 link kich hoat + mien con: khac mien dang ky bi chan nhu cu', () => {
  assert.equal(extractActivationLink({
    body: 'Mo https://login.example.co.uk/verify?t=abc', site: 'example.co.uk',
  }).ok, true);
  assert.equal(extractActivationLink({
    body: 'Mo https://evil.co.uk/verify?t=abc', site: 'example.co.uk',
  }).reason, 'foreign-link-blocked');
  assert.equal(extractActivationLink({
    body: 'Mo https://example.co.uk.evil.com/verify?t=abc', site: 'example.co.uk',
  }).reason, 'foreign-link-blocked');
  assert.equal(extractActivationLink({
    body: 'Mo https://bar.github.io/verify?t=abc', site: 'foo.github.io',
  }).reason, 'foreign-link-blocked');
  // Trang dang ky la hau to cong cong tran: khong nhan link nao
  assert.equal(extractActivationLink({
    body: 'Mo https://foo.github.io/verify?t=abc', site: 'github.io',
  }).ok, false);
  assert.equal(hostWithinSite('login.foo.github.io', 'foo.github.io'), true);
  assert.equal(hostWithinSite('bar.github.io', 'foo.github.io'), false);
  assert.equal(hostWithinSite('foo.github.io', 'github.io'), false);
  assert.equal(hostWithinSite('login.example.com', 'example.com'), true);
});

test('WS1071 trang dang nhap la hau to cong cong thi dung, trang that di tiep', () => {
  assert.equal(validateLoginRequest({ url: 'https://foo.github.io/login' }).ok, true);
  assert.equal(validateLoginRequest({ url: 'https://example.co.uk/login' }).ok, true);
  const bad = validateLoginRequest({ url: 'https://github.io/login' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'public-suffix-site');
  assert.equal(validateLoginRequest({ url: 'https://co.uk/login' }).ok, false);
  assert.equal(validateLoginRequest({ url: 'http://127.0.0.1:8080/login' }).ok, true);
});
