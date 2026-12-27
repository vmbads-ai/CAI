# CPEA v2 — Security Report

- Date: 2026-12-02
- Status: PARTIAL

## Controls implemented
- Exact command ID allowlist (no arbitrary shell string).
- Request schema validation (required fields, formats, timeout bounds).
- Arg schema validation per command ID.
- Shell metacharacter/command composition rejection (`; && || $() backtick | redir`).
- Path traversal/null byte rejection.
- Duplicate request_id denial (per-process seen set).
- Expiry check.
- CLASS C owner approval required for unknown commands.
- CLASS D prohibited pattern denial.
- CLASS B denied when sudo helper not configured.
- Audit JSONL append with redaction of secret-looking keys/values.
- Bounded timeout (1s-120s), output limit (4KB in result, 256KB spawn buffer).
- Fixed executable paths, shell:false, minimal env.
- Rollback helpers: backup file with sha256, restore with hash verification.

## Tests (gateway.test.mjs 11/11 PASS)
- CLASS A executes
- Unknown command -> OWNER_APPROVAL_REQUIRED
- Prohibited pattern denied
- Missing fields rejected
- Duplicate request denied
- Path traversal rejected
- Shell metacharacters rejected
- Invalid timeout rejected
- Audit redaction removes secrets
- Rollback backup/restore verified
- CLASS B/sudo helper not configured denied

## Gaps / NOT_TESTED
- Sudo helper execution path (not configured, by design)
- OS sudoers policy enforcement (no sudoers change)
- Harness-level OpenCode tool bypass prevention (needs runtime integration test)
- Adversarial IPC/network service (no network service created)
- Concurrent multi-process request dedup persistence (in-memory only)
- Full symlink boundary enforcement on all path args (basic check only)
- Secret redaction is pattern-based, not complete DLP
