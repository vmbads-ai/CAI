# CAI CHATGPT HANDOFF — COMPACT (WORK912 snapshot; tunnel RETIRED)

> Full: CAI-CHATGPT-HANDOFF.md + KB. Đo 2026-12-16 (WORK912; snapshot WORK897 là lịch sử) — đo lại trước khi dùng.

## 1. CAI identity & WORK hiện tại
- **CAI**: 1 CLI (task/dispatch/model).
- Commits local: 61a2c4f R+N, ae0d46f D1, 739ad6d D1b, 093e7e0 D1c, d334f57 D1d, c7f708f closeout (chưa push). STATE_* CLOSED WORK888; ChatGPT RETIRED WORK894-R1.
- Local MVP; Hosted chờ.

## 2. Kiến trúc bất biến (Master §1–§19)
- 1 Core Runtime AUTO/BATCH/PROJECT, batch-engine.
- Fail-closed: thiếu allowlist/provenance/mode lạ → exit 2/BLOCKED.
- Single-writer+board-lock; trần 4 workers.
- Master duy nhất; Cognitive propose-only.

## 3. Git state (WORK912)
- master @ c7f708f, ahead origin 82. Tracked 1572; staged 0; modified 38 (campaign docs/tests/canonical refresh, chưa commit).
- reports/ untracked 330 (gồm WORK912 deliverables); expanded ~2830 (đo lại).

## 4. Verification
- VERIFIED: full suite EXIT 0 clean-tree (WORK891); WORK910 targeted 121/121; WORK911 census 43/43; STATE_* CLOSED; deterministic repair verified (WORK908); ChatGPT RETIRED.
- NOT TESTED: live ChatGPT (RETIRED, tunnel down); clipboard intactness tức thời (overwrite ngoài); T10 plugin vắng.
- PIN: ws732 tracked/reports đo lại mỗi WORK (treadmill có chủ đích).

## 5. Quyền — chưa cấp là cấm
- Commits local đã xong tới c7f708f; KHÔNG push/merge/release/production khi chưa cấp.
- Protected đóng băng: lock.js/wal.js cần P0+change-control+backup+rollback+regression+SHA-256; TASK-LEDGER.json không sửa; STATE_LOCK/DURABILITY=CLOSED (WORK888).
- Không daemon/systemd/sudo/package; không đọc cookie/token/profile; không tạo/chia sẻ token; không bịa metadata; MCP chỉ đọc. TVBox chỉ L0. UNKNOWN fail-closed. Readback: `wl-paste --no-newline`.

## 6. Chờ Owner & bước tiếp
- Push? Integrated closeout commit (38 tracked + D1e/reports)? Đăng ký D2/D3? Dispatch bounded (giữ NOT_GRANTED)? Live checks (clipboard timed, T10)?
- Pin ws732 moves cùng đợt commit tương ứng.
- Bước tiếp: đọc §7 → snapshot → Context Ack → nhận việc. Copy: report: SHORT-only 1 lần.

## 7. Knowledge Base
README → 08 → 03 → 04 → 06 → 15 → 07; Full: CAI-CHATGPT-HANDOFF.md (§13 WORK912). WORK912: reports/CAI-WORK-912-FINAL-REPORT.md.