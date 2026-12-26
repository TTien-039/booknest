# BÁO CÁO KIỂM TRA BOOKNEST FULL-STACK

**Ngày kiểm tra:** 26/12/2026  
**Phạm vi:** mã nguồn trong gói BookNest FullStack đã chỉnh sửa và tài liệu `So_tay_tong_hop_QL_nha_sach.docx` do người dùng cung cấp. Không sử dụng nguồn dữ liệu thứ ba.

## 1. Kết luận tổng quát

**Chưa thể kết luận dự án đạt toàn bộ yêu cầu để nộp.** Bản mã nguồn hiện tại đã sửa được các lỗi lớn về thông báo theo tài khoản, phân luồng đơn trực tuyến, giữ chỗ tồn kho, thanh tiến độ ba bước, hủy đơn trước xác nhận và phân quyền API. Các kiểm tra cú pháp, kiểm tra hợp đồng nghiệp vụ và kiểm thử logic mô phỏng đều PASS.

Tuy nhiên, đây mới là **PASS ở mức mã nguồn/unit test**. Chưa có MySQL/TiDB và khóa ZaloPay sandbox trong môi trường kiểm tra nên chưa chạy được migration, transaction, khóa dòng, callback/query thanh toán thật hoặc các truy vấn đối soát SQL. Ngoài ra, sổ tay còn các mâu thuẫn M1–M13 và điểm cần chốt L1–L14; một số mục đã có giả định triển khai, một số còn thiếu. Do đó không nên ghi “đạt 100%”.

### Kết quả xác nhận được

- `npm run check`: PASS.
- Cú pháp `server.js`, `app.js`, `data/seed-data.js`: PASS.
- Kiểm thử logic nghiệp vụ: 6 luồng chính cùng các ca dữ liệu sai, BM6 và cô lập thông báo: PASS.
- Kiểm thử luồng đơn: giữ chỗ, hủy, giao thành công, thanh tiến độ và chặn nhảy trạng thái: PASS.
- Bộ kiểm tra cấu trúc: 23 bảng nghiệp vụ + 12 bảng hỗ trợ = 35 bảng; 50 sách mẫu và 50 ảnh bìa có đường dẫn hợp lệ.
- **Chưa kiểm chứng:** truy vấn SQL trên máy chủ thật, tính toàn vẹn khi có nhiều người dùng đồng thời, ZaloPay sandbox, hiệu năng 100.000 sách, Chrome/Edge/Firefox và Windows 10/11.

## 2. Thông báo theo tài khoản và theo vai trò

### 2.1 Cách hoạt động đã sửa

Thông báo cá nhân được ghi vào `BOOKNEST_USER_STATE` theo `MaNguoiDung`, mỗi thông báo mang `recipientUserId`. Khi đọc trạng thái, backend chỉ lấy thông báo có người nhận trùng mã tài khoản hiện tại. Frontend tiếp tục lọc theo `state.currentUserId` trước khi hiển thị.

Các đoạn mã chính:

- `server.js:703–715`: thêm và ghi thông báo vào trạng thái cá nhân của một tài khoản.
- `server.js:717–729`: gửi thông báo riêng tới từng tài khoản đang hoạt động của một vai trò hoặc của khách hàng tương ứng.
- `server.js:775–784`: khi tạo dữ liệu trả về cho phiên đăng nhập, chỉ nạp thông báo của `MaNguoiDung` hiện tại.
- `database/booknest.sql`: `NGUOIDUNG.MaKhachHang` có khóa UNIQUE và khóa ngoại tới `KHACHHANG`, giữ quan hệ một tài khoản khách hàng – một hồ sơ khách hàng, tránh hai tài khoản dùng chung hộp thư của cùng hồ sơ.
- `server.js:1301–1304`: khi Quản lý tạo tài khoản, lời chào tài khoản được gửi cho đúng tài khoản vừa tạo, không gửi cho toàn bộ khách hàng.
- `app.js:857–860`: giao diện chỉ hiển thị thông báo có `recipientUserId` trùng tài khoản đang đăng nhập.

### 2.2 Ai nhận loại thông báo nào

| Người nhận | Ví dụ thông báo |
|---|---|
| Khách hàng A | “Nhà sách đã tiếp nhận đơn DH…”, “Thanh toán đơn DH… thành công”, “Đơn DH… đang chuẩn bị hàng”, “Thẻ thành viên của bạn đã được lập”, “Đơn DH… đã giao thành công”. |
| Thu ngân | Đơn trực tuyến mới chờ xử lý; đơn đã được xác nhận; đơn chuyển sang giao; khách hủy đơn; phiếu thu/hóa đơn phát sinh. |
| Thủ kho | Đơn đã xác nhận cần chuẩn bị; phiếu nhập, trả sách hoặc danh sách giảm giá làm thay đổi tồn kho. |
| Quản lý (Admin) | Tài khoản/khách hàng mới, đơn hàng mới, giao dịch cần đối soát/hoàn tiền, nghiệp vụ bán/thu/nhập/đổi trả, thay đổi số liệu. |
| Giám đốc | Hóa đơn mới và đơn giao thành công làm thay đổi doanh thu; thông tin phục vụ theo dõi báo cáo. |

`notifyRole()` phát thông báo riêng tới các tài khoản đang hoạt động của vai trò đích. Điều đó nghĩa là các nhân viên cùng vai trò có thể cùng nhận một thông tin nghiệp vụ phù hợp, nhưng thông báo vẫn được ghi thành các bản cá nhân; không có chuyện khách hàng B nhìn thấy hộp thư của khách hàng A.

**Đánh giá:** Đạt ở mức cấu trúc và kiểm thử logic. Cần chạy trên hai tài khoản khách hàng thật ở MySQL để xác nhận sau khi đăng xuất/đăng nhập, hộp thư và giỏ hàng không lẫn nhau. Các thông báo hiện là thông báo trong ứng dụng, không phải email/SMS/push notification.

## 3. Đơn hàng trực tuyến, hủy đơn và thanh tiến độ

### 3.1 Trạng thái đơn

| Trạng thái | Ý nghĩa | Khách hàng có thể hủy? |
|---|---|---|
| `CHO_XAC_NHAN` | Khách đã đặt COD, chờ nhà sách xác nhận | Có |
| `CHO_THANH_TOAN` | Đơn online chờ cổng xác nhận thanh toán | Có |
| `DA_XAC_NHAN` | Nhà sách đã xác nhận; đơn online chỉ vào bước này khi cổng xác thực thanh toán thành công | Không |
| `DANG_CHUAN_BI` | Đang lấy sách/đóng gói | Không |
| `DANG_GIAO` | Đã bàn giao giao hàng | Không |
| `HOAN_THANH` | Giao thành công, đã ghi nhận hóa đơn | Không |
| `DA_HUY` | Đơn đã hủy | Không áp dụng |

Ba bước hiển thị trên thanh tiến độ là **Nhà sách xác nhận → Chuẩn bị hàng → Giao hàng**. Bước chưa tới màu xám; bước hiện tại màu xanh; bước đã hoàn thành có dấu ✓ màu xanh. Khi giao xong, cả ba bước đều hoàn tất. Đơn hủy hiển thị trạng thái riêng.

Các đoạn mã chính:

- `server.js:1634`: tạo đơn COD ở `CHO_XAC_NHAN`, online ở `CHO_THANH_TOAN`.
- `server.js:1800–1812`: backend chỉ cho khách hủy đơn thuộc đúng khách đó và còn chờ nhà sách xác nhận/thanh toán.
- `server.js:1825–1845`: backend chỉ nhận vai trò nhân viên phù hợp và chặn việc bỏ qua bước.
- `app.js:818–825`: nhãn và thanh tiến độ ba bước.
- `app.js:830–842`: danh sách đơn riêng của khách và bảng xử lý cho nhân viên.

### 3.2 Giữ chỗ tồn kho và tạo hóa đơn

Khi đặt đơn, hệ thống giữ chỗ cả sách mua và sách tặng bằng `SoLuongGiuCho`; tồn vật lý chưa giảm và chưa tạo `HOADON`. Khi khách hủy hoặc đơn hết hạn, giữ chỗ được trả lại. Chỉ khi giao thành công, hệ thống bỏ giữ chỗ, giảm tồn vật lý, tạo một hóa đơn và ghi nhận doanh thu. Đơn trực tuyến không được đưa vào nợ mua chịu của BM11.

- `server.js:737–753`: tính số lượng giữ chỗ cả sách mua và tặng; hoàn giữ chỗ hoặc trừ tồn khi giao.
- `server.js:756–772`: tạo hóa đơn từ đơn đã hoàn tất.
- `server.js:1858–1872`: chỉ khi trạng thái chuyển `HOAN_THANH` mới tạo hóa đơn, trừ tồn và cập nhật tổng tiền đã mua.

### 3.3 Hủy đơn đã thanh toán

Khách chỉ được hủy trước khi nhà sách xác nhận. Nhân viên có thể hủy trong các trạng thái chưa giao được cho phép. Nếu tiền đã được cổng xác nhận nhưng đơn bị hủy, đơn và giao dịch thanh toán đều chuyển `CAN_HOAN`; khách được thông báo, Quản lý được thông báo để đối soát. Không ghi doanh thu và không tạo hóa đơn cho đơn đã hủy.

**Giới hạn:** mã nguồn ghi nhận `CAN_HOAN` và thông báo xử lý; chưa tích hợp lệnh hoàn tiền tự động qua cổng thanh toán. Nhân viên cần xử lý hoàn tiền/đối soát bên ngoài cổng, rồi cập nhật nghiệp vụ theo quy trình thực tế.

### 3.4 Điểm khác so với bảng trạng thái trong sổ tay

Sổ tay trang 4 ghi đơn COD bắt đầu ở `DA_XAC_NHAN`. Bản hiện tại bắt đầu COD ở `CHO_XAC_NHAN` để phù hợp yêu cầu cụ thể của người dùng: nhà sách phải xác nhận đơn trước, và khách có quyền hủy khi chưa được xác nhận. Đây là khác biệt có chủ ý, cần được giảng viên đồng ý. `DANG_CHUAN_BI` cũng là trạng thái trung gian được thêm để thể hiện rõ bước chuẩn bị hàng giữa xác nhận và giao hàng.

## 4. Thanh toán trực tuyến

- Backend tạo giao dịch từ số tiền đã tính ở server, không lấy số tiền do trình duyệt gửi.
- Callback ZaloPay kiểm tra chữ ký HMAC; callback lặp được xử lý idempotent.
- Có API truy vấn lại kết quả khi callback bị thất lạc.
- Không có nút để khách tự xác nhận “đã thanh toán”.
- Không yêu cầu khách nhập số thẻ, số tài khoản, mật khẩu ngân hàng hoặc OTP vào BookNest.
- `POST /api/payments/demo` bị vô hiệu hóa và trả HTTP 410.

**Chưa đạt kiểm chứng vận hành:** khóa sandbox `ZLP_APP_ID`, `ZLP_KEY1`, `ZLP_KEY2` chưa được cung cấp; vì vậy chưa thể tạo giao dịch thật trong sandbox, nhận callback/query thật. Giao diện hiện hiển thị `order_url` và payload `qr_code` do cổng trả về; chưa render payload thành ảnh QR. Chưa nhận tiền thật và chưa có API hoàn tiền tự động.

## 5. Đối chiếu nghiệp vụ với sổ tay

Trạng thái dưới đây là đánh giá từ mã nguồn và các kiểm tra đã chạy, không phải xác nhận mọi giao dịch đã chạy thành công trên MySQL.

| Nhóm yêu cầu | Kết quả hiện tại | Nhận xét |
|---|---|---|
| BM1 – Phiếu nhập sách | Một phần | Có kiểm tra số lượng nhập tối thiểu, tồn trước nhập và lưu phiếu; chưa chạy transaction trên MySQL. Xem thêm M4/M10. |
| BM2 – Hóa đơn | Một phần | Có tính giá 105%, giảm giá, tồn tối thiểu, nợ, sửa hóa đơn theo hướng giảm số lượng; chưa kiểm tra concurrency/transaction trên DB thật. |
| BM3 – Thu tiền nợ | Một phần | Có lọc khách còn nợ và kiểm tra số thu; trường hợp QĐ3 tắt và thu vượt nợ cần chốt M5. |
| BM4 – Trả/đổi sách | Một phần | Có đối chiếu hóa đơn gốc, hạn trả, số lượng, phí hao mòn và cấn trừ; phạm vi đổi sách và sách hư cần chốt M2/M10/L12/L13. |
| BM5 – Thẻ thành viên | Một phần | Có 3 hạng, tháng/năm và tính phí/hạn; thiếu lịch sử gia hạn/nâng hạng/thu phí theo L7. |
| BM6 – Khuyến mãi | Đạt ở mức kiểm tra mã nguồn | Có min/max hóa đơn, giảm % có trần hoặc số tiền cố định (chọn một), có/không tặng sách. Phạm vi là toàn hóa đơn, không chọn từng đầu sách đúng QĐ6. Gift-only và chi tiết sách tặng là phần mở rộng cần giảng viên chốt. |
| BM7 – Sách giảm giá | Một phần | Có mức hư hỏng và giới hạn 50 quyển; công thức Chương 4 được chọn tạm thời; việc trừ kho xung đột QĐ10 (M1/M3). |
| BM8 – Tra cứu sách | Một phần | Có tìm kiếm và vị trí kệ; cần đo thời gian tìm kiếm với 100.000 đầu sách. |
| BM9 – Tra cứu khách | Một phần | Có tìm theo mã/tên/SĐT và lịch sử; khách bị giới hạn vào hồ sơ của mình; chưa chạy kiểm tra API trên DB thật. |
| BM10 – Báo cáo tồn kho | Một phần | Có tính nhập, trả, bán, tặng; còn phụ thuộc cách xử lý sách giảm giá/xuất hủy M3 và đối soát SQL. |
| BM11 – Báo cáo công nợ | Một phần | Có bán chịu, thu tiền và cấn trừ; cần đối chiếu tổng với `KHACHHANG.TienNo` trên DB. |
| BM12.1/12.2 – Doanh thu | Một phần | Có phân bổ giảm giá theo dòng để đồng nhất doanh thu ngày/sách; chưa chạy Q3 hoặc kiểm tra với dữ liệu lớn. |
| Thay đổi quy định | Một phần | Có map tham số `THAMSO` và kiểm tra dữ liệu; cần thử cập nhật một tham số đơn lẻ trên DB thật. |
| Phân quyền | Đạt ở mức mã nguồn | Backend có kiểm tra vai trò ở API, giao diện theo vai trò; cần chạy các ca P1–P3, X1–X3 trên DB thật. |
| Quy tắc xóa | Một phần | Có một số kiểm tra xóa khách/sách và quyền; cần chạy đầy đủ các ca X1–X3 với khóa ngoại DB. |
| Đặt hàng và thông báo | Đạt ở mức kiểm thử logic | Đã có luồng đơn riêng, tách hộp thư và ba bước tiến độ; chưa test E2E trên MySQL/ZaloPay. |

## 6. Các điểm mâu thuẫn/thiếu trong sổ tay cần chốt với giảng viên

Các quyết định kỹ thuật hiện tại chỉ là giả định triển khai cho bản demo, không thay thế xác nhận của GVHD.

| Mã | Vấn đề | Hiện trạng / việc còn lại |
|---|---|---|
| M1 | Công thức giảm sách hư hỏng mâu thuẫn giữa Chương 2 và Chương 4 | Tạm theo Chương 4: giá sau giảm = giá bán × (1 − tỷ lệ giảm). Cần GVHD chốt. |
| M2 | Có nghiệp vụ đổi sách hay chỉ trả sách | Code còn luồng đổi; mô tả thiết kế bảng thiên về chỉ trả. Cần chốt phạm vi. |
| M3 | BM7 trừ tồn nhưng QĐ10 không nêu dòng trừ sách giảm giá | Code có trừ kho cho danh sách giảm giá; cần xác định đây là xuất hủy hay bán hạ giá và điều chỉnh công thức tồn. |
| M4 | Nhà cung cấp bị bỏ khỏi mô hình rút gọn nhưng BM1 yêu cầu | Đã có bảng `NHACUNGCAP`; cần đối chiếu cách lưu mã NCC trên phiếu nhập và dữ liệu mẫu. |
| M5 | Khi tắt QĐ3 có cho thu vượt nợ/ghi số âm hay không | Chưa có quyết định nghiệp vụ thống nhất; phải chốt cách xử lý số tiền thu dư. |
| M6 | Thuật toán thay đổi quy định | Có kiểm tra tham số và lưu trạng thái; cần test cập nhật một tham số đơn lẻ trên CSDL thật. |
| M7 | Doanh thu ngày và theo sách có thể lệch vì giảm hóa đơn | Code phân bổ giảm giá theo tỷ trọng từng dòng; cần đối chiếu Q1–Q3 trên CSDL. |
| M8 | Trả hàng từ hóa đơn đã giảm giá | Code tính hoàn theo giá trị sau phân bổ giảm; cần test với chứng từ có ưu đãi thực. |
| M9 | Cộng dồn thẻ và khuyến mãi | Bản hiện tại chọn mức giảm có lợi hơn, không cộng dồn; cần GVHD xác nhận. |
| M10 | Tiêu chuẩn nhận trả sách, đặc biệt hư hỏng nặng | Code hiện hỗ trợ trạng thái nguyên vẹn/hư nhẹ; trường hợp hư nặng và lỗi do nhà sách cần định nghĩa rõ. |
| M11 | MySQL Server hay TiDB Cloud | Code dùng mysql2; chưa chạy xác nhận trên TiDB. Cần kiểm tra phiên bản, TLS, CHECK, khóa ngoại và cú pháp. |
| M12 | Thiếu bảng tài khoản và vị trí kệ trong thiết kế gốc | Đã bổ sung bảng `NGUOIDUNG`, trạng thái cá nhân, phiên và cột `ViTriKe`; đây là phần hỗ trợ hệ thống. |
| M13 | Doanh thu có trừ hàng trả? Phí thẻ có tính doanh thu? | Chưa có quyết định kế toán thống nhất; cần chốt công thức báo cáo. |
| L1–L3 | Chi tiết sách tặng, giữ tồn tối thiểu, chương trình chỉ tặng | Đã có cấu hình sách tặng, giữ chỗ/tồn và kiểm tra gift-only ở mức code; cần test thực tế. |
| L4–L6 | Trả sách làm mất điều kiện nhận quà, loại quà, nhiều khuyến mãi đồng thời | Chưa có chính sách thu hồi quà; hiện chỉ hỗ trợ tặng sách và áp dụng một chương trình theo đơn. Cần chốt. |
| L7 | Lịch sử gia hạn/nâng hạng và phí thành viên | Chưa có đầy đủ bảng lịch sử riêng. |
| L8 | Khách vãng lai không có số điện thoại | Chưa hỗ trợ luồng khách vãng lai cho hóa đơn/đơn trực tuyến. |
| L9 | Hủy/sửa phiếu nhập và chứng từ sai | Có sửa hóa đơn theo giới hạn nhưng chưa có quy trình phiếu đảo cho mọi chứng từ. |
| L10 | Sách nhà cung cấp tặng, đơn giá nhập 0 | Chưa có luồng riêng bảo toàn giá nhập gần nhất khi nhận hàng giá 0; cần bổ sung. |
| L11 | Kiểm kê, sách mất/hỏng ngoài BM7 | Chưa có phiếu điều chỉnh kho có người duyệt. |
| L12–L13 | Sách trả hư và lỗi do nhà sách | Chưa có kho cách ly hàng hỏng và phân loại trách nhiệm để quyết định hoàn 100% hay trừ hao mòn. |
| L14 | Trả sách có giảm tổng tiền đã mua? | Code có giảm `TongTienDaMua` theo giá trị trả được chấp nhận; cần đối chiếu số liệu DB. |

## 7. Lưu ý đối chiếu SQL trong sổ tay

- Sổ tay trang 13, Q8 tính giữ chỗ từ trạng thái `CHO_THANH_TOAN`, `DA_XAC_NHAN`, `DANG_GIAO`. Vì dự án có thêm trạng thái `DANG_CHUAN_BI`, câu SQL Q8 phải thêm trạng thái này vào danh sách đang giữ chỗ. Nếu bỏ sót, kết quả đối soát sẽ báo `SoLuongGiuCho` lệch dù đơn đang chuẩn bị đúng.
- Q1–Q10 cần trả về 0 dòng lỗi trên CSDL test sạch; Q11 là danh sách giao dịch `CAN_HOAN`/`CAN_DOI_SOAT` cần xử lý. Chưa chạy được các câu này trong môi trường kiểm tra.
- Sổ tay phần 6 nêu TiDB có khác biệt tương thích MySQL và cần kiểm tra CHECK, FK, TLS, múi giờ. Chưa đủ cơ sở tuyên bố dự án đã tương thích TiDB hoàn toàn.

## 8. Cách tự kiểm tra sau khi tải ZIP

1. Cài Node.js phiên bản 20.12 trở lên và MySQL 8.0.
2. Chạy toàn bộ `database/booknest.sql` trong MySQL Workbench.
3. Sao chép `.env.example` thành `.env`, điền kết nối MySQL. Không đưa mật khẩu hoặc khóa cổng thanh toán lên GitHub.
4. Chạy `npm install`, sau đó `npm run check`, cuối cùng `npm start`.
5. Chạy lần lượt các ca trong `TEST_CASES.md`; ưu tiên hai tài khoản khách hàng A/B, đơn COD, đơn online sandbox, hủy đơn, trả sách và báo cáo.
6. Chạy các truy vấn Q1–Q11 ở Chương 9 của sổ tay. Chỉ khi các truy vấn đối soát đạt và các ca O1–O12 đã chạy thật mới có thể đánh giá gần đủ yêu cầu.

## 9. Kết luận cuối

Bản ZIP đã được rà soát và sửa tiếp ở phần thông báo, trạng thái đơn hàng, giữ chỗ kho và hủy/hoàn tiền. **Các lỗi người dùng phản ánh về việc thông báo dùng chung và thiếu quy trình đơn ba bước đã được xử lý ở mã nguồn và có kiểm thử logic.** Tuy nhiên, toàn bộ dự án vẫn ở trạng thái **sẵn sàng để người dùng cài và kiểm thử tiếp, chưa được chứng nhận đạt 100%** do thiếu kiểm thử MySQL/TiDB/ZaloPay thật và còn các quyết định cần giảng viên chốt.
