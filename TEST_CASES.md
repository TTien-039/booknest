# Danh sách kiểm tra trước khi nộp

Chạy trên CSDL thử nghiệm, không chạy trên dữ liệu đang dùng. Trước tiên chạy `npm run check`, sau đó thực hiện các ca dưới đây trên trình duyệt.

| Tài khoản demo | Mật khẩu | Vai trò |
|---|---|---|
| `manager` | `ql123456` | Quản lý |
| `kho` | `kho123456` | Thủ kho |
| `thungan` | `tn123456` | Thu ngân |
| `kh001` | `kh123456` | Khách hàng |
| `giamdoc` | `gd123456` | Giám đốc |

## A. Khởi tạo và tài khoản

| Mã | Thao tác | Kết quả mong đợi |
|---|---|---|
| A1 | CSDL mới, đăng nhập `thungan` trước | Báo Quản lý cần đăng nhập một lần trước |
| A2 | CSDL mới, đăng nhập `manager` | Vào được Tổng quan, có 50 đầu sách |
| A3 | Đăng ký khách hàng mới | Vào ngay trang Tra cứu sách |
| A4 | Quản lý tạo tài khoản trùng tên đăng nhập | Bị từ chối, có thông báo rõ |
| A5 | Tạo bộ phận mới, cấp quyền Lập phiếu thu, đăng nhập và lập phiếu | Lưu được; quyền không được cấp thì bị từ chối |
| A6 | Xóa một tài khoản rồi khởi động lại máy chủ | Tài khoản không xuất hiện lại |

## B. Nghiệp vụ tại cửa hàng

| Mã | Thao tác | Kết quả mong đợi |
|---|---|---|
| B1 | Nhập sách với giá 50.000 | Lưu được, tồn kho tăng |
| B2 | Nhập ít hơn số lượng tối thiểu hoặc sách tồn vượt ngưỡng | Bị từ chối |
| B3 | Lập hóa đơn cho khách có thẻ và chương trình khuyến mãi | Chỉ áp dụng một ưu đãi tốt nhất |
| B3a | Thu ngân gõ SĐT, tên không dấu hoặc mã khách ở màn hình bán sách | Hiện khách phù hợp; chọn xong hiện công nợ |
| B3b | Gõ SĐT chưa có, bấm “＋ Thêm khách mới”, nhập họ tên rồi lưu | Khách được chọn ngay, sách đang nhập còn nguyên; SĐT trùng bị từ chối |
| B4 | Bán làm tồn còn dưới mức tối thiểu | Bị từ chối |
| B5 | Thu tiền vượt số nợ | Bị từ chối |
| B6 | Trả/đổi sách trong 7 ngày | Cập nhật tồn, công nợ và lịch sử trả |
| B6c | Gõ mã hóa đơn, tên không dấu hoặc SĐT khách ở màn hình trả sách | Hiện hóa đơn phù hợp, mới nhất trước; chọn xong hiện khách, ngày mua và sách trên hóa đơn |
| B6d | Gõ tên không dấu, mã sách hoặc tác giả ở phiếu nhập, hóa đơn, sách giảm giá, ưu đãi theo sách, sách tặng kèm | Hiện sách phù hợp kèm tồn kho; gõ mà không chọn thì không lưu được |
| B6e | Gõ SĐT, tên hoặc mã khách ở phiếu thu, thẻ thành viên, tạo tài khoản khách | Hiện khách phù hợp; phiếu thu chỉ hiện khách còn nợ |
| B6a | Đổi thời hạn trả sách ở Thay đổi quy định rồi trả sách | Áp dụng đúng số ngày mới ở quầy và phía khách |
| B6b | Thủ kho mở Danh mục sách | Chỉ xem, không có nút Thêm/Sửa/Xóa (QĐ8) |
| B7 | Tạo khuyến mãi hóa đơn không tặng sách và có tặng sách | Cả hai đều lưu được |
| B8 | Hai người mở sẵn trang, cùng lưu hai giao dịch khác nhau | Cả hai giao dịch đều còn |

## O. Đơn hàng trực tuyến

| Mã | Thao tác | Kết quả mong đợi |
|---|---|---|
| O1 | Khách thêm sách vào giỏ, đổi số lượng | Số lượng được giữ sau khi tải lại trang |
| O2 | Đặt quá số lượng có thể đặt | Bị từ chối |
| O3 | Đặt đơn tiền mặt khi nhận sách | Đơn Chờ xác nhận, sách được giữ chỗ |
| O4 | Khách hủy khi chưa xác nhận | Đơn hủy, trả lại số lượng giữ chỗ |
| O5 | Khách hủy sau khi đã xác nhận | Bị từ chối |
| O6 | Thu ngân xác nhận → Kho chuẩn bị → Thu ngân giao | Trạng thái đi đúng thứ tự, không nhảy bước |
| O7 | Hoàn tất đơn tiền mặt nhưng chưa xác nhận thu tiền | Bị từ chối |
| O8 | Hoàn tất đơn sau khi thu tiền | Có hóa đơn, tồn kho giảm |
| O9 | Đặt đơn chuyển khoản khi chưa có khóa ZaloPay | Hiện QR DEMO, đơn vẫn chờ thanh toán |
| O10 | Để đơn chuyển khoản quá hạn thanh toán | Đơn tự hủy trong khoảng 1 phút, trả lại giữ chỗ |
| O11 | Khách gửi yêu cầu trả, Thu ngân tiếp nhận và lập phiếu trả | Lập được phiếu trả cho đơn trực tuyến |
| O12 | Thanh toán bằng ZaloPay sandbox (cần khóa sandbox) | Đơn chuyển sang đã thanh toán sau callback hoặc truy vấn |

## C. Báo cáo, dữ liệu, thông báo

| Mã | Thao tác | Kết quả mong đợi |
|---|---|---|
| C1 | Báo cáo doanh thu có nhiều hóa đơn trong một ngày | Mỗi ngày một dòng |
| C2 | Thông báo của hai tài khoản khác nhau | Không nhìn thấy của nhau |
| C3 | Sao lưu, lập thêm hóa đơn, phục hồi từ tệp | Dữ liệu về đúng thời điểm sao lưu, tài khoản đăng nhập giữ nguyên |
| C4 | Khôi phục dữ liệu mẫu | Dữ liệu về ban đầu, tài khoản đăng nhập giữ nguyên |
| C5 | Tắt MySQL rồi bấm lưu | Báo lỗi, máy chủ không dừng; bật lại MySQL thì lưu được |

## D. Thêm – Sửa – Xóa

| Mã | Thao tác | Kết quả mong đợi |
|---|---|---|
| D1 | Bấm Sửa ở bất kỳ phiếu hoặc danh mục nào | Ô mã (khóa chính) chỉ đọc, các ô còn lại sửa được |
| D2 | Xóa nhà cung cấp đã có phiếu nhập | Bị chặn, hiện mã phiếu nhập đang tham chiếu |
| D3 | Thêm nhà cung cấp mới rồi xóa | Dòng biến mất khỏi bảng `NHACUNGCAP` |
| D4 | Xóa khách hàng đã có hóa đơn hoặc tài khoản | Bị chặn, hiện hóa đơn / tài khoản đang tham chiếu |
| D5 | Sửa số lượng rồi xóa phiếu nhập | Tồn kho tăng/giảm theo chênh lệch, sau khi xóa về như trước khi lập |
| D6 | Xóa hóa đơn đã có phiếu trả | Bị chặn; xóa phiếu trả trước thì xóa được |
| D7 | Xóa hóa đơn nợ đã được thu tiền | Bị chặn, yêu cầu xóa phiếu thu trước |
| D8 | Xóa phiếu thu | Công nợ khách tăng lại đúng số đã thu |
| D9 | Thẻ thành viên: gõ khách chưa có, bấm “＋ Thêm khách mới” | Khách được lưu và chọn sẵn, đăng ký thẻ được ngay |
| D10 | Sửa hóa đơn: gõ tên/SĐT chưa có vào ô Khách hàng | Hiện nút sửa tên/SĐT khách hiện tại và nút thêm khách mới; lưu xong quay lại đúng biểu mẫu đang sửa |
| D11 | Đổi ô Tháng hoặc ô Năm ở báo cáo tồn kho, công nợ, doanh thu | Bảng đổi theo ngay, không cần bấm “Xem báo cáo”; tháng trước khi có dữ liệu hoặc chưa tới chỉ hiện thông báo, không hiện số |
| D12 | Quản lý đổi phí thẻ, mức giảm tối đa, hóa đơn tối thiểu của thẻ (QĐ5) | Thẻ đăng ký sau đó tính theo phí và mức giảm mới; thẻ cũ giữ mức đã đăng ký |
| D13 | Thêm sách mã mới nhưng trùng tên, tác giả, nhà xuất bản (khác chữ hoa/thường) | Bị chặn, báo mã sách đã có |
| D14 | Thêm hoặc sửa khuyến mãi trùng cả tên lẫn thời gian | Bị chặn, báo mã chương trình đã có |
| D15 | Lập hoặc sửa phiếu nhập, hóa đơn có một sách ở hai dòng | Bị chặn, yêu cầu gộp số lượng |
| D16 | Nhập sách, bán, rồi giảm số lượng hoặc xóa phiếu nhập làm tồn âm | Bị chặn, báo tồn còn lại và mã phiếu đã xuất |
| D17 | Giảm phiếu nhập làm tồn sau bán của hóa đơn cũ thấp hơn mức tối thiểu | Bị chặn, báo ngày và hóa đơn liên quan |
| D18 | Dời ngày phiếu nhập ra sau ngày đã bán, hoặc dời hóa đơn về trước ngày nhập | Bị chặn vì tồn kho tại ngày bán bị âm |
| D19 | Dời ngày phiếu thu về trước ngày phát sinh nợ | Bị chặn vì công nợ tại ngày đó bị âm |
| D20 | Sửa mức giảm hoặc thời gian của khuyến mãi đã dùng ở hóa đơn | Bị chặn; đổi tên và gia hạn vẫn được |
| D21 | Sửa ngày thẻ thành viên chồng lên thẻ khác của cùng khách | Bị chặn, báo mã thẻ bị trùng thời hạn |

## E. Tra cứu

| Mã | Thao tác | Kết quả mong đợi |
|---|---|---|
| E1 | Tra cứu sách, bấm “Xem chi tiết” | Hiện tổng nhập, bán, tặng, trả và từng lần nhập xuất kèm tồn sau đó; dòng mới nhất bằng tồn hiện tại |
| E2 | Tra cứu khách hàng, bấm “Xem chi tiết” | Hiện lịch sử mua, công nợ kèm nợ còn lại sau mỗi lần, trả sách, thẻ và đơn trực tuyến |
| E3 | Mở hóa đơn từ hồ sơ khách rồi bấm Đóng | Quay lại đúng hồ sơ khách đang xem |
| E4 | Xem hóa đơn đã có phiếu trả hoặc sách tặng | Hiện số đã trả, phiếu trả, sách tặng và ưu đãi áp dụng |
| E5 | Lọc hóa đơn theo ngày, sách, đã trả đủ hay chưa lúc mua, loại | Chỉ hiện hóa đơn phù hợp; “Xóa bộ lọc” hiện lại tất cả |
| E6 | Tìm “nguyen” không dấu | Vẫn ra khách họ Nguyễn |
| E7 | Tìm phiếu nhập theo mã, nhà cung cấp, sách, ngày; bấm tên nhà cung cấp | Hiện phiếu phù hợp; hiện các lần đã nhập từ nhà cung cấp đó |
| E8 | Khách hàng xem chi tiết sách | Không thấy giá nhập và lịch sử kho |

## F. In, xuất tệp và biểu mẫu

| Mã | Thao tác | Kết quả mong đợi |
|---|---|---|
| F1 | Lọc ở màn hình tra cứu rồi bấm “In danh sách” | Bản in chỉ có tiêu đề, điều kiện lọc và đủ mọi dòng đang lọc, không dính menu và nút bấm |
| F2 | Bấm “Xuất Excel” ở danh sách, tra cứu hoặc báo cáo | Tải tệp .xlsx; số tiền, số lượng, ngày là kiểu số/ngày; số điện thoại giữ số 0 đầu |
| F3 | Bấm “In phiếu” ở từng dòng phiếu | Hiện biểu mẫu BM1–BM7 đủ các ô, in hoặc xuất Excel được |
| F4 | Lập phiếu trả sách cho hóa đơn nhiều sách | Hiện sẵn mọi sách trên hóa đơn; một phiếu trả được nhiều sách, phí hao mòn tính theo từng dòng |
| F5 | Lập phiếu sách giảm giá nhiều sách có chọn khách | Lưu đủ các dòng và khách hàng; sách lặp bị chặn |
| F6 | Sửa, xóa phiếu trả hoặc phiếu giảm giá nhiều sách | Tồn kho, công nợ và số đã trả trên hóa đơn được tính lại đúng |
| F7 | Xóa khách hàng đang có trên phiếu sách giảm giá | Bị chặn, báo mã phiếu |
| F8 | Xem, sửa, in phiếu cũ chỉ có một sách | Vẫn dùng được như trước |
