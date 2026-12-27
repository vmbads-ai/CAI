# BẢN THIẾT KẾ TRIỂN KHAI CHÍNH THỨC
# CLOUD AI CODING AGENT SYSTEM (CAI)

- **Phiên bản:** Kiến trúc mục tiêu hợp nhất
- **Ngày:** 04/12/2026
- **Trạng thái:** Chuẩn định hướng triển khai; chưa đồng nghĩa với nghiệm thu production

---

## 1. Tầm nhìn và mục tiêu dự án

CAI (Cloud AI Coding Agent System) là hệ thống AI Coding Agent có khả năng tự vận hành dự án phần mềm theo một quy trình khép kín:

1. Tự đọc và hiểu toàn bộ dự án.
2. Tự nghiên cứu, phát hiện vấn đề và cơ hội tối ưu.
3. Tự lập kế hoạch, chia nhỏ công việc và xây dựng backlog.
4. Tự đánh giá năng lực model, thiết bị và tài nguyên.
5. Tự điều phối các Agent/Worker phù hợp.
6. Tự viết code, sửa lỗi, kiểm thử và review.
7. Tự thu thập bằng chứng, cập nhật trạng thái và đối chiếu kết quả.
8. Tự phát hiện công việc tiếp theo và tiếp tục thực hiện.
9. Tự phục hồi sau lỗi, mất kết nối hoặc khởi động lại.
10. Báo cáo Owner khi cần quyết định hoặc cấp quyền vượt phạm vi.

**Mục tiêu ưu tiên số một:** Hoàn thiện khả năng tự lập kế hoạch, tự điều phối và tự thực hiện công việc một cách có kiểm soát trước khi mở rộng các tính năng khác.

CAI không chỉ là hệ thống chạy nhiều AI Agent. Đây là hệ thống quản trị và thực thi công việc có trạng thái, có quyền hạn, có bằng chứng và có khả năng phục hồi.

## 2. Nguyên tắc thiết kế không thay đổi

| Nguyên tắc | Quy định |
|---|---|
| Đơn giản | Ưu tiên kiến trúc ít thành phần, ít tiến trình |
| Một nguồn chân lý | Không tạo Task Ledger hoặc Coordinator cạnh tranh |
| Tự động hóa | Không cần người dùng giao từng task nhỏ |
| Có giới hạn | Agent chỉ thực hiện trong phạm vi được cấp |
| Fail-closed | Không rõ quyền, trạng thái hoặc ownership thì dừng an toàn |
| Có bằng chứng | Không công nhận hoàn thành nếu thiếu verification |
| Không lãng phí | Ưu tiên model miễn phí hợp lệ, không tự phát sinh chi phí |
| Có thể phục hồi | Không mất trạng thái khi process hoặc thiết bị gặp lỗi |
| Không tự nâng quyền | Agent không thể tự cấp quyền cho chính mình |
| Triển khai từng bước | Hoàn thành hệ thống cơ bản trước khi mở rộng |

---

## 3. Kiến trúc tổng thể

CAI được tổ chức thành ba tầng chính:

- **Control Plane:** Bộ não điều hành, lập kế hoạch và quản lý quyền.
- **Execution Plane:** Các Agent và Worker thực thi công việc.
- **Infrastructure Plane:** Model, provider, giao tiếp, lưu trữ và tài nguyên.

```text
OWNER — QUYỀN QUẢN TRỊ TỐI CAO
  |
  v
CONTROL PLANE — CAI
  +-- Planner: nghiên cứu, phân tích, lập kế hoạch
  +-- Coordinator: điều phối, phân công, theo dõi
  +-- Policy Engine: quyền, approval, giới hạn
  +-- Project Control: backlog, Ledger, evidence, recovery
  |
  v
EXECUTION PLANE — WORKER POOL
  +-- MacBox: Coordinator chính, xử lý tác vụ nặng
  +-- TVBox: Worker thực thi tác vụ phù hợp
  +-- RedBox: Worker thực thi tác vụ Android
  |
  v
INFRASTRUCTURE PLANE
  +-- OpenCode
  +-- LiteLLM / FreeLLMAPI
  +-- Model / Provider Registry
  +-- Transport / Storage / Logs
```

Đây là kiến trúc logic. Không bắt buộc mỗi khối phải chạy thành một service riêng. Giai đoạn đầu ưu tiên ít tiến trình nhất có thể.

## 4. Các thành phần chính

### 4.1. Owner — Chủ sở hữu hệ thống

Owner là cấp thẩm quyền cao nhất.

Có quyền:
- Định nghĩa chính sách toàn hệ thống.
- Cấp và thu hồi ủy quyền.
- Duyệt các thao tác yêu cầu quyền đặc biệt.
- Thay đổi giới hạn bảo mật và chi phí.
- Cho phép triển khai lên thiết bị hoặc môi trường thật.
- Dừng toàn hệ thống khi cần thiết.

Owner không cần tham gia điều phối từng công việc thông thường.

### 4.2. CAI Planner — Bộ lập kế hoạch

Planner chịu trách nhiệm:

- Đọc yêu cầu và mã nguồn.
- Nghiên cứu công nghệ và giải pháp.
- Đánh giá kiến trúc hiện tại.
- Phát hiện thiếu sót, lỗi và nợ kỹ thuật.
- Chia dự án thành Work Package.
- Xác định phụ thuộc, độ ưu tiên và tiêu chí nghiệm thu.
- Cập nhật Master WBS và backlog hiện hữu.

Planner phải tiếp tục tìm công việc hữu ích khi backlog không còn task READY, thay vì kết luận dự án đã hoàn thành.

### 4.3. CAI Coordinator — Bộ điều phối

Coordinator là thành phần quyết định công việc được giao cho ai.

Nhiệm vụ:

- Đọc Task Ledger hiện hành.
- Xác định task đủ điều kiện.
- Đánh giá tài nguyên và năng lực Worker.
- Cấp grant và dispatch.
- Quản lý lease, fencing và heartbeat.
- Theo dõi execution.
- Thu nhận report.
- Kiểm tra kết quả và reconciliation.
- Quyết định task tiếp theo.

**Quy định quan trọng:** MacBox Coordinator là thành phần có thẩm quyền ghi Task Ledger chính thức. Không tạo một Coordinator thứ hai để cạnh tranh quyền điều phối.

### 4.4. Worker — Bộ thực thi

Worker nhận công việc từ Coordinator, thực hiện trong phạm vi grant được cấp và gửi kết quả trở lại.

Worker phải có khả năng:

1. Tự kết nối Coordinator.
2. Tự khám phá công việc được phép nhận.
3. Kiểm tra tài nguyên và model.
4. Yêu cầu claim.
5. Chỉ thực thi sau khi được cấp grant hợp lệ.
6. Báo cáo tiến độ.
7. Gửi kết quả và evidence.
8. Tiếp tục tìm task tiếp theo khi đủ điều kiện.
9. Chuyển sang trạng thái idle an toàn khi không có việc.

Worker không có quyền tự cấp grant, tự thay đổi Task Ledger hoặc tự nâng quyền.

## 5. Quy hoạch thiết bị

### 5.1. MacBox — Trung tâm điều hành

- Chạy CAI Control Plane.
- Chạy Coordinator chính.
- Lập kế hoạch và phân phối task.
- Thực hiện coding, build và xử lý tác vụ nặng.
- Quản lý Task Ledger và project evidence.
- Theo dõi TVBox và RedBox.

### 5.2. TVBox — Worker độc lập

- Nhận task từ MacBox.
- Thực thi các tác vụ phù hợp tài nguyên.
- Kiểm tra và xác minh môi trường TVBox.
- Chủ động pull task tiếp theo.
- Báo cáo kết quả và phục hồi kết nối.

### 5.3. RedBox — Worker thiết bị Android

- Thực hiện tác vụ Android.
- Kiểm tra ADB và kết nối thiết bị.
- Thực hiện các tác vụ được giao phù hợp.
- Gửi evidence về MacBox.
- Tự phục hồi kết nối trong phạm vi cho phép.

### 5.4. Quy tắc phân phối tài nguyên

| Thiết bị | Giới hạn |
|---|---|
| MacBox | Tối đa 4 Agent đồng thời theo cấu hình hiện biết, điều chỉnh theo tài nguyên |
| TVBox | Tối đa 1 heavy task tại một thời điểm |
| RedBox | Giới hạn theo tài nguyên và khả năng thực tế của thiết bị |

Các ngưỡng TVBox đã được quy định trong worklist:

- MemAvailable dưới 300 MB: không dispatch heavy task.
- Dưới 200 MB: dừng dispatch mới.
- Dưới 120 MB: ưu tiên bảo vệ hệ thống.

Không được tuyên bố một task chạy trên Worker nếu thực tế task đó được thực hiện tại MacBox.

## 6. Cơ chế tự động hóa cốt lõi

Đây là phần quan trọng nhất của toàn dự án.

### 6.1. Autonomous Development Loop

```text
Discover
   |
   v
Research
   |
   v
Plan
   |
   v
Select
   |
   v
Authorize
   |
   v
Execute
   |
   v
Verify
   |
   v
Reconcile
   |
   v
Continue
   |
   +------> quay lại Discover
```

Ý nghĩa từng bước:

1. **Discover:** Đọc trạng thái dự án, backlog, code, test và evidence.
2. **Research:** Tự nghiên cứu, phân tích vấn đề và tìm giải pháp.
3. **Plan:** Chia việc, xác định phụ thuộc, ưu tiên và tiêu chí nghiệm thu.
4. **Select:** Chọn task đủ điều kiện, model phù hợp và Worker phù hợp.
5. **Authorize:** Kiểm tra quyền, grant, resource và giới hạn thực thi.
6. **Execute:** Coding, sửa lỗi, build và thực hiện tác vụ.
7. **Verify:** Chạy test, review, kiểm tra kết quả và evidence.
8. **Reconcile:** Coordinator đối chiếu report, cập nhật trạng thái chính thức.
9. **Continue:** Tìm task tiếp theo và tiếp tục vòng lặp.

Kết thúc mỗi vòng:
- Có task hợp lệ: tiếp tục.
- Không có task: nghiên cứu gap, bổ sung backlog hoặc idle an toàn.
- Có blocker: ghi rõ nguyên nhân và tiếp tục công việc độc lập.

### 6.2. Không phụ thuộc vào việc Owner giao từng task

CAI phải tự thực hiện:

- Đọc backlog.
- Phát hiện task mới.
- Tự chia nhỏ task lớn.
- Tự chọn task có ưu tiên cao nhất.
- Tự theo dõi tiến độ.
- Tự chuyển task sang review.
- Tự tìm việc tiếp theo.

Owner chỉ cần giao mục tiêu cấp cao hoặc thay đổi chính sách.

### 6.3. Tự nghiên cứu và tự tối ưu

CAI được phép nghiên cứu:

- Công nghệ mới.
- Model và provider mới.
- Phương pháp coding.
- Tối ưu hiệu suất.
- Giảm tiêu thụ tài nguyên.
- Giảm độ phức tạp kiến trúc.
- Cải thiện kiểm thử và bảo mật.

Phải phân biệt giữa nghiên cứu, đề xuất và triển khai. Việc nghiên cứu không đồng nghĩa với quyền tự thay đổi hệ thống thật.

### 6.4. Tiếp tục hoạt động sau mỗi phiên

Hệ thống phải lưu checkpoint bền vững, bao gồm:

- Task đang xử lý.
- Execution ID và ownership.
- Lease và fencing generation.
- Kết quả gần nhất.
- Evidence.
- Trạng thái Worker.
- Lần thực thi tiếp theo.

Automation định kỳ phải đọc lại checkpoint và tiếp tục công việc, không lặp lại báo cáo cũ.

Không được tuyên bố có Agent chạy liên tục nền nếu runtime thực tế chỉ hỗ trợ các lần kích hoạt định kỳ.

## 7. Task Management và nguồn chân lý

CAI sử dụng hệ thống quản lý công việc hiện có.

**Không xây dựng thêm Task Board, Task Ledger hoặc Scheduler cạnh tranh.**

| Thành phần | Vai trò |
|---|---|
| Master WBS | Kế hoạch tổng thể |
| Completion Worklist | Danh sách công việc cần hoàn thành |
| Task Board | Giao tiếp và phân phối công việc |
| Task Ledger | Trạng thái máy chính thức |
| Execution Evidence | Bằng chứng thực thi |
| Checkpoint | Tiếp tục sau gián đoạn |
| Audit Log | Lịch sử hoạt động và quyền hạn |

Quyền ghi trạng thái Task Ledger thuộc MacBox Coordinator theo cơ chế hiện hành.

### 7.1. Vòng đời task

```text
DISCOVERED
    |
    v
READY
    |
    v
CLAIM_REQUESTED
    |
    v
GRANTED
    |
    v
RUNNING
    |
    v
REPORTING
    |
    v
REVIEWING
    |
    v
DONE_VERIFIED
```

Các trạng thái phụ:

- BLOCKED
- REJECTED
- FAILED
- RETRY_WAIT
- RECOVERING
- UNKNOWN

Không được chuyển thẳng từ RUNNING sang DONE_VERIFIED chỉ vì process kết thúc.

### 7.2. Bảo vệ ownership

Bắt buộc kiểm tra:

- Task ID.
- Worker ID.
- Execution ID.
- Lease.
- Fencing generation.
- Grant scope.
- Heartbeat.
- Report identity.

Nếu không xác định được process cũ còn chạy hay không, giữ UNKNOWN và không cấp lại task.

## 8. Quyền hạn và cơ chế ủy quyền

Đây là nền tảng bảo mật của CAI.

### 8.1. Thứ bậc quyền hạn

| Cấp | Chủ thể | Phạm vi |
|---|---|---|
| P0 | Owner | Quyền quản trị tối cao |
| P1 | MacBox Coordinator | Điều phối và cấp quyền thực thi trong phạm vi được ủy quyền |
| P2 | Agent/Worker | Thực thi task theo grant |
| P3 | Tool/Executor | Thực hiện hành động cụ thể theo policy |

### 8.2. Nguyên tắc ủy quyền

Owner có thể ủy quyền cho MacBox thực hiện các công việc điều hành và cấp authorization cho TVBox, RedBox trong phạm vi được xác định.

Quyền này không đồng nghĩa với quyền vô hạn.

Mỗi authorization cần có:

- Chủ thể cấp quyền.
- Chủ thể nhận quyền.
- Thiết bị hoặc môi trường đích.
- Task được phép thực hiện.
- Hành động được phép.
- Thời hạn.
- Điều kiện dừng.
- Bằng chứng cần thu thập.

Quyền được ủy quyền không thể tự mở rộng vượt phạm vi ban đầu.

### 8.3. Các vùng thực thi

| Vùng | Quy định |
|---|---|
| L0 | Read-only |
| L1 | Workspace-safe |
| L2 | Thay đổi code và chạy test trong phạm vi cho phép |
| L3 | Thao tác cần duyệt theo từng hành động |
| L4 | Thao tác hệ thống đặc quyền, phải có authorization rõ ràng |

Mặc định triển khai theo L0–L2. L3–L4 không được tự động mở rộng.

### 8.4. Kill Switch

Hệ thống cần có khả năng:

- Ngừng nhận task mới.
- Dừng dispatch.
- Thu hồi grant còn hiệu lực.
- Ngắt kết nối execution được kiểm soát.
- Giữ nguyên evidence và audit.
- Chuyển task chưa xác định được trạng thái sang UNKNOWN.

Không sử dụng force-kill để tạo bằng chứng hoàn thành giả.

## 9. Model và Provider Management

CAI sử dụng cloud inference, không đặt mục tiêu chạy LLM local trên cấu hình phần cứng hiện tại.

### 9.1. Kiến trúc

```text
CAI Agent
    |
LiteLLM / FreeLLMAPI
    |
Model & Provider Registry
    |
Authorized Cloud Providers
```

### 9.2. Nguyên tắc

1. Chỉ sử dụng model/provider đã được xác minh và cho phép.
2. Tự chọn model theo loại công việc.
3. Phân biệt model coding, planning, review và research.
4. Theo dõi quota và giới hạn sử dụng.
5. Không chuyển sang provider trả phí khi hết quota.
6. Không tự nạp tiền hoặc nâng cấp gói.
7. Không xoay vòng tài khoản để né quota.
8. Model không phù hợp phải từ chối task hoặc chuyển phương án hợp lệ.
9. Không để Agent truy cập trực tiếp provider credential.

Mục tiêu chi phí: **0 chi phí phát sinh ngoài những gì Owner chủ động cho phép.**

## 10. Bảo mật và tính toàn vẹn

Các cơ chế bắt buộc:

- Tách biệt môi trường thực thi.
- Không để Agent tự đọc secrets.
- Kiểm soát dữ liệu đầu vào và đầu ra.
- Xác thực message.
- Chống replay.
- Kiểm tra chữ ký hoặc MAC theo protocol hiện hành.
- Lease và fencing.
- Audit log.
- Kiểm tra process tree.
- Kiểm tra artifact checksum.
- Resource limits.
- Recovery có kiểm chứng.

Không tạo transport hoặc protocol song song để né các hợp đồng R72/R76/R77 hiện hữu.

Các thành phần protected, canonical ledger và lịch sử R64–R70 phải được giữ nguyên theo các giới hạn hiện hành.

## 11. Cấu trúc phần mềm mục tiêu

Ưu tiên duy trì cấu trúc repository và module hiện có. Cấu trúc logic mong muốn:

```text
CAI/
├── control-plane/
│   ├── planner/
│   ├── coordinator/
│   ├── scheduler/
│   └── recovery/
│
├── execution/
│   ├── agent/
│   ├── worker/
│   └── executor/
│
├── project-control/
│   ├── master-wbs/
│   ├── task-board/
│   ├── task-ledger/
│   └── checkpoints/
│
├── security/
│   ├── authorization/
│   ├── approval/
│   ├── policy/
│   └── audit/
│
├── model-management/
│   ├── registry/
│   ├── routing/
│   └── quota/
│
├── transport/
│   ├── protocol/
│   ├── authentication/
│   └── recovery/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── security/
│   └── fault-injection/
│
└── docs/
    ├── architecture/
    ├── runbooks/
    └── reports/
```

Đây là cấu trúc module tham chiếu, không phải yêu cầu tạo mới toàn bộ thư mục. Phải tái sử dụng module hiện có nếu đã đáp ứng chức năng.

## 12. Các tiêu chí nghiệm thu toàn hệ thống

| ID | Tiêu chí | Điều kiện đạt |
|---|---|---|
| AC01 | Tự đọc dự án | Phát hiện và hiểu công việc cần làm |
| AC02 | Tự nghiên cứu | Có phân tích và bằng chứng |
| AC03 | Tự lập kế hoạch | Tạo được backlog có phụ thuộc |
| AC04 | Tự điều phối | Giao task đúng Worker |
| AC05 | Tự thực thi | Coding và chạy test được |
| AC06 | Tự kiểm tra | Không tự công nhận kết quả |
| AC07 | Tự tiếp tục | Hoàn thành task và nhận task tiếp theo |
| AC08 | Tự phục hồi | Khôi phục an toàn sau restart |
| AC09 | Bảo vệ quyền | Không vượt authorization |
| AC10 | Bảo vệ dữ liệu | Không lộ secrets |
| AC11 | Bảo vệ chi phí | Không phát sinh chi phí ngoài quyền |
| AC12 | Tính toàn vẹn | Không sai lệch Task Ledger |
| AC13 | Worker autonomy | Worker pull task theo quyền Coordinator |
| AC14 | Khả năng mở rộng | Thêm Worker không tạo Coordinator mới |

Chỉ đánh dấu PASS_VERIFIED khi có evidence phù hợp với phiên bản code và môi trường đã kiểm thử.

## 13. Lộ trình triển khai chính thức

Thứ tự triển khai theo nguyên tắc: **hoàn thành hệ thống cơ bản chạy được, sau đó mới mở rộng.**

### M0 — Nền tảng hiện hữu

- Kiểm kê repository và cấu trúc dự án.
- Xác định Coordinator, Worker, Task Board, Ledger.
- Bảo vệ trạng thái và thành phần quan trọng.
- Thiết lập nguyên tắc quyền hạn.

### M0.5 — Hoàn thiện tự động hóa (ưu tiên số 1)

- Hoàn thiện autonomous planning.
- Tự nghiên cứu và phát hiện công việc.
- Tự tạo và cập nhật backlog.
- Tự chọn task và điều phối.
- Tự thực thi, kiểm thử và review.
- Tự tiếp tục sau mỗi task.
- Tự checkpoint và phục hồi.
- Không cần Owner giao từng task nhỏ.

### M1 — Hoàn thiện Worker Network

- Hoàn thiện MacBox Coordinator.
- Hoàn thiện TVBox autonomous pull.
- Hoàn thiện RedBox Worker.
- Kiểm tra reconnect và resource management.
- Kiểm thử phân phối nhiều thiết bị.

### M2 — Bảo mật và độ tin cậy

- Hoàn thiện approval và authorization.
- Kiểm thử lease, fencing, heartbeat.
- Xử lý orphan process.
- Kiểm thử fault injection.
- Kiểm tra protocol R72/R76/R77.

### M3 — Tối ưu hệ thống

- Tối ưu model routing.
- Tối ưu quota và tài nguyên.
- Tự đánh giá chất lượng Agent.
- Tự đề xuất cải tiến kiến trúc.
- Tối ưu tốc độ và chi phí.

### M4 — Vận hành hoàn chỉnh

- Kiểm thử toàn hệ thống.
- Hoàn thiện dashboard và báo cáo.
- Hoàn thiện recovery và runbook.
- Nghiệm thu production readiness.
- Mở rộng Worker khi thực sự cần thiết.

### 13.1. Điều kiện hoàn thành M0.5

M0.5 chỉ được coi là hoàn thành khi chứng minh được chu trình:

```text
Tự phát hiện công việc
        |
        v
Tự nghiên cứu
        |
        v
Tự lập kế hoạch
        |
        v
Tự tạo backlog
        |
        v
Tự chọn task
        |
        v
Tự điều phối
        |
        v
Tự coding
        |
        v
Tự kiểm thử
        |
        v
Tự xác minh
        |
        v
Tự cập nhật trạng thái
        |
        v
Tự tiếp tục task tiếp theo
```

Không cần Owner can thiệp giữa từng task thông thường.

Đây là cột mốc quan trọng nhất trước khi mở rộng hệ thống.

## 14. Tình trạng dự án tại thời điểm thiết kế

Dựa trên các báo cáo và thông tin dự án đã có trong ngữ cảnh:

| Thành phần | Tình trạng ghi nhận |
|---|---|
| CAI Project Control | Đã có nền tảng |
| Bounded autonomous runner | Đã có triển khai |
| Workspace-safe backlog execution | Đã có bằng chứng thực hiện |
| Approval UI PoC | Đã có |
| Isolated profile template | Đã có |
| MacBox Coordinator | Đã tồn tại |
| TVBox Worker | Đã tồn tại |
| RedBox ADB pairing | Đã ghép nối thành công |
| Autonomous pull liên tục | Cần nghiệm thu đầy đủ |
| Orphan recovery | Còn hạng mục cần xác minh |
| TD-09/TD-16 live injection | Còn hạng mục cần nghiệm thu |
| TD-17/TD-18 | Còn điều tra và kiểm thử |
| R72/R76/R77 compatibility | Còn blocker đã ghi nhận |
| Production readiness | Chưa được xác nhận |

**Lưu ý:** Đây là trạng thái tổng hợp từ evidence và báo cáo đã xuất hiện, không phải kết quả kiểm tra trực tiếp repository tại thời điểm lập tài liệu. Cần xác minh lại trước khi dùng làm báo cáo nghiệm thu.

## 15. Quy tắc điều hành chính thức

CAI phải tuân thủ các quy tắc sau:

1. Ưu tiên hoàn thành M0.5 trước khi mở rộng M1–M4.
2. Luôn kiểm tra trạng thái hiện tại trước khi thực thi.
3. Không làm lại công việc đã có evidence hợp lệ.
4. Không tạo hệ thống quản lý task cạnh tranh.
5. Không bỏ qua blocker chỉ để đạt tiến độ.
6. Không đánh dấu hoàn thành nếu chưa kiểm thử.
7. Không để một task bị chặn làm dừng toàn dự án.
8. Luôn tìm công việc độc lập có thể tiếp tục.
9. Không tự cấp quyền hoặc vượt phạm vi authorization.
10. Mọi thay đổi quan trọng phải có audit và khả năng phục hồi.
11. Ưu tiên sửa đổi nhỏ, có thể kiểm chứng và dễ bảo trì.
12. Không mở rộng kiến trúc nếu chưa chứng minh được nhu cầu.

## 16. Quyết định kiến trúc cuối cùng

Các quyết định được cố định:

- Một CAI Control Plane.
- Một MacBox Coordinator có thẩm quyền điều phối chính.
- Một Task Ledger chính thức.
- Nhiều Worker độc lập.
- Một vòng lặp autonomous development.
- Một hệ thống authorization thống nhất.
- Một hệ thống evidence và recovery thống nhất.
- Không tạo thêm thành phần trùng chức năng.

### Ưu tiên triển khai hiện tại

Hoàn thiện khả năng:

**Tự nghiên cứu → Tự lập kế hoạch → Tự điều phối → Tự thực thi → Tự kiểm tra → Tự tiếp tục.**

Sau khi chu trình này chạy ổn định mới tiếp tục hoàn thiện Worker Network, bảo mật nâng cao và tối ưu toàn hệ thống.

---

## Kết luận

CAI phải trở thành một hệ thống có khả năng tự quản lý tiến trình phát triển phần mềm, không phải một tập hợp AI Agent chờ người dùng giao việc.

Bản thiết kế này là chuẩn kiến trúc mục tiêu và định hướng triển khai; không được hiểu là tất cả thành phần đã hoàn thành hoặc đã được cấp quyền triển khai production.
