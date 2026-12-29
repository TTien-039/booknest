# Hướng dẫn tạo cơ sở dữ liệu BookNest

1. Mở MySQL Workbench và kết nối MySQL Server 8.0.
2. Mở file `booknest.sql`.
3. Chạy toàn bộ script. Database `booknest` được tạo tự động.
4. Kiểm tra ở SCHEMAS: `booknest`; chọn Refresh nếu chưa hiện.
5. Có thể kiểm tra số bảng bằng:

```sql
USE booknest;
SHOW TABLES;
SELECT COUNT(*) AS SoBang
FROM information_schema.tables
WHERE table_schema = 'booknest';
```

6. Sau khi `npm start`, tài khoản demo được tạo lần đầu bằng bcryptjs. Các bảng nghiệp vụ sẽ được đồng bộ khi đăng nhập và phát sinh lần lưu dữ liệu đầu tiên.

Lưu ý: `BOOKNEST_STATE` giữ snapshot giao diện; các bảng quan hệ còn lại giữ dữ liệu nghiệp vụ đã ánh xạ để truy vấn SQL.
