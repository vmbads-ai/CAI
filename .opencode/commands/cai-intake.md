---
description: Submit a work prompt through the CAI intake gate (fail-closed, NOT_GRANTED, no dispatch)
agent: build
---

Route a CAI work request through Task Intake -> Authorization/Governance -> Core Runtime staging. Never execute the work directly from this command.

## Input
Work request from user: $ARGUMENTS

## Hard rules
- Do NOT create, guess, print, copy, or read secret values. Never put secrets in the task JSON.
- Do NOT auto-approve, claim, dispatch, or execute. The gate records governance decision `NOT_GRANTED`; dispatch still requires an `authorizeDispatch` ALLOW immediately before any side effect.
- Do NOT write the canonical `m0.5/project-control/TASK-LEDGER.json`, `lock.js`, or `wal.js` (Protected Trio).
- Every attempt needs a fresh `request_id`/`idempotency_key`; a replayed key fails closed (`DUPLICATE_REQUEST_ID`). `approval_ref` is provenance only, never a grant.
- Declare `file_ownership` (relative repo paths) and `acceptance_criteria` for any file-changing work.

## Steps
1. Write the task JSON (task_id, description, acceptance_criteria, task_class, request_id, idempotency_key, approval_ref, file_ownership, dependencies) to a temp file outside the repo.
2. Preview (read-only): `npm run mvp:intake -- <task.json> --json` and check `trace`, `authorization.decision=NOT_GRANTED`, planned steps.
3. Submit through the gate to an isolated workspace outside the repo:
   `npm run mvp:submit -- --task <task.json> --workspace <isolated-dir> --json`
4. Report: status, board_state (CREATED), trace_id, request_id, manifest task/ledger sha256, audit record_count/verified, governance_reasons. State clearly: staged for Core Runtime only - not approved, claimed, dispatched, or executed.
5. On failure, report the exact error code; do not retry with the same request_id/idempotency_key.
