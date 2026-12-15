// Inventory (stock, purchases with expiry, recipes that deduct on every KOT, wastage, stock count, report)
// and Menu insights (best / low sellers, items ordered together, dead stock, smart combos, AI menu tips).
import { sb, q } from "./sb.js";
import { $, esc, inr, inr2, nfmt, fmtDate, fmtDT, toast, openModal, closeModal, confirmBox, formModal } from "./ui.js";

let A = null;
const BID = () => A.ctx().D.biz.id;
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() + 5.5 * 36e5 - n * 864e5).toISOString().slice(0, 10);
const UNITS = ["kg", "g", "l", "ml", "pcs", "pack", "dozen", "box", "bottle", "tray"];
const qn = (v) => (+v).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const I = { sup: null, cart: {}, supq: "", supcat: "", tab: "stock", from: daysAgo(30), to: today(), rep: null, menu: [], recipes: [], purchases: [], vendors: [] };

// ======================================================================== Inventory
async function loadInv() {
  const b = BID();
  [I.rep, I.menu, I.recipes, I.purchases, I.vendors] = await Promise.all([
    q(sb.rpc("inv_report", { p_business: b, p_from: I.from, p_to: I.to })),
    q(sb.from("menu_items").select("id,name,price,category_id,combo,available").eq("business_id", b).order("name")),
    q(sb.from("inv_recipes").select("menu_item_id,inv_item_id,qty").eq("business_id", b)),
    q(sb.from("inv_purchases").select("*").eq("business_id", b).order("bill_date", { ascending: false }).order("created_at", { ascending: false }).limit(100)),
    q(sb.from("inv_vendors").select("id,name,phone").eq("business_id", b).order("name")),
  ]);
}
const items = () => (I.rep?.items || []).filter((x) => x.active !== false);
const itemById = (id) => (I.rep?.items || []).find((x) => x.id === id);

function drawInv() {
  const el = $("#inv-view"); if (!el) return;
  const r = I.rep, list = items(), low = list.filter((x) => x.low), exp = list.filter((x) => +x.expiring > 0), unpaid = +(r.purchases?.unpaid || 0);
  const tab = (k, l, n) => `<button type="button" data-inv-tab="${k}" aria-pressed="${I.tab === k}">${l}${n ? ` <span class="pill warn">${n}</span>` : ""}</button>`;
  el.innerHTML = `${A.head("Inventory", "Raw materials, purchases and recipes. Every KOT deducts stock by recipe, and cancelled items put it back.")}
    <div class="grid g4" style="margin-bottom:14px">${A.kpi("Stock value", inr(r.value || 0), `${list.length} item${list.length === 1 ? "" : "s"}`)}${A.kpi("Running low", String(low.length), low.slice(0, 3).map((x) => x.name).join(", "))}
      ${A.kpi("Expiring in 2 days", String(exp.length), exp.slice(0, 3).map((x) => x.name).join(", "))}${A.kpi("Purchases not paid", inr(unpaid), `${r.purchases?.count || 0} bills in these dates`)}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><div class="seg" role="group">${tab("stock", "Stock", low.length + exp.length)}${tab("purchases", "Purchases")}${tab("recipes", "Recipes")}${tab("report", "Usage & waste")}${tab("supplies", "🛒 Order supplies", (I.sup?.orders || []).filter((o) => ["placed", "confirmed", "dispatched"].includes(o.status)).length)}</div>
      <span style="flex:1"></span>${A.can("menu") ? `<button class="btn" data-inv="item">+ Item</button><button class="btn" data-inv="count">Stock count</button><button class="btn primary" data-inv="purchase">+ Purchase</button>` : ""}</div>
    <div id="inv-tab"></div>`;
  const t = $("#inv-tab");
  if (I.tab === "stock") t.innerHTML = stockTab(list);
  if (I.tab === "purchases") t.innerHTML = purchasesTab();
  if (I.tab === "recipes") t.innerHTML = recipesTab();
  if (I.tab === "report") t.innerHTML = reportTab();
  if (I.tab === "supplies") { t.innerHTML = '<div class="loading"><span class="spinner"></span></div>'; loadSup().then(drawSup).catch((e) => (t.innerHTML = `<div class="card empty">${esc(e.message)}</div>`)); }
}

// ======================================================================== Back of House Co: order supplies
const SUP_ST = { placed: ["Placed", "warn"], confirmed: ["Confirmed", "info"], dispatched: ["Out for delivery", "info"], delivered: ["Delivered", "good"], cancelled: ["Cancelled", ""] };
const PAY = { cod: "Pay on delivery (cash)", upi: "Pay on delivery (UPI)", credit: "Monthly credit (if agreed)" };
const packLabel = (p) => (+p.pack_size === 1 ? `per ${p.unit}` : `${qn(p.pack_size)} ${p.unit} pack`);
const conv = (from, to) => (from === to ? 1 : from === "kg" && to === "g" ? 1000 : from === "g" && to === "kg" ? 0.001 : from === "l" && to === "ml" ? 1000 : from === "ml" && to === "l" ? 0.001 : null);
async function loadSup() {
  const b = BID();
  const [products, cfg, orders, links] = await Promise.all([
    q(sb.from("sup_products").select("*").eq("active", true).order("sort").order("name")),
    q(sb.from("settings").select("value").eq("key", "boh_supply").maybeSingle()).then((r) => r?.value || {}).catch(() => ({})),
    q(sb.from("sup_orders").select("*").eq("business_id", b).order("created_at", { ascending: false }).limit(50)),
    q(sb.from("sup_links").select("product_id,inv_item_id").eq("business_id", b)).catch(() => []),
  ]);
  I.sup = { products, cfg, orders, links };
}
function supTotals() {
  const S = I.sup, lines = Object.entries(I.cart).map(([id, n]) => [S.products.find((p) => p.id === id), n]).filter(([p, n]) => p && n > 0);
  const sub = lines.reduce((t, [p, n]) => t + p.price * n, 0), gst = lines.reduce((t, [p, n]) => t + Math.round(p.price * n * p.gst_rate) / 100, 0);
  const fee = +S.cfg.free_above > 0 && sub >= +S.cfg.free_above ? 0 : +S.cfg.delivery_fee || 0;
  return { lines, sub, gst, fee, total: Math.round(sub + gst + fee) };
}
function drawSup() {
  const t = $("#inv-tab"); if (!t || I.tab !== "supplies") return;
  const S = I.sup, cfg = S.cfg, name = cfg.name || "Back of House Co", cats = [...new Set(S.products.map((p) => p.category).filter(Boolean))];
  const ql = I.supq.trim().toLowerCase(), list = S.products.filter((p) => (!I.supcat || p.category === I.supcat) && (!ql || p.name.toLowerCase().includes(ql)));
  const T = supTotals(), tomorrow = new Date(Date.now() + 5.5 * 36e5 + 864e5).toISOString().slice(0, 10);
  const terms = [+cfg.min_order ? `Minimum order ${inr(cfg.min_order)}` : "", +cfg.delivery_fee ? `Delivery ${inr(cfg.delivery_fee)}${+cfg.free_above ? `, free above ${inr(cfg.free_above)}` : ""}` : "Free delivery", cfg.note || ""].filter(Boolean).join(" · ");
  const open = S.orders.filter((o) => o.status !== "cancelled" && !(o.status === "delivered" && o.purchase_id));
  t.innerHTML = `<div class="card" style="margin-bottom:14px;border-left:4px solid #1f2a37"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div><b style="font-size:17px">🛒 Order from ${esc(name)}</b><p class="small muted" style="margin:4px 0 0">Raw materials and packaging delivered to your kitchen. Prices before GST. ${esc(terms)}</p></div>
      ${S.links.length ? `<button class="btn" data-sup="low">Reorder low stock</button>` : ""}</div></div>
    ${cfg.active === false ? `<div class="card empty">${esc(name)} isn't taking orders right now.</div>` : !S.products.length ? `<div class="card empty">The ${esc(name)} catalogue is being set up. Check back soon.</div>` : `
    <div class="grid" style="grid-template-columns:minmax(0,1fr) 340px;gap:16px;align-items:start" id="sup-grid">
      <div class="card"><div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px"><input id="sup-q" type="search" placeholder="Search products" value="${esc(I.supq)}" style="flex:1;min-width:160px">
        <div class="chips"><button type="button" class="chip" data-supcat="" aria-pressed="${!I.supcat}">All</button>${cats.map((c) => `<button type="button" class="chip" data-supcat="${esc(c)}" aria-pressed="${I.supcat === c}">${esc(c)}</button>`).join("")}</div></div>
        <div class="list">${list.map((p) => { const n = I.cart[p.id] || 0; return `<div class="item"><div class="grow"><b>${esc(p.name)}</b><span class="small muted">${inr2(p.price)} ${packLabel(p)} · GST ${+p.gst_rate}%${p.min_qty > 1 ? ` · min ${p.min_qty}` : ""}${p.description ? " · " + esc(p.description) : ""}</span></div>
          ${!p.in_stock ? '<span class="pill">Out of stock</span>' : n ? `<span class="pos-qty"><button type="button" data-sup="dec" data-id="${p.id}" aria-label="One less">−</button><b class="num">${n}</b><button type="button" data-sup="inc" data-id="${p.id}" aria-label="One more">+</button></span>` : `<button class="btn sm" data-sup="inc" data-id="${p.id}">Add</button>`}</div>`; }).join("") || '<p class="muted small">No products match.</p>'}</div></div>
      <div class="card" style="position:sticky;top:12px"><div class="card-head"><h2>Your order</h2></div>
        ${T.lines.length ? `<div class="list">${T.lines.map(([p, n]) => `<div class="item"><div class="grow"><b>${n} × ${esc(p.name)}</b><span class="small muted">${packLabel(p)}</span></div><span class="num">${inr2(p.price * n)}</span></div>`).join("")}</div>
        <div class="pos-tot" style="margin-top:8px"><div><span>Items</span><span class="num">${inr2(T.sub)}</span></div><div><span>GST</span><span class="num">${inr2(T.gst)}</span></div><div><span>Delivery</span><span class="num">${T.fee ? inr2(T.fee) : "Free"}</span></div><div class="g"><span>Total</span><span class="num">${inr(T.total)}</span></div></div>
        ${+cfg.min_order && T.sub < +cfg.min_order ? `<p class="small" style="color:var(--bad)">Add ${inr(cfg.min_order - T.sub)} more to reach the minimum order.</p>` : ""}
        <div class="field"><label for="sup-d">Deliver on</label><input type="date" id="sup-d" value="${tomorrow}" min="${today()}"></div>
        <div class="field"><label for="sup-pay">Payment</label><select id="sup-pay">${Object.entries(PAY).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
        <div class="field"><label for="sup-n">Note (optional)</label><input id="sup-n" placeholder="Back gate, call before coming…"></div>
        <button class="btn primary" style="width:100%" data-sup="place">Place order · ${inr(T.total)}</button>` : `<p class="muted small">Add products from the list.</p>`}</div>
    </div>`}
    <div class="card" style="margin-top:16px"><div class="card-head"><h2>Your ${esc(name)} orders</h2></div>${S.orders.length ? `<div class="list">${S.orders.map((o) => `<div class="item"><div class="grow">
      <b>#${o.order_no} · ${inr(o.total)} <span class="pill ${SUP_ST[o.status][1]}">${o.purchase_id ? "Received in stock" : SUP_ST[o.status][0]}</span></b>
      <span class="small muted">Placed ${fmtDT(o.created_at)}${o.deliver_on ? ` · for ${fmtDate(o.deliver_on)}` : ""} · ${PAY[o.pay_mode] || o.pay_mode}${o.paid ? " · paid" : ""}</span>
      <span class="small">${o.lines.map((l) => `${l.qty} × ${esc(l.name)}`).join(", ")}</span>${o.cancel_reason ? `<span class="small muted">${esc(o.cancel_reason)}</span>` : ""}</div>
      ${o.status === "placed" && A.can("menu") ? `<button class="btn sm ghost" data-sup="cancel" data-id="${o.id}">Cancel</button>` : ""}
      ${["confirmed", "dispatched", "delivered"].includes(o.status) && !o.purchase_id && A.can("menu") ? `<button class="btn sm primary" data-sup="recv" data-id="${o.id}">Received</button>` : ""}</div>`).join("")}</div>` : '<p class="muted small">No orders yet.</p>'}</div>`;
  const sq = $("#sup-q"); if (sq) sq.oninput = () => { I.supq = sq.value; const pos = sq.selectionStart; drawSup(); const n = $("#sup-q"); n.focus(); n.setSelectionRange(pos, pos); };
  if (window.matchMedia("(max-width: 900px)").matches) { const g = $("#sup-grid"); if (g) g.style.gridTemplateColumns = "1fr"; }
}
function supLow() {
  const S = I.sup, inv = I.rep?.items || []; let n = 0;
  for (const l of S.links) { const p = S.products.find((x) => x.id === l.product_id), it = inv.find((x) => x.id === l.inv_item_id);
    if (!p || !it || !p.in_stock || !(+it.min_qty > 0) || +it.qty > +it.min_qty) continue;
    const m = conv(p.unit, it.unit); if (!m) continue;
    const need = Math.max(p.min_qty, Math.ceil((+it.min_qty * 2 - +it.qty) / (p.pack_size * m))); I.cart[p.id] = Math.max(I.cart[p.id] || 0, need); n++; }
  toast(n ? `Added ${n} low item${n === 1 ? "" : "s"} to your order` : "Nothing linked is running low. Items get linked when you mark an order received.");
  drawSup();
}
async function supPlace(btn) {
  const T = supTotals(); if (!T.lines.length) return;
  btn.disabled = true;
  try { const o = await q(sb.rpc("sup_place_order", { p_business: BID(), p: { lines: T.lines.map(([p, n]) => ({ product_id: p.id, qty: n })), deliver_on: $("#sup-d").value, pay_mode: $("#sup-pay").value, note: $("#sup-n").value } }));
    I.cart = {}; toast(`Order #${o.order_no} placed with ${I.sup.cfg.name || "Back of House Co"} · ${inr(o.total)}`); drawInv(); }
  catch (e) { toast(e.message, "error"); btn.disabled = false; }
}
function supReceive(o) {
  const inv = items(), S = I.sup;
  const md = openModal(`<div class="modal-head"><h2>Received order #${o.order_no}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">Check what arrived. It goes into your stock as a purchase from ${esc(S.cfg.name || "Back of House Co")}. Pick the stock item each product belongs to (remembered next time).</p>
    <div class="list">${o.lines.map((l, i) => { const ok = inv.filter((x) => conv(l.unit, x.unit)), ln = l.name.toLowerCase();
      // remembered link first, else a stock item whose name sits inside the product name (Milk ← "Amul Milk 1 l"), longest name wins
      const linked = S.links.find((x) => x.product_id === l.product_id)?.inv_item_id || ok.filter((x) => ln.includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(ln)).sort((a, b) => b.name.length - a.name.length)[0]?.id;
      return `<div class="item" style="flex-wrap:wrap"><div class="grow"><b>${esc(l.name)}</b><span class="small muted">Ordered ${l.qty} × ${qn(l.pack_size)} ${esc(l.unit)}</span></div>
        <label class="small">Packs received <input type="number" min="0" step="1" data-rcv="${i}" value="${l.qty}" style="width:80px"></label>
        <select data-rlink="${i}" style="max-width:220px"><option value="">${inv.some((x) => x.name.toLowerCase() === l.name.toLowerCase()) ? "Same name in stock" : "Add as new stock item"}</option>${ok.map((x) => `<option value="${x.id}" ${x.id === linked ? "selected" : ""}>${esc(x.name)} (${esc(x.unit)})</option>`).join("")}</select></div>`; }).join("")}</div>
    <div class="modal-foot"><button class="btn primary" id="rcv-go">Add to stock</button></div>`, { wide: true });
  md.querySelector("#rcv-go").onclick = async (e) => { e.target.disabled = true;
    try { const lines = o.lines.map((l, i) => ({ i, qty: +md.querySelector(`[data-rcv="${i}"]`).value || 0, inv_item_id: md.querySelector(`[data-rlink="${i}"]`).value || null }));
      await q(sb.rpc("sup_receive", { p_id: o.id, p_lines: lines })); closeModal(); toast("Added to your stock ✓");
      await loadInv(); await loadSup(); I.tab = "supplies"; drawInv(); } catch (err) { toast(err.message, "error"); e.target.disabled = false; } };
}

function stockTab(list) {
  if (!list.length) return `<div class="card empty"><p><b>Add your raw materials first</b></p><p class="muted">Paneer, milk, chicken, oil, buns… with their unit and the level at which you want an alert. Then link them to dishes in Recipes.</p>${A.can("menu") ? `<button class="btn primary" data-inv="item">+ Add first item</button>` : ""}</div>`;
  const sorted = [...list].sort((a, b) => (b.low - a.low) || (+b.expiring > 0) - (+a.expiring > 0) || a.name.localeCompare(b.name));
  return `<div class="card"><div class="table-wrap"><table><thead><tr><th>Item</th><th style="text-align:right">In stock</th><th style="text-align:right">Alert at</th><th style="text-align:right">Used (7 days)</th><th style="text-align:right">Lasts</th><th style="text-align:right">Value</th><th></th></tr></thead><tbody>
    ${sorted.map((x) => `<tr><td><b>${esc(x.name)}</b>${x.category ? `<br><span class="small muted">${esc(x.category)}</span>` : ""}${+x.expiring > 0 ? `<br><span class="pill bad">${qn(x.expiring)} ${esc(x.unit)} expires ${fmtDate(x.expiring_on)}</span>` : ""}${!+x.recipes ? `<br><span class="small muted">Not in any recipe</span>` : ""}</td>
      <td class="num" style="text-align:right;${x.low ? "color:var(--bad);font-weight:800" : ""}">${qn(x.qty)} ${esc(x.unit)}${x.low ? "<br><span class='small'>low</span>" : ""}</td>
      <td class="num" style="text-align:right">${+x.min_qty ? qn(x.min_qty) + " " + esc(x.unit) : "–"}</td>
      <td class="num" style="text-align:right">${qn(x.used7)}${x.trend != null ? `<br><span class="small" style="color:${x.trend < 0 ? "var(--bad)" : "var(--good)"}">${x.trend > 0 ? "▲" : "▼"} ${Math.abs(x.trend)}% vs last week</span>` : ""}</td>
      <td class="num" style="text-align:right">${x.days_left != null ? `${x.days_left} days` : "–"}</td><td class="num" style="text-align:right">${inr2(x.value)}</td>
      <td style="white-space:nowrap">${A.can("menu") ? `<button class="btn sm ghost" data-inv="waste" data-id="${x.id}">Waste</button><button class="btn sm ghost" data-inv="edit" data-id="${x.id}">Edit</button>` : ""}</td></tr>`).join("")}</tbody></table></div></div>`;
}
function purchasesTab() {
  if (!I.purchases.length) return `<div class="card empty"><p><b>No purchases yet</b></p><p class="muted">Add what you buy from vendors. Stock goes up, the cost per unit updates, and items with an expiry date are used first.</p></div>`;
  return `<div class="card"><div class="list">${I.purchases.map((p) => `<div class="item"><div class="grow"><b>${esc(p.vendor_name || "Purchase")}${p.bill_no ? ` · ${esc(p.bill_no)}` : ""}</b>
    <span class="small muted">${fmtDate(p.bill_date)} · ${(p.lines || []).map((l) => `${qn(l.qty)} ${esc(l.unit)} ${esc(l.name)}`).join(", ")}</span></div>
    <span class="num">${inr2(p.total)}</span><span class="pill ${p.paid ? "good" : "warn"}">${p.paid ? "paid" : "not paid"}</span></div>`).join("")}</div></div>`;
}
function recipesTab() {
  const dishes = I.menu.filter((m) => !m.combo);
  if (!dishes.length) return `<div class="card empty">Add dishes to your menu first.</div>`;
  const by = {}; I.recipes.forEach((r) => (by[r.menu_item_id] = by[r.menu_item_id] || []).push(r));
  const set = dishes.filter((m) => by[m.id]).length;
  return `<div class="card"><p class="small muted" style="margin-top:0">${set} of ${dishes.length} dishes have a recipe. Dishes without one don't change stock. Combos use their dishes' recipes.</p><div class="list">
    ${dishes.map((m) => `<div class="item"><div class="grow"><b>${esc(m.name)}</b><span class="small ${by[m.id] ? "" : "muted"}">${by[m.id] ? by[m.id].map((r) => { const it = itemById(r.inv_item_id); return it ? `${qn(r.qty)} ${esc(it.unit)} ${esc(it.name)}` : ""; }).filter(Boolean).join(" · ") : "No recipe"}</span></div>
      ${A.can("menu") ? `<button class="btn sm" data-inv="recipe" data-id="${m.id}">${by[m.id] ? "Edit" : "Add recipe"}</button>` : ""}</div>`).join("")}</div></div>`;
}
function reportTab() {
  const r = I.rep, used = r.used || [], waste = r.waste || [], vari = r.variance || [];
  const wv = waste.reduce((t, x) => t + +x.value, 0), vv = vari.reduce((t, x) => t + +x.value, 0), uv = used.reduce((t, x) => t + +x.value, 0);
  return `<div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap"><label class="small">From <input type="date" id="iv-f" value="${I.from}" max="${today()}" style="width:auto"></label><label class="small">To <input type="date" id="iv-t" value="${I.to}" max="${today()}" style="width:auto"></label></div>
    <div class="grid g3" style="margin-bottom:14px">${A.kpi("Used in dishes", inr(uv), "by recipe, at cost")}${A.kpi("Wasted", inr(wv), `${waste.length} entries`)}${A.kpi("Stock count difference", inr(vv), vv < 0 ? "less than expected" : vv > 0 ? "more than expected" : "matches")}</div>
    <div class="grid g2"><div class="card"><div class="card-head"><h2>Used in dishes</h2></div>${used.length ? `<div class="list">${used.map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="small muted">${qn(x.qty)} ${esc(x.unit)}</span></div><span class="num">${inr2(x.value)}</span></div>`).join("")}</div>` : '<p class="muted small">Nothing used by recipe in these dates.</p>'}</div>
    <div class="card"><div class="card-head"><h2>Waste & stock count</h2></div>${waste.length || vari.length ? `<div class="list">${waste.map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="small muted">Wasted ${qn(x.qty)} ${esc(x.unit)} · ${esc(x.reason)} · ${fmtDT(x.at)}</span></div><span class="num">${inr2(x.value)}</span></div>`).join("")}
      ${vari.map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="small muted">Count ${+x.qty > 0 ? "found" : "short by"} ${qn(Math.abs(x.qty))} ${esc(x.unit)} · ${fmtDT(x.at)}</span></div><span class="num" style="color:${+x.value < 0 ? "var(--bad)" : "inherit"}">${inr2(x.value)}</span></div>`).join("")}</div>` : '<p class="muted small">No waste or count differences in these dates.</p>'}</div></div>`;
}

function itemForm(x) {
  formModal({ title: x ? `Edit ${x.name}` : "New stock item", submitLabel: x ? "Save" : "Add item",
    values: x ? { name: x.name, unit: x.unit, category: x.category, min_qty: +x.min_qty || "", cost: +x.cost || "", shelf_days: x.shelf_days || "", active: x.active !== false } : { unit: "kg", active: true },
    fields: [{ key: "name", label: "Name", required: true, placeholder: "e.g. Paneer" }, { key: "unit", label: "Unit", type: "select", options: UNITS.map((u) => [u, u]) },
      { key: "category", label: "Group (optional)", placeholder: "Dairy, Vegetables, Packaging…" }, ...(x ? [] : [{ key: "opening", label: "Stock you have now", type: "number", step: "any", min: 0 }]),
      { key: "min_qty", label: "Alert when stock falls to", type: "number", step: "any", min: 0 }, { key: "cost", label: "Cost per unit ₹", type: "number", step: "any", min: 0 },
      { key: "shelf_days", label: "Shelf life in days (optional)", type: "number", min: 1, help: "Purchases get an expiry date from this, so items close to expiry show up for combos and specials." },
      ...(x ? [{ key: "active", label: "In use", type: "checkbox" }] : [])],
    onSave: async (v) => { await q(sb.rpc("inv_item_save", { p_business: BID(), p: { ...v, id: x?.id || null } })); toast(x ? "Saved" : "Item added"); await refreshInv(); } });
}
function wasteForm(x) {
  formModal({ title: `Waste: ${x.name}`, submitLabel: "Record waste", fields: [{ key: "qty", label: `Quantity (${x.unit})`, type: "number", step: "any", min: 0, required: true },
    { key: "why", label: "Reason", type: "select", options: [["Spoilt / expired", "Spoilt / expired"], ["Burnt or wrong order", "Burnt or wrong order"], ["Spilled / dropped", "Spilled / dropped"], ["Staff meal", "Staff meal"], ["Other", "Other"]] }],
    onSave: async (v) => { await q(sb.rpc("inv_waste", { p_business: BID(), p_item: x.id, p_qty: +v.qty, p_reason: v.why })); toast("Waste recorded"); await refreshInv(); } });
}
function countForm() {
  const list = items(); if (!list.length) return toast("Add stock items first", "error");
  const md = openModal(`<div class="modal-head"><h2>Stock count</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">Count what's on the shelf and enter it. Leave blank to skip. Differences are recorded so you can spot leakage.</p>
    <div class="list">${list.map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="small muted">System: ${qn(x.qty)} ${esc(x.unit)}</span></div><input type="number" step="any" min="0" data-cnt="${x.id}" style="width:110px" placeholder="${esc(x.unit)}"></div>`).join("")}</div>
    <div class="modal-foot"><button class="btn primary" id="cnt-go">Save count</button></div>`, { wide: true });
  md.querySelector("#cnt-go").onclick = async (e) => { e.target.disabled = true;
    try { const counts = [...md.querySelectorAll("[data-cnt]")].filter((i) => i.value !== "").map((i) => ({ item_id: i.dataset.cnt, qty: +i.value }));
      if (!counts.length) { e.target.disabled = false; return toast("Enter at least one count", "error"); }
      const r = await q(sb.rpc("inv_count", { p_business: BID(), p_counts: counts })); closeModal();
      toast(r.changed ? `${r.changed} item${r.changed === 1 ? "" : "s"} adjusted (${inr2(r.value)})` : "Everything matches"); await refreshInv(); } catch (err) { toast(err.message, "error"); e.target.disabled = false; } };
}
function recipeForm(m) {
  const list = items(), lines = I.recipes.filter((r) => r.menu_item_id === m.id).map((r) => ({ inv_item_id: r.inv_item_id, qty: +r.qty }));
  if (!list.length) return toast("Add stock items first", "error");
  if (!lines.length) lines.push({ inv_item_id: "", qty: "" });
  const md = openModal(`<div class="modal-head"><h2>Recipe: ${esc(m.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">What goes into one portion. Sending a KOT deducts this from stock.</p><div id="rc-l"></div>
    <button type="button" class="btn sm ghost" id="rc-add">+ Ingredient</button><div class="modal-foot"><button class="btn primary" id="rc-go">Save recipe</button></div>`);
  const draw = () => { md.querySelector("#rc-l").innerHTML = lines.map((l, i) => { const it = itemById(l.inv_item_id); return `<div class="row" style="gap:8px;margin-bottom:8px;flex-wrap:nowrap">
      <select data-ri="${i}" style="flex:1"><option value="">Pick an item</option>${list.map((x) => `<option value="${x.id}" ${x.id === l.inv_item_id ? "selected" : ""}>${esc(x.name)} (${esc(x.unit)})</option>`).join("")}</select>
      <input type="number" step="any" min="0" data-rq="${i}" value="${l.qty}" style="width:90px" placeholder="${it ? esc(it.unit) : "qty"}"><button type="button" class="btn sm ghost" data-rx="${i}" aria-label="Remove">✕</button></div>`; }).join(""); };
  draw();
  md.addEventListener("change", (e) => { if (e.target.dataset.ri) { lines[+e.target.dataset.ri].inv_item_id = e.target.value; draw(); } });
  md.addEventListener("input", (e) => { if (e.target.dataset.rq) lines[+e.target.dataset.rq].qty = e.target.value; });
  md.addEventListener("click", async (e) => {
    if (e.target.id === "rc-add") { lines.push({ inv_item_id: "", qty: "" }); draw(); }
    if (e.target.dataset.rx) { lines.splice(+e.target.dataset.rx, 1); draw(); }
    if (e.target.id === "rc-go") { e.target.disabled = true;
      try { await q(sb.rpc("inv_recipe_save", { p_business: BID(), p_menu_item: m.id, p_lines: lines.filter((l) => l.inv_item_id && +l.qty > 0).map((l) => ({ inv_item_id: l.inv_item_id, qty: +l.qty })) }));
        closeModal(); toast("Recipe saved"); await refreshInv(); } catch (err) { toast(err.message, "error"); e.target.disabled = false; } }
  });
}
function purchaseForm() {
  const list = items(), lines = [{ item: "", qty: "", unit_cost: "", expires_on: "" }];
  const md = openModal(`<div class="modal-head"><h2>New purchase</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="field"><label>Bill photo (optional)</label><input type="file" id="pu-img" accept="image/*" capture="environment"><span class="small muted" id="pu-scan">AI reads the vendor, bill number and items from the photo. Check before saving.</span></div>
    <div class="grid g2" style="gap:10px"><div class="field"><label for="pu-v">Vendor</label><input id="pu-v" list="pu-vl" placeholder="e.g. Shree Dairy"><datalist id="pu-vl">${I.vendors.map((v) => `<option value="${esc(v.name)}">`).join("")}</datalist></div>
      <div class="field"><label for="pu-b">Bill number</label><input id="pu-b"></div><div class="field"><label for="pu-d">Bill date</label><input type="date" id="pu-d" value="${today()}" max="${today()}"></div>
      <div class="field"><label for="pu-g">GST on bill ₹</label><input type="number" id="pu-g" min="0" step="any" placeholder="0"></div></div>
    <datalist id="pu-il">${list.map((x) => `<option value="${esc(x.name)}">`).join("")}</datalist>
    <div class="row small muted" style="gap:8px;flex-wrap:nowrap;margin:8px 0 4px"><span style="flex:1">Item</span><span style="width:80px">Qty</span><span style="width:90px">Rate ₹/unit</span><span style="width:130px">Expiry</span><span style="width:30px"></span></div>
    <div id="pu-l"></div><button type="button" class="btn sm ghost" id="pu-add">+ Line</button>
    <label class="check" style="margin-top:10px"><input type="checkbox" id="pu-p"> Paid to vendor</label>
    <div class="modal-foot" style="justify-content:space-between"><b class="num" id="pu-t"></b><button class="btn primary" id="pu-go">Save purchase</button></div>`, { wide: true });
  const total = () => { const s = lines.reduce((t, l) => t + (+l.qty || 0) * (+l.unit_cost || 0), 0) + (+md.querySelector("#pu-g").value || 0); md.querySelector("#pu-t").textContent = `Total ${inr2(s)}`; };
  const draw = () => { md.querySelector("#pu-l").innerHTML = lines.map((l, i) => { const it = list.find((x) => x.name.toLowerCase() === String(l.item).toLowerCase());
      return `<div class="row" style="gap:8px;margin-bottom:6px;flex-wrap:nowrap"><input list="pu-il" data-pl="${i}" data-k="item" value="${esc(l.item)}" placeholder="Item name" style="flex:1;min-width:0">
      <input type="number" step="any" min="0" data-pl="${i}" data-k="qty" value="${l.qty}" placeholder="${it ? esc(it.unit) : "qty"}" style="width:80px"><input type="number" step="any" min="0" data-pl="${i}" data-k="unit_cost" value="${l.unit_cost}" placeholder="${it ? +it.cost || "" : ""}" style="width:90px">
      <input type="date" data-pl="${i}" data-k="expires_on" value="${l.expires_on}" style="width:130px"><button type="button" class="btn sm ghost" data-px="${i}" aria-label="Remove line" style="width:30px">✕</button></div>`; }).join(""); total(); };
  draw();
  md.addEventListener("input", (e) => { const i = e.target.dataset.pl; if (i != null) { lines[+i][e.target.dataset.k] = e.target.value; total(); } if (e.target.id === "pu-g") total(); });
  md.addEventListener("change", (e) => { if (e.target.dataset.k !== "item") return; const i = e.target.dataset.pl, it = list.find((x) => x.name.toLowerCase() === String(lines[+i].item).trim().toLowerCase());
    const qq = md.querySelector(`[data-pl="${i}"][data-k="qty"]`), rr = md.querySelector(`[data-pl="${i}"][data-k="unit_cost"]`); if (qq) qq.placeholder = it ? it.unit : "qty"; if (rr) rr.placeholder = it ? String(+it.cost || "") : ""; });
  md.querySelector("#pu-img").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const s = md.querySelector("#pu-scan"); s.textContent = "Reading the bill…";
    try { const r = await scanBill(f);
      if (r.vendor) md.querySelector("#pu-v").value = r.vendor; if (r.bill_no) md.querySelector("#pu-b").value = r.bill_no; if (r.date) md.querySelector("#pu-d").value = r.date; if (r.gst) md.querySelector("#pu-g").value = r.gst;
      if (r.items?.length) { lines.splice(0, lines.length, ...r.items.map((x) => ({ item: (list.find((y) => y.name.toLowerCase() === String(x.name).toLowerCase())?.name) || x.name, qty: x.qty || "", unit_cost: x.rate || "", expires_on: "" }))); draw(); }
      s.textContent = `Read ${r.items?.length || 0} line${r.items?.length === 1 ? "" : "s"}. Check every line before saving.`; }
    catch (err) { s.textContent = err.message; } };
  md.addEventListener("click", async (e) => {
    if (e.target.id === "pu-add") { lines.push({ item: "", qty: "", unit_cost: "", expires_on: "" }); draw(); }
    if (e.target.dataset.px) { lines.splice(+e.target.dataset.px, 1); if (!lines.length) lines.push({ item: "", qty: "", unit_cost: "", expires_on: "" }); draw(); }
    if (e.target.id === "pu-go") {
      const ls = lines.filter((l) => String(l.item).trim() && +l.qty > 0).map((l) => { const it = list.find((x) => x.name.toLowerCase() === String(l.item).trim().toLowerCase());
        return { item_id: it?.id || null, name: String(l.item).trim(), qty: +l.qty, unit_cost: +l.unit_cost || 0, expires_on: l.expires_on || null }; });
      if (!ls.length) return toast("Add at least one item with a quantity", "error");
      e.target.disabled = true;
      try { await q(sb.rpc("inv_purchase", { p_business: BID(), p: { vendor: md.querySelector("#pu-v").value, bill_no: md.querySelector("#pu-b").value, bill_date: md.querySelector("#pu-d").value,
          gst: +md.querySelector("#pu-g").value || 0, paid: md.querySelector("#pu-p").checked, lines: ls } }));
        closeModal(); toast("Purchase saved · stock updated"); I.tab = "stock"; await refreshInv(); } catch (err) { toast(err.message, "error"); e.target.disabled = false; } }
  });
}
// AI vendor bill reader: photo → vendor, bill no, date, GST, lines (name, qty, rate)
async function scanBill(file) {
  const data = await new Promise((res, rej) => { const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => { const s = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL("image/jpeg", 0.82)); }; img.onerror = () => rej(new Error("Couldn't open that photo")); img.src = u; });
  const { data: r, error } = await sb.functions.invoke("inv-scan", { body: { business_id: BID(), image: data } });
  if (error) { let j = null; try { j = await error.context.json(); } catch {} throw new Error(j?.error || "Couldn't read this bill. Fill the lines by hand."); }
  return r;
}
async function refreshInv() { try { await loadInv(); drawInv(); } catch (e) { toast(e.message, "error"); } }

// ======================================================================== Menu insights
const M = { days: 30, d: null, tips: null };
const TYPE = { clearance: ["Chef's special", "bad", "Uses stock that's about to expire or slowing down"], lift: ["Boost a slow seller", "warn", "Pairs a slow item with a favourite"], bundle: ["Frequently together", "good", "Customers already order these together"] };
async function drawInsights() {
  const el = $("#ins-view"); if (!el) return;
  try { M.d = await q(sb.rpc("menu_insights", { p_business: BID(), p_days: M.days })); } catch (e) { el.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const d = M.d, it = d.items.filter((x) => !x.combo), sold = it.filter((x) => +x.qty > 0), top = sold.slice(0, 8), low = [...sold].reverse().slice(0, 8);
  el.innerHTML = `${A.head("Menu insights & combos", "What sells, what doesn't, what's ordered together, and combos that move slow items and stock that's about to expire.")}
    <div class="row" style="gap:8px;margin-bottom:14px;flex-wrap:wrap"><div class="seg" role="group">${[7, 30, 90].map((n) => `<button type="button" data-ins-days="${n}" aria-pressed="${M.days === n}">${n} days</button>`).join("")}</div>
      <span style="flex:1"></span><button class="btn" data-ins="tips">✨ AI menu tips</button></div>
    <div class="grid g4" style="margin-bottom:14px">${A.kpi("Items sold", nfmt(d.totals.qty), `${d.days} days`)}${A.kpi("Sales from dishes", inr(d.totals.revenue), "before discounts")}
      ${A.kpi("Best seller", top[0] ? esc(top[0].name) : "–", top[0] ? `${nfmt(top[0].qty)} sold` : "")}${A.kpi("Never ordered", String(d.never_ordered.length), d.never_ordered.length ? "think about removing or promoting" : "every dish sold")}</div>
    <div id="ins-tips"></div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Suggested combos</h2><span class="muted small">from your sales and stock</span></div>
      ${d.combos.length ? `<div class="grid g3">${d.combos.map((c, i) => { const t = TYPE[c.type]; return `<div class="card" style="box-shadow:none;border:1.5px solid var(--line)">
        <span class="pill ${t[1]}">${t[0]}</span><h3 style="margin:8px 0 4px;font-size:16px">${c.items.map((x) => esc(x.name)).join(" + ")}</h3>
        <p class="small muted" style="margin:0 0 8px">${esc(c.reason)}</p><p style="margin:0"><s class="muted">${inr(c.compare)}</s> <b style="font-size:20px">${inr(c.price)}</b> <span class="small">save ${inr(c.compare - c.price)}</span></p>
        ${A.can("menu") ? `<button class="btn primary sm" style="margin-top:10px" data-ins="make" data-i="${i}">Create combo</button>` : ""}</div>`; }).join("")}</div>`
        : `<p class="muted small">Combos appear once there's a few days of sales${d.dead_stock.length ? "" : " (and stock data from Inventory)"}. Keep billing through the POS.</p>`}</div>
    ${d.dead_stock.length ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Stock at risk</h2><span class="muted small">from Inventory</span></div><div class="list">${d.dead_stock.map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b>
      <span class="small muted">${qn(x.qty)} ${esc(x.unit)} in stock${+x.expiring > 0 ? ` · ${qn(x.expiring)} ${esc(x.unit)} expires ${fmtDate(x.expiring_on)}` : ""}${x.trend != null ? ` · usage ${x.trend}% vs last week` : ""}</span>
      <span class="small">${x.dishes.length ? "Used in " + x.dishes.map((m) => esc(m.name)).join(", ") : "Not in any recipe"}</span></div></div>`).join("")}</div></div>` : ""}
    <div class="grid g2">
      <div class="card"><div class="card-head"><h2>Best sellers</h2></div>${rows(top, "No sales yet.")}</div>
      <div class="card"><div class="card-head"><h2>Slow sellers</h2></div>${rows(low.filter((x) => !top.includes(x)), "Not enough sales to compare yet.")}
        ${d.never_ordered.length ? `<p class="small" style="margin:10px 0 0"><b>Never ordered:</b> ${d.never_ordered.map((x) => esc(x.name)).join(", ")}</p>` : ""}</div>
    </div>
    ${d.pairs.length ? `<div class="card" style="margin-top:16px"><div class="card-head"><h2>Ordered together</h2></div><div class="list">${d.pairs.map((p) => `<div class="item"><div class="grow"><b>${esc(p.a)} + ${esc(p.b)}</b></div><span class="small">${p.times} times</span></div>`).join("")}</div></div>` : ""}`;
  if (M.tips) $("#ins-tips").innerHTML = M.tips;
}
const rows = (list, empty) => (list.length ? `<div class="list">${list.map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="small muted">${esc(x.category || "")}</span></div>
  <span class="small" style="text-align:right">${nfmt(x.qty)} sold · ${inr(x.revenue)}${x.trend != null ? `<br><span style="color:${x.trend < 0 ? "var(--bad)" : "var(--good)"}">${x.trend > 0 ? "▲" : "▼"} ${Math.abs(x.trend)}%</span>` : ""}</span></div>`).join("")}</div>` : `<p class="muted small">${empty}</p>`);

async function ai(kind, input) {
  const { data, error } = await sb.functions.invoke("ai-content", { body: { business_id: BID(), kind, input } });
  if (error || !data?.text) return null; return data.text;
}
function comboForm(c) {
  const name = c.items.map((x) => x.name).join(" + ") + (c.type === "clearance" ? " (Chef's special)" : " Combo");
  formModal({ title: "Create combo", submitLabel: "Add to menu",
    values: { name: name.slice(0, 80), price: c.price, description: "", days: c.type === "clearance" ? 3 : 0 },
    fields: [{ key: "name", label: "Combo name", required: true }, { key: "description", label: "Description (optional)", type: "textarea" },
      { key: "price", label: `Price ₹ (separately ${inr(c.compare)})`, type: "number", min: 1, required: true },
      { key: "days", label: "Show as today's special on the QR menu for", type: "select", options: [["0", "Don't highlight (normal menu item)"], ["1", "1 day"], ["2", "2 days"], ["3", "3 days"], ["7", "7 days"]] }],
    extraFoot: `<button type="button" class="btn ghost" id="cb-ai">✨ Write name & description</button>`,
    onSave: async (v) => { await q(sb.rpc("menu_combo_create", { p_business: BID(), p: { name: v.name, description: v.description, price: +v.price, special_days: +v.days, items: c.items.map((x) => ({ id: x.id, qty: 1 })) } }));
      toast(+v.days ? `Combo added · shown as today's special for ${v.days} day${+v.days === 1 ? "" : "s"}` : "Combo added to your menu"); setTimeout(drawInsights, 0); } });
  const b = $("#cb-ai"); if (b) b.onclick = async () => { b.disabled = true; b.textContent = "Writing…";
    const t = await ai("combo", { items: c.items.map((x) => x.name).join(", "), price: String(c.price), reason: c.reason, type: c.type });
    let j = null; try { j = JSON.parse(String(t).replace(/^[^{]*/, "").replace(/[^}]*$/, "")); } catch {}
    if (j?.name) { $("#fm-name").value = String(j.name).slice(0, 80); if (j.description) $("#fm-description").value = String(j.description).slice(0, 300); b.textContent = "✨ Try again"; }
    else b.textContent = "AI not available, write your own";
    b.disabled = false; };
}
async function tips() {
  const box = $("#ins-tips"); if (!box || !M.d) return; box.innerHTML = `<div class="card" style="margin-bottom:16px"><p class="muted">✨ Reading your menu…</p></div>`;
  const d = M.d, it = d.items.filter((x) => !x.combo);
  const summary = { days: d.days, best: it.slice(0, 6).map((x) => `${x.name} ${x.qty} sold ₹${x.price}`), slow: it.filter((x) => +x.qty > 0).slice(-6).map((x) => `${x.name} ${x.qty} sold ₹${x.price}`),
    never: d.never_ordered.slice(0, 8).map((x) => x.name), pairs: d.pairs.slice(0, 5).map((p) => `${p.a} + ${p.b} (${p.times}x)`), stock: d.dead_stock.slice(0, 4).map((x) => `${x.name}: ${x.qty} ${x.unit}${+x.expiring ? `, ${x.expiring} expiring` : ""}`) };
  const t = await ai("menu_tips", { data: JSON.stringify(summary) });
  M.tips = t ? `<div class="card" style="margin-bottom:16px;border-left:4px solid var(--accent)"><div class="card-head"><h2>✨ AI menu tips</h2></div><div class="small" style="white-space:pre-line;line-height:1.6">${esc(t)}</div></div>`
    : `<div class="card" style="margin-bottom:16px"><p class="muted small">AI tips aren't available right now. The combos above are worked out from your own sales.</p></div>`;
  box.innerHTML = M.tips;
}

export function registerInventory(api) {
  A = api;
  api.VIEWS.inventory = () => `<div id="inv-view"><div class="loading"><span class="spinner"></span></div></div>`;
  api.after.inventory = async () => { try { await loadInv(); drawInv(); } catch (e) { $("#inv-view").innerHTML = `<div class="card empty">${esc(e.message)}</div>`; } };
  api.VIEWS.insights = () => `<div id="ins-view"><div class="loading"><span class="spinner"></span></div></div>`;
  api.after.insights = () => { M.tips = null; drawInsights(); };
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-inv-tab]"); if (t) { I.tab = t.dataset.invTab; return drawInv(); }
    const b = e.target.closest("[data-inv]");
    if (b && A.isRoute("inventory")) { const a = b.dataset.inv, x = itemById(b.dataset.id);
      if (a === "item") itemForm(null); if (a === "edit") itemForm(x); if (a === "waste") wasteForm(x); if (a === "count") countForm(); if (a === "purchase") purchaseForm();
      if (a === "recipe") recipeForm(I.menu.find((m) => m.id === b.dataset.id)); }
    const sp = e.target.closest("[data-sup]");
    if (sp && A.isRoute("inventory") && I.sup) { const a = sp.dataset.sup, p = I.sup.products.find((x) => x.id === sp.dataset.id);
      if (a === "inc") { I.cart[p.id] = (I.cart[p.id] || 0) ? I.cart[p.id] + 1 : p.min_qty; drawSup(); }
      if (a === "dec") { const n = (I.cart[p.id] || 0) - 1; if (n < p.min_qty) delete I.cart[p.id]; else I.cart[p.id] = n; drawSup(); }
      if (a === "place") supPlace(sp); if (a === "low") supLow();
      if (a === "cancel") formModal({ title: "Cancel this order?", submitLabel: "Cancel order", fields: [{ key: "why", label: "Reason", placeholder: "Ordered by mistake" }],
        onSave: async (v) => { await q(sb.rpc("sup_cancel_order", { p_id: sp.dataset.id, p_reason: v.why || "" })); toast("Order cancelled"); setTimeout(async () => { await loadSup(); drawSup(); }, 0); } });
      if (a === "recv") supReceive(I.sup.orders.find((o) => o.id === sp.dataset.id)); }
    const sc = e.target.closest("[data-supcat]"); if (sc && A.isRoute("inventory")) { I.supcat = sc.dataset.supcat; drawSup(); }
    const d = e.target.closest("[data-ins-days]"); if (d) { M.days = +d.dataset.insDays; M.tips = null; return drawInsights(); }
    const s = e.target.closest("[data-ins]");
    if (s && A.isRoute("insights")) { if (s.dataset.ins === "tips") tips(); if (s.dataset.ins === "make") comboForm(M.d.combos[+s.dataset.i]); }
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "iv-f" || e.target.id === "iv-t") { I.from = $("#iv-f").value; I.to = $("#iv-t").value; if (I.to < I.from) I.to = I.from; refreshInv(); }
  });
}
