'use strict';
// Kiểm tra sửa/xóa bản ghi: khóa chính giữ nguyên, khóa ngoại chặn xóa, số liệu được hoàn lại đúng.
const assert = require('node:assert/strict');
const createRecords = require('../records');

const validationError = (message, status = 400) => { throw Object.assign(new Error(message), { statusCode: status }); };
const records = createRecords({
  validationError,
  toMoney: value => Math.round(Number(value || 0)),
  toInteger: value => Math.trunc(Number(value || 0)),
  dateOnly: value => value ? String(value).slice(0, 10) : null,
  activeCustomerCampaign: () => null,
  calculateInvoiceBenefitServer: () => ({ amount: 0, promotionId: null, giftBook: false, giftBookItems: [] }),
  validatePromotionRecords: () => {}
});
const makeState = () => ({
  settings: {}, suppliers: [{ id: 'NCC001', name: 'A' }], promotions: [], memberships: [], markdowns: [], payments: [], orders: [],
  books: [{ id: 'S001', name: 'Sách 1', stock: 198, costPrice: 100 }],
  customers: [{ id: 'KH001', name: 'Khách 1', debt: 150, totalSpent: 210 }, { id: 'KH002', name: 'Khách 2', debt: 0, totalSpent: 0 }],
  importReceipts: [{ id: 'PN1', date: '2026-12-01', supplierId: 'NCC001', items: [{ bookId: 'S001', qty: 150, unitCost: 100 }], total: 15000 }],
  invoices: [{ id: 'HD1', date: '2026-12-02', customerId: 'KH001', items: [{ bookId: 'S001', qty: 2, unitPrice: 105, basePrice: 105, total: 210, returnedQty: 0 }], giftItems: [], subtotal: 210, discount: 0, total: 210, paid: 0, debt: 210 }],
  receipts: [{ id: 'PT1', date: '2026-12-03', customerId: 'KH001', amount: 60, debtBefore: 210, debtAfter: 150 }], returns: [],
  inventoryMoves: [{ date: '2026-12-01', bookId: 'S001', qty: 150, type: 'import', ref: 'PN1' }, { date: '2026-12-02', bookId: 'S001', qty: -2, type: 'sale', ref: 'HD1' }],
  debtMoves: [{ date: '2026-12-02', customerId: 'KH001', amount: 210, type: 'creditSale', ref: 'HD1' }, { date: '2026-12-03', customerId: 'KH001', amount: -60, type: 'receipt', ref: 'PT1' }]
});
const fails = (run, status, pattern) => assert.throws(run, error => error.statusCode === status && pattern.test(error.message));

(async () => {
  // Phiếu trả và phiếu giảm giá nhiều sách; phiếu cũ một sách giữ nguyên dạng cũ.
  {
    const many = makeState();
    many.books.push({ id: 'S002', name: 'Sách 2', stock: 100, costPrice: 200 });
    many.invoices[0].items.push({ bookId: 'S002', qty: 4, unitPrice: 210, basePrice: 210, total: 840, returnedQty: 1 });
    many.returns.push({ id: 'TR1', date: '2026-12-03', invoiceId: 'HD1', customerId: 'KH001', bookId: 'S002', qty: 1, condition: 'good', fee: 0, accepted: 210, offset: 0, cashRefund: 210 });
    many.inventoryMoves.push({ date: '2026-12-03', bookId: 'S002', qty: 1, type: 'return', ref: 'TR1' });
    records.editRecord(many, 'returns', 'TR1', { date: '2026-12-03', qty: 2, condition: 'good' });
    assert.ok(many.returns[0].qty === 2 && !many.returns[0].items, 'phiếu cũ sửa kiểu cũ vẫn giữ dạng một sách');
    records.editRecord(many, 'returns', 'TR1', { date: '2026-12-03', items: [{ bookId: 'S001', qty: 1, condition: 'worn' }, { bookId: 'S002', qty: 3, condition: 'good' }] });
    assert.deepEqual(many.invoices[0].items.map(item => item.returnedQty), [1, 3]);
    assert.deepEqual(many.books.map(book => book.stock), [199, 102]);
    assert.ok(many.returns[0].fee === 11 && many.returns[0].accepted === 94 + 630 && many.returns[0].qty === undefined);
    fails(() => records.editRecord(many, 'returns', 'TR1', { date: '2026-12-03', items: [{ bookId: 'S002', qty: 5 }] }), 400, /tối đa/);
    records.removeRecord(many, 'returns', 'TR1');
    assert.deepEqual(many.invoices[0].items.map(item => item.returnedQty), [0, 0]);
    many.markdowns.push({ id: 'GG1', date: '2026-12-04', reason: 'Ẩm', customerId: 'KH002', items: [{ bookId: 'S001', qty: 2, damage: 10, discountRate: 30, finalUnitPrice: 74, total: 148 }], total: 148 });
    many.inventoryMoves.push({ date: '2026-12-04', bookId: 'S001', qty: -2, type: 'markdown', ref: 'GG1' });
    many.books[0].stock -= 2;
    const stock = many.books.map(book => book.stock);
    records.editRecord(many, 'markdowns', 'GG1', { date: '2026-12-04', reason: 'Ẩm', items: [{ bookId: 'S002', qty: 3, damage: 60 }] });
    assert.deepEqual(many.books.map(book => book.stock), [stock[0] + 2, stock[1] - 3]);
    assert.ok(many.markdowns[0].customerId === 'KH002' && many.markdowns[0].total === 252);
    fails(() => records.editRecord(many, 'markdowns', 'GG1', { date: '2026-12-04', reason: 'Ẩm', items: [{ bookId: 'S002', qty: 1, damage: 1 }, { bookId: 'S002', qty: 1, damage: 1 }] }), 409, /lặp/);
    fails(() => records.editRecord(many, 'markdowns', 'GG1', { date: '2026-12-04', reason: 'Ẩm', customerId: 'KHÔNG CÓ', items: many.markdowns[0].items }), 400, /Khách hàng/);
    console.log('PASS phiếu trả và phiếu giảm giá nhiều sách: tính đúng số đã trả, tồn kho, phí và chặn dòng lặp.');
  }
  let state = makeState();
  records.editRecord(state, 'suppliers', 'NCC001', { id: 'NCC999', name: 'Tên mới' });
  assert.deepEqual([state.suppliers[0].id, state.suppliers[0].name], ['NCC001', 'Tên mới']);
  records.editRecord(state, 'imports', 'PN1', { id: 'PN9', date: '2026-12-01', supplierId: 'NCC001', items: [{ bookId: 'S001', qty: 200, unitCost: 120 }] });
  assert.deepEqual([state.importReceipts[0].id, state.books[0].stock, state.books[0].costPrice], ['PN1', 248, 120]);
  console.log('PASS sửa không đổi được khóa chính; tồn kho và giá nhập tính lại theo phiếu.');

  state = makeState();
  fails(() => records.removeRecord(state, 'invoices', 'HD1'), 409, /PT1/);
  state = makeState();
  records.removeRecord(state, 'receipts', 'PT1');
  assert.equal(state.customers[0].debt, 210);
  records.removeRecord(state, 'invoices', 'HD1');
  assert.deepEqual([state.customers[0].debt, state.customers[0].totalSpent, state.books[0].stock, state.invoices.length], [0, 0, 200, 0]);
  console.log('PASS xóa phiếu thu rồi hóa đơn hoàn lại đúng nợ, tổng mua và tồn kho.');

  state = makeState(); state.books[0].stock = 100;
  fails(() => records.removeRecord(state, 'imports', 'PN1'), 409, /không đủ/);
  fails(() => records.removeRecord(makeState(), 'books', 'S001'), 409, /còn tồn kho/);
  fails(() => records.removeRecord(makeState(), 'customers', 'KH001'), 409, /còn nợ/);
  fails(() => records.editRecord(makeState(), 'receipts', 'PT1', { date: '2026-12-03', customerId: 'KH001', amount: 211 }), 400, /vượt quá/);
  const card = (id, start, expires) => ({ id, customerId: 'KH002', tier: 0, duration: 'month', discount: 5, fee: 50000, start, expires });
  state = makeState(); state.memberships = [card('TV1', '2026-10-01', '2026-11-01'), card('TV2', '2026-12-01', '2027-01-01')];
  fails(() => records.editRecord(state, 'memberships', 'TV2', { start: '2026-10-20', tier: 0, duration: 'month' }), 409, /TV1/);
  records.editRecord(state, 'memberships', 'TV2', { start: '2026-11-10', tier: 0, duration: 'month' });
  assert.equal(state.memberships[1].start, '2026-11-10');
  console.log('PASS chặn xóa/sửa làm âm tồn kho, sai công nợ hoặc chồng thời hạn thẻ.');

  const executed = [];
  const connection = { async execute(sql, params) {
    executed.push(sql);
    if (sql.includes('KEY_COLUMN_USAGE')) return [[{ tableName: 'PHIEUNHAP', columnName: 'MaNhaCungCap', deleteRule: 'RESTRICT' }]];
    if (sql.startsWith('SELECT DISTINCT')) return [params[0] === 'NCC001' ? [{ id: 'PN1' }] : []];
    return [{ affectedRows: 1 }];
  } };
  const references = await records.findReferences(connection, 'suppliers', 'NCC001');
  assert.match(records.referenceMessage('suppliers', 'NCC001', references), /1 phiếu nhập \(PN1\)/);
  assert.deepEqual(await records.findReferences(connection, 'suppliers', 'NCC002'), []);
  executed.length = 0;
  await records.deleteRows(connection, 'invoices', 'HD1');
  assert.deepEqual(executed, ['DELETE FROM CHITIETHOADON WHERE MaHoaDon=?', 'DELETE FROM HOADON WHERE MaHoaDon=?']);
  console.log('PASS khóa ngoại được kiểm tra trước khi xóa; xóa bằng DELETE thật, chi tiết trước.');
  console.log('RECORD EDIT/DELETE TESTS: PASS.');
})().catch(error => { console.error(error); process.exit(1); });
