THƯ MỤC TỦ SÁCH SỐ — DKSCHOOL (v85)
====================================
Thư mục này chứa tệp sách PDF, ảnh bìa WebP và danh mục trung tâm `catalog.json`.
Mọi tệp trong thư mục `books/` được GitHub Actions tự động đóng gói lên GitHub Pages.

CÁCH THÊM SÁCH MỚI ĐỂ TẤT CẢ HỌC SINH ĐỀU ĐỌC ĐƯỢC TRÊN MỌI THIẾT BỊ:
1. Chép file sách `.pdf` (khuyên dùng < 25 MB/file để tải nhanh) vào thư mục `books/`,
   đặt tên không dấu gạch nối, ví dụ: `books/python-co-ban-tap-1.pdf`.
2. (Tùy chọn) Chép ảnh bìa `.webp` tỉ lệ A4 (rộng ~540 px) vào `books/`, ví dụ:
   `books/python-co-ban-tap-1-cover.webp`.
3. Đăng nhập tài khoản Admin trên website DKSchool -> mục "Thư viện sách" ->
   bấm "+ Đăng sách mới", điền đầy đủ thông tin và nhập đường dẫn:
      books/python-co-ban-tap-1.pdf
4. Bấm nút "Xuất catalog.json" trên thanh quản trị -> chép đè tệp `catalog.json` vừa tải
   vào thư mục `books/catalog.json` trong repo -> push lên GitHub!
   (Service Worker đã cấu hình Network-First cho `catalog.json` và bỏ qua cache `.pdf`
   để PDF.js stream trang nhanh bằng HTTP Range Request.)

LƯU Ý KHI MỞ RỘNG KHO SÁCH LỚN (> 200 MB):
- GitHub giới hạn mỗi file <= 100 MB và khuyến nghị repo GitHub Pages gọn dưới ~1 GB.
- Khi có nhiều sách nặng, hãy lưu tệp `.pdf` trên Cloudflare R2 / Backblaze B2 (hỗ trợ CORS +
  Range Request) rồi điền URL https://... trực tiếp vào trường `pdfUrl` trong `catalog.json`.
