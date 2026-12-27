# CPEA v3 — Owner Authority Architecture

- Date: 2026-12-02
- Status: PARTIAL (foundational code+tests; no live device admin activation claimed)

## Authority config (as specified)
- AUTHORITY_MODE=COMMAND_AND_SESSION
- COMMAND_AUTHORITY=ENABLED
- SESSION_AUTHORITY=ENABLED
- SESSION_EXPIRATION=EXPLICIT_END_OR_REVOKE
- DEVICE_SCOPE=MACBOX_TVBOX_REDBOX
- DEFAULT_STATE=OFF
- OWNER_AUTHORITY_INHERITANCE=DISABLED
- AUTO_RESTORE_AFTER_RESTART=DISABLED

## Components
- `owner-authority/owner-auth.mjs`: HMAC-signed owner requests, jti replay protection, audit (no secrets logged).
- `owner-authority/command-authority.mjs`: single-use command tokens, consumed after execution.
- `owner-authority/session-authority.mjs`: session start/status/end/revoke, explicit end/revoke, no auto-restore semantics.
- `owner-authority/impact-warning.mjs`: S0-S4 assessment, S2-S4 require explicit owner confirmation.
- `owner-authority/owner-gateway.mjs`: verifies owner auth, enforces session/command token, impact confirmation, then passes through Gateway (mandatory TaskBoard/R77/dedup/audit).
- `recovery/recovery-manager.mjs`: pre-state capture, sha256, execution journal, rollback, verification; UNKNOWN fail-closed.

## Boundaries
- No bypass of Gateway, TaskBoard/R77, request dedup, audit.
- No Worker inheritance of Owner/L4 authority.
- No secret storage in plaintext; no secret logging.
- No sudoers/global config/protected WAL/lock/canonical ledger mutation.
