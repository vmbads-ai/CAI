# CPEA v2 — Blocker Register

- Date: 2026-12-02

| ID | Blocker | Class | Impact | User action / next step |
|---|---|---|---|---|
| CPEA2-BLK-001 | No exact sudo helper/sudoers policy configured | CLASS C / BLOCKED_USER_ACTION | CLASS B privileged execution impossible; SUDO_GATEWAY_VERIFIED NO | Approve exact command IDs + fixed helper + sudoers validation + rollback; no NOPASSWD:ALL |
| CPEA2-BLK-002 | Global agent over-broad permissions (tvbox-absolute/supreme_authority) | BLOCKED_USER_ACTION | Agent-level scope/privilege escalation risk | Approve global config hardening diff with backup/rollback |
| CPEA2-BLK-003 | OpenCode deep integration not implemented | PARTIAL | Gateway not bound to OpenCode tool/runtime identity | Implement supported OpenCode tool adapter/plugin after schema verification |
| CPEA2-BLK-004 | Gateway TaskBoard/R77 validation not enforced | PARTIAL | task_id not verified against live CAI authority | Add optional TaskBoard lookup/lease validation in Gateway with tests |
| CPEA2-BLK-005 | Multi-process persistent dedup/replay store | NOT_IMPLEMENTED | Replay across processes possible in minimal in-memory model | Add append-only request-id store with fsync/lock |
| CPEA2-BLK-006 | CAI external/guardrail blockers remain | BLOCKED_EXTERNAL/BY_GUARDRAIL | PROJECT_COMPLETED/PRODUCTION_READINESS NO | Resolve R71, live TVBox/Redbox matrices, protected/canonical governance |
