'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const server = fs.readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
const start = server.indexOf('function validationError(');
const end = server.indexOf('function mergeAllowedState(', start);
if (start < 0 || end < 0) {
  throw new Error('Không tìm thấy đầy đủ hàm phụ trợ và bộ kiểm tra nghiệp vụ trong server.js.');
}

const sandbox = {
  toInteger(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? Math.trunc(number) : 0;
  },
  toMoney(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? Math.round(number) : 0;
  },
  dateOnly(value) { return value ? String(value).slice(0, 10) : null; }
};
vm.createContext(sandbox);
// Dùng chính helper từ server.js để bài kiểm thử chạy cùng logic với backend.
vm.runInContext(
  `${server.slice(start, end)}; this.validateStateTransition = validateStateTransition; this.validateHistory = validateHistory;`,
  sandbox
);

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function baseState() {
  return {
    settings: {
      minImportQty: 150, maxStockBeforeImport: 300, minStockAfterSale: 20,
      minStockAfterExchange: 20, maxDebt: 1000000, salePriceFactor: 1.05,
      returnDays: 7, wearFeeRate: 10, maxMarkdownQty: 50,
      memberMonthlyFees: [50000, 100000, 200000], annualFeeDiscount: 10,
      damagedAtLeast50Discount: 60, damagedBelow50Discount: 30,
      useDebtCollectionRule: true
    },
    books: [{ id:'S1', name:'Sách thử', costPrice:100, stock:30, openingStock:30, author:'A', category:'C', publisher:'P', location:'A1', cover:'x' }],
    customers: [{ id:'KH1', name:'Khách thử', phone:'0900000000', email:'', address:'', birthDate:'', debt:0, totalSpent:0, membership:null }],
    promotions: [], invoices: [], importReceipts: [], markdowns: [], receipts: [],
    returns: [], memberships: [], inventoryMoves: [], debtMoves: [], payments: []
  };
}
function expectPass(name, previous, next, role='cashier') {
  assert.doesNotThrow(() => sandbox.validateStateTransition(previous, next, role), name);
  process.stdout.write(`PASS ${name}\n`);
}
function expectFail(name, previous, next, message, role='cashier') {
  assert.throws(() => sandbox.validateStateTransition(previous, next, role), message, name);
  process.stdout.write(`PASS reject ${name}\n`);
}

// Hồ sơ khách hàng: Thu ngân được sửa thông tin liên hệ, nhưng không được đổi mã hoặc số liệu nền.
{
  const previous = baseState();
  const next = clone(previous);
  next.customers[0].name = 'Khách đã cập nhật';
  next.customers[0].phone = '0911111111';
  next.customers[0].email = 'khachmoi@example.com';
  next.customers[0].address = 'Quận 1';
  expectPass('Thu ngân sửa thông tin liên hệ khách hàng', previous, next);
  const invalid = clone(next);
  invalid.customers[0].openingDebt = 500000;
  expectFail('Thu ngân không được sửa nợ đầu kỳ khách hàng', previous, invalid, /dữ liệu nền/);
}

// Thu ngân được thêm khách mới (nợ ban đầu 0) khi bán hàng nhưng không được xóa khách.
{
  const previous = baseState();
  previous.actionPermissions = { 'add-customer':['manager'], 'delete-customer':['manager'] };
  const next = clone(previous);
  next.customers.push({ id:'KH2', name:'Khách mới', phone:'0922222222', email:'', address:'', birthDate:'', debt:0, openingDebt:0, totalSpent:0, membership:null });
  expectPass('Thu ngân thêm khách hàng mới', previous, next);
  const withDebt = clone(next);
  withDebt.customers[1].debt = 50000;
  expectFail('khách mới có sẵn công nợ', previous, withDebt, /công nợ và tổng mua bằng 0/);
  const duplicated = clone(next);
  duplicated.customers[1].phone = '0900000000';
  expectFail('khách mới trùng số điện thoại', previous, duplicated, /đã được sử dụng/);
  const removed = clone(previous);
  removed.customers = [];
  expectFail('Thu ngân xóa khách hàng', previous, removed, /không được xóa hồ sơ/);
  expectFail('Thủ kho thêm khách hàng', previous, next, /không được thêm hồ sơ/, 'warehouse');
}

// BM2/QĐ2: giá 105%, tồn kho tối thiểu, dư nợ không vượt giới hạn.
{
  const previous = baseState();
  const next = clone(previous);
  next.books[0].stock = 29;
  next.customers[0].debt = 105;
  next.customers[0].totalSpent = 105;
  next.invoices.push({ id:'HD1', date:'2026-12-25', customerId:'KH1', items:[{ bookId:'S1', qty:1, unitPrice:105, basePrice:105, total:105, returnedQty:0 }], subtotal:105, discount:0, total:105, paid:0, debt:105, change:0, giftItems:[], giftBook:false });
  next.inventoryMoves.push({ date:'2026-12-25', bookId:'S1', qty:-1, type:'sale', ref:'HD1' });
  expectPass('lập hóa đơn bán sách hợp lệ', previous, next);
  const invalid = clone(next);
  invalid.invoices[0].items[0].unitPrice = 100;
  invalid.invoices[0].items[0].basePrice = 100;
  invalid.invoices[0].items[0].total = 100;
  invalid.invoices[0].subtotal = 100;
  invalid.invoices[0].total = 100;
  invalid.customers[0].debt = 100;
  invalid.customers[0].totalSpent = 100;
  expectFail('từ chối giá bán không bằng 105% giá nhập', previous, invalid, /đơn giá bán sách/);
}

// BM3/QĐ3: thu nợ không vượt số nợ khi quy tắc đang bật.
{
  const previous = baseState();
  previous.customers[0].debt = 105;
  const next = clone(previous);
  next.customers[0].debt = 55;
  next.receipts.push({ id:'PT1', date:'2026-12-25', customerId:'KH1', amount:50, debtBefore:105, debtAfter:55 });
  next.debtMoves.push({ date:'2026-12-25', customerId:'KH1', amount:-50, type:'receipt', ref:'PT1' });
  expectPass('lập phiếu thu tiền nợ hợp lệ', previous, next);
  const invalid = clone(next);
  invalid.receipts[0].amount = 120;
  invalid.receipts[0].debtAfter = 0;
  expectFail('từ chối thu vượt dư nợ', previous, invalid, /không được vượt quá số tiền khách hàng đang nợ/);
}

// BM1/QĐ1: mỗi đầu sách nhập ít nhất 150; tồn trước khi nhập < 300.
{
  const previous = baseState();
  const next = clone(previous);
  next.books[0].stock = 180;
  next.books[0].costPrice = 110;
  next.importReceipts.push({ id:'PN1', date:'2026-12-25', items:[{ bookId:'S1', qty:150, unitCost:110 }], total:16500 });
  next.inventoryMoves.push({ date:'2026-12-25', bookId:'S1', qty:150, type:'import', ref:'PN1' });
  expectPass('lập phiếu nhập đủ số lượng tối thiểu', previous, next, 'warehouse');
  const invalid = clone(next);
  invalid.importReceipts[0].items[0].qty = 149;
  invalid.books[0].stock = 179;
  invalid.inventoryMoves[0].qty = 149;
  expectFail('từ chối phiếu nhập dưới 150 quyển', previous, invalid, /ít nhất 150/,'warehouse');
}

// BM7/QĐ7: tối đa 50 quyển/lần; giá giảm theo mức hư hỏng.
{
  const previous = baseState();
  const next = clone(previous);
  next.books[0].stock = 28;
  next.markdowns.push({ id:'GG1', date:'2026-12-25', bookId:'S1', qty:2, damage:75, discountRate:60, finalUnitPrice:42, total:84 });
  next.inventoryMoves.push({ date:'2026-12-25', bookId:'S1', qty:-2, type:'markdown', ref:'GG1' });
  expectPass('lập danh sách sách giảm giá đúng tỷ lệ', previous, next, 'warehouse');
  const invalid = clone(next);
  invalid.markdowns[0].qty = 51;
  invalid.books[0].stock = -21;
  invalid.inventoryMoves[0].qty = -51;
  expectFail('từ chối giảm giá vượt 50 quyển/lần', previous, invalid, /Số lượng giảm giá phải từ/,'warehouse');
}

// QĐ8: chỉ Quản lý thêm, sửa, xóa danh mục sách, kể cả khi cấu hình cũ còn cấp quyền cho vai trò khác.
{
  const previous = baseState();
  previous.actionPermissions = { 'add-book':['manager','warehouse'], 'edit-book':['manager','warehouse'], 'delete-book':['manager','warehouse'] };
  const renamed = clone(previous); renamed.books[0].name = 'Tên mới';
  expectPass('QĐ8: Quản lý sửa đầu sách', previous, renamed, 'manager');
  expectFail('QĐ8: Thủ kho sửa đầu sách', previous, renamed, /không được sửa thông tin danh mục sách/, 'warehouse');
  const priced = clone(previous); priced.books[0].costPrice = 200;
  expectFail('QĐ8: Thủ kho sửa đơn giá ngoài phiếu nhập', previous, priced, /không được sửa đơn giá nhập/, 'warehouse');
  const added = clone(previous); added.books.push({ ...clone(previous.books[0]), id:'S2', stock:0, openingStock:0 });
  expectFail('QĐ8: Thủ kho thêm đầu sách', previous, added, /không được thêm đầu sách/, 'warehouse');
  const removed = clone(previous); removed.books = [];
  expectFail('QĐ8: Thủ kho xóa đầu sách', previous, removed, /không được xóa đầu sách/, 'warehouse');
}

// BM4/QĐ4: trả trong 7 ngày, đúng số lượng đã mua, ưu tiên cấn trừ nợ.
{
  const previous = baseState();
  previous.books[0].stock = 29;
  previous.customers[0].debt = 105;
  previous.customers[0].totalSpent = 105;
  previous.invoices = [{ id:'HD1', date:'2026-12-22', customerId:'KH1', items:[{ bookId:'S1', qty:1, unitPrice:105, basePrice:105, total:105, returnedQty:0 }], subtotal:105, discount:0, total:105, paid:0, debt:105, change:0, giftItems:[], giftBook:false }];
  previous.inventoryMoves = [{ date:'2026-12-22', bookId:'S1', qty:-1, type:'sale', ref:'HD1' }];
  const next = clone(previous);
  next.books[0].stock = 30;
  next.customers[0].debt = 0;
  next.customers[0].totalSpent = 0;
  next.invoices[0].items[0].returnedQty = 1;
  next.returns.push({ id:'DT1', date:'2026-12-25', invoiceId:'HD1', customerId:'KH1', kind:'return', bookId:'S1', qty:1, condition:'good', accepted:105, fee:0, newBookId:'', newQty:0, extra:0, refund:105, offset:105, cashRefund:0 });
  next.inventoryMoves.push({ date:'2026-12-25', bookId:'S1', qty:1, type:'return', ref:'DT1' });
  expectPass('trả sách đúng hạn và cấn trừ nợ trước', previous, next);
  const invalid = clone(next);
  invalid.returns[0].date = '2026-12-31';
  expectFail('từ chối trả sách quá 7 ngày', previous, invalid, /Chỉ được trả sách trong 7 ngày/);
  const extendedPolicy = clone(previous);
  extendedPolicy.settings.returnDays = 10;
  expectPass('QĐ14: Quản lý đổi thời hạn trả sách thành 10 ngày', previous, extendedPolicy, 'manager');
  expectFail('QĐ14: Thu ngân đổi quy định', previous, extendedPolicy, /không được thay đổi quy định/);
  const lateReturn = clone(next); lateReturn.settings.returnDays = 10; lateReturn.returns[0].date = '2026-12-31';
  expectPass('QĐ14: trả sách ngày thứ 9 khi thời hạn là 10 ngày', extendedPolicy, lateReturn);
  for (const [key, value] of [['returnDays',-1],['returnDays',1.5],['wearFeeRate',101],['minImportQty',0],['damagedBelow50Discount',120],['memberDiscounts',[5,10,101]],['memberMonthlyFees',[50000,-1,200000]],['memberCaps',[30000,0,150000]],['memberMinInvoice',-1]]) {
    const bad = clone(previous); bad.settings[key] = value;
    expectFail(`QĐ14: ${key} = ${value}`, previous, bad, /Quy định không hợp lệ/, 'manager');
  }
  for (const [key, value] of [['damageThreshold',0.4],['thamSoLa',1]]) {
    const bad = clone(previous); bad.settings[key] = value;
    expectFail(`QĐ14: đổi ${key} ngoài danh sách`, previous, bad, /không nằm trong danh sách được thay đổi của QĐ14/, 'manager');
  }
  const allowed = clone(previous);
  Object.assign(allowed.settings, { minImportQty:100, maxStockBeforeImport:250, maxDebt:2000000, minStockAfterSale:10, salePriceFactor:1.1, useDebtCollectionRule:false, returnDays:10, wearFeeRate:0, memberDiscounts:[6,11,21], annualFeeDiscount:15, damagedAtLeast50Discount:65, damagedBelow50Discount:25, maxMarkdownQty:30, memberMonthlyFees:[60000,120000,240000], memberCaps:[40000,90000,160000], memberMinInvoice:100000 });
  expectPass('QĐ14: đổi đủ các tham số trong danh sách', previous, allowed, 'manager');
}

// Mã tự đặt không thay cho kiểm tra trùng trên bộ thuộc tính nhận diện thật.
{
  const previous = baseState(), book = { id:'S2', costPrice:100, stock:0, openingStock:0, category:'C', location:'A1', cover:'x' };
  const withBook = values => { const next = clone(previous); next.books.push({ ...book, ...values }); return next; };
  expectFail('sách khác mã nhưng trùng tên + tác giả + NXB', previous, withBook({ name:' sách  THỬ ', author:'a', publisher:'P' }), /đã có với mã S1/, 'manager');
  expectPass('sách cùng tên nhưng khác nhà xuất bản', previous, withBook({ name:'Sách thử', author:'A', publisher:'P2' }), 'manager');
  expectPass('thêm đầu sách chưa có đơn giá nhập', previous, withBook({ name:'Chưa giá', author:'B', publisher:'P', costPrice:0 }), 'manager');
  expectFail('thêm đầu sách có đơn giá nhập âm', previous, withBook({ name:'Giá âm', author:'B', publisher:'P', costPrice:-5 }), /đơn giá nhập phải hợp lệ/, 'manager');
  const unpriced = clone(previous); unpriced.books[0].costPrice = 0;
  expectFail('xóa đơn giá nhập của sách đã có giá', previous, unpriced, /giá mới phải lớn hơn 0/, 'manager');
  const two = clone(previous); two.books.push({ ...book, name:'Khác', author:'A', publisher:'P' });
  const renamed = clone(two); renamed.books[1].name = 'Sách thử';
  expectFail('sửa tên sách thành trùng với sách khác', two, renamed, /đã có với mã S1/, 'manager');
  const promotion = { id:'KM1', name:'Tết', start:'2026-12-01', end:'2026-12-31', minInvoice:0, maxInvoice:null, discountType:'percent', discountRate:5, discountCap:1000, fixedDiscount:null, giftBook:false };
  const withPromotions = (...items) => { const next = clone(previous); next.promotions.push(...items); return next; };
  expectFail('khuyến mãi trùng tên và thời gian', withPromotions(promotion), withPromotions(promotion, { ...promotion, id:'KM2', name:'TẾT' }), /đã có với mã KM1/, 'manager');
  expectPass('khuyến mãi cùng tên khác thời gian', withPromotions(promotion), withPromotions(promotion, { ...promotion, id:'KM2', end:'2027-01-05' }), 'manager');
  const repeated = clone(previous);
  repeated.importReceipts.push({ id:'PN1', date:'2026-12-01', supplierId:'NCC1', items:[{ bookId:'S1', qty:150, unitCost:100 }, { bookId:'S1', qty:150, unitCost:100 }], total:30000 });
  repeated.books[0].stock = 330;
  repeated.inventoryMoves.push({ date:'2026-12-01', bookId:'S1', qty:300, type:'import', ref:'PN1' });
  expectFail('phiếu nhập có một sách ở hai dòng', previous, repeated, /bị lặp ở hai dòng/, 'manager');
}

// Sửa/xóa phiếu sau khi đã phát sinh phiếu khác: xét lại tồn kho, công nợ và quy định theo từng ngày.
{
  const history = (name, before, change, message) => {
    const next = clone(before); change(next);
    if (message) assert.throws(() => sandbox.validateHistory(before, next), message, name);
    else assert.doesNotThrow(() => sandbox.validateHistory(before, next), name);
    process.stdout.write(`PASS ${message ? 'reject ' : ''}${name}\n`);
  };
  const state = baseState(), move = (date, qty, type, ref) => ({ date, bookId:'S1', qty, type, ref });
  state.inventoryMoves = [move('2026-10-01', 200, 'import', 'PN1'), move('2026-11-01', -170, 'sale', 'HD1')];
  history('giảm phiếu nhập làm tồn âm', state, next => { next.inventoryMoves[0].qty = 160; next.books[0].stock = -10; }, /bị âm.*HD1/);
  history('giảm phiếu nhập làm tồn sau bán dưới mức tối thiểu', state, next => { next.inventoryMoves[0].qty = 180; next.books[0].stock = 10; }, /01\/11\/2026.*tối thiểu 20.*HD1/);
  history('giảm phiếu nhập vẫn đủ tồn', state, next => { next.inventoryMoves[0].qty = 190; next.books[0].stock = 20; });
  history('dời ngày nhập ra sau ngày bán', state, next => { next.inventoryMoves[0].date = '2026-12-01'; }, /01\/11\/2026.*âm/);
  history('dời ngày bán về trước ngày nhập', state, next => { next.inventoryMoves[1].date = '2026-09-01'; }, /01\/09\/2026.*âm/);
  history('dời ngày nhập nhưng vẫn trước ngày bán', state, next => { next.inventoryMoves[0].date = '2026-10-20'; });
  const twice = clone(state); twice.inventoryMoves.push(move('2026-11-15', 150, 'import', 'PN2')); twice.books[0].stock = 180;
  history('tăng phiếu nhập cũ làm phiếu nhập sau vượt mức tồn', twice, next => { next.inventoryMoves[0].qty = 480; next.books[0].stock = 460; }, /PN2.*dưới 300/);
  const broken = clone(state); broken.books[0].stock = -5;
  history('dữ liệu cũ đã âm không chặn phiếu làm tồn tăng', broken, next => { next.inventoryMoves.push(move('2026-11-02', 150, 'import', 'PN3')); next.books[0].stock = 145; });

  const debts = baseState(), owe = (date, amount, type, ref) => ({ date, customerId:'KH1', amount, type, ref });
  debts.debtMoves = [owe('2026-10-05', 900000, 'creditSale', 'HD1'), owe('2026-10-10', -900000, 'receipt', 'PT1'), owe('2026-10-20', 800000, 'creditSale', 'HD2')];
  debts.customers[0].debt = 800000;
  history('dời phiếu thu về trước ngày phát sinh nợ', debts, next => { next.debtMoves[1].date = '2026-10-01'; }, /01\/10\/2026.*âm.*PT1/);
  history('dời phiếu thu làm nợ quá khứ vượt mức tối đa', debts, next => { next.debtMoves[1].date = '2026-10-25'; }, /HD2.*vượt mức tối đa/);
  history('dời phiếu thu trong khoảng hợp lệ', debts, next => { next.debtMoves[1].date = '2026-10-15'; });

  const promoted = baseState();
  promoted.promotions = [{ id:'KM1', name:'Tết', start:'2026-10-01', end:'2026-10-31', minInvoice:100, maxInvoice:null, discountType:'percent', discountRate:10, discountCap:1000 }];
  promoted.invoices = [{ id:'HD1', date:'2026-10-10', customerId:'KH1', items:[], subtotal:500, discount:50, total:450, promotionId:'KM1' }];
  history('đổi mức giảm của khuyến mãi đã dùng', promoted, next => { next.promotions[0].discountRate = 20; }, /KM1.*HD1/);
  const capped = clone(promoted); capped.promotions[0].discountCap = 50;
  history('đổi mức giảm dù hóa đơn đã chạm mức giảm tối đa', capped, next => { next.promotions[0].discountRate = 20; }, /KM1.*HD1/);
  history('rút ngắn khuyến mãi khỏi ngày hóa đơn đã dùng', promoted, next => { next.promotions[0].end = '2026-10-05'; }, /KM1.*HD1/);
  history('xóa khuyến mãi đã dùng', promoted, next => { next.promotions = []; }, /Không thể xóa.*HD1/);
  history('đổi tên và gia hạn khuyến mãi đã dùng', promoted, next => { Object.assign(next.promotions[0], { name:'Tết mới', end:'2026-11-30' }); });
}

// Sửa hóa đơn tháng cũ chỉ được giảm số lượng; tồn kho và công nợ phải khớp.
{
  const previous = baseState();
  previous.books[0].stock = 28;
  previous.customers[0].debt = 210;
  previous.customers[0].totalSpent = 210;
  previous.invoices = [{ id:'HD2', date:'2026-11-24', customerId:'KH1', items:[{ bookId:'S1', qty:2, unitPrice:105, basePrice:105, total:210, returnedQty:0 }], subtotal:210, discount:0, total:210, paid:0, debt:210, change:0, giftItems:[], giftBook:false }];
  previous.inventoryMoves = [{ date:'2026-11-24', bookId:'S1', qty:-2, type:'sale', ref:'HD2' }];
  const next = clone(previous);
  next.books[0].stock = 29;
  next.customers[0].debt = 105;
  next.customers[0].totalSpent = 105;
  next.invoices[0].items[0].qty = 1;
  next.invoices[0].items[0].total = 105;
  next.invoices[0].subtotal = 105;
  next.invoices[0].total = 105;
  next.invoices[0].debt = 105;
  next.inventoryMoves = [{ date:'2026-11-24', bookId:'S1', qty:-1, type:'sale', ref:'HD2' }];
  expectPass('sửa hóa đơn cũ và điều chỉnh tồn kho/công nợ', previous, next);
  const invalid = clone(next);
  invalid.invoices[0].items[0].qty = 3;
  expectFail('từ chối tăng số lượng khi sửa hóa đơn', previous, invalid, /chỉ được giảm số lượng/);
}

// BM6/QĐ6: promotion is invoice-wide and exactly one discount mode is stored.
{
  const promoStart = server.indexOf('function validatePromotionRecords(');
  const promoEnd = server.indexOf('async function notifyCustomerAccount', promoStart);
  if (promoStart < 0 || promoEnd < 0) throw new Error('Không tìm thấy kiểm tra BM6/QĐ6.');
  const promoSandbox = { dateOnly(value) { return value ? String(value).slice(0, 10) : null; }, validationError(message) { throw Object.assign(new Error(message), {statusCode:400}); } };
  vm.createContext(promoSandbox);
  vm.runInContext(`${server.slice(promoStart, promoEnd)}; this.validatePromotionRecords = validatePromotionRecords;`, promoSandbox);
  const percent = [{ id:'KM1', name:'Khuyến mãi %', start:'2026-12-01', end:'2026-12-31', minInvoice:100000, maxInvoice:500000, discountType:'percent', discountRate:10, discountCap:30000, fixedDiscount:null, giftBook:true, giftBookItems:[{bookId:'S1',qty:1}] }];
  assert.doesNotThrow(() => promoSandbox.validatePromotionRecords(percent));
  process.stdout.write('PASS BM6: khuyến mãi theo tổng hóa đơn, có min/max, giảm %, giới hạn và tặng sách\n');
  const fixed = [{ id:'KM2', name:'Khuyến mãi cố định', start:'2026-12-01', end:'2026-12-31', minInvoice:100000, maxInvoice:null, discountType:'fixed', discountRate:null, discountCap:null, fixedDiscount:20000, giftBook:false }];
  assert.doesNotThrow(() => promoSandbox.validatePromotionRecords(fixed));
  process.stdout.write('PASS BM6: khuyến mãi giảm số tiền cố định\n');
  assert.throws(() => promoSandbox.validatePromotionRecords([{ ...percent[0], maxInvoice:50000 }]), /tối thiểu\/tối đa không hợp lệ/);
  process.stdout.write('PASS reject BM6: hóa đơn tối đa nhỏ hơn tối thiểu\n');
  assert.throws(() => promoSandbox.validatePromotionRecords([{ ...percent[0], bookIds:['S1'] }]), /không chọn từng đầu sách/);
  process.stdout.write('PASS reject BM6: không cho phạm vi chọn từng đầu sách\n');
  assert.throws(() => promoSandbox.validatePromotionRecords([{ ...percent[0], fixedDiscount:10000 }]), /không nhập giảm cố định/);
  process.stdout.write('PASS reject BM6: không cho dùng đồng thời hai hình thức giảm\n');
}

// Personal notices carry the receiving account id; recipient filtering cannot cross accounts.
{
  const notifyStart = server.indexOf('function addPersonalNotification(');
  const notifyEnd = server.indexOf('async function buildClientState', notifyStart);
  if (notifyStart < 0 || notifyEnd < 0) throw new Error('Không tìm thấy cơ chế thông báo cá nhân.');
  const notifySandbox = { uid: prefix => `${prefix}TEST`, Date };
  vm.createContext(notifySandbox);
  vm.runInContext(`${server.slice(notifyStart, notifyEnd)}; this.addPersonalNotification = addPersonalNotification;`, notifySandbox);
  const accountA = { notifications:[] }, accountB = { notifications:[] };
  notifySandbox.addPersonalNotification(accountA, 'USER_A', 'Đơn hàng A đã được tiếp nhận.', 'success');
  notifySandbox.addPersonalNotification(accountB, 'USER_B', 'Chương trình ưu đãi mới.', 'info');
  assert.equal(accountA.notifications.filter(item => item.recipientUserId === 'USER_A').length, 1);
  assert.equal(accountA.notifications.some(item => item.recipientUserId === 'USER_B'), false);
  assert.equal(accountB.notifications.some(item => item.recipientUserId === 'USER_A'), false);
  process.stdout.write('PASS thông báo cá nhân: USER_A và USER_B không nhìn thấy thông báo của nhau\n');
}

process.stdout.write('BUSINESS RULE TESTS: PASS (6 workflows + negative cases + BM6 and notification isolation checks).\n');
