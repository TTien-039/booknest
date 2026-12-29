'use strict';
// Sửa và xóa các đối tượng đã lưu (phiếu, danh mục, tài khoản).
// - Khóa chính không bao giờ được sửa: mã lấy từ đường dẫn, mã trong dữ liệu gửi lên bị bỏ qua.
// - Xóa là xóa thật bằng DELETE; trước khi xóa phải kiểm tra khóa ngoại đang tham chiếu tới bản ghi.
// - Sửa hoặc xóa phiếu phải hoàn lại đúng tồn kho, công nợ và tổng mua mà phiếu đó đã tạo ra.

// Số quyển của một dòng phiếu sách giảm giá đã được khách đặt mua; đơn đã hủy không tính nên tự trả lại số lượng.
function markdownSold(state, slipId, bookId) {
  return (state.orders || []).filter(order => order.status !== 'DA_HUY')
    .flatMap(order => order.items || []).filter(item => item.slipId === slipId && item.bookId === bookId)
    .reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
}

module.exports = function createRecords(helpers) {
  const { validationError, toMoney, toInteger, dateOnly, calculateInvoiceBenefitServer } = helpers;
  const conflict = message => validationError(message, 409);

  // owned: bảng chi tiết xóa cùng bản ghi cha. derived: nhật ký/báo cáo do hệ thống tự tính lại từ phiếu gốc.
  // soft: cột tham chiếu nhưng chưa khai báo khóa ngoại trong CSDL.
  const TYPES = {
    imports: { label:'phiếu nhập', list:'importReceipts', table:'PHIEUNHAP', pk:'MaPhieuNhap', owned:[['CHITIETPHIEUNHAP','MaPhieuNhap']] },
    invoices: { label:'hóa đơn', list:'invoices', table:'HOADON', pk:'MaHoaDon', owned:[['CHITIETHOADON','MaHoaDon']] },
    receipts: { label:'phiếu thu', list:'receipts', table:'PHIEUTHUTIEN', pk:'MaPhieuThu' },
    returns: { label:'phiếu trả sách', list:'returns', table:'PHIEUTRASACH', pk:'MaPhieuTra', owned:[['CHITIETPHIEUTRASACH','MaPhieuTra']] },
    // Thẻ là các cột của KHACHHANG (MaTheTV...), nên xóa thẻ là đưa các cột đó về NULL khi đồng bộ.
    memberships: { label:'thẻ thành viên', list:'memberships' },
    markdowns: { label:'phiếu sách giảm giá', list:'markdowns', table:'DANHSACHSACHGIAMGIA', pk:'MaDanhSachGiamGia', owned:[['CHITIETDANHSACHGIAMGIA','MaDanhSachGiamGia']] },
    promotions: { label:'chương trình khuyến mãi', list:'promotions', table:'CHUONGTRINHKHUYENMAI', pk:'MaChuongTrinh', owned:[['CHITIETSACHTANG','MaChuongTrinh']] },
    suppliers: { label:'nhà cung cấp', list:'suppliers', table:'NHACUNGCAP', pk:'MaNhaCungCap' },
    customers: { label:'khách hàng', list:'customers', table:'KHACHHANG', pk:'MaKhachHang', derived:[['BAOCAOCONGNO','MaKhachHang'],['NHATKYCONGNO','MaKhachHang']] },
    books: { label:'sách', list:'books', table:'SACH', pk:'MaSach', derived:[['BAOCAOTONKHO','MaSach'],['NHATKYKHO','MaSach']], after:[['CHITIETTACGIA','MaDauSach'],['DAUSACH','MaDauSach']] },
    authors: { label:'tác giả', reference:'authors', table:'TACGIA', pk:'MaTacGia' },
    categories: { label:'thể loại', reference:'categories', table:'THELOAI', pk:'MaTheLoai' },
    publishers: { label:'nhà xuất bản', reference:'publishers', table:'NHAXUATBAN', pk:'MaNhaXuatBan' },
    users: { label:'tài khoản', table:'NGUOIDUNG', pk:'MaNguoiDung', soft:[['YEUCAUTRASACH','MaNguoiDungKhach']], owned:[['TINNHANHOTRO','MaNguoiDungKhach']] },
    orders: { label:'đơn hàng', list:'orders', table:'DONHANG', pk:'MaDonHang', soft:[['YEUCAUTRASACH','MaDonHang']], owned:[['CHITIETDONHANG','MaDonHang'],['THANHTOAN','MaDonHang']] },
    returnRequests: { label:'yêu cầu trả sách', table:'YEUCAUTRASACH', pk:'MaYeuCau' }
  };

  // Tên gọi và cột mã dùng để báo cho người dùng biết bản ghi nào đang tham chiếu.
  const REFERENCE_NAMES = {
    CHITIETPHIEUNHAP:['phiếu nhập','MaPhieuNhap'], PHIEUNHAP:['phiếu nhập','MaPhieuNhap'],
    CHITIETHOADON:['hóa đơn','MaHoaDon'], HOADON:['hóa đơn','MaHoaDon'],
    CHITIETDONHANG:['đơn hàng trực tuyến','MaDonHang'], DONHANG:['đơn hàng trực tuyến','MaDonHang'],
    CHITIETSACHTANG:['chương trình khuyến mãi có tặng sách','MaChuongTrinh'],
    PHIEUTHUTIEN:['phiếu thu','MaPhieuThu'],
    CHITIETPHIEUTRASACH:['phiếu trả sách','MaPhieuTra'], PHIEUTRASACH:['phiếu trả sách','MaPhieuTra'],
    CHITIETDANHSACHGIAMGIA:['phiếu sách giảm giá','MaDanhSachGiamGia'], DANHSACHSACHGIAMGIA:['phiếu sách giảm giá','MaDanhSachGiamGia'],
    DAUSACH:['đầu sách','MaDauSach'], CHITIETTACGIA:['đầu sách','MaDauSach'], SACH:['sách','MaSach'],
    NGUOIDUNG:['tài khoản đăng nhập','TaiKhoan'], YEUCAUTRASACH:['yêu cầu trả sách','MaYeuCau'],
    THANHTOAN:['giao dịch thanh toán','MaGiaoDichNgoai'], THANHTOAN_ONLINE:['giao dịch thanh toán','MaThanhToan'],
    KHACHHANG:['khách hàng','MaKhachHang']
  };

  // Hỏi chính cơ sở dữ liệu xem bảng nào có khóa ngoại trỏ tới bản ghi này và còn dòng nào đang dùng.
  async function findReferences(connection, type, id) {
    const config = TYPES[type];
    if (!config.table) return [];
    const [foreignKeys] = await connection.execute(
      `SELECT k.TABLE_NAME AS tableName, k.COLUMN_NAME AS columnName, r.DELETE_RULE AS deleteRule
         FROM information_schema.KEY_COLUMN_USAGE k
         JOIN information_schema.REFERENTIAL_CONSTRAINTS r
           ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
        WHERE k.REFERENCED_TABLE_SCHEMA=DATABASE() AND LOWER(k.REFERENCED_TABLE_NAME)=LOWER(?) AND LOWER(k.REFERENCED_COLUMN_NAME)=LOWER(?)`,
      [config.table, config.pk]
    );
    const skipped = new Set([...(config.owned || []), ...(config.derived || [])].map(([table]) => table));
    const columns = [
      ...foreignKeys.filter(key => key.deleteRule !== 'CASCADE').map(key => [String(key.tableName).toUpperCase(), key.columnName]),
      ...(config.soft || [])
    ].filter(([table]) => !skipped.has(table));
    const found = new Map();
    for (const [table, column] of columns) {
      const [label, idColumn] = REFERENCE_NAMES[table] || [table, column];
      const [rows] = await connection.execute(`SELECT DISTINCT ${idColumn} AS id FROM ${table} WHERE ${column}=? ORDER BY ${idColumn}`, [id]);
      if (rows.length) found.set(label, new Set([...(found.get(label) || []), ...rows.map(row => String(row.id))]));
    }
    return [...found].map(([label, ids]) => ({ label, ids:[...ids] }));
  }

  function referenceMessage(type, id, references) {
    const parts = references.map(({ label, ids }) => `${ids.length} ${label} (${ids.slice(0, 3).join(', ')}${ids.length > 3 ? ', …' : ''})`);
    return `Không thể xóa ${TYPES[type].label} ${id} vì đang được tham chiếu bởi: ${parts.join('; ')}. Hãy xử lý các dữ liệu đó trước.`;
  }

  // Chạy DELETE thật: chi tiết trước, bản ghi chính sau. Khóa ngoại của MySQL là lớp chặn cuối cùng.
  async function deleteRows(connection, type, id) {
    const config = TYPES[type];
    if (!config.table) return;
    for (const [table, column] of [...(config.owned || []), ...(config.derived || [])]) await connection.execute(`DELETE FROM ${table} WHERE ${column}=?`, [id]);
    await connection.execute(`DELETE FROM ${config.table} WHERE ${config.pk}=?`, [id]);
    for (const [table, column] of config.after || []) await connection.execute(`DELETE FROM ${table} WHERE ${column}=?`, [id]);
  }

  // Phiếu nhiều sách ghi ở items; phiếu cũ một sách ghi thẳng trên phiếu và vẫn được giữ nguyên dạng đó.
  const slipLines = record => Array.isArray(record.items) && record.items.length ? record.items : [record];
  const LINE_FIELDS = ['bookId', 'qty', 'condition', 'damage', 'discountRate', 'finalUnitPrice', 'newBookId', 'newQty'];
  function requestedLines(record, data) {
    const lines = Array.isArray(data.items) ? data.items : slipLines(record).map(line => ({ ...line, ...data, bookId:line.bookId }));
    if (!Array.isArray(data.items) && slipLines(record).length > 1) validationError('Phiếu có nhiều sách; hãy gửi đủ danh sách sách của phiếu.');
    if (!lines.length) validationError('Phiếu phải có ít nhất một sách.');
    const ids = lines.map(line => String(line.bookId || ''));
    const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
    if (repeated) conflict(`Sách ${repeated} bị lặp ở hai dòng; hãy gộp số lượng vào một dòng.`);
    return lines;
  }
  function storeLines(record, data, lines) {
    if (!Array.isArray(data.items) && !record.items) { Object.assign(record, lines[0]); return; }
    for (const field of LINE_FIELDS) delete record[field];
    record.items = lines;
  }
  const byId = (rows, id) => (rows || []).find(item => String(item.id) === String(id));
  function listOf(state, type) {
    const config = TYPES[type];
    if (config.reference) return state.bookReferences?.[config.reference] || [];
    return config.list ? (state[config.list] = state[config.list] || []) : [];
  }
  function requireRecord(state, type, id) {
    const record = byId(listOf(state, type), id);
    if (!record) validationError(`Không tìm thấy ${TYPES[type].label} ${id}. Có thể bản ghi vừa bị người khác xóa.`, 404);
    return record;
  }
  function removeFromState(state, type, id) {
    const config = TYPES[type], keep = item => String(item.id) !== String(id);
    if (config.reference) state.bookReferences[config.reference] = state.bookReferences[config.reference].filter(keep);
    else if (config.list) state[config.list] = (state[config.list] || []).filter(keep);
  }

  function requireDate(value, label = 'Ngày') {
    const text = String(value || '').slice(0, 10), time = Date.parse(`${text}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text) validationError(`${label} không hợp lệ.`);
    return text;
  }
  function requireInteger(value, label, min = 1, max = Infinity) {
    const number = Number(value);
    if (value === '' || value === null || !Number.isInteger(number) || number < min || number > max) validationError(`${label} phải là số nguyên từ ${min}${max === Infinity ? ' trở lên' : ` đến ${max}`}.`);
    return number;
  }
  function requireMoney(value, label, min = 0) {
    const number = Number(value);
    if (value === '' || value === null || value === undefined || !Number.isInteger(number) || number < min) validationError(`${label} phải là số tiền nguyên từ ${min.toLocaleString('vi-VN')} đồng trở lên.`);
    return number;
  }
  function requireText(value, label, max) {
    const text = String(value || '').trim();
    if (!text || text.length > max) validationError(`${label} không được để trống và tối đa ${max} ký tự.`);
    return text;
  }
  function addMonths(date, months) {
    const [year, month, day] = date.split('-').map(Number);
    const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
  }

  // Đặt lại lượng xuất/nhập kho mà một phiếu tạo ra; tồn kho đổi đúng bằng phần chênh lệch.
  function setStockMoves(state, ref, type, date, quantities) {
    const moves = state.inventoryMoves = state.inventoryMoves || [];
    const mine = move => move.ref === ref && move.type === type;
    const previous = new Map();
    let position = moves.findIndex(mine);
    if (position < 0) position = moves.length;
    for (const move of moves) if (mine(move)) previous.set(move.bookId, (previous.get(move.bookId) || 0) + toInteger(move.qty));
    for (const bookId of new Set([...previous.keys(), ...quantities.keys()])) {
      const delta = (quantities.get(bookId) || 0) - (previous.get(bookId) || 0);
      if (!delta) continue;
      const book = byId(state.books, bookId);
      if (!book) validationError(`Không tìm thấy sách ${bookId}.`);
      const stock = toInteger(book.stock) + delta;
      if (delta < 0 && stock < toInteger(book.reserved)) {
        const used = [...new Set(moves.filter(move => move.bookId === bookId && toInteger(move.qty) < 0 && move.ref !== ref).map(move => move.ref))].slice(-3);
        const reserved = toInteger(book.reserved) ? ` (đang giữ chỗ ${toInteger(book.reserved)})` : '';
        conflict(`Không thể thực hiện: sách ${bookId} – ${book.name} hiện chỉ còn ${toInteger(book.stock)} quyển${reserved}, không đủ để giảm ${-delta} quyển vì đã được bán hoặc xuất${used.length ? ` ở phiếu ${used.join(', ')}` : ''}. Nếu lưu, tồn kho sẽ bị âm.`);
      }
      book.stock = stock;
    }
    const rest = moves.filter(move => !mine(move));
    rest.splice(Math.min(position, rest.length), 0, ...[...quantities].filter(([, qty]) => qty).map(([bookId, qty]) => ({ date, bookId, qty, type, ref })));
    state.inventoryMoves = rest;
  }

  // Đặt lại khoản công nợ mà một phiếu tạo ra và cập nhật số nợ trước/sau của các phiếu thu lập sau nó.
  function setDebtMove(state, customerId, ref, type, date, amount) {
    const customer = byId(state.customers, customerId);
    if (!customer) validationError(`Không tìm thấy khách hàng ${customerId}.`);
    const moves = state.debtMoves = state.debtMoves || [];
    const mine = move => move.ref === ref && move.type === type && move.customerId === customerId;
    const position = moves.findIndex(mine);
    const previous = moves.filter(mine).reduce((sum, move) => sum + toMoney(move.amount), 0);
    const delta = amount - previous;
    const laterRefs = new Set(position < 0 ? [] : moves.slice(position + 1).filter(move => move.type === 'receipt' && move.customerId === customerId).map(move => move.ref));
    const laterReceipts = (state.receipts || []).filter(receipt => laterRefs.has(receipt.id) && receipt.id !== ref);
    const debt = toMoney(customer.debt) + delta;
    if (debt < 0 || laterReceipts.some(receipt => toMoney(receipt.debtAfter) + delta < 0)) {
      const receipts = (laterReceipts.length ? laterReceipts : (state.receipts || []).filter(receipt => receipt.customerId === customerId)).map(receipt => receipt.id);
      conflict(`Không thể thực hiện: khoản nợ này của khách ${customer.name} đã được thanh toán${receipts.length ? ` ở phiếu thu ${receipts.slice(-3).join(', ')}` : ''}. Hãy xóa hoặc sửa phiếu thu trước.`);
    }
    for (const receipt of laterReceipts) { receipt.debtBefore = toMoney(receipt.debtBefore) + delta; receipt.debtAfter = toMoney(receipt.debtAfter) + delta; }
    customer.debt = debt;
    const rest = moves.filter(move => !mine(move));
    if (amount) rest.splice(position < 0 ? rest.length : Math.min(position, rest.length), 0, { date, customerId, amount, type, ref });
    state.debtMoves = rest;
    return delta;
  }
  function checkDebtLimit(state, customerId, delta) {
    const limit = toMoney(state.settings?.maxDebt ?? 1000000), customer = byId(state.customers, customerId);
    if (delta > 0 && toMoney(customer.debt) > limit) conflict(`Không thể thực hiện: công nợ của khách ${customer.name} sẽ là ${toMoney(customer.debt).toLocaleString('vi-VN')} đồng, vượt mức tối đa ${limit.toLocaleString('vi-VN')} đồng.`);
  }
  function addSpent(state, customerId, amount) {
    const customer = byId(state.customers, customerId);
    customer.totalSpent = Math.max(0, toMoney(customer.totalSpent) + amount);
  }
  const sumByBook = (items, sign = 1) => (items || []).reduce((map, item) => map.set(item.bookId, (map.get(item.bookId) || 0) + sign * toInteger(item.qty)), new Map());

  // Giá nhập của sách lấy theo phiếu nhập gần nhất còn lại.
  function lastImportCost(state, bookId) {
    for (const receipt of [...(state.importReceipts || [])].reverse()) {
      const line = [...(receipt.items || [])].reverse().find(item => item.bookId === bookId);
      if (line) return toMoney(line.unitCost);
    }
    return null;
  }
  function refreshCost(state, before) {
    for (const [bookId, oldCost] of before) {
      const book = byId(state.books, bookId), cost = lastImportCost(state, bookId);
      if (book && cost && cost !== oldCost && (oldCost === null || toMoney(book.costPrice) === oldCost)) book.costPrice = cost;
    }
  }

  function membershipStart(state, record) {
    const current = byId(state.customers, record.customerId)?.membership;
    return dateOnly(record.start || (current?.id === record.id ? current.start : '')) || addMonths(dateOnly(record.expires), record.duration === 'year' ? -12 : -1);
  }
  // Hóa đơn cũ chưa tách phần giảm nhờ thẻ: không có chương trình khuyến mãi thì mức giảm là của thẻ.
  const memberDiscountOf = invoice => toMoney(invoice.memberDiscount ?? (invoice.promotionId ? 0 : invoice.discount));
  function requireUnusedMembership(state, record, verb) {
    const start = membershipStart(state, record), end = dateOnly(record.expires);
    const used = (state.invoices || []).filter(invoice => invoice.customerId === record.customerId && memberDiscountOf(invoice) > 0 && dateOnly(invoice.date) >= start && dateOnly(invoice.date) <= end);
    if (used.length) conflict(`Không thể ${verb} thẻ thành viên ${record.id} vì thẻ đã được dùng để giảm giá ở hóa đơn ${used.slice(0, 3).map(item => item.id).join(', ')}.`);
  }
  // Yêu cầu trả đã hoàn tất dựa trên các phiếu trả của hóa đơn, nên phải xử lý yêu cầu trước.
  function requireOpenReturnRequest(state, record, context) {
    const order = (state.orders || []).find(item => item.invoiceId === record.invoiceId);
    const request = order && (context.returnRequests || []).find(item => item.MaDonHang === order.id && item.TrangThai === 'DA_HOAN_TAT');
    if (request) conflict(`Phiếu trả ${record.id} thuộc yêu cầu trả hàng ${request.MaYeuCau} đã hoàn tất. Hãy xóa yêu cầu đó trước.`);
  }

  const EDIT = {
    imports(state, receipt, data) {
      const date = requireDate(data.date, 'Ngày nhập');
      if (!byId(state.suppliers, data.supplierId)) validationError('Vui lòng chọn nhà cung cấp hợp lệ.');
      const items = (Array.isArray(data.items) ? data.items : []).map(item => {
        if (!byId(state.books, item.bookId)) validationError('Vui lòng chọn đầu sách hợp lệ cho từng dòng.');
        return { bookId:String(item.bookId), qty:requireInteger(item.qty, 'Số lượng nhập'), unitCost:requireMoney(item.unitCost, 'Đơn giá nhập', 1) };
      });
      if (!items.length) validationError('Phiếu nhập cần ít nhất một dòng sách. Nếu muốn bỏ cả phiếu, hãy dùng nút Xóa.');
      const repeated = items.find((item, index) => items.findIndex(line => line.bookId === item.bookId) !== index);
      if (repeated) validationError(`Sách ${repeated.bookId} bị lặp ở hai dòng; hãy gộp số lượng vào một dòng.`);
      const previous = sumByBook(receipt.items), current = sumByBook(items);
      const minimum = toInteger(state.settings?.minImportQty ?? 150), maximum = toInteger(state.settings?.maxStockBeforeImport ?? 300);
      for (const [bookId, qty] of current) {
        if (previous.get(bookId) === qty) continue;
        if (qty < minimum) validationError(`Sách ${bookId} phải nhập ít nhất ${minimum} quyển.`);
        if (!previous.has(bookId) && toInteger(byId(state.books, bookId).stock) >= maximum) validationError(`Không thể nhập thêm sách ${bookId} vì tồn kho hiện tại phải nhỏ hơn ${maximum} quyển.`);
      }
      const costs = new Map([...new Set([...previous.keys(), ...current.keys()])].map(bookId => [bookId, lastImportCost(state, bookId)]));
      setStockMoves(state, receipt.id, 'import', date, current);
      Object.assign(receipt, { date, supplierId:data.supplierId, items, total:items.reduce((sum, item) => sum + item.qty * item.unitCost, 0) });
      refreshCost(state, costs);
    },
    invoices(state, invoice, data) {
      if (invoice.orderType === 'online') conflict('Hóa đơn của đơn hàng trực tuyến không sửa bằng nghiệp vụ hóa đơn tại quầy.');
      const returns = (state.returns || []).filter(item => item.invoiceId === invoice.id).map(item => item.id);
      if (returns.length) conflict(`Hóa đơn ${invoice.id} đã có phiếu trả sách ${returns.slice(0, 3).join(', ')}. Hãy xóa phiếu trả trước khi sửa hóa đơn.`);
      const date = requireDate(data.date, 'Ngày lập'), settings = state.settings || {};
      const customer = byId(state.customers, data.customerId);
      if (!customer) validationError('Vui lòng chọn khách hàng hợp lệ.');
      const factor = Number(settings.salePriceFactor ?? 1.05);
      const lines = new Map();
      for (const item of Array.isArray(data.items) ? data.items : []) {
        const book = byId(state.books, item.bookId);
        if (!book) validationError('Vui lòng chọn đầu sách hợp lệ cho từng dòng.');
        if (lines.has(book.id)) validationError(`Sách ${book.id} bị lặp dòng; hãy gộp số lượng vào một dòng.`);
        const qty = requireInteger(item.qty, 'Số lượng bán');
        const old = (invoice.items || []).find(line => line.bookId === book.id);
        // Sách đã có trên hóa đơn giữ giá lúc bán; sách thêm mới lấy giá hiện tại.
        const basePrice = old ? toMoney(old.basePrice ?? old.unitPrice) : Math.round(toMoney(book.costPrice) * factor);
        // Hóa đơn cũ có thể còn dòng thuộc chương trình theo đầu sách trước đây; giữ nguyên như lúc bán.
        const rate = old ? Number(old.campaignDiscountRate || 0) : 0, campaignType = old?.campaignType || 'regular';
        lines.set(book.id, {
          bookId:book.id, qty, basePrice, unitPrice:old ? toMoney(old.unitPrice) : Math.max(0, Math.round(basePrice * (1 - rate / 100))),
          campaignType, campaignDiscountRate:rate, returnable:true, returnedQty:0
        });
      }
      const items = [...lines.values()];
      if (!items.length) validationError('Hóa đơn cần ít nhất một dòng sách. Nếu muốn bỏ cả hóa đơn, hãy dùng nút Xóa.');
      const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
      // Chỉ sửa số tiền trả thì giữ nguyên mức giảm lúc lập; đổi ngày, khách hoặc sách thì tính lại ưu đãi.
      const sameGoods = date === dateOnly(invoice.date) && customer.id === invoice.customerId && items.length === (invoice.items || []).length
        && items.every(item => (invoice.items || []).some(line => line.bookId === item.bookId && toInteger(line.qty) === item.qty));
      const benefit = sameGoods
        ? { amount:toMoney(invoice.discount), memberDiscount:memberDiscountOf(invoice), promotionId:invoice.promotionId || null, giftBook:Boolean(invoice.giftBook), giftBookItems:invoice.giftItems || [] }
        : calculateInvoiceBenefitServer(customer, subtotal, date, state.promotions || [], settings);
      let allocated = 0;
      items.forEach((item, index) => {
        const base = item.unitPrice * item.qty;
        const discount = index === items.length - 1 ? benefit.amount - allocated : Math.round(benefit.amount * base / Math.max(1, subtotal));
        allocated += discount;
        item.discountRate = base ? discount / base * 100 : 0;
        item.total = base - discount;
      });
      const total = subtotal - benefit.amount, tendered = requireMoney(data.paid, 'Số tiền khách thanh toán');
      const paid = Math.min(tendered, total), debt = total - paid;
      const giftItems = benefit.giftBook ? (benefit.giftBookItems || []).map(gift => ({ bookId:gift.bookId, qty:toInteger(gift.qty) })) : [];
      const outgoing = sumByBook([...items, ...giftItems]), previous = sumByBook([...(invoice.items || []), ...(invoice.giftItems || [])]);
      const minimum = toInteger(settings.minStockAfterSale ?? 20);
      for (const [bookId, qty] of outgoing) {
        const increase = qty - (previous.get(bookId) || 0), book = byId(state.books, bookId);
        if (increase > 0 && toInteger(book?.stock) - toInteger(book?.reserved) - increase < minimum) validationError(`Tồn khả dụng sách ${bookId} sau khi sửa phải còn ít nhất ${minimum} quyển.`);
      }
      // Trả sách cũ về kho trước rồi mới xuất lại, để số tặng và số bán của cùng một sách không bị kiểm tra chéo.
      setStockMoves(state, invoice.id, 'sale', date, new Map());
      setStockMoves(state, invoice.id, 'gift', date, new Map());
      setStockMoves(state, invoice.id, 'sale', date, sumByBook(items, -1));
      setStockMoves(state, invoice.id, 'gift', date, sumByBook(giftItems, -1));
      if (customer.id !== invoice.customerId) setDebtMove(state, invoice.customerId, invoice.id, 'creditSale', date, 0);
      checkDebtLimit(state, customer.id, setDebtMove(state, customer.id, invoice.id, 'creditSale', date, debt));
      if (customer.id === invoice.customerId) addSpent(state, customer.id, total - toMoney(invoice.total));
      else { addSpent(state, invoice.customerId, -toMoney(invoice.total)); addSpent(state, customer.id, total); }
      for (const payment of state.payments || []) if (payment.invoiceId === invoice.id && payment.status === 'CHO_THANH_TOAN') payment.amount = debt;
      Object.assign(invoice, {
        date, customerId:customer.id, items, giftItems, subtotal, discount:benefit.amount, memberDiscount:toMoney(benefit.memberDiscount), total, paid, debt, change:Math.max(0, tendered - total),
        promotionId:benefit.promotionId, giftBook:benefit.giftBook
      });
    },
    receipts(state, receipt, data) {
      const date = requireDate(data.date, 'Ngày thu tiền'), amount = requireMoney(data.amount, 'Số tiền thu', 1);
      const customer = byId(state.customers, data.customerId);
      if (!customer) validationError('Vui lòng chọn khách hàng hợp lệ.');
      const same = customer.id === receipt.customerId;
      if (!same) checkDebtLimit(state, receipt.customerId, setDebtMove(state, receipt.customerId, receipt.id, 'receipt', date, 0));
      const before = same ? toMoney(receipt.debtBefore) : toMoney(customer.debt);
      if (state.settings?.useDebtCollectionRule !== false && amount > before) validationError(`Số tiền thu không được vượt quá số nợ trước khi thu (${before.toLocaleString('vi-VN')} đồng).`);
      const delta = setDebtMove(state, customer.id, receipt.id, 'receipt', date, -Math.min(before, amount));
      if (same) checkDebtLimit(state, customer.id, delta);
      Object.assign(receipt, { date, customerId:customer.id, amount, debtBefore:before, debtAfter:Math.max(0, before - amount) });
    },
    returns(state, record, data, context) {
      requireOpenReturnRequest(state, record, context);
      const date = requireDate(data.date, 'Ngày lập'), invoice = byId(state.invoices, record.invoiceId);
      if (!invoice) conflict('Không tìm thấy hóa đơn gốc.');
      const limit = toInteger(state.settings?.returnDays ?? 7);
      const age = Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dateOnly(invoice.date)}T00:00:00Z`)) / 86400000);
      if (age < 0 || age > limit) validationError(`Ngày trả phải trong vòng ${limit} ngày kể từ ngày mua ${dateOnly(invoice.date)}.`);
      const before = new Map(slipLines(record).map(line => [line.bookId, toInteger(line.qty)]));
      const lines = requestedLines(record, data).map(row => {
        const bookId = String(row.bookId || ''), source = (invoice.items || []).find(item => item.bookId === bookId);
        if (!source) conflict(`Không tìm thấy sách ${bookId} trên hóa đơn gốc.`);
        const qty = requireInteger(row.qty, 'Số lượng trả'), others = toInteger(source.returnedQty) - (before.get(bookId) || 0);
        if (qty > toInteger(source.qty) - others) validationError(`Số lượng trả tối đa của sách ${bookId} là ${toInteger(source.qty) - others} quyển.`);
        const condition = row.condition === 'worn' ? 'worn' : 'good', bought = Math.max(1, toInteger(source.qty)), paid = toMoney(source.total);
        const gross = Math.max(0, Math.round(paid * (others + qty) / bought) - Math.round(paid * others / bought));
        const fee = condition === 'worn' ? Math.round(gross * Number(state.settings?.wearFeeRate ?? 10) / 100) : 0;
        return { bookId, qty, condition, fee, accepted:gross - fee };
      });
      const sum = key => lines.reduce((total, line) => total + line[key], 0), fee = sum('fee'), accepted = sum('accepted');
      const customer = byId(state.customers, record.customerId), offset = Math.min(toMoney(customer?.debt) + toMoney(record.offset), accepted);
      setStockMoves(state, record.id, 'return', date, new Map(lines.map(line => [line.bookId, line.qty])));
      setDebtMove(state, record.customerId, record.id, 'returnOffset', date, -offset);
      addSpent(state, record.customerId, toMoney(record.accepted) - accepted);
      const after = new Map(lines.map(line => [line.bookId, line.qty]));
      for (const source of invoice.items || []) source.returnedQty = toInteger(source.returnedQty) - (before.get(source.bookId) || 0) + (after.get(source.bookId) || 0);
      storeLines(record, data, lines);
      Object.assign(record, { date, fee, accepted, refund:accepted, offset, cashRefund:accepted - offset });
    },
    memberships(state, record, data) {
      requireUnusedMembership(state, record, 'sửa');
      const start = requireDate(data.start, 'Ngày lập thẻ'), tier = requireInteger(data.tier, 'Hạng thẻ', 0, 2);
      if (!['month', 'year'].includes(data.duration)) validationError('Thời hạn thẻ không hợp lệ.');
      const settings = state.settings || {}, monthly = toMoney((settings.memberMonthlyFees ?? [50000, 100000, 200000])[tier]);
      const values = {
        tier, duration:data.duration, start, discount:Number((settings.memberDiscounts ?? [5, 10, 20])[tier]),
        fee:data.duration === 'year' ? Math.round(monthly * 12 * (1 - Number(settings.annualFeeDiscount ?? 10) / 100)) : monthly,
        expires:addMonths(start, data.duration === 'year' ? 12 : 1)
      };
      const overlap = (state.memberships || []).find(item => item.id !== record.id && item.customerId === record.customerId && membershipStart(state, item) <= values.expires && dateOnly(item.expires) >= start);
      if (overlap) conflict(`Không thể sửa thẻ ${record.id}: thời hạn từ ${start} đến ${values.expires} bị trùng với thẻ ${overlap.id} của cùng khách hàng.`);
      const customer = byId(state.customers, record.customerId), current = customer?.membership?.id === record.id;
      Object.assign(record, values);
      if (current) customer.membership = { ...customer.membership, ...values, cap:toMoney((settings.memberCaps ?? [30000, 80000, 150000])[tier]) };
    },
    markdowns(state, record, data) {
      const settings = state.settings || {}, date = requireDate(data.date, 'Ngày lập'), reason = requireText(data.reason, 'Lý do giảm giá', 200);
      const customerId = data.customerId === undefined ? record.customerId || '' : String(data.customerId || '');
      if (customerId && !byId(state.customers, customerId)) validationError('Khách hàng trên phiếu không hợp lệ.');
      const before = new Map(slipLines(record).map(line => [line.bookId, line])), minimum = toInteger(settings.minStockAfterSale ?? 20);
      const lines = requestedLines(record, data).map(row => {
        const bookId = String(row.bookId || ''), book = byId(state.books, bookId), old = before.get(bookId);
        if (!book) validationError('Vui lòng chọn sách hợp lệ.');
        const qty = requireInteger(row.qty, 'Số lượng giảm giá', 1, toInteger(settings.maxMarkdownQty ?? 50)), damage = requireInteger(row.damage, 'Mức độ hư hỏng', 0, 100);
        const increase = qty - toInteger(old?.qty);
        if (increase > 0 && toInteger(book.stock) - toInteger(book.reserved) - increase < minimum) validationError(`Tồn khả dụng của sách ${bookId} sau khi sửa phải còn ít nhất ${minimum} quyển.`);
        const discountRate = damage >= Math.round(Number(settings.damageThreshold ?? 0.5) * 100) ? Number(settings.damagedAtLeast50Discount ?? 60) : Number(settings.damagedBelow50Discount ?? 30);
        let finalUnitPrice = toMoney(old?.finalUnitPrice);
        if (!old || discountRate !== Number(old.discountRate)) {
          const kept = old ? 1 - Number(old.discountRate || 0) / 100 : 0;
          const retail = kept > 0 ? toMoney(old.finalUnitPrice) / kept : toMoney(book.costPrice) * Number(settings.salePriceFactor ?? 1.05);
          finalUnitPrice = Math.round(Math.round(retail) * (1 - discountRate / 100));
        }
        return { bookId, qty, damage, discountRate, finalUnitPrice, total:finalUnitPrice * qty };
      });
      for (const bookId of before.keys()) {
        const sold = markdownSold(state, record.id, bookId), kept = toInteger(lines.find(line => line.bookId === bookId)?.qty);
        if (kept < sold) conflict(`Không thể sửa: khách đã đặt mua ${sold} quyển ${bookId} của phiếu ${record.id}. Số lượng phải từ ${sold} trở lên.`);
      }
      setStockMoves(state, record.id, 'markdown', date, new Map(lines.map(line => [line.bookId, -line.qty])));
      storeLines(record, data, lines);
      Object.assign(record, { date, reason, customerId, total:lines.reduce((sum, line) => sum + line.total, 0) });
    },
    promotions(state, record, data) {
      const percent = data.discountType === 'percent', giftBook = data.giftBook === true;
      const giftBookItems = giftBook ? (Array.isArray(data.giftBookItems) ? data.giftBookItems : []).map(gift => ({ bookId:String(gift.bookId || ''), qty:requireInteger(gift.qty, 'Số lượng sách tặng', 1, 99) })) : [];
      if (giftBookItems.some(gift => !byId(state.books, gift.bookId))) validationError('Vui lòng chọn sách tặng kèm hợp lệ.');
      Object.assign(record, {
        name:requireText(data.name, 'Tên chương trình', 100), start:requireDate(data.start, 'Thời gian bắt đầu'), end:requireDate(data.end, 'Thời gian kết thúc'),
        minInvoice:requireMoney(data.minInvoice, 'Giá trị hóa đơn tối thiểu'), maxInvoice:data.maxInvoice === null || data.maxInvoice === '' || data.maxInvoice === undefined ? null : requireMoney(data.maxInvoice, 'Giá trị hóa đơn tối đa'),
        discountType:data.discountType, discountRate:percent ? Number(data.discountRate) : null, discountCap:percent ? Number(data.discountCap) : null,
        fixedDiscount:percent ? null : Number(data.fixedDiscount), giftBook, giftBookItems
      });
      delete record.discount;
      helpers.validatePromotionRecords(state.promotions);
    },
    suppliers(state, record, data) {
      Object.assign(record, supplierValues(state, data, record.id));
    },
    orders(state, order, data, context) {
      const open = context.role === 'customer' ? ['CHO_XAC_NHAN', 'CHO_THANH_TOAN'] : ['CHO_XAC_NHAN', 'CHO_THANH_TOAN', 'DA_XAC_NHAN', 'DANG_CHUAN_BI'];
      if (!open.includes(order.status)) conflict(context.role === 'customer' ? 'Chỉ sửa được thông tin nhận hàng khi nhà sách chưa xác nhận đơn.' : 'Chỉ sửa được thông tin nhận hàng khi đơn chưa bàn giao vận chuyển.');
      const phone = String(data.recipientPhone || '').trim();
      if (!/^\d{9,11}$/.test(phone)) validationError('Số điện thoại người nhận cần có từ 9 đến 11 chữ số.');
      Object.assign(order, { recipientName:requireText(data.recipientName, 'Họ tên người nhận', 100), recipientPhone:phone, shippingAddress:requireText(data.shippingAddress, 'Địa chỉ nhận hàng', 200) });
    }
  };

  function supplierValues(state, data, id = '') {
    const name = requireText(data.name, 'Tên nhà cung cấp', 150);
    if ((state.suppliers || []).some(item => item.id !== id && item.name.trim().toLocaleLowerCase('vi') === name.toLocaleLowerCase('vi'))) conflict(`Nhà cung cấp “${name}” đã tồn tại.`);
    const phone = String(data.phone || '').trim(), email = String(data.email || '').trim(), address = String(data.address || '').trim();
    if (phone && !/^\d{9,11}$/.test(phone)) validationError('Số điện thoại cần có từ 9 đến 11 chữ số.');
    if (email && (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) validationError('Email không đúng định dạng.');
    if (address.length > 255) validationError('Địa chỉ tối đa 255 ký tự.');
    return { name, phone, email, address };
  }
  function createSupplier(state, data) {
    state.suppliers = state.suppliers || [];
    const numbers = state.suppliers.map(item => Number(String(item.id).replace(/\D/g, '')) || 0);
    const prefix = String(state.suppliers[0]?.id || 'NCC001').replace(/\d+$/, '') || 'NCC';
    const record = { id:`${prefix}${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}`, ...supplierValues(state, data) };
    state.suppliers.push(record);
    return record;
  }

  // Điều kiện nghiệp vụ và phần hoàn lại số liệu khi xóa. Ràng buộc khóa ngoại đã được kiểm tra trước đó.
  const REMOVE = {
    imports(state, receipt) {
      const costs = new Map((receipt.items || []).map(item => [item.bookId, lastImportCost(state, item.bookId)]));
      setStockMoves(state, receipt.id, 'import', receipt.date, new Map());
      return () => refreshCost(state, costs);
    },
    invoices(state, invoice) {
      setStockMoves(state, invoice.id, 'sale', invoice.date, new Map());
      setStockMoves(state, invoice.id, 'gift', invoice.date, new Map());
      setDebtMove(state, invoice.customerId, invoice.id, 'creditSale', invoice.date, 0);
      addSpent(state, invoice.customerId, -toMoney(invoice.total));
    },
    receipts(state, receipt) {
      checkDebtLimit(state, receipt.customerId, setDebtMove(state, receipt.customerId, receipt.id, 'receipt', receipt.date, 0));
    },
    returns(state, record, context) {
      requireOpenReturnRequest(state, record, context);
      setStockMoves(state, record.id, 'return', record.date, new Map());
      checkDebtLimit(state, record.customerId, setDebtMove(state, record.customerId, record.id, 'returnOffset', record.date, 0));
      addSpent(state, record.customerId, toMoney(record.accepted));
      for (const row of slipLines(record)) {
        const line = (byId(state.invoices, record.invoiceId)?.items || []).find(item => item.bookId === row.bookId);
        if (line) line.returnedQty = Math.max(0, toInteger(line.returnedQty) - toInteger(row.qty));
      }
    },
    memberships(state, record) {
      requireUnusedMembership(state, record, 'xóa');
      const customer = byId(state.customers, record.customerId);
      if (customer?.membership?.id !== record.id) return;
      const older = state.memberships.filter(item => item.customerId === record.customerId && item.id !== record.id).sort((a, b) => String(b.expires).localeCompare(String(a.expires)))[0];
      const caps = state.settings?.memberCaps ?? [30000, 80000, 150000];
      customer.membership = older ? { id:older.id, tier:older.tier, discount:older.discount, cap:toMoney(caps[older.tier]), fee:older.fee, duration:older.duration, start:membershipStart(state, older), expires:older.expires } : null;
    },
    markdowns(state, record) {
      const orders = (state.orders || []).filter(order => order.status !== 'DA_HUY' && (order.items || []).some(item => item.slipId === record.id)).map(order => order.id);
      if (orders.length) conflict(`Không thể xóa phiếu sách giảm giá ${record.id} vì khách đã đặt mua ở đơn ${orders.slice(0, 3).join(', ')}${orders.length > 3 ? ', …' : ''}.`);
      setStockMoves(state, record.id, 'markdown', record.date, new Map());
    },
    customers(state, customer) {
      if (toMoney(customer.debt) > 0) conflict(`Không thể xóa khách hàng ${customer.id} vì còn nợ ${toMoney(customer.debt).toLocaleString('vi-VN')} đồng.`);
      const cards = (state.memberships || []).filter(item => item.customerId === customer.id).map(item => item.id);
      if (!cards.length && customer.membership) cards.push(customer.membership.id);
      if (cards.length) conflict(`Không thể xóa khách hàng ${customer.id} vì còn thẻ thành viên ${cards.join(', ')}. Hãy xóa thẻ trước.`);
    },
    books(state, book) {
      if (toInteger(book.stock) > 0 || toInteger(book.reserved) > 0) conflict(`Không thể xóa sách ${book.id} vì còn tồn kho ${toInteger(book.stock)} quyển.`);
      return () => { state.inventoryMoves = (state.inventoryMoves || []).filter(move => move.bookId !== book.id); };
    },
    orders(state, order) {
      if (order.status !== 'DA_HUY') conflict(order.invoiceId ? `Không thể xóa đơn ${order.id} vì đã giao thành công và đã lập hóa đơn ${order.invoiceId}.` : `Đơn ${order.id} đang được xử lý và giữ chỗ sách. Hãy hủy đơn trước rồi mới xóa.`);
      const paid = (state.orderPayments || []).filter(item => item.orderId === order.id && ['THANH_CONG', 'CAN_HOAN'].includes(item.status));
      if (paid.length || order.paymentStatus === 'CAN_HOAN') conflict(`Không thể xóa đơn ${order.id} vì khách đã thanh toán và còn chờ hoàn tiền.`);
      state.orderPayments = (state.orderPayments || []).filter(item => item.orderId !== order.id);
    }
  };

  function editRecord(state, type, id, data, context = {}) {
    const record = requireRecord(state, type, id);
    EDIT[type](state, record, data || {}, context);
    return record;
  }
  function removeRecord(state, type, id, context = {}) {
    const record = requireRecord(state, type, id);
    const finish = REMOVE[type]?.(state, record, context);
    removeFromState(state, type, id);
    finish?.();
    return record;
  }

  return { TYPES, canEdit:type => Boolean(EDIT[type]) || type === 'returnRequests', findReferences, referenceMessage, deleteRows, editRecord, removeRecord, createSupplier };
};
module.exports.markdownSold = markdownSold;
