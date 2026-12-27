// WS823: chi mo trang CAI loopback tren may nguoi dung.
// Khong doc trang/cookie, khong mang ra ngoai, khong luu gi.
const CAI_START_URL = 'http://127.0.0.1:49380/bat-dau';
document.getElementById('open').addEventListener('click', () => {
  chrome.tabs.create({ url: CAI_START_URL });
  window.close();
});
