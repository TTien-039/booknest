'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

const serverStart = server.indexOf('function addOrderEvent(');
const serverEnd = server.indexOf('function invoiceFromOrder(', serverStart);
assert.ok(serverStart >= 0 && serverEnd > serverStart, 'order helper functions must exist');
const serverSandbox = {
  toInteger: value => Number.isFinite(Number(value || 0)) ? Math.trunc(Number(value || 0)) : 0,
  uid: prefix => `${prefix}TEST`,
  toMoney: value => Number.isFinite(Number(value || 0)) ? Math.round(Number(value || 0)) : 0
};
vm.createContext(serverSandbox);
vm.runInContext(`${server.slice(serverStart, serverEnd)}; this.orderReservedLines=orderReservedLines; this.releaseOrderHold=releaseOrderHold; this.addOrderEvent=addOrderEvent;`, serverSandbox);

const order = { id:'DH_TEST', status:'CHO_XAC_NHAN', items:[{bookId:'S1',qty:2,giftQty:1},{bookId:'S2',qty:1,giftQty:0}] };
const reserved = serverSandbox.orderReservedLines(order);
assert.equal(reserved.get('S1'), 3);
assert.equal(reserved.get('S2'), 1);
console.log('PASS giữ chỗ tồn kho tính cả sách mua và sách tặng.');

const state = { books:[{id:'S1',stock:50,reserved:3},{id:'S2',stock:30,reserved:1}] };
serverSandbox.releaseOrderHold(state, order);
assert.equal(state.books[0].reserved, 0);
assert.equal(state.books[0].stock, 50, 'hủy đơn chỉ bỏ giữ chỗ, không trừ tồn vật lý');
console.log('PASS hủy đơn trả lại giữ chỗ, không làm thay đổi tồn vật lý.');

const deliveryState = { books:[{id:'S1',stock:50,reserved:3},{id:'S2',stock:30,reserved:1}] };
serverSandbox.releaseOrderHold(deliveryState, order, {deliver:true});
assert.equal(deliveryState.books[0].reserved, 0);
assert.equal(deliveryState.books[0].stock, 47, 'giao hoàn tất mới trừ tồn vật lý');
assert.equal(deliveryState.books[1].stock, 29);
console.log('PASS giao thành công mới trừ tồn vật lý và xóa giữ chỗ.');

const progressStart = app.indexOf('function renderOrderProgress(');
const progressEnd = app.indexOf('function renderCustomerOrders(', progressStart);
assert.ok(progressStart >= 0 && progressEnd > progressStart, 'order progress renderer must exist');
const uiSandbox = { escapeHTML: value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])) };
vm.createContext(uiSandbox);
vm.runInContext(`${app.slice(progressStart, progressEnd)}; this.renderOrderProgress=renderOrderProgress;`, uiSandbox);
const cases = [
  ['CHO_XAC_NHAN', ['pending','pending','pending']],
  ['CHO_THANH_TOAN', ['pending','pending','pending']],
  ['DA_XAC_NHAN', ['active','pending','pending']],
  ['DANG_CHUAN_BI', ['done','active','pending']],
  ['DANG_GIAO', ['done','done','active']],
  ['HOAN_THANH', ['done','done','done']]
];
for (const [status, expected] of cases) {
  const html = uiSandbox.renderOrderProgress({status});
  const got = [...html.matchAll(/<li class="(done|active|pending)">/g)].map(match => match[1]);
  assert.deepEqual(got, expected, `timeline for ${status}`);
}
assert.match(uiSandbox.renderOrderProgress({status:'DA_HUY',cancelReason:'Khách hủy'}), /Đơn hàng đã hủy/);
console.log('PASS timeline ba bước xám → xanh/✓ liên tục; trạng thái hủy hiển thị riêng.');

assert.match(server, /if\(!\['CHO_XAC_NHAN','CHO_THANH_TOAN'\]\.includes\(order\.status\)\)/);
assert.match(server, /'DA_XAC_NHAN':\['CHO_XAC_NHAN'\]/);
assert.match(server, /'DANG_CHUAN_BI':\['DA_XAC_NHAN'\]/);
assert.match(server, /'DANG_GIAO':\['DANG_CHUAN_BI'\]/);
assert.match(server, /'HOAN_THANH':\['DANG_GIAO'\]/);
assert.match(server, /'DA_HUY':\['CHO_XAC_NHAN','CHO_THANH_TOAN','DA_XAC_NHAN','DANG_CHUAN_BI'\]/);
assert.match(server, /payment\.status==='THANH_CONG'\) payment\.status='CAN_HOAN'/);
assert.match(server, /Khoản thanh toán đang chờ nhà sách đối soát và hoàn tiền/);
assert.match(server, /if\(target==='HOAN_THANH'\)[\s\S]*?invoiceFromOrder\(order,state\)/);
assert.match(app, /order\.status==='DA_XAC_NHAN'[\s\S]*?Hủy đơn \/ cần hoàn tiền/);
assert.match(app, /order\.status==='DANG_CHUAN_BI'[\s\S]*?Hủy đơn \/ cần hoàn tiền/);
console.log('PASS server chặn hủy sau khi nhà sách xác nhận và chặn nhảy bước trạng thái.');

assert.match(server, /async function notifyRole\(connection, role, message, type='info'\)/);
assert.match(server, /recipientUserId: userId/);
assert.match(server, /filter\(item => item\.recipientUserId === user\.MaNguoiDung\)/);
console.log('PASS thông báo được ghi và lọc theo mã tài khoản nhận.');

console.log('ORDER FLOW TESTS: PASS.');
