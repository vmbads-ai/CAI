# WS966 — Triage đánh giá ngoài: bằng chứng tái hiện và sửa (2026-12-27)

Đối chiếu gói sạch 58db4e1d, đo lại public HEAD 191ec098, private master 513f035cf trước khi sửa.

## Tái hiện được và đã sửa
1. Executor allowlist prefix P0: `mkdir x; touch .../PWNED` qua gate prefix + `bash -lc` tạo file thật. Sửa: module command-allowlist tách argv, không shell, mọi đoạn qua allowlist, chặn pipe/substitution/glob/redirect ngoài/path nhạy/symlink, env tối thiểu. Chưa có bwrap sandbox: không bật shell executor ngoài phát triển/beta rộng trước bwrap fail-closed + canary tắt thật.
2. validateAllow: granted:true thiếu decision ALLOW vẫn qua. Sửa fail-closed bắt buộc decision ALLOW + granted nhất quán (siết, không nới Governance semantics).
3. FileLock: xóa lock theo tuổi không chứng minh owner chết; release không token. Sửa owner token + pid/procStart, chỉ gỡ khi chứng minh chết, release đúng token. Chưa heartbeat/fencing đơn điệu riêng cho FileLock.
4. Consent bypass: chưa Đồng ý (granted:false, viewOnly:false) vẫn POST organize/research/free-task được. Sửa: mọi route ghi/gửi chặn khi granted!==true hoặc viewOnly, lỗi đọc quyền cũng chặn; test từng route.
5. Symlink gốc sắp xếp: denylist trước realpath. Sửa: từ chối gốc symlink + denylist sau realpath; test symlink tới /etc và thư mục thật.
6. isPrivateIp biến c chưa khai báo: TEST-NET 198.51.100/203.0.113 ném ReferenceError. Sửa + test bảng IP; story-reader bổ sung TEST-NET/benchmark.
7. Paid API: fetch chưa SSRF lookup/redirect manual, trần race đọc-sửa-ghi. Sửa: DNS lookup chặn IP nội bộ, redirect manual chặn 3xx, giữ chỗ ước tính dưới FileLock trước mạng, settle chênh lệch; test redirect + race hai lượt chỉ một qua trần.
8. Monitor XSS: status/task/model/blocker/last_error innerHTML chưa escape. Sửa escape toàn bộ trường trạng thái; test payload tĩnh.
9. Event log: events là quan sát best-effort, ledger là sự thật (verifyBatch không đọc events). logEvent trả true/false, đếm event_log_failures trong report.
10. Metadata: package name cai, version 0.1.0-beta.1, private:true, engines Node >=20 (Node 18 EOL 2025; KB >=26.15.1 là mốc vá CVE máy phát triển, không phải yêu cầu người dùng). CI Node 20+26.
11. Catalog ký hết hạn 2027-01-10: script scripts/cai-catalog-expiry-check.mjs cảnh báo ≤14 ngày (đo thật còn 13 ngày, exit 1). Ký lại cần khóa riêng ngoài repo trên máy Ethan; tự động hóa ký chưa làm. Catalog quá hạn bị từ chối refresh, giữ bản tốt cuối, không tự bật mục mới.
12. Kiểm kê test toàn repo: docs/TEST-INVENTORY.md (510 file, test:mvp 270, ngoài 238 có lý do).

## Gói beta đóng băng 7cd67104e CÓ dính lỗi
Kiểm tra trực tiếp tarball đóng băng: consent bypass (isViewOnly chỉ kiểm viewOnly===true), symlink gốc sắp xếp (denylist trước realpath), monitor innerHTML XSS chưa escape đều có trong gói. Tester beta kín không nên dựa vào hai đường consent/sắp xếp gốc symlink tới khi có gói sửa; không mở rộng beta trước khi sửa xong và kiểm chứng lại. Không tự mở rộng beta.

## Còn DEFER / chưa kiểm chứng
bwrap sandbox + canary; heartbeat/fencing FileLock; recovery test crash backup-publish-evidence/duplicate/DONE giả đầy đủ; smoke container Ubuntu/Debian/Fedora/Arch (không Docker tại máy kiểm); GUI/micro/model mạng máy thật; tag beta (chưa qua cổng bằng chứng, không tag/release/stable); workflow GitHub Actions có thể bị chặn quyền workflow của gh, ghi blocker nếu đẩy thất bại.

## Đánh giá chín (HEAD Node 22 container: 1581 test/1404 đạt/58 lỗi/119 bỏ)
- Vendor pin lệch thật: vendor-model-fallback/index.js sha256 89df0421... khác pin a37af1d0...; 3 file còn lại khớp. Chưa xác nhận chủ đích WS697/699 nên KHÔNG tự ghi đè pin; shared_core_enabled_default:false nên fail-closed, không bật shared core tới khi xác nhận.
- Việc mẫu sandbox: mvp:smoke tại máy kiểm này FAIL SANDBOX_UNUSABLE (bwrap loopback RTM_NEWADDR, container/root thiếu namespace) — lỗi môi trường container, cần tái hiện Linux sạch người dùng thường trước kết luận sản phẩm.
- Test discovery: 510 file, test:mvp đăng ký tay 270; chuyển discovery tự động là việc sau P0, tạm dừng provider/tính năng mới tới khi test sạch/CI/discovery xong.
- API nội bộ monitor: chỉ loopback + cổng origin/host hiện có; session auth cho chương trình cùng máy là việc bổ sung sau P0, ghi hàng đợi.
