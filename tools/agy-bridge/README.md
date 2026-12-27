# CAI agy bridge (hẹp, tối ưu token)

- `muse-cai` SSH gọi: `sudo -n -u mee /usr/local/sbin/cai-agy --model <allowlist> --packet /home/user/linux-setup/.cai-agy/inbox/<task>.md --task-id <id> --timeout 300`
- Wrapper root-owned, chạy `agy -p` plan/sandbox, không `--dangerously-skip-permissions`, không đọc token/keyring, không SSH `mee`.
- Packet ≤16KiB trong inbox, model Helium/Hydrogen allowlist, timeout 30–600s, output ≤64KiB, telemetry hash-only `.cai-agy/telemetry.jsonl` (không prompt/output).
- Verifier độc lập kiểm chứng output trước khi đóng task; packet delta ngắn: mục tiêu/head/phạm vi/invariant/evidence/pass-fail/cấm.
- Cài một lần (Ethan): `sudo sh /home/user/linux-setup/tools/agy-bridge/install-cai-agy.sh`
- Gỡ: `sudo rm /etc/sudoers.d/cai-agy /usr/local/sbin/cai-agy`
- Rủi ro còn lại: agy chạy quyền `mee` trong sandbox/plan; prompt injection trong packet có thể cố đọc file ngoài repo — chỉ gửi packet CAI đã lọc, không secret/private.

- Source tracked tai `tools/agy-bridge/`; `.cai-agy/` (inbox/telemetry) va `.cai-agy-bridge/` (staging cai dat) la runtime local, gitignore, khong commit.
