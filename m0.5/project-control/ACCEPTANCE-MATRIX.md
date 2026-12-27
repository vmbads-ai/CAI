# ACCEPTANCE MATRIX (A08)

| Gate/Area | Criteria | Test/Verification | Evidence | Status |
|---|---|---|---|---|
| STATE_LOCK | lock.js TOCTOU resolved, race evidence | R71 lock tests + external review | approval-broker/src/lock.js reserved | OPEN/BLOCKED_AUTHORIZATION |
| STATE_DURABILITY | WAL crash-consistency, fsync/write-ordering proof | WAL crash harness, recovery tests | wal.js reserved | OPEN/BLOCKED_AUTHORIZATION |
| APPROVAL_AUTHENTICITY | Authentic approval identity, expiry, replay, scope | runtime/UI/SDK/independent observer | broker tests only | UNVERIFIED |
| ALWAYS_PERMISSION | No persistent ALWAYS without explicit authorized proof | runtime UI/SDK path evidence | broker rejects ALWAYS | UNVERIFIED |
| H_F3 | Trust boundary evidence | external audit | — | OPEN/BLOCKED_EXTERNAL |
| SANDBOX_IDENTITY | Execution isolation identity proven | host-level evidence | fixture-only | BLOCKED_EXTERNAL |
| BILLING_VERIFICATION | No unauthorized spend/trial/top-up | billing/provider evidence | static policy only | BLOCKED_EXTERNAL |
| ROOT_EXECUTOR | Not deployed unless separately authorized | config/audit | fail-closed | NOT_IMPLEMENTED_NOT_DEPLOYED |
| Canonical task state | Shared contract across dispatcher/worker/takeover | conformance tests | task-state-v1 + 11 tests | PARTIAL |
| TVBox ingress parity | Actual pre-dispatch boundary enforces signed/marker/hash/symlink/replay/ownership | controlled live tamper fixtures | JS guard 4/0; TVBox live NOT_TESTED | PARTIAL |
| Recovery/fault matrix | P0 failure cases reconciled fail-closed | deterministic + controlled live | 12 deterministic PASS | PARTIAL |
| E2E coding agent | Real OpenCode coding task end-to-end | controlled live fixture repo | shell fixtures only | NOT_STARTED/BLOCKED_MODEL |
| Regression | R72/R76/R77/R71 pass | node --test commands | R72 45/0 R76 17/0 R77 73/0 R71 2/0 | VERIFIED (current) |
| Protected hashes | lock.js/wal.js unchanged | sha256sum | verified | VERIFIED |
