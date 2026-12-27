# CPEA v3 — Owner Authority Security

- Date: 2026-12-02
- Status: PARTIAL

## Controls
- Owner requests HMAC-signed; jti replay protection; audit without secrets.
- Command tokens single-use.
- Session explicit end/revoke; no worker inheritance by design; no auto-restore by design.
- S2-S4 impact requires explicit confirmation.
- Gateway mandatory TaskBoard/R77/dedup/audit preserved.
- Recovery journal + sha256 verification; UNKNOWN fail-closed.

## Gaps
- Key management is file-path based (test fixtures use tmp keys); not HSM/TPM.
- No live device-level auth integration proven.
- /owner command parsing/integration in OpenCode runtime not implemented.
- Global config/sudoers unchanged (guardrail).
