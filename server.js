'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8mb' }));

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
  return value ? String(value).slice(0, 10) : null;
}
function safeState(state) {
  const copy = structuredClone(state || {});
  copy.currentUserId = null;
  if (Array.isArray(copy.users)) copy.users = copy.users.map(({ password, ...user }) => user);
  return copy;
}
function parseState(raw) {
  if (!raw) return null;
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}
function toMoney(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? Math.round(n) : 0;
}
function toInteger(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}
function uid(prefix) {
  return `${prefix}${Date.now().toString().slice(-8)}${crypto.randomInt(10, 99)}`;
}

async function seedDemoUsers() {
  const [[row]] = await pool.query('SELECT COUNT(*) AS total FROM NGUOIDUNG');
  if (Number(row.total) > 0) return;
  for (const user of DEMO_USERS) {
    const hash = await bcrypt.hash(user.password, 10);
    await pool.execute(
      `INSERT INTO NGUOIDUNG (MaNguoiDung, HoTen, TaiKhoan, MatKhauHash, VaiTro, MaKhachHang, TrangThai)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [user.id, user.name, user.username, hash, user.role, user.customerId || null]
    );
  }
}

async function requireAuth(req, res, next) {
  try {
    const token = parseCookies(req).booknest_session;
    if (!token) return sendError(res, 401, 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    const [rows] = await pool.execute(
      `SELECT u.MaNguoiDung, u.HoTen, u.TaiKhoan, u.VaiTro, u.MaKhachHang, u.TrangThai
       FROM PHIEN_DANGNHAP p JOIN NGUOIDUNG u ON u.MaNguoiDung = p.MaNguoiDung
       WHERE p.TokenHash = ? AND p.HetHan > NOW() AND u.TrangThai = 1 LIMIT 1`,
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
  const wanted = new Set();
  for (const user of users || []) {
    if (!user?.id || !user?.username || !user?.role || !user?.name) continue;
    wanted.add(String(user.id));
    const password = String(user.password || '');
    if (password) {
      if (password.length < 6) throw new Error(`Mật khẩu của tài khoản ${user.username} phải có ít nhất 6 ký tự.`);
      const hash = await bcrypt.hash(password, 10);
      await connection.execute(
        `INSERT INTO NGUOIDUNG (MaNguoiDung, HoTen, TaiKhoan, MatKhauHash, VaiTro, MaKhachHang, TrangThai)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE HoTen=VALUES(HoTen), TaiKhoan=VALUES(TaiKhoan), MatKhauHash=VALUES(MatKhauHash),
           VaiTro=VALUES(VaiTro), MaKhachHang=VALUES(MaKhachHang), TrangThai=VALUES(TrangThai)`,
        [user.id, user.name, user.username, hash, user.role, user.customerId || null, user.active === false ? 0 : 1]
      );
    } else {
      await connection.execute(
        `UPDATE NGUOIDUNG SET HoTen=?, TaiKhoan=?, VaiTro=?, MaKhachHang=?, TrangThai=? WHERE MaNguoiDung=?`,
        [user.name, user.username, user.role, user.customerId || null, user.active === false ? 0 : 1, user.id]
      );
    }
  }
  if (wanted.size) {
    const ids = [...wanted];
    await connection.query(`UPDATE NGUOIDUNG SET TrangThai=0 WHERE MaNguoiDung NOT IN (${ids.map(() => '?').join(',')})`, ids);
  }
}

async function insertRows(connection, table, columns, rows) {
  if (!rows.length) return;
  const one = `(${columns.map(() => '?').join(',')})`;
  const sql = `INSERT INTO ${table} (${columns.join(',')}) VALUES ${rows.map(() => one).join(',')}`;
  await connection.query(sql, rows.flat());
}

function reportData(state) {
  const month = /^\d{4}-\d{2}$/.test(state.baseMonth || '') ? state.baseMonth : new Date().toISOString().slice(0, 7);
  const [year, monthNumber] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = `${month}-31`;
  const moves = state.inventoryMoves || [];
  const books = state.books || [];
  const stock = books.map(book => {
    const before = moves.filter(m => m.bookId === book.id && String(m.date) < start).reduce((sum, m) => sum + toInteger(m.qty), 0);
    const inMonth = moves.filter(m => m.bookId === book.id && String(m.date).startsWith(month));
    const imported = inMonth.filter(m => m.type === 'import').reduce((sum,m)=>sum+Math.max(0,toInteger(m.qty)),0);
    const returned = inMonth.filter(m => m.type === 'return').reduce((sum,m)=>sum+Math.max(0,toInteger(m.qty)),0);
    const sold = inMonth.filter(m => ['sale','exchange','markdown'].includes(m.type)).reduce((sum,m)=>sum+Math.max(0,-toInteger(m.qty)),0);
    const opening = Math.max(0, toInteger(book.openingStock) + before);
    const closing = Math.max(0, opening + imported + returned - sold);
    return { id: `${year}${String(monthNumber).padStart(2,'0')}_${book.id}`, bookId: book.id, month: monthNumber, year,
      opening, imported, returned, sold, gift: 0, closing };
  });
  const debt = (state.customers || []).map(customer => {
    const beforeMoves = (state.debtMoves || []).filter(m => m.customerId === customer.id && String(m.date) < start);
    const monthMoves = (state.debtMoves || []).filter(m => m.customerId === customer.id && String(m.date).startsWith(month));
    const opening = Math.max(0, toMoney(customer.openingDebt) + beforeMoves.reduce((sum,m)=>sum+toMoney(m.amount),0));
    const sales = monthMoves.filter(m => m.type === 'creditSale' && toMoney(m.amount) > 0).reduce((sum,m)=>sum+toMoney(m.amount),0);
    const returnedOffsets = (state.returns || []).filter(r => r.customerId === customer.id && String(r.date).startsWith(month)).reduce((sum,r)=>sum+toMoney(r.offset),0);
    const receipts = (state.receipts || []).filter(r => r.customerId === customer.id && String(r.date).startsWith(month)).reduce((sum,r)=>sum+toMoney(r.amount),0);
    const closing = Math.max(0, opening + sales - receipts - returnedOffsets);
    return { id: `${year}${String(monthNumber).padStart(2,'0')}_${customer.id}`, customerId: customer.id, month: monthNumber, year,
      opening, sales, receipts, offsets: returnedOffsets, closing };
  });
  const monthlyInvoices = (state.invoices || []).filter(i => String(i.date).startsWith(month));
  const daily = new Map();
  for (const invoice of monthlyInvoices) {
    const key = dateOnly(invoice.date);
    const item = daily.get(key) || { count: 0, revenue: 0 };
    item.count += 1; item.revenue += toMoney(invoice.total); daily.set(key, item);
  }
  const totalRevenue = [...daily.values()].reduce((sum,item)=>sum+item.revenue,0);
  return { month, year, monthNumber, stock, debt, daily: [...daily.entries()], totalRevenue };
}

async function syncNormalizedTables(connection, state) {
  // Snapshot vẫn giữ toàn bộ trường mở rộng của giao diện; các bảng nghiệp vụ dưới đây
  // được đồng bộ để có thể truy vấn và đối chiếu trực tiếp bằng SQL.
  const deleteOrder = [
    'NHATKYKHO','NHATKYCONGNO','THANHTOAN_ONLINE','CHITIETDOANHTHUNGAY','BAOCAODOANHTHU','BAOCAOCONGNO','BAOCAOTONKHO',
    'CHITIETDANHSACHGIAMGIA','DANHSACHSACHGIAMGIA','CHITIETPHIEUTRASACH','PHIEUTRASACH',
    'PHIEUTHUTIEN','CHITIETHOADON','HOADON','CHITIETPHIEUNHAP','PHIEUNHAP','CHITIETTACGIA',
    'SACH','DAUSACH','THELOAI','TACGIA','NHAXUATBAN','CHUONGTRINHKHUYENMAI',
    'KHACHHANG','HANGTHE','NHACUNGCAP','THAMSO'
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
  await insertRows(connection, 'HANGTHE', ['MaHangThe','TenHangThe','MucGiamGia','SoTienGiamToiDa','PhiThangCoBan'], [
    ['HT001','Bạc',0.05,30000,toMoney(state.settings?.memberMonthlyFees?.[0] ?? 50000)],
    ['HT002','Vàng',0.10,80000,toMoney(state.settings?.memberMonthlyFees?.[1] ?? 100000)],
    ['HT003','Kim Cương',0.20,150000,toMoney(state.settings?.memberMonthlyFees?.[2] ?? 200000)]
  ]);
  await insertRows(connection, 'NHACUNGCAP', ['MaNhaCungCap','TenNhaCungCap'], (state.suppliers||[]).map(s=>[s.id,s.name]));

  const books = state.books || [];
  await insertRows(connection, 'DAUSACH', ['MaDauSach','TenDauSach','MaTheLoai'], books.map(b=>[
    b.id, b.name, categoryId.get(b.category) || categories[0]?.id || 'TL001'
  ]));
  await insertRows(connection, 'CHITIETTACGIA', ['MaDauSach','MaTacGia'], books.map(b=>[b.id, authorId.get(b.author) || authors[0]?.id || 'TG001']));
  await insertRows(connection, 'SACH', ['MaSach','MaDauSach','MaNhaXuatBan','SoLuongTon','DonGiaNhap','ViTriKe','AnhBia'], books.map(b=>[
    b.id,b.id,publisherId.get(b.publisher)||publishers[0]?.id||'NXB001',Math.max(0,toInteger(b.stock)),toMoney(b.costPrice),b.location||null,b.cover||null
  ]));

  const customers = state.customers || [];
  await insertRows(connection, 'KHACHHANG', ['MaKhachHang','TenKhachHang','DienThoai','Email','DiaChi','NgaySinh','TienNo','TongTienDaMua','MaTheTV','NgayLapThe','LoaiTheDangKy','MaHangThe','PhiDangKyThe','NgayHetHan'], customers.map(c=>[
    c.id,c.name,c.phone||'',c.email||null,c.address||null,dateOnly(c.birthDate),toMoney(c.debt),toMoney(c.totalSpent),
    c.membership?.id||null,c.membership?.start?dateTime(c.membership.start):null,c.membership?.duration==='year'?'Thẻ năm':(c.membership?'Thẻ tháng':null),
    c.membership?`HT00${Number(c.membership.tier)+1}`:null,c.membership?toMoney(c.membership.fee):null,c.membership?.expires||null
  ]));

  const promotions = state.promotions || [];
  await insertRows(connection, 'CHUONGTRINHKHUYENMAI', ['MaChuongTrinh','TenChuongTrinh','ThoiGianBatDau','ThoiGianKetThuc','GiaTriHoaDonToiThieu','GiaTriHoaDonToiDa','MucGiamGia','SoTienGiamToiDa','SoTienGiamGiaCoDinhTheoGiaTriHoaDon','TangKemSach','PhamViApDungJSON'], promotions.map(p=>[
    p.id,p.name,dateTime(p.start),dateTime(p.end),0,null,Number(p.discount||0)/100,null,null,0,JSON.stringify({condition:p.condition,allBooks:!!p.allBooks,bookIds:p.bookIds||[]})
  ]));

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
  await insertRows(connection, 'HOADON', ['MaHoaDon','NgayLap','MaKhachHang','MaChuongTrinh','TongTienHoaDon','SoTienGiamGia','SoTienThanhToan','SoTienConNo'], invoices.map(i=>[
    i.id,dateTime(i.date),i.customerId,null,toMoney(i.subtotal),toMoney(i.discount),toMoney(i.paid),toMoney(i.debt)
  ]));
  await insertRows(connection, 'CHITIETHOADON', ['MaHoaDon','MaSach','SoLuongBan','SoLuongTangKem','DonGiaBan','TiLeGiamGia','ThanhTien'], invoices.flatMap(i=>{
    const grouped = new Map();
    for (const item of (i.items||[])) {
      const entry = grouped.get(item.bookId) || { qty: 0, baseTotal: 0, netTotal: 0 };
      const qty = Math.max(0, toInteger(item.qty));
      entry.qty += qty;
      entry.baseTotal += qty * toMoney(item.basePrice||item.unitPrice);
      entry.netTotal += toMoney(item.total ?? (qty*toMoney(item.unitPrice)));
      grouped.set(item.bookId, entry);
    }
    return [...grouped.entries()].filter(([,v])=>v.qty>0).map(([bookId,v])=>[
      i.id,bookId,v.qty,0,Math.round(v.baseTotal/v.qty),v.baseTotal>0?Math.max(0,Math.min(1,1-v.netTotal/v.baseTotal)):0,v.netTotal
    ]);
  }));

  const receipts = state.receipts || [];
  await insertRows(connection, 'PHIEUTHUTIEN', ['MaPhieuThu','NgayThuTien','MaKhachHang','SoTienNoTruocThu','SoTienThu','SoTienNoSauThu'], receipts.map(r=>[
    r.id,dateTime(r.date),r.customerId,toMoney(r.debtBefore),toMoney(r.amount),toMoney(r.debtAfter)
  ]));

  const returns = state.returns || [];
  await insertRows(connection, 'PHIEUTRASACH', ['MaPhieuTra','MaKhachHang','NgayLap','MaHoaDonMua','LoaiNghiepVu','TongTienSachTra','GiaTriTraChapNhan','TienCanTruNo','TienThucTeChiTra'], returns.map(r=>[
    r.id,r.customerId,dateTime(r.date),r.invoiceId,r.kind||'return',toMoney(r.accepted)+toMoney(r.fee),toMoney(r.accepted),toMoney(r.offset),toMoney(r.cashRefund)
  ]));
  await insertRows(connection, 'CHITIETPHIEUTRASACH', ['MaPhieuTra','MaSach','SLTra','DonGia','TinhTrang','TiLePhiKhauTruHaoMon','ThanhTienTra'], returns.map(r=>{
    const invoice=invoices.find(i=>i.id===r.invoiceId);const item=invoice?.items?.find(it=>it.bookId===r.bookId);
    const unit=toMoney(item?.unitPrice);const base=unit*toInteger(r.qty);const rate=base>0?Math.min(1,Math.max(0,toMoney(r.fee)/base)):0;
    return [r.id,r.bookId,toInteger(r.qty),unit,r.condition==='worn'?'Trầy xước / hư hỏng nhẹ':'Bình thường',rate,toMoney(r.accepted)];
  }));

  const markdowns = state.markdowns || [];
  await insertRows(connection, 'DANHSACHSACHGIAMGIA', ['MaDanhSachGiamGia','NgayLap','LyDoGiamGia','TongSoTienGiamGia'], markdowns.map(m=>[
    m.id,dateTime(m.date),m.reason||'Sách hư hỏng',toMoney(m.total)
  ]));
  await insertRows(connection, 'CHITIETDANHSACHGIAMGIA', ['MaDanhSachGiamGia','MaSach','SLSachGiamGia','TinhTrang','TiLeGiamGia','DonGiaBan','ThanhTien'], markdowns.map(m=>[
    m.id,m.bookId,toInteger(m.qty),`${toInteger(m.damage)}% hư hỏng`,Number(m.discountRate||0)/100,toMoney(m.final/(1-(Number(m.discountRate||0)/100))||m.final),toMoney(m.total)
  ]));

  const settings = state.settings || {};
  await insertRows(connection, 'THAMSO', ['TenThamSo','GiaTri'], Object.entries(settings).map(([key,value])=>[key,typeof value==='object'?JSON.stringify(value):String(value)]));

  const reports=reportData(state);
  await insertRows(connection, 'BAOCAOTONKHO', ['MaBaoCaoTonKho','MaSach','Thang','Nam','TonDau','PhatSinhNhap','PhatSinhTra','PhatSinhBan','PhatSinhXuatTangKemKhuyenMai','TonCuoi'], reports.stock.map(r=>[
    r.id,r.bookId,r.month,r.year,r.opening,r.imported,r.returned,r.sold,r.gift,r.closing
  ]));
  await insertRows(connection, 'BAOCAOCONGNO', ['MaBaoCaoCongNo','MaKhachHang','Thang','Nam','NoDau','PhatSinhBanChiu','PhatSinhThuTien','PhatSinhCanTruNo','NoCuoi'], reports.debt.map(r=>[
    r.id,r.customerId,r.month,r.year,r.opening,r.sales,r.receipts,r.offsets,r.closing
  ]));
  const reportId=`BC${reports.year}${String(reports.monthNumber).padStart(2,'0')}`;
  await insertRows(connection, 'BAOCAODOANHTHU', ['MaBaoCaoDoanhThu','Thang','Nam','TongDoanhThuThang'], [[reportId,reports.monthNumber,reports.year,reports.totalRevenue]]);
  await insertRows(connection, 'CHITIETDOANHTHUNGAY', ['MaBaoCaoDoanhThu','Ngay','SoLuongHoaDon','DoanhThu','TyLe'], reports.daily.map(([day,item])=>[
    reportId,day,item.count,item.revenue,reports.totalRevenue>0?item.revenue/reports.totalRevenue:0
  ]));

  await insertRows(connection, 'THANHTOAN_ONLINE', ['MaThanhToan','MaHoaDon','SoTien','PhuongThuc','TrangThai','NgayThanhToan','GhiChu'], (state.payments||[]).map(p=>[
    p.id,p.invoiceId,toMoney(p.amount),'SANDBOX',p.status||'THANH_CONG',dateTime(p.date),'Mô phỏng nội bộ; không thu tiền thật'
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

    const token = crypto.randomBytes(32).toString('hex');
    const expiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await connection.execute('DELETE FROM PHIEN_DANGNHAP WHERE HetHan <= NOW()');
    await connection.execute(
      'INSERT INTO PHIEN_DANGNHAP (TokenHash, MaNguoiDung, HetHan) VALUES (?, ?, ?)',
      [tokenHash(token), userId, expiry]
    );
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
    if (!user || Number(user.TrangThai) !== 1 || !(await bcrypt.compare(password, user.MatKhauHash))) {
      return sendError(res, 401, user && Number(user.TrangThai) !== 1 ? 'Tài khoản đã bị khóa. Vui lòng liên hệ Quản lý.' : 'Tên đăng nhập hoặc mật khẩu không chính xác.');
    }
    const token = crypto.randomBytes(32).toString('hex');
    const expiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await pool.execute('DELETE FROM PHIEN_DANGNHAP WHERE HetHan <= NOW()');
    await pool.execute('INSERT INTO PHIEN_DANGNHAP (TokenHash, MaNguoiDung, HetHan) VALUES (?, ?, ?)', [tokenHash(token), user.MaNguoiDung, expiry]);
    res.setHeader('Set-Cookie', sessionCookie(token));
    res.json({ user: { id: user.MaNguoiDung, name: user.HoTen, username: user.TaiKhoan, role: user.VaiTro, customerId: user.MaKhachHang } });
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
    const state = rows.length ? parseState(rows[0].StateJson) : null;
    res.json({ state });
  } catch (error) { next(error); }
});

app.put('/api/state', requireAuth, async (req, res, next) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || !Array.isArray(body.books) || !Array.isArray(body.customers) || !Array.isArray(body.users)) {
    return sendError(res, 400, 'Dữ liệu gửi lên không đúng cấu trúc BookNest.');
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [previousRows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    const previous = previousRows.length ? parseState(previousRows[0].StateJson) : null;
    if (req.user.VaiTro !== 'manager' && previous) {
      const oldUsers = JSON.stringify(previous.users || []);
      const newUsers = JSON.stringify((body.users || []).map(({password, ...u})=>u));
      if (oldUsers !== newUsers) throw Object.assign(new Error('Chỉ Quản lý được thay đổi tài khoản người dùng.'), { statusCode: 403 });
    }
    body.currentUserId = req.user.MaNguoiDung;
    body.role = req.user.VaiTro;
    body.payments = Array.isArray(body.payments) ? body.payments : [];
    const incomingUsers = body.users;
    body.users = body.users.map(({password, ...user})=>user);
    const stored = safeState(body);
    // Upsert tai khoan truoc khi dong bo cac bang nghiep vu.
    await upsertUsers(connection, incomingUsers);
    await connection.execute(
      `INSERT INTO BOOKNEST_STATE (Id, StateJson) VALUES (1, ?)
       ON DUPLICATE KEY UPDATE StateJson=VALUES(StateJson)`, [JSON.stringify(stored)]
    );
    await syncNormalizedTables(connection, stored);
    await connection.commit();
    res.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (error) {
    await connection.rollback().catch(()=>{});
    next(error);
  } finally { connection.release(); }
});

app.post('/api/chatbot', requireAuth, async (req, res) => {
  const question = String(req.body?.question || '').trim().toLocaleLowerCase('vi-VN');
  if (!question) return sendError(res, 400, 'Vui lòng nhập câu hỏi.');
  const [rows] = await pool.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1');
  const state = rows.length ? parseState(rows[0].StateJson) : {};
  const settings = state.settings || {};
  let answer = 'Mình chưa tìm thấy câu trả lời phù hợp trong hướng dẫn BookNest. Bạn có thể hỏi về nhập sách, bán sách, thu nợ, đổi trả, thẻ thành viên, khuyến mãi, tra cứu hoặc báo cáo.';
  if (question.includes('nhập') || question.includes('phiếu nhập')) {
    answer = `Vào “Phiếu nhập sách” → chọn ngày và nhà cung cấp → thêm từng đầu sách. Theo QĐ1, mỗi đầu sách nhập ít nhất ${settings.minImportQty ?? 150} quyển và tồn trước khi nhập phải nhỏ hơn ${settings.maxStockBeforeImport ?? 300} quyển. Nhấn “Lưu phiếu nhập” để tăng tồn kho.`;
  } else if (question.includes('bán') || question.includes('hóa đơn') || question.includes('hoa don')) {
    answer = `Vào “Bán sách” → chọn khách hàng và sách → nhập số lượng, tiền khách thanh toán. Giá bán bằng ${Math.round(Number(settings.salePriceFactor || 1.05)*100)}% giá nhập; tồn sau bán phải còn ít nhất ${settings.minStockAfterSale ?? 20} quyển. Công nợ tối đa là ${Number(settings.maxDebt ?? 1000000).toLocaleString('vi-VN')} đồng.`;
  } else if (question.includes('thu nợ') || question.includes('công nợ') || question.includes('cong no') || question.includes('thu tiền')) {
    answer = `Vào “Thu tiền nợ” → chọn khách hàng → nhập số tiền nhận. Khi QĐ3 đang sử dụng, số tiền thu không được vượt quá dư nợ hiện tại.`;
  } else if (question.includes('đổi') || question.includes('trả') || question.includes('doi') || question.includes('tra')) {
    answer = `Vào “Đổi / Trả sách” → chọn hóa đơn mua → chọn sách và số lượng. Thời hạn hiện tại là ${settings.returnDays ?? 7} ngày. Sách trầy xước/hư hỏng nhẹ bị khấu trừ ${settings.wearFeeRate ?? 10}%. Tiền hoàn ưu tiên cấn trừ nợ trước.`;
  } else if (question.includes('thành viên') || question.includes('thẻ')) {
    answer = `Vào “Thẻ thành viên” → chọn khách hàng, hạng và thời hạn thẻ. Mức giảm và phí lấy từ mục “Quy định hệ thống”. Thẻ chỉ áp dụng ưu đãi khi còn hạn.`;
  } else if (question.includes('khuyến mãi')) {
    answer = 'Vào “Khuyến mãi” → nhập tên, thời gian, điều kiện và mức giảm. Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.';
  } else if (question.includes('giảm giá') || question.includes('hư hỏng')) {
    answer = `Vào “Sách giảm giá” → chọn đầu sách, số lượng và mức độ hư hỏng. Hư hỏng từ 50% trở lên giảm ${settings.damagedAtLeast50Discount ?? 60}%, dưới 50% giảm ${settings.damagedBelow50Discount ?? 30}%.`;
  } else if (question.includes('báo cáo') || question.includes('doanh thu') || question.includes('tồn kho')) {
    answer = 'Trong nhóm “Báo cáo & Hệ thống”, chọn Báo cáo tồn kho, công nợ hoặc doanh thu. Chọn tháng cần xem; có thể in hoặc xuất CSV.';
  } else if (question.includes('quy định')) {
    answer = 'Mở “Quy định hệ thống” để thay đổi các tham số nhập sách, bán sách, thu tiền nợ, đổi/trả, thẻ thành viên và sách giảm giá.';
  }
  res.json({ answer, source: 'BookNest database settings and built-in operation guide' });
});

app.post('/api/payments/demo', requireAuth, async (req, res, next) => {
  const invoiceId = String(req.body?.invoiceId || '');
  if (!invoiceId) return sendError(res, 400, 'Thiếu mã hóa đơn.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [stateRows] = await connection.execute('SELECT StateJson FROM BOOKNEST_STATE WHERE Id=1 FOR UPDATE');
    if (!stateRows.length) throw Object.assign(new Error('Chưa có dữ liệu nhà sách trong cơ sở dữ liệu.'), {statusCode:404});
    const state = parseState(stateRows[0].StateJson);
    const invoice = (state.invoices || []).find(item=>item.id===invoiceId);
    if (!invoice) throw Object.assign(new Error('Không tìm thấy hóa đơn.'), {statusCode:404});
    if (req.user.VaiTro === 'customer' && req.user.MaKhachHang !== invoice.customerId) throw Object.assign(new Error('Bạn không có quyền thanh toán hóa đơn của khách hàng khác.'), {statusCode:403});
    if (!['manager','cashier','customer'].includes(req.user.VaiTro)) throw Object.assign(new Error('Vai trò hiện tại không được thanh toán hóa đơn.'), {statusCode:403});
    if (toMoney(invoice.debt) <= 0) throw Object.assign(new Error('Hóa đơn này không còn công nợ.'), {statusCode:409});
    const amount = toMoney(invoice.debt);
    const customer = (state.customers || []).find(c=>c.id===invoice.customerId);
    if (!customer) throw Object.assign(new Error('Không tìm thấy khách hàng của hóa đơn.'), {statusCode:404});
    const payment = { id: uid('PAY'), invoiceId, amount, method: 'SANDBOX', status: 'THANH_CONG', date: new Date().toISOString().slice(0,19) };
    invoice.paid = toMoney(invoice.paid) + amount;
    invoice.debt = 0;
    customer.debt = Math.max(0, toMoney(customer.debt) - amount);
    state.payments = state.payments || [];
    state.payments.push(payment);
    state.receipts = state.receipts || [];
    const receipt = { id: uid('PT'), date: payment.date.slice(0,10), customerId: customer.id, amount, debtBefore: toMoney(customer.debt)+amount, debtAfter: toMoney(customer.debt), method: 'SANDBOX' };
    state.receipts.push(receipt);
    state.debtMoves = state.debtMoves || [];
    state.debtMoves.push({date:receipt.date,customerId:customer.id,amount:-amount,type:'receipt',ref:payment.id});
    state.currentUserId = req.user.MaNguoiDung;
    state.role = req.user.VaiTro;
    const stored = safeState(state);
    await connection.execute('UPDATE BOOKNEST_STATE SET StateJson=? WHERE Id=1', [JSON.stringify(stored)]);
    await syncNormalizedTables(connection, stored);
    await connection.commit();
    res.json({ ok: true, payment, state: { ...stored, currentUserId: req.user.MaNguoiDung, role: req.user.VaiTro } });
  } catch (error) {
    await connection.rollback().catch(()=>{});
    next(error);
  } finally { connection.release(); }
});

// Chỉ công khai các tệp frontend cần thiết. Không phục vụ server.js, .env,
// package.json, file SQL hoặc tài liệu nội bộ qua static hosting.
app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));
app.get('/index.html', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));
app.get('/styles.css', (req, res) => res.sendFile(path.join(ROOT, 'styles.css')));
app.get('/app.js', (req, res) => res.sendFile(path.join(ROOT, 'app.js')));
app.get('/data/seed-data.js', (req, res) => res.sendFile(path.join(ROOT, 'data', 'seed-data.js')));
app.use('/assets', express.static(path.join(ROOT, 'assets'), { fallthrough: false, maxAge: '7d' }));
app.get('*', (req,res)=>res.sendFile(path.join(ROOT,'index.html')));
app.use((error, req, res, next) => {
  console.error(error);
  const status = Number(error.statusCode || 500);
  const message = status >= 500 ? 'Máy chủ gặp lỗi. Kiểm tra cấu hình MySQL và nhật ký máy chủ.' : error.message;
  res.status(status).json({ message });
});

async function start() {
  await pool.query('SELECT 1');
  await seedDemoUsers();
  app.listen(PORT, () => console.log(`BookNest đang chạy tại http://localhost:${PORT}`));
}
start().catch(error => {
  console.error('Không khởi động được BookNest. Hãy chạy database/booknest.sql và kiểm tra .env.', error);
  process.exit(1);
});
