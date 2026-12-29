'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const createRecords = require('./records');
require('dotenv').config();

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8mb' }));

// Express 4 không tự bắt lỗi của handler async: một truy vấn lỗi nằm ngoài try/catch
// (ví dụ pool.getConnection() khi MySQL vừa ngắt) sẽ làm sập tiến trình Node.
// Bọc mọi handler để lỗi luôn đi tới middleware xử lý lỗi ở cuối tệp.
const asyncHandler = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
for (const method of ['get', 'post', 'put', 'delete']) {
  const register = app[method].bind(app);
  app[method] = (route, ...handlers) => register(route, ...handlers.map(asyncHandler));
}

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_DATABASE || 'booknest',
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_POOL_LIMIT || 5),
  queueLimit: 0,
  charset: 'utf8mb4',
  timezone: '+07:00',
  ssl: String(process.env.DB_SSL || 'false').toLowerCase() === 'true' ? { rejectUnauthorized: true } : undefined
});

const DEMO_USERS = [
  { id: 'U001', name: 'Quản lý cửa hàng', username: 'manager', password: 'ql123456', role: 'manager', active: true },
  { id: 'U002', name: 'Nhân viên kho', username: 'kho', password: 'kho123456', role: 'warehouse', active: true },
  { id: 'U003', name: 'Thu ngân', username: 'thungan', password: 'tn123456', role: 'cashier', active: true },
  { id: 'U004', name: 'Khách hàng Trần Minh Anh', username: 'kh001', password: 'kh123456', role: 'customer', customerId: 'KH001', active: true },
  { id: 'U005', name: 'Giám đốc', username: 'giamdoc', password: 'gd123456', role: 'director', active: true }
];

function sendError(res, status, message) {
  return res.status(status).json({ message });
}
function parseCookies(req) {
  const result = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try { result[key] = decodeURIComponent(value); } catch { result[key] = value; }
  }
  return result;
}
function sessionCookie(token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `booknest_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`;
}
function clearSessionCookie() {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `booknest_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
function dateTime(value) {
  if (!value) return null;
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text} 00:00:00`;
  return text.replace('T', ' ').replace(/\.\d{3}Z?$/, '').slice(0, 19);
}
function dateOnly(value) {
  if (!value) return null;
  // Cột DATE/DATETIME của mysql2 trả về đối tượng Date theo múi giờ +07:00.
  if (value instanceof Date) return new Date(value.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}
// Trạng thái xem riêng của từng trình duyệt; không được lưu chung cho mọi tài khoản.
function dropViewState(state) {
  delete state.page; delete state.ui; delete state.baseMonth; delete state.returnRequests;
  return state;
}
function safeState(state) {
  const copy = dropViewState(structuredClone(state || {}));
  // Số phiên bản tăng ở mỗi lần ghi để phát hiện trình duyệt đang giữ dữ liệu cũ.
  copy.revision = toInteger(copy.revision) + 1;
  copy.currentUserId = null;
  delete copy.notifications;
  delete copy.cart;
  copy.orders = Array.isArray(copy.orders) ? copy.orders : [];
  copy.orderPayments = Array.isArray(copy.orderPayments) ? copy.orderPayments : [];
  copy.role = null;
  if (Array.isArray(copy.users)) copy.users = copy.users.map(({ password, ...user }) => user);
  return copy;
}
function parseState(raw) {
  if (!raw) return null;
  const state = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
  if (state && typeof state === 'object') dropViewState(state);
  if (state && typeof state === 'object') { state.orders = Array.isArray(state.orders) ? state.orders : []; state.orderPayments = Array.isArray(state.orderPayments) ? state.orderPayments : []; }
  if (Array.isArray(state?.promotions)) state.promotions = state.promotions.map(promotion => {
    const clean = { ...promotion };
    // BM6/QĐ6 chỉ áp dụng theo tổng hóa đơn; loại bỏ cấu hình phạm vi sách cũ.
    delete clean.allBooks; delete clean.bookIds; delete clean.condition; delete clean.scope;
    return clean;
  });
  return state;
}
function toMoney(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? Math.round(n) : 0;
}
function toInteger(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}
function activeCustomerCampaign(book, date) {
  const campaign=book?.customerCampaign;
  if(!campaign||!['promotion','offer'].includes(campaign.type))return null;
  const day=dateOnly(date);
  if((campaign.start&&dateOnly(campaign.start)>day)||(campaign.end&&dateOnly(campaign.end)<day))return null;
  const rate=Number(campaign.discountPercent);
  return Number.isFinite(rate)&&rate>0&&rate<=100?campaign:null;
}
function localDateOffset(days=0) {
  const date=new Date(Date.now()+7*3600000);
  date.setUTCDate(date.getUTCDate()-Number(days||0));
  return date.toISOString().slice(0,10);
}
function uid(prefix) {
  return `${prefix}${Date.now().toString().slice(-8)}${crypto.randomInt(10, 99)}`;
}

function hmacSha256Hex(key, value) {
  return crypto.createHmac('sha256', String(key)).update(String(value)).digest('hex');
}
function safeHexEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length || left.length % 2 !== 0) return false;
  try { return crypto.timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex')); }
  catch { return false; }
}
function zaloPayConfigured() {
  return Boolean(process.env.ZLP_APP_ID && process.env.ZLP_KEY1 && process.env.ZLP_KEY2 && process.env.BASE_URL);
}
async function makeQrDataUrl(content) {
  return QRCode.toDataURL(String(content), { errorCorrectionLevel:'M', margin:2, width:320, color:{dark:'#173c2c',light:'#ffffff'} });
}

function makeZaloPayTransactionId(orderId) {
  const localNow = new Date(Date.now() + 7 * 3600 * 1000);
  const yymmdd = localNow.toISOString().slice(2, 10).replace(/-/g, '');
  return `${yymmdd}_${String(orderId).slice(-12)}`;
}

async function ensureDemoCustomer() {
  const [[existing]] = await pool.execute(
    'SELECT MaKhachHang FROM KHACHHANG WHERE MaKhachHang=? LIMIT 1', ['KH001']
  );
  if (existing) return;

  // Tài khoản demo kh001 có FK tới KH001. Tạo hồ sơ khách trước khi tạo tài khoản.
  let phone = '0901234567';
  const [phoneRows] = await pool.execute(
    'SELECT MaKhachHang FROM KHACHHANG WHERE DienThoai=? LIMIT 1', [phone]
  );
  if (phoneRows.length) {
    let candidate = '';
    do {
      candidate = `09${String(crypto.randomInt(10000000, 99999999))}`;
      const [matches] = await pool.execute(
        'SELECT MaKhachHang FROM KHACHHANG WHERE DienThoai=? LIMIT 1', [candidate]
      );
      if (!matches.length) break;
      candidate = '';
    } while (!candidate);
    phone = candidate;
  }
  await pool.execute(
    `INSERT INTO KHACHHANG
      (MaKhachHang, TenKhachHang, DienThoai, Email, DiaChi, NgaySinh, TienNo, TongTienDaMua)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['KH001', 'Trần Minh Anh', phone, 'minhanh@example.com',
      'Quận 3, TP. Hồ Chí Minh', '2002-05-18', 250000, 1250000]
  );
}

async function seedDemoUsers() {
  // Tài khoản mẫu đã bị Quản lý xóa thì không tự tạo lại ở lần khởi động sau.
  const [stateRows] = await pool.query('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
  const deletedUserIds = new Set(stateRows.length ? parseState(stateRows[0].StateJson)?.deletedUserIds || [] : []);
  // Chạy trước mọi INSERT NGUOIDUNG để không vi phạm fk_nguoidung_khachhang.
  if (!deletedUserIds.has('U004')) await ensureDemoCustomer();

  // Seed từng tài khoản còn thiếu. Nếu lần khởi động trước dừng giữa chừng,
  // lần sau vẫn tạo nốt các tài khoản còn thiếu thay vì bỏ qua toàn bộ.
  for (const user of DEMO_USERS) {
    if (deletedUserIds.has(user.id)) continue;
    const [existing] = await pool.execute(
      'SELECT MaNguoiDung, TaiKhoan FROM NGUOIDUNG WHERE MaNguoiDung=? OR TaiKhoan=? LIMIT 1',
      [user.id, user.username]
    );
    if (existing.length) continue;

    if (user.customerId) {
      const [[customer]] = await pool.execute(
        'SELECT MaKhachHang FROM KHACHHANG WHERE MaKhachHang=? LIMIT 1', [user.customerId]
      );
      if (!customer) throw new Error(`Không thể tạo tài khoản ${user.username}: chưa có hồ sơ khách hàng ${user.customerId}.`);
      const [[linked]] = await pool.execute(
        'SELECT MaNguoiDung FROM NGUOIDUNG WHERE MaKhachHang=? LIMIT 1', [user.customerId]
      );
      if (linked) continue;
    }

    const hash = await bcrypt.hash(user.password, 10);
    await pool.execute(
      `INSERT INTO NGUOIDUNG (MaNguoiDung, HoTen, TaiKhoan, MatKhauHash, VaiTro, MaKhachHang, TrangThai)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [user.id, user.name, user.username, hash, user.role, user.customerId || null]
    );
  }

  const [customers] = await pool.query("SELECT MaNguoiDung, HoTen FROM NGUOIDUNG WHERE VaiTro='customer' AND TrangThai=1");
  for (const user of customers) {
    const personal = await readUserState(pool, user.MaNguoiDung);
    if (!Array.isArray(personal.notifications) || personal.notifications.length === 0) {
      addPersonalNotification(personal, user.MaNguoiDung,
        `Chào mừng ${user.HoTen} đến với BookNest. Bạn có thể tra cứu sách, đặt mua trong giỏ hàng và xem thông báo của riêng mình.`, 'success');
      await writeUserState(pool, user.MaNguoiDung, personal);
    }
  }
}

const DEMO_CUSTOMER_CAMPAIGNS = [
  { bookId:'S001', id:'DEMO_KM_30_S001', name:'Khuyến mãi sách tháng 12 · giảm 30%', type:'promotion', discountPercent:30 },
  { bookId:'S002', id:'DEMO_KM_50_S002', name:'Khuyến mãi sách tháng 12 · giảm 50%', type:'promotion', discountPercent:50 },
  { bookId:'S009', id:'DEMO_KM_30_S009', name:'Khuyến mãi cuối năm · giảm 30%', type:'promotion', discountPercent:30 },
  { bookId:'S012', id:'DEMO_KM_50_S012', name:'Khuyến mãi cuối năm · giảm 50%', type:'promotion', discountPercent:50 },
  { bookId:'S003', id:'DEMO_UD_10_S003', name:'Ưu đãi sách · giảm 10%', type:'offer', discountPercent:10 },
  { bookId:'S005', id:'DEMO_UD_15_S005', name:'Ưu đãi sách · giảm 15%', type:'offer', discountPercent:15 },
  { bookId:'S008', id:'DEMO_UD_10_S008', name:'Ưu đãi sách · giảm 10%', type:'offer', discountPercent:10 }
];

async function applyDemoCustomerPrograms(connection, rawState) {
  const state=structuredClone(rawState||{});
  let changed=false;
  state.books=Array.isArray(state.books)?state.books:[];
  state.customers=Array.isArray(state.customers)?state.customers:[];
  state.invoices=Array.isArray(state.invoices)?state.invoices:[];
  state.orders=Array.isArray(state.orders)?state.orders:[];
  state.inventoryMoves=Array.isArray(state.inventoryMoves)?state.inventoryMoves:[];

  if(state.customerCampaignsSeeded!==true){
    for(const definition of DEMO_CUSTOMER_CAMPAIGNS){
      const book=state.books.find(item=>item.id===definition.bookId);
      if(!book)continue;
      if(!book.customerCampaign){
        book.customerCampaign={...definition,start:'2026-12-01',end:'2027-12-31',returnable:definition.type!=='promotion',demo:true};
        changed=true;
      }
    }
    state.customerCampaignsSeeded=true;
    changed=true;
  }

  const [customerRows]=await connection.execute('SELECT * FROM KHACHHANG WHERE MaKhachHang=? LIMIT 1',['KH001']);
  const [userRows]=await connection.execute("SELECT MaNguoiDung FROM NGUOIDUNG WHERE MaKhachHang=? AND VaiTro='customer' ORDER BY (TrangThai=1) DESC, MaNguoiDung LIMIT 1",['KH001']);
  const customerRow=customerRows[0], customerUserId=userRows[0]?.MaNguoiDung;
  if(!customerRow||!customerUserId)return {state,changed};
  let customer=state.customers.find(item=>item.id==='KH001');
  if(!customer){customer=mapCustomerRow(customerRow);state.customers.push(customer);changed=true;}

  const sampleOrders=[
    {orderId:'DHDEMO001',invoiceId:'HDDEMO001',returnId:'YCDEMO001',bookId:'S003',daysAgo:1,reason:'[DỮ LIỆU MẪU] Khách muốn kiểm tra quy trình xác nhận yêu cầu trả sách.'},
    {orderId:'DHDEMO002',invoiceId:'HDDEMO002',returnId:'YCDEMO002',bookId:'S005',daysAgo:2,reason:'[DỮ LIỆU MẪU] Khách gửi yêu cầu trả để kiểm tra thao tác từ chối hoặc chấp nhận.'}
  ];
  const factor=Number(state.settings?.salePriceFactor||1.05);
  const deletedDemoIds=new Set(state.deletedDemoIds||[]);
  for(const sample of sampleOrders){
    // Dữ liệu mẫu đã bị xóa thì không tự tạo lại.
    if(deletedDemoIds.has(sample.orderId)||deletedDemoIds.has(sample.invoiceId))continue;
    const existingOrder=state.orders.some(item=>item.id===sample.orderId);
    const existingInvoice=state.invoices.some(item=>item.id===sample.invoiceId);
    if(existingOrder&&existingInvoice)continue;
    const book=state.books.find(item=>item.id===sample.bookId);
    if(!book||toInteger(book.stock)<=0)continue;
    const date=localDateOffset(sample.daysAgo);
    const campaign=activeCustomerCampaign(book,date);
    const baseUnitPrice=Math.round(toMoney(book.costPrice)*factor);
    const rate=campaign?Number(campaign.discountPercent):0;
    const unitPrice=Math.max(0,Math.round(baseUnitPrice*(1-rate/100)));
    const subtotal=unitPrice;
    const order={
      id:sample.orderId,customerId:'KH001',promotionId:null,channel:'ONLINE',paymentMethod:'COD',onlineProvider:null,
      status:'HOAN_THANH',paymentStatus:'DA_THANH_TOAN',recipientName:customer.name,recipientPhone:customer.phone||'',
      shippingAddress:customer.address||'Địa chỉ nhận hàng mẫu',subtotal,discount:0,shippingFee:0,payable:subtotal,
      date:`${date} 12:00:00`,paymentDeadline:null,invoiceId:sample.invoiceId,cancelReason:'',
      items:[{bookId:book.id,qty:1,giftQty:0,unitPrice,baseUnitPrice,campaignType:campaign?.type||'regular',campaignDiscountRate:rate,returnable:campaign?.type!=='promotion'}],
      statusHistory:[{status:'HOAN_THANH',note:'Đơn hàng dữ liệu mẫu đã giao thành công để kiểm tra quy trình trả hàng.',actor:'Dữ liệu mẫu',at:`${date} 12:00:00`}],demo:true
    };
    const invoice={
      id:sample.invoiceId,date:`${date} 12:00:00`,customerId:'KH001',
      items:[{bookId:book.id,qty:1,unitPrice,basePrice:baseUnitPrice,discountRate:rate,total:unitPrice,returnedQty:0,campaignType:campaign?.type||'regular',campaignDiscountRate:rate,returnable:campaign?.type!=='promotion'}],
      giftItems:[],subtotal,discount:0,total:subtotal,paid:subtotal,debt:0,amountDue:0,change:0,
      promotionId:null,giftBook:false,orderType:'online',shippingAddress:customer.address||'Địa chỉ nhận hàng mẫu',
      paymentMethod:'COD',paymentStatus:'DA_THANH_TOAN',orderId:sample.orderId,demo:true
    };
    if(!existingOrder){state.orders.push(order);changed=true;}
    if(!existingInvoice){state.invoices.push(invoice);changed=true;}
    if(!existingOrder){
      book.stock=Math.max(0,toInteger(book.stock)-1);
      state.inventoryMoves.push({date,bookId:book.id,qty:-1,type:'sale',ref:sample.invoiceId});
      customer.totalSpent=toMoney(customer.totalSpent)+subtotal;
      changed=true;
    }
  }

  return {state,changed,customerUserId};
}

async function ensureDemoReturnRequestRows(connection, state, customerUserId) {
  if(!customerUserId)return;
  const samples=[
    {orderId:'DHDEMO001',returnId:'YCDEMO001',reason:'[DỮ LIỆU MẪU] Khách muốn kiểm tra quy trình xác nhận yêu cầu trả sách.'},
    {orderId:'DHDEMO002',returnId:'YCDEMO002',reason:'[DỮ LIỆU MẪU] Khách gửi yêu cầu trả để kiểm tra thao tác từ chối hoặc chấp nhận.'}
  ];
  for(const sample of samples){
    if((state.deletedDemoIds||[]).includes(sample.returnId))continue;
    const order=(state.orders||[]).find(item=>item.id===sample.orderId&&item.customerId==='KH001');
    const invoice=order&&(state.invoices||[]).find(item=>item.id===order.invoiceId);
    if(!order||!invoice||(invoice.items||[]).some(item=>item.campaignType==='promotion'||item.returnable===false))continue;
    const [existing]=await connection.execute(
      'SELECT MaYeuCau FROM YEUCAUTRASACH WHERE MaDonHang=? OR MaYeuCau=? LIMIT 1',
      [sample.orderId,sample.returnId]
    );
    // Yêu cầu mẫu chỉ được tạo một lần; kết quả nhân viên đã xử lý phải được giữ nguyên.
    if(existing.length)continue;
    await connection.execute(
      `INSERT INTO YEUCAUTRASACH (MaYeuCau,MaDonHang,MaNguoiDungKhach,MaKhachHang,LyDo,TrangThai,NgayGui,NgayCapNhat)
       VALUES (?,?,?,?,?,'CHO_TIEP_NHAN',NOW(),NOW())`,
      [sample.returnId,sample.orderId,customerUserId,'KH001',sample.reason]
    );
    await notifyUser(connection,customerUserId,`[DỮ LIỆU MẪU] Nhà sách đã nhận yêu cầu trả sách cho hóa đơn ${invoice.id}. Trạng thái: Đã nhận yêu cầu – đang xem xét.`, 'info');
    await notifyRole(connection,'cashier',`[DỮ LIỆU MẪU] Có yêu cầu trả hàng ${sample.returnId} của khách hàng KH001, đơn ${sample.orderId}. Vui lòng thử nút Xác nhận hoặc Từ chối.`,'info');
    await notifyRole(connection,'manager',`[DỮ LIỆU MẪU] Có yêu cầu trả hàng ${sample.returnId} của khách hàng KH001, đơn ${sample.orderId}.`,'info');
  }
}
async function seedDemoCustomerProgramsAtStartup() {
  const connection=await pool.getConnection();
  try{
    await connection.beginTransaction();
    const [rows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if(!rows.length){await connection.commit();return;}
    const seeded=await applyDemoCustomerPrograms(connection,parseState(rows[0].StateJson));
    if(seeded.changed){
      const stored=safeState(seeded.state);
      await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
      await syncNormalizedTables(connection,stored);
    }
    await ensureDemoReturnRequestRows(connection,seeded.state,seeded.customerUserId);
    await connection.commit();
  }catch(error){await connection.rollback().catch(()=>{});throw error;}
  finally{connection.release();}
}

async function requireAuth(req, res, next) {
  try {
    const token = parseCookies(req).booknest_session;
    if (!token) return sendError(res, 401, 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    const [rows] = await pool.execute(
      `SELECT u.MaNguoiDung, u.HoTen, u.TaiKhoan, u.VaiTro, u.MaKhachHang, u.TrangThai
       FROM PHIEN_DANGNHAP p JOIN NGUOIDUNG u ON u.MaNguoiDung = p.MaNguoiDung
       WHERE p.TokenHash = ? AND p.HetHan > NOW() AND (u.TrangThai = 1 OR u.VaiTro = 'manager' OR LOWER(u.TaiKhoan) = 'manager') LIMIT 1`,
      [tokenHash(token)]
    );
    if (!rows.length) return sendError(res, 401, 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    req.user = rows[0];
    req.sessionTokenHash = tokenHash(token);
    return next();
  } catch (error) {
    return next(error);
  }
}

async function upsertUsers(connection, users) {
  // Kiểm tra trùng trước khi ghi: ON DUPLICATE KEY theo TaiKhoan có thể ghi đè tài khoản của người khác.
  const [currentRows] = await connection.execute('SELECT MaNguoiDung, TaiKhoan, MaKhachHang FROM NGUOIDUNG');
  const submitted = new Map((users || []).filter(user => user?.id).map(user => [String(user.id), user]));
  const usernames = new Map(), linkedCustomers = new Map();
  const accounts = [
    ...currentRows.filter(row => !submitted.has(String(row.MaNguoiDung))).map(row => ({ id: row.MaNguoiDung, username: row.TaiKhoan, customerId: row.MaKhachHang })),
    ...submitted.values()
  ];
  for (const account of accounts) {
    const username = String(account.username || '').trim().toLowerCase();
    if (usernames.has(username)) validationError(`Tên đăng nhập “${username}” đã tồn tại.`, 409);
    usernames.set(username, account.id);
    if (!account.customerId) continue;
    if (linkedCustomers.has(String(account.customerId))) validationError(`Hồ sơ khách hàng ${account.customerId} đã được liên kết với tài khoản khác.`, 409);
    linkedCustomers.set(String(account.customerId), account.id);
  }
  // Tài khoản manager là tài khoản hệ thống: không cho khóa, hạ vai trò hoặc vô hiệu hóa.
  for (const user of users || []) {
    if (!user?.id || !user?.username || !user?.role || !user?.name) continue;
    const [existingRows] = await connection.execute(
      'SELECT TaiKhoan, VaiTro, TrangThai FROM NGUOIDUNG WHERE MaNguoiDung=? LIMIT 1', [user.id]
    );
    const existing = existingRows[0] || null;
    const protectedManager = existing?.VaiTro === 'manager'
      || String(existing?.TaiKhoan || '').toLowerCase() === 'manager'
      || String(user.username || '').toLowerCase() === 'manager';
    const effectiveRole = protectedManager ? 'manager' : user.role;
    const effectiveStatus = effectiveRole === 'manager' ? 1 : (user.active === false ? 0 : 1);
    const password = String(user.password || '');

    if (password) {
      if (password.length < 6) validationError(`Mật khẩu của tài khoản ${user.username} phải có ít nhất 6 ký tự.`);
      const hash = await bcrypt.hash(password, 10);
      await connection.execute(
        `INSERT INTO NGUOIDUNG (MaNguoiDung, HoTen, TaiKhoan, MatKhauHash, VaiTro, MaKhachHang, TrangThai)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE HoTen=VALUES(HoTen), TaiKhoan=VALUES(TaiKhoan), MatKhauHash=VALUES(MatKhauHash),
           VaiTro=VALUES(VaiTro), MaKhachHang=VALUES(MaKhachHang), TrangThai=VALUES(TrangThai)`,
        [user.id, user.name, user.username, hash, effectiveRole, user.customerId || null, effectiveStatus]
      );
    } else {
      await connection.execute(
        `UPDATE NGUOIDUNG SET HoTen=?, TaiKhoan=?, VaiTro=?, MaKhachHang=?, TrangThai=? WHERE MaNguoiDung=?`,
        [user.name, user.username, effectiveRole, user.customerId || null, effectiveStatus, user.id]
      );
    }

    // Chỉ xóa bộ đếm khi Quản lý chủ động mở lại tài khoản đã bị khóa.
    if (existing && Number(existing.TrangThai) !== 1 && effectiveStatus === 1 && effectiveRole !== 'manager') {
      await connection.execute(
        'UPDATE NGUOIDUNG SET SoLanDangNhapSai=0, BiKhoaTuDong=0 WHERE MaNguoiDung=?', [user.id]
      );
    }
  }
}
async function readUserState(connection, userId) {
  const [rows] = await connection.execute('SELECT StateJson FROM BOOKNEST_USER_STATE WHERE MaNguoiDung=?', [userId]);
  return rows.length ? (parseState(rows[0].StateJson) || {}) : {};
}

async function writeUserState(connection, userId, value) {
  const safe = {
    notifications: (Array.isArray(value?.notifications) ? value.notifications : [])
      .filter(item => item && typeof item.text === 'string')
      .slice(0, 50)
      .map(item => ({ id: item.id || uid('NT'), recipientUserId: userId, text: item.text.slice(0, 500), date: dateOnly(item.date) || new Date().toISOString().slice(0,10), type: ['success','warning','error','info'].includes(item.type) ? item.type : 'info' })),
    cart: (Array.isArray(value?.cart) ? value.cart : [])
      .filter(item => item && typeof item.bookId === 'string')
      .map(item => ({ bookId: item.bookId, qty: Math.max(1, Math.min(99, toInteger(item.qty))) }))
      .slice(0, 100)
  };
  await connection.execute(
    `INSERT INTO BOOKNEST_USER_STATE (MaNguoiDung, StateJson) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE StateJson=VALUES(StateJson)`, [userId, JSON.stringify(safe)]
  );
  return safe;
}

// Bổ sung hồ sơ có trong bảng KHACHHANG nhưng chưa có trong snapshot (dữ liệu tạo từ bản cũ).
async function addMissingCustomers(connection, state) {
  const [rows] = await connection.execute('SELECT * FROM KHACHHANG ORDER BY TenKhachHang');
  state.customers = Array.isArray(state.customers) ? state.customers : [];
  const known = new Set(state.customers.map(item => item.id));
  for (const row of rows) if (!known.has(row.MaKhachHang)) state.customers.push(mapCustomerRow(row));
  return state;
}

function mapCustomerRow(row) {
  const tier = row.MaHangThe === 'HT001' ? 0 : row.MaHangThe === 'HT002' ? 1 : row.MaHangThe === 'HT003' ? 2 : null;
  const discounts = [5, 10, 20], caps = [30000, 80000, 150000], fees = [50000, 100000, 200000];
  return {
    id: row.MaKhachHang, name: row.TenKhachHang, phone: row.DienThoai || '', email: row.Email || '',
    address: row.DiaChi || '', birthDate: dateOnly(row.NgaySinh) || '', debt: toMoney(row.TienNo),
    totalSpent: toMoney(row.TongTienDaMua), openingDebt: 0,
    membership: row.MaTheTV && tier !== null ? {
      id: row.MaTheTV, tier, discount: discounts[tier], cap: caps[tier], fee: toMoney(row.PhiDangKyThe || fees[tier]),
      duration: row.LoaiTheDangKy === 'Thẻ năm' ? 'year' : 'month', start: row.NgayLapThe ? dateOnly(row.NgayLapThe) : '',
      expires: dateOnly(row.NgayHetHan) || ''
    } : null
  };
}

function validatePromotionRecords(promotions) {
  const ids = new Set();
  for (const p of promotions || []) {
    if (!p?.id || !p?.name || !p?.start || !p?.end) throw Object.assign(new Error('Chương trình khuyến mãi phải có mã, tên và thời gian hiệu lực.'), {statusCode:400});
    if (ids.has(String(p.id))) throw Object.assign(new Error(`Mã chương trình ${p.id} bị trùng.`), {statusCode:400});
    ids.add(String(p.id));
    if (dateOnly(p.end) < dateOnly(p.start)) throw Object.assign(new Error(`Chương trình ${p.name}: ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.`), {statusCode:400});
    const min = Number(p.minInvoice ?? 0);
    const max = p.maxInvoice === null || p.maxInvoice === undefined || p.maxInvoice === '' ? null : Number(p.maxInvoice);
    if (!Number.isFinite(min) || min < 0 || (max !== null && (!Number.isFinite(max) || max < min))) {
      throw Object.assign(new Error(`Chương trình ${p.name}: giá trị hóa đơn tối thiểu/tối đa không hợp lệ.`), {statusCode:400});
    }
    if (Array.isArray(p.bookIds) && p.bookIds.length) throw Object.assign(new Error('Khuyến mãi áp dụng theo tổng hóa đơn, không chọn từng đầu sách.'), {statusCode:400});
    if (p.giftBook && (!Array.isArray(p.giftBookItems) || !p.giftBookItems.length || p.giftBookItems.some(g => !g.bookId || !Number.isInteger(Number(g.qty)) || Number(g.qty) < 1))) validationError(`Chương trình ${p.name}: đã bật tặng sách thì phải cấu hình ít nhất một đầu sách tặng và số lượng hợp lệ.`);
    if (p.discountType === 'percent') {
      const rate = Number(p.discountRate);
      const cap = Number(p.discountCap);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100 || !Number.isFinite(cap) || cap <= 0 || p.fixedDiscount !== null && p.fixedDiscount !== undefined && p.fixedDiscount !== '') {
        throw Object.assign(new Error(`Chương trình ${p.name}: giảm theo tỷ lệ cần mức giảm 0–100%, số tiền giảm tối đa > 0 và không nhập giảm cố định.`), {statusCode:400});
      }
    } else if (p.discountType === 'fixed') {
      const fixed = Number(p.fixedDiscount);
      if (!Number.isFinite(fixed) || fixed <= 0 || p.discountRate !== null && p.discountRate !== undefined && p.discountRate !== '' || p.discountCap !== null && p.discountCap !== undefined && p.discountCap !== '') {
        throw Object.assign(new Error(`Chương trình ${p.name}: giảm cố định cần số tiền > 0 và không nhập đồng thời hình thức giảm theo tỷ lệ.`), {statusCode:400});
      }
    } else {
      throw Object.assign(new Error(`Chương trình ${p.name}: phải chọn đúng một hình thức giảm giá.`), {statusCode:400});
    }
  }
}

async function notifyCustomerAccount(connection, customerId, message, type='info') {
  if (!customerId) return;
  const [users] = await connection.execute(
    "SELECT MaNguoiDung FROM NGUOIDUNG WHERE MaKhachHang=? AND VaiTro='customer' AND TrangThai=1",
    [customerId]
  );
  for (const user of users) {
    const personal = await readUserState(connection, user.MaNguoiDung);
    addPersonalNotification(personal, user.MaNguoiDung, message, type);
    await writeUserState(connection, user.MaNguoiDung, personal);
  }
}

function validationError(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function sumBy(list, keyFn, valueFn) {
  const map = new Map();
  for (const item of list || []) {
    const key = keyFn(item);
    map.set(key, (map.get(key) || 0) + valueFn(item));
  }
  return map;
}

function calculateInvoiceBenefitServer(customer, subtotal, date, promotions, settings) {
  let best = { amount:0, promotionId:null, giftBook:false, giftBookItems:[] };
  const day = dateOnly(date);
  for (const promotion of promotions || []) {
    const start = dateOnly(promotion.start), end = dateOnly(promotion.end);
    const min = toMoney(promotion.minInvoice || 0);
    const max = promotion.maxInvoice === null || promotion.maxInvoice === undefined || promotion.maxInvoice === '' ? null : toMoney(promotion.maxInvoice);
    if (!start || !end || start > day || end < day || subtotal < min || (max !== null && subtotal > max)) continue;
    const value = promotion.discountType === 'fixed'
      ? toMoney(promotion.fixedDiscount)
      : Math.min(subtotal, Math.round(subtotal * Number(promotion.discountRate ?? promotion.discount ?? 0) / 100), toMoney(promotion.discountCap) > 0 ? toMoney(promotion.discountCap) : subtotal);
    const reduction = Math.max(0, Math.min(subtotal, toMoney(value)));
    if (reduction > best.amount || (reduction === best.amount && reduction === 0 && promotion.giftBook && !best.giftBook)) {
      best = { amount:reduction, promotionId:promotion.id, giftBook:Boolean(promotion.giftBook), giftBookItems:promotion.giftBookItems || [] };
    }
  }
  const member = customer?.membership;
  const memberMin = toMoney(settings?.memberMinInvoice ?? 200000);
  if (member && dateOnly(member.expires) >= day && (!member.start || dateOnly(member.start) <= day) && subtotal >= memberMin) {
    const caps = settings?.memberCaps ?? [30000,80000,150000];
    const cap = toMoney(member.cap || caps[toInteger(member.tier)] || 0);
    const discount = Math.min(subtotal, Math.round(subtotal * Number(member.discount || 0) / 100), cap || subtotal);
    if (discount > best.amount) best = { amount:discount, promotionId:null, giftBook:false, giftBookItems:[] };
  }
  return best;
}

// Quyền ghi dữ liệu của từng vai trò, gồm cả bộ phận do Quản lý tự tạo.
// Nguồn quyền là cấu hình phân quyền đã lưu trên máy chủ, không phải dữ liệu trình duyệt gửi lên.
function roleCapabilities(state, role) {
  const manager = role === 'manager';
  const builtInPages = {
    warehouse: ['import','markdown'],
    cashier: ['sales','receipt','returns','members']
  };
  const builtInActions = {
    warehouse: ['edit-record','delete-record'],
    cashier: ['add-customer','edit-customer','edit-invoice','edit-record','delete-record']
  };
  const savedPages = state?.rolePermissions?.[role];
  const pages = new Set(Array.isArray(savedPages) ? savedPages : builtInPages[role] || []);
  const page = name => manager || pages.has(name);
  const action = name => {
    if (manager) return true;
    const allowed = state?.actionPermissions?.[name];
    return Array.isArray(allowed) ? allowed.includes(role) : (builtInActions[role] || []).includes(name);
  };
  return {
    import: page('import'), markdown: page('markdown'), sales: page('sales'), receipt: page('receipt'),
    returns: page('returns'), members: page('members'), settings: page('settings'),
    editInvoice: action('edit-invoice'), campaigns: manager || role === 'warehouse',
    // QĐ8: chỉ Quản lý được thêm, sửa, xóa danh mục sách, kể cả khi cấu hình phân quyền cũ còn ghi vai trò khác.
    addBook: manager, editBook: manager, deleteBook: manager,
    references: action('add-book-reference') || action('edit-book-reference') || action('delete-book-reference'),
    // Thu ngân được thêm khách mới khi bán hàng; việc xóa khách vẫn theo quyền riêng.
    addCustomer: action('add-customer') || role === 'cashier', editCustomer: action('edit-customer') || role === 'cashier', deleteCustomer: action('delete-customer'),
    deleteReference: action('delete-book-reference'), editRecord: action('edit-record'), deleteRecord: action('delete-record')
  };
}

// Kiểm tra hồ sơ khách hàng mới hoặc vừa đổi; dùng chung cho mọi vai trò.
function validateCustomerProfiles(previousCustomers, nextCustomers) {
  const oldById = new Map((previousCustomers || []).map(item => [String(item.id), item]));
  const digits = value => String(value || '').replace(/[^0-9]/g, '');
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const phoneOwners = new Map();
  for (const customer of nextCustomers || []) {
    const phone = digits(customer.phone);
    if (phone) phoneOwners.set(phone, [...(phoneOwners.get(phone) || []), String(customer.id)]);
  }
  for (const customer of nextCustomers || []) {
    const old = oldById.get(String(customer.id));
    const changed = key => !old || String(customer[key] ?? '') !== String(old[key] ?? '');
    if (!customer.id) validationError('Mã khách hàng không được để trống.');
    if (changed('name') && (!String(customer.name || '').trim() || String(customer.name).length > 100)) validationError(`Khách hàng ${customer.id}: họ tên không được để trống và tối đa 100 ký tự.`);
    if (changed('phone')) {
      if (!/^\+?\d{9,15}$/.test(String(customer.phone || ''))) validationError(`Khách hàng ${customer.id}: số điện thoại phải có từ 9 đến 15 chữ số.`);
      if (phoneOwners.get(digits(customer.phone)).length > 1) validationError(`Số điện thoại ${customer.phone} đã được sử dụng bởi khách hàng khác.`, 409);
    }
    if (changed('email') && customer.email && (String(customer.email).length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(customer.email)))) validationError(`Khách hàng ${customer.id}: email không hợp lệ.`);
    if (changed('address') && String(customer.address || '').length > 200) validationError(`Khách hàng ${customer.id}: địa chỉ tối đa 200 ký tự.`);
    if (changed('birthDate') && customer.birthDate && (!/^\d{4}-\d{2}-\d{2}$/.test(String(customer.birthDate)) || Number.isNaN(Date.parse(customer.birthDate)) || customer.birthDate > today)) validationError(`Khách hàng ${customer.id}: ngày sinh không hợp lệ.`);
  }
}

// QĐ14: Quản lý chỉ được đổi đúng các tham số dưới đây (QĐ1, 2, 3, 4, 5, 7).
const EDITABLE_SETTINGS = [
  'minImportQty','maxStockBeforeImport',                    // QĐ1
  'maxDebt','minStockAfterSale','salePriceFactor',          // QĐ2
  'useDebtCollectionRule',                                  // QĐ3
  'returnDays','wearFeeRate',                               // QĐ4
  'memberDiscounts','annualFeeDiscount','memberMonthlyFees','memberCaps','memberMinInvoice', // QĐ5
  'damagedAtLeast50Discount','damagedBelow50Discount','maxMarkdownQty' // QĐ7
];
// Các số cố định theo báo cáo, không nằm trong QĐ14.
const FIXED_SETTINGS = { damageThreshold:0.5 };
function validateSettingsScope(previous, next) {
  for (const key of new Set([...Object.keys(previous || {}), ...Object.keys(next || {})])) {
    if (EDITABLE_SETTINGS.includes(key)) continue;
    const before = previous?.[key] ?? FIXED_SETTINGS[key] ?? null, after = next?.[key] ?? FIXED_SETTINGS[key] ?? null;
    if (JSON.stringify(before) !== JSON.stringify(after)) validationError(`Tham số ${key} không nằm trong danh sách được thay đổi của QĐ14.`);
  }
}

// Kiểm tra miền giá trị trước khi lưu quy định mới.
function validateSettings(setting = {}) {
  const check = (label, value, { integer = false, min = 0, max = Infinity } = {}) => {
    const number = Number(value);
    if (value === null || value === '' || !Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
      validationError(`Quy định không hợp lệ: ${label}.`);
    }
  };
  check('số lượng nhập tối thiểu', setting.minImportQty ?? 150, { integer:true, min:1 });
  check('tồn kho tối đa trước khi nhập', setting.maxStockBeforeImport ?? 300, { integer:true });
  check('mức nợ tối đa', setting.maxDebt ?? 1000000);
  check('tồn tối thiểu sau bán', setting.minStockAfterSale ?? 20, { integer:true });
  check('thời hạn trả sách', setting.returnDays ?? 7, { integer:true });
  check('phí hao mòn', setting.wearFeeRate ?? 10, { max:100 });
  check('ưu đãi phí thẻ năm', setting.annualFeeDiscount ?? 10, { max:100 });
  check('giá trị hóa đơn tối thiểu để dùng thẻ', setting.memberMinInvoice ?? 200000, { integer:true });
  check('ngưỡng hư hỏng nặng', setting.damageThreshold ?? 0.5, { max:1 });
  check('tỷ lệ giảm giá sách hư hỏng nặng', setting.damagedAtLeast50Discount ?? 60, { max:100 });
  check('tỷ lệ giảm giá sách hư hỏng nhẹ', setting.damagedBelow50Discount ?? 30, { max:100 });
  check('số lượng sách giảm giá tối đa một lần', setting.maxMarkdownQty ?? 50, { integer:true, min:1 });
  for (const tier of [0, 1, 2]) {
    check(`mức giảm giá thẻ hạng ${tier + 1}`, (setting.memberDiscounts ?? [5,10,20])[tier], { max:100 });
    check(`phí tháng thẻ hạng ${tier + 1}`, (setting.memberMonthlyFees ?? [50000,100000,200000])[tier], { integer:true });
    check(`số tiền giảm tối đa thẻ hạng ${tier + 1}`, (setting.memberCaps ?? [30000,80000,150000])[tier], { integer:true, min:1 });
  }
}

// So trùng không phân biệt chữ hoa/thường và khoảng trắng thừa.
const uniqueText = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');

// Mã tự đặt chỉ là khóa thay thế: bộ thuộc tính nhận diện thật của bản ghi vẫn phải duy nhất.
// Chỉ xét bản ghi mới hoặc vừa đổi các thuộc tính đó, để dữ liệu cũ không chặn những lần lưu khác.
// Phiếu trả và phiếu giảm giá có nhiều dòng sách (items); phiếu cũ chỉ có một sách ghi thẳng trên phiếu.
function slipLines(record) {
  return Array.isArray(record?.items) && record.items.length ? record.items : [record || {}];
}

function validateUniqueRecords(previous, next) {
  const check = (oldRows, rows, keyOf, message) => {
    const oldKeys = new Map((oldRows || []).map(item => [String(item.id), keyOf(item)])), owners = new Map();
    for (const item of rows || []) owners.set(keyOf(item), [...(owners.get(keyOf(item)) || []), item]);
    for (const item of rows || []) {
      if (oldKeys.get(String(item.id)) === keyOf(item)) continue;
      const other = owners.get(keyOf(item)).find(row => String(row.id) !== String(item.id));
      if (other) validationError(message(item, other), 409);
    }
  };
  check(previous.books, next.books, book => [book.name, book.author, book.publisher].map(uniqueText).join('|'),
    (book, other) => `Sách “${book.name}” của tác giả ${book.author}, ${book.publisher} đã có với mã ${other.id}.`);
  check(previous.promotions, next.promotions, item => [uniqueText(item.name), dateOnly(item.start), dateOnly(item.end)].join('|'),
    (item, other) => `Chương trình “${item.name}” trong cùng thời gian này đã có với mã ${other.id}.`);
  check(previous.suppliers, next.suppliers, item => uniqueText(item.name), (item, other) => `Nhà cung cấp “${item.name}” đã có với mã ${other.id}.`);
  for (const type of ['authors', 'categories', 'publishers']) {
    check(previous.bookReferences?.[type], next.bookReferences?.[type], item => uniqueText(item.name), (item, other) => `“${item.name}” đã có trong danh mục với mã ${other.id}.`);
  }
  // Mỗi sách chỉ được có một dòng trên cùng một phiếu.
  for (const [list, label] of [['importReceipts', 'Phiếu nhập'], ['invoices', 'Hóa đơn'], ['returns', 'Phiếu trả'], ['markdowns', 'Phiếu sách giảm giá']]) {
    const known = new Set((previous[list] || []).map(item => String(item.id)));
    for (const record of next[list] || []) {
      if (known.has(String(record.id))) continue;
      const seen = new Set();
      for (const line of record.items || []) {
        if (seen.has(line.bookId)) validationError(`${label} ${record.id}: sách ${line.bookId} bị lặp ở hai dòng; hãy gộp số lượng vào một dòng.`, 409);
        seen.add(line.bookId);
      }
    }
  }
}

// Số dư cuối mỗi ngày của từng sách/khách, tính từ nhật ký phát sinh giống cách lập báo cáo tháng.
function dailyBalances(record, field, moves, amount) {
  const days = new Map();
  for (const move of moves) days.set(dateOnly(move.date), (days.get(dateOnly(move.date)) || 0) + amount(move));
  const opening = Number(record?.[field] || 0) - moves.reduce((sum, move) => sum + amount(move), 0);
  const dates = [...days.keys()].sort();
  let balance = opening;
  const balances = dates.map(date => [date, balance += days.get(date)]);
  return { dates, at: date => balances.reduce((value, [day, total]) => day <= date ? total : value, opening) };
}

// Thêm, sửa, xóa một phiếu có thể làm sai các phiếu đã lập sau nó (giảm phiếu nhập sau khi đã bán, dời ngày nhập ra sau ngày bán...).
// Vì vậy xét lại từng ngày: tồn kho và công nợ không được âm, các phiếu bán và nhập đã có vẫn phải đúng quy định.
// Chỉ chặn khi thay đổi làm số liệu của ngày đó xấu đi, để dữ liệu cũ không làm kẹt nghiệp vụ khác.
function validateHistory(previous, next) {
  const conflict = message => validationError(message, 409);
  const settings = next.settings || {};
  const minStock = toInteger(settings.minStockAfterSale ?? 20), maxStock = toInteger(settings.maxStockBeforeImport ?? 300), maxDebt = toMoney(settings.maxDebt ?? 1000000);
  const showDate = date => String(date).split('-').reverse().join('/');
  const groupBy = (rows, key) => (rows || []).reduce((map, row) => map.set(row[key], [...(map.get(row[key]) || []), row]), new Map());
  const names = moves => [...new Set(moves.map(move => move.ref))].slice(0, 3).join(', ');
  const outgoing = move => ['sale','gift','markdown'].includes(move.type);
  const changed = (before, after) => JSON.stringify(before) !== JSON.stringify(after);

  const oldBooks = new Map((previous.books || []).map(item => [item.id, item]));
  const oldStockMoves = groupBy(previous.inventoryMoves, 'bookId'), newStockMoves = groupBy(next.inventoryMoves, 'bookId');
  for (const book of next.books || []) {
    const before = oldStockMoves.get(book.id) || [], after = newStockMoves.get(book.id) || [];
    if (!changed(before, after)) continue;
    const quantity = move => toInteger(move.qty), label = `sách ${book.id} – ${book.name}`;
    const oldStock = dailyBalances(oldBooks.get(book.id), 'stock', before, quantity), newStock = dailyBalances(book, 'stock', after, quantity);
    for (const date of new Set([...oldStock.dates, ...newStock.dates].sort())) {
      const stock = newStock.at(date), sales = after.filter(move => outgoing(move) && dateOnly(move.date) === date);
      if (stock >= oldStock.at(date)) continue;
      const related = sales.length ? ` (phiếu xuất ${names(sales)})` : '';
      if (stock < 0) conflict(`Không thể lưu: tồn kho ${label} vào ngày ${showDate(date)} sẽ bị âm (${stock} quyển)${related}. Hãy kiểm tra lại số lượng và ngày lập phiếu.`);
      if (sales.length && stock < minStock) conflict(`Không thể lưu: tồn kho ${label} vào ngày ${showDate(date)} chỉ còn ${stock} quyển, thấp hơn mức tối thiểu ${minStock} quyển sau khi bán${related}. Hãy kiểm tra lại số lượng và ngày lập phiếu.`);
    }
    const reserved = toInteger(book.reserved), available = toInteger(book.stock) - reserved;
    if (reserved && available < minStock && toInteger(book.stock) < toInteger(oldBooks.get(book.id)?.stock)) conflict(`Không thể lưu: ${label} đang giữ chỗ ${reserved} quyển cho đơn hàng trực tuyến, tồn khả dụng chỉ còn ${available} quyển, thấp hơn mức tối thiểu ${minStock} quyển.`);

    // QĐ1: phiếu nhập chỉ hợp lệ khi tồn trước lúc nhập còn dưới mức tối đa.
    const imports = moves => moves.filter(move => move.type === 'import');
    if (changed(imports(before), imports(after))) {
      const overStock = (moves, balance) => new Map(imports(moves).map(move => {
        const date = dateOnly(move.date);
        return [move.ref, balance.at(date) - imports(moves).filter(item => dateOnly(item.date) === date).reduce((sum, item) => sum + toInteger(item.qty), 0)];
      }).filter(([, stock]) => stock >= maxStock));
      const already = overStock(before, oldStock);
      for (const [ref, stock] of overStock(after, newStock)) if (!already.has(ref)) conflict(`Không thể lưu: tồn kho ${label} trước khi nhập phiếu ${ref} sẽ là ${stock} quyển, trong khi quy định chỉ được nhập khi tồn dưới ${maxStock} quyển.`);
    }
  }

  const oldCustomers = new Map((previous.customers || []).map(item => [item.id, item]));
  const oldDebtMoves = groupBy(previous.debtMoves, 'customerId'), newDebtMoves = groupBy(next.debtMoves, 'customerId');
  for (const customer of next.customers || []) {
    const before = oldDebtMoves.get(customer.id) || [], after = newDebtMoves.get(customer.id) || [];
    if (!changed(before, after)) continue;
    const amount = move => toMoney(move.amount), money = value => value.toLocaleString('vi-VN');
    const oldDebt = dailyBalances(oldCustomers.get(customer.id), 'debt', before, amount), newDebt = dailyBalances(customer, 'debt', after, amount);
    for (const date of new Set([...oldDebt.dates, ...newDebt.dates].sort())) {
      const debt = newDebt.at(date), onDate = after.filter(move => dateOnly(move.date) === date);
      if (debt < 0 && debt < oldDebt.at(date)) {
        const paid = onDate.filter(move => amount(move) < 0);
        conflict(`Không thể lưu: công nợ của khách ${customer.name} vào ngày ${showDate(date)} sẽ bị âm (${money(debt)} đồng)${paid.length ? ` vì phiếu ${names(paid)} đã thu hoặc cấn trừ khoản nợ này` : ''}. Hãy kiểm tra lại số tiền và ngày lập phiếu.`);
      }
      const credits = onDate.filter(move => move.type === 'creditSale');
      if (credits.length && debt > maxDebt && debt > oldDebt.at(date)) conflict(`Không thể lưu: công nợ của khách ${customer.name} vào ngày ${showDate(date)} (hóa đơn ${names(credits)}) sẽ là ${money(debt)} đồng, vượt mức tối đa ${money(maxDebt)} đồng.`);
    }
  }

  // Chương trình khuyến mãi đã áp dụng thì điều kiện và mức giảm phải còn khớp với hóa đơn, đơn hàng đã lập.
  const oldPromotions = new Map((previous.promotions || []).map(item => [item.id, item])), newPromotions = new Map((next.promotions || []).map(item => [item.id, item]));
  const offer = promotion => JSON.stringify([
    promotion.discountType, Number(promotion.discountRate ?? promotion.discount ?? 0), toMoney(promotion.discountCap), toMoney(promotion.fixedDiscount),
    promotion.giftBook ? (promotion.giftBookItems || []).map(gift => `${gift.bookId}:${toInteger(gift.qty)}`).sort() : []
  ]);
  const fits = (promotion, sale) => {
    const benefit = calculateInvoiceBenefitServer(null, toMoney(sale.subtotal), sale.date, [promotion], settings);
    return benefit.promotionId === promotion.id && benefit.amount === toMoney(sale.discount);
  };
  const promotedSales = [...(previous.invoices || []).filter(item => item.orderType !== 'online'), ...(previous.orders || []).filter(item => item.status !== 'DA_HUY')].filter(item => item.promotionId);
  const currentSales = new Map([...(next.invoices || []), ...(next.orders || [])].map(item => [item.id, item]));
  for (const sale of promotedSales) {
    const before = oldPromotions.get(sale.promotionId), after = newPromotions.get(sale.promotionId);
    if (!before || currentSales.get(sale.id)?.promotionId !== before.id || !changed(before, after)) continue;
    if (!after) conflict(`Không thể xóa chương trình ${before.id} vì đã áp dụng cho ${sale.id}.`);
    if (offer(before) !== offer(after) || (fits(before, sale) && !fits(after, sale))) conflict(`Không thể sửa điều kiện hoặc mức ưu đãi của chương trình ${before.id} vì đã áp dụng cho ${sale.id}. Bạn vẫn có thể đổi tên hoặc gia hạn; nếu cần mức ưu đãi khác, hãy lập chương trình mới.`);
  }
}

function validateStateTransition(previous, next, role) {
  if (!previous || ['customer','director'].includes(role)) return;
  const manager = role === 'manager';
  const warehouse = role === 'warehouse';
  const cashier = role === 'cashier';
  const can = roleCapabilities(previous, role);
  const setting = next.settings || previous.settings || {};
  const minImportQty = toInteger(setting.minImportQty ?? 150);
  const maxStockBeforeImport = toInteger(setting.maxStockBeforeImport ?? 300);
  const minStockAfterSale = toInteger(setting.minStockAfterSale ?? 20);
  const maxDebt = toMoney(setting.maxDebt ?? 1000000);
  const saleFactor = Number(setting.salePriceFactor ?? 1.05);
  if (!Number.isFinite(saleFactor) || saleFactor <= 1) {
    validationError('tỷ lệ tính đơn giá bán phải lớn hơn 100% (giá trị lớn hơn 1).');
  }
  if (JSON.stringify(previous.settings ?? null) !== JSON.stringify(next.settings ?? null)) {
    validateSettings(setting);
    if (previous.settings) validateSettingsScope(previous.settings, next.settings);
  }
  const returnDays = toInteger(setting.returnDays ?? 7);
  const wearRate = Number(setting.wearFeeRate ?? 10);
  const maxMarkdownQty = toInteger(setting.maxMarkdownQty ?? 50);

  const oldBooks = new Map((previous.books || []).map(item => [item.id, item]));
  const newBooks = new Map((next.books || []).map(item => [item.id, item]));
  const oldCustomers = new Map((previous.customers || []).map(item => [item.id, item]));
  const newCustomers = new Map((next.customers || []).map(item => [item.id, item]));
  const oldInvoices = new Map((previous.invoices || []).map(item => [item.id, item]));
  const newInvoices = new Map((next.invoices || []).map(item => [item.id, item]));
  const oldIds = (rows, field = 'id') => new Set((rows || []).map(item => String(item[field])));
  const oldImportIds = oldIds(previous.importReceipts);
  const oldMarkdownIds = oldIds(previous.markdowns);
  const oldReceiptIds = oldIds(previous.receipts);
  const oldReturnIds = oldIds(previous.returns);
  const oldMembershipIds = oldIds(previous.memberships);
  const newImportReceipts = (next.importReceipts || []).filter(item => !oldImportIds.has(String(item.id)));
  const newMarkdowns = (next.markdowns || []).filter(item => !oldMarkdownIds.has(String(item.id)));
  const newReceipts = (next.receipts || []).filter(item => !oldReceiptIds.has(String(item.id)));
  const newReturns = (next.returns || []).filter(item => !oldReturnIds.has(String(item.id)));
  const newMemberships = (next.memberships || []).filter(item => !oldMembershipIds.has(String(item.id)));

  // Không xóa giao dịch lịch sử; sửa hóa đơn được xử lý như một thay đổi có kiểm soát.
  for (const listName of ['importReceipts','markdowns','receipts','returns','memberships']) {
    const nextIds = oldIds(next[listName]);
    for (const oldItem of previous[listName] || []) {
      if (!nextIds.has(String(oldItem.id))) validationError('Phiếu đã lập chỉ được xóa bằng nút Xóa của phiếu để hệ thống kiểm tra ràng buộc và hoàn lại số liệu.');
    }
  }
  for (const oldInvoice of previous.invoices || []) {
    if (!newInvoices.has(oldInvoice.id)) validationError('Hóa đơn đã lập chỉ được xóa bằng nút Xóa của hóa đơn để hệ thống kiểm tra ràng buộc và hoàn lại số liệu.');
  }

  validateCustomerProfiles(previous.customers, next.customers);
  for (const [id, customer] of newCustomers) if (!oldCustomers.has(id)) {
    if (!can.addCustomer) validationError('Vai trò hiện tại không được thêm hồ sơ khách hàng.', 403);
    if (toMoney(customer.debt) || toMoney(customer.openingDebt) || toMoney(customer.totalSpent) || customer.membership) validationError(`Khách hàng mới ${id} phải có công nợ và tổng mua bằng 0, chưa có thẻ thành viên.`);
  }
  for (const [id, customer] of oldCustomers) if (!newCustomers.has(id)) {
    if (!can.deleteCustomer) validationError(cashier ? 'Thu ngân không được xóa hồ sơ khách hàng.' : 'Vai trò hiện tại không được xóa hồ sơ khách hàng.', 403);
    const hasHistory = ['invoices','orders','receipts','returns','memberships','markdowns'].some(list => (previous[list] || []).some(item => item.customerId === id));
    if (toMoney(customer.debt) > 0 || hasHistory) validationError(`Không được xóa khách hàng ${id} còn công nợ hoặc đã có đơn hàng/lịch sử giao dịch.`);
  }

  if (!manager) {
    const editableContactFields = new Set(['name','phone','email','address','birthDate']);
    for (const [id, oldCustomer] of oldCustomers) {
      const current = newCustomers.get(id);
      if (!current) continue;
      if (!can.editCustomer && [...editableContactFields].some(key => String(current[key] ?? '') !== String(oldCustomer[key] ?? ''))) {
        validationError('Vai trò hiện tại không được sửa thông tin khách hàng.', 403);
      }
      const transactionFields = new Set([...editableContactFields, 'debt', 'totalSpent', 'membership']);
      const oldProtected = Object.fromEntries(Object.entries(oldCustomer).filter(([key]) => !transactionFields.has(key)));
      const newProtected = Object.fromEntries(Object.entries(current).filter(([key]) => !transactionFields.has(key)));
      if (JSON.stringify(oldProtected) !== JSON.stringify(newProtected)) {
        validationError('Thu ngân chỉ được cập nhật thông tin liên hệ; không được sửa mã khách hoặc dữ liệu nền của hồ sơ.', 403);
      }
      if (JSON.stringify(oldCustomer.membership ?? null) !== JSON.stringify(current.membership ?? null) && !newMemberships.some(item => String(item.customerId) === String(id))) {
        validationError('Thông tin thẻ thành viên chỉ được thay đổi khi lập giao dịch thẻ BM5.', 403);
      }
    }
  }

  if (newImportReceipts.length && !can.import) validationError('Vai trò hiện tại không được lập phiếu nhập sách.', 403);
  if (newMarkdowns.length && !can.markdown) validationError('Vai trò hiện tại không được lập danh sách sách giảm giá.', 403);
  if ((newReceipts.length && !can.receipt) || (newReturns.length && !can.returns) || (newMemberships.length && !can.members)) {
    validationError('Vai trò hiện tại không được ghi nhận giao dịch thu ngân.', 403);
  }
  const changedKey = key => JSON.stringify(previous[key] ?? null) !== JSON.stringify(next[key] ?? null);
  if (!can.settings && JSON.stringify({ returnDays:7, ...(previous.settings || {}) }) !== JSON.stringify({ returnDays:7, ...(next.settings || {}) })) validationError('Vai trò hiện tại không được thay đổi quy định hệ thống.', 403);
  if (!can.references && !can.addBook && !can.editBook && previous.bookReferences && changedKey('bookReferences')) validationError('Vai trò hiện tại không được sửa danh mục dữ liệu sách.', 403);
  if (!(can.sales || can.receipt || can.returns || can.editInvoice) && (changedKey('debtMoves') || changedKey('payments'))) validationError('Vai trò hiện tại không được thay đổi nhật ký công nợ hoặc thanh toán.', 403);

  const expectedMovement = new Map();
  const addMovement = (ref, type, bookId, qty) => {
    const key = `${ref}|${type}|${bookId}`;
    expectedMovement.set(key, (expectedMovement.get(key) || 0) + toInteger(qty));
  };
  const expectedStock = new Map();
  const addStock = (bookId, qty) => expectedStock.set(bookId, (expectedStock.get(bookId) || 0) + toInteger(qty));
  const workingStock = new Map([...oldBooks].map(([id, book]) => [id, toInteger(book.stock)]));
  const reservedStock = new Map([...oldBooks].map(([id, book]) => [id, toInteger(book.reserved)]));
  // SoLuongGiuCho chỉ được thay đổi bởi API đặt/hủy đơn; không tin giá trị gửi từ trình duyệt.
  for (const [id, oldBook] of oldBooks) {
    const current = newBooks.get(id);
    if (current && toInteger(current.reserved) !== toInteger(oldBook.reserved)) validationError('Số lượng giữ chỗ chỉ được cập nhật qua luồng đơn hàng trực tuyến.', 403);
  }

  for (const receipt of newImportReceipts) {
    const grouped = new Map();
    for (const item of receipt.items || []) {
      const qty = Number(item.qty);
      const unitCost = toMoney(item.unitCost);
      if (!Number.isInteger(qty) || qty <= 0 || unitCost <= 0) validationError(`Phiếu nhập ${receipt.id}: số lượng và đơn giá nhập phải là số dương hợp lệ.`);
      grouped.set(item.bookId, (grouped.get(item.bookId) || 0) + qty);
      addMovement(receipt.id, 'import', item.bookId, qty);
      addStock(item.bookId, qty);
    }
    if (!grouped.size) validationError(`Phiếu nhập ${receipt.id} chưa có sách.`);
    for (const [bookId, qty] of grouped) {
      const book = oldBooks.get(bookId);
      if (!book) validationError(`Phiếu nhập ${receipt.id}: không tìm thấy mã sách ${bookId}.`);
      if (toInteger(workingStock.get(bookId)) >= maxStockBeforeImport) validationError(`tồn kho của ${bookId} phải nhỏ hơn ${maxStockBeforeImport} quyển trước khi nhập.`);
      if (qty < minImportQty) validationError(`mỗi đầu sách phải nhập ít nhất ${minImportQty} quyển.`);
      workingStock.set(bookId, toInteger(workingStock.get(bookId)) + qty);
    }
  }

  for (const markdown of newMarkdowns) {
    if (markdown.customerId && !newCustomers.has(markdown.customerId)) validationError(`Phiếu sách giảm giá ${markdown.id}: không tìm thấy khách hàng ${markdown.customerId}.`);
    let slipTotal = 0;
    for (const line of slipLines(markdown)) {
      const book = oldBooks.get(line.bookId);
      const qty = Number(line.qty);
      const damage = Number(line.damage);
      if (!book) validationError(`Không tìm thấy sách ${line.bookId} trong danh sách giảm giá.`);
      const available = toInteger(workingStock.get(line.bookId)) - toInteger(reservedStock.get(line.bookId));
      if (!Number.isInteger(qty) || qty < 1 || qty > maxMarkdownQty || qty > available || available - qty < minStockAfterSale) {
        validationError(`Số lượng giảm giá phải từ 1 đến ${maxMarkdownQty} quyển, không vượt tồn khả dụng và tồn sau xử lý phải còn ít nhất ${minStockAfterSale} quyển.`);
      }
      if (!Number.isFinite(damage) || damage < 0 || damage > 100) validationError('mức độ hư hỏng phải từ 0 đến 100%.');
      const expectedRate = damage >= Math.round(Number(setting.damageThreshold ?? 0.5) * 100) ? Number(setting.damagedAtLeast50Discount ?? 60) : Number(setting.damagedBelow50Discount ?? 30);
      if (Number(line.discountRate) !== expectedRate) validationError('tỷ lệ giảm giá không đúng với mức độ hư hỏng.');
      const retail = Math.round(toMoney(book.costPrice) * saleFactor);
      // Chốt theo Chương 4 của sổ tay: tỷ lệ là tỷ lệ giảm, giá sau giảm = giá bán × (1 - tỷ lệ).
      const expectedFinal = Math.round(retail * (1 - expectedRate / 100));
      if (toMoney(line.finalUnitPrice) !== expectedFinal || toMoney(line.total) !== expectedFinal * qty) {
        validationError('đơn giá hoặc thành tiền sách giảm giá không khớp công thức.');
      }
      slipTotal += expectedFinal * qty;
      addMovement(markdown.id, 'markdown', line.bookId, -qty);
      addStock(line.bookId, -qty);
      workingStock.set(line.bookId, toInteger(workingStock.get(line.bookId)) - qty);
    }
    if (toMoney(markdown.total) !== slipTotal) validationError(`Phiếu sách giảm giá ${markdown.id}: tổng số tiền không khớp các dòng sách.`);
  }

  const customerDebt = new Map([...oldCustomers].map(([id, customer]) => [id, toMoney(customer.debt)]));
  const customerSpentDelta = new Map();
  const invoiceChanges = [];
  for (const [id, invoice] of newInvoices) {
    const oldInvoice = oldInvoices.get(id);
    if (!oldInvoice) {
      if (invoice.orderType === 'online') validationError('Đơn mua trực tuyến phải được tạo qua luồng đặt hàng của tài khoản khách hàng.');
      if (!can.sales) validationError('Vai trò hiện tại không được lập hóa đơn bán sách.', 403);
      const customer = oldCustomers.get(invoice.customerId);
      if (!customer) validationError(`Hóa đơn ${id}: khách hàng không tồn tại.`);
      let subtotal = 0;
      let totalFromLines = 0;
      const saleByBook = new Map();
      for (const item of invoice.items || []) {
        const qty = Number(item.qty);
        const book = oldBooks.get(item.bookId);
        if (!book || !Number.isInteger(qty) || qty <= 0) validationError(`Hóa đơn ${id}: mã sách hoặc số lượng không hợp lệ.`);
        const basePrice = Math.round(toMoney(book.costPrice) * saleFactor);
        const campaign = activeCustomerCampaign(book, invoice.date);
        const campaignRate = campaign ? Number(campaign.discountPercent) : 0;
        const effectivePrice = Math.max(0,Math.round(basePrice*(1-campaignRate/100)));
        const campaignType = campaign?.type || 'regular';
        const returnable = campaignType !== 'promotion';
        if (toMoney(item.unitPrice) !== effectivePrice || toMoney(item.basePrice ?? item.unitPrice) !== basePrice) {
          validationError(`đơn giá bán sách ${item.bookId} hoặc giá gốc không khớp chương trình đang áp dụng trên máy chủ.`);
        }
        const hasCampaignMetadata = item.campaignType !== undefined && item.campaignDiscountRate !== undefined && typeof item.returnable === 'boolean';
        if (campaign && !hasCampaignMetadata) validationError(`Hóa đơn ${id}: thiếu thông tin loại chương trình và điều kiện trả của sách ${item.bookId}.`);
        if ((item.campaignType !== undefined && String(item.campaignType) !== campaignType)
          || (item.campaignDiscountRate !== undefined && toMoney(item.campaignDiscountRate) !== toMoney(campaignRate))
          || (item.returnable !== undefined && Boolean(item.returnable) !== returnable)) {
          validationError(`Hóa đơn ${id}: thông tin chương trình hoặc điều kiện trả của sách ${item.bookId} không hợp lệ.`);
        }
        subtotal += effectivePrice * qty;
        totalFromLines += toMoney(item.total);
        saleByBook.set(item.bookId, (saleByBook.get(item.bookId) || 0) + qty);
      }
      if (!saleByBook.size || toMoney(invoice.subtotal) !== subtotal || toMoney(invoice.discount) > subtotal || toMoney(invoice.total) !== subtotal - toMoney(invoice.discount) || totalFromLines !== toMoney(invoice.total)) {
        validationError(`Hóa đơn ${id}: tổng tiền, giảm giá hoặc thành tiền chi tiết không hợp lệ.`);
      }
      const benefit = calculateInvoiceBenefitServer(customer, subtotal, invoice.date, next.promotions || [], setting);
      if (toMoney(invoice.discount) !== benefit.amount || String(invoice.promotionId || '') !== String(benefit.promotionId || '')) {
        validationError(`Hóa đơn ${id}: mức giảm hoặc chương trình áp dụng không đúng dữ liệu/quy tắc trên máy chủ.`);
      }
      let allocatedDiscount = 0;
      const invoiceLines = invoice.items || [];
      for (let index=0; index<invoiceLines.length; index++) {
        const line = invoiceLines[index];
        const lineBase = Math.round(toMoney(line.unitPrice) * toInteger(line.qty));
        const lineDiscount = index === invoiceLines.length - 1 ? benefit.amount - allocatedDiscount : Math.round(benefit.amount * lineBase / Math.max(1, subtotal));
        allocatedDiscount += lineDiscount;
        if (toMoney(line.total) !== lineBase - lineDiscount) validationError(`Hóa đơn ${id}: thành tiền sách ${line.bookId} không phân bổ giảm giá theo tỷ lệ.`);
      }
      const paid = toMoney(invoice.paid);
      const debt = toMoney(invoice.debt);
      if (paid > toMoney(invoice.total) || debt !== Math.max(0, toMoney(invoice.total) - paid)) validationError(`Hóa đơn ${id}: số tiền thanh toán/còn nợ không khớp tổng hóa đơn.`);
      const promotion = (next.promotions || []).find(item => item.id === invoice.promotionId);
      const giftItems = invoice.giftItems || [];
      const expectedGiftMap = new Map();
      if (benefit.giftBook) for (const gift of benefit.giftBookItems || []) expectedGiftMap.set(gift.bookId, (expectedGiftMap.get(gift.bookId) || 0) + toInteger(gift.qty));
      const actualGiftMap = new Map();
      for (const gift of giftItems) actualGiftMap.set(gift.bookId, (actualGiftMap.get(gift.bookId) || 0) + toInteger(gift.qty));
      if (Boolean(invoice.giftBook) !== benefit.giftBook || expectedGiftMap.size !== actualGiftMap.size || [...expectedGiftMap].some(([id,qty]) => actualGiftMap.get(id) !== qty)) {
        validationError(`Hóa đơn ${id}: sách tặng/số lượng phải đúng cấu hình chương trình trên máy chủ.`);
      }
      if (benefit.giftBook && !promotion) validationError(`Hóa đơn ${id}: chương trình tặng sách không hợp lệ.`);
      const outgoing = new Map(saleByBook);
      for (const gift of giftItems) {
        const qty = Number(gift.qty);
        if (!oldBooks.has(gift.bookId) || !Number.isInteger(qty) || qty < 1) validationError(`Hóa đơn ${id}: sách hoặc số lượng tặng kèm không hợp lệ.`);
        outgoing.set(gift.bookId, (outgoing.get(gift.bookId) || 0) + qty);
      }
      for (const [bookId, qty] of outgoing) {
        const available = toInteger(workingStock.get(bookId)) - toInteger(reservedStock.get(bookId));
        if (available - qty < minStockAfterSale) validationError(`tồn khả dụng sách ${bookId} sau bán và tặng phải còn ít nhất ${minStockAfterSale} quyển.`);
        workingStock.set(bookId, toInteger(workingStock.get(bookId)) - qty);
      }
      const nextDebt = (customerDebt.get(customer.id) || 0) + debt;
      if (nextDebt > maxDebt) validationError(`công nợ khách hàng sau bán vượt ${maxDebt.toLocaleString('vi-VN')} đồng.`);
      customerDebt.set(customer.id, nextDebt);
      customerSpentDelta.set(customer.id, (customerSpentDelta.get(customer.id) || 0) + toMoney(invoice.total));
      for (const [bookId, qty] of saleByBook) {
        addMovement(id, 'sale', bookId, -qty);
        addStock(bookId, -qty);
      }
      for (const gift of giftItems) {
        addMovement(id, 'gift', gift.bookId, -Number(gift.qty));
        addStock(gift.bookId, -Number(gift.qty));
      }
      invoiceChanges.push({ invoice, oldInvoice:null });
    } else if (JSON.stringify(oldInvoice) !== JSON.stringify(invoice)) {
      // Phiếu trả BM4 chỉ cộng returnedQty trên hóa đơn gốc (kể cả hóa đơn online);
      // số lượng này được đối chiếu với phiếu trả ở phần kiểm tra bên dưới.
      const withoutReturnedQty = value => JSON.stringify({ ...value, items:(value.items || []).map(({ returnedQty, ...line }) => line) });
      if (withoutReturnedQty(oldInvoice) === withoutReturnedQty(invoice)) continue;
      if (!can.editInvoice) validationError('Vai trò hiện tại không được sửa hóa đơn đã lập.', 403);
      if (oldInvoice.orderType === 'online' || invoice.orderType === 'online') validationError('Đơn mua trực tuyến không được sửa bằng nghiệp vụ hóa đơn tại quầy.');
      for (const key of ['customerId','date','paid','orderType']) {
        if (String(invoice[key] ?? '') !== String(oldInvoice[key] ?? '')) validationError(`Không được thay đổi ${key} của hóa đơn đã lập.`);
      }
      const oldItems = new Map((oldInvoice.items || []).map(item => [item.bookId, item]));
      const newItems = new Map((invoice.items || []).map(item => [item.bookId, item]));
      let subtotal = 0, totalLines = 0;
      for (const [bookId, item] of newItems) {
        const oldItem = oldItems.get(bookId);
        const qty = Number(item.qty);
        if (!oldItem || !Number.isInteger(qty) || qty < Number(oldItem.returnedQty || 0) || qty > Number(oldItem.qty)) validationError(`Sửa hóa đơn ${id}: chỉ được giảm số lượng, không thấp hơn số lượng đã trả.`);
        if (toMoney(item.unitPrice) !== toMoney(oldItem.unitPrice) || toMoney(item.basePrice ?? item.unitPrice) !== toMoney(oldItem.basePrice ?? oldItem.unitPrice)) validationError('Sửa hóa đơn không được đổi đơn giá gốc.');
        subtotal += toMoney(item.unitPrice) * qty;
        totalLines += toMoney(item.total);
        const delta = Number(oldItem.qty) - qty;
        if (delta) { addMovement(id,'sale',bookId,delta); addStock(bookId,delta); }
      }
      for (const [bookId, oldItem] of oldItems) if (!newItems.has(bookId)) {
        const delta = Number(oldItem.qty) - Number(oldItem.returnedQty || 0);
        if (delta) { addMovement(id,'sale',bookId,delta); addStock(bookId,delta); }
      }
      const oldGift = new Map((oldInvoice.giftItems || []).map(item => [item.bookId, Number(item.qty || 0)]));
      const newGift = new Map((invoice.giftItems || []).map(item => [item.bookId, Number(item.qty || 0)]));
      for (const bookId of new Set([...oldGift.keys(),...newGift.keys()])) {
        const delta = (oldGift.get(bookId) || 0) - (newGift.get(bookId) || 0);
        if (delta) { addMovement(id,'gift',bookId,delta); addStock(bookId,delta); }
      }
      if (toMoney(invoice.subtotal) !== subtotal || toMoney(invoice.total) !== subtotal - toMoney(invoice.discount) || totalLines !== toMoney(invoice.total) || toMoney(invoice.total) < toMoney(invoice.paid)) {
        validationError(`Sửa hóa đơn ${id}: tổng tiền sau điều chỉnh không hợp lệ hoặc thấp hơn số tiền đã trả.`);
      }
      // Mức giảm sau khi sửa phải được tính lại đúng quy tắc, không nhận số do trình duyệt tự đặt.
      const editBenefit = calculateInvoiceBenefitServer(oldCustomers.get(invoice.customerId), subtotal, invoice.date, next.promotions || [], setting);
      if (toMoney(invoice.discount) !== editBenefit.amount || String(invoice.promotionId || '') !== String(editBenefit.promotionId || '') || Boolean(invoice.giftBook) !== editBenefit.giftBook) {
        validationError(`Sửa hóa đơn ${id}: mức giảm hoặc chương trình áp dụng không đúng quy tắc trên máy chủ.`);
      }
      const expectedGift = editBenefit.giftBook ? oldGift : new Map();
      if (expectedGift.size !== newGift.size || [...expectedGift].some(([bookId, qty]) => newGift.get(bookId) !== qty)) validationError(`Sửa hóa đơn ${id}: sách tặng không khớp chương trình áp dụng.`);
      if (toMoney(invoice.debt) !== Math.max(0, toMoney(invoice.total) - toMoney(invoice.paid))) validationError(`Sửa hóa đơn ${id}: số tiền còn nợ không khớp tổng hóa đơn.`);
      let editAllocated = 0;
      const editLines = invoice.items || [];
      editLines.forEach((line, index) => {
        const lineBase = toMoney(line.unitPrice) * toInteger(line.qty);
        const lineDiscount = index === editLines.length - 1 ? editBenefit.amount - editAllocated : Math.round(editBenefit.amount * lineBase / Math.max(1, subtotal));
        editAllocated += lineDiscount;
        if (toMoney(line.total) !== lineBase - lineDiscount) validationError(`Sửa hóa đơn ${id}: thành tiền sách ${line.bookId} không đúng.`);
      });
      const customerId = invoice.customerId;
      customerDebt.set(customerId, Math.max(0,(customerDebt.get(customerId)||0) + toMoney(invoice.debt) - toMoney(oldInvoice.debt)));
      customerSpentDelta.set(customerId,(customerSpentDelta.get(customerId)||0)+toMoney(invoice.total)-toMoney(oldInvoice.total));
      invoiceChanges.push({ invoice, oldInvoice });
    }
  }

  // Kiểm tra thu nợ: chỉ nhận tiền trên dư nợ hiện có khi QĐ3 đang bật.
  for (const receipt of newReceipts) {
    const customer = oldCustomers.get(receipt.customerId);
    const amount = toMoney(receipt.amount);
    if (!customer || amount <= 0) validationError(`Phiếu thu ${receipt.id}: khách hàng hoặc số tiền thu không hợp lệ.`);
    const before = customerDebt.get(customer.id) || 0;
    if (setting.useDebtCollectionRule !== false && amount > before) validationError('số tiền thu không được vượt quá số tiền khách hàng đang nợ.');
    if (toMoney(receipt.debtBefore) !== before || toMoney(receipt.debtAfter) !== Math.max(0,before-amount)) validationError(`Phiếu thu ${receipt.id}: số nợ trước/sau thu không khớp.`);
    customerDebt.set(customer.id,Math.max(0,before-amount));
  }

  // Chỉ tiếp nhận nghiệp vụ trả sách; dữ liệu trả sách cũ (nếu có) vẫn được giữ làm lịch sử.
  const returnedInThisSave = new Map();
  for (const item of newReturns) {
    if (item.kind !== 'return') validationError('Nhà sách hiện chỉ tiếp nhận nghiệp vụ trả sách.');
    const invoice = oldInvoices.get(item.invoiceId);
    const customer = invoice ? oldCustomers.get(invoice.customerId) : null;
    if (!invoice || !customer) validationError(`Phiếu trả ${item.id}: hóa đơn, khách hàng hoặc sách không hợp lệ.`);
    const date = dateOnly(item.date), purchaseDate = dateOnly(invoice.date);
    let slipFee = 0, accepted = 0;
    for (const row of slipLines(item)) {
      const sourceLine = invoice.items?.find(line => line.bookId === row.bookId);
      const qty = Number(row.qty);
      if (!sourceLine || !Number.isInteger(qty) || qty < 1) validationError(`Phiếu trả ${item.id}: hóa đơn, khách hàng hoặc sách không hợp lệ.`);
      if(sourceLine.campaignType==='promotion'||sourceLine.returnable===false) validationError(`Phiếu trả ${item.id}: sách thuộc chương trình khuyến mãi không được trả lại hoặc hoàn hàng.`);
      const age = Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${purchaseDate}T00:00:00Z`)) / 86400000);
      if (!Number.isFinite(age) || age < 0 || age > returnDays) validationError(`Chỉ được trả sách trong ${returnDays} ngày kể từ ngày mua.`);
      const returnKey = `${invoice.id}|${row.bookId}`;
      const used = returnedInThisSave.get(returnKey) || 0;
      const remaining = Number(sourceLine.qty) - Number(sourceLine.returnedQty || 0) - used;
      if (qty > remaining) validationError('Số lượng trả không được vượt số lượng đã mua còn lại.');
      returnedInThisSave.set(returnKey, used + qty);

      // Hoàn theo giá trị thực trả của dòng sau khi phân bổ giảm giá hóa đơn.
      const originalQty = Math.max(1, toInteger(sourceLine.qty));
      const alreadyReturned = toInteger(sourceLine.returnedQty) + used;
      const linePaid = toMoney(sourceLine.total);
      const paidBefore = Math.round(linePaid * alreadyReturned / originalQty);
      const paidAfter = Math.round(linePaid * (alreadyReturned + qty) / originalQty);
      const gross = Math.max(0, paidAfter - paidBefore);
      const expectedFee = row.condition === 'worn' ? Math.round(gross * wearRate / 100) : 0;
      if (toMoney(row.fee) !== expectedFee || toMoney(row.accepted) !== gross - expectedFee) validationError('Phí hao mòn hoặc giá trị sách trả không chính xác.');
      slipFee += expectedFee;
      accepted += gross - expectedFee;
      addMovement(item.id, 'return', row.bookId, qty);
      addStock(row.bookId, qty);
    }
    if (toMoney(item.fee) !== slipFee || toMoney(item.accepted) !== accepted) validationError('Phí hao mòn hoặc giá trị sách trả không chính xác.');

    const debtBefore = customerDebt.get(customer.id) || 0;
    const expectedOffset = Math.min(debtBefore, accepted);
    const expectedCashRefund = accepted - expectedOffset;
    customerDebt.set(customer.id, debtBefore - expectedOffset);
    customerSpentDelta.set(customer.id, (customerSpentDelta.get(customer.id) || 0) - accepted);
    if (toMoney(item.extra) !== 0 || toMoney(item.refund) !== accepted || toMoney(item.offset) !== expectedOffset || toMoney(item.cashRefund) !== expectedCashRefund) {
      validationError(`Phiếu trả ${item.id}: số tiền cấn trừ hoặc hoàn lại không khớp.`);
    }
  }

  // Thẻ thành viên: không lập trùng khi khách còn thẻ hiệu lực.
  for (const membership of newMemberships) {
    const customer = oldCustomers.get(membership.customerId);
    const tier = Number(membership.tier);
    if (!customer || !Number.isInteger(tier) || tier < 0 || tier > 2 || !['month','year'].includes(membership.duration)) validationError('Thông tin đăng ký thẻ thành viên không hợp lệ.');
    const date = dateOnly(membership.start || membership.date || next.customers?.find(item=>item.id===membership.customerId)?.membership?.start);
    if (customer.membership && dateOnly(customer.membership.expires) >= (date || dateOnly(new Date().toISOString()))) validationError('Khách hàng đã có thẻ thành viên còn hiệu lực.');
    const monthlyFee = toMoney(setting.memberMonthlyFees?.[tier] ?? [50000,100000,200000][tier]);
    const expectedFee = membership.duration === 'year' ? Math.round(monthlyFee*12*(1-Number(setting.annualFeeDiscount ?? 10)/100)) : monthlyFee;
    if (toMoney(membership.fee) !== expectedFee) validationError('Phí đăng ký thẻ thành viên không chính xác.');
  }

  // Dữ liệu hóa đơn đã chỉnh phải tiếp tục thỏa mức tồn kho sau khi tính trả sách.
  for (const [bookId, delta] of expectedStock) {
    if (delta < 0 && toInteger(workingStock.get(bookId)) < 0) validationError(`Không đủ tồn kho cho sách ${bookId}.`);
  }

  for (const [invoiceId, invoice] of newInvoices) {
    const oldInvoice = oldInvoices.get(invoiceId);
    if (!oldInvoice) continue;
    for (const oldLine of oldInvoice.items || []) {
      const currentLine = (invoice.items || []).find(item => item.bookId === oldLine.bookId);
      const addedReturns = returnedInThisSave.get(`${invoiceId}|${oldLine.bookId}`) || 0;
      const expectedReturned = Number(oldLine.returnedQty || 0) + addedReturns;
      if (Number(currentLine?.returnedQty || 0) !== expectedReturned) {
        validationError(`Hóa đơn ${invoiceId}: số lượng đã trả không khớp phiếu trả sách.`);
      }
    }
  }

  // Không cho phép client tự tạo/sửa nhật ký kho tách rời giao dịch gốc.
  const aggregateMovement = rows => sumBy(rows, item => `${item.ref}|${item.type}|${item.bookId}`, item => toInteger(item.qty));
  const oldMovement = aggregateMovement(previous.inventoryMoves || []);
  const nextMovement = aggregateMovement(next.inventoryMoves || []);
  const actualMovementDelta = new Map();
  for (const key of new Set([...oldMovement.keys(),...nextMovement.keys()])) {
    const delta = (nextMovement.get(key)||0) - (oldMovement.get(key)||0);
    if (delta) actualMovementDelta.set(key,delta);
  }
  const nonZeroExpected = new Map([...expectedMovement].filter(([,value])=>value));
  if (actualMovementDelta.size !== nonZeroExpected.size || [...nonZeroExpected].some(([key,value])=>actualMovementDelta.get(key)!==value)) {
    validationError('Nhật ký nhập/xuất kho không khớp giao dịch. Hệ thống đã từ chối lưu để bảo vệ tồn kho.');
  }
  const movementByBook = new Map();
  for (const [key, value] of actualMovementDelta) {
    const bookId = key.split('|').slice(2).join('|');
    movementByBook.set(bookId,(movementByBook.get(bookId)||0)+value);
  }
  // Đầu sách mới luôn bắt đầu với tồn 0; tồn kho chỉ tăng qua phiếu nhập.
  for (const [id, book] of newBooks) if (!oldBooks.has(id)) {
    if (!can.addBook) validationError('Vai trò hiện tại không được thêm đầu sách.', 403);
    if (toInteger(book.stock) || toInteger(book.openingStock) || toInteger(book.reserved)) validationError(`Đầu sách mới ${id} phải có tồn kho bằng 0; hãy lập phiếu nhập để tăng tồn.`);
    if (!String(book.name || '').trim() || toMoney(book.costPrice) <= 0) validationError(`Đầu sách mới ${id}: tên sách và đơn giá nhập phải hợp lệ.`);
  }
  const importedCosts = new Map();
  for (const receipt of newImportReceipts) for (const item of receipt.items || []) importedCosts.set(item.bookId, toMoney(item.unitCost));
  for (const [id, oldBook] of oldBooks) {
    const current = newBooks.get(id);
    if (!current) {
      if (!can.deleteBook) validationError('Vai trò hiện tại không được xóa đầu sách.', 403);
      const hasHistory = (previous.inventoryMoves||[]).some(move=>move.bookId===id) || (previous.invoices||[]).some(invoice=>(invoice.items||[]).some(item=>item.bookId===id));
      if (toInteger(oldBook.stock)>0 || hasHistory) validationError(`Không được xóa sách ${id} còn tồn kho hoặc đã có lịch sử giao dịch.`);
      continue;
    }
    if (toInteger(current.stock) !== toInteger(oldBook.stock) + (movementByBook.get(id)||0)) {
      validationError(`Số lượng tồn của ${id} không khớp nhật ký nhập/xuất kho.`);
    }
    const oldCampaign=JSON.stringify(oldBook.customerCampaign||null);
    const newCampaign=JSON.stringify(current.customerCampaign||null);
    if(!can.campaigns&&oldCampaign!==newCampaign) validationError('Chỉ Quản lý hoặc Nhân viên kho được thiết lập chương trình khuyến mãi/ưu đãi theo đầu sách.',403);
    const campaign=current.customerCampaign;
    if(campaign){
      if(!['promotion','offer'].includes(campaign.type)) validationError(`Chương trình của sách ${id}: loại chương trình không hợp lệ.`);
      const rate=Number(campaign.discountPercent);
      if(!Number.isFinite(rate)||rate<1||rate>100) validationError(`Chương trình của sách ${id}: mức giảm phải từ 1% đến 100%.`);
      if(!campaign.name||String(campaign.name).trim().length>120) validationError(`Chương trình của sách ${id}: tên chương trình không hợp lệ.`);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly(campaign.start)||'')||!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly(campaign.end)||'')||dateOnly(campaign.end)<dateOnly(campaign.start)) validationError(`Chương trình của sách ${id}: thời gian hiệu lực không hợp lệ.`);
      if(campaign.type==='promotion'&&campaign.returnable!==false) validationError(`Sách khuyến mãi ${id} phải được đánh dấu không cho trả lại.`);
      if(campaign.type==='offer'&&campaign.returnable!==true) validationError(`Sách ưu đãi ${id} phải được đánh dấu cho phép yêu cầu trả hàng.`);
    }
    if (!can.editBook) {
      const lockedKeys = can.references ? ['name','location','cover'] : ['name','author','category','publisher','location','cover'];
      for (const key of [...lockedKeys, 'openingStock']) {
        if (String(current[key]??'') !== String(oldBook[key]??'')) validationError('Vai trò hiện tại không được sửa thông tin danh mục sách.',403);
      }
    }
    if (!can.editBook && toMoney(current.costPrice)!==toMoney(oldBook.costPrice) && importedCosts.get(id)!==toMoney(current.costPrice)) validationError('Vai trò hiện tại không được sửa đơn giá nhập.',403);
    if (warehouse && String(current.id)!==String(id)) validationError('Thủ kho không được thay đổi mã sách đã tạo.',403);
    if (!manager && toInteger(current.openingStock)!==toInteger(oldBook.openingStock)) validationError('Không được sửa tồn kho đầu kỳ trực tiếp; hãy dùng phiếu nhập hoặc điều chỉnh kho.',403);
  }

  // Công nợ và tổng mua chỉ được thay đổi tương ứng với hóa đơn, phiếu thu và phiếu trả.
  for (const [id, customer] of newCustomers) {
    const oldCustomer = oldCustomers.get(id);
    if (!oldCustomer) continue;
    if (toMoney(customer.debt) !== (customerDebt.get(id)||0)) validationError(`Công nợ khách hàng ${id} không khớp giao dịch phát sinh.`);
    if (toMoney(customer.totalSpent) !== toMoney(oldCustomer.totalSpent) + (customerSpentDelta.get(id)||0)) validationError(`Tổng tiền đã mua của khách hàng ${id} không khớp hóa đơn.`);
  }
  validateUniqueRecords(previous, next);
  validateHistory(previous, next);
}

function mergeAllowedState(previous, incoming, keys) {
  const merged = structuredClone(previous || {});
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(incoming || {}, key)) merged[key] = structuredClone(incoming[key]);
  }
  return merged;
}

function addPersonalNotification(personal, userId, textValue, type='info') {
  const list = Array.isArray(personal.notifications) ? personal.notifications : [];
  list.unshift({ id: uid('NT'), recipientUserId: userId, text: String(textValue).slice(0,500), date: new Date(Date.now()+7*60*60*1000).toISOString().slice(0,10), type });
  personal.notifications = list.slice(0,50);
  return personal;
}

async function notifyUser(connection, userId, message, type='info') {
  if (!userId) return;
  const personal = await readUserState(connection, userId);
  addPersonalNotification(personal, userId, message, type);
  await writeUserState(connection, userId, personal);
}

async function notifyRole(connection, role, message, type='info') {
  const [users] = await connection.execute(
    'SELECT MaNguoiDung FROM NGUOIDUNG WHERE VaiTro=? AND TrangThai=1 ORDER BY MaNguoiDung', [role]
  );
  for (const user of users) await notifyUser(connection, user.MaNguoiDung, message, type);
}

async function notifyCustomer(connection, customerId, message, type='info') {
  if (!customerId) return;
  const [users] = await connection.execute(
    "SELECT MaNguoiDung FROM NGUOIDUNG WHERE MaKhachHang=? AND VaiTro='customer' AND TrangThai=1", [customerId]
  );
  for (const user of users) await notifyUser(connection, user.MaNguoiDung, message, type);
}

function addOrderEvent(order, status, note, actor) {
  order.statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  order.statusHistory.push({ status, note, actor: actor || 'Hệ thống', at: new Date(Date.now()+7*60*60*1000).toISOString().slice(0,19) });
}

function orderReservedLines(order) {
  const totals = new Map();
  for (const line of order.items || []) {
    const qty = toInteger(line.qty) + toInteger(line.giftQty);
    if (qty > 0) totals.set(line.bookId, (totals.get(line.bookId) || 0) + qty);
  }
  return totals;
}

function releaseOrderHold(state, order, {deliver=false}={}) {
  const totals = orderReservedLines(order);
  for (const [bookId, qty] of totals) {
    const book = (state.books || []).find(item => item.id === bookId);
    if (!book) throw Object.assign(new Error(`Không tìm thấy sách ${bookId} trong kho.`), {statusCode:409});
    book.reserved = Math.max(0, toInteger(book.reserved) - qty);
    if (deliver) book.stock = Math.max(0, toInteger(book.stock) - qty);
  }
}

function invoiceFromOrder(order, state) {
  const invoiceId = uid('HD');
  const subtotal = toMoney(order.subtotal);
  const discount = toMoney(order.discount);
  let allocated = 0;
  const invoiceItems = (order.items || []).filter(item => toInteger(item.qty) > 0).map((item, index, all) => {
    const base = toMoney(item.unitPrice) * toInteger(item.qty);
    const lineDiscount = index === all.length - 1 ? discount - allocated : Math.round(discount * base / Math.max(1, subtotal));
    allocated += lineDiscount;
    return { bookId:item.bookId, qty:toInteger(item.qty), unitPrice:toMoney(item.unitPrice), basePrice:toMoney(item.baseUnitPrice??item.unitPrice), discountRate:base ? lineDiscount/base*100 : 0, total:base-lineDiscount, returnedQty:0, campaignType:item.campaignType||'regular', campaignDiscountRate:toMoney(item.campaignDiscountRate), returnable:item.campaignType!=='promotion'&&item.returnable!==false };
  });
  const giftItems = (order.items || []).filter(item => toInteger(item.giftQty) > 0).map(item => ({bookId:item.bookId,qty:toInteger(item.giftQty)}));
  const total = toMoney(order.payable);
  return { id:invoiceId, date:new Date(Date.now()+7*60*60*1000).toISOString().slice(0,19), customerId:order.customerId,
    items:invoiceItems, giftItems, subtotal, discount, total, paid:total, debt:0, amountDue:0, change:0,
    promotionId:order.promotionId || null, giftBook:giftItems.length>0, orderType:'online', shippingAddress:order.shippingAddress || '',
    paymentMethod:order.paymentMethod, paymentStatus:'DA_THANH_TOAN', orderId:order.id };
}

async function buildClientState(connection, globalState, user) {
  if (!globalState) return null;
  const state = structuredClone(globalState);
  state.settings = { ...(state.settings || {}), returnDays:toInteger(state.settings?.returnDays ?? 7) };
  state.orders = Array.isArray(state.orders) ? state.orders : [];
  state.orderPayments = Array.isArray(state.orderPayments) ? state.orderPayments : [];
  const personal = await readUserState(connection, user.MaNguoiDung);
  const [returnRequestRows] = await connection.execute(`SELECT r.*, k.TenKhachHang FROM YEUCAUTRASACH r LEFT JOIN KHACHHANG k ON k.MaKhachHang=r.MaKhachHang ORDER BY r.NgayGui DESC`);
  state.returnRequests = returnRequestRows.map(row => ({id:row.MaYeuCau,orderId:row.MaDonHang,customerId:row.MaKhachHang,customerUserId:row.MaNguoiDungKhach,customerName:row.TenKhachHang||'',reason:row.LyDo,rejectionReason:row.LyDoTuChoi||'',status:row.TrangThai,createdAt:row.NgayGui,updatedAt:row.NgayCapNhat}));
  const ownNotifications = (personal.notifications || []).filter(item => item.recipientUserId === user.MaNguoiDung);
  state.notifications = ownNotifications;
  state.cart = user.VaiTro === 'customer' ? (personal.cart || []) : [];
  state.currentUserId = user.MaNguoiDung;
  state.role = user.VaiTro;
  if (user.VaiTro === 'manager') {
    const [users] = await connection.execute('SELECT MaNguoiDung, HoTen, TaiKhoan, VaiTro, MaKhachHang, TrangThai FROM NGUOIDUNG ORDER BY HoTen');
    state.users = users.map(row => ({ id:row.MaNguoiDung, name:row.HoTen, username:row.TaiKhoan, role:row.VaiTro, customerId:row.MaKhachHang, active:Number(row.TrangThai)===1 }));
  } else {
    // Thông tin tài khoản lấy từ phiên đang đăng nhập, không lấy bản cũ trong snapshot.
    state.users = [{ id:user.MaNguoiDung, name:user.HoTen, username:user.TaiKhoan, role:user.VaiTro, customerId:user.MaKhachHang, active:true }];
  }
  delete state.deletedUserIds;
  await addMissingCustomers(connection, state);

  if (user.VaiTro === 'customer') {
    const ownId = user.MaKhachHang;
    state.customers = state.customers.filter(item => item.id === ownId);
    state.invoices = (state.invoices || []).filter(item => item.customerId === ownId);
    state.orders = state.orders.filter(item => item.customerId === ownId);
    const ownOrderIds = new Set(state.orders.map(item => item.id));
    state.orderPayments = state.orderPayments.filter(item => ownOrderIds.has(item.orderId));
    const ownInvoiceIds = new Set(state.invoices.map(item => item.id));
    state.receipts = (state.receipts || []).filter(item => item.customerId === ownId);
    state.returns = (state.returns || []).filter(item => item.customerId === ownId);
    state.memberships = (state.memberships || []).filter(item => item.customerId === ownId);
    state.debtMoves = (state.debtMoves || []).filter(item => item.customerId === ownId);
    state.payments = (state.payments || []).filter(item => ownInvoiceIds.has(item.invoiceId));
    state.returnRequests = state.returnRequests.filter(item => item.customerUserId === user.MaNguoiDung);
    state.inventoryMoves = [];
    state.importReceipts = [];
    state.markdowns = [];
    state.suppliers = [];
    state.books = (state.books || []).map(book => {
      const safeBook = { ...book, salePrice:Math.round(toMoney(book.costPrice) * Number(state.settings?.salePriceFactor || 1.05)) };
      delete safeBook.costPrice;
      return safeBook;
    });
    delete state.bookReferences;
  } else if (user.VaiTro === 'director') {
    state.customers = (state.customers || []).map(item => ({
      id:item.id, name:item.name, birthDate:item.birthDate || '', phone:item.phone || '',
      address:item.address || '', email:item.email || '', debt:item.debt || 0,
      openingDebt:item.openingDebt || 0, totalSpent:item.totalSpent || 0,
      membership:item.membership || null
    }));
    state.books = (state.books || []).map(book => ({
      id:book.id, name:book.name, author:book.author || '', category:book.category || '',
      publisher:book.publisher || '', costPrice:book.costPrice || 0, stock:book.stock || 0,
      openingStock:book.openingStock || 0, reserved:book.reserved || 0, location:book.location || '', cover:book.cover || '',
      salePrice:book.salePrice
    }));
    state.invoices = (state.invoices || []).map(item => ({
      id:item.id, date:item.date, customerId:item.customerId, items:item.items || [],
      giftItems:item.giftItems || [], subtotal:item.subtotal || 0, discount:item.discount || 0,
      total:item.total || 0, paid:item.paid || 0, debt:item.debt || 0,
      amountDue:item.amountDue || 0, orderType:item.orderType || '', paymentMethod:item.paymentMethod || '',
      promotionId:item.promotionId || null
    }));
    // Giám đốc chỉ xem: các phiếu dưới đây dùng cho phần lịch sử khi tra cứu sách, khách hàng và hóa đơn.
    for (const list of ['debtMoves','inventoryMoves','receipts','returns','memberships','markdowns','importReceipts']) state[list] = state[list] || [];
    state.suppliers = (state.suppliers || []).map(item => ({ id:item.id, name:item.name }));
    state.promotions = (state.promotions || []).map(item => ({ id:item.id, name:item.name, start:item.start, end:item.end }));
    state.payments = [];
    state.orders = [];
    state.orderPayments = [];
    state.returnRequests = state.returnRequests || [];
    delete state.bookReferences;
  }
  return state;
}

async function insertRows(connection, table, columns, rows) {
  if (!rows.length) return;
  const one = `(${columns.map(() => '?').join(',')})`;
  const sql = `INSERT INTO ${table} (${columns.join(',')}) VALUES ${rows.map(() => one).join(',')}`;
  await connection.query(sql, rows.flat());
}

async function upsertRows(connection, table, columns, rows, keyColumns = [columns[0]]) {
  if (!rows.length) return;
  const one = `(${columns.map(() => '?').join(',')})`;
  const keySet = new Set(keyColumns);
  const updates = columns.filter(column => !keySet.has(column));
  const updateClause = updates.map(column => `${column}=VALUES(${column})`).join(', ');
  const sql = `INSERT INTO ${table} (${columns.join(',')}) VALUES ${rows.map(() => one).join(',')} ON DUPLICATE KEY UPDATE ${updateClause}`;
  await connection.query(sql, rows.flat());
}

async function syncCustomerRows(connection, columns, rows) {
  const customerIds = rows.map(row => row[columns.indexOf('MaKhachHang')]).filter(Boolean);
  const linkedAccountClause = 'MaKhachHang NOT IN (SELECT MaKhachHang FROM NGUOIDUNG WHERE MaKhachHang IS NOT NULL)';
  if (customerIds.length) {
    const placeholders = customerIds.map(() => '?').join(',');
    await connection.execute(
      `DELETE FROM KHACHHANG WHERE MaKhachHang NOT IN (${placeholders}) AND ${linkedAccountClause}`,
      customerIds
    );
  } else {
    await connection.execute(`DELETE FROM KHACHHANG WHERE ${linkedAccountClause}`);
  }
  // Giữ hồ sơ có tài khoản đăng nhập để không phá FK; cập nhật hồ sơ hiện có thay vì DELETE toàn bảng.
  await upsertRows(connection, 'KHACHHANG', columns, rows, ['MaKhachHang']);
}

function reportData(state) {
  const baseMonth = /^\d{4}-\d{2}$/.test(state.baseMonth || '')
    ? state.baseMonth
    : new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 7);
  const dateValues = [
    ...(state.inventoryMoves || []).map(item => item.date),
    ...(state.debtMoves || []).map(item => item.date),
    ...(state.invoices || []).map(item => item.date),
    ...(state.receipts || []).map(item => item.date),
    ...(state.returns || []).map(item => item.date),
    baseMonth
  ].filter(Boolean).map(value => String(value).slice(0, 7)).filter(value => /^\d{4}-\d{2}$/.test(value));
  const earliest = dateValues.reduce((min, value) => value < min ? value : min, baseMonth);
  const latest = dateValues.reduce((max, value) => value > max ? value : max, baseMonth);
  const monthKeys = [];
  let cursor = new Date(`${earliest}-01T00:00:00Z`);
  const stop = new Date(`${latest}-01T00:00:00Z`);
  while (cursor <= stop && monthKeys.length < 240) {
    monthKeys.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  if (!monthKeys.length) monthKeys.push(baseMonth);

  const moves = state.inventoryMoves || [];
  const books = state.books || [];
  const customers = state.customers || [];
  const monthly = monthKeys.map(month => {
    const [year, monthNumber] = month.split('-').map(Number);
    const start = `${month}-01`;
    const stock = books.map(book => {
      const bookMoves = moves.filter(move => move.bookId === book.id);
      const before = bookMoves.filter(move => String(move.date).slice(0, 10) < start)
        .reduce((sum, move) => sum + toInteger(move.qty), 0);
      const inMonth = bookMoves.filter(move => String(move.date).startsWith(month));
      const imported = inMonth.filter(move => move.type === 'import')
        .reduce((sum, move) => sum + Math.max(0, toInteger(move.qty)), 0);
      const returned = inMonth.filter(move => move.type === 'return')
        .reduce((sum, move) => sum + Math.max(0, toInteger(move.qty)), 0);
      const sold = inMonth.filter(move => ['sale', 'exchange', 'markdown'].includes(move.type))
        .reduce((sum, move) => sum + Math.max(0, -toInteger(move.qty)), 0);
      const gift = inMonth.filter(move => move.type === 'gift')
        .reduce((sum, move) => sum + Math.max(0, -toInteger(move.qty)), 0);
      const opening = Math.max(0, toInteger(book.openingStock) + before);
      const closing = Math.max(0, opening + imported + returned - sold - gift);
      return {
        id: `${year}${String(monthNumber).padStart(2, '0')}_${book.id}`,
        bookId: book.id, month: monthNumber, year,
        opening, imported, returned, sold, gift, closing
      };
    });

    const debt = customers.map(customer => {
      const beforeMoves = (state.debtMoves || []).filter(move => move.customerId === customer.id && String(move.date) < start);
      const monthMoves = (state.debtMoves || []).filter(move => move.customerId === customer.id && String(move.date).startsWith(month));
      const opening = Math.max(0, toMoney(customer.openingDebt) + beforeMoves.reduce((sum, move) => sum + toMoney(move.amount), 0));
      const sales = monthMoves.filter(move => move.type === 'creditSale' && toMoney(move.amount) > 0)
        .reduce((sum, move) => sum + toMoney(move.amount), 0);
      const returnedOffsets = (state.returns || []).filter(item => item.customerId === customer.id && String(item.date).startsWith(month))
        .reduce((sum, item) => sum + toMoney(item.offset), 0);
      const receipts = (state.receipts || []).filter(item => item.customerId === customer.id && String(item.date).startsWith(month))
        .reduce((sum, item) => sum + toMoney(item.amount), 0);
      const closing = Math.max(0, opening + sales - receipts - returnedOffsets);
      return {
        id: `${year}${String(monthNumber).padStart(2, '0')}_${customer.id}`,
        customerId: customer.id, month: monthNumber, year,
        opening, sales, receipts, offsets: returnedOffsets, closing
      };
    });

    const monthlyInvoices = (state.invoices || []).filter(invoice => String(invoice.date).startsWith(month));
    const daily = new Map();
    for (const invoice of monthlyInvoices) {
      const day = dateOnly(invoice.date);
      const item = daily.get(day) || { count: 0, revenue: 0 };
      item.count += 1;
      item.revenue += toMoney(invoice.total);
      daily.set(day, item);
    }
    const totalRevenue = [...daily.values()].reduce((sum, item) => sum + item.revenue, 0);
    const reportId = `BC${year}${String(monthNumber).padStart(2, '0')}`;
    return {
      month, year, monthNumber, reportId, stock, debt,
      daily: [...daily.entries()], totalRevenue
    };
  });

  return {
    months: monthly,
    stock: monthly.flatMap(item => item.stock),
    debt: monthly.flatMap(item => item.debt),
    daily: monthly.flatMap(item => item.daily.map(([day, values]) => ({
      reportId: item.reportId, day, count: values.count, revenue: values.revenue,
      rate: item.totalRevenue > 0 ? values.revenue / item.totalRevenue : 0
    }))),
    revenue: monthly.map(item => ({ reportId: item.reportId, month: item.monthNumber, year: item.year, totalRevenue: item.totalRevenue }))
  };
}
async function syncNormalizedTables(connection, state) {
  // Snapshot vẫn giữ toàn bộ trường mở rộng của giao diện; các bảng nghiệp vụ dưới đây
  // được đồng bộ để có thể truy vấn và đối chiếu trực tiếp bằng SQL.
  const deleteOrder = [
    'THANHTOAN','CHITIETDONHANG','DONHANG','CHITIETSACHTANG',
    'NHATKYKHO','NHATKYCONGNO','THANHTOAN_ONLINE','CHITIETDOANHTHUNGAY','BAOCAODOANHTHU','BAOCAOCONGNO','BAOCAOTONKHO',
    'CHITIETDANHSACHGIAMGIA','DANHSACHSACHGIAMGIA','CHITIETPHIEUTRASACH','PHIEUTRASACH',
    'PHIEUTHUTIEN','CHITIETHOADON','HOADON','CHITIETPHIEUNHAP','PHIEUNHAP','CHITIETTACGIA',
    'SACH','DAUSACH','THELOAI','TACGIA','NHAXUATBAN','CHUONGTRINHKHUYENMAI',
    'NHACUNGCAP','THAMSO'
  ];
  for (const table of deleteOrder) await connection.query(`DELETE FROM ${table}`);

  const refs = state.bookReferences || {};
  const authors = refs.authors || [];
  const categories = refs.categories || [];
  const publishers = refs.publishers || [];
  const authorId = new Map(authors.map(x => [x.name, x.id]));
  const categoryId = new Map(categories.map(x => [x.name, x.id]));
  const publisherId = new Map(publishers.map(x => [x.name, x.id]));

  await insertRows(connection, 'THELOAI', ['MaTheLoai','TenTheLoai'], categories.map(x=>[x.id,x.name]));
  await insertRows(connection, 'TACGIA', ['MaTacGia','TenTacGia'], authors.map(x=>[x.id,x.name]));
  await insertRows(connection, 'NHAXUATBAN', ['MaNhaXuatBan','TenNhaXuatBan'], publishers.map(x=>[x.id,x.name]));
  const hangThe = tier => [Number(state.settings?.memberDiscounts?.[tier] ?? [5,10,20][tier]) / 100, toMoney(state.settings?.memberCaps?.[tier] ?? [30000,80000,150000][tier])];
  await upsertRows(connection, 'HANGTHE', ['MaHangThe','TenHangThe','MucGiamGia','SoTienGiamToiDa','PhiThangCoBan'], [
    ['HT001','Bạc',...hangThe(0),toMoney(state.settings?.memberMonthlyFees?.[0] ?? 50000)],
    ['HT002','Vàng',...hangThe(1),toMoney(state.settings?.memberMonthlyFees?.[1] ?? 100000)],
    ['HT003','Kim Cương',...hangThe(2),toMoney(state.settings?.memberMonthlyFees?.[2] ?? 200000)]
  ]);
  await insertRows(connection, 'NHACUNGCAP', ['MaNhaCungCap','TenNhaCungCap','DienThoai','Email','DiaChi'], (state.suppliers||[]).map(s=>[s.id,s.name,s.phone||null,s.email||null,s.address||null]));

  const settingsForSync = state.settings || {};
  const books = state.books || [];
  await insertRows(connection, 'DAUSACH', ['MaDauSach','TenDauSach','MaTheLoai'], books.map(b=>[
    b.id, b.name, categoryId.get(b.category) || categories[0]?.id || 'TL001'
  ]));
  await insertRows(connection, 'CHITIETTACGIA', ['MaDauSach','MaTacGia'], books.map(b=>[b.id, authorId.get(b.author) || authors[0]?.id || 'TG001']));
  await insertRows(connection, 'SACH', ['MaSach','MaDauSach','MaNhaXuatBan','SoLuongTon','SoLuongGiuCho','DonGiaNhap','ViTriKe','AnhBia'], books.map(b=>[
    b.id,b.id,publisherId.get(b.publisher)||publishers[0]?.id||'NXB001',Math.max(0,toInteger(b.stock)),Math.max(0,toInteger(b.reserved)),toMoney(b.costPrice),b.location||null,b.cover||null
  ]));

  const customers = state.customers || [];
  await syncCustomerRows(connection, ['MaKhachHang','TenKhachHang','DienThoai','Email','DiaChi','NgaySinh','TienNo','TongTienDaMua','MaTheTV','NgayLapThe','LoaiTheDangKy','MaHangThe','PhiDangKyThe','NgayHetHan'], customers.map(c=>[
    c.id,c.name,c.phone||'',c.email||null,c.address||null,dateOnly(c.birthDate),toMoney(c.debt),toMoney(c.totalSpent),
    c.membership?.id||null,c.membership?.start?dateTime(c.membership.start):null,c.membership?.duration==='year'?'Thẻ năm':(c.membership?'Thẻ tháng':null),
    c.membership?`HT00${Number(c.membership.tier)+1}`:null,c.membership?toMoney(c.membership.fee):null,c.membership?.expires||null
  ]));

  const promotions = state.promotions || [];
  await insertRows(connection, 'CHUONGTRINHKHUYENMAI', ['MaChuongTrinh','TenChuongTrinh','ThoiGianBatDau','ThoiGianKetThuc','GiaTriHoaDonToiThieu','GiaTriHoaDonToiDa','MucGiamGia','SoTienGiamToiDa','SoTienGiamGiaCoDinhTheoGiaTriHoaDon','TangKemSach'], promotions.map(p=>[
    p.id,p.name,dateTime(p.start),dateTime(p.end),toMoney(p.minInvoice),p.maxInvoice===null||p.maxInvoice===undefined||p.maxInvoice===''?null:toMoney(p.maxInvoice),
    p.discountType==='percent'?Number(p.discountRate??p.discount??0)/100:null,
    p.discountType==='percent'?toMoney(p.discountCap):null,
    p.discountType==='fixed'?toMoney(p.fixedDiscount):null,Boolean(p.giftBook)?1:0
  ]));
  await insertRows(connection, 'CHITIETSACHTANG', ['MaChuongTrinh','MaSach','SoLuongTang'], promotions.flatMap(p =>
    (p.giftBookItems || []).map(g => [p.id, g.bookId, toInteger(g.qty)])
  ));

  const importReceipts = state.importReceipts || [];
  await insertRows(connection, 'PHIEUNHAP', ['MaPhieuNhap','NgayNhap','NguoiLapPhieu','MaNhaCungCap','TongSoLuongNhap','TongCong'], importReceipts.map(r=>[
    r.id,dateTime(r.date),r.createdBy||'Nhân viên kho',r.supplierId||null,(r.items||[]).reduce((sum,x)=>sum+toInteger(x.qty),0),toMoney(r.total)
  ]));
  await insertRows(connection, 'CHITIETPHIEUNHAP', ['MaPhieuNhap','MaSach','SoLuongNhap','DonGiaNhap','ThanhTien'], importReceipts.flatMap(r=>{
    const grouped = new Map();
    for (const item of (r.items||[])) {
      const entry = grouped.get(item.bookId) || { qty: 0, total: 0 };
      const qty = Math.max(0, toInteger(item.qty));
      entry.qty += qty; entry.total += qty * toMoney(item.unitCost); grouped.set(item.bookId, entry);
    }
    return [...grouped.entries()].filter(([,v])=>v.qty>0).map(([bookId,v])=>[
      r.id,bookId,v.qty,Math.round(v.total/v.qty),v.total
    ]);
  }));

  const invoices = state.invoices || [];
  await insertRows(connection, 'HOADON', ['MaHoaDon','NgayLap','MaKhachHang','MaChuongTrinh','TongTienHoaDon','SoTienGiamGia','SoTienThanhToan','SoTienConNo','SoTienChoThanhToan','LoaiDonHang','DiaChiNhanHang','PhuongThucThanhToan','TrangThaiDonHang'], invoices.map(i=>[
    i.id,dateTime(i.date),i.customerId,i.promotionId||null,toMoney(i.subtotal),toMoney(i.discount),toMoney(i.paid),toMoney(i.debt),toMoney(i.amountDue),
    i.orderType==='online'?'ONLINE':'TAI_QUAY',i.shippingAddress||null,i.paymentMethod||null,i.paymentStatus||null
  ]));
  await insertRows(connection, 'CHITIETHOADON', ['MaHoaDon','MaSach','SoLuongBan','SoLuongTangKem','DonGiaBan','TiLeGiamGia','ThanhTien'], invoices.flatMap(i=>{
    const grouped = new Map();
    for (const item of (i.items||[])) {
      const entry = grouped.get(item.bookId) || { qty: 0, giftQty: 0, baseTotal: 0, netTotal: 0 };
      const qty = Math.max(0, toInteger(item.qty));
      entry.qty += qty;
      entry.giftQty += Math.max(0, toInteger(item.giftQty));
      entry.baseTotal += qty * toMoney(item.basePrice||item.unitPrice);
      entry.netTotal += toMoney(item.total ?? (qty*toMoney(item.unitPrice)));
      grouped.set(item.bookId, entry);
    }
    for (const gift of (i.giftItems || [])) {
      const giftQty = Math.max(0, toInteger(gift.qty));
      if (!gift.bookId || giftQty <= 0) continue;
      const entry = grouped.get(gift.bookId) || { qty: 0, giftQty: 0, baseTotal: 0, netTotal: 0 };
      entry.giftQty += giftQty;
      grouped.set(gift.bookId, entry);
    }
    const bookMap = new Map((state.books || []).map(book => [book.id, book]));
    const saleFactor = Number(state.settings?.salePriceFactor || 1.05);
    return [...grouped.entries()].filter(([,v])=>v.qty>0 || v.giftQty>0).map(([bookId,v])=>[
      i.id,bookId,v.qty,v.giftQty,
      v.qty>0?Math.round(v.baseTotal/v.qty):Math.round(toMoney(bookMap.get(bookId)?.costPrice)*saleFactor),
      v.baseTotal>0?Math.max(0,Math.min(1,1-v.netTotal/v.baseTotal)):0,v.netTotal
    ]);
  }));

  const orders = state.orders || [];
  await insertRows(connection, 'DONHANG', ['MaDonHang','MaKhachHang','MaChuongTrinh','Kenh','HinhThuc','TrangThai','NguoiNhan','DienThoaiNhan','DiaChiGiao','TongTien','SoTienGiam','PhiGiaoHang','PhaiTra','NgayDat','HanThanhToan','MaHoaDon','TrangThaiThanhToan','PhuongThucOnline','LyDoHuy'], orders.map(o=>[
    o.id,o.customerId,o.promotionId||null,o.channel||'ONLINE',o.paymentMethod==='COD'?'COD':'TRUC_TUYEN',o.status||'CHO_XAC_NHAN',
    o.recipientName||null,o.recipientPhone||null,o.shippingAddress||'',toMoney(o.subtotal),toMoney(o.discount),toMoney(o.shippingFee),toMoney(o.payable),
    dateTime(o.date),o.paymentDeadline?dateTime(o.paymentDeadline):null,o.invoiceId||null,o.paymentStatus||'CHUA_THU',o.onlineProvider||null,o.cancelReason||null
  ]));
  await insertRows(connection, 'CHITIETDONHANG', ['MaDonHang','MaSach','SoLuong','SoLuongTang','DonGia'], orders.flatMap(o => (o.items||[]).map(item=>[
    o.id,item.bookId,toInteger(item.qty),toInteger(item.giftQty),toMoney(item.unitPrice)
  ])));
  await insertRows(connection, 'THANHTOAN', ['MaGiaoDichNgoai','MaDonHang','SoTien','TrangThai','MaGiaoDichZaloPay','ThoiDiemTra','PhuongThuc','MaThamChieu'], (state.orderPayments||[]).map(t=>[
    t.id,t.orderId,toMoney(t.amount),t.status||'CHO',t.gatewayTransactionId||null,t.paidAt?dateTime(t.paidAt):null,t.provider||null,t.reference||null
  ]));

  const receipts = state.receipts || [];
  await insertRows(connection, 'PHIEUTHUTIEN', ['MaPhieuThu','NgayThuTien','MaKhachHang','SoTienNoTruocThu','SoTienThu','SoTienNoSauThu'], receipts.map(r=>[
    r.id,dateTime(r.date),r.customerId,toMoney(r.debtBefore),toMoney(r.amount),toMoney(r.debtAfter)
  ]));

  const returns = state.returns || [];
  await insertRows(connection, 'PHIEUTRASACH', ['MaPhieuTra','MaKhachHang','NgayLap','MaHoaDonMua','LoaiNghiepVu','TongTienSachTra','GiaTriTraChapNhan','TienCanTruNo','TienThucTeChiTra'], returns.map(r=>[
    r.id,r.customerId,dateTime(r.date),r.invoiceId,r.kind||'return',toMoney(r.accepted)+toMoney(r.fee),toMoney(r.accepted),toMoney(r.offset),toMoney(r.cashRefund)
  ]));
  await insertRows(connection, 'CHITIETPHIEUTRASACH', ['MaPhieuTra','MaSach','SLTra','DonGia','TinhTrang','TiLePhiKhauTruHaoMon','ThanhTienTra'], returns.flatMap(r=>slipLines(r).map(row=>{
    const invoice=invoices.find(i=>i.id===r.invoiceId);const item=invoice?.items?.find(it=>it.bookId===row.bookId);
    const unit=toMoney(item?.unitPrice);const base=unit*toInteger(row.qty);const rate=base>0?Math.min(1,Math.max(0,toMoney(row.fee)/base)):0;
    return [r.id,row.bookId,toInteger(row.qty),unit,row.condition==='worn'?'Trầy xước / hư hỏng nhẹ':'Bình thường',rate,toMoney(row.accepted)];
  })));

  const markdowns = state.markdowns || [];
  // DonGiaBan là giá trước giảm; phiếu chỉ lưu giá sau giảm nên suy ngược theo tỷ lệ giảm.
  const originalMarkdownPrice = m => {
    const kept = 1 - Number(m.discountRate || 0) / 100;
    if (kept > 0) return Math.round(toMoney(m.finalUnitPrice ?? m.final) / kept);
    return Math.round(toMoney(books.find(book => book.id === m.bookId)?.costPrice) * Number(settingsForSync.salePriceFactor || 1.05));
  };
  await insertRows(connection, 'DANHSACHSACHGIAMGIA', ['MaDanhSachGiamGia','NgayLap','LyDoGiamGia','TongSoTienGiamGia','MaKhachHang'], markdowns.map(m=>[
    m.id,dateTime(m.date),m.reason||'Sách hư hỏng',toMoney(m.total),customers.some(c=>c.id===m.customerId)?m.customerId:null
  ]));
  await insertRows(connection, 'CHITIETDANHSACHGIAMGIA', ['MaDanhSachGiamGia','MaSach','SLSachGiamGia','TinhTrang','TiLeGiamGia','DonGiaBan','ThanhTien'], markdowns.flatMap(m=>slipLines(m).map(line=>[
    m.id,line.bookId,toInteger(line.qty),`${toInteger(line.damage)}% hư hỏng`,Number(line.discountRate||0)/100,originalMarkdownPrice(line),toMoney(line.total)
  ])));

  const settings = state.settings || {};
  const thamSoMap = [
    ['SoLuongNhapToiThieu',settings.minImportQty],['SoLuongTonToiDaDeNhap',settings.maxStockBeforeImport],
    ['TienNoToiDa',settings.maxDebt],['SoLuongTonToiThieuSauBan',settings.minStockAfterSale],
    ['TiLeTinhDonGiaBan',settings.salePriceFactor],['ApDungQDKiemTraSoTienThu',settings.useDebtCollectionRule?1:0],
    ['ThoiHanTraToiDa',settings.returnDays],['TiLePhiHaoMon',Number(settings.wearFeeRate||0)/100],
    ['GiaTriHoaDonToiThieuApDungUuDaiThe',settings.memberMinInvoice ?? 200000],['TiLeUuDaiTheNam',Number(settings.annualFeeDiscount||0)/100],
    ['SLSachGiamGiaToiDa1Lan',settings.maxMarkdownQty],['MucDoHuHongNang',settings.damageThreshold ?? 0.5],
    ['TiLeHuHongNang',Number(settings.damagedAtLeast50Discount||0)/100],['TiLeHuHongNhe',Number(settings.damagedBelow50Discount||0)/100]
  ];
  await insertRows(connection, 'THAMSO', ['TenThamSo','GiaTri'], thamSoMap.filter(([,value])=>value!==undefined).map(([key,value])=>[key,String(value)]));

  const reports=reportData(state);
  await insertRows(connection, 'BAOCAOTONKHO', ['MaBaoCaoTonKho','MaSach','Thang','Nam','TonDau','PhatSinhNhap','PhatSinhTra','PhatSinhBan','PhatSinhXuatTangKemKhuyenMai','TonCuoi'], reports.stock.map(r=>[
    r.id,r.bookId,r.month,r.year,r.opening,r.imported,r.returned,r.sold,r.gift,r.closing
  ]));
  await insertRows(connection, 'BAOCAOCONGNO', ['MaBaoCaoCongNo','MaKhachHang','Thang','Nam','NoDau','PhatSinhBanChiu','PhatSinhThuTien','PhatSinhCanTruNo','NoCuoi'], reports.debt.map(r=>[
    r.id,r.customerId,r.month,r.year,r.opening,r.sales,r.receipts,r.offsets,r.closing
  ]));
  await insertRows(connection, 'BAOCAODOANHTHU', ['MaBaoCaoDoanhThu','Thang','Nam','TongDoanhThuThang'], reports.revenue.map(r=>[
    r.reportId,r.month,r.year,r.totalRevenue
  ]));
  await insertRows(connection, 'CHITIETDOANHTHUNGAY', ['MaBaoCaoDoanhThu','Ngay','SoLuongHoaDon','DoanhThu','TyLe'], reports.daily.map(r=>[
    r.reportId,r.day,r.count,r.revenue,r.rate
  ]));

  await insertRows(connection, 'THANHTOAN_ONLINE', ['MaThanhToan','MaHoaDon','SoTien','PhuongThuc','TrangThai','NgayThanhToan','MaThamChieu','GhiChu'], (state.payments||[]).map(p=>[
    p.id,p.invoiceId,toMoney(p.amount),p.method||'SANDBOX',p.status||'CHO_THANH_TOAN',dateTime(p.date),p.reference||null,'Mô phỏng nội bộ; không thu tiền thật'
  ]));
  await insertRows(connection, 'NHATKYKHO', ['MaNhatKy','Ngay','MaSach','SoLuongThayDoi','LoaiGiaoDich','MaThamChieu'], (state.inventoryMoves||[]).map((m,index)=>[
    `${m.ref||'NK'}_${index}`,dateOnly(m.date),m.bookId,toInteger(m.qty),m.type,m.ref||null
  ]));
  await insertRows(connection, 'NHATKYCONGNO', ['MaNhatKy','Ngay','MaKhachHang','SoTienThayDoi','LoaiGiaoDich','MaThamChieu'], (state.debtMoves||[]).map((m,index)=>[
    `${m.ref||'CN'}_${index}`,dateOnly(m.date),m.customerId,toMoney(m.amount),m.type,m.ref||null
  ]));
}

async function writeState(connection, rawState) {
  const stored = safeState(rawState);
  await connection.execute(
    `INSERT INTO BOOKNEST_STATE (Id, StateJson) VALUES (1, ?)
     ON DUPLICATE KEY UPDATE StateJson=VALUES(StateJson)`,
    [JSON.stringify(stored)]
  );
  await syncNormalizedTables(connection, stored);
  return stored;
}

app.get('/api/health', async (req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, service: 'BookNest API', database: 'connected' });
  } catch (error) { next(error); }
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: { id: req.user.MaNguoiDung, name: req.user.HoTen, username: req.user.TaiKhoan, role: req.user.VaiTro, customerId: req.user.MaKhachHang } });
});

app.post('/api/register', async (req, res, next) => {
  const name = String(req.body?.name || '').trim();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const phone = String(req.body?.phone || '').replace(/[\s()-]/g, '');
  const email = String(req.body?.email || '').trim().toLowerCase();
  const address = String(req.body?.address || '').trim();

  if (!name || !username || !password || !phone) {
    return sendError(res, 400, 'Vui lòng nhập họ tên, số điện thoại, tên đăng nhập và mật khẩu.');
  }
  if (name.length > 100) return sendError(res, 400, 'Họ tên không được vượt quá 100 ký tự.');
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    return sendError(res, 400, 'Tên đăng nhập cần từ 3–32 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.');
  }
  if (password.length < 6 || Buffer.byteLength(password, 'utf8') > 72) {
    return sendError(res, 400, 'Mật khẩu phải có ít nhất 6 ký tự và tối đa 72 byte.');
  }
  if (!/^\+?[0-9]{9,15}$/.test(phone)) return sendError(res, 400, 'Số điện thoại cần có từ 9 đến 15 chữ số.');
  if (email && (email.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return sendError(res, 400, 'Địa chỉ email không hợp lệ.');
  }
  if (address.length > 200) return sendError(res, 400, 'Địa chỉ không được vượt quá 200 ký tự.');

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [stateRows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    const [existingUser] = await connection.execute('SELECT MaNguoiDung FROM NGUOIDUNG WHERE TaiKhoan=? LIMIT 1 FOR UPDATE', [username]);
    if (existingUser.length) {
      await connection.rollback();
      return sendError(res, 409, 'Tên đăng nhập đã được sử dụng. Vui lòng chọn tên khác.');
    }
    const [existingPhone] = await connection.execute('SELECT MaKhachHang FROM KHACHHANG WHERE DienThoai=? LIMIT 1 FOR UPDATE', [phone]);
    if (existingPhone.length) {
      await connection.rollback();
      return sendError(res, 409, 'Số điện thoại đã được đăng ký. Vui lòng đăng nhập hoặc dùng số khác.');
    }

    const customerId = `KH${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const userId = `U${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const passwordHash = await bcrypt.hash(password, 10);
    await connection.execute(
      `INSERT INTO KHACHHANG (MaKhachHang, TenKhachHang, DienThoai, Email, DiaChi, TienNo, TongTienDaMua)
       VALUES (?, ?, ?, ?, ?, 0, 0)`,
      [customerId, name, phone, email || null, address || null]
    );
    // Vai tro khach tu dang ky luon la customer. Khong doc role tu request.
    await connection.execute(
      `INSERT INTO NGUOIDUNG (MaNguoiDung, HoTen, TaiKhoan, MatKhauHash, VaiTro, MaKhachHang, TrangThai)
       VALUES (?, ?, ?, ?, 'customer', ?, 1)`,
      [userId, name, username, passwordHash, customerId]
    );
    if (stateRows.length) {
      const state = await addMissingCustomers(connection, parseState(stateRows[0].StateJson));
      await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1', [JSON.stringify(safeState(state))]);
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await connection.execute('DELETE FROM PHIEN_DANGNHAP WHERE HetHan <= NOW()');
    await connection.execute(
      'INSERT INTO PHIEN_DANGNHAP (TokenHash, MaNguoiDung, HetHan) VALUES (?, ?, ?)',
      [tokenHash(token), userId, expiry]
    );
    await writeUserState(connection, userId, { notifications: [{ id: uid('NT'), recipientUserId:userId, text:`Chào mừng ${name} đến với BookNest. Bạn có thể tra cứu sách, thêm vào giỏ hàng và theo dõi đơn mua tại tài khoản này.`, date:new Date(Date.now()+7*60*60*1000).toISOString().slice(0,10), type:'success' }], cart:[] });
    await notifyRole(connection, 'manager', `Có khách hàng vừa đăng ký tài khoản BookNest: ${name} (${username}).`, 'info');
    await connection.commit();

    res.setHeader('Set-Cookie', sessionCookie(token));
    return res.status(201).json({
      user: { id: userId, name, username, role: 'customer', customerId },
      customer: { id: customerId, name, phone, email, address, debt: 0, totalSpent: 0, birthDate: '', membership: null }
    });
  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    if (error.code === 'ER_DUP_ENTRY') return sendError(res, 409, 'Tên đăng nhập hoặc số điện thoại đã được đăng ký.');
    return next(error);
  } finally {
    connection?.release();
  }
});

app.post('/api/login', async (req, res, next) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password) return sendError(res, 400, 'Vui lòng nhập tên đăng nhập và mật khẩu.');

    const [rows] = await pool.execute('SELECT * FROM NGUOIDUNG WHERE TaiKhoan=? LIMIT 1', [username]);
    const user = rows[0];
    if (!user) return sendError(res, 401, 'Tên đăng nhập hoặc mật khẩu không chính xác.');

    const protectedManager = user.VaiTro === 'manager' || String(user.TaiKhoan || '').toLowerCase() === 'manager';
    if (protectedManager && (user.VaiTro !== 'manager' || Number(user.TrangThai) !== 1)) {
      await pool.execute(
        "UPDATE NGUOIDUNG SET VaiTro='manager', TrangThai=1, SoLanDangNhapSai=0, BiKhoaTuDong=0 WHERE MaNguoiDung=?",
        [user.MaNguoiDung]
      );
      user.VaiTro = 'manager';
      user.TrangThai = 1;
    }

    if (!protectedManager && Number(user.TrangThai) !== 1) {
      return sendError(res, 423, 'Tài khoản đã bị khóa. Vui lòng liên hệ Quản lý để được mở khóa.');
    }

    const passwordMatches = await bcrypt.compare(password, user.MatKhauHash);
    if (!passwordMatches) {
      // Tài khoản Quản lý không bị tăng bộ đếm, không bị khóa bởi bất kỳ lần đăng nhập sai nào.
      if (!protectedManager) {
        const connection = await pool.getConnection();
        try {
          await connection.beginTransaction();
          const [lockedRows] = await connection.execute(
            'SELECT VaiTro, TaiKhoan, TrangThai, SoLanDangNhapSai FROM NGUOIDUNG WHERE MaNguoiDung=? FOR UPDATE',
            [user.MaNguoiDung]
          );
          const current = lockedRows[0];
          if (!current || Number(current.TrangThai) !== 1) {
            await connection.rollback();
            return sendError(res, 423, 'Tài khoản đã bị khóa. Vui lòng liên hệ Quản lý để được mở khóa.');
          }
          const isManager = current.VaiTro === 'manager' || String(current.TaiKhoan || '').toLowerCase() === 'manager';
          if (isManager) {
            await connection.execute(
              "UPDATE NGUOIDUNG SET VaiTro='manager', TrangThai=1, SoLanDangNhapSai=0, BiKhoaTuDong=0 WHERE MaNguoiDung=?",
              [user.MaNguoiDung]
            );
            await connection.commit();
            return sendError(res, 401, 'Tên đăng nhập hoặc mật khẩu không chính xác.');
          }
          const attempts = Math.min(20, Number(current.SoLanDangNhapSai || 0) + 1);
          const locked = attempts >= 20;
          await connection.execute(
            'UPDATE NGUOIDUNG SET SoLanDangNhapSai=?, BiKhoaTuDong=?, TrangThai=? WHERE MaNguoiDung=?',
            [attempts, locked ? 1 : 0, locked ? 0 : 1, user.MaNguoiDung]
          );
          await connection.commit();
          if (locked) {
            return sendError(res, 423, 'Tài khoản đã bị khóa sau 20 lần nhập sai mật khẩu. Vui lòng liên hệ Quản lý để được mở khóa.');
          }
          return sendError(res, 401, `Mật khẩu không chính xác. Bạn còn ${20 - attempts} lần nhập sai trước khi tài khoản bị khóa.`);
        } catch (error) {
          await connection.rollback().catch(() => {});
          throw error;
        } finally {
          connection.release();
        }
      }
      return sendError(res, 401, 'Tên đăng nhập hoặc mật khẩu không chính xác.');
    }

    if (protectedManager) {
      await pool.execute(
        "UPDATE NGUOIDUNG SET VaiTro='manager', TrangThai=1, SoLanDangNhapSai=0, BiKhoaTuDong=0 WHERE MaNguoiDung=?",
        [user.MaNguoiDung]
      );
    } else {
      // Mật khẩu đúng sẽ xóa số lần nhập sai trước đó.
      await pool.execute(
        'UPDATE NGUOIDUNG SET SoLanDangNhapSai=0, BiKhoaTuDong=0 WHERE MaNguoiDung=? AND TrangThai=1',
        [user.MaNguoiDung]
      );
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await pool.execute('DELETE FROM PHIEN_DANGNHAP WHERE HetHan <= NOW()');
    await pool.execute('INSERT INTO PHIEN_DANGNHAP (TokenHash, MaNguoiDung, HetHan) VALUES (?, ?, ?)', [tokenHash(token), user.MaNguoiDung, expiry]);
    res.setHeader('Set-Cookie', sessionCookie(token));
    res.json({ user: { id: user.MaNguoiDung, name: user.HoTen, username: user.TaiKhoan, role: protectedManager ? 'manager' : user.VaiTro, customerId: user.MaKhachHang } });
  } catch (error) { next(error); }
});
app.post('/api/logout', requireAuth, async (req, res, next) => {
  try {
    await pool.execute('DELETE FROM PHIEN_DANGNHAP WHERE TokenHash=?', [req.sessionTokenHash]);
    res.setHeader('Set-Cookie', clearSessionCookie());
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/state', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    const globalState = rows.length ? parseState(rows[0].StateJson) : null;
    const state = await buildClientState(pool, globalState, req.user);
    const personalState = await readUserState(pool, req.user.MaNguoiDung);
    res.json({ state, personalState });
  } catch (error) { next(error); }
});

app.put('/api/state', requireAuth, async (req, res, next) => {
  const incoming = req.body;
  if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.books) || !Array.isArray(incoming.customers)) {
    return sendError(res, 400, 'Dữ liệu gửi lên không đúng cấu trúc BookNest.');
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [previousRows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    const previous = previousRows.length ? parseState(previousRows[0].StateJson) : null;
    const role = req.user.VaiTro;
    if (previous) await addMissingCustomers(connection, previous);

    // Trình duyệt đang giữ bản cũ: trả bản mới nhất để giao diện gộp thay đổi rồi gửi lại.
    const incomingOwn = (incoming.customers || []).find(item => item.id === req.user.MaKhachHang);
    const previousOwn = (previous?.customers || []).find(item => item.id === req.user.MaKhachHang);
    const ownProfileChanged = role === 'customer' && Boolean(incomingOwn)
      && ['name','phone','email','address','birthDate'].some(key => Object.prototype.hasOwnProperty.call(incomingOwn, key) && String(incomingOwn[key] ?? '') !== String(previousOwn?.[key] ?? ''));
    const writesGlobal = role === 'customer' ? ownProfileChanged : role !== 'director';
    if (previous && writesGlobal && toInteger(incoming.revision) !== toInteger(previous.revision)) {
      const latest = await buildClientState(connection, previous, req.user);
      await connection.rollback();
      return res.status(409).json({ code:'STALE_STATE', message:'Dữ liệu vừa được người khác cập nhật.', state:latest });
    }

    // Máy chủ giữ danh sách thông báo; trình duyệt chỉ được bổ sung thông báo mới của chính mình.
    const personalStored = await readUserState(connection, req.user.MaNguoiDung);
    const knownNotifications = new Set((personalStored.notifications || []).map(item => String(item.id)));
    const addedNotifications = (Array.isArray(incoming.notifications) ? incoming.notifications : [])
      .filter(item => item?.local === true && !knownNotifications.has(String(item.id)) && (!item.recipientUserId || item.recipientUserId === req.user.MaNguoiDung))
      .slice(0, 20);
    const allowedBookIds = new Set((previous?.books || incoming.books || []).map(book => book.id));
    await writeUserState(connection, req.user.MaNguoiDung, {
      notifications: [...addedNotifications, ...(personalStored.notifications || [])],
      cart: role === 'customer' ? (Array.isArray(incoming.cart) ? incoming.cart : []).filter(item => allowedBookIds.has(item?.bookId)) : []
    });

    if (previous && !writesGlobal) {
      await connection.commit();
      return res.json({ ok:true, savedAt:new Date().toISOString(), personalStateSaved:true, state:await buildClientState(connection, previous, req.user) });
    }

    let nextGlobal;
    if (!previous) {
      // Chỉ Quản lý được khởi tạo snapshot hệ thống; tài khoản khác không được
      // tự gửi một bộ seed-state để trở thành dữ liệu chính thức đầu tiên.
      if (role !== 'manager') throw Object.assign(new Error('Quản lý cần đăng nhập và khởi tạo dữ liệu nhà sách trước khi các vai trò khác sử dụng hệ thống.'), {statusCode:409});
      validatePromotionRecords(incoming.promotions || []);
      nextGlobal = safeState(incoming);
    } else if (role === 'manager') {
      validatePromotionRecords(incoming.promotions || []);
      nextGlobal = safeState(incoming);
      nextGlobal.orders = structuredClone(previous.orders || []);
      nextGlobal.orderPayments = structuredClone(previous.orderPayments || []);
      nextGlobal.deletedDemoIds = structuredClone(previous.deletedDemoIds || []);
      const [accountRows] = await connection.execute('SELECT MaNguoiDung, VaiTro, TaiKhoan, MaKhachHang FROM NGUOIDUNG');
      const oldIds = new Set(accountRows.map(row => String(row.MaNguoiDung)));
      const newIds = new Set((incoming.users || []).map(user => String(user.id)));
      const remainingCustomers = new Set((incoming.customers || []).map(item => String(item.id)));
      const deletedUserIds = new Set(previous.deletedUserIds || []);
      if (Array.isArray(incoming.users)) for (const row of accountRows) {
        if (row.MaKhachHang && newIds.has(String(row.MaNguoiDung)) && !remainingCustomers.has(String(row.MaKhachHang))) validationError(`Không thể xóa khách hàng ${row.MaKhachHang} vì đang được tham chiếu bởi tài khoản đăng nhập ${row.TaiKhoan}. Hãy xóa tài khoản trước.`, 409);
        if (newIds.has(String(row.MaNguoiDung))) continue;
        if (row.VaiTro === 'manager' || String(row.TaiKhoan).toLowerCase() === 'manager' || row.MaNguoiDung === req.user.MaNguoiDung) continue;
        // Phiên đăng nhập và dữ liệu cá nhân được xóa theo nhờ ON DELETE CASCADE.
        await connection.execute('DELETE FROM NGUOIDUNG WHERE MaNguoiDung=?', [row.MaNguoiDung]);
        deletedUserIds.add(row.MaNguoiDung);
        incoming.users = incoming.users.filter(user => String(user.id) !== String(row.MaNguoiDung));
      }
      nextGlobal.deletedUserIds = [...deletedUserIds];
      nextGlobal.users = (nextGlobal.users || []).filter(user => !deletedUserIds.has(user.id));
      // Hồ sơ khách mới phải có trong KHACHHANG trước khi tài khoản tham chiếu tới (khóa ngoại).
      validateCustomerProfiles(previous.customers, nextGlobal.customers);
      const previousCustomerIds = new Set((previous.customers || []).map(item => String(item.id)));
      for (const customer of nextGlobal.customers || []) if (!previousCustomerIds.has(String(customer.id))) {
        await connection.execute('INSERT INTO KHACHHANG (MaKhachHang, TenKhachHang, DienThoai, TienNo, TongTienDaMua) VALUES (?, ?, ?, 0, 0)', [customer.id, customer.name, customer.phone]);
      }
      await upsertUsers(connection, incoming.users || []);
      for (const created of (incoming.users || []).filter(user => !oldIds.has(String(user.id)) && user.password)) {
        await notifyUser(connection, created.id, `Tài khoản BookNest của bạn (${created.username}) đã được tạo. Vai trò: ${created.role==='manager'?'Quản lý':created.role==='warehouse'?'Thủ kho':created.role==='cashier'?'Thu ngân':created.role==='director'?'Giám đốc':'Khách hàng'}.`, 'success');
      }
      const oldPromotionIds = new Set((previous.promotions || []).map(item => item.id));
      const newPromotions = (incoming.promotions || []).filter(item => !oldPromotionIds.has(item.id));
      if (newPromotions.length) {
        const [customerUsers] = await connection.execute("SELECT MaNguoiDung FROM NGUOIDUNG WHERE VaiTro='customer' AND TrangThai=1");
        for (const customerUser of customerUsers) {
          const customerPersonal = await readUserState(connection, customerUser.MaNguoiDung);
          for (const promotion of newPromotions) {
            addPersonalNotification(customerPersonal, customerUser.MaNguoiDung,
              `Nhà sách vừa có chương trình “${promotion.name}”, hiệu lực từ ${dateOnly(promotion.start)} đến ${dateOnly(promotion.end)}. Điều kiện áp dụng theo tổng giá trị hóa đơn.`, 'info');
          }
          await writeUserState(connection, customerUser.MaNguoiDung, customerPersonal);
        }
      }
    } else if (role !== 'customer' && role !== 'director') {
      // Thủ kho, Thu ngân và bộ phận tự tạo: nhận dữ liệu nghiệp vụ, sau đó
      // validateStateTransition đối chiếu từng thay đổi với quyền của vai trò.
      const can = roleCapabilities(previous, role);
      const allowedProfileFields = ['name','phone','email','address','birthDate'];
      const previousCustomers = new Map((previous.customers || []).map(item => [String(item.id), item]));
      const incomingCustomers = new Map((incoming.customers || []).map(item => [String(item.id), item]));
      const nextCustomers = [...incomingCustomers.values()].map(submitted => {
        const oldCustomer = previousCustomers.get(String(submitted.id));
        if (!oldCustomer) return submitted;
        // Công nợ, tổng mua và thẻ chỉ được nhận vì validateStateTransition chứng minh lại bằng giao dịch thật.
        const updated = structuredClone(oldCustomer);
        for (const key of [...allowedProfileFields, 'debt', 'totalSpent', 'membership']) {
          if (Object.prototype.hasOwnProperty.call(submitted, key)) updated[key] = structuredClone(submitted[key]);
        }
        return updated;
      });
      nextGlobal = safeState(mergeAllowedState(previous, incoming, ['books','bookReferences','inventoryMoves','importReceipts','markdowns','invoices','receipts','returns','memberships','debtMoves','payments','settings']));
      nextGlobal.customers = nextCustomers;
      nextGlobal.orders = structuredClone(previous.orders || []); nextGlobal.orderPayments = structuredClone(previous.orderPayments || []);
    } else if (role === 'customer') {
      nextGlobal = structuredClone(previous);
      nextGlobal.customers = nextGlobal.customers || [];
      const incomingCustomer = (incoming.customers || []).find(customer => customer.id === req.user.MaKhachHang);
      if (incomingCustomer) {
        let own = nextGlobal.customers.find(customer => customer.id === req.user.MaKhachHang);
        if (!own) {
          const [rows] = await connection.execute('SELECT * FROM KHACHHANG WHERE MaKhachHang=? LIMIT 1', [req.user.MaKhachHang]);
          if (rows.length) { own = mapCustomerRow(rows[0]); nextGlobal.customers.push(own); }
        }
        if (own) for (const key of ['name','phone','email','address','birthDate']) {
          if (Object.prototype.hasOwnProperty.call(incomingCustomer, key)) own[key] = incomingCustomer[key];
        }
      }
      validateCustomerProfiles(previous.customers, nextGlobal.customers);
      nextGlobal = safeState(nextGlobal);
      const own = (nextGlobal.customers || []).find(customer => customer.id === req.user.MaKhachHang);
      if (own) {
        await connection.execute(
          'UPDATE KHACHHANG SET TenKhachHang=?, DienThoai=?, Email=?, DiaChi=?, NgaySinh=? WHERE MaKhachHang=?',
          [own.name, own.phone || '', own.email || null, own.address || null, own.birthDate || null, req.user.MaKhachHang]
        );
        await connection.execute('UPDATE NGUOIDUNG SET HoTen=? WHERE MaNguoiDung=?', [own.name, req.user.MaNguoiDung]);
        req.user.HoTen = own.name;
      }
    } else {
      // Giám đốc chỉ xem báo cáo; không được ghi thay đổi dữ liệu nghiệp vụ.
      nextGlobal = structuredClone(previous);
    }

    if (previous && role !== 'customer' && role !== 'director') {
      validateStateTransition(previous, nextGlobal, role);
      const oldInvoices = new Set((previous.invoices || []).map(item => item.id));
      for (const invoice of nextGlobal.invoices || []) if (!oldInvoices.has(invoice.id) && invoice.orderType !== 'online') {
        await notifyCustomer(connection, invoice.customerId,
          `Nhà sách đã lập hóa đơn ${invoice.id}. Tổng thanh toán: ${toMoney(invoice.total).toLocaleString('vi-VN')} đồng.`, 'success');
        await notifyRole(connection,'manager',`Thu ngân đã lập hóa đơn ${invoice.id}; tổng thanh toán ${toMoney(invoice.total).toLocaleString('vi-VN')} đồng.`,'info');
        await notifyRole(connection,'director',`Có hóa đơn ${invoice.id} mới được ghi nhận. Báo cáo doanh thu kỳ ${String(invoice.date).slice(0,7)} đã được cập nhật.`,'info');
        await notifyRole(connection,'warehouse',`Hóa đơn ${invoice.id} đã xuất sách; số liệu tồn kho đã được cập nhật.`,'info');
      }
      const oldReceipts = new Set((previous.receipts || []).map(item => item.id));
      for (const receipt of nextGlobal.receipts || []) if (!oldReceipts.has(receipt.id)) {
        await notifyCustomer(connection, receipt.customerId,
          `Nhà sách đã ghi nhận phiếu thu ${receipt.id}: ${toMoney(receipt.amount).toLocaleString('vi-VN')} đồng. Số nợ còn lại: ${toMoney(receipt.debtAfter).toLocaleString('vi-VN')} đồng.`, 'success');
        await notifyRole(connection,'manager',`Đã ghi nhận phiếu thu nợ ${receipt.id}; số nợ còn lại ${toMoney(receipt.debtAfter).toLocaleString('vi-VN')} đồng.`,'info');
      }
      const oldReturns = new Set((previous.returns || []).map(item => item.id));
      for (const item of nextGlobal.returns || []) if (!oldReturns.has(item.id)) {
        await notifyCustomerAccount(connection, item.customerId,
          `Nhà sách đã ghi nhận phiếu trả sách ${item.id}.`, 'info');
        await notifyRole(connection,'manager',`Đã ghi nhận phiếu trả sách ${item.id}.`,'info');
        await notifyRole(connection,'warehouse',`Phiếu ${item.id} đã cập nhật tồn kho do khách trả sách.`,'info');
      }
      const oldMemberships = new Set((previous.memberships || []).map(item => item.id));
      for (const membership of nextGlobal.memberships || []) if (!oldMemberships.has(membership.id)) {
        await notifyCustomerAccount(connection, membership.customerId,
          `Thẻ thành viên ${membership.id} của bạn đã được lập. Hiệu lực đến ${dateOnly(membership.expires)}.`, 'success');
        await notifyRole(connection,'manager',`Đã lập thẻ thành viên ${membership.id} cho khách hàng ${membership.customerId}.`,'info');
      }
      const oldImports = new Set((previous.importReceipts || []).map(item => item.id));
      for (const receipt of nextGlobal.importReceipts || []) if (!oldImports.has(receipt.id)) {
        await notifyRole(connection,'manager',`Đã lập phiếu nhập sách ${receipt.id}; tồn kho đã được cộng.`,'info');
      }
      const oldMarkdowns = new Set((previous.markdowns || []).map(item => item.id));
      for (const markdown of nextGlobal.markdowns || []) if (!oldMarkdowns.has(markdown.id)) {
        await notifyRole(connection,'manager',`Đã lập danh sách sách giảm giá ${markdown.id}; tồn kho đã được cập nhật.`,'info');
        await notifyRole(connection,'warehouse',`Danh sách sách giảm giá ${markdown.id} đã làm thay đổi số lượng tồn kho.`,'info');
      }
      for (const invoice of nextGlobal.invoices || []) {
        const oldInvoice = (previous.invoices || []).find(item => item.id === invoice.id);
        if (oldInvoice && JSON.stringify(oldInvoice) !== JSON.stringify(invoice)) {
          await notifyCustomerAccount(connection, invoice.customerId,
            `Hóa đơn ${invoice.id} đã được điều chỉnh. Báo cáo doanh thu của tháng ${String(invoice.date).slice(0,7)} sẽ được cập nhật theo dữ liệu mới.`, 'info');
        }
      }
    }

    const demoSeed=await applyDemoCustomerPrograms(connection,nextGlobal);
    nextGlobal=demoSeed.state;
    await connection.execute(
      `INSERT INTO BOOKNEST_STATE (Id, StateJson) VALUES (1, ?)
       ON DUPLICATE KEY UPDATE StateJson=VALUES(StateJson)`, [JSON.stringify(nextGlobal)]
    );
    if (role !== 'customer' && role !== 'director') {
      await syncNormalizedTables(connection, nextGlobal);
      await ensureDemoReturnRequestRows(connection,nextGlobal,demoSeed.customerUserId);
    }
    await connection.commit();
    res.json({ ok: true, savedAt: new Date().toISOString(), personalStateSaved: true, state: await buildClientState(connection, nextGlobal, req.user) });
  } catch (error) {
    await connection.rollback().catch(()=>{});
    next(error);
  } finally { connection.release(); }
});

// Khôi phục dữ liệu mẫu hoặc phục hồi từ tệp sao lưu. Tách khỏi PUT /api/state vì PUT
// cố ý chặn việc xóa giao dịch cũ. Tài khoản đăng nhập không bị thay đổi.
app.post('/api/admin/replace-state', requireAuth, async (req, res, next) => {
  if (req.user.VaiTro !== 'manager') return sendError(res, 403, 'Chỉ Quản lý được khôi phục hoặc phục hồi dữ liệu hệ thống.');
  const incoming = req.body?.state;
  const requiredLists = ['books','customers','suppliers','inventoryMoves','invoices','importReceipts','debtMoves'];
  if (req.body?.confirm !== true || !incoming || typeof incoming !== 'object' || !incoming.settings || requiredLists.some(key => !Array.isArray(incoming[key]))) {
    return sendError(res, 400, 'Dữ liệu phục hồi không đúng cấu trúc BookNest.');
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    const previous = rows.length ? parseState(rows[0].StateJson) : {};
    validatePromotionRecords(incoming.promotions || []);
    validateCustomerProfiles([], incoming.customers);
    const negativeBook = incoming.books.find(item => toInteger(item.stock) < 0), negativeCustomer = incoming.customers.find(item => toMoney(item.debt) < 0);
    if (negativeBook) validationError(`Tệp phục hồi không hợp lệ: sách ${negativeBook.id} có tồn kho âm.`);
    if (negativeCustomer) validationError(`Tệp phục hồi không hợp lệ: khách hàng ${negativeCustomer.id} có công nợ âm.`);
    const returnRequests = Array.isArray(incoming.returnRequests) ? incoming.returnRequests : [];
    let replacement = structuredClone(incoming);
    replacement.revision = toInteger(previous.revision);
    replacement.deletedUserIds = previous.deletedUserIds || [];
    replacement.settings.returnDays = replacement.settings.returnDays ?? 7;
    Object.assign(replacement.settings, structuredClone(FIXED_SETTINGS));
    validateSettings(replacement.settings);

    // Khách có tài khoản đăng nhập nhưng không có trong tệp: giữ hồ sơ, giao dịch cũ đã bị thay thế nên số dư về 0.
    const known = new Set(replacement.customers.map(item => String(item.id)));
    const phones = new Set(replacement.customers.map(item => String(item.phone || '')));
    const [linkedRows] = await connection.execute('SELECT k.* FROM KHACHHANG k JOIN NGUOIDUNG u ON u.MaKhachHang=k.MaKhachHang');
    for (const row of linkedRows) if (!known.has(row.MaKhachHang)) {
      if (phones.has(String(row.DienThoai || ''))) validationError(`Số điện thoại ${row.DienThoai} trong tệp trùng với khách hàng ${row.MaKhachHang} đang có tài khoản.`, 409);
      replacement.customers.push({ ...mapCustomerRow(row), debt:0, totalSpent:0, membership:null });
    }

    replacement = safeState(replacement);
    const seeded = await applyDemoCustomerPrograms(connection, replacement);
    replacement = seeded.state;
    await connection.query('DELETE FROM YEUCAUTRASACH');
    await connection.execute(
      'INSERT INTO BOOKNEST_STATE (Id, StateJson) VALUES (1, ?) ON DUPLICATE KEY UPDATE StateJson=VALUES(StateJson)', [JSON.stringify(replacement)]
    );
    // Gỡ khóa duy nhất cũ trước khi ghi lại để số điện thoại/mã thẻ hoán đổi giữa hai hồ sơ không bị báo trùng.
    await connection.query("UPDATE KHACHHANG SET DienThoai=CONCAT('~',LEFT(MD5(MaKhachHang),14)), MaTheTV=NULL");
    await syncNormalizedTables(connection, replacement);
    const orderIds = new Set((replacement.orders || []).map(item => item.id));
    for (const item of returnRequests) if (orderIds.has(item.orderId) && item.customerUserId) {
      await connection.execute(
        `INSERT INTO YEUCAUTRASACH (MaYeuCau,MaDonHang,MaNguoiDungKhach,MaKhachHang,LyDo,LyDoTuChoi,TrangThai,NgayGui,NgayCapNhat) VALUES (?,?,?,?,?,?,?,?,?)`,
        [item.id, item.orderId, item.customerUserId, item.customerId, String(item.reason || '').slice(0,500), item.rejectionReason || null, item.status, new Date(item.createdAt), new Date(item.updatedAt || item.createdAt)]
      );
    }
    await ensureDemoReturnRequestRows(connection, replacement, seeded.customerUserId);
    await connection.commit();
    res.json({ ok:true, state:await buildClientState(connection, replacement, req.user) });
  } catch (error) {
    await connection.rollback().catch(()=>{});
    next(error);
  } finally { connection.release(); }
});

// ===== Sửa và xóa bản ghi =====
const records = createRecords({ validationError, toMoney, toInteger, dateOnly, activeCustomerCampaign, calculateInvoiceBenefitServer, validatePromotionRecords });

// Ai lập phiếu nào thì được sửa, xóa phiếu đó; Quản lý có toàn quyền và có thể bỏ quyền này ở màn hình Phân quyền.
function mayChangeRecord(state, role, type, operation) {
  if (role === 'manager') return true;
  const can = roleCapabilities(state, role), remove = operation === 'delete';
  const pages = { imports:can.import, suppliers:can.import, invoices:can.sales, receipts:can.receipt, returns:can.returns, memberships:can.members, markdowns:can.markdown };
  if (type === 'invoices' && operation === 'edit') return can.editInvoice;
  if (type in pages) return pages[type] && (operation === 'create' || (remove ? can.deleteRecord : can.editRecord));
  if (['orders','returnRequests'].includes(type)) return role === 'cashier' || role === 'customer';
  if (!remove) return false;
  if (type === 'customers') return can.deleteCustomer;
  if (type === 'books') return can.deleteBook;
  return ['authors','categories','publishers'].includes(type) && can.deleteReference;
}

async function changeRecord(req, res, next, operation) {
  const { type, id } = req.params, role = req.user.VaiTro;
  if (!Object.hasOwn(records.TYPES, type) || (operation === 'edit' && !records.canEdit(type)) || (operation === 'create' && type !== 'suppliers')) return sendError(res, 404, 'Loại dữ liệu này không hỗ trợ thao tác vừa chọn.');
  const label = records.TYPES[type].label;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if (!rows.length) validationError('Dữ liệu nhà sách chưa được khởi tạo.', 404);
    const state = parseState(rows[0].StateJson);
    await addMissingCustomers(connection, state);
    if (!mayChangeRecord(state, role, type, operation)) validationError(`Tài khoản hiện tại không có quyền ${operation === 'delete' ? 'xóa' : operation === 'edit' ? 'sửa' : 'thêm'} ${label}.`, 403);
    const [returnRequests] = await connection.execute('SELECT MaYeuCau, MaDonHang, MaNguoiDungKhach, TrangThai FROM YEUCAUTRASACH FOR UPDATE');
    const context = { role, returnRequests };
    if (role === 'customer') {
      const owned = type === 'orders' ? (state.orders || []).some(item => item.id === id && item.customerId === req.user.MaKhachHang) : returnRequests.some(item => item.MaYeuCau === id && item.MaNguoiDungKhach === req.user.MaNguoiDung);
      if (!owned) validationError(`Không tìm thấy ${label} ${id} của tài khoản này.`, 404);
    }

    let recordId = id;
    if (operation === 'create') {
      const before = structuredClone(state);
      recordId = records.createSupplier(state, req.body || {}).id;
      validateUniqueRecords(before, state);
    }
    else if (type === 'returnRequests') {
      const request = returnRequests.find(item => item.MaYeuCau === id);
      if (!request) validationError(`Không tìm thấy ${label} ${id}.`, 404);
      if (role === 'customer' && request.TrangThai !== 'CHO_TIEP_NHAN') validationError('Chỉ sửa hoặc xóa được yêu cầu khi nhà sách chưa tiếp nhận.', 409);
      if (operation === 'edit') {
        if (request.TrangThai !== 'CHO_TIEP_NHAN') validationError('Chỉ sửa được lý do khi yêu cầu đang chờ xem xét.', 409);
        const reason = String(req.body?.reason || '').trim();
        if (reason.length < 5 || reason.length > 500) validationError('Lý do trả đơn phải từ 5 đến 500 ký tự.');
        await connection.execute('UPDATE YEUCAUTRASACH SET LyDo=?, NgayCapNhat=NOW() WHERE MaYeuCau=?', [reason, id]);
      }
    } else if (operation === 'edit') {
      const before = structuredClone(state);
      records.editRecord(state, type, id, req.body, context);
      validateUniqueRecords(before, state);
      validateHistory(before, state);
    }

    if (operation === 'delete') {
      if (type === 'users') {
        const [[account]] = await connection.execute('SELECT MaNguoiDung, TaiKhoan, VaiTro FROM NGUOIDUNG WHERE MaNguoiDung=?', [id]);
        if (!account) validationError('Không tìm thấy tài khoản cần xóa.', 404);
        if (account.VaiTro === 'manager' || String(account.TaiKhoan).toLowerCase() === 'manager') validationError('Không thể xóa tài khoản Quản lý hệ thống.', 409);
        if (id === req.user.MaNguoiDung) validationError('Không thể tự xóa tài khoản đang đăng nhập.', 409);
      }
      const references = await records.findReferences(connection, type, id);
      if (references.length) validationError(records.referenceMessage(type, id, references), 409);
      if (type === 'users') {
        state.deletedUserIds = [...new Set([...(state.deletedUserIds || []), id])];
        state.users = (state.users || []).filter(user => user.id !== id);
      } else if (type !== 'returnRequests') {
        const before = structuredClone(state);
        records.removeRecord(state, type, id, context);
        validateHistory(before, state);
      }
      if (/^(DHDEMO|HDDEMO|YCDEMO)/.test(id)) state.deletedDemoIds = [...new Set([...(state.deletedDemoIds || []), id])];
      await records.deleteRows(connection, type, id);
    }

    const stored = await writeState(connection, state);
    if (role !== 'manager' && operation !== 'create') await notifyRole(connection, 'manager', `${req.user.HoTen} đã ${operation === 'delete' ? 'xóa' : 'sửa'} ${label} ${id}.`, 'warning');
    await connection.commit();
    res.json({ ok:true, id:recordId, state:await buildClientState(connection, stored, req.user) });
  } catch (error) {
    await connection.rollback().catch(()=>{});
    next(error);
  } finally { connection.release(); }
}
app.post('/api/records/:type', requireAuth, (req, res, next) => changeRecord(req, res, next, 'create'));
app.put('/api/records/:type/:id', requireAuth, (req, res, next) => changeRecord(req, res, next, 'edit'));
app.delete('/api/records/:type/:id', requireAuth, (req, res, next) => changeRecord(req, res, next, 'delete'));

async function settleZaloPayResult(appTransId, amount, zpTransId, actor='ZaloPay callback') {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if (!rows.length) throw Object.assign(new Error('Không tìm thấy dữ liệu hệ thống.'), {statusCode:404});
    const state = parseState(rows[0].StateJson);
    const payment = (state.orderPayments || []).find(item => item.id === appTransId || item.reference === appTransId);
    if (!payment) throw Object.assign(new Error('Không tìm thấy giao dịch thanh toán.'), {statusCode:404});
    const order = (state.orders || []).find(item => item.id === payment.orderId);
    if (!order) throw Object.assign(new Error('Không tìm thấy đơn hàng của giao dịch.'), {statusCode:404});
    if (payment.status === 'THANH_CONG') {
      await connection.commit();
      return {duplicate:true, order};
    }
    if (toMoney(amount) !== toMoney(payment.amount)) {
      payment.status = 'CAN_DOI_SOAT';
      payment.gatewayTransactionId = String(zpTransId || '');
      order.paymentStatus = 'CAN_DOI_SOAT';
      await notifyCustomer(connection, order.customerId, `Thanh toán đơn ${order.id} có số tiền không khớp. Nhà sách đang đối soát; vui lòng không thanh toán lại.`, 'warning');
      await notifyRole(connection,'manager',`Giao dịch ${appTransId} của đơn ${order.id} sai lệch số tiền; cần đối soát.`, 'warning');
    } else {
      payment.gatewayTransactionId = String(zpTransId || '');
      payment.paidAt = new Date(Date.now()+7*3600*1000).toISOString().slice(0,19);
      const isPending = order.status === 'CHO_THANH_TOAN';
      const expired = order.paymentDeadline && new Date(`${String(order.paymentDeadline).replace(' ','T')}+07:00`).getTime() < Date.now();
      if (isPending && !expired) {
        payment.status = 'THANH_CONG';
        order.paymentStatus = 'THANH_CONG';
        order.status = 'DA_XAC_NHAN';
        addOrderEvent(order,'DA_XAC_NHAN','Cổng ZaloPay đã xác nhận thanh toán hợp lệ.','ZaloPay');
        await notifyCustomer(connection,order.customerId,`Thanh toán đơn ${order.id} thành công. Nhà sách đã xác nhận đơn và sẽ chuẩn bị hàng.`, 'success');
        await notifyRole(connection,'manager',`Đơn ${order.id} đã thanh toán trực tuyến thành công; đã chuyển sang bước xác nhận.`, 'success');
        await notifyRole(connection,'warehouse',`Đơn ${order.id} đã thanh toán và xác nhận; vui lòng chuẩn bị hàng.`, 'info');
        await notifyRole(connection,'cashier',`Đơn ${order.id} đã thanh toán trực tuyến thành công.`, 'success');
      } else {
        payment.status = 'CAN_HOAN';
        order.paymentStatus = 'CAN_HOAN';
        if (isPending) {
          releaseOrderHold(state,order);
          order.status = 'DA_HUY';
          order.cancelReason = 'Đơn hết hạn thanh toán trước khi cổng gửi xác nhận thành công.';
          addOrderEvent(order,'DA_HUY',order.cancelReason,'Hệ thống');
        }
        await notifyCustomer(connection,order.customerId,`Đơn ${order.id} đã hủy hoặc không còn hiệu lực nhưng cổng đã báo tiền về. Nhà sách cần đối soát và hoàn tiền.`, 'warning');
        await notifyRole(connection,'manager',`Đơn ${order.id} nhận thanh toán muộn/không còn hiệu lực; cần đối soát và hoàn tiền.`, 'warning');
      }
    }
    const stored = safeState(state);
    await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
    await syncNormalizedTables(connection,stored);
    await connection.commit();
    return {duplicate:false, order};
  } catch (error) {
    await connection.rollback().catch(()=>{});
    throw error;
  } finally { connection.release(); }
}

async function findCustomerUserId(connection, customerId) {
  const [rows] = await connection.execute("SELECT MaNguoiDung FROM NGUOIDUNG WHERE MaKhachHang=? AND VaiTro='customer' ORDER BY (TrangThai=1) DESC, MaNguoiDung LIMIT 1",[customerId]);
  return rows[0]?.MaNguoiDung || null;
}

async function queryZaloPayTransaction(appTransId) {
  const appId = String(process.env.ZLP_APP_ID);
  const payload = { app_id:appId, app_trans_id:appTransId, mac:hmacSha256Hex(process.env.ZLP_KEY1, `${appId}|${appTransId}|${process.env.ZLP_KEY1}`) };
  const response = await fetch('https://sb-openapi.zalopay.vn/v2/query', { method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams(payload) });
  if (!response.ok) throw new Error('Không truy vấn được trạng thái ZaloPay.');
  return response.json();
}

// Tự hủy đơn quá hạn thanh toán để trả lại số lượng giữ chỗ, kể cả khi khách không mở lại trang.
let expirySweepRunning = false;
async function sweepExpiredOnlineOrders() {
  if (expirySweepRunning) return;
  expirySweepRunning = true;
  try {
    const [rows] = await pool.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    const state = rows.length ? parseState(rows[0].StateJson) : null;
    const overdue = (state?.orders || []).filter(order => order.status === 'CHO_THANH_TOAN' && order.paymentDeadline
      && new Date(`${String(order.paymentDeadline).replace(' ','T')}+07:00`).getTime() < Date.now());
    for (const order of overdue) {
      try {
        const payment = (state.orderPayments || []).find(item => item.orderId === order.id && item.provider === 'ZALOPAY');
        let paymentMayArrive = false;
        if (payment && zaloPayConfigured()) {
          const result = await queryZaloPayTransaction(String(payment.reference || payment.id));
          if (Number(result.return_code) === 1) {
            await settleZaloPayResult(String(payment.reference || payment.id), result.amount ?? payment.amount, result.zp_trans_id, 'ZaloPay query');
            continue;
          }
          paymentMayArrive = Number(result.return_code) === 3;
        }
        await expirePendingOnlineOrder(order.customerId, order.id, paymentMayArrive, await findCustomerUserId(pool, order.customerId));
      } catch (error) { console.error(`Chưa hủy được đơn quá hạn ${order.id}:`, error.message); }
    }
  } catch (error) { console.error('Lỗi khi quét đơn quá hạn thanh toán:', error.message); }
  finally { expirySweepRunning = false; }
}

async function expirePendingOnlineOrder(customerId, orderId, paymentMayArrive=false, userId=null) {
  const connection=await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if(!rows.length) throw Object.assign(new Error('Không tìm thấy dữ liệu hệ thống.'),{statusCode:404});
    const state=parseState(rows[0].StateJson);
    const order=(state.orders||[]).find(item=>item.id===orderId && item.customerId===customerId);
    if(!order) throw Object.assign(new Error('Không tìm thấy đơn hàng của tài khoản này.'),{statusCode:404});
    if(order.status!=='CHO_THANH_TOAN') {
      const response={order,state:await buildClientState(connection,state,{MaNguoiDung:userId,VaiTro:'customer',MaKhachHang:customerId})};
      await connection.commit();
      return response;
    }
    if(!order.paymentDeadline || new Date(`${String(order.paymentDeadline).replace(' ','T')}+07:00`).getTime()>=Date.now()) {
      throw Object.assign(new Error('Đơn chưa quá hạn thanh toán.'),{statusCode:409});
    }
    releaseOrderHold(state,order);
    order.status='DA_HUY';
    order.cancelReason='Đơn đã hết thời hạn thanh toán trực tuyến.';
    order.paymentStatus=paymentMayArrive?'CAN_HOAN':'DA_HUY';
    const payment=(state.orderPayments||[]).filter(item=>item.orderId===order.id).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')))[0];
    if(payment && ['CHO','THAT_BAI'].includes(payment.status)) payment.status=paymentMayArrive?'CAN_HOAN':'DA_HUY';
    addOrderEvent(order,'DA_HUY',order.cancelReason,'Hệ thống');
    await notifyCustomer(connection,customerId,`Đơn ${order.id} đã hết hạn thanh toán và được hủy; số lượng giữ chỗ đã được hoàn lại kho.${paymentMayArrive?' Giao dịch có thể về muộn nên nhà sách sẽ đối soát/hoàn tiền nếu cần.':''}`,'warning');
    await notifyRole(connection,'manager',`Đơn ${order.id} hết hạn thanh toán và đã hủy.${paymentMayArrive?' Cần theo dõi giao dịch có thể về muộn.':''}`,'warning');
    await notifyRole(connection,'cashier',`Đơn ${order.id} hết hạn thanh toán và đã hủy.`,'warning');
    const stored=safeState(state);
    await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
    await syncNormalizedTables(connection,stored);
    const clientState=await buildClientState(connection,stored,{MaNguoiDung:userId,VaiTro:'customer',MaKhachHang:customerId});
    await connection.commit();
    return {order,state:clientState};
  } catch(error){await connection.rollback().catch(()=>{});throw error;}
  finally{connection.release();}
}

app.post('/api/customer/checkout', requireAuth, async (req, res, next) => {
  if (req.user.VaiTro !== 'customer' || !req.user.MaKhachHang) return sendError(res, 403, 'Chỉ tài khoản khách hàng được đặt hàng trực tuyến.');
  const requested = Array.isArray(req.body?.items) ? req.body.items : [];
  const address = String(req.body?.address || '').trim();
  const paymentMethod = String(req.body?.paymentMethod || '');
  const paymentProvider = String(req.body?.paymentProvider || '');
  if (!requested.length) return sendError(res, 400, 'Giỏ hàng đang trống.');
  if (!address || address.length > 200) return sendError(res, 400, 'Vui lòng nhập địa chỉ giao hàng hợp lệ.');
  if (!['cash','online'].includes(paymentMethod)) return sendError(res, 400, 'Phương thức thanh toán không hợp lệ.');
  if (paymentMethod === 'online' && !['bank_transfer','ewallet'].includes(paymentProvider)) return sendError(res, 400, 'Vui lòng chọn chuyển khoản ngân hàng hoặc ví điện tử.');

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if (!rows.length) throw Object.assign(new Error('Dữ liệu nhà sách chưa được khởi tạo.'), {statusCode:404});
    const state = parseState(rows[0].StateJson);
    const customer = (state.customers || []).find(item => item.id === req.user.MaKhachHang);
    if (!customer) throw Object.assign(new Error('Không tìm thấy hồ sơ khách hàng.'), {statusCode:404});
    if (toMoney(customer.debt) > toMoney(state.settings?.maxDebt ?? 1000000)) throw Object.assign(new Error('Không thể đặt hàng vì công nợ hiện tại vượt mức cho phép.'), {statusCode:409});

    const grouped = new Map();
    for (const line of requested) {
      const bookId = String(line?.bookId || '');
      const qty = Number(line?.qty);
      if (!bookId || !Number.isInteger(qty) || qty < 1 || qty > 99) throw Object.assign(new Error('Số lượng sách phải là số nguyên từ 1 đến 99.'), {statusCode:400});
      grouped.set(bookId, (grouped.get(bookId) || 0) + qty);
    }
    const now = new Date(Date.now()+7*60*60*1000);
    const date = now.toISOString().slice(0,19);
    const dateKey = date.slice(0,10);
    const factor = Number(state.settings?.salePriceFactor || 1.05);
    const minStock = toInteger(state.settings?.minStockAfterSale ?? 20);
    const items = [];
    let subtotal = 0;
    for (const [bookId, qty] of grouped) {
      const [[dbBook]] = await connection.execute('SELECT SoLuongTon, SoLuongGiuCho FROM SACH WHERE MaSach=? FOR UPDATE', [bookId]);
      const book = (state.books || []).find(item => item.id === bookId);
      if (!dbBook || !book) throw Object.assign(new Error(`Không tìm thấy sách ${bookId}.`), {statusCode:404});
      const held = toInteger(dbBook.SoLuongGiuCho);
      const physical = toInteger(dbBook.SoLuongTon);
      if (physical - held - qty < minStock) throw Object.assign(new Error(`Sách “${book.name}” hiện không đủ số lượng khả dụng; sau khi giữ chỗ phải còn ít nhất ${minStock} quyển.`), {statusCode:409});
      book.reserved = held;
      const baseUnitPrice = Math.round(toMoney(book.costPrice) * factor);
      const campaign = activeCustomerCampaign(book,dateKey);
      const campaignRate = campaign ? Number(campaign.discountPercent) : 0;
      const unitPrice = Math.max(0,Math.round(baseUnitPrice*(1-campaignRate/100)));
      subtotal += unitPrice * qty;
      items.push({bookId,qty,giftQty:0,unitPrice,baseUnitPrice,campaignType:campaign?.type||'regular',campaignDiscountRate:campaignRate,returnable:campaign?.type!=='promotion'});
    }

    let bestPromotion = null;
    let bestDiscount = 0;
    for (const promotion of (state.promotions || [])) {
      const startDate = dateOnly(promotion.start), endDate = dateOnly(promotion.end);
      const minimum = toMoney(promotion.minInvoice || 0);
      const maximum = promotion.maxInvoice === null || promotion.maxInvoice === undefined || promotion.maxInvoice === '' ? null : toMoney(promotion.maxInvoice);
      if (!startDate || !endDate || startDate > dateKey || endDate < dateKey || subtotal < minimum || (maximum !== null && subtotal > maximum)) continue;
      const value = promotion.discountType === 'fixed'
        ? toMoney(promotion.fixedDiscount)
        : Math.min(subtotal, Math.round(subtotal * Number(promotion.discountRate ?? promotion.discount ?? 0) / 100), toMoney(promotion.discountCap) || subtotal);
      const bounded = Math.max(0, Math.min(subtotal, value));
      if (bounded > bestDiscount || (bounded === bestDiscount && bounded === 0 && promotion.giftBook && !bestPromotion?.giftBook)) {
        bestPromotion = promotion; bestDiscount = bounded;
      }
    }
    const membership = customer.membership && dateOnly(customer.membership.expires) >= dateKey ? customer.membership : null;
    if (membership && subtotal >= toMoney(state.settings?.memberMinInvoice ?? 200000)) {
      const caps = state.settings?.memberCaps ?? [30000,80000,150000];
      const cap = toMoney(membership.cap || caps[toInteger(membership.tier)] || 0);
      const memberDiscount = Math.min(subtotal, Math.round(subtotal * Number(membership.discount || 0) / 100), cap || subtotal);
      // Chinh sach chua chot M9: khong cong don uu dai; chon uu dai co loi hon cho khach.
      if (memberDiscount > bestDiscount) { bestDiscount = memberDiscount; bestPromotion = null; }
    }

    const giftMap = new Map();
    if (bestPromotion?.giftBook) {
      for (const gift of bestPromotion.giftBookItems || []) {
        const qty = toInteger(gift.qty);
        if (qty > 0) giftMap.set(gift.bookId, (giftMap.get(gift.bookId) || 0) + qty);
      }
      if (!giftMap.size) throw Object.assign(new Error('Chương trình có bật tặng sách nhưng chưa cấu hình sách tặng. Liên hệ Quản lý.'), {statusCode:409});
    }
    for (const [bookId, qty] of giftMap) {
      const [[dbBook]] = await connection.execute('SELECT SoLuongTon, SoLuongGiuCho FROM SACH WHERE MaSach=? FOR UPDATE', [bookId]);
      const book = (state.books || []).find(item => item.id === bookId);
      if (!dbBook || !book) throw Object.assign(new Error(`Không tìm thấy đầu sách tặng ${bookId}.`), {statusCode:404});
      book.reserved = toInteger(dbBook.SoLuongGiuCho);
      const line = items.find(item => item.bookId === bookId);
      if (line) line.giftQty += qty;
      else items.push({bookId,qty:0,giftQty:qty,unitPrice:Math.round(toMoney(book.costPrice)*factor)});
      if (toInteger(dbBook.SoLuongTon) - toInteger(dbBook.SoLuongGiuCho) - qty < minStock) throw Object.assign(new Error(`Sách tặng “${book.name}” không đủ tồn khả dụng; không thể giữ dưới mức tối thiểu ${minStock}.`), {statusCode:409});
    }

    const reservationMap = new Map(grouped);
    for (const [bookId, giftQty] of giftMap) reservationMap.set(bookId, (reservationMap.get(bookId) || 0) + giftQty);
    for (const [bookId, reserveQty] of reservationMap) {
      const [[dbBook]] = await connection.execute('SELECT SoLuongTon, SoLuongGiuCho FROM SACH WHERE MaSach=? FOR UPDATE', [bookId]);
      const book = (state.books || []).find(item => item.id === bookId);
      if (!dbBook || !book || toInteger(dbBook.SoLuongTon) - toInteger(dbBook.SoLuongGiuCho) - reserveQty < minStock) {
        throw Object.assign(new Error(`Tồn khả dụng của sách ${book?.name || bookId} không đủ sau khi tính cả sách mua và sách tặng; tồn sau giữ chỗ phải còn ít nhất ${minStock} quyển.`), {statusCode:409});
      }
      book.reserved = toInteger(dbBook.SoLuongGiuCho);
    }

    const discount = Math.max(0, Math.min(subtotal, toMoney(bestDiscount)));
    const shippingFee = 0;
    const payable = subtotal - discount + shippingFee;
    const orderId = uid('DH');
    const paymentDeadline = paymentMethod === 'online' ? new Date(now.getTime()+15*60*1000).toISOString().slice(0,19) : null;
    const order = {
      id:orderId, customerId:customer.id, promotionId:bestPromotion?.id || null, channel:'ONLINE',
      paymentMethod:paymentMethod === 'cash' ? 'COD' : 'TRUC_TUYEN', onlineProvider:paymentMethod === 'online' ? paymentProvider : null,
      status:paymentMethod === 'online' ? 'CHO_THANH_TOAN' : 'CHO_XAC_NHAN',
      paymentStatus:paymentMethod === 'online' ? 'CHO' : 'CHUA_THU',
      recipientName:customer.name, recipientPhone:customer.phone || '', shippingAddress:address,
      subtotal, discount, shippingFee, payable, date, paymentDeadline, invoiceId:null, cancelReason:'', items,
      statusHistory:[]
    };
    addOrderEvent(order, order.status, paymentMethod === 'online' ? 'Chờ kết quả thanh toán từ cổng thanh toán.' : 'Đơn đã gửi đến nhà sách, chờ nhân viên xác nhận.', 'Hệ thống');
    for (const [bookId, qty] of orderReservedLines(order)) {
      const book = state.books.find(item => item.id === bookId);
      book.reserved = toInteger(book.reserved) + qty;
    }
    state.orders = state.orders || [];
    state.orders.push(order);
    state.orderPayments = state.orderPayments || [];
    let payment = null;
    if (paymentMethod === 'online') {
      payment = {id:uid('PAY'),orderId,amount:payable,status:'CHO',provider:paymentProvider,reference:uid('BNQ'),createdAt:date,paidAt:null};
      state.orderPayments.push(payment);
    }
    const customerPersonal = await readUserState(connection, req.user.MaNguoiDung);
    customerPersonal.cart = [];
    addPersonalNotification(customerPersonal, req.user.MaNguoiDung,
      `Nhà sách đã nhận đơn ${orderId}. ${order.status === 'CHO_THANH_TOAN' ? 'Đơn đang chờ thanh toán trực tuyến; trạng thái đơn chưa được xác nhận.' : 'Đơn đang chờ nhà sách xác nhận. Bạn có thể hủy khi nhà sách chưa xác nhận.'}`, 'success');
    await writeUserState(connection, req.user.MaNguoiDung, customerPersonal);
    await notifyRole(connection,'manager',`Có đơn đặt hàng trực tuyến mới ${orderId} từ khách hàng ${customer.name}.`,'info');
    await notifyRole(connection,'cashier',`Có đơn đặt hàng trực tuyến mới ${orderId}; đang chờ xử lý.`,'info');

    const stored = safeState(state);
    await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
    await syncNormalizedTables(connection,stored);
    await connection.commit();
    const responseState = await buildClientState(connection,stored,req.user);
    responseState.notifications = customerPersonal.notifications;
    responseState.cart = [];
    res.status(201).json({ok:true,order,payment:payment?{method:payment.provider,reference:payment.reference,status:payment.status,amount:payment.amount}:null,state:responseState});
  } catch (error) {
    await connection.rollback().catch(()=>{});
    next(error);
  } finally { connection.release(); }
});

app.post('/api/orders/:id/create-payment', requireAuth, async (req,res,next)=>{
  if (req.user.VaiTro !== 'customer' || !req.user.MaKhachHang) return sendError(res,403,'Chỉ khách hàng được tạo thanh toán cho đơn của mình.');
  let snapshot;
  try {
    const [rows] = await pool.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    if (!rows.length) return sendError(res,404,'Chưa có dữ liệu nhà sách.');
    snapshot = parseState(rows[0].StateJson);
  } catch (error) { return next(error); }
  const order = (snapshot.orders||[]).find(item=>item.id===req.params.id && item.customerId===req.user.MaKhachHang);
  if (!order) return sendError(res,404,'Không tìm thấy đơn hàng của tài khoản này.');
  if (order.paymentMethod!=='TRUC_TUYEN' || !['CHO_THANH_TOAN'].includes(order.status)) return sendError(res,409,'Đơn không còn ở trạng thái chờ thanh toán trực tuyến.');
  const existingPayment=(snapshot.orderPayments||[]).filter(item=>item.orderId===order.id && item.provider==='ZALOPAY' && item.status==='CHO').sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')))[0];
  if(existingPayment?.paymentUrl){
    return res.json({ok:true,state:await buildClientState(pool,snapshot,req.user),payment:{orderId:order.id,amount:existingPayment.amount,paymentUrl:existingPayment.paymentUrl,qrCode:existingPayment.qrCode||'',qrImageData:existingPayment.qrImageData||'',reference:existingPayment.reference,provider:'ZaloPay sandbox',channel:existingPayment.channel||order.onlineProvider||'bank_transfer',demo:false,expiresAt:order.paymentDeadline}});
  }
  if (order.paymentDeadline && new Date(`${String(order.paymentDeadline).replace(' ','T')}+07:00`).getTime() < Date.now()) {
    await expirePendingOnlineOrder(req.user.MaKhachHang,order.id,false,req.user.MaNguoiDung);
    return sendError(res,409,'Đơn đã quá hạn thanh toán và đã được hủy; số lượng giữ chỗ đã hoàn lại kho.');
  }

  if (!zaloPayConfigured()) {
    const amount = toMoney(order.payable);
    const providerLabel = order.onlineProvider === 'ewallet' ? 'Ví điện tử' : 'Chuyển khoản ngân hàng';
    const qrPayload = `BOOKNEST-DEMO|ORDER=${order.id}|AMOUNT=${amount}|CURRENCY=VND|METHOD=${order.onlineProvider||'bank_transfer'}|BANK=XXX|ACCOUNT=0000000000|NAME=YYY`;
    const qrImageData = await makeQrDataUrl(qrPayload);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [lockedRows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
      const latest = parseState(lockedRows[0]?.StateJson);
      const lockedOrder = (latest.orders||[]).find(item=>item.id===order.id && item.customerId===req.user.MaKhachHang);
      if (!lockedOrder || lockedOrder.status!=='CHO_THANH_TOAN') throw Object.assign(new Error('Đơn đã thay đổi trạng thái, không thể tạo QR.'),{statusCode:409});
      latest.orderPayments = latest.orderPayments || [];
      const demoReference = `DEMO-${order.id}`;
      const previous = latest.orderPayments.find(item=>item.reference===demoReference);
      const demoPayment = {id:demoReference,orderId:order.id,amount,status:'CHO',provider:'DEMO',channel:lockedOrder.onlineProvider,reference:demoReference,createdAt:new Date(Date.now()+7*3600e3).toISOString().slice(0,19),qrCode:qrPayload,qrImageData,demo:true};
      if (previous) Object.assign(previous,demoPayment); else latest.orderPayments.push(demoPayment);
      const stored = safeState(latest);
      await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
      await syncNormalizedTables(connection,stored);
      await connection.commit();
      return res.json({ok:true,state:await buildClientState(connection,stored,req.user),payment:{orderId:order.id,amount,paymentUrl:'',qrCode:qrPayload,qrImageData,reference:demoReference,provider:providerLabel,channel:lockedOrder.onlineProvider||'bank_transfer',demo:true,expiresAt:order.paymentDeadline}});
    } catch(error) { await connection.rollback().catch(()=>{}); return next(error); }
    finally { connection.release(); }
  }

  const appTransId = makeZaloPayTransactionId(order.id);
  const appTime = Date.now();
  const appUser = String(order.customerId);
  const embedData = '{}';
  const item = '[]';
  const amount = toMoney(order.payable);
  const payload = {
    app_id: String(process.env.ZLP_APP_ID), app_user: appUser, app_trans_id: appTransId,
    app_time: appTime, amount, item, embed_data: embedData,
    description: `Thanh toan don ${order.id}`,
    callback_url: `${String(process.env.BASE_URL).replace(/\/$/,'')}/api/zalopay/callback`
  };
  payload.mac = hmacSha256Hex(process.env.ZLP_KEY1,
    [payload.app_id,payload.app_trans_id,payload.app_user,payload.amount,payload.app_time,payload.embed_data,payload.item].join('|'));
  let gateway;
  try {
    const response = await fetch('https://sb-openapi.zalopay.vn/v2/create', {
      method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams(payload)
    });
    gateway = await response.json();
    if (!response.ok || Number(gateway.return_code)!==1) return sendError(res,502,`ZaloPay chưa tạo được giao dịch: ${gateway.return_message || 'Lỗi từ cổng thanh toán sandbox.'}`);
  } catch (error) { return sendError(res,502,'Không kết nối được ZaloPay sandbox. Đơn vẫn đang chờ thanh toán và có thể hủy trước khi nhà sách xác nhận.'); }

  const connection=await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    const state=parseState(rows[0]?.StateJson);
    const lockedOrder=(state.orders||[]).find(item=>item.id===req.params.id && item.customerId===req.user.MaKhachHang);
    if (!lockedOrder || lockedOrder.status!=='CHO_THANH_TOAN') throw Object.assign(new Error('Đơn đã thay đổi trạng thái trong lúc tạo thanh toán.'),{statusCode:409});
    state.orderPayments=state.orderPayments||[];
    const prior=state.orderPayments.find(item=>item.orderId===lockedOrder.id && item.status==='CHO');
    const qrCode=String(gateway.qr_code||'');
    const qrImageData=qrCode?await makeQrDataUrl(qrCode):'';
    const payment={id:appTransId,orderId:lockedOrder.id,amount, status:'CHO',provider:'ZALOPAY',channel:lockedOrder.onlineProvider,reference:appTransId,createdAt:new Date(Date.now()+7*3600*1000).toISOString().slice(0,19),paymentUrl:gateway.order_url||'',qrCode,qrImageData};
    if (prior) Object.assign(prior,payment); else state.orderPayments.push(payment);
    const stored=safeState(state);
    await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
    await syncNormalizedTables(connection,stored);
    await connection.commit();
    const clientState=await buildClientState(connection,stored,req.user);
    res.json({ok:true,state:clientState,payment:{orderId:lockedOrder.id,amount,paymentUrl:payment.paymentUrl,qrCode:payment.qrCode,qrImageData:payment.qrImageData,reference:appTransId,provider:'ZaloPay sandbox',channel:lockedOrder.onlineProvider||'bank_transfer',demo:false,expiresAt:lockedOrder.paymentDeadline}});
  } catch(error){await connection.rollback().catch(()=>{});next(error);}
  finally{connection.release();}
});

app.post('/api/orders/:id/query-payment', requireAuth, async (req,res,next)=>{
  if (req.user.VaiTro!=='customer' || !req.user.MaKhachHang) return sendError(res,403,'Chỉ khách hàng được kiểm tra thanh toán đơn của mình.');
  try {
    const [rows]=await pool.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    const state=rows.length?parseState(rows[0].StateJson):null;
    const order=(state?.orders||[]).find(item=>item.id===req.params.id && item.customerId===req.user.MaKhachHang);
    if(!order) return sendError(res,404,'Không tìm thấy đơn hàng của tài khoản này.');
    const payment=(state.orderPayments||[]).filter(item=>item.orderId===order.id && item.provider==='ZALOPAY').sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')))[0];
    const expired=Boolean(order.paymentDeadline && new Date(`${String(order.paymentDeadline).replace(' ','T')}+07:00`).getTime()<Date.now());
    if(!payment) {
      if(order.status!=='CHO_THANH_TOAN') return res.json({ok:true,status:order.paymentStatus,message:'Đơn không còn ở trạng thái chờ thanh toán.',state:await buildClientState(pool,state,req.user)});
      if(expired){const expiredResult=await expirePendingOnlineOrder(req.user.MaKhachHang,order.id,false,req.user.MaNguoiDung);return res.json({ok:true,status:'DA_HUY',message:'Đơn đã hết hạn, được hủy và hoàn lại số lượng giữ chỗ.',state:expiredResult.state});}
      if((state.orderPayments||[]).some(item=>item.orderId===order.id&&item.provider==='DEMO')) return res.json({ok:true,status:'CHO',message:'QR DEMO không nối cổng thanh toán thật nên đơn vẫn chờ thanh toán.',state:await buildClientState(pool,state,req.user)});
      return sendError(res,404,'Đơn chưa tạo giao dịch ZaloPay. Hãy bấm “Tạo / mở thanh toán” trước.');
    }
    if(!zaloPayConfigured()) return sendError(res,503,'Chưa cấu hình ZaloPay sandbox trên máy chủ.');
    if(payment.status==='THANH_CONG') return res.json({ok:true,status:payment.status,message:'Thanh toán đã được xác nhận.',state:await buildClientState(pool,state,req.user)});
    const appTransId=String(payment.reference||payment.id);
    let result;
    try{result=await queryZaloPayTransaction(appTransId);}catch{return sendError(res,502,'Không truy vấn được trạng thái ZaloPay.');}
    if(Number(result.return_code)===1){
      await settleZaloPayResult(appTransId,result.amount??payment.amount,result.zp_trans_id,'ZaloPay query');
    } else if(expired) {
      await expirePendingOnlineOrder(req.user.MaKhachHang,order.id,Number(result.return_code)===3,req.user.MaNguoiDung);
    } else if(Number(result.return_code)===2){
      const conn=await pool.getConnection();
      try{await conn.beginTransaction();const [locked]=await conn.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');const latest=parseState(locked[0].StateJson);const p=(latest.orderPayments||[]).find(x=>x.reference===appTransId||x.id===appTransId);if(p&&p.status!=='THANH_CONG')p.status='THAT_BAI';const stored=safeState(latest);await conn.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);await syncNormalizedTables(conn,stored);await conn.commit();}catch(e){await conn.rollback().catch(()=>{});throw e;}finally{conn.release();}
    }
    const [fresh]=await pool.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    const freshState=parseState(fresh[0].StateJson);
    const freshPayment=(freshState.orderPayments||[]).find(item=>item.reference===appTransId||item.id===appTransId);
    return res.json({ok:true,status:freshPayment?.status||'CHO',gatewayCode:Number(result.return_code),message:Number(result.return_code)===1?'Thanh toán đã được xác nhận.':Number(result.return_code)===2?'Cổng thanh toán báo giao dịch thất bại.':'Giao dịch vẫn đang được xử lý.',state:await buildClientState(pool,freshState,req.user)});
  }catch(error){next(error);}
});

app.post('/api/zalopay/callback', async (req,res,next)=>{
  try {
    if(!process.env.ZLP_KEY2) return res.json({return_code:-1,return_message:'Chưa cấu hình khóa callback.'});
    const {data,mac}=req.body||{};
    if(typeof data!=='string'||!safeHexEqual(hmacSha256Hex(process.env.ZLP_KEY2,data),mac)) return res.json({return_code:-1,return_message:'MAC không hợp lệ.'});
    const parsed=JSON.parse(data);
    if(String(parsed.app_id)!==String(process.env.ZLP_APP_ID)) return res.json({return_code:-1,return_message:'App ID không hợp lệ.'});
    if(!parsed.app_trans_id) return res.json({return_code:-1,return_message:'Thiếu mã giao dịch.'});
    const result=await settleZaloPayResult(String(parsed.app_trans_id),parsed.amount,parsed.zp_trans_id,'ZaloPay callback');
    return res.json({return_code:result.duplicate?2:1,return_message:result.duplicate?'Giao dịch đã xử lý.':'Đã nhận callback.'});
  }catch(error){
    console.error('ZaloPay callback error:',error.message);
    return res.json({return_code:0,return_message:'Lỗi xử lý callback.'});
  }
});

app.post('/api/orders/:id/cancel', requireAuth, async (req,res,next)=>{
  if (req.user.VaiTro !== 'customer' || !req.user.MaKhachHang) return sendError(res,403,'Chỉ khách hàng được hủy đơn của chính mình.');
  const connection=await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if(!rows.length) throw Object.assign(new Error('Chưa có dữ liệu nhà sách.'),{statusCode:404});
    const state=parseState(rows[0].StateJson);
    const order=(state.orders||[]).find(item=>item.id===req.params.id);
    if(!order) throw Object.assign(new Error('Không tìm thấy đơn hàng.'),{statusCode:404});
    if(order.customerId!==req.user.MaKhachHang) throw Object.assign(new Error('Bạn không có quyền hủy đơn của khách hàng khác.'),{statusCode:403});
    if(!['CHO_XAC_NHAN','CHO_THANH_TOAN'].includes(order.status)) throw Object.assign(new Error('Chỉ được hủy đơn khi nhà sách chưa xác nhận.'),{statusCode:409});
    releaseOrderHold(state,order);
    order.status='DA_HUY'; order.cancelReason='Khách hàng tự hủy trước khi nhà sách xác nhận.';
    if(order.paymentStatus==='THANH_CONG') order.paymentStatus='CAN_HOAN';
    else if(order.paymentStatus==='CHO') order.paymentStatus='DA_HUY';
    addOrderEvent(order,'DA_HUY',order.cancelReason,req.user.HoTen);
    const payment=(state.orderPayments||[]).find(item=>item.orderId===order.id&&item.status==='CHO');
    if(payment) payment.status='DA_HUY';
    await notifyRole(connection,'manager',`Khách hàng ${req.user.HoTen} đã hủy đơn ${order.id} trước khi xác nhận.`,'warning');
    await notifyRole(connection,'cashier',`Đơn ${order.id} đã bị khách hàng hủy trước khi xác nhận.`,'warning');
    await notifyUser(connection,req.user.MaNguoiDung,`Đơn ${order.id} đã được hủy. Số lượng giữ chỗ đã được hoàn lại kho.`,'success');
    const stored=safeState(state);
    await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
    await syncNormalizedTables(connection,stored);
    await connection.commit();
    const responseState=await buildClientState(connection,stored,req.user);
    res.json({ok:true,order,state:responseState});
  } catch(error){await connection.rollback().catch(()=>{});next(error);}
  finally{connection.release();}
});

app.post('/api/orders/:id/status', requireAuth, async (req,res,next)=>{
  const role=req.user.VaiTro;
  if(!['manager','cashier','warehouse'].includes(role)) return sendError(res,403,'Vai trò hiện tại không được quyền cập nhật trạng thái đơn hàng.');
  const target=String(req.body?.status||'');
  const connection=await pool.getConnection();
  try{
    await connection.beginTransaction();
    const [rows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if(!rows.length) throw Object.assign(new Error('Chưa có dữ liệu nhà sách.'),{statusCode:404});
    const state=parseState(rows[0].StateJson);
    const order=(state.orders||[]).find(item=>item.id===req.params.id);
    if(!order) throw Object.assign(new Error('Không tìm thấy đơn hàng.'),{statusCode:404});
    const previousStatus=order.status;
    const transition={
      'DA_XAC_NHAN':['CHO_XAC_NHAN'],
      'DANG_CHUAN_BI':['DA_XAC_NHAN'],
      'DANG_GIAO':['DANG_CHUAN_BI'],
      'HOAN_THANH':['DANG_GIAO'],
      'DA_HUY':['CHO_XAC_NHAN','CHO_THANH_TOAN','DA_XAC_NHAN','DANG_CHUAN_BI']
    };
    if(!transition[target]||!transition[target].includes(previousStatus)) throw Object.assign(new Error('Trạng thái đơn không hợp lệ hoặc không đúng thứ tự xử lý.'),{statusCode:409});
    if(role==='warehouse' && !['DANG_CHUAN_BI'].includes(target)) throw Object.assign(new Error('Thủ kho chỉ được xác nhận bước chuẩn bị hàng.'),{statusCode:403});
    if(role==='cashier' && !['DA_XAC_NHAN','DANG_CHUAN_BI','DANG_GIAO','HOAN_THANH','DA_HUY'].includes(target)) throw Object.assign(new Error('Thu ngân không có quyền chuyển trạng thái này.'),{statusCode:403});
    if(target==='DA_XAC_NHAN' && order.paymentMethod==='TRUC_TUYEN' && order.paymentStatus!=='THANH_CONG') throw Object.assign(new Error('Chưa xác nhận được thanh toán từ cổng thanh toán; không thể xác nhận đơn.'),{statusCode:409});
    if(target==='HOAN_THANH'){
      if(order.paymentMethod==='COD' && req.body?.codCollected!==true) throw Object.assign(new Error('Cần xác nhận đã thu tiền mặt khi giao hàng trước khi hoàn tất đơn.'),{statusCode:400});
      if(order.paymentMethod==='TRUC_TUYEN' && order.paymentStatus!=='THANH_CONG') throw Object.assign(new Error('Đơn trực tuyến chưa có xác nhận thanh toán hợp lệ.'),{statusCode:409});
      releaseOrderHold(state,order,{deliver:true});
      if(order.paymentMethod==='COD') order.paymentStatus='THANH_CONG';
      const invoice=invoiceFromOrder(order,state);
      order.invoiceId=invoice.id;
      state.invoices=state.invoices||[];state.invoices.push(invoice);
      const customer=(state.customers||[]).find(item=>item.id===order.customerId);
      if(!customer) throw Object.assign(new Error('Không tìm thấy khách hàng của đơn.'),{statusCode:409});
      customer.totalSpent=toMoney(customer.totalSpent)+toMoney(invoice.total);
      state.inventoryMoves=state.inventoryMoves||[];
      for(const item of invoice.items) state.inventoryMoves.push({date:invoice.date,bookId:item.bookId,qty:-toInteger(item.qty),type:'sale',ref:invoice.id});
      for(const gift of invoice.giftItems||[]) state.inventoryMoves.push({date:invoice.date,bookId:gift.bookId,qty:-toInteger(gift.qty),type:'gift',ref:invoice.id});
      state.orderPayments=state.orderPayments||[];
      let payment=(state.orderPayments||[]).find(item=>item.orderId===order.id);
      if(!payment && order.paymentMethod==='COD'){
        payment={id:uid('PAY'),orderId:order.id,amount:toMoney(order.payable),status:'THANH_CONG',provider:'COD',reference:uid('COD'),createdAt:order.date,paidAt:invoice.date};
        state.orderPayments.push(payment);
      } else if(payment){payment.status='THANH_CONG';payment.paidAt=invoice.date;}
      await notifyRole(connection,'director',`Đơn ${order.id} đã hoàn thành và hóa đơn ${invoice.id} được ghi nhận vào doanh thu.`,'success');
      await notifyRole(connection,'manager',`Đơn ${order.id} đã giao thành công; hóa đơn ${invoice.id} đã được lập.`,'success');
    }
    if(target==='DA_HUY'){
      releaseOrderHold(state,order);
      order.cancelReason=String(req.body?.reason||'Nhà sách hủy do không thể thực hiện giao hàng.').slice(0,200);
      const relatedPayments=(state.orderPayments||[]).filter(item=>item.orderId===order.id);
      if(order.paymentStatus==='THANH_CONG') {
        order.paymentStatus='CAN_HOAN';
        for(const payment of relatedPayments) if(payment.status==='THANH_CONG') payment.status='CAN_HOAN';
      } else {
        for(const payment of relatedPayments) if(payment.status==='CHO') payment.status='DA_HUY';
      }
      await notifyRole(connection,'manager',`Đơn ${order.id} đã bị nhân viên hủy. ${order.paymentStatus==='CAN_HOAN'?'Giao dịch đã chuyển CAN_HOAN; cần đối soát và hoàn tiền cho khách.':''}`,'warning');
    }
    order.status=target;
    const labels={DA_XAC_NHAN:'Nhà sách đã xác nhận đơn hàng.',DANG_CHUAN_BI:'Nhà sách đang chuẩn bị sách và đóng gói.',DANG_GIAO:'Đơn hàng đã được bàn giao cho đơn vị vận chuyển.',HOAN_THANH:'Đơn hàng đã giao thành công.',DA_HUY:'Đơn hàng đã bị hủy.'};
    addOrderEvent(order,target,labels[target],req.user.HoTen);
    if(target==='DA_HUY') await notifyRole(connection,'cashier',`Đơn ${order.id} đã bị nhà sách hủy. ${order.paymentStatus==='CAN_HOAN'?'Cần đối soát/hoàn tiền.':''}`,'warning');
    const customerStatusMessage = `${labels[target]} Mã đơn: ${order.id}.${order.paymentStatus==='CAN_HOAN'?' Khoản thanh toán đang chờ nhà sách đối soát và hoàn tiền.':''}`;
    await notifyCustomer(connection,order.customerId,customerStatusMessage,target==='DA_HUY'?'warning':'success');
    if(target==='DA_XAC_NHAN') {
      await notifyRole(connection,'manager',`Đơn ${order.id} đã được xác nhận; cần theo dõi khâu chuẩn bị.`,'info');
      await notifyRole(connection,'warehouse',`Đơn ${order.id} đã xác nhận, vui lòng chuẩn bị hàng.`,'info');
      await notifyRole(connection,'cashier',`Đơn ${order.id} đã được nhà sách xác nhận.`,'info');
    }
    if(target==='DANG_CHUAN_BI') {
      await notifyRole(connection,'manager',`Đơn ${order.id} đang được chuẩn bị hàng.`,'info');
      await notifyRole(connection,'cashier',`Đơn ${order.id} đang được chuẩn bị hàng.`,'info');
    }
    if(target==='DANG_GIAO') {
      await notifyRole(connection,'manager',`Đơn ${order.id} đã chuyển sang trạng thái đang giao.`,'info');
      await notifyRole(connection,'cashier',`Đơn ${order.id} đã bàn giao cho đơn vị vận chuyển.`,'info');
    }
    const stored=safeState(state);
    await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1',[JSON.stringify(stored)]);
    await syncNormalizedTables(connection,stored);
    await connection.commit();
    const responseState=await buildClientState(connection,stored,req.user);
    res.json({ok:true,order,state:responseState});
  }catch(error){await connection.rollback().catch(()=>{});next(error);}
  finally{connection.release();}
});


app.post('/api/customer/orders/:id/return-request', requireAuth, async (req,res,next)=>{
  if(req.user.VaiTro!=='customer'||!req.user.MaKhachHang) return sendError(res,403,'Chỉ khách hàng được gửi yêu cầu trả đơn của chính mình.');
  const reason=String(req.body?.reason||'').trim();
  if(reason.length<5||reason.length>500) return sendError(res,400,'Lý do trả đơn phải từ 5 đến 500 ký tự.');
  const connection=await pool.getConnection();
  try{
    await connection.beginTransaction();
    const [stateRows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if(!stateRows.length) throw Object.assign(new Error('Dữ liệu nhà sách chưa được khởi tạo.'),{statusCode:404});
    const state=parseState(stateRows[0].StateJson);
    const order=(state.orders||[]).find(item=>item.id===req.params.id&&item.customerId===req.user.MaKhachHang);
    if(!order) throw Object.assign(new Error('Không tìm thấy đơn hàng của tài khoản này.'),{statusCode:404});
    if(order.status!=='HOAN_THANH'||!order.invoiceId) throw Object.assign(new Error('Chỉ được yêu cầu trả đơn sau khi nhà sách đã giao hàng thành công.'),{statusCode:409});
    const invoice=(state.invoices||[]).find(item=>item.id===order.invoiceId&&item.customerId===req.user.MaKhachHang);
    if(!invoice) throw Object.assign(new Error('Không tìm thấy hóa đơn của đơn hàng.'),{statusCode:404});
    if((invoice.items||[]).some(item=>item.campaignType==='promotion'||item.returnable===false)) throw Object.assign(new Error('Đơn hàng có sách thuộc chương trình khuyến mãi, không được trả lại hoặc hoàn hàng.'),{statusCode:409});
    const returnDays=toInteger(state.settings?.returnDays ?? 7);
    const today=new Date(Date.now()+7*3600*1000).toISOString().slice(0,10);
    const age=Math.floor((Date.parse(`${today}T00:00:00Z`)-Date.parse(`${dateOnly(invoice.date)}T00:00:00Z`))/86400000);
    if(!Number.isFinite(age)||age<0||age>returnDays) throw Object.assign(new Error(`Đơn hàng đã ngoài thời hạn yêu cầu trả ${returnDays} ngày.`),{statusCode:409});
    if((invoice.items||[]).some(item=>toInteger(item.returnedQty)>0)||(state.returns||[]).some(item=>item.invoiceId===invoice.id)) throw Object.assign(new Error('Hóa đơn đã có giao dịch trả từng phần; không thể mở yêu cầu trả toàn bộ đơn.'),{statusCode:409});
    const [existing]=await connection.execute('SELECT MaYeuCau FROM YEUCAUTRASACH WHERE MaDonHang=? FOR UPDATE',[order.id]);
    if(existing.length) throw Object.assign(new Error('Đơn hàng đã có yêu cầu trả được ghi nhận.'),{statusCode:409});
    const requestId=uid('YC');
    await connection.execute(`INSERT INTO YEUCAUTRASACH (MaYeuCau,MaDonHang,MaNguoiDungKhach,MaKhachHang,LyDo,TrangThai,NgayGui,NgayCapNhat)
      VALUES (?,?,?,?,?,'CHO_TIEP_NHAN',NOW(),NOW())`,[requestId,order.id,req.user.MaNguoiDung,req.user.MaKhachHang,reason]);
    const customer=(state.customers||[]).find(item=>item.id===order.customerId);
    const customerLabel=customer?.name?`${customer.name} (${order.customerId})`:order.customerId;
    const requestMessage=`Khách hàng ${customerLabel} gửi yêu cầu trả sách cho hóa đơn ${invoice.id}, đơn hàng ${order.id}. Vui lòng kiểm tra và xác nhận hoặc từ chối.`;
    await notifyUser(connection,req.user.MaNguoiDung,`Nhà sách đã nhận yêu cầu trả sách cho hóa đơn ${invoice.id} (đơn ${order.id}). Trạng thái: Đã nhận yêu cầu – đang xem xét.`, 'success');
    await notifyRole(connection,'manager',requestMessage,'warning');
    await notifyRole(connection,'cashier',requestMessage,'warning');
    await notifyRole(connection,'director',requestMessage,'info');
    const [freshRows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    const freshState=parseState(freshRows[0].StateJson);
    await connection.commit();
    const responseState=await buildClientState(connection,freshState,req.user);
    res.json({ok:true,state:responseState,requestId});
  }catch(error){await connection.rollback().catch(()=>{});next(error);}
  finally{connection.release();}
});

app.post('/api/return-requests/:id/status', requireAuth, async (req,res,next)=>{
  if(!['manager','cashier'].includes(req.user.VaiTro)) return sendError(res,403,'Chỉ Quản lý hoặc Thu ngân được xử lý yêu cầu trả đơn.');
  const target=String(req.body?.status||'');
  if(!['DA_TIEP_NHAN','TU_CHOI','DA_HOAN_TAT'].includes(target)) return sendError(res,400,'Trạng thái yêu cầu trả không hợp lệ.');
  const rejectionCode=String(req.body?.rejectionCode||'').trim();
  const rejectionDetail=String(req.body?.rejectionDetail||'').trim();
  const rejectionReasons={
    QUA_HAN:'Đơn hàng đã quá thời hạn trả sách theo quy định.',
    KHUYEN_MAI:'Sách thuộc chương trình khuyến mãi không được trả lại.',
    KHAC:''
  };
  let rejectionReason=null;
  if(target==='TU_CHOI'){
    if(!Object.prototype.hasOwnProperty.call(rejectionReasons,rejectionCode)) return sendError(res,400,'Vui lòng chọn lý do từ chối hợp lệ.');
    if(rejectionCode==='KHAC'&&(rejectionDetail.length<5||rejectionDetail.length>500)) return sendError(res,400,'Lý do khác phải có từ 5 đến 500 ký tự.');
    if(rejectionCode!=='KHAC'&&rejectionDetail.length>500) return sendError(res,400,'Chi tiết lý do không được vượt quá 500 ký tự.');
    rejectionReason=rejectionCode==='KHAC'?rejectionDetail:rejectionReasons[rejectionCode];
    if(rejectionCode!=='KHAC'&&rejectionDetail) rejectionReason+=` Chi tiết: ${rejectionDetail}`;
  }
  const connection=await pool.getConnection();
  try{
    await connection.beginTransaction();
    const [rows]=await connection.execute('SELECT * FROM YEUCAUTRASACH WHERE MaYeuCau=? FOR UPDATE',[req.params.id]);
    if(!rows.length) throw Object.assign(new Error('Không tìm thấy yêu cầu trả đơn.'),{statusCode:404});
    const request=rows[0];
    if(request.TrangThai==='TU_CHOI'||request.TrangThai==='DA_HOAN_TAT') throw Object.assign(new Error('Yêu cầu này đã kết thúc và không thể đổi trạng thái.'),{statusCode:409});
    if(['DA_TIEP_NHAN','TU_CHOI'].includes(target)&&request.TrangThai!=='CHO_TIEP_NHAN') throw Object.assign(new Error('Yêu cầu chỉ được xác nhận hoặc từ chối một lần khi đang chờ xem xét.'),{statusCode:409});
    const [stateRows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    const state=parseState(stateRows[0]?.StateJson);
    if(rejectionCode==='QUA_HAN'&&rejectionReason) rejectionReason=rejectionReason.replace('theo quy định.',`theo quy định (quá ${toInteger(state.settings?.returnDays ?? 7)} ngày).`);
    if(target==='DA_HOAN_TAT'){
      if(request.TrangThai!=='DA_TIEP_NHAN') throw Object.assign(new Error('Cần tiếp nhận yêu cầu trước khi hoàn tất.'),{statusCode:409});
      const order=(state.orders||[]).find(item=>item.id===request.MaDonHang);
      const invoice=(state.invoices||[]).find(item=>item.id===order?.invoiceId);
      if(!invoice) throw Object.assign(new Error('Không tìm thấy hóa đơn gốc.'),{statusCode:404});
      const incomplete=(invoice.items||[]).filter(line=>{
        const returned=(state.returns||[]).filter(item=>item.invoiceId===invoice.id).flatMap(slipLines).filter(row=>row.bookId===line.bookId).reduce((sum,row)=>sum+toInteger(row.qty),0);
        return returned < toInteger(line.qty);
      });
      if(incomplete.length) throw Object.assign(new Error('Chưa thể hoàn tất: nhân viên cần lập phiếu BM4 trả đủ toàn bộ số lượng sách trong đơn.'),{statusCode:409});
    }
    await connection.execute('UPDATE YEUCAUTRASACH SET TrangThai=?,NguoiXuLy=?,LyDoTuChoi=?,NgayCapNhat=NOW() WHERE MaYeuCau=?',[target,req.user.MaNguoiDung,rejectionReason,request.MaYeuCau]);
    const order=(state.orders||[]).find(item=>item.id===request.MaDonHang);
    const invoiceId=order?.invoiceId||'—';
    const statusText=target==='DA_TIEP_NHAN'
      ? `đã được xác nhận. Nhà sách đang xử lý phiếu trả sách BM4 cho hóa đơn ${invoiceId}.`
      : target==='TU_CHOI'
        ? `không được chấp nhận cho hóa đơn ${invoiceId}. Lý do từ chối: ${rejectionReason}`
        : `đã được xử lý hoàn tất cho hóa đơn ${invoiceId}.`;
    await notifyUser(connection,request.MaNguoiDungKhach,`Yêu cầu trả sách cho hóa đơn ${invoiceId} (đơn ${request.MaDonHang}) ${statusText}`,target==='TU_CHOI'?'warning':'success');
    await connection.commit();
    const [freshRows]=await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    res.json({ok:true,state:await buildClientState(connection,parseState(freshRows[0].StateJson),req.user)});
  }catch(error){await connection.rollback().catch(()=>{});next(error);}
  finally{connection.release();}
});

app.get('/api/support/conversations', requireAuth, async (req,res,next)=>{
  if(req.user.VaiTro==='customer') return sendError(res,403,'Khách hàng chỉ được xem cuộc trò chuyện của chính tài khoản mình.');
  try{
    const [rows]=await pool.execute(`SELECT m.MaNguoiDungKhach,u.HoTen,u.TaiKhoan,m.NoiDung,m.VaiTroNguoiGui,m.NgayGui,m.DaDoc,m.MaTinNhan
      FROM TINNHANHOTRO m JOIN NGUOIDUNG u ON u.MaNguoiDung=m.MaNguoiDungKhach
      ORDER BY m.NgayGui DESC,m.MaTinNhan DESC`);
    const grouped=new Map();
    for(const row of rows){let item=grouped.get(row.MaNguoiDungKhach);if(!item){item={customerUserId:row.MaNguoiDungKhach,customerName:row.HoTen,username:row.TaiKhoan,lastMessage:row.NoiDung,lastAt:row.NgayGui,unread:0};grouped.set(row.MaNguoiDungKhach,item);}if(row.VaiTroNguoiGui==='customer'&&Number(row.DaDoc)===0)item.unread+=1;}
    res.json({ok:true,conversations:[...grouped.values()]});
  }catch(error){next(error);}
});

app.get('/api/support/messages', requireAuth, async (req,res,next)=>{
  try{
    let customerUserId='';
    if(req.user.VaiTro==='customer') customerUserId=req.user.MaNguoiDung;
    else customerUserId=String(req.query.customerUserId||'');
    if(!customerUserId) return sendError(res,400,'Thiếu mã tài khoản khách hàng.');
    const [users]=await pool.execute("SELECT MaNguoiDung,HoTen,VaiTro FROM NGUOIDUNG WHERE MaNguoiDung=? AND VaiTro='customer' AND TrangThai=1 LIMIT 1",[customerUserId]);
    if(!users.length) return sendError(res,404,'Không tìm thấy tài khoản khách hàng.');
    const [rows]=await pool.execute(`SELECT * FROM (SELECT MaTinNhan,MaNguoiGui,VaiTroNguoiGui,NoiDung,NgayGui FROM TINNHANHOTRO WHERE MaNguoiDungKhach=? ORDER BY NgayGui DESC,MaTinNhan DESC LIMIT 200) t ORDER BY NgayGui,MaTinNhan`,[customerUserId]);
    if(req.user.VaiTro==='customer') await pool.execute("UPDATE TINNHANHOTRO SET DaDoc=1 WHERE MaNguoiDungKhach=? AND VaiTroNguoiGui<>'customer'",[customerUserId]);
    else if(req.user.VaiTro!=='director') await pool.execute("UPDATE TINNHANHOTRO SET DaDoc=1 WHERE MaNguoiDungKhach=? AND VaiTroNguoiGui='customer'",[customerUserId]);
    res.json({ok:true,customerName:users[0].HoTen,messages:rows.map(row=>({id:row.MaTinNhan,senderId:row.MaNguoiGui,senderRole:row.VaiTroNguoiGui,message:row.NoiDung,sentAt:row.NgayGui}))});
  }catch(error){next(error);}
});

app.post('/api/support/messages', requireAuth, async (req,res,next)=>{
  const message=String(req.body?.message||'').trim();
  if(message.length<1||message.length>1000) return sendError(res,400,'Tin nhắn phải từ 1 đến 1.000 ký tự.');
  let customerUserId='';
  if(req.user.VaiTro==='customer') customerUserId=req.user.MaNguoiDung;
  else if(req.user.VaiTro==='director') return sendError(res,403,'Giám đốc có quyền xem hộp thư hỗ trợ nhưng không gửi hoặc sửa dữ liệu.');
  else customerUserId=String(req.body?.customerUserId||'');
  // Lỗi truy vấn ở đây được asyncHandler chuyển tới middleware xử lý lỗi.
  const [customerRows]=await pool.execute("SELECT MaNguoiDung,MaKhachHang,HoTen FROM NGUOIDUNG WHERE MaNguoiDung=? AND VaiTro='customer' AND TrangThai=1 LIMIT 1",[customerUserId]);
  if(!customerRows.length) return sendError(res,404,'Không tìm thấy tài khoản khách hàng.');
  const customer=customerRows[0];
  const senderRole=req.user.VaiTro, senderId=req.user.MaNguoiDung;
  try{
    const [result]=await pool.execute(`INSERT INTO TINNHANHOTRO (MaNguoiDungKhach,MaNguoiGui,VaiTroNguoiGui,NoiDung,NgayGui,DaDoc) VALUES (?,?,?,?,NOW(),0)`,[customerUserId,senderId,senderRole,message]);
    if(senderRole==='customer'){
      await notifyRole(pool,'manager',`Khách hàng ${customer.HoTen} vừa gửi tin nhắn hỗ trợ.`,'info');
      await notifyRole(pool,'cashier',`Có tin nhắn hỗ trợ mới từ khách hàng ${customer.HoTen}.`,'info');
      await notifyRole(pool,'warehouse',`Có tin nhắn hỗ trợ mới từ khách hàng ${customer.HoTen}.`,'info');
    }else await notifyUser(pool,customerUserId,`Nhà sách đã phản hồi tin nhắn hỗ trợ của bạn.`,'success');
    const [rows]=await pool.execute(`SELECT * FROM (SELECT MaTinNhan,MaNguoiGui,VaiTroNguoiGui,NoiDung,NgayGui FROM TINNHANHOTRO WHERE MaNguoiDungKhach=? ORDER BY NgayGui DESC,MaTinNhan DESC LIMIT 200) t ORDER BY NgayGui,MaTinNhan`,[customerUserId]);
    res.json({ok:true,customerUserId,messages:rows.map(row=>({id:row.MaTinNhan,senderId:row.MaNguoiGui,senderRole:row.VaiTroNguoiGui,message:row.NoiDung,sentAt:row.NgayGui}))});
  }catch(error){next(error);}
});

app.post('/api/chatbot', requireAuth, async (req, res, next) => {
  if (req.user.VaiTro !== 'customer') {
    return sendError(res, 403, 'Trợ lý BookNest dành cho khách hàng. Nhân viên sử dụng mục Hộp thư hỗ trợ để trao đổi với khách hàng.');
  }

  const questionText = String(req.body?.question || '').trim();
  if (!questionText) return sendError(res, 400, 'Vui lòng nhập câu hỏi.');

  try {
    const [rows] = await pool.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
    const state = rows.length ? parseState(rows[0].StateJson) : {};
    const books = Array.isArray(state.books) ? state.books : [];
    const personal = await readUserState(pool, req.user.MaNguoiDung);
    const cart = Array.isArray(personal.cart) ? personal.cart : [];
    const normalizeText = value => String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLocaleLowerCase('vi-VN')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const normalizedQuestion = normalizeText(questionText);
    const stopWords = new Set([
      'nha','sach','co','con','hang','khong','toi','minh','muon','mua','dat','don','nay','nao',
      'giup','kiem','tra','xem','trong','gio','cua','the','duoc','khong','cho','hoi','bao','nhieu',
      'mot','cuon','quyen','ban','tai','sao','la','gi','hay','va','voi','o','cua','nha','mua'
    ]);
    const terms = normalizedQuestion.split(' ').filter(term => term.length >= 2 && !stopWords.has(term));
    const orderIntent = /\b(dat hang|dat mua|don hang|gio hang|mua hang)\b/.test(normalizedQuestion);
    const quantityMatch = questionText.match(/\b(\d{1,3})\s*(?:quy[eể]n|cu[oố]n|b[aả]n)?\b/i);
    const requestedQty = quantityMatch ? Math.max(1, Number(quantityMatch[1])) : 1;

    const rankedBooks = books.map(book => {
      const title = normalizeText(book.name);
      const code = normalizeText(book.id);
      const searchable = normalizeText(`${book.id || ''} ${book.name || ''} ${book.author || ''}`);
      const exact = Boolean((title && normalizedQuestion.includes(title)) || (code && normalizedQuestion.includes(code)));
      const matchedTerms = terms.filter(term => searchable.includes(term));
      const score = exact ? 100 : matchedTerms.length / Math.max(1, terms.length);
      return { book, exact, matchedTerms: matchedTerms.length, score };
    }).filter(item => item.exact || (terms.length > 0 && item.matchedTerms >= Math.min(2, terms.length) && item.score >= 0.5))
      .sort((a, b) => b.score - a.score || b.matchedTerms - a.matchedTerms);

    const matchedBooks = rankedBooks.length
      ? rankedBooks.filter(item => item.score === rankedBooks[0].score || item.exact).slice(0, 5).map(item => item.book)
      : [];

    // Cùng quy tắc với API đặt hàng: sau khi đặt phải còn đủ mức tồn tối thiểu.
    const minStock = toInteger(state.settings?.minStockAfterSale ?? 20);
    const availableStock = book => Math.max(0, Number(book?.stock || 0) - Number(book?.reserved || 0) - minStock);
    let answer;

    if (matchedBooks.length === 1) {
      const book = matchedBooks[0];
      const available = availableStock(book);
      if (available <= 0) {
        answer = `“${book.name}” hiện không còn số lượng khả dụng để đặt mua. Bạn có thể chọn sách khác hoặc nhắn nhà sách để được hỗ trợ.`;
      } else if (orderIntent) {
        if (available >= requestedQty) {
          answer = `Bạn có thể tiếp tục đặt “${book.name}”. Hiện hệ thống ghi nhận còn ${available} quyển khả dụng${quantityMatch ? `, đủ cho số lượng ${requestedQty} quyển bạn hỏi` : ''}. Hãy thêm sách vào giỏ hàng và bấm “Đặt mua trực tuyến”; máy chủ sẽ kiểm tra tồn kho lần cuối khi nhận đơn.`;
        } else {
          answer = `“${book.name}” hiện còn ${available} quyển khả dụng, chưa đủ ${requestedQty} quyển bạn yêu cầu. Bạn có thể giảm số lượng trong giỏ hoặc nhắn nhà sách để được hỗ trợ.`;
        }
      } else {
        answer = `Có, hệ thống tìm thấy “${book.name}” (${book.id}) và hiện còn ${available} quyển khả dụng. Bạn có thể thêm sách vào giỏ hàng để đặt mua.`;
      }
    } else if (matchedBooks.length > 1) {
      const options = matchedBooks.map(book => `• ${book.name} (${book.id}): còn ${availableStock(book)} quyển`).join('\n');
      answer = `Mình tìm thấy một số sách phù hợp:\n${options}\nBạn cho mình biết chính xác tên hoặc mã sách muốn kiểm tra nhé.`;
    } else if (orderIntent) {
      if (!cart.length) {
        answer = 'Mình chưa thấy sách trong giỏ hàng của bạn. Bạn hãy tra cứu sách, thêm sách muốn mua vào giỏ hàng rồi hỏi lại; mình sẽ kiểm tra số lượng hiện có trước khi bạn đặt mua.';
      } else {
        const checks = cart.map(line => {
          const book = books.find(item => item.id === line.bookId);
          const qty = Math.max(1, Number(line.qty || 1));
          const available = availableStock(book);
          return { book, qty, available, ok: Boolean(book) && available >= qty };
        });
        const details = checks.map(item => item.book
          ? `• ${item.book.name}: giỏ ${item.qty}, còn ${item.available} quyển khả dụng${item.ok ? ' — đủ số lượng' : ' — chưa đủ số lượng'}`
          : `• Có một sách trong giỏ không còn trong danh mục.`).join('\n');
        const allAvailable = checks.length > 0 && checks.every(item => item.ok);
        answer = allAvailable
          ? `Theo tồn kho hiện tại, các sách trong giỏ đều đủ số lượng để bạn tiếp tục đặt mua:\n${details}\nBạn kiểm tra địa chỉ nhận hàng và bấm “Đặt mua trực tuyến”. Máy chủ vẫn sẽ xác minh tồn kho lại khi gửi đơn.`
          : `Giỏ hàng hiện chưa đủ điều kiện đặt mua do có sách thiếu hoặc không còn khả dụng:\n${details}\nBạn điều chỉnh số lượng hoặc nhắn nhà sách để được hỗ trợ.`;
      }
    } else if (terms.length === 0) {
      answer = 'Bạn hãy gửi tên sách, mã sách hoặc tên tác giả. Mình sẽ tra cứu danh mục và kiểm tra số lượng còn khả dụng.';
    } else {
      answer = 'Mình chưa tìm thấy sách phù hợp. Bạn kiểm tra lại tên sách, mã sách hoặc tên tác giả nhé. Nếu cần nhân viên hỗ trợ, hãy chọn “Nhắn nhà sách”.';
    }

    res.json({ answer, source: 'BookNest live catalog and customer cart' });
  } catch (error) {
    next(error);
  }
});

app.post('/api/payments/demo', requireAuth, async (req,res) => {
  return sendError(res, 410, 'Không cho phép khách tự xác nhận đã thanh toán. Trạng thái đã trả chỉ được cập nhật từ callback hợp lệ của cổng thanh toán.');
});

// Chỉ công khai các tệp frontend cần thiết. Không phục vụ server.js, .env,
// package.json, file SQL hoặc tài liệu nội bộ qua static hosting.
app.get('/', (req, res) => { res.setHeader('Cache-Control', 'no-store, max-age=0'); res.sendFile(path.join(ROOT, 'index.html')); });
app.get('/index.html', (req, res) => { res.setHeader('Cache-Control', 'no-store, max-age=0'); res.sendFile(path.join(ROOT, 'index.html')); });
app.get('/styles.css', (req, res) => { res.setHeader('Cache-Control', 'no-store, max-age=0'); res.sendFile(path.join(ROOT, 'styles.css')); });
app.get('/app.js', (req, res) => { res.setHeader('Cache-Control', 'no-store, max-age=0'); res.sendFile(path.join(ROOT, 'app.js')); });
app.get('/data/seed-data.js', (req, res) => res.sendFile(path.join(ROOT, 'data', 'seed-data.js')));
app.use('/assets', express.static(path.join(ROOT, 'assets'), { fallthrough: false, maxAge: '7d' }));
app.use('/api', (req, res) => sendError(res, 404, 'Không tìm thấy API được yêu cầu.'));
app.get('*', (req,res)=>res.sendFile(path.join(ROOT,'index.html')));
app.use((error, req, res, next) => {
  if (error.code === 'ER_DUP_ENTRY') {
    const detail = String(error.sqlMessage || '');
    error.statusCode = 409;
    error.message = detail.includes('dienthoai') ? 'Số điện thoại đã được sử dụng bởi khách hàng khác.'
      : detail.includes('taikhoan') ? 'Tên đăng nhập đã tồn tại.'
      : detail.includes('nguoidung_khachhang') ? 'Hồ sơ khách hàng đã được liên kết với tài khoản khác.'
      : 'Dữ liệu bị trùng mã hoặc trùng tên với bản ghi đã có.';
  } else if (['ER_NO_REFERENCED_ROW_2','ER_ROW_IS_REFERENCED_2'].includes(error.code)) {
    error.statusCode = 409;
    error.message = 'Dữ liệu tham chiếu tới bản ghi không tồn tại hoặc đang được sử dụng.';
  }
  const status = Number(error.statusCode || error.status || 500);
  if (status >= 500) console.error(error);
  const message = status >= 500 ? 'Máy chủ gặp lỗi. Kiểm tra cấu hình MySQL và nhật ký máy chủ.' : error.message;
  res.status(status).json({ message });
});

async function ensureColumnExists(tableName, columnName, definition) {
  const databaseName = process.env.DB_DATABASE || 'booknest';
  const [rows] = await pool.execute(
    'SELECT COUNT(*) AS total FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?',
    [databaseName, tableName, columnName]
  );
  if (Number(rows[0]?.total || 0) === 0) await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

async function ensureForeignKey(tableName, constraintName, definition) {
  const [rows] = await pool.execute(
    'SELECT COUNT(*) AS total FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=? AND TABLE_NAME=? AND CONSTRAINT_NAME=?',
    [process.env.DB_DATABASE || 'booknest', tableName, constraintName]
  );
  if (Number(rows[0]?.total || 0) === 0) await pool.query(`ALTER TABLE ${tableName} ADD CONSTRAINT ${constraintName} ${definition}`);
}

async function start() {
  await pool.query('SELECT 1');
  await ensureColumnExists('NGUOIDUNG','SoLanDangNhapSai','INT NOT NULL DEFAULT 0');
  await ensureColumnExists('NGUOIDUNG','BiKhoaTuDong','TINYINT(1) NOT NULL DEFAULT 0');
  await pool.query(`CREATE TABLE IF NOT EXISTS BOOKNEST_USER_STATE (MaNguoiDung VARCHAR(20) PRIMARY KEY, StateJson LONGTEXT NOT NULL, UpdatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT fk_user_state_user FOREIGN KEY (MaNguoiDung) REFERENCES NGUOIDUNG(MaNguoiDung) ON DELETE CASCADE) ENGINE=InnoDB`);
  await ensureColumnExists('SACH','SoLuongGiuCho','INT NOT NULL DEFAULT 0');
  await ensureColumnExists('HOADON','LoaiDonHang',"VARCHAR(20) NOT NULL DEFAULT 'TAI_QUAY'");
  await ensureColumnExists('HOADON','DiaChiNhanHang','VARCHAR(200) NULL');
  await ensureColumnExists('HOADON','PhuongThucThanhToan','VARCHAR(30) NULL');
  await ensureColumnExists('HOADON','TrangThaiDonHang','VARCHAR(30) NULL');
  await ensureColumnExists('HOADON','SoTienChoThanhToan','DECIMAL(18,0) NOT NULL DEFAULT 0');
  await ensureColumnExists('THANHTOAN_ONLINE','MaThamChieu','VARCHAR(40) NULL');
  await pool.query(`CREATE TABLE IF NOT EXISTS DONHANG (MaDonHang VARCHAR(30) PRIMARY KEY, MaKhachHang VARCHAR(20) NOT NULL, MaChuongTrinh VARCHAR(20) NULL, Kenh VARCHAR(10) NOT NULL DEFAULT 'ONLINE', HinhThuc VARCHAR(15) NOT NULL, TrangThai VARCHAR(30) NOT NULL, NguoiNhan VARCHAR(100) NULL, DienThoaiNhan VARCHAR(15) NULL, DiaChiGiao VARCHAR(200) NOT NULL, TongTien DECIMAL(18,0) NOT NULL, SoTienGiam DECIMAL(18,0) NOT NULL DEFAULT 0, PhiGiaoHang DECIMAL(18,0) NOT NULL DEFAULT 0, PhaiTra DECIMAL(18,0) NOT NULL, NgayDat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, HanThanhToan DATETIME NULL, MaHoaDon VARCHAR(20) NULL UNIQUE, TrangThaiThanhToan VARCHAR(20) NOT NULL DEFAULT 'CHUA_THU', PhuongThucOnline VARCHAR(20) NULL, LyDoHuy VARCHAR(200) NULL, KEY ix_donhang_khach_ngay (MaKhachHang,NgayDat), KEY ix_donhang_trangthai (TrangThai), CONSTRAINT fk_donhang_kh FOREIGN KEY (MaKhachHang) REFERENCES KHACHHANG(MaKhachHang), CONSTRAINT fk_donhang_km FOREIGN KEY (MaChuongTrinh) REFERENCES CHUONGTRINHKHUYENMAI(MaChuongTrinh), CONSTRAINT fk_donhang_hd FOREIGN KEY (MaHoaDon) REFERENCES HOADON(MaHoaDon)) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS CHITIETDONHANG (MaDonHang VARCHAR(30) NOT NULL, MaSach VARCHAR(20) NOT NULL, SoLuong INT NOT NULL, SoLuongTang INT NOT NULL DEFAULT 0, DonGia DECIMAL(18,0) NOT NULL, PRIMARY KEY (MaDonHang,MaSach), CONSTRAINT fk_ctdh_don FOREIGN KEY (MaDonHang) REFERENCES DONHANG(MaDonHang), CONSTRAINT fk_ctdh_sach FOREIGN KEY (MaSach) REFERENCES SACH(MaSach)) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS THANHTOAN (MaGiaoDichNgoai VARCHAR(40) PRIMARY KEY, MaDonHang VARCHAR(30) NOT NULL, SoTien DECIMAL(18,0) NOT NULL, TrangThai VARCHAR(20) NOT NULL DEFAULT 'CHO', MaGiaoDichZaloPay VARCHAR(40) NULL, ThoiDiemTra DATETIME NULL, PhuongThuc VARCHAR(20) NULL, MaThamChieu VARCHAR(40) NULL, CONSTRAINT fk_thanhtoan_don FOREIGN KEY (MaDonHang) REFERENCES DONHANG(MaDonHang)) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS CHITIETSACHTANG (MaChuongTrinh VARCHAR(20) NOT NULL, MaSach VARCHAR(20) NOT NULL, SoLuongTang INT NOT NULL, PRIMARY KEY (MaChuongTrinh,MaSach), CONSTRAINT fk_ctst_km FOREIGN KEY (MaChuongTrinh) REFERENCES CHUONGTRINHKHUYENMAI(MaChuongTrinh), CONSTRAINT fk_ctst_sach FOREIGN KEY (MaSach) REFERENCES SACH(MaSach)) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS YEUCAUTRASACH (MaYeuCau VARCHAR(30) PRIMARY KEY, MaDonHang VARCHAR(30) NOT NULL UNIQUE, MaNguoiDungKhach VARCHAR(20) NOT NULL, MaKhachHang VARCHAR(20) NOT NULL, LyDo VARCHAR(500) NOT NULL, LyDoTuChoi VARCHAR(500) NULL, TrangThai VARCHAR(30) NOT NULL DEFAULT 'CHO_TIEP_NHAN', NguoiXuLy VARCHAR(20) NULL, NgayGui DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, NgayCapNhat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY ix_yctrasach_customer (MaNguoiDungKhach,NgayGui), KEY ix_yctrasach_status (TrangThai)) ENGINE=InnoDB`);
  await ensureColumnExists('YEUCAUTRASACH','LyDoTuChoi','VARCHAR(500) NULL');
  await pool.query(`CREATE TABLE IF NOT EXISTS TINNHANHOTRO (MaTinNhan BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, MaNguoiDungKhach VARCHAR(20) NOT NULL, MaNguoiGui VARCHAR(20) NOT NULL, VaiTroNguoiGui VARCHAR(20) NOT NULL, NoiDung VARCHAR(1000) NOT NULL, NgayGui DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, DaDoc TINYINT NOT NULL DEFAULT 0, KEY ix_hotro_customer_time (MaNguoiDungKhach,NgayGui,MaTinNhan), KEY ix_hotro_unread (MaNguoiDungKhach,DaDoc)) ENGINE=InnoDB`);
  await ensureColumnExists('DANHSACHSACHGIAMGIA','MaKhachHang','VARCHAR(20) NULL');
  await ensureForeignKey('DANHSACHSACHGIAMGIA','fk_dsgg_kh','FOREIGN KEY (MaKhachHang) REFERENCES KHACHHANG(MaKhachHang)');
  await seedDemoUsers();
  await pool.query("UPDATE NGUOIDUNG SET VaiTro='manager', TrangThai=1, SoLanDangNhapSai=0, BiKhoaTuDong=0 WHERE LOWER(TaiKhoan)='manager' OR VaiTro='manager'");
  await seedDemoCustomerProgramsAtStartup();
  await sweepExpiredOnlineOrders();
  setInterval(sweepExpiredOnlineOrders, 60 * 1000).unref();
  app.listen(PORT, () => console.log(`BookNest đang chạy tại http://localhost:${PORT}`));
}
start().catch(error => {
  console.error('Không khởi động được BookNest. Hãy chạy database/booknest.sql và kiểm tra .env.', error);
  process.exit(1);
});
