import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';
import { packMvpTier } from '../local-mvp-pack.mjs';

// WS586 (CAI-GRANT-P2-WS586-MVP-PORTABILITY): two packs from the same source
// are byte-identical, and a pack moved to a different directory runs the
// whole offline lifecycle without the source checkout.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws586-move-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runIn(root, script, args, opts = {}) {
  return spawnSync(process.execPath, [path.join(root, 'm0.5/project-control', script), ...args], {
    cwd: root, encoding: 'utf8', timeout: 180000, ...opts,
  });
}
function expectOk(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr || r.stdout}`);
  return r.stdout;
}
function listFiles(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) listFiles(p, base, out);
    else out.push(path.relative(base, p));
  }
  return out.sort();
}
function hashTree(dir) {
  const out = {};
  for (const rel of listFiles(dir)) out[rel] = shaFile(path.join(dir, rel));
  return out;
}

test('WS586 two packs from the same source are byte-identical to the manifest', (t) => {
  const base = tmpRoot(t);
  const a = packMvpTier({ outPath: path.join(base, 'pack-a') });
  const b = packMvpTier({ outPath: path.join(base, 'pack-b') });
  assert.equal(a.ok, true, JSON.stringify(a.error || {}));
  assert.equal(b.ok, true, JSON.stringify(b.error || {}));
  assert.equal(a.pack.files_copied, HANDOFF_TIERS.mvp.length);
  assert.deepEqual(listFiles(path.join(base, 'pack-a')), [...HANDOFF_TIERS.mvp].sort());
  assert.deepEqual(hashTree(path.join(base, 'pack-a')), hashTree(path.join(base, 'pack-b')));
  assert.equal(a.pack.checker.ok, true);
  assert.equal(b.pack.checker.ok, true);
});

test('WS586 moved pack runs the full offline lifecycle without the source checkout', (t) => {
  const base = tmpRoot(t);
  const packed = path.join(base, 'pack-original');
  assert.equal(packMvpTier({ outPath: packed }).ok, true);
  const moved = path.join(base, 'deeply', 'moved', 'pack-here');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(packed, moved);
  assert.equal(fs.existsSync(packed), false);

  const check = expectOk(runIn(moved, 'local-handoff-check.mjs', []), 'checker in moved pack');
  assert.match(check, /PASS \(tier mvp, read-only\)/);
  assert.match(check, new RegExp(moved.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const sample = expectOk(runIn(moved, 'local-mvp-workflow.mjs', ['--sample-task']), 'sample in moved pack');
  const taskFile = path.join(base, 'task.json');
  fs.writeFileSync(taskFile, sample);

  const intake = JSON.parse(expectOk(runIn(moved, 'local-task-intake.mjs', [taskFile, '--json']), 'intake in moved pack'));
  assert.equal(intake.task.task_id, 'SAMPLE-001');

  const srcWs = path.join(base, 'ws-src');
  const dstWs = path.join(base, 'ws-dst');
  expectOk(runIn(moved, 'local-task-submit.mjs', ['--task', taskFile, '--workspace', srcWs]), 'submit in moved pack');
  const board = JSON.parse(expectOk(runIn(moved, 'local-task-board-view.mjs', ['--workspace', srcWs, '--json']), 'board'));
  assert.deepEqual(board.tasks.map(x => x.task_id), ['SAMPLE-001']);
  const readiness = JSON.parse(expectOk(runIn(moved, 'local-task-readiness.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'check'));
  assert.equal(readiness.task.readiness, 'READY_FOR_REVIEW');

  const pkg = JSON.parse(expectOk(runIn(moved, 'local-task-export.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'export'));
  const pkgFile = path.join(base, 'export.json');
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  const imp = JSON.parse(expectOk(runIn(moved, 'local-task-import.mjs', ['--workspace', dstWs, '--file', pkgFile, '--json']), 'import'));
  assert.equal(imp.status, 'IMPORTED');
  assert.equal(imp.authorization.granted, false);
});

test('WS586 smoke runs from a relocated pack outside /tmp', (t) => {
  const base = tmpRoot(t);
  const packed = path.join(base, 'packed');
  assert.equal(packMvpTier({ outPath: packed }).ok, true);
  // Sandbox tmpfs over /tmp hides a sourceDir under /tmp (documented), so
  // relocate the copy under the repo root temp area for the smoke run.
  const relocatedBase = fs.mkdtempSync(path.join(ROOT, '.ws586-smoke-'));
  t.after(() => fs.rmSync(relocatedBase, { recursive: true, force: true }));
  const relocated = path.join(relocatedBase, 'pack');
  fs.cpSync(packed, relocated, { recursive: true });
  const r = runIn(relocated, 'local-mvp-smoke.mjs', []);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /LOCAL_MVP_SMOKE: PASS/);
});

test('WS586 damaged pack is detected: missing module named, tampered sample rejected', (t) => {
  const base = tmpRoot(t);
  const broken = path.join(base, 'broken-pack');
  assert.equal(packMvpTier({ outPath: broken }).ok, true);

  // Missing required module: checker names it; runtime fails closed.
  fs.rmSync(path.join(broken, 'm0.5/project-control/task-board.mjs'));
  const check = runIn(broken, 'local-handoff-check.mjs', ['--json']);
  assert.equal(check.status, 1);
  const report = JSON.parse(check.stderr);
  assert.ok(report.missing.includes('m0.5/project-control/task-board.mjs'));
  const intake = runIn(broken, 'local-task-intake.mjs', [path.join(broken, 'docs/examples/local-task.sample.json')]);
  assert.notEqual(intake.status, 0);
  assert.match(String(intake.stderr || intake.stdout), /task-board|ERR_MODULE_NOT_FOUND/);

  // Tampered sample (schema-invalid after edit): intake rejects it.
  const tampered = path.join(base, 'tampered-pack');
  assert.equal(packMvpTier({ outPath: tampered }).ok, true);
  const samplePath = path.join(tampered, 'docs/examples/local-task.sample.json');
  const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
  delete sample.acceptance_criteria;
  fs.writeFileSync(samplePath, JSON.stringify(sample, null, 2));
  const badIntake = runIn(tampered, 'local-task-intake.mjs', [samplePath]);
  assert.equal(badIntake.status, 1);
  assert.match(badIntake.stderr, /INVALID_TASK_INPUT/);
  // Byte comparison against a pristine pack detects the tamper.
  const pristine = path.join(base, 'pristine-pack');
  assert.equal(packMvpTier({ outPath: pristine }).ok, true);
  assert.notEqual(shaFile(samplePath), shaFile(path.join(pristine, 'docs/examples/local-task.sample.json')));
});

test('WS586 symlink and destination guards fail closed without partial output', (t) => {
  const base = tmpRoot(t);

  // Destination is a symlink to an existing directory -> already exists.
  const realDir = path.join(base, 'real-dest');
  fs.mkdirSync(realDir);
  const linkDest = path.join(base, 'link-dest');
  fs.symlinkSync(realDir, linkDest, 'dir');
  const viaLink = packMvpTier({ outPath: linkDest });
  assert.equal(viaLink.ok, false);
  assert.equal(viaLink.error.code, 'OUTPUT_ALREADY_EXISTS');
  assert.deepEqual(fs.readdirSync(realDir), []);

  // Destination parent is a symlink into the source repo -> inside source.
  const srcLink = path.join(base, 'link-into-repo');
  fs.symlinkSync(ROOT, srcLink, 'dir');
  const intoRepo = packMvpTier({ outPath: path.join(srcLink, 'ws586-pack-inside') });
  assert.equal(intoRepo.ok, false);
  assert.equal(intoRepo.error.code, 'OUTPUT_INSIDE_SOURCE');
  assert.equal(fs.existsSync(path.join(ROOT, 'ws586-pack-inside')), false);

  // Source file replaced by a symlink escaping the source root.
  const fakeSrc = path.join(base, 'fake-src');
  assert.equal(packMvpTier({ outPath: fakeSrc }).ok, true);
  const victim = path.join(fakeSrc, 'm0.5/project-control/handler-params.mjs');
  fs.rmSync(victim);
  fs.symlinkSync('/etc/hosts', victim, 'file');
  const out2 = path.join(base, 'pack-from-symlinked-src');
  const escaped = packMvpTier({ outPath: out2, sourceRoot: fakeSrc });
  assert.equal(escaped.ok, false);
  assert.equal(escaped.error.code, 'SOURCE_INCOMPLETE');
  // WS635: inside the approved sandbox /etc/hosts is not bound, so the
  // symlink target cannot be stat'ed and the packer reports the file as
  // missing instead of escaping — either way it fails closed with nothing
  // copied. On the host the precise SYMLINK_ESCAPES subcode is asserted.
  if (fs.existsSync('/etc/hosts')) {
    assert.ok(escaped.error.errors.some(e => e.code === 'SOURCE_SYMLINK_ESCAPES'));
  } else {
    assert.ok(escaped.error.errors.some(e => e.code === 'SOURCE_FILE_MISSING'));
  }
  assert.equal(fs.existsSync(out2), false);
});

test('WS586 packager/checker sources spawn nothing and test:mvp wiring is present', () => {
  for (const file of ['local-mvp-pack.mjs', 'local-handoff-check.mjs']) {
    const src = fs.readFileSync(path.join(ROOT, 'm0.5/project-control', file), 'utf8');
    assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/, file);
  }
  const packSrc = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/local-mvp-pack.mjs'), 'utf8');
  assert.match(packSrc, /HANDOFF_TIERS\.mvp/);
  assert.match(packSrc, /checkHandoffPackage/);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:pack'], 'node m0.5/project-control/local-mvp-pack.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws586-mvp-portability\.test\.mjs/);
});
