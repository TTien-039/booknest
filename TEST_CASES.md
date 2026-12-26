# Danh sách kiểm tra BookNest Full-stack

Đây là danh sách ca kiểm tra cần thực hiện trên máy có MySQL 8.0. Môi trường đóng gói không có MySQL Server và không cài được package npm từ Internet, vì vậy các ca phụ thuộc MySQL được đánh dấu **chưa chạy tại môi trường đóng gói**; không xem là kết quả PASS.

## A. Kiểm tra tĩnh đã thực hiện

- [x] Kiểm tra cú pháp `app.js` bằng `node --check`.
- [x] Kiểm tra cú pháp `server.js` bằng `node --check`.
- [x] Kiểm tra cú pháp `data/seed-data.js` bằng `node --check`.
- [x] Kiểm tra ảnh bìa WebP có trong thư mục và đường dẫn sách mẫu tồn tại.
- [x] Kiểm tra mã nguồn không còn tính năng đặt sách trước.
- [x] Kiểm tra mã nguồn frontend không còn dùng `localStorage` để lưu dữ liệu nghiệp vụ.
- [x] Chạy `npm run check` sau toàn bộ thay đổi cuối cùng: PASS (kiểm tra cú pháp, cấu trúc; 6 quy trình + 5 ca từ chối; 2 kiểu BM6 + 3 ca BM6 từ chối; cách gắn người nhận thông báo; không phải kiểm thử MySQL).
- [x] Kiểm tra cấu trúc SQL có 23 bảng nghiệp vụ theo mục 4.3 và 12 bảng hỗ trợ.

## B. Cần chạy trên máy có MySQL

1. Chạy `database/booknest.sql`; xác nhận tạo được database `booknest` và các bảng.
2. Cấu hình `.env`, chạy `npm install`, `npm start`; gọi `/api/health` và xác nhận database connected.
3. Đăng nhập bằng lần lượt 5 tài khoản demo; đăng xuất; đăng nhập sai mật khẩu; kiểm tra tài khoản bị khóa.
4. Thử Quản lý thêm/sửa dữ liệu danh mục sách và khách hàng; xác nhận các vai trò khác không thấy hoặc không ghi được chức năng quản trị danh mục không được cấp quyền. Màn hình không có các nút thêm/sửa/xóa nhà cung cấp; nhà cung cấp chỉ được chọn ở BM1.
5. Lập phiếu nhập; kiểm tra tồn kho và các bảng `PHIEUNHAP`, `CHITIETPHIEUNHAP`, `SACH`.
6. Lập hóa đơn; kiểm tra tồn kho, công nợ, `HOADON`, `CHITIETHOADON`.
7. Thu nợ; kiểm tra `PHIEUTHUTIEN`, công nợ khách hàng.
8. Đổi/trả sách; kiểm tra `PHIEUTRASACH`, `CHITIETPHIEUTRASACH`, tồn kho và công nợ.
9. Đăng ký thẻ; tạo BM6 với giảm theo tỷ lệ, giảm cố định, min/max hóa đơn và tùy chọn tặng sách. Xác nhận không có phạm vi chọn từng đầu sách. Tạo BM7 riêng và kiểm tra các bảng liên quan.
10. Mở các báo cáo tồn kho, công nợ và doanh thu; đối chiếu dữ liệu trong MySQL Workbench. Sửa một hóa đơn tháng cũ rồi kiểm tra báo cáo đúng tháng được tính lại. Kiểm tra tồn kho có trừ sách tặng và công nợ có trừ cấn trừ trả sách.
11. Mở chatbot và hỏi về quy định nhập/bán/thu nợ/trả sách; xác nhận API nội bộ trả lời.
12. Với khách hàng, chỉ kiểm tra được 3 màn hình: Tra cứu sách, Giỏ hàng và Thông báo. Thêm sách vào giỏ, đổi số lượng, xóa dòng và đặt hàng trực tuyến. Thử tiền mặt khi nhận; thử chuyển khoản ngân hàng/ví điện tử và kiểm tra link/QR do ZaloPay sandbox trả về; chỉ callback có chữ ký hoặc API query mới xác nhận trả tiền. Đơn chờ không được lập hóa đơn và không được cộng công nợ BM11; khách chỉ hủy trước khi nhà sách xác nhận.
13. Tạo 2 tài khoản khách hàng; tạo thông báo/đặt mua ở tài khoản A, đăng xuất và đăng nhập B để chắc chắn B không thấy giỏ hàng hoặc thông báo của A. Kiểm tra tài khoản khách hàng không mở được các màn hình nghiệp vụ/quản trị. Thử vai trò Giám đốc chỉ xem báo cáo; thử vai trò không phải Quản lý thay đổi danh sách người dùng; API phải từ chối.
14. Với BM6, thử giảm theo tỷ lệ (có mức giảm tối đa), giảm cố định, hóa đơn tối thiểu/tối đa, tặng sách Có/Không; thử nhập max < min, kết thúc < bắt đầu, nhập đồng thời cả hai hình thức và gán danh sách sách. Backend phải từ chối dữ liệu sai và không chấp nhận phạm vi chọn từng đầu sách.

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


## Kiểm tra riêng luồng đơn trực tuyến theo sổ tay

- COD: đặt 2 quyển → `CHO_XAC_NHAN`; giữ chỗ +2, tồn vật lý không đổi, chưa có hóa đơn. Xác nhận → chuẩn bị → giao → thu COD thành công → `HOAN_THANH`; lúc đó mới trừ tồn và tạo 1 hóa đơn.
- Online: tạo đơn `CHO_THANH_TOAN`; thanh toán bằng ZaloPay sandbox → callback đúng MAC hoặc query thành công mới đổi `DA_XAC_NHAN`. Gửi callback lặp chỉ được ghi nhận một lần; callback sai MAC không đổi dữ liệu.
- Hủy: khách chỉ hủy khi `CHO_XAC_NHAN` hoặc `CHO_THANH_TOAN`; nhân viên Quản lý/Thu ngân có thể đóng đơn chưa giao. Nếu đơn đã thu tiền mà bị nhân viên hủy, trạng thái thanh toán phải là `CAN_HOAN`, giữ chỗ được trả lại, không lập hóa đơn/doanh thu.
- Hết 15 phút: máy chủ query ZaloPay trước khi giải phóng giữ chỗ. Khi khách mở Giỏ hàng, ứng dụng cũng kích hoạt bước kiểm tra đơn online quá hạn.
- Đối soát SQL: chạy Q1–Q11 trong sổ tay trên DB test; kết quả chuẩn phải không có dòng sai ở các truy vấn Q1–Q10. Q11 là danh sách CAN_HOAN/CAN_DOI_SOAT cần nhân viên xử lý.

### Lưu ý trạng thái giữ chỗ khi chạy Q8 của sổ tay

Dự án có thêm trạng thái `DANG_CHUAN_BI` để biểu diễn bước chuẩn bị hàng giữa `DA_XAC_NHAN` và `DANG_GIAO`. Vì vậy, trong truy vấn Q8 của sổ tay, danh sách đơn đang giữ chỗ phải gồm đủ `CHO_THANH_TOAN`, `CHO_XAC_NHAN`, `DA_XAC_NHAN`, `DANG_CHUAN_BI` và `DANG_GIAO` (loại `CHO_XAC_NHAN` nếu chính sách không giữ hàng trước xác nhận). Khi đối chiếu trạng thái thực tế hiện tại của dự án, cần tính cả `DANG_CHUAN_BI`.
