# 01-ARCHITECTURE-MASTER.md — CAI Architecture Master (As-Built)

**Source:** Adapted from `m0.5/docs/ARCHITECTURE-MASTER.md` (WS807 baseline; delta hậu-WS821 tại Master §19, cập nhật WORK912), verified against HEAD `b6a63ac` (WS821) và tái đối chiếu WORK912 trên HEAD `c7f708f`.
**Status:** DOCUMENTATION_VERIFIED — as-built architecture, verified against source code and E2E test suite at final master HEAD; WORK912 tái xác nhận bất biến §1 trên HEAD hiện hành (chi tiết delta ở Master §19).
**Last Updated:** 2026-12-16 (WORK912 snapshot refresh)
**Workspace:** `$HOME/linux-setup`
**Baseline:** master `c7f708f5803c9b1e217fa9e14cfff41ee4fba531` (WORK912; mốc `b6a63ac` WS821 giữ làm lịch sử)

## 1. Platform Principles (Invariants — ADR-787)

| # | Principle | Scope | Status |
|---|-----------|-------|--------|
| 1 | **One Core Runtime Only** | All modes (AUTO/BATCH/PROJECT) run on batch-engine (WS701); no engine/subsystem parallel | ✅ EFFECTIVE |
| 2 | **Fail-Closed Default** | Missing executor, missing allowlist, strange mode, unprovenanced: stop/honest failure, not fake DONE | ✅ ENFORCED |
| 3 | **Single-Writer with Lock** | Board lock serializes claim/fencing/publish/rollback; ceiling 4 parallel workers | ✅ OPERATIONAL |
| 4 | **Staged When Contract Available** | Tasks with declared inputs/outputs run in quarantine; only publish via covenant; legacy direct only in compatible paths (§4) | ✅ DOCUMENTED |
| 5 | **Evidence Before Label** | VERIFIED only when log confirmed on correct HEAD; WS754–WS807 report chain is historical verification | ✅ POLICY |

## 2. Component Map (82 Modules `m0.5/project-control/`)

| Cluster | Modules | Role |
|---------|---------|------|
| **Entrypoint/Mode** | `cai-mode.mjs`, `bin/cai.mjs` | Select AUTO/BATCH/PROJECT; delegate to runtime; no engine creation |
| **Core Batch** | batch-engine, batch-ledger, batch-workorder, batch-run, batch-continuity, task-board, coordinator, controlled-executor, backlog-executor | Fracture, ledger, lease/fencing, execution, publish/rollback/recovery |
| **Project/Supervisor** | project-mode, cai-supervisor, collaboration-workflow, automatic-loop, continuous-autonomy, autonomous-*, self-planner | Milestone sequential on same batch stack; spawn/heartbeat/timeout with limits |
| **Model Routing** | 16 modules (allocation/adapter/registry/intelligence) | Plan model selection by tier/quota; NOT dispatch; carries NOT_GRANTED flag |
| **Local MVP** | 21 modules `local-*` | Offline intake→submit→board→check→export→import + coding loop isolated |
| **Governance** | dispatch-authorizer, dispatch-intent-audit, completion-gate, capability-profile, evidence-retention, adaptive-*, evaluation-engine | Authorization gate before and after execution |
| **Infrastructure** | fs-util, result-schema, sandbox-profile, replay-store, board-transport… (22) | Shared utilities |
| **Approval Broker** | `m0.5/approval-broker/src/` | Authorize/revoke dispatch; lock.js/wal.js are protected trio (immutable without P0 Owner process) |

## 3. Unified Execution Policy (Current State)

| Execution Path | Executor | Ledger Recording | Policy Tag |
|----------------|----------|------------------|------------|
| CLI/BATCH shell (with allowlist) | **Staged** (quarantine + materialize inputs + fenced publish) | `EXECUTION_POLICY: STAGED/INJECTED` | `STAGED_DEFAULT` if contract-complete |
| `runBatch` no inject, contract-complete | Staged default | `STAGED_DEFAULT` | |
| `runBatch` no inject, incomplete contract | Legacy direct | `LEGACY_DIRECT_DEFAULT` | Fallback with purpose, listed §8 |
| PROJECT no inject, contract-complete | Staged (outputs milestone before materialize per invocation) | Via combined executor at project layer | `Quota: combined` |
| PROJECT/generator incomplete contract | Legacy direct (workspace-sharing semantics) | Fallback with purpose | Listed §8 |
| Agent tasks | Injected agentExecutor; staged when staged outputs | `INJECTED` | |

## 4. Unified Data Contract

### WorkOrder (`batch-workorder.mjs`):
- **directives:** `cmd:`, `files:` (outputs), `inputs:` (read on staging), `depends on`, `worker:`, `network:`, `acceptance:`
- **Zero-Omission:** Unclassified line → warning, not swallowed
- **Provenance:** Output of other task materialize only when registry proves producer `DONE_VERIFIED` + hash match; dependency must be exact producer → fail-closed (`PROVENANCE_*`)
- **Permission:** Publish strips setuid/setgid/sticky; backup/rollback preserve original path mode; normal mode (+x) preserved

### Internal Generator (WS806):
- Improvement tasks inherit correct `files:` of subject task in source ledger
- Solution apply inherits ownership of source task; step log records exact engine artifact
- **No generator predicts outputs**

### Provenance (WS791):
- Output of other task materialize only when registry proves producer `DONE_VERIFIED` + hash match
- Dependency must be exact producer → fail-closed (`PROVENANCE_*`)

### Permission (WS794):
- Publish strips setuid/setgid/sticky from path boundaries
- Backup/rollback preserve original path mode
- Normal mode (including +x) preserved

## 5. Concurrency & Recovery

### Board Lock (Single Serialization Point)
- **Purpose:** Unique serialization point for claim/fencing/publish/rollback
- **Publish:** Write intent (task + registry per path) before copy; backup before overwrite; temp+rename per file
- **Crash Between:** Startup sweep rollback per generation (even k-of-n files, WS788-A1)
- **Rollback:** Fail-closed when ownership cannot be proved via registry
- **Resume:** Verify-first: valid checkpoint replay does NOT re-execute side effect (WS702)

### Concurrency Limits
- **Maximum 4 workers** in runBatch (`--concurrency 4`)
- **Target 84/84 pass** in concurrency soak tests (ws733)
- `--concurrency 99` still DONE correct output (engine cap respected)
- Targeted recovery/concurrency: 84/84 pass (ws732/ws733/ws734/ws740–ws745)

## 6. Governance (Internal, Not User-Facing)

### Owner Decisions (Not Exposed to End Users)
- **Scope:** Range, authorization, commit/hosted/production
- **Protected Components:** lock/wal/ledger, TrustRoot, Authorization — frozen except P0-specific process
- **Work Order → Baseline → Implement Within Scope → Targeted + Full Tests → Exact-Manifest Commit → Report Registration** is standard lifecycle (WS771–WS821)

### User Surface
- **One Single Surface:** `cai modes` / `cai run --mode auto|batch|project` (AUTO is default, auto-classified from natural language including Vietnamese)
- **All fracturing, coordination, retry, recovery, provenance and verification:** Internal — user need not learn project management, need not know workstream name or ledger file

### Internal Governance (Not Exposed)
- **Owner:** Decides scope, authorization, commit/hosted/production
- **Work Order → Baseline → Implement → Tests → Manifest → Registration** is standard lifecycle
- **Repository Integrity:** Pin tracked-count and census in ws732 is hard gate; every new registered file must update pin in same commit; staged diff always reviewed file-by-file
- **Report Chain:** Each WORK creates independent report in `reports/`, distinguished VERIFIED/REPORTED/NOT TESTED; daily operation per Operational Runbook WS793 + Maintenance Runbook WS797

## 7. Registry Decisions (ADR Reference)

| Decision | Source | Status |
|----------|--------|--------|
| ADR-787: per-file atomic + intent/registry/sweep, no 2PC/global visibility | WS787 Phase B | Frozen |
| One Core Runtime for both BATCH/PROJECT | WS754, verified E11 | Valid |
| Staged default per contract; legacy direct is fallback with event | WS789–WS792, WS806 | Valid |
| Provenance gate for cross-task materialize | WS791 | Valid |
| Strip special bits at publish boundary | WS794 | Valid |
| Concurrency ceiling 4 in runBatch | WS786-D | Valid |

## 8. Legacy Paths (Transparent)

| Path | Status | Note |
|------|--------|------|
| Bin project shell (opts.executor) | Remnant | Via opts.executor, project-mode when incomplete contract |
| Project-mode when incomplete contract | Remnant | Intentional fallback, documented |
| Automatic-loop mixed shell branch when incomplete contract | Remnant | Intentional fallback |
| Adaptive solution when source task incomplete ownership | Remnant | Intentional fallback |
| batch-run resume when incomplete contract | Remnant | Via policy event or explicit inject — no hidden direct path §8 |

## 9. Old Document Disposition

| Document | Status |
|----------|--------|
| `ARCHITECTURE_SYNTHESIS.md` (untracked, 2026-12-07) | Discovery history — keep, not operating standard |
| `CAI-ARCHITECTURE.md` (untracked, 2026-12-03) | Early distributed design — history, partially superseded by local-first |
| `docs/LOCAL-MVP-HANDOFF.md` (tracked) | MVP scope handoff — keep as specialist doc, not total design |
| `docs/CAI-M0.5-*.md` (110 files, tracked) | Lot-by-lot history — keep |
| `m0.5/docs/**` (1273 files, untracked) | History archive — keep untracked per WS787/WS797 |
| `reports/CAI-WORK-*.md` (series) | Dot-period evidence — source verification history, not design |

## 10. Document Maintenance

All future architectural/conceptual changes to this document must update **in the same commit** and note the affected section. If a commit is only registration/minor fix, add a line to the relevant section rather than creating competing documentation.

---

**Generated by:** Read-only architecture synthesis from `m0.5/docs/ARCHITECTURE-MASTER.md` + source code verification (WS807–WS821).
**Verification:** All sections cross-referenced against `m0.5/approval-broker/src/`, `m0.5/project-control/`, and 80+ CAI-WORK reports.
**Protected Files Immutable:** lock.js, wal.js, TASK-LEDGER.json — SHA-256 verified identical (c73c8b95..., 4430dcde..., 3a226419...).
**No Source Code Modified.** No commits, merges, or pushes performed.