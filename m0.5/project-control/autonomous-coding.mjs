#!/usr/bin/env node
/**
 * WS659 Autonomous Coding Cycle (composition only, no new engine).
 *
 * REQUEST -> RESEARCH/ANALYZE (classify + file hashes) -> PLAN ->
 * DECOMPOSE (split when the estimate exceeds the served budget) ->
 * SELECT MODEL (verified snapshot consume) -> CODE (injected model
 * runner edits an isolated copy) -> TEST/REPAIR (existing coding
 * coordinator cycle in sandbox, at most one repair) -> VERIFY (DF-3
 * via coordinator) -> CHECKPOINT (board checkpoint preserved) ->
 * REPORT (JSON + stages).
 *
 * Every stage reuses existing modules: task classifier (WS641),
 * snapshot pipeline (WS643), resource policy (WS655A/657) and the
 * coding coordinator cycle (WS632/657). The model runner is injected;
 * production code in this repo never spawns a model by itself (the CLI
 * wires an OpenCode runner explicitly). Authorization stays with the
 * coordinator gate passed in by the caller.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyTask, estimateContextRequired } from './task-intelligence-router.mjs';
import { consumeVerifiedSnapshot } from './model-snapshot-pipeline.mjs';
import { checkPolicyDispatch, tierUsableBudget, contextProfileOf, resolveMeasuredContext, evaluateDispatchBoundary, deriveRefDispatchPolicy } from './local-resource-policy.mjs';
import { selectModelForTask } from './model-registry.mjs';
import { recordExperience, getExperience, summarizeExperience, updatePolicy, appendExperiences, loadExperiences, deriveAdaptivePlan, inspectExperienceStore, assessExperienceReadiness, repairExperienceStore, resolveExperienceMode, evaluateExperienceGate } from './adaptive-experience.mjs';
import { runCodingCoordinatorCycle } from './local-coding-loop.mjs';
import os from 'node:os';

export const AUTONOMOUS_CYCLE_SCHEMA = 'cai-autonomous-coding-cycle-v1';

// WS660: decision detection heuristics in the sense of the existing
// classifier vocabulary -- a task is a decision point when its own
// text frames a choice (options/tradeoff/approach) rather than a
// directed fix. Deterministic, same style as classifyTask rules.
const DECISION_PATTERNS = [
  /option/i, /alternatives?/i, /trade-?offs?/i, /approach(es)?/i,
  /choose between/i, /which (one|file|method|strategy)/i,
  /should (we|i|the code)/i, /phương án/i, /lựa chọn/i, /nên (dùng|thêm|sửa)/i,
];
export function detectDecisionPoint(task = {}) {
  const text = `${task.title || ''} ${task.description || ''} ${(task.options || []).join(' ')}`;
  const matched = DECISION_PATTERNS.filter((re) => re.test(text)).map((re) => String(re));
  return { isDecision: matched.length > 0, matched };
}

// Decision records persist append-only into the workspace and are
// hash-covered line by line.
export function appendDecisionRecord(workspaceDir, record) {
  const dir = path.resolve(workspaceDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'decision-records.jsonl');
  const line = `${JSON.stringify(record)}\n`;
  fs.appendFileSync(file, line);
  return { file, sha256: sha(line) };
}

export function readDecisionRecords(workspaceDir) {
  const file = path.join(path.resolve(workspaceDir), 'decision-records.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// Pure consultation scoring: proposals are scored against explicit
// criteria derived from the task (mentions of declared files, naming
// the verification command, bounded single-fix framing). Proposals
// that touch origin directly are penalized. Ties resolve to the
// first consulted model (caller order = trust order).
export function scoreConsultationProposals({ task, proposals = [] }) {
  const scored = proposals.map((p) => {
    const text = String(p.text || '');
    let score = 0;
    const reasons = [];
    for (const f of task.files || []) {
      if (text.includes(f)) { score += 2; reasons.push(`mentions ${f}`); }
    }
    if (task.testCommand && text.includes(task.testCommand)) { score += 2; reasons.push('names verification command'); }
    if (/repair|fix in one|single (fix|change|edit)/i.test(text)) { score += 1; reasons.push('bounded single-fix framing'); }
    if (/apply directly|edit origin|push to master/i.test(text)) { score -= 5; reasons.push('proposes touching origin directly (penalized)'); }
    if (text.length > 4000) { score -= 1; reasons.push('over-length proposal'); }
    return { ref: p.ref, score, reasons, selected: false };
  });
  let best = null;
  for (const s of scored) if (!best || s.score > best.score) best = s;
  if (best) best.selected = true;
  return { scored, chosenRef: best?.ref ?? null, chosenScore: best?.score ?? null };
}

// WS690: boundary check shared by the three spawn sites below. Returns
// null when allowed, or a denial object when denied. `dispatchPolicy`
// carries {hosting, servingContext, hasCleanPassForTask,
// memAvailableMiB, reserveMiB, complex, expectedRepairs, taskType,
// estimateTokens, fileCount} from the caller.
function dispatchBoundaryDeny(ref, dispatchPolicy, estimateTokensOverride = undefined) {
  if (!dispatchPolicy) return null;
  const verdict = evaluateDispatchBoundary({
    taskType: dispatchPolicy.taskType || 'CODING',
    estimateTokens: Number.isInteger(estimateTokensOverride) && estimateTokensOverride > 0 ? estimateTokensOverride : dispatchPolicy.estimateTokens,
    fileCount: dispatchPolicy.fileCount,
    servingContext: Number.isInteger(dispatchPolicy.servingContext) && dispatchPolicy.servingContext > 0 ? dispatchPolicy.servingContext : undefined,
    hasCleanPassForTask: dispatchPolicy.hasCleanPassForTask === true,
    // WS693B: a derived policy may carry the normalized snapshot ref
    // (e.g. meta-muse-ember-1.1-free) while the runtime ref keeps the
    // provider's colon form; the derived identity wins for classification.
    model: dispatchPolicy.model || ref,
    hosting: dispatchPolicy.hosting || null,
    memAvailableMiB: dispatchPolicy.memAvailableMiB,
    reserveMiB: dispatchPolicy.reserveMiB,
    complex: dispatchPolicy.complex === true,
    expectedRepairs: dispatchPolicy.expectedRepairs,
  });
  if (verdict.ok) return null;
  return { ref, denied: true, code: verdict.code || 'DISPATCH_POLICY_DENIED', verdict };
}

// WS660 consultation runner: asks one pinned model ref (via the
// isolated OpenCode profile the caller supplies) to propose approaches
// as TEXT only -- it never edits files (plan agent, scratch workdir).
export function makeConsultationRunner({ ref, configDir = null, timeoutMs = 300000, dispatchPolicy = null } = {}) {
  return async function consultModel({ prompt }) {
    const deny = dispatchBoundaryDeny(ref, dispatchPolicy, Math.ceil(String(prompt || '').length / 4));
    if (deny) return { ref, text: '', exitCode: null, denied: true, code: deny.code, verdict: deny.verdict };
    const env = { ...process.env };
    if (configDir) env.OPENCODE_CONFIG_DIR = configDir;
    const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws660-consult-'));
    try {
      const r = spawnSync('opencode', ['run', '--standalone', '--archived', '--auto', '--agent', 'plan', '--model', ref, '--title', 'autonomous-decision-consult', prompt], {
        cwd: workdir, encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 16 * 1024 * 1024,
      });
      return { ref, text: (r.stdout || '').slice(0, 8000), exitCode: r.status ?? null, timedOut: r.error?.code === 'ETIMEDOUT' };
    } finally {
      fs.rmSync(workdir, { recursive: true, force: true });
    }
  };
}
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// Decompose a task whose estimate exceeds the usable budget of the
// serving context into one subtask per declared file (never a silent
// truncation). Single-budget tasks stay a single subtask.
export function decomposeTask({ files = [], estimateTokens, servingContext }) {
  const usable = tierUsableBudget(servingContext);
  if (!Number.isInteger(estimateTokens) || estimateTokens <= usable) {
    return { subtasks: [{ index: 0, files: [...files], estimateTokens }], split: false, usableBudget: usable };
  }
  if (!files.length) return { subtasks: [{ index: 0, files: [], estimateTokens }], split: false, usableBudget: usable };
  const perFile = Math.ceil(estimateTokens / files.length);
  return {
    split: true,
    usableBudget: usable,
    subtasks: files.map((f, i) => ({ index: i, files: [f], estimateTokens: perFile })),
  };
}

export function extractWorkdirDiff(workdir) {
  const r = spawnSync('git', ['diff', '--', '.'], { cwd: workdir, encoding: 'utf8', timeout: 60000 });
  return r.status === 0 ? (r.stdout || '') : '';
}

// WS661: extract a unified diff from model output text (fenced or raw).
export function extractDiffText(text) {
  const s = String(text || '');
  const fenced = s.match(/```(?:diff|patch)?\s*\n([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : s;
  const start = body.search(/^diff --git /m);
  if (start < 0) return '';
  return body.slice(start);
}

export function applyDiffToWorkdir(workdir, diffText) {
  if (!diffText || !String(diffText).trim()) return { ok: false, reason: 'EMPTY_DIFF' };
  const patchPath = path.join(workdir, '.ws661-model.patch');
  fs.writeFileSync(patchPath, String(diffText).endsWith('\n') ? String(diffText) : `${diffText}\n`);
  const check = spawnSync('git', ['apply', '--check', patchPath], { cwd: workdir, encoding: 'utf8', timeout: 60000 });
  if (check.status !== 0) {
    return { ok: false, reason: 'PATCH_CHECK_FAILED', detail: String(check.stderr || check.stdout || '').trim().slice(0, 400) };
  }
  const applied = spawnSync('git', ['apply', patchPath], { cwd: workdir, encoding: 'utf8', timeout: 60000 });
  try { fs.rmSync(patchPath, { force: true }); } catch {}
  if (applied.status !== 0) {
    return { ok: false, reason: 'PATCH_APPLY_FAILED', detail: String(applied.stderr || applied.stdout || '').trim().slice(0, 400) };
  }
  return { ok: true };
}

// WS661 diff-only runner: the model receives ONLY the excerpt of the
// region to change (never the whole file) plus the patch contract,
// replies with a unified diff and nothing else (plan agent, single
// turn, no tool rounds), and the controller applies the diff itself
// with git apply --check first. This removes the read→edit tool loop
// that consumed the whole budget in the WS660 self-dev failures.
export function makeDiffOnlyRunner({ ref, configDir = null, timeoutMs = 300000, dispatchPolicy = null } = {}) {
  return async function diffOnlyRunner({ workdir, task, patch, excerpt: excerptArg, repairContext }) {
    const deny = dispatchBoundaryDeny(ref, dispatchPolicy, Math.ceil((String(excerptArg ?? task?.excerpt ?? '').length + String(task?.description ?? patch?.acceptance ?? '').length) / 4));
    if (deny) return { exitCode: null, timedOut: false, applied: false, denied: true, code: deny.code, verdict: deny.verdict };
    // WS669: support both contracts -- the patch pipeline passes
    // {patch, excerpt} and applies the returned diff itself; the older
    // cycle passes {task} and expects this runner to apply in place.
    const files = patch?.files || task?.files || [];
    const excerpt = String(excerptArg ?? task?.excerpt ?? '');
    const description = patch?.acceptance || task?.description || '';
    const prompt = [
      `You are given one excerpt of ${files.join(', ')} (the ONLY region you may change):`,
      '--- excerpt start ---',
      excerpt,
      '--- excerpt end ---',
      `Task: ${description}`,
      repairContext?.applyError ? `Your previous diff failed to apply: ${repairContext.applyError}. Produce a corrected diff.` : '',
      'Output ONLY a unified diff (starting with "diff --git") that applies with git apply. No prose, no fences, no explanations.',
    ].filter(Boolean).join('\n');
    const env = { ...process.env };
    if (configDir) env.OPENCODE_CONFIG_DIR = configDir;
    const r = spawnSync('opencode', ['run', '--standalone', '--archived', '--auto', '--agent', 'plan', '--model', ref, '--title', 'autonomous-diff-only', prompt], {
      cwd: workdir, encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 16 * 1024 * 1024,
    });
    const timedOut = r.error?.code === 'ETIMEDOUT';
    const diffText = timedOut ? '' : extractDiffText(r.stdout || '');
    if (!diffText) {
      return { exitCode: r.status ?? null, timedOut, applied: false, applyError: timedOut ? 'MODEL_TIMEOUT_NO_OUTPUT' : 'NO_DIFF_IN_OUTPUT', stdoutChars: (r.stdout || '').length };
    }
    if (patch) {
      // Patch pipeline: controller validates scope and applies itself.
      return { exitCode: r.status ?? null, timedOut, applied: false, diffText, stdoutChars: (r.stdout || '').length };
    }
    const applied = applyDiffToWorkdir(workdir, diffText);
    return { exitCode: r.status ?? null, timedOut, applied: applied.ok, editedDirectly: applied.ok, applyError: applied.ok ? null : `${applied.reason}: ${applied.detail || ''}`, diffChars: diffText.length };
  };
}

async function runVerifyAttempt({ root, request, diffText, workspace, authorizeDispatch, policyDispatch, requireDispatchPolicy = false }) {
  return runCodingCoordinatorCycle({
    root, request, diffText, workspace, runTests: true, authorizeDispatch, policyDispatch, requireDispatchPolicy,
  });
}

// Full cycle. `modelRunner` is injected: async ({workdir, subtask, task, repairContext})
// => edits files inside workdir (an isolated git copy). `snapshot` is a
// verified envelope from WS643; `entries`/`pins`/`evidenceRoot` are its
// consume inputs. Returns a report object; writes autonomous-report.json
// into the workspace when provided.
export async function runAutonomousCodingCycle({
  root, workspace, task, snapshot, snapshotConsumeOpts = {},
  modelRunner, authorizeDispatch, policyDispatch = null,
  // WS695: production compositions set this true so a missing
  // policyDispatch fails closed in the loop instead of running ungated.
  requireDispatchPolicy = false,
  servingContext = 8192, hasCleanPassForTask = false, checkpoint = null,
  maxRepairs = 1, requestOverride = null,
  consultRunners = [],
  shadowSelectionOpts = null,
  experienceOpts = null,
} = {}) {
  const stages = [];
  const stage = (name, ok, detail = null) => stages.push({ stage: name, ok, detail });
  const rootAbs = path.resolve(root);
  const wsAbs = path.resolve(workspace);
  const fail = (reason, detail = null) => ({
    ok: false, schema: AUTONOMOUS_CYCLE_SCHEMA, status: 'FAILED', reason, detail, stages,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  });

  // RESEARCH + ANALYZE + PLAN (classifier over the request text)
  const classified = classifyTask({
    title: task.title, description: task.description, acceptance: task.acceptance,
    files: task.files, checkpoint, task_state: 'READY',
    ...(task.task_type ? { task_type: task.task_type } : {}),
  });
  if (!classified.ok) return fail('CLASSIFY_FAILED', classified.errors);
  const classification = classified.classification;
  const files = task.files || classification.files || [];
  const hashes = {};
  for (const rel of files) {
    const abs = path.join(rootAbs, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return fail('TARGET_FILE_NOT_FOUND', rel);
    hashes[rel] = shaFile(abs);
  }
  stage('research+analyze', true, { task_type: classification.task_type, files, hashes });
  stage('plan', true, { required_capabilities: classification.required_capabilities, context_required: classification.context_required });

  // WS660 decision consultation: when the task frames a choice, ask
  // each consulted model (text only, no edits) and score proposals
  // against explicit task-derived criteria. The chosen proposal is
  // recorded; execution still goes through evidence/verify below.
  const decision = detectDecisionPoint(task);
  let decisionRecord = null;
  if (decision.isDecision && consultRunners.length > 0) {
    const prompt = [
      `Task: ${task.title}`,
      `Context: ${task.description || ''}`,
      `Declared files: ${(task.files || []).join(', ')}`,
      `Verification: ${task.testCommand || 'n/a'}`,
      'Reply with a short plan (max 5 steps) for fixing this in ONE bounded change. Name the file(s) to change and how to verify with the test command. Prose only, no edits.',
    ].join('\n');
    const proposals = [];
    for (const consult of consultRunners) {
      try { proposals.push(await consult({ prompt })); }
      catch (e) { proposals.push({ ref: consult.ref || 'unknown', text: '', exitCode: null, timedOut: false, error: String(e?.message || e).slice(0, 160) }); }
    }
    const scoredResult = scoreConsultationProposals({ task, proposals });
    decisionRecord = {
      schema: 'cai-decision-record-v1',
      task_id: task.id ?? null,
      detected_patterns: decision.matched,
      consulted_refs: proposals.map((p) => p.ref),
      proposals: proposals.map((p) => ({ ref: p.ref, sha256: sha(p.text || ''), chars: (p.text || '').length, timed_out: Boolean(p.timedOut) })),
      scores: scoredResult.scored,
      chosen_ref: scoredResult.chosenRef,
      chosen_score: scoredResult.chosenScore,
      checkpoint_sha256: classification.checkpoint_sha256,
      authorization: { granted: false, decision: 'NOT_GRANTED' },
      at: new Date().toISOString(),
    };
    const appended = appendDecisionRecord(wsAbs, decisionRecord);
    decisionRecord.file = appended.file;
    decisionRecord.line_sha256 = appended.sha256;
    stage('decision-consultation', Boolean(scoredResult.chosenRef), { chosen_ref: scoredResult.chosenRef, score: scoredResult.chosenScore, record_file: 'decision-records.jsonl' });
  } else {
    stage('decision-consultation', true, { skipped: true, is_decision: decision.isDecision });
  }

  // DECOMPOSE against the usable budget (scaffold+reserve inside policy gate later)
  const estimate = estimateContextRequired({ textChars: (task.description || '').length + (task.title || '').length, fileCount: files.length });

  // WS676 persistent experience (opt-in): load the shared bounded store
  // once, before execution, and optionally derive bounded execution hints.
  // Loading/deriving never changes the verdict, acceptance criteria or
  // authorization: hints only choose INSIDE the caller's own envelope
  // (context estimate clamped to [1KiB, servingContext]; repair budget
  // clamped to [0, maxRepairs]). Everything applied is recorded in the
  // report (experience.applied) so it can be rolled back by the caller.
  let experienceStore = null;
  let adaptivePlan = null;
  let appliedHints = null;
  let experienceGate = null;
  let servingContextEff = servingContext;
  let maxRepairsEff = maxRepairs;
  // WS678 controlled rollout: an explicit mode gates read/hints/write.
  // No mode => LEGACY (WS675–677 semantics). Mode OFF => store untouched.
  const cycleModeInfo = (experienceOpts?.store || experienceOpts?.mode) ? resolveExperienceMode(experienceOpts) : null;
  if (experienceOpts?.mode && cycleModeInfo && !experienceOpts.store && (cycleModeInfo.mode === 'RECORD' || cycleModeInfo.mode === 'ADAPTIVE' || cycleModeInfo.invalidMode)) {
    // WS680 F1: explicit mode without a store fails closed, visibly —
    // never a silent OFF. The cycle continues with experience disabled.
    const f1Reason = cycleModeInfo.invalidMode ? 'INVALID_EXPERIENCE_MODE' : 'STORE_PATH_REQUIRED';
    experienceGate = { mode: cycleModeInfo.mode, allowed: false, reason: f1Reason, read: false, write: false, hints: false, preference: false, authorization: { granted: false, decision: 'NOT_GRANTED' } };
    experienceStore = { ok: false, reason: f1Reason, mode: cycleModeInfo.mode, gate: experienceGate, authorization: { granted: false, decision: 'NOT_GRANTED' } };
    stage('experience-store', false, { reason: f1Reason, mode: cycleModeInfo.mode });
  } else if (experienceOpts?.store && cycleModeInfo?.mode === 'OFF') {
    // OFF: no read, no write — the store stays byte-identical. The gate is
    // still evaluated (pure, no I/O) so the persist step below is provably
    // blocked by `gate.write === false` rather than by an absent variable.
    experienceGate = evaluateExperienceGate(cycleModeInfo, null);
    experienceStore = { ok: true, skipped: true, reason: 'MODE_OFF', mode: 'OFF', storeUntouched: true, gate: experienceGate, authorization: { granted: false, decision: 'NOT_GRANTED' } };
    stage('experience-store', true, { skipped: true, reason: 'MODE_OFF' });
  } else if (experienceOpts?.store) {
    try {
      const health = inspectExperienceStore(experienceOpts.store, { limit: experienceOpts.limit });
      experienceGate = evaluateExperienceGate(cycleModeInfo, health);
      const loaded = experienceGate.read
        ? loadExperiences(experienceOpts.store, { limit: experienceOpts.limit })
        : { ok: false, reason: experienceGate.reason, file: experienceOpts.store, entries: [], corrupt: health.corrupt || 0, corruptReasons: health.corruptReasons || {}, valid: 0, duplicates: health.duplicates || 0, bytes: health.bytes || 0, lines: health.lines || 0 };
      experienceStore = { file: loaded.file, ok: loaded.ok, reason: loaded.reason || null, loaded: loaded.entries.length, corrupt: loaded.corrupt || 0, corruptReasons: loaded.corruptReasons || {}, valid: loaded.valid || 0, duplicates: loaded.duplicates || 0, bytes: loaded.bytes || 0, lines: loaded.lines || 0, health, ...(cycleModeInfo?.mode !== 'LEGACY' ? { mode: cycleModeInfo.mode, gate: experienceGate } : {}) };
      // store entries seed the in-memory experience used below (cross-session)
      experienceOpts = { ...experienceOpts, entries: [...loaded.entries, ...(experienceOpts.entries || [])] };
      stage('experience-store', loaded.ok, { loaded: experienceStore.loaded, corrupt: experienceStore.corrupt, health_status: health.status });
      if (loaded.ok && experienceGate.hints && experienceOpts.adaptive !== false) {
        adaptivePlan = deriveAdaptivePlan(loaded.entries, {
          taskType: classification.task_type,
          capabilities: classification.required_capabilities,
          servingContext, estimateTokens: estimate, maxRepairs,
          nowIso: experienceOpts.nowIso || null,
          // WS679: measured per-model ceiling (WS673D) bounds the hint.
          maxServingContext: contextProfileOf(experienceOpts.modelRef || null)?.maxContext ?? null,
        });
        appliedHints = { servingContext: null, maxRepairs: null };
        if (adaptivePlan.hints.servingContextHint !== null) {
          servingContextEff = adaptivePlan.hints.servingContextHint;
          appliedHints.servingContext = servingContextEff;
        }
        // WS679 measured-context ceiling: neither a hint nor the caller
        // envelope may exceed the model's measured-safe maximum (WS673D).
        const measuredProfile = contextProfileOf(experienceOpts.modelRef || null);
        if (measuredProfile) {
          const resolvedCtx = resolveMeasuredContext({ modelId: measuredProfile.modelId, requestedContext: servingContextEff });
          if (resolvedCtx.ok && resolvedCtx.context !== servingContextEff) {
            servingContextEff = resolvedCtx.context;
            appliedHints.servingContextMeasuredMax = resolvedCtx.context;
          }
        }
        if (adaptivePlan.hints.repairBudgetHint !== null) {
          maxRepairsEff = adaptivePlan.hints.repairBudgetHint;
          appliedHints.maxRepairs = maxRepairsEff;
        }
        stage('experience-adaptive', adaptivePlan.changed, { changed: adaptivePlan.changed, applied: appliedHints });
      }
    } catch (e) {
      // Explicit modes fail closed: if the store cannot be inspected/loaded
      // we cannot prove it healthy, so the persist step stays blocked.
      // LEGACY keeps its WS675–677 behaviour (append still attempted).
      if (cycleModeInfo && cycleModeInfo.mode !== 'LEGACY') {
        experienceGate = evaluateExperienceGate(cycleModeInfo, { status: 'BLOCKED', reason: 'STORE_ACCESS_ERROR' });
      }
      experienceStore = { ok: false, reason: 'STORE_LOAD_ERROR', error: String(e?.message || e).slice(0, 200), ...(cycleModeInfo?.mode && cycleModeInfo.mode !== 'LEGACY' ? { mode: cycleModeInfo.mode, gate: experienceGate } : {}) };
      stage('experience-store', false, { error: experienceStore.error });
    }
  }

  const decomposition = decomposeTask({ files, estimateTokens: estimate, servingContext: servingContextEff });
  stage('decompose', true, { split: decomposition.split, subtasks: decomposition.subtasks.length, usable_budget: decomposition.usableBudget });

  // SELECT MODEL (verified snapshot consume; first heavy/light ref by task type)
  const consumed = consumeVerifiedSnapshot(snapshot, snapshotConsumeOpts);
  if (!consumed.ok) return fail('SNAPSHOT_CONSUME_FAILED', consumed.reason || consumed.detail || null);
  const route = classification.task_type === 'CODING' || classification.task_type === 'DEBUGGING' ? 'heavy' : 'light';
  const selectedRef = consumed.routes[route]?.[0] || consumed.routes.heavy?.[0] || consumed.routes.light?.[0] || null;
  stage('select-model', Boolean(selectedRef), { ref: selectedRef, route, snapshot_content_hash: consumed.content_hash });

  // WS666 shadow selection: proposal only, never alters execution.
  // Any selection failure is recorded and the cycle continues.
  let shadowSelection = null;
  if (shadowSelectionOpts) {
    try {
      const regModels = shadowSelectionOpts.models || [];
      const sel = selectModelForTask(regModels, {
        taskType: classification.task_type,
        requiredCapabilities: classification.required_capabilities,
        contextRequired: classification.context_required + 1024, // + output reserve; scaffold (~3700) sits inside the estimator's 4096 base
        privacySensitive: shadowSelectionOpts.privacySensitive === true,
        nowIso: shadowSelectionOpts.nowIso || null,
      });
      shadowSelection = {
        status: 'SHADOW_ONLY',
        task_type: classification.task_type,
        context_required: classification.context_required,
        privacy_sensitive: shadowSelectionOpts.privacySensitive === true,
        selected: sel.selected,
        rejected: sel.ranked.filter((r) => !r.eligible).map((r) => ({ ref: r.ref, reasons: r.reasons })),
        registry_hash: shadowSelectionOpts.registryHash || null,
        registry_version: shadowSelectionOpts.registryVersion || null,
        evidence_at: shadowSelectionOpts.evidenceAt || null,
        evidence_expires_after_days: shadowSelectionOpts.staleAfterDays ?? null,
        authorization: { granted: false, decision: 'NOT_GRANTED' },
      };
      stage('model-selection-shadow', Boolean(sel.selected), { selected_ref: sel.selected?.ref || null, rejected: shadowSelection.rejected.length });
    } catch (e) {
      shadowSelection = { status: 'SHADOW_ONLY', error: String(e?.message || e).slice(0, 200), selected: null };
      stage('model-selection-shadow', false, { error: shadowSelection.error });
    }
  }

  if (typeof modelRunner !== 'function') return fail('MODEL_RUNNER_REQUIRED');

  // CODE (+ at most one REPAIR) in an isolated copy.
  const codeDir = path.join(wsAbs, 'code-copy');
  fs.mkdirSync(wsAbs, { recursive: true });
  const cp = spawnSync('cp', ['-a', rootAbs, codeDir], { encoding: 'utf8', timeout: 300000 });
  if (cp.status !== 0) return fail('COPY_FAILED', String(cp.stderr || '').slice(0, 200));
  let repairs = 0;
  let diffText = '';
  let lastRunnerResult = null;
  const runModel = async (repairContext = null) => {
    lastRunnerResult = await modelRunner({ workdir: codeDir, subtask: decomposition.subtasks[0], task, repairContext });
    return lastRunnerResult;
  };
  await runModel(null);
  diffText = extractWorkdirDiff(codeDir);
  stage('code', true, { diff_chars: diffText.length, diff_sha256: sha(diffText), selected_ref: selectedRef, runner: lastRunnerResult });

  // Policy gate (when configured) is applied by the verify cycle itself.
  // Policy gate only when the caller configured one; null means the
  // verify cycle runs exactly as before WS657 (no gate, no backstop).
  const effectivePolicy = policyDispatch
    ? { ...policyDispatch, checkpoint: classification.checkpoint }
    : null;

  const request = requestOverride || {
    id: task.id, title: task.title, description: task.description,
    files, testCommand: task.testCommand, acceptance: task.acceptance,
  };
  let attempt = 0;
  let verify = null;
  for (;;) {
    attempt += 1;
    const wsAttempt = path.join(wsAbs, `verify-${attempt}`);
    verify = await runVerifyAttempt({
      root: rootAbs, request, diffText,
      workspace: wsAttempt, authorizeDispatch, policyDispatch: effectivePolicy, requireDispatchPolicy,
    });
    const outcome = verify.report?.outcome || verify.stages?.at(-1)?.reason || verify.reason || 'UNKNOWN';
    stage('test+verify', outcome === 'DONE_VERIFIED', { attempt, outcome, task_state: verify.report?.task?.state ?? null });
    if (outcome === 'DONE_VERIFIED') break;
    if (repairs >= maxRepairsEff) break;
    repairs += 1;
    stage('repair', true, { repair: repairs, of_max: maxRepairsEff, adaptive: maxRepairsEff !== maxRepairs });
    await runModel({ failedOutcome: outcome, attempt, applyError: lastRunnerResult?.applyError || null });
    diffText = extractWorkdirDiff(codeDir);
  }

  const verified = verify?.report?.outcome === 'DONE_VERIFIED';
  // WS675 adaptive experience (opt-in, caller-owned store): record this
  // cycle's outcome, attach the most relevant prior experience, and derive
  // a bounded per-taskType preference PROPOSAL.
  // Proposal-only like shadow selection: never alters execution,
  // authorization, or the verdict above. Without experienceOpts the
  // report carries `experience: null` and prior behaviour is unchanged.
  let experience = null;
  if (experienceOpts) {
    try {
      const nowIso = experienceOpts.nowIso || new Date().toISOString();
      const recorded = recordExperience(experienceOpts.entries || [], {
        taskType: classification.task_type,
        modelRef: experienceOpts.modelRef || selectedRef,
        capabilities: classification.required_capabilities,
        outcome: verify?.report?.outcome || (verified ? 'DONE_VERIFIED' : 'UNKNOWN'),
        evidenceSha256: experienceOpts.evidenceSha256 || (diffText ? sha(diffText) : null),
        at: nowIso,
        source: 'autonomous-coding',
        metrics: { estimateTokens: estimate, repairsUsed: repairs, split: decomposition.split },
      }, { limit: experienceOpts.limit, nowIso });
      experience = {
        recorded: recorded.ok,
        reason: recorded.reason,
        record: recorded.record,
        relevant: getExperience(recorded.entries, {
          taskType: classification.task_type, modelRef: experienceOpts.modelRef || selectedRef,
          capabilities: classification.required_capabilities, limit: 3, nowIso,
        }),
        summary: summarizeExperience(recorded.entries),
        policy: updatePolicy(recorded.entries, experienceOpts.policy || {}, {
          minRuns: experienceOpts.minRuns, maxModelsPerTask: experienceOpts.maxModelsPerTask,
        }),
        plan: adaptivePlan,
        applied: appliedHints,
        store: experienceStore,
        entries: recorded.entries,
      };
      // WS676 persistence: this cycle's outcome is appended to the shared
      // bounded store (dedup by evidence, integrity sha per line). A second
      // append of the same work is a no-op — nothing is recorded twice.
      if (experienceOpts?.store && recorded.ok && experienceGate?.write !== false) {
        try {
          const persisted = appendExperiences(experienceOpts.store, [recorded.record], { limit: experienceOpts.limit, nowIso });
          experience.store = { ...experience.store, appended: persisted.appended, duplicates: persisted.duplicates, ok: persisted.ok, health: inspectExperienceStore(experienceOpts.store, { limit: experienceOpts.limit }) };
          stage('experience-store-persist', persisted.ok, { appended: persisted.appended, duplicates: persisted.duplicates });
        } catch (e) {
          stage('experience-store-persist', false, { error: String(e?.message || e).slice(0, 200) });
        }
      }
      stage('experience', recorded.ok, { recorded: recorded.ok, total: recorded.entries.length, policy_changed: experience.policy.changed });
    } catch (e) {
      experience = { recorded: false, error: String(e?.message || e).slice(0, 200) };
      stage('experience', false, { error: experience.error });
    }
  }
  const report = {
    ok: verified,
    schema: AUTONOMOUS_CYCLE_SCHEMA,
    status: verified ? 'DONE_VERIFIED' : 'FAILED',
    task_id: task.id,
    classification: { task_type: classification.task_type, required_capabilities: classification.required_capabilities },
    decomposition: { split: decomposition.split, subtasks: decomposition.subtasks },
    selected_model: selectedRef,
    attempts: attempt,
    repairs,
    diff_sha256: sha(diffText),
    checkpoint: classification.checkpoint,
    checkpoint_sha256: classification.checkpoint_sha256,
    stages,
    verify: verify?.report ? { outcome: verify.report.outcome, task: verify.report.task, cycle: verify.report.cycle } : null,
    decision_record: decisionRecord,
    shadow_selection: shadowSelection,
    experience,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'coordinator gate remains the only dispatch authority' },
  };
  try {
    fs.mkdirSync(wsAbs, { recursive: true });
    fs.writeFileSync(path.join(wsAbs, 'autonomous-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  } catch { /* returned report is authoritative */ }
  return report;
}

// CLI model runner factory: drives the installed OpenCode CLI inside
// the isolated copy with an explicit model ref (no plugin/config edits;
// the caller supplies OPENCODE_CONFIG_DIR etc. via env). Used only by
// the CLI entry point below, never by library callers/tests.
export function makeOpenCodeModelRunner({ ref, agent = 'build', configDir = null, timeoutMs = 300000, excerptFiles = false, dispatchPolicy = null } = {}) {
  return async function modelRunner({ workdir, task, repairContext }) {
    const deny = dispatchBoundaryDeny(ref, dispatchPolicy, Math.ceil(JSON.stringify(task || {}).length / 4));
    if (deny) return { exitCode: null, denied: true, code: deny.code, verdict: deny.verdict };
    let excerptBlock = '';
    if (excerptFiles) {
      const parts = [];
      for (const rel of task.files || []) {
        try {
          const content = fs.readFileSync(path.join(workdir, rel), 'utf8');
          parts.push(`--- ${rel} ---\n${content.slice(0, 12000)}`);
        } catch {}
      }
      if (parts.length) excerptBlock = `\nFile contents (already provided — do not re-read these files):\n${parts.join('\n')}\n`;
    }
    const prompt = repairContext
      ? `The previous fix did not pass verification (${repairContext.failedOutcome}). Fix ${task.files.join(', ')} now and run ${task.testCommand} to verify. Be concise; make one corrected fix.${excerptBlock}`
      : `${task.description}\nFiles: ${task.files.join(', ')}. Verify by running: ${task.testCommand}. Be concise and finish quickly; edit the file directly.${excerptBlock}`;
    const env = { ...process.env };
    if (configDir) env.OPENCODE_CONFIG_DIR = configDir;
    const r = spawnSync('opencode', ['run', '--standalone', '--archived', '--auto', '--agent', agent, '--model', ref, '--title', 'autonomous-coding', prompt], {
      cwd: workdir, encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 16 * 1024 * 1024,
    });
    return { exitCode: r.status ?? null, stdoutChars: (r.stdout || '').length, timedOut: r.error?.code === 'ETIMEDOUT' };
  };
}

// WS668 patch-based self-development: discovery -> bounded excerpts ->
// per-patch generation -> scope validation -> apply to isolated copy ->
// coordinator test/verify per patch, checkpoint after each patch.
// patchRunner contract: async ({workdir, patch, excerpt, repairContext})
//   => {diffText} (cycle validates scope and applies it itself), or
//   => {editedDirectly:true} after editing workdir (cycle extracts diff).
export function discoverFiles({ workdir, keywords = [], maxFiles = 10, maxReadBytes = 262144 } = {}) {
  const hits = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && e.name.endsWith('.mjs')) {
        let content = '';
        try { content = fs.readFileSync(full, 'utf8').slice(0, maxReadBytes); } catch {}
        let score = 0;
        for (const kw of keywords) {
          if (e.name.includes(kw)) score += 3;
          if (content.includes(kw)) score += 1;
        }
        if (score > 0) hits.push({ file: path.relative(workdir, full), score });
      }
    }
  };
  walk(path.resolve(workdir));
  return hits.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file)).slice(0, maxFiles).map((h) => h.file);
}

export function excerptAroundFile(workdir, rel, { needles = [], before = 6, after = 24, maxChars = 12000 } = {}) {
  const abs = path.join(path.resolve(workdir), rel);
  const text = fs.readFileSync(abs, 'utf8');
  const lines = text.split('\n');
  let start = 0;
  for (const needle of needles) {
    const idx = lines.findIndex((l) => l.includes(needle));
    if (idx >= 0) { start = Math.max(0, idx - before); break; }
  }
  const slice = lines.slice(start, start + before + after + 1).join('\n');
  const truncated = slice.length > maxChars;
  return {
    text: truncated ? slice.slice(0, maxChars) : slice,
    startLine: start + 1,
    truncated,
    totalLines: lines.length,
  };
}

function diffFilesOf(diffText) {
  const files = new Set();
  for (const m of String(diffText || '').matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)) files.add(m[2]);
  return [...files];
}

export async function runPatchSelfDevelopment({
  root, workspace, task, patchPlan = [], patchRunner,
  authorizeDispatch, policyDispatch = null, requireDispatchPolicy = false, servingContext = 16384, checkpoint = null,
} = {}) {
  const stages = [];
  const stage = (name, ok, detail = null) => stages.push({ stage: name, ok, detail });
  const rootAbs = path.resolve(root);
  const wsAbs = path.resolve(workspace);
  const fail = (reason, detail = null) => ({
    ok: false, schema: 'cai-self-development-patch-v1', status: 'FAILED', reason, detail, stages,
    checkpoint, authorization: { granted: false, decision: 'NOT_GRANTED' },
  });
  if (typeof patchRunner !== 'function') return fail('PATCH_RUNNER_REQUIRED');
  if (!patchPlan.length) return fail('EMPTY_PATCH_PLAN');

  fs.mkdirSync(wsAbs, { recursive: true });
  const codeDir = path.join(wsAbs, 'code-copy');
  const cp = spawnSync('cp', ['-a', rootAbs, codeDir], { encoding: 'utf8', timeout: 300000 });
  if (cp.status !== 0) return fail('COPY_FAILED', String(cp.stderr || '').slice(0, 200));
  stage('discover+copy', true, { root: rootAbs, patches: patchPlan.length });

  const checkpointFile = path.join(wsAbs, 'patch-checkpoints.json');
  const checkpoints = [];
  const saveCheckpoints = () => fs.writeFileSync(checkpointFile, `${JSON.stringify(checkpoints, null, 2)}\n`);

  for (const patch of patchPlan) {
    const allowed = new Set(patch.files || []);
    let verified = false;
    let lastError = null;
    for (let attempt = 0; attempt <= 1 && !verified; attempt++) {
      if (attempt > 0) stage('patch-repair', true, { patch: patch.id, attempt });
      const excerptInfo = excerptAroundFile(codeDir, patch.files[0], { needles: patch.needles || [] });
      stage('excerpt', true, { patch: patch.id, startLine: excerptInfo.startLine, truncated: excerptInfo.truncated });
      const produced = await patchRunner({ workdir: codeDir, patch, excerpt: excerptInfo.text, excerptInfo, repairContext: attempt > 0 ? { applyError: lastError } : null });
      let diffText = produced?.diffText || '';
      if (produced?.editedDirectly) {
        diffText = extractWorkdirDiff(codeDir);
      } else if (diffText) {
        const scope = diffFilesOf(diffText);
        if (!scope.length || scope.some((f) => !allowed.has(f))) {
          lastError = `PATCH_SCOPE_VIOLATION: ${scope.join(',')}`;
          stage('patch-validation', false, { patch: patch.id, reason: lastError });
          continue;
        }
        const applied = applyDiffToWorkdir(codeDir, diffText);
        if (!applied.ok) {
          lastError = `${applied.reason}: ${applied.detail || ''}`;
          stage('patch-validation', false, { patch: patch.id, reason: lastError });
          continue;
        }
        diffText = extractWorkdirDiff(codeDir);
      }
      if (!diffText) { lastError = 'NO_DIFF_PRODUCED'; stage('patch-validation', false, { patch: patch.id, reason: lastError }); continue; }
      stage('patch-apply', true, { patch: patch.id, diff_chars: diffText.length, diff_sha256: sha(diffText) });
      const cumulative = extractWorkdirDiff(codeDir);
      const request = {
        id: `${task.id}-${patch.id}`, title: patch.acceptance || patch.id,
        description: task.description, files: patch.files,
        testCommand: task.testCommand, acceptance: patch.acceptance || task.acceptance || '',
      };
      const verify = await runCodingCoordinatorCycle({
        root: rootAbs, request, diffText: cumulative,
        workspace: path.join(wsAbs, `verify-${patch.id}-${attempt + 1}`),
        runTests: true, authorizeDispatch, policyDispatch, requireDispatchPolicy,
      });
      const outcome = verify.report?.outcome || verify.stages?.at(-1)?.reason || 'UNKNOWN';
      verified = outcome === 'DONE_VERIFIED';
      stage('patch-test-verify', verified, { patch: patch.id, attempt: attempt + 1, outcome });
      if (!verified) lastError = outcome;
    }
    checkpoints.push({
      patch: patch.id, files: patch.files, acceptance: patch.acceptance || null,
      verified, error: verified ? null : lastError,
      diff_sha256: sha(extractWorkdirDiff(codeDir)),
      checkpoint: checkpoint ?? null,
    });
    saveCheckpoints();
    if (!verified) {
      const report = { ok: false, schema: 'cai-self-development-patch-v1', status: 'FAILED', task_id: task.id, stages, checkpoints, authorization: { granted: false, decision: 'NOT_GRANTED' } };
      fs.writeFileSync(path.join(wsAbs, 'self-development-report.json'), `${JSON.stringify(report, null, 2)}\n`);
      return report;
    }
  }
  const finalDiff = extractWorkdirDiff(codeDir);
  const report = {
    ok: true, schema: 'cai-self-development-patch-v1', status: 'DONE_VERIFIED',
    task_id: task.id, stages, checkpoints,
    patches_applied: patchPlan.map((p) => p.id),
    final_diff_sha256: sha(finalDiff),
    final_diff_chars: finalDiff.length,
    checkpoint,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
  fs.writeFileSync(path.join(wsAbs, 'self-development-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/autonomous-coding.mjs --task <task.json> --root <repo> --workspace <isolated-dir> --model-ref <provider/model> [--config-dir <opencode-config-dir>] [--snapshot <verified-snapshot.json>] [--shadow-registry <hosted-free-model-registry.json>] [--privacy-sensitive]',
    '  Runs the full cycle with a real OpenCode model runner in isolated copies. --shadow-registry records a SHADOW_ONLY selection proposal (never dispatches).',
    '  --experience-store <jsonl> loads/appends the shared bounded experience store (dedup by evidence sha); --no-experience-adaptive disables bounded execution hints (proposal-only).',
    '  --experience-status <jsonl> prints a read-only readiness assessment (exit 0 READY/EMPTY, 1 DEGRADED, 2 BLOCKED). --experience-repair <jsonl> is dry-run by default; add --experience-repair-apply to rewrite atomically.',
    '  Runs the full cycle with a real OpenCode model runner in isolated copies.',
    '  NOTE: coordinator authorization still defaults to DENY unless --fixture-allow is passed (fixture stub).',
  ].join('\n'));
}
async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  // WS677 operational modes: read-only status, and repair that is dry-run
  // unless --experience-repair-apply is explicit. Neither runs a cycle.
  if (argv.includes('--experience-status')) {
    const store = get('--experience-status');
    if (!store || store.startsWith('--')) { usage(); return 2; }
    const report = assessExperienceReadiness(path.resolve(store), { limit: Number(get('--experience-limit') || 2000) });
    console.log(JSON.stringify(report, null, 2));
    return report.status === 'BLOCKED' ? 2 : report.status === 'DEGRADED' ? 1 : 0;
  }
  if (argv.includes('--experience-repair')) {
    const store = get('--experience-repair');
    if (!store || store.startsWith('--')) { usage(); return 2; }
    const report = repairExperienceStore(path.resolve(store), {
      limit: Number(get('--experience-limit') || 2000),
      dryRun: !argv.includes('--experience-repair-apply'),
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) return 2;
    if (report.dryRun && (report.removedCorrupt > 0 || report.removedDuplicates > 0 || report.pruned > 0)) return 1;
    return 0;
  }
  if (argv.includes('--help') || !get('--task') || !get('--workspace') || !get('--model-ref')) { usage(); return argv.includes('--help') ? 0 : 2; }
  const task = JSON.parse(fs.readFileSync(get('--task'), 'utf8'));
  const { buildVerifiedSnapshot } = await import('./model-snapshot-pipeline.mjs');
  // CLI builds the snapshot from the operational registry+pins in local-models/.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const fixtureEntries = get('--snapshot-entries') ? JSON.parse(fs.readFileSync(get('--snapshot-entries'), 'utf8')) : null;
  let snapshot;
  let consumeOpts;
  if (fixtureEntries) {
    const { createModelRegistry } = await import('./model-registry.mjs');
    const created = createModelRegistry(fixtureEntries.entries);
    if (!created.ok) { console.log(`AUTONOMOUS_CODING: BLOCKED REGISTRY_INVALID ${JSON.stringify(created.errors).slice(0, 300)}`); return 1; }
    const built = buildVerifiedSnapshot({
      registryEntries: fixtureEntries.entries, pins: fixtureEntries.pins,
      evidenceRoot: fixtureEntries.evidenceRoot, createdAt: '2026-12-12T00:00:00.000Z',
    });
    if (!built.ok) { console.log(`AUTONOMOUS_CODING: BLOCKED ${built.reason}`); return 1; }
    snapshot = built.envelope;
    consumeOpts = { registryEntries: fixtureEntries.entries, pins: fixtureEntries.pins, evidenceRoot: fixtureEntries.evidenceRoot };
  } else {
    console.log('AUTONOMOUS_CODING: BLOCKED --snapshot-entries required for CLI selection stage');
    return 1;
  }
  // WS691 default dispatch wiring: derive the boundary policy from the
  // verified snapshot entries for the pinned refs. A ref that cannot be
  // classified (not in snapshot, local >8192 requested, unknown local
  // profile) fails closed BEFORE any runner is constructed.
  const cliServing = get('--serving-context') ? Number(get('--serving-context')) : undefined;
  const drv = deriveRefDispatchPolicy({
    ref: get('--model-ref'), entries: fixtureEntries.entries, pins: fixtureEntries.pins,
    servingContext: cliServing, hasCleanPassForTask: true,
    noEscalation: argv.includes('--hosted-no-escalation'),
  });
  if (!drv.ok) { console.log(`AUTONOMOUS_CODING: BLOCKED ${drv.code} ref=${get('--model-ref')}`); return 2; }
  const consultRef = get('--consult-ref') || get('--model-ref');
  const consultDrv = consultRef === get('--model-ref') ? drv : deriveRefDispatchPolicy({
    ref: consultRef, entries: fixtureEntries.entries, pins: fixtureEntries.pins,
    servingContext: cliServing, hasCleanPassForTask: true,
    noEscalation: argv.includes('--hosted-no-escalation'),
  });
  if (!consultDrv.ok) { console.log(`AUTONOMOUS_CODING: BLOCKED ${consultDrv.code} ref=${consultRef}`); return 2; }
  // WS692 policy integrity: a caller-supplied --model-id may not override
  // the snapshot-derived identity.
  if (get('--model-id') && get('--model-id') !== get('--model-ref')) {
    console.log(`AUTONOMOUS_CODING: BLOCKED POLICY_OVERRIDE_DENIED --model-id must match --model-ref`);
    return 2;
  }
  // WS692: ungated execution is a fixture-only mode, never a production
  // default. --no-policy alone (without --allow-ungated-fixture) blocks.
  const ungatedFixture = argv.includes('--no-policy') && argv.includes('--allow-ungated-fixture') && process.env.CAI_UNGATED_FIXTURE === '1';
  if (argv.includes('--no-policy') && !ungatedFixture) {
    console.log('AUTONOMOUS_CODING: BLOCKED --no-policy requires --allow-ungated-fixture (fixture/dev only)');
    return 2;
  }
  if (ungatedFixture) console.log('AUTONOMOUS_CODING: WARNING ungated fixture mode (--allow-ungated-fixture); dispatch policy disabled');
  const report = await runAutonomousCodingCycle({
    // WS695: production CLI requires a dispatch policy by default; only
    // the explicit ungated-fixture mode may run without one.
    requireDispatchPolicy: !ungatedFixture,
    root: path.resolve(get('--root') || path.join(here, '../..')),
    workspace: path.resolve(get('--workspace')),
    task, snapshot, snapshotConsumeOpts: consumeOpts,
    modelRunner: argv.includes('--diff-only')
      ? makeDiffOnlyRunner({ ref: get('--model-ref'), configDir: get('--config-dir'), timeoutMs: Number(get('--model-timeout-ms') || 600000), dispatchPolicy: ungatedFixture ? null : drv.policy })
      : makeOpenCodeModelRunner({ ref: get('--model-ref'), configDir: get('--config-dir'), timeoutMs: Number(get('--model-timeout-ms') || 600000), excerptFiles: argv.includes('--excerpt-files'), dispatchPolicy: ungatedFixture ? null : drv.policy }),
    consultRunners: argv.includes('--no-consult')
      ? []
      : [makeConsultationRunner({ ref: get('--consult-ref') || get('--model-ref'), configDir: get('--config-dir'), timeoutMs: Number(get('--model-timeout-ms') || 600000), dispatchPolicy: ungatedFixture ? null : consultDrv.policy })],
    authorizeDispatch: argv.includes('--fixture-allow')
      ? async () => ({ decision: 'ALLOW', reason: 'WS659_FIXTURE_STUB' })
      : undefined,
    policyDispatch: argv.includes('--no-policy') && ungatedFixture
      ? null
      : {
          servingContext: drv.policy.servingContext,
          hasCleanPassForTask: true,
          ...(drv.kind === 'local' ? { modelId: get('--model-ref') } : { hostedRef: get('--model-ref'), hosting: drv.policy.hosting }),
          ...(get('--meminfo-path') ? { meminfoPath: path.resolve(get('--meminfo-path')) } : {}),
        },
    shadowSelectionOpts: get('--shadow-registry')
      ? (() => {
          const regPath = path.resolve(get('--shadow-registry'));
          const reg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
          const regSha = sha(fs.readFileSync(regPath));
          return {
            models: reg.models || [],
            registryHash: regSha,
            registryVersion: reg.schema_version ?? reg.schema ?? null,
            evidenceAt: reg.updated_at || null,
            staleAfterDays: 30,
            privacySensitive: argv.includes('--privacy-sensitive'),
            nowIso: new Date().toISOString(),
          };
        })()
      : null,
    // WS676 persistent experience: --experience-store points at the shared
    // bounded JSONL store (one path for every CAI component). Loading happens
    // before execution; the cycle outcome is appended at the end (dedup by
    // evidence sha -- running the same work twice records one line).
    // WS678: --experience-mode OFF|RECORD|ADAPTIVE (default legacy when the
    // flag is absent); OFF passes no experienceOpts at all.
    experienceOpts: (() => {
      const mode = get('--experience-mode');
      if (mode !== null && !['OFF', 'RECORD', 'ADAPTIVE'].includes(String(mode).toUpperCase())) { console.log(`AUTONOMOUS_CODING: BLOCKED --experience-mode must be OFF|RECORD|ADAPTIVE`); process.exit(2); }
      if (mode && String(mode).toUpperCase() === 'OFF') return null;
      const storeArg = get('--experience-store');
      const dirArg = get('--experience-store-dir');
      const store = storeArg ? path.resolve(storeArg) : (dirArg ? path.resolve(dirArg, 'experience-log.jsonl') : null);
      if (!store) {
        // WS680 F1: explicit RECORD/ADAPTIVE without a store fails closed
        // loudly instead of silently running with experience OFF.
        if (mode && String(mode).toUpperCase() !== 'OFF') { console.log(`AUTONOMOUS_CODING: BLOCKED --experience-store (or --experience-store-dir) required when --experience-mode is set`); process.exit(2); }
        return null;
      }
      return {
        store, limit: Number(get('--experience-limit') || 2000),
        ...(mode ? { mode: String(mode).toUpperCase(), adaptive: String(mode).toUpperCase() === 'ADAPTIVE' && !argv.includes('--no-experience-adaptive') } : { adaptive: !argv.includes('--no-experience-adaptive') }),
      };
    })(),
  });
  console.log(JSON.stringify({ ok: report.ok, status: report.status, selected_model: report.selected_model, attempts: report.attempts, repairs: report.repairs }, null, 2));
  return report.ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }).catch((e) => { console.error(e); process.exitCode = 1; });
}
