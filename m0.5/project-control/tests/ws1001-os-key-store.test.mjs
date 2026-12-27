// WS1001: kho khoa he dieu hanh (Secret Service) + lui file 600 trung thuc.
// Chi khoa gia canary, kho gia trong bo nho + phien keyring cach ly rieng
// (HOME tam, mat khau gia), don sach sau test. Khong dung khoa that.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  requestKeyEntry, submitKey, readKeyValue, deleteKeyEntry,
  revokeKeyEntry, rotateKeyEntry, keyStoragePolicy, keyStoreStatus,
} from '../product-key-entry.mjs';
import { probeKeyStore, storeSecret, lookupSecret, clearSecret } from '../product-key-store.mjs';

const CANARY = 'canary-ws1001-fake-key';
const FAKE_ENV = { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/ws1001-fake-bus' };

function fakeRunner(store = new Map()) {
  return (args, input) => {
    const provider = args[args.indexOf('provider') + 1];
    if (args[0] === 'store') { store.set(provider, input); return { status: 0, stdout: '' }; }
    if (args[0] === 'lookup') {
      return store.has(provider)
        ? { status: 0, stdout: store.get(provider) + '\n' }
        : { status: 1, stdout: '' };
    }
    if (args[0] === 'clear') { store.delete(provider); return { status: 0, stdout: '' }; }
    return { status: 1, stdout: '' };
  };
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ws1001-'));
}

test('WS1001 probe: khong DBus thi bao ro lui file, khong gia vo kho he thong', () => {
  const noDbus = probeKeyStore({ env: { PATH: process.env.PATH } });
  assert.equal(noDbus.available, false);
  assert.equal(noDbus.backend, 'file-0600');
  assert.equal(noDbus.reason, 'no-dbus-session');
  const st = keyStoreStatus({ env: { PATH: process.env.PATH } });
  assert.match(st.notice, /chưa vào kho hệ thống/);
  const pol = keyStoragePolicy();
  assert.equal(pol.storage, 'secret-service-preferred');
  assert.equal(pol.fallback, 'plain-file-0600');
});

test('WS1001 luu/doc/xoa qua kho he thong (kho gia): khong file env chua khoa', () => {
  const dir = tmpDir();
  const store = new Map();
  const runner = fakeRunner(store);
  try {
    const req = requestKeyEntry({ dir, provider: 'ws1001-canary' });
    const r = submitKey({
      dir, id: req.id, key: CANARY,
      keyStore: 'secret-service', keyStoreRunner: runner, env: FAKE_ENV,
    });
    assert.equal(r.ok, true);
    assert.equal(r.providers[0].backend, 'secret-service');
    assert.match(r.notice, /kho khóa hệ điều hành/);
    assert.equal(fs.existsSync(path.join(dir, 'ws1001-canary.env')), false);
    const marker = fs.readFileSync(path.join(dir, 'ws1001-canary.keystore.json'), 'utf8');
    assert.ok(!marker.includes(CANARY));
    assert.equal(fs.statSync(path.join(dir, 'ws1001-canary.keystore.json')).mode & 0o777, 0o600);

    const read = readKeyValue({ dir, provider: 'ws1001-canary', keyStoreRunner: runner, env: FAKE_ENV });
    assert.equal(read.ok, true);
    assert.equal(read.value, CANARY);
    assert.equal(read.backend, 'secret-service');

    const del = deleteKeyEntry({ dir, provider: 'ws1001-canary', keyStoreRunner: runner, env: FAKE_ENV });
    assert.equal(del.status, 'deleted');
    assert.equal(store.size, 0);
    assert.equal(fs.existsSync(path.join(dir, 'ws1001-canary.keystore.json')), false);
    assert.equal(readKeyValue({ dir, provider: 'ws1001-canary', keyStoreRunner: runner, env: FAKE_ENV }).ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS1001 che do bat buoc kho ma kho loi: khong luu gi, giu nguyen cu', () => {
  const dir = tmpDir();
  try {
    const req = requestKeyEntry({ dir, provider: 'ws1001-canary' });
    const r = submitKey({
      dir, id: req.id, key: CANARY,
      keyStore: 'secret-service', env: { PATH: process.env.PATH },
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'KEY_STORE_UNAVAILABLE');
    assert.equal(fs.existsSync(path.join(dir, 'ws1001-canary.env')), false);
    const rot = rotateKeyEntry({
      dir, provider: 'ws1001-canary', key: CANARY,
      keyStore: 'secret-service', env: { PATH: process.env.PATH },
    });
    assert.equal(rot.ok, false);
    assert.equal(rot.reason, 'KEY_STORE_UNAVAILABLE');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS1001 auto kho loi thi lui file 600 va bao ro chua vao kho he thong', () => {
  // Thu muc ngoai /tmp de che do auto that su thu kho he thong truoc.
  const dir = fs.mkdtempSync(path.join(process.cwd(), '.ws1001-auto-'));
  try {
    const req = requestKeyEntry({ dir, provider: 'ws1001-canary' });
    const r = submitKey({ dir, id: req.id, key: CANARY, env: { PATH: process.env.PATH } });
    assert.equal(r.ok, true);
    assert.equal(r.providers[0].backend, 'file-0600');
    assert.match(r.notice, /chưa vào kho khóa hệ điều hành/);
    assert.equal(fs.statSync(path.join(dir, 'ws1001-canary.env')).mode & 0o777, 0o600);
    const read = readKeyValue({ dir, provider: 'ws1001-canary', env: { PATH: process.env.PATH } });
    assert.equal(read.value, CANARY);
    assert.equal(read.backend, 'file-0600');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS1001 thu muc tam auto chi dung file, khong dung kho khoa that cua may', () => {
  const dir = tmpDir();
  const store = new Map();
  try {
    const req = requestKeyEntry({ dir, provider: 'ws1001-canary' });
    const r = submitKey({ dir, id: req.id, key: CANARY, keyStoreRunner: fakeRunner(store), env: FAKE_ENV });
    assert.equal(r.ok, true);
    assert.equal(r.providers[0].backend, 'file-0600');
    assert.equal(store.size, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS1001 doi/thu hoi khoa trong kho he thong', () => {
  const dir = tmpDir();
  const store = new Map();
  const runner = fakeRunner(store);
  try {
    const rot = rotateKeyEntry({
      dir, provider: 'ws1001-canary', key: CANARY,
      keyStore: 'secret-service', keyStoreRunner: runner, env: FAKE_ENV,
    });
    assert.equal(rot.ok, true);
    assert.equal(rot.backend, 'secret-service');
    assert.equal(store.get('ws1001-canary'), CANARY);
    const rev = revokeKeyEntry({ dir, provider: 'ws1001-canary', keyStoreRunner: runner, env: FAKE_ENV });
    assert.equal(rev.ok, true);
    assert.equal(store.size, 0);
    assert.equal(readKeyValue({ dir, provider: 'ws1001-canary', keyStoreRunner: runner, env: FAKE_ENV }).reason, 'KEY_REVOKED');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS1001 kho he thong that trong phien cach ly: ghi/doc/xoa khoa gia', (t) => {
  for (const bin of ['/usr/bin/secret-tool', '/usr/bin/gnome-keyring-daemon', '/usr/bin/dbus-run-session']) {
    if (!fs.existsSync(bin)) { t.skip(`thieu ${bin}`); return; }
  }
  const home = tmpDir();
  fs.mkdirSync(path.join(home, 'run'), { mode: 0o700 });
  const storeModule = fileURLToPath(new URL('../product-key-store.mjs', import.meta.url));
  const child = `
    import { execFileSync } from 'node:child_process';
    import { storeSecret, lookupSecret, clearSecret } from ${JSON.stringify(storeModule)};
    execFileSync('/usr/bin/gnome-keyring-daemon', ['--unlock', '--components=secrets'],
      { input: 'ws1001-fake-unlock-pw', stdio: ['pipe', 'ignore', 'ignore'] });
    const canary = 'canary-ws1001-isolated-fake';
    const stored = storeSecret({ provider: 'ws1001-canary', value: canary });
    const back = lookupSecret({ provider: 'ws1001-canary' });
    const cleared = clearSecret({ provider: 'ws1001-canary' });
    const after = lookupSecret({ provider: 'ws1001-canary' });
    console.log(JSON.stringify({
      stored: stored.ok, backend: stored.backend,
      match: back.ok && back.value === canary,
      cleared: cleared.ok, gone: !after.ok,
    }));
  `;
  try {
    const r = spawnSync('/usr/bin/dbus-run-session', ['--', process.execPath, '--input-type=module', '-e', child], {
      encoding: 'utf8', timeout: 40000,
      env: {
        ...process.env, HOME: home,
        XDG_DATA_HOME: path.join(home, '.local/share'),
        XDG_RUNTIME_DIR: path.join(home, 'run'),
      },
    });
    assert.equal(r.status, 0, `phien cach ly loi: ${String(r.stderr).slice(-400)}`);
    const out = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.deepEqual(out, { stored: true, backend: 'secret-service', match: true, cleared: true, gone: true });
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
