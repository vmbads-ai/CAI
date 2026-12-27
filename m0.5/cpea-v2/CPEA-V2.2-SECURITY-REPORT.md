# CPEA v2.2 — Security Report

- Date: 2026-12-02
- Status: PASS_CONTROLLED (minimal) / PARTIAL

## Controls
- Mandatory TaskBoard/R77 authority: task_id, worker_identity, lease_id, fencing_token required; task must exist, be leased, owner match, lease match, fencing match, not expired, not UNKNOWN, state CLAIMED/RUNNING/VERIFYING.
- Request-store: directory lock, reload before check, append+fsync, dir fsync best-effort, corrupt line tolerated, PENDING replay -> fail-closed.
- Gateway: exact allowlist, arg schema, shell metachar/path traversal rejection, audit redaction, rollback hash verification.
- No sudoers/sudo execution/global config mutation.

## Tests
- Gateway 19/0 PASS includes: 2-process same request_id, replay after restart, PENDING fail-closed, stale fencing, expired lease, task not found, missing authority, expired auth, corrupted store recovery, rollback hash mismatch, injection/path traversal/dup/prohibited.

## Gaps
- OpenCode runtime bypass prevention not proven at plugin/tool layer.
- Sudo gateway not verified.
- Global over-broad agents remain.
