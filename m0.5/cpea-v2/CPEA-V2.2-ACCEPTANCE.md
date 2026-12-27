# CPEA v2.2 — Acceptance

- Date: 2026-12-02
- Status: **PARTIAL / NOT DONE_VERIFIED**

| Gate | Status | Evidence |
|---|---|---|
| Multi-process request-store locking | PASS_CONTROLLED | file lock, fsync, reload, 2-process same request_id test |
| Mandatory TaskBoard/R77 authority | PASS_CONTROLLED | gateway denies missing authority/task/lease/fencing/expired/stale/unknown; 19/0 gateway tests |
| OpenCode deep runtime integration | PARTIAL | CLI adapter only; plugin API not guessed |
| Global agent hardening | BLOCKED_USER_ACTION | no global config mutation |
| Sudo gateway readiness | NO / BLOCKED_USER_ACTION | proposal only |
| Regression | PASS_VERIFIED | PC177/0 R77 73/0 R72 49/0 R76 17/0 redbox43/0 CPEA16/0 Gateway19/0 SEC54 9/9 |
