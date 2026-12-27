# CPEA v2.1 — Blocker Register

- Date: 2026-12-02

| ID | Blocker | Class | Impact | Action needed |
|---|---|---|---|---|
| CPEA21-BLK-001 | Sudo helper/sudoers not approved/configured | BLOCKED_USER_ACTION / CLASS C | SUDO_GATEWAY_VERIFIED NO | Approve `CPEA-V2.1-SUDO-POLICY-PROPOSAL.md` exact IDs/helper/sudoers; backup+visudo -c+rollback |
| CPEA21-BLK-002 | Global agent hardening not applied | BLOCKED_USER_ACTION | over-broad global agents remain | Approve exact diff for `~/.config/opencode/opencode.jsonc`; backup+schema+runtime verify |
| CPEA21-BLK-003 | OpenCode deep tool/runtime integration | PARTIAL | adapter is CLI only, not enforced as only path | Implement supported OpenCode plugin/tool binding after schema verification |
| CPEA21-BLK-004 | TaskBoard enforcement not mandatory in all gateway callers | PARTIAL | callers can bypass by omitting ledgerPath | Make task authority required for privileged ops once task source is authoritative |
| CPEA21-BLK-005 | Multi-process lock for request-store | NOT_IMPLEMENTED | concurrent processes could race on append/read | add file lock around store append/check |
| CPEA21-BLK-006 | CAI external/guardrail blockers | BLOCKED_EXTERNAL/BY_GUARDRAIL | CAI/PROD not complete | R71 gates, live matrices, protected/canonical governance |
