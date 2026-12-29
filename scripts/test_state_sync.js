'use strict';
// Kiểm tra phần gộp dữ liệu khi hai người lưu cùng lúc và các hàm ngày tháng trong app.js.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const cut = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `không tìm thấy đoạn mã: ${from}`);
  return app.slice(start, end);
};
const plain = value => JSON.parse(JSON.stringify(value));

const sync = {};
vm.createContext(sync);
vm.runInContext(`${cut('const VIEW_KEYS', 'function rememberPage()')}; this.mergeState=mergeState;`, sync);
const base = {
  page:'sales', books:[{id:'S1',stock:100,price:10},{id:'S2',stock:50,price:20}], customers:[{id:'K1',debt:5000,name:'A'}],
  invoices:[{id:'H1'}], inventoryMoves:[{ref:'H1',qty:-1}], notifications:[{id:'1',text:'cũ'}]
};
const mine = plain(base);
mine.page = 'import'; mine.books[0].stock += 150; mine.inventoryMoves.push({ref:'P1',qty:150});
mine.notifications.unshift({id:'NT1',text:'của tôi',local:true});
const fresh = plain(base);
fresh.revision = 9; fresh.books[0].stock -= 3; fresh.books[0].price = 12; fresh.customers[0].debt += 700;
fresh.invoices.push({id:'H2'}); fresh.inventoryMoves.push({ref:'H2',qty:-3}); fresh.notifications.unshift({id:'2',text:'mới'});
const merged = plain(sync.mergeState(base, mine, fresh));
assert.equal(merged.books[0].stock, 247);
assert.equal(merged.books[0].price, 12);
assert.equal(merged.customers[0].debt, 5700);
assert.deepEqual(merged.invoices.map(item => item.id), ['H1','H2']);
assert.deepEqual(merged.inventoryMoves.map(item => item.ref), ['H1','H2','P1']);
assert.deepEqual(merged.notifications.map(item => item.id), ['NT1','2','1']);
assert.equal(merged.page, 'import');
assert.equal(merged.revision, 9);
console.log('PASS hai người lưu cùng lúc: tồn kho, công nợ, chứng từ và thông báo của cả hai đều được giữ.');

const removed = plain(base); removed.books = removed.books.filter(book => book.id !== 'S2');
assert.deepEqual(plain(sync.mergeState(base, removed, fresh)).books.map(book => book.id), ['S1']);
console.log('PASS dòng đã xóa không quay lại sau khi gộp.');

const dates = {};
vm.createContext(dates);
vm.runInContext(`${cut('const localISO', 'const dateTimeVN')}; ${cut('const addDays', '\n')}; ${cut('const addMonths', '\n')}; Object.assign(this,{dateVN,addDays,addMonths});`, dates);
assert.equal(dates.addMonths('2026-01-31', 1), '2026-02-28');
assert.equal(dates.addMonths('2026-12-28', 1), '2027-01-28');
assert.equal(dates.addDays('2026-12-31', 1), '2027-01-01');
assert.equal(dates.dateVN('2026-12-28T09:00:00'), '28/12/2026');
assert.equal(dates.dateVN('khong-phai-ngay'), '—');
console.log('PASS hạn thẻ/khuyến mãi không lệch ngày; không còn Invalid Date.');
console.log('STATE SYNC TESTS: PASS.');
