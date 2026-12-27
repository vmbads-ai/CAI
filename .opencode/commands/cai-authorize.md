---
description: Start CAI one-shot Passkey authorization session (fail-closed, DENY by default)
agent: build
---

Start a CAI one-shot owner-authorization session using the deterministic local CLI.

## Input
Optional args from user: $ARGUMENTS

## Hard rules
- Do NOT create/read/copy/print secrets. Do NOT touch auth.json or credentials.
- Do NOT enable ALLOW. No WebAuthn production verifier/credential registration/store is configured.
- Do NOT bypass ApprovalBroker/allowlist/audit/WAL/lock. Do NOT edit TASK-LEDGER.json, lock.js, or wal.js.
- Do NOT use sudo, install packages, change global config, or run protected dispatch.
- Fail closed: missing verifier/credential store => DENY.

## Steps
1. From repo root `/home/user/linux-setup`, run:
```bash
node m0.5/approval-broker/src/cai-authorize-cli.mjs --task "${ARGUMENTS:-TASK-MANUAL}" --workspace /home/user/linux-setup
```
2. The CLI will print `AUTH_SESSION_READY` (localhost URL) and attempt to open the browser.
3. Wait for the session result. Report the final `AUTH_RESULT` line exactly.
4. Expected outcomes (both DENY):
   - User clicks Cancel => `DENIED / USER_CANCEL`
   - User clicks Passkey (no verifier) => `DENIED / PASSKEY_VERIFIER_NOT_CONFIGURED`
5. Do not claim PASS_VERIFIED/DONE_VERIFIED/production ready. Report PASS_CONTROLLED only if the command ran and returned a fail-closed DENY as expected; otherwise PARTIAL/BLOCKED with evidence.
