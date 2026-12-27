# R76 Report — Security & Reliability Hardening

## Result: **PARTIAL**

## Scope
Workspace-only hardening in `m0.5/r76-distributed/` + reuse of R72 modules. No provider/model calls, no cost, no commit/merge/push. TVBox checked via `tvbox-admin` only.

## Evidence summary
| Suite | Result | Evidence |
|---|---|---|
| R76 hardening tests | 17 pass / 0 fail / 0 skip, exit 0 | `evidence/r76-hardening.log` |
| R72 regression | 28 pass / 0 fail / 0 skip, exit 0 | `evidence/r72-regression.log` |
| R75 happy-path E2E preservation | E2E_PASS, verify ok, regression exit 0 | `evidence/r75-preservation.log` |

## WP-A — Negative tests (real local unit/integration-style)
| Test | Expected | Actual | Status |
|---|---|---|---|
| A1 SHA256 mismatch | reject | HASH_MISMATCH/SUM_HASH_MISMATCH, ok=false | PASS |
| A2 manifest missing file | reject | MISSING, ok=false | PASS |
| A3 manifest declares nonexistent file | reject | MISSING/MANIFEST error, ok=false | PASS |
| A4 task ID mismatch | reject | TASK_ID_MISMATCH, ok=false | PASS |
| A5 base revision mismatch | reject | BASE_REVISION_MISMATCH, ok=false | PASS |
| A6 path traversal | reject | BAD_PATH/MANIFEST error, ok=false | PASS |
| A7 out-of-scope file | reject | OUT_OF_SCOPE, ok=false | PASS |
| A8 secret pattern | reject | SECRET_PATTERN, ok=false | PASS |
| A9 incomplete pull/missing result | reject | RESULT_MISSING, ok=false | PASS |
| A10 duplicate task ID | fail-closed | TASK_ID_CONFLICT thrown | PASS |
| A11 coordinator disconnect while running | reconcile WAIT_AND_POLL | status RUNNING, action WAIT_AND_POLL | PASS (unit) |
| A12 SSH response lost but completed+artifact | reconcile PULL | status COMPLETED, action PULL | PASS (unit) |
| A12b unknown no remote evidence | no blind retry | UNKNOWN, QUERY_REMOTE_BEFORE_RETRY | PASS (unit) |

**Not executed as real fault injection:** live SSH disconnect mid-task, worker kill mid-task, partial artifact export interruption on TVBox, concurrent collector invocation race on real filesystem/network. Marked NOT_TESTED.

## WP-B — Queue sender authentication
- **IMPLEMENTED/TESTED (module):** `src/hmac.js` - HMAC-SHA256, canonical JSON payload, version `r76-hmac-v1`, random 32-byte secret file with 0600, constant-time compare, fail-closed on missing/bad version/bad mac/tamper.
- Tests B1-B4 PASS.
- **LIMITATION:** Not integrated into TVBox worker queue runtime; no secret distribution/rotation workflow deployed. Current trust boundary remains SSH admin + trusted coordinator-created fixtures. **Status: PARTIAL**.

## WP-C — Dispatch reliability
- **IMPLEMENTED/TESTED (module):** `src/reconcile.js` maps ssh 255/uncertain states to UNKNOWN/RUNNING/COMPLETED/FAILED with explicit actions; prevents blind retry on uncertain no-evidence case.
- **NOT_TESTED:** real SSH timeout after enqueue, real coordinator disconnect during running task, real lost-response but completed on TVBox (unit-modeled only). **Status: PARTIAL**.

## WP-D — Recovery and idempotency
- Dispatcher duplicate task ID conflict: PASS. Collector rejects incomplete/missing/tampered artifacts: PASS. Reconcile avoids blind retry: PASS.
- **NOT_TESTED:** worker stopped mid-task, artifact export interrupted, pull interrupted, manifest exists but checksums incomplete, duplicate collector invocation race. **Status: PARTIAL**.

## WP-E — Regression and R75 preservation
- R72 regression: **28/0 PASS**.
- R76 hardening: **17/0 PASS**.
- R75 happy-path E2E: **E2E_PASS** (verify ok, regression exit 0). R75 artifacts/reports untouched.

## Resource/cleanliness
- TVBox post-check: pending=0 running=0 failed=0 unknown=0, done=4, no opencode processes, ~702MB MemAvailable. No unexpected background tasks.

## Acceptance criteria
| Criterion | Status |
|---|---|
| Negative tests run and correct | PARTIAL (12 core cases pass; live fault-injection cases not executed) |
| Checksum/manifest tampering detected | VERIFIED |
| Path traversal and out-of-scope rejected | VERIFIED |
| Task ID/base revision mismatch rejected | VERIFIED |
| Queue sender authentication implemented/verified or proven trusted-only | PARTIAL (module verified, runtime not integrated) |
| SSH exit 255 reconciled by remote-state | VERIFIED (unit) / PARTIAL (no live fault injection) |
| Duplicate dispatch no duplicate execution | PARTIAL (dispatcher conflict + reconcile rules; no live dispatch race) |
| Incomplete artifact not marked completed | VERIFIED (unit/collector) |
| Recovery no corruption of completed data | PARTIAL (not fault-injected) |
| R75 happy-path still PASS | VERIFIED |
| R72 regression still PASS | VERIFIED |
| No provider calls/cost | VERIFIED |
| TVBox clean/no unexpected process/task | VERIFIED |
| Evidence complete/recheckable | VERIFIED |

## Next safe steps
1. Integrate HMAC verification into TVBox queue acceptance path with secret stored only on MacBox+TVBox admin file (0600), no CLI/env leakage.
2. Add live fault-injection tests: ssh disconnect after enqueue, worker kill mid-task, partial pull interruption, duplicate dispatch race.
3. Add collector idempotency/race tests and atomic artifact finalize marker (`.complete`) before marking COMPLETED.
