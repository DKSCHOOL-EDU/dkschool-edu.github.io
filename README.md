# DKSCHOOL v5.0 — Phòng thi trực tuyến THPT (Bản GitHub Pages + PWA)

> **Học Vững Kiến Thức - Chinh Phục Mọi Kì Thi** — Trường THCS và THPT Đại An

## Cấu trúc gói triển khai (47 tệp)
- `index.html` (70,6 KB) & `404.html` — Trang khung siêu nhẹ, hỗ trợ định tuyến SPA
- `app.js` & `offline-fallback.css` — Mã ứng dụng tách riêng và CSS dự phòng offline
- `exams/` (30 tệp `.json`) — 30 đề thi / 871 câu hỏi (đủ 14 Sở GD&ĐT, mã hóa đáp án `_vault`) tải theo nhu cầu
- `icons/` (6 tệp icon logo lục giác chuẩn RGB Android/iOS), `manifest.webmanifest`, `sw.js` (v6) — Cấu hình cài app PWA
- `.nojekyll`, `robots.txt`, `sitemap.xml`, `firestore.rules` — Cấu hình GitHub Pages, SEO & Firebase tùy chọn

## Cách đưa lên GitHub Pages trong 3 bước (miễn phí, chạy ngay)
1. Tạo một repository **Public** mới trên GitHub (ví dụ `dkschool`), hoặc mở repo cũ của bạn.
2. Giải nén **`DKSCHOOL-GitHub-Pages.zip`** và tải **toàn bộ các tệp cùng 2 thư mục `exams/` và `icons/`** lên thư mục gốc của repository (**Add file → Upload files → Commit changes**).
   - *Lưu ý*: Không bỏ sót thư mục `exams/` (để mở được 30 đề thi) và thư mục `icons/` (để hiển thị đúng logo khi cài app trên điện thoại).
3. Vào **Settings → Pages → Build and deployment**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)` → nhấn **Save**.
4. Đợi khoảng 1–2 phút, truy cập link `https://<ten-github-cua-ban>.github.io/<ten-repo>/`.

## Tính năng nổi bật trên bản GitHub Pages
- **Siêu nhẹ & 0 lỗi 404**: `index.html` chỉ 70,6 KB, tự bỏ qua gọi `/api/health` trên `*.github.io`.
- **1 đường dẫn phòng họp thông minh**: Dán link Google Meet, Zoom, Discord hoặc MS Teams — tự nhận diện và vào ngay.
- **In đề & Phiếu kết quả A4 mượt trên điện thoại**: Không bị chặn pop-up trên iOS Safari, Android Chrome hay PWA; bảng đáp án ma trận chuẩn Bộ GD&ĐT; đoạn mã lập trình thụt lề chuẩn không vỡ dòng.
- **Chia sẻ link trực tiếp**: Dùng nút **🔗 Link** trên từng đề (`?exam=...`) hoặc link phòng thi (`?room=DA12A1`) để gửi thẳng vào nhóm lớp.
- **Sao lưu & Khôi phục 1 chạm**: Admin có thể xuất toàn bộ dữ liệu ra file `.json` và khôi phục lại bất cứ lúc nào.
