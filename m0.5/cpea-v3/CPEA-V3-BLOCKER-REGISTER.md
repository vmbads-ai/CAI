# CPEA v3 — Blocker Register

- Date: 2026-12-02

| ID | Blocker | Class | Action |
|---|---|---|---|
| CPEA3-BLK-001 | Live device admin activation not performed | NOT_ACTIVATED | Controlled device-specific activation with owner confirmation, backups, rollback; no false claim |
| CPEA3-BLK-002 | OpenCode /owner runtime command integration missing | PARTIAL | Verify supported command/plugin API in OpenCode v2.4.3; implement without guessing |
| CPEA3-BLK-003 | Global config/sudoers hardening not applied | BLOCKED_USER_ACTION | Explicit owner approval for exact diff/sudo policy |
| CPEA3-BLK-004 | Key management not production-grade | PARTIAL | HSM/TPM/OS keychain/secure enclave design as needed |
| CPEA3-BLK-005 | CAI external/guardrail blockers remain | BLOCKED_EXTERNAL/BY_GUARDRAIL | R71, live matrices, protected/canonical governance |
