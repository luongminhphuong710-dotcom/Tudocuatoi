# Tủ đồ của tôi

Tủ đồ online: chụp đồ, tự tách nền ngay trên máy, Claude phân loại và gợi ý phối, phòng thử đồ kiểu búp bê, nhật ký OOTD, cộng đồng pass đồ có duyệt bài.

- `src/index.html` – trang người dùng (cũng chạy được trong Claude artifact)
- `src/admin.html` – trang quản trị (/admin): duyệt tài khoản, mở cộng đồng, duyệt bài đăng
- `api/` – Vercel Functions: đăng nhập, lưu trữ (Vercel Blob riêng tư), ảnh, AI (Vercel AI Gateway), cộng đồng, quản trị
- `build.mjs` – đóng gói bộ tách nền và copy mô hình vào `public/`

Biến môi trường: `AUTH_SECRET`, `ADMIN_SETUP_CODE`, `BLOB_READ_WRITE_TOKEN` (tự có khi nối Blob store).
