// CAI-WORK-754 — execution-mode selection semantics (AUTO / BATCH / PROJECT).
// Unit-level proof of the Owner-approved addendum rules:
//   1. AUTO is default.  2. Explicit mode overrides classifier/instruction.
//   3. Mode selection NEVER overrides authorization or safety policies.
//   4. Same Core Runtime for both modes (no new engine).
//   5. Invalid modes fail closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODES, EXECUTION_MODES, MODE_SELECTION_SCHEMA, INSTRUCTION_CATALOG,
  validateMode, normalizeText, parseInstruction, classifyMode, resolveMode,
  gateShellExecutor, noneExecutor, runByMode, selectAndRun,
} from '../cai-mode.mjs';

test('WS754-1 modes are locked to the three Owner-approved values', () => {
  assert.equal(MODES.AUTO, 'auto');
  assert.equal(MODES.BATCH, 'batch');
  assert.equal(MODES.PROJECT, 'project');
  assert.deepEqual([...EXECUTION_MODES], ['batch', 'project']);
});

test('WS754-2 validateMode is case/space tolerant and otherwise fail-closed', () => {
  assert.equal(validateMode('auto').mode, 'auto');
  assert.equal(validateMode(' Batch ').mode, 'batch');
  assert.equal(validateMode('PROJECT').mode, 'project');
  for (const bad of ['production', 'admin', 'root', '', '  ', 'autopilot', null, 7]) {
    const v = validateMode(bad);
    assert.equal(v.ok, false, `must reject ${String(bad)}`);
    assert.equal(v.code, 'MODE_INVALID');
  }
});

test('WS754-3 normalizeText strips Vietnamese diacritics', () => {
  assert.equal(normalizeText('Chạy tự động'), 'chay tu dong');
  assert.equal(normalizeText('  Tiếp   tục PROJECT hiện tại  '), 'tiep tuc project hien tai');
});

test('WS754-4 all five Owner phrases parse to the right mode and action', () => {
  const cases = [
    ['Chạy tự động', 'auto', 'start'],
    ['Chạy ở Batch Mode', 'batch', 'start'],
    ['Chạy ở Project Mode', 'project', 'start'],
    ['Tiếp tục project hiện tại', 'project', 'resume'],
    ['Resume batch hiện tại', 'batch', 'resume'],
    ['Hãy chạy tự động', 'auto', 'start'], // polite filler stripped
    ['run auto', 'auto', 'start'],
    ['batch mode', 'batch', 'start'],
  ];
  for (const [text, mode, action] of cases) {
    const r = parseInstruction(text);
    assert.equal(r.matched, true, `should match: ${text}`);
    assert.equal(r.mode, mode, text);
    assert.equal(r.action, action, text);
  }
  const none = parseInstruction('làm một cái báo cáo đi');
  assert.equal(none.matched, false);
  assert.equal(none.reason, 'NO_RULE_MATCHED');
  assert.equal(parseInstruction('').reason, 'EMPTY_INSTRUCTION');
  assert.equal(INSTRUCTION_CATALOG.length, 5);
});

test('WS754-5 classifier: batch-ish goal -> batch, project-ish goal -> project', () => {
  const batch = classifyMode({ goal: '- [ ] a `cmd: echo a`\n- [ ] b `cmd: echo b`' });
  assert.equal(batch.mode, 'batch');
  const project = classifyMode({
    goal: '## Milestone 1\n- [ ] scaffold `cmd: mkdir -p out`\n- [ ] build depends on R1 `cmd: test -f out/x`',
  });
  assert.equal(project.mode, 'project');
  assert.equal(project.sequential_dependency, true);
  assert.ok(project.signals.project.includes('milestone'));
  assert.equal(classifyMode({ goal: 'one plain line goal' }).mode, 'batch');
  assert.equal(classifyMode({}).mode, 'batch'); // AUTO on empty input -> bounded batch
});

test('WS754-6 resolveMode with nothing given defaults to AUTO->bounded batch', () => {
  const r = resolveMode({});
  assert.equal(r.schema, MODE_SELECTION_SCHEMA);
  assert.equal(r.mode, 'batch');
  assert.equal(r.source, 'default');
  assert.equal(r.valid, true);
  assert.match(r.note, /AUTO is default/);
});

test('WS754-7 explicit mode overrides classifier output', () => {
  const r = resolveMode({ explicitMode: 'batch', goal: '## Milestone 1\n- [ ] a depends on R1' });
  assert.equal(r.mode, 'batch');
  assert.equal(r.source, 'explicit');
  assert.equal(r.overrides_classifier, true);
  assert.equal(r.classifier.mode, 'project'); // what the classifier would have picked
});

test('WS754-8 explicit mode overrides a natural-language instruction', () => {
  const r = resolveMode({ explicitMode: 'project', instruction: 'Chạy ở Batch Mode' });
  assert.equal(r.mode, 'project');
  assert.equal(r.source, 'explicit');
  assert.equal(r.overrides_instruction, true);
  assert.equal(r.instruction.mode, 'batch'); // recorded, not hidden
});

test('WS754-9 instruction selects mode and carries the resume action', () => {
  const b = resolveMode({ instruction: 'Resume batch hiện tại' });
  assert.equal(b.mode, 'batch');
  assert.equal(b.source, 'instruction');
  assert.equal(b.action, 'resume');
  const p = resolveMode({ instruction: 'Tiếp tục project hiện tại' });
  assert.equal(p.mode, 'project');
  assert.equal(p.action, 'resume');
  const a = resolveMode({ instruction: 'Chạy tự động' });
  assert.equal(a.mode, 'auto');
  assert.equal(a.action, 'start');
});

test('WS754-10 classifier path used when neither explicit nor instruction given', () => {
  const r = resolveMode({ goal: '## Milestone 1\n- [ ] a\n- [ ] b depends on R1' });
  assert.equal(r.mode, 'project');
  assert.equal(r.source, 'classifier');
  assert.equal(r.overrides_classifier, false);
});

test('WS754-11 invalid explicit mode fails CLOSED with no executable selection', () => {
  const r = resolveMode({ explicitMode: 'production', goal: 'anything' });
  assert.equal(r.valid, false);
  assert.equal(r.code, 'MODE_INVALID');
  assert.equal(r.mode, null);
  assert.deepEqual(r.allowed, ['batch', 'project', 'auto']);
});

test('WS754-12 every selection record is authorization-neutral', () => {
  const records = [
    resolveMode({}),
    resolveMode({ explicitMode: 'batch' }),
    resolveMode({ instruction: 'Chạy ở Project Mode' }),
    resolveMode({ explicitMode: 'admin' }),
  ];
  for (const r of records) {
    assert.equal(r.authorization, 'NOT_AFFECTED_BY_MODE');
    const keys = Object.keys(r);
    assert.ok(!keys.includes('decision'), 'selection must not carry an authorization decision');
    assert.ok(!keys.includes('allow'), 'selection must not carry an ALLOW flag');
  }
  // Even a caller trying to inject authorization is ignored.
  const injected = resolveMode({ explicitMode: 'batch', authorization: 'ALLOW', decision: 'ALLOW' });
  assert.equal(injected.authorization, 'NOT_AFFECTED_BY_MODE');
  assert.equal(injected.decision, undefined);
});

test('WS754-13 gateShellExecutor enforces the command allowlist fail-closed', async () => {
  let called = 0;
  const inner = async () => { called += 1; return { ok: true }; };
  const gated = gateShellExecutor(inner, { allowedCommandPrefixes: ['printf', 'mkdir'] });
  const blocked = await gated({ task_id: 'T1', command: 'rm -rf /tmp/x' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'COMMAND_NOT_ALLOWLISTED');
  assert.equal(called, 0, 'inner executor must not run for a non-allowlisted command');
  const allowed = await gated({ task_id: 'T2', command: 'printf "ok" > f' });
  assert.equal(allowed.ok, true);
  assert.equal(called, 1);
  // Empty allowlist = nothing may run (fail closed).
  const closed = await gateShellExecutor(inner, {}) ;
  const r = await closed({ task_id: 'T3', command: 'printf x' });
  assert.equal(r.reason, 'COMMAND_NOT_ALLOWLISTED');
});

test('WS754-14 noneExecutor fails closed for both shell and agent tasks', async () => {
  assert.equal((await noneExecutor({ command: 'echo hi' })).reason, 'SHELL_EXECUTION_NOT_ENABLED');
  assert.equal((await noneExecutor({})).reason, 'AGENT_EXECUTOR_NOT_CONFIGURED');
});

test('WS754-15 runByMode refuses an invalid selection before any execution', async () => {
  const r = await runByMode({ valid: false, code: 'MODE_INVALID' }, { goal: 'anything' });
  assert.equal(r.ok, false);
  assert.equal(r.conclusion, 'BLOCKED');
  assert.equal(r.reason, 'MODE_SELECTION_INVALID');
  const s = await selectAndRun({ explicitMode: 'root', goal: 'x' });
  assert.equal(s.selection.valid, false);
  assert.equal(s.result.ok, false);
});