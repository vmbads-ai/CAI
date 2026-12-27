# WS1004 OCR cho CAI (LiteParse + OCRia-nano-1.5)

Ethan xac nhan 2026-12-27: cai thu LiteParse, lam OCR cho CAI noi chung,
khong chi Doc truyen.

## Xet ma truoc khi dung
- @llamaindex/liteparse 2.26.0, Apache-2.0, khong script cai dat
  (cai bang --ignore-scripts), 1 dependency commander.
- Ma JS: khong URL goi mang, khong doc env, chi fork worker cua chinh no.
  Native .node + libpdfium.so trong goi (~36,7 MB giai nen).
- Model OCRia-nano-1.5 (~55 MB, tong cache ~106 MB gom ONNX Runtime):
  OpenRAIL sua doi, mien phi ca nhan/phi thuong mai; doanh thu hoac von
  >2 trieu USD can giay phep rieng cua LlamaIndex. Hop CAI phi thuong mai.
- Tong tai rieng khoang 175 MB tren dia (69 MB goi + 106 MB model/runtime),
  ban chinh khong nang them.

## Thiet ke
- Module product-ocr.mjs dung chung: ocrStatus/installOcr/ocrFile.
  Goi tuy chon o ~/.local/share/cai/ocr, model ~/.cache/liteparse.
  Chua cai thi bao ro cach cai, khong gia vo; file khong roi may khi doc.
- Doc truyen: them anh PNG/JPG/JPEG/WEBP; PDF scan khong chu tu chuyen OCR.
- Monitor: the Nang cao "Doc chu tu anh/PDF scan (OCR)" + /api/ocr
  GET trang thai, POST install qua cong Dong y (view-only bi chan).
- Gioi han: file <=30 MB, timeout 180s, dong worker sau moi lan doc.

## Bang chung do that
- May Ethan: cai that 32s, ready=true.
- File scan tieng Viet gia (hoa don): PDF 2.053ms, PNG 1.024ms,
  dung het dau: Hoa don dien nuoc / Nguyen Van An / Le Loi, Ha Noi /
  450.000 dong / 15/01/2027.
- Test ws1004 4/4 + ws954 + ws1002 = 13/13.
