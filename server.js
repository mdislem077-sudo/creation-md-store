const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { Pool } = require('pg');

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
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  }
}));

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'creation-md-store', time: new Date().toISOString() });
});

// File upload config for product images (memoryStorage so uploads persist in PostgreSQL on Render)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

// In-memory admin sessions (token -> expiry)
const sessions = new Map();
const communesCache = new Map();
let desksCache = null;

// Optional PostgreSQL persistence (when DATABASE_URL is set)
const pgPool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
    })
  : null;

async function initDatabase() {
  if (!pgPool) return;
  try {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS store_state (
        id INTEGER PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS uploaded_images (
        id TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        data BYTEA NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    const res = await pgPool.query('SELECT data FROM store_state WHERE id = 1');
    if (res.rows.length > 0 && res.rows[0].data) {
      const dbData = res.rows[0].data;
      if (!Array.isArray(dbData.abandonedCarts)) dbData.abandonedCarts = [];
      if (!dbData.dailyViews || typeof dbData.dailyViews !== 'object') dbData.dailyViews = {};
      const tmp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(dbData, null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE);
      console.log('Loaded store state from PostgreSQL');
    } else {
      const local = readStore();
      await pgPool.query(
        'INSERT INTO store_state (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = NOW()',
        [local]
      );
      console.log('Seeded PostgreSQL store state');
    }
  } catch (err) {
    console.error('PostgreSQL init error:', err.message);
  }
}

function syncToPostgres(data) {
  if (!pgPool) return;
  pgPool.query(
    'INSERT INTO store_state (id, data, updated_at) VALUES (1, $1, NOW()) ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = NOW()',
    [data]
  ).catch(err => console.error('PostgreSQL sync error:', err.message));
}

function getEcotrackConfig(store) {
  return {
    url: (process.env.ECOTRACK_URL || store.settings.ecotrackUrl || 'https://allolivraison.ecotrack.dz').replace(/\/+$/, ''),
    token: (process.env.ECOTRACK_TOKEN || store.settings.ecotrackToken || '').trim()
  };
}

function getTelegramConfig(store) {
  return {
    botToken: (process.env.TELEGRAM_BOT_TOKEN || store.settings.telegramBotToken || '').trim(),
    chatId: (process.env.TELEGRAM_CHAT_ID || store.settings.telegramChatId || '').trim()
  };
}

function sha256(val) {
  return crypto.createHash('sha256').update(String(val || '').trim().toLowerCase()).digest('hex');
}

function getPixelTargets(store) {
  const list = [];
  const p1 = (store.settings.metaPixelId || '').trim();
  const t1 = (process.env.META_CAPI_TOKEN || store.settings.metaCapiToken || '').trim();
  if (p1) list.push({ pixelId: p1, token: t1 });
  const p2 = (process.env.META_PIXEL_ID_2 || store.settings.metaPixelId2 || '').trim();
  const t2 = (process.env.META_CAPI_TOKEN_2 || store.settings.metaCapiToken2 || '').trim();
  if (p2 && p2 !== p1) list.push({ pixelId: p2, token: t2 });
  return list;
}

function sendCapiEvent(store, { eventName, eventId, sourceUrl, req, userData = {}, customData = {} }) {
  const targets = getPixelTargets(store).filter(x => x.token && x.pixelId);
  if (!targets.length) return;

  const cookies = parseCookies(req);
  const clientIp = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  const ua = req.headers['user-agent'] || '';

  const uData = {
    client_ip_address: clientIp || undefined,
    client_user_agent: ua || undefined,
    fbp: cookies._fbp || undefined,
    fbc: cookies._fbc || undefined,
    country: [sha256('dz')]
  };
  if (userData.phone) {
    const p = userData.phone.startsWith('0') ? '213' + userData.phone.slice(1) : userData.phone;
    uData.ph = [sha256(p)];
  }
  if (userData.name) uData.fn = [sha256(userData.name.split(' ')[0])];
  if (userData.wilaya) uData.ct = [sha256(userData.wilaya)];

  const payload = {
    data: [{
      event_name: eventName,
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      action_source: 'website',
      event_source_url: sourceUrl || undefined,
      user_data: uData,
      custom_data: customData
    }]
  };

  const body = JSON.stringify(payload);
  targets.forEach(({ pixelId, token }) => {
    fetch(`https://graph.facebook.com/v21.0/${pixelId}/events?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body
    }).catch(err => console.error(`CAPI error (${pixelId}):`, err.message));
  });
}

function sendTelegramNotification(store, text) {
  const { botToken, chatId } = getTelegramConfig(store);
  if (!botToken || !chatId) return Promise.resolve(false);
  return fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text })
  })
    .then(r => r.ok)
    .catch(() => false);
}

function getWhatsAppCloudConfig(store) {
  const token = (process.env.WHATSAPP_TOKEN || store.settings?.whatsappToken || '').trim();
  const phoneId = (process.env.WHATSAPP_PHONE_ID || store.settings?.whatsappPhoneId || '').trim();
  return { token, phoneId };
}

function resolveColorImageUrl(store, productId, colorName, origin) {
  const base = (origin || process.env.PUBLIC_STORE_URL || 'https://creation-md-store.onrender.com').replace(/\/+$/, '');
  const prod = store.products.find(p => String(p.id) === String(productId));
  if (!prod) return '';
  const col = (prod.colors || []).find(c => c.name === colorName) || (prod.colors || [])[0];
  if (!col || !col.image) return '';
  return col.image.startsWith('http') ? col.image : `${base}${col.image.startsWith('/') ? '' : '/'}${col.image}`;
}

function normalizeDzWhatsApp(phone) {
  const p = String(phone || '').replace(/\D+/g, '');
  if (/^0[567]\d{8}$/.test(p)) return '213' + p.slice(1);
  if (/^213[567]\d{8}$/.test(p)) return p;
  return '';
}

function sendWhatsAppCloudImage(store, rawPhone, imageUrl, caption) {
  const { token, phoneId } = getWhatsAppCloudConfig(store);
  const to = normalizeDzWhatsApp(rawPhone);
  if (!token || !phoneId || !to) return Promise.resolve(false);
  const payload = imageUrl
    ? { messaging_product: 'whatsapp', to, type: 'image', image: { link: imageUrl, caption } }
    : { messaging_product: 'whatsapp', to, type: 'text', text: { body: caption } };
  return fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
    .then(r => {
      if (!r.ok) r.text().then(t => console.error('WhatsApp Cloud API error:', t)).catch(() => {});
      return r.ok;
    })
    .catch(err => {
      console.error('WhatsApp Cloud API fetch error:', err.message);
      return false;
    });
}

const pendingAbandonedWaTimers = new Map();

function readStore() {
  if (!fs.existsSync(DATA_FILE)) {
    const { getInitialData } = require('./data/seed');
    const initial = getInitialData();
    initial.abandonedCarts = [];
    initial.dailyViews = {};
    writeStore(initial);
    return initial;
  }
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!Array.isArray(data.abandonedCarts)) data.abandonedCarts = [];
  if (!data.dailyViews || typeof data.dailyViews !== 'object') data.dailyViews = {};
  return data;
}

function writeStore(data) {
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
  syncToPostgres(data);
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
      extraPixelIds: getPixelTargets(store).slice(1).map(x => x.pixelId),
      tiktokPixelId: store.settings.tiktokPixelId !== undefined ? store.settings.tiktokPixelId : (process.env.TIKTOK_PIXEL_ID || 'DCPB85BC77U2DH3IA89G').trim(),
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

app.get('/api/communes/:wilayaId', async (req, res) => {
  const wid = Number(req.params.wilayaId);
  if (!wid) return res.json({ communes: [] });
  if (communesCache.has(wid)) {
    return res.json({ communes: communesCache.get(wid) });
  }
  const store = readStore();
  const { url, token } = getEcotrackConfig(store);
  if (!token) return res.json({ communes: [] });
  try {
    const r = await fetch(`${url}/api/v1/get/communes?wilaya_id=${wid}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    if (!r.ok) return res.json({ communes: [] });
    const data = await r.json();
    const list = Array.isArray(data)
      ? data.filter(c => c.is_active !== 0).map(c => ({ nom: c.nom, hasStopDesk: c.has_stop_desk === 1 }))
      : [];
    communesCache.set(wid, list);
    res.json({ communes: list });
  } catch {
    res.json({ communes: [] });
  }
});

app.get('/api/desks', async (req, res) => {
  if (desksCache) return res.json({ desks: desksCache });
  const store = readStore();
  const { url, token } = getEcotrackConfig(store);
  if (!token) return res.json({ desks: [] });
  try {
    const r = await fetch(`${url}/api/v1/get/desks`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    if (!r.ok) return res.json({ desks: [] });
    const data = await r.json();
    const list = [];
    if (data.my_desk) {
      const m = data.my_desk;
      const loc = m.location || {};
      const hours = (m.working_hours || []).map(h => `${h.days}: ${h.hours}`).join(' | ');
      list.push({
        name: m.hub_name || loc.commune || 'المكتب الرئيسي',
        codeWilaya: 16,
        wilaya: loc.wilaya || 'Alger',
        commune: loc.commune || '',
        adresse: loc.adresse || '',
        phone: loc.phone || '',
        map: loc.map || '',
        hours
      });
    }
    if (Array.isArray(data.other_desks)) {
      data.other_desks.forEach(d => {
        list.push({
          name: d.name || d.commune || 'مكتب',
          codeWilaya: Number(d.code_wilaya) || 0,
          wilaya: d.wilaya || '',
          commune: d.commune || '',
          adresse: d.adresse || '',
          phone: d.phone || d.phone2 || '',
          map: d.map || '',
          hours: ''
        });
      });
    }
    desksCache = list;
    res.json({ desks: list });
  } catch {
    res.json({ desks: [] });
  }
});

app.post('/api/track-view', (req, res) => {
  const store = readStore();
  const today = new Date().toISOString().slice(0, 10);
  if (!store.dailyViews[today]) {
    store.dailyViews[today] = { views: 0, visitors: [], sources: { meta: 0, tiktok: 0, direct: 0 } };
  }
  if (!store.dailyViews[today].sources || typeof store.dailyViews[today].sources !== 'object') {
    store.dailyViews[today].sources = { meta: 0, tiktok: 0, direct: 0 };
  }
  store.dailyViews[today].views += 1;
  const rawSrc = String(req.body?.source || '').trim().toLowerCase();
  const ref = String(req.headers.referer || '').toLowerCase();
  let srcKey = 'direct';
  if (rawSrc === 'tiktok' || /tiktok\.com/.test(ref)) srcKey = 'tiktok';
  else if (rawSrc === 'meta' || rawSrc === 'facebook' || rawSrc === 'fb' || rawSrc === 'instagram' || rawSrc === 'ig' || /(facebook\.com|fb\.com|instagram\.com)/.test(ref)) srcKey = 'meta';
  store.dailyViews[today].sources[srcKey] = (store.dailyViews[today].sources[srcKey] || 0) + 1;
  const vid = String(req.body?.visitorId || req.ip || 'anon').slice(0, 40);
  if (Array.isArray(store.dailyViews[today].visitors)) {
    if (!store.dailyViews[today].visitors.includes(vid)) {
      store.dailyViews[today].visitors.push(vid);
    }
  }
  // Keep last 30 days only
  const keys = Object.keys(store.dailyViews).sort();
  if (keys.length > 30) {
    keys.slice(0, keys.length - 30).forEach(k => delete store.dailyViews[k]);
  }
  writeStore(store);
  res.json({ ok: true });
});

app.post('/api/track-behavior', (req, res) => {
  const { type, productId, productName } = req.body || {};
  const store = readStore();
  if (!store.behaviorStats || typeof store.behaviorStats !== 'object') {
    store.behaviorStats = { homeVisits: 0, scroll50: 0, scroll90: 0, productViews: {} };
  }
  if (!store.behaviorStats.productViews) store.behaviorStats.productViews = {};
  if (type === 'home') store.behaviorStats.homeVisits = (store.behaviorStats.homeVisits || 0) + 1;
  else if (type === 'scroll50') store.behaviorStats.scroll50 = (store.behaviorStats.scroll50 || 0) + 1;
  else if (type === 'scroll90') store.behaviorStats.scroll90 = (store.behaviorStats.scroll90 || 0) + 1;
  else if (type === 'product' && productId) {
    const k = String(productId);
    if (!store.behaviorStats.productViews[k]) {
      store.behaviorStats.productViews[k] = { name: String(productName || k).slice(0, 80), views: 0 };
    }
    store.behaviorStats.productViews[k].name = String(productName || store.behaviorStats.productViews[k].name).slice(0, 80);
    store.behaviorStats.productViews[k].views += 1;
  } else {
    return res.json({ ok: false });
  }
  writeStore(store);
  res.json({ ok: true });
});

app.post('/api/capi', (req, res) => {
  const { eventName, eventId, sourceUrl, customData } = req.body || {};
  if (!eventName || !eventId) return res.json({ ok: false });
  const store = readStore();
  sendCapiEvent(store, { eventName, eventId, sourceUrl, req, customData: customData || {} });
  res.json({ ok: true });
});

app.post('/api/abandoned', (req, res) => {
  const { sessionId, productId, productName, color, size, customerName, phone, wilayaName, commune } = req.body || {};
  const cleanPhone = String(phone || '').replace(/\s+/g, '');
  if (!cleanPhone && !customerName) return res.json({ ok: false });

  const store = readStore();
  const key = cleanPhone || String(sessionId || '');
  if (!key) return res.json({ ok: false });

  const existingIdx = store.abandonedCarts.findIndex(a => (cleanPhone && a.phone === cleanPhone) || (sessionId && a.sessionId === sessionId));
  const entry = {
    id: existingIdx !== -1 ? store.abandonedCarts[existingIdx].id : `ABN-${Date.now()}`,
    sessionId: String(sessionId || ''),
    updatedAt: new Date().toISOString(),
    productId: String(productId || ''),
    productName: String(productName || ''),
    color: String(color || ''),
    size: String(size || ''),
    customerName: String(customerName || '').trim(),
    phone: cleanPhone,
    wilayaName: String(wilayaName || ''),
    commune: String(commune || '')
  };

  if (existingIdx !== -1) {
    store.abandonedCarts[existingIdx] = entry;
  } else {
    store.abandonedCarts.unshift(entry);
    if (store.abandonedCarts.length > 200) store.abandonedCarts = store.abandonedCarts.slice(0, 200);
    if (cleanPhone.length >= 9) {
      sendTelegramNotification(
        store,
        `🛒 سلة متروكة جديدة!\n👤 الاسم: ${entry.customerName || '—'}\n📞 الهاتف: ${cleanPhone}\n👗 الموديل: ${entry.productName} (${entry.color} / ${entry.size})\n📍 الولاية: ${entry.wilayaName || '—'} ${entry.commune || ''}`
      );
      if (/^0[567]\d{8}$/.test(cleanPhone) && !pendingAbandonedWaTimers.has(cleanPhone)) {
        const origin = req.headers.origin || '';
        const t = setTimeout(() => {
          pendingAbandonedWaTimers.delete(cleanPhone);
          const fresh = readStore();
          const alreadyOrdered = fresh.orders.some(o => o.phone === cleanPhone && Date.now() - new Date(o.createdAt).getTime() < 2 * 3600 * 1000);
          if (alreadyOrdered) return;
          const imgUrl = resolveColorImageUrl(fresh, entry.productId, entry.color, origin);
          const caption = `السلام عليكم ${entry.customerName || ''} 🌸\nلاحظنا أنك ما كملتيش طلبك من متجر création md:\n👗 ${entry.productName}\n🎨 اللون: ${entry.color || '—'} | المقاس: ${entry.size || '—'}\n🎁 كاين عرض خاص: قطعتين بتخفيض 500 دج!\nردي علينا هنا نأكدولك الطلبية بالضمان (تفتحي قبل الدفع 🛡️)`;
          sendWhatsAppCloudImage(fresh, cleanPhone, imgUrl, caption);
        }, 15 * 60 * 1000);
        pendingAbandonedWaTimers.set(cleanPhone, t);
      }
    }
  }
  writeStore(store);
  res.json({ ok: true });
});

function getProductSizeGroups(product) {
  if (Array.isArray(product?.sizeGroups) && product.sizeGroups.length) return product.sizeGroups;
  // Najma (1798040834199) uses 3 physical size cuts: 1 (40-46), 2 (48-54), 3 (56-62)
  if (String(product?.id) === '1798040834199') {
    return [
      ['40', '42', '44', '46'],
      ['48', '50', '52', '54'],
      ['56', '58', '60', '62']
    ];
  }
  return [];
}

function validateProductStock(product, chosenColorName, chosenSize) {
  if (!product) return null;
  const colorObj = (product.colors || []).find(c => c.name === chosenColorName);
  if (colorObj) {
    if (colorObj.inStock === false || (colorObj.stock !== null && colorObj.stock !== undefined && Number(colorObj.stock) <= 0)) {
      return `عذرًا، اللون (${colorObj.name}) غير متوفر حاليًا`;
    }
  }
  const vStock = product.variantStock;
  const vKey = `${chosenColorName}|${chosenSize}`;
  if (vStock && vStock[vKey] !== null && vStock[vKey] !== undefined && vStock[vKey] !== '') {
    if (Number(vStock[vKey]) <= 0) {
      return `عذرًا، اللون (${chosenColorName}) بالمقاس (${chosenSize}) غير متوفر حاليًا`;
    }
  }
  return null;
}

function adjustProductStock(product, chosenColorName, chosenSize, delta) {
  if (!product || !delta) return;
  const colorObj = (product.colors || []).find(c => c.name === chosenColorName);
  if (colorObj && colorObj.stock !== null && colorObj.stock !== undefined) {
    colorObj.stock = Math.max(0, Number(colorObj.stock) + delta);
    colorObj.inStock = colorObj.stock > 0;
  }
  const vStock = product.variantStock;
  if (vStock) {
    const groups = getProductSizeGroups(product);
    const group = groups.find(g => g.includes(chosenSize));
    const sizesToAdjust = group || [chosenSize];
    sizesToAdjust.forEach(s => {
      const k = `${chosenColorName}|${s}`;
      if (vStock[k] !== null && vStock[k] !== undefined && vStock[k] !== '') {
        vStock[k] = Math.max(0, Number(vStock[k]) + delta);
      }
    });
  }
}

app.post('/api/orders', (req, res) => {
  const { productId, customerName, phone, wilayaCode, commune, deliveryType, address, color, size, quantity, attribution } = req.body;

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
  const chosenColorName = String(color || (product.colors[0]?.name || '')).trim();
  const chosenSize = String(size || (product.sizes[0] || '')).trim();
  const stockErr = validateProductStock(product, chosenColorName, chosenSize);
  if (stockErr) return res.status(400).json({ error: stockErr });
  const type = deliveryType === 'office' ? 'office' : 'home';
  const shippingFee = type === 'office' ? Number(wilaya.officePrice) : Number(wilaya.homePrice);
  const unitPrice = Number(product.price);
  const bundleDiscount = qty >= 2 ? 500 * Math.floor(qty / 2) : 0;
  const totalPrice = Math.max(0, unitPrice * qty - bundleDiscount) + shippingFee;

  const nextNum = (store.lastOrderNumber || 1000) + 1;
  store.lastOrderNumber = nextNum;

  const rawAttr = attribution && typeof attribution === 'object' ? attribution : {};
  const cleanStr = (v, max = 120) => String(v || '').trim().slice(0, max);
  const utmSource = cleanStr(rawAttr.utm_source, 60).toLowerCase();
  const fbclid = cleanStr(rawAttr.fbclid, 120);
  const ttclid = cleanStr(rawAttr.ttclid, 120);
  const referrer = cleanStr(rawAttr.referrer || req.headers.referer, 200);
  let attrSource = cleanStr(rawAttr.source, 60).toLowerCase();
  if (!attrSource || attrSource === 'direct') {
    if (utmSource) attrSource = utmSource;
    else if (ttclid || /tiktok\.com/i.test(referrer)) attrSource = 'tiktok';
    else if (fbclid || /(facebook\.com|fb\.com|instagram\.com|l\.instagram\.com|lm\.facebook\.com)/i.test(referrer)) attrSource = 'meta';
    else attrSource = 'direct';
  }
  const cleanAttr = {
    source: attrSource,
    utm_source: utmSource,
    utm_medium: cleanStr(rawAttr.utm_medium, 60),
    utm_campaign: cleanStr(rawAttr.utm_campaign, 120),
    utm_content: cleanStr(rawAttr.utm_content, 120),
    fbclid,
    ttclid,
    referrer,
    landingPath: cleanStr(rawAttr.landingPath, 200)
  };

  const order = {
    id: `CMD-${nextNum}`,
    createdAt: new Date().toISOString(),
    status: 'pending',
    productId: product.id,
    productName: product.name,
    unitPrice,
    bundleDiscount,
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
    notes: '',
    attribution: cleanAttr
  };

  store.orders.unshift(order);
  store.abandonedCarts = store.abandonedCarts.filter(a => a.phone !== cleanPhone);
  if (pendingAbandonedWaTimers.has(cleanPhone)) {
    clearTimeout(pendingAbandonedWaTimers.get(cleanPhone));
    pendingAbandonedWaTimers.delete(cleanPhone);
  }
  writeStore(store);

  const sourceLabel = cleanAttr.source === 'tiktok'
    ? `🎵 TikTok${cleanAttr.utm_campaign ? ` (${cleanAttr.utm_campaign}${cleanAttr.utm_content ? ' / ' + cleanAttr.utm_content : ''})` : ''}`
    : (cleanAttr.source === 'meta' || cleanAttr.source === 'facebook' || cleanAttr.source === 'fb' || cleanAttr.source === 'instagram' || cleanAttr.source === 'ig')
      ? `📘 Meta${cleanAttr.utm_campaign ? ` (${cleanAttr.utm_campaign}${cleanAttr.utm_content ? ' / ' + cleanAttr.utm_content : ''})` : ''}`
      : cleanAttr.source && cleanAttr.source !== 'direct'
        ? `🔗 ${cleanAttr.source}${cleanAttr.utm_campaign ? ` (${cleanAttr.utm_campaign})` : ''}`
        : '🌐 مباشر';

  sendTelegramNotification(
    store,
    `🎉 طلبية جديدة (${order.id})!\n👤 الزبون: ${order.customerName}\n📞 الهاتف: ${order.phone}\n📍 الولاية: ${order.wilayaName} - ${order.commune}\n🚚 التوصيل: ${order.deliveryType === 'office' ? 'للمكتب' : 'للمنزل'}\n👗 المنتج: ${order.productName} (${order.color} / ${order.size}) × ${order.quantity}\n💰 المجموع: ${order.totalPrice} دج\n📣 المصدر: ${sourceLabel}`
  );

  const orderImgUrl = resolveColorImageUrl(store, order.productId, order.color, req.headers.origin || '');
  const orderWaText = `السلام عليكم ${order.customerName} 🌸\nوصلتنا طلبيتك من متجر création md (${order.id}):\n👗 ${order.productName}\n🎨 اللون: ${order.color} | المقاس: ${order.size} × ${order.quantity}\n📍 الولاية: ${order.wilayaName} - ${order.commune}\n💰 المجموع مع التوصيل: ${order.totalPrice} دج\n🛡️ البيع بالضمان: تفتحي الطرد وتتاكدي من الجودة قبل ما تخلصي!\nردي بـ «نعم» لتأكيد الشحن اليوم ✅`;
  sendWhatsAppCloudImage(store, order.phone, orderImgUrl, orderWaText);

  sendCapiEvent(store, {
    eventName: 'Purchase',
    eventId: order.id,
    sourceUrl: req.headers.referer || '',
    req,
    userData: { phone: order.phone, name: order.customerName, wilaya: order.wilayaName },
    customData: {
      content_ids: [order.productId],
      content_name: order.productName,
      content_type: 'product',
      num_items: order.quantity,
      value: order.totalPrice,
      currency: 'DZD'
    }
  });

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

function getFinanceState(store) {
  if (!store.finance || typeof store.finance !== 'object') {
    store.finance = {};
  }
  const f = store.finance;
  if (f.usdToDzdRate === undefined || f.usdToDzdRate === null || f.usdToDzdRate === '') f.usdToDzdRate = 300;
  if (f.madToDzdRate === undefined || f.madToDzdRate === null || f.madToDzdRate === '') f.madToDzdRate = 25;
  if (f.returnFeeDzd === undefined || f.returnFeeDzd === null || f.returnFeeDzd === '') f.returnFeeDzd = 0;
  if (!f.metaAdAccountIds) f.metaAdAccountIds = '1158519440343721,598301992643415';
  if (!f.tiktokAdAccountId) f.tiktokAdAccountId = '7706177829976866817';
  if (!f.productCosts || typeof f.productCosts !== 'object') f.productCosts = {};
  if (!f.dailyAdSpend || typeof f.dailyAdSpend !== 'object') f.dailyAdSpend = {};
  if (!Array.isArray(f.externalOrders)) f.externalOrders = [];
  return f;
}

function matchProductByText(products, text) {
  const s = String(text || '').toLowerCase();
  if (!s) return null;
  const rules = [
    { kw: /نجم|nejma|najma/, match: p => /نجم/.test(p.name) },
    { kw: /يناير|yennayer|yanayar|yenayer/, match: p => /يناير/.test(p.name) },
    { kw: /طرز|استراس|strass|estras|tarz/, match: p => /طرز/.test(p.name) },
    { kw: /sahra|سهر|ساهرا/, match: p => /sahra/i.test(p.name) },
    { kw: /evas|ايفاز|évas|manche/, match: p => /evas/i.test(p.name) }
  ];
  for (const r of rules) {
    if (r.kw.test(s)) {
      const found = products.find(r.match);
      if (found) return found;
    }
  }
  return products.find(p => s.includes(String(p.name || '').toLowerCase())) || null;
}

function classifyEcotrackStatus(raw) {
  const s = String(raw || '').toLowerCase();
  if (/livr[eé]|deliver|encaiss|pay[eé]|valide.*livr|تم التسليم|مستلم/.test(s) && !/echou|échou|non[\s_]*livr|tentat|retour/.test(s)) {
    return 'delivered';
  }
  if (/retour|return|echou|échou|refus|annul|رتور|إرجاع|ملغ/.test(s)) {
    return 'returned';
  }
  if (/expedi|expédi|cours|route|transit|station|dispatch|pret|prêt|vers[\s_]*hub|en[\s_]*livr|في الطريق|التوصيل/.test(s)) {
    return 'shipped';
  }
  return '';
}

app.get('/api/admin/data', requireAdmin, (req, res) => {
  const store = readStore();
  const eco = getEcotrackConfig(store);
  const tg = getTelegramConfig(store);
  const fin = getFinanceState(store);
  const viewsChart = Object.keys(store.dailyViews).sort().map(date => ({
    date,
    views: store.dailyViews[date].views || 0,
    visitors: Array.isArray(store.dailyViews[date].visitors) ? store.dailyViews[date].visitors.length : (Number(store.dailyViews[date].visitors) || 0),
    sources: store.dailyViews[date].sources || { meta: 0, tiktok: 0, direct: 0 }
  }));
  const metaAdsTokenConfigured = Boolean((process.env.META_ADS_TOKEN || fin.metaAdsToken || '').trim());
  const tiktokAdsTokenConfigured = Boolean((process.env.TIKTOK_ADS_TOKEN || fin.tiktokAdsToken || '').trim());
  res.json({
    settings: {
      ...store.settings,
      adminPassword: '',
      ecotrackUrl: eco.url,
      ecotrackConfigured: Boolean(eco.token),
      telegramChatId: tg.chatId,
      telegramConfigured: Boolean(tg.botToken && tg.chatId)
    },
    finance: {
      usdToDzdRate: Number(fin.usdToDzdRate) || 300,
      madToDzdRate: Number(fin.madToDzdRate) || 25,
      returnFeeDzd: Number(fin.returnFeeDzd) || 0,
      metaAdAccountIds: fin.metaAdAccountIds,
      metaAdsTokenConfigured,
      tiktokAdAccountId: fin.tiktokAdAccountId || '7706177829976866817',
      tiktokAdsTokenConfigured,
      productCosts: fin.productCosts,
      dailyAdSpend: fin.dailyAdSpend,
      externalOrders: fin.externalOrders || [],
      lastEcotrackSync: fin.lastEcotrackSync || null,
      lastMetaSync: fin.lastMetaSync || null,
      lastTikTokSync: fin.lastTikTokSync || null
    },
    products: store.products,
    orders: store.orders,
    abandonedCarts: store.abandonedCarts,
    viewsChart,
    behaviorStats: store.behaviorStats || { homeVisits: 0, scroll50: 0, scroll90: 0, productViews: {} },
    wilayas: store.wilayas
  });
});

app.put('/api/admin/finance/settings', requireAdmin, (req, res) => {
  const store = readStore();
  const fin = getFinanceState(store);
  const b = req.body || {};
  if (b.usdToDzdRate !== undefined) fin.usdToDzdRate = Math.max(1, Number(b.usdToDzdRate) || 300);
  if (b.madToDzdRate !== undefined) fin.madToDzdRate = Math.max(1, Number(b.madToDzdRate) || 25);
  if (b.returnFeeDzd !== undefined) fin.returnFeeDzd = Math.max(0, Number(b.returnFeeDzd) || 0);
  if (b.metaAdAccountIds !== undefined) fin.metaAdAccountIds = String(b.metaAdAccountIds).trim();
  if (b.metaAdsToken !== undefined && String(b.metaAdsToken).trim() !== '') {
    fin.metaAdsToken = String(b.metaAdsToken).trim();
  }
  if (b.tiktokAdAccountId !== undefined) fin.tiktokAdAccountId = String(b.tiktokAdAccountId).trim();
  if (b.tiktokAdsToken !== undefined && String(b.tiktokAdsToken).trim() !== '') {
    fin.tiktokAdsToken = String(b.tiktokAdsToken).trim();
  }
  if (b.productCosts && typeof b.productCosts === 'object') {
    const cleaned = {};
    Object.keys(b.productCosts).forEach(k => {
      cleaned[k] = Math.max(0, Number(b.productCosts[k]) || 0);
    });
    fin.productCosts = cleaned;
  }
  writeStore(store);
  res.json({ success: true });
});

app.post('/api/admin/finance/ad-spend', requireAdmin, (req, res) => {
  const store = readStore();
  const fin = getFinanceState(store);
  const date = String(req.body?.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'يرجى اختيار تاريخ صحيح (YYYY-MM-DD)' });
  }
  const prev = fin.dailyAdSpend[date] || {};
  const usd = req.body?.usd !== undefined && req.body?.usd !== '' ? Math.max(0, Number(req.body.usd) || 0) : (Number(prev.usd) || 0);
  const tiktokMad = req.body?.tiktokMad !== undefined && req.body?.tiktokMad !== '' ? Math.max(0, Number(req.body.tiktokMad) || 0) : (Number(prev.tiktokMad) || 0);
  const note = req.body?.note !== undefined ? String(req.body.note).trim() : (prev.note || '');
  fin.dailyAdSpend[date] = {
    usd,
    tiktokMad,
    source: prev.source === 'meta' ? 'meta+manual' : 'manual',
    note,
    accounts: prev.accounts || {}
  };
  writeStore(store);
  res.json({ success: true, entry: fin.dailyAdSpend[date] });
});

app.delete('/api/admin/finance/ad-spend/:date', requireAdmin, (req, res) => {
  const store = readStore();
  const fin = getFinanceState(store);
  delete fin.dailyAdSpend[req.params.date];
  writeStore(store);
  res.json({ success: true });
});

app.post('/api/admin/ecotrack/sync', requireAdmin, async (req, res) => {
  const store = readStore();
  const fin = getFinanceState(store);
  const { url, token } = getEcotrackConfig(store);
  if (!token) {
    return res.status(400).json({ error: 'يرجى إضافة Ecotrack API Token أولاً' });
  }

  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const trackedOrders = store.orders.filter(o => o.tracking && o.tracking !== 'تم الإرسال');
  let fetchedMap = new Map();
  let refMap = new Map();

  try {
    // Try bulk paginated GET /api/v1/get/orders first (up to 5 pages)
    for (let page = 1; page <= 5; page++) {
      const r = await fetch(`${url}/api/v1/get/orders?page=${page}`, { headers });
      if (!r.ok) break;
      const d = await r.json().catch(() => null);
      const list = Array.isArray(d?.data) ? d.data : (Array.isArray(d?.orders) ? d.orders : (Array.isArray(d) ? d : []));
      if (!list.length) break;
      list.forEach(item => {
        const trk = item.tracking || item.tracking_code || item.code_suivi;
        const ref = item.reference || item.order_id;
        const st = item.status || item.etat || item.statut || item.last_status || item.activity || '';
        const entry = { tracking: trk, reference: ref, status: String(st || ''), raw: item };
        if (trk) fetchedMap.set(String(trk), entry);
        if (ref) refMap.set(String(ref), entry);
      });
      if (d?.last_page && page >= Number(d.last_page)) break;
      if (list.length < 10) break;
    }
  } catch (err) {
    console.error('Ecotrack bulk sync error:', err.message);
  }

  let updated = 0;
  let deliveredCount = 0;
  let returnedCount = 0;
  let checked = 0;
  const matchedTrackings = new Set();
  const matchedRefs = new Set();

  function extractDeliveredDate(info, fallbackIso) {
    if (!info || typeof info !== 'object') return fallbackIso || '';
    const hist = info.activity || info.history || info.data?.activity || info.data?.history || [];
    if (Array.isArray(hist)) {
      const matches = hist.filter(ev => classifyEcotrackStatus(ev.status || ev.event || ev.etat || ev.statut || ev.libelle || '') === 'delivered');
      if (matches.length) {
        const dtRaw = matches[matches.length - 1].date || matches[matches.length - 1].created_at || matches[matches.length - 1].timestamp || matches[0].date || '';
        const m = String(dtRaw).match(/(\d{4}-\d{2}-\d{2})/);
        if (m) return `${m[1]}T12:00:00.000Z`;
      }
    }
    const direct = info.date_livraison || info.delivered_at || info.last_updated_at || info.updated_at || info.data?.date_livraison || info.data?.updated_at || '';
    const md = String(direct).match(/(\d{4}-\d{2}-\d{2})/);
    if (md) return `${md[1]}T12:00:00.000Z`;
    return fallbackIso || '';
  }

  async function fetchRealDeliveredDate(tracking, fallbackIso) {
    if (!tracking || tracking === 'تم الإرسال') return fallbackIso || '';
    try {
      const r = await fetch(`${url}/api/v1/get/tracking/info?tracking=${encodeURIComponent(tracking)}`, { headers });
      if (r.ok) {
        const d = await r.json().catch(() => null);
        const dt = extractDeliveredDate(d, '');
        if (dt) return dt;
      }
    } catch {}
    return fallbackIso || '';
  }

  for (const order of store.orders) {
    let remote = (order.tracking && fetchedMap.get(String(order.tracking))) || refMap.get(String(order.id));
    if (!remote && order.tracking && order.tracking !== 'تم الإرسال') {
      try {
        const r = await fetch(`${url}/api/v1/get/tracking/info?tracking=${encodeURIComponent(order.tracking)}`, { headers });
        if (r.ok) {
          const d = await r.json().catch(() => null);
          const hist = d?.activity || d?.history || d?.data?.activity || [];
          const lastEv = Array.isArray(hist) && hist.length ? (hist[hist.length - 1]?.status || hist[hist.length - 1]?.event || hist[0]?.status || '') : '';
          const st = d?.status || d?.etat || d?.statut || d?.data?.status || lastEv || '';
          if (st) remote = { tracking: order.tracking, status: String(st), raw: d };
        }
      } catch {}
    }
    if (!remote) continue;
    if (remote.tracking) matchedTrackings.add(String(remote.tracking));
    if (remote.reference) matchedRefs.add(String(remote.reference));
    checked++;
    if (remote.tracking && (!order.tracking || order.tracking === 'تم الإرسال')) {
      order.tracking = String(remote.tracking);
    }
    order.ecotrackStatus = remote.status;
    const mapped = classifyEcotrackStatus(remote.status);
    if (mapped === 'delivered') {
      if (order.status !== 'delivered') {
        order.status = 'delivered';
        updated++;
      }
      if (!order.ecotrackDeliveredAt) {
        const fromRaw = extractDeliveredDate(remote.raw, '');
        const realDt = await fetchRealDeliveredDate(order.tracking, fromRaw || order.deliveredAt || order.createdAt);
        if (realDt) {
          order.ecotrackDeliveredAt = realDt;
          order.deliveredAt = realDt;
        }
      }
      order.ecotrackReturned = false;
      deliveredCount++;
    } else if (mapped === 'returned') {
      if (order.status !== 'cancelled' || !order.ecotrackReturned) {
        order.status = 'cancelled';
        order.ecotrackReturned = true;
        updated++;
      }
      const isRetourPret = /retour[\s_]*(pr[eê]t|remis|recup|récup|vendeur)|pr[eê]t[\s_]*pour[\s_]*retour/i.test(String(remote.status || ''));
      if (isRetourPret && order.stockDeducted && !order.returnRestockedAt) {
        const prod = store.products.find(p => String(p.id) === String(order.productId));
        adjustProductStock(prod, order.color, order.size, Number(order.quantity) || 1);
        order.stockDeducted = false;
        order.returnRestockedAt = new Date().toISOString();
      }
      returnedCount++;
    } else if (mapped === 'shipped' && (order.status === 'pending' || order.status === 'confirmed')) {
      order.status = 'shipped';
      updated++;
    }
  }

  // Import unmatched remote Ecotrack orders (e.g. older dzbuild orders) into fin.externalOrders
  const prevExtMap = new Map((fin.externalOrders || []).map(x => [String(x.tracking), x]));
  const externalOrders = [];
  for (const [trk, entry] of fetchedMap.entries()) {
    if (matchedTrackings.has(trk) || (entry.reference && matchedRefs.has(String(entry.reference)))) continue;
    const raw = entry.raw || {};
    const wCode = Number(raw.wilaya_id || raw.code_wilaya || raw.wilaya_code || 0);
    const wilaya = store.wilayas.find(w => Number(w.code) === wCode);
    const isDesk = Number(raw.stop_desk || raw.type_livraison || 0) === 1;
    const totalPrice = Number(raw.montant || raw.total || raw.price || 0);
    const rawShip = Number(raw.tarif_prestation || raw.tarif || raw.shipping_fee || raw.frais_livraison || 0);
    const shippingFee = rawShip > 0 ? rawShip : (wilaya ? (isDesk ? Number(wilaya.officePrice) : Number(wilaya.homePrice)) : 0);
    const rawProd = String(raw.produit || raw.products || raw.remarque || raw.article || raw.reference || 'طلب خارجي').trim();
    const matchedProd = matchProductByText(store.products, `${rawProd} ${raw.remarque || ''}`);
    const qty = Math.max(1, Number(raw.quantite || raw.quantity || raw.qty || 1));
    const mapped = classifyEcotrackStatus(entry.status);
    const createdAtRaw = raw.created_at || raw.date_creation || raw.date || '';
    const dateStr = createdAtRaw ? String(createdAtRaw).slice(0, 10) : '';
    const prevExt = prevExtMap.get(trk);
    let ecotrackDeliveredAt = prevExt?.ecotrackDeliveredAt || '';
    if (mapped === 'delivered' && !ecotrackDeliveredAt) {
      const fromRaw = extractDeliveredDate(raw, '');
      ecotrackDeliveredAt = await fetchRealDeliveredDate(trk, fromRaw || (dateStr ? `${dateStr}T12:00:00.000Z` : ''));
    }

    externalOrders.push({
      id: String(entry.reference || trk),
      tracking: trk,
      createdAt: dateStr ? `${dateStr}T12:00:00.000Z` : new Date().toISOString(),
      deliveredAt: ecotrackDeliveredAt || undefined,
      ecotrackDeliveredAt: ecotrackDeliveredAt || undefined,
      status: mapped === 'delivered' ? 'delivered' : (mapped === 'returned' ? 'cancelled' : (mapped === 'shipped' ? 'shipped' : 'pending')),
      ecotrackStatus: entry.status,
      ecotrackReturned: mapped === 'returned',
      customerName: String(raw.client || raw.nom_client || raw.name || '—').trim(),
      phone: String(raw.telephone || raw.phone || '').trim(),
      wilayaCode: wCode,
      wilayaName: wilaya ? wilaya.name : String(raw.wilaya || raw.commune || '—'),
      commune: String(raw.commune || '').trim(),
      deliveryType: isDesk ? 'office' : 'home',
      productId: matchedProd ? matchedProd.id : '',
      productName: rawProd || (matchedProd ? matchedProd.name : 'dzbuild'),
      matchedProductName: matchedProd ? matchedProd.name : '',
      quantity: qty,
      shippingFee,
      totalPrice,
      external: true,
      rawKeys: Object.keys(raw).slice(0, 20)
    });
  }
  fin.externalOrders = externalOrders;

  fin.lastEcotrackSync = new Date().toISOString();
  writeStore(store);
  res.json({
    success: true,
    checked,
    updated,
    delivered: deliveredCount,
    returned: returnedCount,
    externalCount: externalOrders.length,
    externalDelivered: externalOrders.filter(x => x.status === 'delivered').length,
    externalReturned: externalOrders.filter(x => x.ecotrackReturned).length,
    totalRemote: fetchedMap.size,
    trackedLocal: trackedOrders.length,
    lastEcotrackSync: fin.lastEcotrackSync
  });
});

app.post('/api/admin/finance/sync-meta', requireAdmin, async (req, res) => {
  const store = readStore();
  const fin = getFinanceState(store);
  const token = (process.env.META_ADS_TOKEN || fin.metaAdsToken || '').trim();
  if (!token) {
    return res.status(400).json({
      error: 'يرجى إضافة Meta Ads Token (بصلاحية ads_read) في إعدادات الحسابات المالية أو في Render كمتغير META_ADS_TOKEN. يمكنك في نفس الوقت إدخال الصرف اليومي يدوياً أدناه.'
    });
  }

  const accountIds = String(fin.metaAdAccountIds || '1158519440343721,598301992643415')
    .split(',')
    .map(x => x.trim().replace(/^act_/, ''))
    .filter(Boolean);

  const todayDz = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
  const sinceDate = new Date(`${todayDz}T12:00:00Z`);
  sinceDate.setUTCDate(sinceDate.getUTCDate() - 30);
  const sinceDz = sinceDate.toISOString().slice(0, 10);
  const timeRange = encodeURIComponent(JSON.stringify({ since: sinceDz, until: todayDz }));

  const dateMap = {};
  const accountTotals = {};
  const errors = [];

  for (const accId of accountIds) {
    try {
      const apiUrl = `https://graph.facebook.com/v21.0/act_${accId}/insights?fields=spend,account_name,date_start&time_increment=1&time_range=${timeRange}&limit=60&access_token=${encodeURIComponent(token)}`;
      const r = await fetch(apiUrl);
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) {
        errors.push(`act_${accId}: ${d.error?.message || r.status}`);
        continue;
      }
      const rows = Array.isArray(d.data) ? d.data : [];
      accountTotals[accId] = { name: rows[0]?.account_name || accId, totalUsd: 0, days: rows.length };
      rows.forEach(row => {
        const dt = row.date_start;
        const spend = Number(row.spend) || 0;
        if (!dt) return;
        if (!dateMap[dt]) dateMap[dt] = { usd: 0, source: 'meta', accounts: {} };
        dateMap[dt].accounts[accId] = Number(spend.toFixed(2));
        dateMap[dt].usd = Number((dateMap[dt].usd + spend).toFixed(2));
        accountTotals[accId].totalUsd = Number((accountTotals[accId].totalUsd + spend).toFixed(2));
      });
    } catch (err) {
      errors.push(`act_${accId}: ${err.message}`);
    }
  }

  const dates = Object.keys(dateMap);
  if (!dates.length && errors.length) {
    return res.status(400).json({ error: `تعذر جلب البيانات من Meta: ${errors.join(' | ')}` });
  }

  dates.forEach(dt => {
    const prev = fin.dailyAdSpend[dt] || {};
    fin.dailyAdSpend[dt] = {
      ...dateMap[dt],
      tiktokMad: Number(prev.tiktokMad) || 0,
      note: prev.note || ''
    };
  });
  fin.lastMetaSync = new Date().toISOString();
  writeStore(store);

  res.json({
    success: true,
    daysSynced: dates.length,
    accounts: accountTotals,
    errors,
    lastMetaSync: fin.lastMetaSync
  });
});

app.post('/api/admin/finance/sync-tiktok', requireAdmin, async (req, res) => {
  const store = readStore();
  const fin = getFinanceState(store);
  const token = (process.env.TIKTOK_ADS_TOKEN || fin.tiktokAdsToken || '').trim();
  const advId = String(fin.tiktokAdAccountId || '7706177829976866817').trim();
  if (!token) {
    return res.status(400).json({
      error: 'يرجى إضافة TikTok Ads Token في إعدادات الحسابات المالية أو في Render كمتغير TIKTOK_ADS_TOKEN.'
    });
  }

  const todayDz = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
  const sinceDate = new Date(`${todayDz}T12:00:00Z`);
  sinceDate.setUTCDate(sinceDate.getUTCDate() - 30);
  const sinceDz = sinceDate.toISOString().slice(0, 10);

  const params = new URLSearchParams({
    advertiser_id: advId,
    report_type: 'BASIC',
    data_level: 'AUCTION_ADVERTISER',
    dimensions: JSON.stringify(['stat_time_day']),
    metrics: JSON.stringify(['spend']),
    start_date: sinceDz,
    end_date: todayDz,
    page_size: '60'
  });

  try {
    const apiUrl = `https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?${params.toString()}`;
    const r = await fetch(apiUrl, { headers: { 'Access-Token': token } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.code !== 0) {
      return res.status(400).json({ error: `تعذر جلب البيانات من TikTok: ${d.message || r.status}` });
    }
    const rows = Array.isArray(d.data?.list) ? d.data.list : [];
    let daysSynced = 0;
    rows.forEach(row => {
      const dt = String(row.dimensions?.stat_time_day || '').slice(0, 10);
      const spend = Number(row.metrics?.spend) || 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return;
      const prev = fin.dailyAdSpend[dt] || {};
      fin.dailyAdSpend[dt] = {
        usd: Number(prev.usd) || 0,
        tiktokMad: Number(spend.toFixed(2)),
        source: prev.source === 'meta' ? 'meta+tiktok' : 'tiktok',
        note: prev.note || '',
        accounts: prev.accounts || {}
      };
      daysSynced += 1;
    });
    fin.lastTikTokSync = new Date().toISOString();
    writeStore(store);
    res.json({ success: true, daysSynced, lastTikTokSync: fin.lastTikTokSync });
  } catch (err) {
    res.status(500).json({ error: `خطأ في الاتصال بـ TikTok API: ${err.message}` });
  }
});

app.post('/api/admin/telegram/test', requireAdmin, async (req, res) => {
  const store = readStore();
  const ok = await sendTelegramNotification(store, '✅ تجربة ناجحة! إشعارات متجر création md مربوطة وتعمل بنجاح 🎉');
  if (!ok) return res.status(400).json({ error: 'تأكد من إدخال Telegram Bot Token و Chat ID بشكل صحيح وحفظ الإعدادات أولاً' });
  res.json({ success: true });
});

app.delete('/api/admin/abandoned/:id', requireAdmin, (req, res) => {
  const store = readStore();
  store.abandonedCarts = store.abandonedCarts.filter(a => a.id !== req.params.id);
  writeStore(store);
  res.json({ success: true });
});

app.post('/api/admin/abandoned/:id/convert', requireAdmin, (req, res) => {
  const store = readStore();
  const abn = store.abandonedCarts.find(a => a.id === req.params.id);
  if (!abn) return res.status(404).json({ error: 'السلة المتروكة غير موجودة' });

  const b = req.body || {};
  const customerName = String(b.customerName ?? abn.customerName ?? '').trim();
  const cleanPhone = String(b.phone ?? abn.phone ?? '').replace(/\s+/g, '');
  if (!customerName || !/^0[567]\d{8}$/.test(cleanPhone)) {
    return res.status(400).json({ error: 'يرجى التأكد من الاسم ورقم الهاتف الجزائري الصحيح (10 أرقام يبدأ بـ 05 أو 06 أو 07)' });
  }

  let wCode = Number(b.wilayaCode || 0);
  if (!wCode && abn.wilayaName) {
    const m = String(abn.wilayaName).match(/^(\d{1,2})\s*-/);
    if (m) wCode = Number(m[1]);
  }
  const wilaya = store.wilayas.find(w => Number(w.code) === wCode);
  if (!wilaya) return res.status(400).json({ error: 'يرجى اختيار الولاية' });

  const product = store.products.find(p => String(p.id) === String(b.productId || abn.productId));
  if (!product) return res.status(400).json({ error: 'المنتج غير موجود' });

  const qty = Math.max(1, Math.min(20, Number(b.quantity) || 1));
  const chosenColorName = String(b.color ?? abn.color ?? (product.colors[0]?.name || '')).trim();
  const chosenSize = String(b.size ?? abn.size ?? (product.sizes[0] || '')).trim();
  const type = b.deliveryType === 'office' ? 'office' : 'home';
  const shippingFee = type === 'office' ? Number(wilaya.officePrice) : Number(wilaya.homePrice);
  const unitPrice = Number(product.price);
  const bundleDiscount = qty >= 2 ? 500 * Math.floor(qty / 2) : 0;
  const totalPrice = Math.max(0, unitPrice * qty - bundleDiscount) + shippingFee;

  const nextNum = (store.lastOrderNumber || 1000) + 1;
  store.lastOrderNumber = nextNum;

  const order = {
    id: `CMD-${nextNum}`,
    createdAt: new Date().toISOString(),
    status: 'pending',
    productId: product.id,
    productName: product.name,
    unitPrice,
    bundleDiscount,
    color: String(b.color ?? abn.color ?? (product.colors[0]?.name || '')).trim(),
    size: String(b.size ?? abn.size ?? (product.sizes[0] || '')).trim(),
    quantity: qty,
    shippingFee,
    totalPrice,
    deliveryType: type,
    customerName,
    phone: cleanPhone,
    wilayaCode: wilaya.code,
    wilayaName: wilaya.name,
    commune: String(b.commune ?? abn.commune ?? '').trim(),
    address: String(b.address || '').trim(),
    notes: String(b.notes || 'محولة من سلة متروكة').trim()
  };

  store.orders.unshift(order);
  store.abandonedCarts = store.abandonedCarts.filter(a => a.id !== req.params.id && a.phone !== cleanPhone);
  writeStore(store);

  sendTelegramNotification(
    store,
    `✅ تم تحويل سلة متروكة إلى طلبية (${order.id})!\n👤 الزبون: ${order.customerName}\n📞 الهاتف: ${order.phone}\n📍 الولاية: ${order.wilayaName} - ${order.commune}\n👗 المنتج: ${order.productName} (${order.color} / ${order.size}) × ${order.quantity}\n💰 المجموع: ${order.totalPrice} دج`
  );

  sendCapiEvent(store, {
    eventName: 'Purchase',
    eventId: order.id,
    sourceUrl: req.headers.origin ? `${req.headers.origin}/product/${order.productId}` : '',
    req,
    userData: { phone: order.phone, name: order.customerName, wilaya: order.wilayaName },
    customData: {
      content_ids: [order.productId],
      content_name: order.productName,
      content_type: 'product',
      num_items: order.quantity,
      value: order.totalPrice,
      currency: 'DZD'
    }
  });

  res.json({ success: true, order });
});

app.post('/api/admin/orders/:id/ecotrack', requireAdmin, async (req, res) => {
  const store = readStore();
  const order = store.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'الطلب غير موجود' });

  const { url, token } = getEcotrackConfig(store);
  if (!token) {
    return res.status(400).json({ error: 'يرجى إضافة Ecotrack API Token في الإعدادات أو في متغيرات Render' });
  }

  const payload = {
    reference: order.id,
    nom_client: order.customerName,
    telephone: order.phone,
    adresse: order.address || order.commune || order.wilayaName,
    commune: order.commune || order.wilayaName,
    code_wilaya: Number(order.wilayaCode),
    montant: Number(order.totalPrice),
    remarque: `${order.productName} (${order.color} / ${order.size}) x${order.quantity}`,
    produit: `${order.productName} - ${order.color} - ${order.size}`,
    quantite: Number(order.quantity) || 1,
    type: 1,
    stop_desk: order.deliveryType === 'office' ? 1 : 0
  };

  try {
    const r = await fetch(`${url}/api/v1/create/order`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.success === false) {
      return res.status(400).json({ error: data.message || data.error || `خطأ من Ecotrack (${r.status})`, details: data });
    }
    order.tracking = data.tracking || data.data?.tracking || 'تم الإرسال';
    order.ecotrackSentAt = new Date().toISOString();
    if (order.status === 'pending') order.status = 'confirmed';
    if (!order.stockDeducted) {
      const prod = store.products.find(p => String(p.id) === String(order.productId));
      adjustProductStock(prod, order.color, order.size, -(Number(order.quantity) || 1));
      order.stockDeducted = true;
    }
    writeStore(store);
    res.json({ success: true, tracking: order.tracking, order });
  } catch (err) {
    res.status(500).json({ error: `تعذر الاتصال بـ Ecotrack: ${err.message}` });
  }
});

app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const store = readStore();
  const order = store.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'الطلب غير موجود' });
  const b = req.body || {};

  if (b.customerName !== undefined) {
    const name = String(b.customerName).trim();
    if (!name) return res.status(400).json({ error: 'يرجى إدخال اسم الزبون' });
    order.customerName = name;
  }
  if (b.phone !== undefined) {
    const cleanPhone = String(b.phone).replace(/\s+/g, '');
    if (!/^0[567]\d{8}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'رقم الهاتف الجزائري غير صالح (10 أرقام يبدأ بـ 05 أو 06 أو 07)' });
    }
    order.phone = cleanPhone;
  }
  if (b.wilayaCode !== undefined) {
    const wilaya = store.wilayas.find(w => Number(w.code) === Number(b.wilayaCode));
    if (!wilaya) return res.status(400).json({ error: 'الولاية غير صالحة' });
    order.wilayaCode = wilaya.code;
    order.wilayaName = wilaya.name;
  }
  if (b.commune !== undefined) order.commune = String(b.commune).trim();
  if (b.deliveryType !== undefined) order.deliveryType = b.deliveryType === 'office' ? 'office' : 'home';
  if (b.address !== undefined) order.address = String(b.address).trim();
  if (b.productId !== undefined) {
    const prod = store.products.find(p => String(p.id) === String(b.productId));
    if (prod) {
      order.productId = prod.id;
      order.productName = prod.name;
      if (b.unitPrice === undefined) order.unitPrice = Number(prod.price) || 0;
    }
  }
  if (b.productName !== undefined && !b.productId) order.productName = String(b.productName).trim();
  if (b.color !== undefined) order.color = String(b.color).trim();
  if (b.size !== undefined) order.size = String(b.size).trim();
  if (b.quantity !== undefined) order.quantity = Math.max(1, Math.min(50, Number(b.quantity) || 1));
  if (b.unitPrice !== undefined) order.unitPrice = Math.max(0, Number(b.unitPrice) || 0);
  if (b.shippingFee !== undefined) order.shippingFee = Math.max(0, Number(b.shippingFee) || 0);
  if (b.totalPrice !== undefined && b.totalPrice !== '' && b.totalPrice !== null) {
    order.totalPrice = Math.max(0, Number(b.totalPrice) || 0);
  } else if (b.quantity !== undefined || b.unitPrice !== undefined || b.shippingFee !== undefined || b.productId !== undefined) {
    order.totalPrice = (Number(order.unitPrice) || 0) * (Number(order.quantity) || 1) + (Number(order.shippingFee) || 0);
  }
  if (b.status) {
    order.status = b.status;
    const prod = store.products.find(p => String(p.id) === String(order.productId));
    if (['confirmed', 'shipped', 'delivered'].includes(b.status) && !order.stockDeducted) {
      adjustProductStock(prod, order.color, order.size, -(Number(order.quantity) || 1));
      order.stockDeducted = true;
    } else if (b.status === 'cancelled' && order.stockDeducted) {
      adjustProductStock(prod, order.color, order.size, Number(order.quantity) || 1);
      order.stockDeducted = false;
    }
  }
  if (b.notes !== undefined) order.notes = String(b.notes);
  writeStore(store);
  res.json({ success: true, order });
});

app.delete('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const store = readStore();
  const order = store.orders.find(o => o.id === req.params.id);
  if (order && order.stockDeducted) {
    const prod = store.products.find(p => String(p.id) === String(order.productId));
    adjustProductStock(prod, order.color, order.size, Number(order.quantity) || 1);
  }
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
    colors: Array.isArray(p.colors) ? p.colors : [],
    variantStock: p.variantStock && typeof p.variantStock === 'object' ? p.variantStock : {}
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
    colors: p.colors !== undefined ? p.colors : store.products[idx].colors,
    variantStock: p.variantStock !== undefined ? p.variantStock : (store.products[idx].variantStock || {})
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

app.post('/api/admin/products/:id/move-top', requireAdmin, (req, res) => {
  const store = readStore();
  const idx = store.products.findIndex(p => String(p.id) === String(req.params.id));
  if (idx === -1) return res.status(404).json({ error: 'المنتج غير موجود' });
  const [item] = store.products.splice(idx, 1);
  store.products.unshift(item);
  writeStore(store);
  res.json({ success: true, products: store.products });
});

app.post('/api/admin/upload', requireAdmin, upload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'لم يتم اختيار صورة' });
  const mime = String(req.file.mimetype || 'image/jpeg').startsWith('image/') ? req.file.mimetype : 'image/jpeg';
  const extMap = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
  const ext = extMap[mime] || path.extname(req.file.originalname || '.jpg').toLowerCase() || '.jpg';
  const imgId = `prod_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  if (pgPool) {
    try {
      await pgPool.query(
        'INSERT INTO uploaded_images (id, mime, data) VALUES ($1, $2, $3)',
        [imgId, mime, req.file.buffer]
      );
      return res.json({ url: `/api/images/${imgId}`, id: imgId, persistent: true });
    } catch (err) {
      console.error('PG image upload error:', err.message);
      return res.status(500).json({ error: 'تعذر حفظ الصورة في قاعدة البيانات' });
    }
  }

  try {
    const filename = `${imgId}${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), req.file.buffer);
    return res.json({ url: `/uploads/${filename}`, id: imgId, persistent: false });
  } catch (err) {
    return res.status(500).json({ error: 'تعذر حفظ الصورة على الخادم' });
  }
});

app.get('/api/images/:id', async (req, res) => {
  const id = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!id) return res.status(404).end();
  if (pgPool) {
    try {
      const r = await pgPool.query('SELECT mime, data FROM uploaded_images WHERE id = $1', [id]);
      if (r.rows.length) {
        res.setHeader('Content-Type', r.rows[0].mime);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return res.send(r.rows[0].data);
      }
    } catch (err) {
      console.error('PG image read error:', err.message);
    }
  }
  return res.status(404).end();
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

app.post('/api/admin/wilayas/sync-ecotrack', requireAdmin, async (req, res) => {
  const store = readStore();
  const { url, token } = getEcotrackConfig(store);
  if (!token) return res.status(400).json({ error: 'يرجى ضبط Ecotrack Token أولاً' });
  try {
    const r = await fetch(`${url}/api/v1/get/fees`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    if (!r.ok) return res.status(400).json({ error: `فشل جلب الأسعار (${r.status})` });
    const data = await r.json();
    const fees = Array.isArray(data.livraison) ? data.livraison : [];
    fees.forEach(f => {
      const w = store.wilayas.find(x => x.code === Number(f.wilaya_id));
      if (w) {
        if (f.tarif !== undefined && f.tarif !== null) w.homePrice = Number(f.tarif);
        if (f.tarif_stopdesk !== undefined && f.tarif_stopdesk !== null) w.officePrice = Number(f.tarif_stopdesk);
      }
    });
    writeStore(store);
    res.json({ success: true, wilayas: store.wilayas });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const store = readStore();
  const s = req.body;
  const fields = ['storeName', 'heroTitle', 'heroSubtitle', 'guaranteeBadge', 'phone', 'whatsapp', 'facebookUrl', 'instagramUrl', 'metaPixelId', 'tiktokPixelId', 'promoBanner', 'ecotrackUrl', 'telegramChatId'];
  fields.forEach(f => {
    if (s[f] !== undefined) store.settings[f] = String(s[f]).trim();
  });
  if (s.ecotrackToken && String(s.ecotrackToken).trim()) {
    store.settings.ecotrackToken = String(s.ecotrackToken).trim();
  }
  if (s.telegramBotToken && String(s.telegramBotToken).trim()) {
    store.settings.telegramBotToken = String(s.telegramBotToken).trim();
  }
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

initDatabase().finally(() => {
  app.listen(PORT, () => {
    readStore(); // ensure seeded
    console.log(`création md store running at http://localhost:${PORT}`);
  });
});
