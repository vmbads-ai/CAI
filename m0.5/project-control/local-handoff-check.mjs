#!/usr/bin/env node
/**
 * WS583 offline handoff package checker (read-only).
 *
 * Verifies that the files/directories required for the offline MVP path —
 * and, for the full integrated suite, the project-control tests — exist in
 * this checkout. It never creates, copies, or writes anything: a missing
 * requirement is reported with the exact relative path and which tier
 * needs it. Exit 0 = structurally complete for the requested tier,
 * 1 = missing requirement, 2 = usage error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HANDOFF_CHECK_SCHEMA = 'cai-offline-handoff-check-v1';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

export const HANDOFF_TIERS = Object.freeze({
  mvp: Object.freeze([
    'package.json',
    'README.md',
    'AGENTS.md',
    'docs/LOCAL-MVP-HANDOFF.md',
    'docs/examples/local-task.sample.json',
    'm0.5/project-control/local-mvp-smoke.mjs',
    'm0.5/project-control/local-mvp-workflow.mjs',
    'm0.5/project-control/local-mvp-pack.mjs',
    'm0.5/project-control/local-coding-loop.mjs',
    'm0.5/project-control/local-cognitive-core.mjs',
    'm0.5/project-control/model-registry.mjs',
    'm0.5/project-control/task-intelligence-router.mjs',
    'm0.5/project-control/shared-model-core.mjs',
    'm0.5/project-control/model-snapshot-pipeline.mjs',
    'm0.5/project-control/model-inventory.mjs',
    'm0.5/project-control/local-model-identity.mjs',
    'm0.5/project-control/gguf-metadata.mjs',
    'm0.5/project-control/freellm-optimization.mjs',
    'm0.5/project-control/local-resource-policy.mjs',
    'm0.5/project-control/local-resource-provider.mjs',
    'm0.5/project-control/autonomous-coding.mjs',
    'm0.5/project-control/adaptive-experience.mjs',
    'm0.5/project-control/local-coding-promotion.mjs',
    'm0.5/project-control/local-handoff-check.mjs',
    'm0.5/project-control/local-task-intake.mjs',
    'm0.5/project-control/local-task-submit.mjs',
    'm0.5/project-control/local-task-board-view.mjs',
    'm0.5/project-control/local-task-readiness.mjs',
    'm0.5/project-control/local-task-export.mjs',
    'm0.5/project-control/local-task-import.mjs',
    'm0.5/project-control/task-board.mjs',
    'm0.5/project-control/handler-params.mjs',
    'm0.5/project-control/capability-profile.mjs',
    'm0.5/project-control/model-adapter.mjs',
    'm0.5/project-control/coordinator-model-executor.mjs',
    'm0.5/project-control/coordinator.mjs',
    'm0.5/project-control/controlled-executor.mjs',
    'm0.5/project-control/cai-runner.mjs',
    'm0.5/project-control/cai-supervisor.mjs',
    'm0.5/project-control/self-planner.mjs',
    'm0.5/project-control/sandbox-profile.mjs',
    'm0.5/project-control/board-transport.mjs',
    'm0.5/project-control/result-schema.mjs',
    // CAI-WORK-700 (WS-A): shared crash-safe fs helpers (supervisor+runner).
    'm0.5/project-control/fs-util.mjs',
    // CAI-WORK-701 batch execution foundation (on TaskBoard).
    'm0.5/project-control/batch-workorder.mjs',
    'm0.5/project-control/batch-ledger.mjs',
    'm0.5/project-control/batch-engine.mjs',
    'm0.5/project-control/command-allowlist.mjs',
    // WS967-B: sandbox bwrap + fencing lock (command-allowlist/paid dung).
    'm0.5/project-control/sandbox-bwrap.mjs',
    'm0.5/project-control/fencing-lock.mjs',
    'm0.5/project-control/batch-run.mjs',
    // CAI-WORK-702 offline continuity / auto-resume.
    'm0.5/project-control/batch-continuity.mjs',
    // CAI-WORK-703 continuous evaluation / self-improvement.
    'm0.5/project-control/evaluation-engine.mjs',
    // CAI-WORK-704 adaptive problem solving.
    'm0.5/project-control/adaptive-problem-solving.mjs',
    // CAI-WORK-705 model intelligence & unified model registry.
    'm0.5/project-control/model-intelligence.mjs',
    // CAI-WORK-706 automatic evaluation & improvement execution.
    'm0.5/project-control/automatic-loop.mjs',
    // CAI-WORK-707 Project Mode foundation.
    'm0.5/project-control/project-mode.mjs',
    // CAI-WORK-708 autonomous operations foundation.
    'm0.5/project-control/autonomous-operations.mjs',
    // CAI-WORK-716 passive performance observability.
    'm0.5/project-control/performance-observability.mjs',
    // CAI-WORK-718 dynamic model-per-worker allocation (prototype).
    'm0.5/project-control/model-allocation.mjs',
    'm0.5/project-control/allocation-evaluation.mjs',
    'm0.5/project-control/allocation-reliability.mjs',
    'm0.5/project-control/sandbox-allocation-adapter.mjs',
    'm0.5/project-control/provider-ref-contract.mjs',
    'm0.5/project-control/dispatch-intent-audit.mjs',
    'm0.5/project-control/mutation-mediation.mjs',
    'm0.5/project-control/ownership-adapter.mjs',
    'm0.5/project-control/backlog-executor.mjs',
    'm0.5/project-control/replay-store.mjs',
    'm0.5/project-control/continuous-autonomy.mjs',
    'm0.5/project-control/evidence-retention.mjs',
    // WS608: operational TASK-LEDGER.json deliberately excluded from both
    // tiers — it is never committed, so a portable tier cannot require it.
    // Tests hash-tripwire it via synthetic fixtures in clean clones.
    'm0.5/lib/canonical-hmac.mjs',
    'm0.5/cpea-v2/privileged-gateway/gateway.mjs',
    'm0.5/cpea-v2/privileged-gateway/audit.mjs',
    'm0.5/cpea-v2/privileged-gateway/cai-integration.mjs',
    'm0.5/cpea-v2/privileged-gateway/executor.mjs',
    'm0.5/cpea-v2/privileged-gateway/policy.mjs',
    'm0.5/cpea-v2/privileged-gateway/request-store.mjs',
    'm0.5/cpea-v2/privileged-gateway/validator.mjs',
    'm0.5/r77-distributed/src/recovery-decision.js',
    'm0.5/r77-distributed/package.json',
    'm0.5/lib/package.json',
    'm0.5/project-control/tests/helpers/ws44-evidence.mjs',
  ]),
  integrated: Object.freeze([
    'm0.5/project-control/tests',
    'm0.5/approval-broker/src',
    'm0.5/approval-broker/tests',
    'm0.5/approval-broker/config/allowlist.json',
    'm0.5/cpea-v3/owner-authority/session-authority.mjs',
    'm0.5/cpea-v3/recovery/recovery-manager.mjs',
    'm0.5/r72-distributed/src/protocol/task-state.js',
    'm0.5/r72-distributed/src/audit.js',
    'm0.5/r72-distributed/src/dispatcher/dispatcher.js',
    'm0.5/r76-distributed/tests/r76-hardening.test.mjs',
    'm0.5/r77-distributed/tests/handoff-takeover.test.mjs',
    'm0.5/r77-distributed/src/ownership.js',
    'm0.5/r77-distributed/p0-006-handoff-live.mjs',
    'm0.5/redbox-adapter/worker-capability-report.mjs',
    'm0.5/redbox-connector/connector.mjs',
    'm0.5/bin/cai-audit-durability.mjs',
    'm0.5/CAI-VALIDATED-CANDIDATES.json',
    'm0.5/CAI-TEST-MANIFEST.json',
    'm0.5/CAI-E05-APPROVAL-AUDIT.md',
    'm0.5/CAI-BLOCKER-REGISTER.md',
    'm0.5/project-control/ACCEPTANCE-MATRIX.md',
    'm0.5/project-control/DEPENDENCY-GRAPH.md',
    'm0.5/approval-broker/package.json',
    'm0.5/project-control/dispatch-authorizer.mjs',
    // WS710 (B-709-4): broker runtime reached via dispatch-authorizer's
    // static import; dynamic closure of the MVP tier lands here.
    'm0.5/approval-broker/src/broker.js',
    // WS618 integrated source closure (audited; see CAI-WORK-618 report):
    // modules the committed integrated tests import. worker-autonomy /
    // monitor-snapshot / reassessment-watchdog deliberately excluded.
    'm0.5/project-control/completion-gate.mjs',
    'm0.5/project-control/collaboration-workflow.mjs',
    'm0.5/project-control/linux-ops-bridge-schema.mjs',
    'm0.5/project-control/sprint-report.mjs',
    'm0.5/project-control/state-adapter.mjs',
    'm0.5/project-control/tvbox-ownership-migration-prototype.mjs',
    'm0.5/project-control/tvbox-worker.mjs',
    'm0.5/project-control/redbox-filebridge.mjs',
    // WS619: audited worker-autonomy (fail-closed library) + monitor-snapshot
    // (main-guarded CLI) + evidence-retention runbook doc. reassessment-
    // watchdog stays untracked (DEFERRED, obsolete-candidate).
    'm0.5/project-control/worker-autonomy.mjs',
    'm0.5/project-control/monitor-snapshot.mjs',
    'm0.5/project-control/EVIDENCE_RETENTION_AND_SNAPSHOT_COMPATIBILITY.md',
    'package-lock.json',
  ]),
});

function failure(code, message, errors = undefined, exitCode = 1) {
  const error = { code, message };
  if (errors) error.errors = errors;
  return { ok: false, error, exitCode };
}

export function checkHandoffPackage({ root = REPO_ROOT, tier = 'mvp' } = {}) {
  if (!HANDOFF_TIERS[tier]) {
    return failure('UNKNOWN_TIER', `unknown tier "${tier}"; expected mvp or integrated`, [{ code: 'UNKNOWN_TIER', field: 'tier', message: `tier must be mvp or integrated` }]);
  }
  const base = path.resolve(root);
  const entries = HANDOFF_TIERS[tier].map(rel => {
    const abs = path.join(base, rel);
    let exists = false;
    let isDirectory = false;
    try {
      const st = fs.statSync(abs);
      exists = true;
      isDirectory = st.isDirectory();
    } catch { /* missing */ }
    return { path: rel, kind: rel.endsWith('/') || !path.extname(rel) ? 'directory' : 'file', exists, is_directory: isDirectory, ok: exists && (path.extname(rel) ? !isDirectory || rel === 'm0.5/project-control/tests' : isDirectory) };
  });
  // Directories in the lists are the extension-less entries; files must not be directories.
  for (const e of entries) {
    if (!e.exists) { e.ok = false; continue; }
    e.ok = e.kind === 'directory' ? e.is_directory : !e.is_directory;
  }
  const missing = entries.filter(e => !e.ok);
  const ok = missing.length === 0;
  return {
    ok,
    exitCode: ok ? 0 : 1,
    report: {
      ok,
      schema: HANDOFF_CHECK_SCHEMA,
      mode: 'handoff_package_check',
      read_only: true,
      root: base,
      tier,
      required_count: entries.length,
      missing_count: missing.length,
      missing: missing.map(e => e.path),
      entries,
      authorization: {
        required: true,
        granted: false,
        decision: 'NOT_GRANTED',
        reason: 'NO_AUTHORIZATION_EVALUATION_IN_HANDOFF_CHECK',
      },
    },
  };
}

const USAGE = [
  'Usage: node m0.5/project-control/local-handoff-check.mjs [--tier mvp|integrated] [--root <path>] [--json]',
  '  Read-only structural check of the offline handoff package.',
  '  Default tier is mvp (the offline MVP path). --tier integrated also',
  '  requires the full project-control/broker test structure.',
  '  Exit 0 = complete for the tier, 1 = missing requirement, 2 = usage.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') continue;
    if (a === '--help' || a === '-h') return { help: true };
    const aliases = { '--tier': 'tier', '--root': 'root' };
    let key = null;
    let value = null;
    if (aliases[a]) {
      key = aliases[a];
      value = args[i + 1];
      if (!value || value.startsWith('--')) return { usageError: `missing value for ${a}` };
      i++;
    } else if (a.startsWith('--tier=')) { key = 'tier'; value = a.slice('--tier='.length); }
    else if (a.startsWith('--root=')) { key = 'root'; value = a.slice('--root='.length); }
    else if (a.startsWith('-')) return { usageError: `unknown option: ${a}` };
    else return { usageError: `unexpected positional argument: ${a}` };
    if (!value) return { usageError: `missing value for ${a}` };
    if (values[key]) return { usageError: `duplicate option for ${key}` };
    values[key] = value;
  }
  if (values.tier !== undefined && !['mvp', 'integrated'].includes(values.tier)) {
    return { usageError: `--tier must be mvp or integrated (got ${values.tier})` };
  }
  return { tier: values.tier || 'mvp', root: values.root || REPO_ROOT, json };
}

function formatHuman(report) {
  const lines = [
    report.ok
      ? `LOCAL_HANDOFF_CHECK: PASS (tier ${report.tier}, read-only)`
      : `LOCAL_HANDOFF_CHECK: FAIL (tier ${report.tier}, read-only)`,
    `Root: ${report.root}`,
    `Required: ${report.required_count}  Missing: ${report.missing_count}`,
  ];
  for (const p of report.missing) lines.push(`- missing: ${p}`);
  if (!report.missing.length) lines.push('All required paths exist.');
  lines.push('Authorization: NOT_GRANTED (granted: false)');
  return lines.join('\n');
}
function formatErrorHuman(error) {
  const lines = [`LOCAL_HANDOFF_CHECK: FAIL ${error.code}: ${error.message}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_HANDOFF_CHECK: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_HANDOFF_CHECK: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = checkHandoffPackage({ root: parsed.root, tier: parsed.tier });
  if (!result.ok && !result.report) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  const report = result.report;
  if (parsed.json) {
    if (report.ok) console.log(JSON.stringify(report, null, 2));
    else console.error(JSON.stringify(report, null, 2));
  } else {
    console.log(formatHuman(report));
  }
  return report.ok ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
