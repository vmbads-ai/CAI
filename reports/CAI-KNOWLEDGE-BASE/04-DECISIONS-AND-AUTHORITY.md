# 04-DECISIONS-AND-AUTHORITY — Quyết định Owner & ranh giới quyền

Nguồn gốc chính: `AGENTS.md` (repo root + guardrails), Architecture Master §6–§7, và các Owner Decision trong từng WORK. Khi có xung đột, văn bản WORK mới nhất của Owner thắng cho phạm vi của WORK đó; guardrails mặc định bên dưới áp dụng khi WORK không nói khác.

## 1. Quyết định kiến trúc then chốt (ADR)

| Quyết định | Nguồn | Trạng thái |
|---|---|---|
| Một Core Runtime duy nhất cho AUTO/BATCH/PROJECT trên batch-engine | Master §1/§7 (WS754, ADR-787) | Đóng băng |
| Fail-closed mặc định; staged theo contract; provenance gate; strip special-bits khi publish | Master §1/§4 (WS787–WS794) | Hiệu lực |
| Trần 4 workers song song trong một run | Master §7 (WS786-D) | Hiệu lực |
| Architecture Master là nguồn thiết kế tổng duy nhất; tài liệu cũ giữ làm lịch sử | WS807, Master §9–§10 | Hiệu lực |
| Cognitive Core chỉ là propose-only shadow adapter trên hạ tầng sẵn có | WS810 (Master §11) | Hiệu lực |
| Nhánh promotion do CAI sinh (WS819) đã được merge vào master tại WS821 | WS819–WS821 | Lịch sử đã hoàn tất |
| Parser dependency tiếng Việt (WS822) | WS828 + xác minh lại WORK920 | **Hiệu lực** — regex trong `batch-workorder.mjs` tại HEAD hiện hành, test ws828 xanh (dòng cũ “chờ Owner commit” đã stale, sửa tại WORK920) |

## 2. Ranh giới quyền mặc định (không có phê duyệt riêng thì không làm)

- Workspace-safe only: không sudo/root, không sửa OS/systemd/firewall/SSH/user/boot, không cài/gỡ package hệ thống, không đổi cổng 3001 (theo `AGENTS.md` toàn cục của người dùng cho máy này — xem file AGENTS.md trong repo phần "CAI Workspace Guardrails").
- **Protected trio đóng băng:** `lock.js` (`c73c8b95…`), `wal.js` (`4430dcde…`), `TASK-LEDGER.json` (`3a226419…`). Sửa lock/wal cần Owner P0 + change-control + backup + rollback + full regression + SHA-256. Ledger canonical không sửa. `STATE_LOCK`/`STATE_DURABILITY` **CLOSED** (Owner ratified Option A, WORK888; bằng chứng WS757 + WORK887).
- Không commit/push/merge/release/production trừ khi WORK hiện tại ghi rõ được cấp (lịch sử: các đợt WS776–WS821 được cấp commit cục bộ theo từng WORK; WS822/828/829/830/831 ghi rõ **NOT GRANTED**).
- TVBox (192.168.1.2) chỉ qua `tvbox-admin` chế độ read-only (L0); mọi thay đổi cần Owner duyệt L4 kèm plan + rollback.
- Không đọc/in/copy/commit secret; UNKNOWN fail-closed; không DONE_PASSED giả; không tự ý resume khi không chứng minh được ownership.
- Nhiều WORK có thể chạy song song trên cùng workspace: file untracked của workstream khác là dữ liệu của họ — không xóa/di chuyển/đăng ký thay.

## 3. Cách phê duyệt vận hành

Mỗi WORK tự khai báo quyền của mình ở đầu đề bài (ví dụ "Commit Authorization: NOT GRANTED" ở WS822/WS831, "Merge Authorization: GRANTED chỉ cho nhánh X" ở WS821). OpenCode phải đọc đúng các dòng này trước khi hành động và không suy rộng quyền của WORK này sang WORK khác. Khi WORK kết thúc mà còn thay đổi chưa commit, trạng thái đích danh là `READY_FOR_OWNER_AUTHORIZATION`, không tự commit.
