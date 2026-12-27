import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {
  APPROVED_SYSTEM_EXECUTABLES,
  APPROVED_WRITABLE_DIR,
  SYSTEM_RUNTIME_BINDS,
  buildBwrapArgs,
  runSandboxedCommand,
} from '../sandbox-profile.mjs';

// WS567 (CAI-GRANT-P2-WS567-SANDBOX-SYSTEM-BINDS): repo-scoped sourceDir must
// work with only minimal read-only system runtime binds. No real
// OpenCode/provider binary is spawned in this file.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// WS615: the two tests below approve the REAL /usr/bin/opencode binary;
// buildBwrapArgs fail-closes with SYSTEM_RUNTIME_MISSING where it is absent
// (hosted CI runners). Skip transparently there — never fake-pass — while
// the canonical checkout (binary present) keeps the full strict assertions.
// The fake-executable spawn tests below need only env+node and always run.
const OPENCODE_AVAILABLE = (() => {
  try { fs.accessSync('/usr/bin/opencode', fs.constants.X_OK); return true; } catch { return false; }
})();
const OPENCODE_SKIP_REASON = 'WS615_SKIP_OPENCODE_PRESENT: /usr/bin/opencode not present on this host (hosted CI); approval assertions run where OpenCode is installed';

function makeFake(dir) {
  const fake = path.join(dir, 'fake.mjs');
  fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
import net from 'node:net';
const mode = process.env.WS567_MODE || 'run';
if (mode === 'timeout') {
  await new Promise((resolve) => setTimeout(resolve, 5000));
}
const pkg = fs.readFileSync('package.json', 'utf8');
console.log('REPO_READ:' + (pkg.length > 0 ? 'OK' : 'EMPTY'));
fs.writeFileSync(process.env.WS567_OUT, 'writable-ok');
console.log('WRITABLE_OK');
try {
  fs.writeFileSync('m0.5/project-control/.ws567-should-not-write', 'x');
  console.log('REPO_WRITE:UNEXPECTED_OK');
} catch {
  console.log('REPO_WRITE:BLOCKED');
}
try {
  fs.writeFileSync('/tmp/ws567-host-escape.txt', 'x');
  console.log('TMP_WRITE:OK_TMPFS');
} catch {
  console.log('TMP_WRITE:BLOCKED');
}
try {
  fs.readFileSync('/etc/passwd', 'utf8');
  console.log('HOST_ETC:UNEXPECTED_OK');
} catch {
  console.log('HOST_ETC:BLOCKED');
}
try {
  fs.readFileSync('/home/user/.config/opencode/opencode.jsonc', 'utf8');
  console.log('HOST_HOME_CONFIG:UNEXPECTED_OK');
} catch {
  console.log('HOST_HOME_CONFIG:BLOCKED');
}
await new Promise((resolve) => {
  const socket = net.connect({ host: '1.1.1.1', port: 53 });
  const done = (label) => { console.log(label); try { socket.destroy(); } catch {} resolve(); };
  socket.setTimeout(800, () => done('NETWORK:BLOCKED'));
  socket.once('connect', () => done('NETWORK:UNEXPECTED_OK'));
  socket.once('error', () => done('NETWORK:BLOCKED'));
});
console.log('FAKE_OK');
`);
  fs.chmodSync(fake, 0o755);
  return fake;
}

test('WS567 buildBwrapArgs binds only minimal system runtime and approves executable', (t) => {
  if (!OPENCODE_AVAILABLE) { t.skip(OPENCODE_SKIP_REASON); return; }
  const r = buildBwrapArgs({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: '/usr/bin/opencode',
    commandArgs: ['--version'],
  });
  assert.equal(r.ok, true);
  assert.equal(r.command, '/usr/bin/opencode');
  // WS613 (F1): bind list now includes /lib for merged-usr runners; the
  // exact-list assertion stays strict (no arbitrary binds allowed).
  assert.deepEqual(SYSTEM_RUNTIME_BINDS.map(b => b.source), ['/usr/lib', '/usr/lib64', '/lib']);
  const flat = r.args.join(' ');
  assert.match(flat, /--ro-bind \/usr\/lib \/usr\/lib/);
  assert.match(flat, /--ro-bind \/usr\/lib64 \/lib64/);
  assert.match(flat, /--ro-bind \/lib \/lib/);
  assert.match(flat, /--ro-bind \/usr\/bin\/opencode \/usr\/bin\/opencode/);
  assert.equal(r.args.filter(a => a === '--bind').length, 1);
  assert.ok(r.args.includes('--unshare-net'));
  assert.deepEqual(APPROVED_SYSTEM_EXECUTABLES, ['/usr/bin/node', '/usr/bin/env', '/usr/bin/opencode']);
});

test('WS567 non-allowlisted executables and broad source dirs are rejected', () => {
  for (const command of ['/usr/bin/true', 'true', '/bin/sh', '/etc/passwd']) {
    const r = buildBwrapArgs({ sourceDir: ROOT, writableDir: APPROVED_WRITABLE_DIR, command, commandArgs: [] });
    assert.equal(r.ok, false, command);
    assert.equal(r.reason, 'COMMAND_NOT_ALLOWLISTED', command);
  }
  for (const sourceDir of ['/', '/home', '/usr', '/etc']) {
    const r = buildBwrapArgs({ sourceDir, writableDir: APPROVED_WRITABLE_DIR, command: '/usr/bin/node', commandArgs: ['-e', 'void 0'] });
    assert.equal(r.ok, false, sourceDir);
    assert.equal(r.reason, 'SOURCE_DIR_TOO_BROAD', sourceDir);
  }
});

test('WS567 repo-scoped fake executable runs, writes only writableDir, and cannot escape', async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws567-fixture-'));
  const out = path.join(APPROVED_WRITABLE_DIR, `ws567-out-${process.pid}-${Date.now()}.txt`);
  const fake = makeFake(dir);
  try {
    const r = runSandboxedCommand({
      sourceDir: ROOT,
      writableDir: APPROVED_WRITABLE_DIR,
      command: fake,
      commandArgs: [],
      timeoutMs: 10000,
      env: {
        PATH: process.env.PATH || '/usr/bin:/bin',
        WS567_MODE: 'run',
        WS567_OUT: out,
      },
    });
    assert.equal(r.ok, true, r.stderr || JSON.stringify(r));
    assert.match(r.stdout, /REPO_READ:OK/);
    assert.match(r.stdout, /WRITABLE_OK/);
    assert.match(r.stdout, /REPO_WRITE:BLOCKED/);
    assert.match(r.stdout, /HOST_ETC:BLOCKED/);
    assert.match(r.stdout, /HOST_HOME_CONFIG:BLOCKED/);
    assert.match(r.stdout, /NETWORK:BLOCKED/);
    assert.match(r.stdout, /FAKE_OK/);
    assert.equal(fs.readFileSync(out, 'utf8'), 'writable-ok');
    assert.equal(fs.existsSync(path.join(ROOT, 'm0.5/project-control/.ws567-should-not-write')), false);
    assert.equal(fs.existsSync('/tmp/ws567-host-escape.txt'), false);
  } finally {
    try { fs.unlinkSync(out); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS567 timeout fails closed and non-allowlisted command never spawns fake', async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws567-fixture-'));
  const out = path.join(APPROVED_WRITABLE_DIR, `ws567-timeout-${process.pid}-${Date.now()}.txt`);
  const fake = makeFake(dir);
  try {
    const timed = runSandboxedCommand({
      sourceDir: ROOT,
      writableDir: APPROVED_WRITABLE_DIR,
      command: fake,
      commandArgs: [],
      timeoutMs: 300,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', WS567_MODE: 'timeout', WS567_OUT: out },
    });
    assert.equal(timed.ok, false);
    assert.equal(fs.existsSync(out), false);

    const marker = path.join(dir, 'spawned.txt');
    const denied = runSandboxedCommand({
      sourceDir: ROOT,
      writableDir: APPROVED_WRITABLE_DIR,
      command: '/usr/bin/true',
      commandArgs: [fake],
      timeoutMs: 3000,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', WS567_MODE: 'run', WS567_OUT: marker },
    });
    assert.equal(denied.ok, false);
    assert.equal(fs.existsSync(marker), false);
  } finally {
    try { fs.unlinkSync(out); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS567 bare approved command resolves into the sandbox', (t) => {
  if (!OPENCODE_AVAILABLE) { t.skip(OPENCODE_SKIP_REASON); return; }
  const r = buildBwrapArgs({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: 'opencode',
    commandArgs: ['--version'],
  });
  assert.equal(r.ok, true);
  assert.equal(r.args.at(-2), '/usr/bin/opencode');
  assert.equal(r.args.at(-1), '--version');
});
