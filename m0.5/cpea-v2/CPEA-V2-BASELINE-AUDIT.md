# CPEA v2 — Baseline Audit

- Date: 2026-12-02
- Device: MacBox (Linux mee-macbookpro133 7.3.5-arch1-1 x86_64 Arch)
- Repo: /home/user/linux-setup (git master, dirty/untracked; preserved)
- OpenCode: v2.4.3

## Protected hashes (unchanged)
- `m0.5/approval-broker/src/lock.js` = `0d20cfe2a88b52100b5ccacac252fb7b8dcc14cfe499bb75225df3a931025d72`
- `m0.5/approval-broker/src/wal.js` = `457de8282d258243ab5b60148956602d927925d58e0d4fa4dfca87f175cf6943`
- `m0.5/project-control/TASK-LEDGER.json` = `d38993dcd4ed2ad802172a3eafc8e56f55cecd446a5b656b0ac10a6d9bdd8efa`

## Runtime/identity
- uid=1000(mee) gid=1001(mee) groups=mee,sys,docker,t1bridge,rfkill,wheel,autologin
- Node v26.13.1, Python 3.14.10
- Package/runtime tools present: pacman, npm, pnpm, git, docker, systemctl
- sudo capability: `sudo -n -l` not executed (denied by project CPEA permission `sudo * deny`); user in `wheel` group observed. No sudoers changes made.

## OpenCode config
- Global: `~/.config/opencode/opencode.jsonc` (mixed format; providers/MCP/plugins/agents; tvbox-absolute/supreme_authority over-broad - CPEA v1.1 WP02 BLOCKED_USER_ACTION)
- Project: `opencode.jsonc` (CPEA v1 V2 permissions+policies profile; backup `opencode.jsonc.bak.cpea-c02-*`)
- No `.opencode/opencode.jsonc` found.

## Existing Gateway-related components
- `start-gateway.sh`, `start-gateway.ps1`, `gateway.log` - LiteLLM proxy startup (unrelated to CPEA privileged operations gateway)
- `.venv` LiteLLM gateway packages - unrelated
- `m0.5/cpea/CPEA-04-PRIVILEGED-GATEWAY.md` - CPEA v1 design-only
- No CPEA privileged gateway implementation existed before CPEA v2.

## CAI components to reuse
- TaskBoard, board-transport, coordinator, ownership-adapter, worker-autonomy, collaboration-workflow (project-control)
- R72 transport, R76 HMAC, R77 ownership/lease/fencing/recovery

## Dirty/untracked
- Repo has many pre-existing untracked files; preserved. No deletions.

## Audit status
- PASS_VERIFIED (read-only, no secrets exposed)
