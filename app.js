(() => {
  "use strict";

  const STORAGE_KEY = "yuktarqat_data_v1";
  const DEFAULT_FACTORY_NAME = "Asosiy Sex";
  const CORE_PRODUCTS = ["Semichka", "Yeryong'oq"];

  /** @type {{ factoryName: string, prices: { factory: Record<string, number>, delivery: Record<string, number> }, shops: Array<any>, transactions: Array<any>, factoryTransactions: Array<any> }} */
  let state = loadState();
  let activeDetailShopId = null;

  // ---------- Helpers ----------
  function uid(prefix = "id") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatMoney(value) {
    const num = Math.round(Number(value) || 0);
    return `${num.toLocaleString("ru-RU").replace(/\u00A0/g, " ")} so'm`;
  }

  function formatDate(isoDate) {
    if (!isoDate) return "";
    const parts = String(isoDate).split("-");
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeTel(phone) {
    return String(phone || "").replace(/[^+\d]/g, "");
  }

  function parseLocation(rawLocation) {
    const raw = String(rawLocation || "").trim();
    if (!raw) return null;

    // Match "lat, lng" or "lat lng"
    const coordMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (coordMatch) {
      const lat = parseFloat(coordMatch[1]);
      const lng = parseFloat(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return {
          type: "coords",
          label: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          googleUrl: `https://www.google.com/maps?q=${lat},${lng}`,
          yandexUrl: `https://yandex.com/maps/?pt=${lng},${lat}&z=16&l=map`,
        };
      }
    }

    // Match http(s) URL
    if (/^https?:\/\//i.test(raw)) {
      return {
        type: "url",
        label: "Xarita havolasi",
        googleUrl: raw,
        yandexUrl: null,
      };
    }

    // Plain text location query fallback
    return {
      type: "query",
      label: raw,
      googleUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(raw)}`,
      yandexUrl: `https://yandex.com/maps/?text=${encodeURIComponent(raw)}`,
    };
  }

  let toastTimer = null;
  function showToast(message) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, 3000);
  }

  // ---------- Storage ----------
  function defaultState() {
    return {
      factoryName: DEFAULT_FACTORY_NAME,
      prices: { factory: {}, delivery: {} },
      shops: [],
      transactions: [],
      factoryTransactions: [],
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        factoryName: String(parsed.factoryName || DEFAULT_FACTORY_NAME).trim() || DEFAULT_FACTORY_NAME,
        prices: {
          factory: parsed.prices?.factory && typeof parsed.prices.factory === "object" ? parsed.prices.factory : {},
          delivery: parsed.prices?.delivery && typeof parsed.prices.delivery === "object" ? parsed.prices.delivery : {},
        },
        shops: Array.isArray(parsed.shops) ? parsed.shops : [],
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        factoryTransactions: Array.isArray(parsed.factoryTransactions) ? parsed.factoryTransactions : [],
      };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  // ---------- Accounting ----------
  function getShopStats(shopId) {
    let delivered = 0;
    let paid = 0;
    let lastActivity = "";

    for (const tx of state.transactions) {
      if (tx.shopId !== shopId) continue;
      if (tx.type === "delivery") delivered += Number(tx.amount) || 0;
      if (tx.type === "payment") paid += Number(tx.amount) || 0;
      const dateKey = `${tx.date || ""}_${tx.createdAt || 0}`;
      if (dateKey > lastActivity) lastActivity = dateKey;
    }

    return {
      delivered,
      paid,
      debt: delivered - paid,
      lastActivity,
    };
  }

  function getFactoryStats() {
    const today = todayIso();
    let totalReceived = 0;
    let totalPaid = 0;
    let todayReceived = 0;
    let totalQty = 0;

    for (const tx of state.factoryTransactions) {
      const amt = Number(tx.amount) || 0;
      if (tx.type === "receive") {
        totalReceived += amt;
        if (tx.date === today) todayReceived += amt;
        if (Array.isArray(tx.items)) {
          for (const it of tx.items) {
            totalQty += Number(it.qty) || 0;
          }
        }
      } else if (tx.type === "pay") {
        totalPaid += amt;
      }
    }

    return {
      totalReceived,
      totalPaid,
      totalDebt: totalReceived - totalPaid,
      todayReceived,
      totalQty,
    };
  }

  function getGlobalStats() {
    const today = todayIso();
    let totalDelivered = 0;
    let totalPaid = 0;
    let todayDelivered = 0;
    let todayPaid = 0;

    for (const tx of state.transactions) {
      const amt = Number(tx.amount) || 0;
      if (tx.type === "delivery") {
        totalDelivered += amt;
        if (tx.date === today) todayDelivered += amt;
      } else if (tx.type === "payment") {
        totalPaid += amt;
        if (tx.date === today) todayPaid += amt;
      }
    }

    let debtorShops = 0;
    for (const shop of state.shops) {
      if (getShopStats(shop.id).debt > 0) debtorShops++;
    }

    const factory = getFactoryStats();

    return {
      totalShops: state.shops.length,
      debtorShops,
      totalDelivered,
      totalPaid,
      totalDebt: totalDelivered - totalPaid,
      todayDelivered,
      todayPaid,
      totalFactoryReceived: factory.totalReceived,
      todayFactoryReceived: factory.todayReceived,
    };
  }

  function getShopById(id) {
    return state.shops.find((s) => s.id === id) || null;
  }

  // ---------- Rendering ----------
  function renderAll() {
    renderStats();
    renderShops();
    renderFactory();
    renderTransactions();
    if (activeDetailShopId && !document.getElementById("modalShopDetail").classList.contains("hidden")) {
      const shop = getShopById(activeDetailShopId);
      if (shop) {
        renderShopDetail(shop);
      } else {
        closeModal("modalShopDetail");
      }
    }
  }

  function renderStats() {
    const s = getGlobalStats();
    document.getElementById("statTotalShops").textContent = String(s.totalShops);
    document.getElementById("statDebtorShops").textContent = `${s.debtorShops} ta qarzdor`;
    document.getElementById("statTotalFactoryReceived").textContent = formatMoney(s.totalFactoryReceived);
    document.getElementById("statTodayFactoryReceived").textContent = `Bugun: ${formatMoney(s.todayFactoryReceived)}`;
    document.getElementById("statTotalDelivered").textContent = formatMoney(s.totalDelivered);
    document.getElementById("statTodayDelivered").textContent = `Bugun: ${formatMoney(s.todayDelivered)}`;
    document.getElementById("statTotalPaid").textContent = formatMoney(s.totalPaid);
    document.getElementById("statTodayPaid").textContent = `Bugun: ${formatMoney(s.todayPaid)}`;
    document.getElementById("statTotalDebt").textContent = formatMoney(s.totalDebt);
  }

  function renderShops() {
    const grid = document.getElementById("shopsGrid");
    const empty = document.getElementById("shopsEmptyState");

    if (state.shops.length === 0) {
      grid.innerHTML = "";
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");

    const q = document.getElementById("shopSearch").value.trim().toLowerCase();
    const filter = document.getElementById("shopFilter").value;
    const sort = document.getElementById("shopSort").value;

    const enriched = state.shops.map((shop) => ({
      shop,
      stats: getShopStats(shop.id),
    }));

    const filtered = enriched.filter(({ shop, stats }) => {
      if (q) {
        const hay = [shop.name, shop.owner, shop.phone, shop.phone2, shop.address, shop.notes]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === "debtors" && stats.debt <= 0) return false;
      if (filter === "clear" && stats.debt > 0) return false;
      if (filter === "with-location" && !String(shop.location || "").trim()) return false;
      return true;
    });

    filtered.sort((a, b) => {
      if (sort === "debt-desc") return b.stats.debt - a.stats.debt;
      if (sort === "name-asc") return a.shop.name.localeCompare(b.shop.name, "uz");
      if (sort === "recent") {
        const keyA = a.stats.lastActivity || String(a.shop.createdAt || 0);
        const keyB = b.stats.lastActivity || String(b.shop.createdAt || 0);
        return keyB.localeCompare(keyA);
      }
      return 0;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h3>Qidiruv bo'yicha do'kon topilmadi</h3>
          <p>Qidiruv so'zini yoki filtrni o'zgartirib ko'ring.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = filtered
      .map(({ shop, stats }) => {
        const hasDebt = stats.debt > 0;
        const loc = parseLocation(shop.location);
        const tel1 = sanitizeTel(shop.phone);
        const tel2 = sanitizeTel(shop.phone2);

        return `
          <article class="shop-card ${hasDebt ? "has-debt" : "no-debt"}" data-shop-id="${escapeHtml(shop.id)}">
            <div class="shop-card-top">
              <div>
                <h3 class="shop-title" data-action="open-detail">${escapeHtml(shop.name)}</h3>
                ${shop.owner ? `<div class="shop-owner">${escapeHtml(shop.owner)}</div>` : ""}
              </div>
              <span class="debt-pill ${hasDebt ? "debt" : "clear"}">
                ${hasDebt ? `Qarz: ${formatMoney(stats.debt)}` : stats.debt < 0 ? `Haqdor: ${formatMoney(Math.abs(stats.debt))}` : "Qarzi yo'q"}
              </span>
            </div>

            <div class="shop-meta">
              <div class="meta-row">
                <span class="meta-icon">📞</span>
                <div class="phone-links">
                  ${tel1 ? `<a class="phone-link" href="tel:${escapeHtml(tel1)}">${escapeHtml(shop.phone)}</a>` : `<span class="text-muted">Raqam yo'q</span>`}
                  ${tel2 ? `<a class="phone-link" href="tel:${escapeHtml(tel2)}">${escapeHtml(shop.phone2)}</a>` : ""}
                </div>
              </div>

              ${
                shop.address
                  ? `<div class="meta-row"><span class="meta-icon">🏠</span><span>${escapeHtml(shop.address)}</span></div>`
                  : ""
              }

              <div class="meta-row">
                <span class="meta-icon">📍</span>
                <div class="location-links">
                  ${
                    loc
                      ? `
                        <a class="map-chip" href="${escapeHtml(loc.googleUrl)}" target="_blank" rel="noopener noreferrer">Google Maps</a>
                        ${loc.yandexUrl ? `<a class="map-chip" href="${escapeHtml(loc.yandexUrl)}" target="_blank" rel="noopener noreferrer">Yandex Maps</a>` : ""}
                      `
                      : `<span class="text-muted">Lokatsiya kiritilmagan</span>`
                  }
                </div>
              </div>

              ${
                shop.notes
                  ? `<div class="meta-row"><span class="meta-icon">📝</span><span class="text-muted">${escapeHtml(shop.notes)}</span></div>`
                  : ""
              }
            </div>

            <div class="shop-numbers">
              <div>
                <span class="text-muted">Jami yuk</span>
                <strong>${formatMoney(stats.delivered)}</strong>
              </div>
              <div>
                <span class="text-muted">To'langan</span>
                <strong class="text-success">${formatMoney(stats.paid)}</strong>
              </div>
            </div>

            <div class="shop-actions">
              <button type="button" class="btn btn-primary btn-sm" data-action="quick-delivery">+ Yuk</button>
              <button type="button" class="btn btn-success btn-sm" data-action="quick-payment">+ To'lov</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="open-detail">Tarix</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="edit-shop" title="Tahrirlash">✏️</button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function formatTxDetails(tx) {
    if (tx.type === "delivery" || tx.type === "receive") {
      const itemsText =
        Array.isArray(tx.items) && tx.items.length > 0
          ? tx.items
              .map((it) =>
                it.price > 0
                  ? `${it.name} (${it.qty} × ${Math.round(it.price).toLocaleString("ru-RU")})`
                  : `${it.name} (${it.qty})`
              )
              .join(", ")
          : "Umumiy yuk";
      return tx.note ? `${itemsText} — ${tx.note}` : itemsText;
    }
    const method = tx.method || "Naqd";
    return tx.note ? `${method} — ${tx.note}` : method;
  }

  function buildProductBreakdown() {
    /** @type {Map<string, { name: string, inQty: number, inSum: number, outQty: number, outSum: number }>} */
    const map = new Map();

    function ensureProduct(rawName) {
      const clean = String(rawName || "").trim();
      const key = clean.toLowerCase();
      if (!key) return null;
      if (!map.has(key)) {
        map.set(key, { name: clean, inQty: 0, inSum: 0, outQty: 0, outSum: 0 });
      }
      return map.get(key);
    }

    for (const coreName of CORE_PRODUCTS) {
      ensureProduct(coreName);
    }

    for (const tx of state.factoryTransactions) {
      if (tx.type !== "receive" || !Array.isArray(tx.items)) continue;
      for (const it of tx.items) {
        const entry = ensureProduct(it.name);
        if (!entry) continue;
        const qty = Number(it.qty) || 0;
        const price = Number(it.price) || 0;
        entry.inQty += qty;
        entry.inSum += qty * price;
      }
    }

    for (const tx of state.transactions) {
      if (tx.type !== "delivery" || !Array.isArray(tx.items)) continue;
      for (const it of tx.items) {
        const entry = ensureProduct(it.name);
        if (!entry) continue;
        const qty = Number(it.qty) || 0;
        const price = Number(it.price) || 0;
        entry.outQty += qty;
        entry.outSum += qty * price;
      }
    }

    return map;
  }

  function renderProductSummary() {
    const tbody = document.getElementById("productSummaryBody");
    const map = buildProductBreakdown();

    function updateCoreCard(key, inId, outId, remId) {
      const entry = map.get(key) || { inQty: 0, outQty: 0 };
      const inQty = Math.round(entry.inQty * 100) / 100;
      const outQty = Math.round(entry.outQty * 100) / 100;
      const rem = Math.round((entry.inQty - entry.outQty) * 100) / 100;

      document.getElementById(inId).textContent = String(inQty);
      document.getElementById(outId).textContent = String(outQty);
      const remEl = document.getElementById(remId);
      remEl.textContent = `Qoldiq: ${rem}`;
      remEl.classList.remove("positive", "negative");
      if (rem > 0) remEl.classList.add("positive");
      else if (rem < 0) remEl.classList.add("negative");
    }

    updateCoreCard("semichka", "semichkaIn", "semichkaOut", "semichkaRem");
    updateCoreCard("yeryong'oq", "yeryongoqIn", "yeryongoqOut", "yeryongoqRem");

    const rows = Array.from(map.values());
    tbody.innerHTML = rows
      .map((r) => {
        const rem = Math.round((r.inQty - r.outQty) * 100) / 100;
        const remClass = rem > 0 ? "text-success" : rem < 0 ? "text-danger" : "text-muted";
        return `
          <tr>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td class="text-right">${escapeHtml(Math.round(r.inQty * 100) / 100)}</td>
            <td class="text-right">${formatMoney(r.inSum)}</td>
            <td class="text-right">${escapeHtml(Math.round(r.outQty * 100) / 100)}</td>
            <td class="text-right">${formatMoney(r.outSum)}</td>
            <td class="text-right ${remClass}"><strong>${escapeHtml(rem)}</strong></td>
          </tr>
        `;
      })
      .join("");
  }

  function renderFactory() {
    const fStats = getFactoryStats();
    const gStats = getGlobalStats();
    const diff = fStats.totalReceived - gStats.totalDelivered;
    const facName = state.factoryName || DEFAULT_FACTORY_NAME;

    document.getElementById("singleFactoryTitle").textContent = `Sex: ${facName}`;
    document.getElementById("facStatDebtSub").textContent = `${facName} bo'yicha`;
    document.getElementById("modalFactoryReceiveSub").textContent = `Sex: ${facName}`;
    document.getElementById("modalFactoryPaySub").textContent = `Sex: ${facName}`;

    document.getElementById("facStatReceived").textContent = formatMoney(fStats.totalReceived);
    document.getElementById("facStatTotalQty").textContent = `${Math.round(fStats.totalQty * 100) / 100} birlik mahsulot`;
    document.getElementById("facStatPaid").textContent = formatMoney(fStats.totalPaid);
    document.getElementById("facStatTodayReceived").textContent = `Bugun olingan: ${formatMoney(fStats.todayReceived)}`;
    document.getElementById("facStatDebt").textContent = formatMoney(fStats.totalDebt);
    document.getElementById("facStatDiff").textContent = formatMoney(diff);

    renderProductSummary();

    const tbody = document.getElementById("factoryTableBody");
    const empty = document.getElementById("factoryEmptyState");

    const q = document.getElementById("factorySearch").value.trim().toLowerCase();
    const typeFilter = document.getElementById("factoryTypeFilter").value;
    const dateFilter = document.getElementById("factoryDateFilter").value;

    const sorted = [...state.factoryTransactions].sort((a, b) => {
      if (a.date !== b.date) return (b.date || "").localeCompare(a.date || "");
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    const filtered = sorted.filter((tx) => {
      if (typeFilter !== "all" && tx.type !== typeFilter) return false;
      if (dateFilter && tx.date !== dateFilter) return false;
      if (q) {
        const hay = [tx.factoryName, formatTxDetails(tx), tx.date].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = "";
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");

    tbody.innerHTML = filtered
      .map((tx) => {
        const isReceive = tx.type === "receive";
        return `
          <tr>
            <td>${escapeHtml(formatDate(tx.date))}</td>
            <td>
              <span class="badge ${isReceive ? "badge-receive" : "badge-payment"}">
                ${isReceive ? "Yuk olindi" : "Sexga to'lov"}
              </span>
            </td>
            <td>${escapeHtml(formatTxDetails(tx))}</td>
            <td class="text-right ${isReceive ? "text-warning" : "text-success"}">
              <strong>${isReceive ? "+" : "-"}${formatMoney(tx.amount)}</strong>
            </td>
            <td class="text-right">
              <button type="button" class="btn btn-ghost btn-sm" data-delete-factory-tx="${escapeHtml(tx.id)}" title="O'chirish">🗑️</button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function renderTransactions() {
    const tbody = document.getElementById("txTableBody");
    const empty = document.getElementById("txEmptyState");

    const q = document.getElementById("txSearch").value.trim().toLowerCase();
    const typeFilter = document.getElementById("txTypeFilter").value;
    const dateFilter = document.getElementById("txDateFilter").value;

    const sorted = [...state.transactions].sort((a, b) => {
      if (a.date !== b.date) return (b.date || "").localeCompare(a.date || "");
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    const filtered = sorted.filter((tx) => {
      if (typeFilter !== "all" && tx.type !== typeFilter) return false;
      if (dateFilter && tx.date !== dateFilter) return false;
      if (q) {
        const shop = getShopById(tx.shopId);
        const hay = [shop?.name, formatTxDetails(tx), tx.date].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = "";
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");

    tbody.innerHTML = filtered
      .map((tx) => {
        const shop = getShopById(tx.shopId);
        const isDelivery = tx.type === "delivery";
        return `
          <tr>
            <td>${escapeHtml(formatDate(tx.date))}</td>
            <td><strong>${escapeHtml(shop ? shop.name : "O'chirilgan do'kon")}</strong></td>
            <td>
              <span class="badge ${isDelivery ? "badge-delivery" : "badge-payment"}">
                ${isDelivery ? "Yuk berildi" : "To'lov"}
              </span>
            </td>
            <td>${escapeHtml(formatTxDetails(tx))}</td>
            <td class="text-right ${isDelivery ? "text-danger" : "text-success"}">
              <strong>${isDelivery ? "+" : "-"}${formatMoney(tx.amount)}</strong>
            </td>
            <td class="text-right">
              <button type="button" class="btn btn-ghost btn-sm" data-delete-tx="${escapeHtml(tx.id)}" title="O'chirish">🗑️</button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function renderShopDetail(shop) {
    const stats = getShopStats(shop.id);
    const loc = parseLocation(shop.location);
    const tel1 = sanitizeTel(shop.phone);
    const tel2 = sanitizeTel(shop.phone2);

    document.getElementById("detailShopName").textContent = shop.name;
    document.getElementById("detailShopMeta").textContent = [shop.owner, shop.address].filter(Boolean).join(" • ") || "Ma'lumotlar";

    document.getElementById("detailInfoBar").innerHTML = `
      <div class="detail-stat">
        <span class="text-muted">Telefon</span>
        <strong>
          ${tel1 ? `<a class="phone-link" href="tel:${escapeHtml(tel1)}">${escapeHtml(shop.phone)}</a>` : "—"}
          ${tel2 ? `<br><a class="phone-link" href="tel:${escapeHtml(tel2)}">${escapeHtml(shop.phone2)}</a>` : ""}
        </strong>
      </div>
      <div class="detail-stat">
        <span class="text-muted">Lokatsiya</span>
        <strong>
          ${
            loc
              ? `<a class="map-chip" href="${escapeHtml(loc.googleUrl)}" target="_blank" rel="noopener noreferrer">Google Maps</a>
                 ${loc.yandexUrl ? `<a class="map-chip" href="${escapeHtml(loc.yandexUrl)}" target="_blank" rel="noopener noreferrer">Yandex</a>` : ""}`
              : "Kiritilmagan"
          }
        </strong>
      </div>
      <div class="detail-stat">
        <span class="text-muted">Jami yuk / To'lov</span>
        <strong>${formatMoney(stats.delivered)}<br><span class="text-success">${formatMoney(stats.paid)}</span></strong>
      </div>
      <div class="detail-stat">
        <span class="text-muted">Qolgan qarz</span>
        <strong class="${stats.debt > 0 ? "text-danger" : "text-success"}">${formatMoney(stats.debt)}</strong>
      </div>
    `;

    const shopTxs = state.transactions
      .filter((tx) => tx.shopId === shop.id)
      .sort((a, b) => {
        if (a.date !== b.date) return (b.date || "").localeCompare(a.date || "");
        return (b.createdAt || 0) - (a.createdAt || 0);
      });

    const body = document.getElementById("detailTxBody");
    if (shopTxs.length === 0) {
      body.innerHTML = `<tr><td colspan="6" class="text-muted" style="text-align:center; padding:24px;">Hali amallar yo'q</td></tr>`;
      return;
    }

    body.innerHTML = shopTxs
      .map((tx) => {
        const isDelivery = tx.type === "delivery";
        return `
          <tr>
            <td>${escapeHtml(formatDate(tx.date))}</td>
            <td>
              <span class="badge ${isDelivery ? "badge-delivery" : "badge-payment"}">
                ${isDelivery ? "Yuk" : "To'lov"}
              </span>
            </td>
            <td>${escapeHtml(formatTxDetails(tx))}</td>
            <td class="text-right">${isDelivery ? `<strong class="text-danger">${formatMoney(tx.amount)}</strong>` : "—"}</td>
            <td class="text-right">${!isDelivery ? `<strong class="text-success">${formatMoney(tx.amount)}</strong>` : "—"}</td>
            <td class="text-right">
              <button type="button" class="btn btn-ghost btn-sm" data-delete-tx="${escapeHtml(tx.id)}" title="O'chirish">🗑️</button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  // ---------- Modals ----------
  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function openShopModal(shop = null) {
    const form = document.getElementById("formShop");
    form.reset();
    document.getElementById("gpsHint").textContent =
      "Do'kon oldida turganingizda \"Hozirgi GPS\" tugmasini bosing yoki xarita havolasini qo'ying.";

    const initWrap = document.getElementById("initialDebtFieldWrap");
    if (shop) {
      document.getElementById("modalShopTitle").textContent = "Do'konni tahrirlash";
      document.getElementById("shopId").value = shop.id;
      document.getElementById("shopName").value = shop.name || "";
      document.getElementById("shopOwner").value = shop.owner || "";
      document.getElementById("shopPhone").value = shop.phone || "";
      document.getElementById("shopPhone2").value = shop.phone2 || "";
      document.getElementById("shopAddress").value = shop.address || "";
      document.getElementById("shopLocation").value = shop.location || "";
      document.getElementById("shopNotes").value = shop.notes || "";
      initWrap.classList.add("hidden");
    } else {
      document.getElementById("modalShopTitle").textContent = "Yangi do'kon qo'shish";
      document.getElementById("shopId").value = "";
      document.getElementById("shopInitialDebt").value = "0";
      initWrap.classList.remove("hidden");
    }
    openModal("modalShop");
  }

  function populateShopSelect(selectId, preselectShopId = null) {
    const select = document.getElementById(selectId);
    if (state.shops.length === 0) {
      select.innerHTML = `<option value="">Avval do'kon qo'shing</option>`;
      return;
    }
    const sorted = [...state.shops].sort((a, b) => a.name.localeCompare(b.name, "uz"));
    select.innerHTML = sorted
      .map((s) => {
        const debt = getShopStats(s.id).debt;
        const suffix = debt > 0 ? ` (Qarz: ${formatMoney(debt)})` : "";
        return `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name + suffix)}</option>`;
      })
      .join("");
    if (preselectShopId && getShopById(preselectShopId)) {
      select.value = preselectShopId;
    }
  }

  function addItemRowTo(listId, onRecalc, name = "", qty = "", price = "") {
    const list = document.getElementById(listId);
    const row = document.createElement("div");
    row.className = "item-row";
    row.innerHTML = `
      <input type="text" class="item-name" placeholder="Mahsulot nomi (masalan: Semichka)" value="${escapeHtml(name)}" />
      <input type="number" class="item-qty" min="0" step="any" placeholder="Miqdori" value="${escapeHtml(qty)}" />
      <input type="number" class="item-price" min="0" step="any" placeholder="Narxi (1 donasi/kg)" value="${escapeHtml(price)}" />
      <button type="button" class="btn btn-ghost btn-sm item-remove" title="Qatorni o'chirish">✕</button>
    `;
    row.querySelector(".item-remove").addEventListener("click", () => {
      row.remove();
      onRecalc();
    });
    row.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("input", onRecalc);
    });
    list.appendChild(row);
    onRecalc();
  }

  function populateCoreProductRows(listId, priceBucket, onRecalc) {
    const bucket = state.prices?.[priceBucket] || {};
    for (const prod of CORE_PRODUCTS) {
      const savedPrice = bucket[prod] ? String(bucket[prod]) : "";
      addItemRowTo(listId, onRecalc, prod, "", savedPrice);
    }
  }

  function rememberItemPrices(priceBucket, items) {
    if (!state.prices) state.prices = { factory: {}, delivery: {} };
    if (!state.prices[priceBucket]) state.prices[priceBucket] = {};
    for (const it of items) {
      if (it.name && it.price > 0) {
        state.prices[priceBucket][it.name] = it.price;
      }
    }
  }

  function readItemRows(listId) {
    const items = [];
    document.querySelectorAll(`#${listId} .item-row`).forEach((row) => {
      const name = row.querySelector(".item-name").value.trim();
      const qty = parseFloat(row.querySelector(".item-qty").value) || 0;
      const price = parseFloat(row.querySelector(".item-price").value) || 0;
      if (name && qty > 0) {
        items.push({ name, qty, price });
      }
    });
    return items;
  }

  function computeItemsTotal(listId, manualInputId) {
    const rows = Array.from(document.querySelectorAll(`#${listId} .item-row`));
    let itemsSum = 0;
    let hasPricedItem = false;

    for (const row of rows) {
      const qty = parseFloat(row.querySelector(".item-qty").value) || 0;
      const price = parseFloat(row.querySelector(".item-price").value) || 0;
      if (qty > 0 && price > 0) {
        hasPricedItem = true;
        itemsSum += qty * price;
      }
    }

    const manualVal = parseFloat(document.getElementById(manualInputId).value) || 0;
    return hasPricedItem ? itemsSum : manualVal;
  }

  function recalcDeliveryTotals() {
    const total = computeItemsTotal("deliveryItemsList", "deliveryManualTotal");
    const paidNow = Math.max(0, parseFloat(document.getElementById("deliveryPaidNow").value) || 0);
    const addedDebt = total - paidNow;

    document.getElementById("calcDeliveryTotal").textContent = formatMoney(total);
    document.getElementById("calcDeliveryPaid").textContent = formatMoney(paidNow);
    document.getElementById("calcDeliveryDebt").textContent = formatMoney(addedDebt);
  }

  function recalcFactoryTotals() {
    const total = computeItemsTotal("factoryItemsList", "factoryManualTotal");
    const paidNow = Math.max(0, parseFloat(document.getElementById("factoryPaidNow").value) || 0);
    const addedDebt = total - paidNow;

    document.getElementById("calcFactoryTotal").textContent = formatMoney(total);
    document.getElementById("calcFactoryPaid").textContent = formatMoney(paidNow);
    document.getElementById("calcFactoryDebt").textContent = formatMoney(addedDebt);
  }

  function openDeliveryModal(preselectShopId = null) {
    if (state.shops.length === 0) {
      showToast("Avval kamida bitta do'kon qo'shing!");
      openShopModal();
      return;
    }
    document.getElementById("formDelivery").reset();
    document.getElementById("deliveryDate").value = todayIso();
    document.getElementById("deliveryPaidNow").value = "0";
    document.getElementById("deliveryItemsList").innerHTML = "";
    populateShopSelect("deliveryShop", preselectShopId);
    populateCoreProductRows("deliveryItemsList", "delivery", recalcDeliveryTotals);
    recalcDeliveryTotals();
    openModal("modalDelivery");
  }

  function openFactoryReceiveModal() {
    document.getElementById("formFactoryReceive").reset();
    document.getElementById("factoryReceiveDate").value = todayIso();
    document.getElementById("factoryPaidNow").value = "0";
    document.getElementById("factoryItemsList").innerHTML = "";
    populateCoreProductRows("factoryItemsList", "factory", recalcFactoryTotals);
    recalcFactoryTotals();
    openModal("modalFactoryReceive");
  }

  function openFactoryPayModal() {
    document.getElementById("formFactoryPay").reset();
    document.getElementById("factoryPayDate").value = todayIso();
    const debt = getFactoryStats().totalDebt;
    document.getElementById("factoryPayDebtHint").textContent = formatMoney(debt);
    openModal("modalFactoryPay");
    document.getElementById("factoryPayAmount").focus();
  }

  function updatePaymentDebtHint() {
    const shopId = document.getElementById("paymentShop").value;
    const hint = document.getElementById("paymentCurrentDebtHint");
    if (!shopId) {
      hint.textContent = "Joriy qarz: 0 so'm";
      return;
    }
    const debt = getShopStats(shopId).debt;
    hint.textContent = `Joriy qarz: ${formatMoney(debt)}`;
  }

  function openPaymentModal(preselectShopId = null) {
    if (state.shops.length === 0) {
      showToast("Avval kamida bitta do'kon qo'shing!");
      openShopModal();
      return;
    }
    document.getElementById("formPayment").reset();
    document.getElementById("paymentDate").value = todayIso();
    populateShopSelect("paymentShop", preselectShopId);
    updatePaymentDebtHint();
    openModal("modalPayment");
    document.getElementById("paymentAmount").focus();
  }

  function openShopDetailModal(shopId) {
    const shop = getShopById(shopId);
    if (!shop) return;
    activeDetailShopId = shopId;
    renderShopDetail(shop);
    openModal("modalShopDetail");
  }

  // ---------- Event Handlers ----------
  function setupTabs() {
    const buttons = document.querySelectorAll(".tab-btn");
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        buttons.forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach((panel) => {
          panel.classList.toggle("active", panel.id === `tab-${target}`);
        });
      });
    });
  }

  function setupModals() {
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const openModals = document.querySelectorAll(".modal-backdrop:not(.hidden)");
        if (openModals.length > 0) {
          openModals[openModals.length - 1].classList.add("hidden");
        }
      }
    });
  }

  function handleSaveShop(e) {
    e.preventDefault();
    const id = document.getElementById("shopId").value;
    const name = document.getElementById("shopName").value.trim();
    const phone = document.getElementById("shopPhone").value.trim();

    if (!name || !phone) {
      showToast("Do'kon nomi va telefon raqamini kiriting.");
      return;
    }

    const payload = {
      name,
      owner: document.getElementById("shopOwner").value.trim(),
      phone,
      phone2: document.getElementById("shopPhone2").value.trim(),
      address: document.getElementById("shopAddress").value.trim(),
      location: document.getElementById("shopLocation").value.trim(),
      notes: document.getElementById("shopNotes").value.trim(),
    };

    if (id) {
      const existing = getShopById(id);
      if (existing) {
        Object.assign(existing, payload);
        showToast("Do'kon ma'lumotlari yangilandi.");
      }
    } else {
      const newShop = {
        id: uid("shop"),
        ...payload,
        createdAt: Date.now(),
      };
      state.shops.push(newShop);

      const initialDebt = parseFloat(document.getElementById("shopInitialDebt").value) || 0;
      if (initialDebt > 0) {
        state.transactions.push({
          id: uid("tx"),
          shopId: newShop.id,
          type: "delivery",
          date: todayIso(),
          amount: Math.round(initialDebt),
          items: [],
          note: "Boshlang'ich eski qarz",
          createdAt: Date.now(),
        });
      }
      showToast(`"${newShop.name}" qo'shildi!`);
    }

    saveState();
    closeModal("modalShop");
    renderAll();
  }

  function handleSaveDelivery(e) {
    e.preventDefault();
    const shopId = document.getElementById("deliveryShop").value;
    const date = document.getElementById("deliveryDate").value || todayIso();
    if (!shopId || !getShopById(shopId)) {
      showToast("Do'konni tanlang.");
      return;
    }

    const items = readItemRows("deliveryItemsList");
    const total = Math.round(computeItemsTotal("deliveryItemsList", "deliveryManualTotal"));
    if (total <= 0) {
      showToast("Miqdor va narxni yoki umumiy summani kiriting.");
      return;
    }
    rememberItemPrices("delivery", items);

    const paidNow = Math.round(Math.max(0, parseFloat(document.getElementById("deliveryPaidNow").value) || 0));
    const payMethod = document.getElementById("deliveryPayMethod").value;
    const note = document.getElementById("deliveryNote").value.trim();
    const now = Date.now();

    state.transactions.push({
      id: uid("tx"),
      shopId,
      type: "delivery",
      date,
      amount: total,
      items,
      note,
      createdAt: now,
    });

    if (paidNow > 0) {
      state.transactions.push({
        id: uid("tx"),
        shopId,
        type: "payment",
        date,
        amount: paidNow,
        method: payMethod,
        note: "Yuk berilganda joyida to'landi",
        createdAt: now + 1,
      });
    }

    saveState();
    closeModal("modalDelivery");
    renderAll();
    showToast("Yuk berish saqlandi!");
  }

  function handleSavePayment(e) {
    e.preventDefault();
    const shopId = document.getElementById("paymentShop").value;
    const amount = Math.round(parseFloat(document.getElementById("paymentAmount").value) || 0);
    const date = document.getElementById("paymentDate").value || todayIso();
    const method = document.getElementById("paymentMethod").value;
    const note = document.getElementById("paymentNote").value.trim();

    if (!shopId || !getShopById(shopId)) {
      showToast("Do'konni tanlang.");
      return;
    }
    if (amount <= 0) {
      showToast("To'lov summasi 0 dan katta bo'lishi kerak.");
      return;
    }

    state.transactions.push({
      id: uid("tx"),
      shopId,
      type: "payment",
      date,
      amount,
      method,
      note,
      createdAt: Date.now(),
    });

    saveState();
    closeModal("modalPayment");
    renderAll();
    showToast("To'lov qabul qilindi!");
  }

  function handleSaveFactoryReceive(e) {
    e.preventDefault();
    const factoryName = state.factoryName || DEFAULT_FACTORY_NAME;
    const date = document.getElementById("factoryReceiveDate").value || todayIso();

    const items = readItemRows("factoryItemsList");
    const total = Math.round(computeItemsTotal("factoryItemsList", "factoryManualTotal"));
    if (total <= 0) {
      showToast("Miqdor va narxni yoki umumiy summani kiriting.");
      return;
    }
    rememberItemPrices("factory", items);

    const paidNow = Math.round(Math.max(0, parseFloat(document.getElementById("factoryPaidNow").value) || 0));
    const payMethod = document.getElementById("factoryPayMethod").value;
    const note = document.getElementById("factoryReceiveNote").value.trim();
    const now = Date.now();

    state.factoryTransactions.push({
      id: uid("ftx"),
      factoryName,
      type: "receive",
      date,
      amount: total,
      items,
      note,
      createdAt: now,
    });

    if (paidNow > 0) {
      state.factoryTransactions.push({
        id: uid("ftx"),
        factoryName,
        type: "pay",
        date,
        amount: paidNow,
        method: payMethod,
        note: "Yuk olishda joyida to'landi",
        createdAt: now + 1,
      });
    }

    saveState();
    closeModal("modalFactoryReceive");
    renderAll();
    showToast("Sexdan olingan yuk saqlandi!");
  }

  function handleSaveFactoryPay(e) {
    e.preventDefault();
    const factoryName = state.factoryName || DEFAULT_FACTORY_NAME;
    const amount = Math.round(parseFloat(document.getElementById("factoryPayAmount").value) || 0);
    const date = document.getElementById("factoryPayDate").value || todayIso();
    const method = document.getElementById("factoryPayOnlyMethod").value;
    const note = document.getElementById("factoryPayNote").value.trim();

    if (amount <= 0) {
      showToast("To'lov summasi 0 dan katta bo'lishi kerak.");
      return;
    }

    state.factoryTransactions.push({
      id: uid("ftx"),
      factoryName,
      type: "pay",
      date,
      amount,
      method,
      note,
      createdAt: Date.now(),
    });

    saveState();
    closeModal("modalFactoryPay");
    renderAll();
    showToast("Sexga to'lov saqlandi!");
  }

  function renameFactory() {
    const current = state.factoryName || DEFAULT_FACTORY_NAME;
    const next = prompt("Sex nomini kiriting:", current);
    if (next === null) return;
    const clean = next.trim();
    if (!clean) {
      showToast("Sex nomi bo'sh bo'lishi mumkin emas.");
      return;
    }
    state.factoryName = clean;
    for (const tx of state.factoryTransactions) {
      tx.factoryName = clean;
    }
    saveState();
    renderAll();
    showToast(`Sex nomi "${clean}" ga o'zgartirildi.`);
  }

  function deleteFactoryTransaction(txId) {
    if (!confirm("Sex bilan bog'liq ushbu amalni o'chirmoqchimisiz?")) return;
    state.factoryTransactions = state.factoryTransactions.filter((tx) => tx.id !== txId);
    saveState();
    renderAll();
    showToast("Amal o'chirildi.");
  }

  function handleGetGps() {
    if (!navigator.geolocation) {
      showToast("Brauzeringiz GPS lokatsiyani qo'llab-quvvatlamaydi.");
      return;
    }
    const hint = document.getElementById("gpsHint");
    hint.textContent = "GPS koordinatalar aniqlanmoqda...";

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        document.getElementById("shopLocation").value = `${lat}, ${lng}`;
        hint.textContent = `Aniqlangan koordinata: ${lat}, ${lng}`;
        showToast("Lokatsiya olindi!");
      },
      (err) => {
        hint.textContent = `GPS olib bo'lmadi (${err.message}). Qo'lda kiriting yoki xarita havolasini qo'ying.`;
        showToast("GPS ruxsati berilmadi yoki aniqlanmadi.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function deleteTransaction(txId) {
    if (!confirm("Ushbu amalni o'chirmoqchimisiz?")) return;
    state.transactions = state.transactions.filter((tx) => tx.id !== txId);
    saveState();
    renderAll();
    showToast("Amal o'chirildi.");
  }

  function deleteShop(shopId) {
    const shop = getShopById(shopId);
    if (!shop) return;
    if (!confirm(`"${shop.name}" do'konini va unga tegishli barcha qarz/yuk tarixini o'chirmoqchimisiz?`)) {
      return;
    }
    state.shops = state.shops.filter((s) => s.id !== shopId);
    state.transactions = state.transactions.filter((tx) => tx.shopId !== shopId);
    saveState();
    closeModal("modalShopDetail");
    renderAll();
    showToast(`"${shop.name}" o'chirildi.`);
  }

  async function copyShopSummary(shopId) {
    const shop = getShopById(shopId);
    if (!shop) return;
    const stats = getShopStats(shopId);
    const lines = [
      `Do'kon: ${shop.name}`,
      shop.owner ? `Mas'ul: ${shop.owner}` : null,
      `Telefon: ${shop.phone}`,
      `Sana: ${formatDate(todayIso())}`,
      `Jami olingan yuk: ${formatMoney(stats.delivered)}`,
      `Jami to'langan: ${formatMoney(stats.paid)}`,
      `Qolgan qarz: ${formatMoney(stats.debt)}`,
    ].filter(Boolean);

    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      showToast("Hisob matni nusxalandi! Telegram/WhatsApp ga tashlashingiz mumkin.");
    } catch {
      prompt("Nusxalab oling:", text);
    }
  }

  // ---------- Export / Import / Demo ----------
  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function csvCell(val) {
    const str = String(val ?? "").replace(/"/g, '""');
    return `"${str}"`;
  }

  function exportShopsCsv() {
    if (state.shops.length === 0) {
      showToast("Eksport qilish uchun do'konlar yo'q.");
      return;
    }
    const header = ["Do'kon nomi", "Egasi", "Telefon 1", "Telefon 2", "Manzil", "Lokatsiya", "Jami yuk", "To'langan", "Qolgan qarz"];
    const rows = state.shops.map((s) => {
      const st = getShopStats(s.id);
      return [s.name, s.owner, s.phone, s.phone2, s.address, s.location, st.delivered, st.paid, st.debt]
        .map(csvCell)
        .join(",");
    });
    const csv = "\uFEFF" + [header.map(csvCell).join(","), ...rows].join("\r\n");
    downloadFile(`dokonlar_qarz_${todayIso()}.csv`, csv, "text/csv;charset=utf-8;");
    showToast("Excel (CSV) fayl yuklab olindi.");
  }

  function exportTransactionsCsv() {
    if (state.transactions.length === 0) {
      showToast("Eksport qilish uchun amallar tarixi yo'q.");
      return;
    }
    const header = ["Sana", "Do'kon", "Turi", "Tafsilot", "Summa"];
    const rows = state.transactions.map((tx) => {
      const shop = getShopById(tx.shopId);
      return [
        tx.date,
        shop ? shop.name : "O'chirilgan",
        tx.type === "delivery" ? "Yuk berildi" : "To'lov",
        formatTxDetails(tx),
        tx.amount,
      ]
        .map(csvCell)
        .join(",");
    });
    const csv = "\uFEFF" + [header.map(csvCell).join(","), ...rows].join("\r\n");
    downloadFile(`amallar_tarixi_${todayIso()}.csv`, csv, "text/csv;charset=utf-8;");
    showToast("Amallar tarixi (CSV) yuklab olindi.");
  }

  function exportFactoryCsv() {
    if (state.factoryTransactions.length === 0) {
      showToast("Eksport qilish uchun sexdan olingan yuklar yo'q.");
      return;
    }
    const header = ["Sana", "Sex / Ta'minotchi", "Turi", "Mahsulotlar / Tafsilot", "Summa"];
    const rows = state.factoryTransactions.map((tx) =>
      [
        tx.date,
        tx.factoryName,
        tx.type === "receive" ? "Yuk olindi" : "Sexga to'lov",
        formatTxDetails(tx),
        tx.amount,
      ]
        .map(csvCell)
        .join(",")
    );
    const csv = "\uFEFF" + [header.map(csvCell).join(","), ...rows].join("\r\n");
    downloadFile(`sexdan_olingan_yuklar_${todayIso()}.csv`, csv, "text/csv;charset=utf-8;");
    showToast("Sexdan olingan yuklar (CSV) yuklab olindi.");
  }

  function exportJson() {
    const payload = JSON.stringify(state, null, 2);
    downloadFile(`yuktarqat_zaxira_${todayIso()}.json`, payload, "application/json");
    showToast("Zaxira nusxa yuklab olindi.");
  }

  function importJson(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.shops) || !Array.isArray(parsed.transactions)) {
          throw new Error("Noto'g'ri fayl tuzilishi");
        }
        state = {
          factoryName: String(parsed.factoryName || DEFAULT_FACTORY_NAME).trim() || DEFAULT_FACTORY_NAME,
          prices: {
            factory: parsed.prices?.factory && typeof parsed.prices.factory === "object" ? parsed.prices.factory : {},
            delivery: parsed.prices?.delivery && typeof parsed.prices.delivery === "object" ? parsed.prices.delivery : {},
          },
          shops: parsed.shops,
          transactions: parsed.transactions,
          factoryTransactions: Array.isArray(parsed.factoryTransactions) ? parsed.factoryTransactions : [],
        };
        saveState();
        renderAll();
        showToast("Ma'lumotlar muvaffaqiyatli tiklandi!");
      } catch {
        showToast("Fayl formati noto'g'ri yoki buzilgan.");
      }
    };
    reader.readAsText(file);
  }

  function loadDemoData() {
    const today = todayIso();
    const s1 = uid("shop");
    const s2 = uid("shop");
    const s3 = uid("shop");

    const demoShops = [
      {
        id: s1,
        name: "Baraka Market",
        owner: "Akmal aka",
        phone: "+998 90 123 45 67",
        phone2: "+998 93 111 22 33",
        address: "Chilonzor 9-kvartal, 14-uy",
        location: "41.2815, 69.2054",
        notes: "Ertalab 9:00 dan ishlaydi",
        createdAt: Date.now() - 300000,
      },
      {
        id: s2,
        name: "Fayzli Savdo",
        owner: "Dilshod",
        phone: "+998 99 555 44 11",
        phone2: "",
        address: "Yunusobod 4-mavze, bozorcha oldi",
        location: "41.3665, 69.2845",
        notes: "Karta orqali ham to'laydi",
        createdAt: Date.now() - 200000,
      },
      {
        id: s3,
        name: "Oqtepa Oziq-ovqat",
        owner: "Nodira opa",
        phone: "+998 97 777 88 99",
        phone2: "",
        address: "Sergeli 6-hudud",
        location: "41.2248, 69.2189",
        notes: "",
        createdAt: Date.now() - 100000,
      },
    ];

    const demoTx = [
      {
        id: uid("tx"),
        shopId: s1,
        type: "delivery",
        date: today,
        amount: 2100000,
        items: [
          { name: "Semichka", qty: 30, price: 45000 },
          { name: "Yeryong'oq", qty: 15, price: 50000 },
        ],
        note: "Haftalik tarqatma",
        createdAt: Date.now() - 150000,
      },
      {
        id: uid("tx"),
        shopId: s1,
        type: "payment",
        date: today,
        amount: 1000000,
        method: "Naqd",
        note: "Joyida berildi",
        createdAt: Date.now() - 140000,
      },
      {
        id: uid("tx"),
        shopId: s2,
        type: "delivery",
        date: today,
        amount: 1400000,
        items: [
          { name: "Semichka", qty: 20, price: 45000 },
          { name: "Yeryong'oq", qty: 10, price: 50000 },
        ],
        note: "",
        createdAt: Date.now() - 120000,
      },
      {
        id: uid("tx"),
        shopId: s3,
        type: "delivery",
        date: today,
        amount: 900000,
        items: [{ name: "Semichka", qty: 20, price: 45000 }],
        note: "",
        createdAt: Date.now() - 90000,
      },
      {
        id: uid("tx"),
        shopId: s3,
        type: "payment",
        date: today,
        amount: 900000,
        method: "Karta / Click / Payme",
        note: "To'liq yopildi",
        createdAt: Date.now() - 80000,
      },
    ];

    const facName = state.factoryName || DEFAULT_FACTORY_NAME;
    const demoFactoryTx = [
      {
        id: uid("ftx"),
        factoryName: facName,
        type: "receive",
        date: today,
        amount: 5500000,
        items: [
          { name: "Semichka", qty: 100, price: 37000 },
          { name: "Yeryong'oq", qty: 45, price: 40000 },
        ],
        note: "Ertalabki partiya",
        createdAt: Date.now() - 200000,
      },
      {
        id: uid("ftx"),
        factoryName: facName,
        type: "pay",
        date: today,
        amount: 3500000,
        method: "Naqd",
        note: "Joyida avans berildi",
        createdAt: Date.now() - 190000,
      },
    ];

    state.prices = {
      factory: { Semichka: 37000, "Yeryong'oq": 40000 },
      delivery: { Semichka: 45000, "Yeryong'oq": 50000 },
    };
    state.shops.push(...demoShops);
    state.transactions.push(...demoTx);
    state.factoryTransactions.push(...demoFactoryTx);
    saveState();
    renderAll();
    showToast("Semichka va Yeryong'oq namuna ma'lumotlari qo'shildi!");
  }

  function resetAllData() {
    if (!confirm("Barcha do'konlar, sex hisobi va qarzlar ro'yxatini butunlay o'chirmoqchimisiz?")) return;
    state = defaultState();
    saveState();
    renderAll();
    showToast("Barcha ma'lumotlar tozalandi.");
  }

  // ---------- Init ----------
  function init() {
    setupTabs();
    setupModals();

    // Topbar & Factory buttons
    document.getElementById("btnAddShop").addEventListener("click", () => openShopModal());
    document.getElementById("btnEmptyAddShop").addEventListener("click", () => openShopModal());
    document.getElementById("btnAddDelivery").addEventListener("click", () => openDeliveryModal());
    document.getElementById("btnAddPayment").addEventListener("click", () => openPaymentModal());
    document.getElementById("btnAddFactoryReceive").addEventListener("click", openFactoryReceiveModal);
    document.getElementById("btnTabFactoryReceive").addEventListener("click", openFactoryReceiveModal);
    document.getElementById("btnEmptyFactoryReceive").addEventListener("click", openFactoryReceiveModal);
    document.getElementById("btnTabFactoryPay").addEventListener("click", openFactoryPayModal);

    // Forms
    document.getElementById("formShop").addEventListener("submit", handleSaveShop);
    document.getElementById("formDelivery").addEventListener("submit", handleSaveDelivery);
    document.getElementById("formPayment").addEventListener("submit", handleSavePayment);
    document.getElementById("formFactoryReceive").addEventListener("submit", handleSaveFactoryReceive);
    document.getElementById("formFactoryPay").addEventListener("submit", handleSaveFactoryPay);

    // Shop modal helpers
    document.getElementById("btnGetGps").addEventListener("click", handleGetGps);

    // Delivery modal helpers
    document.getElementById("btnAddItemRow").addEventListener("click", () => addItemRowTo("deliveryItemsList", recalcDeliveryTotals));
    document.getElementById("deliveryManualTotal").addEventListener("input", recalcDeliveryTotals);
    document.getElementById("deliveryPaidNow").addEventListener("input", recalcDeliveryTotals);

    // Factory modal helpers
    document.getElementById("btnRenameFactory").addEventListener("click", renameFactory);
    document.getElementById("btnAddFactoryItemRow").addEventListener("click", () => addItemRowTo("factoryItemsList", recalcFactoryTotals));
    document.getElementById("factoryManualTotal").addEventListener("input", recalcFactoryTotals);
    document.getElementById("factoryPaidNow").addEventListener("input", recalcFactoryTotals);
    document.getElementById("btnPayFullFactoryDebt").addEventListener("click", () => {
      const debt = getFactoryStats().totalDebt;
      if (debt > 0) {
        document.getElementById("factoryPayAmount").value = String(debt);
      } else {
        showToast("Sexga qarzingiz yo'q.");
      }
    });

    // Payment modal helpers
    document.getElementById("paymentShop").addEventListener("change", updatePaymentDebtHint);
    document.getElementById("btnPayFullDebt").addEventListener("click", () => {
      const shopId = document.getElementById("paymentShop").value;
      const debt = shopId ? getShopStats(shopId).debt : 0;
      if (debt > 0) {
        document.getElementById("paymentAmount").value = String(debt);
      } else {
        showToast("Bu do'konning qarzi yo'q.");
      }
    });

    // Filters
    document.getElementById("shopSearch").addEventListener("input", renderShops);
    document.getElementById("shopFilter").addEventListener("change", renderShops);
    document.getElementById("shopSort").addEventListener("change", renderShops);

    document.getElementById("txSearch").addEventListener("input", renderTransactions);
    document.getElementById("txTypeFilter").addEventListener("change", renderTransactions);
    document.getElementById("txDateFilter").addEventListener("change", renderTransactions);
    document.getElementById("btnClearTxDate").addEventListener("click", () => {
      document.getElementById("txDateFilter").value = "";
      renderTransactions();
    });

    document.getElementById("factorySearch").addEventListener("input", renderFactory);
    document.getElementById("factoryTypeFilter").addEventListener("change", renderFactory);
    document.getElementById("factoryDateFilter").addEventListener("change", renderFactory);
    document.getElementById("btnClearFactoryDate").addEventListener("click", () => {
      document.getElementById("factoryDateFilter").value = "";
      renderFactory();
    });

    // Shop cards delegation
    document.getElementById("shopsGrid").addEventListener("click", (e) => {
      const actionEl = e.target.closest("[data-action]");
      if (!actionEl) return;
      const card = actionEl.closest(".shop-card");
      if (!card) return;
      const shopId = card.dataset.shopId;
      const action = actionEl.dataset.action;

      if (action === "open-detail") openShopDetailModal(shopId);
      if (action === "quick-delivery") openDeliveryModal(shopId);
      if (action === "quick-payment") openPaymentModal(shopId);
      if (action === "edit-shop") openShopModal(getShopById(shopId));
    });

    // Transaction delete delegation (both main table and shop detail table)
    document.getElementById("txTableBody").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-delete-tx]");
      if (btn) deleteTransaction(btn.dataset.deleteTx);
    });
    document.getElementById("detailTxBody").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-delete-tx]");
      if (btn) deleteTransaction(btn.dataset.deleteTx);
    });
    document.getElementById("factoryTableBody").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-delete-factory-tx]");
      if (btn) deleteFactoryTransaction(btn.dataset.deleteFactoryTx);
    });

    // Shop detail buttons
    document.getElementById("btnDetailDelivery").addEventListener("click", () => {
      if (activeDetailShopId) openDeliveryModal(activeDetailShopId);
    });
    document.getElementById("btnDetailPayment").addEventListener("click", () => {
      if (activeDetailShopId) openPaymentModal(activeDetailShopId);
    });
    document.getElementById("btnDetailCopySummary").addEventListener("click", () => {
      if (activeDetailShopId) copyShopSummary(activeDetailShopId);
    });
    document.getElementById("btnDetailEditShop").addEventListener("click", () => {
      if (activeDetailShopId) openShopModal(getShopById(activeDetailShopId));
    });
    document.getElementById("btnDetailDeleteShop").addEventListener("click", () => {
      if (activeDetailShopId) deleteShop(activeDetailShopId);
    });

    // Backup & Demo
    document.getElementById("btnLoadDemo").addEventListener("click", loadDemoData);
    document.getElementById("btnLoadDemoTab").addEventListener("click", loadDemoData);
    document.getElementById("btnResetAll").addEventListener("click", resetAllData);
    document.getElementById("btnExportCsv").addEventListener("click", exportShopsCsv);
    document.getElementById("btnExportTxCsv").addEventListener("click", exportTransactionsCsv);
    document.getElementById("btnExportFactoryCsv").addEventListener("click", exportFactoryCsv);
    document.getElementById("btnExportJson").addEventListener("click", exportJson);
    document.getElementById("inputImportJson").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      importJson(file);
      e.target.value = "";
    });

    renderAll();
  }

  init();
})();
