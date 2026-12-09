# DZ Tiktok Studio

Phần mềm tải video TikTok trên Windows (**Design by Thắng Đại Đế**), xây dựng bằng **Electron + Node.js**, nhúng sẵn `yt-dlp.exe`, `ffmpeg` và **Fallback API (TikWM)**.

## Tính năng nổi bật
- **Tải Link / Hàng Loạt**: Dán 1 hoặc nhiều link TikTok, nhập từ file `.txt`, tự nhận diện link kênh, phân tích xem trước hoặc tải ngay.
- **Quét Kênh / User**: Nhập `@username` hoặc link kênh để quét danh sách video, lọc từ khóa, chọn chế độ xem **Lưới (`205x270`)** tùy chỉnh `2–6` cột hoặc **Danh sách**.
- **Tải Kênh + ID**: Nhập link kênh + danh sách ID video để quét và tải nhanh đúng các video cần lấy.
- **Chất lượng linh hoạt**: `MP4 Cao nhất`, `MP4 2K / 1440p` (nếu video gốc có), `MP4 1080p`, `MP4 720p`, `Có Watermark`, hoặc tách chỉ âm thanh `MP3`.
- **Tự động xử lý video gắn giỏ hàng**: Tự phát hiện nếu `yt-dlp` thiếu luồng hình và chuyển sang Fallback API để tải đầy đủ cả hình lẫn tiếng.
- **Chọn thư mục lưu linh hoạt**: Hỏi thư mục lưu (mặc định hoặc chọn lại) mỗi khi bấm tải, hỗ trợ chia thư mục con `@username` và tải đa luồng (`1–5`).

## Tải file cài đặt sẵn cho Windows
Tải file `DZ Tiktok Studio Setup 1.0.0.exe` tại mục **Releases** của repository này, chạy cài đặt để tự tạo shortcut ngoài Desktop.

## Chạy từ mã nguồn (Development)
1. Cài dependencies:
   ```cmd
   npm install
   ```
2. Tải `yt-dlp.exe` đặt vào `bin\yt-dlp.exe`:
   ```cmd
   mkdir bin
   curl -L -o bin\yt-dlp.exe https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe
   ```
3. Chạy ứng dụng:
   ```cmd
   npm start
   ```
4. Đóng gói file cài đặt Windows (`dist\`):
   ```cmd
   npm run build:win
   ```

## Liên hệ & Hỗ trợ
- **Zalo:** `0977.159.662`
- **Email:** `Thangnq.dzgroup@gmail.com`
