/* BookNest - giao diện quản lý nhà sách kết nối Node.js API và MySQL. */
'use strict';

const todayISO = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const money = n => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(n || 0));
const num = n => new Intl.NumberFormat('vi-VN').format(Number(n || 0));
const localISO = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// Nhận ngày (2026-12-28), ngày giờ địa phương (2026-12-28T10:00:00) hoặc mốc UTC của máy chủ (…Z).
const dateVN = v => {
  if(!v)return '—';
  const raw=String(v);
  const date=raw.endsWith('Z')?new Date(raw):new Date(`${raw.slice(0,10)}T00:00:00`);
  return Number.isNaN(date.getTime())?'—':date.toLocaleDateString('vi-VN');
};
const dateTimeVN = v => {
  const date=new Date(v);
  return v&&!Number.isNaN(date.getTime())?`${localISO(date)} ${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`:'';
};
const uid = prefix => `${prefix}${Date.now().toString().slice(-7)}${Math.floor(Math.random()*90+10)}`;
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const addDays = (date, days) => { const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate()+Number(days)); return localISO(d); };
const addMonths = (date, months) => { const d = new Date(`${date}T00:00:00`), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth()+Number(months)); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth()+1, 0).getDate())); return localISO(d); };
const monthStart = value => `${value}-01`;
const inMonth = (date, ym) => String(date || '').startsWith(ym);
// QĐ14 cho đổi thời hạn trả sách; trần giảm của thẻ và ngưỡng hư hỏng là số cố định theo QĐ5, QĐ7.
const returnWindowDays = () => Number(state.settings?.returnDays ?? 7);
const memberCapOf = tier => Number(state.settings?.memberCaps?.[tier] ?? [30000,80000,150000][tier] ?? 0);
const memberFeeOf = tier => Number(state.settings?.memberMonthlyFees?.[tier] ?? [50000,100000,200000][tier] ?? 0);
const damageThresholdPercent = () => Math.round(Number(state.settings?.damageThreshold ?? 0.5)*100);
// So trùng không phân biệt chữ hoa/thường và khoảng trắng thừa (cùng quy tắc với máy chủ).
const cleanText = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/g,' ');
const uniqueText = value => cleanText(value).toLocaleLowerCase('vi');
// Mỗi sách chỉ được có một dòng trên cùng một phiếu.
function requireSingleLines(rows){
  const repeated=rows.find((row,index)=>row.bookId&&rows.findIndex(item=>item.bookId===row.bookId)!==index);
  if(repeated)throw new Error(`Sách “${bookById(repeated.bookId)?.name||repeated.bookId}” đã có ở dòng trên. Hãy tăng số lượng ở dòng đó và xóa dòng lặp.`);
}
const daysSinceDate = date => {
  const source = String(date || '').slice(0, 10);
  const start = Date.parse(`${source}T00:00:00Z`);
  const today = Date.parse(`${todayISO()}T00:00:00Z`);
  return Number.isFinite(start) && Number.isFinite(today) ? Math.floor((today - start) / 86400000) : NaN;
};

const seedState = () => {
  const inventoryMoves = [
    {date:'2026-11-06',bookId:'S001',qty:-2,type:'sale',ref:'HD0001'},
    {date:'2026-11-10',bookId:'S002',qty:10,type:'import',ref:'PN0001'},
    {date:'2026-11-15',bookId:'S002',qty:-11,type:'sale',ref:'HD0002'},
    {date:'2026-11-12',bookId:'S006',qty:-1,type:'sale',ref:'HD0003'}
  ];
  const books = (window.BOOKNEST_SEED?.books || []).map(book => {
    const net = inventoryMoves.filter(move => move.bookId === book.id).reduce((sum, move) => sum + move.qty, 0);
    return {...book, openingStock: book.stock - net};
  });
  const makeReferences=(key,prefix)=>[...new Set(books.map(book=>book[key]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi')).map((name,index)=>({id:`${prefix}${String(index+1).padStart(3,'0')}`,name}));
  const bookReferences={authors:makeReferences('author','TG'),categories:makeReferences('category','TL'),publishers:makeReferences('publisher','NXB')};
  return {
    page:'dashboard', role:'manager', currentUserId:null, baseMonth:todayISO().slice(0,7),
    ui:{lookupBookPage:1,lookupBookQuery:'',catalogPage:1},
    settings:{
      minImportQty:150, maxStockBeforeImport:300, maxDebt:1000000, minStockAfterSale:20, salePriceFactor:1.05,
      useDebtCollectionRule:true, returnDays:7, wearFeeRate:10, minStockAfterExchange:20,
      memberDiscounts:[5,10,20], memberMonthlyFees:[50000,100000,200000], memberCaps:[30000,80000,150000], annualFeeDiscount:10, memberMinInvoice:200000,
      damageThreshold:0.5, damagedAtLeast50Discount:60, damagedBelow50Discount:30, maxMarkdownQty:50
    },
    suppliers:structuredClone(window.BOOKNEST_SEED?.suppliers || []),
    bookReferences,
    books,
    customers:structuredClone(window.BOOKNEST_SEED?.customers || []),
    users:structuredClone(window.BOOKNEST_SEED?.users || []),
    inventoryMoves,
    debtMoves:[
      {date:'2026-11-06',customerId:'KH001',amount:36500,type:'creditSale',ref:'HD0001'},
      {date:'2026-11-12',customerId:'KH003',amount:92400,type:'creditSale',ref:'HD0003'}
    ],
    invoices:[
      {id:'HD0001',date:'2026-11-06',customerId:'KH001',items:[{bookId:'S001',qty:2,unitPrice:68250,discountRate:0,returnedQty:0}],subtotal:136500,discount:0,total:136500,paid:100000,debt:36500},
      {id:'HD0002',date:'2026-11-15',customerId:'KH002',items:[{bookId:'S002',qty:11,unitPrice:78750,discountRate:0,returnedQty:0}],subtotal:866250,discount:0,total:866250,paid:866250,debt:0},
      {id:'HD0003',date:'2026-11-12',customerId:'KH003',items:[{bookId:'S006',qty:1,unitPrice:92400,discountRate:0,returnedQty:0}],subtotal:92400,discount:0,total:92400,paid:0,debt:92400}
    ],
    importReceipts:[{id:'PN0001',date:'2026-11-10',supplierId:'NCC002',items:[{bookId:'S002',qty:10,unitCost:75000}],total:750000}],
    receipts:[], returns:[], memberships:[],
    promotions:[{id:'KM001',name:'Tuần lễ sách tháng 11',start:'2026-11-01',end:'2026-11-30',minInvoice:0,maxInvoice:null,discountType:'percent',discountRate:5,discountCap:50000,fixedDiscount:null,giftBook:false}],
    markdowns:[], payments:[],
    notifications:[], cart:[], orders:[], orderPayments:[]
  };
};

let state = seedState();
state.settings = state.settings || {};
state.settings.returnDays = state.settings.returnDays ?? 7;
state.notifications = state.notifications || [];
state.cart = state.cart || [];
state.orders = state.orders || [];
state.orderPayments = state.orderPayments || [];
let backendReady = false;
let saveQueue = Promise.resolve();
state.ui = state.ui || {lookupBookPage:1,lookupBookQuery:'',catalogPage:1};
state.ui.catalogPage = state.ui.catalogPage || 1;
state.suppliers = (state.suppliers || []).map((supplier,index) => typeof supplier === 'string' ? {id:`NCC${String(index+1).padStart(3,'0')}`,name:supplier} : supplier);
const deriveBookReferences=(field,prefix)=>[...new Set((state.books||[]).map(book=>book[field]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi')).map((name,index)=>({id:`${prefix}${String(index+1).padStart(3,'0')}`,name}));
state.bookReferences=state.bookReferences||{authors:deriveBookReferences('author','TG'),categories:deriveBookReferences('category','TL'),publishers:deriveBookReferences('publisher','NXB')};
state.bookReferences.authors ||= deriveBookReferences('author','TG');
state.bookReferences.categories ||= deriveBookReferences('category','TL');
state.bookReferences.publishers ||= deriveBookReferences('publisher','NXB');
state.customers = (state.customers || []).map(c => ({...c,birthDate:c.birthDate || ''}));
state.books = (state.books || []).map((book,index) => ({...book,cover:book.cover ?? `assets/covers/book-${String(index+1).padStart(3,'0')}.webp`}));
state.users = (state.users || []).map(user => ({...user,active:user.active !== false}));
state.payments = state.payments || [];
state.notifications = state.notifications || [];
state.cart = state.cart || [];
state.promotions = (state.promotions || []).map(p => { const normalized = p.discountType ? {...p} : ({...p, minInvoice:Number(p.minInvoice||0), maxInvoice:p.maxInvoice??null, discountType:'percent', discountRate:Number(p.discount||0), discountCap:Number(p.discountCap||0), fixedDiscount:null, giftBook:Boolean(p.giftBook)}); delete normalized.allBooks; delete normalized.bookIds; delete normalized.condition; delete normalized.scope; return normalized; });
const expiredOrderChecks = new Set();
if (state.settings.damagedAtLeast50Discount === 30 && state.settings.damagedBelow50Discount === 60) {
  state.settings.damagedAtLeast50Discount = 60;
  state.settings.damagedBelow50Discount = 30;
}

const activeUser = () => state.users.find(user => user.id === state.currentUserId && user.active) || null;
const currentCustomer = () => {
  const user = activeUser();
  return user?.customerId ? customerById(user.customerId) : null;
};
const BOOKS_PER_PAGE = 10;
let lookupBookQuery = state.ui.lookupBookQuery || '';
let lookupBookPage = Number(state.ui.lookupBookPage || 1);
let catalogQuery='';
let catalogPage=Number(state.ui.catalogPage||1);
let customerLookupPage=1;
let customerLookupId='',customerLookupName='',customerLookupPhone='';
const CUSTOMERS_PER_PAGE=10;
const customerSearchIndex=new WeakMap();
let invoiceLookupPage=1;
let invoiceLookupId='',invoiceLookupName='',invoiceLookupPhone='';
const INVOICES_PER_PAGE=10;
// Bộ lọc của các màn hình tra cứu; giữ giá trị khi chuyển trang, xóa khi đổi tài khoản.
const lookupFilters={};
function resetLookup(){
  Object.keys(lookupFilters).forEach(key=>delete lookupFilters[key]);
  lookupBookQuery='';state.ui.lookupBookQuery='';lookupBookPage=1;
  customerLookupId='';customerLookupName='';customerLookupPhone='';customerLookupPage=1;
  invoiceLookupId='';invoiceLookupName='';invoiceLookupPhone='';invoiceLookupPage=1;
  Object.keys(recordPages).forEach(type=>{recordPages[type]=1;});
}
const lookupInput=(key,label,type='text',placeholder='')=>`<div class="field"><label for="lookup-${key}">${label}</label><input id="lookup-${key}" type="${type}" data-lookup="${key}" value="${escapeHTML(lookupFilters[key]||'')}" placeholder="${placeholder}" /></div>`;
const lookupSelect=(key,label,options)=>`<div class="field"><label for="lookup-${key}">${label}</label><select id="lookup-${key}" data-lookup="${key}">${options.map(([value,text])=>`<option value="${escapeHTML(value)}" ${value===(lookupFilters[key]||'')?'selected':''}>${escapeHTML(text)}</option>`).join('')}</select></div>`;
const clearLookupButton='<div class="field lookup-filter-action"><label>&nbsp;</label><button type="button" class="btn btn-secondary" data-action="clear-lookup">Xóa bộ lọc</button></div>';
const containsText=(value,query)=>!query||foldText(value).includes(foldText(query));
const inLookupDates=(date,prefix)=>{const day=String(date||'').slice(0,10),from=lookupFilters[`${prefix}From`],to=lookupFilters[`${prefix}To`];return (!from||day>=from)&&(!to||day<=to);};
const lookupDateNotice=prefix=>lookupFilters[`${prefix}From`]&&lookupFilters[`${prefix}To`]&&lookupFilters[`${prefix}From`]>lookupFilters[`${prefix}To`]?'<div class="notice warning">“Từ ngày” phải trước hoặc bằng “Đến ngày”.</div>':'';
const itemsContain=(items,query)=>!query||(items||[]).some(item=>containsText(`${item.bookId} ${bookById(item.bookId)?.name||''}`,query));

const pageMeta = {
  dashboard:['Tổng quan','Theo dõi nhanh hoạt động nhà sách và các công việc thường dùng.','home'],
  notifications:['Thông báo','Thông báo riêng của tài khoản đang đăng nhập.','bell'],
  orders:['Đơn đặt hàng trực tuyến','Xác nhận, chuẩn bị và cập nhật quá trình giao hàng.','truck'],
  catalog:['Danh mục sách','Quản lý thông tin đầu sách, giá nhập, tồn kho và vị trí kệ.','book-open'],
  bookData:['Dữ liệu sách','Quản lý danh mục tác giả, thể loại và nhà xuất bản.','package'],
  import:['Phiếu nhập sách','Nhập sách từ nhà cung cấp và cập nhật tồn kho.','package'],
  sales:['Hóa đơn bán sách','Tạo hóa đơn, tính giá bán, ưu đãi, tiền khách trả và công nợ.','shopping-cart'],
  receipt:['Thu tiền nợ','Ghi nhận khoản khách thanh toán và cập nhật số nợ còn lại.','wallet'],
  returns:['Trả sách','Kiểm tra hóa đơn gốc, thời hạn và tính số tiền hoàn trả.','repeat'],
  members:['Thẻ thành viên','Đăng ký thẻ tháng hoặc thẻ năm và mức ưu đãi.','star'],
  promotions:['Chương trình khuyến mãi','Thiết lập điều kiện theo tổng giá trị hóa đơn và hình thức giảm giá.','gift'],
  cart:['Giỏ hàng','Xem sách đã chọn và đặt mua trực tuyến trong tài khoản của bạn.','shopping-cart'],
  customerPromotions:['Chương trình khuyến mãi','Các chương trình khuyến mãi theo tổng giá trị hóa đơn.','gift'],
  customerMarkdowns:['Sách giảm giá','Sách hư hỏng được nhà sách bán giảm giá.','tag'],
  customerReturns:['Trả hàng','Gửi yêu cầu trả toàn bộ đơn hàng đã giao thành công.','repeat'],
  markdown:['Sách giảm giá','Lập danh sách sách hư hỏng cần bán giảm giá.','tag'],
  lookupBooks:['Tra cứu sách','Tìm theo tên sách, thể loại, tác giả hoặc nhà xuất bản.','search'],
  lookupCustomers:['Tra cứu khách hàng','Xem hồ sơ, công nợ và lịch sử mua hàng.','user'],
  lookupInvoices:['Tra cứu hóa đơn','Tìm hóa đơn theo mã hóa đơn, tên hoặc số điện thoại khách hàng.','receipt'],
  reportStock:['Báo cáo tồn kho','Tổng hợp tồn đầu, nhập, bán và tồn cuối theo tháng.','warehouse'],
  reportDebt:['Báo cáo công nợ','Theo dõi nợ đầu, bán chịu, thu tiền và nợ cuối.','receipt'],
  reportRevenue:['Báo cáo doanh thu','Xem doanh thu từng ngày hoặc từng sách trong tháng.','chart'],
  users:['Người dùng & phân quyền','Quản lý tài khoản theo các vai trò trong báo cáo.','users'],
  stockHistory:['Nhật ký nhập xuất kho','Theo dõi các lần nhập, bán, trả sách và điều chỉnh tồn kho.','warehouse'],
  returnHistory:['Lịch sử trả sách','Theo dõi các yêu cầu và phiếu trả sách đã xử lý.','repeat'],
  supportInbox:['Hộp thư hỗ trợ','Tiếp nhận và phản hồi tin nhắn của khách hàng.','message-circle'],
  settings:['Thay đổi quy định','Cập nhật các tham số nghiệp vụ của nhà sách.','settings']
};
const iconPaths = {
  home:'<path d="m3 10 9-7 9 7"/><path d="M5 9v12h14V9M9 21v-7h6v7"/>',
  'book-open':'<path d="M12 7v14"/><path d="M3 18V5a2 2 0 0 1 2-2h3a4 4 0 0 1 4 4 4 4 0 0 1 4-4h3a2 2 0 0 1 2 2v13"/><path d="M3 18h5a4 4 0 0 1 4 3 4 4 0 0 1 4-3h5"/>',
  package:'<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 8 9 5 9-5M3 8v9l9 5 9-5V8M12 13v9"/>',
  'shopping-cart':'<circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/><path d="M2 3h2l2.5 12.5a2 2 0 0 0 2 1.5h9.7a2 2 0 0 0 2-1.6L22 8H5"/>',
  wallet:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M16 15h2"/>',
  repeat:'<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
  star:'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z"/>',
  gift:'<rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M2 12h20M12 8H7.5a2.5 2.5 0 1 1 2.5-2.5V8Zm0 0h4.5A2.5 2.5 0 1 0 14 5.5V8Z"/>',
  tag:'<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  calendar:'<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  warehouse:'<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10Z"/><path d="M9 21v-7h6v7M3 10h18"/>',
  receipt:'<path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3Z"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  chart:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6M23 11h-6"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>' ,
  'message-circle':'<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>',
  truck:'<path d="M2 5h12v11H2zM14 9h4l4 4v3h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1a2 2 0 1 1-2.8 2.8l-.1-.1a2 2 0 0 0-3.4 1.4v.3a2 2 0 1 1-4 0v-.2A2 2 0 0 0 5.8 17l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a2 2 0 0 0-1.4-3.4h-.3a2 2 0 1 1 0-4h.2A2 2 0 0 0 3 4.2l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a2 2 0 0 0 3.4-1.4v-.3a2 2 0 1 1 4 0v.2A2 2 0 0 0 16.6 1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a2 2 0 0 0 1.4 3.4h.3a2 2 0 1 1 0 4h-.2a2 2 0 0 0-1.5 3.8Z"/>',
};
const svgIcon=name=>`<svg class="nav-icon-svg" viewBox="0 0 24 24" aria-hidden="true">${iconPaths[name]||iconPaths['book-open']}</svg>`;
const navGroups = [
  {label:'',items:[['dashboard','Tổng quan'],['notifications','Thông báo']]},
  {label:'ĐƠN HÀNG',items:[['orders','Đơn đặt hàng trực tuyến']]},
  {label:'LƯU TRỮ',items:[['catalog','Danh mục sách'],['bookData','Dữ liệu sách'],['import','Phiếu nhập sách'],['sales','Bán sách'],['receipt','Thu tiền nợ'],['returns','Trả sách'],['members','Thẻ thành viên'],['promotions','Khuyến mãi'],['markdown','Sách giảm giá'],['users','Người dùng'],['settings','Quy định hệ thống']]},
  {label:'TRA CỨU',items:[['lookupBooks','Tra cứu sách'],['lookupCustomers','Tra cứu khách hàng'],['lookupInvoices','Tra cứu hóa đơn'],['cart','Giỏ hàng'],['customerReturns','Trả hàng'],['customerPromotions','Chương trình khuyến mãi'],['customerMarkdowns','Sách giảm giá']]},
  {label:'KẾT XUẤT',items:[['reportStock','Báo cáo tồn kho'],['reportDebt','Báo cáo công nợ'],['reportRevenue','Báo cáo doanh thu'],['stockHistory','Nhật ký nhập xuất kho'],['returnHistory','Lịch sử trả sách']]},
  {label:'HỖ TRỢ',items:[['supportInbox','Hộp thư hỗ trợ']]}
];
const defaultPagePermissions = {
  manager:Object.keys(pageMeta),
  warehouse:['dashboard','notifications','catalog','import','markdown','orders','lookupBooks','lookupCustomers','reportStock','reportDebt','stockHistory','supportInbox'],
  cashier:['dashboard','notifications','sales','receipt','returns','members','orders','lookupBooks','lookupCustomers','lookupInvoices','supportInbox'],
  customer:['notifications','lookupBooks','lookupCustomers','cart','customerReturns','customerPromotions','customerMarkdowns','supportInbox'],
  director:['notifications','lookupBooks','lookupCustomers','lookupInvoices','reportStock','reportDebt','reportRevenue','stockHistory','returnHistory','supportInbox']
};
// QĐ8: chỉ Quản lý được thêm, sửa, xóa danh mục sách; không cấp lại cho bộ phận khác.
const managerOnlyBookActions = ['add-book','edit-book','delete-book'];
const cashierRequiredActions = ['add-customer','edit-customer'];
const defaultActionPermissions = {
  'add-book':['manager'],'edit-book':['manager'],'delete-book':['manager'],
  'add-book-reference':['manager'],'edit-book-reference':['manager'],'delete-book-reference':['manager'],
  'add-customer':['manager','cashier'],'edit-customer':['manager','cashier'],'delete-customer':['manager'],
  'edit-own-profile':['customer'],
  'edit-invoice':['manager','cashier'],
  'edit-record':['manager','warehouse','cashier'],'delete-record':['manager','warehouse','cashier'],
};
const actionLabels = {
  'add-book':'Thêm đầu sách',
  'edit-book':'Sửa thông tin đầu sách',
  'delete-book':'Xóa đầu sách',
  'add-book-reference':'Thêm dữ liệu sách (Tác giả / Thể loại / NXB)',
  'edit-book-reference':'Sửa dữ liệu sách',
  'delete-book-reference':'Xóa dữ liệu sách',
  'add-customer':'Thêm khách hàng mới',
  'edit-customer':'Sửa thông tin khách hàng (địa chỉ, SĐT, email...)',
  'delete-customer':'Xóa hồ sơ khách hàng',
  'edit-own-profile':'Khách hàng tự sửa thông tin cá nhân của mình',
  'edit-invoice':'Sửa hóa đơn đã lập',
  'edit-record':'Sửa phiếu đã lập (nhập, thu, trả, thẻ, sách giảm giá) và nhà cung cấp',
  'delete-record':'Xóa phiếu, hóa đơn đã lập và nhà cung cấp',
};
const builtInRoleNames={manager:'Quản lý (Admin)',warehouse:'Thủ kho',cashier:'Thu ngân',customer:'Khách hàng',director:'Giám đốc · Chỉ xem'};
const getAllRoles = () => ({...builtInRoleNames, ...(state.customRoles || {})});
const getRoleName = role => getAllRoles()[role] || role;
const getEditableRoles = () => Object.keys(getAllRoles()).filter(r => !['manager','customer'].includes(r));
let selectedPermissionRole = 'cashier';

function ensurePermissionState(){
  state.customRoles = (state.customRoles && typeof state.customRoles === 'object') ? state.customRoles : {};
  state.rolePermissions = (state.rolePermissions && typeof state.rolePermissions === 'object') ? state.rolePermissions : structuredClone(defaultPagePermissions);
  state.actionPermissions = (state.actionPermissions && typeof state.actionPermissions === 'object') ? state.actionPermissions : structuredClone(defaultActionPermissions);
  Object.keys(defaultPagePermissions).forEach(role => {
    if (!Array.isArray(state.rolePermissions[role])) state.rolePermissions[role] = [...defaultPagePermissions[role]];
    if (role !== 'director' && role !== 'customer' && !state.rolePermissions[role].includes('dashboard')) state.rolePermissions[role].unshift('dashboard');
  });
  Object.keys(state.customRoles).forEach(role => {
    if (!Array.isArray(state.rolePermissions[role])) state.rolePermissions[role] = ['dashboard','notifications'];
    if (role !== 'director' && role !== 'customer' && !state.rolePermissions[role].includes('dashboard')) state.rolePermissions[role].unshift('dashboard');
  });
  state.rolePermissions.manager = Object.keys(pageMeta);
  state.rolePermissions.customer = ['lookupBooks','lookupCustomers','cart','customerReturns','customerPromotions','customerMarkdowns','notifications','supportInbox'];
  state.rolePermissions.warehouse = [...new Set([...(state.rolePermissions.warehouse||[]),'catalog','reportStock','reportDebt','supportInbox','markdown'])];
  state.rolePermissions.cashier = [...new Set([...(state.rolePermissions.cashier||[]),'supportInbox'])];
  state.rolePermissions.director = [...defaultPagePermissions.director];
  Object.keys(state.customRoles).forEach(role => { state.rolePermissions[role] = [...new Set([...(state.rolePermissions[role]||[]),'supportInbox'])]; });
  managerOnlyBookActions.forEach(action => { state.actionPermissions[action] = ['manager']; });
  Object.keys(defaultActionPermissions).forEach(action => {
    if (!Array.isArray(state.actionPermissions[action])) state.actionPermissions[action] = [...defaultActionPermissions[action]];
    if (action !== 'edit-own-profile' && !state.actionPermissions[action].includes('manager')) state.actionPermissions[action].unshift('manager');
  });
  // Thu ngân luôn được thêm khách mới (khi bán hàng) và sửa thông tin liên hệ, kể cả khi cấu hình đã lưu là bản cũ.
  cashierRequiredActions.forEach(action => { state.actionPermissions[action] = [...new Set([...(state.actionPermissions[action] || []), 'manager', 'cashier'])]; });
}
ensurePermissionState();

const isAdmin = () => state.role === 'manager';
const can = page => {
  // Giỏ hàng và mua trực tuyến là luồng riêng của tài khoản khách hàng.
  if (['cart','customerReturns'].includes(page)) return state.role === 'customer';
  // Thu ngân xem cùng danh sách với khách để tư vấn, không có nút mua.
  if (['customerPromotions','customerMarkdowns'].includes(page)) return ['customer','cashier'].includes(state.role);
  if (page === 'supportInbox') return true;
  if (page === 'orders') return ['manager','cashier','warehouse'].includes(state.role);
  if (isAdmin()) return true;
  // QĐ6: chương trình khuyến mãi theo tổng hóa đơn chỉ do Quản lý lập.
  if (['users','promotions'].includes(page)) return false;
  if (state.role === 'customer') return ['lookupBooks','lookupCustomers','cart','customerReturns','customerPromotions','customerMarkdowns','supportInbox','notifications'].includes(page);
  if (state.role === 'director' && !defaultPagePermissions.director.includes(page)) return false;
  return (state.rolePermissions?.[state.role] || []).includes(page);
};
const canPerform = action => {
  if (isAdmin()) return true;
  const adminOnly = ['toggle-user','edit-user','delete-user','select-perm-role','reset-permissions','delete-custom-role','edit-custom-role','reset-demo','backup-data','restore-data'];
  if (adminOnly.includes(action)) return false;
  if (managerOnlyBookActions.includes(action)) return false;
  if (action === 'logout') return true;
  // Bộ phận tự tạo dùng đúng các quyền thao tác Quản lý đã tích; máy chủ kiểm tra lại cùng cấu hình này.
  if (Object.hasOwn(state.customRoles||{},state.role) && Object.hasOwn(actionLabels,action)) return (state.actionPermissions?.[action]||[]).includes(state.role);
  if (action === 'edit-customer') return ['manager','cashier'].includes(state.role);
  if (['add-import-line','calculate-import'].includes(action)) return can('import');
  if (['add-sale-line','calculate-sale'].includes(action)) return can('sales');
  if (action === 'calculate-return') return can('returns');
  if (action === 'remove-line') return can('import') || can('sales') || can('markdown');
  const allowed = state.actionPermissions?.[action];
  if (Array.isArray(allowed)) return allowed.includes(state.role);
  return !['director','customer'].includes(state.role);
};
const canEditCustomer = id => {
  if (isAdmin()) return true;
  if (state.role === 'customer') {
    return Boolean(id) && activeUser()?.customerId === id && (canPerform('edit-own-profile') || canPerform('edit-customer'));
  }
  return canPerform('edit-customer');
};
const canManageBooks = () => canPerform('add-book') || canPerform('edit-book');
const canAddCustomer = () => canPerform('add-customer');

// ===== Đồng bộ với máy chủ =====
// serverState là bản dữ liệu máy chủ xác nhận gần nhất. Khi lưu, máy chủ trả về trạng thái chính thức;
// nếu người khác vừa thay đổi dữ liệu, phần mình sửa được gộp vào bản mới rồi gửi lại.
let serverState = null;
const VIEW_KEYS = ['page','ui','baseMonth'];
const SERVER_ONLY_KEYS = new Set([...VIEW_KEYS,'role','currentUserId','revision','notifications','orders','orderPayments','returnRequests']);
const DELTA_KEYS = new Set(['stock','debt','totalSpent']);
const sameValue = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function mergeRows(base,mine,fresh){
  const baseById=new Map(base.map(item=>[item.id,item])),mineById=new Map(mine.map(item=>[item.id,item])),freshIds=new Set(fresh.map(item=>item.id));
  const rows=[];
  for(const item of fresh){
    if(baseById.has(item.id)&&!mineById.has(item.id))continue;
    rows.push(baseById.has(item.id)?mergeValue('',baseById.get(item.id),mineById.get(item.id),item):item);
  }
  for(const item of mine)if(!baseById.has(item.id)&&!freshIds.has(item.id))rows.push(item);
  return rows;
}
// Nhật ký kho/công nợ không có mã dòng: áp dụng đúng các dòng mình đã thêm hoặc bỏ.
function mergeLedger(base,mine,fresh){
  const count=rows=>rows.reduce((map,row)=>{const key=JSON.stringify(row);map.set(key,(map.get(key)||0)+1);return map;},new Map());
  const baseCount=count(base),mineCount=count(mine),removed=new Map();
  for(const [key,total] of baseCount){const gone=total-(mineCount.get(key)||0);if(gone>0)removed.set(key,gone);}
  const kept=fresh.filter(row=>{const key=JSON.stringify(row),left=removed.get(key)||0;if(!left)return true;removed.set(key,left-1);return false;});
  const seen=new Map(),added=mine.filter(row=>{const key=JSON.stringify(row);seen.set(key,(seen.get(key)||0)+1);return seen.get(key)>(baseCount.get(key)||0);});
  return [...kept,...added];
}
function mergeValue(key,base,mine,fresh){
  if(sameValue(base,mine))return fresh;
  if(sameValue(base,fresh))return mine;
  if(DELTA_KEYS.has(key)&&[base,mine,fresh].every(value=>typeof value==='number'))return fresh+mine-base;
  if([base,mine,fresh].every(Array.isArray)){
    if(['inventoryMoves','debtMoves'].includes(key))return mergeLedger(base,mine,fresh);
    if([...base,...mine,...fresh].every(item=>isPlainObject(item)&&item.id))return mergeRows(base,mine,fresh);
    return mine;
  }
  if([base,mine,fresh].every(isPlainObject)){
    const merged={...fresh};
    for(const name of new Set([...Object.keys(base),...Object.keys(mine)])){
      const value=mergeValue(name,base[name],mine[name],fresh[name]);
      if(value===undefined)delete merged[name];else merged[name]=value;
    }
    return merged;
  }
  return mine;
}
function mergeState(base,mine,fresh){
  const strip=source=>Object.fromEntries(Object.entries(source).filter(([key])=>!SERVER_ONLY_KEYS.has(key)));
  const merged={...fresh,...mergeValue('',strip(base),strip(mine),strip(fresh))};
  for(const key of VIEW_KEYS)merged[key]=mine[key];
  const known=new Set([...(base.notifications||[]),...(fresh.notifications||[])].map(item=>String(item.id)));
  merged.notifications=[...(mine.notifications||[]).filter(item=>item.local&&!known.has(String(item.id))),...(fresh.notifications||[])];
  return merged;
}
function rememberPage(){
  try{sessionStorage.setItem('booknest_page',state.page||'');}catch{}
}
// Nhận trạng thái chính thức của máy chủ, giữ nguyên trang và bộ lọc người dùng đang xem.
function applyServerState(incoming){
  const view=Object.fromEntries(VIEW_KEYS.map(key=>[key,state[key]]));
  state=structuredClone(incoming);
  Object.assign(state,view);
  state.page=state.page||'dashboard';
  state.ui=state.ui||{lookupBookPage:1,lookupBookQuery:'',catalogPage:1};
  state.baseMonth=state.baseMonth||todayISO().slice(0,7);
  for(const key of ['books','customers','users','invoices','receipts','returns','memberships','importReceipts','markdowns','promotions','suppliers','inventoryMoves','debtMoves','payments','orders','orderPayments','returnRequests','notifications','cart'])if(!Array.isArray(state[key]))state[key]=[];
  state.settings=state.settings||seedState().settings;state.settings.returnDays=state.settings.returnDays??7;
  if(!state.bookReferences&&state.role!=='customer'&&state.role!=='director')state.bookReferences={authors:deriveBookReferences('author','TG'),categories:deriveBookReferences('category','TL'),publishers:deriveBookReferences('publisher','NXB')};
  ensurePermissionState();
  serverState=structuredClone(state);
}
async function fetchServerState(){
  const response=await fetch('/api/state',{credentials:'same-origin'});
  if(!response.ok)throw new Error('Không tải được dữ liệu từ máy chủ.');
  return (await response.json()).state;
}
// Gộp thay đổi chưa lưu (so với base) lên bản mới của máy chủ.
function rebaseOnServer(base,incoming){
  const pending=state;
  applyServerState(incoming);
  state=mergeState(base,pending,state);
}
async function pushState(){
  if(!backendReady)return;
  for(let attempt=0;attempt<4;attempt++){
    const snapshot=structuredClone(state);
    if(serverState&&sameValue(serverState,{...snapshot,...Object.fromEntries(VIEW_KEYS.map(key=>[key,serverState[key]]))}))return;
    let failure='Không thể kết nối máy chủ. Thay đổi chưa được lưu.';
    try{
      const body={...snapshot,revision:serverState?.revision||0};
      for(const key of [...VIEW_KEYS,'orders','orderPayments','returnRequests'])delete body[key];
      const response=await fetch('/api/state',{method:'PUT',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});
      const data=await response.json().catch(()=>({}));
      if(response.ok){rebaseOnServer(snapshot,data.state);return;}
      if(response.status===409&&data.code==='STALE_STATE'&&data.state){rebaseOnServer(serverState,data.state);continue;}
      failure=data.message||'Không thể lưu dữ liệu lên máy chủ.';
    }catch(error){console.error(error);}
    // Máy chủ từ chối: bỏ đúng phần vừa gửi để màn hình không hiển thị dữ liệu chưa được lưu.
    if(serverState){
      state=mergeState(snapshot,state,structuredClone(serverState));
      try{const latest=await fetchServerState();if(latest)rebaseOnServer(serverState,latest);}catch(error){console.error(error);}
    }
    throw new Error(failure);
  }
  if(serverState)state={...structuredClone(serverState),...Object.fromEntries(VIEW_KEYS.map(key=>[key,state[key]]))};
  throw new Error('Dữ liệu đang được nhiều người cập nhật cùng lúc. Vui lòng thử lại.');
}
// Trả về Promise: chỉ báo thành công sau khi máy chủ đã lưu; bị từ chối thì ném lỗi cho nơi gọi hiển thị.
const save = () => {
  const result=saveQueue.then(pushState);
  saveQueue=result.catch(()=>{});
  return result;
};
const bookById = id => state.books.find(b=>b.id===id);
const customerById = id => state.customers.find(c=>c.id===id);
const activeMembership = c => c?.membership && c.membership.expires >= todayISO() ? c.membership : null;
const availableStock = b => Math.max(0, Number(b?.stock||0)-Number(b?.reserved||0));
// Số lượng khách đặt online được: máy chủ yêu cầu còn đủ tồn tối thiểu sau khi giữ chỗ.
const orderableStock = b => Math.max(0, availableStock(b)-Number(state.settings.minStockAfterSale??20));
// Đầu sách mới thêm chưa có giá; giá được cập nhật khi lập phiếu nhập đầu tiên.
const priceText = value => Number(value)>0?money(value):'Chưa có giá';
const sellingPrice = b => Number.isFinite(Number(b?.salePrice)) ? Number(b.salePrice) : Math.round(Number(b?.costPrice||0)*Number(state.settings.salePriceFactor||1.05));
const memberDiscount = c => activeMembership(c)?.discount || 0;
// Khuyến mãi (lấy chương trình giảm nhiều nhất) và thẻ thành viên được trừ cùng lúc, cả hai tính trên tạm tính.
function calculateInvoiceDiscount(subtotal, customer, date=todayISO()){
  const amount=Number(subtotal||0);let best={amount:0,memberDiscount:0,rate:0,source:'',promotionId:null,giftBook:false};
  const promotions=(state.promotions||[]).filter(p=>String(p.start||'').slice(0,10)<=date&&String(p.end||'').slice(0,10)>=date&&amount>=Number(p.minInvoice||0)&&(p.maxInvoice===null||p.maxInvoice===undefined||amount<=Number(p.maxInvoice)));
  for(const p of promotions){const value=p.discountType==='fixed'?Number(p.fixedDiscount||0):Math.min(amount,Math.round(amount*Number(p.discountRate??p.discount??0)/100),Number(p.discountCap||0)>0?Number(p.discountCap):amount);const reduction=Math.max(0,Math.min(amount,Math.round(value)));if(reduction>best.amount||(reduction===best.amount&&reduction===0&&Boolean(p.giftBook)&&!best.giftBook))best={amount:reduction,memberDiscount:0,rate:amount?reduction/amount*100:0,source:p.name,promotionId:p.id,giftBook:Boolean(p.giftBook)};}
  const day=String(date).slice(0,10),card=customer?.membership;const membership=card&&String(card.expires).slice(0,10)>=day&&(!card.start||String(card.start).slice(0,10)<=day)?card:null;if(membership&&amount>=Number(state.settings.memberMinInvoice??200000)){const cap=Number(membership.cap||memberCapOf(Number(membership.tier)||0));const reduction=Math.min(amount-best.amount,Math.round(amount*Number(membership.discount||0)/100),cap||amount),whole=best.amount+reduction;best={...best,amount:whole,memberDiscount:reduction,rate:amount?whole/amount*100:0};}
  return best;
}
// Tách mức giảm của hóa đơn, đơn hàng thành phần khuyến mãi và phần thẻ. Phiếu cũ chỉ có một trong hai.
const discountParts=sale=>{const member=Number(sale.memberDiscount??(sale.promotionId?0:sale.discount)??0);return {member,promotion:Number(sale.discount||0)-member,name:(state.promotions||[]).find(item=>item.id===sale.promotionId)?.name||sale.promotionId||''};};
const discountRows=sale=>{const part=discountParts(sale);return [...(sale.promotionId?[[`Khuyến mãi “${part.name}”`,part.promotion]]:[]),...(part.member>0?[['Thẻ thành viên',part.member]]:[])];};
const toast = (message,type='success') => { const el=document.createElement('div'); el.className=`toast ${type==='error'?'error':type==='warning'?'warn':''}`; el.textContent=message; document.getElementById('toast-region').appendChild(el); setTimeout(()=>el.remove(),3600); };
// Chỉ thêm vào state; nơi gọi phải await save() sau đó.
const addNotification = (text,type='info',recipientUserId=state.currentUserId) => { state.notifications=state.notifications||[]; state.notifications.unshift({id:uid('NT'),recipientUserId,text,date:todayISO(),type,local:true}); };
const pageHeading = (title,desc,actions='') => `<div class="page-heading"><div><div class="eyebrow">BOOKNEST / QUẢN LÝ NHÀ SÁCH</div><h1>${title}</h1>${desc?`<p>${desc}</p>`:''}</div><div class="heading-actions">${actions}</div></div>`;
// Khung nào có bảng danh sách thì tự có nút In và Xuất Excel; báo cáo và giỏ hàng có nút riêng.
const needsListTools = body => /<table(?! class="entry-table[ "])/.test(body)&&!body.includes('id="report-month"')&&state.page!=='cart';
const panel = (title,subtitle,body,tag='') => `<section class="panel"><div class="panel-header"><div><h2 class="panel-title">${title}</h2>${subtitle?`<div class="panel-subtitle">${subtitle}</div>`:''}</div>${tag?`<span class="panel-tag">${tag}</span>`:''}${needsListTools(body)?listTools():''}</div>${body}</section>`;
const field = (label,name,type='text',value='',opts={}) => {
  const required=opts.required===false?'':'required'; const min=opts.min!==undefined?`min="${opts.min}"`:''; const max=opts.max!==undefined?`max="${opts.max}"`:''; const step=opts.step?`step="${opts.step}"`:''; const hint=opts.hint?`<small>${opts.hint}</small>`:'';
  if(type==='select') return `<div class="field"><label for="${name}">${label}</label><select id="${name}" name="${name}" ${required}>${opts.options||''}</select>${hint}</div>`;
  return `<div class="field"><label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" value="${escapeHTML(value)}" ${required} ${min} ${max} ${step} ${opts.extra||''} placeholder="${opts.placeholder||''}" />${hint}</div>`;
};
const requiredLegend = `<div class="required-legend"><b>*</b> Thông tin bắt buộc. Trường không có dấu * là không bắt buộc.</div>`;
function applyRequiredFieldMarkers(root){
  if(!root)return;
  // Dựng lại từ đầu để dấu * luôn khớp với trường đang bắt buộc và mỗi nhãn chỉ có một dấu.
  root.querySelectorAll('.required-mark').forEach(mark=>mark.remove());
  root.querySelectorAll('form [required]').forEach(control=>{
    if(control.disabled||control.type==='hidden')return;
    const labels=[...root.querySelectorAll('label')];
    let label=control.id?labels.find(item=>item.htmlFor===control.id):null;
    if(!label)label=control.closest('.field,.select-field,.textarea-field')?.querySelector('label');
    if(!label&&control.type==='checkbox')label=control.closest('label');
    if(label&&!label.querySelector('.required-mark'))label.insertAdjacentHTML('beforeend','<span class="required-mark">*</span>');
  });
}

const entryActions = (saveLabel, extra='') => `<div class="entry-form-footer">${requiredLegend}<div class="form-actions"><button type="button" class="btn btn-secondary" data-action="new-record">Ghi mới</button>${extra}<button type="submit" class="btn btn-primary">${saveLabel}</button><button type="button" class="btn btn-ghost" data-action="close-entry">Đóng</button></div></div>`;
const modalEntryActions = (saveLabel, allowNew=true) => `${requiredLegend}<div class="form-actions">${allowNew?'<button type="button" class="btn btn-secondary" data-action="new-record">Ghi mới</button>':''}<button type="submit" class="btn btn-primary">${saveLabel}</button><button type="button" class="btn btn-ghost" data-action="close-modal">Đóng</button></div>`;
const supplierOptions = (selected='') => `<option value="">Chọn nhà cung cấp...</option>`+state.suppliers.map(s=>`<option ${s.id===selected?'selected':''} value="${escapeHTML(s.id)}">${escapeHTML(s.name)}</option>`).join('');
const NO_COVER='assets/covers/no-cover.svg';
const bookCover = b => b?.cover || NO_COVER;
const statusBadge = (text,type='success') => `<span class="status ${type}">${text}</span>`;
const printButton = label=>' <button class="btn btn-secondary" data-action="print">▣ '+label+'</button>';
const exportButton = label=>' <button class="btn btn-secondary" data-action="export-list">⇩ Xuất Excel</button> <button class="btn btn-secondary" data-action="export-current">⇩ '+label+'</button>';
const emptyState = text => `<div class="empty-state"><div class="empty-icon">⌕</div>${text}</div>`;

function showLogin(){
  document.getElementById('login-screen').hidden=false;
  const loginForm=document.getElementById('login-form');
  const registerForm=document.getElementById('register-form');
  if(loginForm)loginForm.hidden=false;
  if(registerForm)registerForm.hidden=true;
  document.getElementById('app-shell').hidden=true;
  document.getElementById('chatbox')?.setAttribute('hidden','');
  document.querySelectorAll('[data-action="open-chat"]').forEach(el=>el.setAttribute('hidden',''));
  const toastRegion=document.getElementById('toast-region');if(toastRegion)toastRegion.innerHTML='';
  const input=document.querySelector('#login-form [name="username"]');
  if(input) setTimeout(()=>input.focus(),0);
}
function showApplication(){
  document.getElementById('login-screen').hidden=true;
  document.getElementById('app-shell').hidden=false;
  const customerChat=state.role==='customer';
  document.querySelectorAll('[data-action="open-chat"]').forEach(el=>{el.hidden=!customerChat||(state.page==='supportInbox'&&el.classList.contains('chat-launcher'));});
  const helpMini=document.querySelector('.help-mini');
  if(helpMini)helpMini.hidden=!customerChat;
  const chatbox=document.getElementById('chatbox');
  if(chatbox&&!customerChat)chatbox.hidden=true;
}
function getNavLabel(id,fallback){
  if(state.role==='customer'){
    if(id==='lookupCustomers')return 'Thông tin của tôi';
    if(id==='lookupInvoices')return 'Hóa đơn của tôi';
    if(id==='cart')return 'Giỏ hàng của tôi';
    if(id==='customerReturns')return 'Trả hàng';
    if(id==='supportInbox')return 'Chat với nhà sách';
  }
  return fallback||pageMeta[id]?.[0]||id;
}
function renderNav(){
  const host=document.getElementById('main-nav');
  host.innerHTML=navGroups.map(group=>{
    const visible=group.items.filter(([id])=>can(id)); if(!visible.length)return '';
    const rawGroupLabel=(state.role==='customer'&&group.label==='TRA CỨU')?'TÀI KHOẢN & TRA CỨU':group.label;
    const groupHeading=rawGroupLabel?`<div class="nav-group-label">${rawGroupLabel}</div>`:'';
    return groupHeading+visible.map(([id,label])=>`<button class="nav-link ${state.page===id?'active':''}" data-nav="${id}"><span class="nav-icon">${svgIcon(pageMeta[id][2])}</span><span>${getNavLabel(id,label)}</span></button>`).join('');
  }).join('');
  const user=activeUser();
  document.getElementById('user-avatar').textContent=({manager:'QL',warehouse:'TK',cashier:'TN',customer:'KH',director:'GD'}[state.role]||getRoleName(state.role).slice(0,2).toUpperCase()||'BN');
  document.getElementById('top-user-name').textContent=user?.name||'Tài khoản';
  document.getElementById('top-role-name').textContent=getRoleName(state.role);
}

function bindLiveCalculations(){
  const sale=document.querySelector('form[data-form="sale"]');if(sale){try{calcSale(sale);}catch{}}
  const receipt=document.querySelector('form[data-form="receipt"]');if(receipt){try{calcReceipt(receipt);}catch{}}
  const imp=document.querySelector('form[data-form="import"]');if(imp){try{calcImport(imp);}catch{}}
  const markdown=document.querySelector('form[data-form="markdown"]');if(markdown){try{calcMarkdown(markdown);}catch{}}
  const promo=document.querySelector('form[data-form="promotion"]');if(promo){const type=promo.elements.discountType?.value||'percent';const percent=type==='percent';['discountRate','discountCap'].forEach(name=>{const input=promo.elements[name];if(input){input.required=percent;input.disabled=!percent;}});const fixed=promo.elements.fixedDiscount;if(fixed){fixed.required=!percent;fixed.disabled=percent;}applyRequiredFieldMarkers(promo);}
  const promoGift=document.querySelector('form[data-form="promotion"]');if(promoGift){const box=document.getElementById('promotion-gift-fields');const enabled=promoGift.elements.giftBook?.value==='1';if(box)box.hidden=!enabled;setPickerRequired(promoGift.elements.giftBookId,enabled);if(promoGift.elements.giftQty)promoGift.elements.giftQty.required=enabled;}
  const checkout=document.querySelector('form[data-form="checkout"]');if(checkout){const box=document.getElementById('checkout-online-options');const online=checkout.elements.paymentMethod?.value==='online';if(box)box.hidden=!online;if(checkout.elements.paymentProvider)checkout.elements.paymentProvider.required=online;applyRequiredFieldMarkers(checkout);}
}

const pageViews=()=>({dashboard:renderDashboard,orders:renderOrders,catalog:renderCatalog,bookData:renderBookData,import:renderImport,sales:renderSales,receipt:renderReceipt,returns:renderReturns,members:renderMembers,promotions:renderPromotions,markdown:renderMarkdown,lookupBooks:renderLookupBooks,cart:renderCart,customerReturns:renderCustomerReturns,customerPromotions:renderCustomerPromotions,customerMarkdowns:renderCustomerMarkdowns,lookupCustomers:renderLookupCustomers,lookupInvoices:renderLookupInvoices,reportStock:renderReportStock,reportDebt:renderReportDebt,reportRevenue:renderReportRevenue,users:renderUsers,stockHistory:renderStockHistory,returnHistory:renderReturnHistory,supportInbox:renderSupportInbox,settings:renderSettings,notifications:renderNotifications});
function render(){
  if(!activeUser()) { state.currentUserId=null; showLogin(); return; }
  showApplication();
  if(!can(state.page)) state.page=state.role==='director'?'reportRevenue':state.role==='customer'?'lookupBooks':'dashboard';
  rememberPage();
  renderNav();
  const meta=pageMeta[state.page]||pageMeta.dashboard;
  document.getElementById('breadcrumb-current').textContent=getNavLabel(state.page,meta[0]);
  document.getElementById('top-date').textContent=new Date().toLocaleDateString('vi-VN',{weekday:'short',day:'2-digit',month:'short',year:'numeric'});
  const pages=pageViews();
  document.getElementById('main-content').innerHTML=(pages[state.page]||renderDashboard)();
  bindLiveCalculations();
  applyRequiredFieldMarkers(document.getElementById('main-content'));
  if(state.role==='customer'&&state.page==='cart') void checkExpiredOnlineOrders();
  if(state.page==='supportInbox'){ if(state.role==='customer') void loadCustomerSupportMessages('support-page-messages'); else void loadSupportInbox(); }
}

// Tải dữ liệu cho tài khoản vừa đăng nhập. CSDL mới: chỉ Quản lý được khởi tạo dữ liệu mẫu ban đầu.
async function openSession(user){
  const saved=await fetchServerState();
  if(saved){applyServerState(saved);backendReady=true;return;}
  if(user.role!=='manager')throw new Error('Nhà sách chưa khởi tạo dữ liệu. Tài khoản Quản lý cần đăng nhập một lần trước.');
  state=seedState();
  let account=state.users.find(item=>item.id===user.id);
  if(!account){account={id:user.id};state.users.push(account);}
  Object.assign(account,{name:user.name,username:user.username,role:user.role,customerId:user.customerId,active:true});
  state.currentUserId=user.id;state.role=user.role;ensurePermissionState();
  serverState=null;backendReady=true;
  await save();
}
async function signIn(form){
  const username=String(new FormData(form).get('username')||'').trim().toLowerCase();
  const password=String(new FormData(form).get('password')||'');
  const error=document.getElementById('login-error');
  try{
    const response=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({username,password})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||'Tên đăng nhập hoặc mật khẩu không chính xác.');
    await openSession(data.user);
    state.page=data.user.role==='customer'?'lookupBooks':'dashboard';
    lookupBookPage=1;lookupBookQuery='';resetLookup();catalogPage=1;catalogQuery='';
    state.ui={lookupBookPage:1,lookupBookQuery:'',catalogPage:1};
    error.hidden=true;form.reset();render();toast(`Xin chào ${data.user.name}. Vai trò: ${getRoleName(data.user.role)}.`);
  }catch(err){error.textContent=err.message||'Không thể đăng nhập.';error.hidden=false;form.elements.password.value='';form.elements.password.focus();}
}
async function registerCustomer(form){
  const values=new FormData(form);
  const name=String(values.get('name')||'').trim();
  const phone=String(values.get('phone')||'').trim();
  const email=String(values.get('email')||'').trim();
  const address=String(values.get('address')||'').trim();
  const username=String(values.get('username')||'').trim().toLowerCase();
  const password=String(values.get('password')||'');
  const confirmPassword=String(values.get('confirmPassword')||'');
  const error=document.getElementById('register-error');
  try{
    if(password!==confirmPassword)throw new Error('Mật khẩu nhập lại không khớp.');
    const normalizedPhone=phone.replace(/[\s()-]/g,'');
    if((state.customers||[]).some(customer=>String(customer.phone||'').replace(/[\s()-]/g,'')===normalizedPhone))throw new Error('Số điện thoại đã có trong hệ thống. Vui lòng đăng nhập hoặc dùng số khác.');
    const response=await fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({name,phone,email,address,username,password})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||'Không thể tạo tài khoản.');

    try{await openSession(data.user);}
    catch(loadError){throw new Error(`Đã tạo tài khoản nhưng chưa tải được dữ liệu nhà sách: ${loadError.message}`);}
    state.page='lookupBooks';
    lookupBookPage=1;lookupBookQuery='';resetLookup();catalogPage=1;catalogQuery='';
    state.ui={lookupBookPage:1,lookupBookQuery:'',catalogPage:1};
    form.reset();
    error.hidden=true;
    render();
    toast(`Tạo tài khoản thành công. Chào mừng ${data.user.name}!`);
  }catch(err){
    error.textContent=err.message||'Không thể đăng ký tài khoản.';
    error.hidden=false;
    const passwordInput=form.elements.password;
    const confirmInput=form.elements.confirmPassword;
    if(passwordInput)passwordInput.value='';
    if(confirmInput)confirmInput.value='';
    passwordInput?.focus();
  }
}

async function signOut(){
  await saveQueue;
  try{await fetch('/api/logout',{method:'POST',credentials:'same-origin'});}catch{}
  backendReady=false;serverState=null;state.currentUserId=null;state.page='dashboard';state.baseMonth=todayISO().slice(0,7);rememberPage();closeModal();showLogin();
}

async function restoreSession(){
  try{
    const meResponse=await fetch('/api/me',{credentials:'same-origin'});
    if(!meResponse.ok){render();return;}
    const meData=await meResponse.json();
    await openSession(meData.user);
    let lastPage='';try{lastPage=sessionStorage.getItem('booknest_page')||'';}catch{}
    if(Object.hasOwn(pageMeta,lastPage))state.page=lastPage;
    render();
  }catch(error){console.error(error);backendReady=false;state.currentUserId=null;render();}
}

function renderDashboard(){
  if(state.role==='customer'){
    const own=currentCustomer();
    if(!own)return pageHeading('Tài khoản chưa liên kết khách hàng','Vui lòng liên hệ Quản lý để liên kết tài khoản với hồ sơ khách hàng.');
    const selfEditBtn=canEditCustomer(own.id)?`<button class="quick-action" data-action="edit-customer" data-id="${escapeHTML(own.id)}"><span class="quick-icon">✎</span><span><b>Sửa thông tin cá nhân</b><small>Đổi họ tên, ngày sinh, SĐT, địa chỉ, email</small></span></button>`:'';
    return pageHeading(`Xin chào ${escapeHTML(own.name)}`,'Tra cứu sách và theo dõi thông tin cá nhân trong tài khoản của bạn.')+`<div class="stats-grid"><div class="stat-card"><div class="stat-top"><span>Tổng tiền đã mua</span><span class="stat-icon">＄</span></div><div class="stat-value">${money(own.totalSpent)}</div><div class="stat-foot">Lịch sử mua hàng của bạn</div></div><div class="stat-card"><div class="stat-top"><span>Công nợ hiện tại</span><span class="stat-icon">▤</span></div><div class="stat-value">${money(own.debt)}</div><div class="stat-foot">Mã khách hàng ${own.id}</div></div><div class="stat-card"><div class="stat-top"><span>Thẻ thành viên</span><span class="stat-icon">☆</span></div><div class="stat-value">${activeMembership(own)?activeMembership(own).discount+'%':'Chưa có'}</div><div class="stat-foot">${activeMembership(own)?`Hiệu lực đến ${dateVN(activeMembership(own).expires)}`:'Chưa đăng ký thẻ'}</div></div><div class="stat-card"><div class="stat-top"><span>Đầu sách hiện có</span><span class="stat-icon">▤</span></div><div class="stat-value">${num(state.books.length)}</div><div class="stat-foot">Có thể tra cứu trong danh mục</div></div></div><div class="quick-grid"><button class="quick-action" data-nav="lookupBooks"><span class="quick-icon">⌕</span><span><b>Tra cứu sách</b><small>Tìm tên sách, tác giả, thể loại</small></span></button><button class="quick-action" data-nav="cart"><span class="quick-icon">🛒</span><span><b>Giỏ hàng (${(state.cart||[]).reduce((sum,x)=>sum+Number(x.qty||0),0)})</b><small>Kiểm tra sách và thanh toán đơn hàng</small></span></button><button class="quick-action" data-nav="lookupCustomers"><span class="quick-icon">♙</span><span><b>Thông tin của tôi</b><small>Xem hồ sơ và lịch sử mua hàng</small></span></button>${selfEditBtn}</div>`;
  }
  const totalStock=state.books.reduce((s,b)=>s+b.stock,0), debt=state.customers.reduce((s,c)=>s+c.debt,0), revenue=state.invoices.filter(x=>inMonth(x.date,state.baseMonth)).reduce((s,x)=>s+invoiceRevenue(x),0);
  const low=state.books.filter(b=>b.stock<=state.settings.minStockAfterSale);
  const stats=[['Đầu sách',num(state.books.length),'Danh mục đang quản lý','▤'],['Tổng số lượng tồn',num(totalStock),'Quyển trong kho','▣'],['Doanh thu tháng',money(revenue),'Đã trừ sách trả lại','↗'],['Tổng công nợ',money(debt),'Số nợ khách hàng hiện tại','＄']];
  const statsHtml=stats.map(([label,value,foot,icon])=>`<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`).join('');
  const actions=[['import','package','Lập phiếu nhập','Nhập sách từ nhà cung cấp'],['sales','shopping-cart','Bán sách','Tạo hóa đơn mới'],['receipt','wallet','Thu tiền nợ','Cập nhật công nợ'],['lookupBooks','search','Tra cứu sách','Tìm nhanh đầu sách'],['reportRevenue','chart','Báo cáo doanh thu','Xem kết quả kinh doanh']].filter(([id])=>can(id));
  const quick=actions.map(([id,ic,title,sub])=>`<button class="quick-action" data-nav="${id}"><span class="quick-icon">${svgIcon(ic)}</span><span><b>${title}</b><small>${sub}</small></span></button>`).join('');
  const recent=state.invoices.slice().sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5).map(i=>{const c=customerById(i.customerId);return `<tr><td class="td-main">${i.id}</td><td>${escapeHTML(c?.name||'Khách lẻ')}</td><td>${dateVN(i.date)}</td><td>${money(i.total)}</td><td>${statusBadge(i.debt>0?'Còn nợ':'Đã thanh toán',i.debt>0?'warning':'success')}</td></tr>`;}).join('');
  const lowHtml=low.length?low.slice(0,5).map(b=>`<div class="book-row"><img class="book-cover" src="${bookCover(b)}" alt="Bìa ${escapeHTML(b.name)}" onerror="this.onerror=null;this.src='assets/covers/no-cover.svg'"><div class="book-row-info"><b>${escapeHTML(b.name)}</b><small>${b.id} · Kệ ${escapeHTML(b.location||'chưa cập nhật')}</small></div><span class="stock-pill">${b.stock} quyển</span></div>`).join(''):emptyState('Chưa có sách ở mức tồn thấp.');
  const bars=Array.from({length:6},(_,i)=>{const now=new Date(),month=new Date(now.getFullYear(),now.getMonth()-5+i,1);const ym=localISO(month).slice(0,7);const sum=state.invoices.filter(x=>inMonth(x.date,ym)).reduce((s,x)=>s+invoiceRevenue(x),0);return {label:month.toLocaleDateString('vi-VN',{month:'short'}),sum};});const max=Math.max(1,...bars.map(x=>x.sum));
  return pageHeading('Chào mừng đến với BookNest','Tổng quan nhanh tình hình hoạt động của nhà sách.')+
    `<div class="stats-grid">${statsHtml}</div><div class="panel"><div class="panel-header"><div><h2 class="panel-title">Thao tác nhanh</h2><div class="panel-subtitle">Các công việc thường dùng được đặt ngay trên màn hình chính.</div></div><span class="panel-tag">Truy cập nhanh</span></div><div class="quick-grid">${quick}</div></div>`+
    `<div class="dashboard-grid"><div>${panel('Doanh thu gần đây','Tiền bán sách theo tháng, đã trừ sách trả lại.',`<div class="chart-wrap">${bars.map(x=>`<div class="chart-col"><div class="chart-bar" style="height:${Math.max(3,x.sum/max*82)}%" title="${money(x.sum)}"></div><span>${x.label}</span></div>`).join('')}</div><div class="chart-legend"><span class="legend-dot"></span> Doanh thu theo hóa đơn</div>`)}${panel('Hóa đơn gần đây','Những giao dịch bán sách mới nhất.',`<div class="table-wrap"><table><thead><tr><th>Mã hóa đơn</th><th>Khách hàng</th><th>Ngày lập</th><th>Tổng tiền</th><th>Trạng thái</th></tr></thead><tbody>${recent||'<tr><td colspan="5">Chưa có hóa đơn.</td></tr>'}</tbody></table></div>`)}</div><div>${panel('Sách cần chú ý','Sách có tồn kho bằng hoặc thấp hơn mức tồn tối thiểu.',lowHtml,`${low.length} đầu sách`)}</div></div>`;
}
function renderCatalogResults(){
  const query=catalogQuery.trim().toLocaleLowerCase('vi-VN');
  const matches=state.books.filter(book=>[book.id,book.name,book.author,book.category,book.publisher].join(' ').toLocaleLowerCase('vi-VN').includes(query));
  const totalPages=Math.max(1,Math.ceil(matches.length/BOOKS_PER_PAGE));catalogPage=Math.min(Math.max(1,catalogPage),totalPages);state.ui.catalogPage=catalogPage;
  const start=(catalogPage-1)*BOOKS_PER_PAGE,visible=matches.slice(start,start+BOOKS_PER_PAGE);
  const rows=visible.map(b=>`<tr><td class="muted">${escapeHTML(b.id)}</td><td><div class="book-cell"><img class="book-cover" src="${escapeHTML(bookCover(b))}" alt="Bìa ${escapeHTML(b.name)}" width="44" height="66" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='assets/covers/no-cover.svg'"><div><button class="book-title-link" data-action="view-book" data-id="${escapeHTML(b.id)}">${escapeHTML(b.name)}</button><small>${escapeHTML(b.category)}</small></div></div></td><td>${escapeHTML(b.author)}</td><td>${escapeHTML(b.publisher)}</td><td>${priceText(b.costPrice)}</td><td>${b.stock<=state.settings.minStockAfterSale?statusBadge(`${b.stock} quyển`,'warning'):statusBadge(`${b.stock} quyển`,'success')}</td><td>${escapeHTML(b.location||'Chưa cập nhật')}</td><td>${canPerform('edit-book')?`<button class="btn btn-secondary btn-small" data-action="edit-book" data-id="${escapeHTML(b.id)}">Sửa</button>`:''}${canPerform('delete-book')?` <button class="btn btn-ghost btn-small" data-action="delete-book" data-id="${escapeHTML(b.id)}">Xóa</button>`:''}${!canPerform('edit-book')&&!canPerform('delete-book')?'<span class="muted">Chỉ xem</span>':''}</td></tr>`).join('');
  const buttons=Array.from({length:totalPages},(_,i)=>`<button class="page-number ${catalogPage===i+1?'active':''}" data-action="catalog-page" data-page="${i+1}">${i+1}</button>`).join('');
  const pagination=totalPages>1?`<nav class="pagination" aria-label="Phân trang danh mục"><button class="page-number" data-action="catalog-page" data-page="${Math.max(1,catalogPage-1)}" ${catalogPage===1?'disabled':''}>‹</button>${buttons}<button class="page-number" data-action="catalog-page" data-page="${Math.min(totalPages,catalogPage+1)}" ${catalogPage===totalPages?'disabled':''}>›</button></nav>`:'';
  return `<div class="book-results-heading"><span>Hiển thị ${matches.length?start+1:0}–${Math.min(start+BOOKS_PER_PAGE,matches.length)} trong ${matches.length} đầu sách</span><span>Trang ${catalogPage}/${totalPages} · ${BOOKS_PER_PAGE} sách/trang</span></div><div class="table-wrap"><table id="catalog-table" data-list="${registerList('catalog',['Mã sách','Tên sách','Thể loại','Tác giả','Nhà xuất bản','Giá nhập','Giá bán','Tồn kho','Vị trí kệ'],matches.map(b=>[escapeHTML(b.id),escapeHTML(b.name),escapeHTML(b.category),escapeHTML(b.author),escapeHTML(b.publisher),priceText(b.costPrice),priceText(sellingPrice(b)),num(b.stock),escapeHTML(b.location||'—')]))}"><thead><tr><th>Mã sách</th><th>Tên sách</th><th>Tác giả</th><th>Nhà xuất bản</th><th>Giá nhập</th><th>Tồn kho</th><th>Vị trí kệ</th><th>Thao tác</th></tr></thead><tbody>${rows||'<tr><td colspan="8">Không tìm thấy đầu sách phù hợp.</td></tr>'}</tbody></table></div>${pagination}`;
}
function renderCatalog(){
  return pageHeading('Danh mục sách','Quản lý thông tin đầu sách. Không xóa đầu sách còn tồn kho hoặc đã phát sinh giao dịch.',canPerform('add-book')?`<button class="btn btn-primary" data-action="add-book">＋ Thêm đầu sách</button>`:'')+panel('Danh sách đầu sách','Tìm theo mã sách, tên sách, tác giả, thể loại hoặc nhà xuất bản. Mỗi trang hiển thị tối đa 10 ảnh bìa.',`<div class="toolbar"><div class="toolbar-left"><div class="search-box"><span>⌕</span><input data-filter="catalog" value="${escapeHTML(catalogQuery)}" placeholder="Tìm tên sách, mã sách, tác giả, thể loại..." /></div></div><div class="toolbar-right"><span class="muted">${state.books.length} đầu sách</span></div></div><div id="catalog-results">${renderCatalogResults()}</div>`);
}

function lineRow(kind,index){
  const isReturn=kind==='return';
  return `<div class="line-row" data-line-row="${kind}">${pickerField('book',`${kind}Book`,'Sách')}<div class="field"><label>Số lượng</label><input name="${kind}Qty" type="number" min="1" step="1" value="1" required /></div><div class="field"><label>${isReturn?'Tình trạng':'Đơn giá nhập (VNĐ)'}</label>${isReturn?`<select name="returnCondition"><option value="good">Bình thường</option><option value="worn">Trầy xước / hư hỏng nhẹ</option></select>`:`<input name="${kind}Cost" type="number" min="1" step="1" placeholder="Theo hóa đơn nhà cung cấp" required />`}</div><button class="remove-line" type="button" data-action="remove-line" title="Xóa dòng" aria-label="Xóa dòng sách">×</button>${kind==='import'?'<small class="entry-line-hint" data-entry-line-hint>Chọn đầu sách để xem thành tiền của dòng nhập.</small>':''}</div>`;
}
function saleLineRow(){
  return `<div class="sale-line-wrap" data-line-row="sale"><div class="line-row">${pickerField('book','saleBook','Sách bán')}<div class="field"><label>Số lượng bán</label><input name="saleQty" type="number" min="1" step="1" value="1" required /></div><div class="field"><label>Đơn giá bán (VNĐ)</label><input class="readonly-price" data-sale-unit-price value="Chọn sách..." readonly /></div><button class="remove-line" type="button" data-action="remove-line" title="Xóa dòng" aria-label="Xóa dòng sách">×</button></div><small class="sale-stock-hint" data-stock-hint aria-live="polite">Chọn sách để xem số lượng tồn hiện tại và số lượng còn lại sau bán.</small></div>`;
}
// Mỗi dòng của phiếu sách giảm giá: sách, số lượng, mức độ hư hỏng.
// Dòng và bảng sách giảm giá trình bày đúng các cột của biểu mẫu BM7.
function markdownLineRow(item={},id=''){
  return `<tr data-line-row="markdown"><td class="line-no" data-label="STT"></td><td data-label="Mã sách" data-cell="code">—</td><td data-label="Tên sách" class="book-pick">${pickerField('book','bookId','Tên sách',{id,value:item.bookId||''})}<small data-book-by></small></td><td data-label="Tổng sách giảm giá"><input name="qty" type="number" min="1" max="${state.settings.maxMarkdownQty}" step="1" value="${Number(item.qty||1)}" aria-label="Tổng sách giảm giá" required /></td><td data-label="Tình trạng (% hư hỏng)"><input name="damage" type="number" min="0" max="100" step="1" value="${Number(item.damage??25)}" aria-label="Tình trạng, phần trăm hư hỏng" required /></td><td data-label="Tỉ lệ giảm" data-cell="rate">—</td><td data-label="Đơn giá bán" data-cell="base">—</td><td data-label="Thành tiền" data-cell="total">—</td><td><button class="remove-line" type="button" data-action="remove-line" title="Xóa dòng" aria-label="Xóa dòng sách">×</button></td></tr>`;
}
const markdownTable=(rows,attributes)=>`<table class="entry-table markdown-table"><thead><tr><th>STT</th><th>Mã sách</th><th>Tên sách</th><th>Tổng sách giảm giá</th><th>Tình trạng (% hư hỏng)</th><th>Tỉ lệ giảm</th><th>Đơn giá bán</th><th>Thành tiền</th><th></th></tr></thead><tbody ${attributes}>${rows}</tbody></table><div class="result-total"><span>Tổng số tiền sách giảm giá</span><strong data-markdown-total>${money(0)}</strong></div>`;
const markdownLines=form=>[...form.querySelectorAll('[data-line-row="markdown"]')].map(row=>({row,bookId:row.querySelector('[name="bookId"]').value,qty:Number(row.querySelector('[name="qty"]').value),damage:Number(row.querySelector('[name="damage"]').value)}));
// Phiếu trả liệt kê sẵn mọi sách trên hóa đơn; dòng có số lượng trả lớn hơn 0 mới thuộc phiếu.
function returnTable(invoice,record=null){
  const own=new Map(record?slipLines(record).map(line=>[line.bookId,line]):[]);
  const rows=(invoice?.items||[]).map((item,index)=>{
    const book=bookById(item.bookId),line=own.get(item.bookId),others=Number(item.returnedQty||0)-Number(line?.qty||0),remaining=Math.max(0,Number(item.qty)-others);
    const off=remaining<=0;
    return `<tr data-return-row="${escapeHTML(item.bookId)}" data-others="${others}"><td>${index+1}</td><td>${escapeHTML(item.bookId)}</td><td><b>${escapeHTML(book?.name||item.bookId)}</b><small>${escapeHTML(bookBy(item.bookId))}</small><small>Đã mua ${num(item.qty)} · còn được trả ${num(remaining)}</small></td><td><input name="returnQty" type="number" min="0" max="${off?0:remaining}" step="1" value="${Number(line?.qty||0)}" aria-label="Số lượng trả ${escapeHTML(book?.name||item.bookId)}" ${off?'disabled':''}/></td><td data-cell="unit">${money(Number(item.total||0)/Math.max(1,Number(item.qty)))}</td><td><select name="returnCondition" aria-label="Tình trạng ${escapeHTML(book?.name||item.bookId)}" ${off?'disabled':''}>${Object.entries(CONDITION_NAMES).map(([value,text])=>`<option value="${value}" ${line?.condition===value?'selected':''}>${text}</option>`).join('')}</select></td><td data-cell="fee">0%</td><td data-cell="total">${money(line?.accepted||0)}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="entry-table"><thead><tr><th>STT</th><th>Mã sách</th><th>Tên sách</th><th>SL trả</th><th>Đơn giá</th><th>Tình trạng</th><th>Phí hao mòn</th><th>Thành tiền</th></tr></thead><tbody>${rows||'<tr><td colspan="8">Chọn hóa đơn mua để hiện danh sách sách.</td></tr>'}</tbody></table></div>`;
}
const returnLinesOf=form=>[...form.querySelectorAll('[data-return-row]')].map(row=>({row,bookId:row.dataset.returnRow,others:Number(row.dataset.others),qty:Number(row.querySelector('[name="returnQty"]').value||0),condition:row.querySelector('[name="returnCondition"]').value}));
function refreshSaleStockHints(form){
  if(!form)return;
  form.querySelectorAll('[data-line-row="sale"]').forEach(row=>{
    const b=bookById(row.querySelector('[name="saleBook"]')?.value);
    const qty=Number(row.querySelector('[name="saleQty"]')?.value||0);
    const hint=row.querySelector('[data-stock-hint]');
    if(!hint)return;
    if(!b){hint.textContent='Chọn sách để xem số lượng tồn hiện tại và số lượng còn lại sau bán.';hint.className='sale-stock-hint';return;}
    const after=availableStock(b)-qty;const base=sellingPrice(b);
    const priceInput=row.querySelector('[data-sale-unit-price]');if(priceInput)priceInput.value=money(base);
    hint.innerHTML=`Mã <b>${escapeHTML(b.id)}</b> · ${escapeHTML(b.name)} · ${escapeHTML(b.category)} · ${escapeHTML(bookBy(b.id))} · Giá nhập: <b>${priceText(b.costPrice)}</b> · Giá bán: <b>${priceText(base)}</b> · Ưu đãi theo hóa đơn/thẻ thành viên (nếu đủ điều kiện) được tính tiếp trên tổng tiền · Tồn vật lý: <b>${num(b.stock)}</b> · Đã giữ chỗ: <b>${num(b.reserved||0)}</b> · Khả dụng: <b>${num(availableStock(b))}</b> · Số lượng bán: <b>${num(qty)}</b> · Thành tiền: <b>${money(base*qty)}</b> · Dự kiến còn: <b>${num(after)}</b> (tối thiểu ${num(state.settings.minStockAfterSale)} quyển).`;
    hint.className=`sale-stock-hint ${after<state.settings.minStockAfterSale?'is-warning':'is-ok'}`;
  });
}
function refreshSaleCustomerInfo(form){
  const c=customerById(form?.elements.customerId?.value);
  const target=document.getElementById('sale-customer-info');
  if(target)target.innerHTML=c?`<div class="result-line"><span>Khách hàng</span><strong>${escapeHTML(c.name)} · ${escapeHTML(c.phone||'')}</strong></div><div class="result-line"><span>Công nợ hiện tại</span><strong>${money(c.debt)}</strong></div><div class="result-line"><span>Còn có thể ghi nợ theo ngưỡng</span><strong>${money(Math.max(0,state.settings.maxDebt-c.debt))}</strong></div>`:'Tìm và chọn khách hàng để xem thông tin liên quan và công nợ hiện tại.';
}
// ===== Phiếu nhiều sách: phiếu mới ghi ở items, phiếu cũ một sách ghi thẳng trên phiếu =====
const slipLines=record=>record?.items?.length?record.items:[record||{}];
const slipQty=record=>slipLines(record).reduce((sum,line)=>sum+Number(line.qty||0),0);
const CONDITION_NAMES={good:'Bình thường',worn:'Trầy xước / hư hỏng nhẹ'};
const membershipStartOf=item=>{const own=customerById(item.customerId)?.membership;return item.start||(own?.id===item.id?own.start:'')||addMonths(item.expires,item.duration==='year'?-12:-1);};
// Đơn giá hoàn là số tiền thực trả của một quyển sau khi đã trừ giảm giá trên hóa đơn.
function returnLineView(line){
  const gross=Number(line.accepted||0)+Number(line.fee||0),qty=Math.max(1,Number(line.qty||0));
  return {gross,unit:Math.round(gross/qty),feeRate:gross?Math.round(Number(line.fee||0)/gross*1000)/10:0};
}
const markdownBasePrice=line=>{const kept=1-Number(line.discountRate||0)/100;return kept>0?Math.round(Number(line.finalUnitPrice||0)/kept):sellingPrice(bookById(line.bookId));};
// Số nợ của khách ngay trước khi lập phiếu, đọc từ nhật ký công nợ.
function debtBeforeSlip(record){
  const moves=(state.debtMoves||[]).filter(move=>move.customerId===record.customerId);
  const row=runningHistory(moves,customerById(record.customerId)?.debt,move=>Number(move.amount||0)).rows.find(entry=>entry.move.ref===record.id);
  return row?row.balance-Number(row.move.amount||0):Number(record.offset||0);
}

// ===== Biểu mẫu BM1–BM7: dùng chung cho xem trên màn hình, in và xuất Excel =====
const SLIPS={
  imports:{print:'In phiếu nhập',build(item){
    const supplier=state.suppliers.find(entry=>entry.id===item.supplierId),qty=item.items.reduce((sum,line)=>sum+Number(line.qty),0);
    return {code:'BM1',title:'PHIẾU NHẬP SÁCH',name:'import-lines',info:[['Mã phiếu nhập',item.id],['Ngày nhập',dateVN(item.date)],['Người lập phiếu',item.createdBy||'—'],['Nhà cung cấp',supplier?.name||item.supplierId]],
      headers:['STT','Mã sách','Tên sách','Thể loại','Tác giả','Nhà xuất bản','Số lượng nhập','Đơn giá nhập','Thành tiền'],
      rows:item.items.map((line,index)=>{const book=bookById(line.bookId);return [index+1,line.bookId,book?.name||'—',book?.category||'—',book?.author||'—',book?.publisher||'—',num(line.qty),money(line.unitCost),money(line.qty*line.unitCost)];}),
      totals:[['Tổng số lượng',`${num(qty)} quyển`],['Tổng cộng',money(item.total)]],signs:['Người lập phiếu','Người giao hàng','Thủ kho']};}},
  invoices:{print:'In hóa đơn',build(item){
    const customer=customerById(item.customerId),line=(entry,gift)=>{const book=bookById(entry.bookId);return [entry.bookId,`${book?.name||entry.bookId}${gift?' (Tặng kèm)':''}`,book?.category||'—',book?.author||'—',book?.publisher||'—',num(entry.qty),money(gift?0:entry.unitPrice),money(gift?0:entry.qty*entry.unitPrice)];};
    return {code:'BM2',title:'HÓA ĐƠN BÁN SÁCH',name:'slip-invoice',info:[['Mã hóa đơn',item.id],['Ngày lập',dateVN(item.date)],['Họ tên khách hàng',customer?.name||'Khách hàng lẻ'],['Điện thoại',customer?.phone||'—']],
      headers:['STT','Mã sách','Tên sách','Thể loại','Tác giả','Nhà xuất bản','Số lượng bán','Đơn giá bán','Thành tiền'],
      rows:[...item.items.map(entry=>line(entry,false)),...(item.giftItems||[]).map(entry=>line(entry,true))].map((cells,index)=>[index+1,...cells]),
      totals:[['Tạm tính',money(item.subtotal)],...discountRows(item).map(([label,value])=>[label,money(value)]),['Giảm giá',money(item.discount)],['Tổng tiền',money(item.total)],['Số tiền thanh toán',money(item.paid)],[item.orderType==='online'?'Còn chờ thanh toán':'Còn nợ',money(item.orderType==='online'?item.amountDue??0:item.debt)]],signs:['Khách hàng','Người lập hóa đơn']};}},
  receipts:{print:'In phiếu thu',build(item){
    const customer=customerById(item.customerId);
    return {code:'BM3',title:'PHIẾU THU TIỀN NỢ',info:[['Mã phiếu thu',item.id],['Ngày thu tiền',dateVN(item.date)],['Họ tên khách hàng',customer?.name||item.customerId],['Điện thoại',customer?.phone||'—']],
      totals:[['Số tiền nợ trước khi thu',money(item.debtBefore)],['Số tiền thu',money(item.amount)],['Số tiền nợ sau khi thu',money(item.debtAfter)]],signs:['Người nộp tiền','Người thu tiền']};}},
  returns:{print:'In phiếu trả',build(item){
    const customer=customerById(item.customerId);
    return {code:'BM4',title:'PHIẾU TRẢ SÁCH',name:'slip-return',info:[['Mã phiếu trả',item.id],['Ngày lập',dateVN(item.date)],['Họ tên khách hàng',customer?.name||item.customerId],['Điện thoại',customer?.phone||'—'],['Hóa đơn mua',item.invoiceId],['Số tiền nợ trước khi trả',money(debtBeforeSlip(item))]],
      headers:['STT','Mã sách','Tên sách','Tác giả','Nhà xuất bản','Số lượng trả','Đơn giá','Tình trạng','Phí khấu trừ hao mòn (%)','Thành tiền'],
      rows:slipLines(item).map((line,index)=>{const view=returnLineView(line);return [index+1,line.bookId,bookById(line.bookId)?.name||line.bookId,bookById(line.bookId)?.author||'—',bookById(line.bookId)?.publisher||'—',num(line.qty),money(view.unit),CONDITION_NAMES[line.condition]||CONDITION_NAMES.good,`${num(view.feeRate)}%`,money(line.accepted)];}),
      totals:[['Tổng số tiền sách trả',money(Number(item.accepted||0)+Number(item.fee||0))],['Phí hao mòn',money(item.fee)],['Giá trị trả được chấp nhận',money(item.accepted)],['Số tiền cấn trừ nợ',money(item.offset)],['Số tiền thực tế chi trả',money(item.cashRefund)]],
      note:'Đơn giá là số tiền khách thực trả cho mỗi quyển sau khi trừ giảm giá trên hóa đơn.',signs:['Khách hàng','Người lập phiếu']};}},
  memberships:{print:'In thẻ',build(item){
    const customer=customerById(item.customerId);
    return {code:'BM5',title:'THẺ THÀNH VIÊN',info:[['Mã thẻ',item.id],['Ngày lập thẻ',dateVN(membershipStartOf(item))],['Mã khách hàng',item.customerId],['Họ tên khách hàng',customer?.name||'—'],['Số điện thoại',customer?.phone||'—'],['Email',customer?.email||'—'],['Loại thẻ',item.duration==='year'?'Thẻ năm':'Thẻ tháng'],['Hạng thẻ',`Hạng ${Number(item.tier||0)+1}`]],
      totals:[['Mức giảm giá',`${num(item.discount)}%`],['Phí đăng ký',money(item.fee)],['Ngày hết hạn',dateVN(item.expires)]],signs:['Khách hàng','Người lập thẻ']};}},
  promotions:{print:'In chương trình',build(item){
    const fixed=item.discountType==='fixed';
    return {code:'BM6',title:'CHƯƠNG TRÌNH KHUYẾN MÃI',info:[['Mã chương trình',item.id],['Tên chương trình',item.name],['Thời gian bắt đầu',dateVN(item.start)],['Thời gian kết thúc',dateVN(item.end)]],
      totals:[['Giá trị hóa đơn tối thiểu',money(item.minInvoice||0)],['Giá trị hóa đơn tối đa',item.maxInvoice===null||item.maxInvoice===undefined?'Không giới hạn':money(item.maxInvoice)],['Hình thức giảm giá',fixed?'Giảm số tiền cố định':'Giảm theo tỷ lệ'],['Mức giảm giá',fixed?money(item.fixedDiscount):`${num(item.discountRate??item.discount??0)}%`],['Số tiền giảm tối đa',fixed?money(item.fixedDiscount):money(item.discountCap||0)],['Tặng kèm sách',item.giftBook?(item.giftBookItems||[]).map(gift=>`${bookFull(gift.bookId)} × ${num(gift.qty)}`).join(', ')||'Có':'Không']],signs:['Người lập']};}},
  markdowns:{print:'In danh sách giảm giá',build(item){
    const customer=customerById(item.customerId),lines=slipLines(item),saving=lines.reduce((sum,line)=>sum+(markdownBasePrice(line)-Number(line.finalUnitPrice||0))*Number(line.qty||0),0);
    return {code:'BM7',title:'DANH SÁCH SÁCH GIẢM GIÁ',name:'slip-markdown',info:[['Mã phiếu',item.id],['Ngày lập',dateVN(item.date)],['Lý do giảm giá',item.reason||'—'],['Họ tên khách hàng',customer?`${customer.name} · ${customer.phone||customer.id}`:'....................']],
      headers:['STT','Mã sách','Tên sách','Tác giả','Nhà xuất bản','Tổng sách giảm giá','Tình trạng','Tỉ lệ giảm giá','Đơn giá bán','Giá sau giảm','Thành tiền'],
      rows:lines.map((line,index)=>[index+1,line.bookId,bookById(line.bookId)?.name||line.bookId,bookById(line.bookId)?.author||'—',bookById(line.bookId)?.publisher||'—',num(line.qty),`Hư hỏng ${num(line.damage)}%`,`${num(line.discountRate)}%`,money(markdownBasePrice(line)),money(line.finalUnitPrice),money(line.total)]),
      totals:[['Tổng số lượng',`${num(slipQty(item))} quyển`],['Số tiền đã giảm so với giá bán',money(saving)],['Tổng số tiền sách giảm giá',money(item.total)]],signs:['Người lập phiếu','Quản lý']};}}
};
const resultLine=(label,value,kind='result-line')=>`<div class="${kind}"><span>${escapeHTML(label)}</span><strong>${escapeHTML(value)}</strong></div>`;
function openSlip(type,id,keep=false){
  const item=recordInfo[type].get(id);if(!item)return;
  if(state.role==='customer'&&item.customerId!==activeUser()?.customerId){toast('Bạn không có quyền xem phiếu của khách hàng khác.','error');return;}
  const slip=SLIPS[type].build(item),table=slip.headers?historyTable(slip.name,slip.headers,slip.rows.map(cells=>cells.map(escapeHTML)),'Phiếu chưa có sách.',Infinity):'';
  openModal(`${slip.title[0]}${slip.title.slice(1).toLocaleLowerCase('vi')} · ${escapeHTML(id)}`,`<div class="print-document slip ${table?'wide-detail':''}" data-slip="${slip.code}"><div class="slip-head"><div><b>BOOKNEST</b><small>Quản lý nhà sách</small></div><span>${slip.code}</span></div><h2>${slip.title}</h2><div class="customer-detail-grid">${slip.info.map(([label,value])=>resultLine(label,value)).join('')}</div>${table}<div class="slip-totals">${slip.totals.map(([label,value],index)=>resultLine(label,value,index===slip.totals.length-1?'result-total':'result-line')).join('')}</div>${slip.note?`<p class="form-hint">${slip.note}</p>`:''}<div class="slip-signs">${slip.signs.map(name=>`<div><b>${name}</b><small>(Ký, ghi rõ họ tên)</small></div>`).join('')}</div></div>`,
    `<button class="btn btn-secondary" data-action="close-modal">Đóng</button><button class="btn btn-secondary" data-action="export-list">⇩ Xuất Excel</button><button class="btn btn-primary" data-action="print">▣ ${SLIPS[type].print}</button>`,{keep});
}

// ===== In và xuất Excel mọi danh sách =====
// Danh sách có phân trang đăng ký đủ dòng ở đây để in/xuất toàn bộ kết quả đang lọc, không chỉ trang đang xem.
const fullLists=new Map();
const registerList=(name,headers,rows)=>{fullLists.set(name,{headers,rows});return name;};
// Màn hình dạng thẻ không có bảng: bảng ẩn này chỉ dùng để in và xuất.
const listOnly=(name,headers,rows)=>`<table hidden data-list="${registerList(name,headers,rows)}"></table>`;
const listTools=()=>'<div class="list-tools"><button type="button" class="btn btn-secondary btn-small" data-action="print-list">▣ In danh sách</button><button type="button" class="btn btn-secondary btn-small" data-action="export-list">⇩ Xuất Excel</button></div>';
function cellText(html){
  const box=document.createElement('template');
  box.innerHTML=String(html??'').replace(/<br\s*\/?>/g,'\n').replace(/<(small|div|b|span|strong)\b/g,' <$1');
  box.content.querySelectorAll('.record-actions,img,.required-mark').forEach(node=>node.remove());
  return box.content.textContent.split('\n').map(line=>line.replace(/[ \t]+/g,' ').trim()).filter(Boolean).join('\n');
}
function tableContent(table){
  const full=fullLists.get(table.dataset.list);
  let headers,rows;
  if(full){headers=full.headers.map(cellText);rows=full.rows.map(cells=>cells.map(cellText));}
  else{
    headers=[...table.querySelectorAll('thead th')].map(cell=>cellText(cell.innerHTML));
    rows=[...table.querySelectorAll('tbody tr')].map(row=>[...row.children].map(cell=>cellText(cell.innerHTML))).filter(cells=>cells.length===headers.length);
  }
  const kept=headers.map((header,index)=>index).filter(index=>!['','Thao tác','Chi tiết'].includes(headers[index]));
  headers=kept.map(index=>headers[index]);rows=rows.map(cells=>kept.map(index=>cells[index]));
  if(headers[0]!=='STT'){headers.unshift('STT');rows=rows.map((cells,index)=>[String(index+1),...cells]);}
  return {kind:'table',headers,rows};
}
// Đọc nội dung một khung hoặc hộp thoại theo thứ tự hiển thị thành các phần: ghi chú, cặp thông tin, tiêu đề, bảng.
function readBlocks(root){
  const filters=[...root.querySelectorAll('.lookup-criteria .field')].map(box=>{const input=box.querySelector('input,select');if(!input?.value)return '';const value=input.tagName==='SELECT'?input.selectedOptions[0].textContent:input.type==='date'?dateVN(input.value):input.value;return `${box.querySelector('label').textContent.trim()}: ${value}`;}).filter(Boolean);
  const search=root.querySelector('[data-filter="catalog"]')?.value;if(search)filters.push(`Tìm: ${search}`);
  const blocks=filters.length?[{kind:'note',text:`Điều kiện lọc: ${filters.join('; ')}`}]:[];
  for(const node of root.querySelectorAll('.report-meta span,.mini-kpi,.result-line,.result-total,h3.section-label,table')){
    if(node.closest('form'))continue;
    if(node.tagName==='TABLE')blocks.push(tableContent(node));
    else if(node.tagName==='H3')blocks.push({kind:'heading',text:cellText(node.innerHTML)});
    else if(node.closest('.report-meta'))blocks.push({kind:'note',text:cellText(node.innerHTML)});
    else blocks.push({kind:'pair',label:cellText(node.children[0]?.innerHTML),value:cellText(node.children[1]?.innerHTML)});
  }
  return blocks;
}
const hasTable=root=>[...root.querySelectorAll('table')].some(table=>!table.closest('form'));
function documentOf(button){
  const modal=button?button.closest('.modal'):document.querySelector('#modal-root .modal');
  if(modal)return {title:modal.querySelector('.modal-header h2').textContent,blocks:readBlocks(modal.querySelector('.modal-body'))};
  const panels=[...document.querySelectorAll('#main-content .panel')].filter(hasTable),own=button?.closest('.panel'),chosen=own?[own]:panels;
  if(!chosen.length)return null;
  const pageTitle=document.querySelector('#main-content h1').textContent,nameOf=box=>{const name=box.querySelector('.panel-title').textContent;return /^(Điều kiện tra cứu|Tìm theo mã hóa đơn)$/.test(name)?`Kết quả: ${pageTitle}`:name;};
  return {title:chosen.length===1?nameOf(chosen[0]):pageTitle,blocks:chosen.flatMap(box=>[...(chosen.length>1?[{kind:'heading',text:nameOf(box)}]:[]),...readBlocks(box)])};
}
function printMarkup({title,blocks}){
  const lines=text=>escapeHTML(text).replace(/\n/g,'<br>'),wide=blocks.some(block=>block.kind==='table'&&block.headers.length>7);
  const body=blocks.map(block=>block.kind==='table'?`<table><thead><tr>${block.headers.map(header=>`<th>${lines(header)}</th>`).join('')}</tr></thead><tbody>${block.rows.map(cells=>`<tr>${cells.map(cell=>`<td>${lines(cell)}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${block.headers.length}">Không có dữ liệu.</td></tr>`}</tbody></table>`:block.kind==='heading'?`<h3>${lines(block.text)}</h3>`:block.kind==='note'?`<p>${lines(block.text)}</p>`:`<p>${lines(block.label)}: <b>${lines(block.value)}</b></p>`).join('');
  return `<section class="print-sheet ${wide?'print-wide':''}"><header><b>BOOKNEST</b><span>Ngày in: ${dateVN(todayISO())} · Người in: ${escapeHTML(activeUser()?.name||'')}</span></header><h2>${escapeHTML(title)}</h2>${body}</section>`;
}
// Nội dung in nằm riêng trong #print-root nên bản in không dính menu, nút bấm hay trang phía sau.
function fillPrintRoot(source){
  const slip=document.querySelector('#modal-root .modal .print-document'),content=source||documentOf();
  const root=document.getElementById('print-root');
  root.innerHTML=!source&&slip?`<section class="print-sheet ${slip.classList.contains('wide-detail')?'print-wide':''}">${slip.outerHTML}</section>`:content?printMarkup(content):'';
  document.body.classList.toggle('printing',Boolean(root.innerHTML));
}
window.addEventListener('beforeprint',()=>{
  if(document.body.classList.contains('printing'))return;
  if(document.querySelector('#modal-root .modal')||document.querySelector('#main-content [data-action="print"]'))fillPrintRoot();
});
window.addEventListener('afterprint',()=>{document.body.classList.remove('printing');document.getElementById('print-root').innerHTML='';});

// ----- Tạo tệp .xlsx (không dùng thư viện ngoài): một tệp zip không nén chứa các tệp XML của Excel -----
const crcTable=Array.from({length:256},(_,index)=>{let value=index;for(let bit=0;bit<8;bit++)value=value&1?0xEDB88320^(value>>>1):value>>>1;return value>>>0;});
function crc32(bytes){let crc=0xFFFFFFFF;for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8);return (crc^0xFFFFFFFF)>>>0;}
function zipFiles(files){
  const encoder=new TextEncoder(),parts=[],directory=[];let offset=0;
  const header=(size,fields)=>{const view=new DataView(new ArrayBuffer(size));for(const [at,bytes,value] of fields)bytes===2?view.setUint16(at,value,true):view.setUint32(at,value,true);return new Uint8Array(view.buffer);};
  for(const [name,text] of files){
    const title=encoder.encode(name),data=encoder.encode(text),crc=crc32(data);
    // 0x21 là ngày 01/01/1980, ngày hợp lệ nhỏ nhất của định dạng zip.
    parts.push(header(30,[[0,4,0x04034b50],[4,2,20],[12,2,0x21],[14,4,crc],[18,4,data.length],[22,4,data.length],[26,2,title.length]]),title,data);
    directory.push(header(46,[[0,4,0x02014b50],[4,2,20],[6,2,20],[14,2,0x21],[16,4,crc],[20,4,data.length],[24,4,data.length],[28,2,title.length],[42,4,offset]]),title);
    offset+=30+title.length+data.length;
  }
  const size=directory.reduce((sum,part)=>sum+part.length,0);
  return new Blob([...parts,...directory,header(22,[[0,4,0x06054b50],[8,2,files.length],[10,2,files.length],[12,4,size],[16,4,offset]])],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
// Số tiền, số lượng, phần trăm và ngày thành kiểu số/ngày thật của Excel; mã và số điện thoại giữ nguyên dạng chữ.
function excelValue(text){
  const value=String(text).replace(/\u00a0/g,' ').trim(),amount=value.match(/^([+−-]?)(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d+))?\s*(₫|đ|%|quyển)?$/),day=value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if(day)return {style:5,number:Date.UTC(+day[3],+day[2]-1,+day[1])/86400000+25569};
  if(!amount||/^0\d/.test(amount[2])||(/^\d{8,}$/.test(amount[2])&&!amount[4]))return null;
  const number=(['−','-'].includes(amount[1])?-1:1)*Number(`${amount[2].replace(/\./g,'')}.${amount[3]||0}`);
  return amount[4]==='%'?{style:6,number:number/100}:{style:amount[3]?7:4,number};
}
function buildXlsx({title,blocks}){
  const xml=text=>String(text??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char]));
  const column=index=>{let name='';for(let rest=index+1;rest>0;rest=Math.floor((rest-1)/26))name=String.fromCharCode(65+(rest-1)%26)+name;return name;};
  const rows=[],widths=[];
  // Kiểu ô: 1 tiêu đề, 2 đầu bảng, 3 chữ trong bảng, 4 số, 5 ngày, 6 phần trăm, 7 số lẻ, 8 chữ đậm.
  const add=(cells,style=0,measure=false)=>{rows.push(cells.map((cell,index)=>{
    const text=String(cell??''),typed=style===3?excelValue(text):null,ref=`${column(index)}${rows.length+1}`;
    if(measure)widths[index]=Math.min(48,Math.max(widths[index]||8,...text.split('\n').map(line=>line.length+3)));
    return typed?`<c r="${ref}" s="${typed.style}"><v>${typed.number}</v></c>`:text||style===3?`<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`:'';
  }).join(''));};
  add(['BOOKNEST'],8);add([title],1);add([`Ngày xuất: ${dateVN(todayISO())} · Người xuất: ${activeUser()?.name||''}`]);
  for(const block of blocks){
    if(block.kind==='table'){add([]);add(block.headers,2,true);block.rows.forEach(cells=>add(cells,3,true));add([]);}
    else if(block.kind==='heading')add([block.text],8);
    else add([block.kind==='pair'?`${block.label}: ${block.value}`:block.text]);
  }
  const font=(size,bold)=>`<font>${bold?'<b/>':''}<sz val="${size}"/><name val="Arial"/></font>`,line=side=>`<${side} style="thin"><color rgb="FFBFCBC2"/></${side}>`;
  const xf=(fontId,fill,border,format=0,align='')=>`<xf numFmtId="${format}" fontId="${fontId}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" ${align}/></xf>`;
  const head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',main='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pack='http://schemas.openxmlformats.org/package/2006';
  return zipFiles([
    ['[Content_Types].xml',`${head}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels',`${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml',`${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="BookNest" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels',`${head}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml',`${head}<styleSheet xmlns="${main}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="#,##0.##"/></numFmts><fonts count="3">${font(10)}${font(14,true)}${font(10,true)}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE9DF"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left','right','top','bottom'].map(line).join('')}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9">${xf(0,0,0)}${xf(1,0,0)}${xf(2,2,1,0,'wrapText="1"')}${xf(0,0,1,0,'wrapText="1"')}${xf(0,0,1,3)}${xf(0,0,1,164)}${xf(0,0,1,165)}${xf(0,0,1,166)}${xf(2,0,0)}</cellXfs></styleSheet>`],
    ['xl/worksheets/sheet1.xml',`${head}<worksheet xmlns="${main}">${widths.length?`<cols>${widths.map((width,index)=>`<col min="${index+1}" max="${index+1}" width="${index?width||10:Math.max(8,width||8)}" customWidth="1"/>`).join('')}</cols>`:''}<sheetData>${rows.map((cells,index)=>`<row r="${index+1}">${cells}</row>`).join('')}</sheetData></worksheet>`]
  ]);
}
function exportList(button){
  const content=documentOf(button);if(!content){toast('Không có bảng dữ liệu để xuất.','warning');return;}
  const link=document.createElement('a'),url=URL.createObjectURL(buildXlsx(content));
  link.href=url;link.download=`booknest-${foldText(content.title).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}-${todayISO()}.xlsx`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  toast('Đã xuất tệp Excel.');
}
// ===== Danh sách bản ghi đã lưu kèm nút Sửa / Xóa =====
const recordInfo={
  imports:{label:'phiếu nhập',page:'import',get:id=>state.importReceipts.find(item=>item.id===id)},
  suppliers:{label:'nhà cung cấp',page:'import',get:id=>state.suppliers.find(item=>item.id===id)},
  invoices:{label:'hóa đơn',page:'sales',get:id=>state.invoices.find(item=>item.id===id)},
  receipts:{label:'phiếu thu',page:'receipt',get:id=>state.receipts.find(item=>item.id===id)},
  returns:{label:'phiếu trả sách',page:'returns',get:id=>state.returns.find(item=>item.id===id)},
  memberships:{label:'thẻ thành viên',page:'members',get:id=>state.memberships.find(item=>item.id===id)},
  markdowns:{label:'phiếu sách giảm giá',page:'markdown',get:id=>state.markdowns.find(item=>item.id===id)},
  promotions:{label:'chương trình khuyến mãi',get:id=>state.promotions.find(item=>item.id===id)},
  customers:{label:'khách hàng',action:'delete-customer',get:id=>customerById(id)},
  books:{label:'sách',action:'delete-book',get:id=>bookById(id)},
  authors:{label:'tác giả',action:'delete-book-reference',get:id=>state.bookReferences.authors.find(item=>item.id===id)},
  categories:{label:'thể loại',action:'delete-book-reference',get:id=>state.bookReferences.categories.find(item=>item.id===id)},
  publishers:{label:'nhà xuất bản',action:'delete-book-reference',get:id=>state.bookReferences.publishers.find(item=>item.id===id)},
  users:{label:'tài khoản',get:id=>state.users.find(item=>item.id===id)},
  orders:{label:'đơn hàng',get:id=>(state.orders||[]).find(item=>item.id===id)},
  returnRequests:{label:'yêu cầu trả sách',get:id=>(state.returnRequests||[]).find(item=>item.id===id)},
};
// Cùng quy tắc với máy chủ; máy chủ luôn kiểm tra lại trước khi ghi.
function canChangeRecord(type,operation){
  if(isAdmin())return true;
  const info=recordInfo[type];
  if(['orders','returnRequests'].includes(type))return ['cashier','customer'].includes(state.role);
  if(info.action)return operation==='delete'&&canPerform(info.action);
  if(!info.page||!can(info.page))return false;
  if(operation==='create')return true;
  return canPerform(type==='invoices'&&operation==='edit'?'edit-invoice':operation==='edit'?'edit-record':'delete-record');
}
function recordButtons(type,id,{edit=true,remove=true}={}){
  const editButton=edit&&canChangeRecord(type,'edit')?`<button type="button" class="btn btn-secondary btn-small" data-action="${type==='invoices'?'edit-invoice':'edit-record'}" data-type="${type}" data-id="${escapeHTML(id)}">Sửa</button>`:'';
  const deleteButton=remove&&canChangeRecord(type,'delete')?`<button type="button" class="btn btn-ghost btn-small" data-action="delete-record" data-type="${type}" data-id="${escapeHTML(id)}">Xóa</button>`:'';
  const printSlip=SLIPS[type]?`<button type="button" class="btn btn-secondary btn-small" data-action="print-slip" data-type="${type}" data-id="${escapeHTML(id)}">In phiếu</button>`:'';
  return `<div class="record-actions">${printSlip}${editButton}${deleteButton}${!printSlip&&!editButton&&!deleteButton?'<span class="muted">Chỉ xem</span>':''}</div>`;
}
const RECORDS_PER_PAGE=10;
const recordPages={};
// rows: danh sách mảng ô (HTML) đã sắp mới nhất trước.
function recordTable(type,headers,rows,emptyText){
  const pages=Math.max(1,Math.ceil(rows.length/RECORDS_PER_PAGE)),page=recordPages[type]=Math.min(Math.max(1,recordPages[type]||1),pages);
  const body=rows.slice((page-1)*RECORDS_PER_PAGE,page*RECORDS_PER_PAGE).map(cells=>`<tr>${cells.map((cell,index)=>`<td${index===0?' class="td-main"':''}>${cell}</td>`).join('')}</tr>`).join('');
  const button=(target,label,disabled)=>`<button type="button" class="page-number" data-action="record-page" data-type="${type}" data-page="${target}" ${disabled?'disabled':''}>${label}</button>`;
  const pagination=pages>1?`<nav class="pagination" aria-label="Phân trang">${button(page-1,'‹',page===1)}<span class="muted">Trang ${page}/${pages}</span>${button(page+1,'›',page===pages)}</nav>`:'';
  return `<div class="table-wrap"><table data-record-table="${type}" data-list="${registerList(`record-${type}`,headers,rows)}"><thead><tr>${headers.map(header=>`<th>${header}</th>`).join('')}</tr></thead><tbody>${body||`<tr><td colspan="${headers.length}">${emptyText}</td></tr>`}</tbody></table></div>${pagination}`;
}
const newestFirst=list=>(list||[]).map((item,index)=>({item,index})).sort((a,b)=>String(b.item.date||'').slice(0,10).localeCompare(String(a.item.date||'').slice(0,10))||b.index-a.index).map(entry=>entry.item);
// Tên sách có thể trùng nhau, nên chỗ nào ghi tên sách cũng kèm tác giả và nhà xuất bản.
const bookBy=id=>{const book=bookById(id);return book?`${book.author||'—'} · ${book.publisher||'—'}`:'';};
const bookFull=id=>`${bookById(id)?.name||id}${bookById(id)?` (${bookBy(id)})`:''}`;
const bookMeta=(id='')=>`<br><span class="book-meta">${escapeHTML(bookBy(id))||'&nbsp;'}</span>`;
const bookLines=items=>(items||[]).map(item=>`${escapeHTML(bookById(item.bookId)?.name||item.bookId)}${item.slipId?' (sách giảm giá)':''} × ${num(item.qty)}${bookMeta(item.bookId)}`).join('<br>')||'—';
// Tìm nhanh trong danh sách đã lập: gõ tới đâu lọc tới đó, chỉ vẽ lại danh sách nên phiếu đang nhập dở không mất.
const QUICK_LISTS={
  import:{type:'imports',draw:()=>renderImportResults()},supplier:{type:'suppliers',draw:()=>supplierList()},
  sale:{type:'invoices',draw:()=>saleList()},receipt:{type:'receipts',draw:()=>receiptList()},return:{type:'returns',draw:()=>returnList()},
  member:{type:'memberships',draw:()=>memberList()},promo:{draw:()=>promotionList()},slip:{type:'markdowns',draw:()=>markdownList()},user:{draw:()=>userList()},
  refauthors:{draw:()=>referenceList('authors')},refcategories:{draw:()=>referenceList('categories')},refpublishers:{draw:()=>referenceList('publishers')}
};
function drawQuickList(prefix){
  const {type,draw}=QUICK_LISTS[prefix];if(type)recordPages[type]=1;return draw();
}
const quickSearch=(prefix,label,placeholder,extra)=>`<div class="lookup-criteria ${extra===''?'quick-search-short':''}" data-quick="${prefix}">${lookupInput(`${prefix}Query`,label,'text',placeholder)}${extra===undefined?lookupInput(`${prefix}From`,'Từ ngày','date')+lookupInput(`${prefix}To`,'Đến ngày','date'):extra}${clearLookupButton}</div><div id="${prefix}-results">${QUICK_LISTS[prefix].draw()}</div>`;
// Khớp mã phiếu, khách hàng (mã, tên, số điện thoại) hoặc sách; đồng thời nằm trong khoảng ngày.
function quickMatch(prefix,{date,text='',customerId='',items=[]}){
  const query=lookupFilters[`${prefix}Query`],customer=customerById(customerId);
  return inLookupDates(date,prefix)&&(containsText(`${text} ${customer?`${customer.id} ${customer.name} ${customer.phone||''}`:''}`,query)||Boolean(items.length)&&itemsContain(items,query));
}
const quickEmpty=(prefix,text)=>['Query','From','To','Role','State'].some(key=>lookupFilters[prefix+key])?'Không tìm thấy kết quả phù hợp.':text;
function clearQuickSearch(box){
  box.querySelectorAll('[data-lookup]').forEach(input=>{delete lookupFilters[input.dataset.lookup];input.value='';});
  document.getElementById(`${box.dataset.quick}-results`).innerHTML=drawQuickList(box.dataset.quick);
}
// Chỉ thay bảng đang lật trang để không mất nội dung phiếu đang nhập dở.
function redrawRecordTable(type){
  const page=document.createElement('div');page.innerHTML=(pageViews()[state.page]||renderDashboard)();
  const fresh=page.querySelector(`[data-record-table="${type}"]`),current=document.querySelector(`[data-record-table="${type}"]`);
  if(fresh&&current)current.closest('.panel').replaceWith(fresh.closest('.panel'));
}
async function sendRecord(method,type,id,body){
  await saveQueue;
  const response=await fetch(`/api/records/${type}${id?`/${encodeURIComponent(id)}`:''}`,{method,credentials:'same-origin',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(data.message||'Không thể lưu dữ liệu lên máy chủ.');error.status=response.status;throw error;}
  applyServerState(data.state);
  return data;
}
async function deleteRecord(type,id){
  if(!canChangeRecord(type,'delete')){toast(`Tài khoản hiện tại không có quyền xóa ${recordInfo[type].label}.`,'error');return;}
  const {label,get}=recordInfo[type],record=get(id);if(!record)return;
  const name=record.name||record.username;
  if(!confirm(`Xóa ${label} ${id}${name?` – ${name}`:''}?\n\nDữ liệu sẽ bị xóa hẳn khỏi cơ sở dữ liệu và không khôi phục được.`))return;
  try{await sendRecord('DELETE',type,id);closeModal();render();toast(`Đã xóa ${label} ${id}.`);}
  catch(error){
    if(error.status!==409)throw error;
    // Bị chặn vì ràng buộc: hiện hộp thoại để đọc được đầy đủ bản ghi nào đang tham chiếu.
    openModal(`Không thể xóa ${label}`,`<div class="notice danger" data-delete-blocked>${escapeHTML(error.message)}</div>`,'<button class="btn btn-secondary" data-action="close-modal">Đã hiểu</button>');
  }
}
// Dòng sách trong hộp thoại sửa phiếu nhập / hóa đơn.
function editLineRow(kind,item={}){
  if(kind==='markdown')return markdownLineRow(item);
  const book=item.bookId?bookById(item.bookId):null;
  const price=kind==='import'?`<div class="field"><label>Đơn giá nhập (VNĐ)</label><input name="lineCost" type="number" min="1" step="1" value="${Number(item.unitCost||book?.costPrice||0)||''}" required /></div>`:`<div class="field"><label>Đơn giá bán</label><input class="readonly-price" value="${item.bookId?money(item.unitPrice):'Theo giá hiện tại'}" readonly /></div>`;
  return `<div class="line-row" data-line-row="edit">${pickerField('book','lineBook','Sách',{value:item.bookId||''})}<div class="field"><label>Số lượng</label><input name="lineQty" type="number" min="1" step="1" value="${Number(item.qty||1)}" required /></div>${price}<button class="remove-line" type="button" data-action="remove-line" title="Xóa dòng" aria-label="Xóa dòng sách">×</button></div>`;
}
const editLines=form=>[...form.querySelectorAll('[data-line-row="edit"]')].map(row=>({bookId:row.querySelector('[name="lineBook"]').value,qty:Number(row.querySelector('[name="lineQty"]').value),unitCost:Number(row.querySelector('[name="lineCost"]')?.value||0)}));
const readonlyField=(label,value)=>`<div class="field"><label>${label}</label><input value="${escapeHTML(value)}" readonly /></div>`;
const selectField=(label,name,options,selected)=>`<div class="field"><label>${label}</label><select name="${name}" required>${options.map(([value,text])=>`<option value="${value}" ${String(value)===String(selected)?'selected':''}>${escapeHTML(text)}</option>`).join('')}</select></div>`;
const recordEditors={
  imports:{title:'Sửa phiếu nhập',
    body:item=>`<div class="form-grid">${readonlyField('Mã phiếu nhập',item.id)}${readonlyField('Người lập phiếu',item.createdBy||'')}${field('Ngày nhập','date','date',String(item.date).slice(0,10))}<div class="field"><label>Nhà cung cấp</label><select name="supplierId" required>${supplierOptions(item.supplierId)}</select></div></div><div class="section-label">Danh sách sách nhập</div><div class="line-items" data-edit-lines="import">${item.items.map(line=>editLineRow('import',line)).join('')}</div><button class="btn btn-secondary btn-small" type="button" data-action="add-edit-line">＋ Thêm dòng sách</button><div class="notice info">Tồn kho được tính lại theo phần chênh lệch.</div>`,
    data:(form,d)=>({date:d.get('date'),supplierId:d.get('supplierId'),items:editLines(form)})},
  invoices:{title:'Sửa hóa đơn',
    body:item=>`<div class="form-grid">${readonlyField('Mã hóa đơn',item.id)}${field('Ngày lập','date','date',String(item.date).slice(0,10))}${customerField(item.customerId,'customerEdit')}${field('Số tiền khách thanh toán (VNĐ)','paid','number',Number(item.paid||0),{min:0,step:1})}</div><div class="section-label">Danh sách sách bán</div><div class="line-items" data-edit-lines="sale">${item.items.map(line=>editLineRow('sale',line)).join('')}</div><button class="btn btn-secondary btn-small" type="button" data-action="add-edit-line">＋ Thêm sách</button><div class="notice info">Sách đã có giữ nguyên giá lúc bán. Giảm giá, tổng tiền, tồn kho, công nợ và báo cáo được tính lại khi lưu.</div>`,
    data:(form,d)=>({date:d.get('date'),customerId:d.get('customerId'),paid:Number(d.get('paid')),items:editLines(form)})},
  receipts:{title:'Sửa phiếu thu',
    body:item=>`<div class="form-grid">${readonlyField('Mã phiếu thu',item.id)}${field('Ngày thu tiền','date','date',String(item.date).slice(0,10))}${customerField(item.customerId,'customerRename')}${field('Số tiền thu (VNĐ)','amount','number',Number(item.amount),{min:1,step:1})}</div><div class="notice info">Nợ trước khi thu: ${money(item.debtBefore)}. Công nợ được tính lại khi lưu.</div>`,
    data:(form,d)=>({date:d.get('date'),customerId:d.get('customerId'),amount:Number(d.get('amount'))})},
  returns:{title:'Sửa phiếu trả sách',
    body:item=>`<div class="form-grid">${readonlyField('Mã phiếu trả',item.id)}${readonlyField('Hóa đơn mua',item.invoiceId)}${customerField(item.customerId)}${field('Ngày lập','date','date',String(item.date).slice(0,10))}</div><div class="section-label">Sách khách trả · nhập 0 nếu không trả</div><div class="return-lines">${returnTable(state.invoices.find(invoice=>invoice.id===item.invoiceId),item)}</div><div class="notice info">Hóa đơn mua là khóa của phiếu nên không sửa. Phí hao mòn, tiền hoàn, tồn kho và công nợ được tính lại khi lưu.</div>`,
    data:(form,d)=>({date:d.get('date'),items:returnLinesOf(form).filter(line=>line.qty>0).map(({bookId,qty,condition})=>({bookId,qty,condition}))})},
  memberships:{title:'Sửa thẻ thành viên',
    body:item=>{const start=membershipStartOf(item);return `<div class="form-grid">${readonlyField('Mã thẻ',item.id)}${customerField(item.customerId)}${field('Ngày lập thẻ','start','date',start)}${selectField('Hạng thẻ','tier',[0,1,2].map(tier=>[tier,`Hạng ${tier+1} · Giảm ${num(state.settings.memberDiscounts[tier])}%`]),item.tier)}${selectField('Thời hạn','duration',[['month','Thẻ tháng'],['year','Thẻ năm']],item.duration)}</div><div class="notice info">Mức giảm, phí đăng ký và ngày hết hạn được tính lại khi lưu.</div>`;},
    data:(form,d)=>({start:d.get('start'),tier:Number(d.get('tier')),duration:d.get('duration')})},
  markdowns:{title:'Sửa phiếu sách giảm giá',
    body:item=>`<div class="wide-detail"><div class="form-grid">${readonlyField('Mã phiếu giảm giá',item.id)}${field('Ngày lập','date','date',String(item.date).slice(0,10))}${field('Lý do giảm giá / xuất hủy','reason','text',item.reason||'',{extra:'maxlength="200"'})}</div>${markdownTable(slipLines(item).map(line=>markdownLineRow(line)).join(''),'data-edit-lines="markdown"')}<button class="btn btn-secondary btn-small" type="button" data-action="add-edit-line">＋ Thêm dòng sách</button></div>`,
    data:(form,d)=>({date:d.get('date'),reason:d.get('reason'),items:markdownLines(form).map(({bookId,qty,damage})=>({bookId,qty,damage}))})},
  suppliers:{title:'Sửa nhà cung cấp',createTitle:'Thêm nhà cung cấp',
    body:item=>`<div class="form-grid">${readonlyField('Mã nhà cung cấp',item.id||'Tự động tạo')}${field('Tên nhà cung cấp','name','text',item.name||'',{extra:'maxlength="150"'})}${field('Số điện thoại','phone','tel',item.phone||'',{required:false})}${field('Email','email','email',item.email||'',{required:false})}${field('Địa chỉ','address','text',item.address||'',{required:false,extra:'maxlength="255"'})}</div>`,
    data:(form,d)=>({name:d.get('name'),phone:d.get('phone'),email:d.get('email'),address:d.get('address')})},
  orders:{title:'Sửa thông tin nhận hàng',
    body:item=>`<div class="form-grid">${readonlyField('Mã đơn hàng',item.id)}${field('Họ tên người nhận','recipientName','text',item.recipientName||'',{extra:'maxlength="100"'})}${field('Số điện thoại người nhận','recipientPhone','tel',item.recipientPhone||'')}${field('Địa chỉ nhận hàng','shippingAddress','text',item.shippingAddress||'',{extra:'maxlength="200"'})}</div>`,
    data:(form,d)=>({recipientName:d.get('recipientName'),recipientPhone:d.get('recipientPhone'),shippingAddress:d.get('shippingAddress')})},
  returnRequests:{title:'Sửa yêu cầu trả sách',
    body:item=>`<div class="form-grid">${readonlyField('Mã yêu cầu',item.id)}${readonlyField('Đơn hàng',item.orderId)}${field('Lý do trả','reason','text',item.reason||'',{extra:'minlength="5" maxlength="500"'})}</div>`,
    data:(form,d)=>({reason:d.get('reason')})},
};
function recordModal(type,id=''){
  if(!canChangeRecord(type,id?'edit':'create')){toast(`Tài khoản hiện tại không có quyền ${id?'sửa':'thêm'} ${recordInfo[type].label}.`,'error');return;}
  if(type==='promotions'){loadPromotion(id);return;}
  const editor=recordEditors[type],item=id?recordInfo[type].get(id):{};if(!item)return;
  openModal(id?`${editor.title} · ${escapeHTML(id)}`:editor.createTitle,`<form data-form="record"><input type="hidden" name="recordType" value="${type}"/><input type="hidden" name="recordId" value="${escapeHTML(id)}"/>${editor.body(item)}${modalEntryActions(id?'Lưu thay đổi':'Lưu',false)}</form>`);
  refreshRecordLines(document.querySelector('#modal-root [data-form="record"]'));
  // Tên ô trùng với biểu mẫu phía sau nên đổi mã ô để nhãn trỏ đúng vào hộp thoại.
  document.querySelectorAll('#modal-root .field > label[for]').forEach(label=>{const input=label.parentElement.querySelector('[id="'+label.htmlFor+'"]');if(input&&!label.htmlFor.startsWith('picker-')){input.id='record-'+input.id;label.htmlFor=input.id;}});
}
async function handleRecord(form){
  const d=new FormData(form),type=String(d.get('recordType')),id=String(d.get('recordId')||''),label=recordInfo[type].label;
  const result=await sendRecord(id?'PUT':'POST',type,id,recordEditors[type].data(form,d));
  closeModal();render();toast(`${id?'Đã sửa':'Đã thêm'} ${label} ${result.id}.`);
}
// Chương trình khuyến mãi dùng lại chính biểu mẫu lập chương trình.
function loadPromotion(id){
  const item=recordInfo.promotions.get(id),form=document.querySelector('form[data-form="promotion"]');if(!item||!form)return;
  form.reset();
  const gift=(item.giftBookItems||[])[0],fixed=item.discountType==='fixed';
  const values={code:item.id,name:item.name,start:String(item.start).slice(0,10),end:String(item.end).slice(0,10),minInvoice:item.minInvoice||0,maxInvoice:item.maxInvoice??'',discountType:fixed?'fixed':'percent',giftBook:item.giftBook?'1':'0',giftQty:gift?.qty||1};
  if(fixed)values.fixedDiscount=item.fixedDiscount;else Object.assign(values,{discountRate:item.discountRate??item.discount??0,discountCap:item.discountCap||''});
  for(const [name,value] of Object.entries(values))form.elements[name].value=value;
  bindLiveCalculations();
  selectPickerItem(pickerRoot(form.elements.giftBookId),gift?.bookId||'');
  form.querySelector('[type="submit"]').textContent='Lưu thay đổi';
  form.scrollIntoView({behavior:'smooth',block:'center'});form.elements.name.focus({preventScroll:true});
}
function renderImportResults(){
  const query=lookupFilters.importQuery,supplierName=item=>state.suppliers.find(supplier=>supplier.id===item.supplierId)?.name||'—';
  const receipts=newestFirst(state.importReceipts).filter(item=>inLookupDates(item.date,'import')&&(containsText(`${item.id} ${supplierName(item)}`,query)||itemsContain(item.items,query)));
  return lookupDateNotice('import')+recordTable('imports',['Mã phiếu','Ngày nhập','Nhà cung cấp','Người lập','Sách nhập','Tổng cộng','Thao tác'],receipts.map(item=>[refLink('import',item.id),dateVN(item.date),escapeHTML(supplierName(item)),escapeHTML(item.createdBy||'—'),bookLines(item.items),money(item.total),recordButtons('imports',item.id)]),state.importReceipts.length?'Không tìm thấy phiếu nhập phù hợp.':'Chưa có phiếu nhập.');
}
function supplierList(){
  return recordTable('suppliers',['Mã','Tên nhà cung cấp','Điện thoại','Email','Địa chỉ','Thao tác'],state.suppliers.filter(item=>containsText(`${item.id} ${item.name} ${item.phone||''} ${item.email||''} ${item.address||''}`,lookupFilters.supplierQuery)).map(item=>[escapeHTML(item.id),`<button type="button" class="book-title-link" data-action="view-supplier" data-id="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`,escapeHTML(item.phone||'—'),escapeHTML(item.email||'—'),escapeHTML(item.address||'—'),recordButtons('suppliers',item.id)]),quickEmpty('supplier','Chưa có nhà cung cấp.'));
}
function renderImport(){
  const body=`<form data-form="import"><div class="form-grid">${readonlyField('Mã phiếu nhập','Tự động tạo')}${field('Ngày nhập','date','date',todayISO())}<div class="field"><label>Nhà cung cấp</label><select name="supplier" required>${supplierOptions()}</select></div><div class="field"><label>Người lập phiếu</label><input value="${escapeHTML(activeUser()?.name||'')}" readonly /></div></div><div class="section-label">Danh sách sách nhập</div><div id="import-lines" class="line-items">${lineRow('import',0)}</div><button class="btn btn-secondary btn-small" type="button" data-action="add-import-line">＋ Thêm dòng sách</button>${entryActions('Lưu phiếu nhập',`<button type="button" class="btn btn-secondary" data-action="calculate-import">Tính tiền</button>`)}</form>`;
  const result=`<div class="result-card"><h3>Thông tin kết quả</h3><div class="result-line"><span>Số dòng sách</span><strong id="import-count">1 dòng</strong></div><div class="result-line"><span>Tổng số lượng nhập</span><strong id="import-qty">1 quyển</strong></div><div class="result-total"><span>Tổng cộng</span><strong id="import-total">${money(0)}</strong></div><p class="form-hint">Thành tiền từng dòng = Số lượng × Đơn giá nhập. Tồn kho được cập nhật sau khi lưu thành công.</p></div>`;
  return pageHeading('Lập phiếu nhập sách','Nhập sách từ nhà cung cấp và cập nhật tồn kho.')+`<div class="form-layout">${panel('Thông tin phiếu nhập','Dấu * thể hiện trường bắt buộc; người lập phiếu được lấy từ tài khoản đăng nhập.',body)}${panel('Kết quả tính toán','Tự động tính theo thông tin đã nhập.',result)}</div>`+
    panel('Phiếu nhập đã lập','Tìm, xem chi tiết, sửa hoặc xóa phiếu; tồn kho được tính lại theo phiếu.',quickSearch('import','Mã phiếu, nhà cung cấp hoặc sách','VD: PN0001, Fahasa, Đắc nhân tâm...'))+
    panel('Nhà cung cấp','Bấm tên nhà cung cấp để xem các lần đã nhập sách.',`<div class="reference-panel-head"><span>${state.suppliers.length} nhà cung cấp</span>${canChangeRecord('suppliers','create')?'<button type="button" class="btn btn-primary btn-small" data-action="add-supplier">＋ Thêm nhà cung cấp</button>':''}</div>`+quickSearch('supplier','Mã, tên, điện thoại, email hoặc địa chỉ','VD: Fahasa, 028...',''));
}
// ===== Ô gõ để tìm rồi chọn, dùng chung cho mọi danh sách dài (khách hàng, sách, hóa đơn) =====
const PICKER_LIMIT=8;
const foldText=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/\s+/g,' ').trim();
const digitsOnly=value=>String(value??'').replace(/\D/g,'');
const isPhoneQuery=value=>/^[\d\s.()+-]+$/.test(value)&&digitsOnly(value)!=='';
function matchCustomers(customers,query){
  const text=foldText(query),digits=digitsOnly(query);
  if(!text)return customers;
  if(isPhoneQuery(query))return customers.filter(customer=>digitsOnly(customer.phone).includes(digits));
  return customers.filter(customer=>foldText(customer.name).includes(text)||foldText(customer.id).includes(text));
}
function matchBooks(query){
  const text=foldText(query);
  return text?state.books.filter(book=>[book.id,book.name,book.author,book.publisher].some(value=>foldText(value).includes(text))):state.books;
}
function matchInvoices(query){
  const text=foldText(query),digits=digitsOnly(query),byPhone=isPhoneQuery(query);
  const newestFirst=state.invoices.slice().reverse().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  if(!text)return newestFirst;
  return newestFirst.filter(invoice=>{
    const customer=customerById(invoice.customerId);
    if(byPhone)return digitsOnly(customer?.phone).includes(digits)||digitsOnly(invoice.id).includes(digits);
    return foldText(invoice.id).includes(text)||foldText(customer?.name).includes(text);
  });
}
const customerPicker={
  noun:'khách',placeholder:'Gõ số điện thoại hoặc tên khách...',
  get:id=>customerById(id),find:query=>matchCustomers(state.customers,query),
  label:customer=>`${customer.name} · ${customer.phone||customer.id}`,
  describe:customer=>[customer.name,`${customer.phone||'Chưa có SĐT'} · ${customer.id}${customer.debt>0?` · Nợ ${money(customer.debt)}`:''}`],
};
const bookPicker={
  noun:'sách',placeholder:'Gõ tên sách, mã hoặc tác giả...',
  get:id=>bookById(id),find:matchBooks,
  label:book=>`${book.name} · ${book.id}`,
  describe:book=>[book.name,`${book.id} · ${bookBy(book.id)} · Tồn ${num(book.stock)}`],
};
const addCustomerOption=()=>canAddCustomer()?'<button type="button" tabindex="-1" class="picker-option picker-option-add" data-action="quick-add-customer">＋ Thêm khách mới</button>':'';
function renameCustomerOption(root){
  const customer=customerById(root.dataset.last);
  return customer&&canEditCustomer(customer.id)?`<button type="button" tabindex="-1" class="picker-option picker-option-add" data-action="quick-edit-customer">Sửa tên / SĐT của ${escapeHTML(customer.name)}</button>`:'';
}
// find('') trả về toàn bộ danh sách; describe trả về dòng chính và dòng phụ; label là chữ hiện trong ô sau khi chọn.
const searchPickers={
  customer:customerPicker,
  // Dùng trong biểu mẫu Sửa: gõ tên/SĐT chưa có thì đổi thông tin khách hiện tại hoặc thêm khách mới.
  customerEdit:{...customerPicker,footer:root=>renameCustomerOption(root)+addCustomerOption()},
  customerRename:{...customerPicker,footer:root=>renameCustomerOption(root)},
  // Dùng ở màn hình được thêm khách ngay tại chỗ: bán sách và đăng ký thẻ.
  customerOrNew:{...customerPicker,
    emptyHint:()=>canAddCustomer()?'':' Vui lòng nhờ Quản lý thêm khách.',
    footer:()=>addCustomerOption(),
  },
  debtCustomer:{...customerPicker,noun:'khách còn nợ',find:query=>matchCustomers(state.customers.filter(customer=>Number(customer.debt)>0),query)},
  book:bookPicker,
  bookCover:{...bookPicker,noun:'ảnh bìa',placeholder:'Gõ tên sách có ảnh bìa muốn dùng...',
    find:query=>matchBooks(query).filter(book=>book.cover),
    get:cover=>state.books.find(book=>book.cover===cover),value:book=>book.cover,
    label:book=>`Ảnh bìa · ${book.name}`,describe:book=>[book.name,`Ảnh bìa của sách ${book.id}`]},
  invoice:{
    noun:'hóa đơn',placeholder:'Gõ mã hóa đơn, tên hoặc số điện thoại khách...',
    get:id=>state.invoices.find(invoice=>invoice.id===id),find:matchInvoices,
    label:invoice=>`${invoice.id} · ${customerById(invoice.customerId)?.name||'Khách lẻ'}`,
    describe:invoice=>{const customer=customerById(invoice.customerId);return [`${invoice.id} · ${customer?.name||'Khách lẻ'}`,`${dateVN(invoice.date)} · ${customer?.phone||'Chưa có SĐT'} · ${money(invoice.total)}`];},
  },
};
let pickerCount=0;
const pickerValueOf=(picker,item)=>picker.value?picker.value(item):item.id;
// Mỗi ô tìm là một khối .search-picker độc lập nên cùng một biểu mẫu có thể có nhiều ô (nhiều dòng sách).
function pickerField(kind,name,label,{id='',className='',value='',required=true}={}){
  const picker=searchPickers[kind],key=id||`picker-${++pickerCount}`,item=value?picker.get(value):null;
  return `<div class="field search-picker ${className}" data-picker="${kind}" data-last="${escapeHTML(item?value:'')}"><label for="${key}-search">${label}</label><input type="hidden" name="${name}" value="${escapeHTML(item?value:'')}"/><input id="${key}-search" data-picker-input type="text" autocomplete="off" ${required?'required':''} value="${escapeHTML(item?picker.label(item):'')}" placeholder="${picker.placeholder}" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${key}-list"/><div id="${key}-list" class="picker-list" role="listbox" aria-label="${label}" hidden></div></div>`;
}
const pickerRoot=element=>element?.closest?.('.search-picker')||null;
const pickerParts=root=>({picker:searchPickers[root.dataset.picker],hidden:root.querySelector('input[type="hidden"]'),input:root.querySelector('[data-picker-input]'),list:root.querySelector('.picker-list')});
function closePicker(root){
  const {input,list}=pickerParts(root);
  list.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');
}
function showPicker(root){
  const {picker,hidden,input,list}=pickerParts(root);
  // Đã chọn rồi thì mở lại danh sách đầy đủ để đổi lựa chọn.
  const query=hidden.value?'':input.value.trim();
  const matches=picker.find(query),shown=matches.slice(0,PICKER_LIMIT);
  const options=shown.map((item,index)=>{const [main,detail]=picker.describe(item),active=index===0&&Boolean(query);return `<button type="button" tabindex="-1" role="option" id="${list.id}-${index}" class="picker-option ${active?'active':''}" aria-selected="${active}" data-action="pick-search-item" data-id="${escapeHTML(pickerValueOf(picker,item))}"><strong>${escapeHTML(main)}</strong><span>${escapeHTML(detail)}</span></button>`;}).join('');
  const note=!matches.length?`<p class="picker-note">${query?`Không tìm thấy ${picker.noun} “${escapeHTML(query)}”.`:`Chưa có ${picker.noun} nào.`}${picker.emptyHint?.()||''}</p>`:matches.length>shown.length?`<p class="picker-note">Còn ${num(matches.length-shown.length)} ${picker.noun} khác, gõ thêm để thu hẹp.</p>`:'';
  list.innerHTML=options+note+(picker.footer?.(root)||'');list.hidden=false;list.scrollTop=0;
  input.setAttribute('aria-expanded','true');
  if(shown.length&&query)input.setAttribute('aria-activedescendant',`${list.id}-0`);else input.removeAttribute('aria-activedescendant');
  // Trong hộp thoại, kéo danh sách vào vùng nhìn thấy để không bị che ở mép dưới.
  if(root.closest('.modal'))list.scrollIntoView({block:'nearest'});
}
function movePickerOption(root,step){
  const {input,list}=pickerParts(root);
  if(list.hidden)showPicker(root);
  const options=[...list.querySelectorAll('.picker-option')];if(!options.length)return;
  const current=options.findIndex(option=>option.classList.contains('active'));
  const next=current<0?(step>0?0:options.length-1):(current+step+options.length)%options.length;
  options.forEach((option,index)=>{option.classList.toggle('active',index===next);if(option.getAttribute('role')==='option')option.setAttribute('aria-selected',String(index===next));});
  options[next].scrollIntoView({block:'nearest'});
  if(options[next].id)input.setAttribute('aria-activedescendant',options[next].id);else input.removeAttribute('aria-activedescendant');
}
// Gõ chữ mà chưa chọn mục nào thì trình duyệt chặn lưu và chỉ đúng ô cần sửa.
function checkPickerText(root){
  const {picker,hidden,input}=pickerParts(root);
  input.setCustomValidity(input.value.trim()&&!hidden.value?`Hãy chọn ${picker.noun} trong danh sách gợi ý${picker.footer?', hoặc dùng nút thêm / sửa khách ở cuối danh sách':''}.`:'');
}
// Ghi mã đã chọn rồi phát sự kiện change để các phần tính toán sẵn có tự cập nhật.
function setPickerValue(root,value){
  const {hidden}=pickerParts(root);
  hidden.value=value;if(value)root.dataset.last=value;checkPickerText(root);hidden.dispatchEvent(new Event('change',{bubbles:true}));
}
function selectPickerItem(root,value){
  if(!root)return;
  const {picker,input}=pickerParts(root),item=value?picker.get(value):null;
  input.value=item?picker.label(item):'';
  closePicker(root);setPickerValue(root,item?value:'');
}
// Dùng cho ô chỉ bắt buộc trong một số trường hợp; khi không dùng tới thì xóa luôn nội dung cũ.
function setPickerRequired(field,required){
  const root=pickerRoot(field);if(!root)return;
  const {input}=pickerParts(root);
  input.required=required;
  if(!required&&input.value)selectPickerItem(root,'');
}
// Ô khách đã mở hộp thoại thêm/sửa nhanh; nhận lại kết quả sau khi lưu.
let quickCustomerTarget=null;
function quickCustomerModal(source){
  if(!canAddCustomer()){toast('Tài khoản hiện tại không có quyền thêm khách hàng mới.','error');return;}
  const root=pickerRoot(source);if(!root)return;quickCustomerTarget=root;
  const {hidden,input}=pickerParts(root),query=hidden.value?'':input.value.trim(),isPhone=isPhoneQuery(query);
  closePicker(root);
  openModal('Thêm khách mới',`<form data-form="quick-customer"><div class="form-grid">${field('Họ tên','name','text',isPhone?'':query,{extra:'maxlength="100"'})}${field('Số điện thoại','phone','tel',isPhone?digitsOnly(query):'',{hint:'Chỉ nhập chữ số, ví dụ 0901234567.'})}</div><div class="notice info">Khách mới có công nợ ban đầu 0 đ. Các thông tin khác có thể bổ sung sau ở mục Tra cứu khách hàng.</div>${modalEntryActions('Lưu & chọn khách',false)}</form>`,'',{keep:true});
  document.querySelector(`#modal-root [name="${isPhone||!query?'name':'phone'}"]`)?.focus();
}
// Không gọi render(): biểu mẫu đang nhập phía sau phải được giữ nguyên.
async function handleQuickCustomer(form){
  if(!canAddCustomer())throw new Error('Tài khoản hiện tại không có quyền thêm khách hàng mới.');
  const d=new FormData(form),name=String(d.get('name')||'').trim(),phone=String(d.get('phone')||'').trim();
  if(!name)throw new Error('Vui lòng nhập họ tên.');
  if(!/^\d{9,11}$/.test(phone))throw new Error('Số điện thoại cần có từ 9 đến 11 chữ số.');
  const owner=state.customers.find(customer=>digitsOnly(customer.phone)===phone);
  if(owner)throw new Error(`Số điện thoại đã được sử dụng bởi khách ${owner.name} (${owner.id}).`);
  const id=uid('KH');
  state.customers.push({id,name,phone,birthDate:'',address:'',email:'',debt:0,openingDebt:0,totalSpent:0,membership:null});
  addNotification(`Đã thêm khách hàng mới ${id} (${name}).`,'info');
  await save();closeModal();selectPickerItem(quickCustomerTarget,id);toast(`Đã thêm khách ${name} và chọn vào biểu mẫu.`);
}
// Sửa tên/SĐT ngay trong biểu mẫu đang mở; mã khách giữ nguyên nên mọi phiếu của khách tự hiện thông tin mới.
function quickEditCustomerModal(source){
  const box=source.closest('.customer-field')||source.closest('.field'),root=pickerRoot(source)||box?.querySelector('.search-picker');
  const customer=customerById(root?root.dataset.last:box?.dataset.customer);if(!customer)return;
  if(!canEditCustomer(customer.id)){toast('Tài khoản hiện tại không có quyền sửa thông tin khách hàng này.','error');return;}
  let typed='';
  if(root){const {hidden,input}=pickerParts(root);typed=hidden.value?'':input.value.trim();closePicker(root);}
  quickCustomerTarget=root||box;
  const isPhone=isPhoneQuery(typed);
  openModal('Sửa tên / số điện thoại khách',`<form data-form="quick-edit-customer"><div class="form-grid">${field('Mã khách hàng','customerId','text',customer.id,{extra:'readonly'})}${field('Họ tên','name','text',typed&&!isPhone?typed:customer.name,{extra:'maxlength="100"'})}${field('Số điện thoại','phone','tel',typed&&isPhone?digitsOnly(typed):customer.phone,{hint:'Chỉ nhập chữ số, ví dụ 0901234567.'})}</div><div class="notice info">Thông tin mới áp dụng cho hồ sơ và mọi phiếu của khách này. Nếu là người khác, hãy chọn hoặc thêm khách mới.</div>${modalEntryActions('Lưu thông tin khách',false)}</form>`,'',{keep:true});
}
async function handleQuickEditCustomer(form){
  const d=new FormData(form),id=String(d.get('customerId')),name=String(d.get('name')||'').trim(),phone=String(d.get('phone')||'').trim(),customer=customerById(id);
  if(!customer)throw new Error('Không tìm thấy khách hàng.');
  if(!canEditCustomer(id))throw new Error('Tài khoản hiện tại không có quyền sửa thông tin khách hàng này.');
  if(!name)throw new Error('Vui lòng nhập họ tên.');
  if(!/^\d{9,11}$/.test(phone))throw new Error('Số điện thoại cần có từ 9 đến 11 chữ số.');
  const owner=state.customers.find(item=>item.id!==id&&digitsOnly(item.phone)===phone);
  if(owner)throw new Error(`Số điện thoại đã được sử dụng bởi khách ${owner.name} (${owner.id}).`);
  customerSearchIndex.delete(customer);
  Object.assign(customer,{name,phone});
  state.users.forEach(user=>{if(user.customerId===id)user.name=name;});
  addNotification(`Đã cập nhật hồ sơ khách hàng ${id} (${name}).`,'info');
  await save();closeModal();
  const target=quickCustomerTarget;
  if(target?.matches('.search-picker'))selectPickerItem(target,id);
  else if(target)target.querySelector('[data-customer-name]').value=`${name} · ${phone}`;
  toast(`Đã cập nhật khách ${name}.`);
}
// Ô khách trong biểu mẫu Sửa kèm nút sửa nhanh tên/SĐT; kind trống nghĩa là không đổi sang khách khác được.
function customerField(id,kind=''){
  const customer=customerById(id),button=customer&&canEditCustomer(id)?'<button type="button" class="link-button" data-action="quick-edit-customer">Sửa tên / SĐT khách</button>':'';
  return `<div class="customer-field" data-customer="${escapeHTML(id)}">${kind?pickerField(kind,'customerId','Khách hàng',{value:id}):`<div class="field"><label>Khách hàng</label><input data-customer-name value="${escapeHTML(customer?`${customer.name} · ${customer.phone||customer.id}`:id)}" readonly /></div>`}${button}</div>`;
}
function saleList(){
  return lookupDateNotice('sale')+recordTable('invoices',['Mã hóa đơn','Ngày lập','Khách hàng','Số điện thoại','Sách bán','Tổng tiền','Đã trả','Còn nợ','Thao tác'],newestFirst(state.invoices.filter(item=>item.orderType!=='online'&&quickMatch('sale',{date:item.date,text:item.id,customerId:item.customerId,items:[...item.items,...(item.giftItems||[])]}))).map(item=>[escapeHTML(item.id),dateVN(item.date),escapeHTML(customerById(item.customerId)?.name||'—'),escapeHTML(customerById(item.customerId)?.phone||'—'),bookLines(item.items),money(item.total),money(item.paid||0),money(item.debt||0),recordButtons('invoices',item.id)]),quickEmpty('sale','Chưa có hóa đơn.'));
}
function renderSales(){
  const body=`<form data-form="sale"><div class="form-grid">${readonlyField('Mã hóa đơn','Tự động tạo')}${field('Ngày lập','date','date',todayISO())}${pickerField('customerOrNew','customerId','Khách hàng',{id:'sale-customer'})}</div><div id="sale-customer-info" class="context-info">Tìm và chọn khách hàng để xem thông tin liên quan và công nợ hiện tại.</div><div class="section-label">Danh sách sách bán</div><div id="sale-lines" class="line-items">${saleLineRow()}</div><button class="btn btn-secondary btn-small" type="button" data-action="add-sale-line">＋ Thêm sách</button><div id="sale-gift-details" class="notice info" style="margin-top:14px" hidden></div><div class="form-grid" style="margin-top:16px">${field('Số tiền khách thanh toán (VNĐ)','paid','number',0,{min:0,step:1,hint:'Nhập số tiền khách thực trả; hệ thống tính tiền thừa hoặc công nợ.'})}</div><div class="notice info">Giá bán = ${Math.round(state.settings.salePriceFactor*100)}% giá nhập; tồn sau bán phải còn ít nhất ${state.settings.minStockAfterSale} quyển; công nợ tối đa ${money(state.settings.maxDebt)}.</div>${entryActions('Lưu & lập hóa đơn',`<button type="button" class="btn btn-secondary" data-action="calculate-sale">Tính hóa đơn</button>`)}</form>`;
  const result=`<div class="result-card"><h3>Thông tin kết quả</h3><div class="result-line"><span>Tạm tính</span><strong id="sale-subtotal">${money(0)}</strong></div><div class="result-line"><span>Giảm giá</span><strong id="sale-discount">${money(0)}</strong></div><div class="result-line"><span>Tổng thanh toán</span><strong id="sale-total">${money(0)}</strong></div><div class="result-line"><span>Tiền khách đưa</span><strong id="sale-paid">${money(0)}</strong></div><div class="result-total"><span>Còn nợ / Tiền thừa</span><strong id="sale-balance">${money(0)}</strong></div><p class="form-hint" id="sale-benefit">Chọn khách hàng và sách để xem ưu đãi.</p></div>`;
  return pageHeading('Lập hóa đơn bán sách','Nhân viên có thể xem tồn sách và công nợ khách hàng ngay trên màn hình lập hóa đơn.')+`<div class="form-layout">${panel('Thông tin hóa đơn','Thông tin nhập liệu và bán sách.',body)}${panel('Kết quả tính toán','Thông tin kết quả được cập nhật theo các dòng sách.',result)}</div>`+
    panel('Hóa đơn đã lập','Hóa đơn bán tại quầy. Hóa đơn của đơn trực tuyến xem ở mục Tra cứu hóa đơn.',quickSearch('sale','Mã hóa đơn, tên khách, số điện thoại hoặc sách','VD: HD0001, 0901234567...'));
}
function receiptList(){
  return lookupDateNotice('receipt')+recordTable('receipts',['Mã phiếu','Ngày thu','Khách hàng','Số điện thoại','Nợ trước thu','Số tiền thu','Nợ sau thu','Thao tác'],newestFirst(state.receipts).filter(item=>quickMatch('receipt',{date:item.date,text:item.id,customerId:item.customerId})).map(item=>[escapeHTML(item.id),dateVN(item.date),escapeHTML(customerById(item.customerId)?.name||'—'),escapeHTML(customerById(item.customerId)?.phone||'—'),money(item.debtBefore),money(item.amount),money(item.debtAfter),recordButtons('receipts',item.id)]),quickEmpty('receipt','Chưa có phiếu thu.'));
}
function renderReceipt(){
  const body=`<form data-form="receipt"><div class="form-grid">${readonlyField('Mã phiếu thu','Tự động tạo')}${field('Ngày thu tiền','date','date',todayISO())}${pickerField('debtCustomer','customerId','Khách hàng còn nợ',{id:'receipt-customer'})}${field('Số tiền thu (VNĐ)','amount','number','',{min:1,step:1,placeholder:'Nhập số tiền > 0',extra:'inputmode="numeric" onkeydown="if([\'-\',\'+\',\'e\',\'E\'].includes(event.key))event.preventDefault()"'})}</div><div id="receipt-customer-context" class="context-info">Chọn khách hàng để xem số nợ hiện tại trước khi nhập khoản thu.</div>${entryActions('Lưu phiếu thu')}</form>`;
  const result=`<div class="result-card"><h3>Công nợ khách hàng</h3><div class="result-line"><span>Nợ trước thu</span><strong id="debt-before">${money(0)}</strong></div><div class="result-line"><span>Số tiền thu</span><strong id="debt-amount">${money(0)}</strong></div><div class="result-total"><span>Nợ còn lại</span><strong id="debt-after">${money(0)}</strong></div><p class="form-hint">Số nợ sau thu = Nợ trước thu − Số tiền thu.</p></div>`;
  return pageHeading('Lập phiếu thu tiền nợ','Ghi nhận tiền khách thanh toán và cập nhật công nợ.')+`<div class="form-layout">${panel('Thông tin phiếu thu','Chọn khách hàng để xem công nợ trước khi nhập số tiền.',body)}${panel('Kết quả','Số nợ được hiển thị trước và sau khi thu.',result)}</div>`+
    panel('Phiếu thu đã lập','Sửa hoặc xóa phiếu; công nợ khách hàng được tính lại theo phiếu.',quickSearch('receipt','Mã phiếu, tên khách hoặc số điện thoại','VD: PT0001, 0901234567...'));
}
function renderReturnRequestPanel(){
  if(!['manager','cashier'].includes(state.role)) return '';
  const requests=(state.returnRequests||[]).filter(item=>['CHO_TIEP_NHAN','DA_TIEP_NHAN'].includes(item.status));
  const rows=requests.map(item=>{
    const order=(state.orders||[]).find(row=>row.id===item.orderId);
    const actions=item.status==='CHO_TIEP_NHAN'
      ? `<button type="button" class="btn btn-primary btn-small" data-action="return-request-accept" data-id="${escapeHTML(item.id)}">Xác nhận</button><button type="button" class="btn btn-danger btn-small" data-action="return-request-reject" data-id="${escapeHTML(item.id)}">Từ chối</button>`
      : `<button type="button" class="btn btn-primary btn-small" data-action="return-request-complete" data-id="${escapeHTML(item.id)}">Hoàn tất sau BM4</button>`;
    return `<tr><td>${escapeHTML(item.orderId)}</td><td>${escapeHTML(order?.invoiceId||'—')}</td><td>${escapeHTML(item.customerName||item.customerId)}</td><td>${dateVN(item.createdAt)}</td><td>${escapeHTML(item.reason||'—')}</td><td>${statusBadge(returnStatusLabel(item.status),item.status==='DA_TIEP_NHAN'?'info':'warning')}</td><td><div class="staff-order-actions">${actions}</div></td></tr>`;
  }).join('');
  return panel('Yêu cầu trả hàng từ khách hàng','Chọn “Xác nhận” để tiếp nhận hoặc “Từ chối” và chọn lý do. Yêu cầu đã xác nhận chỉ hoàn tất sau khi lập đủ phiếu trả sách BM4.',`<div class="table-wrap"><table><thead><tr><th>Đơn mua</th><th>Hóa đơn</th><th>Khách hàng</th><th>Ngày gửi</th><th>Lý do khách yêu cầu</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${rows||'<tr><td colspan="7">Không có yêu cầu trả đang chờ xử lý.</td></tr>'}</tbody></table></div>`);
}
function returnList(){
  return lookupDateNotice('return')+recordTable('returns',['Mã phiếu','Ngày lập','Hóa đơn mua','Khách hàng','Số điện thoại','Sách trả','Giá trị chấp nhận','Cấn trừ nợ','Tiền hoàn','Thao tác'],newestFirst(state.returns).filter(item=>quickMatch('return',{date:item.date,text:`${item.id} ${item.invoiceId}`,customerId:item.customerId,items:slipLines(item)})).map(item=>[escapeHTML(item.id),dateVN(item.date),escapeHTML(item.invoiceId),escapeHTML(customerById(item.customerId)?.name||'—'),escapeHTML(customerById(item.customerId)?.phone||'—'),bookLines(slipLines(item)),money(item.accepted),money(item.offset||0),money(item.cashRefund||0),recordButtons('returns',item.id)]),quickEmpty('return','Chưa có phiếu trả sách.'));
}
function renderReturns(){
  const body=`<form data-form="return"><div class="form-grid">${readonlyField('Mã phiếu trả','Tự động tạo')}${field('Ngày lập','date','date',todayISO())}${pickerField('invoice','invoiceId','Hóa đơn mua',{id:'return-invoice',className:'span-2'})}</div><div id="return-invoice-context" class="context-info">Tìm và chọn hóa đơn để xác định khách hàng, ngày mua và sách còn đủ điều kiện trả.</div><div class="section-label">Sách khách trả</div><div class="return-lines">${returnTable(null)}</div>${entryActions('Lưu phiếu trả sách',`<button type="button" class="btn btn-secondary" data-action="calculate-return">Tính tiền hoàn</button>`)}</form>`;
  const result=`<div class="result-card"><h3>Kết quả trả sách</h3><div class="result-line"><span>Tổng số tiền sách trả</span><strong id="return-value">${money(0)}</strong></div><div class="result-line"><span>Phí hao mòn</span><strong id="return-fee">${money(0)}</strong></div><div class="result-line"><span>Giá trị được chấp nhận</span><strong id="return-accepted">${money(0)}</strong></div><div class="result-line"><span>Cấn trừ công nợ</span><strong id="return-offset">${money(0)}</strong></div><div class="result-total"><span>Số tiền thực tế hoàn</span><strong id="return-balance">${money(0)}</strong></div></div>`;
  return pageHeading('Lập phiếu trả sách','Kiểm tra hóa đơn gốc, thời hạn và số lượng sách được trả.')+renderReturnRequestPanel()+`<div class="form-layout">${panel('Thông tin phiếu trả','Chọn hóa đơn gốc và sách khách trả.',body)}${panel('Kết quả tính toán','Giá trị hoàn trả được cấn trừ công nợ trước; phần còn lại hoàn cho khách.',result)}</div>`+
    panel('Phiếu trả sách đã lập','Sửa hoặc xóa phiếu; tồn kho và công nợ được tính lại theo phiếu.',quickSearch('return','Mã phiếu, hóa đơn, khách hàng hoặc sách','VD: TR0001, HD0001, 0901234567...'));
}
function memberList(){
  return lookupDateNotice('member')+recordTable('memberships',['Mã thẻ','Ngày lập','Mã KH','Khách hàng','Điện thoại','Email','Loại thẻ','Mức giảm','Phí đăng ký','Ngày hết hạn','Thao tác'],state.memberships.slice().reverse().filter(item=>quickMatch('member',{date:membershipStartOf(item),text:`${item.id} ${customerById(item.customerId)?.email||''}`,customerId:item.customerId})).map(item=>{const customer=customerById(item.customerId);return [escapeHTML(item.id),dateVN(membershipStartOf(item)),escapeHTML(item.customerId),escapeHTML(customer?.name||'—'),escapeHTML(customer?.phone||'—'),escapeHTML(customer?.email||'—'),item.duration==='year'?'Thẻ năm':'Thẻ tháng',`Hạng ${item.tier+1} · ${item.discount}%`,money(item.fee),dateVN(item.expires),recordButtons('memberships',item.id)];}),quickEmpty('member','Chưa có thẻ thành viên.'));
}
function renderMembers(){
  const body=`<form data-form="member"><div class="form-grid">${readonlyField('Mã thẻ','Tự động tạo')}${field('Ngày lập thẻ','date','date',todayISO())}${pickerField('customerOrNew','customerId','Khách hàng',{id:'member-customer'})}${field('Email','email','email','',{required:false,placeholder:'Không bắt buộc',extra:`maxlength="100" ${canPerform('edit-customer')?'':'readonly'}`})}<div class="field"><label>Hạng thẻ</label><select name="tier" required>${[0,1,2].map(tier=>`<option value="${tier}">Hạng ${tier+1} · Giảm ${num(state.settings.memberDiscounts[tier])}% (tối đa ${money(memberCapOf(tier))})</option>`).join('')}</select></div><div class="field"><label>Thời hạn</label><select name="duration" required><option value="month">Thẻ tháng</option><option value="year">Thẻ năm (ưu đãi ${num(state.settings.annualFeeDiscount)}%)</option></select></div></div>${entryActions('Đăng ký thẻ')}</form>`;
  return pageHeading('Đăng ký thẻ thành viên','Tạo thẻ tháng hoặc thẻ năm; ưu đãi có hiệu lực khi thẻ còn hạn.')+`<div class="form-layout">${panel('Thông tin thẻ','Chọn khách hàng, hạng thẻ và thời hạn.',body)}${panel('Bảng giá thẻ','Mức ưu đãi và phí đăng ký.',`<div class="result-line"><span>Hạng 1</span><strong>${state.settings.memberDiscounts[0]}% · ${money(state.settings.memberMonthlyFees[0])}/tháng</strong></div><div class="result-line"><span>Hạng 2</span><strong>${state.settings.memberDiscounts[1]}% · ${money(state.settings.memberMonthlyFees[1])}/tháng</strong></div><div class="result-line"><span>Hạng 3</span><strong>${state.settings.memberDiscounts[2]}% · ${money(state.settings.memberMonthlyFees[2])}/tháng</strong></div><div class="notice success">Thẻ năm: tổng phí 12 tháng sau khi giảm ${state.settings.annualFeeDiscount}%.</div>`)}</div>${panel('Thẻ đã đăng ký','Lịch sử lập thẻ, mới nhất trước.',quickSearch('member','Mã thẻ, tên khách, số điện thoại hoặc email','VD: TV0001, 0901234567...'))}`;
}
// Lọc ngày: lấy chương trình có hiệu lực trong khoảng đã chọn.
function promotionList(){
  const rows=(state.promotions||[]).slice().reverse().filter(p=>{const from=lookupFilters.promoFrom,to=lookupFilters.promoTo;return (!from||String(p.end).slice(0,10)>=from)&&(!to||String(p.start).slice(0,10)<=to)&&(containsText(`${p.id} ${p.name}`,lookupFilters.promoQuery)||Boolean(p.giftBook)&&itemsContain(p.giftBookItems,lookupFilters.promoQuery));}).map(p=>{const mode=p.discountType==='fixed'?`Giảm cố định ${money(p.fixedDiscount)}`:`${Number(p.discountRate??p.discount??0)}% · tối đa ${money(p.discountCap||0)}`;return `<tr><td class="td-main">${escapeHTML(p.id)}</td><td>${escapeHTML(p.name)}</td><td>${dateVN(p.start)} – ${dateVN(p.end)}</td><td>${money(p.minInvoice||0)}</td><td>${p.maxInvoice===null||p.maxInvoice===undefined?'Không giới hạn':money(p.maxInvoice)}</td><td>${mode}</td><td>${p.giftBook?`Có · ${(p.giftBookItems||[]).map(g=>`${escapeHTML(bookFull(g.bookId))} × ${g.qty}`).join(', ')}`:'Không'}</td><td>${String(p.end).slice(0,10)>=todayISO()?statusBadge('Còn hiệu lực','success'):statusBadge('Đã kết thúc','warning')}</td><td>${recordButtons('promotions',p.id)}</td></tr>`;}).join('');
  return lookupDateNotice('promo')+`<div class="table-wrap"><table><thead><tr><th>Mã</th><th>Tên chương trình</th><th>Thời gian</th><th>Hóa đơn tối thiểu</th><th>Hóa đơn tối đa</th><th>Hình thức giảm</th><th>Tặng sách</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${rows||'<tr><td colspan="9">'+quickEmpty('promo','Chưa có chương trình.')+'</td></tr>'}</tbody></table></div>`;
}
function renderPromotions(){
  const body=`<form data-form="promotion"><div class="form-grid">${field('Mã chương trình','code','text','Tự động tạo',{required:false,extra:'readonly'})}${field('Tên chương trình','name')}${field('Thời gian bắt đầu','start','date',todayISO())}${field('Thời gian kết thúc','end','date',todayISO())}${field('Giá trị hóa đơn tối thiểu (VNĐ)','minInvoice','number',0,{min:0,step:1})}${field('Giá trị hóa đơn tối đa (VNĐ)','maxInvoice','number','',{required:false,min:0,step:1,placeholder:'Để trống nếu không giới hạn'})}<div class="field"><label>Hình thức giảm giá</label><select name="discountType" id="promotion-discount-type"><option value="percent">Giảm theo tỷ lệ (%)</option><option value="fixed">Giảm số tiền cố định (VNĐ)</option></select></div>${field('Mức giảm giá (%)','discountRate','number',5,{min:0,max:100,step:.5})}${field('Số tiền giảm tối đa (VNĐ)','discountCap','number',50000,{min:1,step:1})}${field('Số tiền giảm cố định theo giá trị hóa đơn (VNĐ)','fixedDiscount','number','',{required:false,min:1,step:1})}<div class="field"><label>Tặng kèm sách</label><select name="giftBook" id="promotion-gift-book" required><option value="0">Không</option><option value="1">Có</option></select></div><div class="field span-2" id="promotion-gift-fields" hidden>${pickerField('book','giftBookId','Sách tặng kèm',{id:'promotion-gift',required:false})}<label for="promotion-gift-qty">Số lượng tặng / hóa đơn</label><input id="promotion-gift-qty" name="giftQty" type="number" min="1" step="1" value="1" /></div></div><div class="notice info">Khuyến mãi áp dụng theo tổng giá trị hóa đơn, không chọn lọc theo từng đầu sách (QĐ6).</div><div class="notice info">Chỉ chọn một hình thức giảm: giảm theo tỷ lệ kèm mức giảm tối đa, hoặc giảm số tiền cố định. Chương trình có tặng sách phải khai báo sách và số lượng; tồn kho được kiểm tra khi áp dụng.</div>${entryActions('Lưu chương trình')}</form>`;
  return pageHeading('Lập chương trình khuyến mãi','Khuyến mãi theo tổng giá trị hóa đơn.')+panel('Thông tin chương trình','Thiết lập điều kiện theo biểu mẫu BM6.',body)+panel('Danh sách chương trình','Các điều kiện và hình thức giảm giá đã lưu.',quickSearch('promo','Mã, tên chương trình hoặc sách tặng','VD: KM001, Tuần lễ sách...'));
}
function markdownList(){
  const each=(item,cell)=>slipLines(item).map(cell).join('<br>');
  return lookupDateNotice('slip')+recordTable('markdowns',['Mã phiếu','Ngày lập','Lý do','Sách giảm giá','Tình trạng','Tỉ lệ giảm','Đơn giá bán','Thành tiền','Thao tác'],(state.markdowns||[]).slice().reverse().filter(item=>quickMatch('slip',{date:item.date,text:`${item.id} ${item.reason||''}`,items:slipLines(item)})).map(item=>[escapeHTML(item.id),dateVN(item.date),escapeHTML(item.reason||'—'),each(item,line=>`${escapeHTML(line.bookId)} · ${escapeHTML(bookById(line.bookId)?.name||'')} × ${num(line.qty)}${markdownRemaining(item,line)<Number(line.qty)?` (còn ${num(markdownRemaining(item,line))})`:''}${bookMeta(line.bookId)}`),each(item,line=>`Hư hỏng ${num(line.damage)}%${bookMeta()}`),each(item,line=>`${num(line.discountRate)}%${bookMeta()}`),each(item,line=>money(markdownBasePrice(line))+bookMeta()),money(item.total),recordButtons('markdowns',item.id)]),quickEmpty('slip','Chưa có phiếu giảm giá.'));
}
function renderMarkdown(){
  const heavy=state.settings.damagedAtLeast50Discount,light=state.settings.damagedBelow50Discount,limit=damageThresholdPercent();
  const body=`<form data-form="markdown"><div class="form-grid">${readonlyField('Mã phiếu giảm giá','Tự động tạo')}${field('Ngày lập','date','date',todayISO())}${field('Lý do giảm giá / xuất hủy','reason','text','',{extra:'maxlength="200"'})}</div>${markdownTable(markdownLineRow({},'markdown-book'),'id="markdown-lines"')}<button class="btn btn-secondary btn-small" type="button" data-action="add-markdown-line">＋ Thêm dòng sách</button><p class="form-hint">Hư hỏng từ ${limit}% trở lên giảm ${heavy}%, dưới ${limit}% giảm ${light}%. Tối đa ${num(state.settings.maxMarkdownQty)} quyển mỗi đầu sách trong một lần (QĐ7).</p>${entryActions('Lưu phiếu')}</form>`;
  return pageHeading('Sách giảm giá','Lập danh sách sách hư hỏng cần bán giảm giá.')+panel('Danh sách sách giảm giá','Biểu mẫu BM7.',body)+panel('Phiếu đã lập','Các phiếu sách giảm giá đã lưu.',quickSearch('slip','Mã phiếu, lý do hoặc sách','VD: GG0001, rách bìa, S010...'));
}

function filteredBooks(){
  const {bookAuthor,bookPublisher,bookCategory,bookStock}=lookupFilters,minimum=Number(state.settings.minStockAfterSale);
  return state.books.filter(book=>{
    const available=availableStock(book);
    const stockHit=!bookStock||(bookStock==='out'?available<=0:bookStock==='low'?available>0&&available<=minimum:available>minimum);
    return containsText(`${book.id} ${book.name}`,lookupBookQuery)&&containsText(book.author,bookAuthor)&&containsText(book.publisher,bookPublisher)&&(!bookCategory||book.category===bookCategory)&&stockHit;
  });
}
function renderLookupBookResults(){
  const matches=filteredBooks();
  const totalPages=Math.max(1,Math.ceil(matches.length/BOOKS_PER_PAGE));
  lookupBookPage=Math.min(Math.max(1,lookupBookPage),totalPages);
  state.ui.lookupBookPage=lookupBookPage;
  state.ui.lookupBookQuery=lookupBookQuery;
  const start=(lookupBookPage-1)*BOOKS_PER_PAGE;
  const visible=matches.slice(start,start+BOOKS_PER_PAGE);
  // Màn hình hiện dạng thẻ có ảnh bìa; các cột theo BM8 chỉ dùng cho bản in và tệp Excel.
  const headers=['STT','Mã sách','Tên sách','Thể loại','Tác giả','Nhà xuất bản','Số lượng','Khả dụng','Đơn giá'];
  const rowOf=(book,index)=>[index+1,escapeHTML(book.id),escapeHTML(book.name),escapeHTML(book.category),escapeHTML(book.author),escapeHTML(book.publisher),num(book.stock),num(availableStock(book)),priceText(sellingPrice(book))];
  const cards=visible.map((book,index)=>`<article class="lookup-book-card">
    <button class="book-cover-button" type="button" data-action="view-book" data-id="${book.id}" aria-label="Xem chi tiết ${escapeHTML(book.name)}">
      <img class="lookup-book-cover" src="${escapeHTML(bookCover(book))}" alt="Bìa sách ${escapeHTML(book.name)}" width="150" height="225" loading="lazy" decoding="async" />
    </button>
    <div class="lookup-book-info"><span class="book-category-pill">${escapeHTML(book.category)}</span><small class="lookup-book-code">STT ${start+index+1} · Mã: ${escapeHTML(book.id)}</small><h3>${escapeHTML(book.name)}</h3><p>${escapeHTML(book.author)}</p><small>${escapeHTML(book.publisher)}</small><small>Số lượng: ${num(book.stock)}</small>
      <div class="lookup-book-meta"><div class="lookup-book-prices">${state.role==='customer'?'':`<b>Giá nhập: ${priceText(book.costPrice)}</b>`}<b>Giá bán: ${priceText(sellingPrice(book))}</b></div>${statusBadge(`${num(availableStock(book))} khả dụng`,availableStock(book)<=state.settings.minStockAfterSale?'warning':'success')}</div>${state.role==='customer'?'':`<small class="lookup-book-location">Vị trí kệ: ${escapeHTML(book.location||'Chưa cập nhật')}</small>`}
      <div class="book-card-actions"><button class="btn btn-secondary btn-small book-detail-button" data-action="view-book" data-id="${book.id}">Xem chi tiết</button>${canPerform('edit-book')?`<button class="btn btn-secondary btn-small" data-action="edit-book" data-id="${book.id}">Sửa thông tin</button>`:''}${state.role==='customer'?`<button class="btn btn-secondary btn-small" data-action="add-to-cart" data-id="${book.id}" ${orderableStock(book)<=0?'disabled':''}>＋ Thêm vào giỏ</button><button class="btn btn-primary btn-small" data-action="buy-now" data-id="${book.id}" ${orderableStock(book)<=0?'disabled':''}>Mua ngay</button>`:''}</div>
    </div>
  </article>`).join('');
  const pageButtons=Array.from({length:totalPages},(_,i)=>`<button class="page-number ${lookupBookPage===i+1?'active':''}" data-action="book-page" data-page="${i+1}" aria-current="${lookupBookPage===i+1?'page':'false'}">${i+1}</button>`).join('');
  const pagination=totalPages>1?`<nav class="pagination" aria-label="Phân trang sách"><button class="page-number" data-action="book-page" data-page="${Math.max(1,lookupBookPage-1)}" ${lookupBookPage===1?'disabled':''}>‹</button>${pageButtons}<button class="page-number" data-action="book-page" data-page="${Math.min(totalPages,lookupBookPage+1)}" ${lookupBookPage===totalPages?'disabled':''}>›</button></nav>`:'';
  return `<div class="book-results-heading"><span>Hiển thị ${matches.length?start+1:0}–${Math.min(start+BOOKS_PER_PAGE,matches.length)} trong ${num(matches.length)} đầu sách</span><span>Trang ${lookupBookPage}/${totalPages} · ${BOOKS_PER_PAGE} sách/trang</span></div>
    ${listOnly('books',headers,matches.map(rowOf))}
    <div class="lookup-book-grid">${cards||emptyState('Không tìm thấy sách phù hợp với điều kiện tra cứu.')}</div>${pagination}`;
}
function renderLookupBooks(){
  const categories=[...new Set(state.books.map(book=>book.category))].sort((a,b)=>a.localeCompare(b,'vi'));
  const minimum=num(state.settings.minStockAfterSale);
  return pageHeading('Tra cứu sách','')+
    panel('Điều kiện tra cứu','Có thể kết hợp nhiều tiêu chuẩn hoặc chỉ sử dụng một tiêu chuẩn đang nhớ.',
      `<div class="lookup-criteria lookup-criteria-three"><div class="field"><label for="lookup-book-search">Tên sách hoặc mã sách</label><input id="lookup-book-search" data-filter="lookup-book-search" value="${escapeHTML(lookupBookQuery)}" placeholder="Nhập tên sách hoặc mã sách..." /></div>${lookupInput('bookAuthor','Tác giả','text','Nhập tên tác giả...')}${lookupSelect('bookCategory','Thể loại',[['','Tất cả thể loại'],...categories.map(item=>[item,item])])}${lookupInput('bookPublisher','Nhà xuất bản','text','Nhập nhà xuất bản...')}${lookupSelect('bookStock','Tình trạng tồn',[['','Tất cả'],['ok',`Còn trên ${minimum} quyển`],['low',`Sắp hết (từ 1 đến ${minimum} quyển)`],['out','Hết sách khả dụng']])}${clearLookupButton}</div>
      <div id="lookup-book-results">${renderLookupBookResults()}</div>`);
}
// ===== Quá trình hoạt động của đối tượng: đọc từ nhật ký kho, nhật ký công nợ và các phiếu đã lập =====
const HISTORY_LIMIT=200;
const MOVE_NAMES={import:'Nhập kho',sale:'Bán sách',gift:'Tặng kèm khuyến mãi',return:'Khách trả sách',exchange:'Giao dịch cũ',markdown:'Giảm giá / xuất hủy',initial:'Tạo tồn ban đầu',creditSale:'Mua còn nợ',receipt:'Trả nợ',returnOffset:'Cấn trừ khi trả sách'};
const REF_ACTIONS={import:'view-import',sale:'view-invoice',gift:'view-invoice',creditSale:'view-invoice',return:'view-return',returnOffset:'view-return',receipt:'view-receipt'};
const refLink=(type,id)=>REF_ACTIONS[type]?`<button type="button" class="book-title-link" data-action="${REF_ACTIONS[type]}" data-id="${escapeHTML(id)}">${escapeHTML(id)}</button>`:escapeHTML(id);
const historyTable=(name,headers,rows,emptyText,limit=HISTORY_LIMIT)=>`<div class="table-wrap ${limit===Infinity?'':'history-table'}"><table data-history="${name}" data-list="${registerList(`history-${name}`,headers,rows)}"><thead><tr>${headers.map(header=>`<th>${header}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,limit).map(cells=>`<tr>${cells.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${headers.length}">${emptyText}</td></tr>`}</tbody></table></div>${rows.length>limit?`<p class="muted">Đang hiện ${limit} lần gần nhất trong tổng số ${num(rows.length)}.</p>`:''}`;
// Số dư sau từng lần phát sinh, mới nhất trước; số đầu kỳ = số hiện tại trừ toàn bộ phát sinh.
function runningHistory(moves,current,amountOf){
  const opening=Number(current||0)-moves.reduce((sum,move)=>sum+amountOf(move),0);let balance=opening;
  const rows=moves.map((move,index)=>({move,index})).sort((a,b)=>String(a.move.date).slice(0,10).localeCompare(String(b.move.date).slice(0,10))||a.index-b.index).map(({move})=>({move,balance:balance+=amountOf(move)}));
  return {opening,rows:rows.reverse()};
}
const signed=(value,text,good=value>=0)=>`<span class="${good?'qty-in':'qty-out'}">${value>0?'+':value<0?'−':''}${text(Math.abs(value))}</span>`;
function moveNote(move){
  const invoice=id=>state.invoices.find(item=>item.id===id),customer=id=>escapeHTML(customerById(id)?.name||id||'—');
  if(move.type==='import'){const receipt=state.importReceipts.find(item=>item.id===move.ref),line=receipt?.items.find(item=>item.bookId===move.bookId);return receipt?`${escapeHTML(state.suppliers.find(item=>item.id===receipt.supplierId)?.name||'—')} · giá nhập ${money(line?.unitCost)}`:'—';}
  if(move.type==='sale'){const sale=invoice(move.ref),line=sale?.items.find(item=>item.bookId===move.bookId);return sale?`${customer(sale.customerId)} · giá bán ${money(line?.unitPrice)}${sale.orderType==='online'?' · trực tuyến':''}`:'—';}
  if(move.type==='gift')return customer(invoice(move.ref)?.customerId);
  if(move.type==='return'){const slip=(state.returns||[]).find(item=>item.id===move.ref);return slip?`${customer(slip.customerId)} · hóa đơn ${escapeHTML(slip.invoiceId)}`:'—';}
  if(move.type==='markdown'){const slip=(state.markdowns||[]).find(item=>item.id===move.ref);return slip?`${escapeHTML(slip.reason||'—')} · hư hỏng ${num(slipLines(slip).find(line=>line.bookId===move.bookId)?.damage)}%`:'—';}
  return '—';
}
function bookActivity(book){
  const moves=state.inventoryMoves.filter(move=>move.bookId===book.id),history=runningHistory(moves,book.stock,move=>Number(move.qty||0));
  const total=(...types)=>num(Math.abs(moves.filter(move=>types.includes(move.type)).reduce((sum,move)=>sum+Number(move.qty||0),0)));
  const kpi=(label,value)=>`<div class="mini-kpi"><small>${label}</small><strong>${value}</strong></div>`;
  const waiting=Number(book.reserved)>0?(state.orders||[]).filter(order=>!['DA_HUY','HOAN_THANH'].includes(order.status)&&(order.items||[]).some(item=>item.bookId===book.id)):[];
  return `<h3 class="section-label">Tổng hợp hoạt động</h3><div class="mini-kpis book-kpis">${kpi('Tồn đầu kỳ',num(history.opening))}${kpi('Đã nhập',total('import'))}${kpi('Đã bán',total('sale'))}${kpi('Tặng kèm',total('gift'))}${kpi('Khách trả',total('return'))}${kpi('Giảm giá / xuất hủy',total('markdown'))}${kpi('Tồn hiện tại',num(book.stock))}${kpi('Đang giữ chỗ',num(book.reserved))}</div>
    ${waiting.length?`<div class="notice info">Giữ chỗ cho đơn trực tuyến: ${waiting.map(order=>`${escapeHTML(order.id)} (${escapeHTML(orderStatusLabel(order.status))})`).join(', ')}.</div>`:''}
    <h3 class="section-label">Lịch sử nhập, xuất · mới nhất trước</h3>${historyTable('book',['Ngày','Nghiệp vụ','Mã phiếu','Nội dung','Số lượng','Tồn sau đó'],history.rows.map(({move,balance})=>[dateVN(move.date),MOVE_NAMES[move.type]||escapeHTML(move.type),refLink(move.type,move.ref),moveNote(move),signed(Number(move.qty),num),`<b>${num(balance)}</b>`]),'Sách chưa có lần nhập, xuất nào.')}`;
}
function customerActivity(customer){
  const debts=runningHistory((state.debtMoves||[]).filter(move=>move.customerId===customer.id),customer.debt,move=>Number(move.amount||0));
  const debtRows=debts.rows.map(({move,balance})=>[dateVN(move.date),MOVE_NAMES[move.type]||escapeHTML(move.type),refLink(move.type,move.ref),signed(Number(move.amount),money,Number(move.amount)<0),`<b>${money(balance)}</b>`]);
  if(debts.opening)debtRows.push(['—','Nợ đầu kỳ','—','—',`<b>${money(debts.opening)}</b>`]);
  const returnRows=newestFirst((state.returns||[]).filter(item=>item.customerId===customer.id)).map(item=>[dateVN(item.date),refLink('return',item.id),refLink('sale',item.invoiceId),`${bookLines(slipLines(item))}`,money(item.accepted),money(item.offset),money(item.cashRefund)]);
  const cards=(state.memberships||[]).filter(item=>item.customerId===customer.id),current=customer.membership;
  if(current&&!cards.some(item=>item.id===current.id))cards.push(current);
  const cardRows=cards.map(item=>({...item,start:membershipStartOf({...item,customerId:customer.id})})).sort((a,b)=>String(b.expires).localeCompare(String(a.expires))).map(item=>[escapeHTML(item.id||'—'),`Hạng ${Number(item.tier||0)+1} · giảm ${num(item.discount)}%`,item.duration==='year'?'Thẻ năm':'Thẻ tháng',money(item.fee),dateVN(item.start),dateVN(item.expires),String(item.expires).slice(0,10)<todayISO()?statusBadge('Hết hạn','warning'):String(item.start).slice(0,10)>todayISO()?statusBadge('Chưa hiệu lực','warning'):statusBadge('Còn hiệu lực','success')]);
  const orderRows=(state.orders||[]).filter(order=>order.customerId===customer.id).sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(order=>[escapeHTML(order.id),dateVN(String(order.date).slice(0,10)),bookLines(order.items),money(order.payable),escapeHTML(orderStatusLabel(order.status)),order.invoiceId?refLink('sale',order.invoiceId):'—']);
  return [
    ['Lịch sử công nợ','Mỗi lần mua nợ, trả nợ, cấn trừ và số nợ còn lại sau lần đó.',historyTable('debt',['Ngày','Phát sinh','Mã phiếu','Số tiền','Nợ còn lại'],debtRows,'Chưa phát sinh công nợ.')],
    ['Lịch sử trả sách','Các phiếu trả sách đã lập.',historyTable('returns',['Ngày','Mã phiếu','Hóa đơn','Sách trả','Giá trị nhận lại','Cấn trừ nợ','Tiền hoàn'],returnRows,'Chưa trả sách lần nào.')],
    ['Thẻ thành viên','Các thẻ đã đăng ký.',historyTable('cards',['Mã thẻ','Hạng','Loại','Phí','Từ ngày','Đến ngày','Trạng thái'],cardRows,'Chưa đăng ký thẻ thành viên.')],
    ...(state.role==='director'?[]:[['Đơn hàng trực tuyến','Các đơn đã đặt và trạng thái hiện tại.',historyTable('orders',['Mã đơn','Ngày đặt','Sách','Tổng tiền','Trạng thái','Hóa đơn'],orderRows,'Chưa đặt đơn trực tuyến.')]])
  ];
}
const importDetail=(id,keep=false)=>openSlip('imports',id,keep);
function supplierDetail(id){
  const supplier=state.suppliers.find(item=>item.id===id);if(!supplier)return;
  const receipts=newestFirst(state.importReceipts.filter(item=>item.supplierId===id)),quantity=item=>item.items.reduce((sum,line)=>sum+Number(line.qty),0);
  openModal(`Nhà cung cấp · ${escapeHTML(supplier.name)}`,`<div class="wide-detail"><div class="mini-kpis"><div class="mini-kpi"><small>Số phiếu nhập</small><strong>${num(receipts.length)}</strong></div><div class="mini-kpi"><small>Tổng số lượng</small><strong>${num(receipts.reduce((sum,item)=>sum+quantity(item),0))} quyển</strong></div><div class="mini-kpi"><small>Tổng tiền nhập</small><strong>${money(receipts.reduce((sum,item)=>sum+Number(item.total),0))}</strong></div></div><div class="customer-detail-grid"><div class="result-line"><span>Mã nhà cung cấp</span><strong>${escapeHTML(id)}</strong></div><div class="result-line"><span>Điện thoại</span><strong>${escapeHTML(supplier.phone||'—')}</strong></div><div class="result-line"><span>Email</span><strong>${escapeHTML(supplier.email||'—')}</strong></div><div class="result-line"><span>Địa chỉ</span><strong>${escapeHTML(supplier.address||'—')}</strong></div></div><h3 class="section-label">Lịch sử nhập sách · mới nhất trước</h3>${historyTable('supplier',['Ngày','Mã phiếu','Sách nhập','Số lượng','Tổng tiền'],receipts.map(item=>[dateVN(item.date),refLink('import',item.id),bookLines(item.items),num(quantity(item)),money(item.total)]),'Chưa nhập sách từ nhà cung cấp này.')}</div>`,'<button class="btn btn-secondary" data-action="export-list">⇩ Xuất Excel</button><button class="btn btn-secondary" data-action="print">▣ In</button><button class="btn btn-secondary" data-action="close-modal">Đóng</button>');
}
function bookDetail(id,slipId){
  const book=bookById(id); if(!book)return;
  // Mở từ mục Sách giảm giá: hiện giá và số lượng của đợt giảm, không phải của sách mới trong kho.
  const slip=slipId&&(state.markdowns||[]).find(item=>item.id===slipId),sale=slip&&slipLines(slip).find(line=>line.bookId===id);
  const info=(label,value)=>`<div class="result-line"><span>${label}</span><strong>${value}</strong></div>`;
  const priceRows=sale
    ?info('Đơn giá gốc',`<s>${money(markdownBasePrice(sale))}</s>`)+info('Tỉ lệ giảm',`${num(sale.discountRate)}%`)+info('Giá sau giảm',money(sale.finalUnitPrice))+info('Số lượng còn lại',`${num(markdownRemaining(slip,sale))} quyển`)+info('Tình trạng',`Hư hỏng ${num(sale.damage)}%`)+info('Lý do giảm giá',escapeHTML(slip.reason||'—'))
    :info('Đơn giá bán',priceText(sellingPrice(book)))+info('Số lượng tồn',`${num(book.stock)} quyển`)+info('Vị trí kệ',escapeHTML(book.location||'Chưa cập nhật'));
  const body=`<div class="${state.role==='customer'?'':'wide-detail'}"><div class="book-detail-layout"><img class="book-detail-cover" src="${escapeHTML(bookCover(book))}" alt="Bìa ${escapeHTML(book.name)}" width="240" height="360" decoding="async" />
    <div class="book-detail-copy"><span class="book-category-pill">${escapeHTML(book.category)}</span><h3>${escapeHTML(book.name)}</h3><p class="book-author">${escapeHTML(book.author)}</p>
      <div class="result-line"><span>Mã sách</span><strong>${escapeHTML(book.id)}</strong></div><div class="result-line"><span>Thể loại</span><strong>${escapeHTML(book.category)}</strong></div><div class="result-line"><span>Tác giả</span><strong>${escapeHTML(book.author)}</strong></div><div class="result-line"><span>Nhà xuất bản</span><strong>${escapeHTML(book.publisher)}</strong></div>${state.role==='customer'?'':`<div class="result-line"><span>Đơn giá nhập</span><strong>${priceText(book.costPrice)}</strong></div>`}${priceRows}
    </div></div>${state.role==='customer'?'':bookActivity(book)}</div>`;
  openModal(sale?'Chi tiết sách giảm giá':'Chi tiết đầu sách',body,`<button class="btn btn-secondary" data-action="export-list">⇩ Xuất Excel</button><button class="btn btn-secondary" data-action="print">▣ In</button><button class="btn btn-secondary" data-action="close-modal">Đóng</button>`);
}

function customerSearchFields(customer){
  let cached=customerSearchIndex.get(customer);
  if(!cached){cached={id:foldText(customer.id),name:foldText(customer.name),phone:foldText(customer.phone)};customerSearchIndex.set(customer,cached);}
  return cached;
}
function renderCustomerLookupResults(){
  const visibleCustomers=state.role==='customer'?state.customers.filter(c=>c.id===activeUser()?.customerId):state.customers;
  const idQuery=foldText(customerLookupId);
  const nameQuery=foldText(customerLookupName);
  const phoneQuery=foldText(customerLookupPhone);
  const matches=visibleCustomers.filter(c=>{const f=customerSearchFields(c);return (!idQuery||f.id.includes(idQuery))&&(!nameQuery||f.name.includes(nameQuery))&&(!phoneQuery||f.phone.includes(phoneQuery))&&(!lookupFilters.customerDebt||(lookupFilters.customerDebt==='yes')===(Number(c.debt)>0))&&(!lookupFilters.customerCard||(lookupFilters.customerCard==='yes')===Boolean(activeMembership(c)));});
  const totalPages=Math.max(1,Math.ceil(matches.length/CUSTOMERS_PER_PAGE));
  customerLookupPage=Math.min(Math.max(1,customerLookupPage),totalPages);
  const start=(customerLookupPage-1)*CUSTOMERS_PER_PAGE;
  const pageRows=matches.slice(start,start+CUSTOMERS_PER_PAGE);
  const rows=pageRows.map(c=>`<tr data-customer-row><td>${escapeHTML(c.id)}</td><td class="td-main">${escapeHTML(c.name)}</td><td>${escapeHTML(c.birthDate?dateVN(c.birthDate):'—')}</td><td>${escapeHTML(c.phone)}</td><td>${escapeHTML(c.address||'—')}</td><td>${escapeHTML(c.email||'—')}</td><td>${money(c.totalSpent)}</td><td>${c.debt>0?statusBadge(money(c.debt),'warning'):statusBadge('Không nợ','success')}</td><td style="white-space:nowrap"><button class="btn btn-secondary btn-small" data-action="view-customer" data-id="${escapeHTML(c.id)}">Xem chi tiết</button>${canEditCustomer(c.id)?` <button class="btn btn-secondary btn-small" data-action="edit-customer" data-id="${escapeHTML(c.id)}">Sửa</button>`:''}${canPerform('delete-customer')?` <button class="btn btn-ghost btn-small" data-action="delete-customer" data-id="${escapeHTML(c.id)}">Xóa</button>`:''}</td></tr>`).join('');
  const pages=Array.from({length:totalPages},(_,i)=>`<button class="page-number ${customerLookupPage===i+1?'active':''}" data-action="customer-page" data-page="${i+1}" aria-current="${customerLookupPage===i+1?'page':'false'}">${i+1}</button>`).join('');
  const pagination=totalPages>1?`<nav class="pagination" aria-label="Phân trang khách hàng"><button class="page-number" data-action="customer-page" data-page="${Math.max(1,customerLookupPage-1)}" ${customerLookupPage===1?'disabled':''}>‹</button>${pages}<button class="page-number" data-action="customer-page" data-page="${Math.min(totalPages,customerLookupPage+1)}" ${customerLookupPage===totalPages?'disabled':''}>›</button></nav>`:'';
  return `<div class="lookup-result-summary">${matches.length?`Hiển thị ${start+1}–${Math.min(start+CUSTOMERS_PER_PAGE,matches.length)} trong ${num(matches.length)} khách hàng`:'Không tìm thấy khách hàng phù hợp'}</div><div class="table-wrap"><table id="customer-lookup-table" data-list="${registerList('customers',['Mã KH','Họ và tên','Ngày sinh','Điện thoại','Địa chỉ','Email','Tổng tiền đã mua','Công nợ'],matches.map(c=>[c.id,c.name,c.birthDate?dateVN(c.birthDate):'—',c.phone,c.address||'—',c.email||'—'].map(escapeHTML).concat(money(c.totalSpent),money(c.debt))))}"><thead><tr><th>Mã KH</th><th>Họ và tên</th><th>Ngày sinh</th><th>Điện thoại</th><th>Địa chỉ</th><th>Email</th><th>Tổng tiền đã mua</th><th>Công nợ</th><th>Thao tác</th></tr></thead><tbody>${rows||'<tr><td colspan="9">Không có dữ liệu khách hàng.</td></tr>'}</tbody></table></div>${pagination}`;
}
function renderMyProfile(){
  const own=currentCustomer();
  if(!own){
    return pageHeading('Thông tin của tôi','Tài khoản hiện tại chưa được liên kết với hồ sơ khách hàng. Vui lòng liên hệ Quản lý.');
  }
  const user=activeUser();
  const membership=activeMembership(own);
  const invoices=state.invoices.filter(i=>i.customerId===own.id).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
  const editButton=canEditCustomer(own.id)
    ? `<div class="form-actions profile-edit-actions"><button class="btn btn-primary" data-action="edit-customer" data-id="${escapeHTML(own.id)}">Sửa thông tin</button></div>`
    : '';
  const profileDetails=`<div class="customer-detail-grid">
    <div class="result-line"><span>Mã khách hàng</span><strong>${escapeHTML(own.id)}</strong></div>
    <div class="result-line"><span>Họ và tên</span><strong>${escapeHTML(own.name)}</strong></div>
    <div class="result-line"><span>Ngày sinh</span><strong>${own.birthDate?dateVN(own.birthDate):'Chưa cập nhật'}</strong></div>
    <div class="result-line"><span>Số điện thoại</span><strong>${own.phone?`<a href="tel:${escapeHTML(own.phone)}">${escapeHTML(own.phone)}</a>`:'Chưa cập nhật'}</strong></div>
    <div class="result-line"><span>Email</span><strong>${escapeHTML(own.email||'Chưa cập nhật')}</strong></div>
    <div class="result-line"><span>Địa chỉ</span><strong>${escapeHTML(own.address||'Chưa cập nhật')}</strong></div>
  </div>${editButton}`;
  const summaryCard=`<div class="result-card"><h3>Thông tin tài khoản</h3>
    <div class="result-line"><span>Tên đăng nhập</span><strong>${escapeHTML(user?.username||'—')}</strong></div>
    <div class="result-line"><span>Vai trò</span><strong>${escapeHTML(getRoleName(state.role))}</strong></div>
    <div class="result-line"><span>Điện thoại khách hàng</span><strong>${own.phone?`<a href="tel:${escapeHTML(own.phone)}">${escapeHTML(own.phone)}</a>`:'Chưa cập nhật'}</strong></div>
    <div class="result-line"><span>Hotline nhà sách</span><strong><a href="tel:123456789">123 456 789</a></strong></div>
    <div class="result-line"><span>Tổng tiền đã mua</span><strong>${money(own.totalSpent)}</strong></div>
    <div class="result-line"><span>Công nợ hiện tại</span><strong>${money(own.debt)}</strong></div>
    <div class="result-line"><span>Thẻ thành viên</span><strong>${membership?`Giảm ${membership.discount}%`:'Chưa có'}</strong></div>
    <div class="result-line"><span>Thời hạn thẻ</span><strong>${membership?dateVN(membership.expires):'—'}</strong></div>
  </div>`;
  const historyRows=invoices.map((i,index)=>{
    const lines=i.items.map(it=>{const book=bookById(it.bookId);return `${escapeHTML(book?.name||it.bookId)} · ${escapeHTML(book?.category||'—')} × ${num(it.qty)}${bookMeta(it.bookId)}`;}).join('<br>');
    const totalQty=i.items.reduce((sum,it)=>sum+Number(it.qty||0),0);
    return `<tr><td>${index+1}</td><td class="td-main">${escapeHTML(i.id)}</td><td>${dateVN(i.date)}</td><td>${lines||'—'}</td><td>${num(totalQty)}</td><td>${money(i.total)}</td><td>${money(i.paid||0)}</td><td>${money(i.debt||i.amountDue||0)}</td><td><button class="btn btn-secondary btn-small" data-action="view-invoice" data-id="${escapeHTML(i.id)}">Xem chi tiết</button></td></tr>`;
  }).join('');
  return pageHeading('Thông tin của tôi','Xem hồ sơ cá nhân và lịch sử mua hàng của riêng bạn.')+
    `<div class="form-layout">${panel('Thông tin cá nhân','Thông tin đang ở chế độ chỉ xem. Nhấn “Sửa thông tin” để mở biểu mẫu chỉnh sửa riêng.',profileDetails)}${panel('Tài khoản và quyền lợi','Thông tin tài khoản, mua hàng và thẻ thành viên.',summaryCard)}</div>`+
    panel('Lịch sử mua hàng của tôi','Chỉ hiển thị các giao dịch thuộc tài khoản của bạn (mới nhất trước).',`<div class="table-wrap"><table><thead><tr><th>STT</th><th>Mã hóa đơn</th><th>Ngày mua</th><th>Sách · thể loại · số lượng</th><th>Tổng SL</th><th>Tổng tiền</th><th>Đã thanh toán</th><th>Còn nợ / chờ thanh toán</th><th>Chi tiết</th></tr></thead><tbody>${historyRows||'<tr><td colspan="9">Bạn chưa có hóa đơn mua hàng nào.</td></tr>'}</tbody></table></div>`)+
    customerActivity(own).filter(([title])=>title!=='Đơn hàng trực tuyến').map(([title,note,table])=>panel(title,note,table)).join('');
}
function renderLookupCustomers(){
  if(state.role==='customer')return renderMyProfile();
  const addButton=canAddCustomer()?`<button class="btn btn-primary" data-action="add-customer">＋ Thêm khách hàng</button>`:'';
 return pageHeading(
  'Tra cứu khách hàng',
  '')+
    panel('Điều kiện tra cứu','Nhập thông tin vào tiêu chí bạn nhớ; có thể để trống các tiêu chí còn lại.',
      `<div class="lookup-criteria lookup-criteria-three"><div class="field"><label for="customer-lookup-id">Mã khách hàng</label><input id="customer-lookup-id" data-filter="customer-id" value="${escapeHTML(customerLookupId)}" placeholder="VD: KH001" /></div><div class="field"><label for="customer-lookup-name">Họ và tên</label><input id="customer-lookup-name" data-filter="customer-name" value="${escapeHTML(customerLookupName)}" placeholder="Nhập tên khách hàng..." /></div><div class="field"><label for="customer-lookup-phone">Số điện thoại</label><input id="customer-lookup-phone" data-filter="customer-phone" value="${escapeHTML(customerLookupPhone)}" inputmode="numeric" placeholder="Nhập số điện thoại..." /></div>${lookupSelect('customerDebt','Công nợ',[['','Tất cả'],['yes','Đang nợ'],['no','Không nợ']])}${lookupSelect('customerCard','Thẻ thành viên',[['','Tất cả'],['yes','Thẻ còn hiệu lực'],['no','Không có thẻ hiệu lực']])}<div class="field lookup-filter-action"><label>&nbsp;</label><div class="lookup-buttons"><button type="button" class="btn btn-secondary" data-action="clear-lookup">Xóa bộ lọc</button>${addButton}</div></div></div><div id="customer-lookup-results">${renderCustomerLookupResults()}</div>`);
}
function renderInvoiceLookupResults(){
  const isCust=state.role==='customer';
  const idQuery=foldText(invoiceLookupId);
  const nameQuery=isCust?'':foldText(invoiceLookupName);
  const phoneQuery=isCust?'':foldText(invoiceLookupPhone);
  const invoices=isCust?state.invoices.filter(i=>i.customerId===activeUser()?.customerId):state.invoices;
  const matches=invoices.filter(invoice=>{const customer=customerById(invoice.customerId);return (!idQuery||foldText(invoice.id).includes(idQuery))&&(!nameQuery||foldText(customer?.name).includes(nameQuery))&&(!phoneQuery||foldText(customer?.phone).includes(phoneQuery))&&inLookupDates(invoice.date,'invoice')&&itemsContain([...invoice.items,...(invoice.giftItems||[])],lookupFilters.invoiceBook)&&(!lookupFilters.invoicePay||(lookupFilters.invoicePay==='debt')===(Number(invoice.debt||invoice.amountDue||0)>0))&&(!lookupFilters.invoiceType||(lookupFilters.invoiceType==='online')===(invoice.orderType==='online'));}).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
  const totalPages=Math.max(1,Math.ceil(matches.length/INVOICES_PER_PAGE));invoiceLookupPage=Math.min(Math.max(1,invoiceLookupPage),totalPages);
  const start=(invoiceLookupPage-1)*INVOICES_PER_PAGE;const visible=matches.slice(start,start+INVOICES_PER_PAGE);
  const rowOf=invoice=>{const customer=customerById(invoice.customerId);const lines=invoice.items.map(item=>{const book=bookById(item.bookId);return `${escapeHTML(book?.name||item.bookId)} · ${escapeHTML(book?.category||'—')} × ${num(item.qty)}${bookMeta(item.bookId)}`;}).join('<br>');return [escapeHTML(invoice.id),dateVN(invoice.date),escapeHTML(customer?.name||'Khách lẻ'),escapeHTML(customer?.phone||'—'),lines||'—',num(invoice.items.reduce((sum,item)=>sum+Number(item.qty||0),0)),money(invoice.total),money(invoice.paid||0),money(invoice.debt||invoice.amountDue||0)];};
  const rows=visible.map(invoice=>`<tr>${rowOf(invoice).map((cell,index)=>`<td${index?'':' class="td-main"'}>${cell}</td>`).join('')}<td><button class="btn btn-secondary btn-small" data-action="view-invoice" data-id="${escapeHTML(invoice.id)}">Xem chi tiết</button>${invoice.orderType!=='online'&&(canChangeRecord('invoices','edit')||canChangeRecord('invoices','delete'))?recordButtons('invoices',invoice.id):''}</td></tr>`).join('');
  const pages=Array.from({length:totalPages},(_,i)=>`<button class="page-number ${invoiceLookupPage===i+1?'active':''}" data-action="invoice-page" data-page="${i+1}">${i+1}</button>`).join('');
  const pagination=totalPages>1?`<nav class="pagination" aria-label="Phân trang hóa đơn"><button class="page-number" data-action="invoice-page" data-page="${Math.max(1,invoiceLookupPage-1)}" ${invoiceLookupPage===1?'disabled':''}>‹</button>${pages}<button class="page-number" data-action="invoice-page" data-page="${Math.min(totalPages,invoiceLookupPage+1)}" ${invoiceLookupPage===totalPages?'disabled':''}>›</button></nav>`:'';
  return `${lookupDateNotice('invoice')}<div class="lookup-result-summary">${matches.length?`Hiển thị ${start+1}–${Math.min(start+INVOICES_PER_PAGE,matches.length)} trong ${num(matches.length)} hóa đơn`:'Không tìm thấy hóa đơn phù hợp'}</div><div class="table-wrap"><table id="invoice-lookup-table" data-list="${registerList('invoices',['Mã hóa đơn','Ngày lập','Khách hàng','Điện thoại','Sách · thể loại · số lượng','Tổng SL','Tổng tiền','Đã trả','Còn nợ / chờ thanh toán'],matches.map(rowOf))}"><thead><tr><th>Mã hóa đơn</th><th>Ngày lập</th><th>Khách hàng</th><th>Điện thoại</th><th>Sách · thể loại · số lượng</th><th>Tổng SL</th><th>Tổng tiền</th><th>Đã trả</th><th>Còn nợ / chờ thanh toán</th><th>Chi tiết</th></tr></thead><tbody>${rows||'<tr><td colspan="10">Không có dữ liệu hóa đơn.</td></tr>'}</tbody></table></div>${pagination}`;
}
function renderLookupInvoices(){
  if(state.role==='customer'){
    return pageHeading('Hóa đơn của tôi','Xem toàn bộ hóa đơn mua hàng trong tài khoản của bạn. Nhập mã hóa đơn để tìm nhanh.')+
      panel('Tìm theo mã hóa đơn','Chỉ hiển thị các hóa đơn thuộc tài khoản hiện tại.',
        `<div class="lookup-criteria"><div class="field"><label for="invoice-lookup-id">Mã hóa đơn</label><input id="invoice-lookup-id" data-filter="invoice-id" value="${escapeHTML(invoiceLookupId)}" placeholder="VD: HD0001" /></div>${lookupInput('invoiceFrom','Từ ngày','date')}${lookupInput('invoiceTo','Đến ngày','date')}${lookupInput('invoiceBook','Sách trên hóa đơn','text','Tên hoặc mã sách...')}${lookupSelect('invoicePay','Thanh toán',[['','Tất cả'],['debt','Chưa trả đủ lúc mua'],['paid','Đã trả đủ lúc mua']])}${lookupSelect('invoiceType','Loại hóa đơn',[['','Tất cả'],['counter','Bán tại quầy'],['online','Đơn trực tuyến']])}${clearLookupButton}</div><div id="invoice-lookup-results">${renderInvoiceLookupResults()}</div>`);
  }
  return pageHeading('Tra cứu hóa đơn','Tìm hóa đơn theo mã hóa đơn hoặc thông tin khách hàng. Chọn một hóa đơn để xem ngày mua, mặt hàng, số lượng và khoản thanh toán.')+
    panel('Điều kiện tra cứu','Có thể chỉ nhập một tiêu chí hoặc kết hợp nhiều tiêu chí để thu hẹp kết quả.',
      `<div class="lookup-criteria lookup-criteria-three"><div class="field"><label for="invoice-lookup-id">Mã hóa đơn</label><input id="invoice-lookup-id" data-filter="invoice-id" value="${escapeHTML(invoiceLookupId)}" placeholder="VD: HD0001" /></div><div class="field"><label for="invoice-lookup-name">Tên khách hàng</label><input id="invoice-lookup-name" data-filter="invoice-name" value="${escapeHTML(invoiceLookupName)}" placeholder="Nhập tên khách hàng..." /></div><div class="field"><label for="invoice-lookup-phone">Số điện thoại</label><input id="invoice-lookup-phone" data-filter="invoice-phone" value="${escapeHTML(invoiceLookupPhone)}" inputmode="numeric" placeholder="Nhập số điện thoại..." /></div>${lookupInput('invoiceFrom','Từ ngày','date')}${lookupInput('invoiceTo','Đến ngày','date')}${lookupInput('invoiceBook','Sách trên hóa đơn','text','Tên hoặc mã sách...')}${lookupSelect('invoicePay','Thanh toán',[['','Tất cả'],['debt','Chưa trả đủ lúc mua'],['paid','Đã trả đủ lúc mua']])}${lookupSelect('invoiceType','Loại hóa đơn',[['','Tất cả'],['counter','Bán tại quầy'],['online','Đơn trực tuyến']])}${clearLookupButton}</div><div id="invoice-lookup-results">${renderInvoiceLookupResults()}</div>`);
}
// Sách giảm giá (BM7) bán trực tuyến theo từng phiếu: số còn lại = số trên phiếu trừ các đơn chưa hủy.
const markdownRemaining=(slip,line)=>line.remaining??Math.max(0,Number(line.qty||0)-(state.orders||[]).filter(order=>order.status!=='DA_HUY').flatMap(order=>order.items||[]).filter(item=>item.slipId===slip.id&&item.bookId===line.bookId).reduce((sum,item)=>sum+Number(item.qty||0),0));
function markdownOffer(slipId,bookId){
  const slip=(state.markdowns||[]).find(item=>item.id===slipId),line=slip&&slipLines(slip).find(item=>item.bookId===bookId);
  return line?{slip,line,remaining:markdownRemaining(slip,line)}:null;
}
const cartPrice=line=>line.slipId?Number(markdownOffer(line.slipId,line.bookId)?.line.finalUnitPrice||0):sellingPrice(bookById(line.bookId));
const cartLimit=line=>line.slipId?markdownOffer(line.slipId,line.bookId)?.remaining||0:orderableStock(bookById(line.bookId)||{});
function addToCart(bookId,slipId=''){
  if(state.role!=='customer')throw new Error('Chỉ khách hàng được mua sách trực tuyến.');
  const book=bookById(bookId),limit=book?cartLimit({bookId,slipId}):0;
  if(limit<=0)throw new Error(slipId?'Sách giảm giá này đã hết.':'Sách hiện không còn đủ số lượng để đặt trực tuyến.');
  state.cart=state.cart||[];
  const line=state.cart.find(item=>item.bookId===bookId);
  if(!line){state.cart.push({bookId,qty:1,...(slipId?{slipId}:{})});return book;}
  if((line.slipId||'')!==slipId)throw new Error(`Trong giỏ đã có “${book.name}” ở mức giá khác. Hãy đặt đơn đó trước hoặc xóa khỏi giỏ.`);
  if(line.qty+1>limit)throw new Error(`Chỉ còn ${num(limit)} quyển có thể đặt.`);
  line.qty+=1;return book;
}
// Khách hàng và thu ngân xem: chương trình BM6 chưa kết thúc và các dòng sách của phiếu BM7 do nhà sách lập.
function renderCustomerPromotions(){
  const today=todayISO(),programs=(state.promotions||[]).filter(p=>String(p.end||'').slice(0,10)>=today).sort((a,b)=>String(a.start).localeCompare(String(b.start)));
  const line=(label,value)=>`<div class="result-line"><span>${label}</span><strong>${value}</strong></div>`;
  const cards=programs.map(p=>{
    const running=String(p.start||'').slice(0,10)<=today,hasMax=p.maxInvoice!==null&&p.maxInvoice!==undefined;
    const reduction=p.discountType==='fixed'?`Giảm ${money(p.fixedDiscount)}`:`Giảm ${Number(p.discountRate??p.discount??0)}%${Number(p.discountCap||0)>0?`, tối đa ${money(p.discountCap)}`:''}`;
    const gifts=p.giftBook?(p.giftBookItems||[]).map(g=>`${escapeHTML(bookFull(g.bookId))} × ${num(g.qty)}`).join(', '):'Không';
    return `<section class="panel promotion-card"><div class="panel-header"><h2 class="panel-title">${escapeHTML(p.name)}</h2>${running?statusBadge('Đang áp dụng','success'):statusBadge('Sắp diễn ra','warning')}</div>${line('Thời gian',`${dateVN(p.start)} – ${dateVN(p.end)}`)}${line('Giá trị hóa đơn',`Từ ${money(p.minInvoice||0)}${hasMax?` đến ${money(p.maxInvoice)}`:''}`)}${line('Mức giảm',reduction)}${line('Tặng kèm sách',gifts)}</section>`;
  }).join('');
  return pageHeading('Chương trình khuyến mãi','Khuyến mãi tính theo tổng giá trị hóa đơn và tự áp dụng khi hóa đơn đủ điều kiện.')+(cards?`<div class="promotion-grid">${cards}</div>`:emptyState('Hiện chưa có chương trình khuyến mãi nào.'));
}
function renderCustomerMarkdowns(){
  const cards=(state.markdowns||[]).slice().reverse().flatMap(slip=>slipLines(slip).map(line=>{
    const book=bookById(line.bookId),remaining=markdownRemaining(slip,line);if(!book||slip.customerId||remaining<=0)return '';
    const target=`data-id="${escapeHTML(book.id)}" data-slip="${escapeHTML(slip.id)}"`;
    return `<article class="lookup-book-card markdown-card">
      <button class="book-cover-button" data-action="view-book" data-id="${escapeHTML(book.id)}" data-slip="${escapeHTML(slip.id)}"><img class="lookup-book-cover" src="${escapeHTML(bookCover(book))}" alt="Bìa ${escapeHTML(book.name)}" loading="lazy" onerror="this.onerror=null;this.src='assets/covers/no-cover.svg'"/></button>
      <div class="lookup-book-info"><span class="markdown-badge">GIẢM ${num(line.discountRate)}%</span><h3>${escapeHTML(book.name)}</h3><p>${escapeHTML(book.author)}</p><small>${escapeHTML(book.publisher)}</small><small>${escapeHTML(book.category)} · ${escapeHTML(book.id)}</small></div>
      <div class="lookup-book-meta"><div class="lookup-book-prices markdown-price"><s>${money(markdownBasePrice(line))}</s><b>${money(line.finalUnitPrice)}</b></div>${statusBadge(`Còn ${num(remaining)} quyển`,'success')}</div>
      <div class="markdown-note"><b>Hư hỏng ${num(line.damage)}%</b><br>${escapeHTML(slip.reason||'—')}</div>
      <div class="book-card-actions"><button class="btn btn-secondary btn-small" data-action="view-book" ${target}>Xem chi tiết</button>${state.role==='customer'?`<button class="btn btn-secondary btn-small" data-action="add-to-cart" ${target}>＋ Thêm vào giỏ</button><button class="btn btn-primary btn-small" data-action="buy-now" ${target}>Mua ngay</button>`:''}</div>
    </article>`;
  })).join('');
  const note=`<div class="markdown-notice" role="note"><strong>SÁCH ĐANG GIẢM GIÁ</strong><p>Giá giảm chỉ áp dụng cho số quyển hư hỏng còn lại của từng sách. ${state.role==='customer'?'Vui lòng xem kỹ tình trạng trước khi mua':'Sách này chỉ bán trên app: khách đặt bằng tài khoản của mình, không lập hóa đơn tại quầy'}.</p></div>`;
  return pageHeading('Sách giảm giá','Các đầu sách bị hư hỏng được nhà sách bán giảm giá.')+(cards?`${note}<div class="lookup-book-grid">${cards}</div>`:emptyState('Hiện chưa có sách giảm giá.'));
}

// Tổng cần thanh toán = tạm tính − khuyến mãi − thẻ thành viên, giống lúc máy chủ tạo đơn.
function cartTotals(total,customer,benefit){
  const row=(label,value,note='')=>`<div class="result-line"><span>${label}${note?` <small class="muted">${note}</small>`:''}</span><strong>${value}</strong></div>`;
  const card=activeMembership(customer),minimum=Number(state.settings.memberMinInvoice??200000),rows=[row('Tạm tính',money(total))];
  if(benefit.promotionId)rows.push(row(`Khuyến mãi “${escapeHTML(benefit.source)}”`,`− ${money(benefit.amount-benefit.memberDiscount)}`));
  if(card)rows.push(row(`Thẻ thành viên hạng ${Number(card.tier)+1} (giảm ${num(card.discount)}%, tối đa ${money(Number(card.cap||memberCapOf(Number(card.tier)||0)))})`,benefit.memberDiscount>0?`− ${money(benefit.memberDiscount)}`:money(0),total<minimum?`chỉ áp dụng từ ${money(minimum)}`:''));
  if(!benefit.promotionId&&!card)rows.push(row('Giảm giá',money(0),'chưa có khuyến mãi hoặc thẻ thành viên phù hợp'));
  return `<div class="cart-totals">${rows.join('')}<div class="result-total"><span>Tổng cần thanh toán</span><strong>${money(total-benefit.amount)}</strong></div></div>`;
}
function renderCart(){
  if(state.role!=='customer')return pageHeading('Giỏ hàng','Chức năng mua trực tuyến chỉ dành cho tài khoản khách hàng.');
  const cart=state.cart||[],customer=currentCustomer();
  const items=cart.map((line,index)=>{const book=bookById(line.bookId);if(!book)return '';return `<tr><td><div class="book-cell"><img class="book-cover" src="${escapeHTML(bookCover(book))}" alt=""/><div><b>${escapeHTML(book.name)}</b><small>${escapeHTML(book.id)} · ${escapeHTML(bookBy(book.id))}</small>${line.slipId?`<small class="cart-markdown">${cartLimit(line)>0?`Sách giảm giá · còn ${num(cartLimit(line))} quyển`:'Sách giảm giá này đã hết, hãy xóa khỏi giỏ'}</small>`:''}</div></div></td><td>${priceText(cartPrice(line))}</td><td><input class="cart-qty-input" type="number" min="1" max="${Math.max(1,cartLimit(line))}" value="${Number(line.qty||1)}" data-cart-qty="${escapeHTML(book.id)}" /></td><td>${money(cartPrice(line)*Number(line.qty||1))}</td><td><button class="btn btn-secondary btn-small" data-action="remove-cart-item" data-id="${escapeHTML(book.id)}">Xóa</button></td></tr>`;}).join('');
  const total=cart.reduce((sum,line)=>sum+cartPrice(line)*Number(line.qty||0),0);
  const cartBenefit=calculateInvoiceDiscount(total,customer,todayISO());
  const giftFields=cartBenefit.giftBook?`<div class="notice info">Chương trình đang áp dụng có sách tặng kèm. Sách và số lượng tặng được lấy từ cấu hình chương trình, khách hàng không tự chọn để tránh sai lệch tồn kho.</div>`:'';
  const body=cart.length?`<div class="table-wrap"><table><thead><tr><th>Sách</th><th>Đơn giá áp dụng</th><th>Số lượng</th><th>Thành tiền</th><th></th></tr></thead><tbody>${items}</tbody></table></div>${cartTotals(total,customer,cartBenefit)}<div class="notice info">Giá bán, khuyến mãi theo hóa đơn và tồn kho sẽ được kiểm tra lại ở máy chủ khi đặt hàng.</div>`:emptyState('Giỏ hàng của bạn đang trống. Hãy tra cứu sách và thêm sách muốn mua.');
  const checkout=cart.length?`<form data-form="checkout"><div class="form-grid">${field('Địa chỉ nhận sách','address','text',customer?.address||'') }<div class="field"><label>Phương thức thanh toán</label><select name="paymentMethod" id="checkout-payment-method"><option value="cash">Tiền mặt khi nhận sách</option><option value="online">Thanh toán trực tuyến</option></select></div><div class="field span-2" id="checkout-online-options" hidden><label>Chọn kênh ưu tiên</label><select name="paymentProvider"><option value="bank_transfer">Chuyển khoản ngân hàng</option><option value="ewallet">Ví điện tử</option></select><small>Đây là lựa chọn ưu tiên được lưu cùng đơn. Cổng ZaloPay sandbox sẽ hiển thị các phương thức thực tế được hỗ trợ; bạn có thể dùng ứng dụng ngân hàng hoặc ví tương thích để thanh toán.</small></div></div>${giftFields}<div class="notice info">Thanh toán trực tuyến chỉ được xác nhận khi máy chủ nhận callback có chữ ký hợp lệ hoặc truy vấn được kết quả thành công từ cổng thanh toán. Không nhập số thẻ, mật khẩu hoặc OTP vào BookNest.</div>${entryActions('Đặt mua trực tuyến')}</form>`:'';
  const ordersPanel=panel('Đơn hàng của tôi','Theo dõi tiến độ xử lý từng đơn; chỉ hủy được khi nhà sách chưa xác nhận.',renderCustomerOrders());
  return pageHeading('Giỏ hàng','Mua sách trực tuyến từ tài khoản khách hàng; không thông qua quầy thu ngân.')+panel('Sách đã chọn',`${cart.length} dòng sách trong giỏ`,body)+ (checkout?panel('Thông tin nhận hàng và thanh toán','Chọn tiền mặt khi nhận hoặc thanh toán trực tuyến.',checkout):'')+ordersPanel;
}
function handleCheckout(form){
  if(state.role!=='customer'||!activeUser()?.customerId)throw new Error('Chỉ tài khoản khách hàng đã liên kết hồ sơ mới được đặt mua.');
  const items=(state.cart||[]).filter(x=>Number(x.qty)>0).map(x=>({bookId:x.bookId,qty:Number(x.qty),...(x.slipId?{slipId:x.slipId}:{})}));if(!items.length)throw new Error('Giỏ hàng đang trống.');
  const paymentMethod=form.elements.paymentMethod.value,paymentProvider=form.elements.paymentProvider?.value||'';
  if(!['cash','online'].includes(paymentMethod))throw new Error('Phương thức thanh toán không hợp lệ.');
  if(paymentMethod==='online'&&!['bank_transfer','ewallet'].includes(paymentProvider))throw new Error('Vui lòng chọn kênh thanh toán trực tuyến.');
  return checkoutOrder({items,address:String(form.elements.address.value||'').trim(),paymentMethod,paymentProvider});
}
function demoPaymentPanel(amount,qrImage='',channel='bank_transfer'){
  const channelLabel=channel==='ewallet'?'Ví điện tử':'Chuyển khoản ngân hàng';
  const qrMarkup=qrImage?`<img src="${escapeHTML(qrImage)}" alt="Mã QR DEMO của đơn hàng với đúng số tiền cần thanh toán"/>`:'<div class="qr-not-created">Máy chủ chưa tạo được QR cho đơn này. Vui lòng thử lại; không sử dụng QR liên hệ ở chân trang để thanh toán.</div>';
  return `<div class="demo-payment-panel"><div class="demo-payment-qr">${qrMarkup}<small>QR DEMO · gắn mã đơn và số tiền · không nhận tiền thật</small></div><div class="demo-payment-details"><h3>Thông tin ${channelLabel.toLocaleLowerCase('vi-VN')} minh họa</h3><div class="result-line"><span>Kênh đã chọn</span><strong>${channelLabel}</strong></div><div class="result-line"><span>Ngân hàng / đơn vị mẫu</span><strong>YYY</strong></div><div class="result-line"><span>Mã ngân hàng</span><strong>XXX</strong></div><div class="result-line"><span>Số tài khoản / ví mẫu</span><strong>0000000000</strong></div><div class="result-line"><span>Người nhận</span><strong>YYY</strong></div><div class="result-total"><span>Số tiền đơn hàng</span><strong>${money(amount)}</strong></div><div class="notice warning">Đây là dữ liệu DEMO, không phải mã VietQR và không thể nhận tiền thật. Đơn vẫn chờ; BookNest không tự xác nhận đã thanh toán.</div></div></div>`;
}
function onlineChannelLabel(payment){return payment?.channel==='ewallet'?'Ví điện tử':'Ngân hàng';}

async function checkoutOrder(payload){
  await saveQueue;
  const response=await fetch('/api/customer/checkout',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(payload)});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không thể tạo đơn hàng.');
  applyServerState(data.state);state.page='cart';render();
  if(data.payment){
    try {
      const payResponse=await fetch(`/api/orders/${encodeURIComponent(data.order.id)}/create-payment`,{method:'POST',credentials:'same-origin'});
      const payData=await payResponse.json().catch(()=>({}));
      if(!payResponse.ok) throw new Error(payData.message||'Chưa tạo được liên kết thanh toán.');
      if(payData.state)applyServerState(payData.state);
      const link=payData.payment?.paymentUrl?`<a class="btn btn-primary" href="${escapeHTML(payData.payment.paymentUrl)}" target="_blank" rel="noopener noreferrer">Mở cổng thanh toán</a>`:'';
      const qr=payData.payment?.qrImageData?`<div class="payment-qr-card"><img src="${escapeHTML(payData.payment.qrImageData)}" alt="Mã QR thanh toán đơn ${escapeHTML(data.order.id)}"/><div><b>${payData.payment.demo?'QR DEMO':'QR thanh toán ZaloPay sandbox'}</b><small>${onlineChannelLabel(payData.payment)} · ${escapeHTML(payData.payment.provider||'Cổng thanh toán')} · Đơn ${escapeHTML(data.order.id)}</small></div></div>`:payData.payment?.qrCode?`<div class="notice info"><b>Mã QR thanh toán</b><pre class="payment-qr-data">${escapeHTML(payData.payment.qrCode)}</pre></div>`:'';
      openModal('Đã tiếp nhận đơn hàng',`<div class="result-line"><span>Mã đơn hàng</span><strong>${escapeHTML(data.order.id)}</strong></div><div class="result-total"><span>Số tiền cần thanh toán</span><strong>${money(payData.payment.amount)}</strong></div><div class="result-line"><span>Kênh thanh toán</span><strong>${onlineChannelLabel(payData.payment)} · ${escapeHTML(payData.payment.provider||'Cổng thanh toán')}</strong></div><div class="notice warning">Đơn đang chờ thanh toán. Trạng thái chỉ đổi sau khi máy chủ xác thực callback hoặc truy vấn ZaloPay thành công. Bạn có thể hủy trước khi nhà sách xác nhận. Không có nút tự xác nhận thanh toán.</div>${link}${qr}<p class="muted">Mã giao dịch: ${escapeHTML(payData.payment.reference)}</p><button class="btn btn-secondary" data-action="close-modal">Đóng và theo dõi đơn</button>`);
    } catch(error) {
      openModal('Đơn hàng đang chờ thanh toán',`<p>${escapeHTML(error.message)}</p><div class="notice warning">Chưa kết nối được cổng thanh toán thật. Thông tin bên dưới chỉ phục vụ trình diễn, không được xem là giao dịch thành công.</div>${demoPaymentPanel(data.order?.payable??data.order?.total??0,data.payment?.qrImageData||'',data.order?.onlineProvider||'bank_transfer')}<button class="btn btn-primary" data-action="close-modal">Đóng và theo dõi đơn</button>`);
    }
  } else toast(`Đơn ${data.order.id} đã gửi đến nhà sách. Bạn có thể theo dõi tiến độ và hủy trước khi nhà sách xác nhận.`);
  render();
}
async function createOnlinePayment(orderId){
  const response=await fetch(`/api/orders/${encodeURIComponent(orderId)}/create-payment`,{method:'POST',credentials:'same-origin'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
    const order=(state.orders||[]).find(item=>item.id===orderId);
    openModal('Thanh toán đơn hàng',`<p>${escapeHTML(data.message||'Không thể tạo liên kết thanh toán.')}</p><div class="notice warning">Thông tin QR và ngân hàng dưới đây chỉ là dữ liệu minh họa, không nhận tiền thật.</div>${demoPaymentPanel(order?.payable??0,'',order?.onlineProvider||'bank_transfer')}<button class="btn btn-secondary" data-action="close-modal">Đóng</button>`);
    return;
  }
  if(data.state)applyServerState(data.state);
  const link=data.payment?.paymentUrl?`<a class="btn btn-primary" href="${escapeHTML(data.payment.paymentUrl)}" target="_blank" rel="noopener noreferrer">Mở cổng thanh toán</a>`:'';
  const qr=data.payment?.qrImageData?`<div class="payment-qr-card"><img src="${escapeHTML(data.payment.qrImageData)}" alt="Mã QR thanh toán đơn ${escapeHTML(orderId)}"/><div><b>${data.payment.demo?'QR DEMO':'QR thanh toán ZaloPay sandbox'}</b><small>${onlineChannelLabel(data.payment)} · ${escapeHTML(data.payment.provider||'Cổng thanh toán')} · Đơn ${escapeHTML(orderId)}</small></div></div>`:data.payment?.qrCode?`<div class="notice info"><b>Mã QR thanh toán</b><pre class="payment-qr-data">${escapeHTML(data.payment.qrCode)}</pre></div>`:'';
  openModal('Thanh toán đơn hàng',`<div class="result-total"><span>Số tiền</span><strong>${money(data.payment.amount)}</strong></div><div class="result-line"><span>Kênh thanh toán</span><strong>${onlineChannelLabel(data.payment)} · ${escapeHTML(data.payment.provider||'Cổng thanh toán')}</strong></div>${link}${qr}<p class="muted">Mã giao dịch: ${escapeHTML(data.payment.reference)}</p><div class="notice warning">Chỉ xác nhận thanh toán khi máy chủ kiểm tra được giao dịch thành công từ cổng thanh toán. QR DEMO chỉ minh họa nội dung đơn và số tiền, không nhận tiền thật.</div>`);
  render();
}
async function queryOnlinePayment(orderId){
  const response=await fetch(`/api/orders/${encodeURIComponent(orderId)}/query-payment`,{method:'POST',credentials:'same-origin'});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không thể kiểm tra thanh toán.');
  if(data.state)applyServerState(data.state);render();toast(data.message||'Đã cập nhật trạng thái thanh toán.');
}
async function checkExpiredOnlineOrders(){
  if(state.role!=='customer'||state.page!=='cart')return;
  const now=Date.now();
  const expired=(state.orders||[]).filter(order=>order.status==='CHO_THANH_TOAN'&&order.paymentDeadline&&new Date(`${String(order.paymentDeadline).replace(' ','T')}+07:00`).getTime()<now&&!expiredOrderChecks.has(order.id));
  for(const order of expired){
    expiredOrderChecks.add(order.id);
    try{
      const response=await fetch(`/api/orders/${encodeURIComponent(order.id)}/query-payment`,{method:'POST',credentials:'same-origin'});
      const data=await response.json().catch(()=>({}));
      if(response.ok&&data.state){applyServerState(data.state);if(state.page==='cart')render();}
    }catch(error){expiredOrderChecks.delete(order.id);}
  }
}
function orderStatusLabel(status){
  return ({CHO_XAC_NHAN:'Chờ nhà sách xác nhận',CHO_THANH_TOAN:'Chờ thanh toán',DA_XAC_NHAN:'Đã xác nhận',DANG_CHUAN_BI:'Đang chuẩn bị hàng',DANG_GIAO:'Đang giao hàng',HOAN_THANH:'Đã giao thành công',DA_HUY:'Đã hủy'})[status]||status;
}
function renderOrderProgress(order){
  if(order.status==='DA_HUY') return `<div class="order-cancelled"><b>Đơn hàng đã hủy</b><span>${escapeHTML(order.cancelReason||'')}</span></div>`;
  const steps=[['DA_XAC_NHAN','Nhà sách xác nhận'],['DANG_CHUAN_BI','Chuẩn bị hàng'],['DANG_GIAO','Giao hàng']];
  const rank={CHO_XAC_NHAN:-1,CHO_THANH_TOAN:-1,DA_XAC_NHAN:0,DANG_CHUAN_BI:1,DANG_GIAO:2,HOAN_THANH:3};
  const current=rank[order.status]??-1;
  return `<ol class="order-progress">${steps.map((step,index)=>{const done=current>index,active=current===index;return `<li class="${done?'done':active?'active':'pending'}"><span class="progress-node">${done?'✓':index+1}</span><b>${step[1]}</b></li>`;}).join('')}</ol>${order.status==='CHO_THANH_TOAN'?'<div class="notice warning">Đơn đang chờ thanh toán trực tuyến. Chỉ khi cổng thanh toán gửi xác nhận hợp lệ, nhà sách mới tiếp tục xử lý.</div>':''}${order.status==='CHO_XAC_NHAN'?'<div class="notice info">Nhà sách chưa xác nhận đơn. Bạn có thể hủy đơn ở trạng thái này.</div>':''}${order.status==='HOAN_THANH'?'<div class="notice success">Đã giao hàng thành công.</div>':''}`;
}
function canRequestWholeOrderReturn(order){
  if(order.status!=='HOAN_THANH'||!order.invoiceId)return false;
  const request=(state.returnRequests||[]).find(item=>item.orderId===order.id);
  if(request)return false;
  const invoice=state.invoices.find(item=>item.id===order.invoiceId);
  if(!invoice)return false;
  const age=daysSinceDate(invoice.date);
  if(!Number.isFinite(age)||age<0||age>returnWindowDays())return false;
  return !(state.returns||[]).some(item=>item.invoiceId===invoice.id);
}
function renderCustomerReturnStatus(request){
  if(!request)return '';
  const stages={
    CHO_TIEP_NHAN:{kind:'warning',title:'Đã nhận yêu cầu – đang xem xét',detail:'Nhà sách đã nhận yêu cầu và đang kiểm tra thông tin hóa đơn.'},
    DA_TIEP_NHAN:{kind:'info',title:'Đã xác nhận – đang xử lý',detail:'Thu ngân đã xác nhận yêu cầu và đang tiếp tục xử lý phiếu trả sách BM4.'},
    TU_CHOI:{kind:'danger',title:'Yêu cầu trả sách không được chấp nhận',detail:'Nhà sách đã từ chối yêu cầu này. Bạn có thể liên hệ hotline để được giải thích thêm.'},
    DA_HOAN_TAT:{kind:'success',title:'Yêu cầu trả sách đã hoàn tất',detail:'Nhà sách đã hoàn tất xử lý yêu cầu trả sách.'}
  };
  const stage=stages[request.status]||{kind:'info',title:returnStatusLabel(request.status),detail:''};
  const rejection=request.status==='TU_CHOI'&&request.rejectionReason?`<div><b>Lý do từ chối:</b> ${escapeHTML(request.rejectionReason)}</div>`:'';
  return `<div class="notice ${stage.kind}"><b>${stage.title}</b>${stage.detail?`<div>${stage.detail}</div>`:''}${rejection}${request.status==='CHO_TIEP_NHAN'?recordButtons('returnRequests',request.id):''}</div>`;
}
// Sửa thông tin nhận khi đơn chưa xử lý xong; chỉ xóa đơn đã hủy (máy chủ kiểm tra lại thanh toán và khóa ngoại).
function orderRecordButtons(order){
  const open=state.role==='customer'?['CHO_XAC_NHAN','CHO_THANH_TOAN']:['CHO_XAC_NHAN','CHO_THANH_TOAN','DA_XAC_NHAN','DANG_CHUAN_BI'];
  const edit=open.includes(order.status)&&canChangeRecord('orders','edit'),remove=order.status==='DA_HUY'&&canChangeRecord('orders','delete');
  return edit||remove?recordButtons('orders',order.id,{edit,remove}):'';
}
// Chi tiết đơn, dùng chung cho Giỏ hàng của khách và trang Đơn đặt hàng của nhân viên: từng sách, giá gốc, các khoản giảm và số tiền phải trả.
function orderDetail(order){
  const items=order.items||[],baseOf=item=>Number(item.baseUnitPrice??item.unitPrice??0),qtyOf=item=>Number(item.qty||0);
  const invoice=state.invoices.find(item=>item.id===order.invoiceId),returnedOf=item=>Number(invoice?.items?.find(line=>line.bookId===item.bookId)?.returnedQty||0);
  const name=(item,note)=>{const book=bookById(item.bookId);return `<div class="book-cell"><img class="book-cover" src="${escapeHTML(bookCover(book||{}))}" alt="" onerror="this.onerror=null;this.src='assets/covers/no-cover.svg'"/><div><b>${escapeHTML(book?.name||item.bookId)}</b><small>${escapeHTML(item.bookId)}${book?` · ${escapeHTML(bookBy(book.id))}`:''}</small>${note?`<small class="cart-markdown">${note}</small>`:''}</div></div>`;};
  const cells=(first,...rest)=>`<tr><td>${first}</td>${rest.map((cell,index)=>`<td data-label="${['Số lượng','Giá gốc','Giá bán','Thành tiền'][index]}">${cell}</td>`).join('')}</tr>`;
  const rows=items.filter(item=>qtyOf(item)>0).map(item=>cells(name(item,[item.slipId?'Sách giảm giá':'',returnedOf(item)?`Đã trả ${num(returnedOf(item))} quyển`:''].filter(Boolean).join(' · ')),num(qtyOf(item)),baseOf(item)>Number(item.unitPrice)?`<s>${money(baseOf(item))}</s>`:money(baseOf(item)),money(item.unitPrice),money(Number(item.unitPrice)*qtyOf(item))))
    .concat(items.filter(item=>Number(item.giftQty)>0).map(item=>cells(name(item,'Sách tặng kèm'),num(item.giftQty),'—',money(0),money(0)))).join('');
  const original=items.reduce((sum,item)=>sum+baseOf(item)*qtyOf(item),0),damaged=original-Number(order.subtotal||0),offers=discountRows(order);
  const line=(label,value)=>`<div class="result-line"><span>${label}</span><strong>${value}</strong></div>`;
  const payment=order.paymentStatus==='THANH_CONG'?'Đã thanh toán':order.paymentStatus==='CAN_HOAN'?'Chờ hoàn tiền':'Chưa thanh toán';
  return `<table class="order-detail"><thead><tr><th>Sách</th><th>Số lượng</th><th>Giá gốc</th><th>Giá bán</th><th>Thành tiền</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="order-detail-info"><div>${line('Người nhận',`${escapeHTML(order.recipientName||'—')} · ${escapeHTML(order.recipientPhone||'—')}`)}${line('Địa chỉ',escapeHTML(order.shippingAddress||'—'))}${line('Thanh toán',`${order.paymentMethod==='COD'?'Tiền mặt khi nhận':'Trực tuyến'} · ${payment}`)}</div>
    <div>${line('Tiền gốc',money(original))}${damaged>0?line('Giảm giá sách hư hỏng',`− ${money(damaged)}`):''}${offers.length?offers.map(([label,value])=>line(escapeHTML(label),`− ${money(value)}`)).join(''):line('Khuyến mãi / thẻ thành viên',money(0))}${Number(order.shippingFee)>0?line('Phí giao hàng',money(order.shippingFee)):''}<div class="result-total"><span>Tổng sau giảm giá</span><strong>${money(order.payable)}</strong></div></div></div>`;
}
function renderCustomerOrders(){
  const orders=(state.orders||[]).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  if(!orders.length)return emptyState('Bạn chưa đặt đơn hàng trực tuyến nào.');
  return `<div class="customer-order-list">${orders.map(order=>{
    const canCancel=['CHO_XAC_NHAN','CHO_THANH_TOAN'].includes(order.status);
    const rr=(state.returnRequests||[]).find(item=>item.orderId===order.id);
    const invoice=state.invoices.find(item=>item.id===order.invoiceId);
    const returnAction=canRequestWholeOrderReturn(order)
      ? `<button class="btn btn-secondary btn-small" data-action="request-whole-order-return" data-id="${escapeHTML(order.id)}">Yêu cầu trả sách</button>`
      : rr ? `<span class="muted">Trạng thái trả sách: ${escapeHTML(returnStatusLabel(rr.status))}</span>`
      : order.status==='HOAN_THANH' ? `<span class="muted">${(state.returns||[]).some(item=>item.invoiceId===order.invoiceId)?'Hóa đơn đã có phiếu trả sách.':`Đã hết hạn trả sách (quá ${returnWindowDays()} ngày kể từ khi giao thành công).`}</span>` : '';
    const invoiceLabel=invoice?`Hóa đơn: <b>${escapeHTML(invoice.id)}</b> · Ngày lập: ${dateVN(String(invoice.date||'').slice(0,10))}`:order.invoiceId?`Hóa đơn: ${escapeHTML(order.invoiceId)}`:'';
    return `<article class="customer-order-card">
      <header><div><b>${escapeHTML(order.id)}</b><small>Đặt ngày ${dateVN(String(order.date||'').slice(0,10))}</small></div><span class="order-status-badge ${order.status==='DA_HUY'?'cancelled':order.status==='HOAN_THANH'?'complete':'in-progress'}">${orderStatusLabel(order.status)}</span></header>
      ${orderDetail(order)}
      ${renderOrderProgress(order)}
      <footer><span>${invoiceLabel||`Thanh toán: ${order.paymentMethod==='COD'?'Tiền mặt khi nhận':'Trực tuyến'} · ${order.paymentStatus==='THANH_CONG'?'Đã thanh toán':order.paymentStatus==='CAN_HOAN'?'Chờ hoàn tiền':'Chưa thanh toán'}`}</span>
        ${order.status==='CHO_THANH_TOAN'&&order.paymentMethod!=='COD'?`<button class="btn btn-secondary btn-small" data-action="create-online-payment" data-id="${escapeHTML(order.id)}">Tạo / mở thanh toán</button><button class="btn btn-secondary btn-small" data-action="query-online-payment" data-id="${escapeHTML(order.id)}">Kiểm tra thanh toán</button>`:''}
        ${canCancel?`<button class="btn btn-ghost btn-small" data-action="cancel-order" data-id="${escapeHTML(order.id)}">Hủy đơn</button>`:''}
        ${invoice?`<button class="btn btn-secondary btn-small" data-action="view-invoice" data-id="${escapeHTML(invoice.id)}">Xem hóa đơn</button>`:''}
        ${orderRecordButtons(order)}
        ${returnAction}
      </footer>
      ${rr?renderCustomerReturnStatus(rr):''}
    </article>`;
  }).join('')}</div>`;
}
function renderEligibleCustomerReturnOrders(){
  const eligible=(state.orders||[]).filter(order=>{
    if(order.status!=='HOAN_THANH'||!order.invoiceId) return false;
    const invoice=state.invoices.find(item=>item.id===order.invoiceId);
    const age=daysSinceDate(invoice?.date);
    return Boolean(invoice)&&Number.isFinite(age)&&age>=0&&age<=returnWindowDays();
  }).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  if(!eligible.length) return emptyState(`Không có đơn mua đã giao thành công trong vòng ${returnWindowDays()} ngày để yêu cầu trả hàng.`);
  return `<div class="customer-order-list">${eligible.map(order=>{
    const invoice=state.invoices.find(item=>item.id===order.invoiceId);
    const request=(state.returnRequests||[]).find(item=>item.orderId===order.id);
    const hasReturn=(state.returns||[]).some(item=>item.invoiceId===invoice.id);
    const lines=bookLines(invoice.items);
    const action=canRequestWholeOrderReturn(order)
      ? `<button class="btn btn-primary btn-small" data-action="request-whole-order-return" data-id="${escapeHTML(order.id)}">Yêu cầu trả hàng</button>`
      : request ? `<span class="muted">${escapeHTML(returnStatusLabel(request.status))}</span>`
      : hasReturn ? `<span class="muted">Hóa đơn đã có giao dịch trả sách.</span>` : '';
    return `<article class="customer-order-card"><header><div><b>${escapeHTML(order.id)}</b><small>Ngày mua ${dateVN(String(invoice.date||'').slice(0,10))} · Hóa đơn ${escapeHTML(invoice.id)}</small></div><span class="order-status-badge complete">Đã giao thành công</span></header><div class="order-card-summary"><span>${lines||'Không có chi tiết sách'}</span><b>${money(invoice.total)}</b></div><footer><span>Đơn mua đủ điều kiện xem xét trả trong ${returnWindowDays()} ngày.</span><div class="staff-order-actions">${action}</div></footer>${request?renderCustomerReturnStatus(request):''}</article>`;
  }).join('')}</div>`;
}
function renderCustomerReturns(){
  if(state.role!=='customer') return pageHeading('Trả hàng','Chức năng này chỉ dành cho tài khoản khách hàng.');
  return pageHeading('Trả hàng',`Chỉ hiển thị đơn đã giao thành công trong vòng ${returnWindowDays()} ngày. Khách gửi yêu cầu; Thu ngân hoặc Quản lý xác nhận trước khi xử lý.`, '')+
    panel('Đơn mua đủ điều kiện trả hàng','Chọn “Yêu cầu trả hàng”, kiểm tra thông tin đơn và xác nhận gửi yêu cầu. Chỉ được xử lý trả sau khi nhà sách chấp nhận.',renderEligibleCustomerReturnOrders())+
    panel('Quy trình xử lý','Yêu cầu được cập nhật trạng thái để khách hàng theo dõi. Nếu được chấp nhận, Thu ngân tiếp tục lập phiếu trả sách BM4.',`<p class="form-hint">Sau khi gửi, trạng thái ban đầu là “Đã nhận yêu cầu – đang xem xét”. Thu ngân hoặc Quản lý xác nhận hoặc từ chối. Yêu cầu chỉ hoàn tất sau khi xử lý đủ số lượng sách của hóa đơn.</p>`);
}

let pendingWholeOrderReturnId='';
function openWholeOrderReturnModal(orderId){
  if(state.role!=='customer')throw new Error('Chỉ khách hàng mới được gửi yêu cầu trả sách.');
  const order=(state.orders||[]).find(item=>item.id===orderId);
  if(!order||!canRequestWholeOrderReturn(order))throw new Error(`Hóa đơn không đủ điều kiện trả sách. Chỉ nhận yêu cầu trong vòng ${returnWindowDays()} ngày kể từ ngày giao hàng thành công.`);
  const invoice=state.invoices.find(item=>item.id===order.invoiceId);
  if(!invoice)throw new Error('Không tìm thấy hóa đơn gốc của đơn hàng.');
  const lines=(invoice.items||[]).map(item=>`<tr><td>${escapeHTML(bookById(item.bookId)?.name||item.bookId)}${bookMeta(item.bookId)}</td><td>${num(item.qty)} quyển</td><td>${money(item.total??(Number(item.qty||0)*Number(item.unitPrice||0)))}</td></tr>`).join('');
  pendingWholeOrderReturnId=orderId;
  openModal(`Yêu cầu trả sách · ${invoice.id}`,
    `<div class="notice info">Bạn đang chọn hóa đơn <b>${escapeHTML(invoice.id)}</b> của đơn hàng <b>${escapeHTML(order.id)}</b>. Ngày giao hàng thành công: <b>${dateVN(String(invoice.date||'').slice(0,10))}</b>. Hạn yêu cầu: trong vòng ${returnWindowDays()} ngày kể từ ngày đó.</div>
     <div class="table-wrap"><table><thead><tr><th>Sách trong hóa đơn</th><th>Số lượng</th><th>Thành tiền</th></tr></thead><tbody>${lines||'<tr><td colspan="3">Hóa đơn không có dòng sách.</td></tr>'}</tbody></table></div>
     <div class="notice warning">Yêu cầu này áp dụng cho toàn bộ hóa đơn, không hỗ trợ chọn trả riêng một vài cuốn. Thu ngân sẽ kiểm tra và xác nhận hoặc từ chối.</div>
     <div class="field"><label for="return-request-reason">Lý do yêu cầu trả sách</label><textarea id="return-request-reason" rows="3" maxlength="500" minlength="5" placeholder="Nhập lý do (từ 5 đến 500 ký tự)..." required></textarea></div>`,
    `<button class="btn btn-secondary" data-action="close-modal">Hủy</button><button class="btn btn-primary" data-action="submit-whole-order-return" data-id="${escapeHTML(orderId)}">Xác nhận gửi yêu cầu trả hàng</button>`);
}

function renderOrders(){
  const orders=(state.orders||[]).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  const list=orders.length?orders.map(order=>{const customer=customerById(order.customerId),invoice=canPerform('view-invoice')&&state.invoices.find(item=>item.id===order.invoiceId);let action='';
    if(order.status==='CHO_XAC_NHAN') action=state.role==='manager'||state.role==='cashier'?`<button class="btn btn-primary btn-small" data-action="order-confirm" data-id="${escapeHTML(order.id)}">Xác nhận đơn</button><button class="btn btn-ghost btn-small" data-action="order-cancel-staff" data-id="${escapeHTML(order.id)}">Hủy đơn</button>`:`<span class="muted">Chờ Quản lý / Thu ngân xác nhận</span>`;
    else if(order.status==='DA_XAC_NHAN') action=`<button class="btn btn-primary btn-small" data-action="order-prepare" data-id="${escapeHTML(order.id)}">Bắt đầu chuẩn bị</button>${state.role==='manager'||state.role==='cashier'?`<button class="btn btn-ghost btn-small" data-action="order-cancel-staff" data-id="${escapeHTML(order.id)}">Hủy đơn / cần hoàn tiền</button>`:''}`;
    else if(order.status==='DANG_CHUAN_BI') action=state.role==='manager'||state.role==='cashier'?`<button class="btn btn-primary btn-small" data-action="order-ship" data-id="${escapeHTML(order.id)}">Bàn giao giao hàng</button><button class="btn btn-ghost btn-small" data-action="order-cancel-staff" data-id="${escapeHTML(order.id)}">Hủy đơn / cần hoàn tiền</button>`:`<span class="muted">Đang chuẩn bị; chờ Thu ngân / Quản lý bàn giao</span>`;
    else if(order.status==='DANG_GIAO') action=state.role==='manager'||state.role==='cashier'?`<button class="btn btn-primary btn-small" data-action="order-complete" data-id="${escapeHTML(order.id)}" data-cod="${order.paymentMethod==='COD'?'1':'0'}">Xác nhận giao thành công</button>`:`<span class="muted">Đang giao hàng</span>`;
    else if(order.status==='CHO_THANH_TOAN') action=`<span class="muted">Đang chờ xác nhận thanh toán từ cổng hợp lệ</span>${state.role==='manager'||state.role==='cashier'?`<button class="btn btn-ghost btn-small" data-action="order-cancel-staff" data-id="${escapeHTML(order.id)}">Hủy/đóng đơn</button>`:''}`;
    return `<article class="staff-order-card"><header><div><b>${escapeHTML(order.id)}</b><small>Khách đặt: ${escapeHTML(customer?.name||order.recipientName||'Khách hàng')}${customer?.phone?` · ${escapeHTML(customer.phone)}`:''} · Đặt ngày ${dateVN(String(order.date||'').slice(0,10))}</small></div><span class="order-status-badge ${order.status==='DA_HUY'?'cancelled':order.status==='HOAN_THANH'?'complete':'in-progress'}">${orderStatusLabel(order.status)}</span></header>${orderDetail(order)}${renderOrderProgress(order)}<footer><span>${order.invoiceId?`Đã lập hóa đơn <b>${escapeHTML(order.invoiceId)}</b>${invoice?` · Ngày lập: ${dateVN(String(invoice.date||'').slice(0,10))}`:''}`:'Chưa lập hóa đơn (chờ giao thành công)'}</span><div class="staff-order-actions">${action}${invoice?`<button class="btn btn-secondary btn-small" data-action="view-invoice" data-id="${escapeHTML(invoice.id)}">Xem hóa đơn</button>`:''}${orderRecordButtons(order)}</div></footer></article>`;
  }).join(''):emptyState('Chưa có đơn đặt hàng trực tuyến.');
  return pageHeading('Đơn đặt hàng trực tuyến','Nhân viên xử lý theo thứ tự: xác nhận đơn → chuẩn bị hàng → giao hàng. Hóa đơn chỉ được lập khi giao thành công.',printButton('In danh sách đơn hàng'))+panel('Danh sách đơn hàng','Khách chỉ hủy được khi nhà sách chưa xác nhận; Thu ngân/Quản lý cập nhật trạng thái, Thủ kho phụ trách bước chuẩn bị.',`${listOnly('orders',['Mã đơn','Ngày đặt','Khách hàng','Người nhận','Điện thoại','Địa chỉ giao','Sách','Thanh toán','Tổng tiền','Trạng thái','Hóa đơn'],orders.map(order=>[escapeHTML(order.id),dateVN(String(order.date||'').slice(0,10)),escapeHTML(customerById(order.customerId)?.name||'—'),escapeHTML(order.recipientName||'—'),escapeHTML(order.recipientPhone||'—'),escapeHTML(order.shippingAddress||'—'),bookLines(order.items),order.paymentMethod==='COD'?'COD':'Trực tuyến',money(order.payable),escapeHTML(orderStatusLabel(order.status)),escapeHTML(order.invoiceId||'—')]))}<div class="staff-order-list">${list}</div>`);
}
async function cancelCustomerOrder(orderId){
  if(!confirm('Bạn muốn hủy đơn hàng này? Chỉ hủy được khi nhà sách chưa xác nhận.'))return;
  const response=await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`,{method:'POST',credentials:'same-origin'});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không thể hủy đơn.');
  applyServerState(data.state);render();toast(`Đơn ${orderId} đã được hủy.`);
}

async function requestWholeOrderReturn(orderId, reason){
  if(state.role!=='customer')throw new Error('Chỉ khách hàng mới được gửi yêu cầu trả sách.');
  if(!canRequestWholeOrderReturn((state.orders||[]).find(item=>item.id===orderId)||{}))throw new Error(`Hóa đơn không còn đủ điều kiện trả sách trong vòng ${returnWindowDays()} ngày.`);
  const clean=String(reason||'').trim();if(clean.length<5||clean.length>500)throw new Error('Lý do trả sách phải từ 5 đến 500 ký tự.');
  const response=await fetch(`/api/customer/orders/${encodeURIComponent(orderId)}/return-request`,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({reason:clean})});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không gửi được yêu cầu trả sách.');
  if(data.state)applyServerState(data.state);pendingWholeOrderReturnId='';closeModal();render();toast('Đã nhận yêu cầu trả sách. Trạng thái hiện tại: Đã nhận yêu cầu – đang xem xét.');
}
async function updateReturnRequestStatus(requestId,status,rejection={}){
  const payload={status};
  if(status==='TU_CHOI'){
    const code=String(rejection.code||'').trim();
    const detail=String(rejection.detail||'').trim();
    if(!['QUA_HAN','KHAC'].includes(code))throw new Error('Vui lòng chọn lý do từ chối.');
    if(code==='KHAC'&&(detail.length<5||detail.length>500))throw new Error('Lý do khác phải có từ 5 đến 500 ký tự.');
    payload.rejectionCode=code;
    payload.rejectionDetail=detail;
  }
  const response=await fetch(`/api/return-requests/${encodeURIComponent(requestId)}/status`,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(payload)});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không cập nhật được yêu cầu trả đơn.');
  if(data.state)applyServerState(data.state);closeModal();render();toast(status==='TU_CHOI'?'Đã từ chối yêu cầu và gửi lý do cho khách hàng.':'Đã cập nhật trạng thái yêu cầu trả đơn.');
}
function openReturnRejectionModal(requestId){
  const request=(state.returnRequests||[]).find(item=>item.id===requestId&&item.status==='CHO_TIEP_NHAN');
  if(!request)throw new Error('Yêu cầu trả sách không còn ở trạng thái chờ xử lý.');
  const body=`<div class="notice warning">Bạn đang từ chối yêu cầu trả sách của đơn <b>${escapeHTML(request.orderId)}</b>. Khách hàng sẽ nhận được lý do từ chối.</div><div class="field"><label for="return-rejection-code">Chọn lý do từ chối <span class="required-mark">*</span></label><select id="return-rejection-code" required><option value="QUA_HAN">Đơn hàng đã quá thời hạn trả sách (quá ${returnWindowDays()} ngày)</option><option value="KHAC">Lý do khác</option></select></div><div class="field" id="return-rejection-detail-wrap" hidden style="margin-top:12px"><label for="return-rejection-detail">Nội dung lý do khác <span class="required-mark">*</span></label><textarea id="return-rejection-detail" rows="3" maxlength="500" minlength="5" placeholder="Nhập lý do từ 5 đến 500 ký tự..."></textarea></div><p class="form-hint">Khi xác nhận từ chối, trạng thái và lý do sẽ được lưu và thông báo đến khách hàng.</p>`;
  const footer=`<button type="button" class="btn btn-secondary" data-action="close-modal">Quay lại</button><button type="button" class="btn btn-danger" data-action="return-request-reject-confirm" data-id="${escapeHTML(requestId)}">Xác nhận từ chối</button>`;
  openModal('Từ chối yêu cầu trả sách',body,footer);
}
async function changeOrderStatus(orderId,status,extra={}){
  const response=await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({status,...extra})});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không thể cập nhật trạng thái đơn.');
  applyServerState(data.state);render();toast(`Đã cập nhật đơn ${orderId}: ${orderStatusLabel(status)}.`);
}


function returnStatusLabel(status){return ({CHO_TIEP_NHAN:'Đã nhận yêu cầu – đang xem xét',DA_TIEP_NHAN:'Đã xác nhận – đang xử lý',TU_CHOI:'Không được chấp nhận',DA_HOAN_TAT:'Đã xử lý hoàn tất'})[status]||status||'Chưa rõ';}
function renderReturnHistory(){
  const rows=(state.returnRequests||[]).map(item=>`<tr><td>${escapeHTML(item.orderId)}</td><td>${escapeHTML(item.customerName||item.customerId)}</td><td>${dateVN(item.createdAt)}</td><td>${escapeHTML(item.reason||'—')}</td><td>${escapeHTML(item.rejectionReason||'—')}</td><td>${statusBadge(returnStatusLabel(item.status),item.status==='DA_HOAN_TAT'?'success':item.status==='TU_CHOI'?'danger':'warning')}</td><td>${recordButtons('returnRequests',item.id,{edit:item.status==='CHO_TIEP_NHAN'})}</td></tr>`).join('');
  const bm4=(state.returns||[]).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).flatMap(item=>slipLines(item).map(line=>`<tr><td>${refLink('return',item.id)}</td><td>${escapeHTML(item.invoiceId)}</td><td>${escapeHTML(line.bookId)}</td><td>${escapeHTML(bookById(line.bookId)?.name||'—')}${bookMeta(line.bookId)}</td><td>${num(line.qty)}</td><td>${CONDITION_NAMES[line.condition]||CONDITION_NAMES.good}</td><td>${dateVN(item.date)}</td><td>${money(line.accepted)}</td></tr>`)).join('');
  return pageHeading('Lịch sử trả sách','Theo dõi yêu cầu trả đơn hàng và các phiếu BM4 đã thực hiện.',printButton('In lịch sử'))+panel('Yêu cầu trả toàn bộ đơn','Danh sách yêu cầu của khách hàng và lý do từ chối (nếu có).',`<div class="table-wrap"><table><thead><tr><th>Đơn hàng</th><th>Khách hàng</th><th>Ngày gửi</th><th>Lý do khách yêu cầu</th><th>Lý do từ chối</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${rows||'<tr><td colspan="7">Chưa có yêu cầu trả đơn.</td></tr>'}</tbody></table></div>`)+panel('Phiếu trả sách BM4','Lịch sử xử lý trả sách theo từng dòng hóa đơn.',`<div class="table-wrap"><table><thead><tr><th>Mã phiếu</th><th>Hóa đơn gốc</th><th>Mã sách</th><th>Tên sách</th><th>Số lượng</th><th>Tình trạng</th><th>Ngày lập</th><th>Giá trị chấp nhận</th></tr></thead><tbody>${bm4||'<tr><td colspan="8">Chưa có phiếu trả sách.</td></tr>'}</tbody></table></div>`);
}
function renderSupportInbox(){
  if(state.role==='customer'){
    return pageHeading('Chat với nhà sách','Gửi câu hỏi, khiếu nại hoặc yêu cầu trợ giúp. Nội dung chỉ thuộc tài khoản của bạn.')+
      panel('Trao đổi với nhà sách','Nhân viên sẽ phản hồi trong cuộc trò chuyện này.',`<div id="support-page-messages" class="support-thread-messages">Đang tải tin nhắn...</div><form id="support-page-form" class="support-reply-form"><textarea name="message" rows="3" maxlength="1000" placeholder="Nhập nội dung cần hỗ trợ..." required></textarea><button class="btn btn-primary" type="submit">Gửi tin nhắn</button></form>`)+
      panel('Liên hệ khẩn cấp','',`Hotline nhà sách: <a href="tel:123456789">123 456 789</a>.`);
  }
  const readOnly=state.role==='director';
  const hideEmptyDirectorThread=readOnly&&!activeSupportUserId;
  return pageHeading('Hộp thư hỗ trợ','Tiếp nhận câu hỏi, khiếu nại và yêu cầu trợ giúp từ khách hàng.')+`<div class="support-inbox-layout"><section class="panel"><div class="panel-header"><div><h2 class="panel-title">Cuộc trò chuyện</h2><div class="panel-subtitle">${readOnly?'Chọn một khách hàng để xem phản hồi.':'Chọn một khách hàng để xem và phản hồi.'}</div></div><button class="btn btn-secondary btn-small" data-action="support-refresh">Làm mới</button></div><div id="support-conversations">Đang tải hộp thư...</div></section><section id="support-thread-panel" class="panel" ${hideEmptyDirectorThread?'hidden':''}><div class="panel-header"><div><h2 class="panel-title" id="support-thread-title">${readOnly?'Phản hồi khách hàng':'Chọn cuộc trò chuyện'}</h2>${readOnly?'':'<div class="panel-subtitle">Nội dung trao đổi với khách hàng đã chọn.</div>'}</div></div><div id="support-thread-messages" class="support-thread-messages">${readOnly?'':'Chưa chọn khách hàng.'}</div><form id="support-reply-form" class="support-reply-form" ${readOnly?'hidden':''}><input type="hidden" name="customerUserId"/><textarea name="message" rows="3" maxlength="1000" placeholder="Nhập nội dung phản hồi..." required></textarea><button class="btn btn-primary" type="submit">Gửi phản hồi</button></form>${readOnly?'<p class="form-hint">Giám đốc có quyền xem nội dung hỗ trợ, không gửi hoặc chỉnh sửa dữ liệu.</p>':''}</section></div>`;
}

let activeSupportUserId='';
async function loadSupportInbox(background=false){
  const host=document.getElementById('support-conversations');if(!host)return;
  try{const response=await fetch('/api/support/conversations',{credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không tải được hộp thư.');
    renderThread(host,(data.conversations||[]).map(item=>`<button class="support-conversation ${activeSupportUserId===item.customerUserId?'active':''}" data-action="support-open-thread" data-id="${escapeHTML(item.customerUserId)}"><b>${escapeHTML(item.customerName||item.username||'Khách hàng')}</b><small>${escapeHTML(item.lastMessage||'Chưa có tin nhắn')}</small><span>${dateVN(item.lastAt)} · ${Number(item.unread||0)} chưa đọc</span></button>`).join('')||emptyState('Chưa có tin nhắn từ khách hàng.'));
    if(activeSupportUserId) await loadSupportThread(activeSupportUserId);
  }catch(error){if(!background)host.textContent=error.message;}
}
// Chỉ vẽ lại khi nội dung thay đổi và không kéo người đang đọc tin cũ xuống cuối.
function renderThread(host,html,toBottom=false){
  const atBottom=host.scrollHeight-host.scrollTop-host.clientHeight<60;
  if(host.dataset.thread!==html||!host.childElementCount){host.innerHTML=html;host.dataset.thread=html;}
  else if(!toBottom)return;
  if(toBottom||atBottom)host.scrollTop=host.scrollHeight;
}
async function loadSupportThread(customerUserId){
  const switched=activeSupportUserId!==customerUserId;
  activeSupportUserId=customerUserId;const host=document.getElementById('support-thread-messages');if(!host)return;
  const response=await fetch(`/api/support/messages?customerUserId=${encodeURIComponent(customerUserId)}`,{credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không tải được nội dung trò chuyện.');
  if(activeSupportUserId!==customerUserId)return;
  document.querySelectorAll('.support-conversation').forEach(item=>item.classList.toggle('active',item.dataset.id===customerUserId));
  const panel=document.getElementById('support-thread-panel');if(panel)panel.hidden=false;
  const title=document.getElementById('support-thread-title');if(title)title.textContent=data.customerName||'Trao đổi với khách hàng';
  renderThread(host,(data.messages||[]).map(item=>`<div class="support-message ${item.senderRole==='customer'?'from-customer':'from-staff'}"><small>${item.senderRole==='customer'?'Khách hàng':'Nhà sách'} · ${escapeHTML(dateTimeVN(item.sentAt))}</small><p>${escapeHTML(item.message)}</p></div>`).join('')||emptyState('Chưa có tin nhắn.'),switched);
  const form=document.getElementById('support-reply-form');if(form){form.hidden=state.role==='director';if(state.role!=='director')form.elements.customerUserId.value=customerUserId;}
}
async function postSupportMessage(message,customerUserId=''){
  const response=await fetch('/api/support/messages',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({message,customerUserId})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không gửi được tin nhắn.');return data;
}
function notificationTargetPage(notification){
  const message=String(notification?.text||'').toLocaleLowerCase('vi-VN');
  if(message.includes('yêu cầu trả sách')||message.includes('phiếu trả sách')){
    if(state.role==='customer') return 'customerReturns';
    if(state.role==='director') return 'returnHistory';
    if(state.role==='warehouse') return 'stockHistory';
    if(['manager','cashier'].includes(state.role)) return 'returns';
  }
  if(message.includes('tin nhắn hỗ trợ')||message.includes('phản hồi tin nhắn')||message.includes('hộp thư hỗ trợ')) return 'supportInbox';
  if(message.includes('hóa đơn')) return 'lookupInvoices';
  if(message.includes('tồn kho')||message.includes('nhập kho')) return 'stockHistory';
  return '';
}
function renderNotifications(){
  const userId=state.currentUserId;const rows=(state.notifications||[]).filter(n=>n.recipientUserId===userId).map(n=>{
    const kind=`<span class="notification-kind ${escapeHTML(n.type||'info')}">${escapeHTML(n.type==='warning'?'Lưu ý':n.type==='success'?'Thành công':n.type==='error'?'Lỗi':'Thông tin')}</span>`;
    const copy=`<div class="notification-copy"><strong>${escapeHTML(n.text)}</strong><small>${dateVN(n.date)}</small></div>`;
    const target=notificationTargetPage(n);
    return target&&can(target)
      ? `<button type="button" class="notification-row notification-link" data-action="open-notification" data-page="${target}">${kind}${copy}<span class="notification-open-hint">Mở</span></button>`
      : `<article class="notification-row">${kind}${copy}</article>`;
  }).join('');
  return pageHeading('Thông báo','Chọn thông báo liên quan để mở trực tiếp chức năng xử lý.')+
    panel('Thông báo hệ thống','Thông báo mới được hiển thị trước.',`${rows||emptyState('Chưa có thông báo nào.')}<div class="notification-actions"><button class="btn btn-secondary" data-action="close-entry">Đóng</button></div>`);
}

// Vẽ lại số liệu theo tháng vừa chọn nhưng giữ nguyên các ô chọn tháng, năm.
function refreshReport(){
  const input=document.getElementById('report-month');
  if(!input)return;
  state.baseMonth=input.value;
  const page=document.createElement('div');page.innerHTML=(pageViews()[state.page]||renderDashboard)();
  const toolbar=input.closest('.toolbar'),fresh=page.querySelector('#report-month')?.closest('.toolbar');if(!fresh)return;
  while(toolbar.nextSibling)toolbar.nextSibling.remove();
  while(fresh.nextSibling)toolbar.parentElement.append(fresh.nextSibling);
  const tag=toolbar.querySelector(':scope > .panel-tag'),freshTag=fresh.querySelector(':scope > .panel-tag');
  if(tag&&freshTag)tag.replaceWith(freshTag);
}
const monthVN=ym=>`${ym.slice(5)}/${ym.slice(0,4)}`;
// Tháng đầu tiên có giao dịch; trước đó nhà sách chưa có số liệu để báo cáo.
function firstReportMonth(){
  const months=['inventoryMoves','debtMoves','invoices'].flatMap(key=>(state[key]||[]).map(item=>String(item.date||'').slice(0,7))).filter(month=>/^\d{4}-\d{2}$/.test(month));
  return months.sort()[0]||todayISO().slice(0,7);
}
// Hai ô Tháng và Năm; ô ẩn report-month giữ giá trị YYYY-MM cho các báo cáo.
function reportMonthFields(ym){
  const [year,month]=ym.split('-').map(Number),thisYear=Number(todayISO().slice(0,4));
  const from=Math.min(Number(firstReportMonth().slice(0,4))-1,year),to=Math.max(thisYear+1,year);
  const options=(first,last,selected,label)=>Array.from({length:last-first+1},(_,index)=>first+index).map(value=>`<option value="${value}" ${value===selected?'selected':''}>${label}${value}</option>`).join('');
  return `<input type="hidden" id="report-month" value="${ym}"/><div class="field"><label for="report-month-part">Tháng</label><select id="report-month-part">${options(1,12,month,'Tháng ')}</select></div><div class="field"><label for="report-year-part">Năm</label><select id="report-year-part">${options(from,to,year,'')}</select></div>`;
}
// Chỉ hiện bảng cho tháng đã có số liệu, tránh nhầm số có sẵn là số của tháng đó.
function reportTable(ym,quietNote,table){
  const first=firstReportMonth(),notice=text=>`<div class="notice info" data-report-note>${text}</div>`;
  if(ym<first)return notice(`Chưa có dữ liệu. Dữ liệu của nhà sách bắt đầu từ tháng ${monthVN(first)}.`);
  if(ym>todayISO().slice(0,7))return notice(`Tháng ${monthVN(ym)} chưa tới nên chưa có số liệu.`);
  return (quietNote?notice(quietNote):'')+table;
}

function renderReportStock(){
  const ym=document.getElementById('report-month')?.value||state.baseMonth;
  const rows=state.books.map(b=>{
    const before=state.inventoryMoves.filter(m=>m.bookId===b.id&&m.date<monthStart(ym)).reduce((s,m)=>s+m.qty,0);
    const moves=state.inventoryMoves.filter(m=>m.bookId===b.id&&inMonth(m.date,ym));
    const opening=b.openingStock+before;
    const inbound=moves.filter(m=>m.type==='import').reduce((s,m)=>s+Math.max(0,m.qty),0);
    const returned=moves.filter(m=>m.type==='return').reduce((s,m)=>s+Math.max(0,m.qty),0);
    const sold=moves.filter(m=>['sale','exchange','markdown'].includes(m.type)).reduce((s,m)=>s+Math.max(0,-m.qty),0);
    const gifted=moves.filter(m=>m.type==='gift').reduce((s,m)=>s+Math.max(0,-m.qty),0);
    const closing=opening+inbound+returned-sold-gifted;
    return {b,opening,inbound,returned,sold,gifted,closing};
  });
  const table=rows.map((x,index)=>`<tr><td>${index+1}</td><td>${x.b.id}</td><td class="td-main">${escapeHTML(x.b.name)}${bookMeta(x.b.id)}</td><td>${num(x.opening)}</td><td>${num(x.inbound)}</td><td>${num(x.returned)}</td><td>${num(x.sold)}</td><td>${num(x.gifted)}</td><td><b>${num(x.closing)}</b></td></tr>`).join('');
  return pageHeading('Báo cáo tồn kho','Tồn cuối = tồn đầu + nhập + khách trả − bán − xuất tặng kèm khuyến mãi.')+panel('Báo cáo tồn kho tháng','Chọn thời gian báo cáo.',`<div class="report-toolbar-actions">${printButton('In báo cáo tồn kho')}${exportButton('Xuất CSV')}</div><div class="toolbar"><div class="toolbar-left">${reportMonthFields(ym)}<button class="btn btn-primary" data-action="refresh-report">Xem báo cáo</button></div><span class="panel-tag">${rows.length} đầu sách</span></div><div class="report-meta"><span>Kỳ báo cáo: <b>${monthVN(ym)}</b></span><span>Ngày kết xuất: <b>${dateVN(todayISO())}</b></span></div>${reportTable(ym,state.inventoryMoves.some(move=>inMonth(move.date,ym))?'':'Tháng này không nhập, bán hay trả sách, nên số tồn giữ nguyên.',`<div class="table-wrap"><table id="report-table"><thead><tr><th>STT</th><th>Mã sách</th><th>Tên sách</th><th>Tồn đầu</th><th>Phát sinh nhập</th><th>Khách trả</th><th>Phát sinh bán</th><th>Tặng kèm</th><th>Tồn cuối</th></tr></thead><tbody>${table}</tbody></table></div>`)}<div class="notice info">Số liệu được tổng hợp từ phiếu nhập, hóa đơn bán, phiếu trả và lượng sách xuất tặng kèm.</div>`);
}
function renderReportDebt(){
  const ym=document.getElementById('report-month')?.value||state.baseMonth;
  const rows=state.customers.map(c=>{
    const before=state.debtMoves.filter(m=>m.customerId===c.id&&m.date<monthStart(ym)).reduce((s,m)=>s+m.amount,0);
    const moves=state.debtMoves.filter(m=>m.customerId===c.id&&inMonth(m.date,ym));
    const opening=c.openingDebt+before;
    const credit=moves.filter(m=>m.type==='creditSale').reduce((s,m)=>s+m.amount,0);
    const collected=moves.filter(m=>m.type==='receipt').reduce((s,m)=>s+Math.abs(m.amount),0);
    const offsets=state.returns.filter(r=>r.customerId===c.id&&inMonth(r.date,ym)).reduce((s,r)=>s+Number(r.offset||0),0);
    const closing=Math.max(0,opening+credit-collected-offsets);
    return {c,opening,credit,collected,offsets,closing};
  });
  const table=rows.map((x,index)=>`<tr><td>${index+1}</td><td>${x.c.id}</td><td class="td-main">${escapeHTML(x.c.name)}</td><td>${money(x.opening)}</td><td>${money(x.credit)}</td><td>${money(x.collected)}</td><td>${money(x.offsets)}</td><td><b>${money(x.closing)}</b></td></tr>`).join('');
  const sum=key=>rows.reduce((total,row)=>total+row[key],0);
  const totalRow=`<tr class="total-row"><td></td><td></td><td>Tổng cộng</td>${['opening','credit','collected','offsets','closing'].map(key=>`<td>${money(sum(key))}</td>`).join('')}</tr>`;
  return pageHeading('Báo cáo công nợ','Theo dõi nợ đầu kỳ, bán chịu, thu tiền, cấn trừ từ trả sách và nợ cuối kỳ.')+panel('Báo cáo công nợ tháng','Chọn tháng và năm cần tổng hợp.',`<div class="report-toolbar-actions">${printButton('In báo cáo công nợ')}${exportButton('Xuất CSV')}</div><div class="toolbar"><div class="toolbar-left">${reportMonthFields(ym)}<button class="btn btn-primary" data-action="refresh-report">Xem báo cáo</button></div></div><div class="report-meta"><span>Kỳ báo cáo: <b>${monthVN(ym)}</b></span><span>Ngày kết xuất: <b>${dateVN(todayISO())}</b></span></div>${reportTable(ym,state.debtMoves.some(move=>inMonth(move.date,ym))?'':'Tháng này không có khách mua chịu hay trả nợ, nên số nợ giữ nguyên.',`<div class="table-wrap"><table id="report-table"><thead><tr><th>STT</th><th>Mã khách hàng</th><th>Khách hàng</th><th>Nợ đầu (VNĐ)</th><th>Phát sinh bán chịu</th><th>Phát sinh thu tiền</th><th>Cấn trừ trả sách</th><th>Nợ cuối (VNĐ)</th></tr></thead><tbody>${table}${totalRow}</tbody></table></div><div class="result-total"><span>Tổng công nợ cuối tháng (${num(rows.filter(row=>row.closing>0).length)} khách còn nợ)</span><strong>${money(sum('closing'))}</strong></div>`)}`);
}
// Doanh thu không tính sách khách đã trả: mỗi dòng chỉ còn số quyển và số tiền của phần chưa trả.
const returnedValue=line=>Math.round(Number(line.total??(line.qty*line.unitPrice)??0)*Number(line.returnedQty||0)/Math.max(1,Number(line.qty||0)));
const invoiceReturned=invoice=>(invoice.items||[]).reduce((sum,line)=>sum+returnedValue(line),0);
const invoiceRevenue=invoice=>Number(invoice.total||0)-invoiceReturned(invoice);
const isFullyReturned=invoice=>(invoice.items||[]).length>0&&invoice.items.every(line=>Number(line.returnedQty||0)>=Number(line.qty||0));
function renderReportRevenue(){
  const ym=document.getElementById('report-month')?.value||state.baseMonth;
  const mode=document.getElementById('revenue-mode')?.value||'daily';
  const issued=state.invoices.filter(i=>inMonth(i.date,ym)),invoices=issued.filter(i=>!isFullyReturned(i));
  const billed=issued.reduce((s,i)=>s+Number(i.total||0),0),returnedTotal=issued.reduce((s,i)=>s+invoiceReturned(i),0),total=billed-returnedTotal;
  let rows=[];
  if(mode==='daily'){
    const days={};invoices.forEach(i=>{const day=String(i.date).slice(0,10);if(!days[day])days[day]={date:day,count:0,revenue:0};days[day].count++;days[day].revenue+=invoiceRevenue(i);});
    rows=Object.values(days).sort((a,b)=>a.date.localeCompare(b.date)).map(x=>({label:dateVN(x.date),count:x.count,revenue:x.revenue,rate:total?x.revenue/total*100:0}));
  }else{
    const books={};invoices.forEach(i=>i.items.forEach(it=>{const kept=Number(it.qty||0)-Number(it.returnedQty||0);if(kept<=0)return;const b=bookById(it.bookId);const key=it.bookId;if(!books[key])books[key]={id:key,label:b?.name||key,category:b?.category||'—',qty:0,revenue:0};books[key].qty+=kept;books[key].revenue+=Number(it.total ?? (it.qty*it.unitPrice) ?? 0)-returnedValue(it);}));
    rows=Object.values(books).sort((a,b)=>b.revenue-a.revenue).map(x=>({...x,rate:total?x.revenue/total*100:0}));
  }
  const table=rows.map((x,i)=>mode==='daily'?`<tr><td>${i+1}</td><td class="td-main">${escapeHTML(x.label)}</td><td>${x.count}</td><td>${money(x.revenue)}</td><td>${x.rate.toFixed(1)}%</td></tr>`:`<tr><td>${i+1}</td><td class="td-main">${escapeHTML(x.label)}${bookMeta(x.id)}</td><td>${escapeHTML(x.category)}</td><td>${num(x.qty)}</td><td>${money(x.revenue)}</td><td>${x.rate.toFixed(1)}%</td></tr>`).join('');
  const headers=mode==='daily'?'<th>STT</th><th>Ngày</th><th>Số hóa đơn</th><th>Doanh thu</th><th>Tỷ lệ (%)</th>':'<th>STT</th><th>Tên sách</th><th>Thể loại</th><th>Số lượng bán</th><th>Doanh thu</th><th>Tỷ lệ (%)</th>';
  const cols=mode==='daily'?5:6;
  return pageHeading('Báo cáo doanh thu','',`${printButton('In báo cáo')}${exportButton('Xuất CSV')}`)+panel('Báo cáo doanh thu','Mặc định là tháng đang chọn; đổi tháng để xem thời gian khác.',`<div class="toolbar"><div class="toolbar-left">${reportMonthFields(ym)}<div class="field"><label for="revenue-mode">Loại báo cáo</label><select id="revenue-mode"><option value="daily" ${mode==='daily'?'selected':''}>Doanh thu từng ngày</option><option value="book" ${mode==='book'?'selected':''}>Doanh thu từng sách</option></select></div><button class="btn btn-primary" data-action="refresh-report">Xem báo cáo</button></div><span class="panel-tag">Tổng doanh thu: ${money(total)}</span></div><div class="report-meta"><span>Kỳ báo cáo: <b>${monthVN(ym)}</b></span><span>Ngày kết xuất: <b>${dateVN(todayISO())}</b></span></div><div class="mini-kpis"><div class="mini-kpi"><small>Số hóa đơn</small><strong>${num(invoices.length)}</strong></div><div class="mini-kpi"><small>Tổng doanh thu</small><strong>${money(total)}</strong></div><div class="mini-kpi"><small>Hình thức</small><strong>${mode==='daily'?'Theo ngày':'Theo sách'}</strong></div></div><div class="table-wrap"><table id="report-table"><thead><tr>${headers}</tr></thead><tbody>${table||`<tr><td colspan="${cols}">Không có hóa đơn trong tháng đã chọn.</td></tr>`}</tbody></table></div><div class="report-totals"><div class="result-line"><span>Tổng tiền các hóa đơn đã lập</span><strong>${money(billed)}</strong></div><div class="result-line"><span>Trừ tiền sách khách trả lại</span><strong>${returnedTotal?'− ':''}${money(returnedTotal)}</strong></div></div><div class="result-total"><span>Tổng doanh thu tháng</span><strong>${money(total)}</strong></div>`);
}
function userList(){
  const rows=state.users.filter(user=>containsText(`${user.id} ${user.name} ${user.username} ${user.customerId||''} ${customerById(user.customerId)?.name||''} ${customerById(user.customerId)?.phone||''}`,lookupFilters.userQuery)&&(!lookupFilters.userRole||user.role===lookupFilters.userRole)&&(!lookupFilters.userState||(lookupFilters.userState==='on')===Boolean(user.active))).map(user=>{
    const isSelf=user.id===state.currentUserId;
    const isProtectedManager=user.role==='manager'||String(user.username||'').toLowerCase()==='manager';
    const linked=user.customerId?`${escapeHTML(user.customerId)} · ${escapeHTML(customerById(user.customerId)?.name||'')}`:'—';
    const actions=isProtectedManager
      ? `<button class="btn btn-secondary btn-small" data-action="edit-user" data-id="${escapeHTML(user.id)}">Sửa</button> <span class="muted">Admin không thể khóa</span>`
      : isSelf
        ? `<button class="btn btn-secondary btn-small" data-action="edit-user" data-id="${escapeHTML(user.id)}">Sửa</button> <span class="muted">Đang đăng nhập</span>`
        : `<button class="btn btn-secondary btn-small" data-action="edit-user" data-id="${escapeHTML(user.id)}">Sửa</button> <button class="btn btn-secondary btn-small" data-action="toggle-user" data-id="${escapeHTML(user.id)}">${user.active?'Khóa':'Mở khóa'}</button> <button class="btn btn-ghost btn-small" data-action="delete-user" data-id="${escapeHTML(user.id)}">Xóa</button>`;
    return `<tr><td>${escapeHTML(user.id)}</td><td class="td-main">${escapeHTML(user.name)}</td><td>${escapeHTML(user.username)}</td><td>${escapeHTML(getRoleName(user.role))}</td><td>${linked}</td><td>${user.active?statusBadge('Đang hoạt động','success'):statusBadge('Đã khóa','danger')}</td><td style="white-space:nowrap">${actions}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table><thead><tr><th>Mã</th><th>Họ tên</th><th>Tên đăng nhập</th><th>Bộ phận / Vai trò</th><th>Liên kết KH</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${rows||`<tr><td colspan="7">${quickEmpty('user','Chưa có tài khoản.')}</td></tr>`}</tbody></table></div>`;
}
function renderUsers(){
  const rolesMap=getAllRoles();

  const roleOptionsHtml=Object.entries(rolesMap).map(([key,label])=>`<option value="${escapeHTML(key)}">${escapeHTML(label)}</option>`).join('');
  const createBody=`<form data-form="user"><div class="form-grid">${field('Họ tên','name')}${field('Tên đăng nhập','username')}${field('Mật khẩu','password','password','',{hint:'Tối thiểu 6 ký tự.'})}<div class="field"><label for="new-user-role">Vai trò / Bộ phận</label><select id="new-user-role" name="role" required>${roleOptionsHtml}</select></div><div id="user-customer-field" hidden>${pickerField('customerOrNew','customerId','Liên kết hồ sơ khách hàng',{id:'user-customer',required:false})}</div></div>${entryActions('Tạo tài khoản')}</form>`;

  const customRoleBody=`<div class="permission-note"><b>Admin (Quản lý)</b> là quyền cao nhất: luôn giữ toàn quyền hệ thống, không bị giới hạn và là vai trò duy nhất được phân quyền hoặc khóa/mở khóa tài khoản theo yêu cầu cấp trên.</div>
    <form data-form="custom-role"><div class="form-grid">${field('Mã bộ phận (không dấu)','roleCode','text','',{placeholder:'VD: ketoan'})}${field('Tên bộ phận hiển thị','roleLabel','text','',{placeholder:'VD: Kế toán'})}</div><div class="form-actions"><button type="submit" class="btn btn-primary btn-small">＋ Thêm bộ phận mới</button></div></form>
    <div class="notice warning">Máy chủ xác thực tài khoản và lưu dữ liệu tập trung. Quyền truy cập từng màn hình và thao tác được hiển thị theo vai trò đã đăng nhập.</div>`;

  const permissionRoles=Object.keys(getAllRoles());
  if(!permissionRoles.includes(selectedPermissionRole))selectedPermissionRole='cashier';
  const currentPages=state.rolePermissions[selectedPermissionRole]||[];
  const lockedRole=['manager','customer'].includes(selectedPermissionRole);
  const roleTabs=`<div class="pill-tabs" style="flex-wrap:wrap;margin-bottom:14px">${permissionRoles.map(role=>`<button type="button" class="${selectedPermissionRole===role?'active':''}" data-action="select-perm-role" data-role="${escapeHTML(role)}">${escapeHTML(getRoleName(role))}</button>`).join('')}</div>`;
  const pageCheckboxes=Object.entries(pageMeta).filter(([key])=>!['users','promotions','customerPromotions','customerMarkdowns'].includes(key)).map(([key,[label]])=>{
    const locked=key==='dashboard'||key==='supportInbox'||lockedRole;
    const checked=key==='supportInbox'||lockedRole&&currentPages.includes(key)||currentPages.includes(key);
    return `<label class="check-row" style="padding:5px 0"><input type="checkbox" name="permPage" value="${escapeHTML(key)}" ${checked?'checked':''} ${locked?'disabled':''}/><span>${escapeHTML(key==='supportInbox'?'Hỗ trợ · Chat / Hộp thư nhà sách':label)}${key==='dashboard'?' (mặc định)':key==='supportInbox'?' (luôn bật)':lockedRole?' (chỉ xem)':''}</span></label>`;
  }).join('');
  const actionCheckboxes=Object.entries(actionLabels).map(([actionKey,label])=>{
    const allowed=state.actionPermissions[actionKey]||[];
    const requiredCashierEdit=cashierRequiredActions.includes(actionKey)&&selectedPermissionRole==='cashier';
    const managerOnly=managerOnlyBookActions.includes(actionKey);
    const checked=requiredCashierEdit||allowed.includes(selectedPermissionRole);
    return `<label class="check-row" style="padding:5px 0"><input type="checkbox" name="permAction" value="${escapeHTML(actionKey)}" ${checked?'checked':''} ${lockedRole||requiredCashierEdit||managerOnly?'disabled':''}/><span>${escapeHTML(label)}${requiredCashierEdit?' (quyền bắt buộc)':managerOnly&&!lockedRole?' (chỉ Quản lý)':''}</span></label>`;
  }).join('');
  const isCustomRole=Object.hasOwn(state.customRoles||{},selectedPermissionRole);
  const lockedNote=lockedRole?`<div class="notice info">${selectedPermissionRole==='manager'?'Quản lý luôn có toàn quyền; không thể giới hạn quyền Admin.':'Khách hàng chỉ có các chức năng riêng của mình. Hỗ trợ luôn được bật.'}</div>`:'';
  const permBody=`${roleTabs}<form data-form="role-permissions"><input type="hidden" name="targetRole" value="${escapeHTML(selectedPermissionRole)}"/><div class="form-grid"><div><div class="section-label" style="margin-top:4px">1. Quyền truy cập màn hình / chức năng</div><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(195px,1fr));gap:2px 12px">${pageCheckboxes}</div></div><div><div class="section-label" style="margin-top:4px">2. Quyền thao tác dữ liệu (Thêm / Sửa / Xóa)</div><div>${actionCheckboxes}</div></div></div><div class="notice info">Các thao tác nội bộ của từng màn hình (thêm dòng, tính tiền phiếu nhập/bán/trả sách/giảm giá) sẽ tự động kích hoạt tương ứng với màn hình bạn cấp ở cột 1. Thu ngân được phép sửa hồ sơ khách hàng; quyền này chỉ áp dụng cho các trường thông tin liên hệ.</div>${lockedNote}<div class="form-actions">${isCustomRole?`<button type="button" class="btn btn-danger" data-action="delete-custom-role" data-role="${escapeHTML(selectedPermissionRole)}">Xóa bộ phận này</button><button type="button" class="btn btn-secondary" data-action="edit-custom-role" data-role="${escapeHTML(selectedPermissionRole)}">Sửa tên bộ phận</button>`:''}${lockedRole?'':`<button type="button" class="btn btn-secondary" data-action="reset-permissions">Khôi phục quyền mặc định</button><button type="submit" class="btn btn-primary">Lưu quyền cho ${escapeHTML(getRoleName(selectedPermissionRole))}</button>`}</div></form>`;

  return pageHeading('Người dùng & phân quyền','Admin quản lý tài khoản, khóa/mở khóa tài khoản và tùy chỉnh quyền hạn các bộ phận theo yêu cầu.')+
    `<div class="form-layout">${panel('Tạo tài khoản','Mỗi tài khoản có tên đăng nhập, mật khẩu và bộ phận riêng.',createBody)}${panel('Bộ phận & nguyên tắc Admin','Admin có thể tạo thêm bộ phận mới rồi cấp quyền chi tiết bên dưới.',customRoleBody,'Quyền cao nhất')}</div>`+
    panel('Danh sách tài khoản','Admin có thể sửa thông tin, đổi vai trò, khóa/mở khóa hoặc xóa tài khoản (không tự khóa mình hoặc xóa Admin hoạt động duy nhất).',quickSearch('user','Mã, họ tên, tên đăng nhập hoặc khách liên kết','VD: thungan, Trần Minh Anh...',lookupSelect('userRole','Bộ phận / Vai trò',[['','Tất cả'],...Object.entries(rolesMap)])+lookupSelect('userState','Trạng thái',[['','Tất cả'],['on','Đang hoạt động'],['off','Đã khóa']])))+
    panel('Phân quyền động theo bộ phận','Chọn bộ phận cần điều chỉnh, tích thêm hoặc bỏ bớt quyền rồi bấm Lưu. Thay đổi có hiệu lực ngay.',permBody,'Chỉ Admin');
}
function editUserModal(id){
  if(!isAdmin()){toast('Chỉ Quản lý (Admin) được chỉnh sửa tài khoản.','error');return;}
  const user=state.users.find(u=>u.id===id);if(!user)return;
  const isSelf=user.id===state.currentUserId;
  const activeManagers=state.users.filter(u=>u.role==='manager'&&u.active).length;
  const lockRole=isSelf||user.role==='manager'||String(user.username||'').toLowerCase()==='manager';
  const roleOpts=Object.entries(getAllRoles()).map(([key,label])=>`<option value="${escapeHTML(key)}" ${user.role===key?'selected':''}>${escapeHTML(label)}</option>`).join('');
  const body=`<form data-form="edit-user"><input type="hidden" name="id" value="${escapeHTML(user.id)}"/><div class="form-grid">${field('Tên đăng nhập','username','text',user.username,{extra:'readonly'})}${field('Họ tên','name','text',user.name)}${field('Mật khẩu mới (để trống nếu giữ nguyên)','password','password','',{required:false,hint:'Nếu đổi mật khẩu, nhập tối thiểu 6 ký tự.'})}<div class="field"><label for="edit-user-role">Vai trò / Bộ phận</label><select id="edit-user-role" name="role" required ${lockRole?'disabled':''}>${roleOpts}</select>${lockRole?'<input type="hidden" name="role" value="manager"/><small>Tài khoản Quản lý là tài khoản hệ thống, không thể khóa hoặc đổi vai trò.</small>':''}</div><div class="span-2" id="edit-user-customer-field" ${user.role==='customer'?'':'hidden'}>${pickerField('customerOrNew','customerId','Liên kết hồ sơ khách hàng',{id:'edit-user-customer',value:user.customerId||'',required:user.role==='customer'})}</div></div>${modalEntryActions('Lưu thay đổi',false)}</form>`;
  openModal(`Chỉnh sửa tài khoản · ${escapeHTML(user.username)}`,body);
}
async function handleEditUser(form){
  if(!isAdmin())throw new Error('Chỉ Quản lý (Admin) được sửa tài khoản.');
  const d=new FormData(form),id=String(d.get('id')||''),name=String(d.get('name')||'').trim(),password=String(d.get('password')||''),role=String(d.get('role')||''),customerId=String(d.get('customerId')||'');
  const user=state.users.find(u=>u.id===id);if(!user)throw new Error('Không tìm thấy tài khoản.');
  if(!name)throw new Error('Vui lòng nhập họ tên.');
  if(password&&password.length<6)throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
  if(!Object.hasOwn(getAllRoles(),role))throw new Error('Vai trò không hợp lệ.');
  const isSelf=user.id===state.currentUserId;
  const activeManagers=state.users.filter(u=>u.role==='manager'&&u.active).length;
  if((isSelf||user.role==='manager'||String(user.username||'').toLowerCase()==='manager')&&role!=='manager')throw new Error('Không thể đổi vai trò tài khoản Quản lý.');
  if(role==='customer'&&!customerById(customerId))throw new Error('Vui lòng chọn hồ sơ khách hàng cần liên kết.');
  user.name=name;user.role=role;
  if(password)user.password=password;
  if(role==='customer')user.customerId=customerId; else delete user.customerId;
  addNotification(`Admin đã cập nhật tài khoản ${user.username} (${getRoleName(user.role)}).`,'info');
  await save();closeModal();toast('Cập nhật tài khoản thành công.');render();
}
async function handleCustomRole(form){
  if(!isAdmin())throw new Error('Chỉ Quản lý (Admin) được thêm bộ phận mới.');
  const d=new FormData(form),code=String(d.get('roleCode')||'').trim().toLowerCase(),label=String(d.get('roleLabel')||'').trim();
  if(!/^[a-z0-9_-]{2,24}$/.test(code))throw new Error('Mã bộ phận cần 2–24 ký tự gồm chữ thường không dấu, số, gạch dưới hoặc gạch ngang.');
  if(!label)throw new Error('Vui lòng nhập tên bộ phận.');
  if(Object.hasOwn(getAllRoles(),code))throw new Error('Mã bộ phận đã tồn tại.');
  state.customRoles[code]=label;
  state.rolePermissions[code]=['dashboard','notifications','supportInbox'];
  selectedPermissionRole=code;
  addNotification(`Admin đã thêm bộ phận mới: ${label} (${code}).`,'info');
  await save();toast(`Đã thêm bộ phận “${label}”. Hãy cấu hình quyền bên dưới.`);render();
}
function editCustomRoleModal(role){
  if(!isAdmin()||!Object.hasOwn(state.customRoles||{},role))return;
  openModal('Sửa bộ phận',`<form data-form="edit-custom-role"><div class="form-grid">${field('Mã bộ phận','roleCode','text',role,{extra:'readonly'})}${field('Tên bộ phận hiển thị','roleLabel','text',state.customRoles[role])}</div>${modalEntryActions('Lưu thay đổi',false)}</form>`);
}
async function handleEditCustomRole(form){
  if(!isAdmin())throw new Error('Chỉ Quản lý (Admin) được sửa bộ phận.');
  const d=new FormData(form),code=String(d.get('roleCode')),label=String(d.get('roleLabel')||'').trim();
  if(!Object.hasOwn(state.customRoles,code))throw new Error('Không tìm thấy bộ phận.');
  if(!label)throw new Error('Vui lòng nhập tên bộ phận.');
  state.customRoles[code]=label;
  await save();closeModal();render();toast(`Đã đổi tên bộ phận thành “${label}”.`);
}
async function handleRolePermissions(form){
  if(!isAdmin())throw new Error('Chỉ Quản lý (Admin) được thay đổi phân quyền.');
  const d=new FormData(form),targetRole=String(d.get('targetRole')||'');
  if(!targetRole||['manager','customer'].includes(targetRole)||!Object.hasOwn(getAllRoles(),targetRole))throw new Error('Bộ phận phân quyền không hợp lệ.');
  const checkedPages=d.getAll('permPage').map(String).filter(p=>!['users','promotions','customerPromotions','customerMarkdowns'].includes(p)&&Object.hasOwn(pageMeta,p));
  if(!checkedPages.includes('dashboard'))checkedPages.unshift('dashboard');
  if(!checkedPages.includes('supportInbox'))checkedPages.push('supportInbox');
  state.rolePermissions[targetRole]=[...new Set(checkedPages)];
  const checkedActions=new Set(d.getAll('permAction').map(String));
  Object.keys(actionLabels).forEach(actionKey=>{
    const current=new Set(state.actionPermissions[actionKey]||[]);
    if(actionKey!=='edit-own-profile')current.add('manager');
    if((checkedActions.has(actionKey)&&!managerOnlyBookActions.includes(actionKey)) || (cashierRequiredActions.includes(actionKey)&&targetRole==='cashier'))current.add(targetRole);
    else current.delete(targetRole);
    state.actionPermissions[actionKey]=[...current];
  });
  addNotification(`Admin đã cập nhật phân quyền cho bộ phận ${getRoleName(targetRole)}.`,'info');
  await save();toast(`Đã lưu quyền hạn cho ${getRoleName(targetRole)}.`);render();
}

const bookReferenceInfo={authors:{label:'Tác giả',field:'author',prefix:'TG'},categories:{label:'Thể loại',field:'category',prefix:'TL'},publishers:{label:'Nhà xuất bản',field:'publisher',prefix:'NXB'}};
function referenceList(type){
  const info=bookReferenceInfo[type];const rows=state.bookReferences[type].filter(item=>containsText(`${item.id} ${item.name}`,lookupFilters[`ref${type}Query`])).map(item=>{const count=state.books.filter(book=>book[info.field]===item.name).length;return `<tr><td>${escapeHTML(item.id)}</td><td class="td-main">${escapeHTML(item.name)}</td><td>${count} đầu sách</td><td>${canPerform('edit-book-reference')?`<button class="btn btn-secondary btn-small" data-action="edit-book-reference" data-type="${type}" data-id="${escapeHTML(item.id)}">Sửa</button>`:''}${canPerform('delete-book-reference')?` <button class="btn btn-ghost btn-small" data-action="delete-book-reference" data-type="${type}" data-id="${escapeHTML(item.id)}">Xóa</button>`:''}${!canPerform('edit-book-reference')&&!canPerform('delete-book-reference')?'<span class="muted">Chỉ xem</span>':''}</td></tr>`;}).join('');
  return `<div class="table-wrap"><table><thead><tr><th>Mã</th><th>Tên</th><th>Đang dùng</th><th>Thao tác</th></tr></thead><tbody>${rows||'<tr><td colspan="4">'+quickEmpty(`ref${type}`,'Chưa có dữ liệu.')+'</td></tr>'}</tbody></table></div>`;
}
function renderBookData(){
  const section=(type)=>{const info=bookReferenceInfo[type];return panel(info.label,`Danh mục ${info.label.toLocaleLowerCase('vi')}. Khi thêm đầu sách, có thể nhập tên mới hoặc chọn một giá trị gợi ý.`,`<div class="reference-panel-head"><span>${state.bookReferences[type].length} mục</span>${canPerform('add-book-reference')?`<button class="btn btn-primary btn-small" data-action="add-book-reference" data-type="${type}">＋ Thêm ${info.label.toLocaleLowerCase('vi')}</button>`:''}</div>`+quickSearch(`ref${type}`,`Mã hoặc tên ${info.label.toLocaleLowerCase('vi')}`,'Gõ để tìm...',''));};
  return pageHeading('Quản lý dữ liệu sách','Quản lý các danh mục tham chiếu được sử dụng trong đầu sách: tác giả, thể loại và nhà xuất bản.')+`<div class="reference-grid">${section('authors')}${section('categories')}${section('publishers')}</div>`;
}
function bookReferenceModal(type,id=''){
  if(!(id?canPerform('edit-book-reference'):canPerform('add-book-reference'))){toast('Tài khoản hiện tại không có quyền quản lý danh mục dữ liệu sách.','error');return;}
  const info=bookReferenceInfo[type];if(!info)return;
  const item=state.bookReferences[type].find(entry=>entry.id===id)||{id:uid(info.prefix),name:''};
  const body=`<form data-form="book-reference"><input type="hidden" name="type" value="${type}"><input type="hidden" name="oldId" value="${escapeHTML(id)}"><div class="form-grid">${field('Mã danh mục','id','text',item.id,{required:!id,extra:id?'readonly':''})}${field(`Tên ${info.label.toLocaleLowerCase('vi')}`,'name','text',item.name)}</div>${modalEntryActions('Lưu',!id)}</form>`;
  openModal(id?`Sửa ${info.label.toLocaleLowerCase('vi')}`:`Thêm ${info.label.toLocaleLowerCase('vi')}`,body);
}
async function handleBookReference(form){
  const dCheck=new FormData(form);if(!(String(dCheck.get('oldId')||'')?canPerform('edit-book-reference'):canPerform('add-book-reference')))throw new Error('Tài khoản hiện tại không có quyền quản lý danh mục dữ liệu sách.');
  const d=new FormData(form),type=String(d.get('type')||''),info=bookReferenceInfo[type],oldId=String(d.get('oldId')||''),id=String(d.get('id')||'').trim(),name=String(d.get('name')||'').trim();if(!info||!id||!name)throw new Error('Vui lòng nhập mã và tên danh mục.');
  const list=state.bookReferences[type];if(list.some(item=>item.id.toLowerCase()===id.toLowerCase()&&item.id!==oldId))throw new Error('Mã danh mục đã tồn tại.');if(list.some(item=>uniqueText(item.name)===uniqueText(name)&&item.id!==oldId))throw new Error('Tên danh mục đã tồn tại.');
  const current=list.find(item=>item.id===oldId);if(current){const oldName=current.name;current.name=name;state.books.forEach(book=>{if(book[info.field]===oldName)book[info.field]=name;});}else list.push({id,name});
  await save();closeModal();render();toast(current?'Cập nhật danh mục thành công.':'Thêm danh mục thành công.');
}
function renderMoveResults(){
  const query=lookupFilters.moveQuery,type=lookupFilters.moveType;
  const moves=newestFirst(state.inventoryMoves).filter(move=>inLookupDates(move.date,'move')&&(!type||move.type===type)&&containsText(`${move.ref} ${move.bookId} ${bookById(move.bookId)?.name||''}`,query));
  return lookupDateNotice('move')+`<div class="lookup-result-summary">${num(moves.length)} lần nhập, xuất phù hợp</div>`+historyTable('moves',['Ngày','Mã giao dịch','Mã sách','Tên sách','Nghiệp vụ','Nội dung','SL thay đổi'],moves.map(move=>[dateVN(move.date),refLink(move.type,move.ref),escapeHTML(move.bookId),`<button type="button" class="book-title-link" data-action="view-book" data-id="${escapeHTML(move.bookId)}">${escapeHTML(bookById(move.bookId)?.name||'—')}</button>${bookMeta(move.bookId)}`,MOVE_NAMES[move.type]||escapeHTML(move.type),moveNote(move),signed(Number(move.qty),num)]),state.inventoryMoves.length?'Không tìm thấy biến động phù hợp.':'Chưa có biến động tồn kho.',Infinity);
}
function renderStockHistory(){
  return pageHeading('Nhật ký nhập xuất kho','Màn hình chỉ xem để Quản lý, Thủ kho và Giám đốc theo dõi biến động kho.',printButton('In nhật ký nhập xuất kho'))+panel('Lịch sử biến động tồn kho','Số liệu được tổng hợp từ phiếu nhập, hóa đơn bán, phiếu trả sách và sách giảm giá.',`<div class="lookup-criteria lookup-criteria-three no-print">${lookupInput('moveQuery','Sách hoặc mã giao dịch','text','Tên sách, mã sách, mã phiếu...')}${lookupSelect('moveType','Nghiệp vụ',[['','Tất cả'],...['import','sale','gift','return','markdown'].map(type=>[type,MOVE_NAMES[type]])])}${lookupInput('moveFrom','Từ ngày','date')}${lookupInput('moveTo','Đến ngày','date')}${clearLookupButton}</div><div id="move-results">${renderMoveResults()}</div>`);
}
function renderSettings(){
  const s=state.settings;
  const body=`<form data-form="settings"><div class="section-label">Nhập sách</div><div class="form-grid">${field('Số lượng nhập tối thiểu / đầu sách','minImportQty','number',s.minImportQty,{min:1})}${field('Tồn kho trước khi nhập phải nhỏ hơn','maxStockBeforeImport','number',s.maxStockBeforeImport,{min:0})}</div><div class="section-label">Bán sách</div><div class="form-grid">${field('Mức nợ tối đa (VNĐ)','maxDebt','number',s.maxDebt,{min:0,step:1})}${field('Tồn tối thiểu sau bán','minStockAfterSale','number',s.minStockAfterSale,{min:0})}${field('Tỷ lệ giá bán so với giá nhập (%)','salePriceFactor','number',(s.salePriceFactor*100).toFixed(0),{min:101,step:1})}</div><div class="section-label">Thu tiền nợ</div><label class="switch-row"><span>Bật quy tắc số tiền thu không vượt quá số nợ</span><input type="checkbox" name="useDebtCollectionRule" ${s.useDebtCollectionRule?'checked':''}></label><div class="section-label">Trả sách</div><div class="form-grid">${field('Thời hạn trả sách (ngày)','returnDays','number',returnWindowDays(),{min:0,step:1,hint:'Tính từ ngày lập hóa đơn, áp dụng cho cả hóa đơn đã lập.'})}${field('Phí hao mòn (%)','wearFeeRate','number',s.wearFeeRate,{min:0,max:100,hint:'Nhập 0 nếu không sử dụng phí hao mòn.'})}</div><div class="section-label">Thẻ thành viên</div><div class="form-grid">${field('Giảm giá hạng 1 (%)','memberDiscount0','number',s.memberDiscounts[0],{min:0,max:100})}${field('Giảm giá hạng 2 (%)','memberDiscount1','number',s.memberDiscounts[1],{min:0,max:100})}${field('Giảm giá hạng 3 (%)','memberDiscount2','number',s.memberDiscounts[2],{min:0,max:100})}${field('Ưu đãi phí thẻ năm (%)','annualFeeDiscount','number',s.annualFeeDiscount,{min:0,max:100})}${field('Phí thẻ mỗi tháng hạng 1 (VNĐ)','memberFee0','number',memberFeeOf(0),{min:0,step:1})}${field('Phí thẻ mỗi tháng hạng 2 (VNĐ)','memberFee1','number',memberFeeOf(1),{min:0,step:1})}${field('Phí thẻ mỗi tháng hạng 3 (VNĐ)','memberFee2','number',memberFeeOf(2),{min:0,step:1})}${field('Giảm tối đa mỗi hóa đơn hạng 1 (VNĐ)','memberCap0','number',memberCapOf(0),{min:1,step:1})}${field('Giảm tối đa mỗi hóa đơn hạng 2 (VNĐ)','memberCap1','number',memberCapOf(1),{min:1,step:1})}${field('Giảm tối đa mỗi hóa đơn hạng 3 (VNĐ)','memberCap2','number',memberCapOf(2),{min:1,step:1})}${field('Hóa đơn tối thiểu để dùng thẻ (VNĐ)','memberMinInvoice','number',s.memberMinInvoice??200000,{min:0,step:1})}</div><div class="section-label">Sách giảm giá</div><div class="form-grid">${field(`Tỷ lệ giảm giá khi hư hỏng từ ${damageThresholdPercent()}% trở lên (%)`,'damagedAtLeast50Discount','number',s.damagedAtLeast50Discount,{min:0,max:100})}${field(`Tỷ lệ giảm giá khi hư hỏng dưới ${damageThresholdPercent()}% (%)`,'damagedBelow50Discount','number',s.damagedBelow50Discount,{min:0,max:100})}${field('Số lượng tối đa / đầu sách / lần','maxMarkdownQty','number',s.maxMarkdownQty,{min:1})}</div>${entryActions('Lưu quy định')}</form>`;
  const adminPanels=isAdmin()?panel('Sao lưu và phục hồi','Xuất toàn bộ dữ liệu hiện tại thành JSON hoặc khôi phục từ tệp đã sao lưu.',`<div class="backup-actions"><button class="btn btn-secondary" data-action="backup-data">Tải bản sao lưu JSON</button><button class="btn btn-secondary" data-action="restore-data">Chọn tệp để phục hồi</button><input type="file" id="restore-file" accept=".json,application/json" hidden></div><p class="form-hint">Nên sao lưu trước khi cập nhật dữ liệu lớn. Phục hồi sẽ thay thế toàn bộ dữ liệu nghiệp vụ trong cơ sở dữ liệu; tài khoản đăng nhập được giữ nguyên.</p>`)+panel('Khôi phục dữ liệu demo','Dùng khi cần thực hiện lại các thao tác từ bộ dữ liệu mẫu ban đầu.',`<button class="btn btn-danger" data-action="reset-demo">Khôi phục dữ liệu mẫu</button><p class="form-hint">Thao tác này xóa mọi giao dịch, đơn hàng đã thêm trong cơ sở dữ liệu; tài khoản đăng nhập được giữ nguyên.</p>`):'';
  return pageHeading('Thay đổi quy định','Điều chỉnh các tham số nghiệp vụ; thay đổi sẽ được dùng trong những lần lập phiếu tiếp theo.')+panel('Bảng tham số hệ thống','Giá trị mặc định được lấy từ báo cáo đồ án, có thể chỉnh trong bản demo.',body)+adminPanels;
}

// keep: mở chồng lên hộp thoại đang nhập dở; đóng lại thì hộp thoại cũ hiện ra nguyên vẹn.
let parentModal=null;
function openModal(title,body,footer='',{keep=false}={}){
  const modalRoot=document.getElementById('modal-root');
  // Hộp thoại mở chồng nhớ hộp thoại trước nó, nên đóng lần lượt sẽ quay về đúng chỗ đang xem.
  const parent=keep?modalRoot.firstElementChild:null;
  if(parent)parent.previousModal=parentModal;
  parentModal=parent;
  parentModal?.remove();
  document.getElementById('modal-root').innerHTML=`<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><h2>${title}</h2><button class="modal-close" data-action="close-modal">×</button></div><div class="modal-body">${body}</div>${footer?`<div class="modal-footer">${footer}</div>`:''}</div></div>`;
  applyRequiredFieldMarkers(document.getElementById('modal-root'));
}
function closeModal(){const parent=parentModal;parentModal=parent?.previousModal||null;document.getElementById('modal-root').replaceChildren(...(parent?[parent]:[]));}
function editBookModal(id=''){
  if(!(id?canPerform('edit-book'):canPerform('add-book'))){toast('Tài khoản hiện tại không có quyền thêm hoặc sửa đầu sách.','error');return;}
  const b=bookById(id)||{id:`S${String(Math.max(0,...state.books.map(book=>Number(book.id.slice(1))||0))+1).padStart(3,'0')}`,name:'',author:'',category:'',publisher:'',costPrice:0,stock:0,location:'',cover:''};
  const body=`<form data-form="book"><input type="hidden" name="oldId" value="${escapeHTML(id)}"><div class="form-grid">${field('Mã sách','id','text',b.id,{required:!id,extra:id?'readonly':''})}${field('Tên sách','name','text',b.name)}${field('Tác giả','author','text',b.author,{extra:'list="book-author-options"'})}${field('Thể loại','category','text',b.category,{extra:'list="book-category-options"'})}${field('Nhà xuất bản','publisher','text',b.publisher,{extra:'list="book-publisher-options"'})}${field('Đơn giá nhập (VNĐ)','costPrice','number',b.costPrice||'',{min:1,required:Number(b.costPrice)>0,hint:Number(b.costPrice)>0?'':'Có thể để trống. Giá sẽ tự cập nhật khi lập phiếu nhập sách.'})}<div class="field"><label>Đơn giá bán dự kiến (VNĐ)</label><input value="${priceText(Math.round(Number(b.costPrice||0)*Number(state.settings.salePriceFactor||1.05)))}" readonly /><small>Giá bán được tính theo tham số hệ thống, không nhập trực tiếp.</small></div><div class="field"><label>Tồn kho hiện tại</label><input value="${num(b.stock)} quyển" readonly /><small>Tồn kho chỉ thay đổi qua phiếu nhập, hóa đơn bán hoặc trả sách.</small></div>${field('Vị trí kệ','location','text',b.location,{required:false})}<div class="field cover-field"><label for="book-cover-file">Ảnh bìa</label><div class="cover-upload"><img id="book-cover-preview" src="${escapeHTML(bookCover(b))}" alt="Xem trước ảnh bìa" width="60" height="90"/><div><input id="book-cover-file" name="coverFile" type="file" accept="image/jpeg,image/png,image/webp"/><small>Tải ảnh từ máy (JPG, PNG, WEBP) hoặc dùng ảnh có sẵn ở ô bên dưới. Có thể để trống.</small></div></div></div>${pickerField('bookCover','cover','Hoặc dùng ảnh bìa có sẵn',{id:'book-cover',value:b.cover||'',required:false})}</div><datalist id="book-author-options">${state.bookReferences.authors.map(item=>`<option value="${escapeHTML(item.name)}"></option>`).join('')}</datalist><datalist id="book-category-options">${state.bookReferences.categories.map(item=>`<option value="${escapeHTML(item.name)}"></option>`).join('')}</datalist><datalist id="book-publisher-options">${state.bookReferences.publishers.map(item=>`<option value="${escapeHTML(item.name)}"></option>`).join('')}</datalist>${modalEntryActions('Lưu đầu sách',!id)}</form>`;
  openModal(id?'Chỉnh sửa đầu sách':'Thêm đầu sách',body);
}

function addCustomerModal(id=''){
  if(id&&!canEditCustomer(id)){toast('Tài khoản hiện tại không có quyền sửa thông tin khách hàng này.','error');return;}
  if(!id&&!canPerform('add-customer')){toast('Tài khoản hiện tại không có quyền thêm khách hàng mới.','error');return;}
  const isSelfEdit=state.role==='customer'&&Boolean(id)&&activeUser()?.customerId===id;
  const c=customerById(id)||{id:uid('KH'),name:'',birthDate:'',phone:'',address:'',email:''};
  const body=`<form data-form="customer"><input type="hidden" name="oldId" value="${escapeHTML(id)}"><div class="form-grid">${field('Mã khách hàng','id','text',c.id,{required:!id,extra:id?'readonly':''})}${field('Họ tên','name','text',c.name)}${field('Ngày sinh (bổ sung)','birthDate','date',c.birthDate||'',{required:false})}${field('Số điện thoại','phone','tel',c.phone,{hint:'Chỉ nhập chữ số, ví dụ 0901234567.'})}${field('Địa chỉ','address','text',c.address,{required:!id||Boolean(c.address)})}${field('Email','email','email',c.email||'',{required:false})}</div>${modalEntryActions(id?'Lưu thay đổi':'Lưu khách hàng',!id)}</form>`;
  openModal(isSelfEdit?'Cập nhật thông tin cá nhân':(id?'Chỉnh sửa khách hàng':'Thêm khách hàng'),body);
}
function customerDetail(id){
  if(state.role==='customer'&&activeUser()?.customerId!==id){toast('Bạn chỉ được xem hồ sơ khách hàng của chính mình.','error');return;}
  const c=customerById(id);if(!c)return;
  const invoices=state.invoices.filter(i=>i.customerId===id).sort((a,b)=>b.date.localeCompare(a.date));
  const history=invoices.map((i,index)=>{
    const lines=i.items.map(it=>`${escapeHTML(bookById(it.bookId)?.name||it.bookId)} · ${escapeHTML(bookById(it.bookId)?.category||'—')} × ${num(it.qty)}${bookMeta(it.bookId)}`).join('<br>');
    return `<tr data-action="view-invoice" data-id="${escapeHTML(i.id)}" tabindex="0" title="Chọn để xem chi tiết hóa đơn"><td>${index+1}</td><td>${escapeHTML(i.id)}</td><td>${dateVN(i.date)}</td><td>${lines||'—'}</td><td>${i.items.reduce((s,it)=>s+Number(it.qty||0),0)}</td><td>${money(i.total)}</td><td>${money(i.paid||0)}</td><td>${money(i.debt||i.amountDue||0)}</td><td><button class="btn btn-secondary btn-small" data-action="view-invoice" data-id="${escapeHTML(i.id)}">Xem chi tiết</button></td></tr>`;
  }).join('');
  openModal(`Hồ sơ khách hàng · ${escapeHTML(c.name)}`,`<div class="wide-detail"><div class="mini-kpis"><div class="mini-kpi"><small>Tổng tiền mua</small><strong>${money(c.totalSpent)}</strong></div><div class="mini-kpi"><small>Công nợ hiện tại</small><strong>${money(c.debt)}</strong></div><div class="mini-kpi"><small>Thẻ thành viên</small><strong>${activeMembership(c)?activeMembership(c).discount+'%':'Chưa có'}</strong></div></div>
    <div class="customer-detail-grid"><div class="result-line"><span>Mã khách hàng</span><strong>${escapeHTML(c.id)}</strong></div><div class="result-line"><span>Họ và tên</span><strong>${escapeHTML(c.name)}</strong></div><div class="result-line"><span>Ngày sinh</span><strong>${c.birthDate?dateVN(c.birthDate):'Chưa cập nhật'}</strong></div><div class="result-line"><span>Điện thoại</span><strong>${c.phone?`<a href="tel:${escapeHTML(c.phone)}">${escapeHTML(c.phone)}</a>`:'—'}</strong></div><div class="result-line"><span>Email</span><strong>${escapeHTML(c.email||'—')}</strong></div><div class="result-line"><span>Địa chỉ</span><strong>${escapeHTML(c.address||'—')}</strong></div></div>
    <h3 class="section-label">Lịch sử mua hàng · giao dịch mới nhất trước</h3><div class="table-wrap"><table><thead><tr><th>STT</th><th>Mã hóa đơn</th><th>Ngày mua</th><th>Sách · thể loại · số lượng</th><th>Tổng SL</th><th>Tổng tiền</th><th>Đã thanh toán</th><th>Còn nợ / chờ thanh toán</th><th>Chi tiết</th></tr></thead><tbody>${history||'<tr><td colspan="9">Chưa có lịch sử mua hàng.</td></tr>'}</tbody></table></div>${customerActivity(c).map(([title,,table])=>`<h3 class="section-label">${title} · mới nhất trước</h3>${table}`).join('')}</div>`,`${canEditCustomer(c.id)?`<button class="btn btn-secondary" data-action="edit-customer" data-id="${escapeHTML(c.id)}">${state.role==='customer'?'Sửa thông tin cá nhân':'Sửa hồ sơ'}</button>`:''}${canPerform('delete-customer')?`<button class="btn btn-danger" data-action="delete-customer" data-id="${escapeHTML(c.id)}">Xóa khách hàng</button>`:''}<button class="btn btn-secondary" data-action="export-list">⇩ Xuất Excel</button><button class="btn btn-secondary" data-action="print">▣ In</button><button class="btn btn-secondary" data-action="close-modal">Đóng</button>`);
}
function invoiceDetail(id,keep=false){
  const invoice=state.invoices.find(item=>item.id===id);if(!invoice)return;
  if(state.role==='customer' && activeUser()?.customerId!==invoice.customerId){toast('Bạn không có quyền xem hóa đơn của khách hàng khác.','error');return;}
  const customer=customerById(invoice.customerId);
  const online=invoice.orderType==='online',order=online?(state.orders||[]).find(item=>item.invoiceId===id):null;
  const line=(item,gift)=>{const book=bookById(item.bookId);return [escapeHTML(item.bookId),`${escapeHTML(book?.name||item.bookId)}${gift?' <span class="muted">(Tặng kèm)</span>':item.slipId?' <span class="muted">(Sách giảm giá)</span>':''}`,escapeHTML(book?.category||'—'),escapeHTML(book?.author||'—'),escapeHTML(book?.publisher||'—'),num(item.qty),gift?'—':num(item.returnedQty||0),money(gift?0:item.unitPrice),money(gift?0:item.total??(item.qty*item.unitPrice))];};
  const returns=newestFirst((state.returns||[]).filter(item=>item.invoiceId===id));
  const info=(label,value)=>`<div class="result-line"><span>${label}</span><strong>${value}</strong></div>`;
  const discountSource=escapeHTML(discountRows(invoice).map(([label])=>label).join(' + '))||'Không áp dụng';
  openModal(`Chi tiết hóa đơn · ${escapeHTML(invoice.id)}`,`<div class="wide-detail"><div class="customer-detail-grid">${info('Mã hóa đơn',escapeHTML(invoice.id))}${info('Khách hàng',escapeHTML(customer?.name||'Khách hàng lẻ'))}${info('Điện thoại',escapeHTML(customer?.phone||'—'))}${info('Ngày mua',dateVN(invoice.date))}${info('Loại hóa đơn',online?`Đơn trực tuyến${order?` · ${escapeHTML(order.id)}`:''}`:'Bán tại quầy')}${info('Ưu đãi áp dụng',discountSource)}${info('Đã trả lại',`${num(returns.reduce((sum,item)=>sum+slipQty(item),0))} quyển`)}</div>${historyTable('invoice-lines',['STT','Mã sách','Tên sách','Thể loại','Tác giả','Nhà xuất bản','Số lượng','Đã trả lại','Đơn giá','Thành tiền sau giảm giá'],[...invoice.items.map(item=>line(item,false)),...(invoice.giftItems||[]).map(item=>line(item,true))].map((cells,index)=>[index+1,...cells]),'Hóa đơn chưa có sách.')}<div class="result-line"><span>Tạm tính</span><strong>${money(invoice.subtotal)}</strong></div>${discountRows(invoice).map(([label,value])=>`<div class="result-line"><span>${escapeHTML(label)}</span><strong>− ${money(value)}</strong></div>`).join('')}<div class="result-line"><span>Giảm giá</span><strong>${money(invoice.discount)}</strong></div><div class="result-total"><span>Tổng hóa đơn</span><strong>${money(invoice.total)}</strong></div><div class="result-line"><span>Đã thanh toán</span><strong>${money(invoice.paid)}</strong></div><div class="result-line"><span>${invoice.orderType==='online'?(invoice.paymentMethod==='cash_on_delivery'?'Thanh toán khi nhận sách':'Còn chờ thanh toán trực tuyến'):'Còn nợ lúc mua'}</span><strong>${money(invoice.orderType==='online'?(invoice.amountDue??0):invoice.debt)}</strong></div>${returns.length?`<h3 class="section-label">Phiếu trả sách của hóa đơn</h3>${historyTable('invoice-returns',['Ngày','Mã phiếu','Sách trả','Giá trị nhận lại','Cấn trừ nợ','Tiền hoàn'],returns.map(item=>[dateVN(item.date),refLink('return',item.id),`${bookLines(slipLines(item))}`,money(item.accepted),money(item.offset),money(item.cashRefund)]),'')}`:''}</div>`,`<button class="btn btn-secondary" data-action="close-modal">Đóng</button><button class="btn btn-secondary" data-action="export-list">⇩ Xuất Excel</button><button class="btn btn-primary" data-action="print-slip" data-type="invoices" data-id="${escapeHTML(id)}">▣ In hóa đơn</button>`,{keep});
}

function getRows(form,kind){
  return [...form.querySelectorAll(`[data-line-row="${kind}"]`)].map(row=>({
    bookId:row.querySelector(`[name="${kind}Book"]`)?.value||'',
    qty:Number(row.querySelector(`[name="${kind}Qty"]`)?.value||0),
    unitCost:Number(row.querySelector(`[name="${kind}Cost"]`)?.value||0),
    condition:row.querySelector('[name="returnCondition"]')?.value||'good'
  }));
}
function calcImport(form){
  const rows=getRows(form,'import');const total=rows.reduce((s,x)=>s+x.qty*x.unitCost,0);const qty=rows.reduce((s,x)=>s+x.qty,0);
  form.querySelectorAll('[data-line-row="import"]').forEach(row=>{const b=bookById(row.querySelector('[name="importBook"]')?.value);const count=Number(row.querySelector('[name="importQty"]')?.value||0);const cost=Number(row.querySelector('[name="importCost"]')?.value||0);const hint=row.querySelector('[data-entry-line-hint]');if(hint)hint.textContent=b?`Mã ${b.id} · ${b.name} · ${b.category} · ${b.author} · ${b.publisher} · Tồn trước nhập: ${num(b.stock)} quyển · Nhập: ${num(count)} · Đơn giá: ${money(cost)} · Thành tiền dòng: ${money(count*cost)}.`:'Chọn đầu sách để xem mã, tên, thể loại, tác giả, nhà xuất bản và thành tiền của dòng nhập.';});
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};
  set('import-count',`${rows.length} dòng`);set('import-qty',`${num(qty)} quyển`);set('import-total',money(total));return {rows,total,qty};
}
function calcSale(form){
  const customer=customerById(form.elements.customerId?.value);const rows=getRows(form,'sale');const date=form.elements.date?.value||todayISO();let subtotal=0,items=[];let hasIssue=false;
  rows.forEach(r=>{const b=bookById(r.bookId);if(!b||r.qty<=0||!Number.isInteger(r.qty)){if(r.bookId||r.qty)hasIssue=true;return;}const base=sellingPrice(b),lineBase=base*r.qty;subtotal+=lineBase;items.push({bookId:b.id,qty:r.qty,basePrice:base,unitPrice:base,lineBase});});
  const benefit=calculateInvoiceDiscount(subtotal,customer,date);const discount=benefit.amount;const total=Math.max(0,subtotal-discount);let allocated=0;
  items=items.map((item,index)=>{let lineDiscount=index===items.length-1?discount-allocated:Math.round(discount*item.lineBase/Math.max(1,subtotal));allocated+=lineDiscount;const lineTotal=item.lineBase-lineDiscount;return {bookId:item.bookId,qty:item.qty,unitPrice:item.unitPrice,basePrice:item.basePrice,discountRate:item.lineBase?lineDiscount/item.lineBase*100:0,total:lineTotal};});
  const paid=Number(form.elements.paid?.value||0);const debt=Math.max(0,total-paid);const change=Math.max(0,paid-total);
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};set('sale-subtotal',money(subtotal));set('sale-discount',`− ${money(discount)}`);set('sale-total',money(total));set('sale-paid',money(paid));set('sale-balance',debt?money(debt):`Thừa ${money(change)}`);
  const giftBox=document.getElementById('sale-gift-details');if(giftBox){const promotion=(state.promotions||[]).find(item=>item.id===benefit.promotionId);const gifts=benefit.giftBook?(promotion?.giftBookItems||[]):[];giftBox.hidden=!benefit.giftBook;giftBox.textContent=benefit.giftBook?`Sách tặng theo cấu hình chương trình: ${gifts.map(g=>`${bookFull(g.bookId)} × ${g.qty}`).join(', ')||'chưa cấu hình'}. Nhân viên không tự thay đổi danh sách/số lượng quà tặng.`:'';}
  const hint=document.getElementById('sale-benefit');if(hint){hint.textContent=benefit.amount?`Ưu đãi theo hóa đơn: ${discountRows({...benefit,discount:benefit.amount}).map(([label,value])=>`${label} giảm ${money(value)}`).join(' + ')}.${benefit.giftBook?' Chương trình có ghi nhận tặng kèm sách.':''}`:'Không có ưu đãi đủ điều kiện trên tổng giá trị hóa đơn.';}
  refreshSaleStockHints(form);refreshSaleCustomerInfo(form);applyRequiredFieldMarkers(form);
  return {customer,rows,items,subtotal,discount,total,paid,debt,change,hasIssue,memberDiscount:benefit.memberDiscount,promotionId:benefit.promotionId,giftBook:benefit.giftBook};
}
function calcReceipt(form){
  const input=form.elements.amount;
  const raw=String(input?.value??'').trim();
  let amount=Number(raw||0);
  if(raw!=='' && (!Number.isFinite(amount) || amount<0)){
    amount=0;
    if(input)input.value='';
    toast('Số tiền thu phải lớn hơn 0, không được nhập số âm.','error');
  }
  const c=customerById(form.elements.customerId?.value);const before=c?.debt||0;const after=before-amount;
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};set('debt-before',money(before));set('debt-amount',money(amount));set('debt-after',money(after));
  const context=document.getElementById('receipt-customer-context');if(context)context.innerHTML=c?`Khách hàng: <b>${escapeHTML(c.name)}</b> · ${escapeHTML(c.phone||'')}<br>Công nợ hiện tại: <b>${money(before)}</b>`:'Chọn khách hàng để xem số nợ hiện tại trước khi nhập khoản thu.';
  return {c,before,amount,after};
}
// Tính từng dòng và ghi ngay vào cột phí hao mòn, thành tiền; dùng cho cả lúc lập và lúc sửa phiếu.
function returnLineAmounts(form,invoice){
  return returnLinesOf(form).map(line=>{
    const original=invoice?.items.find(item=>item.bookId===line.bookId),bought=Math.max(1,Number(original?.qty||1)),paid=Number(original?.total||0);
    const base=original?Math.max(0,Math.round(paid*(line.others+line.qty)/bought)-Math.round(paid*line.others/bought)):0;
    const wear=line.condition==='worn'?Number(state.settings.wearFeeRate):0,fee=Math.round(base*wear/100);
    line.row.querySelector('[data-cell="fee"]').textContent=`${num(wear)}%`;line.row.querySelector('[data-cell="total"]').textContent=money(base-fee);
    return {...line,original,book:bookById(line.bookId),base,fee,accepted:base-fee};
  });
}
function returnCalculation(form){
  const invoice=state.invoices.find(i=>i.id===form.elements.invoiceId?.value),lines=returnLineAmounts(form,invoice);
  const sum=key=>lines.reduce((total,line)=>total+line[key],0),base=sum('base'),fee=sum('fee'),accepted=sum('accepted');
  const customer=invoice?customerById(invoice.customerId):null;
  const offset=Math.min(Number(customer?.debt||0),accepted);
  const cashRefund=accepted-offset;
  const set=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value;};
  set('return-value',money(base));set('return-fee',money(fee));set('return-accepted',money(accepted));
  set('return-offset',money(offset));set('return-balance',money(cashRefund));
  return {invoice,customer,lines,base,fee,accepted,offset,cashRefund};
}
function markdownLineAmounts(form){
  return markdownLines(form).map(line=>{
    const b=bookById(line.bookId),rate=Number(line.damage>=damageThresholdPercent()?state.settings.damagedAtLeast50Discount:state.settings.damagedBelow50Discount),base=b?sellingPrice(b):0,final=Math.round(base*(1-rate/100));
    line.row.querySelector('[data-book-by]').textContent=b?bookBy(b.id):'';
    for(const [cell,value] of [['code',b?.id],['rate',b&&`${num(rate)}%`],['base',b&&money(base)],['total',b&&money(final*line.qty)]])line.row.querySelector(`[data-cell="${cell}"]`).textContent=value||'—';
    return {...line,b,rate,base,final,total:final*line.qty};
  });
}
// Hộp thoại sửa phiếu trả, phiếu giảm giá: số tiền từng dòng đổi theo ngay khi gõ.
function refreshRecordLines(form){
  const type=form.elements.recordType?.value;
  if(type==='returns')returnLineAmounts(form,state.invoices.find(invoice=>invoice.id===recordInfo.returns.get(form.elements.recordId.value)?.invoiceId));
  if(type==='markdowns')calcMarkdown(form);
}
function calcMarkdown(form){
  const lines=markdownLineAmounts(form),total=lines.reduce((sum,line)=>sum+line.total,0);
  form.querySelector('[data-markdown-total]').textContent=money(total);
  return {lines,total};
}
async function handleImport(form){
  if(!can('import'))throw new Error('Vai trò hiện tại không được phép nhập kho.');
  const d=new FormData(form),date=d.get('date'),supplierId=d.get('supplier'),supplier=state.suppliers.find(item=>item.id===supplierId),{rows,total}=calcImport(form);
  if(!supplier)throw new Error('Vui lòng chọn nhà cung cấp hợp lệ.');if(!rows.length)throw new Error('Phiếu nhập cần ít nhất một dòng sách.');
  requireSingleLines(rows);
  const grouped={};rows.forEach(row=>grouped[row.bookId]=(grouped[row.bookId]||0)+row.qty);
  for(const [bookId,qty] of Object.entries(grouped)){const book=bookById(bookId);if(!book)throw new Error('Vui lòng chọn đầu sách hợp lệ.');if(!Number.isInteger(qty)||qty<state.settings.minImportQty)throw new Error(`Sách “${book.name}” phải nhập ít nhất ${state.settings.minImportQty} quyển.`);if(book.stock>=state.settings.maxStockBeforeImport)throw new Error(`Không thể nhập “${book.name}” vì tồn kho hiện tại phải nhỏ hơn ${state.settings.maxStockBeforeImport} quyển.`);}
  for(const row of rows){if(!Number.isInteger(row.qty)||row.qty<=0)throw new Error('Số lượng nhập phải là số nguyên dương.');if(row.unitCost<=0)throw new Error('Đơn giá nhập phải lớn hơn 0.');}
  const id=uid('PN');const receipt={id,date,createdBy:activeUser()?.name||'',supplierId,items:rows.map(row=>({bookId:row.bookId,qty:row.qty,unitCost:row.unitCost})),total};
  rows.forEach(row=>{const book=bookById(row.bookId);book.stock+=row.qty;book.costPrice=row.unitCost;state.inventoryMoves.push({date,bookId:row.bookId,qty:row.qty,type:'import',ref:id});});state.importReceipts.push(receipt);addNotification(`Đã lưu phiếu nhập ${id}; tồn kho đã được cập nhật.`);await save();toast(`Lưu phiếu nhập ${id} thành công.`);render();
}

async function handleSale(form){
  if(!can('sales'))throw new Error('Vai trò hiện tại không được phép bán sách.');
  const d=new FormData(form),calc=calcSale(form),date=d.get('date');if(!calc.customer)throw new Error('Vui lòng chọn khách hàng trong danh sách gợi ý hoặc bấm “＋ Thêm khách mới”.');if(!calc.items.length)throw new Error('Vui lòng chọn ít nhất một sách để bán.');if(calc.hasIssue)throw new Error('Kiểm tra lại sách và số lượng bán.');if(calc.paid<0)throw new Error('Số tiền thanh toán không hợp lệ.');
  requireSingleLines(calc.items);
  const grouped={};calc.items.forEach(it=>grouped[it.bookId]=(grouped[it.bookId]||0)+it.qty);
  const selectedPromotion=(state.promotions||[]).find(item=>item.id===calc.promotionId);
  const configuredGifts=calc.giftBook?(selectedPromotion?.giftBookItems||[]):[];
  if(calc.giftBook&&!configuredGifts.length)throw new Error('Chương trình có bật tặng sách nhưng chưa cấu hình sách tặng. Vui lòng báo Quản lý.');
  const giftItems=configuredGifts.map(item=>({bookId:item.bookId,qty:Number(item.qty)}));
  for(const gift of giftItems)grouped[gift.bookId]=(grouped[gift.bookId]||0)+gift.qty;
  Object.entries(grouped).forEach(([id,qty])=>{const b=bookById(id);if(!b||availableStock(b)-qty<state.settings.minStockAfterSale)throw new Error(`Sách “${b?.name||id}” sau bán và tặng phải còn ít nhất ${state.settings.minStockAfterSale} quyển khả dụng.`);});
  if(calc.customer.debt+calc.debt>state.settings.maxDebt)throw new Error(`Công nợ sau bán vượt mức tối đa ${money(state.settings.maxDebt)}.`);
  const id=uid('HD');const invoice={id,date,customerId:calc.customer.id,items:calc.items.map(({bookId,qty,unitPrice,discountRate,basePrice,total})=>({bookId,qty,unitPrice,discountRate,basePrice,total,returnedQty:0})),giftItems,subtotal:calc.subtotal,discount:calc.discount,memberDiscount:calc.memberDiscount,total:calc.total,paid:Math.min(calc.paid,calc.total),change:calc.change,debt:calc.debt,promotionId:calc.promotionId,giftBook:calc.giftBook};
  calc.items.forEach(item=>{bookById(item.bookId).stock-=item.qty;state.inventoryMoves.push({date,bookId:item.bookId,qty:-item.qty,type:'sale',ref:id});});
  giftItems.forEach(item=>{bookById(item.bookId).stock-=item.qty;state.inventoryMoves.push({date,bookId:item.bookId,qty:-item.qty,type:'gift',ref:id});});calc.customer.debt+=calc.debt;calc.customer.totalSpent+=calc.total;if(calc.debt>0)state.debtMoves.push({date,customerId:calc.customer.id,amount:calc.debt,type:'creditSale',ref:id});state.invoices.push(invoice);addNotification(`Đã lập hóa đơn ${id} cho ${calc.customer.name}.`);await save();toast(`Lập hóa đơn ${id} thành công.`);showInvoice(id);render();
}
const showInvoice=id=>openSlip('invoices',id);
async function handleReceipt(form){
  if(!can('receipt'))throw new Error('Vai trò hiện tại không được phép thu tiền nợ.');
  const d=new FormData(form),rawAmount=Number(String(d.get('amount')??'').trim());
  const calc=calcReceipt(form),date=d.get('date');if(!calc.c)throw new Error('Vui lòng chọn khách hàng.');if(!Number.isFinite(rawAmount)||rawAmount<=0||!Number.isFinite(calc.amount)||calc.amount<=0)throw new Error('Số tiền thu phải lớn hơn 0.');if(state.settings.useDebtCollectionRule&&calc.amount>calc.before)throw new Error('Số tiền thu không được vượt quá số nợ hiện tại.');if(calc.amount>calc.before&&!state.settings.useDebtCollectionRule)toast('Quy tắc giới hạn thu nợ đang tắt; khoản thu lớn hơn dư nợ sẽ được ghi nhận theo bản demo.','warning');
  const id=uid('PT');calc.c.debt=Math.max(0,calc.before-calc.amount);state.receipts.push({id,date,customerId:calc.c.id,amount:calc.amount,debtBefore:calc.before,debtAfter:calc.c.debt});state.debtMoves.push({date,customerId:calc.c.id,amount:-Math.min(calc.before,calc.amount),type:'receipt',ref:id});addNotification(`Đã lưu phiếu thu ${id}.`);await save();toast(`Lưu phiếu thu ${id} thành công.`);showReceiptSlip(id);render();
}
async function handleReturn(form){
  if(!can('returns'))throw new Error('Vai trò hiện tại không được phép lập phiếu trả sách.');
  const x=returnCalculation(form),date=form.elements.date.value,lines=x.lines.filter(line=>line.qty!==0);
  if(!x.invoice)throw new Error('Vui lòng chọn hóa đơn mua trong danh sách gợi ý.');
  if(!lines.length)throw new Error('Hãy nhập số lượng trả cho ít nhất một sách trên hóa đơn.');
  const age=daysSinceDate(x.invoice.date);
  if(age<0||age>returnWindowDays())throw new Error(`Chỉ được trả sách trong ${returnWindowDays()} ngày kể từ ngày mua.`);
  for(const line of lines){
    if(!Number.isInteger(line.qty)||line.qty<=0)throw new Error('Số lượng trả phải là số nguyên dương.');
    const remaining=Number(line.original.qty)-Number(line.original.returnedQty||0);
    if(line.qty>remaining)throw new Error(`Số lượng trả sách “${line.book?.name||line.bookId}” vượt quá số lượng còn được trả (${remaining} quyển).`);
  }
  const {customer,accepted,fee,offset,cashRefund}=x;
  if(!customer)throw new Error('Không tìm thấy khách hàng của hóa đơn.');
  const id=uid('TR');
  for(const line of lines){
    line.original.returnedQty=(line.original.returnedQty||0)+line.qty;
    line.book.stock+=line.qty;
    state.inventoryMoves.push({date,bookId:line.bookId,qty:line.qty,type:'return',ref:id});
  }
  customer.debt=Math.max(0,Number(customer.debt||0)-offset);
  customer.totalSpent=Math.max(0,Number(customer.totalSpent||0)-accepted);
  if(offset)state.debtMoves.push({date,customerId:customer.id,amount:-offset,type:'returnOffset',ref:id});
  state.returns.push({id,date,invoiceId:x.invoice.id,customerId:customer.id,kind:'return',items:lines.map(line=>({bookId:line.bookId,qty:line.qty,condition:line.condition,fee:line.fee,accepted:line.accepted})),accepted,fee,extra:0,refund:accepted,offset,cashRefund});
  addNotification(`Đã lưu phiếu trả sách ${id}.`);await save();toast(`Lưu phiếu trả sách ${id} thành công.`);showReturnSlip(id);render();
}

const showReceiptSlip=(id,keep=false)=>openSlip('receipts',id,keep);
const showReturnSlip=(id,keep=false)=>openSlip('returns',id,keep);
// Chọn khách thì hiện sẵn email trong hồ sơ; email vừa gõ được giữ lại nếu khách chưa có email.
function fillMemberEmail(form){
  const input=form.elements.email,customer=customerById(form.elements.customerId.value);
  const typed=input.value!==(input.dataset.auto||'')?input.value:'';
  input.value=customer?.email||typed;input.dataset.auto=customer?.email||'';
}
async function handleMember(form){
  if(!can('members'))throw new Error('Vai trò hiện tại không được phép lập thẻ thành viên.');
  const d=new FormData(form),c=customerById(d.get('customerId')),tier=Number(d.get('tier')),duration=d.get('duration'),date=d.get('date');if(!c)throw new Error('Vui lòng chọn khách hàng.');if(activeMembership(c))throw new Error('Khách hàng đã có thẻ thành viên còn hiệu lực.');if(!Number.isInteger(tier)||tier<0||tier>2)throw new Error('Hạng thẻ không hợp lệ.');const email=String(d.get('email')||'').trim();if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Email không đúng định dạng.');if(email!==String(c.email||''))c.email=email;const discount=state.settings.memberDiscounts[tier];const monthly=state.settings.memberMonthlyFees[tier];const fee=duration==='year'?Math.round(monthly*12*(1-state.settings.annualFeeDiscount/100)):monthly;const expires=addMonths(date,duration==='year'?12:1);const id=uid('TV');const membership={id,tier,discount,cap:memberCapOf(tier),fee,duration,start:date,expires};c.membership=membership;state.memberships.push({id,customerId:c.id,tier,discount,fee,duration,expires});addNotification(`Đã đăng ký thẻ thành viên ${id} cho ${c.name}.`);await save();toast('Đăng ký thẻ thành viên thành công.');render();
}
async function handlePromotion(form){
  if(state.role!=='manager')throw new Error('Chỉ Quản lý được thiết lập chương trình giảm giá theo tổng hóa đơn.');
  const d=new FormData(form),name=String(d.get('name')||'').trim(),start=d.get('start'),end=d.get('end');
  const minInvoice=Number(d.get('minInvoice')),rawMax=String(d.get('maxInvoice')||'').trim(),maxInvoice=rawMax===''?null:Number(rawMax);
  const discountType=d.get('discountType'),discountRate=Number(d.get('discountRate')),discountCap=Number(d.get('discountCap')),fixedDiscount=Number(d.get('fixedDiscount'));
  if(!name)throw new Error('Vui lòng nhập tên chương trình.');if(!start||!end||end<start)throw new Error('Thời gian kết thúc phải lớn hơn hoặc bằng thời gian bắt đầu.');
  if(!Number.isFinite(minInvoice)||minInvoice<0)throw new Error('Giá trị hóa đơn tối thiểu phải từ 0 trở lên.');
  if(maxInvoice!==null&&(!Number.isFinite(maxInvoice)||maxInvoice<minInvoice))throw new Error('Giá trị hóa đơn tối đa phải lớn hơn hoặc bằng giá trị tối thiểu.');
  if(discountType==='percent'){if(!Number.isFinite(discountRate)||discountRate<0||discountRate>100)throw new Error('Mức giảm giá phải từ 0 đến 100%.');if(!Number.isFinite(discountCap)||discountCap<=0)throw new Error('Số tiền giảm tối đa phải lớn hơn 0.');}
  else if(discountType==='fixed'){if(!Number.isFinite(fixedDiscount)||fixedDiscount<=0)throw new Error('Số tiền giảm cố định phải lớn hơn 0.');}
  else throw new Error('Hình thức giảm giá không hợp lệ.');
  const giftBook=d.get('giftBook')==='1';
  const giftBookId=String(d.get('giftBookId')||'');const giftQty=Number(d.get('giftQty')||0);
  if(giftBook&&(!bookById(giftBookId)||!Number.isInteger(giftQty)||giftQty<1||giftQty>99))throw new Error('Chương trình tặng sách phải chọn một đầu sách hợp lệ và số lượng từ 1 đến 99.');
  const code=String(d.get('code')||'');
  const samePromotion=state.promotions.find(item=>item.id!==code&&uniqueText(item.name)===uniqueText(name)&&String(item.start).slice(0,10)===start&&String(item.end).slice(0,10)===end);
  if(samePromotion)throw new Error(`Chương trình “${name}” trong cùng thời gian này đã có với mã ${samePromotion.id}.`);
  if(recordInfo.promotions.get(code)){
    await sendRecord('PUT','promotions',code,{name,start,end,minInvoice,maxInvoice,discountType,discountRate,discountCap,fixedDiscount,giftBook,giftBookItems:[{bookId:giftBookId,qty:giftQty}]});
    render();toast(`Đã sửa chương trình ${code}.`);return;
  }
  const id=uid('KM');state.promotions.push({id,name,start,end,minInvoice,maxInvoice,discountType,discountRate:discountType==='percent'?discountRate:null,discountCap:discountType==='percent'?discountCap:null,fixedDiscount:discountType==='fixed'?fixedDiscount:null,giftBook,giftBookItems:giftBook?[{bookId:giftBookId,qty:giftQty}]:[]});
  addNotification(`Đã lưu chương trình khuyến mãi ${name}.`);await save();toast(`Lưu chương trình ${id} thành công.`);render();
}
async function handleMarkdown(form){
  if(!can('markdown'))throw new Error('Vai trò hiện tại không được phép lập sách giảm giá.');
  const d=new FormData(form),{lines,total}=calcMarkdown(form),date=d.get('date'),reason=String(d.get('reason')||'').trim();
  if(lines.some(line=>!line.b))throw new Error('Vui lòng chọn sách.');
  if(!reason)throw new Error('Vui lòng nhập lý do giảm giá / xuất hủy.');
  requireSingleLines(lines);
  for(const line of lines){
    if(line.qty<1||!Number.isInteger(line.qty))throw new Error('Số lượng phải là số nguyên dương.');
    if(line.qty>state.settings.maxMarkdownQty)throw new Error(`Số lượng giảm giá tối đa là ${state.settings.maxMarkdownQty} quyển / đầu sách / lần.`);
    if(availableStock(line.b)-line.qty<state.settings.minStockAfterSale)throw new Error(`Sách “${line.b.name}”: số lượng giảm giá vượt tồn khả dụng hoặc làm tồn sau xử lý thấp hơn ${state.settings.minStockAfterSale} quyển.`);
  }
  const id=uid('GG');
  for(const line of lines){line.b.stock-=line.qty;state.inventoryMoves.push({date,bookId:line.bookId,qty:-line.qty,type:'markdown',ref:id});}
  state.markdowns.push({id,date,reason,items:lines.map(line=>({bookId:line.bookId,qty:line.qty,damage:line.damage,discountRate:line.rate,finalUnitPrice:line.final,total:line.total})),total});
  addNotification(`Đã lưu danh sách sách giảm giá ${id}.`);await save();toast('Lưu danh sách sách giảm giá thành công.');render();
}
// Thu nhỏ ảnh ngay trên trình duyệt để ảnh chụp dung lượng lớn vẫn tải lên nhanh.
async function shrinkCover(file){
  const image=await createImageBitmap(file).catch(()=>null);
  if(!image)throw new Error('Tệp đã chọn không phải ảnh hợp lệ. Hãy dùng ảnh JPG, PNG hoặc WEBP.');
  const scale=Math.min(1,480/image.width,720/image.height),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);image.close();
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Không xử lý được ảnh đã chọn.')),'image/webp',.86));
}
async function uploadCover(file){
  const blob=await shrinkCover(file);
  const response=await fetch('/api/covers',{method:'POST',headers:{'Content-Type':blob.type},credentials:'same-origin',body:blob});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||'Không tải được ảnh bìa lên.');
  return data.cover;
}
// Ảnh tải từ máy và ảnh có sẵn thay thế nhau: chọn cái sau thì bỏ cái trước.
let coverPreviewUrl='';
function refreshCoverPreview(form,source){
  const file=form.elements.coverFile,cover=form.elements.cover;
  if(source===cover&&cover.value)file.value='';
  if(source===file&&file.files[0]&&cover.value)selectPickerItem(pickerRoot(cover),'');
  if(coverPreviewUrl)URL.revokeObjectURL(coverPreviewUrl);
  coverPreviewUrl=file.files[0]?URL.createObjectURL(file.files[0]):'';
  document.getElementById('book-cover-preview').src=coverPreviewUrl||cover.value||NO_COVER;
}
async function handleBook(form){
  const d=new FormData(form),oldId=d.get('oldId'),id=String(d.get('id')||'').trim();
  if(!(oldId?canPerform('edit-book'):canPerform('add-book')))throw new Error('Tài khoản hiện tại không có quyền thêm hoặc sửa đầu sách.');if(!id)throw new Error('Mã sách không được để trống.');
  if(state.books.some(book=>book.id.toLowerCase()===id.toLowerCase()&&book.id!==oldId))throw new Error('Mã sách đã tồn tại.');
  const old=bookById(oldId);const item={id,name:cleanText(d.get('name')),author:cleanText(d.get('author')),category:cleanText(d.get('category')),publisher:cleanText(d.get('publisher')),costPrice:Number(d.get('costPrice')),stock:old?.stock||0,openingStock:old?.openingStock||0,location:String(d.get('location')||'').trim(),cover:String(d.get('cover')||'')};
  if(!item.name||!item.author||!item.category||!item.publisher)throw new Error('Vui lòng nhập đủ tên sách, tác giả, thể loại và nhà xuất bản.');if(!Number.isFinite(item.costPrice)||item.costPrice<0||(item.costPrice===0&&(String(d.get('costPrice')||'').trim()||Number(old?.costPrice)>0)))throw new Error('Giá nhập phải lớn hơn 0.');
  // Mã sách chỉ là khóa thay thế: cùng tên, tác giả và nhà xuất bản là cùng một sách.
  const sameBook=state.books.find(book=>book.id!==oldId&&['name','author','publisher'].every(key=>uniqueText(book[key])===uniqueText(item[key])));
  if(sameBook)throw new Error(`Sách này đã có với mã ${sameBook.id} (cùng tên, tác giả và nhà xuất bản). Hãy sửa hoặc nhập thêm cho sách đó.`);
  if(form.elements.coverFile.files[0])item.cover=await uploadCover(form.elements.coverFile.files[0]);
  if(old){Object.assign(old,item);}else{item.stock=0;item.openingStock=0;state.books.push(item);}
  const addReference=(type,prefix,value)=>{const list=state.bookReferences[type];if(value&&!list.some(entry=>uniqueText(entry.name)===uniqueText(value)))list.push({id:uid(prefix),name:value});};
  addReference('authors','TG',item.author);addReference('categories','TL',item.category);addReference('publishers','NXB',item.publisher);
  addNotification(`${old?'Đã cập nhật':'Đã thêm'} đầu sách ${item.name}.`);await save();closeModal();toast(old?'Cập nhật sách thành công.':'Thêm đầu sách thành công.');render();
}
async function handleCustomer(form){
  const d=new FormData(form),oldId=String(d.get('oldId')||''),id=String(d.get('id')||'').trim(),name=String(d.get('name')||'').trim(),phone=String(d.get('phone')||'').trim(),birthDate=String(d.get('birthDate')||''),address=String(d.get('address')||'').trim(),email=String(d.get('email')||'').trim();
  if(oldId){if(!canEditCustomer(oldId))throw new Error('Tài khoản hiện tại không có quyền sửa hồ sơ khách hàng này.');}
  else{if(!canPerform('add-customer'))throw new Error('Tài khoản hiện tại không có quyền thêm khách hàng mới.');}
  const existing=oldId?customerById(oldId):null;
  if(oldId&&!existing)throw new Error('Không tìm thấy hồ sơ khách hàng cần cập nhật.');
  if(!id||state.customers.some(customer=>customer.id.toLowerCase()===id.toLowerCase()&&customer.id!==oldId))throw new Error('Mã khách hàng đã tồn tại hoặc không hợp lệ.');
  if(state.customers.some(customer=>customer.phone===phone&&customer.id!==oldId))throw new Error('Số điện thoại đã được sử dụng.');
  if(!/^\d{9,11}$/.test(phone))throw new Error('Số điện thoại cần có từ 9 đến 11 chữ số.');
  if(!name)throw new Error('Vui lòng nhập họ tên.');
  // Khách thêm nhanh chưa có địa chỉ vẫn sửa được tên và số điện thoại.
  if(!address&&(!existing||existing.address))throw new Error('Vui lòng nhập địa chỉ.');
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Email không đúng định dạng.');
  if(birthDate&&birthDate>todayISO())throw new Error('Ngày sinh không được lớn hơn ngày hiện tại.');
  if(existing){
    customerSearchIndex.delete(existing);
    Object.assign(existing,{id:existing.id,name,phone,birthDate,address,email});
    state.users.forEach(u=>{if(u.customerId===existing.id)u.name=name;});
    addNotification(`${state.role==='customer'?'Khách hàng tự cập nhật':'Đã cập nhật'} hồ sơ khách hàng ${existing.id} (${name}).`,'info');
  }else{
    const customer={id,name,phone,birthDate,address,email,debt:0,openingDebt:0,totalSpent:0,membership:null};
    state.customers.push(customer);
    addNotification(`Đã thêm khách hàng mới ${id} (${name}).`,'info');
  }
  await save();closeModal();toast(existing?(state.role==='customer'?'Cập nhật thông tin cá nhân thành công.':'Cập nhật thông tin khách hàng thành công.'):'Thêm khách hàng thành công.');render();
}

async function handleUser(form){
  if(!isAdmin())throw new Error('Chỉ Quản lý (Admin) được quản lý tài khoản.');
  const d=new FormData(form),name=String(d.get('name')||'').trim(),username=String(d.get('username')||'').trim().toLowerCase(),password=String(d.get('password')||''),role=String(d.get('role')||''),customerId=String(d.get('customerId')||'');
  if(!name||!username||!password)throw new Error('Vui lòng nhập họ tên, tên đăng nhập và mật khẩu.');if(!/^[a-z0-9._-]{3,32}$/.test(username))throw new Error('Tên đăng nhập cần từ 3–32 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.');if(password.length<6)throw new Error('Mật khẩu phải có ít nhất 6 ký tự.');if(state.users.some(user=>user.username.toLowerCase()===username.toLowerCase()))throw new Error('Tên đăng nhập đã tồn tại.');if(!Object.hasOwn(getAllRoles(),role))throw new Error('Vai trò không hợp lệ.');if(role==='customer'&&!customerById(customerId))throw new Error('Vui lòng chọn hồ sơ khách hàng cần liên kết.');
  const user={id:uid('U'),name,username,password,role,active:true,...(role==='customer'?{customerId}:{})};state.users.push(user);addNotification(`Admin đã tạo tài khoản ${username} (${getRoleName(role)}).`,'info');await save();toast('Tạo tài khoản đăng nhập thành công.');render();
}
async function handleSettings(form){
  if(!can('settings'))throw new Error('Tài khoản hiện tại không có quyền thay đổi quy định hệ thống.');
  const d=new FormData(form),s=state.settings;const numeric=['minImportQty','maxStockBeforeImport','maxDebt','minStockAfterSale','wearFeeRate','annualFeeDiscount','damagedAtLeast50Discount','damagedBelow50Discount','maxMarkdownQty','memberDiscount0','memberDiscount1','memberDiscount2','memberFee0','memberFee1','memberFee2','memberCap0','memberCap1','memberCap2','memberMinInvoice','returnDays'];
  const v={};numeric.forEach(k=>v[k]=Number(d.get(k)));if(numeric.some(k=>!Number.isFinite(v[k])||v[k]<0))throw new Error('Các tham số không được âm.');if(v.minImportQty<1||v.maxMarkdownQty<1)throw new Error('Các giới hạn số lượng phải lớn hơn 0.');if(['minImportQty','maxStockBeforeImport','minStockAfterSale','maxMarkdownQty','returnDays'].some(k=>!Number.isInteger(v[k])))throw new Error('Số lượng sách và số ngày phải là số nguyên.');if(['memberFee0','memberFee1','memberFee2','memberCap0','memberCap1','memberCap2','memberMinInvoice'].some(k=>!Number.isInteger(v[k])))throw new Error('Số tiền của thẻ thành viên phải là số nguyên.');if([0,1,2].some(t=>v[`memberCap${t}`]<1))throw new Error('Mức giảm tối đa của thẻ phải lớn hơn 0.');if(v.wearFeeRate>100||v.annualFeeDiscount>100||v.damagedAtLeast50Discount>100||v.damagedBelow50Discount>100||v.memberDiscount0>100||v.memberDiscount1>100||v.memberDiscount2>100)throw new Error('Các tỷ lệ phần trăm không được vượt quá 100%.');const salePriceFactor=Number(d.get('salePriceFactor'))/100;if(!Number.isFinite(salePriceFactor)||salePriceFactor<=1)throw new Error('Tỷ lệ giá bán phải lớn hơn 100%.');const changes={minImportQty:v.minImportQty,maxStockBeforeImport:v.maxStockBeforeImport,maxDebt:v.maxDebt,minStockAfterSale:v.minStockAfterSale,salePriceFactor,useDebtCollectionRule:form.elements.useDebtCollectionRule.checked,returnDays:v.returnDays,wearFeeRate:v.wearFeeRate,annualFeeDiscount:v.annualFeeDiscount,damagedAtLeast50Discount:v.damagedAtLeast50Discount,damagedBelow50Discount:v.damagedBelow50Discount,maxMarkdownQty:v.maxMarkdownQty,memberDiscounts:[v.memberDiscount0,v.memberDiscount1,v.memberDiscount2],memberMonthlyFees:[v.memberFee0,v.memberFee1,v.memberFee2],memberCaps:[v.memberCap0,v.memberCap1,v.memberCap2],memberMinInvoice:v.memberMinInvoice};
  // QĐ14: chỉ lưu khi có ít nhất một tham số khác giá trị hiện tại.
  const current={returnDays:7,memberMinInvoice:200000,memberMonthlyFees:[0,1,2].map(memberFeeOf),memberCaps:[0,1,2].map(memberCapOf),...s};
  if(Object.keys(changes).every(key=>JSON.stringify(changes[key])===JSON.stringify(current[key]))){toast('Không có quy định nào thay đổi.','warning');return;}
  Object.assign(s,changes);addNotification('Các quy định hệ thống đã được cập nhật.');await save();toast('Lưu quy định thành công.');render();
}

function downloadCSV(tableId='report-table'){
  const table=document.getElementById(tableId)||document.querySelector('#main-content table');if(!table){toast('Không có bảng dữ liệu để xuất.','warning');return;}const rows=[...table.querySelectorAll('tr')].map(tr=>[...tr.children].map(td=>`"${td.innerText.replace(/"/g,'""').replace(/\n/g,' ')}"`).join(','));const blob=new Blob(['\ufeff'+rows.join('\r\n')],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`booknest-${state.page}-${todayISO()}.csv`;a.click();URL.revokeObjectURL(url);toast('Đã xuất file CSV.');
}
function exportDataBackup(){
  const payload={schemaVersion:2,app:'BookNest',exportedAt:new Date().toISOString(),state};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`booknest-backup-${todayISO()}.json`;a.click();URL.revokeObjectURL(url);toast('Đã tạo tệp sao lưu JSON.');
}
function validateBackup(payload){
  const candidate=payload?.state;
  const arrayKeys=['books','customers','users','suppliers','inventoryMoves','invoices','importReceipts','debtMoves'];
  if(payload?.schemaVersion!==2||!candidate||arrayKeys.some(key=>!Array.isArray(candidate[key]))||!candidate.settings||typeof candidate.settings!=='object')throw new Error('Tệp không đúng định dạng sao lưu BookNest v2.');
  const unique=(items,label)=>{const ids=items.map(item=>item.id);if(new Set(ids).size!==ids.length||ids.some(id=>!id))throw new Error(`Mã ${label} bị trùng hoặc bị trống.`);};
  unique(candidate.books,'sách');unique(candidate.customers,'khách hàng');unique(candidate.users,'tài khoản');unique(candidate.suppliers,'nhà cung cấp');
  const bookIds=new Set(candidate.books.map(book=>book.id));const customerIds=new Set(candidate.customers.map(customer=>customer.id));
  for(const invoice of candidate.invoices){if(invoice.customerId&&!customerIds.has(invoice.customerId))throw new Error(`Hóa đơn ${invoice.id} tham chiếu khách hàng không tồn tại.`);for(const item of invoice.items||[])if(!bookIds.has(item.bookId))throw new Error(`Hóa đơn ${invoice.id} tham chiếu sách không tồn tại.`);}
  for(const move of candidate.inventoryMoves)if(!bookIds.has(move.bookId))throw new Error(`Nhật ký kho ${move.ref} tham chiếu sách không tồn tại.`);
  return candidate;
}
async function replaceServerState(nextState){
  await saveQueue;
  const response=await fetch('/api/admin/replace-state',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({confirm:true,state:nextState})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.message||'Không thể khôi phục dữ liệu.');
  applyServerState(data.state);
}
async function restoreDataBackup(file){
  if(!file)return;
  try{
    const payload=JSON.parse(await file.text());const candidate=validateBackup(payload);
    if(!confirm('Phục hồi sẽ thay thế toàn bộ dữ liệu hiện tại. Bạn đã sao lưu dữ liệu mới nhất và muốn tiếp tục?'))return;
    await replaceServerState(candidate);
    state.page='dashboard';render();toast('Phục hồi dữ liệu thành công.');
  }catch(error){toast(error.message||'Không thể phục hồi tệp dữ liệu.','error');}
  finally{const input=document.getElementById('restore-file');if(input)input.value='';}
}
function showNotifications(){state.page='notifications';render();}

// Điều hướng và các thao tác dùng chung

document.getElementById('login-form').addEventListener('submit',e=>{
  e.preventDefault();
  signIn(e.currentTarget);
});
document.getElementById('register-form').addEventListener('submit',e=>{
  e.preventDefault();
  registerCustomer(e.currentTarget);
});
document.getElementById('show-register').addEventListener('click',()=>{
  document.getElementById('login-form').hidden=true;
  document.getElementById('register-form').hidden=false;
  const error=document.getElementById('register-error');if(error){error.hidden=true;error.textContent='';}
  document.querySelector('#register-form [name="name"]')?.focus();
});
document.getElementById('show-login').addEventListener('click',()=>{
  document.getElementById('register-form').hidden=true;
  document.getElementById('login-form').hidden=false;
  const error=document.getElementById('login-error');if(error){error.hidden=true;error.textContent='';}
  document.querySelector('#login-form [name="username"]')?.focus();
});

document.addEventListener('click',async e=>{
  const nav=e.target.closest('[data-nav]');if(nav){const page=nav.dataset.nav;if(can(page)){state.page=page;render();document.getElementById('sidebar').classList.remove('open');document.getElementById('main-content').focus();}return;}
  const act=e.target.closest('[data-action]');if(!act)return;const action=act.dataset.action;
  const guardedActions=['add-book','edit-book','delete-book','add-customer','delete-customer','add-book-reference','edit-book-reference','delete-book-reference','add-import-line','add-sale-line','remove-line','calculate-import','calculate-sale','calculate-return','calculate-markdown','toggle-user','edit-user','delete-user','select-perm-role','reset-permissions','delete-custom-role','edit-custom-role','reset-demo','backup-data','restore-data'];
  if(action==='edit-customer'){if(!canEditCustomer(act.dataset.id)){toast('Tài khoản hiện tại không có quyền sửa thông tin khách hàng này.','error');return;}}
  else if(guardedActions.includes(action) && !canPerform(action)){toast('Tài khoản hiện tại không có quyền thực hiện thao tác này.','error');return;}
  try{
    if(action==='logout')signOut();
    else if(action==='new-record'){
      const form=act.closest('form[data-form]');
      if(!form)throw new Error('Không tìm thấy biểu mẫu để ghi mới.');
      form.reset();
      if(form.dataset.form==='import')document.getElementById('import-lines').innerHTML=lineRow('import',0);
      if(form.dataset.form==='sale')document.getElementById('sale-lines').innerHTML=saleLineRow();
      if(form.dataset.form==='markdown')document.getElementById('markdown-lines').innerHTML=markdownLineRow({},'markdown-book');
      if(form.dataset.form==='promotion')form.querySelector('[type="submit"]').textContent='Lưu chương trình';
      form.querySelectorAll('.search-picker').forEach(root=>selectPickerItem(root,''));
      bindLiveCalculations();
      toast('Đã làm trống biểu mẫu để ghi mới.');
    }
    else if(action==='close-entry'){
      state.page='dashboard';render();toast('Đã đóng màn hình nhập liệu.');
    }
    else if(action==='open-chat'){
      if(state.role!=='customer')throw new Error('Chat hỗ trợ khách hàng chỉ dành cho tài khoản khách hàng. Nhân viên sử dụng mục Hộp thư hỗ trợ.');
      document.getElementById('chatbox').hidden=false;
      document.getElementById('chat-input').focus();
      if(chatMode==='support')void loadCustomerSupportMessages();
    }
    else if(action==='close-chat')document.getElementById('chatbox').hidden=true;
    else if(action==='toggle-sidebar')document.getElementById('sidebar').classList.toggle('open');
    else if(action==='add-book')editBookModal();
    else if(action==='edit-book')editBookModal(act.dataset.id);
    else if(action==='delete-book')await deleteRecord('books',act.dataset.id);
    else if(action==='add-import-line'){document.getElementById('import-lines').insertAdjacentHTML('beforeend',lineRow('import',Date.now()));bindLiveCalculations();applyRequiredFieldMarkers(document.getElementById('main-content'));}
    else if(action==='add-markdown-line'){document.getElementById('markdown-lines').insertAdjacentHTML('beforeend',markdownLineRow());bindLiveCalculations();applyRequiredFieldMarkers(document.getElementById('main-content'));}
    else if(action==='add-sale-line'){document.getElementById('sale-lines').insertAdjacentHTML('beforeend',saleLineRow());bindLiveCalculations();}
    else if(action==='remove-line'){const row=act.closest('[data-line-row]');const rows=row?.parentElement;if(rows?.querySelectorAll('[data-line-row]').length>1)row.remove();bindLiveCalculations();const editor=rows?.closest('form[data-form="record"]');if(editor)refreshRecordLines(editor);}
    else if(action==='calculate-import'){const f=document.querySelector('[data-form="import"]');if(f)calcImport(f);toast('Đã cập nhật tổng tiền phiếu nhập.','success');}
    else if(action==='calculate-sale'){const f=document.querySelector('[data-form="sale"]');if(f)calcSale(f);toast('Đã cập nhật tổng tiền hóa đơn.','success');}
    else if(action==='calculate-return'){const f=document.querySelector('[data-form="return"]');if(f)returnCalculation(f);toast('Đã cập nhật số tiền trả sách.','success');}
    else if(action==='view-customer')customerDetail(act.dataset.id);
    else if(action==='view-book')bookDetail(act.dataset.id,act.dataset.slip);
    else if(action==='view-invoice')invoiceDetail(act.dataset.id,Boolean(act.closest('#modal-root')));
    else if(action==='view-import')importDetail(act.dataset.id,Boolean(act.closest('#modal-root')));
    else if(action==='view-receipt')showReceiptSlip(act.dataset.id,Boolean(act.closest('#modal-root')));
    else if(action==='view-return')showReturnSlip(act.dataset.id,Boolean(act.closest('#modal-root')));
    else if(action==='view-supplier')supplierDetail(act.dataset.id);
    else if(action==='clear-lookup'){const box=act.closest('[data-quick]');if(box)clearQuickSearch(box);else{resetLookup();render();}}
    else if(action==='edit-invoice')recordModal('invoices',act.dataset.id);
    else if(action==='edit-record')recordModal(act.dataset.type,act.dataset.id);
    else if(action==='delete-record')await deleteRecord(act.dataset.type,act.dataset.id);
    else if(action==='add-supplier')recordModal('suppliers');
    else if(action==='record-page'){recordPages[act.dataset.type]=Number(act.dataset.page);redrawRecordTable(act.dataset.type);}
    else if(action==='add-edit-line'){const box=act.closest('form').querySelector('[data-edit-lines]');box.insertAdjacentHTML('beforeend',editLineRow(box.dataset.editLines));applyRequiredFieldMarkers(box);}
    else if(action==='edit-custom-role')editCustomRoleModal(act.dataset.role);
    else if(action==='add-to-cart'){const b=addToCart(act.dataset.id,act.dataset.slip);await save();render();toast(`Đã thêm “${b.name}” vào giỏ hàng.`);}
    else if(action==='buy-now'){addToCart(act.dataset.id,act.dataset.slip);state.page='cart';await save();render();}
    else if(action==='remove-cart-item'){state.cart=(state.cart||[]).filter(x=>x.bookId!==act.dataset.id);await save();render();}
    else if(action==='cancel-order') await cancelCustomerOrder(act.dataset.id);
    else if(action==='create-online-payment') await createOnlinePayment(act.dataset.id);
    else if(action==='query-online-payment') await queryOnlinePayment(act.dataset.id);
    else if(action==='request-whole-order-return') openWholeOrderReturnModal(act.dataset.id);
    else if(action==='submit-whole-order-return') await requestWholeOrderReturn(act.dataset.id||pendingWholeOrderReturnId,document.getElementById('return-request-reason')?.value||'');
    else if(action==='return-request-accept') await updateReturnRequestStatus(act.dataset.id,'DA_TIEP_NHAN');
    else if(action==='return-request-reject') openReturnRejectionModal(act.dataset.id);
    else if(action==='return-request-reject-confirm') await updateReturnRequestStatus(act.dataset.id,'TU_CHOI',{code:document.getElementById('return-rejection-code')?.value||'',detail:document.getElementById('return-rejection-detail')?.value||''});
    else if(action==='return-request-complete') await updateReturnRequestStatus(act.dataset.id,'DA_HOAN_TAT');
    else if(action==='support-refresh') await loadSupportInbox();
    else if(action==='support-open-thread') await loadSupportThread(act.dataset.id);
    else if(action==='open-notification'){const target=act.dataset.page;if(target&&can(target)){state.page=target;render();document.getElementById('main-content')?.focus();}}
    else if(action==='order-confirm') await changeOrderStatus(act.dataset.id,'DA_XAC_NHAN');
    else if(action==='order-prepare') await changeOrderStatus(act.dataset.id,'DANG_CHUAN_BI');
    else if(action==='order-ship') await changeOrderStatus(act.dataset.id,'DANG_GIAO');
    else if(action==='order-complete'){const cod=act.dataset.cod==='1';if(cod&&!confirm('Xác nhận đã thu đủ tiền khi giao hàng?'))return;await changeOrderStatus(act.dataset.id,'HOAN_THANH',{codCollected:cod});}
    else if(action==='order-cancel-staff'){const reason=prompt('Lý do hủy đơn (ghi rõ để khách nhận thông báo):','Nhà sách không thể thực hiện giao hàng.');if(reason!==null)await changeOrderStatus(act.dataset.id,'DA_HUY',{reason});}
    else if(action==='catalog-page'){catalogPage=Number(act.dataset.page||1);state.ui.catalogPage=catalogPage;const target=document.getElementById('catalog-results');if(target)target.innerHTML=renderCatalogResults();}
    else if(action==='book-page'){lookupBookPage=Number(act.dataset.page||1);state.ui.lookupBookPage=lookupBookPage;const target=document.getElementById('lookup-book-results');if(target)target.innerHTML=renderLookupBookResults();}
    else if(action==='customer-page'){customerLookupPage=Number(act.dataset.page||1);const target=document.getElementById('customer-lookup-results');if(target)target.innerHTML=renderCustomerLookupResults();}
    else if(action==='invoice-page'){invoiceLookupPage=Number(act.dataset.page||1);const target=document.getElementById('invoice-lookup-results');if(target)target.innerHTML=renderInvoiceLookupResults();}
    else if(action==='add-customer')addCustomerModal();
    else if(action==='pick-search-item')selectPickerItem(pickerRoot(act),act.dataset.id);
    else if(action==='quick-add-customer')quickCustomerModal(act);
    else if(action==='quick-edit-customer')quickEditCustomerModal(act);
    else if(action==='edit-customer')addCustomerModal(act.dataset.id);
    else if(action==='delete-customer')await deleteRecord('customers',act.dataset.id);
    else if(action==='add-book-reference')bookReferenceModal(act.dataset.type);
    else if(action==='edit-book-reference')bookReferenceModal(act.dataset.type,act.dataset.id);
    else if(action==='delete-book-reference')await deleteRecord(act.dataset.type,act.dataset.id);
    else if(action==='edit-user'){editUserModal(act.dataset.id);}
    else if(action==='toggle-user'){const u=state.users.find(x=>x.id===act.dataset.id);if(!u)return;if(u.role==='manager'||String(u.username||'').toLowerCase()==='manager'){toast('Tài khoản Quản lý không bao giờ bị khóa.','error');return;}if(u.id===state.currentUserId){toast('Không thể tự khóa tài khoản đang đăng nhập.','error');return;}u.active=!u.active;addNotification(`Admin đã ${u.active?'mở khóa':'khóa'} tài khoản ${u.username} (${u.name}).`,'warning');await save();toast(u.active?'Đã mở khóa tài khoản.':'Đã khóa tài khoản.');render();}
    else if(action==='delete-user')await deleteRecord('users',act.dataset.id);
    else if(action==='select-perm-role'){selectedPermissionRole=act.dataset.role||'cashier';render();}
    else if(action==='reset-permissions'){if(confirm('Khôi phục phân quyền tất cả các bộ phận về mặc định ban đầu?')){state.rolePermissions=structuredClone(defaultPagePermissions);state.actionPermissions=structuredClone(defaultActionPermissions);Object.keys(state.customRoles||{}).forEach(r=>{state.rolePermissions[r]=['dashboard','notifications'];});ensurePermissionState();addNotification('Admin đã khôi phục phân quyền các bộ phận về mặc định.','warning');await save();toast('Đã khôi phục phân quyền mặc định.');render();}}
    else if(action==='delete-custom-role'){const role=act.dataset.role||'';if(!Object.hasOwn(state.customRoles||{},role))return;if(state.users.some(u=>u.role===role)){toast('Không thể xóa bộ phận đang có tài khoản sử dụng. Hãy đổi vai trò các tài khoản đó trước.','error');return;}if(confirm(`Xóa bộ phận “${state.customRoles[role]}”?`)){const label=state.customRoles[role];delete state.customRoles[role];delete state.rolePermissions[role];Object.keys(state.actionPermissions||{}).forEach(k=>{state.actionPermissions[k]=(state.actionPermissions[k]||[]).filter(r=>r!==role);});selectedPermissionRole='cashier';addNotification(`Admin đã xóa bộ phận ${label}.`,'warning');await save();toast(`Đã xóa bộ phận “${label}”.`);render();}}
    else if(action==='refresh-report'){const input=document.getElementById('report-month');if(input)state.baseMonth=input.value||state.baseMonth;render();}
    else if(action==='print')window.print();
    else if(action==='print-list'){fillPrintRoot(documentOf(act));window.print();}
    else if(action==='export-list')exportList(act);
    else if(action==='print-slip')openSlip(act.dataset.type,act.dataset.id,Boolean(act.closest('#modal-root')));
    else if(action==='export-current')downloadCSV();
    else if(action==='show-notifications'){state.page='notifications';render();}
    else if(action==='backup-data')exportDataBackup();
    else if(action==='restore-data')document.getElementById('restore-file')?.click();
    else if(action==='close-modal'){pendingWholeOrderReturnId='';closeModal();}
    else if(action==='modal-backdrop'&&e.target===act)closeModal();
    else if(action==='reset-demo'){if(confirm('Khôi phục toàn bộ dữ liệu mẫu? Dữ liệu hiện có trong cơ sở dữ liệu sẽ được thay thế.')){await replaceServerState(seedState());closeModal();render();toast('Đã khôi phục dữ liệu mẫu.');}}
  }catch(err){toast(err.message||'Có lỗi xảy ra.','error');}
});

document.addEventListener('submit',async e=>{
  // Hộp thư được kết xuất động khi mở trang, nên xử lý bằng event delegation.
  if(e.target?.id==='support-page-form'){
    e.preventDefault();
    const supportForm=e.target;const message=supportForm.elements.message.value.trim();if(!message)return;
    supportForm.elements.message.value='';
    try{await sendSupportChatMessage(message,'support-page-messages');}
    catch(error){if(!supportForm.elements.message.value)supportForm.elements.message.value=message;toast(error.message||'Không gửi được tin nhắn.','error');}
    return;
  }
  if(e.target?.id==='support-reply-form'){
    e.preventDefault();
    const supportForm=e.target;
    const customerUserId=supportForm.elements.customerUserId.value;
    const message=supportForm.elements.message.value.trim();
    if(!message||supportForm.dataset.busy)return;
    supportForm.dataset.busy='1';
    try{
      await postSupportMessage(message,customerUserId);
      supportForm.elements.message.value='';
      await loadSupportInbox();
      const thread=document.getElementById('support-thread-messages');if(thread)thread.scrollTop=thread.scrollHeight;
      toast('Đã gửi phản hồi cho khách hàng.');
    }catch(error){toast(error.message||'Không gửi được phản hồi.','error');}
    finally{delete supportForm.dataset.busy;}
    return;
  }
  const form=e.target.closest('[data-form]');if(!form)return;e.preventDefault();
  // Chờ máy chủ xác nhận xong mới nhận lần bấm tiếp theo, tránh lập trùng phiếu.
  if(form.dataset.busy)return;
  form.dataset.busy='1';
  const submitButtons=[...form.querySelectorAll('[type="submit"]')];submitButtons.forEach(button=>{button.disabled=true;});
  try{
    switch(form.dataset.form){case'import':await handleImport(form);break;case'sale':await handleSale(form);break;case'receipt':await handleReceipt(form);break;case'return':await handleReturn(form);break;case'member':await handleMember(form);break;case'promotion':await handlePromotion(form);break;case'checkout':await handleCheckout(form);break;case'record':await handleRecord(form);break;case'edit-custom-role':await handleEditCustomRole(form);break;case'markdown':await handleMarkdown(form);break;case'book':await handleBook(form);break;case'customer':await handleCustomer(form);break;case'quick-customer':await handleQuickCustomer(form);break;case'quick-edit-customer':await handleQuickEditCustomer(form);break;case'user':await handleUser(form);break;case'edit-user':await handleEditUser(form);break;case'custom-role':await handleCustomRole(form);break;case'role-permissions':await handleRolePermissions(form);break;case'book-reference':await handleBookReference(form);break;case'settings':await handleSettings(form);break;}
  }catch(err){toast(err.message||'Vui lòng kiểm tra thông tin nhập.','error');}
  finally{delete form.dataset.busy;submitButtons.forEach(button=>{button.disabled=false;});}
});

const pickerFromInput=element=>element?.matches?.('[data-picker-input]')?pickerRoot(element):null;
document.addEventListener('input',e=>{
  const root=pickerFromInput(e.target);if(!root)return;
  // Sửa chữ trong ô là bỏ mục đang chọn, tránh lập phiếu nhầm khách, nhầm sách hoặc nhầm hóa đơn.
  if(pickerParts(root).hidden.value)setPickerValue(root,'');else checkPickerText(root);
  showPicker(root);
});
// Nghe cả focusin và click: chọn xong con trỏ vẫn ở trong ô nên bấm lại không phát sinh focusin.
for(const type of ['focusin','click'])document.addEventListener(type,e=>{const root=pickerFromInput(e.target);if(!root)return;const {hidden,list}=pickerParts(root);if(hidden.value)e.target.select();if(list.hidden)showPicker(root);});
document.addEventListener('focusout',e=>{const root=pickerFromInput(e.target);if(root)closePicker(root);});
// Giữ con trỏ trong ô tìm khi bấm vào danh sách gợi ý để cú bấm không bị mất.
document.addEventListener('mousedown',e=>{if(e.target.closest?.('.picker-list'))e.preventDefault();});
document.addEventListener('keydown',e=>{
  const root=pickerFromInput(e.target);
  if(root){
    const {list}=pickerParts(root);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();movePickerOption(root,e.key==='ArrowDown'?1:-1);}
    else if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(!list.hidden)list.querySelector('.picker-option.active')?.click();}
    else if(e.key==='Escape')closePicker(root);
    return;
  }
  if(e.target?.matches('input[type="number"]')){
    const minAttr=e.target.getAttribute('min');
    if(minAttr!==null && Number(minAttr)>=0 && ['-','+','e','E'].includes(e.key)) e.preventDefault();
  }
});

document.addEventListener('input',e=>{
  const f=e.target.closest('form[data-form]');if(f?.dataset.form==='record')refreshRecordLines(f);if(f){if(['import','sale','receipt','markdown','return'].includes(f.dataset.form)){try{if(f.dataset.form==='return')returnCalculation(f);if(f.dataset.form==='import')calcImport(f);if(f.dataset.form==='sale')calcSale(f);if(f.dataset.form==='receipt')calcReceipt(f);if(f.dataset.form==='markdown')calcMarkdown(f);}catch{}}}
  const filter=e.target.dataset.filter;if(filter==='catalog'){catalogQuery=e.target.value;catalogPage=1;state.ui.catalogPage=1;const target=document.getElementById('catalog-results');if(target)target.innerHTML=renderCatalogResults();}
  if(filter==='lookup-book-search'){lookupBookQuery=e.target.value;lookupBookPage=1;state.ui.lookupBookQuery=lookupBookQuery;state.ui.lookupBookPage=1;const target=document.getElementById('lookup-book-results');if(target)target.innerHTML=renderLookupBookResults();}
  const lookupKey=e.target.dataset.lookup;if(lookupKey){
    lookupFilters[lookupKey]=e.target.value;
    const [selector,draw]={book:['#lookup-book-results',()=>{lookupBookPage=1;return renderLookupBookResults();}],customer:['#customer-lookup-results',()=>{customerLookupPage=1;return renderCustomerLookupResults();}],invoice:['#invoice-lookup-results',()=>{invoiceLookupPage=1;return renderInvoiceLookupResults();}],move:['#move-results',renderMoveResults]}[lookupKey.match(/^[a-z]+/)[0]]||[`#${lookupKey.match(/^[a-z]+/)[0]}-results`,()=>drawQuickList(lookupKey.match(/^[a-z]+/)[0])];
    const target=document.querySelector(selector);if(target)target.innerHTML=draw();
  }
  if(['customer-id','customer-name','customer-phone'].includes(filter)){if(filter==='customer-id')customerLookupId=e.target.value;if(filter==='customer-name')customerLookupName=e.target.value;if(filter==='customer-phone')customerLookupPhone=e.target.value;customerLookupPage=1;const target=document.getElementById('customer-lookup-results');if(target)target.innerHTML=renderCustomerLookupResults();}
  if(['invoice-id','invoice-name','invoice-phone'].includes(filter)){if(filter==='invoice-id')invoiceLookupId=e.target.value;if(filter==='invoice-name')invoiceLookupName=e.target.value;if(filter==='invoice-phone')invoiceLookupPhone=e.target.value;invoiceLookupPage=1;const target=document.getElementById('invoice-lookup-results');if(target)target.innerHTML=renderInvoiceLookupResults();}
});

document.addEventListener('change',e=>{
  if(e.target.id==='restore-file' && e.target.files?.[0]) restoreDataBackup(e.target.files[0]);
  if(e.target.id==='return-rejection-code'){const wrap=document.getElementById('return-rejection-detail-wrap');const detail=document.getElementById('return-rejection-detail');const isOther=e.target.value==='KHAC';if(wrap)wrap.hidden=!isOther;if(detail){detail.required=isOther;if(!isOther)detail.value='';}applyRequiredFieldMarkers(document.getElementById('modal-root'));}
  if(e.target.name==='customerId'&&e.target.form?.dataset.form==='member')fillMemberEmail(e.target.form);
  if(e.target.id==='checkout-payment-method'){const form=e.target.closest('form[data-form="checkout"]');const box=document.getElementById('checkout-online-options');const online=e.target.value==='online';if(box)box.hidden=!online;if(form?.elements.paymentProvider)form.elements.paymentProvider.required=online;applyRequiredFieldMarkers(form);}
  if(e.target.id==='promotion-discount-type'){const f=e.target.closest('form');const percent=e.target.value==='percent';['discountRate','discountCap'].forEach(name=>{const input=f?.elements[name];if(input){input.required=percent;input.disabled=!percent;}});const fixed=f?.elements.fixedDiscount;if(fixed){fixed.required=!percent;fixed.disabled=percent;}applyRequiredFieldMarkers(f);}
  if(['coverFile','cover'].includes(e.target.name)&&e.target.form?.dataset.form==='book')refreshCoverPreview(e.target.form,e.target);
  if(e.target.id==='promotion-gift-book')bindLiveCalculations();
  if(e.target.dataset.cartQty){const line=(state.cart||[]).find(x=>x.bookId===e.target.dataset.cartQty),limit=line?cartLimit(line):0,qty=Number(e.target.value);if(!line||!Number.isInteger(qty)||qty<1||qty>limit){toast(`Số lượng phải là số nguyên dương và không vượt ${num(limit)} quyển có thể đặt.`,'error');render();}else{line.qty=qty;render();save().catch(error=>{toast(error.message,'error');render();});}}
  if(['saleBook','customerId'].includes(e.target.name)){const sale=e.target.closest('[data-form="sale"]');if(sale)calcSale(sale);} 
  // Chọn sách thì gợi ý giá nhập gần nhất; sách chưa có giá để trống cho người dùng nhập theo nhà cung cấp.
  if(e.target.name==='importBook'){const cost=e.target.closest('[data-line-row]')?.querySelector('[name="importCost"]');if(cost&&(!cost.value||cost.value===cost.dataset.suggested)){cost.value=Number(bookById(e.target.value)?.costPrice)||'';cost.dataset.suggested=cost.value;}}
  if(['importBook','importQty','importCost'].includes(e.target.name)){const importForm=e.target.closest('[data-form="import"]');if(importForm)calcImport(importForm);}
  if(e.target.name==='customerId'&&e.target.closest('[data-form="receipt"]')){const receipt=e.target.closest('[data-form="receipt"]');if(receipt)calcReceipt(receipt);}
  if(e.target.name==='invoiceId'){const form=e.target.closest('[data-form="return"]');const invoice=state.invoices.find(i=>i.id===e.target.value);const customer=invoice?customerById(invoice.customerId):null;const info=document.getElementById('return-invoice-context');if(info)info.innerHTML=invoice?`Hóa đơn <b>${escapeHTML(invoice.id)}</b> · Ngày mua: <b>${dateVN(invoice.date)}</b> · Khách hàng: <b>${escapeHTML(customer?.name||'')}</b> · Điện thoại: <b>${escapeHTML(customer?.phone||'')}</b> · Số tiền nợ hiện tại: <b>${money(customer?.debt)}</b> · Tổng hóa đơn: <b>${money(invoice.total)}</b>`:'Tìm và chọn hóa đơn để xác định khách hàng, ngày mua và sách còn đủ điều kiện trả.';}
  if(e.target.id==='new-user-role'){const box=document.getElementById('user-customer-field');if(box){box.hidden=e.target.value!=='customer';setPickerRequired(box.querySelector('[name="customerId"]'),!box.hidden);applyRequiredFieldMarkers(box.closest('form').parentElement);}}
  if(e.target.id==='edit-user-role'){const box=document.getElementById('edit-user-customer-field');if(box){box.hidden=e.target.value!=='customer';setPickerRequired(box.querySelector('[name="customerId"]'),!box.hidden);applyRequiredFieldMarkers(box.closest('form').parentElement);}}
  if(e.target.name==='invoiceId'){const box=e.target.closest('[data-form="return"]')?.querySelector('.return-lines');if(box)box.innerHTML=returnTable(state.invoices.find(i=>i.id===e.target.value));}
  const f=e.target.closest('form[data-form]');if(f?.dataset.form==='record')refreshRecordLines(f);if(f){if(f.dataset.form==='sale')calcSale(f);if(f.dataset.form==='return')returnCalculation(f);if(f.dataset.form==='markdown')calcMarkdown(f);}
  if(['report-month-part','report-year-part','revenue-mode'].includes(e.target.id)){
    document.getElementById('report-month').value=`${document.getElementById('report-year-part').value}-${document.getElementById('report-month-part').value.padStart(2,'0')}`;
    refreshReport();
  }
});

// Có trường chỉ bắt buộc theo lựa chọn khác (loại giảm giá, lý do từ chối...): cập nhật lại dấu * sau mỗi thay đổi.
document.addEventListener('change',e=>{const form=e.target.closest?.('form[data-form]');if(form)applyRequiredFieldMarkers(form);});

// Chatbot và hộp thư hỗ trợ. Tin nhắn của khách được lưu riêng theo tài khoản.
let chatMode='bot';
function addChatMessage(text,who){const target=document.getElementById('chat-messages');if(!target)return;const el=document.createElement('div');el.className=`chat-bubble ${who}`;el.textContent=text;target.appendChild(el);target.scrollTop=target.scrollHeight;}
const supportBubble=(text,who,sentAt='')=>`<div class="chat-bubble ${who}">${escapeHTML(text)}${sentAt?`<small>${escapeHTML(dateTimeVN(sentAt))}</small>`:''}</div>`;
function renderCustomerThread(target,messages,toBottom=false){
  renderThread(target,messages.map(item=>supportBubble(item.message,item.senderRole==='customer'?'user':'bot',item.sentAt)).join('')||supportBubble('Xin chào! Hãy gửi nội dung cần hỗ trợ, nhân viên nhà sách sẽ phản hồi tại đây.','bot'),toBottom);
}
function setChatMode(mode){
  if(state.role!=='customer')return;
  chatMode=mode==='support'?'support':'bot';const bot=chatMode==='bot';
  const botPanel=document.getElementById('chat-bot-panel'),supportPanel=document.getElementById('chat-support-panel');
  if(botPanel)botPanel.hidden=!bot;if(supportPanel)supportPanel.hidden=bot;
  document.getElementById('chat-mode-bot')?.classList.toggle('active',bot);
  document.getElementById('chat-mode-support')?.classList.toggle('active',!bot);
  const input=document.getElementById('chat-input');if(input)input.placeholder=bot?'Nhập câu hỏi của bạn...':state.role==='customer'?'Nhắn tin với nhà sách...':'Mở Hộp thư hỗ trợ để trao đổi với khách hàng...';
  const staffNote=document.getElementById('support-staff-note');if(staffNote)staffNote.hidden=state.role==='customer';
  if(!bot&&state.role==='customer')void loadCustomerSupportMessages('support-chat-messages');
}
let supportSending=0;
async function loadCustomerSupportMessages(targetId='support-chat-messages',background=false){
  const target=document.getElementById(targetId);if(!target||state.role!=='customer')return;
  try{
    const response=await fetch('/api/support/messages',{credentials:'same-origin'});const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||'Không tải được hội thoại.');
    if(background&&supportSending)return;
    renderCustomerThread(target,data.messages||[],!background);
  }catch(error){if(!background)target.textContent=error.message;}
}
async function sendSupportChatMessage(message,targetId='support-chat-messages'){
  const value=String(message||'').trim();if(!value)return;
  if(state.role!=='customer')throw new Error('Nhân viên vui lòng mở Hộp thư hỗ trợ để phản hồi đúng cuộc trò chuyện.');
  const target=document.getElementById(targetId);
  // Hiện tin ngay khi bấm gửi, sau đó thay bằng nội dung máy chủ đã lưu.
  if(target){target.insertAdjacentHTML('beforeend',supportBubble(value,'user pending'));target.scrollTop=target.scrollHeight;}
  supportSending++;
  try{
    const data=await postSupportMessage(value);
    if(target){delete target.dataset.thread;renderCustomerThread(target,data.messages||[],true);}
  }catch(error){target?.querySelector('.chat-bubble.pending')?.remove();throw error;}
  finally{supportSending--;}
}
// Tự nhận tin mới khi hội thoại đang mở; dừng khi chuyển trang hoặc ẩn tab.
let supportPolling=false;
async function pollSupport(){
  if(supportPolling||document.hidden||!backendReady||!state.currentUserId)return;
  supportPolling=true;
  try{
    if(state.role==='customer'){
      if(state.page==='supportInbox')await loadCustomerSupportMessages('support-page-messages',true);
      if(chatMode==='support'&&!document.getElementById('chatbox').hidden)await loadCustomerSupportMessages('support-chat-messages',true);
    }else if(state.page==='supportInbox')await loadSupportInbox(true);
  }catch(error){console.error(error);}
  finally{supportPolling=false;}
}
setInterval(pollSupport,4000);

async function answerChat(question){
  const response = await fetch('/api/chatbot', {method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin', body:JSON.stringify({question})});
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.message || 'Không thể kết nối trợ lý.');
  return data.answer || 'Mình chưa tìm thấy câu trả lời phù hợp.';
}
async function sendChatQuestion(question){
  const q=String(question||'').trim();if(!q)return;addChatMessage(q,'user');
  try{addChatMessage(await answerChat(q),'bot');}catch(error){addChatMessage(error.message||'Hiện chưa thể trả lời.','bot');}
}
document.getElementById('chat-form').addEventListener('submit',async e=>{
  e.preventDefault();
  if(state.role!=='customer'){
    document.getElementById('chatbox').hidden=true;
    state.page='supportInbox';
    render();
    return;
  }
  const input=document.getElementById('chat-input');
  const q=input.value.trim();
  if(!q)return;
  input.value='';
  if(chatMode==='support'){try{await sendSupportChatMessage(q);}catch(error){input.value=q;toast(error.message||'Không gửi được tin nhắn.','error');}}
  else sendChatQuestion(q);
});
document.addEventListener('click',e=>{const mode=e.target.closest('[data-chat-mode]');if(mode)setChatMode(mode.dataset.chatMode);});
// Hộp thư được kết xuất động; submit được xử lý ở document-level listener phía trên.
document.addEventListener('click',e=>{const b=e.target.closest('[data-chat-question]');if(b)sendChatQuestion(b.dataset.chatQuestion);});

showLogin();
restoreSession();
