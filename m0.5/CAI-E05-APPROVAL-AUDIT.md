# E05/E08 Approval/Authenticity/Permission Evidence Audit (workspace-safe)

## Scope
- approval-broker protected files: `src/lock.js`, `src/wal.js` (protected hashes unchanged; no modification)
- task-scoped approval/identity surfaces in controlled-executor, gateway, ownership-adapter, task-board

## Observed
- Controlled executor requires ownership evidence, lease/fencing checks, optional gateway decision, audit trail; fail-closes on missing/stale ownership.
- TaskBoard enforces lease/fencing/owner on complete/release/heartbeat; duplicate/stale write paths denied.
- Gateway tests include scope/authorization fields; full task-scoped authorization conformance still partial.
- No evidence of owner key rotation/revocation live drill in this session (CAI-BLK-006).
- APPROVAL_AUTHENTICITY / ALWAYS_PERMISSION / H_F3 remain governance/external evidence gaps (CAI-BLK-007/008/005).

## Status
- E05: PARTIALLY_IMPLEMENTED (evidence audit created; governance-sensitive live/authenticity proof missing)
- E08: PARTIALLY_IMPLEMENTED (missing-evidence package identified; external/owner/governance proof still required)
