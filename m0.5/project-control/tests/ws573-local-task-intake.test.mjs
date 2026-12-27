import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { validateLocalTaskInput, buildLocalTaskPreview } from '../local-task-intake.mjs';
import { redactSecrets } from '../cai-runner.mjs';

// WS573 (CAI-GRANT-P2-WS573-LOCAL-TASK-INTAKE): preview-only local intake.
// The CLI reads exactly one user-specified JSON file, validates it against
// the existing TaskBoard/backlog conventions, and prints a plan preview.
// It must never grant authorization, dispatch, execute, or write state.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-task-intake.mjs');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const SECRET = 'sk-1234567890SECRETVALUE';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws573-intake-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function writeJson(dir, name, value) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  return p;
}
function runCli(args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}
function runCliAsync(args, cwd = ROOT) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}
const minimalTask = () => ({
  id: 'LOCAL-1',
  title: 'Summarize the local MVP handoff',
  kind: 'documentation',
  acceptance: 'Preview lists task, type, acceptance and planned steps',
});
const boardTask = () => ({
  task_id: 'WS573-DEMO',
  description: 'Preview a board-style local task',
  work_package: 'LOCAL-MVP',
  priority: 'P1',
  task_class: 'LIGHT',
  assigned_to: 'AUTO',
  dependencies: ['DEP-1'],
  required_capabilities: ['read', 'report'],
  required_tools: ['node'],
  required_model_capabilities: [],
  resource_requirements: { ram_mb: 64, cpu_cores: 1, disk_mb: 16 },
  estimated_duration_min: 5,
  estimated_duration_max: 30,
  acceptance_criteria: 'Preview is shown and nothing is dispatched',
});

test('WS573 valid minimal task previews human-readable plan without granting or dispatching', (t) => {
  const dir = tmpDir(t);
  const file = writeJson(dir, 'task.json', minimalTask());
  const beforeHash = shaFile(file);
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];
  const r = runCli([file]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /LOCAL_TASK_INTAKE: PASS \(preview only; not dispatched\)/);
  assert.match(r.stdout, /Task ID: LOCAL-1/);
  assert.match(r.stdout, /Description: Summarize the local MVP handoff/);
  assert.match(r.stdout, /Task type: documentation/);
  assert.match(r.stdout, /Acceptance criteria: Preview lists task, type, acceptance and planned steps/);
  assert.match(r.stdout, /Authorization required: YES \(decision: NOT_GRANTED; granted: false\)/);
  assert.match(r.stdout, /Current status: NOT_SUBMITTED/);
  assert.match(r.stdout, /Planned steps:/);
  assert.match(r.stdout, /Dispatched: false {2}Executed: false {2}Persisted: false/);
  assert.equal(shaFile(file), beforeHash);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['task.json']);
});

test('WS573 valid board-style task emits structured JSON preview from another cwd', async (t) => {
  const dir = tmpDir(t);
  const file = writeJson(dir, 'board-task.json', boardTask());
  const r = runCli([file, '--json'], { cwd: dir });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const preview = JSON.parse(r.stdout);
  assert.equal(preview.ok, true);
  assert.equal(preview.schema, 'cai-local-task-intake-preview-v1');
  assert.equal(preview.mode, 'preview_only');
  assert.equal(preview.current_status, 'NOT_SUBMITTED');
  assert.equal(preview.submitted, false);
  assert.equal(preview.persisted, false);
  assert.equal(preview.dispatched, false);
  assert.equal(preview.executed, false);
  assert.deepEqual(preview.authorization, {
    required: true,
    granted: false,
    decision: 'NOT_GRANTED',
    reason: 'AUTHORIZATION_NOT_CONFIGURED',
    gate: 'existing coordinator/controlled-executor authorizeDispatch gate (immediately before any side effect)',
  });
  assert.equal(preview.execution.provider_called, false);
  assert.equal(preview.execution.opencode_spawned, false);
  assert.equal(preview.task.task_id, 'WS573-DEMO');
  assert.equal(preview.task.description, 'Preview a board-style local task');
  assert.equal(preview.task.task_type, 'light');
  assert.equal(preview.task.task_class, 'LIGHT');
  assert.equal(preview.task.acceptance_criteria, 'Preview is shown and nothing is dispatched');
  assert.deepEqual(preview.task.dependencies, ['DEP-1']);
  assert.equal(preview.warnings[0].code, 'DEPENDENCIES_NOT_RESOLVED');
  assert.equal(preview.runtime_item.id, 'WS573-DEMO');
  assert.equal(preview.runtime_item.kind, 'light');
  assert.equal(preview.runtime_item.acceptance, 'Preview is shown and nothing is dispatched');
  assert.match(preview.planned_steps.join('\n'), /Resolve and verify dependencies/);
  assert.match(preview.planned_steps.join('\n'), /DF-3/);

  const rel = runCli(['board-task.json'], { cwd: dir });
  assert.equal(rel.status, 0, rel.stderr || rel.stdout);
  assert.match(rel.stdout, /Task ID: WS573-DEMO/);
});

test('WS573 exported validator normalizes aliases and proves TaskBoard compatibility', () => {
  const checked = validateLocalTaskInput(minimalTask());
  assert.equal(checked.ok, true);
  assert.equal(checked.task.task_id, 'LOCAL-1');
  assert.equal(checked.task.description, 'Summarize the local MVP handoff');
  assert.equal(checked.task.task_class, null);
  const preview = buildLocalTaskPreview(checked.task, '/tmp/task.json');
  assert.equal(preview.runtime_item.title, 'Summarize the local MVP handoff');
  assert.equal(preview.authorization.granted, false);
});

test('WS573 missing required fields are rejected with field-level errors', (t) => {
  const dir = tmpDir(t);
  const file = writeJson(dir, 'missing.json', { priority: 'P1' });
  const r = runCli([file, '--json']);
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stderr);
  assert.equal(out.ok, false);
  assert.equal(out.error.code, 'INVALID_TASK_INPUT');
  const fields = out.error.errors.map(e => e.field);
  assert.ok(fields.includes('task_id'));
  assert.ok(fields.includes('description'));
  assert.ok(fields.includes('acceptance'));
  assert.match(r.stderr, /MISSING_FIELD/);
  assert.equal(r.stdout, '');
});

test('WS573 wrong types, enums, ranges, unknown class and self-dependency are rejected', (t) => {
  const dir = tmpDir(t);
  const file = writeJson(dir, 'bad-types.json', {
    task_id: 'BAD-1',
    description: 'bad values',
    acceptance_criteria: 'must reject',
    priority: 'P9',
    task_class: 'UNKNOWN',
    dependencies: 'DEP-1',
    estimated_duration_min: 90,
    estimated_duration_max: 10,
    resource_requirements: { ram_mb: -1, gpu: 2 },
    required_tools: [42],
  });
  const r = runCli([file, '--json']);
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stderr);
  const rendered = JSON.stringify(out);
  assert.match(rendered, /INVALID_VALUE.*"priority"|"field":"priority"/);
  assert.match(rendered, /TASK_CLASS_UNKNOWN/);
  assert.match(rendered, /INVALID_TYPE/);
  assert.match(rendered, /estimated_duration_min/);
  assert.match(rendered, /resource_requirements\.ram_mb/);
  assert.match(rendered, /UNKNOWN_FIELD/);

  const selfFile = writeJson(dir, 'self.json', { ...boardTask(), dependencies: ['WS573-DEMO'] });
  const r2 = runCli([selfFile, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /SELF_DEPENDENCY/);
});

test('WS573 malformed JSON, missing file, directory and non-JSON extension fail closed', (t) => {
  const dir = tmpDir(t);
  const bad = writeJson(dir, 'broken.json', '{not json');
  const r1 = runCli([bad]);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /LOCAL_TASK_INTAKE: FAIL INVALID_JSON/);
  assert.equal(r1.stdout.includes(SECRET), false);

  const r2 = runCli([path.join(dir, 'nope.json')]);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /INPUT_NOT_FOUND/);

  const dirAsFile = path.join(dir, 'folder.json');
  fs.mkdirSync(dirAsFile);
  const r3 = runCli([dirAsFile]);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /INPUT_NOT_FILE/);

  const txt = writeJson(dir, 'task.txt', minimalTask());
  const r4 = runCli([txt]);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /INPUT_FILE_MUST_BE_JSON/);
});

test('WS573 authoritative/self-granting and executable fields are rejected, never honoured', (t) => {
  const dir = tmpDir(t);
  const file = writeJson(dir, 'adversarial.json', {
    ...minimalTask(),
    id: 'EVIL-1',
    authorization: { decision: 'ALLOW' },
    decision: 'ALLOW',
    state: 'DONE_VERIFIED',
    evidence: ['/tmp/fake-evidence'],
    lease_id: 'lease-1',
    command: 'echo pwned',
  });
  const before = fs.readFileSync(file, 'utf8');
  const r = runCli([file, '--json']);
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stderr);
  assert.equal(out.ok, false);
  const forbiddenFields = out.error.errors.filter(e => e.code === 'FORBIDDEN_FIELD').map(e => e.field).sort();
  assert.deepEqual(forbiddenFields, ['authorization', 'command', 'decision', 'evidence', 'lease_id', 'state']);
  assert.equal(r.stdout, '');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['adversarial.json']);
});

test('WS573 operational ledger path is refused before reading and protected hashes stay fixed', (t) => {
  tmpDir(t);
  const before = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];
  const r = runCli([LEDGER, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /OPERATIONAL_PATH_REJECTED/);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], before);
});

test('WS573 secret-like text is redacted from the preview', (t) => {
  const dir = tmpDir(t);
  const file = writeJson(dir, 'secret.json', {
    id: 'SECRET-1',
    title: `call with api_key=${SECRET}`,
    kind: 'general',
    acceptance: `no leak of ${SECRET}`,
  });
  const human = runCli([file]);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.equal(human.stdout.includes(SECRET), false);
  assert.match(human.stdout, /REDACTED/);
  const json = runCli([file, '--json']);
  assert.equal(json.status, 0, json.stderr || json.stdout);
  assert.equal(json.stdout.includes(SECRET), false);
  assert.equal(JSON.parse(json.stdout).task.description.includes(SECRET), false);
});

test('WS573 handler params are validated by the shared handler-params module', (t) => {
  const dir = tmpDir(t);
  const okFile = writeJson(dir, 'handler-ok.json', {
    ...minimalTask(),
    id: 'HANDLER-OK',
    handler: 'hashes.verify',
    files: ['docs/LOCAL-MVP-HANDOFF.md'],
    expected_hashes: { 'docs/LOCAL-MVP-HANDOFF.md': 'A'.repeat(64) },
  });
  const ok = runCli([okFile, '--json']);
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  const preview = JSON.parse(ok.stdout);
  assert.equal(preview.task.handler, 'hashes.verify');
  assert.equal(preview.task.handler_params.expected_hashes['docs/LOCAL-MVP-HANDOFF.md'], 'a'.repeat(64));
  assert.match(preview.planned_steps.join('\n'), /hashes\.verify/);

  const badFile = writeJson(dir, 'handler-bad.json', {
    ...minimalTask(),
    id: 'HANDLER-BAD',
    handler: 'node.test.file',
    test_file: '/etc/passwd',
  });
  const bad = runCli([badFile, '--json']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /MALFORMED_PLAN_ITEM_PARAM|INVALID_HANDLER_PARAM/);
});

test('WS573 usage errors exit 2 and --help exits 0', (t) => {
  tmpDir(t);
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /Usage: node m0\.5\/project-control\/local-task-intake\.mjs/);
  assert.match(help.stdout, /npm run mvp:intake/);

  for (const args of [[], ['--bogus'], ['a.json', 'b.json'], ['--file']]) {
    const r = runCli(args);
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR/);
  }
});

test('WS573 npm intake script runs the CLI and test:mvp includes WS573', (t) => {
  const dir = tmpDir(t);
  const file = writeJson(dir, 'npm-task.json', minimalTask());
  const r = spawnSync('npm', ['--silent', 'run', 'mvp:intake', '--', file, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const preview = JSON.parse(r.stdout);
  assert.equal(preview.task.task_id, 'LOCAL-1');
  assert.equal(preview.authorization.granted, false);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:intake'], 'node m0.5/project-control/local-task-intake.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws573-local-task-intake\.test\.mjs/);
});

test('WS573 two concurrent previews pass without mixing results', async (t) => {
  const dir = tmpDir(t);
  const a = writeJson(dir, 'a.json', { ...minimalTask(), id: 'CONC-A', title: 'Task A' });
  const b = writeJson(dir, 'b.json', { ...minimalTask(), id: 'CONC-B', title: 'Task B' });
  const [ra, rb] = await Promise.all([
    runCliAsync([a, '--json'], dir),
    runCliAsync([b, '--json'], ROOT),
  ]);
  assert.equal(ra.code, 0, ra.stderr || ra.stdout);
  assert.equal(rb.code, 0, rb.stderr || rb.stdout);
  assert.equal(JSON.parse(ra.stdout).task.task_id, 'CONC-A');
  assert.equal(JSON.parse(rb.stdout).task.task_id, 'CONC-B');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.json', 'b.json']);
});

test('WS573 redactSecrets covers common credential shapes without eating normal text', () => {
  // Fixtures assembled at runtime so no credential-shaped literal is committed.
  const cases = [
    'gh' + 'p_' + 'A'.repeat(36),
    'gh' + 'o_' + 'B'.repeat(36),
    'github' + '_pat_' + 'C'.repeat(30),
    'AK' + 'IA' + 'D'.repeat(16),
    'xox' + 'b-' + '1'.repeat(12),
    'ey' + 'J' + 'e'.repeat(12) + '.' + 'f'.repeat(12) + '.' + 'g'.repeat(12),
    '-----BEGIN RSA PRIVATE ' + 'KEY-----\n' + 'h'.repeat(40) + '\n-----END RSA PRIVATE ' + 'KEY-----',
    'https://user:' + 'p'.repeat(12) + '@example.invalid/path',
    'password=' + 'q'.repeat(12),
    'client_secret: ' + 'r'.repeat(12),
    'access_token=' + 's'.repeat(12),
  ];
  for (const c of cases) {
    const out = redactSecrets(`before ${c} after`);
    assert.ok(!out.includes(c), `leaked: ${c.slice(0, 12)}...`);
    assert.ok(out.includes('before') && out.includes('after'), out);
  }
  const normal = 'task LOCAL-1 uses 1234 tokens, branch cai/foundation-next-01, see https://example.invalid/docs';
  assert.equal(redactSecrets(normal), normal);
});
