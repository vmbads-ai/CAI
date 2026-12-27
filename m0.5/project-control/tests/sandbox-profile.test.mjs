import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APPROVED_WRITABLE_DIR, buildBwrapArgs, validateSandboxPolicy } from '../sandbox-profile.mjs';

const sourceDir = process.cwd();

test('D3: approved writable dir is exact', () => {
  assert.equal(APPROVED_WRITABLE_DIR, '/tmp/cai-mvp-sandbox-test');
});

test('D3: rejects network not disabled', () => {
  const r = validateSandboxPolicy({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, network: 'enabled', sourceMode: 'ro' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'NETWORK_MUST_BE_DISABLED');
});

test('D3: rejects source not read-only', () => {
  const r = validateSandboxPolicy({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, network: 'disabled', sourceMode: 'rw' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SOURCE_MUST_BE_READ_ONLY');
});

test('D3: rejects non-approved writable dir', () => {
  const r = validateSandboxPolicy({ sourceDir, writableDir: '/tmp/not-approved', network: 'disabled', sourceMode: 'ro' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'WRITABLE_DIR_NOT_APPROVED');
});

test('D3: rejects missing source dir', () => {
  const r = validateSandboxPolicy({ sourceDir: '/nope/does-not-exist', writableDir: APPROVED_WRITABLE_DIR, network: 'disabled', sourceMode: 'ro' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SOURCE_DIR_MISSING');
});

test('D3: buildBwrapArgs is fail-closed when approved writable dir is missing', () => {
  const exists = fs.existsSync(APPROVED_WRITABLE_DIR);
  const r = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '/usr/bin/node', commandArgs: ['-e', 'void 0'] });
  if (!exists) {
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'WRITABLE_DIR_MISSING');
  } else {
    assert.equal(r.ok, true);
    assert.ok(r.args.includes('--unshare-net'));
    assert.ok(r.args.includes('--ro-bind'));
    assert.ok(r.args.includes('--bind'));
    assert.ok(r.args.includes('--die-with-parent'));
    assert.ok(r.args.includes('--new-session'));
  }
});

test('D3: when policy passes, args enforce no-net, ro source, system runtime binds, only approved writable bind', () => {
  if (!fs.existsSync(APPROVED_WRITABLE_DIR)) {
    // Cannot construct a passing policy without creating the dir (forbidden). Assert fail-closed instead.
    const r = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '/usr/bin/node', commandArgs: ['-e', 'void 0'] });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'WRITABLE_DIR_MISSING');
    return;
  }
  const r = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '/usr/bin/node', commandArgs: ['-e', 'void 0'] });
  assert.equal(r.ok, true);
  const args = r.args;
  assert.equal(args[0], '--unshare-net');
  assert.ok(args.includes('--die-with-parent'));
  assert.ok(args.includes('--new-session'));
  const roIdx = args.indexOf('--ro-bind');
  assert.equal(args[roIdx + 1], path.resolve(sourceDir));
  assert.equal(args[roIdx + 2], path.resolve(sourceDir));
  assert.ok(args.includes('/usr/lib'));
  assert.ok(args.includes('/lib64'));
  assert.ok(args.includes('/usr/bin/node'));
  const bindIdx = args.indexOf('--bind');
  assert.equal(args[bindIdx + 1], APPROVED_WRITABLE_DIR);
  assert.equal(args[bindIdx + 2], APPROVED_WRITABLE_DIR);
  // Exactly one writable --bind; read-only binds are source + minimal system runtime.
  assert.equal(args.filter(a => a === '--bind').length, 1);
  assert.ok(args.filter(a => a === '--ro-bind').length >= 3);
  assert.equal(args.at(-3), '/usr/bin/node');
  assert.deepEqual(args.slice(-2), ['-e', 'void 0']);
});

test('WS567: non-allowlisted system executable is rejected', () => {
  if (!fs.existsSync(APPROVED_WRITABLE_DIR)) return;
  const r = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '/usr/bin/true', commandArgs: [] });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'COMMAND_NOT_ALLOWLISTED');
});

test('WS567: overly broad sourceDir is rejected', () => {
  const r = validateSandboxPolicy({ sourceDir: '/', writableDir: APPROVED_WRITABLE_DIR, network: 'disabled', sourceMode: 'ro' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SOURCE_DIR_TOO_BROAD');
});

test('D3: rejects command missing', () => {
  if (!fs.existsSync(APPROVED_WRITABLE_DIR)) {
    const r = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '' });
    assert.equal(r.ok, false);
    // writable dir missing is fail-closed before command in this implementation
    assert.equal(r.reason, 'WRITABLE_DIR_MISSING');
    return;
  }
  const r = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'COMMAND_REQUIRED');
});
