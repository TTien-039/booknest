# Danh sách kiểm tra BookNest Full-stack

Đây là danh sách ca kiểm tra cần thực hiện trên máy có MySQL 8.0. Môi trường đóng gói không có MySQL Server và không cài được package npm từ Internet, vì vậy các ca phụ thuộc MySQL được đánh dấu **chưa chạy tại môi trường đóng gói**; không xem là kết quả PASS.

## A. Kiểm tra tĩnh đã thực hiện

- [x] Kiểm tra cú pháp `app.js` bằng `node --check`.
- [x] Kiểm tra cú pháp `server.js` bằng `node --check`.
- [x] Kiểm tra cú pháp `data/seed-data.js` bằng `node --check`.
- [x] Kiểm tra ảnh bìa WebP có trong thư mục và đường dẫn sách mẫu tồn tại.
- [x] Kiểm tra mã nguồn không còn tính năng đặt sách trước.
- [x] Kiểm tra mã nguồn frontend không còn dùng `localStorage` để lưu dữ liệu nghiệp vụ.

## B. Cần chạy trên máy có MySQL

1. Chạy `database/booknest.sql`; xác nhận tạo được database `booknest` và các bảng.
2. Cấu hình `.env`, chạy `npm install`, `npm start`; gọi `/api/health` và xác nhận database connected.
3. Đăng nhập bằng lần lượt 5 tài khoản demo; đăng xuất; đăng nhập sai mật khẩu; kiểm tra tài khoản bị khóa.
4. Thêm/sửa dữ liệu danh mục sách, nhà cung cấp và khách hàng; đăng xuất/đăng nhập lại để xác nhận dữ liệu vẫn còn.
5. Lập phiếu nhập; kiểm tra tồn kho và các bảng `PHIEUNHAP`, `CHITIETPHIEUNHAP`, `SACH`.
6. Lập hóa đơn; kiểm tra tồn kho, công nợ, `HOADON`, `CHITIETHOADON`.
7. Thu nợ; kiểm tra `PHIEUTHUTIEN`, công nợ khách hàng.
8. Đổi/trả sách; kiểm tra `PHIEUTRASACH`, `CHITIETPHIEUTRASACH`, tồn kho và công nợ.
9. Đăng ký thẻ; tạo chương trình khuyến mãi; tạo danh sách sách giảm giá; kiểm tra các bảng liên quan.
10. Mở các báo cáo tồn kho, công nợ và doanh thu; đối chiếu dữ liệu trong MySQL Workbench.
11. Mở chatbot và hỏi về quy định nhập/bán/thu nợ/trả sách; xác nhận API nội bộ trả lời.
12. Thử nút thanh toán trong chi tiết hóa đơn có nợ; xác nhận nhãn sandbox, ghi dòng `THANHTOAN_ONLINE` và công nợ giảm.
13. Thử vai trò Khách hàng: chỉ xem hồ sơ/hóa đơn của tài khoản mình. Thử vai trò không phải Quản lý thay đổi danh sách người dùng; API phải từ chối.

## C. Những điều không được kết luận quá mức

- Sandbox không phải thanh toán qua ngân hàng/cổng trực tuyến thật.
- Chatbot quy tắc không phải mô hình AI.
- Kiểm tra tĩnh không chứng minh mọi nghiệp vụ đúng; cần chạy các bước ở mục B trước buổi trình diễn.
- Chưa có kiểm thử tải nhiều người dùng, pentest, hoặc triển khai URL công khai.


## Bổ sung: Đăng ký tài khoản khách hàng

- Mở màn hình đăng nhập, chọn **Đăng ký khách hàng** và nhập thông tin hợp lệ.
- Xác nhận tài khoản được tạo với vai trò `customer`, hồ sơ khách hàng có công nợ và tổng tiền mua ban đầu bằng 0.
- Xác nhận hệ thống tự đăng nhập và hiển thị giao diện theo quyền Khách hàng.
- Thử dùng tên đăng nhập hoặc số điện thoại đã tồn tại: hệ thống phải từ chối và không tạo bản ghi trùng.
- Thử gửi thêm trường `role=manager` trực tiếp tới `/api/register`: backend vẫn chỉ tạo vai trò `customer`.
