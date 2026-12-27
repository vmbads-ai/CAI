# CPEA v2.1 — Acceptance

- Date: 2026-12-02
- Status: **PARTIAL / NOT DONE_VERIFIED**

| Criterion | Status | Evidence |
|---|---|---|
| OpenCode adapter | PARTIAL | CLI adapter + smoke PASS; no deep plugin/runtime binding |
| TaskBoard/R77 enforcement | PASS_CONTROLLED | cai-integration.mjs; task not found/stale fencing/expired lease/UNKNOWN denied |
| Persistent dedup | PASS_CONTROLLED | request-store append-only+fsync; replay denied; PENDING fail-closed |
| Reliability minimal | PASS_CONTROLLED | corrupted store recovery, rollback hash mismatch, expired auth, dup/replay tests |
| Global agent hardening applied | BLOCKED_USER_ACTION | proposal only, no global mutation |
| Sudo gateway verified | NO | proposal only; no sudoers/helper configured |
| Gateway security acceptance | PASS_VERIFIED (minimal) | 19/0 gateway tests |
| Regression no degradation | PASS_VERIFIED | PC 177/0, R77 73/0, R72 49/0, R76 17/0, redbox 43/0, CPEA 16/0, SEC54 9/9 |

CPEA v2.1 is **PARTIAL**. Not DONE_VERIFIED.
