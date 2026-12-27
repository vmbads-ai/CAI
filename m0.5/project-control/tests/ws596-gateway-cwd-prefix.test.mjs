import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getCommand, classifyRequest, CLASS, REPO_ROOT } from '../../cpea-v2/privileged-gateway/policy.mjs';
import { validateRequest } from '../../cpea-v2/privileged-gateway/validator.mjs';
import { packMvpTier } from '../local-mvp-pack.mjs';

// WS596 (CAI-GRANT-P2-WS596-GATEWAY-CWD-PREFIX): requireCwdPrefix is derived
// from the policy module's own location, so a packed/moved copy enforces
// its own root — independent of cwd and of the original checkout path.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PREFIXED_IDS = ['diag.git_status', 'diag.git_log_1', 'proj.node_test_file', 'proj.ls'];

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws596-cwdprefix-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function gatewayRequest(over = {}) {
  return {
    request_id: 'req-ws596-1',
    requester_agent: 'ws596-worker',
    task_id: 'T1',
    operation_id: 'op1',
    command_id: 'diag.git_status',
    arguments: ['status', '--short'],
    working_directory: ROOT,
    requested_scope: 'project-read-only',
    impact_class: 'low',
    timeout: 10000,
    worker_identity: 'w1',
    lease_id: 'L1',
    fencing_token: 1,
    ...over,
  };
}
const validate = (req) => validateRequest(req, { seenRequestIds: new Set(), nowMs: 1_000_000 });

test('WS596 policy prefixes equal the module-derived repo root, not a hardcoded checkout path', () => {
  assert.equal(REPO_ROOT, ROOT);
  const policySrc = fs.readFileSync(path.join(ROOT, 'm0.5/cpea-v2/privileged-gateway/policy.mjs'), 'utf8');
  assert.match(policySrc, /REPO_ROOT_UNRESOLVABLE/);
  assert.match(policySrc, /fileURLToPath\(import\.meta\.url\)/);
  for (const id of PREFIXED_IDS) {
    assert.equal(getCommand(id).requireCwdPrefix, ROOT, id);
  }
  // Commands without a prefix requirement stay prefix-free.
  assert.equal(getCommand('diag.node_version').requireCwdPrefix, undefined);
});

test('WS596 validator accepts root/subdir and rejects outside, sibling-prefix, and relative cwd', () => {
  assert.equal(validate(gatewayRequest()).ok, true);
  assert.equal(validate(gatewayRequest({ working_directory: path.join(ROOT, 'm0.5/project-control') })).ok, true);

  const outside = validate(gatewayRequest({ working_directory: '/tmp' }));
  assert.equal(outside.ok, false);
  assert.ok(outside.errors.includes('CWD_OUT_OF_SCOPE'));

  const sibling = validate(gatewayRequest({ working_directory: `${ROOT}-evil` }));
  assert.equal(sibling.ok, false);
  assert.ok(sibling.errors.includes('CWD_OUT_OF_SCOPE'), 'sibling sharing the string prefix must not pass containment');

  const relative = validate(gatewayRequest({ working_directory: 'm0.5/project-control' }));
  assert.equal(relative.ok, false);
  assert.ok(relative.errors.includes('BAD:working_directory'));
});

test('WS596 prefix derivation is independent of the caller working directory', () => {
  const policyUrl = pathToFileURL(path.join(ROOT, 'm0.5/cpea-v2/privileged-gateway/policy.mjs')).href;
  const script = `import { getCommand, REPO_ROOT } from ${JSON.stringify(policyUrl)}; console.log(JSON.stringify({ root: REPO_ROOT, prefix: getCommand('proj.ls').requireCwdPrefix }));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: '/tmp', encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.deepEqual(JSON.parse(r.stdout.trim()), { root: ROOT, prefix: ROOT });
});

test('WS596 packed and moved policy enforces its own location as prefix', async (t) => {
  const base = tmpRoot(t);
  const packed = path.join(base, 'packed');
  assert.equal(packMvpTier({ outPath: packed }).ok, true);
  const moved = path.join(base, 'moved', 'pack');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(packed, moved);

  const packedPolicyUrl = pathToFileURL(path.join(moved, 'm0.5/cpea-v2/privileged-gateway/policy.mjs')).href;
  const packedPolicy = await import(packedPolicyUrl);
  assert.equal(packedPolicy.REPO_ROOT, moved);
  for (const id of PREFIXED_IDS) {
    assert.equal(packedPolicy.getCommand(id).requireCwdPrefix, moved, id);
  }

  const packedValidator = await import(pathToFileURL(path.join(moved, 'm0.5/cpea-v2/privileged-gateway/validator.mjs')).href);
  const inside = packedValidator.validateRequest(
    gatewayRequest({ working_directory: moved, command_id: 'proj.ls', arguments: [] }),
    { seenRequestIds: new Set(), nowMs: 1_000_000 },
  );
  assert.equal(inside.ok, true, JSON.stringify(inside.errors));

  const atSource = packedValidator.validateRequest(
    gatewayRequest({ working_directory: ROOT, command_id: 'proj.ls', arguments: [] }),
    { seenRequestIds: new Set(), nowMs: 1_000_000 },
  );
  assert.equal(atSource.ok, false);
  assert.ok(atSource.errors.includes('CWD_OUT_OF_SCOPE'));
});

test('WS596 existing policy behavior is unchanged (classification and fixed args)', () => {
  assert.equal(classifyRequest(gatewayRequest()).class, CLASS.A);
  assert.equal(getCommand('diag.git_status').exe, '/usr/bin/git');
  const badArgs = validate(gatewayRequest({ arguments: ['push'] }));
  assert.equal(badArgs.ok, false);
  assert.ok(badArgs.errors.some(e => e.startsWith('ARGS:')));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws596-gateway-cwd-prefix\.test\.mjs/);
});
