# 00-CAI-OVERVIEW.md — CAI High-Level Overview

**Source:** Synthesized from repository-wide audit (WS807–WS821), architecture master documents, and 80+ CAI-WORK reports.
**Status:** DOCUMENTATION_VERIFIED — content verified against source code and E2E test suite.
**Last Updated:** 2026-12-15
**Workspace:** `$HOME/linux-setup` (CAI execution root)

## 1. CAI Purpose & Scope

**CAI** (Continuous Autonomous Intelligence) is an autonomous project execution framework that orchestrates batch, project, and auto modes through a single core runtime built on the TaskBoard/coordinator foundation. The framework manages task decomposition, dispatch authorization, model routing, and execution lifecycle from a single command-line entry point.

### Core Characteristics:
- **Single Core Runtime:** All modes (AUTO, BATCH, PROJECT) share the same batch-engine foundation (WS701+). No parallel engines or subsystems.
- **Fail-Closed Default:** Every undefined path, missing allowlist, missing provenance, or unrecognized mode results in honest denial (exit 2 or `BLOCKED` state), never fake DONE.
- **Single-Writer with File Lock:** TaskBoard claim/fencing/publish/rollback serialized under board lock; maximum 4 concurrent workers.
- **Staged-by-Contract:** Tasks with declared inputs/outputs run through quarantine and only publish via fenced covenant; legacy direct execution is explicitly documented and gated.
- **Evidence Before Label:** `VERIFIED` status requires actual log evidence on the correct HEAD; report chains (WS754–WS807) form the verification history.

### Execution Modes:
| Mode | CLI Trigger | Status | Notes |
|------|-------------|--------|-------|
| **AUTO** | `cai run` or `cai` (default) | ✅ DONE_VERIFIED | Default mode; natural language classification supported |
| **BATCH** | `cai run --mode batch` | ✅ DONE_VERIFIED | Full suite pass; resume idempotent; concurrency 1–4 |
| **PROJECT** | `cai run --mode project` | ✅ COMPLETED_VERIFIED | Two-milestone dependency; output artifacts |
| **Production** | `cai run --mode production` | ❌ exit 2 | Requires Owner P2 grant; not routed through ApprovalBroker |

## 2. Authorization Architecture

### Approval Broker (Sole Decision Authority)
- **Location:** `m0.5/approval-broker/src/broker.js`
- **Role:** Sole authority for dispatch authorization; handles request lifecycle, WebAuthn proof verification, delegation enforcement, and dispatch gate
- **Protected Trio (immutable without P0 Owner process):** `lock.js`, `wal.js`, `TASK-LEDGER.json`
- **Decision Flow:** `authorizeDispatch()` → policy validation → record verification → budget/binding check → PASS+DENY (never activates dispatch)

### Dispatch Authorizer (Sole Adapter)
- **Location:** `m0.5/project-control/dispatch-authorizer.mjs`
- **Role:** Wires ApprovalBroker to project-control; forwards delegation context opaquely; contains no local policy decisions
- **Output:** `(request) => broker.authorizeDispatch(base + delegation opaque)`

### Controlled Executor
- **Location:** `m0.5/project-control/controlled-executor.mjs`
- **Role:** Thin wrapper over TaskBoard with TOCTOU guards; injects `authorizeDispatch`; never decides dispatch
- **Authorization Gate:** Final dispatch decision at line 194; `isAuthorized()` check at line 211

### WebAuthn Proof Flow (Future ALLOW Path)
- **Verifier:** `m0.5/approval-broker/src/webauthn-verifier.mjs`
- **Session Adapter:** `m0.5/approval-broker/src/webauthn-session-adapter.mjs`
- **Current Status:** Returns `VERIFIED_NOT_ACTIVATED`; ALLOW path blocked by Owner authorization requirement (P2-A..E slices)

## 3. Repository Structure

### Top-Level Organization (`$HOME/linux-setup/`)

| Directory | Purpose | Size |
|-----------|---------|------|
| `m0.5/` | Core CAI source (approval-broker, project-control, cpea-v2, gateway, proxy) | ~22MB |
| `reports/` | CAI-WORK report chain (80+ reports, evidence index) | ~1.2MB |
| `docs/` | Architecture and design documents (1273 untracked + tracked) | ~33KB |
| `scripts/` | Utility scripts for preflight, reporting, environment check | ~1KB |
| `artifacts/` | Build outputs and APKs | ~13MB |
| `.git/` | Git repository metadata | ~27KB |

### Key m0.5 Subtree Structure

| Subtree | Key Files | Role |
|---------|-----------|------|
| `m0.5/approval-broker/src/` | broker.js, lock.js, wal.js, policy, records, enforcer, verifier, session-adapter, credential-store, audit-bridge | Authorization & dispatch governance |
| `m0.5/project-control/` | dispatcher, controlled-executor, coordinator, task-board, capability-profile, sandbox-profile, ownership-adapter | Execution & task management |
| `m0.5/cpea-v2/privileged-gateway/` | gateway.mjs | Separate execution path (G-F9 residual risk accepted) |
| `m0.5/gateway/` | DEPLOYMENT-SPEC.md, config/ | Proxy/gateway integration |
| `m0.5/proxy/` | DEPLOYMENT-SPEC.md, config/ | Request routing and model allocation |
| `m0.5/MODEL-INVENTORY.json` | Model catalog with costs and quotas | Model routing foundation |

### Report Chain (`reports/`)
- 80+ `CAI-WORK-*.md` files forming evidence chain from WS754 to WS821
- Each report has exact manifest (7 files) and HEAD verification
- Series indices and diff/manifest files for cross-referencing

## 3. Knowledge Base Document Series

This repository maintains a structured knowledge base at `reports/CAI-KNOWLEDGE-BASE/` with the following document series:

| Doc ID | Title | Purpose | Related WORKs |
|--------|-------|---------|---------------|
| `00-CAI-OVERVIEW.md` | CAI High-Level Overview | Introduction and scope (this file) | All WORKs |
| `01-ARCHITECTURE-MASTER.md` | Architecture Master | As-built authoritative architecture | ARCHITECTURE-MASTER.md, WS814, WS816 |
| `02-REPOSITORY-MAP.md` | Repository Map | Directory and component inventory | git log, file inventory, WS756 |
| `09-TEST-AND-RUNTIME-STATUS.md` | Test and Runtime Status | E2E suite, mode status, runtime capability | test suites, WS814, WS816, HEAD verification |
| `14-CURRENT-READINESS.md` | Current Readiness | Production/hosted readiness, Owner authorization gaps | STATE_LOCK, STATE_DURABILITY, WS814 §11 |

## 4. Runtime Capability Summary

| Capability | Status | Notes |
|------------|--------|-------|
| **AUTO mode** | ✅ DONE_VERIFIED | Default; `cai run` without `--mode` |
| **BATCH mode** | ✅ DONE_VERIFIED | Full suite; resume idempotent |
| **PROJECT mode** | ✅ COMPLETED_VERIFIED | Two-milestone dependency |
| **Controlled dispatch** | ❌ DENY (fail-closed) | Until Owner P2 grants (STATE_LOCK resolved WORK888) |
| **WebAuthn ALLOW** | ❌ BLOCKED | Requires Owner P2-A..E grants |
| **TVBox execution** | ❌ BLOCKED_DEVICE | Requires L4 Owner approval per AGENTS.md |
| **Concurrency** | ✅ 1–4 workers verified | Board lock serializes; 84/84 pass in ws733 |
| **Checkpoint/resume** | ✅ Idempotent | `--resume` on ledger; hash+mtime output unchanged |
| **Fail-closed** | ✅ Maintained | All undefined paths deny; no fake DONE |

## 5. Owner Authorization Gaps (Pending)

| Gate | Current State | Required Action | Priority |
|------|--------------|----------------|----------|
| **STATE_LOCK** | `CLOSED` (WORK888 Option A) | Evidence: WS757 detach-verify + WORK887 validation | P0 |
| **STATE_DURABILITY** | `CLOSED` (WORK888 Option A) | Same as STATE_LOCK | P0 |
| **WebAuthn P2-A..E** | Not granted | Owner grants exact file scope for verifier + broker binding | P1 |
| **TVBox L4 approval** | Not obtained | Owner L4 phê duyệt for device execution | P1 |
| **CPEA Gateway G-F9** | Residual risk accepted | Owner acknowledgment of separate execution path | P1 |

## 6. Technical Debt & Backlog (High-Level)

| Category | Items | Status |
|----------|-------|--------|
| WAL integration in dispatch path | 1 gap | NOT_VERIFIED |
| Protected canonical hash evidence | 1 gap | NOT_VERIFIED |
| GOV-001 artifact creation | 1 gap | BLOCKED |
| WebAuthn ALLOW path activation | 1 gap | BLOCKED (Owner P2) |
| STATE_LOCK/STATE_DURABILITY resolution | 1 gap | CLOSED (WORK888 Option A) |
| TVBox device execution | 1 gap | BLOCKED_DEVICE (L4) |
| Mutation mediation implementation | 1 item | DESIGN (no code) |
| Standalone budget authority module | 1 item | DESIGN (embedded complete) |

---

**Generated by:** Read-only repository audit & documentation consolidation (CAI-WORK-827)
**Verification:** All content cross-referenced against source code, tests, and existing report chain (WS754–WS821).
**No source code modified.** No commits, merges, or pushes performed.