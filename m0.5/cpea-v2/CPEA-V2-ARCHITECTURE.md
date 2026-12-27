# CPEA v2 — Architecture

- Date: 2026-12-02
- Model: Option A — Supreme Authority through Privileged Operations Gateway

## Flow
Project Owner -> OpenCode Supreme Authority (L4) -> Project Manager / MacBox System Admin / Security-QA / CAI Coordinator / TVBox Worker / Redbox Worker -> Privileged Operations Gateway -> Exact Command Authorization -> Constrained sudo execution (only exact allowlisted command IDs via approved helper) -> Audit + Result Verification + Rollback

## Authority levels
- L0 Read/inspect
- L1 Project workspace read/write/delete
- L2 Project runtime/packages/dependencies/services
- L3 Authorized MacBox administration through Gateway
- L4 Supreme Project Authority: planning/delegation/execution/verification/continuation

## Design constraints
- Gateway is execution boundary, not orchestration system.
- No new queue/scheduler/task ledger/ownership engine/state engine.
- Reuse TaskBoard/Coordinator/R72/R76/R77.
- MacBox remains sole canonical writer.
- No unrestricted sudo; no NOPASSWD:ALL; no wildcard sudo; no arbitrary root shell.
- No daemon/permanent network service. Local, explicitly invoked process with narrow IPC (stdin/stdout JSON).
- Worker agents do not inherit L4; no canonical CAI state write by workers.

## Module layout
`m0.5/cpea-v2/privileged-gateway/`
- `gateway.mjs` - request entry, classification, orchestration of validate/policy/execute/audit
- `policy.mjs` - exact command allowlist, operation class, scope/impact rules
- `validator.mjs` - schema/args/path/metacharacter/duplicate/expiry validation
- `executor.mjs` - constrained execution (non-privileged direct for CLASS A allowed; privileged requires configured helper; bounded timeout/output)
- `audit.mjs` - redacted append-only JSONL audit records
- `rollback.mjs` - rollback registration/verification helpers (file backup/restore)
- `gateway.test.mjs` - automated tests

## Request contract
request_id, requester_agent, task_id, operation_id, command_id, arguments, working_directory, requested_scope, impact_class, timeout, rollback_reference(optional)

## Decisions
- No sudoers editing in CPEA v2. CLASS B privileged commands requiring sudo are DENIED until an exact approved sudo helper/policy is configured outside this campaign (CLASS C).
- CLASS A autonomous: safe project/read-only diagnostics/non-destructive tests/builds within policy.
- CLASS D prohibited: secret exfil, unrestricted root, security disable bypass, unapproved billing, unauthorized remote access, destructive outside scope, evidence falsification, canonical bypass.
