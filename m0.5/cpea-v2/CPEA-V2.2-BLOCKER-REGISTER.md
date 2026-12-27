# CPEA v2.2 — Blocker Register

- Date: 2026-12-02

| ID | Blocker | Class | Action |
|---|---|---|---|
| CPEA22-BLK-001 | Global agent hardening not applied | BLOCKED_USER_ACTION | Approve exact diff for ~/.config/opencode/opencode.jsonc with backup/schema/runtime verify/rollback |
| CPEA22-BLK-002 | Sudo helper/sudoers not approved | BLOCKED_USER_ACTION / CLASS C | Approve exact command IDs/helper/sudoers; visudo -c; backup/rollback; no NOPASSWD:ALL/wildcard |
| CPEA22-BLK-003 | OpenCode deep plugin/tool integration unverified | PARTIAL | Verify supported OpenCode v2.4.3 tool/plugin API; implement without guessing |
| CPEA22-BLK-004 | Request-store cross-process lock is directory lock (simple) | PARTIAL | Consider robust flock/lease if needed; current tests pass |
| CPEA22-BLK-005 | CAI external/guardrail blockers | BLOCKED_EXTERNAL/BY_GUARDRAIL | R71, live TVBox/Redbox matrices, protected/canonical governance |
