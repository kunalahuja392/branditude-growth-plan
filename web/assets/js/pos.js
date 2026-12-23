// Business portal: restaurant POS (#pos). Tables → tap items → Send KOT → Bill (discount, service charge, GST, round-off, split pay or unpaid).
// Each KOT is an order (source 'pos'); QR orders from a table join its bill. Money maths runs in the database (pos_bill).
import { sb, q } from "./sb.js";
import { $, $$, esc, inr, inr2, toast, openModal, closeModal, confirmBox, formModal, ico, phoneInput, readPhone, phoneOk } from "./ui.js";
// Note: modals don't stack here, so confirmations inside the order screen are "tap again" buttons.
import { printHTML } from "./staff.js";
import { foodMark } from "./menu-admin.js";
import { qrManager, pickQr, upiFor, qrDataUrl } from "./payqr.js";
import { printReceipt, printerCfg, savePrinterCfg, connectBle, bleSupported, printerName, bleConnected, restoreBle, connectUsb, usbSupported, usbConnected, restoreUsb, logoRaster, bleAutoOk, BLE_FLAG, isDesktopApp, onWindows, DESKTOP_URL } from "./btprint.js";

let A;
// printer status in the top bar follows the Bluetooth connection (it reconnects by itself)
addEventListener("bgp-printer", (e) => { const b = document.querySelector('#pos-view [data-p="printer"], [data-p="printer"]'); if (b && ["bluetooth", "usb"].includes(printerCfg().mode)) b.textContent = e.detail?.connected ? "🖨️ ✓" : "🖨️ Reconnecting…";
  const bar = document.querySelector(".pos-prbar"), top = document.querySelector("#pos-view .pos-top");
  if (e.detail?.connected) bar?.remove(); else if (!bar && top) top.insertAdjacentHTML("afterend", prBar()); });
const P = { secF: (() => { try { return localStorage.getItem("bgp_pos_secf") || ""; } catch { return ""; } })(), d: null, view: "tables", cat: "", brand: "", search: "", cart: [], x: null, settle: null, sheet: false, timer: null, rep: null, repFrom: null, repTo: null, pm: "cash" };
const ctx = () => A.ctx();
const can = () => ctx().canWrite;
const BID = () => ctx().BID;
const MODES = [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"]];
const APPS = { zomato: "Zomato", swiggy: "Swiggy" };
const appsOn = () => Object.keys(APPS).filter((k) => P.d.settings.channels?.[k]?.on);
// brands: a category may belong to one of the restaurant's brands (menu_brands); "" = the main brand
const brandOfCat = (cid) => P.d.cats.find((c) => c.id === cid)?.brand_id || "";
const brandOfItem = (i) => brandOfCat(i.category_id);
const brandsOn = () => (P.d.brands || []).length > 0;
const brandById = (id) => (P.d.brands || []).find((b) => b.id === id);
// which brands are on a bill (by item name, as bills store names): [{name, logo_url, tagline}]
function billBrands(items) {
  if (!brandsOn()) return [];
  const ids = new Set((items || []).map((l) => { const m = P.d.items.find((i) => i.id === l.item_id) || P.d.items.find((i) => i.name === l.name); return m ? brandOfItem(m) : ""; }));
  return [...ids].map((id) => (id ? brandById(id) : { name: ctx().D.biz.name, logo_url: ctx().D.biz.logo_url || "", tagline: "" })).filter(Boolean);
}

const since = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} m`; };
const todayStart = () => { const d = new Date(Date.now() + 5.5 * 36e5); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - 5.5 * 36e5).toISOString(); };

// ---------- offline: KOTs and bills saved on this device, synced when the internet is back ----------
const OKEY = (k) => `bgp_pos_${k}_${BID()}`;
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(OKEY(k)) || "null") ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(OKEY(k), JSON.stringify(v)); } catch {} };
const oq = () => lsGet("queue", []), oqSet = (a) => lsSet("queue", a);
const isNet = (e) => !navigator.onLine || /failed to fetch|networkerror|load failed|network request failed|fetch failed|timed? ?out/i.test(String(e?.message || e));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
function offNo() { let t = localStorage.getItem("bgp_dev_tag"); if (!t) { t = Math.random().toString(36).slice(2, 5).toUpperCase(); localStorage.setItem("bgp_dev_tag", t); }
  const n = (+lsGet("offseq", 0) || 0) + 1; lsSet("offseq", n); return `OFF-${t}-${n}`; }
// show queued KOTs as running orders and remove what queued bills have closed
function mergeQueue() {
  const map = lsGet("refmap", {});
  for (const it of oq()) {
    const ref = it.p.ref ? map[it.p.ref] || it.p.ref : null;
    if (it.t === "kot") {
      const local = it.local_ref || ref;
      P.d.open.push({ id: "off:" + it.cid, order_no: "OFF", table_id: it.p.table_id, table_label: it.label, kind: it.p.kind || "dine_in", pos_ref: it.p.table_id ? null : local, channel: it.p.channel || null, channel_ref: it.p.channel_ref || null,
        source: "pos", status: "preparing", total: it.lines.reduce((t, l) => t + l.qty * l.price, 0), created_at: it.at, printed_at: null, offline: true,
        order_items: it.lines.map((l, i) => ({ id: `off:${it.cid}:${i}`, name: l.name, qty: l.qty, price: l.price, note: l.note || "", offline: true })) });
    } else {
      P.d.open = P.d.open.filter((o) => !(it.p.table_id ? o.kind === "dine_in" && o.table_id === it.p.table_id && o.created_at <= it.at : (o.pos_ref === it.p.ref || (map[o.pos_ref] && map[o.pos_ref] === ref) || o.pos_ref === ref)));
      P.d.bills.unshift(it.bill);
    }
  }
}
async function syncQueue() {
  if (P.syncing || !oq().length || !navigator.onLine) return;
  P.syncing = true; drawSync();
  const map = lsGet("refmap", {}), failed = lsGet("failed", []);
  try {
    while (oq().length) {
      const it = oq()[0], p = { ...it.p }; if (p.ref && map[p.ref]) p.ref = map[p.ref];
      try {
        if (it.t === "kot") { const r = await q(sb.rpc("pos_kot_sync", { p_business: BID(), p })); if (it.local_ref) { map[it.local_ref] = r.ref; lsSet("refmap", map); } }
        else await q(sb.rpc("pos_bill_sync", { p_business: BID(), p }));
      } catch (e) { if (isNet(e)) { P.offline = true; break; } failed.push({ ...it, error: e.message }); lsSet("failed", failed); }
      oqSet(oq().slice(1));
    }
  } finally { P.syncing = false; }
  if (!oq().length) { P.offline = false; toast(failed.length ? `Synced, but ${failed.length} couldn't be saved. Tap the red badge.` : "Offline KOTs and bills synced ✓", failed.length ? "error" : undefined);
    if (P.x?.ref && map[P.x.ref]) { P.x.ref = map[P.x.ref]; P.x.key = "r:" + P.x.ref; }
    try { await load(); if (P.view !== "order") draw(); else { refreshOpen(); drawSync(); } } catch {} }
  else drawSync();
}
function drawSync() {
  const el = $("#pos-sync"); if (!el) return; const n = oq().length, f = lsGet("failed", []).length;
  el.innerHTML = n ? `<span class="pos-off">${P.syncing ? "⟳ Syncing" : "📴 Offline"} · ${n} saved</span>` : P.offline ? `<span class="pos-off">📴 Offline</span>` : f ? `<button type="button" class="pos-off bad" data-p="offfail">⚠ ${f} not synced</button>` : "";
}
function failedModal() {
  const f = lsGet("failed", []);
  const md = openModal(`<div class="modal-head"><h2>Couldn't sync</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">These were saved offline but the server refused them. Re-enter them by hand, then clear the list.</p>
    <div class="list">${f.map((it) => `<div class="item"><div class="grow"><b>${it.t === "kot" ? "KOT" : "Bill " + esc(it.bill?.bill_no || "")} · ${esc(it.label || it.bill?.table_label || "")}</b><span class="small muted">${new Date(it.at).toLocaleString("en-IN")} · ${esc(it.error)}</span>
      <span class="small">${(it.lines || it.bill?.items || []).map((l) => `${l.qty} × ${esc(l.name)}`).join(", ")}</span></div></div>`).join("")}</div>
    <div class="modal-foot"><button class="btn" id="of-clear">Clear the list</button></div>`, { wide: true });
  md.querySelector("#of-clear").onclick = () => { lsSet("failed", []); closeModal(); drawSync(); };
}
window.addEventListener("online", () => { if (A?.isRoute("pos")) syncQueue(); });
window.addEventListener("offline", () => { if (A?.isRoute("pos")) { P.offline = true; drawSync(); } });

async function load() {
  try { await loadLive(); lsSet("cache", P.d); P.offline = false; }
  catch (e) { const c = lsGet("cache", null); if (!isNet(e) || !c) throw e; P.d = c; P.offline = true; }
  mergeQueue();
}
async function loadLive() {
  const b = BID(), from24 = new Date(Date.now() - 24 * 36e5).toISOString();
  const [tables, items, cats, settings, open, bills, loy, brands] = await Promise.all([
    q(sb.from("dining_tables").select("id,label,active,sort,section").eq("business_id", b).eq("active", true).order("sort").order("label")),
    q(sb.from("menu_items").select("id,name,price,food_type,available,category_id,sort,short_code,options,pos_fav").eq("business_id", b).order("sort").order("name")),
    q(sb.from("menu_categories").select("id,name,sort,active,brand_id").eq("business_id", b).eq("active", true).order("sort")).catch(() => q(sb.from("menu_categories").select("id,name,sort,active").eq("business_id", b).eq("active", true).order("sort"))),
    q(sb.from("menu_settings").select("*").eq("business_id", b).maybeSingle()).catch(() => null),
    q(sb.from("orders").select("id,order_no,table_id,table_label,kind,pos_ref,channel,channel_ref,source,status,total,pay_due,vehicle_no,created_at,printed_at,customer_name,customer_phone,order_items(id,name,qty,price,note,food_type)").eq("business_id", b).is("bill_id", null).neq("status", "cancelled").gte("created_at", from24).order("created_at")),
    q(sb.from("pos_bills").select("*").eq("business_id", b).gte("created_at", todayStart()).order("created_at", { ascending: false })),
    q(sb.from("loyalty_programs").select("*").eq("business_id", b).maybeSingle()).catch(() => null),
    q(sb.from("menu_brands").select("id,name,logo_url,tagline,sort,active").eq("business_id", b).eq("active", true).order("sort")).catch(() => []),
  ]);
  const fd = await q(sb.from("fd_settings").select("accepting,live").eq("business_id", b).maybeSingle()).catch(() => null);
  const [unpaid, links] = await Promise.all([q(sb.from("pos_bills").select("*").eq("business_id", b).in("status", ["unpaid", "partial"]).lt("created_at", todayStart()).order("created_at")).catch(() => []),
    q(sb.from("channel_links").select("channel,outlet_id").eq("business_id", b)).catch(() => [])]);
  // table-QR orders waiting for the customer's UPI payment stay out of the tables until staff confirm the money
  const awaiting = (open || []).filter((o) => o.status === "pending_payment");
  P.d = { tables, items, cats, settings: settings || {}, open: (open || []).filter((o) => o.status !== "pending_payment"), awaiting, bills, unpaid, loy: loy || {}, links, brands: brands || [], fd, inbox: P.d?.inbox || [] };
  liveAlerts();
  await loadInbox();
}
// ---------- online orders from Zomato / Swiggy (official partner feed) ----------
async function loadInbox() {
  if (!P.d?.links?.length) { P.d.inbox = []; return; }
  const before = new Set((P.d.inbox || []).map((x) => x.id));
  P.d.inbox = await q(sb.from("channel_inbox").select("id,channel,ext_order_id,customer,total,items,note,received_at").eq("business_id", BID()).eq("status", "new").eq("event", "order").order("received_at")).catch(() => P.d.inbox || []);
  if (P.d.inbox.some((x) => !before.has(x.id)) && P.inboxSeen) ding();
  P.inboxSeen = true;
}
function ding() { try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.25, 0.5].forEach((t) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(0.25, a.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + t + 0.2); o.start(a.currentTime + t); o.stop(a.currentTime + t + 0.2); }); } catch {} }
const norm = (t) => String(t || "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();
function matchItem(name) {
  const n = norm(name), live = P.d.items.filter((m) => m.available !== false);
  return live.find((m) => norm(m.name) === n) || live.find((m) => n && (norm(m.name).includes(n) || n.includes(norm(m.name))) && norm(m.name).length > 3) || null;
}
function inboxModal() {
  const list = P.d.inbox || [];
  if (!list.length) return toast("No new online orders");
  const opts = (sel) => `<option value="">Not on menu: skip</option>` + P.d.items.map((m) => `<option value="${m.id}" ${sel === m.id ? "selected" : ""}>${esc(m.name)} · ${inr(m.price)}</option>`).join("");
  const md = openModal(`<div class="modal-head"><h2>New online orders (${list.length})</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="list">${list.map((o) => `<div class="card pos-in" data-in="${o.id}" style="margin-bottom:10px">
      <div class="row" style="justify-content:space-between"><b><span class="pos-app app-${o.channel}">${APPS[o.channel]}</span> #${esc(o.ext_order_id || "")}</b><span class="small muted">${new Date(o.received_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}${o.customer ? " · " + esc(o.customer) : ""}${o.total != null ? " · " + inr2(o.total) : ""}</span></div>
      ${(o.items || []).map((it, i) => { const m = matchItem(it.name); return `<div class="row pos-in-l" style="gap:8px;margin-top:6px;flex-wrap:nowrap"><span style="flex:1;min-width:0">${it.qty} × ${esc(it.name)}${it.addons?.length ? ` <span class="small muted">(${esc(it.addons.join(", "))})</span>` : ""}</span>
        <select data-i="${i}" style="max-width:45%" aria-label="Menu item for ${esc(it.name)}">${opts(m?.id)}</select></div>`; }).join("") || '<p class="small muted">No items were readable in this order. Open it in the partner app.</p>'}
      ${o.note ? `<p class="small" style="margin:6px 0 0">📝 ${esc(o.note)}</p>` : ""}
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn ghost" data-rej="${o.id}">Reject</button><button class="btn primary" data-acc="${o.id}">Accept & send KOT</button></div></div>`).join("")}</div>`, { wide: true });
  md.addEventListener("click", async (e) => {
    const acc = e.target.closest("[data-acc]"), rej = e.target.closest("[data-rej]");
    if (acc) { const o = list.find((x) => x.id === acc.dataset.acc), card = md.querySelector(`[data-in="${o.id}"]`);
      const items = [...card.querySelectorAll("select[data-i]")].map((s) => ({ s, it: o.items[+s.dataset.i] })).filter((x) => x.s.value)
        .map(({ s, it }) => ({ item_id: s.value, qty: it.qty, note: it.addons?.length ? it.addons.join(", ").slice(0, 120) : "" }));
      if (!items.length) return toast("Match at least one item to your menu", "error");
      acc.disabled = true;
      try { const k = await q(sb.rpc("pos_inbox_accept", { p_id: o.id, p_items: items }));
        printKot(k, items.map((x) => ({ qty: x.qty, name: P.d.items.find((m) => m.id === x.item_id)?.name || "", note: x.note })), { kind: "delivery" });
        toast(`${APPS[o.channel]} #${o.ext_order_id} accepted · KOT sent`); closeModal(); await reload(); if (P.d.inbox.length) inboxModal();
      } catch (err) { toast(err.message, "error"); acc.disabled = false; } }
    if (rej) { const o = list.find((x) => x.id === rej.dataset.rej);
      formModal({ title: `Reject ${APPS[o.channel]} #${o.ext_order_id}?`, submitLabel: "Reject order", fields: [{ key: "why", label: "Reason", type: "select", options: [["Item out of stock", "Item out of stock"], ["Kitchen too busy", "Kitchen too busy"], ["Closing soon", "Closing soon"], ["Other", "Other"]] }],
        onSave: async (v) => { await q(sb.rpc("pos_inbox_reject", { p_id: o.id, p_reason: v.why })); toast("Order rejected. Also reject it in the partner app."); setTimeout(async () => { await reload(); if (P.d.inbox.length) inboxModal(); }, 0); } }); }
  });
}
// open bills: one per table, one per takeaway / delivery ref
const groups = () => { const g = new Map();
  for (const o of P.d.open) { const k = o.table_id ? "t:" + o.table_id : "r:" + (o.pos_ref || o.id); const x = g.get(k) || { key: k, table_id: o.table_id, ref: o.pos_ref, label: o.table_label, kind: o.kind, channel: o.channel, orders: [], total: 0, first: o.created_at };
    x.orders.push(o); x.total += +o.total; x.printed = x.orders.every((y) => y.printed_at); g.set(k, x); }
  return g; };

// ---------- full-screen POS: top bar + tables / order / bills ----------
const live = () => P.d.bills.filter((b) => b.status !== "void");
// red bar under the top bar while the Bluetooth printer is not connected: one tap reconnects
const prOk = () => { const m = printerCfg().mode; return m === "bluetooth" ? bleConnected() : m === "usb" ? usbConnected() : true; };
const winApp = () => (onWindows() && !isDesktopApp() ? ` <a class="btn sm" href="${DESKTOP_URL}" download>⬇ Get the Windows POS app (printer stays connected)</a>` : "");
const flagTip = () => `open <code class="pr-flag" title="Tap to copy">${BLE_FLAG}</code> <button type="button" class="btn sm" data-p="prflag">Copy</button> in Chrome's address bar, set it to <b>Enabled</b>, relaunch`;
const prTip = () => (printerCfg().mode === "bluetooth" && !bleAutoOk() ? `<span class="small">To make it reconnect by itself after a restart: ${flagTip()}. One time only.${winApp()}</span>` : winApp() && ["bluetooth", "usb"].includes(printerCfg().mode) ? `<span class="small">${winApp()}</span>` : "");
const prBar = () => (!prOk() ? `<div class="pos-prbar" role="alert"><b>🖨️ Printer not connected</b><span>KOTs and bills won't print until it's back.</span><button type="button" class="btn sm" data-p="prfix">Reconnect printer</button>${prTip()}</div>` : "");
function topBar() {
  const L = live(), sales = L.reduce((t, b) => t + +b.total, 0), due = [...L, ...P.d.unpaid].reduce((t, b) => t + +b.due, 0);
  const by = (m) => L.reduce((t, b) => t + (b.payments || []).filter((p) => p.mode === m).reduce((s2, p) => s2 + +p.amount, 0), 0);
  const pc = printerCfg(), pr = pc.mode === "none" ? "🖨️ No printer" : pc.mode === "browser" ? "🖨️" : pc.mode === "rawbt" ? "🖨️ RawBT" : pc.mode === "network" ? "🖨️ Wi-Fi" : prOk() ? "🖨️ ✓" : "🖨️ Connect";
  const tab = (v, l, extra = "") => `<button class="pos-tab" data-p="${["tables", "bills", "report", "reports"].includes(v) ? "view" : "new"}" data-id="${v}" ${extra} aria-pressed="${P.view === v || (P.view === "order" && (P.x?.channel ? P.x.channel === v : P.x?.kind === v))}">${l}</button>`;
  return `<header class="pos-top"><a class="pos-exit" href="#dashboard" aria-label="Exit POS">←</a><b class="pos-biz">${esc(ctx().D.biz.name)}</b>
    <nav class="pos-tabs">${tab("tables", "Tables")}${tab("takeaway", "+ Takeaway", 'data-kind="takeaway"')}${tab("delivery", "+ Delivery", 'data-kind="delivery"')}${appsOn().map((k) => tab(k, "+ " + APPS[k], `data-kind="${k}"`)).join("")}${tab("bills", `Bills ${L.length}`)}${tab("report", "Day report")}${tab("reports", "Reports")}</nav>
    <button class="pos-open ${isOpen() ? "on" : ""}" data-p="openclose" title="Taking orders from the QR menu and online store" aria-pressed="${isOpen()}"><i></i>${isOpen() ? "Open" : "Closed"}</button>
    <span class="pos-sum"></span>
    <span id="pos-live" class="pos-livedot" title="Live: orders update instantly" ${P.live ? "" : "hidden"}>● Live</span><span id="pos-sync"></span>${Object.keys(holds()).some((k) => k.startsWith("h:")) ? `<button class="btn sm" data-p="held">⏸ On hold ${Object.keys(holds()).filter((k) => k.startsWith("h:")).length}</button>` : ""}${P.d.inbox?.length ? `<button class="btn sm pos-inbox" data-p="inbox">🔔 ${P.d.inbox.length} online order${P.d.inbox.length === 1 ? "" : "s"}</button>` : ""}<button class="pos-icon" data-p="qrs" title="Payment QR codes" aria-label="Payment QR codes">${ico("qr")}</button><button class="pos-icon" data-p="printer" title="Printer">${pr}</button><button class="pos-icon" data-p="settings" title="Bill settings">${ico("cog")}</button></header>${prBar()}`;
}
function draw() { drawMain(); drawSync(); }
function drawMain() {
  const el = $("#pos-view"); if (!el || !P.d) return;
  if (P.view === "order" && P.x) return drawOrder();
  el.innerHTML = topBar() + `<div class="pos-body">${payStrip()}${P.view === "bills" ? billsView() : P.view === "report" ? `<div id="pos-rep"><div class="loading"><span class="spinner"></span></div></div>` : P.view === "reports" ? `<div id="pos-reps"><div class="loading"><span class="spinner"></span></div></div>` : tablesView()}</div>`;
  if (P.view === "report") drawReport();
  if (P.view === "reports") drawReports();
}
// QR orders waiting for payment: staff tap "Paid ✓" when the UPI money shows on the soundbox / UPI app
function payStrip() {
  const a = P.d.awaiting || []; if (!a.length) return "";
  const ago = (t) => { const m = Math.round((Date.now() - Date.parse(t)) / 6e4); return m < 1 ? "just now" : m + " min ago"; };
  return `<div class="pos-await" role="region" aria-label="Waiting for payment"><b>💰 Waiting for payment</b>${a.map((o) => `<div class="pos-await-i">
    <span><b>${esc(o.table_label || "Counter")}</b> · #${o.order_no} · ${o.order_items.reduce((t, i) => t + +i.qty, 0)} items${o.customer_name ? " · " + esc(o.customer_name) : ""} <span class="muted small">${ago(o.created_at)}</span></span>
    <b class="num">${inr(o.pay_due || o.total)}</b><button class="btn sm primary" data-p="qrpaid" data-id="${o.id}" ${can() ? "" : "disabled"}>Paid ✓</button><button class="btn sm ghost" data-p="qrcancel" data-id="${o.id}" ${can() ? "" : "disabled"} title="Customer didn't pay">✕</button></div>`).join("")}</div>`;
}
async function qrPaid(id) {
  const o = (P.d.awaiting || []).find((x) => x.id === id); if (!o) return;
  const b = await q(sb.rpc("pos_qr_paid", { p_order: id, p_mode: "upi" }));
  printKot({ order_no: b.order_no, label: o.table_label || "Counter" }, (b.items || []).map((i) => ({ name: i.name, qty: +i.qty, note: i.note || "" })), { kind: o.kind || "dine_in" });
  toast(`✓ Paid ${inr(b.total)} by UPI · order #${b.order_no} sent to the kitchen · bill ${b.bill_no}`);
  if (b.customer_id && ctx().D.biz?.wa_enabled) sb.functions.invoke("wa-notify", { body: { business_id: BID(), customer_id: b.customer_id } }).catch(() => {});
  await reload();
}
async function refreshTables() { await load(); if (P.view === "tables") draw(); }
setTimeout(() => cashierName().catch(() => {}), 500);
const SEC_ICON = (s) => (/car/i.test(s) ? "🚗" : /take|parcel/i.test(s) ? "🥡" : /out|garden|terrace|lawn/i.test(s) ? "🌳" : /inside|indoor|hall|ac/i.test(s) ? "🪑" : /bar/i.test(s) ? "🍸" : /deliver/i.test(s) ? "🛵" : "🍽️");
function tablesView() {
  const g = groups(), others = [...g.values()].filter((x) => !x.table_id), unpaid = [...P.d.unpaid, ...P.d.bills.filter((b) => b.status === "unpaid" || b.status === "partial")];
  const tile = (x, t) => { const run = x && x.total > 0, mins = run ? (Date.now() - Date.parse(x.first)) / 6e4 : 0, n = run ? x.orders.reduce((a, o) => a + o.order_items.reduce((b, i) => b + +i.qty, 0), 0) : 0;
    const st = run ? (x.printed ? "printed" : mins > 90 ? "late" : "busy") : "free", car = run ? (x.orders.find((o) => o.vehicle_no)?.vehicle_no || "") : "", qr = run && x.orders.some((o) => o.source === "qr");
    const label = x ? (x.channel ? x.label.replace(/^\w+ /, "") : x.label) : t.label;
    const key = x ? x.key : "t:" + t.id;
    return `<div class="pos-ttw"><button class="pos-tt st-${st}" data-p="open" data-id="${key}" aria-label="${esc(label)}: ${run ? inr(x.total) : "free"}">
      ${x?.channel ? `<i class="pos-app app-${x.channel}">${APPS[x.channel]}</i>` : ""}<b class="pos-tl">${esc(label)}</b>${holds()[key] ? '<span class="pos-tm"><b>⏸ On hold</b></span>' : ""}
      ${run ? `<span class="pos-ta num">${inr(x.channel ? x.total : calc(sentLines(x)).total)}</span><span class="pos-tm">${since(x.first)} · ${n} item${n === 1 ? "" : "s"}${qr ? " · QR" : ""}</span>${car ? `<span class="pos-tcar">🚗 ${esc(car)}</span>` : ""}${x.printed ? `<span class="pos-tm"><b>Bill printed</b></span>` : ""}` : `<span class="pos-tm">Free</span>`}</button>
      ${run && !x.channel ? `<div class="pos-tact"><button type="button" data-p="tprint" data-id="${key}" title="Print bill" aria-label="Print bill for ${esc(label)}">🖨️</button><button type="button" data-p="tview" data-id="${key}" title="View order" aria-label="View order of ${esc(label)}">👁️</button></div>` : ""}</div>`; };
  if (!P.d.tables.length && !others.length) return `<div class="card empty">No tables yet. Add them under <a href="#menu">QR menu → Tables</a>, or tap <b>+ Takeaway</b>.</div>`;
  const secs = [...new Set(P.d.tables.map((t) => t.section || ""))], free = P.d.tables.filter((t) => !g.get("t:" + t.id)).length, sf = secs.includes(P.secF) ? P.secF : "";
  const stats = (list) => { const r = list.filter((t) => g.get("t:" + t.id)).length; return `${r ? `<b>${r} running</b> · ` : ""}${list.length - r} free`; };
  const section = (sec) => { const list = P.d.tables.filter((t) => (t.section || "") === sec);
    return `<section class="pos-sec2"><div class="pos-sech"><span class="pos-seci" aria-hidden="true">${SEC_ICON(sec)}</span><h3>${esc(sec || "Tables")}</h3><span class="pos-secs">${stats(list)}</span></div>
      <div class="pos-grid2">${list.map((t) => tile(g.get("t:" + t.id), t)).join("")}</div></section>`; };
  return `<div class="pos-tbar">${secs.length > 1 ? `<div class="pos-secf" role="tablist" aria-label="Sections"><button type="button" data-p="secf" data-id="" aria-pressed="${!sf}">All <span>${P.d.tables.length}</span></button>${secs.map((sec) => `<button type="button" data-p="secf" data-id="${esc(sec)}" aria-pressed="${sf === sec}">${SEC_ICON(sec)} ${esc(sec || "Tables")} <span>${P.d.tables.filter((t) => (t.section || "") === sec).length}</span></button>`).join("")}</div>` : `<span></span>`}
      <div class="pos-leg"><span class="st-free">Free ${free}</span><span class="st-busy">Running ${P.d.tables.length - free}</span><span class="st-printed">Bill printed</span><span class="st-late">Over 90 min</span></div></div>
    ${(sf ? [sf] : secs).map(section).join("")}
    ${others.length ? `<section class="pos-sec2"><div class="pos-sech"><span class="pos-seci">🧾</span><h3>Takeaway &amp; delivery tickets</h3><span class="pos-secs"><b>${others.length} open</b></span></div><div class="pos-grid2">${others.map((x) => tile(x)).join("")}</div></section>` : ""}
    ${unpaid.length ? `<h3 class="pos-h">📌 Unpaid bills</h3><div class="card"><div class="list">${unpaid.map(billRow).join("")}</div></div>` : ""}`;
}
const billRow = (b) => `<div class="item"><div class="grow"><b>Bill ${b.bill_no} · ${esc(b.table_label)}</b><span class="muted small">${new Date(b.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}${b.customer_name ? " · " + esc(b.customer_name) : ""}${(b.payments || []).length ? " · " + b.payments.map((p) => `${p.mode.toUpperCase()} ${inr(p.amount)}`).join(" + ") : ""}</span></div>
  <span class="pill ${b.nc ? "" : b.status === "paid" ? "good" : b.status === "void" ? "" : "warn"}">${b.status === "void" ? "cancelled" : b.nc ? "complimentary" : b.status === "paid" ? "paid" : "due " + inr(b.due)}</span><b class="num">${inr(b.total)}</b>
  ${+b.due > 0 && b.status !== "void" && can() ? `<button class="btn sm primary" data-p="collect" data-id="${b.id}">Collect</button>` : ""}${b.customer_phone && b.status !== "void" ? `<button class="btn sm" data-p="ebill" data-id="${b.id}" title="Send the bill to the customer on WhatsApp">WhatsApp bill</button>` : ""}<button class="btn sm" data-p="reprint" data-id="${b.id}">Print</button>${b.status !== "void" && !b.nc && +b.paid > 0 && can() ? `<button class="btn sm ghost" data-p="paymode" data-id="${b.id}" title="Change cash / UPI / card (needs the admin PIN, logged)">⇄ Payment</button>` : ""}${b.status !== "void" && ctx().D.me?.role !== "staff" ? `<button class="btn sm ghost" data-p="void" data-id="${b.id}">Cancel</button>` : ""}</div>`;
const billsView = () => `<div class="row" style="justify-content:flex-end;margin-bottom:8px"><button class="btn sm ghost" data-p="paylog">📝 Payment change log</button></div><div class="card">${P.d.bills.length ? `<div class="list">${P.d.bills.map(billRow).join("")}</div>` : `<div class="empty">No bills yet today.</div>`}</div>`;

// money maths for the screen (the database does the same when it saves the bill)
function calc(lines, disc = 0, pct = false, pts = 0, nc = false, rw = 0) {
  const st = P.d.settings, sub = lines.reduce((t, l) => t + l.qty * l.price, 0);
  if (nc) return { sub, disc: sub, serv: 0, tax: 0, round: 0, total: 0, pval: 0, rw: 0 };
  const d0 = pct ? Math.round(sub * Math.min(100, Math.max(0, disc))) / 100 : Math.min(sub, Math.max(0, disc)), rwv = Math.min(+rw || 0, sub - d0), pval = Math.round(pts * (+P.d.loy.point_value || 1) * 100) / 100, d = d0 + rwv + pval;
  if (P.x?.channel) { const t = Math.round(sub - d); return { sub, disc: d0, pval: 0, serv: 0, tax: 0, round: +(t - (sub - d)).toFixed(2), total: t }; }
  const serv = Math.round((sub - d) * (+st.service_charge || 0)) / 100, base = sub - d + serv; let tax = 0, tot = base;
  if (+st.gst_rate) { if (st.gst_inclusive) tax = Math.round((base - base / (1 + st.gst_rate / 100)) * 100) / 100; else { tax = Math.round(base * st.gst_rate) / 100; tot = base + tax; } }
  const r = Math.round(tot); return { sub, disc: d0, pval, rw: rwv, serv, tax, round: +(r - tot).toFixed(2), total: r };
}
const sentLines = (x) => x.orders.flatMap((o) => o.order_items.map((i) => ({ ...i, qty: +i.qty, price: +i.price, src: o.source })));
const allLines = (x) => [...sentLines(x), ...P.cart];

function openOrder(key, fresh) {
  const g = groups(), x = g.get(key) || (key.startsWith("t:") ? { key, table_id: key.slice(2), label: P.d.tables.find((t) => t.id === key.slice(2))?.label, kind: "dine_in", orders: [], total: 0 } : fresh);
  if (!x) return toast("This order was already billed", "error");
  P.x = x; P.view = "order"; P.cart = []; P.search = ""; P.cat = ""; P.settle = null; P.sheet = false; P.paid = true; P.pmMenu = false;
  const hk = fresh?.holdKey || x.key, h = holds()[hk]; if (h) { P.cart = h.cart; holdsSet(hk, null); toast(`Held items brought back (${h.cart.reduce((t, c) => t + c.qty, 0)})`); }
  draw();
  setTimeout(() => { if (matchMedia("(min-width: 900px)").matches) $("#pos-q")?.focus(); }, 30);
}
function drawOrder() {
  const x = P.x, el = $("#pos-view");
  el.innerHTML = topBar() + `<div class="pos-ord ${P.sheet ? "sheet-open" : ""}">
    <aside class="pos-cats" id="pos-cats">${brandsOn() ? `<div class="pos-brands">${[["", "All brands"], ["main", ctx().D.biz.name], ...P.d.brands.map((b) => [b.id, b.name])].map(([id, n]) => { const b = brandById(id); return `<button type="button" data-brand="${id}" aria-pressed="${P.brand === id}">${b?.logo_url ? `<img src="${esc(b.logo_url)}" alt="">` : ""}${esc(n)}</button>`; }).join("")}</div>` : ""}${catButtons()}</aside>
    <section class="pos-mid"><div class="pos-find"><button class="btn sm" data-p="view" data-id="tables">← Tables</button><b class="pos-lbl">${esc(x.label)}${x.channel ? ` <span class="pos-app app-${x.channel}">${APPS[x.channel]}</span>` : x.kind !== "dine_in" ? ` <span class="pill">${x.kind === "takeaway" ? "Takeaway" : "Delivery"}</span>` : ""}</b>
      <input id="pos-q" type="search" placeholder="Search item  ( / )" value="${esc(P.search)}" autocomplete="off" aria-label="Search items"><button class="btn sm ${P.stock ? "primary" : ""}" data-p="stock" title="Mark dishes sold out / available">${P.stock ? "✓ Done" : "Sold out?"}</button><button class="btn sm ${P.favm ? "primary" : ""}" data-p="favm" title="Choose the dishes in the ⭐ Favourites tab">${P.favm ? "✓ Done" : "☆ Favourites"}</button></div>${P.favm ? '<div class="note small" style="margin:0 0 8px">Favourites mode: tap a dish to add it to or remove it from <b>⭐ Favourites</b>.</div>' : ""}${P.stock ? '<div class="note small" style="margin:0 0 8px">Sold-out mode: tap a dish to switch it between <b>available</b> and <b>sold out</b>. It changes the QR menu and online store too.</div>' : ""}<div id="pos-items" class="pos-items"></div></section>
    <section class="pos-cart" id="pos-cart"></section>
    <button class="pos-cbar" data-p="sheet" id="pos-cbar"></button></div>`;
  drawItems(); drawCart();
}
function catButtons() {
  const cats = P.d.cats.filter((c) => !P.brand || (P.brand === "main" ? !c.brand_id : c.brand_id === P.brand));
  return [["", "All"], ["fav", "⭐ Favourites"], ...cats.map((c) => [c.id, c.name])].map(([id, n]) => `<button type="button" data-cat="${id}" aria-pressed="${P.cat === id}">${esc(n)}</button>`).join("");
}
function drawItems() {
  const s = P.search.trim().toLowerCase(), code = (i) => (i.short_code || "").toLowerCase();
  const inBrand = (i) => !P.brand || (P.brand === "main" ? !brandOfItem(i) : brandOfItem(i) === P.brand);
  const list = P.d.items.filter((i) => (s || inBrand(i)) && (!P.cat || (P.cat === "fav" ? i.pos_fav : i.category_id === P.cat) || s) && (!s || i.name.toLowerCase().includes(s) || (code(i) && code(i).startsWith(s))))
    .sort((a, b) => (s ? (code(b) === s) - (code(a) === s) || (a.name.toLowerCase().startsWith(s) ? -1 : 0) - (b.name.toLowerCase().startsWith(s) ? -1 : 0) : 0));
  const inCart = (id) => P.cart.filter((c) => c.item_id === id).reduce((t, c) => t + c.qty, 0);
  $("#pos-items").innerHTML = list.map((i) => { const n = inCart(i.id); return `<button type="button" class="pos-i ft-${i.food_type || "na"} ${n ? "in" : ""} ${i.available ? "" : "out"} ${P.stock ? "stockm" : ""}" data-it="${i.id}" ${i.available || P.stock ? "" : "disabled"}>${n ? `<em class="pos-n">${n}</em>` : ""}<span class="pos-in">${foodMark(i.food_type)} ${esc(i.name)}${i.pos_fav ? ' <span class="pos-fav" aria-label="Favourite">★</span>' : ""}</span><b class="num">${inr(i.price)}${(i.options || []).length ? '<small class="pos-opt"> + options</small>' : ""}</b>${i.short_code ? `<small class="pos-code">${esc(i.short_code)}</small>` : ""}${i.available ? (P.stock ? '<small class="pos-av on">✓ Available</small>' : "") : `<small class="pos-av">${P.stock ? "✕ Sold out · tap to turn on" : "sold out"}</small>`}</button>`; }).join("")
    || `<p class="muted small">${P.d.items.length ? "No item matches." : "No items yet. Add them under QR menu."}</p>`;
}
function drawCart() {
  const x = P.x, sent = sentLines(x), rw0 = x.channel || P.settle ? 0 : +(custGet().loy?.value || 0), c = calc(allLines(x), 0, false, 0, false, rw0), items = allLines(x).reduce((t, l) => t + l.qty, 0);
  const cb = $("#pos-cbar"); if (cb) cb.innerHTML = items ? `<span>${items} item${items > 1 ? "s" : ""}${P.cart.length ? ` · ${P.cart.reduce((t, l) => t + l.qty, 0)} new` : ""}</span><b class="num">${inr(c.total)} ›</b>` : "<span>Tap items to add</span>";
  const el = $("#pos-cart"); if (!el) return;
  if (P.settle) return drawSettle(el);
  const nNew = P.cart.reduce((t, l) => t + l.qty, 0), canKind = !x.table_id && !x.channel && !x.orders.length;
  const PMS = [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"]], MORE = [["part", "Part / split"], ["due", "Due (pay later)"]], moreOn = MORE.find(([k]) => k === P.pm);
  const kinds = [["dine_in", "Dine In"], ["delivery", "Delivery"], ["takeaway", "Take Away"]];
  el.innerHTML = `<div class="pos-ch pp2"><div class="pos-kind2" role="tablist" aria-label="Order type">${kinds.map(([k, l]) => `<button type="button" role="tab" data-kd="${k}" aria-selected="${!x.channel && x.kind === k}" ${canKind && k !== "dine_in" ? "" : "disabled"}>${l}</button>`).join("")}${x.channel ? `<span class="pos-app app-${x.channel}">${APPS[x.channel]}</span>` : ""}</div><button class="btn sm ghost pos-close" data-p="sheet" aria-label="Close order">✕</button></div>
    <div class="pos-tbl"><b>${esc(x.label)}</b>${x.orders.length ? `<span class="muted small">${since(x.orders[0].created_at)} · ${x.orders.length} KOT${x.orders.length > 1 ? "s" : ""}</span>` : ""}</div>
    ${x.channel ? "" : custStrip()}
    <div class="pos-lh"><span>Items</span><span>Qty.</span><span>Price</span></div>
    <div class="pos-lines">${sent.length ? `<div class="pos-sec">Sent to kitchen</div>${sent.map((i) => `<div class="pos-l sent"><span>${esc(i.name)}${i.note ? ` <i>(${esc(i.note)})</i>` : ""}${i.src === "qr" ? ' <span class="pill">QR</span>' : ""}</span><b class="num pos-q1">${i.qty}</b><span class="num">${inr2(i.qty * i.price)}</span>${can() ? `<button class="pos-x" data-rm="${i.id}" aria-label="Remove ${esc(i.name)}">✕</button>` : ""}</div>`).join("")}` : ""}
      ${P.cart.length ? `<div class="pos-sec">New · not sent</div>${P.cart.map((l, n) => `<div class="pos-l new"><span>${esc(l.name)}<input data-note="${n}" value="${esc(l.note)}" placeholder="+ note" aria-label="Note for ${esc(l.name)}"></span>
        <span class="pos-qty"><button data-dec="${n}" aria-label="One less">−</button><b class="num">${l.qty}</b><button data-inc="${n}" aria-label="One more">+</button></span><span class="num">${inr2(l.qty * l.price)}</span></div>`).join("")}` : ""}
      ${!sent.length && !P.cart.length ? `<div class="pos-emptycart"><svg width="64" height="64" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="32" cy="34" r="14"/><circle cx="32" cy="34" r="8"/><path d="M10 12v12a4 4 0 0 0 8 0V12M14 12v40M50 12c-3 0-5 5-5 12s2 8 5 8v20"/></svg><b>No item selected</b><span>Please select items from the menu on the left</span></div>` : ""}</div>
    <div class="pos-tot">${c.disc || c.rw || c.serv || c.tax ? `<div><span>Subtotal</span><span class="num">${inr2(c.sub)}</span></div>${c.serv ? `<div><span>Service</span><span class="num">${inr2(c.serv)}</span></div>` : ""}${c.tax ? `<div><span>GST ${+P.d.settings.gst_rate}%${P.d.settings.gst_inclusive ? " incl." : ""}</span><span class="num">${inr2(c.tax)}</span></div>` : ""}` : ""}
      ${c.rw ? `<div class="pos-rw"><span>🎟 ${esc(custGet().loy.label)}</span><span class="num">−${inr2(c.rw)}</span></div>` : ""}<div class="g"><span>Total</span><span class="num">${inr(c.total)}</span></div></div>
    ${x.channel ? "" : `<div class="pos-pm2" role="radiogroup" aria-label="Payment">${PMS.map(([k, l]) => `<button type="button" role="radio" data-pm="${k}" aria-checked="${P.pm === k}">${l}</button>`).join("")}<span class="pos-morew"><button type="button" role="radio" data-pmore aria-checked="${!!moreOn}" aria-haspopup="true">${moreOn ? moreOn[1] : "More"} ▾</button>${P.pmMenu ? `<span class="pos-moremenu" role="menu">${MORE.map(([k, l]) => `<button type="button" role="menuitem" data-pm="${k}">${l}</button>`).join("")}</span>` : ""}</span></div>
      <label class="check pos-paid"><input type="checkbox" id="pos-paid" ${P.pm === "due" ? "disabled" : P.paid !== false ? "checked" : ""}> <span>It's paid</span></label>`}
    <div class="pos-act2">
      ${x.channel ? `<button class="btn pp-red" id="pos-bill" ${can() && items ? "" : "disabled"}>✓ Close ${APPS[x.channel]} order…</button>` : `<button class="btn pp-red" id="pos-save" ${can() && items ? "" : "disabled"} title="Save the bill without printing">Save</button>
      <button class="btn pp-red" id="pos-save-pr" ${can() && items ? "" : "disabled"} title="Save, print the bill and send the e-bill on WhatsApp">Print &amp; eBill</button>`}
      <button class="btn pp-navy" id="pos-kot" ${can() && P.cart.length ? "" : "disabled"}>KOT &amp; Print${nNew ? ` (${nNew})` : ""}</button>
      <button class="btn pp-out" id="pos-hold" ${P.cart.length ? "" : "disabled"} title="Keep these items on this device without sending them to the kitchen">Hold</button></div>
    <div class="pos-more">
      <button class="btn ghost sm" id="pos-kot0" ${can() && P.cart.length ? "" : "disabled"} title="Send to kitchen without printing">KOT only</button>
      ${x.channel ? "" : `<button class="btn ghost sm" id="pos-check" ${can() && items ? "" : "disabled"} title="Print the bill to check (table turns blue)">Print bill</button><button class="btn ghost sm" id="pos-bill" ${can() && items ? "" : "disabled"}>Discount / customer / split…</button>`}
      ${x.orders.length ? `<button class="btn ghost sm" id="pos-rekot" ${can() ? "" : "disabled"} title="Needs the admin PIN">🔒 Reprint KOT</button>` : ""}
      ${x.table_id && sent.reduce((t, l) => t + l.qty, 0) > 1 ? `<button class="btn ghost sm" id="pos-split" ${can() ? "" : "disabled"}>Split bill</button>` : ""}
      ${x.table_id && x.orders.length ? `<button class="btn ghost sm" id="pos-move" ${can() ? "" : "disabled"}>⇄ Shift table</button>` : ""}</div>`;
  wireCart(el); wireCust(el);
}
// Customer on the running order (dine in, takeaway, delivery): mobile, name and the "Give loyalty card" tick.
// Kept per table / ticket on this device, saved on the order with each KOT, and carried into the bill.
const custKey = () => P.x?.key || "new";
// tables in a section whose name has "car" (e.g. "Car orders") ask for an optional car number, printed on KOT and bill
const isCar = (x = P.x) => !!x?.table_id && /\bcar/i.test(P.d.tables.find((t) => t.id === x.table_id)?.section || "");
const carOf = (x = P.x) => (isCar(x) ? String(custGet().car || "").trim().toUpperCase() : "");
function custGet() {
  if (!P.custs) { try { P.custs = JSON.parse(localStorage.getItem("bgp_pos_cust") || "{}"); } catch { P.custs = {}; } }
  let c = P.custs[custKey()];
  if (!c) { const o = (P.x?.orders || []).find((y) => y.customer_phone), v = (P.x?.orders || []).find((y) => y.vehicle_no); c = P.custs[custKey()] = { phone: o?.customer_phone || "", name: o?.customer_name || "", give: false, car: v?.vehicle_no || "" }; }
  return c;
}
function custSave() { try { localStorage.setItem("bgp_pos_cust", JSON.stringify(Object.fromEntries(Object.entries(P.custs || {}).map(([k, v]) => [k, { phone: v.phone, name: v.name, give: v.give, car: v.car }])))); } catch {} }
function custMove(from, to) { if (!P.custs || from === to || !P.custs[from]) return; P.custs[to] = P.custs[from]; delete P.custs[from]; custSave(); }
function custDrop(key) { if (P.custs?.[key]) { delete P.custs[key]; custSave(); } }
function custStrip() {
  const C = custGet(), L = P.d.loy || {};
  const who = C.cust && !C.cust.new ? `<b>${esc(C.cust.name || "Customer")}</b> · ${C.cust.visits || 0} visit${C.cust.visits === 1 ? "" : "s"}${L.points_enabled ? ` · ⭐ ${C.cust.points || 0} pts` : ""}` : C.cust?.new ? "New customer · saved with the bill" : "";
  let loy = (loyBox(C, false) || "").replace('id="ps-give"', 'id="pc-give"');
  if (P.cart.length && C.loy?.need_items) loy = loy.replace(/ \(add a [^)]*\)/, " (worked out when the KOT is sent)");
  if (!loy && L.enabled && L.card_optin && !C.cust) loy = `<div class="pos-loyw"><label class="check pos-give muted"><input type="checkbox" disabled> <span>🎟 Give loyalty card: enter the customer's mobile first</span></label></div>`;
  return `<div class="pos-custbar">${isCar() ? `<input id="pc-car" class="pos-car" value="${esc(C.car || "")}" placeholder="🚗 Car number (optional)" maxlength="20" autocomplete="off" aria-label="Car number">` : ""}<div class="pos-cust">${phoneInput("pc-p", { value: C.phone, placeholder: "Customer mobile" })}<input id="pc-n" value="${esc(C.name)}" placeholder="Name" autocomplete="off"></div>
    ${who ? `<div class="small pos-custwho">${who}</div>` : ""}${loy}</div>`;
}
function wireCust(el) {
  if (P.x?.channel) return;
  const C = custGet(), ph = $("#pc-p", el), nm = $("#pc-n", el), gc = $("#pc-give", el);
  const re = () => { const f = document.activeElement?.id; drawCart(); if (f) { const i = $("#" + f); if (i) { i.focus(); if (i.setSelectionRange && /^(text|search|tel)$/.test(i.type)) i.setSelectionRange(i.value.length, i.value.length); } } };
  if (ph) ph.oninput = async () => { C.phone = readPhone("pc-p", el) || ""; custSave(); const had = C.cust?.phone || null; await findCustomer(C);
    if ((C.cust?.phone || null) !== had) { if (C.cust && !C.cust.new && C.cust.name && !nm.value.trim()) C.name = C.cust.name; await loyPreview(C); custToOrders(); re(); } };
  if (nm) nm.oninput = () => { C.name = nm.value; custSave(); clearTimeout(P.custT); P.custT = setTimeout(custToOrders, 800); };
  if (gc) gc.onchange = async () => { C.give = gc.checked; custSave(); await loyPreview(C); re(); };
  const car = $("#pc-car", el); if (car) car.oninput = () => { C.car = car.value.toUpperCase().slice(0, 20); custSave(); clearTimeout(P.custT); P.custT = setTimeout(custToOrders, 800); };
  if (C.phone && !C.cust) findCustomer(C).then(() => loyPreview(C)).then(() => { if (C.cust && P.x && custGet() === C && !P.settle) re(); });
}
// orders already sent to the kitchen get the customer too, so any device billing this table sees it
function custToOrders() {
  const x = P.x, C = custGet(); if (!x?.orders?.length || x.channel) return;
  const d = String(C.phone || "").replace(/\D/g, ""), p = {};
  if (!d || phoneOk(d)) Object.assign(p, { phone: d, name: (C.name || "").trim().slice(0, 60) });
  if (isCar(x)) p.vehicle = carOf(x);
  if (!Object.keys(p).length) return;
  sb.rpc("pos_order_meta", { p_business: BID(), p_table: x.table_id || null, p_ref: x.table_id ? null : x.ref, p }).then(() => {}, () => {});
}
function wireCart(el) {
  const x = P.x;
  el.onclick = async (e) => {
    if (el._pp?.(e)) return;
    const i = e.target.closest("[data-inc]"), d = e.target.closest("[data-dec]"), rm = e.target.closest("[data-rm]");
    if (i) { P.cart[+i.dataset.inc].qty++; drawCart(); drawItems(); return; }
    if (d) { const c = P.cart[+d.dataset.dec]; c.qty--; if (c.qty <= 0) P.cart.splice(+d.dataset.dec, 1); drawCart(); drawItems(); return; }
    if (rm) { const line = sentLines(x).find((l) => l.id === rm.dataset.rm); if (line) cancelForm(line); return; }
  };
  el.oninput = (e) => { const n = e.target.dataset.note; if (n != null) P.cart[+n].note = e.target.value; };
  const kot = $("#pos-kot", el); if (kot) kot.onclick = () => guardBtn(kot, () => sendKot(true));
  const kot0 = $("#pos-kot0", el); if (kot0) kot0.onclick = () => guardBtn(kot0, () => sendKot(false));
  el.onpointerup = null; el._pp = (e) => {
    const pm = e.target.closest("[data-pm]"), more = e.target.closest("[data-pmore]"), kd = e.target.closest("[data-kd]");
    if (pm) { P.pm = pm.dataset.pm; P.pmMenu = false; try { localStorage.setItem("bgp_pos_pm", P.pm); } catch {} drawCart(); }
    else if (more) { P.pmMenu = !P.pmMenu; drawCart(); }
    else if (kd && !kd.disabled && kd.dataset.kd !== x.kind) { x.kind = kd.dataset.kd; if (/^New /.test(x.label)) x.label = x.kind === "takeaway" ? "New takeaway" : "New delivery"; drawCart(); }
    else return false; return true; };
  el.onchange = (e) => { if (e.target.id === "pos-paid") P.paid = e.target.checked; };
  const saveBill = (print) => async () => {
    if (P.cart.length) await sendKot(print);
    const pm = P.paid === false ? "due" : P.pm, S0 = { ...newSettle(), noPrint: !print };
    if (S0.phone && (pm === "cash" || pm === "card" || pm === "due")) { await findCustomer(S0); await loyPreview(S0); }
    if (pm === "cash" || pm === "card") return settle({ ...S0, mode: pm });
    if (pm === "due") return settle({ ...S0, mode: "unpaid" });
    const S = { ...newSettle(), noPrint: !print }; S.mode = pm === "upi" ? "upi" : "split"; if (S.mode === "split") S.split.cash = calc(sentLines(P.x)).total; P.settle = S; drawCart(); };
  const save = $("#pos-save", el); if (save) save.onclick = () => guardBtn(save, saveBill(false));
  const savePr = $("#pos-save-pr", el); if (savePr) savePr.onclick = () => guardBtn(savePr, saveBill(true));
  const hold = $("#pos-hold", el); if (hold) hold.onclick = () => holdOrder();
  const rk = $("#pos-rekot", el); if (rk) rk.onclick = () => reprintKot(x);
  const bill = $("#pos-bill", el); if (bill) bill.onclick = () => guardBtn(bill, async () => { if (P.cart.length) await sendKot(true); P.settle = { ...newSettle(), mode: ["cash", "card", "upi"].includes(P.pm) ? P.pm : P.pm === "due" ? "unpaid" : "split" }; if (P.settle.mode === "split") P.settle.split.cash = calc(sentLines(P.x)).total; drawCart(); });
  const ck = $("#pos-check", el); if (ck) ck.onclick = () => guardBtn(ck, async () => { if (P.cart.length) await sendKot(true); printCheck(P.x); await q(sb.rpc("pos_mark_printed", { p_business: BID(), p_table: P.x.table_id || null, p_ref: P.x.table_id ? null : P.x.ref })); await refreshOpen(); toast("Bill printed. The table shows blue until it's paid."); });
  const sp = $("#pos-split", el); if (sp) sp.onclick = () => splitForm(P.x);
  const mv = $("#pos-move", el); if (mv) mv.onclick = () => shiftTable(x);
}
const typing = () => !!document.activeElement?.closest?.("#pos-cart") && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
const guardBtn = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (err) { toast(err.message, "error"); } if (btn.isConnected) btn.disabled = false; };
async function sendKot(print = true) {
  const x = P.x, cart = P.cart;
  const C = x.channel ? {} : custGet(), k0 = custKey();
  const p = { table_id: x.table_id || null, kind: x.kind, ref: x.ref || null, channel: x.ref ? null : x.channel || null, channel_ref: x.ref ? null : x.channel_ref || null, customer_phone: String(C.phone || "").replace(/\D/g, ""), customer_name: (C.name || "").trim(), items: cart.map((c) => ({ item_id: c.item_id, qty: c.qty, note: c.note, o: c.o || [] })) };
  let r = null;
  if (!P.offline && !oq().length) { try { r = await q(sb.rpc("pos_kot", { p_business: BID(), p })); } catch (e) { if (!isNet(e)) throw e; P.offline = true; } }
  if (!r) {   // no internet (or older offline items still waiting): save on this device, print, sync later
    const cid = "kot-" + uid(), at = new Date().toISOString(), local = !x.table_id && !x.ref ? "off-" + cid.slice(4, 16) : null;
    oqSet([...oq(), { t: "kot", cid, at, label: x.label, local_ref: local, p: { ...p, client_id: cid, offline_at: at }, lines: cart.map((c) => ({ name: c.name, qty: c.qty, price: c.price, note: c.note })) }]);
    r = { order_no: "OFFLINE", ref: x.ref || local, label: x.label };
    if (print) printKot(r, cart, x); x.ref = r.ref; x.key = x.table_id ? "t:" + x.table_id : "r:" + r.ref; custMove(k0, x.key); P.cart = [];
    await refreshOpen(); drawSync(); toast("No internet: KOT saved on this device and printed. It syncs by itself."); syncQueue(); return;
  }
  if (print) printKot(r, cart, x); x.ref = r.ref; x.label = r.label; x.key = x.table_id ? "t:" + x.table_id : "r:" + r.ref; custMove(k0, x.key); P.cart = []; await refreshOpen(); if (x.orders?.length && (isCar(x) ? carOf(x) : true)) custToOrders();
  if (!x.channel && custGet().cust) { await loyPreview(custGet()); drawCart(); } toast(`KOT ${r.order_no} sent`);
}
// QR on screen for the customer to scan: exact amount, QR picked by the rules
async function showQr(box, S, amount, note) {
  amount = Math.round(+amount * 100) / 100;
  if (S.qrAmt !== amount) { S.qrAmt = amount; S.qr = undefined; box.innerHTML = '<p class="small muted">Finding the right QR…</p>'; S.qr = await pickQr(BID(), amount); if (S.qrAmt !== amount || !box.isConnected) return; }
  if (S.qr === undefined) return;
  if (!S.qr) { box.innerHTML = `<p class="small">No payment QR for ${inr(amount)}. <button type="button" class="btn sm ghost" data-p="qrs">Set up QR codes</button></p>`; return; }
  const img = qrDataUrl(upiFor(S.qr, amount, note), 220);
  box.innerHTML = `${img ? `<img src="${img}" width="168" height="168" alt="UPI QR for ${inr(amount)}">` : ""}<div><b>Scan to pay ${inr(amount)}</b><span class="small">${esc(S.qr.label)}</span><span class="small muted">${esc(S.qr.vpa)}</span></div>`;
}
function drawAppSettle(el) {
  const S = P.settle, x = P.x, rate = +(P.d.settings.channels?.[x.channel]?.commission || 0), c = calc(sentLines(x), S.disc), comm = Math.round(c.total * rate * 1.18) / 100;
  el.innerHTML = `<div class="pos-ch"><b>Close · ${esc(x.label)}</b><button class="btn sm ghost" data-set="back">← Order</button></div>
    <div class="pos-lines">${sentLines(x).map((i) => `<div class="pos-l sent"><span>${i.qty} × ${esc(i.name)}</span><span class="num">${inr2(i.qty * i.price)}</span></div>`).join("")}</div>
    <div class="pos-set"><label>Offer paid by you <span class="row" style="gap:6px;flex-wrap:nowrap"><input id="ps-d" type="number" min="0" step="1" value="${S.disc || ""}" placeholder="0" style="width:90px"></span></label></div>
    <div class="pos-tot"><div><span>Subtotal</span><span class="num">${inr2(c.sub)}</span></div>${c.disc ? `<div><span>Offer</span><span class="num">−${inr2(c.disc)}</span></div>` : ""}
      <div class="g"><span>Order value</span><span class="num">${inr(c.total)}</span></div>
      <div><span>${APPS[x.channel]} commission ${rate}% + GST</span><span class="num">−${inr2(comm)}</span></div><div><span><b>You get</b></span><span class="num"><b>${inr2(c.total - comm)}</b></span></div></div>
    <p class="small muted" style="margin:6px 0">No GST or service charge on this bill: ${APPS[x.channel]} collects GST from the customer. Change the commission in ⚙ Bill settings.</p>
    <div class="pos-act"><button class="btn primary pos-cash" id="ps-go">✓ Close ${APPS[x.channel]} order${PR(" · print")}</button></div>`;
  $("#ps-d", el).oninput = (e) => { S.disc = Math.max(0, +e.target.value || 0); const f = document.activeElement?.id; drawCart(); if (f) { const i = $("#" + f); i?.focus(); } };
  el.onclick = (e) => { if (e.target.closest('[data-set="back"]')) { P.settle = null; drawCart(); } };
  $("#ps-go", el).onclick = (e) => guardBtn(e.currentTarget, async () => {
    const b = await q(sb.rpc("pos_channel_bill", { p_business: BID(), p: { ref: x.ref, discount: S.disc || 0 } }));
    printBill(b); toast(`${APPS[x.channel]} order closed · you get ${inr2(b.payout)}`); P.settle = null; P.x = null; P.view = "tables"; await load(); draw(); });
}
function drawSettle(el) {
  if (P.x?.channel) return drawAppSettle(el);
  const S = P.settle, nc = S.mode === "nc", rw = nc ? 0 : +(S.loy?.value || 0), c = calc(sentLines(P.x), S.disc, S.pct, S.pts, nc, rw), L = P.d.loy;
  const paidSplit = Object.values(S.split).reduce((t, v) => t + v, 0), mp = S.cust && !nc ? maxPts(S, calc(sentLines(P.x), S.disc, S.pct, 0, false, rw)) : 0;
  const cust = S.cust ? (S.cust.new ? `<span class="small muted">New customer: saved with this bill${L.points_enabled ? `, earns ${Math.floor((c.total * (+L.points_per_100 || 0)) / 100)} points` : ""}</span>`
      : `<span class="small"><b>${esc(S.cust.name)}</b> · ${S.cust.visits || 0} visit${S.cust.visits === 1 ? "" : "s"}${L.points_enabled ? ` · ⭐ ${S.cust.points || 0} pts` : ""}</span>`) : "";
  el.innerHTML = `<div class="pos-ch"><b>Bill · ${esc(P.x.label)}</b><button class="btn sm ghost" data-set="back">← Order</button></div>
    <div class="pos-cust">${phoneInput("ps-p", { value: S.phone, placeholder: "Customer mobile (for visits & points)" })}<input id="ps-n" value="${esc(S.name)}" placeholder="Name"></div>
    ${cust ? `<div class="pos-custinfo">${cust}${mp > 0 ? `<span class="row" style="gap:6px;flex-wrap:nowrap;margin-left:auto"><input id="ps-pts" type="number" min="0" max="${mp}" value="${S.pts || ""}" placeholder="Use pts" style="width:84px"><button type="button" class="btn sm" data-set="maxpts">Max ${mp}</button></span>` : ""}</div>` : ""}
    ${loyBox(S, nc)}
    <div class="pos-lines">${sentLines(P.x).map((i) => `<div class="pos-l sent"><span>${i.qty} × ${esc(i.name)}</span><span class="num">${inr2(i.qty * i.price)}</span></div>`).join("")}</div>
    ${nc ? `<div class="pos-set"><label>Why complimentary <input id="ps-nc" value="${esc(S.ncWhy)}" placeholder="Staff meal, owner's guest, complaint…" list="ps-ncl"></label><datalist id="ps-ncl"><option>Staff meal</option><option>Owner's guest</option><option>Customer complaint</option><option>Tasting / trial</option></datalist></div>`
      : `<div class="pos-set"><label>Discount <span class="row" style="gap:6px;flex-wrap:nowrap"><input id="ps-d" type="number" min="0" step="1" value="${S.disc || ""}" placeholder="0" style="width:90px"><select id="ps-dt" style="width:auto"><option value="amount">₹</option><option value="percent" ${S.pct ? "selected" : ""}>%</option></select></span></label></div>`}
    <div class="pos-tot"><div><span>Subtotal</span><span class="num">${inr2(c.sub)}</span></div>${nc ? `<div><span>Complimentary</span><span class="num">−${inr2(c.sub)}</span></div>` : ""}${!nc && c.disc ? `<div><span>Discount</span><span class="num">−${inr2(c.disc)}</span></div>` : ""}${c.rw ? `<div class="pos-rw"><span>🎟 ${esc(S.loy.label)}</span><span class="num">−${inr2(c.rw)}</span></div>` : ""}${c.pval ? `<div><span>⭐ ${S.pts} points</span><span class="num">−${inr2(c.pval)}</span></div>` : ""}${c.serv ? `<div><span>Service ${+P.d.settings.service_charge}%</span><span class="num">${inr2(c.serv)}</span></div>` : ""}${c.tax ? `<div><span>CGST ${+P.d.settings.gst_rate / 2}% + SGST ${+P.d.settings.gst_rate / 2}%${P.d.settings.gst_inclusive ? " (included)" : ""}</span><span class="num">${P.d.settings.gst_inclusive ? "" : ""}${inr2(c.tax)}</span></div>` : ""}${Math.abs(c.round) >= 0.01 ? `<div><span>Round off</span><span class="num">${inr2(c.round)}</span></div>` : ""}
      <div class="g"><span>Total</span><span class="num">${inr(c.total)}</span></div></div>
    <div class="pos-pay">${[...MODES, ["split", "Split"], ["unpaid", "Unpaid"], ["nc", "NC"]].map(([k, l]) => `<button type="button" data-pm="${k}" aria-pressed="${S.mode === k}" ${k === "nc" ? 'title="Complimentary (no charge)"' : ""}>${l}</button>`).join("")}</div>
    ${S.mode === "split" ? `<div class="pos-split">${MODES.map(([k, l]) => `<label>${l}<input data-sp="${k}" type="number" min="0" step="1" value="${S.split[k] || ""}" placeholder="0"></label>`).join("")}<p class="small">${paidSplit === c.total ? `<span style="color:var(--good)">✓ Adds up</span>` : paidSplit < c.total ? `${inr(c.total - paidSplit)} left (stays due)` : `<span style="color:var(--bad)">${inr(paidSplit - c.total)} too much</span>`}</p></div>` : ""}
    ${S.mode === "upi" || (S.mode === "split" && S.split.upi > 0) ? `<div id="ps-qr" class="pos-qr"></div>` : ""}
    <div class="pos-act"><button class="btn primary pos-cash" id="ps-go">${nc ? "Save complimentary" + PR(" & print") : S.mode === "unpaid" ? "Save unpaid" + PR(" & print") : S.mode === "split" ? "Settle" + PR(" & print") : `✓ ${MODES.find((m) => m[0] === S.mode)[1]} ${inr(c.total)}${PR(" · print")}`}</button></div>`;
  const re = () => { const pos = document.activeElement?.id; drawCart(); if (pos) { const f = $("#" + pos); if (f) { f.focus(); const v = f.value; if (f.setSelectionRange && /^(text|search|tel)$/.test(f.type)) f.setSelectionRange(v.length, v.length); } } };
  const d = $("#ps-d", el); if (d) d.oninput = (e) => { S.disc = +e.target.value || 0; S.pts = Math.min(S.pts, maxPts(S, calc(sentLines(P.x), S.disc, S.pct))); re(); };
  const dt = $("#ps-dt", el); if (dt) dt.onchange = (e) => { S.pct = e.target.value === "percent"; re(); };
  const ncI = $("#ps-nc", el); if (ncI) ncI.oninput = (e) => (S.ncWhy = e.target.value);
  const pi = $("#ps-pts", el); if (pi) pi.oninput = (e) => { S.pts = Math.max(0, Math.min(mp, Math.floor(+e.target.value || 0))); re(); };
  $("#ps-n", el).oninput = (e) => { S.name = e.target.value; const C = custGet(); C.name = S.name; custSave(); };
  const ph = $("#ps-p", el); ph.oninput = async () => { S.phone = ph.value; { const C = custGet(); C.phone = readPhone("ps-p", el) || ""; C.cust = null; custSave(); } const had = S.cust?.phone; await findCustomer(S); if ((S.cust?.phone || null) !== (had || null)) { await loyPreview(S); re(); } };
  const gc = $("#ps-give", el); if (gc) gc.onchange = async () => { S.give = gc.checked; custGet().give = S.give; custSave(); await loyPreview(S); re(); };
  el.onclick = (e) => { const b = e.target.closest("[data-pm]"); if (b) { S.mode = b.dataset.pm; if (S.mode === "split" && !paidSplit) S.split.cash = calc(sentLines(P.x), S.disc, S.pct, S.pts).total; drawCart(); }
    if (e.target.closest('[data-set="back"]')) { P.settle = null; drawCart(); }
    if (e.target.closest('[data-set="maxpts"]')) { S.pts = mp; re(); } };
  el.oninput = (e) => { if (e.target.dataset.sp) { S.split[e.target.dataset.sp] = +e.target.value || 0; re(); } };
  $("#ps-go", el).onclick = (e) => guardBtn(e.currentTarget, () => { S.phone = readPhone("ps-p", el) || ""; return settle(S); });
  if (S.phone && !S.cust) findCustomer(S).then(() => loyPreview(S)).then(() => { if (S.cust && P.settle === S) re(); });
  const qb = $("#ps-qr", el); if (qb) showQr(qb, S, S.mode === "split" ? S.split.upi : c.total, "Bill " + P.x.label);
}
const newSettle = () => { const C = P.x?.channel ? {} : custGet(), o = (P.x?.orders || []).find((y) => y.customer_phone);
  return { mode: "cash", split: { cash: 0, upi: 0, card: 0 }, disc: 0, pct: false, name: C.name || o?.customer_name || "", phone: C.phone || o?.customer_phone || "", give: !!C.give, pts: 0, cust: null, ncWhy: "" }; };
// look up the customer as soon as a full mobile number is typed: name, visits, points
async function findCustomer(S) {
  const d = String(S.phone || "").replace(/\D/g, ""), ph = d.length === 10 ? "91" + d : d;
  if (ph.length < 12) { S.cust = null; return; }
  if (S.cust?.phone === ph) return;
  const c = await q(sb.from("customers").select("id,name,phone,visits,points,last_visit").eq("business_id", BID()).eq("phone", ph).maybeSingle()).catch(() => null);
  S.cust = c || { phone: ph, new: true }; if (c && !S.name) S.name = c.name; S.pts = 0;
}
// Loyalty card on this bill: "Give loyalty card" tick (cards on request), this visit's reward (e.g. 20% off coffee) worked out by the server
async function loyPreview(S) {
  if (!P.d.loy?.enabled || !S.cust || P.x?.channel) { S.loy = null; return; }
  S.loy = await q(sb.rpc("pos_loyalty_preview", { p_business: BID(), p_phone: S.cust.phone, p_table: P.x.table_id || null, p_ref: P.x.table_id ? "" : P.x.ref, p_give: !!S.give })).catch(() => null);
}
function loyBox(S, nc) {
  const l = S.loy; if (!l?.on || nc) return "";
  const exp = l.expires ? ` · card valid till ${new Date(l.expires + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : "";
  const next = l.next ? ` Next: ${l.next.type === "percent" ? +l.next.value + "% off" : l.next.type === "flat" ? "₹" + +l.next.value + " off" : (l.next.note || "a free treat")}${l.scope ? (l.next.type === "free" ? "" : " " + l.scope) : ""} on visit ${l.next.visit_no}.` : "";
  const tick = l.optin && !l.has_card ? `<label class="check pos-give"><input type="checkbox" id="ps-give" ${S.give ? "checked" : ""}> <span><b>🎟 Give loyalty card to this customer</b>${l.expired ? " (their last card expired)" : ""}${l.days ? ` · valid ${l.days} days` : ""}</span></label>` : "";
  const status = l.has_card || l.give ? `<div class="pos-loy">🎟 <b>Visit ${l.visit_no} of ${l.of}</b>${+l.value > 0 ? ` · ${esc(l.label)} <b>−${inr2(l.value)}</b>` : l.need_items ? ` · ${esc(l.label)} (add a ${esc(l.scope || "qualifying item")} to use it)` : ""}${exp}.${next}</div>` : "";
  return tick || status ? `<div class="pos-loyw">${tick}${status}</div>` : "";
}
const maxPts = (S, c) => { const L = P.d.loy; if (!L.points_enabled || !S.cust?.points || S.cust.points < (+L.points_min_redeem || 0)) return 0;
  return Math.max(0, Math.min(S.cust.points, Math.floor(((c.sub - c.disc) * (+L.points_max_pct || 50)) / 100 / (+L.point_value || 1)))); };
// Save the bill. Single payment modes are saved as "unpaid" then paid in full, so the amount always matches the database's total exactly.
async function settleOffline(S, base) {
  const x = P.x;
  if (S.pts) throw new Error("Using points needs internet. Remove the points or wait for the connection.");
  if (S.mode === "nc" && (S.ncWhy || "").trim().length < 2) throw new Error("Say why this bill is complimentary");
  const lines = sentLines(x), c = calc(lines, S.disc, S.pct, 0, S.mode === "nc"), cid = "bill-" + uid(), at = new Date().toISOString(), no = offNo();
  const p = { ...base, points_use: 0, client_id: cid, offline_no: no, offline_at: at };
  let payments = [];
  if (S.mode === "nc") Object.assign(p, { discount: 0, nc: true, nc_reason: S.ncWhy.trim() });
  else if (S.mode === "split") { payments = Object.entries(S.split).filter(([, a]) => a > 0).map(([mode, amount]) => ({ mode, amount })); p.payments = payments; }
  else if (S.mode === "unpaid") p.unpaid = true;
  else { p.pay_full = S.mode; payments = [{ mode: S.mode, amount: c.total }]; }
  const paid = payments.reduce((t, y) => t + +y.amount, 0), due = S.mode === "nc" ? 0 : Math.max(0, c.total - paid);
  const bill = { id: "off:" + cid, bill_no: no, table_label: x.label, created_at: at, status: S.mode === "nc" || due <= 0 ? "paid" : paid > 0 ? "partial" : "unpaid", offline: true,
    items: lines.map((l) => ({ name: l.name, qty: l.qty, price: l.price, amount: l.qty * l.price })), subtotal: c.sub, discount: c.disc, service: c.serv, tax: c.tax, tax_rate: +(P.d.settings.gst_rate || 0),
    round_off: c.round, total: c.total, payments, paid, due, customer_name: base.customer_name, customer_phone: base.customer_phone, nc: S.mode === "nc", nc_reason: S.ncWhy || "", kind: x.kind };
  oqSet([...oq(), { t: "bill", cid, at, label: x.label, p, bill }]);
  if (carOf(x)) bill.vehicle_no = carOf(x);
  printBill(bill); toast(`No internet: bill ${no} saved on this device and printed. It syncs by itself.`);
  custDrop(P.settleKey); P.view = "tables"; P.x = null; P.settle = null; await reload(); drawSync(); syncQueue();
}
async function settle(S) {
  const x = P.x, key = custKey(); P.settleKey = key;
  const base = { table_id: x.table_id || null, ref: x.table_id ? null : x.ref, discount: S.disc || 0, discount_type: S.pct ? "percent" : "amount", customer_name: (S.name || "").trim(), customer_phone: S.phone || "", points_use: S.pts || 0, give_card: !!S.give };
  if (P.offline || oq().length || String(x.ref || "").startsWith("off-")) return settleOffline(S, base);
  try { return await settleOnline(S, base); } catch (e) { if (!isNet(e)) throw e; P.offline = true; return settleOffline(S, base); }
}
async function settleOnline(S, base) {
  const x = P.x;
  let b;
  if (S.mode === "nc") { if ((S.ncWhy || "").trim().length < 2) throw new Error("Say why this bill is complimentary"); b = await q(sb.rpc("pos_bill", { p_business: BID(), p: { ...base, points_use: 0, discount: 0, nc: true, nc_reason: S.ncWhy.trim() } })); }
  else if (S.mode === "split") b = await q(sb.rpc("pos_bill", { p_business: BID(), p: { ...base, payments: Object.entries(S.split).filter(([, a]) => a > 0).map(([mode, amount]) => ({ mode, amount })) } }));
  else { b = await q(sb.rpc("pos_bill", { p_business: BID(), p: { ...base, unpaid: true } }));
    if (S.mode !== "unpaid" && +b.due > 0) { const pe = b.points_earned; b = { ...(await q(sb.rpc("pos_bill_pay", { p_bill: b.id, p_mode: S.mode, p_amount: +b.due }))), points_earned: pe }; } }
  const upiPaid = (b.payments || []).some((p) => p.mode === "upi"), qid = S.qr?.id || x.qr;
  if (upiPaid && qid) await q(sb.rpc("pos_bill_qr", { p_bill: b.id, p_qr: qid })).catch(() => {});
  else if (upiPaid) { const pk = await pickQr(BID(), (b.payments || []).filter((p) => p.mode === "upi").reduce((t, p) => t + +p.amount, 0)); if (pk) await q(sb.rpc("pos_bill_qr", { p_bill: b.id, p_qr: pk.id })).catch(() => {}); }
  if (b.customer_id && !b.nc && ctx().D.biz?.wa_enabled) sb.functions.invoke("wa-notify", { body: { business_id: BID(), customer_id: b.customer_id } }).catch(() => {});
  if (!b.vehicle_no && carOf(x)) b.vehicle_no = carOf(x);
  if (!b.token && x.orders?.length) b.token = x.orders[0].order_no;
  if (!S.noPrint) printBill(b); toast(b.nc ? `Bill ${b.bill_no} saved as complimentary` : (b.status === "paid" ? `Bill ${b.bill_no} · ${inr(b.total)} paid ✓` : `Bill ${b.bill_no} saved · due ${inr(b.due)}`) + (+b.points_earned ? ` · ⭐ +${b.points_earned} points` : ""));
  custDrop(P.settleKey); P.view = "tables"; P.x = null; P.settle = null; await reload();
}
async function refreshOpen() { const x = P.x; await load(); const g = groups().get(x.table_id ? "t:" + x.table_id : "r:" + x.ref); x.orders = g ? g.orders : []; x.total = g ? g.total : 0; if (g) x.label = g.label; drawCart(); drawItems(); }
const reload = async () => { await load(); draw(); };

// Never blocks saving: with no printer (or a Bluetooth printer that isn't connected) the bill / KOT is saved and we just say it wasn't printed.
const hasPrinter = () => printerCfg().mode !== "none", PR = (t) => (hasPrinter() ? t : "");
let lastNoPrint = 0;   // say "not printed" at most once every 10 minutes
// which jobs this device's printer does (saved per device): KOT, bill, day report
const JOBS = [["kot", "KOT (kitchen order tickets)"], ["bill", "Bills"], ["report", "Day report & day close"]];
const jobOn = (job) => !job || printerCfg().jobs?.[job] !== false;
let lastSkipJob = 0;
const tryPrint = (lines, html, job) => (!jobOn(job) ? Promise.resolve(Date.now() - lastSkipJob > 600000 && hasPrinter() ? (lastSkipJob = Date.now(), toast(`Saved ✓ · ${job === "kot" ? "KOTs" : job === "bill" ? "bills" : "reports"} don't print on this device (🖨️ Printer → Use this printer for)`)) : 0) : printReceipt(lines, html))
  .then((r) => { if (r?.skipped && Date.now() - lastNoPrint > 600000) { lastNoPrint = Date.now(); toast(`Not printed: ${r.skipped.toLowerCase()}. Tap 🖨️ at the top to add one.`); } })
  .catch((err) => toast(`Saved ✓ · not printed: ${err.message}. Tap 🖨️ Printer to reconnect.`, "error"));
// Hold: keep the new (not sent) items on this device; reopening the table / held ticket brings them back
function holds() { try { return JSON.parse(localStorage.getItem("bgp_pos_hold") || "{}"); } catch { return {}; } }
function holdsSet(k, v) { const h = holds(); if (v) h[k] = v; else delete h[k]; try { localStorage.setItem("bgp_pos_hold", JSON.stringify(h)); } catch {} }
function holdOrder() {
  const x = P.x; if (!P.cart.length) return;
  const k = x.key && x.key !== "new" ? x.key : "h:" + uid();
  holdsSet(k, { at: Date.now(), label: x.label, kind: x.kind, table_id: x.table_id || null, cart: P.cart });
  toast(`⏸ ${x.label} on hold · open it again to carry on`); P.cart = []; P.view = "tables"; P.x = null; draw();
}
function heldModal() {
  const h = Object.entries(holds()).filter(([k]) => k.startsWith("h:"));
  const m = openModal(`<div class="modal-head"><h3>Orders on hold</h3><button class="btn ghost sm" data-close>✕</button></div>
    ${h.length ? h.map(([k, v]) => `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--line)"><span><b>${esc(v.label)}</b> <span class="muted small">${v.cart.reduce((t, c) => t + c.qty, 0)} items · ${since(new Date(v.at).toISOString())}</span></span><span class="row" style="gap:6px"><button class="btn sm primary" data-ho="${k}">Open</button><button class="btn sm ghost" data-hx="${k}">Remove</button></span></div>`).join("") : '<p class="muted">Nothing on hold.</p>'}`);
  m.onclick = (e) => { const o = e.target.closest("[data-ho]"), d = e.target.closest("[data-hx]");
    if (o) { const v = holds()[o.dataset.ho]; closeModal(); openOrder("new", { key: "new", holdKey: o.dataset.ho, table_id: null, ref: null, label: v.label, kind: v.kind, orders: [], total: 0 }); }
    if (d) { holdsSet(d.dataset.hx, null); closeModal(); draw(); } };
}
// Change how a saved bill was paid (Cash ⇄ UPI ⇄ Card, or split). Same total; needs the admin PIN; logged; Accounts update by themselves.
async function payModeForm(b) {
  let st = { set: false, admin: false }; try { st = await q(sb.rpc("pos_pin_status", { p_business: BID() })); } catch {}
  if (!st.set && !st.admin) return toast("No admin PIN yet. Ask the owner to set one in ⚙ Bill settings.", "error");
  const now = { cash: 0, upi: 0, card: 0 }; (b.payments || []).forEach((p) => { now[p.mode] = (now[p.mode] || 0) + +p.amount; });
  const was = (b.payments || []).map((p) => `${p.mode.toUpperCase()} ${inr(p.amount)}`).join(" + ");
  formModal({ title: `Change payment · Bill ${b.bill_no}`, submitLabel: "Save change", values: { cash: now.cash || "", upi: now.upi || "", card: now.card || "" },
    fields: [{ key: "cash", label: "Cash ₹", type: "number", min: 0, step: "0.01", help: `Saved as ${was}. Must add up to ${inr(b.paid)}.` }, { key: "upi", label: "UPI ₹", type: "number", min: 0, step: "0.01" }, { key: "card", label: "Card ₹", type: "number", min: 0, step: "0.01" },
      { key: "why", label: "Reason", required: true, full: true, placeholder: "e.g. customer paid by UPI, cashier tapped Cash" },
      ...(st.set ? [{ key: "pin", label: "Admin PIN", type: "password", required: true, placeholder: "••••" }] : [])],
    onSave: async (v) => {
      const pay = { cash: +v.cash || 0, upi: +v.upi || 0, card: +v.card || 0 };
      if (Math.abs(pay.cash + pay.upi + pay.card - +b.paid) > 0.001) throw new Error(`Cash + UPI + card must add up to ${inr(b.paid)}`);
      const r = await q(sb.rpc("pos_bill_paymode", { p_bill: b.id, p_pay: pay, p_pin: String(v.pin || "").trim(), p_reason: String(v.why || "").trim() }));
      if (r?.error) throw new Error(r.error);
      toast(`Bill ${b.bill_no}: payment changed · logged`); await reload(); } });
}
async function payLog() {
  const rows = await q(sb.from("pos_pay_changes").select("bill_no,old_payments,new_payments,reason,by_email,at").eq("business_id", BID()).order("at", { ascending: false }).limit(100));
  const fmt = (ps) => (ps || []).map((p) => `${p.mode.toUpperCase()} ${inr(p.amount)}`).join(" + ");
  openModal(`<div class="modal-head"><h3>Payment change log</h3><button class="btn ghost sm" data-close>✕</button></div>
    ${rows.length ? `<div class="list">${rows.map((r) => `<div class="item"><div class="grow" style="display:flex;flex-direction:column;gap:2px"><span><b>Bill ${r.bill_no}</b> <span class="muted small">${new Date(r.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · ${esc(r.by_email || "")}</span></span><span class="small">${fmt(r.old_payments)} → <b>${fmt(r.new_payments)}</b></span><span class="small muted">${esc(r.reason)}</span></div></div>`).join("")}</div>` : '<p class="muted">No payment changes yet.</p>'}`, { wide: true });
}
// Reprint KOT: needs the admin PIN (set by the owner in ⚙ Bill settings). Every reprint is logged.
async function reprintKot(x) {
  let st = { set: false, admin: false }; try { st = await q(sb.rpc("pos_pin_status", { p_business: BID() })); } catch {}
  if (!st.set && !st.admin) return toast("No admin PIN yet. Ask the owner to set one in ⚙ Bill settings.", "error");
  const opts = [["all", `All KOTs (${x.orders.length})`], ...x.orders.map((o) => [o.id, `KOT ${o.order_no} · ${o.order_items.reduce((t, i) => t + +i.qty, 0)} items`])];
  formModal({ title: `Reprint KOT · ${x.label}`, submitLabel: "🖨️ Reprint", values: { which: x.orders.length > 1 ? "all" : x.orders[0].id },
    fields: [...(x.orders.length > 1 ? [{ key: "which", label: "Which KOT", type: "select", options: opts }] : []),
      ...(st.set ? [{ key: "pin", label: "Admin PIN", type: "password", required: true, placeholder: "••••", help: "Ask the owner or manager to enter it." }] : [])],
    onSave: async (v) => {
      const list = v.which === "all" || !v.which ? x.orders : x.orders.filter((o) => o.id === v.which);
      const ok = await q(sb.rpc("pos_reprint_ok", { p_business: BID(), p_pin: String(v.pin || "").trim(), p_what: "kot", p_ref: `${x.label}: ${list.map((o) => o.order_no).join(", ")}` }));
      if (!ok) throw new Error("Wrong PIN");
      for (const o of list) await printKot({ order_no: o.order_no, label: x.label }, o.order_items.map((i) => ({ name: i.name, qty: +i.qty, note: i.note })), x, "REPRINT");
      toast(`KOT reprinted${list.length > 1 ? ` (${list.length})` : ""}`); } });
}
// Shift a running table to another table (onto a running table = merge). Prints a header-only KOT slip for each KOT
// with the new table number, the same size as the KOT top, to stick over the old KOT; the items on it stay as they are.
function shiftTable(x) {
  const running = (t) => groups().get("t:" + t.id);
  formModal({ title: `Shift ${x.label} to`, submitLabel: "⇄ Shift table", values: { slip: true },
    fields: [{ key: "to", label: "New table", type: "select", options: P.d.tables.filter((t) => t.id !== x.table_id).map((t) => [t.id, `${t.section ? t.section + " · " : ""}${t.label}${running(t) ? " (running: orders join it)" : ""}`]) },
      { key: "slip", label: "Print table-change slip for each KOT (stick it over the old KOT's top)", type: "checkbox", full: true }],
    onSave: async (v) => { const from = x.label, kots = x.orders.map((o) => o.order_no).filter(Boolean), car = carOf(x);
      const r = await q(sb.rpc("pos_move", { p_business: BID(), p_from: x.table_id, p_to: v.to }));
      custMove("t:" + x.table_id, "t:" + v.to);
      if (v.slip && kots.length) printShiftSlips(kots, r.to, from, car, x);
      toast(`⇄ ${from} shifted to ${r.to}${v.slip && kots.length ? ` · ${kots.length} slip${kots.length > 1 ? "s" : ""} printed` : ""}`); P.view = "tables"; P.x = null; await reload(); } });
}
function printShiftSlips(kots, to, from, car, x) {
  const heads = kots.map((no) => kotHead(no, to, x || { kind: "dine_in" }, car, `Shifted from ${from}`));
  const lines = heads.flatMap((h, i) => [...h.lines, ...(i < heads.length - 1 ? [{ text: " " }, { text: " " }] : [])]);
  return tryPrint(lines, () => printHTML(`<div class="k">${KOT_CSS}${heads.map((h, i) => `<div style="${i ? "page-break-before:always;margin-top:6mm" : ""}">${h.html}</div>`).join("")}</div>`, `Table ${from} → ${to}`), "kot");
}
// KOT layout (like the outlet's Petpooja KOT): date, KOT - n, Dine In, Table No, Biller, No. | Qty. | Item | Special Note, total qty
const kotDate = (d = new Date()) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(2)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const kotKind = (x) => (x?.channel ? APPS[x.channel] : x?.kind === "takeaway" ? "Takeaway" : x?.kind === "delivery" ? "Delivery" : "Dine In");
function kotHead(no, label, x, car, extra) {
  const tbl = x?.kind === "dine_in" || !x?.kind ? `Table No: ${label}` : label;
  return { lines: [{ text: kotDate(), center: true }, { text: `KOT - ${no}`, center: true }, { text: kotKind(x), bold: true, center: true }, { text: tbl, bold: true, big: true, center: true },
      ...(car ? [{ text: `Car No: ${car}`, bold: true, center: true }] : []), ...(extra ? [{ text: extra, center: true }] : []), { rule: true }],
    html: `<div class="c" style="font-size:15px">${kotDate()}</div><div class="c" style="font-size:15px">KOT - ${esc(String(no))}</div><div class="c b" style="font-size:16px">${kotKind(x)}</div><div class="c b" style="font-size:20px">${esc(tbl)}</div>${car ? `<div class="c b">Car No: ${esc(car)}</div>` : ""}${extra ? `<div class="c">${esc(extra)}</div>` : ""}<hr>` };
}
const KOT_CSS = `<style>.k{font-family:Arial,Helvetica,sans-serif;width:72mm;font-size:13px;color:#000}.k .c{text-align:center}.k .b{font-weight:700}.k hr{border:0;border-top:2px dotted #000;margin:5px 0}.k table{width:100%;border-collapse:collapse}.k td{vertical-align:top;padding:2px 0;font-size:14px}.k td+td{padding-left:6px}</style>`;
function printKot(r, cart, x, mark) {
  const car = carOf(x), W = +printerCfg().width || 32, biller = P.cashier || "", h = kotHead(r.order_no, r.label, x, car, mark === "REPRINT" ? "** REPRINT **" : ""), tq = cart.reduce((t, c) => t + +c.qty, 0);
  const cn = 4, cq = 5, cs = W >= 48 ? 12 : 8, ci = W - cn - cq - cs;
  const pad = (t, n, right) => { t = String(t); return t.length > n ? t.slice(0, n) : right ? t.padStart(n) : t.padEnd(n); };
  const wrapI = (t) => { const out = []; let cur = ""; for (const w of String(t).split(" ")) { if ((cur + " " + w).trim().length > ci - 1) { if (cur) out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); } out.push(cur); return out; };
  const rows = cart.map((c, k) => { const it = wrapI(c.name), nt = c.note ? String(c.note) : "--";
    return it.map((t, n) => (n === 0 ? pad(k + 1, cn) + pad(c.qty, cq) + pad(t, ci) + pad(nt, cs) : " ".repeat(cn + cq) + pad(t, ci) + (n === 1 && nt.length > cs ? pad(nt.slice(cs), cs) : ""))).join("\n"); });
  const lines = [...h.lines, { text: `Biller: ${biller}` }, { rule: true }, { raw: pad("No.", cn) + pad("Qty.", cq) + pad("Item", ci) + pad("Special Note", cs) },
    ...rows.map((t) => ({ raw: t, bold: true })), { rule: true }, { raw: " ".repeat(cn) + pad(tq, cq) }];
  const html = `<div class="k">${KOT_CSS}${h.html}<div>Biller: ${esc(biller)}</div><hr>
    <table><tr><td>No.</td><td>Qty.</td><td>Item</td><td>Special Note</td></tr>${cart.map((c, k) => `<tr><td>${k + 1}</td><td>${c.qty}</td><td><b style="font-size:15px">${esc(c.name)}</b></td><td>${c.note ? esc(c.note) : "--"}</td></tr>`).join("")}</table><hr>
    <table><tr><td style="width:4ch"></td><td>${tq}</td><td></td></tr></table></div>`;
  return tryPrint(lines, () => printHTML(html, `KOT ${r.order_no}`), "kot");
}

// ---------- sizes & add-ons ----------
// o = [[group, choice]…]; the database prices it again when the KOT is sent
function addLine(m, o, qty) {
  const key = m.id + JSON.stringify(o), c = P.cart.find((y) => y.key === key && !y.note);
  let price = +m.price, label = "";
  o.forEach(([g, ci]) => { const ch = m.options[g]?.c?.[ci]; if (ch) { price += +ch.p || 0; label += (label ? ", " : "") + ch.n; } });
  if (c) c.qty += qty; else P.cart.push({ key, item_id: m.id, name: m.name + (label ? ` (${label})` : ""), price, qty, note: "", o });
  P.settle = null; drawCart(); drawItems();
}
function optPicker(m) {
  const sel = m.options.map((g) => (+g.min >= 1 && +g.max === 1 ? [0] : []));
  const md = openModal(`<div class="modal-head"><h2>${esc(m.name)}</h2><button class="btn ghost" data-close>Close</button></div><div id="op-body"></div>
    <div class="modal-foot" style="justify-content:space-between"><span class="pos-qty"><button type="button" id="op-dec" aria-label="One less">−</button><b class="num" id="op-q">1</b><button type="button" id="op-inc" aria-label="One more">+</button></span>
    <button class="btn primary" id="op-add">Add</button></div>`);
  let qty = 1;
  const draw2 = () => {
    let price = +m.price; sel.forEach((cs, g) => cs.forEach((ci) => (price += +m.options[g].c[ci].p || 0)));
    md.querySelector("#op-body").innerHTML = m.options.map((g, gi) => `<div class="field" style="margin-bottom:12px"><label>${esc(g.n)} <span class="muted small">${+g.min >= 1 ? (+g.max === 1 ? "choose 1" : `choose ${g.min}–${g.max}`) : +g.max > 1 ? `optional, up to ${g.max}` : "optional"}</span></label>
      <div class="chips">${g.c.map((c, ci) => `<button type="button" class="chip" data-g="${gi}" data-c="${ci}" aria-pressed="${sel[gi].includes(ci)}">${esc(c.n)}${+c.p ? ` <span class="muted">+${inr(c.p)}</span>` : ""}</button>`).join("")}</div></div>`).join("");
    md.querySelector("#op-q").textContent = qty; md.querySelector("#op-add").textContent = `Add ${qty} · ${inr(price * qty)}`;
  };
  md.addEventListener("click", (e) => {
    const c = e.target.closest("[data-g]");
    if (c) { const gi = +c.dataset.g, ci = +c.dataset.c, g = m.options[gi], cur = sel[gi];
      if (+g.max === 1) sel[gi] = cur[0] === ci && +g.min < 1 ? [] : [ci];
      else if (cur.includes(ci)) cur.splice(cur.indexOf(ci), 1); else if (cur.length < +g.max) cur.push(ci); else toast(`Up to ${g.max} in ${g.n}`, "error");
      draw2(); }
    if (e.target.id === "op-inc") { qty = Math.min(99, qty + 1); draw2(); }
    if (e.target.id === "op-dec") { qty = Math.max(1, qty - 1); draw2(); }
    if (e.target.id === "op-add") { const bad = m.options.find((g, gi) => sel[gi].length < (+g.min || 0)); if (bad) return toast(`Choose ${bad.n.toLowerCase()}`, "error");
      closeModal(); addLine(m, sel.flatMap((cs, gi) => cs.map((ci) => [gi, ci])), qty); }
  });
  draw2();
}
const CANCEL_WHY = ["Customer changed mind", "Ordered by mistake", "Out of stock", "Taking too long", "Quality issue"];
function cancelForm(line) {
  if (String(line.id || "").startsWith("off:")) return toast("This item was saved offline. Cancel it after it syncs.", "error");
  formModal({ title: `Cancel ${line.name}`, submitLabel: "Cancel item", values: { qty: line.qty, why: CANCEL_WHY[0], other: "" },
    fields: [...(line.qty > 1 ? [{ key: "qty", label: `How many (of ${line.qty})`, type: "number", min: 1, max: line.qty }] : []),
      { key: "why", label: "Why", type: "select", options: [...CANCEL_WHY.map((w) => [w, w]), ["other", "Other…"]] }, { key: "other", label: "Other reason", placeholder: "Only if you picked Other" }],
    onSave: async (v) => { const why = v.why === "other" ? (v.other || "").trim() : v.why; if (why.length < 2) throw new Error("Say why it is cancelled");
      await q(sb.rpc("pos_remove_item", { p_item: line.id, p_qty: +v.qty || line.qty, p_reason: why })); await refreshOpen(); toast("Cancelled · shows in the day report"); } });
}

// ---------- bill ----------
// e-bill: the bill as a WhatsApp message to the customer (opens WhatsApp with it typed in; staff press send)
function ebill(b) {
  const biz = ctx().D.biz, ph = String(b.customer_phone || "").replace(/\D/g, "");
  const lines = (b.items || []).map((i) => `${i.qty} x ${i.name}  ${inr(i.amount ?? i.qty * i.price)}`).join("\n");
  const txt = `*${biz.name}*\nBill ${b.bill_no} · ${new Date(b.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}\n\n${lines}\n\n${+b.discount ? `Discount −${inr(b.discount)}\n` : ""}${+b.tax ? `GST ${inr(b.tax)}\n` : ""}*Total ${inr(b.total)}*${+b.due > 0 ? `\nDue ${inr(b.due)}` : "\nPaid ✓"}\n\n${P.d.settings.bill_footer || "Thank you! Visit again."}`;
  window.open(`https://wa.me/${ph.length === 10 ? "91" + ph : ph}?text=${encodeURIComponent(txt)}`, "_blank");
}
// Bill layout (like Petpooja): logo, name, WELCOME, customer, date / table, cashier / bill no, token, numbered item table, totals, THANK YOU
async function cashierName() {
  if (P.cashier) return P.cashier;
  try { const u = (await sb.auth.getUser()).data.user; P.cashier = u?.user_metadata?.full_name || u?.user_metadata?.name || (u?.email || "").split("@")[0] || ""; } catch { P.cashier = ""; }
  return P.cashier;
}
async function printBill(b) {
  const qr = "__qr" in b ? b.__qr : !b.channel && !b.nc && +b.due > 0 ? await billQr(b.due, "Bill " + b.bill_no) : null;
  const st = P.d.settings, biz = ctx().D.biz, W = +printerCfg().width || 32, cashier = await cashierName();
  const BB = billBrands(b.items), incl = !!st.gst_inclusive && Math.abs(+b.subtotal - +b.discount + +b.service + +b.round_off - +b.total) < 0.05;
  const head = BB.length ? BB.map((x) => x.name).join(" | ") : biz.name, logos = BB.filter((x) => x.logo_url).map((x) => x.logo_url);
  if (!logos.length && biz.logo_url) logos.push(biz.logo_url);
  const d = new Date(b.created_at), dt = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(2)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const kind = b.channel ? APPS[b.channel] : b.kind === "takeaway" ? "Takeaway" : b.kind === "delivery" ? "Delivery" : "Dine In";
  const N = (n) => (+n).toFixed(2), items = b.items || [], tq = items.reduce((t, l) => t + +l.qty, 0);
  const disc = +b.discount - +(b.points_value || 0) - +(b.reward_value || 0), dpct = +b.subtotal ? Math.round((disc / +b.subtotal) * 1000) / 10 : 0;
  // money rows shared by both layouts: [label, value, bold]
  const money = [["Sub Total", N(b.subtotal)],
    ...(disc > 0 ? [[b.nc ? "Complimentary" : `Discount${dpct && Number.isInteger(dpct) ? " " + dpct + "%" : ""}`, `(${N(disc)})`]] : []),
    ...(+b.reward_value ? [["Loyalty: " + String(b.reward_label || "").replace(/^Loyalty /, ""), `(${N(b.reward_value)})`]] : []),
    ...(+b.points_value ? [[`Points (${b.points_used})`, `(${N(b.points_value)})`]] : []),
    ...(+b.service ? [["Service charge", N(b.service)]] : []),
    ...(+b.tax ? [...(incl ? [["Taxable value", N(+b.total - +b.round_off - +b.tax)]] : []), [`CGST ${+b.tax_rate / 2}%${incl ? " (incl.)" : ""}`, N(b.tax / 2)], [`SGST ${+b.tax_rate / 2}%${incl ? " (incl.)" : ""}`, N(b.tax / 2)]] : []),
    ...(Math.abs(+b.round_off) >= 0.01 ? [["Round off", N(b.round_off)]] : [])];
  const pays = [...(b.payments || []).map((p) => [`Paid by ${p.mode.toUpperCase()}`, N(p.amount)]), ...(+b.due > 0 ? [["DUE", N(b.due), true]] : [])];
  // ---- thermal printer text (columns) ----
  const pad = (t, n, right) => { t = String(t); return t.length > n ? t.slice(0, n) : right ? t.padStart(n) : t.padEnd(n); };
  const cq = 4, cp = W >= 48 ? 9 : 7, ca = W >= 48 ? 10 : 8, cn = W - cq - cp - ca;
  const row = (no, name, q, pr, am) => { const nm = (no ? `${no} ` : "   ") + name, words = nm.split(" "), out = []; let cur = "";
    for (const w of words) { if ((cur + " " + w).trim().length > cn - 1) { out.push(cur); cur = "   " + w; } else cur = (cur + " " + w).replace(/^ /, ""); } out.push(cur);
    return out.map((t, k) => k === 0 ? pad(t, cn) + pad(q, cq, 1) + pad(pr, cp, 1) + pad(am, ca, 1) : t).join("\n"); };
  const ras = logos.length && ["bluetooth", "usb"].includes(printerCfg().mode) ? await logoRaster(logos[0], W) : null;
  const lines = [...(ras ? [{ raster: ras }] : []), { text: head, big: !ras, bold: true, center: true }, ...(BB.length === 1 && BB[0].tagline ? [{ text: BB[0].tagline, center: true }] : []), ...(st.gstin ? [{ text: "GSTIN " + st.gstin, center: true }] : []),
    { text: (st.bill_header || "WELCOME").toUpperCase(), bold: true, center: true }, { rule: true },
    { text: `Name: ${b.customer_name || ""}${b.customer_phone ? " " + b.customer_phone.slice(-10) : ""}` }, { rule: true },
    { left: `Date: ${dt}`, right: `${kind}: ${b.table_label || ""}`, bold: false }, { left: cashier ? `Cashier: ${cashier}` : "", right: `Bill No.: ${b.bill_no}` },
    ...(b.token ? [{ text: `Token No.: ${b.token}`, bold: true }] : []), ...(b.vehicle_no ? [{ text: `Car No.: ${b.vehicle_no}`, bold: true }] : []), ...(b.nc ? [{ text: "COMPLIMENTARY: " + (b.nc_reason || ""), bold: true }] : []), { rule: true },
    { raw: pad("No.Item", cn) + pad("Qty.", cq, 1) + pad("Price", cp, 1) + pad("Amount", ca, 1) }, { rule: true },
    { raw: items.map((l, k) => row(k + 1, l.name, +l.qty, N(l.price ?? l.amount / l.qty), N(l.amount))).join("\n") }, { rule: true },
    { text: `Total Qty: ${tq}` }, ...money.map(([l, v]) => ({ left: l, right: v })), { rule: true },
    { left: "Grand Total", right: "Rs." + N(Math.round(b.total)), bold: true }, { rule: true }, ...pays.map(([l, v, bo]) => ({ left: l, right: v, bold: !!bo })),
    ...(+b.points_earned ? [{ text: `You earned ${b.points_earned} points. Balance ${b.points_after}.`, center: true }] : []), ...(b.channel ? [{ text: `${APPS[b.channel]} order ${b.channel_ref || ""}. GST paid by ${APPS[b.channel]}.`, center: true }] : []), ...(qr ? qr.lines : []),
    { text: st.bill_footer || "THANK YOU", bold: true, center: true }];
  // ---- normal print window (HTML) ----
  const tr = (cells, b2) => `<tr${b2 ? ' style="font-weight:700"' : ""}>${cells.map(([v, r, sp]) => `<td${r ? ' style="text-align:right"' : ""}${sp ? ` colspan="${sp}"` : ""}>${v}</td>`).join("")}</tr>`;
  const html = `<div class="bl"><style>.bl{font-family:Arial,Helvetica,sans-serif;width:72mm;font-size:12.5px;color:#000}.bl .c{text-align:center}.bl hr{border:0;border-top:1.5px solid #000;margin:5px 0}.bl table{width:100%;border-collapse:collapse}.bl td{padding:1px 0;vertical-align:top}.bl td+td{padding-left:7px;white-space:nowrap}.bl .g{display:flex;justify-content:space-between;font-weight:800;font-size:16px}.bl .m{display:grid;grid-template-columns:1fr 1fr;gap:1px 6px}.bl .m span:nth-child(even){text-align:right}</style>
    <div class="c">${logos.length ? `<div>${logos.map((u) => `<img src="${esc(u)}" alt="" style="max-height:30mm;max-width:${logos.length > 1 ? 32 : 60}mm;object-fit:contain;filter:grayscale(1) contrast(1.6)">`).join(" ")}</div>` : ""}
      <div style="font-weight:800;font-size:16px;margin-top:4px">${esc(head)}</div>${BB.length === 1 && BB[0].tagline ? `<div>${esc(BB[0].tagline)}</div>` : ""}${st.gstin ? `<div>GSTIN ${esc(st.gstin)}</div>` : ""}
      <div style="font-weight:700;margin-top:3px;letter-spacing:.06em">${esc((st.bill_header || "WELCOME").toUpperCase())}</div></div><hr>
    <div>Name: ${esc(b.customer_name || "")}${b.customer_phone ? " " + esc(b.customer_phone.slice(-10)) : ""}</div><hr>
    <div class="m"><span>Date: ${dt}</span><span style="font-weight:700;text-align:left">${kind}: ${esc(b.table_label || "")}</span><span>${cashier ? `Cashier: ${esc(cashier)}` : ""}</span><span style="text-align:left">Bill No.: ${b.bill_no}</span>
      ${b.token ? `<span style="font-weight:700">Token No.: ${b.token}</span><span></span>` : ""}${b.vehicle_no ? `<span style="font-weight:700">Car No.: ${esc(b.vehicle_no)}</span><span></span>` : ""}</div>
    ${b.nc ? `<div style="font-weight:700">COMPLIMENTARY: ${esc(b.nc_reason || "")}</div>` : ""}<hr>
    <table><tr style="border-bottom:1.5px solid #000"><td>No.Item</td><td style="text-align:right">Qty.</td><td style="text-align:right">Price</td><td style="text-align:right">Amount</td></tr>
      ${items.map((l, k) => tr([[`${k + 1}&nbsp; ${esc(l.name)}`], [+l.qty, 1], [N(l.price ?? l.amount / l.qty), 1], [N(l.amount), 1]])).join("")}</table><hr>
    <table>${tr([[`Total Qty: ${tq}`, 1], ["Sub Total", 1], [N(b.subtotal), 1]])}${money.slice(1).map(([l, v]) => tr([["", 1], [esc(l), 1], [v, 1]])).join("")}</table><hr>
    <div class="g"><span>Grand Total</span><span>₹ ${N(Math.round(b.total))}</span></div><hr>
    ${pays.length ? `<table>${pays.map(([l, v, bo]) => tr([[esc(l)], [v, 1]], bo)).join("")}</table>` : ""}
    ${+b.points_earned ? `<div class="c">You earned ${b.points_earned} points. Balance ${b.points_after}.</div>` : ""}${b.channel ? `<div class="c">${APPS[b.channel]} order ${esc(b.channel_ref || "")}. GST paid by ${APPS[b.channel]}.</div>` : ""}${qr ? qr.html : ""}
    <div class="c" style="font-weight:800;letter-spacing:.06em;margin-top:4px">${esc(st.bill_footer || "THANK YOU")}</div></div>`;
  return tryPrint(lines, () => printHTML(html, `Bill ${b.bill_no}`), "bill");
}
// ---------- split a table's bill ----------
function splitForm(x) {
  const lines = sentLines(x), pick = Object.fromEntries(lines.map((l) => [l.id, 0]));
  const md = openModal(`<div class="modal-head"><h2>Split ${esc(x.label)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">Pick what goes on the first bill. The rest stays on ${esc(x.label)} for the next bill.</p><div class="list" id="sp-l"></div>
    <div class="modal-foot" style="justify-content:space-between"><b class="num" id="sp-t"></b><button class="btn primary" id="sp-go">Bill these</button></div>`, { wide: true });
  const draw2 = () => { md.querySelector("#sp-l").innerHTML = lines.map((l) => `<div class="item"><div class="grow"><b>${esc(l.name)}</b><span class="muted small">${l.qty} on the table · ${inr2(l.price)} each</span></div>
      <span class="pos-qty"><button type="button" data-sd="${l.id}" aria-label="One less">−</button><b class="num">${pick[l.id]}</b><button type="button" data-si="${l.id}" aria-label="One more">+</button></span><button type="button" class="btn sm ghost" data-sa="${l.id}">All</button></div>`).join("");
    const t = calc(lines.filter((l) => pick[l.id]).map((l) => ({ ...l, qty: pick[l.id] }))).total; md.querySelector("#sp-t").textContent = `First bill ${inr(t)}`; };
  md.addEventListener("click", async (e) => {
    const i = e.target.closest("[data-si]"), d = e.target.closest("[data-sd]"), a = e.target.closest("[data-sa]");
    if (i) { const l = lines.find((y) => y.id === i.dataset.si); pick[l.id] = Math.min(l.qty, pick[l.id] + 1); draw2(); }
    if (d) { pick[d.dataset.sd] = Math.max(0, pick[d.dataset.sd] - 1); draw2(); }
    if (a) { const l = lines.find((y) => y.id === a.dataset.sa); pick[l.id] = pick[l.id] === l.qty ? 0 : l.qty; draw2(); }
    if (e.target.id === "sp-go") { const items = Object.entries(pick).filter(([, n]) => n > 0).map(([id, qty]) => ({ id, qty }));
      if (!items.length) return toast("Pick at least one item", "error");
      if (items.length === lines.length && items.every((it) => lines.find((l) => l.id === it.id).qty === it.qty)) return toast("That's everything. Just tap Bill instead.", "error");
      e.target.disabled = true;
      try { const r = await q(sb.rpc("pos_split", { p_business: BID(), p_table: x.table_id, p_items: items })); closeModal(); await load();
        const g = groups().get("r:" + r.ref); P.x = g; P.view = "order"; P.cart = []; P.settle = newSettle(); draw(); toast(`${r.label}: bill it now`);
      } catch (err) { toast(err.message, "error"); e.target.disabled = false; } }
  });
  draw2();
}
// UPI QR (exact amount) to print on a bill, when "Print the QR on bills" is on and a QR's rules allow the amount
async function billQr(amount, note) {
  if (!P.d.settings.bill_qr || !(+amount > 0)) return null;
  const qr = await pickQr(BID(), amount); if (!qr) return null;
  const uri = upiFor(qr, amount, note), img = qrDataUrl(uri, 180);
  return { id: qr.id, lines: [{ rule: true }, { text: `Scan to pay Rs.${(+amount).toFixed(2)}`, bold: true, center: true }, { qr: uri }, { text: qr.payee || qr.vpa, center: true }],
    html: `<hr><div style="text-align:center"><b>Scan to pay ${inr2(amount)}</b><br>${img ? `<img src="${img}" width="150" height="150" alt="UPI QR">` : ""}<br>${esc(qr.payee || qr.vpa)}</div>` };
}
// pre-bill for the customer to check (not paid yet)
// bill for a running table before payment (table turns green): same layout as the final bill, marked not paid
async function printCheck(x) {
  const st = P.d.settings, lines = sentLines(x), c = calc(lines);
  const merged = Object.values(lines.reduce((m, l) => { const k = l.name + "|" + l.price; m[k] = m[k] ? { ...m[k], qty: m[k].qty + l.qty } : { ...l }; return m; }, {}));
  const qr = await billQr(c.total, "Bill " + x.label); if (qr) x.qr = qr.id;
  const cu = x.orders.find((o) => o.customer_name || o.customer_phone) || {};
  return printBill({ __qr: qr, bill_no: "Not paid", table_label: x.label, kind: x.kind, channel: null, created_at: new Date().toISOString(),
    customer_name: cu.customer_name || custGet().name || "", customer_phone: cu.customer_phone || "", vehicle_no: carOf(x) || x.orders.find((o) => o.vehicle_no)?.vehicle_no || "", token: x.orders[0]?.order_no,
    items: merged.map((l) => ({ name: l.name, qty: l.qty, price: l.price, amount: l.qty * l.price })), subtotal: c.sub, discount: c.disc || 0, service: c.serv, tax: c.tax, tax_rate: +st.gst_rate || 0,
    round_off: c.round, total: c.total, payments: [], due: c.total });
}

// ---------- restaurant open / closed (QR menu ordering + online store) ----------
const isOpen = () => P.d.settings.ordering_on !== false && (!P.d.fd || P.d.fd.accepting !== false);
async function toggleOpen() {
  const on = !isOpen();
  if (!on && !(await confirmBox("Close the restaurant for orders?", "Customers can't order from the table QR menu or your online store until you open again. Staff can still bill here.", "Close for orders", { danger: true }))) return;
  await q(sb.from("menu_settings").upsert({ business_id: BID(), ordering_on: on, updated_at: new Date().toISOString() }));
  P.d.settings.ordering_on = on;
  if (P.d.fd) { await q(sb.rpc("fd_settings_save", { p_business: BID(), p: { accepting: on } })).catch(() => null); P.d.fd.accepting = on; }
  toast(on ? "Open: taking orders again" : "Closed for QR and online orders"); draw();
}

// ---------- live order alerts: QR / online orders ring, and a print-station device prints their KOT by itself ----------
const station = () => { try { return localStorage.getItem("bgp_pos_station") === "1"; } catch { return false; } };
function chime() { try { const c = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.22, 0.44].forEach((t, i) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = [880, 1175, 1397][i]; g.gain.setValueAtTime(0.25, c.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + t + 0.2); o.connect(g).connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.22); }); } catch {} }
function liveAlerts() {
  const ext = P.d.open.filter((o) => o.source && o.source !== "pos" && o.status === "new");
  if (!P.seen) { P.seen = new Set([...P.d.open, ...P.d.awaiting].map((o) => o.id)); return; }
  const freshPay = P.d.awaiting.filter((o) => !P.seen.has(o.id)); P.d.awaiting.forEach((o) => P.seen.add(o.id));
  if (freshPay.length) { chime(); freshPay.forEach((o) => toast(`💰 QR order #${o.order_no} · ${o.table_label || "Counter"} · waiting for UPI ${inr(o.pay_due || o.total)}. Tap Paid ✓ when the money comes in.`)); }
  const fresh = ext.filter((o) => !P.seen.has(o.id)); P.d.open.forEach((o) => P.seen.add(o.id));
  if (!fresh.length) return;
  chime();
  fresh.forEach((o) => {
    toast(`🔔 New ${o.source === "online" ? "online" : "QR"} order #${o.order_no} · ${o.table_label || (o.kind === "dine_in" ? "Counter" : o.kind)} · ${o.order_items.reduce((t, i) => t + +i.qty, 0)} items`);
    if (station() && !o.printed_at) { const lines = o.order_items.map((i) => ({ name: i.name, qty: +i.qty, note: i.note || "" }));
      printKot({ order_no: o.order_no, label: o.table_label || "Counter" }, lines, { kind: o.kind || "dine_in" }); }
  });
}
// live updates: any change to this restaurant's orders or bills refreshes the POS within a second
function liveSubscribe() {
  if (!sb.channel) return;
  if (P.chan && P.chanBid === BID()) return;
  if (P.chan) { try { sb.removeChannel(P.chan); } catch {} P.chan = null; }
  P.chanBid = BID();
  let t = null; const kick = () => { clearTimeout(t); t = setTimeout(async () => {
    if (!A.isRoute("pos") || oq().length || P.offline) return;
    try { await load(); } catch { return; }
    if (P.view === "order" && P.x) { const nx = groups().get(P.x.key); if (nx && !P.settle && !typing()) { P.x = nx; drawCart(); drawItems(); } }
    else if (!document.querySelector(".modal") && P.view !== "report" && P.view !== "reports") draw();
  }, 700); };
  P.chan = sb.channel("pos-" + BID())
    .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `business_id=eq.${BID()}` }, kick)
    .on("postgres_changes", { event: "*", schema: "public", table: "pos_bills", filter: `business_id=eq.${BID()}` }, kick)
    .subscribe((st) => { P.live = st === "SUBSCRIBED"; const d = $("#pos-live"); if (d) d.hidden = !P.live; });
}

// ---------- reports: item summary, sale summary, category summary, order report ----------
const REPS = [["items", "Item summary"], ["sales", "Sale summary"], ["cats", "Category summary"], ["orders", "Order report"]];
function csv(name, head, rows) {
  const cell = (v) => { const x = String(v ?? ""); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const blob = new Blob(["\ufeff" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function drawReports() {
  const el = $("#pos-reps"); if (!el) return;
  const t = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); P.repFrom = P.repFrom || t; P.repTo = P.repTo || t; P.repTab = P.repTab || "items";
  const fromIso = new Date(P.repFrom + "T00:00:00+05:30").toISOString(), toIso = new Date(new Date(P.repTo + "T00:00:00+05:30").getTime() + 864e5).toISOString();
  let r, bills;
  try { [r, bills] = await Promise.all([q(sb.rpc("pos_day_report", { p_business: BID(), p_from: P.repFrom, p_to: P.repTo })),
    q(sb.from("pos_bills").select("bill_no,created_at,table_label,kind,customer_name,customer_phone,items,subtotal,discount,service,tax,round_off,total,paid,due,payments,status,channel").eq("business_id", BID()).gte("created_at", fromIso).lt("created_at", toIso).order("created_at").limit(5000))
      .catch(() => q(sb.from("pos_bills").select("bill_no,created_at,table_label,kind,customer_name,customer_phone,items,subtotal,discount,service,tax,round_off,total,paid,due,payments,status").eq("business_id", BID()).gte("created_at", fromIso).lt("created_at", toIso).order("created_at").limit(5000)))]); }
  catch (e) { el.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const live = bills.filter((b) => b.status !== "void"), day = (iso) => new Date(new Date(iso).getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
  const pay = (b, m) => (b.payments || []).filter((p) => p.mode === m).reduce((t, p) => t + +p.amount, 0);
  const KIND = { dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" };
  const th = (cols) => `<thead><tr>${cols.map(([l, n]) => `<th${n ? ' style="text-align:right"' : ""}>${l}</th>`).join("")}</tr></thead>`;
  const td = (v, n) => `<td${n ? ' class="num" style="text-align:right"' : ""}>${v}</td>`;
  let body = "", exp = null;
  if (P.repTab === "items") {
    const tq = r.items.reduce((a, x) => a + +x.qty, 0), ta = r.items.reduce((a, x) => a + +x.amount, 0);
    body = `<table>${th([["Item"], ["Category"], ["Qty", 1], ["Sales", 1], ["Share", 1]])}<tbody>${r.items.map((x) => `<tr>${td(esc(x.name))}${td(esc(x.cat))}${td(+x.qty, 1)}${td(inr2(x.amount), 1)}${td(ta ? Math.round((x.amount / ta) * 1000) / 10 + "%" : "", 1)}</tr>`).join("")}</tbody><tfoot><tr><th>Total</th><th></th><th style="text-align:right">${tq}</th><th style="text-align:right">${inr2(ta)}</th><th></th></tr></tfoot></table>`;
    exp = () => csv(`item-summary-${P.repFrom}-${P.repTo}.csv`, ["Item", "Category", "Qty", "Sales"], r.items.map((x) => [x.name, x.cat, +x.qty, (+x.amount).toFixed(2)]));
  } else if (P.repTab === "cats") {
    const ta = r.cats.reduce((a, x) => a + +x.amount, 0);
    body = `<table>${th([["Category"], ["Qty", 1], ["Sales", 1], ["Share", 1]])}<tbody>${r.cats.map((x) => `<tr>${td(esc(x.cat))}${td(+x.qty, 1)}${td(inr2(x.amount), 1)}${td(ta ? Math.round((x.amount / ta) * 1000) / 10 + "%" : "", 1)}</tr>`).join("")}</tbody><tfoot><tr><th>Total</th><th style="text-align:right">${r.cats.reduce((a, x) => a + +x.qty, 0)}</th><th style="text-align:right">${inr2(ta)}</th><th></th></tr></tfoot></table>`;
    exp = () => csv(`category-summary-${P.repFrom}-${P.repTo}.csv`, ["Category", "Qty", "Sales"], r.cats.map((x) => [x.cat, +x.qty, (+x.amount).toFixed(2)]));
  } else if (P.repTab === "sales") {
    const days = {}; live.forEach((b) => { const d = (days[day(b.created_at)] ||= { bills: 0, sub: 0, disc: 0, serv: 0, tax: 0, total: 0, cash: 0, upi: 0, card: 0, other: 0, due: 0 });
      d.bills++; d.sub += +b.subtotal; d.disc += +b.discount; d.serv += +b.service; d.tax += +b.tax; d.total += +b.total; d.cash += pay(b, "cash"); d.upi += pay(b, "upi"); d.card += pay(b, "card"); d.due += +b.due; d.other += +b.paid - pay(b, "cash") - pay(b, "upi") - pay(b, "card"); });
    const keys = Object.keys(days).sort(), sum = (k) => keys.reduce((a, d) => a + days[d][k], 0);
    const cols = [["Date"], ["Bills", 1], ["Items total", 1], ["Discount", 1], ["Service", 1], ["CGST", 1], ["SGST", 1], ["Net sales", 1], ["Cash", 1], ["UPI", 1], ["Card", 1], ["Other", 1], ["Unpaid", 1]];
    const line = (lab, g) => [lab, g("bills"), inr2(g("sub")), inr2(g("disc")), inr2(g("serv")), inr2(g("tax") / 2), inr2(g("tax") / 2), inr2(g("total")), inr2(g("cash")), inr2(g("upi")), inr2(g("card")), inr2(g("other")), inr2(g("due"))];
    body = `<table>${th(cols)}<tbody>${keys.map((d) => `<tr>${line(new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }), (k) => days[d][k]).map((v, i) => td(v, i > 0)).join("")}</tr>`).join("")}</tbody>
      <tfoot><tr>${line("Total", sum).map((v, i) => `<th${i ? ' style="text-align:right"' : ""}>${v}</th>`).join("")}</tr></tfoot></table>`;
    exp = () => csv(`sale-summary-${P.repFrom}-${P.repTo}.csv`, cols.map((c) => c[0]), keys.map((d) => [d, days[d].bills, ...["sub", "disc", "serv"].map((k) => days[d][k].toFixed(2)), (days[d].tax / 2).toFixed(2), (days[d].tax / 2).toFixed(2), ...["total", "cash", "upi", "card", "other", "due"].map((k) => days[d][k].toFixed(2))]));
  } else {
    const mode = (b) => b.status === "void" ? "Cancelled" : b.channel ? APPS[b.channel] || b.channel : (b.payments || []).map((p) => p.mode.toUpperCase()).join(" + ") || "Unpaid";
    body = `<table>${th([["Bill"], ["Time"], ["Type"], ["Table / customer"], ["Items", 1], ["Discount", 1], ["GST", 1], ["Total", 1], ["Paid by"], ["Status"]])}<tbody>${bills.map((b) => `<tr${b.status === "void" ? ' style="opacity:.55"' : ""}>${td("#" + b.bill_no)}${td(new Date(b.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}${td(b.channel ? APPS[b.channel] : KIND[b.kind] || b.kind)}${td(esc(b.table_label || "") + (b.customer_name || b.customer_phone ? `<br><span class="small muted">${esc(b.customer_name || "")} ${esc(b.customer_phone || "")}</span>` : ""))}${td((b.items || []).reduce((a, i) => a + +i.qty, 0), 1)}${td(inr2(b.discount), 1)}${td(inr2(b.tax), 1)}${td(inr2(b.total), 1)}${td(esc(mode(b)))}${td(b.status === "paid" ? '<span class="pill ok">Paid</span>' : b.status === "void" ? '<span class="pill">Cancelled</span>' : `<span class="pill bad">Due ${inr(b.due)}</span>`)}</tr>`).join("") || '<tr><td colspan="10" class="muted">No bills in these dates.</td></tr>'}</tbody></table>`;
    exp = () => csv(`order-report-${P.repFrom}-${P.repTo}.csv`, ["Bill", "Date & time", "Type", "Table", "Customer", "Phone", "Items", "Items total", "Discount", "Service", "GST", "Round off", "Total", "Paid", "Due", "Paid by", "Status"],
      bills.map((b) => [b.bill_no, new Date(b.created_at).toLocaleString("en-IN"), b.channel ? APPS[b.channel] : KIND[b.kind] || b.kind, b.table_label, b.customer_name, b.customer_phone, (b.items || []).map((i) => `${i.qty} x ${i.name}`).join("; "), b.subtotal, b.discount, b.service, b.tax, b.round_off, b.total, b.paid, b.due, mode(b), b.status]));
  }
  el.innerHTML = `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><div class="seg">${REPS.map(([k, l]) => `<button data-p="rtab" data-id="${k}" aria-pressed="${P.repTab === k}">${l}</button>`).join("")}</div><span style="flex:1"></span>
      <label class="small">From <input type="date" id="rs-f" value="${P.repFrom}" max="${t}" style="width:auto"></label><label class="small">To <input type="date" id="rs-t" value="${P.repTo}" max="${t}" style="width:auto"></label>
      <button class="btn sm" data-p="rs-range" data-id="today">Today</button><button class="btn sm" data-p="rs-range" data-id="7">7 days</button><button class="btn sm" data-p="rs-range" data-id="month">This month</button><button class="btn sm primary" id="rs-csv">⬇ Excel (CSV)</button></div>
    <div class="grid g4" style="margin-bottom:12px">${A.kpi("Net sales", inr(r.net), `${r.bills} bills · avg ${inr(r.avg)}`)}${A.kpi("Items sold", r.items.reduce((a, x) => a + +x.qty, 0), `${r.items.length} different items`)}${A.kpi("GST", inr(r.tax), `CGST ${inr2(r.tax / 2)} · SGST ${inr2(r.tax / 2)}`)}${A.kpi("Discounts", inr(r.discount), r.due ? `unpaid ${inr(r.due)}` : "")}</div>
    <div class="card"><div class="table-wrap rep-tbl">${body}</div></div>`;
  $("#rs-csv").onclick = exp;
  $("#rs-f").onchange = (e) => { P.repFrom = e.target.value; if (P.repTo < P.repFrom) P.repTo = P.repFrom; drawReports(); };
  $("#rs-t").onchange = (e) => { P.repTo = e.target.value; if (P.repTo < P.repFrom) P.repFrom = P.repTo; drawReports(); };
}

// ---------- day-end report ----------
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
async function drawReport() {
  const el = $("#pos-rep"); if (!el) return;
  const t = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); P.repFrom = P.repFrom || t; P.repTo = P.repTo || t;
  let r, ch = null, qrs = []; try { [r, ch, qrs] = await Promise.all([q(sb.rpc("pos_day_report", { p_business: BID(), p_from: P.repFrom, p_to: P.repTo })), q(sb.rpc("pos_channel_report", { p_business: BID(), p_from: P.repFrom, p_to: P.repTo })).catch(() => null),
    q(sb.rpc("pos_qr_report", { p_business: BID(), p_from: P.repFrom, p_to: P.repTo })).catch(() => [])]); } catch (e) { el.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  P.rep = r; const bm = r.by_mode || {}, bk = r.by_kind || {}, mx = Math.max(1, ...r.hours.map((h) => +h.amount));
  const row = (a, b, strong) => `<div class="pos-rr${strong ? " g" : ""}"><span>${a}</span><span class="num">${b}</span></div>`;
  el.innerHTML = `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:14px"><label class="small">From <input type="date" id="rp-f" value="${P.repFrom}" max="${t}" style="width:auto"></label><label class="small">To <input type="date" id="rp-t" value="${P.repTo}" max="${t}" style="width:auto"></label>
      <button class="btn" data-p="rep-day" data-id="${t}">Today</button><span style="flex:1"></span><button class="btn" data-p="rep-print">🖨️ Print day close</button></div>
    <div class="grid g4" style="margin-bottom:14px">${A.kpi("Net sales", inr(r.net), `${r.bills} bill${r.bills === 1 ? "" : "s"} · avg ${inr(r.avg)}`)}${A.kpi("Discounts", inr(r.discount), r.points_value ? `incl. ${inr(r.points_value)} in points` : "")}
      ${A.kpi("GST collected", inr(r.tax), r.service ? `service charge ${inr(r.service)}` : "")}${A.kpi("Still unpaid", inr(r.due), r.covers_customers ? `${r.covers_customers} customer${r.covers_customers === 1 ? "" : "s"} saved` : "")}</div>
    <div class="grid g4" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr));align-items:start">
      <div class="card"><div class="card-head"><h2>Payments</h2></div>${row("Cash", inr2(bm.cash || 0))}${row("UPI", inr2(bm.upi || 0))}${row("Card", inr2(bm.card || 0))}${Object.keys(APPS).filter((k) => +bm[k]).map((k) => row(APPS[k], inr2(bm[k]))).join("")}${row("Unpaid", inr2(r.due))}${row("Total", inr2(r.net), true)}</div>
      <div class="card"><div class="card-head"><h2>Order types</h2></div>${[["dine_in", "Dine-in"], ["takeaway", "Takeaway"], ["delivery", "Delivery"]].map(([k, l]) => row(`${l} <span class="muted small">${plural(bk[k]?.bills || 0, "bill")}</span>`, inr2(bk[k]?.amount || 0))).join("")}
        ${row(`Complimentary <span class="muted small">${plural(r.nc.count, "bill")}</span>`, inr2(r.nc.amount))}${row(`Cancelled bills <span class="muted small">${r.cancelled.count}</span>`, inr2(r.cancelled.amount))}</div>
      <div class="card"><div class="card-head"><h2>By hour</h2></div>${r.hours.length ? `<div class="pos-hours">${r.hours.map((h) => `<div title="${h.bills} bills · ${inr(h.amount)}"><i style="height:${Math.round((+h.amount / mx) * 100)}%"></i><span>${(h.h % 12) || 12}${h.h < 12 ? "a" : "p"}</span></div>`).join("")}</div>` : '<p class="muted small">No sales.</p>'}</div>
    </div>
    ${qrs.length ? `<div class="card" style="margin-top:16px"><div class="card-head"><h2>UPI by QR</h2><button class="btn sm ghost" data-p="qrs">Manage QRs</button></div>
      <div class="table-wrap"><table style="min-width:0"><thead><tr><th>QR</th><th style="text-align:right">In these dates</th><th style="text-align:right">Today</th><th style="text-align:right">This month</th></tr></thead><tbody>
      ${qrs.map((x) => `<tr><td><b>${esc(x.label)}</b>${x.active ? "" : ' <span class="pill">off</span>'}<br><span class="small muted">${esc(x.vpa)}</span></td><td class="num" style="text-align:right">${inr2(x.range)}</td>
        <td class="num" style="text-align:right">${inr2(x.day)}${x.daily_cap ? `<br><span class="small muted">of ${inr(x.daily_cap)}</span>` : ""}</td><td class="num" style="text-align:right">${inr2(x.month)}${x.monthly_cap ? `<br><span class="small muted">of ${inr(x.monthly_cap)}</span>` : ""}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
    ${ch && (Object.keys(ch.range).length || Object.keys(ch.pending).length) ? `<div class="card" style="margin-top:16px"><div class="card-head"><h2>Zomato &amp; Swiggy</h2><span class="muted small">commission includes 18% GST</span></div>
      <div class="table-wrap"><table style="min-width:0"><thead><tr><th>App</th><th style="text-align:right">Orders</th><th style="text-align:right">Order value</th><th style="text-align:right">Commission</th><th style="text-align:right">You get</th><th style="text-align:right">Payout not received yet</th><th></th></tr></thead><tbody>
      ${Object.keys(APPS).filter((k) => ch.range[k] || ch.pending[k]).map((k) => { const a = ch.range[k] || {}, pd = ch.pending[k]; return `<tr><td><span class="pos-app app-${k}">${APPS[k]}</span></td><td class="num" style="text-align:right">${a.bills || 0}</td><td class="num" style="text-align:right">${inr2(a.sales || 0)}</td><td class="num" style="text-align:right">−${inr2(a.commission || 0)}</td><td class="num" style="text-align:right"><b>${inr2(a.payout || 0)}</b></td>
        <td class="num" style="text-align:right">${pd ? `${inr2(pd.payout)}<br><span class="small muted">${plural(pd.bills, "order")} since ${new Date(pd.oldest).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>` : '<span class="muted">All received</span>'}</td>
        <td>${pd && can() ? `<button class="btn sm" data-p="app-paid" data-id="${k}">Payout received</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div></div>` : ""}
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h2>Categories</h2></div>${r.cats.length ? `<div class="table-wrap"><table style="min-width:0"><thead><tr><th>Category</th><th style="text-align:right">Qty</th><th style="text-align:right">Sales</th></tr></thead><tbody>${r.cats.map((c) => `<tr><td>${esc(c.cat)}</td><td class="num" style="text-align:right">${+c.qty}</td><td class="num" style="text-align:right">${inr2(c.amount)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted small">No sales.</p>'}</div>
      <div class="card"><div class="card-head"><h2>Items</h2><span class="muted small">best sellers first</span></div>${r.items.length ? `<div class="table-wrap" style="max-height:420px;overflow:auto"><table style="min-width:0"><thead><tr><th>Item</th><th style="text-align:right">Qty</th><th style="text-align:right">Sales</th></tr></thead><tbody>${r.items.map((c) => `<tr><td>${esc(c.name)}<br><span class="small muted">${esc(c.cat)}</span></td><td class="num" style="text-align:right">${+c.qty}</td><td class="num" style="text-align:right">${inr2(c.amount)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted small">No sales.</p>'}</div>
    </div>
    ${r.voids.length || r.nc.list.length || r.cancelled.list.length ? `<div class="card" style="margin-top:16px"><div class="card-head"><h2>Cancellations & complimentary</h2></div><div class="list">
      ${r.voids.map((v) => `<div class="item"><div class="grow"><b>${v.qty} × ${esc(v.item)}</b><span class="muted small">Cancelled after KOT · ${esc(v.label)} · ${new Date(v.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })} · ${esc(v.reason)}</span></div><span class="num">${inr2(v.amount)}</span></div>`).join("")}
      ${r.nc.list.map((v) => `<div class="item"><div class="grow"><b>Bill ${v.no} · ${esc(v.label)}</b><span class="muted small">Complimentary · ${esc(v.reason)}</span></div><span class="num">${inr2(v.amount)}</span></div>`).join("")}
      ${r.cancelled.list.map((v) => `<div class="item"><div class="grow"><b>Bill ${v.no} · ${esc(v.label)}</b><span class="muted small">Bill cancelled${v.note ? " · " + esc(v.note) : ""}</span></div><span class="num">${inr2(v.amount)}</span></div>`).join("")}</div></div>` : ""}`;
  $("#rp-f").onchange = (e) => { P.repFrom = e.target.value; if (P.repTo < P.repFrom) P.repTo = P.repFrom; drawReport(); };
  $("#rp-t").onchange = (e) => { P.repTo = e.target.value; if (P.repTo < P.repFrom) P.repFrom = P.repTo; drawReport(); };
}
function printDayClose() {
  const r = P.rep; if (!r) return; const biz = ctx().D.biz, R = (n) => "Rs." + (+n).toFixed(2), bm = r.by_mode || {};
  const span = P.repFrom === P.repTo ? P.repFrom : `${P.repFrom} to ${P.repTo}`;
  const lines = [{ text: biz.name, big: true, bold: true, center: true }, { text: "DAY CLOSE " + span, bold: true, center: true }, { text: "Printed " + new Date().toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" }), center: true }, { rule: true },
    { left: "Bills", right: String(r.bills) }, { left: "Gross sales", right: R(r.gross) }, { left: "Discounts", right: "-" + R(r.discount) }, ...(+r.service ? [{ left: "Service charge", right: R(r.service) }] : []),
    { left: "GST", right: R(r.tax) }, { left: "NET SALES", right: R(r.net), bold: true }, { rule: true }, { left: "Cash", right: R(bm.cash || 0) }, { left: "UPI", right: R(bm.upi || 0) }, { left: "Card", right: R(bm.card || 0) }, { left: "Unpaid", right: R(r.due) },
    { rule: true }, { left: `Complimentary (${r.nc.count})`, right: R(r.nc.amount) }, { left: `Cancelled bills (${r.cancelled.count})`, right: R(r.cancelled.amount) }, { left: `Items cancelled (${r.voids.length})`, right: R(r.voids.reduce((t, v) => t + +v.amount, 0)) },
    { rule: true }, { text: "CATEGORIES", bold: true }, ...r.cats.map((c) => ({ left: `${c.cat} (${+c.qty})`, right: R(c.amount) })), { rule: true }, { text: "ITEMS", bold: true }, ...r.items.map((c) => ({ left: `${+c.qty} x ${c.name}`, right: R(c.amount) })), { rule: true }];
  const row = (a, b, bold) => `<div style="display:flex;justify-content:space-between${bold ? ";font-weight:700" : ""}"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
  tryPrint(lines, () => printHTML(`<div style="font-family:ui-monospace,monospace;width:72mm;font-size:13px">${lines.map((l) => (l.rule ? "<hr>" : l.left != null ? row(l.left, l.right, l.bold) : `<div style="${l.center ? "text-align:center;" : ""}${l.bold ? "font-weight:700;" : ""}">${esc(l.text)}</div>`)).join("")}</div>`, `Day close ${span}`), "report");
}
function printerForm() {
  const c = printerCfg();
  const m = openModal(`<div class="modal-head"><h2>🖨️ Printer for KOTs and bills</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">Saved on this phone / computer only. Each device can use its own printer.</p>
    <div class="list">${[["none", "No printer", "Bills and KOTs are saved without printing. Choose this on phones and tablets that have no printer."], ["browser", "Normal print window", "Any printer this device can already print to (Wi-Fi, USB, or Android's print service)."],
      ["bluetooth", "Bluetooth printer (direct)", bleSupported() ? "For Bluetooth Low Energy thermal printers. Chrome on Android, Windows or Mac. Stays connected: it reconnects by itself if it drops or after a refresh." : "This browser can't use Bluetooth. Use Chrome on Android or a computer."],
      ["usb", "USB cable printer (direct)", usbSupported() ? "Thermal printer on a USB cable, straight from Chrome. Remembered: it reconnects by itself after a refresh or when the cable is plugged back in. If Windows already installed a driver for it, use the option below instead." : "This browser can't use USB printers. Use Chrome on a computer or Android."],
      ["network", "Wi-Fi / LAN printer (or any Windows printer)", "Add the printer to Windows by its IP address (Settings → Printers & scanners → Add device → \"The printer that I want isn't listed\" → TCP/IP address), set it as default, then open the POS from a Chrome shortcut with --kiosk-printing so it prints without the print box. Never disconnects."],
      ["rawbt", "Bluetooth printer via RawBT app (Android)", "Works with almost every Bluetooth thermal printer, including older ones. Install the free RawBT app, pair the printer in RawBT once, then print from here."]]
      .map(([k, t, d]) => `<label class="item" style="cursor:pointer;align-items:flex-start"><input type="radio" name="pr-mode" value="${k}" ${c.mode === k ? "checked" : ""} ${(k === "bluetooth" && !bleSupported()) || (k === "usb" && !usbSupported()) ? "disabled" : ""} style="margin-top:4px;width:auto;flex:none;min-height:0"><div class="grow"><b>${t}</b><span class="muted small">${d}</span></div></label>`).join("")}</div>
    <div class="field" style="margin-top:12px"><label for="pr-w">Paper width</label><select id="pr-w"><option value="32" ${+c.width === 32 ? "selected" : ""}>58 mm (2 inch)</option><option value="48" ${+c.width === 48 ? "selected" : ""}>80 mm (3 inch)</option></select></div>
    <fieldset class="pr-jobs"><legend>Use this printer for</legend>${JOBS.map(([k, l]) => `<label class="check"><input type="checkbox" data-job="${k}" ${jobOn(k) ? "checked" : ""}> ${l}</label>`).join("")}
      <span class="small muted">Untick what another device prints. Example: counter laptop = Bills, kitchen tablet = KOT + Print station.</span></fieldset>
    <label class="check" style="margin-top:12px"><input type="checkbox" id="pr-station" ${station() ? "checked" : ""}> <span><b>Print station:</b> this device prints the KOT of every new QR-menu and online order by itself (keep the POS open on it)</span></label>
    <p class="small" id="pr-st" style="margin:10px 0 0">${c.mode === "usb" ? (usbConnected() ? `✓ Connected to ${esc(printerName())} (USB)` : printerName() ? `Last used: ${esc(printerName())}. Plug it in, or tap Connect USB printer.` : "Not connected yet.") : c.mode === "bluetooth" ? (bleConnected() ? `✓ Connected to ${esc(printerName())}` : printerName() ? `Last used: ${esc(printerName())}. Tap Connect.` : "Not connected yet.") : ""}</p>
    ${isDesktopApp() ? `<p class="small" style="margin:8px 0 0">✓ Windows POS app: the printer you connect here is remembered and reconnects by itself after every restart. A Windows printer (Wi-Fi / LAN) prints without the print window.</p>` : c.mode === "bluetooth" && !bleAutoOk() ? `<p class="small" style="margin:8px 0 0">⚠️ After Chrome or the device restarts, a Bluetooth printer needs one tap on <b>Reconnect printer</b>. To make it reconnect by itself: ${flagTip()}, then connect the printer here once more.</p>` : ""}
    ${onWindows() && !isDesktopApp() ? `<p class="small" style="margin:8px 0 0">💻 On a Windows counter PC, use the <a href="${DESKTOP_URL}" download><b>Branditude POS app for Windows</b></a>: it starts with Windows, keeps the printer connected and prints without the print window.</p>` : ""}
    <div class="modal-foot"><button class="btn" id="pr-test">Test print</button><button class="btn primary" id="pr-con">Connect Bluetooth printer</button><button class="btn primary" id="pr-usb">Connect USB printer</button><button class="btn primary" id="pr-save">Save</button></div>`);
  const mode = () => m.querySelector('[name="pr-mode"]:checked')?.value || "none";
  const sync = () => { $("#pr-con", m).hidden = mode() !== "bluetooth"; $("#pr-usb", m).hidden = mode() !== "usb"; };
  const save = () => savePrinterCfg({ ...printerCfg(), mode: mode(), width: +$("#pr-w", m).value, jobs: Object.fromEntries([...m.querySelectorAll("[data-job]")].map((c) => [c.dataset.job, c.checked])) });
  m.querySelectorAll("[data-job]").forEach((c) => (c.onchange = () => { save(); toast(`${JOBS.find((j) => j[0] === c.dataset.job)[1]}: ${c.checked ? "prints on this device" : "won't print on this device"}`); }));
  sync(); m.querySelectorAll('[name="pr-mode"]').forEach((r) => (r.onchange = () => { save(); sync(); }));
  $("#pr-w", m).onchange = save;
  m.querySelectorAll('[data-p="prflag"]').forEach((b) => (b.onclick = async (e) => { e.preventDefault(); try { await navigator.clipboard.writeText(BLE_FLAG); toast("Copied. Paste it in Chrome's address bar and press Enter."); } catch { toast(BLE_FLAG); } }));
  $("#pr-station", m).onchange = (e) => { try { localStorage.setItem("bgp_pos_station", e.target.checked ? "1" : "0"); } catch {} toast(e.target.checked ? "This device will print new QR and online orders by itself" : "Auto-print off on this device"); };
  $("#pr-usb", m).onclick = async () => { try { save(); const n = await connectUsb(); $("#pr-st", m).textContent = `✓ Connected to ${n} (USB)`; toast("USB printer connected"); } catch (err) { if (err.name !== "NotFoundError") toast(err.message, "error"); } };
  $("#pr-con", m).onclick = async () => { try { save(); const n = await connectBle(); $("#pr-st", m).textContent = `✓ Connected to ${n}`; toast("Printer connected"); } catch (err) { if (err.name !== "NotFoundError") toast(err.message, "error"); } };
  $("#pr-test", m).onclick = () => { save(); tryPrint([{ text: ctx().D.biz.name, big: true, bold: true, center: true }, { text: "Printer test", center: true }, { rule: true }, { left: "1 x Test item", right: "Rs.99.00" }, { left: "TOTAL", right: "Rs.99", bold: true }, { rule: true }, { text: "If you can read this, the printer works.", center: true }],
    () => printHTML(`<div style="font-family:ui-monospace,monospace;width:72mm"><b>${esc(ctx().D.biz.name)}</b><br>Printer test<hr>If you can read this, the printer works.</div>`, "Printer test")); };
  $("#pr-save", m).onclick = () => { save(); closeModal(); toast("Printer saved"); draw(); };
}
function settingsForm() {
  const s = P.d.settings;
  formModal({ title: "Bill settings", submitLabel: "Save", values: { qpf: !!s.qr_pay_first, qupi: s.qr_upi || "", qupin: s.qr_upi_name || "", z_out: P.d.links.find((l) => l.channel === "zomato")?.outlet_id || "", s_out: P.d.links.find((l) => l.channel === "swiggy")?.outlet_id || "", z_on: !!s.channels?.zomato?.on, z_c: s.channels?.zomato?.commission ?? 25, s_on: !!s.channels?.swiggy?.on, s_c: s.channels?.swiggy?.commission ?? 25, gst_rate: String(+s.gst_rate || 0), gst_inclusive: !!s.gst_inclusive, service_charge: +s.service_charge || 0, gstin: s.gstin || "", bill_footer: s.bill_footer || "" },
    fields: [{ key: "gst_rate", label: "GST on food", type: "select", options: [["0", "No GST"], ["5", "5% (most restaurants)"], ["12", "12%"], ["18", "18%"], ["28", "28%"]] },
      { key: "gst_inclusive", label: "Menu prices already include GST", type: "checkbox" },
      { key: "service_charge", label: "Service charge %", type: "number", min: 0, max: 20, step: "0.5", help: "Optional. Customers can ask to remove it, so keep 0 unless you show it on the menu." },
      { key: "apin", label: "Admin PIN (needed to reprint a KOT)", type: "password", placeholder: "4 to 8 digits · leave blank to keep", help: "Only the owner or an admin can set or change it. Staff must ask for it to reprint a KOT. Every reprint is logged." },
      { key: "gstin", label: "GSTIN (printed on the bill)", placeholder: "Optional" }, { key: "bill_footer", label: "Line at the bottom of the bill", full: true, placeholder: "Thank you! Visit again." },
      { key: "qpf", label: "Table QR orders: customer pays first by UPI", type: "checkbox", full: true, help: "The customer pays your UPI from their phone; the order waits at the top of the POS until staff tap Paid ✓ (when your soundbox or UPI app shows the money). Then the KOT prints and the bill is saved as paid." },
      { key: "qupi", label: "Your UPI ID for table orders", placeholder: "e.g. dripincafe@okicici", help: "From your UPI / soundbox app. Money goes straight to you, no gateway fees." }, { key: "qupin", label: "Name shown in the UPI app", placeholder: "Your café's name" },
      { key: "z_on", label: "Take Zomato orders in the POS", type: "checkbox" }, { key: "z_c", label: "Zomato commission %", type: "number", min: 0, max: 60, step: "0.5", help: "From your Zomato contract. 18% GST is added on top." },
      { key: "s_on", label: "Take Swiggy orders in the POS", type: "checkbox" }, { key: "s_c", label: "Swiggy commission %", type: "number", min: 0, max: 60, step: "0.5", help: "From your Swiggy contract. 18% GST is added on top." },
      { key: "z_out", label: "Zomato restaurant ID (for automatic orders)", placeholder: "e.g. 19876543", help: "Leave blank until Branditude's Zomato link is live. Find it in the Zomato partner app." },
      { key: "s_out", label: "Swiggy restaurant ID (for automatic orders)", placeholder: "e.g. 445566", help: "Leave blank until Branditude's Swiggy link is live." }],
    onSave: async (v) => {
      if (String(v.apin || "").trim() && !/^[0-9]{4,8}$/.test(String(v.apin).trim())) throw new Error("The admin PIN must be 4 to 8 digits");
      const upi = String(v.qupi || "").trim().toLowerCase();
      if (v.qpf && !/^[a-z0-9._-]{2,}@[a-z][a-z0-9.]{1,}$/.test(upi)) throw new Error("Enter your UPI ID (like name@okicici) to take payments on table orders");
      await q(sb.from("menu_settings").upsert({ business_id: BID(), qr_pay_first: !!v.qpf, qr_upi: upi, qr_upi_name: String(v.qupin || "").trim().slice(0, 40), gst_rate: +v.gst_rate, gst_inclusive: !!v.gst_inclusive, service_charge: +v.service_charge || 0, gstin: (v.gstin || "").trim().toUpperCase(), bill_footer: (v.bill_footer || "").trim(), updated_at: new Date().toISOString(),
        channels: { zomato: { on: !!v.z_on, commission: Math.min(60, Math.max(0, +v.z_c || 0)) }, swiggy: { on: !!v.s_on, commission: Math.min(60, Math.max(0, +v.s_c || 0)) } } }));
      for (const [ch, val] of [["zomato", v.z_out], ["swiggy", v.s_out]]) {
        const id = String(val || "").trim().replace(/\s+/g, "").slice(0, 64), had = P.d.links.find((l) => l.channel === ch)?.outlet_id || "";
        if (id === had) continue;
        try { if (!id) await q(sb.from("channel_links").delete().eq("business_id", BID()).eq("channel", ch));
          else await q(sb.from("channel_links").upsert({ business_id: BID(), channel: ch, outlet_id: id }, { onConflict: "business_id,channel" })); }
        catch (e) { throw new Error(/duplicate|unique/i.test(e.message) ? `That ${APPS[ch]} restaurant ID is already linked to another business.` : /row-level security/i.test(e.message) ? "Only the owner, or someone with Settings access, can link Zomato or Swiggy." : e.message); }
      }
      if (String(v.apin || "").trim()) await q(sb.rpc("pos_pin_set", { p_business: BID(), p_pin: String(v.apin).trim() }));
      toast("Bill settings saved"); await reload(); } });
}

document.addEventListener("click", async (e) => {
  if (!$("#pos-view")) return;
  const br = e.target.closest("#pos-cats [data-brand]"); if (br) { P.brand = br.dataset.brand; P.cat = ""; $("#pos-cats").innerHTML = `<div class="pos-brands">${$(".pos-brands").innerHTML}</div>` + catButtons(); $$("#pos-cats [data-brand]").forEach((y) => y.setAttribute("aria-pressed", y.dataset.brand === P.brand)); return drawItems(); }
  const cat = e.target.closest("#pos-cats [data-cat]"); if (cat) { P.cat = cat.dataset.cat; $$("#pos-cats [data-cat]").forEach((y) => y.setAttribute("aria-pressed", y === cat)); return drawItems(); }
  const it = e.target.closest("#pos-items [data-it]"); if (it && P.stock) { const m = P.d.items.find((i) => i.id === it.dataset.it); it.disabled = true;
    try { await q(sb.from("menu_items").update({ available: !m.available }).eq("id", m.id)); m.available = !m.available; toast(`${m.name}: ${m.available ? "available" : "sold out"}`); } catch (x) { toast(/permission|policy|denied/i.test(x.message) ? "Only staff with Menu access can change this." : x.message, "error"); }
    return drawItems(); }
  if (it && P.favm) { const m = P.d.items.find((i) => i.id === it.dataset.it); it.disabled = true;
    try { m.pos_fav = await q(sb.rpc("pos_fav_set", { p_item: m.id, p_fav: !m.pos_fav })); toast(`${m.name}: ${m.pos_fav ? "added to ⭐ Favourites" : "removed from Favourites"}`); } catch (x) { toast(x.message, "error"); }
    return drawItems(); }
  if (it) { const m = P.d.items.find((i) => i.id === it.dataset.it); if ((m.options || []).length) return optPicker(m); addLine(m, [], 1); return; }
  const el = e.target.closest("[data-p]"); if (!el || !$("#pos-view").contains(el)) return;
  const a = el.dataset.p, id = el.dataset.id;
  try {
    if (a === "view") { if (P.view === "order" && P.cart.length && !el.dataset.sure) { el.dataset.sure = 1; return toast(`${P.cart.length} new item(s) not sent. Tap again to leave without them.`, "error"); } P.view = id; P.x = null; P.cart = []; P.settle = null; return draw(); }
    if (a === "sheet") { P.sheet = !P.sheet; $(".pos-ord")?.classList.toggle("sheet-open", P.sheet); return; }
    if (a === "open") return openOrder(id);
    if (a === "tprint" || a === "tview") { const x = groups().get(id); if (!x) return toast("This table was just billed", "error");
      if (a === "tprint") { if (!can()) return toast("Not allowed", "error"); printCheck(x); await q(sb.rpc("pos_mark_printed", { p_business: BID(), p_table: x.table_id || null, p_ref: x.table_id ? null : x.ref })).catch(() => {}); await refreshTables(); return toast(`Bill printed for ${x.label}. It shows green until paid.`); }
      const lines = sentLines(x), c = calc(lines), car = x.orders.find((o) => o.vehicle_no)?.vehicle_no, cu = x.orders.find((o) => o.customer_name || o.customer_phone);
      const m = openModal(`<div class="modal-head"><h2>${esc(x.label)} · ${inr(c.total)}</h2><button class="btn ghost" data-close>Close</button></div>
        <p class="small muted" style="margin-top:-6px">${since(x.first)} · ${x.orders.length} KOT${x.orders.length > 1 ? "s" : ""}${car ? ` · 🚗 ${esc(car)}` : ""}${cu ? ` · ${esc(cu.customer_name || "")} ${esc(cu.customer_phone || "")}` : ""}${x.printed ? " · bill printed" : ""}</p>
        <div class="table-wrap"><table style="min-width:0"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Amount</th></tr></thead><tbody>${lines.map((l) => `<tr><td>${esc(l.name)}${l.note ? ` <span class="small muted">(${esc(l.note)})</span>` : ""}</td><td class="num">${l.qty}</td><td class="num">${inr2(l.qty * l.price)}</td></tr>`).join("")}</tbody></table></div>
        <div class="pos-tot" style="margin-top:8px">${c.tax ? `<div><span>GST</span><span class="num">${inr2(c.tax)}</span></div>` : ""}<div class="g"><span>Total</span><span class="num">${inr(c.total)}</span></div></div>
        <div class="modal-foot">${x.table_id ? `<button class="btn" data-v="shift">⇄ Shift table</button>` : ""}<button class="btn" data-v="print">🖨️ Print bill</button><button class="btn primary" data-v="open">Open order</button></div>`);
      const sh = m.querySelector('[data-v="shift"]'); if (sh) sh.onclick = () => { closeModal(); setTimeout(() => shiftTable(x), 50); };
      m.querySelector('[data-v="open"]').onclick = () => { closeModal(); openOrder(id); };
      m.querySelector('[data-v="print"]').onclick = async () => { closeModal(); printCheck(x); await q(sb.rpc("pos_mark_printed", { p_business: BID(), p_table: x.table_id || null, p_ref: x.table_id ? null : x.ref })).catch(() => {}); await refreshTables(); toast(`Bill printed for ${x.label}`); };
      return; }
    if (a === "new" && APPS[el.dataset.kind]) { const ch = el.dataset.kind;
      return formModal({ title: `New ${APPS[ch]} order`, submitLabel: "Start order", fields: [{ key: "ref", label: `${APPS[ch]} order number`, required: true, placeholder: "e.g. 5678 (from the order on the tablet)", help: "Shown on the KOT and bill. Stops the same order being entered twice." }],
        onSave: async (v) => { const r = String(v.ref || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24); if (r.length < 3) throw new Error(`Enter the ${APPS[ch]} order number`);
          if (P.d.open.some((o) => o.channel === ch && o.channel_ref === r)) throw new Error(`${APPS[ch]} order ${r} is already open`);
          setTimeout(() => openOrder("new", { key: "new", table_id: null, ref: null, label: `${APPS[ch]} #${r}`, kind: "delivery", channel: ch, channel_ref: r, orders: [], total: 0 }), 0); } }); }
    if (a === "new") { const kind = el.dataset.kind; return openOrder("new", { key: "new", table_id: null, ref: null, label: kind === "takeaway" ? "New takeaway" : "New delivery", kind, orders: [], total: 0 }); }
    if (a === "settings") return settingsForm();
    if (a === "held") return heldModal();
    if (a === "paylog") return payLog();
    if (a === "rep-print") return printDayClose();
    if (a === "inbox") return inboxModal();
    if (a === "offfail") return failedModal();
    if (a === "qrs") return qrManager(BID(), P.d.settings, () => load().catch(() => {}));
    if (a === "app-paid") { if (!(await confirmBox(`${APPS[id]} payout received?`, `Marks every ${APPS[id]} order up to today as paid out. Check the amount in your ${APPS[id]} payout statement first.`, "Mark as received"))) return;
      const n = await q(sb.rpc("pos_channel_settle", { p_business: BID(), p_channel: id, p_upto: new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10) })); toast(`${plural(n, "order")} marked as paid out`); return drawReport(); }
    if (a === "rep-day") { P.repFrom = P.repTo = id; return drawReport(); }
    if (a === "rtab") { P.repTab = id; return drawReports(); }
    if (a === "rs-range") { const t = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); P.repTo = t;
      P.repFrom = id === "today" ? t : id === "7" ? new Date(Date.now() + 5.5 * 36e5 - 6 * 864e5).toISOString().slice(0, 10) : t.slice(0, 8) + "01"; return drawReports(); }
    if (a === "openclose") return toggleOpen();
    if (a === "secf") { P.secF = el.dataset.id; try { localStorage.setItem("bgp_pos_secf", P.secF); } catch {} return draw(); }
    if (a === "favm") { P.favm = !P.favm; P.stock = false; if (P.favm) P.cat = ""; toast(P.favm ? "Tap dishes to add them to ⭐ Favourites" : "Favourites saved"); return drawOrder(); }
    if (a === "stock") { P.favm = false; P.stock = !P.stock; toast(P.stock ? "Sold-out mode: tap a dish to switch it on or off" : "Back to billing"); return drawOrder(); }
    if (a === "printer") return printerForm();
    if (a === "prflag") { try { await navigator.clipboard.writeText(BLE_FLAG); toast("Copied. Paste it in Chrome's address bar and press Enter."); } catch { toast(BLE_FLAG); } return; }
    if (a === "prfix") { el.disabled = true; el.textContent = "Connecting…";
      try { if (printerCfg().mode === "usb") { if (!(await restoreUsb().catch(() => false))) await connectUsb(); } else if (!(await restoreBle().catch(() => false)) || !bleConnected()) await connectBle(true); toast(`🖨️ Connected to ${printerName()}`); document.querySelector(".pos-prbar")?.remove(); draw(); }
      catch (err) { el.disabled = false; el.textContent = "Reconnect printer"; if (err.name !== "NotFoundError") toast(err.message || "Couldn't connect. Turn the printer on and try again.", "error"); }
      return; }
    if (a === "qrpaid") return guardBtn(el, () => qrPaid(id));
    if (a === "qrcancel") { if (!(await confirmBox("Cancel this order?", "Do this only if the customer didn't pay and left. The order is removed.", "Cancel order", { danger: true }))) return;
      await q(sb.rpc("pos_qr_cancel", { p_order: id })); toast("Order cancelled"); return reload(); }
    const b = [...P.d.bills, ...P.d.unpaid].find((x) => x.id === id); if (!b) return;
    if (a === "reprint") return printBill(b);
    if (a === "paymode") return payModeForm(b);
    if (a === "ebill") return ebill(b);
    if (a === "collect") return formModal({ title: `Collect · Bill ${b.bill_no}`, submitLabel: "Save payment", values: { amount: +b.due, mode: "cash" },
      fields: [{ key: "amount", label: `Amount (due ${inr2(b.due)})`, type: "number", required: true, step: "0.01" }, { key: "mode", label: "Paid by", type: "select", options: MODES }],
      onSave: async (v) => { await q(sb.rpc("pos_bill_pay", { p_bill: b.id, p_mode: v.mode, p_amount: +v.amount })); toast("Payment saved"); await reload(); } });
    if (a === "void") { if (!(await confirmBox(`Cancel bill ${b.bill_no}?`, "It stays in the list as cancelled and is left out of sales. Only the owner can do this.", "Cancel bill", { danger: true }))) return;
      await q(sb.rpc("pos_bill_void", { p_bill: b.id, p_reason: "" })); toast("Bill cancelled"); await reload(); }
  } catch (err) { toast(err.message, "error"); }
});
document.addEventListener("input", (e) => { if (e.target.id !== "pos-q") return; P.search = e.target.value; drawItems(); });
document.addEventListener("keydown", (e) => {
  if (!$("#pos-view") || P.view !== "order" || document.querySelector(".modal")) return;
  const q2 = $("#pos-q"); if (!q2) return;
  if (e.key === "/" && (document.activeElement === q2 ? !q2.value : !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName))) { e.preventDefault(); q2.focus(); q2.select(); }
  if (document.activeElement === q2 && e.key === "Enter") { e.preventDefault(); $("#pos-items [data-it]:not([disabled])")?.click(); q2.select(); }
  if (document.activeElement === q2 && e.key === "Escape") { P.search = ""; q2.value = ""; drawItems(); }
});

export function registerPos(api) {
  A = api;
  try { P.pm = localStorage.getItem("bgp_pos_pm") || "cash"; } catch {}
  window.addEventListener("hashchange", () => { if (!A.isRoute("pos")) document.body.classList.remove("pos-mode"); });
  api.VIEWS.pos = () => `<div id="pos-view"><div class="loading"><span class="spinner"></span></div></div>`;
  api.after.pos = async () => {
    document.body.classList.add("pos-mode");
    try { await load(); draw(); drawSync(); syncQueue(); liveSubscribe(); } catch (e) { $("#pos-view").innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
    clearInterval(P.timer);
    P.timer = setInterval(async () => { if (!A.isRoute("pos")) { document.body.classList.remove("pos-mode"); return clearInterval(P.timer); }
      if (oq().length || P.offline) { syncQueue(); if (P.offline && navigator.onLine && !oq().length) { try { await load(); if (P.view !== "order") draw(); } catch {} } return; }
      if (P.view === "order" && !P.live && !document.querySelector(".modal")) { try { await load(); const nx = P.x && groups().get(P.x.key); if (nx && !P.settle && !typing()) { P.x = nx; drawCart(); } } catch {} return; }
      if (document.querySelector(".modal") || P.view === "order" || P.view === "report" || P.view === "reports") { if (P.d?.links?.length) { const n = P.d.inbox.length; try { await loadInbox(); } catch {} if (P.d.inbox.length !== n && !document.querySelector(".modal")) draw(); } return; }
      try { await load(); draw(); } catch {} }, 8000);
  };
}
