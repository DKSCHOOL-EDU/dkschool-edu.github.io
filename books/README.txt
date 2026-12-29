THƯ MỤC TỦ SÁCH SỐ TỰ ĐỘNG — DKSCHOOL (v91)
============================================
Thư mục này chứa tệp sách PDF, ảnh bìa WebP và danh mục trung tâm `catalog.json`.

CÁCH XUẤT BẢN SÁCH MỚI SIÊU NHANH (TỰ ĐỘNG 100%):
1. Chép file sách `.pdf` (đặt tên không dấu, VD: `Giao_Trinh_Python_DKSCHOOL.pdf`) vào thư mục `books/` rồi push lên GitHub.
2. Workflow `.github/workflows/sync-books.yml` sẽ tự động chạy `scripts/sync_books_catalog.py`:
   - Dựng ảnh bìa trang 1 sắc nét tỉ lệ A4 (`.webp`, rộng 540px).
   - Tự đếm số trang, tính dung lượng MB và trích xuất toàn bộ cây Mục lục (Bookmarks) của PDF.
   - Tự cập nhật `books/catalog.json` để mọi thiết bị đều thấy, đọc trực tiếp (Cuộn dọc / Theo trang, bôi đen copy chữ), lưu Offline và tải PDF về máy!

LƯU Ý KHI KHO SÁCH VƯỢT 10 CUỐN NẶNG:
- Bạn có thể tải tệp `.pdf` lên Cloudflare R2 / Backblaze B2 (hỗ trợ CORS + HTTP Range) rồi điền URL `https://...` trực tiếp vào `pdfUrl` trong `books/catalog.json`.
