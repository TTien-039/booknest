# Đưa BookNest lên Internet: GitHub → Render → TiDB Cloud

Cách làm chi tiết nằm ở mục 12 của `README_VI.md`. File này là bản rút gọn để làm theo từng bước.

## 1. Cơ sở dữ liệu TiDB Cloud

1. Tạo cluster TiDB Cloud Serverless, lưu lại endpoint, cổng, username, password.
2. Kết nối bằng MySQL Workbench (cổng `4000`, bật SSL/TLS).
3. Chạy `database/booknest.sql` một lần trên cơ sở dữ liệu trống.

## 2. Mã nguồn trên GitHub

1. Tạo repository rồi tải lên nội dung thư mục có `package.json`.
2. **Không tải lên `.env` và `node_modules`.** Cả hai đã có trong `.gitignore`, nhưng tải bằng trang web GitHub thì phải tự bỏ ra.

## 3. Web Service trên Render

1. **New → Web Service**, chọn repository. Không chọn Static Site.
2. Build Command: `npm install`. Start Command: `npm start`.
3. Thêm biến môi trường:

| Biến | Giá trị |
|---|---|
| `NODE_ENV` | `production` |
| `DB_HOST` | Endpoint TiDB Cloud |
| `DB_PORT` | `4000` |
| `DB_USER` | Username TiDB Cloud |
| `DB_PASSWORD` | Password TiDB Cloud |
| `DB_DATABASE` | `booknest` |
| `DB_SSL` | `true` |

Không đặt `PORT`, Render tự cấp. Nếu dùng ZaloPay sandbox, thêm `ZLP_APP_ID`, `ZLP_KEY1`, `ZLP_KEY2` và `BASE_URL` (địa chỉ HTTPS của dịch vụ).

## 4. Kiểm tra sau khi triển khai

1. Mở `/api/health`, cần thấy `"ok":true` và `"database":"connected"`.
2. Đăng nhập `manager` **trước tiên** để khởi tạo dữ liệu mẫu.
3. Đổi mật khẩu các tài khoản demo trước khi gửi địa chỉ cho người khác.
4. Chạy các ca trong `TEST_CASES.md`.

Lưu ý: gói miễn phí của Render có thể tạm ngủ khi không có truy cập. Lúc đó việc tự hủy đơn quá hạn sẽ chạy lại khi dịch vụ thức dậy.
