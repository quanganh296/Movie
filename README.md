# CineFlow — Ứng Dụng Xem Phim Web & Dịch Lời Thoại Chuẩn Nhất (PC & Mobile)

Ứng dụng đa nền tảng chạy trên **Máy tính Windows (`.exe`)** và **Điện thoại Android (`.apk` / PWA)** — hoạt động **100% miễn phí không cần API Key**.

## Tải về bản cài đặt (.exe & .apk)

> Vào trang **[GitHub Releases](https://github.com/quanganh296/Movie/releases/latest)** để tải bản mới nhất, hoặc bấm trực tiếp liên kết bên dưới:

| Nền tảng | Tệp tải về | Ghi chú |
| :--- | :--- | :--- |
| **PC Windows (Bộ cài `.exe`)** | **[CineFlow-Setup-1.0.8.exe](https://github.com/quanganh296/Movie/releases/latest/download/CineFlow-Setup-1.0.8.exe)** | Cài vào thư mục bạn chọn (VD: ổ D), dữ liệu lưu ngay cạnh app |
| **PC Windows (Portable `.zip`)** | **[CineFlow-Portable-Win64-1.0.8.zip](https://github.com/quanganh296/Movie/releases/latest/download/CineFlow-Portable-Win64-1.0.8.zip)** | Giải nén ở ổ D rồi mở `CineFlow.exe` trực tiếp, không giải nén ra ổ C |
| **Điện thoại Android (`.apk`)** | **[CineFlow-Mobile-1.0.8.apk](https://github.com/quanganh296/Movie/releases/latest/download/CineFlow-Mobile-1.0.8.apk)** | Trình duyệt WebView gốc + Quét chữ màn hình giữ nguyên dấu (Google ML Kit Nhật/Trung/Hàn/Anh/Việt) + Thu âm không dừng phim |

> **Lưu ý về Windows SmartScreen**: Do bản phát hành mã nguồn mở chưa gắn chứng chỉ ký số thương mại (Code Signing Certificate), Windows có thể hiện cảnh báo *Unknown publisher* khi mở file tải từ Internet — hãy chọn **More info → Run anyway** (hoặc gắn chứng chỉ ký số vào GitHub Secrets `WIN_CSC_LINK` và `WIN_CSC_KEY_PASSWORD` để workflow tự động ký số bản phát hành Windows).

---

## Tính năng nổi bật

1. **PC — Danh sách đường dẫn trang chiếu phim & Bố cục Trên Chiếu Phim / Dưới Dịch Thoại**:
   - Quản lý **danh sách link trang web chiếu phim** ngay bên trái (thêm nhanh 1 bước bằng URL, ghim, sửa, tìm kiếm, lưu phiên đăng nhập cookie).
   - Bấm vào link nào sẽ mở trực tiếp trang web đó ngay trong app (PC Desktop dùng `<webview>` nhúng mọi trang phim + tích hợp **chặn popup quảng cáo**).
   - Khi bấm xem phim:
     - **Khung trên**: Hiện màn hình chiếu phim — hỗ trợ chế độ **Chỉ chiếu phim (Cinema Focus)** tự phóng to khung video full khung trên (ẩn thanh menu/quảng cáo web, giữ nguyên nút điều khiển của trình phát).
     - **Thanh kéo chia tỉ lệ**: Kéo thả mượt mà giữa khung chiếu phim ở trên và khung dịch thoại ở dưới (`70/30`, `58/42`, `45/55`).
     - **Khung dưới — Khung Lời Thoại & Dịch Chuẩn**:
       - **Tự động bắt phụ đề từ trang web**: Bắt trực tiếp phụ đề YouTube CC, HTML5 `<track>`, phụ đề DOM trên player web và tự bắt luồng phụ đề mạng (`.vtt`, `.srt`, `.ass`, `timedtext`) để đồng bộ theo giây phim đang chạy.
       - **Nghe trực tiếp âm thanh phim 100% miễn phí không cần API**: Bắt thẳng âm thanh phim trên Windows (Loopback Audio) → nhận diện giọng nói cục bộ bằng **Local Whisper AI** ngay trên máy → tự dịch song ngữ tức thì.
       - **Hỗ trợ dịch AI nâng cao (tùy chọn)**: Có thể gắn thêm Gemini AI / OpenAI / Groq / DeepSeek trong Cài đặt để dịch theo ngữ cảnh 6 câu trước đó, 5 phong cách dịch (*Điện ảnh chuẩn*, *Anime*, *Cổ trang*, *Đời thường*, *Học ngoại ngữ*) và giải thích thành ngữ/từ lóng.
       - **Nạp file `.SRT / .VTT / .ASS`** đồng bộ với video đang chiếu (`±0.5s`) và xuất lại phụ đề song ngữ `.SRT`.

2. **Mobile — Xem & Dịch trên Điện Thoại + Đồng Bộ PC → Mobile qua Wi-Fi**:
   - Giao diện màn hình dọc **Trên chiếu phim — Dưới khung lời thoại & dịch** gọn gàng cho điện thoại.
   - Thu âm thanh phim nội bộ Android 10–15 (`AudioPlaybackCapture` + dự phòng Micro `AudioRecord`) **tuyệt đối không chiếm AudioFocus nên không bao giờ làm dừng phim**, kết hợp **Whisper AI đa ngôn ngữ chạy nền riêng** + bộ dịch HTTP gốc Android không lỗi CORS (100% miễn phí không cần API Key).
   - **PC → Mobile Live Sync**: Khi mở app PC, tự mở máy chủ nội bộ cổng `17890` (`http://<IP-PC>:17890`) giúp điện thoại cùng Wi-Fi hiển thị song ngữ lời thoại trực tiếp từ phim đang chiếu trên PC.

---

## Tự build từ mã nguồn

```bash
# Cài đặt thư viện
npm install

# Chạy bản PC Desktop (dev)
npm run desktop:dev

# Đóng gói bản PC Windows (.exe)
npm run desktop:build

# Đóng gói bản Mobile Android (.apk)
npm run mobile:apk
```
