# CAI Blocker Register

- Date: 2026-12-02 (live-gates continuation update)
- Status: **PARTIAL / NO_GO**

| ID | Blocker | Class | Impact | Current state | Owner action / next step |
|---|---|---|---|---|---|
| CAI-BLK-001 | TVBox ownershipEvidence strict live matrix | BLOCKED (live validation) / READINESS_ONLY | cannot claim TVBox strict live PASS | SSH read-only preflight PASS (tvbox aarch64, 6.18.0-meson64, MemAvail ~679MiB, Swap 4GiB, root 71%, 0 failed units); repo wiring strict remote-untrusted; ownership matrix tests added (11/0) + existing ownership tests; live matrix NOT_TESTED | Controlled live matrix via tvbox-admin with resource guards + ownershipEvidence/lease/fencing/heartbeat/report signature |
| CAI-BLK-002 | Redbox adb offline | BLOCKED_PHYSICAL | Redbox live validation blocked | adb empty; adapter 43/0 | Connect Redbox + authorize ADB |
| CAI-BLK-003 | Global OpenCode config hardening | BLOCKED_USER_ACTION | over-broad global agents | exact diff proposal prepared | Approve diff + backup/schema/runtime/rollback |
| CAI-BLK-004 | Sudo helper/sudoers policy | BLOCKED_USER_ACTION / CLASS C | SUDO_GATEWAY_VERIFIED NO | proposal prepared | Approve helper/sudoers; visudo -c; no NOPASSWD:ALL/wildcard |
| CAI-BLK-005 | OpenCode deep /owner runtime binding | PARTIAL / PASS_CONTROLLED (isolated PoC) | CLI adapter + isolated plugin PoC validated | opencode v2.4.3, plugin CLI present, @opencode-ai/plugin@1.19.6 tool() PoC loads/executes through owner-runtime/gateway gates; 3/0 PoC tests; NO global install | Owner approves isolated install/profile test; then productionize with Gateway/TaskBoard/R76/R77/audit gates |
| CAI-BLK-006 | Production key management | PARTIAL / PASS_CONTROLLED (test-only drill) | not production-ready | key-provider + runbook + test-only drill: create/rotate/revoke/recover metadata, audit no plaintext/signature, interrupted rotation fail-closed; 3/0 tests; no production secrets accessed | Approve secure storage/rotation/revocation drill on production key store; audited evidence |
| CAI-BLK-009 | Supervisor real task executor wiring in run-loop | PARTIAL | once-mode controlled adapter proven on temp ledgers (11/0); run-loop controlled mode wired with explicit flag + ownership-evidence plumbing; observe-only default preserved | controlled-executor.mjs + CLI flags + dispatch-path matrix + blk009 tests (2/0) | Complete full live controlled run-loop verification and broader dispatch path parity audit; keep observe default |
| CAI-BLK-010 | Live recovery verification | PARTIAL / PASS_CONTROLLED (fixtures) | no live process/lease/ownership verification | blk010-recovery.test.mjs 7/0: claim-interrupt->UNKNOWN/no auto-resume, reconcile idempotent, executor-exception->UNKNOWN no completion, stale ownership deny, fencing drift deny, completed not repeated, recover dry-run owner_session_restore DISABLED. No force-kill; live recovery NOT_TESTED | Provide controlled live task/worker context for live verification |
| CAI-BLK-011 | Canonical live controlled execution | **PARTIAL (single-task PASS_VERIFIED; full live acceptance NOT_TESTED)** (updated 2026-12-02) | Owner authorized canonical L01 promotion + hash baseline update. Secret drift reconciled by Owner/ops (fingerprint MATCH only; no values disclosed). L01 explicitly reconciled `UNKNOWN->READY`, retried, dispatched to TVBox, `DONE_VERIFIED`. Duplicate completion/replay rejected (REPLAY_DETECTED/FENCING_MISMATCH). Active-lease takeover returned TAKEOVER_PENDING; expired-lease reconcile returned UNKNOWN. Worker pre-exec lease-expiry report lacked ownershipEvidence and was rejected fail-closed by coordinator (observation). | `CAI-L01-LIVE-EVIDENCE.md`, `CAI-CANONICAL-READY-SOURCE-AUDIT.md` | Run remaining strict ownership matrix O-1..O-9 on disposable boards, heartbeat lease extension (WS-GAP-04, async dispatch out of scope), concurrent duplicate completion, and only then evaluate Runner campaign gate. |
| CAI-BLK-007 | R71 external gates | BLOCKED_EXTERNAL | production readiness blocked | unchanged | external evidence |
| CAI-BLK-008 | Protected/canonical governance | BLOCKED_BY_GUARDRAIL | no protected/canonical mutation | hashes verified | explicit owner-approved change-control only |

## TVBox-specific blockers (separate namespace)

| ID | Blocker | Class | Impact | Current state | Owner action / next step |
|---|---|---|---|---|---|
| TVBOX-RES-001 | TVBox resource/boot/swap stability documentation | PARTIAL | cannot claim stable worker performance | Read-only evidence collected: MemAvailable varies 537924-720628kB, SwapTotal 4194292kB, swapon usb/sdcard/zram0 active, 0 failed units; no OS changes/reboot by agent | Owner approves any OS/swap/service change; post-change read-only verification; controlled load test |
| TVBOX-OC-001 | OpenCode CLI invocation compatibility on TVBox | PARTIAL (diagnosed) | `opencode run ... --print` invalid for v2.4.3; worker/script invocation may fail | TVBox admin has `opencode v2.4.3` (same version as MacBox baseline; different arch sha256). `run --help` no `--print`; invalid flag probe returns help+error, no model call. Exact reported command not reproduced with message to avoid provider/model call. | Confirm intended v2.4.3 invocation; update scripts to valid flags; Owner-approved no-provider smoke test only |
| TVBOX-OC-002 | Fallback plugin compatibility | NOT_TESTED / NOT_FOUND | fallback behavior unverified | No fallback plugin v1.0.4 found in `/home/admin/.config/opencode/plugins` (only supreme-route). No fixture/runtime evidence. | Provide approved plugin artifact; read-only inspect; fixture/mock tests (429/500/502/503/504, max_wait, no secrets, no provider calls); no global config install without approval |

## Workspace gap closure — 2026-12-02 (workspace-safe)

These are workspace-level gaps found during the Final Integration Audit. They do not change any Owner/external blocker above.

| ID | Gap | Status | Evidence / action |
|---|---|---|---|
| WS-GAP-01 | B06 had semantics tests but no worked-example contract | **CLOSED (workspace)** | `CAI-B06-IDEMPOTENCY-CONTRACT.md` + `b06-contract-examples` 10/0 (all examples executed) |
| WS-GAP-02 | Corrupt main backlog checkpoint silently reset to empty and could re-run completed items | **CLOSED (workspace)** | `PROGRESS_CORRUPT` fail-closed; corrupt file preserved; `h02` 9/0 also covers plan-change refusal and concurrent single-winner |
| WS-GAP-03 | `cai-result-v1` was optional and not enforced by every completion consumer | **CLOSED (workspace)** | `validateTaskResult` requires version (`MISSING_VERSION`/`BAD_VERSION`); `board-transport`/`controlled-executor`/`supervisor`/`coordinator`/`worker-autonomy` validate before complete; worker report carries `result_schema_version` and mismatch is rejected for every report status (`BAD_RESULT_VERSION`); `j01` 12/0 + focused fail-closed cases in `coordinator-d07`/`worker-autonomy-c14`. Audit: `CAI-J01-VERSION-ENFORCEMENT-AUDIT.md` |
| WS-GAP-04 | Worker HEARTBEAT envelopes are verifiable but not consumed by the synchronous coordinator dispatch | **OPEN (workspace/live)** | Documented in `CAI-K07-ACK-EVIDENCE-MATRIX.md`; closing needs async dispatch/session loop (new engine) — out of scope |
| WS-GAP-05 | `STOP_ACK` type is declared but has no producer/consumer | **NOT_REQUIRED** | Effective ack is the signed `STOPPED` REPORT; no decorative caller added |
| WS-GAP-06 | `state-adapter.mjs` is not wired into runtime | **NOT_REQUIRED NOW** | No R72 state ingestion in project-control; decision documented in `CAI-B08-B10-G05-B11-RUNTIME-VS-LIVE.md`; no caller added |
| WS-GAP-07 | Legacy `r67` verifier test imports `node:zlib.strToU8` (not in Node 24); `r67/r69` are cwd-sensitive | **OPEN / OUT_OF_SCOPE** | Pre-existing legacy harness, not CAI M0.5 runtime; not modified |

## Live readiness reference (2026-12-02)

- `CAI-LIVE-ACCEPTANCE-PLAYBOOK.md` defines the hard gates (canonical READY>0, Owner window, TVBox preflight, replay store, strict ownership, governance), the strict ownership live matrix (O-1…O-9), replay requirements, one-task dispatch procedure, recovery matrix, Runner campaign gate and Redbox ADB order.
- Current state: canonical `READY=0`; TVBox preflight OK (MemAvailable ~694 MiB); Redbox ADB empty; Runner live campaign NOT_PROVEN. No blocker above changed by this reference.

## Canonical READY audit — 2026-12-02

- `CAI-CANONICAL-READY-SOURCE-AUDIT.md`: audited canonical v1 ledger, v2 migration dry-run, master backlog, sprint ledgers, R72/R76/R77 runtimes, explicit backlog plans and temp boards.
- Result: no legitimate canonical READY task exists; all 134 canonical tasks lack `task_class`, so even a state change would be denied by `TASK_CLASS_UNKNOWN`.
- No task created/promoted; protected ledger hash unchanged. Steps 2–4 (live dispatch, duplicate/takeover evidence, Runner campaign) remain HOLD pending Owner authorization.
- Live heartbeat lease extension is additionally blocked by the synchronous-dispatch gap (WS-GAP-04), not only by authorization.

## Live execution note — 2026-12-02 (L01)

- Owner-authorized canonical promotion of task `L01` to `READY` executed (v1→v2 controlled migration, `NOT_STARTED`→`CREATED` to avoid fake READY; only `L01` became `READY`).
- `dispatchTvboxTasks` dry-run selected `L01` (DRY_RUN).
- Live run: worker-side `MAC_MISMATCH` → coordinator `REPORT_PULL_FAIL` → task fail-closed `UNKNOWN`.
- Remaining live blocker class: board-secret key drift between MacBox local secret (`/tmp/p0drain-yGZcb0/secret.bin`) and TVBox staging secret (`/tmp/p0batch/secret.bin`). Must be reconciled by Owner/ops before retry.
- CAI-BLK-009 (live controlled run-loop) updated: live controlled run-loop attempt made for L01, failed at auth layer; still NOT_TESTED for acceptance.

## Live closure update — 2026-12-02 (post secret reconcile)

- Secret drift reconciled by Owner/ops; verification by fingerprint MATCH/MISMATCH only.
- L01: `UNKNOWN` -> explicit reconcile -> `READY` -> live dispatch -> `DONE_VERIFIED` (single-task, controlled).
- Duplicate completion: real report replay rejected (`REPLAY_DETECTED`), fresh-store duplicate rejected (`FENCING_MISMATCH`).
- Takeover: active lease -> `TAKEOVER_PENDING`; expired lease -> reconcile `UNKNOWN`.
- Observation: worker pre-exec lease-expiry UNKNOWN report omitted ownershipEvidence; coordinator rejected fail-closed (`OWNERSHIP_EVIDENCE_MISSING`). No unsafe completion.
- Runner campaign remains HOLD.


## Build-mode update — 2026-12-02 (core workspace closure pass)

- **P0 pre-exec ownership evidence:** `tvbox-worker.mjs` now emits `ownershipEvidence` for pre-exec early returns (REJECTED preflight, `LEASE_EXPIRED_BEFORE_EXEC`) and sets `ownership_status=ACTIVE` when lease not expired (result UNKNOWN does not imply unknown ownership). `board-transport.mjs` allows expired ownership only for truthful non-completion reports (never DONE). `ownership-adapter.mjs` recognizes `ownership_status` UNKNOWN/EXPIRED/STALE and rejects unknown ownership. Regression: `p0-preexec-ownership.test.mjs` 4/0.
- **P1 WS-GAP-04 heartbeat consumer:** `dispatchTvboxTasks` runs worker in background and polls `consumeTvboxHeartbeats` (signed, replay-store, owner/lease/fencing checked) to extend lease during execution. `runTvboxPullLoop` consumes heartbeats post-exec (best-effort). No new daemon/scheduler. Regression: `p1-heartbeat-consumer.test.mjs` 7/0. Live long-running lease extension over SSH remains NOT_TESTED.
- **P2 ownership/replay/takeover workspace:** O-1..O-9 matrix, concurrent duplicate completion, lease expiry->UNKNOWN->explicit reconcile->READY (no auto retry) covered by `p2-ownership-matrix.test.mjs` 11/0. All on disposable boards/staging.
- **Regressions:** project-control **455/0**. Protected hashes unchanged (lock/wal/ledger 3a226419...).
- **Remaining blockers:** CAI-BLK-001 (full live ownership matrix O-1..O-9 on live/controlled window), CAI-BLK-002 (Redbox physical), CAI-BLK-003..008 (owner/external/governance), CAI-BLK-009 (live controlled dispatch NOT_TESTED), CAI-BLK-010 (live recovery NOT_TESTED), WS-GAP-04 live long-running lease extension NOT_TESTED, distributed concurrent duplicate completion NOT_TESTED, Runner campaign HOLD.

## Build-mode update 2 — 2026-12-02 (heartbeat lease-extension controlled evidence)

- Controlled disposable run (`CAI-P1-HEARTBEAT-LEASE-EXTENSION-EVIDENCE.md`): real worker process + real 3s lease + 500ms heartbeats. MacBox consumer applied 6 signed heartbeats, board lease extended while worker ran. **PASS_CONTROLLED** for consumer/board extension.
- **Gap observed:** worker enforces granted `lease_expires_at` locally; no lease-refresh message exists. Board extension prevents reconcile, but worker can self-expire on stale grant. True end-to-end long-running completion under short grant requires protocol/worker refresh (not added; out-of-scope without authorization). Change-control proposal: `CAI-WS-GAP-04-LEASE-REFRESH-CHANGE-CONTROL.md`. WS-GAP-04 remains **PARTIALLY_IMPLEMENTED**.

## Build-mode update 3 — 2026-12-02 (J01 strictness)

- `board-transport.applyVerifiedReport` now rejects REPORT missing `result_schema_version` with `MISSING_VERSION` (all statuses); mismatch remains `BAD_RESULT_VERSION`. Test fixtures updated; 457/457 project-control PASS. J01 audit doc updated. Live distributed producer/consumer parity still NOT_TESTED.


## P3 Completion Audit — 2026-12-02

- **P0 ownership evidence fix (workspace closed):** `tvbox-worker.mjs` emits `ownershipEvidence` for pre-exec REJECTED and `LEASE_EXPIRED_BEFORE_EXEC`; `ownership_status` lease-based (ACTIVE/EXPIRED). `board-transport.mjs` allows expired ownership only for truthful non-completion reports; DONE with expired ownership rejected `LEASE_EXPIRED`. `ownership-adapter.mjs` handles `ownership_status`/unknown/stale/mismatch fail-closed. Evidence: `tests/p0-preexec-ownership.test.mjs` 4/0.
- **WS-GAP-04 workspace consumer closure:** `dispatchTvboxTasks` background worker + poll `consumeTvboxHeartbeats` (signed, replay-store required, owner/lease/fencing/seq checks) extends board lease during dispatch; `runTvboxPullLoop` post-exec best-effort. Evidence: `tests/p1-heartbeat-consumer.test.mjs` 7/0, `CAI-P1-HEARTBEAT-LEASE-EXTENSION-EVIDENCE.md` (PASS_CONTROLLED board extension). **Remaining live gap:** worker enforces granted lease locally; no LEASE_RENEW/LEASE_REFRESH protocol; end-to-end long-running live SSH NOT_TESTED. Change-control proposal only: `CAI-WS-GAP-04-LEASE-REFRESH-CHANGE-CONTROL.md`.
- **P2 ownership/replay/takeover workspace matrix:** `tests/p2-ownership-matrix.test.mjs` 13/0 (O-1..O-9, duplicate completion, lease expiry->UNKNOWN->explicit reconcile->READY no auto retry, post-DONE report rejected, claim exclusivity). Live/controlled-window O-1..O-9 and live distributed concurrent duplicate completion remain NOT_TESTED.
- **Remote-untrusted caller audit:** `board-transport.applyVerifiedReport/applyVerifiedHeartbeat` enforce replay required on remote-untrusted; `coordinator` dispatch/consume/pull/processClaimRequest pass replay store + strict ownership opts; `tvbox-worker` verifies inbound signed messages with replay store checkAndAdd; `cai-supervisor` has no remote-untrusted board message ingest path. No new gap found.
- **Regressions:** full project-control **457/457 PASS, exit 0** (`/tmp/opencode/p3-pc-full.log`). Completion gate **8 PASS / 0 FAIL / 6 blocking**, `PROJECT_COMPLETED=NO`, `PRODUCTION_READINESS=NO_GO`.
- **Protected hashes unchanged:** lock `0d20cfe2a88b52100b5ccacac252fb7b8dcc14cfe499bb75225df3a931025d72`, wal `457de8282d258243ab5b60148956602d927925d58e0d4fa4dfca87f175cf6943`, ledger `3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391`. Dirty/untracked baseline preserved.


## Decision/Runbook packages prepared — 2026-12-02

- Owner decision packages: `m0.5/CAI-OWNER-DECISION-PACKAGES.md` (CAI-BLK-003/004/005/006, WS-GAP-04/K07). No privileged/global/protocol changes applied.
- External/governance evidence package: `m0.5/CAI-EXTERNAL-GOVERNANCE-EVIDENCE-PACKAGE.md` (CAI-BLK-007/008). No self-approval.
- Live/physical runbooks: `m0.5/CAI-LIVE-PHYSICAL-RUNBOOKS.md` (CAI-BLK-001/002/009/010/011). Not executed without explicit Owner authorization + preflight.
- ADB preflight 2026-12-02: `adb devices -l` => no devices attached (CAI-BLK-002 remains BLOCKED_PHYSICAL).
- TVBox read-only preflight 2026-12-02: `tvbox-admin` reachable, MemAvailable ~711MB, load 0.00; no live validation executed.

## Standardized blocker package (2026-12-02)

| Blocker | Current status | Unlock condition | Authority | Existing evidence | Safe runbook when authorized |
|---|---|---|---|---|---|
| CAI-BLK-001 TVBox strict ownership O-1..O-9 | NOT_TESTED/LIVE | Explicit Owner live-window authorization + TVBox preflight/resource guards | Owner/operator | Workspace ownership matrix 13/13, P0/P1/P2 tests, L01 controlled single-task evidence | `m0.5/CAI-LIVE-PHYSICAL-RUNBOOKS.md` BLK-001 |
| CAI-BLK-002 Redbox ADB | BLOCKED_PHYSICAL | Redbox connected + ADB authorized | Physical owner/operator | ADB preflight 2026-12-02: no devices | `m0.5/CAI-LIVE-PHYSICAL-RUNBOOKS.md` BLK-002 |
| CAI-BLK-003 Global OpenCode config | BLOCKED_OWNER | Owner approves exact diff/backup/rollback/test | Owner | Decision package prepared | `m0.5/CAI-OWNER-DECISION-PACKAGES.md` |
| CAI-BLK-004 Sudo helper/sudoers | BLOCKED_OWNER | Owner approves minimal scoped diff; visudo -c | Owner/admin | Decision package prepared | `m0.5/CAI-OWNER-DECISION-PACKAGES.md` |
| CAI-BLK-005 /owner plugin | BLOCKED_OWNER | Owner approves install/profile test/rollback | Owner | Decision package prepared | `m0.5/CAI-OWNER-DECISION-PACKAGES.md` |
| CAI-BLK-006 Key rotation/revocation | BLOCKED_OWNER | Owner approves staged test-only drill | Owner | Decision package prepared | `m0.5/CAI-OWNER-DECISION-PACKAGES.md` |
| CAI-BLK-007 External/governance evidence | BLOCKED_EXTERNAL/GOVERNANCE | Authoritative R71/approval/ALWAYS/H_F3/sandbox evidence | External governance/Owner | Evidence package prepared | `m0.5/CAI-EXTERNAL-GOVERNANCE-EVIDENCE-PACKAGE.md` |
| CAI-BLK-008 Completion-gate governance | BLOCKED_EXTERNAL/GOVERNANCE | Authoritative acceptance mapping/decision | External governance/Owner | Evidence package prepared | `m0.5/CAI-EXTERNAL-GOVERNANCE-EVIDENCE-PACKAGE.md` |
| CAI-BLK-009 Broader live controlled dispatch | NOT_TESTED/LIVE | BLK-001 prereqs + Owner live window | Owner/operator | L01 single-task controlled evidence only | `m0.5/CAI-LIVE-PHYSICAL-RUNBOOKS.md` BLK-009 |
| CAI-BLK-010 Live recovery | NOT_TESTED/LIVE | Owner live window + controlled scenarios | Owner/operator | Workspace recovery tests pass | `m0.5/CAI-LIVE-PHYSICAL-RUNBOOKS.md` BLK-010 |
| CAI-BLK-011 Full live acceptance | PARTIAL/LIVE | Incremental acceptance evidence; Runner HOLD | Owner/operator | L01 controlled single-task | `m0.5/CAI-LIVE-PHYSICAL-RUNBOOKS.md` BLK-011 |
| WS-GAP-04/K07 Lease refresh | CHANGE_CONTROL | Explicit Owner change-control approval for LEASE_RENEW/LEASE_REFRESH | Owner | PASS_CONTROLLED board extension; proposal `m0.5/CAI-WS-GAP-04-LEASE-REFRESH-CHANGE-CONTROL.md` | Implement only after approval per proposal |
