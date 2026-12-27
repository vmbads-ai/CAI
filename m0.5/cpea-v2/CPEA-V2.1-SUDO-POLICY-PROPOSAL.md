# CPEA v2.1 — Sudo Policy Proposal (CLASS C - NOT APPROVED / NOT APPLIED)

- Date: 2026-12-02
- Status: **PROPOSAL ONLY / BLOCKED_USER_ACTION**
- Guardrails: no NOPASSWD:ALL, no wildcard sudo, no arbitrary root shell, no sudoers edit without explicit approval, no secrets exposed.

## Current state
- Project CPEA config denies `sudo *`.
- Gateway CLASS B returns `DENIED_GATEWAY_HELPER_NOT_CONFIGURED`.
- No sudoers file modified. No sudo helper installed.

## Proposed command IDs (minimal, project-related only)

| Command ID | Executable | Arguments (schema) | Scope | Impact | Rollback | Verification |
|---|---|---|---|---|---|---|
| sys.systemctl_status | /usr/bin/systemctl | `status --no-pager <unit>` where unit in allowlist | read-only service status | low | none | exit code + stdout |
| sys.journalctl_unit | /usr/bin/journalctl | `-u <unit> -n 100 --no-pager` unit allowlist | read-only logs | low | none | exit code |
| pkg.pacman_install | /usr/bin/pacman | `-S --noconfirm <pkg>` pkg in approved allowlist | project dependency install | medium | `pacman -R --noconfirm <pkg>` (if safe) + pre/post package record | `pacman -Q <pkg>` |
| pkg.pacman_remove | /usr/bin/pacman | `-R --noconfirm <pkg>` pkg in approved allowlist | project dependency removal | medium | reinstall recorded version if available | `pacman -Q <pkg>` expect absent |

## Required before any apply
1. Project Owner approves exact command IDs and allowlists.
2. Create fixed helper script (root-owned, not writable by unprivileged user) that accepts only command ID + validated args.
3. Add sudoers entry limited to that helper only, specific user/group, no NOPASSWD:ALL, no wildcard.
4. Validate sudoers with `visudo -c` in controlled step (CLASS C).
5. Backup sudoers/config before change.
6. Test deny-path and allow-path with harmless command (e.g. systemctl status for an approved unit).
7. Audit every execution.

## Explicitly prohibited
- `NOPASSWD: ALL`
- `sudo *`, `sudo bash`, `sudo sh`, `sudo python`, `sudo su`
- wildcard command paths/args
- sudoers edit by agent without explicit approved step
