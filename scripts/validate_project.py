from pathlib import Path
import json
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
REQUIRED_FILES = [
    'index.html', 'styles.css', 'app.js', 'server.js', 'records.js', 'package.json',
    '.env.example', 'TEST_CASES.md', 'DEPLOY_RENDER_TIDB.md', 'database/booknest.sql', 'database/HUONG_DAN_CSDL.md',
    'data/seed-data.js', 'assets/logo.png',
    'docs/reference/Stored Procedure.pdf', 'docs/reference/Trigger.docx',
]
missing = [name for name in REQUIRED_FILES if not (ROOT / name).is_file()]
if missing:
    raise SystemExit('Missing required files: ' + ', '.join(missing))

# Đọc toàn bộ dữ liệu seed và kiểm tra đường dẫn ảnh của từng sách.
seed_text = (ROOT / 'data/seed-data.js').read_text(encoding='utf-8')
seed = json.loads(seed_text.split('=', 1)[1].strip().rstrip(';'))
books = seed.get('books', [])
covers = list((ROOT / 'assets/covers').glob('*.webp'))
missing_covers = [b.get('cover') for b in books if not (ROOT / b.get('cover', '')).is_file()]
if len(books) < 50 or len(covers) < 50 or missing_covers:
    raise SystemExit(f'Book/cover check failed: books={len(books)}, covers={len(covers)}, missing={missing_covers}')

# Đối chiếu đúng 23 bảng nghiệp vụ trong mục 4.3 của tài liệu Word.
word_tables = {
    'PHIEUNHAP', 'CHITIETPHIEUNHAP', 'DAUSACH', 'CHITIETTACGIA', 'SACH',
    'THELOAI', 'TACGIA', 'NHAXUATBAN', 'THAMSO', 'HOADON', 'CHITIETHOADON',
    'KHACHHANG', 'PHIEUTHUTIEN', 'PHIEUTRASACH', 'CHITIETPHIEUTRASACH',
    'HANGTHE', 'CHUONGTRINHKHUYENMAI', 'DANHSACHSACHGIAMGIA',
    'CHITIETDANHSACHGIAMGIA', 'BAOCAOTONKHO', 'BAOCAOCONGNO',
    'BAOCAODOANHTHU', 'CHITIETDOANHTHUNGAY',
}
support_tables = {
    'NHACUNGCAP', 'NGUOIDUNG', 'BOOKNEST_STATE', 'PHIEN_DANGNHAP',
    'THANHTOAN_ONLINE', 'NHATKYKHO', 'NHATKYCONGNO', 'BOOKNEST_USER_STATE',
    'DONHANG', 'CHITIETDONHANG', 'THANHTOAN', 'CHITIETSACHTANG',
}
sql = (ROOT / 'database/booknest.sql').read_text(encoding='utf-8')
created = {name.upper() for name in re.findall(
    r'CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([A-Z_]+)', sql, re.I
)}
missing_word = sorted(word_tables - created)
missing_support = sorted(support_tables - created)
extra = sorted(created - word_tables - support_tables)
if missing_word or missing_support or extra:
    raise SystemExit(
        f'SQL table mismatch: missing Word={missing_word}; '
        f'missing support={missing_support}; unexpected={extra}'
    )

# Kiểm tra tài nguyên HTML cục bộ được tham chiếu có tồn tại.
html = (ROOT / 'index.html').read_text(encoding='utf-8')
local_refs = re.findall(r'(?:src|href)=["\']([^"\']+)["\']', html, flags=re.I)
missing_refs = []
for ref in local_refs:
    if ref.startswith(('http://', 'https://', '//', '#', 'data:', 'tel:', 'mailto:')):
        continue
    target = (ROOT / ref.split('?', 1)[0].split('#', 1)[0])
    if not target.is_file():
        missing_refs.append(ref)
if missing_refs:
    raise SystemExit('Missing local HTML resources: ' + ', '.join(missing_refs))

# Kiểm tra các ràng buộc quan trọng đã được nối vào frontend/backend/SQL.
app_source = (ROOT / 'app.js').read_text(encoding='utf-8')
server_source = (ROOT / 'server.js').read_text(encoding='utf-8')

# Lấy danh sách quyền trực tiếp từ mã hiện tại để tránh so khớp chuỗi cũ quá cứng.
def js_array_values(pattern, source):
    match = re.search(pattern, source, flags=re.S)
    if not match:
        return set()
    return set(re.findall(r"['\"]([^'\"]+)['\"]", match.group(1)))

customer_gate_pages = js_array_values(
    r"if\s*\(state\.role\s*===\s*'customer'\)\s*return\s*\[([^\]]+)\]\.includes\(page\)",
    app_source,
)
customer_default_pages = js_array_values(
    r"state\.rolePermissions\.customer\s*=\s*\[([^\]]+)\]",
    app_source,
)
director_default_pages = js_array_values(
    r"const\s+defaultPagePermissions\s*=\s*\{[\s\S]*?\bdirector:\[([^\]]*)\]",
    app_source,
)
order_access_roles = js_array_values(
    r"if\s*\(page\s*===\s*'orders'\)\s*return\s*\[([^\]]+)\]\.includes\(state\.role\)",
    app_source,
)

required_contracts = {
    'customer pages allow own profile, book lookup, cart, whole-order returns and support':
        {'lookupBooks','lookupCustomers','cart','customerReturns','customerPromotions','customerMarkdowns','supportInbox','notifications'}.issubset(customer_gate_pages)
        and {'lookupBooks','lookupCustomers','cart','customerReturns','customerPromotions','customerMarkdowns','supportInbox','notifications'}.issubset(customer_default_pages)
        and "state.customers = state.customers.filter(item => item.id === ownId)" in server_source
        and "state.invoices = (state.invoices || []).filter(item => item.customerId === ownId)" in server_source
        and "if(req.user.VaiTro==='customer') customerUserId=req.user.MaNguoiDung" in server_source,
    'per-account notification filtering in frontend':
        'n.recipientUserId===userId' in app_source,
    'promotion form states QĐ6 total-invoice scope':
        'không chọn lọc theo từng đầu sách' in app_source,
    'backend validates BM6 invoice bounds and exclusive discount mode':
        'function validatePromotionRecords' in server_source and "p.discountType === 'percent'" in server_source and "p.discountType === 'fixed'" in server_source,
    'backend scopes notification/cart persistence by user ID':
        'BOOKNEST_USER_STATE' in server_source and 'recipientUserId === user.MaNguoiDung' in server_source,
    'online checkout only accepts customer role':
        "req.user.VaiTro !== 'customer'" in server_source and "app.post('/api/customer/checkout'" in server_source,
    'online amount due is separate from customer credit debt':
        'PhaiTra' in server_source and 'SoTienChoThanhToan' in server_source and "order.paymentMethod==='TRUC_TUYEN'" in server_source,
    'gift quantities persist to CHITIETHOADON and reduce stock reports':
        'SoLuongTangKem' in server_source and "move.type === 'gift'" in server_source,
    'historical monthly reports are rebuilt from current invoice state':
        'function reportData(state)' in server_source and 'syncNormalizedTables(connection, stored)' in server_source,
    'return offsets separated from cash debt receipts in UI logic':
        "type:'returnOffset'" in app_source and "type:'receipt'" in app_source,
    'BM6 SQL contains no book-range field':
        'PhamViApDungJSON' not in sql and 'GiaTriHoaDonToiThieu' in sql and 'GiaTriHoaDonToiDa' in sql and 'TangKemSach' in sql,
    'backend validates operational state transitions and stock-ledger consistency':
        'function validateStateTransition' in server_source and 'Nhật ký nhập/xuất kho không khớp giao dịch' in server_source,
    'cashier can edit customer contact profile while server protects financial fields':
        "'edit-customer':['manager','cashier']" in app_source and "if (action === 'edit-customer') return ['manager','cashier'].includes(state.role)" in app_source and "const allowedProfileFields = ['name','phone','email','address','birthDate']" in server_source and "Thu ngân không được xóa hồ sơ khách hàng." in server_source and "không khớp giao dịch phát sinh." in server_source,
    'director is read-only for reports/history and support, while every role can access the support area':
        {'notifications','lookupBooks','lookupCustomers','lookupInvoices','reportStock','reportDebt','reportRevenue','stockHistory','returnHistory','supportInbox'}.issubset(director_default_pages)
        and 'orders' not in director_default_pages
        and {'manager','cashier','warehouse'}.issubset(order_access_roles)
        and 'director' not in order_access_roles
        and "if (page === 'supportInbox') return true" in app_source
        and "const readOnly=state.role==='director'" in app_source
        and "if(form){form.hidden=state.role==='director'" in app_source
        and 'data-action=\"print\"' in app_source
        and "req.user.VaiTro==='director'" in server_source
        and "/api/support/conversations" in server_source
        and "/api/support/messages" in server_source
        and "Giám đốc có quyền xem hộp thư hỗ trợ nhưng không gửi hoặc sửa dữ liệu." in server_source,

    'all export and history pages expose print actions':
        all(token in app_source for token in [
            "printButton('In báo cáo')", "printButton('In nhật ký nhập xuất kho')",
            "printButton('In lịch sử')", "printButton('In danh sách đơn hàng')"
        ]),
    'support page checkbox is permanently visible and enabled in permission defaults':
        "key==='supportInbox'" in app_source
        and "(luôn bật)" in app_source
        and "if (page === 'supportInbox') return true" in app_source
        and 'supportInbox' in customer_default_pages
        and "if(!checkedPages.includes('supportInbox'))checkedPages.push('supportInbox')" in app_source,
    'cashier customer edit checkbox is visible and mandatory':
        "requiredCashierEdit=cashierRequiredActions.includes(actionKey)&&selectedPermissionRole==='cashier'" in app_source and "const cashierRequiredActions = ['add-customer','edit-customer']" in app_source and "state.actionPermissions[action] = [...new Set([...(state.actionPermissions[action] || []), 'manager', 'cashier'])]" in app_source,
    'customer profile explicitly displays customer phone and emergency hotline':
        'Điện thoại khách hàng' in app_source and 'Hotline nhà sách' in app_source and 'tel:123456789' in app_source,
    'warehouse, cashier, manager, director and customer can open support chat':
        "if (page === 'supportInbox') return true" in app_source and "else customerUserId=String(req.query.customerUserId||'')" in server_source and "else customerUserId=String(req.body?.customerUserId||'')" in server_source,
    'customer can re-open pending online orders from their cart':
        'create-online-payment' in app_source and 'query-online-payment' in app_source and 'Đơn hàng của tôi' in app_source,
    'customer cancels only before store confirmation and staff can cancel paid pending orders for refund':
        "['CHO_XAC_NHAN','CHO_THANH_TOAN'].includes(order.status)" in server_source and \
        "'DA_HUY':['CHO_XAC_NHAN','CHO_THANH_TOAN','DA_XAC_NHAN','DANG_CHUAN_BI']" in server_source and \
        "if(order.paymentStatus==='THANH_CONG') order.paymentStatus='CAN_HOAN'" in server_source and \
        'Hủy đơn / cần hoàn tiền' in app_source,
    'three-step order status and customer cancel gate':
        all(token in server_source for token in ["'DA_XAC_NHAN':['CHO_XAC_NHAN']", "'DANG_CHUAN_BI':['DA_XAC_NHAN']", "'DANG_GIAO':['DANG_CHUAN_BI']", "'HOAN_THANH':['DANG_GIAO']"]) and "['CHO_XAC_NHAN','CHO_THANH_TOAN'].includes(order.status)" in server_source and 'order-progress' in app_source,
    'ZaloPay signed callback and server query are implemented':
        "app.post('/api/zalopay/callback'" in server_source and 'safeHexEqual' in server_source and "app.post('/api/orders/:id/query-payment'" in server_source and 'api/payments/demo' in server_source,
    "expired order response reloads the current customer personal mailbox":
        'buildClientState(connection,stored,{MaNguoiDung:userId,VaiTro:\'customer\',MaKhachHang:customerId})' in server_source,
    'notifications are distributed to personal role mailboxes':
        'async function notifyRole' in server_source and 'BOOKNEST_USER_STATE' in server_source and 'recipientUserId === user.MaNguoiDung' in server_source,
    'one customer profile maps to one active login identity in SQL':
        'uq_nguoidung_khachhang (MaKhachHang)' in sql and 'fk_nguoidung_khachhang' in sql,
    'customer return request applies to a delivered whole order only':
        "data-action=\"request-whole-order-return\"" in app_source and "order.status!=='HOAN_THANH'" in server_source and "Hóa đơn đã có giao dịch trả từng phần; không thể mở yêu cầu trả toàn bộ đơn." in server_source,
    'return deadline follows the QD14 setting in customer UI, BM4 and backend request validation':
        'const returnWindowDays = () => Number(state.settings?.returnDays ?? 7)' in app_source and 'returnDays:v.returnDays' in app_source and 'const returnDays = toInteger(setting.returnDays ?? 7);' in server_source and 'const returnDays=toInteger(state.settings?.returnDays ?? 7);' in server_source,
    'customer return flow selects invoice, confirms request and shows each processing stage':
        all(token in app_source for token in ['openWholeOrderReturnModal','submit-whole-order-return','Đã nhận yêu cầu – đang xem xét','Đã xác nhận – đang xử lý','Yêu cầu trả sách đã hoàn tất']),
    'cashier return actions depend on pending/accepted status and backend prevents repeated decisions':
        all(token in app_source for token in ["item.status==='CHO_TIEP_NHAN'",'data-action="return-request-accept"','data-action="return-request-reject"','data-action="return-request-complete"']) and "if(['DA_TIEP_NHAN','TU_CHOI'].includes(target)&&request.TrangThai!=='CHO_TIEP_NHAN')" in server_source,
    'return request notifications include customer and invoice details and are sent to cashier':
        'requestMessage=`Khách hàng ${customerLabel}' in server_source and "notifyRole(connection,'cashier',requestMessage,'warning')" in server_source,
    'all displayed emergency hotline links use the requested spaced phone format':
        html.count('123 456 789') >= 3 and 'href="tel:123456789"' in html and '123 456 789</a>' in app_source,
    'report print controls trigger the browser print dialog':
        "else if(action==='print')window.print();" in app_source and all(token in app_source for token in ["printButton('In báo cáo')","printButton('In nhật ký nhập xuất kho')","printButton('In lịch sử')"]),
    'support reply form uses delegated submit handling for dynamically rendered inbox':
        "e.target?.id==='support-reply-form'" in app_source and "addEventListener('submit'" in app_source and 'const supportReplyForm=document.getElementById' not in app_source,
    'only manager can add, edit or delete books (QD8) and stock is never edited directly':
        "'edit-book':['manager']," in app_source and 'if (managerOnlyBookActions.includes(action)) return false;' in app_source and 'addBook: manager, editBook: manager, deleteBook: manager,' in server_source and "Tồn kho chỉ thay đổi qua phiếu nhập, hóa đơn bán hoặc trả sách." in app_source and "if (warehouse && String(current.id)!==String(id))" in server_source,
    'reports, BM3 and BM4 expose print actions':
        all(token in app_source for token in ["pageHeading('Báo cáo tồn kho'", "pageHeading('Báo cáo công nợ'", "pageHeading('Báo cáo doanh thu'", "data-action=\"print\"", 'In phiếu thu', 'In phiếu trả']),
    'online payment QR encodes order id and amount and is visibly demo when not configured':
        'BOOKNEST-DEMO|ORDER=${order.id}|AMOUNT=${amount}' in server_source and 'QRCode.toDataURL' in server_source and 'QR DEMO' in app_source and 'paymentProvider' in app_source,
    'support widget and emergency hotline are present for all logged-in roles':
        'chat-mode-support' in html and 'tel:123456789' in html and 'Hỗ trợ khẩn cấp' in html and 'data-action=\"open-chat\"' in html and "'supportInbox'" in app_source,
}
failed_contracts = [name for name, passed in required_contracts.items() if not passed]
if failed_contracts:
    raise SystemExit('Business contract checks failed: ' + '; '.join(failed_contracts))

# Xác nhận tính năng đặt trước và localStorage đã được gỡ khỏi mã đang chạy.
checked_files = [
    ROOT / 'app.js', ROOT / 'server.js', ROOT / 'index.html',
    ROOT / 'styles.css', ROOT / 'README_VI.md', ROOT / 'START_HERE.txt',
]
patterns = [r'preorder', r'đặt\s*sách\s*trước', r'localStorage']
found = []
for path in checked_files:
    content = path.read_text(encoding='utf-8', errors='replace')
    for pattern in patterns:
        if re.search(pattern, content, flags=re.I):
            found.append(f'{path.relative_to(ROOT)}: {pattern}')
if found:
    raise SystemExit('Removed feature/browser persistence reference remains: ' + '; '.join(found))

# .env.example chỉ chứa giá trị mẫu. File .env là cấu hình riêng từng máy (có mật khẩu thật) nên không bắt buộc có.
env_text = (ROOT / '.env.example').read_text(encoding='utf-8')
if not re.search(r'^DB_PASSWORD=YOUR_MYSQL_PASSWORD$', env_text, flags=re.M):
    raise SystemExit('.env.example must keep the safe YOUR_MYSQL_PASSWORD placeholder.')
if 'DB_HOST=' not in env_text or 'DB_DATABASE=' not in env_text:
    raise SystemExit('.env.example is missing database configuration keys.')
if not re.search(r'^\.env$', (ROOT / '.gitignore').read_text(encoding='utf-8'), flags=re.M):
    raise SystemExit('.gitignore must exclude .env.')
local_env = ROOT / '.env'
env_has_secret = local_env.exists() and not re.search(r'^DB_PASSWORD=(YOUR_MYSQL_PASSWORD)?\s*$', local_env.read_text(encoding='utf-8'), flags=re.M)

for rel in ['app.js', 'server.js', 'data/seed-data.js']:
    result = subprocess.run(['node', '--check', str(ROOT / rel)], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit(f'Node syntax error in {rel}: {result.stderr}')

print('STATIC VALIDATION: PASS')
print(f'- Demo books: {len(books)}; WebP covers: {len(covers)}; every book cover path resolves.')
print(f'- SQL schema: {len(word_tables)} Word-domain tables + {len(support_tables)} support tables = {len(created)}.')
print('- Local HTML resources: PASS.')
print('- Frontend/backend/seed JavaScript syntax: PASS.')
print(f'- Business contract checks: PASS ({len(required_contracts)} invariants).')
print('- Preorder feature and localStorage references removed from runtime/project guides.')
print('- .env.example has placeholders only; .gitignore excludes .env from GitHub.')
if env_has_secret:
    print('WARNING: .env contains a real database password. Remove .env before zipping or submitting the project.')
print('NOTE: Static checks do not execute MySQL queries or prove runtime workflows. Test on MySQL 8 before demo.')
