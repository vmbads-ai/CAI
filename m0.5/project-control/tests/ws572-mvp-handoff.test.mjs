import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

// WS572 (CAI-GRANT-P2-WS572-MVP-HANDOFF): reproducibility of the one-command
// local MVP smoke from any cwd, concurrently, via npm scripts, and with
// cleanup after an induced failure. No provider/model is called.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SMOKE = path.join(ROOT, 'm0.5/project-control/local-mvp-smoke.mjs');
const WRITABLE = '/tmp/cai-mvp-sandbox-test';

function runSmoke({ cwd = ROOT, args = [] } = {}) {
  return spawnSync(process.execPath, [SMOKE, ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}
function runSmokeAsync(cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SMOKE], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}
function leftovers() {
  return {
    fixtures: fs.readdirSync(ROOT).filter(n => n.startsWith('.ws571-smoke-') || n.startsWith('.ws572-')).sort(),
    writable: (fs.existsSync(WRITABLE) ? fs.readdirSync(WRITABLE) : []).filter(n => n.startsWith('ws571-') || n.startsWith('ws572-')).sort(),
    brokenCopies: fs.readdirSync(path.join(ROOT, 'm0.5/project-control')).filter(n => n.startsWith('.ws572-broken-')).sort(),
  };
}
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function assertNoLeftoversSoon({ ignoreBrokenCopies = false } = {}) {
  const deadline = Date.now() + 15000;
  let last = leftovers();
  while (Date.now() < deadline) {
    last = leftovers();
    const clean = last.fixtures.length === 0
      && last.writable.length === 0
      && (ignoreBrokenCopies || last.brokenCopies.length === 0);
    if (clean) return;
    await sleep(100);
  }
  assert.fail(`fixture residue remained: ${JSON.stringify(last)}`);
}

test('WS572 smoke --help exits 0 with usage and no fixture residue', async () => {
  const r = runSmoke({ args: ['--help'] });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /Usage: node m0\.5\/project-control\/local-mvp-smoke\.mjs/);
  assert.match(r.stdout, /npm run mvp:smoke/);
  await assertNoLeftoversSoon();
});

test('WS572 smoke passes from a different working directory', async () => {
  const r = runSmoke({ cwd: '/tmp' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /LOCAL_MVP_SMOKE: PASS/);
  await assertNoLeftoversSoon();
});

test('WS572 npm scripts run the smoke command and MVP tests', () => {
  const smoke = spawnSync('npm', ['run', 'mvp:smoke'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(smoke.status, 0, smoke.stderr || smoke.stdout);
  assert.match(smoke.stdout, /LOCAL_MVP_SMOKE: PASS/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:smoke'], 'node m0.5/project-control/local-mvp-smoke.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws571-local-mvp-e2e\.test\.mjs/);
  assert.match(pkg.scripts['test:mvp'], /ws572-mvp-handoff\.test\.mjs/);
});

test('WS572 two concurrent smoke processes both pass without fixture collisions', async () => {
  const [a, b] = await Promise.all([runSmokeAsync(ROOT), runSmokeAsync('/tmp')]);
  assert.equal(a.code, 0, a.stderr || a.stdout);
  assert.equal(b.code, 0, b.stderr || b.stdout);
  assert.match(a.stdout, /LOCAL_MVP_SMOKE: PASS/);
  assert.match(b.stdout, /LOCAL_MVP_SMOKE: PASS/);
  await assertNoLeftoversSoon();
});

test('WS572 smoke fails closed when bwrap cannot be located', async () => {
  const r = spawnSync(process.execPath, [SMOKE], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60000,
    env: { PATH: '/nonexistent' },
  });
  assert.equal(r.status, 1, r.stdout || r.stderr);
  assert.match(r.stdout + r.stderr, /LOCAL_MVP_SMOKE: FAIL/);
  await assertNoLeftoversSoon();
});

test('WS572 induced fake failure exits 1 and cleans fixture/writable files', async () => {
  const broken = path.join(ROOT, 'm0.5/project-control/.ws572-broken-smoke.mjs');
  try {
    let src = fs.readFileSync(SMOKE, 'utf8');
    src = src.replace("fs.writeFileSync(evidencePath, 'ws571-smoke-evidence');", "process.exit(3);");
    assert.notEqual(src, fs.readFileSync(SMOKE, 'utf8'));
    fs.writeFileSync(broken, src);
    const r = spawnSync(process.execPath, [broken], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 1, r.stdout || r.stderr);
    assert.match(r.stdout + r.stderr, /LOCAL_MVP_SMOKE: FAIL/);
    // The test-owned broken copy is intentionally still present at this
    // point; the failed smoke process itself must have removed its fixture
    // directory and writable evidence/call files.
    await assertNoLeftoversSoon({ ignoreBrokenCopies: true });
  } finally {
    try { fs.unlinkSync(broken); } catch {}
  }
  await assertNoLeftoversSoon();
});
