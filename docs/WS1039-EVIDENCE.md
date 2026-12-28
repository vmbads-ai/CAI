# WS1039 Micro/rảnh tay: nghiên cứu + sửa lõi giọng nói (2026-12-28)

Ethan: chức năng nói micro/rảnh tay còn kém, tìm hiểu cơ chế trên mạng.
Nghiên cứu 3 hướng độc lập + phản biện, nguồn chính thức; sửa phần chứng
minh tốt hơn ở lõi phía máy, không đụng file giao diện gói WS1038.

## Baseline đo từ mã (master 7cf9d033f)
- Giao diện: ScriptProcessor khung 256ms, RMS cố định >0,02 là tiếng
  nói, im 768ms chốt câu, chép cả câu sau khi im, không chữ trực tiếp
  (SpeechRecognition khai báo nhưng không dùng), hàng đợi tuần tự gồm
  cả TTS, ngắt lời RMS>0,07 x2 khung = 512ms và vứt âm thanh lúc chờ
  nên mất đầu câu, getUserMedia thiếu autoGainControl, lỗi quyền
  micro chung chung.
- Câu gọi: giao diện gửi cửa sổ cố định 2,5s nhưng máy chỉ mở khi cả
  đoạn ≤1,45s → câu gọi không bao giờ mở được; khớp mẫu chỉ quét lệch
  tối đa 300ms.
- Chép lời: whisper.cpp ggml-base, prompt lệnh áp cả câu dài, chưa
  suppress non-speech tokens.

## Ba hướng + phản biện
1. Trình duyệt: SpeechRecognition interim/continuous/lang vi-VN;
   processLocally mới bảo đảm trên máy (Chrome có gói vi-VN theo
   explainer, Chromium/Tauri/Firefox phải kiểm available() lúc chạy);
   mặc định có thể gửi audio lên máy chủ nên không làm nền. AEC
   echoCancellation "all" (Chrome 141) cho TTS qua loa, dự phòng true;
   AudioWorklet thay ScriptProcessor deprecated; micro chỉ trong
   secure context (localhost được, LAN HTTP không).
   Nguồn: MDN SpeechRecognition, Web Speech explainer on-device,
   W3C Media Capture, Chrome 141 release notes, MDN Secure Contexts.
2. Offline: Silero VAD (~2MB, MIT, khung 32ms) thay RMS; sherpa-onnx
   Zipformer-vi int8 ~32MB giải mã đoạn nhanh nhưng không streaming
   thật và license model phải kiểm riêng; Vosk vi 32MB streaming +
   partial, WER công bố 15,70 Vivos; openWakeWord/sherpa KWS pretrained
   không có tiếng Việt, model openWakeWord CC BY-NC-SA; PipeWire
   echo-cancel chỉ khi TTS qua đúng sink. whisper-stream cửa sổ trượt
   tốn CPU, không mặc định.
   Nguồn: snakers4/silero-vad, k2-fsa sherpa-onnx docs, alphacephei
   Vosk models, dscripka/openWakeWord, PipeWire echo-cancel docs,
   ggml-org whisper.cpp stream.
3. Hội thoại thời gian thực: LiveKit/Pipecat tách VAD/endpointing/turn
   detection, endpointing 0,5-3,0s (0,3-2,5s khi có turn detector),
   ngắt lời xác nhận ~500ms + ngắt giả nói tiếp sau ~2s, partial để
   chuẩn bị không chốt vội, tín hiệu ngắt ưu tiên vượt hàng đợi, đệm
   TTS ≤200ms, mục tiêu ngừng nói→tiếng đầu 500-800ms. STT online miễn
   phí đều là credit một lần (Deepgram 200 USD phải mip_opt_out=true
   mọi request; Gladia 50€ tắt training trước; AssemblyAI free không
   opt-out) → chỉ opt-in key của người dùng, không nền zero-payment.
   Nguồn: docs.livekit.io turns/tuning, docs.pipecat.ai smart-turn +
   speech-to-text, deepgram/gladia/assemblyai pricing + data docs.
Phản biện chung: không bê nguyên LiveKit/Pipecat/Web Speech; turn
detector tiếng Anh chưa chắc hợp tiếng Việt; giảm riêng 768ms không
sửa mất đầu câu/hàng đợi/echo.

## Đã sửa WS1039
- createAdaptiveVad (product-voice-native.mjs): khung 32ms, 320ms đầu
  đo nền ồn, ngưỡng theo nền hai mức, tiếng <128ms không mở lượt, im
  512ms chốt câu, đệm trước 608ms, ngắt lời duck 160ms/xác nhận
  416ms/ngắt giả nói tiếp sau 800ms, nền vọng loa đo lại khi CAI nói.
- endpointDelayForPartial: từ nối/số cuối câu chờ 900ms, câu hỏi
  400ms, thường 512ms.
- Câu gọi xét độ dài tiếng nói thật: cửa sổ 2,5s mở được; kèm lệnh
  dài qua xác nhận ASR; quét khớp mọi vị trí.
- Prompt lệnh chỉ đoạn ≤4s; thêm -sns.
- Kiểm: ws1039 8/8; liên quan giọng nói 45 đạt/1 bỏ qua/0 lỗi. Đo
  thật giọng tổng hợp trên máy: câu gọi trong cửa sổ 2,5s mở, điểm
  0,115, 98ms. Chép câu 6,6s whisper trực tiếp 4-10s khi máy tải
  15-18 (một lượt 46-57s lúc tải đỉnh, đo lại 10,3s; chưa kết luận
  lỗi mã). Chưa kiểm micro/loa thật của Ethan.

## Gói kế (sau WS1038, tránh trùng file giao diện)
Nối VAD thích nghi + AudioWorklet + đệm vòng vào giao diện; tách làn
STT/LLM/TTS, ngắt ưu tiên; chữ trực tiếp qua processLocally vi-VN khi
available hoặc chép đoạn ngắn theo khoảng ngừng; wake cửa sổ trượt
chồng lấp không vứt audio; lỗi quyền micro phân loại + hướng dẫn;
A/B Silero VAD + Zipformer-vi/Vosk partial trên giọng Việt thật
(WER, cắt câu, kích giả/giờ, p50/p95, CPU/RAM) trước khi thay nền.
