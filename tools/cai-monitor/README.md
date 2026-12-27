# CAI Monitor local (WS783)

Mặt xem chính là **CAI Control Room**. Monitor local là nguồn dữ liệu thật trên MacBook, nhẹ máy, chỉ loopback/Tailscale, không key/secret/worker.

## Mở

```bash
cd /home/user/linux-setup
node tools/cai-monitor/cai-monitor-boot.mjs
```

Mở `http://127.0.0.1:49380/` trên MacBook. Dừng Ctrl+C. JSON một lần: `node tools/cai-monitor/cai-monitor-boot.mjs --json`.

## Hiển thị

Đèn xanh sẵn sàng / vàng đang chạy / đỏ bị chặn / xám tắt, task, model, heartbeat + tuổi, %, blocker, lỗi cuối, Git, CI, quota tổng hợp agy bridge, FreeLLMAPI/OpenCode/Docker/Tailscale/SSH. Cập nhật 30 giây.

## Dữ liệu task

CAI run ghi `.cai-agy/monitor-status.json` (gitignore) qua `writeMonitorStatus` trong `cai-monitor.mjs` (nguyên tử, redact, chỉ trường đã biết gồm trace_id/task_id): state/task/model/percent/heartbeat_at/blocker/last_error/ci. Không có file hoặc heartbeat cũ: idle/chưa đo, không giả lập. Nếu `muse-cai` không ghi được thư mục `.cai-agy`, Owner chạy một lần `sh tools/cai-monitor/fix-monitor-acl.sh` bằng user `mee` (chỉ mở ACL thư mục này, có rollback trong script).
