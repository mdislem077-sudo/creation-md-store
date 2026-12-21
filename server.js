const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');
const UPLOAD_DIR = path.join(__dirname, 'public', 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1d',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'creation-md-store', time: new Date().toISOString() });
});

// File upload config for product images
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '.webp').toLowerCase() || '.webp';
    cb(null, `prod_${Date.now()}_${crypto.randomBytes(3).toString('hex')}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// In-memory admin sessions (token -> expiry)
const sessions = new Map();

function readStore() {
  if (!fs.existsSync(DATA_FILE)) {
    const { getInitialData } = require('./data/seed');
    const initial = getInitialData();
    writeStore(initial);
    return initial;
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeStore(data) {
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function parseCookies(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (!rc) return list;
  rc.split(';').forEach(cookie => {
    const parts = cookie.split('=');
    list[parts.shift().trim()] = decodeURIComponent(parts.join('='));
  });
  return list;
}

function requireAdmin(req, res, next) {
  const cookies = parseCookies(req);
  const token = cookies.cmd_admin;
  if (!token || !sessions.has(token) || sessions.get(token) < Date.now()) {
    return res.status(401).json({ error: 'غير مصرح بالدخول' });
  }
  next();
}

// ---------- PUBLIC STOREFRONT API ----------

app.get('/api/store', (req, res) => {
  const store = readStore();
  res.json({
    settings: {
      storeName: store.settings.storeName,
      heroTitle: store.settings.heroTitle,
      heroSubtitle: store.settings.heroSubtitle,
      guaranteeBadge: store.settings.guaranteeBadge,
      phone: store.settings.phone,
      whatsapp: store.settings.whatsapp,
      facebookUrl: store.settings.facebookUrl,
      instagramUrl: store.settings.instagramUrl,
      metaPixelId: store.settings.metaPixelId,
      promoBanner: store.settings.promoBanner
    },
    products: store.products.filter(p => p.active !== false),
    wilayas: store.wilayas
  });
});

app.get('/api/products/:id', (req, res) => {
  const store = readStore();
  const product = store.products.find(p => String(p.id) === String(req.params.id));
  if (!product) return res.status(404).json({ error: 'المنتج غير موجود' });
  res.json(product);
});

app.post('/api/orders', (req, res) => {
  const { productId, customerName, phone, wilayaCode, commune, deliveryType, address, color, size, quantity } = req.body;

  if (!customerName || !phone || !wilayaCode) {
    return res.status(400).json({ error: 'يرجى ملء الاسم ورقم الهاتف والولاية' });
  }
  const cleanPhone = String(phone).replace(/\s+/g, '');
  if (!/^0[567]\d{8}$/.test(cleanPhone)) {
    return res.status(400).json({ error: 'يرجى إدخال رقم هاتف جزائري صحيح (10 أرقام يبدأ بـ 05 أو 06 أو 07)' });
  }

  const store = readStore();
  const product = store.products.find(p => String(p.id) === String(productId));
  if (!product) return res.status(400).json({ error: 'المنتج غير موجود' });

  const wilaya = store.wilayas.find(w => Number(w.code) === Number(wilayaCode));
  if (!wilaya) return res.status(400).json({ error: 'الولاية غير صالحة' });

  const qty = Math.max(1, Math.min(20, Number(quantity) || 1));
  const type = deliveryType === 'office' ? 'office' : 'home';
  const shippingFee = type === 'office' ? Number(wilaya.officePrice) : Number(wilaya.homePrice);
  const unitPrice = Number(product.price);
  const totalPrice = unitPrice * qty + shippingFee;

  const nextNum = (store.lastOrderNumber || 1000) + 1;
  store.lastOrderNumber = nextNum;

  const order = {
    id: `CMD-${nextNum}`,
    createdAt: new Date().toISOString(),
    status: 'pending',
    productId: product.id,
    productName: product.name,
    unitPrice,
    color: color || (product.colors[0]?.name || ''),
    size: size || (product.sizes[0] || ''),
    quantity: qty,
    shippingFee,
    totalPrice,
    deliveryType: type,
    customerName: String(customerName).trim(),
    phone: cleanPhone,
    wilayaCode: wilaya.code,
    wilayaName: wilaya.name,
    commune: String(commune || '').trim(),
    address: String(address || '').trim(),
    notes: ''
  };

  store.orders.unshift(order);
  writeStore(store);

  const ordersWebhook = process.env.ORDERS_WEBHOOK_URL;
  if (ordersWebhook) {
    fetch(ordersWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(order)
    }).catch(err => console.error('Orders webhook error:', err.message));
  }

  res.status(201).json({ success: true, order });
});

app.get('/api/orders/track', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) return res.status(400).json({ error: 'أدخل رقم الطلب أو رقم الهاتف' });
  const store = readStore();
  const matches = store.orders
    .filter(o => o.id.toLowerCase() === q || o.phone === q.replace(/\s+/g, ''))
    .map(o => ({
      id: o.id,
      createdAt: o.createdAt,
      status: o.status,
      productName: o.productName,
      color: o.color,
      size: o.size,
      quantity: o.quantity,
      totalPrice: o.totalPrice,
      wilayaName: o.wilayaName,
      deliveryType: o.deliveryType
    }));
  res.json({ orders: matches });
});

// ---------- ADMIN AUTH & DASHBOARD API ----------

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const store = readStore();
  if (String(password) !== String(store.settings.adminPassword)) {
    return res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, Date.now() + 7 * 24 * 60 * 60 * 1000);
  res.setHeader('Set-Cookie', `cmd_admin=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}`);
  res.json({ success: true });
});

app.post('/api/admin/logout', (req, res) => {
  const cookies = parseCookies(req);
  if (cookies.cmd_admin) sessions.delete(cookies.cmd_admin);
  res.setHeader('Set-Cookie', 'cmd_admin=; Path=/; HttpOnly; Max-Age=0');
  res.json({ success: true });
});

app.get('/api/admin/data', requireAdmin, (req, res) => {
  const store = readStore();
  res.json({
    settings: { ...store.settings, adminPassword: '' },
    products: store.products,
    orders: store.orders,
    wilayas: store.wilayas
  });
});

app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const store = readStore();
  const order = store.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'الطلب غير موجود' });
  if (req.body.status) order.status = req.body.status;
  if (req.body.notes !== undefined) order.notes = String(req.body.notes);
  writeStore(store);
  res.json({ success: true, order });
});

app.delete('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const store = readStore();
  store.orders = store.orders.filter(o => o.id !== req.params.id);
  writeStore(store);
  res.json({ success: true });
});

app.get('/api/admin/orders/export', requireAdmin, (req, res) => {
  const store = readStore();
  const headers = ['رقم الطلب', 'التاريخ', 'الحالة', 'الزبون', 'الهاتف', 'الولاية', 'البلدية', 'التوصيل', 'المنتج', 'اللون', 'المقاس', 'الكمية', 'سعر التوصيل', 'المجموع'];
  const rows = store.orders.map(o => [
    o.id,
    o.createdAt,
    o.status,
    o.customerName,
    o.phone,
    o.wilayaName,
    o.commune,
    o.deliveryType === 'office' ? 'المكتب' : 'المنزل',
    o.productName,
    o.color,
    o.size,
    o.quantity,
    o.shippingFee,
    o.totalPrice
  ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="orders-creation-md.csv"');
  res.send(csv);
});

app.post('/api/admin/products', requireAdmin, (req, res) => {
  const store = readStore();
  const p = req.body;
  const newProduct = {
    id: String(Date.now()),
    name: String(p.name || 'منتج جديد').trim(),
    price: Number(p.price) || 0,
    oldPrice: p.oldPrice ? Number(p.oldPrice) : null,
    featured: Boolean(p.featured),
    active: p.active !== false,
    description: String(p.description || '').trim(),
    fabric: String(p.fabric || '').trim(),
    sizes: Array.isArray(p.sizes) ? p.sizes : String(p.sizes || '').split(',').map(s => s.trim()).filter(Boolean),
    colors: Array.isArray(p.colors) ? p.colors : []
  };
  store.products.push(newProduct);
  writeStore(store);
  res.status(201).json({ success: true, product: newProduct });
});

app.put('/api/admin/products/:id', requireAdmin, (req, res) => {
  const store = readStore();
  const idx = store.products.findIndex(p => String(p.id) === String(req.params.id));
  if (idx === -1) return res.status(404).json({ error: 'المنتج غير موجود' });
  const p = req.body;
  store.products[idx] = {
    ...store.products[idx],
    name: p.name !== undefined ? String(p.name).trim() : store.products[idx].name,
    price: p.price !== undefined ? Number(p.price) : store.products[idx].price,
    oldPrice: p.oldPrice !== undefined ? (p.oldPrice ? Number(p.oldPrice) : null) : store.products[idx].oldPrice,
    featured: p.featured !== undefined ? Boolean(p.featured) : store.products[idx].featured,
    active: p.active !== undefined ? Boolean(p.active) : store.products[idx].active,
    description: p.description !== undefined ? String(p.description).trim() : store.products[idx].description,
    fabric: p.fabric !== undefined ? String(p.fabric).trim() : store.products[idx].fabric,
    sizes: p.sizes !== undefined ? (Array.isArray(p.sizes) ? p.sizes : String(p.sizes).split(',').map(s => s.trim()).filter(Boolean)) : store.products[idx].sizes,
    colors: p.colors !== undefined ? p.colors : store.products[idx].colors
  };
  writeStore(store);
  res.json({ success: true, product: store.products[idx] });
});

app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const store = readStore();
  store.products = store.products.filter(p => String(p.id) !== String(req.params.id));
  writeStore(store);
  res.json({ success: true });
});

app.post('/api/admin/upload', requireAdmin, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'لم يتم اختيار صورة' });
  res.json({ url: `/uploads/${req.file.filename}` });
});

app.put('/api/admin/wilayas', requireAdmin, (req, res) => {
  const store = readStore();
  if (!Array.isArray(req.body.wilayas)) return res.status(400).json({ error: 'بيانات غير صالحة' });
  store.wilayas = req.body.wilayas.map(w => ({
    code: Number(w.code),
    name: String(w.name),
    officePrice: Number(w.officePrice) || 0,
    homePrice: Number(w.homePrice) || 0
  }));
  writeStore(store);
  res.json({ success: true });
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const store = readStore();
  const s = req.body;
  const fields = ['storeName', 'heroTitle', 'heroSubtitle', 'guaranteeBadge', 'phone', 'whatsapp', 'facebookUrl', 'instagramUrl', 'metaPixelId', 'promoBanner'];
  fields.forEach(f => {
    if (s[f] !== undefined) store.settings[f] = String(s[f]).trim();
  });
  if (s.newPassword && String(s.newPassword).trim().length >= 4) {
    store.settings.adminPassword = String(s.newPassword).trim();
  }
  writeStore(store);
  res.json({ success: true });
});

// Clean HTML routes
app.get(['/', '/products', '/product/:id', '/track-order'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get(['/admin', '/admin/*'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.listen(PORT, () => {
  readStore(); // ensure seeded
  console.log(`création md store running at http://localhost:${PORT}`);
});
