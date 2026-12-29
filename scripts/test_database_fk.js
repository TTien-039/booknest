'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

async function main() {
// Regression: the demo customer must exist before the demo user is inserted.
{
  const seedStart = server.indexOf('async function ensureDemoCustomer()');
  const seedEnd = server.indexOf('async function requireAuth(', seedStart);
  assert.ok(seedStart >= 0 && seedEnd > seedStart, 'demo customer/user seed helpers must exist');
  const statements = [];
  let customerExists = false;
  const users = new Set();
  const fakePool = {
    async execute(sql, params = []) {
      statements.push(sql);
      if (sql.includes('SELECT MaKhachHang FROM KHACHHANG WHERE MaKhachHang=?')) {
        return [[...(customerExists ? [{MaKhachHang:'KH001'}] : [])], []];
      }
      if (sql.includes('SELECT MaKhachHang FROM KHACHHANG WHERE DienThoai=?')) return [[], []];
      if (sql.includes('INSERT INTO KHACHHANG')) { customerExists = true; return [{affectedRows:1}, []]; }
      if (sql.includes('SELECT MaNguoiDung, TaiKhoan FROM NGUOIDUNG')) {
        return [[...(users.has(params[1]) ? [{MaNguoiDung:params[0],TaiKhoan:params[1]}] : [])], []];
      }
      if (sql.includes('SELECT MaNguoiDung FROM NGUOIDUNG WHERE MaKhachHang=?')) return [[], []];
      if (sql.includes('SELECT MaKhachHang FROM KHACHHANG WHERE MaKhachHang=?')) return [[{MaKhachHang:'KH001'}], []];
      if (sql.includes('INSERT INTO NGUOIDUNG')) { users.add(params[2]); return [{affectedRows:1}, []]; }
      return [[], []];
    },
    async query(sql) {
      statements.push(sql);
      if (sql.includes("SELECT MaNguoiDung, HoTen FROM NGUOIDUNG WHERE VaiTro='customer'")) return [[{MaNguoiDung:'U004',HoTen:'Khách demo'}], []];
      return [[{total:0}], []];
    }
  };
  const sandbox = {
    pool:fakePool,
    parseState:raw=>typeof raw==='string'?JSON.parse(raw):raw,
    bcrypt:{hash:async value=>`hash:${value}`},
    DEMO_USERS:[{id:'U004',name:'Khách demo',username:'kh001',password:'test123',role:'customer',customerId:'KH001'}],
    readUserState:async()=>({notifications:[]}),
    addPersonalNotification:(personal,userId,message)=>{personal.notifications=[{recipientUserId:userId,text:message}];},
    writeUserState:async()=>{}
  };
  vm.createContext(sandbox);
  vm.runInContext(`${server.slice(seedStart, seedEnd)}; this.seedDemoUsers=seedDemoUsers;`, sandbox);
  await sandbox.seedDemoUsers();
  const customerInsert = statements.findIndex(sql=>sql.includes('INSERT INTO KHACHHANG'));
  const userInsert = statements.findIndex(sql=>sql.includes('INSERT INTO NGUOIDUNG'));
  assert.ok(customerInsert >= 0 && userInsert > customerInsert, 'KH001 must be inserted before NGUOIDUNG references it');
  console.log('PASS khởi tạo hồ sơ KH001 trước tài khoản demo kh001.');
}

// Regression: normalized sync must not delete customer/member-tier parent rows still referenced by FKs.
{
  const helperStart = server.indexOf('async function upsertRows(');
  const helperEnd = server.indexOf('function reportData(', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'upsert/FK-safe customer helpers must exist');
  const sqlLog = [];
  const sandbox = {
    async:undefined,
    asyncNoop:undefined,
  };
  const connection = {
    async execute(sql, params=[]) { sqlLog.push({kind:'execute',sql,params}); return [{affectedRows:0},[]]; },
    async query(sql, params=[]) { sqlLog.push({kind:'query',sql,params}); return [{affectedRows:1},[]]; }
  };
  sandbox.connection=connection;
  vm.createContext(sandbox);
  vm.runInContext(`${server.slice(helperStart, helperEnd)}; this.syncCustomerRows=syncCustomerRows; this.upsertRows=upsertRows;`, sandbox);
  await sandbox.syncCustomerRows(connection,['MaKhachHang','TenKhachHang','DienThoai'],[['KH001','Khách demo','0900000000']]);
  const deleteCustomer = sqlLog.find(entry=>entry.sql.startsWith('DELETE FROM KHACHHANG'));
  assert.ok(deleteCustomer && deleteCustomer.sql.includes('MaKhachHang NOT IN (SELECT MaKhachHang FROM NGUOIDUNG WHERE MaKhachHang IS NOT NULL)'), 'delete may only remove customers not referenced by any login');
  const customerUpsert = sqlLog.find(entry=>entry.sql.startsWith('INSERT INTO KHACHHANG'));
  assert.ok(customerUpsert && customerUpsert.sql.includes('ON DUPLICATE KEY UPDATE'), 'existing customer rows must be updated, not wholesale deleted');
  assert.ok(!/['"]KHACHHANG['"],\s*'HANGTHE'/.test(server), 'deleteOrder must no longer delete parent customer/tier tables');
  console.log('PASS đồng bộ KHACHHANG bằng upsert và giữ hồ sơ đang được NGUOIDUNG tham chiếu.');
}


console.log('DATABASE FK REGRESSION TESTS: PASS.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
