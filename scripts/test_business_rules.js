'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const server = fs.readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
const campaignStart = server.indexOf('function activeCustomerCampaign(');
const campaignEnd = server.indexOf('\nfunction localDateOffset(', campaignStart);
const start = server.indexOf('function validationError(');
const end = server.indexOf('function mergeAllowedState(', start);
if (campaignStart < 0 || campaignEnd < 0 || start < 0 || end < 0) {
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
  `${server.slice(campaignStart, campaignEnd)}\n${server.slice(start, end)}; this.validateStateTransition = validateStateTransition;`,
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
  expectFail('không cho kéo dài thời hạn trả sách quá 7 ngày', previous, extendedPolicy, /cố định là 7 ngày/);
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
