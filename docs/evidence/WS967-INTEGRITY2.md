# WS967 — Sau WS966: test-gate, bwrap canary, FileLock fencing, catalog ký lại, vòng hai Edison

Ngày 2026-12-27. Nền master private `efab6eeca` (PR #167/#168), public `9bb1ac6`.

## 1. Giảm fail nền npm test (WS967-A)
- Máy Ethan Node 26: trước 1591 test/1465 pass/7 fail/119 skip → sau 1472 pass/0 fail.
- Gốc 7 fail: pin/manifest lịch sử chưa dời sau WS966. ws600/ws601 đóng băng manifest afea4ce thành fixture hash cố định (567 đường, sha256 62053fb8…), xóa cơ chế quét cây hiện tại (−1813 dòng); clone squash thiếu afea4ce → skip có lý do; pin ws732 dời theo số file thật khi gom.

## 2. bwrap canary + FileLock heartbeat/fencing (WS967-B)
- `sandbox-bwrap.mjs`: probe bwrap thật trước khi chạy shell task; thiếu/hỏng/không cách ly → `SANDBOX_UNAVAILABLE` fail-closed, chỉ dev-off rõ ràng mới bỏ qua. Bind chỉ-đọc hệ thống, chỉ cwd ghi được, unshare pid/net, clearenv, PATH cố định, timeout 10 phút, trần output 4 MiB.
- `fencing-lock.mjs` bọc ngoài (không sửa Protected Trio/task-board): heartbeat theo token, fencing đơn điệu bền vững atomic+fsync, `guardWrite` chặn owner cũ mất lock (`LOCK_LOST_FENCED`); gắn đường ghi paid reserve/settle. DEFER: gắn TaskBoard.withLock, bật steal mặc định.
- Test ws967b 12/12 canary từng đường (&&/||/;/group/redirect, arg tuyệt đối/../.env/symlink, PATH/env/argv0 hijack, timeout/output, đa tiến trình, kill -9).

## 3. Catalog ký lại tự động (WS967-C)
- `scripts/cai-catalog-resign.mjs` (`npm run cai:catalog-resign`): verify bản hiện tại bằng khóa ghim trước khi ký lại, khóa riêng ngoài repo quyền 600 (chặn nếu lỏng hơn), version tăng đơn điệu, hạn +14 ngày, verify bản mới trước khi ghi nguyên tử, lỗi giữ bản tốt cuối.
- Đã ký thật và đẩy `vmbads-ai/cai-catalog` commit `372ed1b`: version 1798338073, 39 mục, hết hạn 2027-01-10T02:21Z. Test ws967-catalog-resign 4/4.

## 4. Vòng hai Edison (WS967-D)
- Consent: kiểm lại sau body (revoke giữa body), GET status không ghi khi chưa Đồng ý, alias `//api`/`/API`/`%2f` → 404, WebSocket đóng, inventory route ghi/gửi qua gate (chi tiết trong test/evidence nhánh).
- Symlink/hardlink/archive/case/race: chặn hardlink, undo qua symlink cha, restore/purge `../`, O_NOFOLLOW+inode, guard không phân biệt hoa/thường, zip cap 128MB/2000 entry.
- validateAllow: revoked, issued_at hỏng/cũ, decision_id object, scope/profile/provider/action/worker lệch → chặn.
- SSRF/paid: bổ sung dải IP đặc biệt IPv6/IPv4, ghim DNS lookup chống rebinding, chặn baseUrl nội bộ, usage âm không hoàn trần, cap đa tiến trình, không retry.
- XSS: desk used_percent ép số + escape, esc nháy đơn, CSP object-src/worker-src none.
- Test ws967d-round2 11/11 canary.

## Hàng đợi sau P0/test-gate (RSI, chưa thi công)
- Sunny phía người dùng: Cài đặt tự học từ việc verified, bật/tắt mặc định an toàn, không tự đổi Core/quyền/khóa/tiền/thư mục; hiện bài học đã dùng + Xem/Không dùng; nhật ký học/việc/kiểm/áp/quay lui; xem/sửa/xóa từng/tất cả, tắt/tạm 7 ngày/chỉ khi đồng ý; không lưu file riêng/key/mật khẩu/nhạy cảm, lưu máy, xuất/xóa được; chỉ verified/tái hiện, không chuyển miền/model tự động.
- Edison EXTEND có cổng: cải thiện prompt/router/tool/retrieval/memory, token/retry/provider, test/fixture/runbook, ngưỡng quota/timeout/cache; chỉ diff/prompt/config/test trong sandbox/nhánh, evaluator held-out tách việc học-việc đo, baseline token/time/correct/false/security/cost, canary/shadow/rollback, duyệt merge; cấm tự sửa governance/authorization/verifier/audit/consent/secret/payment/catalog/Protected; đo held-out/red-team, security 0, regression, lineage/hash.

## Còn lại
- `.github/workflows/mvp.yml` Node 20/26 chưa đẩy được (gh thiếu workflow scope) — cần Ethan xác thực chính chủ.
- Smoke Linux sạch/GUI/micro/model mạng, recovery crash đầy đủ, tag beta khi qua cổng bằng chứng.
