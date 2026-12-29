# BookNest – Quản lý nhà sách (Full-stack)

Dự án giữ lại giao diện BookNest gốc, các trang nghiệp vụ và ảnh bìa ban đầu. Phần kết nối sử dụng JavaScript phía trình duyệt → Node.js/Express API → MySQL 8.

## 1. Công nghệ trong dự án

- Frontend: HTML, CSS, JavaScript hiện có trong BookNest. Không thay giao diện tổng thể.
- Backend: Node.js 20.12+, Express 4, `mysql2/promise`.
- Cơ sở dữ liệu: MySQL 8.0, InnoDB, UTF-8 (`database/booknest.sql`).
- Đăng nhập: `bcryptjs` mã hóa mật khẩu; cookie phiên `HttpOnly`; thông tin phiên lưu trong `PHIEN_DANGNHAP`.
- API chính: `POST /api/register` (đăng ký Khách hàng), `POST /api/login`, `POST /api/logout`, `GET /api/state`, `PUT /api/state`, `POST /api/chatbot`, `POST /api/customer/checkout`, `POST /api/payments/demo`, `GET /api/health`.

## 2. Cài đặt và chạy trên máy cá nhân

1. Cài Node.js phiên bản 20.12 trở lên và MySQL Server 8.0.
2. Mở MySQL Workbench, kết nối máy MySQL và chạy toàn bộ file `database/booknest.sql`. File tạo database `booknest`, 23 bảng dữ liệu nghiệp vụ theo mục 4.3 của bản Word và các bảng hỗ trợ cho tài khoản, phiên, trạng thái cá nhân, snapshot trạng thái, thanh toán ZaloPay sandbox và nhật ký.
3. Mở file `.env` đã có sẵn trong thư mục dự án và thay `DB_PASSWORD=YOUR_MYSQL_PASSWORD` bằng mật khẩu MySQL của bạn. Có thể tham khảo `.env.example` nếu cần tạo lại file cấu hình. Không đưa `.env` lên GitHub; `.gitignore` đã loại trừ file này.
4. Mở terminal tại thư mục chứa `package.json`, chạy:

   ```bash
   npm install
   npm start
   ```

5. Mở trình duyệt tại `http://localhost:3000`. Không mở `index.html` trực tiếp và không dùng Live Server: giao diện cần gọi API cùng máy chủ Node.js.
6. Kiểm tra API và kết nối CSDL tại `http://localhost:3000/api/health`. Kết quả mong đợi: `ok: true`, `database: connected`.

Khi khởi động lần đầu trên database mới, máy chủ tự tạo 5 tài khoản demo. Dữ liệu nghiệp vụ dùng snapshot để giữ cấu trúc giao diện hiện tại và được đồng bộ sang các bảng SQL tương ứng trong cùng transaction.

## 3. Đăng ký khách hàng và tài khoản trình diễn

Tại màn hình đăng nhập có nút **Chưa có tài khoản? Đăng ký khách hàng**. Người dùng tự tạo hồ sơ khách hàng bằng họ tên, số điện thoại, tên đăng nhập và mật khẩu; email và địa chỉ không bắt buộc. Hệ thống tự sinh mã khách hàng, mã hóa mật khẩu bằng bcrypt, tạo phiên đăng nhập và gán cố định vai trò `customer`. API đăng ký không nhận vai trò từ trình duyệt, vì vậy người tự đăng ký không thể tự cấp quyền Quản lý, Thủ kho, Thu ngân hoặc Giám đốc. Các tài khoản nội bộ vẫn do Quản lý tạo/cấp trong mục Người dùng & phân quyền.

| Vai trò | Tên đăng nhập | Mật khẩu |
|---|---|---|
| Quản lý | `manager` | `ql123456` |
| Thủ kho | `kho` | `kho123456` |
| Thu ngân | `thungan` | `tn123456` |
| Khách hàng | `kh001` | `kh123456` |
| Giám đốc – chỉ xem | `giamdoc` | `gd123456` |

Mật khẩu demo là tài khoản dùng thử cho đồ án. Đổi mật khẩu trước khi dùng dữ liệu thật.

## 4. Cách dữ liệu đi từ giao diện xuống SQL

1. Người dùng thao tác trên biểu mẫu có sẵn trong `index.html`.
2. `app.js` kiểm tra dữ liệu và thực hiện thao tác giao diện/nghiệp vụ như bản gốc.
3. Khi có thay đổi, hàm `save()` gửi toàn bộ trạng thái qua `PUT /api/state` bằng `fetch()` và JSON.
4. `server.js` xác thực cookie phiên, kiểm tra vai trò ở backend, mở transaction MySQL, lưu dữ liệu nghiệp vụ vào `BOOKNEST_STATE.StateJson` và đồng bộ sang các bảng quan hệ nghiệp vụ.
5. Giỏ hàng và thông báo được lưu riêng theo mã người dùng trong `BOOKNEST_USER_STATE`; chúng không nằm chung trong snapshot toàn hệ thống.
6. Backend commit transaction; frontend hiển thị kết quả. Khi lỗi, transaction rollback và giao diện hiện thông báo.

`BOOKNEST_STATE` là snapshot giữ những trường giao diện mở rộng để không phải viết lại các màn hình đang có. Các dữ liệu nghiệp vụ quan trọng đồng thời được ánh xạ sang những bảng quan hệ như `SACH`, `KHACHHANG`, `PHIEUNHAP`, `HOADON`, `CHITIETHOADON`, `PHIEUTHUTIEN`, `PHIEUTRASACH` và các bảng báo cáo. Do đó có thể tra cứu trực tiếp dữ liệu chuẩn hóa bằng MySQL Workbench. Snapshot không thay thế các bảng nghiệp vụ; nó giúp lưu được toàn bộ trạng thái giao diện hiện tại.

## 5. Cấu trúc dự án

```text
BookNest/
├── index.html
├── styles.css
├── app.js
├── server.js
├── records.js          # Sửa/xóa phiếu và danh mục, kiểm tra khóa ngoại
├── package.json
├── .env (mẫu cục bộ, chỉ có mật khẩu giữ chỗ)
├── .env.example
├── database/
│   ├── booknest.sql
│   └── HUONG_DAN_CSDL.md
├── docs/reference/ (Stored Procedure.pdf, Trigger.docx)
├── scripts/validate_project.py
├── data/
│   └── seed-data.js
└── assets/
    ├── logo.png
    └── covers/ (50 ảnh bìa WebP gốc)
```

Tài liệu `docs/reference/Stored Procedure.pdf` và `docs/reference/Trigger.docx` được giữ kèm để đối chiếu kiến thức môn học. Bản triển khai này chọn Node.js + `mysql2` để xử lý nghiệp vụ phía backend; không bắt buộc cài thêm SQL Server hay tạo Stored Procedure/Trigger để chạy dự án.

## 6. Các bảng SQL

23 bảng trong danh sách mục 4.3 (mô hình dữ liệu được chỉnh lý ở phần thiết kế dữ liệu) của bản Word: `PHIEUNHAP`, `CHITIETPHIEUNHAP`, `DAUSACH`, `CHITIETTACGIA`, `SACH`, `THELOAI`, `TACGIA`, `NHAXUATBAN`, `THAMSO`, `HOADON`, `CHITIETHOADON`, `KHACHHANG`, `PHIEUTHUTIEN`, `PHIEUTRASACH`, `CHITIETPHIEUTRASACH`, `HANGTHE`, `CHUONGTRINHKHUYENMAI`, `DANHSACHSACHGIAMGIA`, `CHITIETDANHSACHGIAMGIA`, `BAOCAOTONKHO`, `BAOCAOCONGNO`, `BAOCAODOANHTHU`, `CHITIETDOANHTHUNGAY`.

12 bảng hỗ trợ triển khai/mở rộng: `NHACUNGCAP`, `NGUOIDUNG`, `BOOKNEST_STATE`, `BOOKNEST_USER_STATE`, `PHIEN_DANGNHAP`, `THANHTOAN_ONLINE`, `NHATKYKHO`, `NHATKYCONGNO`, `DONHANG`, `CHITIETDONHANG`, `THANHTOAN`, `CHITIETSACHTANG`. Bốn bảng cuối phục vụ luồng đặt hàng trực tuyến theo Chương 4 của sổ tay. `NHACUNGCAP` được giữ vì BM1 có trường nhà cung cấp; bảng này không thuộc danh sách 23 bảng nghiệp vụ chính. Một số cột kỹ thuật mở rộng (ví dụ ảnh bìa/vị trí kệ/giữ chỗ) được giữ để hỗ trợ ứng dụng.

## 7. Các nghiệp vụ đã chỉnh theo biểu mẫu và quy định

- **BM6 / QĐ6 – Khuyến mãi:** biểu mẫu có mã, tên, thời gian, giá trị hóa đơn tối thiểu/tối đa, một trong hai hình thức giảm (tỷ lệ kèm mức giảm tối đa hoặc số tiền cố định) và tùy chọn tặng kèm sách. Phạm vi là tổng giá trị hóa đơn; không chọn lọc theo đầu sách. Backend kiểm tra thời gian, khoảng hóa đơn và hình thức giảm giá trước khi lưu.
- **Sách giảm giá / QĐ7:** giá bán sau giảm được tính theo công thức đơn giá bán × tỷ lệ áp dụng; sách hư hỏng từ 50% dùng 60% giá bán lẻ, dưới 50% dùng 30% giá bán lẻ. Số lượng giảm giá mỗi đầu sách tối đa 50 quyển/lần theo tham số mặc định.
- **Sách tặng kèm / QĐ10:** khi chương trình có tặng sách, nhân viên bán hàng hoặc khách đặt trực tuyến chọn sách và số lượng tặng. Số lượng tặng được ghi vào `CHITIETHOADON.SoLuongTangKem`, nhật ký kho ghi riêng loại `gift`, và báo cáo tồn kho trừ lượng xuất tặng.
- **Giỏ hàng khách hàng:** khách có thể thêm sách, thay đổi số lượng, xóa khỏi giỏ và đặt hàng trực tuyến từ tài khoản của mình. Khách chọn tiền mặt khi nhận sách hoặc thanh toán trực tuyến qua lựa chọn chuyển khoản ngân hàng / ví điện tử. Luồng đặt hàng không đi qua màn hình thu ngân.
- **Vòng đời đơn hàng trực tuyến:** COD bắt đầu ở `CHO_XAC_NHAN`; thanh toán online bắt đầu ở `CHO_THANH_TOAN` và chỉ sang `DA_XAC_NHAN` khi ZaloPay callback/query xác thực thành công. Từ đó đi tuần tự `DA_XAC_NHAN` → `DANG_CHUAN_BI` → `DANG_GIAO` → `HOAN_THANH`. Khách chỉ hủy được khi còn `CHO_XAC_NHAN` hoặc `CHO_THANH_TOAN`; API chặn hủy sau xác nhận và chặn nhảy bước. Thanh tiến độ hiển thị 3 giai đoạn (xám/chưa tới, xanh/đang làm, xanh có dấu ✓/đã qua).
- **Thanh toán trực tuyến:** có tích hợp kỹ thuật ZaloPay sandbox: máy chủ tạo giao dịch từ số tiền đã tính trong CSDL, nhận callback có chữ ký, và có API truy vấn trạng thái khi callback thất lạc. Khi chưa cấu hình khóa sandbox, đơn vẫn ở trạng thái chờ và khách có thể hủy trước khi nhà sách xác nhận. Sandbox không phải cổng nhận tiền thật; chưa thể xác nhận giao dịch thật trong gói mã nguồn.
- **Thông báo cá nhân:** thông báo chào mừng, khuyến mãi, tiếp nhận đơn, sửa hóa đơn, thu nợ, đổi/trả, thẻ thành viên và kết quả thanh toán được lưu theo `MaNguoiDung`. Tài khoản chỉ nhận thông báo có `recipientUserId` đúng bằng mã người dùng đang đăng nhập; quản lý có thể nhận thông báo khi có đơn trực tuyến mới. Ví dụ: ‘Nhà sách đã tiếp nhận đơn hàng HD…’, ‘Thanh toán đơn DH… được cổng thanh toán xác nhận’, ‘Thẻ thành viên TV… của bạn đã được lập’, hoặc ‘Nhà sách vừa có chương trình …’.
- **Thêm – Sửa – Xóa:** mọi đối tượng (sách, tác giả, thể loại, nhà xuất bản, nhà cung cấp, khách hàng, tài khoản, bộ phận tự tạo, phiếu nhập, hóa đơn, phiếu thu, phiếu trả, thẻ thành viên, sách giảm giá, chương trình khuyến mãi, đơn hàng trực tuyến, yêu cầu trả sách) đều có đủ ba thao tác. Khi sửa, mã (khóa chính) chỉ đọc và máy chủ bỏ qua mọi mã khác gửi lên. Khi xóa, máy chủ đọc danh sách khóa ngoại từ `information_schema`, còn bản ghi tham chiếu thì từ chối và nêu rõ mã đang dùng; không còn thì chạy `DELETE` thật, không có xóa tạm. Tồn kho, công nợ và tổng mua được hoàn lại theo phiếu.
- **Sửa hóa đơn:** Quản lý và Thu ngân sửa được ngày, khách hàng, sách, số lượng và số tiền khách trả. Sách đã có giữ giá lúc bán. Hóa đơn đã có phiếu trả hoặc thuộc đơn trực tuyến thì không sửa trực tiếp.
- **Không thêm/sửa/xóa thủ công:** báo cáo, nhật ký kho và nhật ký công nợ do hệ thống tự tính từ phiếu; hạng thẻ và tham số chỉ thay đổi ở màn hình Thay đổi quy định (QĐ14).
- **Thu tiền nợ:** danh sách khách hàng trong combobox chỉ gồm khách có dư nợ lớn hơn 0. Backend vẫn kiểm tra lại dư nợ và quy tắc QĐ3 khi lưu.
- **Báo cáo:** báo cáo tồn kho tính tồn đầu + nhập + khách trả − bán − xuất tặng; báo cáo công nợ tính nợ đầu + bán chịu − thu tiền − cấn trừ từ trả sách. Báo cáo doanh thu theo ngày và theo sách được tổng hợp từ hóa đơn, đã trừ sách khách trả lại (trừ vào tháng của hóa đơn gốc); bảng doanh thu theo sách được truy vấn trực tiếp, không tự tạo bảng `CHITIETDOANHTHUSACH`.
- **Tra cứu và vai trò:** ô tra cứu cho phép bỏ trống tiêu chí không dùng; không gắn dấu sao vào trường tra cứu tùy chọn; ô cố định không sửa giữ trạng thái chỉ đọc/nền xám và ô sửa được dùng nền trắng theo kiểu giao diện sẵn có. Khách hàng chỉ truy cập Tra cứu sách, Giỏ hàng và Thông báo cá nhân (hai mục sau là phần mở rộng theo yêu cầu của chủ dự án). Thu ngân tra cứu, thêm khách mới (công nợ ban đầu 0 đ) và sửa thông tin liên hệ của khách hàng nhưng không được xóa khách; tại màn hình bán sách, Thu ngân tìm khách bằng số điện thoại, tên hoặc mã và thêm nhanh khách mới ngay trên hóa đơn; Giám đốc chỉ xem các báo cáo và không có quyền ghi dữ liệu. Backend kiểm tra quyền theo vai trò, không chỉ ẩn nút ở frontend.

### Những phần không được tự ý thêm so với tài liệu

Không có chức năng chọn các đầu sách áp dụng trong BM6. Nếu bổ sung một bộ lọc đầu sách cho khuyến mãi BM6 thì sẽ trái QĐ6. Màn hình BM7 (sách giảm giá do hư hỏng) và các dòng sách trong hóa đơn vẫn chọn từng sách vì đó là nghiệp vụ riêng, không phải phạm vi áp dụng của chương trình khuyến mãi.

BookNest lưu mỗi ấn bản theo mã `SACH` và ánh xạ một `DAUSACH` tương ứng theo dữ liệu hiện có. Đây là cách tương thích với bộ dữ liệu hiện tại; không tự suy diễn thêm quan hệ nhiều ấn bản nếu dữ liệu nguồn không cung cấp. `NHACUNGCAP` và một số trường ảnh bìa/vị trí kệ là thành phần hỗ trợ giao diện nhập sách/tra cứu, không phải bảng trong danh sách 23 bảng nghiệp vụ của mục 4.3.

## 8. Các giả định nghiệp vụ được tách rõ

- Tài liệu BM6 chỉ ghi lựa chọn Có/Không về tặng kèm sách, chưa chỉ định mã sách hoặc số lượng tặng. Để nghiệp vụ chạy được, mã sách và số lượng tặng được chọn ở bước tạo hóa đơn/đơn trực tuyến; số lượng này được ghi vào `SoLuongTangKem` và nhật ký kho. Đây là chi tiết triển khai bổ sung, không phải phạm vi khuyến mãi theo từng đầu sách.
- Tài liệu chưa nói rõ có cộng dồn ưu đãi BM6 với thẻ thành viên hay không. Nhóm chọn áp dụng đồng thời: khuyến mãi (chương trình giảm nhiều nhất) và thẻ thành viên đều tính trên tạm tính rồi cùng trừ, tổng giảm không vượt quá tạm tính.
- Đơn trực tuyến tách khỏi hóa đơn BM2: lúc đặt chỉ tạo `DONHANG`, giữ chỗ tồn kho và chưa ghi doanh thu/công nợ mua chịu. Khi giao thành công (và COD đã thu, hoặc thanh toán online được cổng xác nhận), hệ thống mới lập `HOADON`, trừ tồn vật lý và ghi nhận doanh thu. Hủy đơn sẽ bỏ giữ chỗ; nếu tiền về muộn sau khi đơn đã hủy, hệ thống đánh dấu cần đối soát/hoàn tiền.

## 9. Chatbot và thanh toán

Trước khi bật thanh toán sandbox, sao chép `.env.example` thành `.env` và khai báo `ZLP_APP_ID`, `ZLP_KEY1`, `ZLP_KEY2`, `BASE_URL` trong môi trường máy chủ. Không đưa các khóa này vào mã frontend, GitHub hoặc gửi kèm báo cáo.

- Chatbot sử dụng API nội bộ `POST /api/chatbot`; đây là trợ lý theo quy tắc, không phải mô hình AI.
- `POST /api/customer/checkout` chỉ nhận yêu cầu từ tài khoản khách hàng đã liên kết hồ sơ; backend kiểm tra hàng tồn, giá bán, điều kiện khuyến mãi/thẻ, ngưỡng công nợ và lượng sách tặng trước khi tạo đơn và giữ chỗ tồn kho.
- `POST /api/orders/:id/create-payment` tạo giao dịch ZaloPay sandbox; `POST /api/zalopay/callback` xác thực HMAC callback bằng KEY2; `POST /api/orders/:id/query-payment` truy vấn lại bằng KEY1 khi cần. Không có nút khách tự xác nhận đã trả tiền. Cổng trả về `order_url` và/hoặc `qr_code`; giao diện hiển thị liên kết mở cổng và dữ liệu QR do sandbox trả về. Hiện giao diện chưa vẽ chuỗi QR thành ảnh đồ họa.
- Thanh toán tiền mặt được thể hiện là thanh toán khi nhận sách. Khoản chờ thu của đơn trực tuyến được lưu riêng (`SoTienChoThanhToan` / `amountDue`), không cộng vào công nợ mua chịu `KHACHHANG.TienNo` và không làm sai BM11. Đơn trực tuyến vẫn được tạo từ tài khoản khách hàng, không nhờ thu ngân nhập thay.

## 10. Kiểm tra dự án

Chạy `npm run check` để kiểm tra cú pháp JavaScript, tài nguyên, quy tắc nghiệp vụ, trường hợp BM6 hợp lệ/không hợp lệ, cách cô lập thông báo, giữ chỗ tồn kho, chuyển trạng thái đơn, hủy đơn và thanh tiến độ. Kết quả kiểm tra mã nguồn hiện tại: PASS. Đây là kiểm tra tĩnh/unit logic, không kết nối CSDL. Cần chạy các ca trong `TEST_CASES.md` trên CSDL test trước khi trình diễn.

## 11. Giới hạn cần nói rõ khi nộp

- Đã chạy thử với MySQL 8.0 trên Windows. Chưa chạy trên TiDB Cloud và chưa thực hiện ca O12 (thanh toán ZaloPay sandbox) trong `TEST_CASES.md`.
- Chưa đo hiệu năng 100.000 đầu sách, giới hạn thời gian báo cáo, hoặc chạy thử trên Chrome/Edge/Firefox/Windows 10/11.
- Chưa triển khai URL công khai.
- ZaloPay chỉ tích hợp sandbox; khóa sandbox chưa được cấp/điền trong gói. Chưa chạy callback/query thực tế, chưa gọi API hoàn tiền tự động. Dữ liệu `qr_code` được hiển thị dạng payload và có link `order_url`; giao diện chưa render payload thành ảnh QR.
- Một số mâu thuẫn M1–M13 và L1–L14 trong sổ tay cần GVHD chốt; xem báo cáo đối chiếu đi kèm. Chatbot là trợ lý theo quy tắc, không phải chatbot AI.
- Dữ liệu sách và ảnh bìa ban đầu là dữ liệu minh họa trong gói dự án.

## 12. Triển khai website công khai để giảng viên truy cập

Dự án là ứng dụng Node.js/Express có API và kết nối MySQL, vì vậy cần triển khai dưới dạng **Web Service**, không phải Static Site. Mô hình triển khai theo tài liệu tham khảo đã cung cấp là: GitHub lưu mã nguồn → Render chạy Node.js → TiDB Cloud lưu dữ liệu MySQL tương thích.

### A. Chuẩn bị cơ sở dữ liệu TiDB Cloud

1. Tạo một cluster TiDB Cloud Serverless. Lưu lại endpoint, cổng, username và password kết nối.
2. Dùng MySQL Workbench tạo kết nối tới endpoint đó, bật SSL/TLS. Theo cấu hình TiDB Cloud trong tài liệu tham khảo, cổng kết nối là `4000` và TLS được yêu cầu.
3. Mở `database/booknest.sql` và chạy toàn bộ script. Script tạo database `booknest` và các bảng.
4. Không dùng MySQL trên máy cá nhân làm database production: Render không thể đọc database chỉ nằm trong máy tính của bạn. Database phải có địa chỉ Internet và được cho phép nhận kết nối từ dịch vụ backend.

### B. Đưa mã nguồn lên GitHub

1. Giải nén ZIP. Tạo repository GitHub mới.
2. Đưa **các tệp bên trong thư mục `BookNest`** lên repository (ví dụ `server.js`, `package.json`, `index.html`, `app.js`, `styles.css`, `assets/`, `data/`, `database/`). Có thể dùng GitHub Desktop hoặc Git.
3. Không tải file `.env` lên GitHub. `.gitignore` đã loại `.env` và `node_modules/`; chỉ đưa `.env.example` lên repository.
4. Nếu repository chứa trực tiếp `package.json` ở thư mục gốc thì không cần đặt Root Directory riêng trong Render. Nếu bạn tải nguyên thư mục `BookNest` vào repository và `package.json` nằm trong thư mục con, đặt Root Directory là `BookNest`.

### C. Tạo Web Service trên Render

1. Đăng nhập Render, chọn tạo **New → Web Service**, kết nối repository GitHub vừa tạo.
2. Chọn môi trường Node. Đặt Build Command là `npm install`, Start Command là `npm start`.
3. Không chọn Static Site: website cần chạy `server.js` để xử lý API và kết nối cơ sở dữ liệu.
4. Trong phần Environment Variables, thêm các biến sau bằng thông tin lấy từ TiDB Cloud:

   | Tên biến | Giá trị cần đặt |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DB_HOST` | Endpoint TiDB Cloud |
   | `DB_PORT` | `4000` |
   | `DB_USER` | Username TiDB Cloud |
   | `DB_PASSWORD` | Password TiDB Cloud |
   | `DB_DATABASE` | `booknest` |
   | `DB_POOL_LIMIT` | `5` |
   | `DB_SSL` | `true` |

   Không tự đặt `PORT` trên Render; ứng dụng tự đọc biến `PORT` do nền tảng cung cấp. Không dán password vào mã nguồn hoặc gửi password trong tin nhắn.

5. Chọn Deploy. Xem Build/Deploy Logs; nếu lỗi kết nối, kiểm tra endpoint, username/password, cổng 4000, SSL và quyền truy cập mạng của cluster.

### D. Kiểm tra và gửi link cho giảng viên

1. Khi Render báo deploy thành công, mở URL HTTPS do Render cấp, dạng `https://ten-dich-vu.onrender.com`.
2. Mở thêm `https://ten-dich-vu.onrender.com/api/health`. Kết quả cần có `ok: true` và `database: connected`. Nếu chưa đạt, chưa gửi link cho giảng viên.
3. Đăng nhập bằng tài khoản demo trong mục 3, thử ít nhất: đăng nhập, tải dữ liệu, tạo/cập nhật một nghiệp vụ, tải lại trang và xác nhận dữ liệu vẫn còn.
4. Gửi URL website cho giảng viên. Không gửi quyền quản trị GitHub, Render hoặc thông tin kết nối database.

### Lưu ý quan trọng

- Việc tạo GitHub, TiDB Cloud và Render cần tài khoản do người thực hiện tự đăng nhập và chấp thuận. Gói ZIP không tự tạo tài khoản hoặc tự sinh URL công khai.
- Link chỉ truy cập được khi dịch vụ hosting và database vẫn hoạt động; không tắt hoặc xóa service/cluster sau khi gửi link. Một số gói hosting có thể tạm dừng dịch vụ khi không có lượt truy cập, nên lần mở đầu có thể chậm.
- Nếu dịch vụ database bật danh sách IP được phép truy cập, cấu hình theo hướng dẫn bảo mật của nhà cung cấp để backend Render được phép kết nối. Không công khai mật khẩu hoặc mở quyền truy cập database rộng hơn mức cần thiết.
- Dữ liệu demo chỉ dùng cho trình diễn. Thay mật khẩu demo và xóa dữ liệu thử không cần thiết trước khi nộp.
- Triển khai theo hướng dẫn này là triển khai website và database; chatbot trong bản hiện tại vẫn là chatbot theo quy tắc. Thanh toán trực tuyến chỉ kết nối ZaloPay sandbox khi đã cấu hình khóa, chưa phải thanh toán tiền thật.
- Chỉ coi là đã triển khai thành công sau khi `/api/health` trả `database: connected` và đã kiểm tra các thao tác lưu dữ liệu trên URL công khai.
