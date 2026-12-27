# CPEA v2.1 — Implementation Report

- Date: 2026-12-02
- Baseline: CPEA v2 (PARTIAL)
- Status: **PARTIAL**

## 1. Executive Summary
CPEA v2.1 hoàn thiện Gateway ở mức code/test an toàn: thêm persistent request-store dedup (PENDING fail-closed), CAI TaskBoard/R77 enforcement tùy chọn, OpenCode CLI adapter, reliability tests, sudo policy proposal, và global agent hardening proposal. Không áp dụng global config/sudoers. Không sửa protected files. Không commit/push/deploy.

## 2. Bảng Ai làm việc gì

| Agent | Device | WP | Công việc | Evidence | Status |
|---|---|---:|---|---|---|
| Coordinator | MacBox | WP01 | OpenCode integration adapter (CLI stdin/stdout JSON, audit ref, no bypass); smoke test | `privileged-gateway/opencode-adapter.mjs`, smoke PASS | PARTIAL |
| Coordinator | MacBox | WP02 | TaskBoard/R77 enforcement: task existence, worker identity, lease, fencing, expired, UNKNOWN fail-closed | `cai-integration.mjs`, gateway-v21 tests PASS | PASS_CONTROLLED |
| Coordinator | MacBox | WP03 | Persistent dedup request-ID store: append-only JSONL, fsync, PENDING fail-closed, restart replay denied | `request-store.mjs`, gateway-v21 tests PASS | PASS_CONTROLLED |
| Coordinator | MacBox | WP04 | Reliability: duplicate/replay, pending-unknown, expired auth, corrupted store line recovery, rollback hash mismatch, stale fencing | gateway-v21 tests 8/8 PASS | PASS_CONTROLLED |
| Coordinator | MacBox | WP05 | Global agent permission audit + exact diff proposal (not applied) | blocker register + WP02 proposal refs; no global mutation | BLOCKED_USER_ACTION |
| Coordinator | MacBox | WP06 | Sudo policy proposal: exact command IDs/schemas/scope/rollback/verification; no sudoers change | `CPEA-V2.1-SUDO-POLICY-PROPOSAL.md` | BLOCKED_USER_ACTION |
| Coordinator | MacBox | WP07 | Gateway security acceptance: allow/deny/invalid/stale/replay/injection/redaction/rollback | gateway.test 11/11, gateway-v21 8/8 | PASS_VERIFIED (minimal) |
| Coordinator | MacBox | WP08 | Regression + backlog/monitor update | PC 177/0, R77 73/0, R72 49/0, R76 17/0, redbox 43/0, CPEA 16/0, Gateway 19/0, SEC54 9/9 | PASS_VERIFIED |

## 3. Files created/modified

### Created
- `m0.5/cpea-v2/privileged-gateway/request-store.mjs`
- `m0.5/cpea-v2/privileged-gateway/cai-integration.mjs`
- `m0.5/cpea-v2/privileged-gateway/opencode-adapter.mjs`
- `m0.5/cpea-v2/privileged-gateway/gateway-v21.test.mjs`
- `m0.5/cpea-v2/CPEA-V2.1-IMPLEMENTATION-REPORT.md`
- `m0.5/cpea-v2/CPEA-V2.1-ACCEPTANCE.md`
- `m0.5/cpea-v2/CPEA-V2.1-BLOCKER-REGISTER.md`
- `m0.5/cpea-v2/CPEA-V2.1-SUDO-POLICY-PROPOSAL.md`

### Modified
- `m0.5/cpea-v2/privileged-gateway/gateway.mjs` (request-store + task authority integration, backward compatible)
- `m0.5/CAI-MASTER-WORK-BACKLOG.md` (CPEA v2.1 appendix)
- `m0.5/project-control/snapshots/monitor-latest.json/html` regenerated

### Not modified (protected/canonical/global)
- `m0.5/approval-broker/src/lock.js`, `m0.5/approval-broker/src/wal.js`, `m0.5/project-control/TASK-LEDGER.json`
- `~/.config/opencode/opencode.jsonc`
- No sudoers files

## 4. Test results
| Suite | Result |
|---|---:|
| Gateway v2 + v2.1 | **19/0 PASS** |
| CPEA v1+v1.1 | **16/0 PASS** |
| redbox-adapter | **43/0 PASS** |
| project-control | **177/0 PASS** |
| R77 | **73/0 PASS** |
| R72 | **49/0 PASS** |
| R76 | **17/0 PASS** |
| SEC54 | **9/9 OK** |

## 5. Protected hash verification
- lock.js `0d20cfe2a88b52100b5ccacac252fb7b8dcc14cfe499bb75225df3a931025d72` ✅
- wal.js `457de8282d258243ab5b60148956602d927925d58e0d4fa4dfca87f175cf6943` ✅
- TASK-LEDGER.json `d38993dcd4ed2ad802172a3eafc8e56f55cecd446a5b656b0ac10a6d9bdd8efa` ✅

## 6. Backlog trước/sau
- CAI: Total 60, DV 13, DONE 30, RUNNING 0, READY 0, PARTIAL 7, BLOCKED 10, TODO 0 (unchanged).
- CPEA v2.1 appendix added.

## 7. Final status
- CPEA_V2_IMPLEMENTATION: **PARTIAL** (improved)
- GATEWAY_FUNCTIONAL: **PARTIAL** (CLASS A + dedup + task authority; no sudo helper)
- SUDO_GATEWAY_VERIFIED: **NO**
- OPENCODE_INTEGRATION: **PARTIAL** (CLI adapter, no deep runtime plugin binding)
- CAI_INTEGRATION: **PARTIAL** (TaskBoard/R77 enforcement optional; not mandatory in all callers)
- PROJECT_COMPLETED: **NO**
- PRODUCTION_READINESS: **NO_GO**
