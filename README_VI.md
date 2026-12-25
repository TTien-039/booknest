# BookNest – Quản lý nhà sách (Full-stack)

Dự án giữ lại giao diện BookNest gốc, các trang nghiệp vụ và ảnh bìa ban đầu. Phần kết nối sử dụng JavaScript phía trình duyệt → Node.js/Express API → MySQL 8.

## 1. Công nghệ trong dự án

- Frontend: HTML, CSS, JavaScript hiện có trong BookNest. Không thay giao diện tổng thể.
- Backend: Node.js 20.12+, Express 4, `mysql2/promise`.
- Cơ sở dữ liệu: MySQL 8.0, InnoDB, UTF-8 (`database/booknest.sql`).
- Đăng nhập: `bcryptjs` mã hóa mật khẩu; cookie phiên `HttpOnly`; thông tin phiên lưu trong `PHIEN_DANGNHAP`.
- API chính: `POST /api/register` (đăng ký Khách hàng), `POST /api/login`, `POST /api/logout`, `GET /api/state`, `PUT /api/state`, `POST /api/chatbot`, `POST /api/payments/demo`, `GET /api/health`.

## 2. Cài đặt và chạy trên máy cá nhân

1. Cài Node.js phiên bản 20.12 trở lên và MySQL Server 8.0.
2. Mở MySQL Workbench, kết nối máy MySQL và chạy toàn bộ file `database/booknest.sql`. File tạo database `booknest`, 23 bảng nghiệp vụ theo bản Word và các bảng kỹ thuật phục vụ tài khoản, phiên, snapshot trạng thái, thanh toán sandbox, nhật ký.
3. Mở file `.env` đã có sẵn trong thư mục dự án và thay `DB_PASSWORD=YOUR_MYSQL_PASSWORD` bằng mật khẩu MySQL của bạn. Có thể tham khảo `.env.example` nếu cần tạo lại file cấu hình. Không đưa `.env` lên GitHub; `.gitignore` đã loại trừ file này.
4. Mở terminal tại thư mục chứa `package.json`, chạy:

   ```bash
   npm install
   npm start
   ```

5. Mở trình duyệt tại `http://localhost:3000`. Không mở `index.html` trực tiếp và không dùng Live Server: giao diện cần gọi API cùng máy chủ Node.js.
6. Kiểm tra API và kết nối CSDL tại `http://localhost:3000/api/health`. Kết quả mong đợi: `ok: true`, `database: connected`.

Khi đăng nhập lần đầu trên một database mới, máy chủ tự tạo 5 tài khoản demo. Khi người dùng lưu nghiệp vụ lần đầu, dữ liệu mẫu được lưu vào MySQL.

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
4. `server.js` xác thực cookie phiên, nhận JSON, mở transaction MySQL, lưu trạng thái giao diện vào `BOOKNEST_STATE.StateJson` và đồng bộ dữ liệu sang các bảng quan hệ nghiệp vụ.
5. Backend commit transaction; frontend hiển thị kết quả. Khi lỗi, transaction rollback và giao diện hiện thông báo.

`BOOKNEST_STATE` là snapshot giữ những trường giao diện mở rộng để không phải viết lại các màn hình đang có. Các dữ liệu nghiệp vụ quan trọng đồng thời được ánh xạ sang những bảng quan hệ như `SACH`, `KHACHHANG`, `PHIEUNHAP`, `HOADON`, `CHITIETHOADON`, `PHIEUTHUTIEN`, `PHIEUTRASACH` và các bảng báo cáo. Do đó có thể tra cứu trực tiếp dữ liệu chuẩn hóa bằng MySQL Workbench. Snapshot không thay thế các bảng nghiệp vụ; nó giúp lưu được toàn bộ trạng thái giao diện hiện tại.

## 5. Cấu trúc dự án

```text
BookNest/
├── index.html
├── styles.css
├── app.js
├── server.js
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

23 bảng trong danh sách mục 4.3 của bản Word: `PHIEUNHAP`, `CHITIETPHIEUNHAP`, `DAUSACH`, `CHITIETTACGIA`, `SACH`, `THELOAI`, `TACGIA`, `NHAXUATBAN`, `THAMSO`, `HOADON`, `CHITIETHOADON`, `KHACHHANG`, `PHIEUTHUTIEN`, `PHIEUTRASACH`, `CHITIETPHIEUTRASACH`, `HANGTHE`, `CHUONGTRINHKHUYENMAI`, `DANHSACHSACHGIAMGIA`, `CHITIETDANHSACHGIAMGIA`, `BAOCAOTONKHO`, `BAOCAOCONGNO`, `BAOCAODOANHTHU`, `CHITIETDOANHTHUNGAY`.

Bảng bổ sung phục vụ triển khai/tương thích giao diện: `NHACUNGCAP`, `NGUOIDUNG`, `BOOKNEST_STATE`, `PHIEN_DANGNHAP`, `THANHTOAN_ONLINE`, `NHATKYKHO`, `NHATKYCONGNO`. `NHACUNGCAP` được thêm vì màn hình BookNest gốc đang yêu cầu chọn nhà cung cấp khi nhập sách, dù bảng này không nằm trong danh sách 23 bảng ở mục 4.3 Word. Một số cột kỹ thuật mở rộng (ví dụ ảnh bìa/vị trí kệ) được giữ để tương thích dữ liệu giao diện.

## 7. Các điểm khác nhau giữa giao diện BookNest gốc và bản Word

Để giữ nguyên các màn hình BookNest hiện có, có một số mô hình dữ liệu phải ánh xạ tương thích, chưa thể coi là trùng khớp hoàn toàn với từng biểu mẫu trong bản Word:

- BookNest gốc quản lý mỗi cuốn sách theo một mã và chưa tách nhiều ấn bản của cùng một đầu sách. Khi đồng bộ, hệ thống tạo một `DAUSACH` tương ứng cho từng `SACH`; bảng `CHITIETTACGIA` hiện ghi một tác giả chính cho mỗi mã sách. Muốn quản lý một đầu sách có nhiều ấn bản/tác giả cần mở rộng giao diện nhập liệu.
- Màn hình khuyến mãi gốc chọn phạm vi sách áp dụng và tỷ lệ giảm theo sách; QĐ6 trong bản Word mô tả điều kiện theo tổng giá trị hóa đơn, mức giảm tối đa/giảm cố định và tùy chọn tặng sách. Schema có các cột tương ứng trong `CHUONGTRINHKHUYENMAI`, nhưng giao diện hiện tại chưa có đủ trường BM6 để nhập các giá trị này. Phạm vi sách hiện có được lưu ở `PhamViApDungJSON` để không làm mất dữ liệu từ giao diện cũ.
- Màn hình bán sách hiện chưa có thao tác chọn sách tặng kèm. Vì vậy `SoLuongTangKem` được lưu mặc định bằng 0.
- `TiLeGiamGia` trong `CHITIETHOADON` hiện phản ánh tỷ lệ ưu đãi theo từng dòng bán của giao diện BookNest. Trong bản Word, trường này được nêu để lưu tỷ lệ giảm riêng do sách hư hỏng. Cần thống nhất nghiệp vụ/biểu mẫu trước khi dùng làm dữ liệu báo cáo chính thức.
- Bảng `NHACUNGCAP`, các trường vị trí kệ/ảnh bìa/ngày sinh và một số bảng kỹ thuật là phần mở rộng để tương thích với BookNest gốc; không phải toàn bộ đều có trong danh sách bảng của bản Word.

Đây là các phần cần được hoàn thiện nếu yêu cầu chấm điểm bắt buộc mọi trường BM6/QĐ6 và mô hình đầu sách phải đúng tuyệt đối theo Word. Mình không tự thêm ô nhập hoặc đổi bố cục giao diện vì yêu cầu giữ nguyên thiết kế đã có.

## 8. Chatbot và thanh toán

- Chatbot dùng API nội bộ `POST /api/chatbot`; nội dung trả lời dựa trên các quy định mặc định đang lưu trong hệ thống và hướng dẫn thao tác được viết trong backend. Đây là trợ lý theo quy tắc, **không phải chatbot AI/Groq**.
- Nút thanh toán trong chi tiết hóa đơn gọi `POST /api/payments/demo`. Đây là **mô phỏng thanh toán sandbox nội bộ**, ghi giao dịch vào `THANHTOAN_ONLINE` và tất toán công nợ trong dữ liệu demo. Không kết nối ngân hàng/cổng thanh toán bên ngoài, không thu tiền thật và không được coi là thanh toán trực tuyến thực tế.

## 9. Kiểm tra dự án

Chạy `npm run check` để kiểm tra cú pháp JavaScript và kiểm tra tĩnh tài nguyên/tệp. Các kiểm tra tĩnh không thay thế việc chạy trên MySQL thật. Cần tự chạy theo mục 2 trên máy đã cài MySQL và xác nhận `/api/health` trước khi trình diễn.

## 10. Giới hạn cần nói rõ khi nộp

- Mã nguồn trong gói đã chuẩn bị frontend, backend, API, schema SQL và hướng dẫn chạy; chưa thể xác nhận kết nối MySQL thực tế trong môi trường tạo gói này vì môi trường đó không có MySQL Server và không cài được thư viện npm từ Internet.
- Chưa triển khai lên URL công khai. Việc đó cần máy chủ hosting, database có thể truy cập từ hosting và thông tin tài khoản triển khai do người thực hiện cung cấp.
- Thanh toán chỉ là mô phỏng; chatbot là chatbot theo luật; không tuyên bố là cổng thanh toán thật hoặc chatbot AI.
- Phân quyền giao diện được giữ theo BookNest gốc; API xác thực phiên và hạn chế thay đổi tài khoản bởi vai trò không phải Quản lý. Đây là bản đồ án học tập, cần tăng cường kiểm tra quyền chi tiết ở backend và kiểm thử bảo mật trước khi dùng thực tế.
- Dữ liệu ban đầu và 50 ảnh bìa là dữ liệu minh họa của bộ giao diện.

## 11. Triển khai website công khai để giảng viên truy cập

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
- Triển khai theo hướng dẫn này là triển khai website và database; chatbot trong bản hiện tại vẫn là chatbot theo quy tắc, thanh toán vẫn là mô phỏng nội bộ, không phải AI hoặc cổng thanh toán thật.
- Chỉ coi là đã triển khai thành công sau khi `/api/health` trả `database: connected` và đã kiểm tra các thao tác lưu dữ liệu trên URL công khai.
