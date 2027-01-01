let STORE_DATA = null;
let pixelInitialized = false;
let ttPixelInitialized = false;

function initMetaPixel(pixelIds) {
  const ids = (Array.isArray(pixelIds) ? pixelIds : [pixelIds]).map(x => String(x || '').trim()).filter(Boolean);
  if (!ids.length || pixelInitialized) return;
  pixelInitialized = true;
  !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
  n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
  n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
  t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
  document,'script','https://connect.facebook.net/en_US/fbevents.js');
  ids.forEach(id => window.fbq('init', id));
}

function initTikTokPixel(pixelId) {
  const id = String(pixelId || '').trim();
  if (!id || ttPixelInitialized) return;
  ttPixelInitialized = true;
  !function (w, d, t) {
    w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js",o=n&&n.partner;ttq._i=ttq._i||{};ttq._i[e]=[];ttq._i[e]._u=r;ttq._t=ttq._t||{};ttq._t[e]=+new Date;ttq._o=ttq._o||{};ttq._o[e]=n||{};var n2=document.createElement("script");n2.type="text/javascript";n2.async=!0;n2.src=r+"?sdkid="+e+"&lib="+t;var s=document.getElementsByTagName("script")[0];s.parentNode.insertBefore(n2,s)};
    ttq.load(id);
  }(window, document, 'ttq');
}

function trackPixel(event, params, eventId) {
  const eid = eventId || ('evt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  if (typeof window.fbq === 'function') {
    window.fbq('track', event, params || {}, { eventID: eid });
  }
  if (ttPixelInitialized && window.ttq) {
    const ttMap = {
      PageView: 'PageView',
      ViewContent: 'ViewContent',
      AddToCart: 'AddToCart',
      InitiateCheckout: 'InitiateCheckout',
      Purchase: 'CompletePayment'
    };
    const ttEv = ttMap[event];
    if (ttEv === 'PageView') {
      window.ttq.page();
    } else if (ttEv) {
      const p = params || {};
      const ttData = {
        content_type: 'product',
        currency: p.currency || 'DZD',
        value: Number(p.value) || 0
      };
      if (Array.isArray(p.content_ids) && p.content_ids.length) ttData.content_id = String(p.content_ids[0]);
      if (p.content_name) ttData.content_name = p.content_name;
      if (p.num_items) ttData.quantity = Number(p.num_items) || 1;
      window.ttq.track(ttEv, ttData);
    }
  }
  if (event !== 'Purchase') {
    fetch('/api/capi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventName: event,
        eventId: eid,
        sourceUrl: window.location.href,
        customData: params || {}
      })
    }).catch(() => {});
  }
}

const STATUS_LABELS = {
  pending: 'جديد / قيد التأكيد',
  confirmed: 'مؤكدة',
  shipped: 'في التوصيل',
  delivered: 'تم التسليم',
  cancelled: 'ملغاة'
};

function captureAttribution() {
  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = (params.get('utm_source') || '').trim().toLowerCase();
    const utmMedium = (params.get('utm_medium') || '').trim();
    const utmCampaign = (params.get('utm_campaign') || '').trim();
    const utmContent = (params.get('utm_content') || '').trim();
    const fbclid = (params.get('fbclid') || '').trim();
    const ttclid = (params.get('ttclid') || '').trim();
    const ref = (document.referrer || '').trim();

    let detectedSource = '';
    if (utmSource) detectedSource = utmSource;
    else if (ttclid || /tiktok\.com/i.test(ref)) detectedSource = 'tiktok';
    else if (fbclid || /(facebook\.com|fb\.com|instagram\.com|l\.instagram\.com|lm\.facebook\.com)/i.test(ref)) detectedSource = 'meta';

    const existing = getAttribution();
    const hasNewAdParams = !!(utmSource || utmCampaign || utmContent || fbclid || ttclid);
    if (hasNewAdParams || !existing.source) {
      const next = {
        source: detectedSource || existing.source || 'direct',
        utm_source: utmSource || (hasNewAdParams ? '' : existing.utm_source || ''),
        utm_medium: utmMedium || (hasNewAdParams ? '' : existing.utm_medium || ''),
        utm_campaign: utmCampaign || (hasNewAdParams ? '' : existing.utm_campaign || ''),
        utm_content: utmContent || (hasNewAdParams ? '' : existing.utm_content || ''),
        fbclid: fbclid || (hasNewAdParams ? '' : existing.fbclid || ''),
        ttclid: ttclid || (hasNewAdParams ? '' : existing.ttclid || ''),
        referrer: ref || existing.referrer || '',
        landingPath: window.location.pathname + window.location.search,
        capturedAt: new Date().toISOString()
      };
      localStorage.setItem('cmd_attr', JSON.stringify(next));
    }
  } catch (e) {}
}

function getAttribution() {
  try {
    return JSON.parse(localStorage.getItem('cmd_attr') || '{}') || {};
  } catch (e) {
    return {};
  }
}

captureAttribution();

async function loadStore() {
  const res = await fetch('/api/store');
  STORE_DATA = await res.json();
  const s = STORE_DATA.settings;

  document.title = `${s.storeName} — متجر الجبب النسائية`;
  document.getElementById('brandName').textContent = s.storeName;
  document.getElementById('footerBrand').textContent = s.storeName;
  document.getElementById('promoBar').textContent = s.promoBanner || '';

  const contactDiv = document.getElementById('footerContact');
  contactDiv.innerHTML = '<h4>تواصل معنا</h4>';
  if (s.phone) contactDiv.innerHTML += `<a href="tel:${s.phone}">📞 الهاتف: ${s.phone}</a>`;
  if (s.whatsapp) contactDiv.innerHTML += `<a href="https://wa.me/${s.whatsapp}" target="_blank">💬 واتساب مباشر</a>`;
  if (s.facebookUrl) contactDiv.innerHTML += `<a href="${s.facebookUrl}" target="_blank">📘 صفحة فيسبوك</a>`;
  if (s.instagramUrl) contactDiv.innerHTML += `<a href="${s.instagramUrl}" target="_blank">📸 إنستغرام</a>`;

  captureAttribution();
  initMetaPixel([s.metaPixelId, ...(s.extraPixelIds || [])]);
  initTikTokPixel(s.tiktokPixelId);
  route();
}

function navigate(url) {
  history.pushState({}, '', url);
  captureAttribution();
  window.scrollTo(0, 0);
  route();
}

window.addEventListener('popstate', route);
document.addEventListener('click', e => {
  const link = e.target.closest('a');
  if (link && link.getAttribute('href')?.startsWith('/') && !link.getAttribute('href').startsWith('/admin') && !link.target) {
    e.preventDefault();
    navigate(link.getAttribute('href'));
  }
});

function getVisitorId() {
  let vid = localStorage.getItem('cmd_vid');
  if (!vid) {
    vid = 'v_' + Math.random().toString(36).slice(2, 11);
    localStorage.setItem('cmd_vid', vid);
  }
  return vid;
}

function recordSiteView() {
  const attr = getAttribution();
  fetch('/api/track-view', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visitorId: getVisitorId(), source: attr.source || 'direct' })
  }).catch(() => {});
}

function route() {
  if (!STORE_DATA) return;
  const path = window.location.pathname;
  if (pixelInitialized) trackPixel('PageView');
  recordSiteView();
  if (path.startsWith('/product/')) {
    const id = path.split('/product/')[1];
    renderProduct(id);
  } else if (path === '/track-order') {
    renderTrackOrder();
  } else {
    renderHome();
  }
}

let activeScrollHandler = null;
function detachScrollTracker() {
  if (activeScrollHandler) {
    window.removeEventListener('scroll', activeScrollHandler);
    activeScrollHandler = null;
  }
}

function sendBehavior(payload) {
  fetch('/api/track-behavior', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(() => {});
}

function renderHome() {
  detachScrollTracker();
  document.body.classList.remove('has-sticky-bar');
  const { settings, products } = STORE_DATA;
  const app = document.getElementById('app');

  const cardsHtml = products.map(p => {
    const mainImg = p.colors?.[0]?.image || '';
    const discount = p.oldPrice && p.oldPrice > p.price
      ? Math.round(((p.oldPrice - p.price) / p.oldPrice) * 100)
      : 0;
    const dots = (p.colors || []).map(c => `<span class="swatch-dot" title="${c.name}" style="background:${c.hex || '#5b1e4d'}"></span>`).join('');
    return `
      <article class="card">
        <a href="/product/${p.id}" class="card-img-wrap">
          <img src="${mainImg}" alt="${p.name}" loading="lazy" />
          ${p.featured ? '<span class="badge-featured">مميز</span>' : ''}
          ${discount ? `<span class="badge-discount">-${discount}%</span>` : ''}
        </a>
        <div class="card-body">
          <a href="/product/${p.id}" class="card-title">${p.name}</a>
          <div class="price-row">
            <span class="price-now">${p.price} دج</span>
            ${p.oldPrice ? `<span class="price-old">${p.oldPrice} دج</span>` : ''}
          </div>
          <div class="swatch-preview">${dots}</div>
          <div style="font-size:12px;color:var(--muted);">المقاسات: ${(p.sizes || []).join(' - ')}</div>
          <a href="/product/${p.id}" class="btn btn-primary" style="margin-top:auto;">اطلب الآن</a>
        </div>
      </article>
    `;
  }).join('');

  app.innerHTML = `
    <section class="hero">
      <h1>${settings.heroTitle}</h1>
      <p>${settings.heroSubtitle}</p>
      <div class="guarantee-pill">${settings.guaranteeBadge}</div>
    </section>
    <div class="section-title">
      <span>الموديلات المتوفرة (${products.length})</span>
      <span class="section-hint">اهبطي لتحت باش تشوفي كامل الموديلات 👇</span>
    </div>
    <section class="products-grid">${cardsHtml}</section>
  `;

  sendBehavior({ type: 'home' });
  let sent50 = false;
  let sent90 = false;
  activeScrollHandler = () => {
    const docH = Math.max(1, document.documentElement.scrollHeight);
    const pct = ((window.scrollY + window.innerHeight) / docH) * 100;
    if (!sent50 && pct >= 50) {
      sent50 = true;
      sendBehavior({ type: 'scroll50' });
    }
    if (!sent90 && pct >= 88) {
      sent90 = true;
      sendBehavior({ type: 'scroll90' });
      detachScrollTracker();
    }
  };
  window.addEventListener('scroll', activeScrollHandler, { passive: true });
}

function renderProduct(id) {
  detachScrollTracker();
  const product = STORE_DATA.products.find(p => String(p.id) === String(id));
  const app = document.getElementById('app');
  if (!product) {
    app.innerHTML = `<div class="track-card" style="text-align:center;"><h2>المنتج غير موجود</h2><br><a href="/" class="btn btn-primary">العودة للمتجر</a></div>`;
    return;
  }

  trackPixel('ViewContent', {
    content_ids: [product.id],
    content_name: product.name,
    content_type: 'product',
    value: product.price,
    currency: 'DZD'
  });
  sendBehavior({ type: 'product', productId: product.id, productName: product.name });

  const colors = product.colors || [];
  let selectedColorIdx = Math.max(0, colors.findIndex(c => c.inStock !== false));
  let selectedSize = (product.sizes || [])[0] || '';
  let qty = 1;
  let deliveryType = 'home';

  const discount = product.oldPrice && product.oldPrice > product.price
    ? Math.round(((product.oldPrice - product.price) / product.oldPrice) * 100)
    : 0;

  const wilayaOptions = STORE_DATA.wilayas.map(w =>
    `<option value="${w.code}">${String(w.code).padStart(2, '0')} - ${w.name}</option>`
  ).join('');

  const isNejma = String(product.id) === '1798040834199' || (product.name || '').includes('نجمة');
  const relatedProducts = isNejma ? [] : (STORE_DATA.products || []).filter(p => String(p.id) !== String(product.id));
  const relatedHtml = relatedProducts.length ? `
    <section class="related-section">
      <h2 class="related-title">قد يعجبك أيضاً</h2>
      <div class="related-grid">
        ${relatedProducts.map(rp => {
          const rImg = rp.colors?.[0]?.image || '';
          const hasDisc = rp.oldPrice && rp.oldPrice > rp.price;
          return `
            <a href="/product/${rp.id}" class="related-card">
              <div class="related-img-wrap">
                <img src="${rImg}" alt="${rp.name}" loading="lazy" />
                ${hasDisc ? '<span class="related-badge">تخفيض</span>' : ''}
              </div>
              <div class="related-body">
                <div class="related-name">${rp.name}</div>
                <div class="related-price">
                  <span class="price-now">${rp.price} دج</span>
                  ${hasDisc ? `<span class="price-old">${rp.oldPrice} دج</span>` : ''}
                </div>
              </div>
            </a>
          `;
        }).join('')}
      </div>
    </section>
  ` : '';

  app.innerHTML = `
    <div style="margin-bottom:14px;font-size:13px;color:var(--muted);">
      <a href="/">الرئيسية</a> / <span>${product.name}</span>
    </div>
    <div class="product-layout">
      <div>
        <div class="gallery-main">
          <img id="mainProductImg" src="${colors[selectedColorIdx]?.image || ''}" alt="${product.name}" />
        </div>
        <div class="gallery-thumbs" id="galleryThumbs">
          ${colors.map((c, idx) => `
            <button type="button" class="thumb-btn ${idx === selectedColorIdx ? 'active' : ''}" data-idx="${idx}">
              <img src="${c.image}" alt="${c.name}" />
            </button>
          `).join('')}
        </div>
      </div>

      <div class="detail-card">
        <h1 class="detail-title">${product.name}</h1>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:-2px 0 8px;font-size:13px;">
          <span style="color:#f59e0b;font-weight:800;">★★★★★ <span style="color:#1e293b;">4.7 / 5</span></span>
          <span style="color:var(--muted);font-size:12px;">(+142 زبونة راضية)</span>
        </div>
        ${product.fabric ? `<div class="detail-fabric">✨ ${product.fabric}</div>` : ''}
        <div class="price-row" style="margin-bottom:8px;">
          <span class="price-now" style="font-size:24px;">${product.price} دج</span>
          ${product.oldPrice ? `<span class="price-old">${product.oldPrice} دج</span>` : ''}
          ${discount ? `<span class="badge-discount" style="position:static;">خصم ${discount}%</span>` : ''}
        </div>
        <div style="background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;border-radius:10px;padding:7px 11px;font-size:12px;font-weight:800;margin-bottom:10px;display:inline-flex;align-items:center;gap:6px;">
          🔥 عرض خاص — كمية محدودة متوفرة من هذا الموديل
        </div>
        ${product.description ? `<p class="detail-desc">${product.description}</p>` : ''}

        <div class="guarantee-hero-box">
          <div class="guarantee-hero-title">🛡️ البيع بالضمان الكامل — ثقتك أولاً</div>
          <div class="guarantee-hero-text">
            تفتحي الطرد وتتاكدي من جودة القماش والطرز قدام الليفرور قبل ما تخلصي! ✨ السلعة توصلك كيما راهي في الصورة بالضبط.
          </div>
        </div>

        <div class="trust-grid-3">
          <div class="trust-mini-card"><span>📦</span>فتحي وشوفي قبل الدفع</div>
          <div class="trust-mini-card"><span>🔄</span>تبديل المقاس مضمون</div>
          <div class="trust-mini-card"><span>🚚</span>توصيل 58 ولاية (24–48سا)</div>
        </div>

        ${String(product.id) === '253174' ? `
          <div class="yennayer-highlights">
            <h4>✨ مميزات موديل يناير الحصري:</h4>
            <ul>
              <li>✅ قطيفة رويال ثقيلة ودافئة ما تشفش وتدوم مع الغسيل</li>
              <li>✅ طرز قبائلي متقن على الصدر والأكمام + حزام مضفور فاخر</li>
              <li>✅ متوفر بـ 7 ألوان راقية ومقاسات من 38 إلى 48</li>
            </ul>
          </div>
        ` : product.name.includes('نجمة') ? `
          <div class="yennayer-highlights">
            <h4>⭐ مميزات موديل جبة نجمة الفاخرة:</h4>
            <ul>
              <li>✅ طرز النجمات الذهبي المتقن على الصدر والأكمام + شوشة ذهبية أنيقة</li>
              <li>✅ قطيفة رويال أصلية ثقيلة ودافئة — ما تشفش وتدوم مع الغسيل</li>
              <li>✅ مقاسات كبيرة ووافية من <strong>40 حتى 62</strong> تلبس براحة وأناقة</li>
              <li>✅ متوفرة بـ 6 ألوان ملكية والبيع بالضمان (فتحي قبل الدفع 🛡️)</li>
            </ul>
          </div>
        ` : `
          <div class="yennayer-highlights">
            <h4>✨ مميزات ${product.name}:</h4>
            <ul>
              <li>✅ ${product.fabric || 'قماش قطيفة عالية الجودة'} — مريح وأنيق وتصوير مطابق للواقع</li>
              <li>✅ متوفر بـ ${colors.length} ألوان راقية ومقاسات: ${(product.sizes || []).join(' - ')}</li>
              <li>✅ البيع بالضمان: تفتحي الطرد وتتاكدي من الجودة قبل الدفع</li>
            </ul>
          </div>
        `}

        <span class="option-label">اللون: <strong id="colorLabel">${colors[selectedColorIdx]?.name || ''}</strong></span>
        <div class="options-row" id="colorOptions">
          ${colors.map((c, idx) => {
            const outOfStock = c.inStock === false || (c.stock !== null && c.stock !== undefined && Number(c.stock) <= 0);
            const lowStock = !outOfStock && c.stock !== null && c.stock !== undefined && Number(c.stock) <= 5;
            return `
            <button type="button" class="color-card-btn ${idx === selectedColorIdx ? 'active' : ''}" data-idx="${idx}" ${outOfStock ? 'disabled style="opacity:0.45;cursor:not-allowed;"' : ''}>
              <img src="${c.image}" alt="${c.name}" loading="lazy" />
              <span>${c.name}${outOfStock ? ' (نفذ)' : (lowStock ? ` (${c.stock})` : '')}</span>
            </button>
          `;
          }).join('')}
        </div>

        <span class="option-label">المقاس: <strong id="sizeLabel">${selectedSize}</strong></span>
        <div class="options-row" id="sizeOptions">
          ${(product.sizes || []).map((s, idx) => `
            <button type="button" class="pill-btn ${idx === 0 ? 'active' : ''}" data-size="${s}">${s}</button>
          `).join('')}
        </div>
        ${(product.sizes || []).some(s => /^(38|40|42|44|46|48|50|52|54|56|58|60|62)$/.test(String(s).trim())) ? `
          <details style="margin:6px 0 12px;background:#faf7f4;border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:12px;">
            <summary style="cursor:pointer;font-weight:800;color:var(--primary);">📏 دليل المقاسات التقريبي بالوزن (اضغطي للعرض)</summary>
            <div style="margin-top:6px;display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:5px;color:#334155;">
              <div><strong>38–40:</strong> 50 – 60 كغ</div>
              <div><strong>42–44:</strong> 60 – 72 كغ</div>
              <div><strong>46–48:</strong> 72 – 85 كغ</div>
              <div><strong>50–52:</strong> 85 – 98 كغ</div>
              <div><strong>54–62:</strong> 98 – 130 كغ</div>
            </div>
          </details>
        ` : ''}

        <div class="order-box" id="orderBox">
          <h3>اطلب الآن (الدفع عند الاستلام)</h3>
          <div id="orderFeedback"></div>
          <form id="orderForm">
            <div class="form-grid">
              <div class="field">
                <label>الاسم واللقب *</label>
                <input type="text" id="customerName" required placeholder="مثال: سارة بن علي" />
              </div>
              <div class="field">
                <label>رقم الهاتف *</label>
                <input type="tel" id="customerPhone" required placeholder="05 / 06 / 07 ..." />
              </div>
            </div>

            <div class="form-grid">
              <div class="field">
                <label>الولاية (58 ولاية) *</label>
                <select id="wilayaSelect" required>
                  <option value="">اختر ولايتك...</option>
                  ${wilayaOptions}
                </select>
              </div>
              <div class="field" id="communeWrap">
                <label id="communeLabel">البلدية *</label>
                <select id="communeInput" required disabled>
                  <option value="">اختر الولاية أولاً...</option>
                </select>
              </div>
            </div>

            <div id="deskInfoBox" style="display:none;background:#f8eff6;border:1px solid #e5cbe0;border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:13px;"></div>

            <div class="field">
              <label>طريقة التوصيل</label>
              <div class="delivery-radios">
                <div class="radio-card active" data-type="home">
                  <span>🏠 التوصيل للمنزل</span>
                  <span id="homeFeeLabel">-- دج</span>
                </div>
                <div class="radio-card" data-type="office">
                  <span>🏢 التوصيل للمكتب</span>
                  <span id="officeFeeLabel">-- دج</span>
                </div>
              </div>
            </div>

            <div class="field" id="addressWrap">
              <label>العنوان الكامل</label>
              <input type="text" id="addressInput" placeholder="الحي / الشارع (اختياري للمكتب)" />
            </div>

            <div class="field">
              <label>🎁 اختاري العرض:</label>
              <div class="bundle-grid" id="bundleOffers">
                <button type="button" class="bundle-card active" data-qty="1">
                  <div class="bundle-title">قطعة واحدة</div>
                  <div class="bundle-price">${product.price} دج</div>
                </button>
                <button type="button" class="bundle-card bundle-hot" data-qty="2">
                  <span class="bundle-badge">الأكثر طلباً 🔥</span>
                  <div class="bundle-title">قطعتين (تخفيض 500 دج)</div>
                  <div class="bundle-price"><strong>${product.price * 2 - 500} دج</strong> <span class="bundle-old">${product.price * 2} دج</span></div>
                </button>
              </div>
              <div class="qty-wrap" style="margin-top:8px;">
                <button type="button" id="qtyMinus">-</button>
                <span id="qtyValue">1</span>
                <button type="button" id="qtyPlus">+</button>
              </div>
            </div>

            <button type="submit" class="btn btn-primary" id="submitOrderBtn" style="margin-bottom:12px;">تأكيد الطلب الآن ✅</button>

            <div class="summary-box">
              <div class="summary-line"><span>سعر المنتج (<span id="sumQty">1</span>):</span><strong id="sumProduct">${product.price} دج</strong></div>
              <div class="summary-line" id="sumDiscountRow" style="display:none;color:#15803d;font-weight:800;"><span>🎁 تخفيض عرض القطعتين:</span><strong id="sumDiscount">-500 دج</strong></div>
              <div class="summary-line"><span>سعر التوصيل:</span><strong id="sumShipping">اختر الولاية</strong></div>
              <div class="summary-line summary-total"><span>المجموع الكلي:</span><span id="sumTotal">${product.price} دج</span></div>
            </div>

            <div class="alert alert-success" style="font-size:12px;margin-bottom:0;">
              🛡️ <strong>البيع بالضمان:</strong> تفتحي وتتاكدي من جودة الجبة قبل ما تخلصي الليفرور ✅
            </div>
          </form>
        </div>
      </div>
    </div>
    ${relatedHtml}
    <div class="mobile-sticky-bar" id="mobileStickyBar">
      <div class="mobile-sticky-price">
        <strong id="stickyTotalPrice">${product.price} دج</strong>
        <span>الدفع عند الاستلام</span>
      </div>
      <button type="button" class="btn btn-primary" id="stickyOrderBtn">اطلب الآن 🛒</button>
    </div>
  `;

  document.body.classList.add('has-sticky-bar');
  const orderBoxEl = document.getElementById('orderBox');
  const submitBtnEl = document.getElementById('submitOrderBtn');
  const stickyBarEl = document.getElementById('mobileStickyBar');
  const stickyBtnEl = document.getElementById('stickyOrderBtn');
  let isOrderBoxVisible = false;
  let isSubmitVisible = false;

  function scrollToOrderForm() {
    if (!orderBoxEl) return;
    orderBoxEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => document.getElementById('customerName')?.focus({ preventScroll: true }), 450);
  }

  document.getElementById('quickOrderJump')?.addEventListener('click', scrollToOrderForm);

  function syncStickyBar() {
    if (!stickyBarEl || !stickyBtnEl) return;
    if (isSubmitVisible) {
      stickyBarEl.classList.add('hidden');
      return;
    }
    stickyBarEl.classList.remove('hidden');
    if (isOrderBoxVisible) {
      stickyBtnEl.textContent = 'تأكيد الطلب الآن ✅';
    } else {
      stickyBtnEl.textContent = 'اطلب الآن 🛒';
    }
  }

  if ('IntersectionObserver' in window && orderBoxEl && submitBtnEl) {
    const obs = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.target === submitBtnEl) isSubmitVisible = entry.isIntersecting;
        if (entry.target === orderBoxEl) isOrderBoxVisible = entry.isIntersecting;
      });
      syncStickyBar();
    }, { threshold: 0.15 });
    obs.observe(orderBoxEl);
    obs.observe(submitBtnEl);
  }

  stickyBtnEl?.addEventListener('click', () => {
    if (isOrderBoxVisible) {
      document.getElementById('orderForm')?.requestSubmit();
    } else {
      scrollToOrderForm();
    }
  });

  let addToCartTracked = false;
  function fireAddToCartOnce() {
    if (addToCartTracked) return;
    addToCartTracked = true;
    trackPixel('AddToCart', {
      content_ids: [product.id],
      content_name: product.name,
      content_type: 'product',
      value: product.price * qty,
      currency: 'DZD'
    });
  }

  function refreshSizeOptions() {
    const cName = colors[selectedColorIdx]?.name || '';
    const vMap = product.variantStock || {};
    const sizeBtns = Array.from(document.querySelectorAll('#sizeOptions .pill-btn'));
    let selectedAvailable = false;
    sizeBtns.forEach(b => {
      const s = b.dataset.size;
      const vVal = vMap[`${cName}|${s}`];
      const hasLimit = vVal !== null && vVal !== undefined && vVal !== '';
      const out = hasLimit && Number(vVal) <= 0;
      b.disabled = out;
      b.style.opacity = out ? '0.45' : '';
      b.style.cursor = out ? 'not-allowed' : '';
      b.textContent = out ? `${s} (نفذ)` : (hasLimit && Number(vVal) <= 5 ? `${s} (${vVal})` : s);
      if (s === selectedSize && !out) selectedAvailable = true;
    });
    if (!selectedAvailable) {
      const firstOk = sizeBtns.find(b => !b.disabled);
      if (firstOk) selectedSize = firstOk.dataset.size;
    }
    sizeBtns.forEach(b => b.classList.toggle('active', b.dataset.size === selectedSize && !b.disabled));
    document.getElementById('sizeLabel').textContent = selectedSize;
  }

  function selectColor(idx) {
    selectedColorIdx = idx;
    const c = colors[idx];
    document.getElementById('mainProductImg').src = c.image;
    document.getElementById('colorLabel').textContent = c.name;
    document.querySelectorAll('#colorOptions .color-card-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.idx) === idx));
    document.querySelectorAll('#galleryThumbs .thumb-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.idx) === idx));
    refreshSizeOptions();
    trackPixel('CustomizeProduct', {
      content_ids: [product.id],
      content_name: `${product.name} - ${c.name}`,
      value: product.price,
      currency: 'DZD'
    });
  }

  refreshSizeOptions();

  document.getElementById('colorOptions').addEventListener('click', e => {
    const btn = e.target.closest('.color-card-btn');
    if (btn && !btn.disabled) selectColor(Number(btn.dataset.idx));
  });
  document.getElementById('galleryThumbs').addEventListener('click', e => {
    const btn = e.target.closest('.thumb-btn');
    if (btn) selectColor(Number(btn.dataset.idx));
  });

  document.getElementById('sizeOptions').addEventListener('click', e => {
    const btn = e.target.closest('.pill-btn');
    if (!btn || btn.disabled) return;
    selectedSize = btn.dataset.size;
    document.getElementById('sizeLabel').textContent = selectedSize;
    document.querySelectorAll('#sizeOptions .pill-btn').forEach(b => b.classList.toggle('active', b === btn));
    trackPixel('CustomizeProduct', {
      content_ids: [product.id],
      content_name: `${product.name} - ${selectedSize}`,
      value: product.price,
      currency: 'DZD'
    });
  });

  let abandonedTimer = null;
  function captureAbandoned() {
    clearTimeout(abandonedTimer);
    abandonedTimer = setTimeout(() => {
      const name = document.getElementById('customerName')?.value?.trim() || '';
      const phone = document.getElementById('customerPhone')?.value?.trim() || '';
      if (phone.length < 4 && name.length < 2) return;
      const wSelect = document.getElementById('wilayaSelect');
      const wilayaName = wSelect?.selectedIndex > 0 ? wSelect.options[wSelect.selectedIndex].text : '';
      const commune = document.getElementById('communeInput')?.value || '';
      fetch('/api/abandoned', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: getVisitorId() + '_' + product.id,
          productId: product.id,
          productName: product.name,
          color: colors[selectedColorIdx]?.name || '',
          size: selectedSize,
          customerName: name,
          phone,
          wilayaName,
          commune
        })
      }).catch(() => {});
    }, 1200);
  }

  ['customerName', 'customerPhone', 'wilayaSelect'].forEach(fid => {
    document.getElementById(fid).addEventListener('focus', fireAddToCartOnce, { once: true });
    document.getElementById(fid).addEventListener('change', fireAddToCartOnce, { once: true });
    document.getElementById(fid).addEventListener('input', captureAbandoned);
    document.getElementById(fid).addEventListener('change', captureAbandoned);
  });

  document.querySelectorAll('#bundleOffers .bundle-card').forEach(card => {
    card.addEventListener('click', () => {
      qty = Number(card.dataset.qty) || 1;
      updateSummary();
    });
  });

  function updateSummary() {
    const wCode = Number(document.getElementById('wilayaSelect').value);
    const w = STORE_DATA.wilayas.find(x => x.code === wCode);
    const prodSub = product.price * qty;
    const bundleDisc = qty >= 2 ? 500 * Math.floor(qty / 2) : 0;
    const afterDisc = Math.max(0, prodSub - bundleDisc);
    document.getElementById('qtyValue').textContent = qty;
    document.getElementById('sumQty').textContent = qty;
    document.getElementById('sumProduct').textContent = `${prodSub} دج`;

    document.querySelectorAll('#bundleOffers .bundle-card').forEach(c => {
      const cq = Number(c.dataset.qty);
      c.classList.toggle('active', (cq === 1 && qty === 1) || (cq === 2 && qty >= 2));
    });

    const discRow = document.getElementById('sumDiscountRow');
    const discEl = document.getElementById('sumDiscount');
    if (discRow && discEl) {
      if (bundleDisc > 0) {
        discRow.style.display = 'flex';
        discEl.textContent = `-${bundleDisc} دج`;
      } else {
        discRow.style.display = 'none';
      }
    }

    const stickyTotalEl = document.getElementById('stickyTotalPrice');
    if (w) {
      document.getElementById('homeFeeLabel').textContent = `${w.homePrice} دج`;
      document.getElementById('officeFeeLabel').textContent = `${w.officePrice} دج`;
      const ship = deliveryType === 'office' ? w.officePrice : w.homePrice;
      document.getElementById('sumShipping').textContent = `${ship} دج`;
      document.getElementById('sumTotal').textContent = `${afterDisc + ship} دج`;
      if (stickyTotalEl) stickyTotalEl.textContent = `${afterDisc + ship} دج`;
    } else {
      document.getElementById('homeFeeLabel').textContent = '-- دج';
      document.getElementById('officeFeeLabel').textContent = '-- دج';
      document.getElementById('sumShipping').textContent = 'اختر الولاية';
      document.getElementById('sumTotal').textContent = `${afterDisc} دج`;
      if (stickyTotalEl) stickyTotalEl.textContent = `${afterDisc} دج`;
    }
  }

  let currentCommunes = [];
  let allDesks = null;

  async function ensureDesks() {
    if (allDesks !== null) return allDesks;
    try {
      const r = await fetch('/api/desks');
      const d = await r.json();
      allDesks = d.desks || [];
    } catch {
      allDesks = [];
    }
    return allDesks;
  }

  async function renderDeskInfo() {
    const box = document.getElementById('deskInfoBox');
    const wCode = Number(document.getElementById('wilayaSelect').value);
    const chosen = document.getElementById('communeInput')?.value || '';
    if (!box || deliveryType !== 'office' || !wCode) {
      if (box) box.style.display = 'none';
      return;
    }
    const desks = await ensureDesks();
    const matches = desks.filter(d => d.codeWilaya === wCode);
    const desk = matches.find(d => chosen && d.commune.toLowerCase() === chosen.toLowerCase()) || matches[0];
    if (!desk) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'block';
    box.innerHTML = `
      <div style="font-weight:800;color:var(--primary);margin-bottom:4px;">📍 مكتب التوصيل: ${desk.name}</div>
      ${desk.adresse ? `<div>العنوان: ${desk.adresse}</div>` : ''}
      ${desk.hours ? `<div>أوقات العمل: ${desk.hours}</div>` : ''}
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px;">
        ${desk.phone ? `<a href="tel:${desk.phone}" style="color:var(--primary);font-weight:700;">📞 ${desk.phone}</a>` : ''}
        ${desk.map ? `<a href="${desk.map}" target="_blank" style="color:var(--primary);font-weight:700;text-decoration:underline;">🗺️ عرض الموقع على الخريطة ↗</a>` : ''}
      </div>
    `;
  }

  function renderCommuneSelect() {
    const sel = document.getElementById('communeInput');
    const lbl = document.getElementById('communeLabel');
    const addrWrap = document.getElementById('addressWrap');
    if (!sel) return;

    if (deliveryType === 'office') {
      lbl.textContent = 'اختر المكتب (Stop-Desk) *';
      if (addrWrap) addrWrap.style.display = 'none';
    } else {
      lbl.textContent = 'البلدية *';
      if (addrWrap) addrWrap.style.display = 'block';
    }

    if (!currentCommunes.length) {
      sel.disabled = true;
      sel.innerHTML = '<option value="">اختر الولاية أولاً...</option>';
      renderDeskInfo();
      return;
    }

    const stopDesks = currentCommunes.filter(c => c.hasStopDesk);
    const list = (deliveryType === 'office' && stopDesks.length) ? stopDesks : currentCommunes;
    sel.disabled = false;
    const placeholder = (deliveryType === 'office' && stopDesks.length) ? 'اختر المكتب...' : 'اختر البلدية...';
    sel.innerHTML = `<option value="">${placeholder}</option>` +
      list.map(c => `<option value="${c.nom}">${deliveryType === 'office' && c.hasStopDesk ? '🏢 مكتب ' + c.nom : c.nom}</option>`).join('');
    renderDeskInfo();
  }

  document.getElementById('communeInput').addEventListener('change', renderDeskInfo);

  document.getElementById('wilayaSelect').addEventListener('change', async () => {
    updateSummary();
    const wCode = document.getElementById('wilayaSelect').value;
    const sel = document.getElementById('communeInput');
    if (!wCode) {
      currentCommunes = [];
      renderCommuneSelect();
      return;
    }
    sel.disabled = true;
    sel.innerHTML = '<option value="">جاري تحميل البلديات والمكاتب...</option>';
    try {
      const r = await fetch(`/api/communes/${wCode}`);
      const d = await r.json();
      currentCommunes = d.communes || [];
      renderCommuneSelect();
    } catch {
      currentCommunes = [];
      renderCommuneSelect();
    }
  });
  document.querySelectorAll('.radio-card').forEach(card => {
    card.addEventListener('click', () => {
      deliveryType = card.dataset.type;
      document.querySelectorAll('.radio-card').forEach(c => c.classList.toggle('active', c === card));
      updateSummary();
      renderCommuneSelect();
    });
  });
  document.getElementById('qtyMinus').addEventListener('click', () => { if (qty > 1) { qty--; updateSummary(); } });
  document.getElementById('qtyPlus').addEventListener('click', () => { if (qty < 10) { qty++; updateSummary(); } });

  document.getElementById('orderForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('submitOrderBtn');
    const fb = document.getElementById('orderFeedback');
    fb.innerHTML = '';
    btn.disabled = true;
    btn.textContent = 'جاري تسجيل الطلب...';

    trackPixel('InitiateCheckout', {
      content_ids: [product.id],
      content_name: product.name,
      content_type: 'product',
      num_items: qty,
      value: product.price * qty,
      currency: 'DZD'
    });

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: product.id,
          customerName: document.getElementById('customerName').value,
          phone: document.getElementById('customerPhone').value,
          wilayaCode: document.getElementById('wilayaSelect').value,
          commune: document.getElementById('communeInput').value,
          deliveryType,
          address: document.getElementById('addressInput').value,
          color: colors[selectedColorIdx]?.name || '',
          size: selectedSize,
          quantity: qty,
          attribution: getAttribution()
        })
      });
      const data = await res.json();
      if (!res.ok) {
        fb.innerHTML = `<div class="alert alert-error">${data.error || 'حدث خطأ'}</div>`;
        btn.disabled = false;
        btn.textContent = 'تأكيد الطلب الآن ✅';
        return;
      }

      trackPixel('Purchase', {
        content_ids: [product.id],
        content_name: product.name,
        content_type: 'product',
        num_items: qty,
        value: data.order.totalPrice,
        currency: 'DZD'
      }, data.order.id);

      document.getElementById('mobileStickyBar')?.remove();
      document.body.classList.remove('has-sticky-bar');
      document.querySelector('.order-box').innerHTML = `
        <div class="alert alert-success" style="padding:18px;line-height:1.8;">
          <h3 style="color:var(--success);margin-bottom:8px;">🎉 تم استلام طلبك بنجاح!</h3>
          <p><strong>رقم التتبع:</strong> ${data.order.id}</p>
          <p><strong>المنتج:</strong> ${data.order.productName} (${data.order.color} / ${data.order.size})</p>
          <p><strong>المجموع مع التوصيل:</strong> ${data.order.totalPrice} دج (الدفع عند الاستلام)</p>
          <p style="margin-top:8px;">سيتصل بك فريقنا قريبًا لتأكيد الشحن. يمكنك تتبع طلبك في أي وقت من صفحة <a href="/track-order" style="text-decoration:underline;font-weight:700;">تتبع طلبي</a>.</p>
        </div>
      `;
    } catch {
      fb.innerHTML = `<div class="alert alert-error">تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى</div>`;
      btn.disabled = false;
      btn.textContent = 'تأكيد الطلب الآن ✅';
    }
  });
}

function renderTrackOrder() {
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="track-card">
      <h2 style="margin-bottom:8px;">تتبع حالة طلبك</h2>
      <p style="font-size:14px;color:var(--muted);margin-bottom:16px;">أدخلي رقم الطلب (مثل CMD-1001) أو رقم الهاتف المستعمل في الطلب.</p>
      <form id="trackForm" style="display:flex;gap:8px;margin-bottom:16px;">
        <input type="text" id="trackInput" required placeholder="رقم الطلب أو رقم الهاتف..." style="flex:1;padding:10px 12px;border:1.5px solid var(--border);border-radius:10px;font-family:inherit;" />
        <button type="submit" class="btn btn-primary" style="width:auto;">بحث</button>
      </form>
      <div id="trackResults"></div>
    </div>
  `;
  document.getElementById('trackForm').addEventListener('submit', async e => {
    e.preventDefault();
    const q = document.getElementById('trackInput').value.trim();
    const out = document.getElementById('trackResults');
    out.innerHTML = 'جاري البحث...';
    const res = await fetch(`/api/orders/track?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!data.orders || !data.orders.length) {
      out.innerHTML = '<div class="alert alert-error">لم يتم العثور على أي طلب مطابق.</div>';
      return;
    }
    out.innerHTML = data.orders.map(o => `
      <div style="border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>${o.id}</strong>
          <span class="status-badge">${STATUS_LABELS[o.status] || o.status}</span>
        </div>
        <div style="font-size:14px;">${o.productName} (${o.color} - ${o.size}) × ${o.quantity}</div>
        <div style="font-size:13px;color:var(--muted);">الولاية: ${o.wilayaName} • المجموع: <strong>${o.totalPrice} دج</strong></div>
      </div>
    `).join('');
  });
}

loadStore();
