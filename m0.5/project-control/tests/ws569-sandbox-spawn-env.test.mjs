import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  APPROVED_WRITABLE_DIR,
  SANDBOX_HOME,
  buildBwrapArgs,
  buildSandboxEnv,
  runSandboxedCommand,
} from '../sandbox-profile.mjs';

// WS569 (CAI-GRANT-P2-WS569-SPAWN-ENV-HARDENING): sandboxed children receive
// only the fixed sandbox environment. Host HOME/XDG/secrets are never
// inherited, while the real OpenCode binary still runs --version/--help.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OPENCODE = '/usr/bin/opencode';

// WS607 minimal-CI handling: the real-OpenCode test below is environment-
// bound; where /usr/bin/opencode is absent (hosted CI) it SKIPs transparently
// (never fake-pass, never deleted). Run it where OpenCode is installed via
// `npm run test:opencode-env`.
const OPENCODE_AVAILABLE = (() => {
  try { fs.accessSync(OPENCODE, fs.constants.X_OK); return true; } catch { return false; }
})();

test('WS569 buildSandboxEnv fixes HOME/XDG and drops host secrets', () => {
  const previous = process.env.WS569_HOST_LEAK;
  process.env.WS569_HOST_LEAK = 'host-leak-value';
  try {
    const env = buildSandboxEnv({
      HOME: '/home/user',
      XDG_CONFIG_HOME: '/home/user/.config',
      XDG_CACHE_HOME: '/home/user/.cache',
      PATH: '/custom/bin:/usr/bin',
      LANG: 'en_US.UTF-8',
      SECRET_KEY: 'topsecret-value',
      API_TOKEN: 'token-value',
      WS569_MODE: 'run',
      WS569_TOKEN: 'should-drop-secretlike',
      RANDOM_HOST_VAR: 'drop-me',
    });
    assert.equal(env.HOME, SANDBOX_HOME);
    assert.equal(env.HOME, '/tmp/cai-sandbox-home');
    assert.equal(env.XDG_CONFIG_HOME, '/tmp/cai-sandbox-home/.config');
    assert.equal(env.XDG_CACHE_HOME, '/tmp/cai-sandbox-home/.cache');
    assert.equal(env.XDG_DATA_HOME, '/tmp/cai-sandbox-home/.local/share');
    assert.equal(env.XDG_STATE_HOME, '/tmp/cai-sandbox-home/.local/state');
    assert.equal(env.PATH, '/custom/bin:/usr/bin');
    assert.equal(env.LANG, 'en_US.UTF-8');
    assert.equal(env.WS569_MODE, 'run');
    assert.equal(env.SECRET_KEY, undefined);
    assert.equal(env.API_TOKEN, undefined);
    assert.equal(env.WS569_TOKEN, undefined);
    assert.equal(env.RANDOM_HOST_VAR, undefined);
    assert.equal(env.WS569_HOST_LEAK, undefined);
    assert.equal(JSON.stringify(env).includes('topsecret-value'), false);
    assert.equal(JSON.stringify(env).includes('host-leak-value'), false);
    assert.equal(JSON.stringify(env).includes('/home/user/.config'), false);
  } finally {
    if (previous === undefined) delete process.env.WS569_HOST_LEAK;
    else process.env.WS569_HOST_LEAK = previous;
  }
});

test('WS569 buildBwrapArgs clears env and sets only sandbox env', () => {
  const built = buildBwrapArgs({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: OPENCODE,
    commandArgs: ['--version'],
    env: { HOME: '/home/user', SECRET_KEY: 'topsecret-value', WS569_MODE: 'run' },
  });
  assert.equal(built.ok, true);
  assert.ok(built.args.includes('--clearenv'));
  const joined = built.args.join(' ');
  assert.match(joined, /--setenv HOME \/tmp\/cai-sandbox-home/);
  assert.match(joined, /--setenv XDG_CONFIG_HOME \/tmp\/cai-sandbox-home\/\.config/);
  assert.equal(joined.includes('topsecret-value'), false);
  assert.equal(joined.includes('SECRET_KEY'), false);
  assert.equal(built.env.HOME, SANDBOX_HOME);
});

function makeProbe(dir) {
  const fake = path.join(dir, 'probe.mjs');
  fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const payload = {
  HOME: process.env.HOME || null,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || null,
  XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || null,
  XDG_DATA_HOME: process.env.XDG_DATA_HOME || null,
  XDG_STATE_HOME: process.env.XDG_STATE_HOME || null,
  PATH: process.env.PATH || null,
  MODE: process.env.WS569_MODE || null,
  SECRET: process.env.SECRET_KEY || null,
  HOSTLEAK: process.env.WS569_HOST_LEAK || null,
};
console.log('ENVJSON:' + JSON.stringify(payload));
fs.writeFileSync(process.env.WS569_OUT, 'env-ok');
`);
  fs.chmodSync(fake, 0o755);
  return fake;
}

test('WS569 sandboxed probe sees fixed HOME/XDG and no host secrets', async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws569-fixture-'));
  const out = path.join(APPROVED_WRITABLE_DIR, `ws569-out-${process.pid}-${Date.now()}.txt`);
  const fake = makeProbe(dir);
  const previous = process.env.WS569_HOST_LEAK;
  process.env.WS569_HOST_LEAK = 'host-leak-value';
  try {
    const r = runSandboxedCommand({
      sourceDir: ROOT,
      writableDir: APPROVED_WRITABLE_DIR,
      command: fake,
      commandArgs: [],
      timeoutMs: 10000,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/home/user',
        XDG_CONFIG_HOME: '/home/user/.config',
        SECRET_KEY: 'topsecret-value',
        WS569_MODE: 'run',
        WS569_OUT: out,
      },
    });
    assert.equal(r.ok, true, r.stderr || JSON.stringify(r));
    assert.match(r.stdout, /ENVJSON:/);
    const payload = JSON.parse(r.stdout.split('ENVJSON:')[1].trim().split('\n')[0]);
    assert.equal(payload.HOME, '/tmp/cai-sandbox-home');
    assert.equal(payload.XDG_CONFIG_HOME, '/tmp/cai-sandbox-home/.config');
    assert.equal(payload.XDG_CACHE_HOME, '/tmp/cai-sandbox-home/.cache');
    assert.equal(payload.XDG_DATA_HOME, '/tmp/cai-sandbox-home/.local/share');
    assert.equal(payload.XDG_STATE_HOME, '/tmp/cai-sandbox-home/.local/state');
    assert.equal(payload.PATH, '/usr/bin:/bin');
    assert.equal(payload.MODE, 'run');
    assert.equal(payload.SECRET, null);
    assert.equal(payload.HOSTLEAK, null);
    assert.equal((r.stdout + r.stderr).includes('topsecret-value'), false);
    assert.equal((r.stdout + r.stderr).includes('host-leak-value'), false);
    assert.equal(fs.readFileSync(out, 'utf8'), 'env-ok');
  } finally {
    if (previous === undefined) delete process.env.WS569_HOST_LEAK;
    else process.env.WS569_HOST_LEAK = previous;
    try { fs.unlinkSync(out); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS569 real OpenCode --version/--help run with sandbox env and no host HOME', (t) => {
  if (!OPENCODE_AVAILABLE) { t.skip('WS569_SKIP_REAL_OPENCODE: /usr/bin/opencode not present on this host (hosted CI); run `npm run test:opencode-env` where OpenCode is installed'); return; }
  const version = runSandboxedCommand({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: OPENCODE,
    commandArgs: ['--version'],
    timeoutMs: 15000,
    env: { HOME: '/home/user', SECRET_KEY: 'topsecret-value' },
  });
  assert.equal(version.ok, true, version.stderr || JSON.stringify(version));
  assert.match(version.stdout, /opencode/);
  assert.equal(version.env.HOME, '/tmp/cai-sandbox-home');
  assert.equal((version.stdout + version.stderr).includes('topsecret-value'), false);

  const help = runSandboxedCommand({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: OPENCODE,
    commandArgs: ['--help'],
    timeoutMs: 15000,
    env: {},
  });
  assert.equal(help.ok, true, help.stderr || JSON.stringify(help));
  assert.match(help.stdout, /Usage|usage|Commands|run/i);
});
