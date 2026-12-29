let ADMIN_DATA = null;
let ACTIVE_TAB = 'orders';
let pollTimer = null;
let lastKnownOrderId = null;
let lastKnownAbandonedId = null;
let audioCtx = null;

function playChime(isOrder = true) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const notes = isOrder ? [587.33, 880, 1174.66] : [523.25, 659.25];
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.18, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.35);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.36);
    });
  } catch {}
}

function showLiveToast(title, body) {
  const toast = document.getElementById('liveToast');
  if (toast) {
    toast.innerHTML = `<div>${title}</div><div style="font-size:12px;font-weight:400;margin-top:3px;">${body}</div>`;
    toast.style.display = 'block';
    setTimeout(() => { toast.style.display = 'none'; }, 7000);
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, icon: '/icon-192.png' });
    } catch {}
  }
}

function updateNotifBtnState() {
  const btn = document.getElementById('enableNotifBtn');
  if (!btn || !('Notification' in window)) return;
  btn.style.display = 'inline-block';
  if (Notification.permission === 'granted') {
    btn.textContent = '🔔 الإشعارات مفعّلة ✅';
    btn.style.background = 'rgba(255,255,255,0.2)';
  } else {
    btn.textContent = '🔔 تفعيل الإشعارات';
    btn.style.background = '#15803d';
  }
}

document.getElementById('enableNotifBtn')?.addEventListener('click', async () => {
  playChime(true);
  if ('Notification' in window && Notification.permission !== 'granted') {
    await Notification.requestPermission();
  }
  updateNotifBtnState();
});

function startLivePolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const res = await fetch('/api/admin/data');
      if (!res.ok) return;
      const fresh = await res.json();
      const newestOrder = fresh.orders?.[0];
      const newestAbn = fresh.abandonedCarts?.[0];

      let changed = false;
      if (newestOrder && newestOrder.id !== lastKnownOrderId) {
        if (lastKnownOrderId !== null) {
          playChime(true);
          showLiveToast('🎉 طلبية جديدة!', `${newestOrder.customerName} (${newestOrder.wilayaName}) — ${newestOrder.productName} | ${newestOrder.totalPrice} دج`);
        }
        lastKnownOrderId = newestOrder.id;
        changed = true;
      }
      if (newestAbn && newestAbn.id !== lastKnownAbandonedId) {
        if (lastKnownAbandonedId !== null) {
          playChime(false);
          showLiveToast('🛒 سلة متروكة جديدة!', `${newestAbn.customerName || 'زائر'} ${newestAbn.phone || ''} — ${newestAbn.productName}`);
        }
        lastKnownAbandonedId = newestAbn.id;
        changed = true;
      }
      if (changed || (fresh.orders?.length !== ADMIN_DATA?.orders?.length) || (fresh.abandonedCarts?.length !== ADMIN_DATA?.abandonedCarts?.length)) {
        ADMIN_DATA = fresh;
        // Avoid wiping an open modal
        if (!document.querySelector('.modal-bg')) {
          renderDashboard();
        }
      }
    } catch {}
  }, 15000);
}

const ORDER_STATUSES = [
  { value: 'pending', label: 'جديد / قيد التأكيد' },
  { value: 'confirmed', label: 'مؤكدة' },
  { value: 'shipped', label: 'في التوصيل' },
  { value: 'delivered', label: 'تم التسليم' },
  { value: 'cancelled', label: 'ملغاة' }
];

async function initAdmin() {
  const res = await fetch('/api/admin/data');
  if (res.status === 401) {
    if (pollTimer) clearInterval(pollTimer);
    renderLogin();
    return;
  }
  ADMIN_DATA = await res.json();
  lastKnownOrderId = ADMIN_DATA.orders?.[0]?.id || '';
  lastKnownAbandonedId = ADMIN_DATA.abandonedCarts?.[0]?.id || '';
  document.getElementById('logoutBtn').style.display = 'inline-block';
  updateNotifBtnState();
  startLivePolling();
  renderDashboard();
}

function renderLogin(errorMsg = '') {
  document.getElementById('logoutBtn').style.display = 'none';
  document.getElementById('adminApp').innerHTML = `
    <div class="login-box">
      <h2 style="margin-bottom:8px;color:var(--primary);">دخول لوحة التحكم</h2>
      <p style="font-size:13px;color:var(--muted);margin-bottom:16px;">كلمة المرور الافتراضية: <code>admin2026</code> (يمكنك تغييرها من الإعدادات)</p>
      ${errorMsg ? `<div style="color:var(--danger);margin-bottom:10px;font-size:13px;font-weight:700;">${errorMsg}</div>` : ''}
      <form id="loginForm">
        <input type="password" id="adminPass" placeholder="أدخل كلمة المرور..." required style="margin-bottom:12px;" />
        <button type="submit" class="btn btn-primary" style="width:100%;padding:10px;">دخول</button>
      </form>
    </div>
  `;
  document.getElementById('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const password = document.getElementById('adminPass').value;
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    if (!res.ok) {
      renderLogin('كلمة المرور غير صحيحة');
      return;
    }
    initAdmin();
  });
}

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST' });
  renderLogin();
});

let VIEWS_FROM = algiersDaysAgo(6);
let VIEWS_TO = algiersToday();

function renderViewsChartHtml(chartData) {
  const days = (chartData || []).filter(d => {
    if (VIEWS_FROM && d.date < VIEWS_FROM) return false;
    if (VIEWS_TO && d.date > VIEWS_TO) return false;
    return true;
  });
  const rangeControls = `
    <div style="background:#faf7f4;border:1px solid var(--border);border-radius:10px;padding:8px 10px;margin-bottom:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
        <span style="font-size:12px;font-weight:800;">📅 الفترة:</span>
        <label style="font-size:12px;display:flex;align-items:center;gap:4px;">من <input type="date" id="viewsFromInp" value="${VIEWS_FROM}" style="width:auto;padding:4px 7px;" /></label>
        <label style="font-size:12px;display:flex;align-items:center;gap:4px;">إلى <input type="date" id="viewsToInp" value="${VIEWS_TO}" style="width:auto;padding:4px 7px;" /></label>
        <button class="btn btn-primary" id="applyViewsRangeBtn" style="padding:5px 10px;font-size:12px;">تطبيق</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="btn btn-outline views-preset" data-preset="today" style="padding:4px 9px;font-size:12px;">اليوم</button>
        <button class="btn btn-outline views-preset" data-preset="7d" style="padding:4px 9px;font-size:12px;">آخر 7 أيام</button>
        <button class="btn btn-outline views-preset" data-preset="all" style="padding:4px 9px;font-size:12px;">الكل (30 يوم)</button>
      </div>
    </div>
  `;

  if (!days.length) {
    return `
      <div style="background:#fff;border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:20px;">
        <strong style="font-size:15px;display:block;margin-bottom:10px;">📊 المشاهدات اليومية</strong>
        ${rangeControls}
        <div style="text-align:center;color:var(--muted);font-size:13px;padding:12px;">لا توجد مشاهدات مسجلة في هذه الفترة.</div>
      </div>
    `;
  }
  const maxVal = Math.max(1, ...days.map(d => d.views));
  const sumMeta = days.reduce((s, x) => s + Number(x.sources?.meta || 0), 0);
  const sumTikTok = days.reduce((s, x) => s + Number(x.sources?.tiktok || 0), 0);
  const sumDirect = days.reduce((s, x) => s + Math.max(0, Number(x.views || 0) - Number(x.sources?.meta || 0) - Number(x.sources?.tiktok || 0)), 0);

  const bars = days.map(d => {
    const total = Number(d.views || 0);
    const metaV = Number(d.sources?.meta || 0);
    const ttV = Number(d.sources?.tiktok || 0);
    const dirV = Math.max(0, total - metaV - ttV);
    const pct = Math.max(6, Math.round((total / maxVal) * 100));
    const metaPct = total ? Math.round((metaV / total) * 100) : 0;
    const ttPct = total ? Math.round((ttV / total) * 100) : 0;
    const dirPct = Math.max(0, 100 - metaPct - ttPct);
    const shortDate = d.date.slice(5);
    return `
      <div style="flex:1;min-width:34px;display:flex;flex-direction:column;align-items:center;gap:4px;">
        <span style="font-size:11px;font-weight:800;color:var(--primary);">${total}</span>
        <div style="width:100%;max-width:34px;height:110px;background:#f3eaf1;border-radius:8px;display:flex;align-items:flex-end;overflow:hidden;" title="${d.date}: ${total} مشاهدة (📘 Meta: ${metaV} | 🎵 TikTok: ${ttV} | 🌐 مباشر: ${dirV}) / ${d.visitors} زائر">
          <div style="width:100%;height:${pct}%;display:flex;flex-direction:column;border-radius:8px;overflow:hidden;">
            ${dirPct ? `<div style="height:${dirPct}%;background:#7c2d69;"></div>` : ''}
            ${metaPct ? `<div style="height:${metaPct}%;background:#2563eb;"></div>` : ''}
            ${ttPct ? `<div style="height:${ttPct}%;background:#111827;"></div>` : ''}
          </div>
        </div>
        <span style="font-size:10px;color:var(--muted);">${shortDate}</span>
      </div>
    `;
  }).join('');

  return `
    <div style="background:#fff;border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:20px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
        <strong style="font-size:15px;">📊 المشاهدات اليومية (${VIEWS_FROM || 'البداية'} ← ${VIEWS_TO || 'اليوم'})</strong>
        <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:12px;align-items:center;">
          <span style="background:#dbeafe;color:#1d4ed8;padding:2px 8px;border-radius:999px;font-weight:700;">📘 Meta: ${sumMeta}</span>
          <span style="background:#111827;color:#fff;padding:2px 8px;border-radius:999px;font-weight:700;">🎵 TikTok: ${sumTikTok}</span>
          <span style="background:#f3eaf1;color:var(--primary);padding:2px 8px;border-radius:999px;font-weight:700;">🌐 مباشر: ${sumDirect}</span>
          <span style="color:var(--muted);">المجموع: ${days.reduce((s, x) => s + x.views, 0)} | الزوار: ${days.reduce((s, x) => s + x.visitors, 0)}</span>
        </div>
      </div>
      ${rangeControls}
      <div style="display:flex;align-items:flex-end;gap:8px;overflow-x:auto;padding-top:6px;">
        ${bars}
      </div>
    </div>
  `;
}

function renderBehaviorHtml(behaviorStats) {
  const b = behaviorStats || { homeVisits: 0, scroll50: 0, scroll90: 0, productViews: {} };
  const hv = Number(b.homeVisits || 0);
  const s50 = Number(b.scroll50 || 0);
  const s90 = Number(b.scroll90 || 0);
  const pct50 = hv ? Math.min(100, Math.round((s50 / hv) * 100)) : 0;
  const pct90 = hv ? Math.min(100, Math.round((s90 / hv) * 100)) : 0;
  const pEntries = Object.values(b.productViews || {}).sort((a, z) => (z.views || 0) - (a.views || 0));
  const maxPV = Math.max(1, ...pEntries.map(x => Number(x.views || 0)));

  return `
    <div style="background:#fff;border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:20px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:6px;">
        <strong style="font-size:15px;">📱 تتبع نزول الزبائن في الرئيسية ومشاهدات كل موديل</strong>
        <span style="font-size:12px;color:var(--muted);">يبين لك إذا كانو يهبطو ويشوفو كامل الموديلات</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:${pEntries.length ? '14px' : '0'};">
        <div style="background:#faf7f4;border:1px solid var(--border);border-radius:10px;padding:10px 12px;">
          <div style="font-size:12px;color:var(--muted);">زيارات الرئيسية</div>
          <div style="font-size:20px;font-weight:800;color:var(--primary);">${hv}</div>
        </div>
        <div style="background:#faf7f4;border:1px solid var(--border);border-radius:10px;padding:10px 12px;">
          <div style="font-size:12px;color:var(--muted);">هبطو لنصف الصفحة (50%)</div>
          <div style="font-size:20px;font-weight:800;color:#7c2d69;">${s50} <span style="font-size:13px;color:var(--muted);">(${pct50}%)</span></div>
        </div>
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 12px;">
          <div style="font-size:12px;color:#166534;">وصلو لأسفل (شافو كل الموديلات)</div>
          <div style="font-size:20px;font-weight:800;color:#15803d;">${s90} <span style="font-size:13px;">(${pct90}%)</span></div>
        </div>
      </div>
      ${pEntries.length ? `
        <div style="border-top:1px solid var(--border);padding-top:10px;display:grid;gap:7px;">
          <div style="font-size:13px;font-weight:700;">مشاهدات كل موديل:</div>
          ${pEntries.map(x => `
            <div style="display:grid;grid-template-columns:160px 1fr 50px;gap:8px;align-items:center;font-size:12px;">
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:700;">${x.name}</span>
              <div style="height:10px;background:#f3eaf1;border-radius:999px;overflow:hidden;">
                <div style="height:100%;width:${Math.max(4, Math.round((x.views / maxPV) * 100))}%;background:#5b1e4d;border-radius:999px;"></div>
              </div>
              <strong style="text-align:left;color:var(--primary);">${x.views}</strong>
            </div>
          `).join('')}
        </div>
      ` : '<div style="font-size:12px;color:var(--muted);">سيبدأ عدّ مشاهدات كل موديل تلقائيًا من الزيارات القادمة.</div>'}
    </div>
  `;
}

function renderDashboard() {
  const { orders, abandonedCarts = [], viewsChart = [], behaviorStats } = ADMIN_DATA;
  const totalRev = orders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + Number(o.totalPrice || 0), 0);
  const pendingCount = orders.filter(o => o.status === 'pending').length;
  const confirmedCount = orders.filter(o => o.status === 'confirmed' || o.status === 'shipped').length;
  const deliveredCount = orders.filter(o => o.status === 'delivered').length;
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayViews = viewsChart.find(v => v.date === todayStr)?.views || 0;
  const weekSlice = viewsChart.slice(-7);
  const weekViews = weekSlice.reduce((s, v) => s + v.views, 0);
  const weekMeta = weekSlice.reduce((s, v) => s + Number(v.sources?.meta || 0), 0);
  const weekTikTok = weekSlice.reduce((s, v) => s + Number(v.sources?.tiktok || 0), 0);

  document.getElementById('adminApp').innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><span>مشاهدات اليوم / آخر أسبوع</span><strong>${todayViews} / ${weekViews}</strong><span style="font-size:11px;color:var(--muted);">📘 ${weekMeta} | 🎵 ${weekTikTok}</span></div>
      <div class="stat-card"><span>إجمالي الطلبيات</span><strong>${orders.length}</strong></div>
      <div class="stat-card"><span>قيد التأكيد</span><strong>${pendingCount}</strong></div>
      <div class="stat-card"><span>مؤكدة / في التوصيل</span><strong>${confirmedCount}</strong></div>
      <div class="stat-card"><span>السلات المتروكة</span><strong>${abandonedCarts.length}</strong></div>
      <div class="stat-card"><span>إجمالي المبيعات (دج)</span><strong>${totalRev.toLocaleString('fr-FR')}</strong></div>
    </div>

    ${renderViewsChartHtml(viewsChart)}
    ${renderBehaviorHtml(behaviorStats)}

    <div class="tabs">
      <button class="tab-btn ${ACTIVE_TAB === 'orders' ? 'active' : ''}" data-tab="orders">📦 الطلبيات (${orders.length})</button>
      <button class="tab-btn ${ACTIVE_TAB === 'finance' ? 'active' : ''}" data-tab="finance">💰 الأرباح والحسابات</button>
      <button class="tab-btn ${ACTIVE_TAB === 'abandoned' ? 'active' : ''}" data-tab="abandoned">🛒 السلات المتروكة (${abandonedCarts.length})</button>
      <button class="tab-btn ${ACTIVE_TAB === 'products' ? 'active' : ''}" data-tab="products">👗 المنتجات (${ADMIN_DATA.products.length})</button>
      <button class="tab-btn ${ACTIVE_TAB === 'wilayas' ? 'active' : ''}" data-tab="wilayas">🚚 أسعار التوصيل (58 ولاية)</button>
      <button class="tab-btn ${ACTIVE_TAB === 'settings' ? 'active' : ''}" data-tab="settings">⚙️ إعدادات المتجر و Meta Pixel</button>
    </div>

    <div class="panel" id="tabContent"></div>
  `;

  const applyViewsBtn = document.getElementById('applyViewsRangeBtn');
  if (applyViewsBtn) {
    applyViewsBtn.addEventListener('click', () => {
      VIEWS_FROM = document.getElementById('viewsFromInp').value;
      VIEWS_TO = document.getElementById('viewsToInp').value;
      renderDashboard();
    });
  }
  document.querySelectorAll('.views-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const today = algiersToday();
      const p = btn.dataset.preset;
      if (p === 'today') { VIEWS_FROM = today; VIEWS_TO = today; }
      else if (p === '7d') { VIEWS_FROM = algiersDaysAgo(6); VIEWS_TO = today; }
      else if (p === 'all') { VIEWS_FROM = ''; VIEWS_TO = ''; }
      renderDashboard();
    });
  });

  document.querySelectorAll('.tab-btn').forEach(b => {
    b.addEventListener('click', () => {
      ACTIVE_TAB = b.dataset.tab;
      renderDashboard();
    });
  });

  if (ACTIVE_TAB === 'orders') renderOrdersTab();
  if (ACTIVE_TAB === 'finance') renderFinanceTab();
  if (ACTIVE_TAB === 'abandoned') renderAbandonedTab();
  if (ACTIVE_TAB === 'products') renderProductsTab();
  if (ACTIVE_TAB === 'wilayas') renderWilayasTab();
  if (ACTIVE_TAB === 'settings') renderSettingsTab();
}

function algiersToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
}

function algiersDaysAgo(days) {
  const today = algiersToday();
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

let FIN_FROM = algiersDaysAgo(6);
let FIN_TO = algiersToday();
let FIN_DATE_MODE = 'delivered'; // 'delivered' (default) or 'created'

function renderFinanceTab() {
  const fin = ADMIN_DATA.finance || { usdToDzdRate: 300, madToDzdRate: 25, returnFeeDzd: 0, metaAdAccountIds: '1158519440343721,598301992643415', productCosts: {}, dailyAdSpend: {}, externalOrders: [] };
  const storeOrders = ADMIN_DATA.orders || [];
  const extOrders = Array.isArray(fin.externalOrders) ? fin.externalOrders : [];
  const allOrders = [...storeOrders, ...extOrders];
  const products = ADMIN_DATA.products || [];
  const usdRate = Number(fin.usdToDzdRate) || 300;
  const madRate = Number(fin.madToDzdRate) || 25;
  const retFee = Number(fin.returnFeeDzd) || 0;
  const costs = fin.productCosts || {};
  const spendMap = fin.dailyAdSpend || {};

  const getOrderDate = (o) => {
    if (FIN_DATE_MODE === 'delivered' && o.status === 'delivered') {
      return (o.ecotrackDeliveredAt || o.deliveredAt || o.createdAt || '').slice(0, 10);
    }
    return (o.createdAt || '').slice(0, 10);
  };

  const inRange = (dt) => {
    if (!dt) return false;
    if (FIN_FROM && dt < FIN_FROM) return false;
    if (FIN_TO && dt > FIN_TO) return false;
    return true;
  };

  // Strictly real orders & spend inside selected [FIN_FROM .. FIN_TO]
  const orders = allOrders.filter(o => inRange(getOrderDate(o)));
  const extFiltered = extOrders.filter(o => inRange(getOrderDate(o)));
  const spendDates = Object.keys(spendMap).filter(inRange).sort().reverse();

  const fmtDzd = (n) => `<span dir="ltr" style="unicode-bidi:isolate;">${Math.round(Number(n || 0)).toLocaleString('fr-FR')}</span> دج`;
  const fmtSignedDzd = (n) => `<span dir="ltr" style="unicode-bidi:isolate;">${n >= 0 ? '+' : '-'}${Math.abs(Math.round(n)).toLocaleString('fr-FR')}</span> دج`;
  const fmtUsd = (n) => `<span dir="ltr" style="unicode-bidi:isolate;">$${Number(n || 0).toFixed(2)}</span>`;

  const deliveredOrders = orders.filter(o => o.status === 'delivered');
  const returnedOrders = orders.filter(o => o.ecotrackReturned || o.status === 'cancelled');
  const activeOrders = orders.filter(o => o.status === 'shipped' || o.status === 'confirmed' || o.status === 'pending');

  const grossCollected = deliveredOrders.reduce((s, o) => s + Number(o.totalPrice || 0), 0);
  const courierShipping = deliveredOrders.reduce((s, o) => s + Number(o.shippingFee || 0), 0);
  const netRevenueAfterShipping = Math.max(0, grossCollected - courierShipping);
  const totalCogs = deliveredOrders.reduce((s, o) => s + (Number(costs[o.productId] || 0) * (Number(o.quantity) || 1)), 0);
  const grossProfitDelivered = netRevenueAfterShipping - totalCogs;
  const totalReturnFee = returnedOrders.length * retFee;

  const totalAdUsd = spendDates.reduce((s, dt) => s + Number(spendMap[dt]?.usd || 0), 0);
  const totalTikTokMad = spendDates.reduce((s, dt) => s + Number(spendMap[dt]?.tiktokMad || 0), 0);
  const totalMetaDzd = Math.round(totalAdUsd * usdRate);
  const totalTikTokDzd = Math.round(totalTikTokMad * madRate);
  const totalAdDzd = totalMetaDzd + totalTikTokDzd;
  const netProfit = grossProfitDelivered - totalAdDzd - totalReturnFee;

  const decided = deliveredOrders.length + returnedOrders.length;
  const deliveryRateDecided = decided ? Math.round((deliveredOrders.length / decided) * 100) : 0;
  const cpaDeliveredDzd = deliveredOrders.length ? Math.round(totalAdDzd / deliveredOrders.length) : 0;

  const allDatesSet = new Set(spendDates);
  orders.forEach(o => {
    const dt = getOrderDate(o);
    if (dt) allDatesSet.add(dt);
  });
  const allDates = Array.from(allDatesSet).sort().reverse();

  const dailyRowsHtml = allDates.map(dt => {
    const dayAll = orders.filter(o => getOrderDate(o) === dt);
    const dayDel = dayAll.filter(o => o.status === 'delivered');
    const dayRet = dayAll.filter(o => o.ecotrackReturned || o.status === 'cancelled');
    const dayAct = dayAll.filter(o => o.status === 'shipped' || o.status === 'confirmed' || o.status === 'pending');
    const dayNetRev = dayDel.reduce((s, o) => s + Math.max(0, Number(o.totalPrice || 0) - Number(o.shippingFee || 0)), 0);
    const dayCogs = dayDel.reduce((s, o) => s + (Number(costs[o.productId] || 0) * (Number(o.quantity) || 1)), 0);
    const sp = spendMap[dt];
    const dayUsd = Number(sp?.usd || 0);
    const dayMad = Number(sp?.tiktokMad || 0);
    const dayDzd = Math.round(dayUsd * usdRate + dayMad * madRate);
    const dayProfit = dayNetRev - dayCogs - dayDzd;
    const accDetails = sp?.accounts && Object.keys(sp.accounts).length
      ? Object.entries(sp.accounts).map(([id, v]) => `${id.slice(-4)}: $${v}`).join(' | ')
      : (sp?.note || '');
    return `
      <tr>
        <td><strong>${dt}</strong></td>
        <td><strong>${dayDel.length}</strong>${dayRet.length ? ` <span style="font-size:11px;color:#b91c1c;">(${dayRet.length} رتور)</span>` : ''}${dayAct.length ? ` <span style="font-size:11px;color:var(--muted);">(${dayAct.length} جارية)</span>` : ''}</td>
        <td>${fmtDzd(dayNetRev)}</td>
        <td>${fmtDzd(dayCogs)}</td>
        <td>
          ${dayUsd ? `📘 ${fmtUsd(dayUsd)}` : ''}${dayUsd && dayMad ? ' + ' : ''}${dayMad ? `🎵 <span dir="ltr">${Math.round(dayMad)} MAD</span>` : ''}${!dayUsd && !dayMad ? fmtUsd(0) : ''}
          <span style="font-size:11px;color:var(--muted);">(${fmtDzd(dayDzd)})</span>
          ${accDetails ? `<br><span style="font-size:10px;color:var(--muted);" dir="ltr">${accDetails}</span>` : ''}
        </td>
        <td style="font-weight:800;color:${dayProfit >= 0 ? '#15803d' : '#b91c1c'};">${fmtSignedDzd(dayProfit)}</td>
        <td>${sp ? `<button class="btn btn-danger del-spend" data-date="${dt}" style="padding:4px 8px;font-size:11px;">حذف</button>` : '—'}</td>
      </tr>
    `;
  }).join('');

  const el = document.getElementById('tabContent');
  el.innerHTML = `
    <div class="toolbar" style="align-items:flex-end;">
      <div>
        <h3 style="margin-bottom:4px;">💰 الأرباح والحسابات الفعلية</h3>
        <span style="font-size:12px;color:var(--muted);">الدولار: <strong>${usdRate} دج</strong> | الدرهم (MAD): <strong>${madRate} دج</strong> | الرتور: <strong>${retFee === 0 ? 'باطل (0 دج)' : retFee + ' دج'}</strong></span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-primary" id="syncEcoStatusBtn" style="background:#0f766e;">🔄 تحديث Ecotrack</button>
        <button class="btn btn-primary" id="syncMetaSpendBtn">📡 جلب مصروف Meta</button>
        <button class="btn btn-primary" id="syncTikTokSpendBtn" style="background:#111827;">🎵 جلب مصروف TikTok</button>
      </div>
    </div>

    <div style="background:#faf7f4;border:1px solid var(--border);border-radius:12px;padding:10px 12px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span style="font-size:12px;font-weight:800;">📅 الفترة:</span>
        <label style="font-size:12px;display:flex;align-items:center;gap:4px;">من <input type="date" id="finFromInp" value="${FIN_FROM}" style="width:auto;padding:5px 8px;" /></label>
        <label style="font-size:12px;display:flex;align-items:center;gap:4px;">إلى <input type="date" id="finToInp" value="${FIN_TO}" style="width:auto;padding:5px 8px;" /></label>
        <button class="btn btn-primary" id="applyFinRangeBtn" style="padding:6px 12px;">تطبيق</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
        <select id="finDateModeSel" style="width:auto;padding:5px 8px;font-weight:700;">
          <option value="delivered" ${FIN_DATE_MODE === 'delivered' ? 'selected' : ''}>حسب تاريخ التسليم</option>
          <option value="created" ${FIN_DATE_MODE === 'created' ? 'selected' : ''}>حسب تاريخ الطلب</option>
        </select>
        <button class="btn btn-outline fin-preset" data-preset="today" style="padding:5px 10px;font-size:12px;">اليوم</button>
        <button class="btn btn-outline fin-preset" data-preset="7d" style="padding:5px 10px;font-size:12px;">آخر 7 أيام</button>
        <button class="btn btn-outline fin-preset" data-preset="dec15" style="padding:5px 10px;font-size:12px;">من 15 ديسمبر</button>
        <button class="btn btn-outline fin-preset" data-preset="all" style="padding:5px 10px;font-size:12px;">الكل</button>
      </div>
    </div>

    <div id="finSyncMsg" style="font-size:13px;font-weight:700;margin-bottom:10px;"></div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:18px;">
      <div class="stat-card" style="background:${netProfit >= 0 ? '#f0fdf4' : '#fef2f2'};border-color:${netProfit >= 0 ? '#bbf7d0' : '#fecaca'};">
        <span>صافي الربح الفعلي</span>
        <strong style="color:${netProfit >= 0 ? '#15803d' : '#b91c1c'};">${fmtSignedDzd(netProfit)}</strong>
        <span style="font-size:11px;color:var(--muted);">قبل الإعلانات: ${fmtSignedDzd(grossProfitDelivered)}</span>
      </div>
      <div class="stat-card">
        <span>المستلمة (تم التسليم)</span>
        <strong>${deliveredOrders.length} <span style="font-size:13px;color:var(--muted);">(${deliveryRateDecided}% من المنتهية)</span></strong>
        <span style="font-size:11px;color:var(--muted);">جارية: ${activeOrders.length} | رتور: ${returnedOrders.length} (0 دج)</span>
      </div>
      <div class="stat-card">
        <span>صافي المبيعات المستلمة</span>
        <strong>${fmtDzd(netRevenueAfterShipping)}</strong>
        <span style="font-size:11px;color:var(--muted);">رأس المال: ${fmtDzd(totalCogs)} | التوصيل: ${fmtDzd(courierShipping)}</span>
      </div>
      <div class="stat-card">
        <span>مصروف الإعلانات (Meta + TikTok)</span>
        <strong>${fmtDzd(totalAdDzd)}</strong>
        <span style="font-size:11px;color:var(--muted);">📘 ${fmtUsd(totalAdUsd)} | 🎵 ${Math.round(totalTikTokMad)} MAD | تكلفة المستلم: ${fmtDzd(cpaDeliveredDzd)}</span>
      </div>
    </div>

    <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:10px 12px;margin-bottom:14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <strong style="font-size:13px;">🎵 إدخال مصروف TikTok (MAD):</strong>
        <input type="date" id="quickTtDate" value="${algiersToday()}" style="width:auto;padding:5px 8px;" />
        <input type="text" inputmode="decimal" id="quickTtMad" placeholder="مثال: 100.04" style="width:130px;padding:5px 8px;" />
        <button class="btn btn-primary" id="saveQuickTtBtn" style="background:#111827;padding:6px 14px;">💾 حفظ TikTok</button>
      </div>
      <span style="font-size:11px;color:var(--muted);">يتسجل بالـ MAD ويتحسب مع مصروف Meta تلقائياً (1 MAD = ${madRate} دج)</span>
    </div>

    <h4 style="margin-bottom:8px;">📅 التفصيل اليومي (${FIN_FROM || 'البداية'} ← ${FIN_TO || 'اليوم'})</h4>
    ${allDates.length ? `
      <table>
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>الحالة (مستلمة)</th>
            <th>صافي المبيعات</th>
            <th>رأس مال السلعة</th>
            <th>مصروف الإعلانات</th>
            <th>صافي الربح</th>
            <th>حذف</th>
          </tr>
        </thead>
        <tbody>${dailyRowsHtml}</tbody>
      </table>
    ` : '<p style="text-align:center;padding:20px;color:var(--muted);">لا توجد بيانات في هذه الفترة.</p>'}

    ${extFiltered.length ? `
      <details style="margin-top:16px;background:#faf7f4;border:1px solid var(--border);border-radius:12px;padding:10px 14px;">
        <summary style="cursor:pointer;font-weight:800;font-size:14px;">📦 عرض طرود dzbuild / خارجية في هذه الفترة (${extFiltered.length})</summary>
        <div style="margin-top:10px;overflow-x:auto;">
          <table>
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>التتبع / الزبون</th>
                <th>المنتج</th>
                <th>الحالة</th>
                <th>المبلغ / التوصيل</th>
                <th>التكلفة</th>
              </tr>
            </thead>
            <tbody>
              ${extFiltered.map(e => {
                const c = Number(costs[e.productId] || 0) * (Number(e.quantity) || 1);
                const stLabel = e.status === 'delivered' ? '✅ تم التسليم' : (e.ecotrackReturned || e.status === 'cancelled' ? '🔴 رتور' : '🚚 جارية');
                return `
                  <tr>
                    <td style="font-size:11px;">${(e.createdAt || '').slice(0, 10)}</td>
                    <td><strong>${e.tracking}</strong><br><span style="font-size:11px;color:var(--muted);">${e.customerName} (${e.wilayaName})</span></td>
                    <td style="font-size:12px;">${e.productName}${e.matchedProductName ? `<br><span style="font-size:10px;color:#15803d;">← ${e.matchedProductName}</span>` : '<br><span style="font-size:10px;color:#b91c1c;">غير مطابق</span>'}</td>
                    <td style="font-size:12px;font-weight:700;">${stLabel}<br><span style="font-size:10px;color:var(--muted);">${e.ecotrackStatus || ''}</span></td>
                    <td style="font-size:12px;">${fmtDzd(e.totalPrice)}<br><span style="font-size:10px;color:var(--muted);">توصيل: ${fmtDzd(e.shippingFee)}</span></td>
                    <td style="font-size:12px;">${c ? fmtDzd(c) : '—'}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </details>
    ` : ''}

    <details style="margin-top:16px;background:#faf7f4;border:1px solid var(--border);border-radius:12px;padding:10px 14px;">
      <summary style="cursor:pointer;font-weight:800;font-size:14px;">⚙️ إدارة المصروف اليومي وتكلفة الجبب وإعدادات Meta API</summary>
      <div class="grid-2" style="margin-top:12px;">
        <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:12px;">
          <h4 style="margin-bottom:8px;font-size:14px;">➕ تسجيل / تعديل مصروف الإعلانات (Meta و TikTok)</h4>
          <div style="margin-bottom:8px;"><label style="font-size:12px;font-weight:700;">التاريخ</label><input type="date" id="finSpendDate" value="${algiersToday()}" /></div>
          <div class="grid-2" style="margin-bottom:8px;">
            <div><label style="font-size:12px;font-weight:700;">📘 Meta ($)</label><input type="text" inputmode="decimal" id="finSpendUsd" placeholder="اتركه فارغاً للحفظ فقط لـ TikTok" /></div>
            <div><label style="font-size:12px;font-weight:700;">🎵 TikTok (MAD)</label><input type="text" inputmode="decimal" id="finSpendTikTokMad" placeholder="مثال: 200" /></div>
          </div>
          <div style="margin-bottom:8px;"><label style="font-size:12px;font-weight:700;">ملاحظة</label><input id="finSpendNote" placeholder="مثال: TikTok 200 MAD + Meta" /></div>
          <button class="btn btn-primary" id="saveManualSpendBtn" style="width:100%;">حفظ مصروف اليوم</button>
        </div>

        <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:12px;">
          <h4 style="margin-bottom:8px;font-size:14px;">⚙️ أسعار الصرف و Meta Token</h4>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:8px;">
            <div><label style="font-size:12px;font-weight:700;">الدولار (دج)</label><input type="number" id="finUsdRate" value="${usdRate}" /></div>
            <div><label style="font-size:12px;font-weight:700;">الدرهم MAD (دج)</label><input type="number" id="finMadRate" value="${madRate}" /></div>
            <div><label style="font-size:12px;font-weight:700;">الرتور (دج)</label><input type="number" id="finRetFee" value="${retFee}" /></div>
          </div>
          <div style="margin-bottom:8px;"><label style="font-size:12px;font-weight:700;">الحسابان الإعلانيان (Meta)</label><input id="finAdAccounts" value="${fin.metaAdAccountIds || '1158519440343721,598301992643415'}" /></div>
          <div style="margin-bottom:8px;"><label style="font-size:12px;font-weight:700;">Meta Ads Token (${fin.metaAdsTokenConfigured ? '✅ مفعّل' : 'غير مضاف — ads_read'})</label><input type="password" id="finMetaToken" placeholder="EAA..." /></div>
          <div class="grid-2" style="margin-bottom:8px;">
            <div><label style="font-size:12px;font-weight:700;">TikTok Advertiser ID</label><input id="finTikTokAdvId" value="${fin.tiktokAdAccountId || '7706177829976866817'}" /></div>
            <div><label style="font-size:12px;font-weight:700;">TikTok Token (${fin.tiktokAdsTokenConfigured ? '✅ مفعّل' : 'غير مضاف'})</label><input type="password" id="finTikTokToken" placeholder="Access-Token..." /></div>
          </div>
          <button class="btn btn-outline" id="saveFinSettingsBtn" style="width:100%;font-weight:800;">حفظ الإعدادات</button>
        </div>
      </div>

      <div style="background:#fff;border:1px solid var(--border);border-radius:10px;padding:12px;margin-top:12px;">
        <h4 style="margin-bottom:8px;font-size:14px;">👗 تكلفة شراء القطعة الواحدة (دج)</h4>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-bottom:10px;">
          ${products.map(p => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:#faf7f4;border:1px solid var(--border);border-radius:8px;padding:6px 10px;">
              <span style="font-size:12px;font-weight:700;">${p.name}</span>
              <input type="number" min="0" class="prod-cost-inp" data-id="${p.id}" value="${costs[p.id] ?? ''}" placeholder="دج" style="width:90px;" />
            </div>
          `).join('')}
        </div>
        <button class="btn btn-primary" id="saveProductCostsBtn">حفظ تكاليف المنتجات</button>
      </div>
    </details>

    <div style="font-size:11px;color:var(--muted);margin-top:10px;">
      آخر مزامنة Ecotrack: ${fin.lastEcotrackSync ? new Date(fin.lastEcotrackSync).toLocaleString('fr-FR') : 'لم تتم بعد'} |
      آخر مزامنة Meta Ads: ${fin.lastMetaSync ? new Date(fin.lastMetaSync).toLocaleString('fr-FR') : 'لم تتم بعد'} |
      آخر مزامنة TikTok Ads: ${fin.lastTikTokSync ? new Date(fin.lastTikTokSync).toLocaleString('fr-FR') : 'لم تتم بعد'}
    </div>
  `;

  document.getElementById('applyFinRangeBtn').addEventListener('click', () => {
    FIN_FROM = document.getElementById('finFromInp').value;
    FIN_TO = document.getElementById('finToInp').value;
    renderFinanceTab();
  });

  document.getElementById('finDateModeSel').addEventListener('change', (e) => {
    FIN_DATE_MODE = e.target.value;
    renderFinanceTab();
  });

  document.querySelectorAll('.fin-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const today = algiersToday();
      const p = btn.dataset.preset;
      if (p === 'today') { FIN_FROM = today; FIN_TO = today; }
      else if (p === '7d') {
        const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 6);
        FIN_FROM = d.toISOString().slice(0, 10); FIN_TO = today;
      } else if (p === 'dec15') { FIN_FROM = '2026-12-15'; FIN_TO = today; }
      else if (p === 'all') { FIN_FROM = ''; FIN_TO = ''; }
      renderFinanceTab();
    });
  });

  const msgEl = document.getElementById('finSyncMsg');
  function showMsg(txt, isErr) {
    msgEl.style.color = isErr ? '#b91c1c' : '#15803d';
    msgEl.textContent = txt;
  }

  document.getElementById('syncEcoStatusBtn').addEventListener('click', async () => {
    const btn = document.getElementById('syncEcoStatusBtn');
    btn.disabled = true;
    showMsg('⏳ جاري تحديث حالات الطلبيات وجلب طرود Ecotrack...', false);
    try {
      const r = await fetch('/api/admin/ecotrack/sync', { method: 'POST' });
      const d = await r.json();
      if (!r.ok) { showMsg(`❌ ${d.error || 'فشلت المزامنة'}`, true); btn.disabled = false; return; }
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
      const m = document.getElementById('finSyncMsg');
      if (m) { m.style.color = '#15803d'; m.textContent = `✅ تمت مزامنة Ecotrack: المتجر (${d.delivered} مستلمة / ${d.returned} رتور) + dzbuild (${d.externalCount} طرد)`; }
    } catch {
      showMsg('❌ تعذر الاتصال بالخادم', true);
      btn.disabled = false;
    }
  });

  document.getElementById('syncMetaSpendBtn').addEventListener('click', async () => {
    const btn = document.getElementById('syncMetaSpendBtn');
    btn.disabled = true;
    showMsg('⏳ جاري جلب مصروف الإعلانات من الحسابين...', false);
    try {
      const r = await fetch('/api/admin/finance/sync-meta', { method: 'POST' });
      const d = await r.json();
      if (!r.ok) { showMsg(`❌ ${d.error || 'فشلت المزامنة'}`, true); btn.disabled = false; return; }
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
      const m = document.getElementById('finSyncMsg');
      const warn = d.errors?.length ? ` (تنبيه: ${d.errors.join(', ')})` : '';
      if (m) { m.style.color = '#15803d'; m.textContent = `✅ تم جلب مصروف ${d.daysSynced} يوم من Meta Ads${warn}`; }
    } catch {
      showMsg('❌ تعذر الاتصال بالخادم', true);
      btn.disabled = false;
    }
  });

  document.getElementById('syncTikTokSpendBtn').addEventListener('click', async () => {
    const btn = document.getElementById('syncTikTokSpendBtn');
    btn.disabled = true;
    showMsg('⏳ جاري جلب مصروف الإعلانات من TikTok...', false);
    try {
      const r = await fetch('/api/admin/finance/sync-tiktok', { method: 'POST' });
      const d = await r.json();
      if (!r.ok) { showMsg(`❌ ${d.error || 'فشلت المزامنة'}`, true); btn.disabled = false; return; }
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
      const m = document.getElementById('finSyncMsg');
      if (m) { m.style.color = '#15803d'; m.textContent = `✅ تم جلب مصروف ${d.daysSynced} يوم من TikTok Ads`; }
    } catch {
      showMsg('❌ تعذر الاتصال بالخادم', true);
      btn.disabled = false;
    }
  });

  document.getElementById('saveQuickTtBtn').addEventListener('click', async () => {
    const date = document.getElementById('quickTtDate').value;
    const rawMad = String(document.getElementById('quickTtMad').value || '').trim().replace(',', '.');
    const mad = Number(rawMad);
    if (!date) { showMsg('❌ يرجى اختيار التاريخ', true); return; }
    if (rawMad === '' || !Number.isFinite(mad) || mad < 0) { showMsg('❌ يرجى إدخال مبلغ صحيح بالـ MAD (مثال: 100.04)', true); return; }
    try {
      const r = await fetch('/api/admin/finance/ad-spend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, tiktokMad: mad })
      });
      const d = await r.json();
      if (!r.ok) { showMsg(`❌ ${d.error || 'خطأ'}`, true); return; }
      if (FIN_TO && date > FIN_TO) FIN_TO = date;
      if (FIN_FROM && date < FIN_FROM) FIN_FROM = date;
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
      const m = document.getElementById('finSyncMsg');
      if (m) { m.style.color = '#15803d'; m.textContent = `✅ تم حفظ مصروف TikTok ليوم ${date}: ${mad} MAD`; }
    } catch {
      showMsg('❌ تعذر الاتصال بالخادم', true);
    }
  });

  document.getElementById('saveManualSpendBtn').addEventListener('click', async () => {
    const date = document.getElementById('finSpendDate').value;
    const rawUsd = String(document.getElementById('finSpendUsd').value || '').trim().replace(',', '.');
    const rawMad = String(document.getElementById('finSpendTikTokMad').value || '').trim().replace(',', '.');
    const note = document.getElementById('finSpendNote').value;
    if (!date) { showMsg('❌ يرجى اختيار التاريخ', true); return; }
    if (rawUsd === '' && rawMad === '') { showMsg('❌ يرجى إدخال مصروف Meta ($) أو TikTok (MAD)', true); return; }
    const payload = { date, note };
    if (rawUsd !== '') {
      const usd = Number(rawUsd);
      if (!Number.isFinite(usd) || usd < 0) { showMsg('❌ مبلغ Meta غير صحيح', true); return; }
      payload.usd = usd;
    }
    if (rawMad !== '') {
      const mad = Number(rawMad);
      if (!Number.isFinite(mad) || mad < 0) { showMsg('❌ مبلغ TikTok (MAD) غير صحيح', true); return; }
      payload.tiktokMad = mad;
    }
    try {
      const r = await fetch('/api/admin/finance/ad-spend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const d = await r.json();
      if (!r.ok) { showMsg(`❌ ${d.error || 'خطأ'}`, true); return; }
      if (FIN_TO && date > FIN_TO) FIN_TO = date;
      if (FIN_FROM && date < FIN_FROM) FIN_FROM = date;
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
      const m = document.getElementById('finSyncMsg');
      if (m) { m.style.color = '#15803d'; m.textContent = `✅ تم حفظ مصروف ${date}: $${Number(d.entry?.usd || 0).toFixed(2)} + ${Math.round(Number(d.entry?.tiktokMad || 0))} MAD`; }
    } catch {
      showMsg('❌ تعذر الاتصال بالخادم أثناء حفظ المصروف', true);
    }
  });

  document.querySelectorAll('.del-spend').forEach(btn => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/admin/finance/ad-spend/${btn.dataset.date}`, { method: 'DELETE' });
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
    });
  });

  document.getElementById('saveFinSettingsBtn').addEventListener('click', async () => {
    const r = await fetch('/api/admin/finance/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        usdToDzdRate: Number(document.getElementById('finUsdRate').value),
        madToDzdRate: Number(document.getElementById('finMadRate').value),
        returnFeeDzd: Number(document.getElementById('finRetFee').value),
        metaAdAccountIds: document.getElementById('finAdAccounts').value,
        metaAdsToken: document.getElementById('finMetaToken').value,
        tiktokAdAccountId: document.getElementById('finTikTokAdvId').value,
        tiktokAdsToken: document.getElementById('finTikTokToken').value
      })
    });
    if (r.ok) {
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
      const m = document.getElementById('finSyncMsg');
      if (m) { m.style.color = '#15803d'; m.textContent = '✅ تم حفظ الإعدادات المالية بنجاح'; }
    }
  });

  document.getElementById('saveProductCostsBtn').addEventListener('click', async () => {
    const productCosts = {};
    document.querySelectorAll('.prod-cost-inp').forEach(inp => {
      if (inp.value !== '') productCosts[inp.dataset.id] = Number(inp.value);
    });
    const r = await fetch('/api/admin/finance/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productCosts })
    });
    if (r.ok) {
      await initAdmin();
      ACTIVE_TAB = 'finance';
      renderDashboard();
      const m = document.getElementById('finSyncMsg');
      if (m) { m.style.color = '#15803d'; m.textContent = '✅ تم حفظ تكاليف المنتجات وتحديث صافي الربح!'; }
    }
  });
}

function getSelectedColorImageUrl(productId, productName, colorName) {
  const products = ADMIN_DATA?.products || [];
  const prod = products.find(p => String(p.id) === String(productId)) || products.find(p => p.name === productName);
  if (!prod) return '';
  const col = (prod.colors || []).find(c => c.name === colorName) || (prod.colors || [])[0];
  if (!col || !col.image) return '';
  return col.image.startsWith('http') ? col.image : `${window.location.origin}${col.image.startsWith('/') ? '' : '/'}${col.image}`;
}

function buildDzWaPhone(phone) {
  const p = String(phone || '').replace(/\D+/g, '');
  if (p.startsWith('0')) return '213' + p.slice(1);
  return p;
}

function buildOrderWaLink(o) {
  const wa = buildDzWaPhone(o.phone);
  if (!wa) return '';
  const imgUrl = getSelectedColorImageUrl(o.productId, o.productName, o.color);
  const lines = [
    `السلام عليكم ${o.customerName || ''} 🌸`,
    `وصلتنا طلبيتك من متجر création md (${o.id}):`,
    `👗 ${o.productName}`,
    `🎨 اللون: ${o.color || '—'} | المقاس: ${o.size || '—'} × ${o.quantity || 1}`,
    `📍 ${o.wilayaName || ''}${o.commune ? ' - ' + o.commune : ''} (${o.deliveryType === 'office' ? 'للمكتب' : 'للمنزل'})`,
    `💰 المجموع مع التوصيل: ${o.totalPrice} دج`,
    `🛡️ البيع بالضمان: تفتحي الطرد وتتاكدي من الجودة قبل ما تخلصي!`,
    imgUrl ? `📸 صورة الموديل: ${imgUrl}` : '',
    `ردي بـ «نعم» لتأكيد الشحن اليوم ✅`
  ].filter(Boolean);
  return `https://wa.me/${wa}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function buildAbandonedWaLink(a) {
  const wa = buildDzWaPhone(a.phone);
  if (!wa) return '';
  const imgUrl = getSelectedColorImageUrl(a.productId, a.productName, a.color);
  const lines = [
    `السلام عليكم ${a.customerName || ''} 🌸`,
    `لاحظنا أنك ما كملتيش طلبك من متجر création md:`,
    `👗 ${a.productName || ''}`,
    `🎨 اللون: ${a.color || '—'} | المقاس: ${a.size || '—'}`,
    imgUrl ? `📸 صورة الموديل: ${imgUrl}` : '',
    `🎁 كاين عرض خاص: قطعتين بتخفيض 500 دج!`,
    `تحبي نأكدوهالك هنا بالضمان (تفتحي قبل الدفع 🛡️)؟`
  ].filter(Boolean);
  return `https://wa.me/${wa}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function getOrderSourceInfo(o) {
  const a = o.attribution || {};
  const raw = String(a.source || a.utm_source || '').trim().toLowerCase();
  const campaign = String(a.utm_campaign || '').trim();
  const content = String(a.utm_content || '').trim();
  if (raw === 'tiktok' || a.ttclid) {
    return { key: 'tiktok', badge: '🎵 TikTok', bg: '#111827', color: '#fff', campaign, content };
  }
  if (raw === 'meta' || raw === 'facebook' || raw === 'fb' || raw === 'instagram' || raw === 'ig' || a.fbclid) {
    return { key: 'meta', badge: '📘 Meta', bg: '#dbeafe', color: '#1d4ed8', campaign, content };
  }
  if (raw && raw !== 'direct') {
    return { key: 'other', badge: `🔗 ${raw}`, bg: '#f3e8ff', color: '#7e22ce', campaign, content };
  }
  return { key: 'direct', badge: '🌐 مباشر', bg: '#f1f5f9', color: '#475569', campaign, content };
}

function renderOrdersTab() {
  const el = document.getElementById('tabContent');
  el.innerHTML = `
    <div class="toolbar">
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <input type="text" id="orderSearch" placeholder="بحث بالاسم أو الهاتف أو الكود أو الحملة..." style="width:240px;" />
        <select id="orderStatusFilter" style="width:170px;">
          <option value="">كل الحالات</option>
          ${ORDER_STATUSES.map(s => `<option value="${s.value}">${s.label}</option>`).join('')}
        </select>
        <select id="orderSourceFilter" style="width:150px;">
          <option value="">كل المصادر</option>
          <option value="meta">📘 Meta</option>
          <option value="tiktok">🎵 TikTok</option>
          <option value="direct">🌐 مباشر</option>
        </select>
      </div>
      <a href="/api/admin/orders/export" class="btn btn-primary" style="text-decoration:none;">⬇️ تصدير Excel / CSV</a>
    </div>
    <div id="ordersTableWrap"></div>
  `;

  function drawTable() {
    const q = document.getElementById('orderSearch').value.trim().toLowerCase();
    const st = document.getElementById('orderStatusFilter').value;
    const src = document.getElementById('orderSourceFilter').value;
    const list = ADMIN_DATA.orders.filter(o => {
      if (st && o.status !== st) return false;
      const si = getOrderSourceInfo(o);
      if (src && si.key !== src) return false;
      if (q && !`${o.id} ${o.customerName} ${o.phone} ${o.wilayaName} ${si.badge} ${si.campaign} ${si.content}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!list.length) {
      document.getElementById('ordersTableWrap').innerHTML = '<p style="text-align:center;padding:30px;color:var(--muted);">لا توجد طلبيات مطابقة بعد.</p>';
      return;
    }

    document.getElementById('ordersTableWrap').innerHTML = `
      <table>
        <thead>
          <tr>
            <th>الكود</th>
            <th>الزبون والهاتف</th>
            <th>الولاية / التوصيل</th>
            <th>المنتج والمقاس</th>
            <th>المصدر</th>
            <th>المجموع</th>
            <th>الحالة</th>
            <th>Ecotrack</th>
            <th>إجراء</th>
          </tr>
        </thead>
        <tbody>
          ${list.map(o => {
            const si = getOrderSourceInfo(o);
            return `
            <tr>
              <td><strong>${o.id}</strong><br><span style="font-size:11px;color:var(--muted);">${new Date(o.createdAt).toLocaleString('fr-FR')}</span></td>
              <td><strong>${o.customerName}</strong><br><a href="tel:${o.phone}" style="color:var(--primary);font-weight:700;">${o.phone}</a><br><a href="${buildOrderWaLink(o)}" target="_blank" style="color:#15803d;font-size:11px;font-weight:800;">💬 واتساب + صورة</a></td>
              <td>${o.wilayaName}${o.commune ? ' - ' + o.commune : ''}<br><span style="font-size:11px;color:var(--muted);">${o.deliveryType === 'office' ? '🏢 للمكتب' : '🏠 للمنزل'} (${o.shippingFee} دج)</span></td>
              <td>${o.productName}<br><span style="font-size:11px;color:var(--muted);">${o.color} | ${o.size} | الكمية: ${o.quantity}</span></td>
              <td>
                <span style="display:inline-block;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:800;background:${si.bg};color:${si.color};">${si.badge}</span>
                ${si.campaign ? `<br><span style="font-size:11px;color:var(--muted);">${si.campaign}</span>` : ''}
                ${si.content ? `<br><span style="font-size:10px;color:#64748b;">${si.content}</span>` : ''}
              </td>
              <td><strong>${o.totalPrice} دج</strong></td>
              <td>
                <div style="display:flex;gap:5px;align-items:center;">
                  <select class="status-select" data-id="${o.id}" style="width:135px;">
                    ${ORDER_STATUSES.map(s => `<option value="${s.value}" ${o.status === s.value ? 'selected' : ''}>${s.label}</option>`).join('')}
                  </select>
                  ${o.status === 'pending' ? `<button class="btn confirm-order" data-id="${o.id}" style="background:#dcfce7;color:#15803d;font-size:11px;padding:6px 8px;">✅ تأكيد</button>` : ''}
                </div>
              </td>
              <td>
                ${o.tracking
                  ? `<span style="color:var(--success);font-weight:700;font-size:12px;">📦 ${o.tracking}</span>`
                  : `<button class="btn btn-primary send-eco" data-id="${o.id}" style="font-size:11px;padding:6px 10px;">🚚 إرسال</button>`}
              </td>
              <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn btn-outline edit-order" data-id="${o.id}" style="padding:6px 10px;">✏️ تعديل</button>
                <button class="btn btn-danger del-order" data-id="${o.id}" style="padding:6px 10px;">حذف</button>
              </td>
            </tr>
          `;
          }).join('')}
        </tbody>
      </table>
    `;

    document.querySelectorAll('.status-select').forEach(sel => {
      sel.addEventListener('change', async () => {
        const res = await fetch(`/api/admin/orders/${sel.dataset.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: sel.value })
        });
        if (res.ok) {
          const updated = (await res.json()).order;
          const idx = ADMIN_DATA.orders.findIndex(x => x.id === updated.id);
          if (idx !== -1) ADMIN_DATA.orders[idx] = updated;
          renderDashboard();
        }
      });
    });

    document.querySelectorAll('.confirm-order').forEach(btn => {
      btn.addEventListener('click', async () => {
        const res = await fetch(`/api/admin/orders/${btn.dataset.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'confirmed' })
        });
        if (res.ok) {
          const updated = (await res.json()).order;
          const idx = ADMIN_DATA.orders.findIndex(x => x.id === updated.id);
          if (idx !== -1) ADMIN_DATA.orders[idx] = updated;
          renderDashboard();
        }
      });
    });

    document.querySelectorAll('.send-eco').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'جاري الإرسال...';
        const res = await fetch(`/api/admin/orders/${btn.dataset.id}/ecotrack`, { method: 'POST' });
        const d = await res.json();
        if (!res.ok) {
          alert(d.error || 'حدث خطأ أثناء الإرسال إلى Ecotrack');
          btn.disabled = false;
          btn.textContent = '🚚 إرسال';
          return;
        }
        alert(`تم إرسال الطلبية إلى Ecotrack بنجاح ✅\nرقم التتبع: ${d.tracking}`);
        initAdmin();
      });
    });

    document.querySelectorAll('.edit-order').forEach(btn => {
      btn.addEventListener('click', () => {
        const order = ADMIN_DATA.orders.find(x => x.id === btn.dataset.id);
        if (order) openEditOrderModal(order);
      });
    });

    document.querySelectorAll('.del-order').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذا الطلب؟')) return;
        await fetch(`/api/admin/orders/${btn.dataset.id}`, { method: 'DELETE' });
        ADMIN_DATA.orders = ADMIN_DATA.orders.filter(x => x.id !== btn.dataset.id);
        renderDashboard();
      });
    });
  }

  document.getElementById('orderSearch').addEventListener('input', drawTable);
  document.getElementById('orderStatusFilter').addEventListener('change', drawTable);
  document.getElementById('orderSourceFilter').addEventListener('change', drawTable);
  drawTable();
}

function openEditOrderModal(order) {
  const esc = s => String(s ?? '').replace(/"/g, '&quot;');
  const wilayaOpts = (ADMIN_DATA.wilayas || []).map(w =>
    `<option value="${w.code}" ${Number(w.code) === Number(order.wilayaCode) ? 'selected' : ''}>${String(w.code).padStart(2, '0')} - ${w.name} (منزل: ${w.homePrice} / مكتب: ${w.officePrice})</option>`
  ).join('');
  const prodOpts = (ADMIN_DATA.products || []).map(p =>
    `<option value="${p.id}" ${String(p.id) === String(order.productId) ? 'selected' : ''}>${p.name} (${p.price} دج)</option>`
  ).join('');
  const statusOpts = ORDER_STATUSES.map(s =>
    `<option value="${s.value}" ${order.status === s.value ? 'selected' : ''}>${s.label}</option>`
  ).join('');

  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `
    <div class="modal">
      <div class="toolbar">
        <h3>✏️ تعديل الطلبية: ${order.id}</h3>
        <button class="btn btn-outline" id="closeEditOrder">إلغاء</button>
      </div>
      <div id="editOrderErr" style="color:#b91c1c;font-weight:700;font-size:13px;margin-bottom:8px;"></div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label style="font-size:12px;font-weight:700;">اسم الزبون *</label><input id="eoName" value="${esc(order.customerName)}" /></div>
        <div><label style="font-size:12px;font-weight:700;">رقم الهاتف *</label><input id="eoPhone" value="${esc(order.phone)}" /></div>
      </div>
      <div style="margin-bottom:10px;">
        <label style="font-size:12px;font-weight:700;">المنتج</label>
        <select id="eoProduct">${prodOpts}</select>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label style="font-size:12px;font-weight:700;">اللون</label><input id="eoColor" value="${esc(order.color)}" /></div>
        <div><label style="font-size:12px;font-weight:700;">المقاس</label><input id="eoSize" value="${esc(order.size)}" /></div>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label style="font-size:12px;font-weight:700;">الولاية *</label><select id="eoWilaya">${wilayaOpts}</select></div>
        <div><label style="font-size:12px;font-weight:700;">البلدية</label><input id="eoCommune" value="${esc(order.commune)}" /></div>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label style="font-size:12px;font-weight:700;">طريقة التوصيل</label>
          <select id="eoDelivery">
            <option value="home" ${order.deliveryType !== 'office' ? 'selected' : ''}>🏠 للمنزل</option>
            <option value="office" ${order.deliveryType === 'office' ? 'selected' : ''}>🏢 للمكتب</option>
          </select>
        </div>
        <div><label style="font-size:12px;font-weight:700;">العنوان</label><input id="eoAddress" value="${esc(order.address)}" /></div>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label style="font-size:12px;font-weight:700;">سعر القطعة (دج)</label><input type="number" min="0" id="eoUnitPrice" value="${Number(order.unitPrice || 0)}" /></div>
        <div><label style="font-size:12px;font-weight:700;">الكمية</label><input type="number" min="1" max="50" id="eoQty" value="${Number(order.quantity || 1)}" /></div>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label style="font-size:12px;font-weight:700;">سعر التوصيل (دج)</label><input type="number" min="0" id="eoShipping" value="${Number(order.shippingFee || 0)}" /></div>
        <div><label style="font-size:12px;font-weight:700;">المجموع الكلي (دج)</label><input type="number" min="0" id="eoTotal" value="${Number(order.totalPrice || 0)}" style="font-weight:800;color:var(--primary);" /></div>
      </div>
      <div style="margin-bottom:10px;">
        <label style="font-size:12px;font-weight:700;">حالة الطلبية</label>
        <select id="eoStatus">${statusOpts}</select>
      </div>
      <div style="margin-bottom:12px;">
        <label style="font-size:12px;font-weight:700;">ملاحظات</label>
        <textarea id="eoNotes" rows="2">${esc(order.notes)}</textarea>
      </div>
      <button class="btn btn-primary" id="saveEditOrderBtn" style="width:100%;padding:11px;">حفظ التعديلات ✅</button>
    </div>
  `;
  document.body.appendChild(bg);
  bg.querySelector('#closeEditOrder').addEventListener('click', () => bg.remove());
  bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });

  function recalcTotal() {
    const up = Number(bg.querySelector('#eoUnitPrice').value) || 0;
    const q = Math.max(1, Number(bg.querySelector('#eoQty').value) || 1);
    const sh = Number(bg.querySelector('#eoShipping').value) || 0;
    bg.querySelector('#eoTotal').value = up * q + sh;
  }
  function recalcShipping() {
    const w = (ADMIN_DATA.wilayas || []).find(x => Number(x.code) === Number(bg.querySelector('#eoWilaya').value));
    if (w) {
      const dt = bg.querySelector('#eoDelivery').value;
      bg.querySelector('#eoShipping').value = dt === 'office' ? w.officePrice : w.homePrice;
      recalcTotal();
    }
  }
  bg.querySelector('#eoProduct').addEventListener('change', () => {
    const prod = (ADMIN_DATA.products || []).find(x => String(x.id) === String(bg.querySelector('#eoProduct').value));
    if (prod) {
      bg.querySelector('#eoUnitPrice').value = prod.price;
      recalcTotal();
    }
  });
  bg.querySelector('#eoWilaya').addEventListener('change', recalcShipping);
  bg.querySelector('#eoDelivery').addEventListener('change', recalcShipping);
  bg.querySelector('#eoUnitPrice').addEventListener('input', recalcTotal);
  bg.querySelector('#eoQty').addEventListener('input', recalcTotal);
  bg.querySelector('#eoShipping').addEventListener('input', recalcTotal);

  bg.querySelector('#saveEditOrderBtn').addEventListener('click', async () => {
    const btn = bg.querySelector('#saveEditOrderBtn');
    const errEl = bg.querySelector('#editOrderErr');
    errEl.textContent = '';
    btn.disabled = true;
    btn.textContent = 'جاري الحفظ...';
    try {
      const res = await fetch(`/api/admin/orders/${order.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: bg.querySelector('#eoName').value,
          phone: bg.querySelector('#eoPhone').value,
          productId: bg.querySelector('#eoProduct').value,
          color: bg.querySelector('#eoColor').value,
          size: bg.querySelector('#eoSize').value,
          wilayaCode: bg.querySelector('#eoWilaya').value,
          commune: bg.querySelector('#eoCommune').value,
          deliveryType: bg.querySelector('#eoDelivery').value,
          address: bg.querySelector('#eoAddress').value,
          unitPrice: Number(bg.querySelector('#eoUnitPrice').value),
          quantity: Number(bg.querySelector('#eoQty').value),
          shippingFee: Number(bg.querySelector('#eoShipping').value),
          totalPrice: Number(bg.querySelector('#eoTotal').value),
          status: bg.querySelector('#eoStatus').value,
          notes: bg.querySelector('#eoNotes').value
        })
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || 'تعذر حفظ التعديلات';
        btn.disabled = false;
        btn.textContent = 'حفظ التعديلات ✅';
        return;
      }
      const idx = ADMIN_DATA.orders.findIndex(x => x.id === data.order.id);
      if (idx !== -1) ADMIN_DATA.orders[idx] = data.order;
      bg.remove();
      renderDashboard();
      if (typeof showLiveToast === 'function') showLiveToast(`✅ تم تحديث الطلبية ${data.order.id}`);
    } catch {
      errEl.textContent = 'تعذر الاتصال بالخادم';
      btn.disabled = false;
      btn.textContent = 'حفظ التعديلات ✅';
    }
  });
}

function renderAbandonedTab() {
  const list = ADMIN_DATA.abandonedCarts || [];
  const el = document.getElementById('tabContent');
  if (!list.length) {
    el.innerHTML = '<p style="text-align:center;padding:30px;color:var(--muted);">لا توجد سلات متروكة حاليًا (عندما يكتب زائر اسمه أو هاتفه دون إكمال الطلب سيظهر هنا).</p>';
    return;
  }
  el.innerHTML = `
    <div class="toolbar">
      <h3>🛒 السلات المتروكة (${list.length})</h3>
      <span style="font-size:12px;color:var(--muted);">تواصل معهم بالهاتف أو واتساب لإغلاق البيع</span>
    </div>
    <table>
      <thead>
        <tr>
          <th>التاريخ</th>
          <th>الاسم</th>
          <th>الهاتف / واتساب</th>
          <th>المنتج والمقاس</th>
          <th>الولاية / البلدية</th>
          <th>إجراء</th>
        </tr>
      </thead>
      <tbody>
        ${list.map(a => {
          const wa = a.phone && a.phone.startsWith('0') ? '213' + a.phone.slice(1) : a.phone;
          return `
            <tr>
              <td style="font-size:11px;color:var(--muted);">${new Date(a.updatedAt).toLocaleString('fr-FR')}</td>
              <td><strong>${a.customerName || '—'}</strong></td>
              <td>
                ${a.phone ? `<a href="tel:${a.phone}" style="color:var(--primary);font-weight:700;">📞 ${a.phone}</a>` : '—'}
                ${wa ? `<br><a href="${buildAbandonedWaLink(a)}" target="_blank" style="color:#15803d;font-size:11px;font-weight:800;">💬 واتساب + صورة</a>` : ''}
              </td>
              <td>${a.productName}<br><span style="font-size:11px;color:var(--muted);">${a.color} | ${a.size}</span></td>
              <td>${a.wilayaName || '—'}${a.commune ? ' - ' + a.commune : ''}</td>
              <td style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn btn-primary convert-abn" data-id="${a.id}" style="background:#15803d;">تحويل لطلب ✅</button>
                <button class="btn btn-danger del-abn" data-id="${a.id}">حذف</button>
              </td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.convert-abn').forEach(btn => {
    btn.addEventListener('click', () => {
      const a = list.find(x => x.id === btn.dataset.id);
      if (a) openConvertAbandonedModal(a);
    });
  });
  document.querySelectorAll('.del-abn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/admin/abandoned/${btn.dataset.id}`, { method: 'DELETE' });
      ADMIN_DATA.abandonedCarts = ADMIN_DATA.abandonedCarts.filter(x => x.id !== btn.dataset.id);
      renderDashboard();
    });
  });
}

function openConvertAbandonedModal(abn) {
  let detectedWCode = '';
  const m = String(abn.wilayaName || '').match(/^(\d{1,2})\s*-/);
  if (m) detectedWCode = String(Number(m[1]));

  const wilayaOpts = (ADMIN_DATA.wilayas || []).map(w =>
    `<option value="${w.code}" ${String(w.code) === detectedWCode ? 'selected' : ''}>${String(w.code).padStart(2, '0')} - ${w.name} (منزل: ${w.homePrice} / مكتب: ${w.officePrice})</option>`
  ).join('');

  const prodOpts = (ADMIN_DATA.products || []).map(p =>
    `<option value="${p.id}" ${String(p.id) === String(abn.productId) ? 'selected' : ''}>${p.name} (${p.price} دج)</option>`
  ).join('');

  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `
    <div class="modal">
      <div class="toolbar">
        <h3>تحويل السلة المتروكة إلى طلبية ✅</h3>
        <button class="btn btn-outline" id="closeConvModal">إغلاق</button>
      </div>
      <div id="convErr" style="color:#b91c1c;font-weight:700;font-size:13px;margin-bottom:8px;"></div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label style="font-size:12px;font-weight:700;">الاسم *</label><input id="convName" value="${(abn.customerName || '').replace(/"/g, '&quot;')}" /></div>
        <div><label style="font-size:12px;font-weight:700;">الهاتف *</label><input id="convPhone" value="${(abn.phone || '').replace(/"/g, '&quot;')}" /></div>
      </div>
      <div style="margin-bottom:10px;">
        <label style="font-size:12px;font-weight:700;">المنتج</label>
        <select id="convProduct">${prodOpts}</select>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label style="font-size:12px;font-weight:700;">اللون</label><input id="convColor" value="${(abn.color || '').replace(/"/g, '&quot;')}" /></div>
        <div><label style="font-size:12px;font-weight:700;">المقاس</label><input id="convSize" value="${(abn.size || '').replace(/"/g, '&quot;')}" /></div>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label style="font-size:12px;font-weight:700;">الولاية *</label>
          <select id="convWilaya"><option value="">اختر الولاية...</option>${wilayaOpts}</select>
        </div>
        <div><label style="font-size:12px;font-weight:700;">البلدية</label><input id="convCommune" value="${(abn.commune || '').replace(/"/g, '&quot;')}" /></div>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label style="font-size:12px;font-weight:700;">التوصيل</label>
          <select id="convDelivery">
            <option value="home">للمنزل</option>
            <option value="office">للمكتب</option>
          </select>
        </div>
        <div><label style="font-size:12px;font-weight:700;">الكمية</label><input type="number" min="1" max="20" id="convQty" value="1" /></div>
      </div>
      <div style="margin-bottom:12px;">
        <label style="font-size:12px;font-weight:700;">العنوان / ملاحظة</label>
        <input id="convAddr" placeholder="العنوان أو ملاحظة..." />
      </div>
      <button class="btn btn-primary" id="confirmConvBtn" style="width:100%;background:#15803d;padding:11px;">تأكيد التحويل لطلبية ✅</button>
    </div>
  `;
  document.body.appendChild(bg);
  bg.querySelector('#closeConvModal').addEventListener('click', () => bg.remove());
  bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });

  bg.querySelector('#confirmConvBtn').addEventListener('click', async () => {
    const btn = bg.querySelector('#confirmConvBtn');
    const errEl = bg.querySelector('#convErr');
    errEl.textContent = '';
    btn.disabled = true;
    btn.textContent = 'جاري التحويل...';
    try {
      const res = await fetch(`/api/admin/abandoned/${abn.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: bg.querySelector('#convName').value,
          phone: bg.querySelector('#convPhone').value,
          productId: bg.querySelector('#convProduct').value,
          color: bg.querySelector('#convColor').value,
          size: bg.querySelector('#convSize').value,
          wilayaCode: bg.querySelector('#convWilaya').value,
          commune: bg.querySelector('#convCommune').value,
          deliveryType: bg.querySelector('#convDelivery').value,
          quantity: bg.querySelector('#convQty').value,
          address: bg.querySelector('#convAddr').value
        })
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || 'تعذر التحويل';
        btn.disabled = false;
        btn.textContent = 'تأكيد التحويل لطلبية ✅';
        return;
      }
      ADMIN_DATA.orders.unshift(data.order);
      ADMIN_DATA.abandonedCarts = ADMIN_DATA.abandonedCarts.filter(x => x.id !== abn.id);
      bg.remove();
      ACTIVE_TAB = 'orders';
      renderDashboard();
      if (typeof showLiveToast === 'function') {
        showLiveToast(`✅ تم تحويل السلة إلى طلبية رقم ${data.order.id}`);
      }
    } catch {
      errEl.textContent = 'تعذر الاتصال بالخادم';
      btn.disabled = false;
      btn.textContent = 'تأكيد التحويل لطلبية ✅';
    }
  });
}

function renderProductsTab() {
  const el = document.getElementById('tabContent');
  el.innerHTML = `
    <div class="toolbar">
      <h3>إدارة المنتجات</h3>
      <button class="btn btn-primary" id="addProductBtn">+ إضافة منتج جديد</button>
    </div>
    <table>
      <thead>
        <tr>
          <th>الصورة</th>
          <th>اسم الموديل</th>
          <th>السعر</th>
          <th>المقاسات</th>
          <th>الألوان</th>
          <th>المخزون</th>
          <th>الحالة</th>
          <th>تعديل / حذف</th>
        </tr>
      </thead>
      <tbody>
        ${ADMIN_DATA.products.map(p => {
          const vVals = Object.values(p.variantStock || {}).filter(v => v !== null && v !== undefined && v !== '');
          const tracked = (p.colors || []).filter(c => c.stock !== null && c.stock !== undefined && c.stock !== '');
          const totalStock = vVals.length ? vVals.reduce((s, v) => s + Number(v || 0), 0) : tracked.reduce((s, c) => s + Number(c.stock || 0), 0);
          const hasTracking = vVals.length > 0 || tracked.length > 0;
          const stockText = hasTracking ? (totalStock > 0 ? `${totalStock} قطعة${vVals.length ? ' (تركيبات)' : ''}` : '<span style="color:#b91c1c;font-weight:700;">نفذ (0)</span>') : '<span style="color:var(--muted);">مفتوح</span>';
          return `
          <tr>
            <td><img src="${p.colors?.[0]?.image || ''}" style="width:46px;height:60px;object-fit:cover;border-radius:6px;" /></td>
            <td><strong>${p.name}</strong>${p.featured ? ' <span style="color:#c59b27;font-size:11px;">★ مميز</span>' : ''}</td>
            <td><strong>${p.price} دج</strong>${p.oldPrice ? `<br><span style="text-decoration:line-through;color:var(--muted);font-size:11px;">${p.oldPrice} دج</span>` : ''}</td>
            <td>${(p.sizes || []).join(', ')}</td>
            <td>${(p.colors || []).length} ألوان</td>
            <td>${stockText}</td>
            <td>${p.active !== false ? '✅ نشط' : '⛔ مخفي'}</td>
            <td style="display:flex;gap:6px;">
              <button class="btn btn-outline edit-prod" data-id="${p.id}">تعديل</button>
              <button class="btn btn-danger del-prod" data-id="${p.id}">حذف</button>
            </td>
          </tr>
        `;
        }).join('')}
      </tbody>
    </table>
  `;

  document.getElementById('addProductBtn').addEventListener('click', () => openProductModal(null));
  document.querySelectorAll('.edit-prod').forEach(b => {
    b.addEventListener('click', () => {
      const p = ADMIN_DATA.products.find(x => String(x.id) === String(b.dataset.id));
      openProductModal(p);
    });
  });
  document.querySelectorAll('.del-prod').forEach(b => {
    b.addEventListener('click', async () => {
      if (!confirm('حذف المنتج نهائيًا؟')) return;
      await fetch(`/api/admin/products/${b.dataset.id}`, { method: 'DELETE' });
      ADMIN_DATA.products = ADMIN_DATA.products.filter(x => String(x.id) !== String(b.dataset.id));
      renderDashboard();
    });
  });
}

function openProductModal(product) {
  const isNew = !product;
  const p = product ? JSON.parse(JSON.stringify(product)) : {
    name: '', price: 3000, oldPrice: '', fabric: '', description: '',
    sizes: ['M', 'L', 'XL', '2XL'], featured: false, active: true,
    colors: [{ name: 'أسود', hex: '#111827', image: '', inStock: true }],
    variantStock: {}
  };
  if (!p.variantStock || typeof p.variantStock !== 'object') p.variantStock = {};

  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `
    <div class="modal">
      <h3 style="margin-bottom:14px;">${isNew ? 'إضافة منتج جديد' : 'تعديل: ' + p.name}</h3>
      <div class="grid-2" style="margin-bottom:10px;">
        <div><label>اسم الموديل *</label><input id="pName" value="${p.name}" /></div>
        <div><label>القماش</label><input id="pFabric" value="${p.fabric || ''}" /></div>
        <div><label>السعر الحالي (دج) *</label><input type="number" id="pPrice" value="${p.price}" /></div>
        <div><label>السعر القديم (اختياري للخصم)</label><input type="number" id="pOldPrice" value="${p.oldPrice || ''}" /></div>
      </div>
      <div style="margin-bottom:10px;"><label>المقاسات (مفصولة بفاصلة ,)</label><input id="pSizes" value="${(p.sizes || []).join(', ')}" /></div>
      <div style="margin-bottom:10px;"><label>وصف المنتج</label><textarea id="pDesc" rows="3">${p.description || ''}</textarea></div>
      <div style="display:flex;gap:16px;margin-bottom:14px;">
        <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" id="pActive" ${p.active !== false ? 'checked' : ''} style="width:auto;" /> ظاهر في المتجر</label>
        <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" id="pFeatured" ${p.featured ? 'checked' : ''} style="width:auto;" /> منتج مميز</label>
      </div>
      <div style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <strong>الألوان والصور والمخزون (اترك المخزون فارغًا للكمية المفتوحة)</strong>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <label class="btn btn-primary" style="margin:0;cursor:pointer;background:#15803d;">📸 رفع صور متعددة<input type="file" accept="image/*" multiple id="multiUploadInput" style="display:none;" /></label>
          <button type="button" class="btn btn-outline" id="addColorBtn">+ لون</button>
        </div>
      </div>
      <div id="uploadStatusMsg" style="font-size:12px;font-weight:700;margin-bottom:8px;"></div>
      <div id="colorsList"></div>
      <div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong>📊 تتبع مخزون التركيبات (اللون × المقاس)</strong>
          <span style="font-size:11px;color:var(--muted);">اترك الخانة فارغة إذا غير محدد</span>
        </div>
        <div id="variantMatrixWrap" style="overflow-x:auto;"></div>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;justify-content:flex-end;">
        <button type="button" class="btn btn-outline" id="closeModalBtn">إلغاء</button>
        <button type="button" class="btn btn-primary" id="saveProductBtn">حفظ المنتج</button>
      </div>
    </div>
  `;
  document.body.appendChild(bg);

  async function compressAndUploadImage(file) {
    let fileToSend = file;
    try {
      if (file.size > 900 * 1024 && file.type.startsWith('image/')) {
        const bitmap = await createImageBitmap(file);
        const maxW = 1200;
        const scale = bitmap.width > maxW ? maxW / bitmap.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
        if (blob) fileToSend = new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' });
      }
    } catch {}
    const fd = new FormData();
    fd.append('image', fileToSend);
    const r = await fetch('/api/admin/upload', { method: 'POST', body: fd });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.url) throw new Error(d.error || 'فشل رفع الصورة');
    return d.url;
  }

  function setUploadMsg(text, isErr) {
    const el = bg.querySelector('#uploadStatusMsg');
    if (!el) return;
    el.style.color = isErr ? '#b91c1c' : '#15803d';
    el.textContent = text;
  }

  function drawColors() {
    const list = bg.querySelector('#colorsList');
    list.innerHTML = p.colors.map((c, idx) => `
      <div class="color-row">
        <div class="color-thumb">${c.image ? `<img src="${c.image}" alt="" />` : '📷'}</div>
        <input type="text" placeholder="اسم اللون" value="${c.name}" data-idx="${idx}" data-f="name" />
        <input type="color" value="${c.hex || '#5b1e4d'}" data-idx="${idx}" data-f="hex" style="height:34px;padding:2px;" />
        <input type="text" placeholder="رابط الصورة أو ارفع" value="${c.image || ''}" data-idx="${idx}" data-f="image" />
        <input type="number" min="0" placeholder="المخزون" title="عدد القطع المتوفرة (اتركه فارغًا إذا غير محدود)" value="${c.stock !== null && c.stock !== undefined ? c.stock : ''}" data-idx="${idx}" data-f="stock" />
        <label style="display:flex;align-items:center;gap:4px;font-size:12px;white-space:nowrap;"><input type="checkbox" class="in-stock-chk" data-idx="${idx}" ${c.inStock !== false ? 'checked' : ''} style="width:auto;" /> متوفر</label>
        <label class="btn btn-outline" style="margin:0;cursor:pointer;white-space:nowrap;">📤 رفع<input type="file" accept="image/*" class="up-img" data-idx="${idx}" style="display:none;" /></label>
        <button type="button" class="btn btn-danger rm-color" data-idx="${idx}">×</button>
      </div>
    `).join('');

    list.querySelectorAll('input[data-f]').forEach(inp => {
      inp.addEventListener('input', () => {
        const f = inp.dataset.f;
        const c = p.colors[inp.dataset.idx];
        if (f === 'stock') {
          c.stock = inp.value === '' ? null : Math.max(0, Number(inp.value));
          if (c.stock === 0) c.inStock = false;
          else if (c.stock > 0) c.inStock = true;
        } else {
          c[f] = inp.value;
          if (f === 'image') {
            const thumb = inp.closest('.color-row')?.querySelector('.color-thumb');
            if (thumb) thumb.innerHTML = inp.value ? `<img src="${inp.value}" alt="" />` : '📷';
          }
        }
      });
    });
    list.querySelectorAll('.in-stock-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        p.colors[chk.dataset.idx].inStock = chk.checked;
      });
    });
    list.querySelectorAll('.rm-color').forEach(btn => {
      btn.addEventListener('click', () => { p.colors.splice(Number(btn.dataset.idx), 1); drawColors(); drawVariantMatrix(); });
    });
    list.querySelectorAll('.up-img').forEach(fileInp => {
      fileInp.addEventListener('change', async () => {
        const file = fileInp.files[0];
        if (!file) return;
        const idx = Number(fileInp.dataset.idx);
        setUploadMsg('⏳ جاري رفع الصورة...', false);
        try {
          const url = await compressAndUploadImage(file);
          p.colors[idx].image = url;
          setUploadMsg('✅ تم رفع الصورة بنجاح (محفوظة دائماً في قاعدة البيانات)', false);
          drawColors();
        } catch (err) {
          setUploadMsg(`❌ ${err.message}`, true);
        }
      });
    });
  }

  bg.querySelector('#multiUploadInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploadMsg(`⏳ جاري رفع ${files.length} صور...`, false);
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      try {
        const url = await compressAndUploadImage(files[i]);
        const emptySlot = p.colors.find(c => !c.image);
        if (emptySlot) {
          emptySlot.image = url;
        } else {
          p.colors.push({ name: `لون ${p.colors.length + 1}`, hex: '#5b1e4d', image: url, inStock: true });
        }
        ok++;
        drawColors();
        drawVariantMatrix();
      } catch (err) {
        setUploadMsg(`❌ فشل رفع ${files[i].name}: ${err.message}`, true);
      }
    }
    e.target.value = '';
    if (ok) setUploadMsg(`✅ تم رفع ${ok} من ${files.length} صور بنجاح — عدّل أسماء الألوان واضغط حفظ المنتج!`, false);
  });

  function drawVariantMatrix() {
    const wrap = bg.querySelector('#variantMatrixWrap');
    const sizesArr = bg.querySelector('#pSizes').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!sizesArr.length || !p.colors.length) {
      wrap.innerHTML = '<p style="font-size:12px;color:var(--muted);">أضف ألوان ومقاسات لعرض جدول التركيبات</p>';
      return;
    }
    wrap.innerHTML = `
      <table style="font-size:12px;">
        <thead>
          <tr>
            <th>اللون \\ المقاس</th>
            ${sizesArr.map(s => `<th style="text-align:center;">${s}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${p.colors.map(c => `
            <tr>
              <td><strong>${c.name}</strong></td>
              ${sizesArr.map(s => {
                const key = `${c.name}|${s}`;
                const val = p.variantStock[key] !== null && p.variantStock[key] !== undefined ? p.variantStock[key] : '';
                return `<td style="padding:4px;"><input type="number" min="0" placeholder="∞" data-vkey="${key.replace(/"/g, '&quot;')}" value="${val}" style="width:60px;text-align:center;padding:4px;" /></td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    wrap.querySelectorAll('input[data-vkey]').forEach(inp => {
      inp.addEventListener('input', () => {
        const k = inp.dataset.vkey;
        if (inp.value === '') delete p.variantStock[k];
        else p.variantStock[k] = Math.max(0, Number(inp.value));
      });
    });
  }

  drawColors();
  drawVariantMatrix();
  bg.querySelector('#pSizes').addEventListener('input', drawVariantMatrix);
  bg.querySelector('#addColorBtn').addEventListener('click', () => {
    p.colors.push({ name: 'لون جديد', hex: '#5b1e4d', image: '', inStock: true });
    drawColors();
    drawVariantMatrix();
  });
  bg.querySelector('#closeModalBtn').addEventListener('click', () => bg.remove());
  bg.querySelector('#saveProductBtn').addEventListener('click', async () => {
    const payload = {
      name: bg.querySelector('#pName').value,
      fabric: bg.querySelector('#pFabric').value,
      price: Number(bg.querySelector('#pPrice').value),
      oldPrice: bg.querySelector('#pOldPrice').value ? Number(bg.querySelector('#pOldPrice').value) : null,
      sizes: bg.querySelector('#pSizes').value.split(',').map(s => s.trim()).filter(Boolean),
      description: bg.querySelector('#pDesc').value,
      active: bg.querySelector('#pActive').checked,
      featured: bg.querySelector('#pFeatured').checked,
      colors: p.colors,
      variantStock: p.variantStock
    };
    const url = isNew ? '/api/admin/products' : `/api/admin/products/${p.id}`;
    const method = isNew ? 'POST' : 'PUT';
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (res.ok) {
      bg.remove();
      initAdmin();
    }
  });
}

function renderWilayasTab() {
  const el = document.getElementById('tabContent');
  el.innerHTML = `
    <div class="toolbar">
      <h3>أسعار التوصيل لـ 58 ولاية (دج)</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" id="syncEcoFeesBtn">🔄 مزامنة الأسعار من Ecotrack</button>
        <button class="btn btn-primary" id="saveWilayasBtn">حفظ جميع الأسعار ✅</button>
      </div>
    </div>
    <table>
      <thead><tr><th>الرقم</th><th>الولاية</th><th>سعر التوصيل للمكتب (دج)</th><th>سعر التوصيل للمنزل (دج)</th></tr></thead>
      <tbody>
        ${ADMIN_DATA.wilayas.map((w, idx) => `
          <tr>
            <td>${String(w.code).padStart(2, '0')}</td>
            <td><strong>${w.name}</strong></td>
            <td><input type="number" class="w-office" data-idx="${idx}" value="${w.officePrice}" style="width:120px;" /></td>
            <td><input type="number" class="w-home" data-idx="${idx}" value="${w.homePrice}" style="width:120px;" /></td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.w-office').forEach(i => i.addEventListener('input', () => { ADMIN_DATA.wilayas[i.dataset.idx].officePrice = Number(i.value); }));
  document.querySelectorAll('.w-home').forEach(i => i.addEventListener('input', () => { ADMIN_DATA.wilayas[i.dataset.idx].homePrice = Number(i.value); }));
  document.getElementById('syncEcoFeesBtn').addEventListener('click', async () => {
    const btn = document.getElementById('syncEcoFeesBtn');
    btn.disabled = true;
    btn.textContent = 'جاري المزامنة...';
    const res = await fetch('/api/admin/wilayas/sync-ecotrack', { method: 'POST' });
    const d = await res.json();
    if (!res.ok) {
      alert(d.error || 'فشل جلب الأسعار من Ecotrack');
      btn.disabled = false;
      btn.textContent = '🔄 مزامنة الأسعار من Ecotrack';
      return;
    }
    ADMIN_DATA.wilayas = d.wilayas;
    alert('تم تحديث أسعار التوصيل لـ 58 ولاية من Ecotrack بنجاح ✅');
    renderWilayasTab();
  });

  document.getElementById('saveWilayasBtn').addEventListener('click', async () => {
    const res = await fetch('/api/admin/wilayas', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wilayas: ADMIN_DATA.wilayas })
    });
    if (res.ok) alert('تم حفظ أسعار التوصيل بنجاح ✅');
  });
}

function renderSettingsTab() {
  const s = ADMIN_DATA.settings;
  const el = document.getElementById('tabContent');
  el.innerHTML = `
    <h3 style="margin-bottom:14px;">إعدادات المتجر والتواصل و Meta Pixel</h3>
    <form id="settingsForm" class="grid-2">
      <div><label>اسم المتجر</label><input id="sName" value="${s.storeName || ''}" /></div>
      <div><label>Meta Pixel ID</label><input id="sPixel" value="${s.metaPixelId || ''}" placeholder="1454649836744235" /></div>
      <div><label>TikTok Pixel ID</label><input id="sTtPixel" value="${s.tiktokPixelId ?? 'DCPB85BC77U2DH3IA89G'}" placeholder="DCPB85BC77U2DH3IA89G" /></div>
      <div><label>العنوان الرئيسي (Hero)</label><input id="sHeroTitle" value="${s.heroTitle || ''}" /></div>
      <div><label>الوصف الفرعي (Hero)</label><input id="sHeroSub" value="${s.heroSubtitle || ''}" /></div>
      <div><label>شريط الإعلان العلوي</label><input id="sPromo" value="${s.promoBanner || ''}" /></div>
      <div><label>شارة الضمان</label><input id="sGuarantee" value="${s.guaranteeBadge || ''}" /></div>
      <div><label>رقم الهاتف</label><input id="sPhone" value="${s.phone || ''}" /></div>
      <div><label>رقم واتساب (بصيغة 213...)</label><input id="sWhatsapp" value="${s.whatsapp || ''}" /></div>
      <div><label>رابط فيسبوك</label><input id="sFb" value="${s.facebookUrl || ''}" /></div>
      <div><label>رابط إنستغرام</label><input id="sIg" value="${s.instagramUrl || ''}" /></div>
      <div><label>رابط Ecotrack</label><input id="sEcoUrl" value="${s.ecotrackUrl || 'https://allolivraison.ecotrack.dz'}" /></div>
      <div><label>Ecotrack API Token ${s.ecotrackConfigured ? '(مضبوط ✅)' : ''}</label><input type="password" id="sEcoToken" placeholder="اتركه فارغًا للإبقاء على التوكن الحالي" /></div>
      <div><label>Telegram Bot Token ${s.telegramConfigured ? '(مضبوط ✅)' : ''}</label><input type="password" id="sTgToken" placeholder="من @BotFather (اختياري)" /></div>
      <div><label>Telegram Chat ID</label><input id="sTgChat" value="${s.telegramChatId || ''}" placeholder="رقم حسابك أو مجموعتك في تيليغرام" /></div>
      <div><label>كلمة مرور جديدة للوحة التحكم (اختياري)</label><input type="password" id="sPass" placeholder="اتركه فارغًا لعدم التغيير" /></div>
      <div style="display:flex;align-items:flex-end;gap:8px;">
        <button type="button" class="btn btn-outline" id="testTgBtn" style="white-space:nowrap;">🧪 تجربة تيليغرام</button>
        <button type="submit" class="btn btn-primary" style="width:100%;padding:10px;">حفظ الإعدادات ✅</button>
      </div>
    </form>
  `;
  document.getElementById('settingsForm').addEventListener('submit', async e => {
    e.preventDefault();
    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeName: document.getElementById('sName').value,
        metaPixelId: document.getElementById('sPixel').value,
        tiktokPixelId: document.getElementById('sTtPixel').value,
        heroTitle: document.getElementById('sHeroTitle').value,
        heroSubtitle: document.getElementById('sHeroSub').value,
        promoBanner: document.getElementById('sPromo').value,
        guaranteeBadge: document.getElementById('sGuarantee').value,
        phone: document.getElementById('sPhone').value,
        whatsapp: document.getElementById('sWhatsapp').value,
        facebookUrl: document.getElementById('sFb').value,
        instagramUrl: document.getElementById('sIg').value,
        ecotrackUrl: document.getElementById('sEcoUrl').value,
        ecotrackToken: document.getElementById('sEcoToken').value,
        telegramBotToken: document.getElementById('sTgToken').value,
        telegramChatId: document.getElementById('sTgChat').value,
        newPassword: document.getElementById('sPass').value
      })
    });
    if (res.ok) {
      alert('تم حفظ الإعدادات بنجاح ✅');
      initAdmin();
    }
  });
  document.getElementById('testTgBtn')?.addEventListener('click', async () => {
    const r = await fetch('/api/admin/telegram/test', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) { alert(d.error || 'فشل إرسال إشعار تيليغرام'); return; }
    alert('تم إرسال رسالة التجربة إلى تيليغرام بنجاح ✅');
  });
}

initAdmin();
