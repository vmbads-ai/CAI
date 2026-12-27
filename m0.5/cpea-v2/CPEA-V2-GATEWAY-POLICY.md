# CPEA v2 — Gateway Policy

- Date: 2026-12-02

## Operation classes
| Class | Meaning | Gateway behavior |
|---|---|---|
| A | Autonomous | Execute if exact allowlisted command + args + scope pass |
| B | Gateway Authorized | Only with exact allowlisted command ID, validated args/scope, valid task auth, backup/rollback where needed, configured sudo helper; currently DENIED (helper not configured) |
| C | Owner Approval Required | Deny execution; return approval-required proposal |
| D | Prohibited | Deny/fail-closed |

## Allowlisted CLASS A command IDs (minimal)
- `diag.node_version` /usr/bin/node -v
- `diag.python_version` /usr/bin/python3 --version
- `diag.git_status` /usr/bin/git status --short (cwd under /home/user/linux-setup)
- `diag.git_log_1` /usr/bin/git log -1 --oneline (cwd under repo)
- `diag.uname` /usr/bin/uname -a
- `diag.id` /usr/bin/id
- `proj.node_test_file` /usr/bin/node --test <m0.5/...*.test.mjs> (cwd under repo)
- `proj.ls` /usr/bin/ls [safe args] (cwd under repo)

## Denials
- Missing/invalid fields, unknown agent/task/command format, duplicate request_id, expired auth, invalid args, cwd out of scope, path traversal/null byte, shell metacharacters/composition, prohibited patterns.
- No `sudo bash -c`, no arbitrary shell string, no wildcard sudoers, no NOPASSWD:ALL.

## Sudo policy status
- **NOT CONFIGURED / NOT VERIFIED**. Any CLASS B privileged command returns DENIED_GATEWAY_HELPER_NOT_CONFIGURED / OWNER_APPROVAL_REQUIRED. No sudoers edited.
