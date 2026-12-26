# HƯỚNG DẪN ĐƯA BOOKNEST LÊN INTERNET (RENDER + TiDB CLOUD)

Mục tiêu: tạo URL HTTPS để giảng viên có thể mở website từ máy khác. Dùng mô hình đã xuất hiện trong tài liệu tham khảo: GitHub lưu mã nguồn, Render chạy Node.js, TiDB Cloud lưu dữ liệu tương thích MySQL.

## 1. Tạo database online

- Tạo TiDB Cloud Serverless cluster.
- Lấy endpoint, port, username, password. Cấu hình MySQL Workbench sử dụng SSL/TLS. Tài liệu TiDB trong báo cáo tham khảo nêu cổng 4000 và bắt buộc TLS.
- Chạy toàn bộ `database/booknest.sql` qua kết nối đó. Database có tên `booknest`.
- Không dùng database chỉ cài trên laptop: hosting không thể truy cập `localhost` trên máy cá nhân.

## 2. Đưa source lên GitHub

- Giải nén ZIP và tạo repository mới.
- Upload các tệp bên trong thư mục `BookNest` lên repository. Nếu `package.json` nằm ở gốc repository thì Root Directory của Render để trống. Nếu nằm trong thư mục con `BookNest`, đặt Root Directory = `BookNest`.
- Không upload `.env` hoặc `node_modules`. `.gitignore` đã loại chúng.

## 3. Deploy trên Render

- New → Web Service → kết nối repository GitHub.
- Runtime: Node. Build Command: `npm install`. Start Command: `npm start`.
- Chọn Web Service, không chọn Static Site vì app cần Node.js API và kết nối DB.
- Thêm Environment Variables:

| Key | Value |
|---|---|
| NODE_ENV | production |
| DB_HOST | endpoint TiDB |
| DB_PORT | 4000 |
| DB_USER | username TiDB |
| DB_PASSWORD | password TiDB |
| DB_DATABASE | booknest |
| DB_POOL_LIMIT | 5 |
| DB_SSL | true |

Render tự cấp `PORT`; không đặt PORT cố định. Giữ mật khẩu trong phần Environment của Render, không đưa vào GitHub hoặc mã nguồn.

## 4. Kiểm tra

- Chờ deploy thành công. Mở URL HTTPS Render cấp.
- Mở `/api/health` ở cùng domain. Chỉ tiếp tục khi kết quả có `ok: true` và `database: connected`.
- Đăng nhập tài khoản demo và thử lưu dữ liệu; tải lại trang để xác nhận dữ liệu được đọc lại từ database online.
- Gửi URL website cho giảng viên. Không gửi mật khẩu dịch vụ hoặc quyền truy cập dashboard.

## 5. Vì sao hiện tại chưa có link?

ZIP là mã nguồn có thể triển khai, không phải website đã được host. Để xuất hiện URL công khai cần người sở hữu đăng nhập GitHub, tạo database TiDB Cloud, kết nối Render và nhập các biến môi trường thật. Các bước này cần tài khoản và thông tin bí mật của chủ dự án. Không gửi mật khẩu database hoặc mã đăng nhập qua chat.

Dịch vụ cloud cần tiếp tục hoạt động thì link mới mở được; nếu xóa hoặc tắt hosting/database, link hoặc dữ liệu có thể không còn truy cập. Chatbot hiện là chatbot theo quy tắc; đơn trực tuyến dùng ZaloPay sandbox khi đã cấu hình khóa; hiện không có khóa sandbox và không thu tiền thật.
