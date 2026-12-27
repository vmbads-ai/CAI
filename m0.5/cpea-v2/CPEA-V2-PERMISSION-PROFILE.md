# CPEA v2 — Permission Profile

- Date: 2026-12-02
- Status: PARTIAL (project-scope profile active; global agent hardening BLOCKED_USER_ACTION)

## Authority levels
| Level | Capability | Status |
|---|---|---|
| L0 | Read/inspect | PASS_CONTROLLED |
| L1 | Project workspace read/write/delete | PASS_CONTROLLED |
| L2 | Project runtime/packages/deps/services | PARTIAL (project-scope; system services via Gateway require CLASS B helper) |
| L3 | Authorized MacBox admin through Gateway | NOT_VERIFIED (no sudo helper configured) |
| L4 | Supreme Project Authority (coordination/autonomy) | PARTIAL (agent/runtime capability; constrained by guardrails) |

## Agent profiles (observed/intended)
| Agent | Intended | Actual risk | Action |
|---|---|---|---|
| OpenCode/Coordinator | L4 coordinator | constrained by project CPEA config | keep |
| default | L1-L2 project tasks | ask-first | keep |
| explore/general | read/search | model-only in global config | keep |
| tvbox-absolute | TVBox worker only | global `* allow` over-broad | BLOCKED_USER_ACTION |
| supreme_authority | should not exist as unrestricted | global sudo/* allow over-broad | BLOCKED_USER_ACTION |

## Gateway boundary
- Privileged ops must go through Gateway request contract. Gateway denies unknown/prohibited/invalid; CLASS B denied until exact sudo helper configured. No wildcard sudo.
