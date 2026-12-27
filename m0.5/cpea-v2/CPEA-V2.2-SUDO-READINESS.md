# CPEA v2.2 — Sudo Readiness

- Date: 2026-12-02
- Status: **NO / BLOCKED_USER_ACTION**

## Readiness checklist
| Item | Status |
|---|---|
| Exact command IDs defined | PARTIAL (proposal in CPEA-V2.1-SUDO-POLICY-PROPOSAL.md) |
| Fixed executable paths | PARTIAL |
| Argument schemas | PARTIAL |
| Scope/impact/rollback/verification | PARTIAL |
| Helper implementation | NOT_IMPLEMENTED |
| Sudoers policy draft | NOT_IMPLEMENTED |
| visudo -c plan | NOT_IMPLEMENTED |
| Backup/rollback plan | PARTIAL |
| Owner approval | BLOCKED_USER_ACTION |
| Sudo execution verified | NO |

## Prohibitions (enforced)
- No NOPASSWD:ALL, no wildcard sudo, no arbitrary root shell, no sudoers edit, no sudo execution without approval.
