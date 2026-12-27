---
description: Intake a Redbox task request into CAI staging (fail-closed, no auto-approve)
agent: build
---

Handle a Redbox CAI intake request safely and deterministically.

## Input
Task request from user: $ARGUMENTS

## Hard rules
- Do NOT create, guess, print, copy, or read secret values. Never output secret file contents.
- Do NOT bypass HMAC verification. Do NOT auto-approve. Do NOT write canonical TASK-LEDGER.json.
- Do NOT create daemons/services/public endpoints. Do NOT change firewall/router/SSH/OS.
- Use the deterministic CLI only. If secret file is missing, report BLOCKED and tell user to provision `~/.config/opencode/redbox-intake.secret` (>=32 bytes, outside repo) or set `REDBOX_INTAKE_SECRET_PATH`.
- UNKNOWN/invalid/expired/bad signature/missing secret => fail-closed.

## Steps
1. Parse $ARGUMENTS into: title (required), description, task_class (default LIGHT; only LIGHT/VERY_LIGHT unless explicitly justified), acceptance criteria, sensitive (true/false). If unclear, ask for missing title.
2. Run the deterministic intake CLI from repo root `/home/user/linux-setup`:

```bash
cd /home/user/linux-setup && node m0.5/redbox-adapter/intake-cli.mjs \
  --title "<title>" \
  --description "<description>" \
  --task-class <LIGHT|VERY_LIGHT> \
  --acceptance "<criteria>" \
  --workspace-hint "/tmp/opencode/redbox-ws" \
  --board "$HOME/.local/state/opencode/redbox-staging-board.json" \
  --audit "$HOME/.local/state/opencode/redbox-intake-audit.jsonl"
```

Add `--sensitive` only when the task is sensitive. Do not add `--secret` with a literal secret; the CLI reads `REDBOX_INTAKE_SECRET_PATH` or default `~/.config/opencode/redbox-intake.secret`.

3. Report the CLI JSON result clearly: status, request_id, task_id, board, audit, next_step, guardrails, errors.
4. If `BLOCKED_APPROVAL_REQUIRED`, state that explicit Approval Broker approval is required before execution. If `STAGED_FOR_COORDINATOR`, state it is staged for coordinator review only - **not approved/executed**.
5. Never claim live E2E PASS without real device evidence.
