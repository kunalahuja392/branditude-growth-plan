// Business portal: restaurant POS (#pos). Tables → tap items → Send KOT → Bill (discount, service charge, GST, round-off, split pay or unpaid).
// Each KOT is an order (source 'pos'); QR orders from a table join its bill. Money maths runs in the database (pos_bill).
import { sb, q } from "./sb.js";
import { $, $$, esc, inr, inr2, toast, openModal, closeModal, confirmBox, formModal, ico, phoneInput, readPhone } from "./ui.js";
// Note: modals don't stack here, so confirmations inside the order screen are "tap again" buttons.
import { printHTML } from "./staff.js";
import { foodMark } from "./menu-admin.js";
import { printReceipt, printerCfg, savePrinterCfg, connectBle, bleSupported, printerName, bleConnected } from "./btprint.js";

let A;
const P = { d: null, view: "tables", cat: "", search: "", cart: [], x: null, settle: null, sheet: false, timer: null };
const ctx = () => A.ctx();
const can = () => ctx().canWrite;
const BID = () => ctx().BID;
const MODES = [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"]];
const since = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} m`; };
const todayStart = () => { const d = new Date(Date.now() + 5.5 * 36e5); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - 5.5 * 36e5).toISOString(); };

async function load() {
  const b = BID(), from24 = new Date(Date.now() - 24 * 36e5).toISOString();
  const [tables, items, cats, settings, open, bills] = await Promise.all([
    q(sb.from("dining_tables").select("id,label,active,sort").eq("business_id", b).eq("active", true).order("sort").order("label")),
    q(sb.from("menu_items").select("id,name,price,food_type,available,category_id,sort").eq("business_id", b).order("sort").order("name")),
    q(sb.from("menu_categories").select("id,name,sort,active").eq("business_id", b).eq("active", true).order("sort")),
    q(sb.from("menu_settings").select("*").eq("business_id", b).maybeSingle()).catch(() => null),
    q(sb.from("orders").select("id,order_no,table_id,table_label,kind,pos_ref,source,status,total,created_at,customer_name,customer_phone,order_items(id,name,qty,price,note,food_type)").eq("business_id", b).is("bill_id", null).neq("status", "cancelled").gte("created_at", from24).order("created_at")),
    q(sb.from("pos_bills").select("*").eq("business_id", b).gte("created_at", todayStart()).order("created_at", { ascending: false })),
  ]);
  const unpaid = await q(sb.from("pos_bills").select("*").eq("business_id", b).in("status", ["unpaid", "partial"]).lt("created_at", todayStart()).order("created_at")).catch(() => []);
  P.d = { tables, items, cats, settings: settings || {}, open, bills, unpaid };
}
// open bills: one per table, one per takeaway / delivery ref
const groups = () => { const g = new Map();
  for (const o of P.d.open) { const k = o.table_id ? "t:" + o.table_id : "r:" + (o.pos_ref || o.id); const x = g.get(k) || { key: k, table_id: o.table_id, ref: o.pos_ref, label: o.table_label, kind: o.kind, orders: [], total: 0, first: o.created_at };
    x.orders.push(o); x.total += +o.total; g.set(k, x); }
  return g; };

// ---------- full-screen POS: top bar + tables / order / bills ----------
const live = () => P.d.bills.filter((b) => b.status !== "void");
function topBar() {
  const L = live(), sales = L.reduce((t, b) => t + +b.total, 0), due = [...L, ...P.d.unpaid].reduce((t, b) => t + +b.due, 0);
  const by = (m) => L.reduce((t, b) => t + (b.payments || []).filter((p) => p.mode === m).reduce((s2, p) => s2 + +p.amount, 0), 0);
  const pc = printerCfg(), pr = pc.mode === "browser" ? "🖨️" : pc.mode === "rawbt" ? "🖨️ RawBT" : bleConnected() ? "🖨️ ✓" : "🖨️ Connect";
  const tab = (v, l, extra = "") => `<button class="pos-tab" data-p="${v === "tables" || v === "bills" ? "view" : "new"}" data-id="${v}" ${extra} aria-pressed="${P.view === v || (P.view === "order" && P.x?.kind === v)}">${l}</button>`;
  return `<header class="pos-top"><a class="pos-exit" href="#dashboard" aria-label="Exit POS">←</a><b class="pos-biz">${esc(ctx().D.biz.name)}</b>
    <nav class="pos-tabs">${tab("tables", "Tables")}${tab("takeaway", "+ Takeaway", 'data-kind="takeaway"')}${tab("delivery", "+ Delivery", 'data-kind="delivery"')}${tab("bills", `Bills ${L.length}`)}</nav>
    <span class="pos-sum" title="Today">Today <b class="num">${inr(sales)}</b> <span class="muted">C ${inr(by("cash"))} · U ${inr(by("upi"))} · Card ${inr(by("card"))}${due ? ` · <span style="color:var(--bad)">due ${inr(due)}</span>` : ""}</span></span>
    <button class="pos-icon" data-p="printer" title="Printer">${pr}</button><button class="pos-icon" data-p="settings" title="Bill settings">${ico("cog")}</button></header>`;
}
function draw() {
  const el = $("#pos-view"); if (!el || !P.d) return;
  if (P.view === "order" && P.x) return drawOrder();
  el.innerHTML = topBar() + `<div class="pos-body">${P.view === "bills" ? billsView() : tablesView()}</div>`;
}
function tablesView() {
  const g = groups(), others = [...g.values()].filter((x) => !x.table_id), unpaid = [...P.d.unpaid, ...P.d.bills.filter((b) => b.status === "unpaid" || b.status === "partial")];
  const tile = (x, t) => { const run = x && x.total > 0, mins = run ? (Date.now() - Date.parse(x.first)) / 6e4 : 0;
    return `<button class="pos-t ${run ? (mins > 90 ? "busy late" : "busy") : ""}" data-p="open" data-id="${x ? x.key : "t:" + t.id}"><b>${esc(x ? x.label : t.label)}</b>${run ? `<span class="num">${inr(x.total)}</span><span class="small">${since(x.first)}${x.orders.some((o) => o.source === "qr") ? " · QR" : ""}</span>` : `<span class="small muted">Free</span>`}</button>`; };
  if (!P.d.tables.length && !others.length) return `<div class="card empty">No tables yet. Add them under <a href="#menu">QR menu → Tables</a>, or tap <b>+ Takeaway</b>.</div>`;
  return `<div class="pos-grid">${P.d.tables.map((t) => tile(g.get("t:" + t.id), t)).join("")}</div>
    ${others.length ? `<h3 class="pos-h">Takeaway &amp; delivery</h3><div class="pos-grid">${others.map((x) => tile(x)).join("")}</div>` : ""}
    ${unpaid.length ? `<h3 class="pos-h">📌 Unpaid bills</h3><div class="card"><div class="list">${unpaid.map(billRow).join("")}</div></div>` : ""}
    <p class="small muted" style="margin-top:14px">🟧 running · 🟥 running over 90 min · QR = customer ordered from the table QR</p>`;
}
const billRow = (b) => `<div class="item"><div class="grow"><b>Bill ${b.bill_no} · ${esc(b.table_label)}</b><span class="muted small">${new Date(b.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}${b.customer_name ? " · " + esc(b.customer_name) : ""}${(b.payments || []).length ? " · " + b.payments.map((p) => `${p.mode.toUpperCase()} ${inr(p.amount)}`).join(" + ") : ""}</span></div>
  <span class="pill ${b.status === "paid" ? "good" : b.status === "void" ? "" : "warn"}">${b.status === "void" ? "cancelled" : b.status === "paid" ? "paid" : "due " + inr(b.due)}</span><b class="num">${inr(b.total)}</b>
  ${+b.due > 0 && b.status !== "void" && can() ? `<button class="btn sm primary" data-p="collect" data-id="${b.id}">Collect</button>` : ""}<button class="btn sm" data-p="reprint" data-id="${b.id}">Print</button>${b.status !== "void" && ctx().D.me?.role !== "staff" ? `<button class="btn sm ghost" data-p="void" data-id="${b.id}">Cancel</button>` : ""}</div>`;
const billsView = () => `<div class="card">${P.d.bills.length ? `<div class="list">${P.d.bills.map(billRow).join("")}</div>` : `<div class="empty">No bills yet today.</div>`}</div>`;

// money maths for the screen (the database does the same when it saves the bill)
function calc(lines, disc = 0, pct = false) {
  const st = P.d.settings, sub = lines.reduce((t, l) => t + l.qty * l.price, 0), d = pct ? Math.round(sub * Math.min(100, Math.max(0, disc))) / 100 : Math.min(sub, Math.max(0, disc));
  const serv = Math.round((sub - d) * (+st.service_charge || 0)) / 100, base = sub - d + serv; let tax = 0, tot = base;
  if (+st.gst_rate) { if (st.gst_inclusive) tax = Math.round((base - base / (1 + st.gst_rate / 100)) * 100) / 100; else { tax = Math.round(base * st.gst_rate) / 100; tot = base + tax; } }
  const r = Math.round(tot); return { sub, disc: d, serv, tax, round: +(r - tot).toFixed(2), total: r };
}
const sentLines = (x) => x.orders.flatMap((o) => o.order_items.map((i) => ({ ...i, qty: +i.qty, price: +i.price, src: o.source })));
const allLines = (x) => [...sentLines(x), ...P.cart];

function openOrder(key, fresh) {
  const g = groups(), x = g.get(key) || (key.startsWith("t:") ? { key, table_id: key.slice(2), label: P.d.tables.find((t) => t.id === key.slice(2))?.label, kind: "dine_in", orders: [], total: 0 } : fresh);
  if (!x) return toast("This order was already billed", "error");
  P.x = x; P.view = "order"; P.cart = []; P.search = ""; P.cat = ""; P.settle = null; P.sheet = false; draw();
  setTimeout(() => { if (matchMedia("(min-width: 900px)").matches) $("#pos-q")?.focus(); }, 30);
}
function drawOrder() {
  const x = P.x, el = $("#pos-view");
  el.innerHTML = topBar() + `<div class="pos-ord ${P.sheet ? "sheet-open" : ""}">
    <aside class="pos-cats" id="pos-cats">${[["", "All"], ...P.d.cats.map((c) => [c.id, c.name])].map(([id, n]) => `<button type="button" data-cat="${id}" aria-pressed="${P.cat === id}">${esc(n)}</button>`).join("")}</aside>
    <section class="pos-mid"><div class="pos-find"><button class="btn sm" data-p="view" data-id="tables">← Tables</button><b class="pos-lbl">${esc(x.label)}${x.kind !== "dine_in" ? ` <span class="pill">${x.kind === "takeaway" ? "Takeaway" : "Delivery"}</span>` : ""}</b>
      <input id="pos-q" type="search" placeholder="Search item  ( / )" value="${esc(P.search)}" autocomplete="off" aria-label="Search items"></div><div id="pos-items" class="pos-items"></div></section>
    <section class="pos-cart" id="pos-cart"></section>
    <button class="pos-cbar" data-p="sheet" id="pos-cbar"></button></div>`;
  drawItems(); drawCart();
}
function drawItems() {
  const s = P.search.trim().toLowerCase(), list = P.d.items.filter((i) => (!P.cat || i.category_id === P.cat) && (!s || i.name.toLowerCase().includes(s)));
  const inCart = (id) => P.cart.filter((c) => c.item_id === id).reduce((t, c) => t + c.qty, 0);
  $("#pos-items").innerHTML = list.map((i) => { const n = inCart(i.id); return `<button type="button" class="pos-i ${n ? "in" : ""}" data-it="${i.id}" ${i.available ? "" : "disabled"}>${n ? `<em class="pos-n">${n}</em>` : ""}<span class="pos-in">${foodMark(i.food_type)} ${esc(i.name)}</span><b class="num">${inr(i.price)}</b>${i.available ? "" : "<small>sold out</small>"}</button>`; }).join("")
    || `<p class="muted small">${P.d.items.length ? "No item matches." : "No items yet. Add them under QR menu."}</p>`;
}
function drawCart() {
  const x = P.x, sent = sentLines(x), c = calc(allLines(x)), items = allLines(x).reduce((t, l) => t + l.qty, 0);
  const cb = $("#pos-cbar"); if (cb) cb.innerHTML = items ? `<span>${items} item${items > 1 ? "s" : ""}${P.cart.length ? ` · ${P.cart.reduce((t, l) => t + l.qty, 0)} new` : ""}</span><b class="num">${inr(c.total)} ›</b>` : "<span>Tap items to add</span>";
  const el = $("#pos-cart"); if (!el) return;
  if (P.settle) return drawSettle(el);
  el.innerHTML = `<div class="pos-ch"><b>${esc(x.label)}</b><button class="btn sm ghost pos-close" data-p="sheet" aria-label="Close order">✕</button></div>
    <div class="pos-lines">${sent.length ? `<div class="pos-sec">Sent to kitchen</div>${sent.map((i) => `<div class="pos-l sent"><span>${i.qty} × ${esc(i.name)}${i.note ? ` <i>(${esc(i.note)})</i>` : ""}${i.src === "qr" ? ' <span class="pill">QR</span>' : ""}</span><span class="num">${inr2(i.qty * i.price)}</span>${can() ? `<button class="pos-x" data-rm="${i.id}" aria-label="Remove ${esc(i.name)}">✕</button>` : ""}</div>`).join("")}` : ""}
      ${P.cart.length ? `<div class="pos-sec">New</div>${P.cart.map((l, n) => `<div class="pos-l new"><span>${esc(l.name)}<input data-note="${n}" value="${esc(l.note)}" placeholder="+ note" aria-label="Note for ${esc(l.name)}"></span>
        <span class="pos-qty"><button data-dec="${n}" aria-label="One less">−</button><b class="num">${l.qty}</b><button data-inc="${n}" aria-label="One more">+</button></span><span class="num">${inr2(l.qty * l.price)}</span></div>`).join("")}` : ""}
      ${!sent.length && !P.cart.length ? `<p class="muted small" style="padding:20px 0;text-align:center">Tap items to add them.</p>` : ""}</div>
    <div class="pos-tot">${c.disc || c.serv || c.tax ? `<div><span>Subtotal</span><span class="num">${inr2(c.sub)}</span></div>${c.serv ? `<div><span>Service</span><span class="num">${inr2(c.serv)}</span></div>` : ""}${c.tax ? `<div><span>GST ${+P.d.settings.gst_rate}%${P.d.settings.gst_inclusive ? " incl." : ""}</span><span class="num">${inr2(c.tax)}</span></div>` : ""}` : ""}
      <div class="g"><span>Total</span><span class="num">${inr(c.total)}</span></div></div>
    <div class="pos-act">
      <button class="btn" id="pos-kot" ${can() && P.cart.length ? "" : "disabled"}>🧾 KOT${P.cart.length ? ` (${P.cart.reduce((t, l) => t + l.qty, 0)})` : ""}</button>
      <button class="btn" id="pos-bill" ${can() && items ? "" : "disabled"}>₹ Bill…</button>
      <button class="btn primary pos-cash" id="pos-cash" ${can() && items ? "" : "disabled"}>✓ Cash ${inr(c.total)}</button>
      ${x.table_id && x.orders.length ? `<button class="btn ghost sm" id="pos-move" ${can() ? "" : "disabled"}>Move table</button>` : ""}</div>`;
  wireCart(el);
}
function wireCart(el) {
  const x = P.x;
  el.onclick = async (e) => {
    const i = e.target.closest("[data-inc]"), d = e.target.closest("[data-dec]"), rm = e.target.closest("[data-rm]");
    if (i) { P.cart[+i.dataset.inc].qty++; drawCart(); drawItems(); return; }
    if (d) { const c = P.cart[+d.dataset.dec]; c.qty--; if (c.qty <= 0) P.cart.splice(+d.dataset.dec, 1); drawCart(); drawItems(); return; }
    if (rm) { if (!rm.dataset.sure) { rm.dataset.sure = 1; rm.textContent = "Remove?"; rm.classList.add("sure"); setTimeout(() => { if (rm.isConnected) { delete rm.dataset.sure; rm.textContent = "✕"; rm.classList.remove("sure"); } }, 4000); return; }
      try { await q(sb.rpc("pos_remove_item", { p_item: rm.dataset.rm })); await refreshOpen(); toast("Removed"); } catch (err) { toast(err.message, "error"); } return; }
  };
  el.oninput = (e) => { const n = e.target.dataset.note; if (n != null) P.cart[+n].note = e.target.value; };
  const kot = $("#pos-kot", el); if (kot) kot.onclick = () => guardBtn(kot, sendKot);
  const bill = $("#pos-bill", el); if (bill) bill.onclick = () => guardBtn(bill, async () => { if (P.cart.length) await sendKot(); P.settle = { mode: "cash", split: { cash: 0, upi: 0, card: 0 }, disc: 0, pct: false, name: "", phone: "" }; drawCart(); });
  const cash = $("#pos-cash", el); if (cash) cash.onclick = () => guardBtn(cash, async () => { if (P.cart.length) await sendKot(); await settle({ mode: "cash", disc: 0, pct: false }); });
  const mv = $("#pos-move", el); if (mv) mv.onclick = () => formModal({ title: `Move ${x.label} to`, submitLabel: "Move", fields: [{ key: "to", label: "Table", type: "select", options: P.d.tables.filter((t) => t.id !== x.table_id).map((t) => [t.id, t.label + (groups().get("t:" + t.id) ? " (running: joins it)" : "")]) }],
    onSave: async (v) => { const r = await q(sb.rpc("pos_move", { p_business: BID(), p_from: x.table_id, p_to: v.to })); toast(`Moved to ${r.to}`); P.view = "tables"; P.x = null; await reload(); } });
}
const guardBtn = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (err) { toast(err.message, "error"); } if (btn.isConnected) btn.disabled = false; };
async function sendKot() {
  const x = P.x, cart = P.cart;
  const r = await q(sb.rpc("pos_kot", { p_business: BID(), p: { table_id: x.table_id || null, kind: x.kind, ref: x.ref || null, items: cart.map((c) => ({ item_id: c.item_id, qty: c.qty, note: c.note })) } }));
  printKot(r, cart, x); x.ref = r.ref; x.label = r.label; x.key = x.table_id ? "t:" + x.table_id : "r:" + r.ref; P.cart = []; await refreshOpen(); toast(`KOT ${r.order_no} sent`);
}
function drawSettle(el) {
  const S = P.settle, c = calc(sentLines(P.x), S.disc, S.pct);
  const paidSplit = Object.values(S.split).reduce((t, v) => t + v, 0);
  el.innerHTML = `<div class="pos-ch"><b>Bill · ${esc(P.x.label)}</b><button class="btn sm ghost" data-set="back">← Order</button></div>
    <div class="pos-lines">${sentLines(P.x).map((i) => `<div class="pos-l sent"><span>${i.qty} × ${esc(i.name)}</span><span class="num">${inr2(i.qty * i.price)}</span></div>`).join("")}</div>
    <div class="pos-set"><label>Discount <span class="row" style="gap:6px;flex-wrap:nowrap"><input id="ps-d" type="number" min="0" step="1" value="${S.disc || ""}" placeholder="0" style="width:90px"><select id="ps-dt" style="width:auto"><option value="amount">₹</option><option value="percent" ${S.pct ? "selected" : ""}>%</option></select></span></label>
      <details ${S.name || S.phone ? "open" : ""}><summary class="small">+ Customer (name, WhatsApp)</summary><div class="row" style="gap:6px;margin-top:6px"><input id="ps-n" value="${esc(S.name)}" placeholder="Name" style="flex:1">${phoneInput("ps-p", { value: S.phone, placeholder: "WhatsApp number" })}</div></details></div>
    <div class="pos-tot"><div><span>Subtotal</span><span class="num">${inr2(c.sub)}</span></div>${c.disc ? `<div><span>Discount</span><span class="num">−${inr2(c.disc)}</span></div>` : ""}${c.serv ? `<div><span>Service ${+P.d.settings.service_charge}%</span><span class="num">${inr2(c.serv)}</span></div>` : ""}${c.tax ? `<div><span>GST ${+P.d.settings.gst_rate}%${P.d.settings.gst_inclusive ? " incl." : ""}</span><span class="num">${inr2(c.tax)}</span></div>` : ""}${Math.abs(c.round) >= 0.01 ? `<div><span>Round off</span><span class="num">${inr2(c.round)}</span></div>` : ""}
      <div class="g"><span>Total</span><span class="num">${inr(c.total)}</span></div></div>
    <div class="pos-pay">${[...MODES, ["split", "Split"], ["unpaid", "Unpaid"]].map(([k, l]) => `<button type="button" data-pm="${k}" aria-pressed="${S.mode === k}">${l}</button>`).join("")}</div>
    ${S.mode === "split" ? `<div class="pos-split">${MODES.map(([k, l]) => `<label>${l}<input data-sp="${k}" type="number" min="0" step="1" value="${S.split[k] || ""}" placeholder="0"></label>`).join("")}<p class="small">${paidSplit === c.total ? `<span style="color:var(--good)">✓ Adds up</span>` : paidSplit < c.total ? `${inr(c.total - paidSplit)} left (stays due)` : `<span style="color:var(--bad)">${inr(paidSplit - c.total)} too much</span>`}</p></div>` : ""}
    <div class="pos-act"><button class="btn primary pos-cash" id="ps-go">${S.mode === "unpaid" ? "Save unpaid & print" : S.mode === "split" ? "Settle & print" : `✓ ${MODES.find((m) => m[0] === S.mode)[1]} ${inr(c.total)} · print`}</button></div>`;
  const re = () => { const pos = document.activeElement?.id; drawCart(); if (pos) { const f = $("#" + pos); if (f) { f.focus(); const v = f.value; if (f.setSelectionRange && f.type !== "number") f.setSelectionRange(v.length, v.length); } } };
  $("#ps-d", el).oninput = (e) => { S.disc = +e.target.value || 0; re(); }; $("#ps-dt", el).onchange = (e) => { S.pct = e.target.value === "percent"; re(); };
  $("#ps-n", el).oninput = (e) => (S.name = e.target.value);
  el.onclick = (e) => { const b = e.target.closest("[data-pm]"); if (b) { S.mode = b.dataset.pm; if (S.mode === "split" && !paidSplit) S.split.cash = calc(sentLines(P.x), S.disc, S.pct).total; drawCart(); }
    if (e.target.closest('[data-set="back"]')) { P.settle = null; drawCart(); } };
  el.oninput = (e) => { if (e.target.dataset.sp) { S.split[e.target.dataset.sp] = +e.target.value || 0; re(); } };
  $("#ps-go", el).onclick = (e) => guardBtn(e.currentTarget, () => { S.phone = readPhone("ps-p", el) || ""; return settle(S); });
}
// Save the bill. Single payment modes are saved as "unpaid" then paid in full, so the amount always matches the database's total exactly.
async function settle(S) {
  const x = P.x;
  const base = { table_id: x.table_id || null, ref: x.table_id ? null : x.ref, discount: S.disc || 0, discount_type: S.pct ? "percent" : "amount", customer_name: (S.name || "").trim(), customer_phone: S.phone || "" };
  let b;
  if (S.mode === "split") b = await q(sb.rpc("pos_bill", { p_business: BID(), p: { ...base, payments: Object.entries(S.split).filter(([, a]) => a > 0).map(([mode, amount]) => ({ mode, amount })) } }));
  else { b = await q(sb.rpc("pos_bill", { p_business: BID(), p: { ...base, unpaid: true } }));
    if (S.mode !== "unpaid" && +b.due > 0) b = await q(sb.rpc("pos_bill_pay", { p_bill: b.id, p_mode: S.mode, p_amount: +b.due })); }
  printBill(b); toast(b.status === "paid" ? `Bill ${b.bill_no} · ${inr(b.total)} paid ✓` : `Bill ${b.bill_no} saved · due ${inr(b.due)}`);
  P.view = "tables"; P.x = null; P.settle = null; await reload();
}
async function refreshOpen() { const x = P.x; await load(); const g = groups().get(x.table_id ? "t:" + x.table_id : "r:" + x.ref); x.orders = g ? g.orders : []; x.total = g ? g.total : 0; if (g) x.label = g.label; drawCart(); drawItems(); }
const reload = async () => { await load(); draw(); };

const tryPrint = (lines, html) => printReceipt(lines, html).catch((err) => { toast(`Printer: ${err.message}. Opening the normal print window.`, "error"); html(); });
function printKot(r, cart, x) {
  const when = new Date().toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" });
  return tryPrint([{ text: `KOT ${r.order_no}`, big: true, bold: true }, { text: `${r.label}${x.kind !== "dine_in" ? " - " + x.kind : ""}`, bold: true, big: true }, { text: when }, { rule: true },
    ...cart.flatMap((c) => [{ text: `${c.qty} x ${c.name}`, bold: true, big: true }, ...(c.note ? [{ text: `  -> ${c.note}` }] : [])]), { rule: true }], () => printHTML(`<div style="font-family:ui-monospace,monospace;width:72mm;font-size:15px"><b style="font-size:20px">KOT ${r.order_no}</b><br><b style="font-size:18px">${esc(r.label)}</b>${x.kind !== "dine_in" ? ` · ${x.kind}` : ""}<br>${new Date().toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" })}<hr>
    ${cart.map((c) => `<div><b>${c.qty} × ${esc(c.name)}</b>${c.note ? `<br>&nbsp;&nbsp;→ ${esc(c.note)}` : ""}</div>`).join("")}<hr></div>`, `KOT ${r.order_no}`));
}

// ---------- bill ----------
function printBill(b) {
  const st = P.d.settings, biz = ctx().D.biz, row = (l, v, bold) => `<div style="display:flex;justify-content:space-between${bold ? ";font-weight:700;font-size:17px" : ""}"><span>${l}</span><span>${v}</span></div>`;
  const R = (n) => "Rs." + (+n).toFixed(2), when = new Date(b.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  const lines = [{ text: biz.name, big: true, bold: true, center: true }, ...(biz.city ? [{ text: biz.city, center: true }] : []), ...(st.gstin ? [{ text: "GSTIN " + st.gstin, center: true }] : []), { rule: true },
    { left: `Bill ${b.bill_no}`, right: b.table_label }, { text: when }, ...(b.customer_name ? [{ text: b.customer_name }] : []), { rule: true },
    ...(b.items || []).map((l) => ({ left: `${l.qty} x ${l.name}`, right: R(l.amount) })), { rule: true }, { left: "Subtotal", right: R(b.subtotal) },
    ...(+b.discount ? [{ left: "Discount", right: "-" + R(b.discount) }] : []), ...(+b.service ? [{ left: "Service charge", right: R(b.service) }] : []),
    ...(+b.tax ? [{ left: `CGST ${+b.tax_rate / 2}%`, right: R(b.tax / 2) }, { left: `SGST ${+b.tax_rate / 2}%`, right: R(b.tax / 2) }] : []), ...(Math.abs(+b.round_off) >= 0.01 ? [{ left: "Round off", right: R(b.round_off) }] : []),
    { left: "TOTAL", right: "Rs." + Math.round(b.total), bold: true }, ...(b.payments || []).map((p) => ({ left: p.mode.toUpperCase(), right: R(p.amount) })), ...(+b.due > 0 ? [{ left: "DUE", right: R(b.due), bold: true }] : []),
    { rule: true }, { text: st.bill_footer || "Thank you! Visit again.", center: true }];
  return tryPrint(lines, () => printHTML(`<div style="font-family:ui-monospace,monospace;width:72mm;font-size:13px"><div style="text-align:center"><b style="font-size:17px">${esc(biz.name)}</b>${biz.city ? `<br>${esc(biz.city)}` : ""}${st.gstin ? `<br>GSTIN ${esc(st.gstin)}` : ""}</div><hr>
    Bill ${b.bill_no} · ${esc(b.table_label)}<br>${new Date(b.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}${b.customer_name ? `<br>${esc(b.customer_name)}` : ""}<hr>
    ${(b.items || []).map((l) => row(`${l.qty} × ${esc(l.name)}`, inr2(l.amount))).join("")}<hr>
    ${row("Subtotal", inr2(b.subtotal))}${+b.discount ? row("Discount", "−" + inr2(b.discount)) : ""}${+b.service ? row("Service charge", inr2(b.service)) : ""}${+b.tax ? `${row(`CGST ${+b.tax_rate / 2}%`, inr2(b.tax / 2))}${row(`SGST ${+b.tax_rate / 2}%`, inr2(b.tax / 2))}` : ""}${Math.abs(+b.round_off) >= 0.01 ? row("Round off", inr2(b.round_off)) : ""}
    ${row("TOTAL", inr(b.total), true)}${(b.payments || []).map((p) => row(p.mode.toUpperCase(), inr2(p.amount))).join("")}${+b.due > 0 ? row("DUE", inr2(b.due), true) : ""}<hr>
    <div style="text-align:center">${esc(st.bill_footer || "Thank you! Visit again.")}</div></div>`, `Bill ${b.bill_no}`));
}
function printerForm() {
  const c = printerCfg();
  const m = openModal(`<div class="modal-head"><h2>🖨️ Printer for KOTs and bills</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">Saved on this phone / computer only. Each device can use its own printer.</p>
    <div class="list">${[["browser", "Normal print window", "Any printer this device can already print to (Wi-Fi, USB, or Android's print service)."],
      ["bluetooth", "Bluetooth printer (direct)", bleSupported() ? "For Bluetooth Low Energy thermal printers. Chrome on Android, Windows or Mac. Connect once each time you open the POS." : "This browser can't use Bluetooth. Use Chrome on Android or a computer."],
      ["rawbt", "Bluetooth printer via RawBT app (Android)", "Works with almost every Bluetooth thermal printer, including older ones. Install the free RawBT app, pair the printer in RawBT once, then print from here."]]
      .map(([k, t, d]) => `<label class="item" style="cursor:pointer;align-items:flex-start"><input type="radio" name="pr-mode" value="${k}" ${c.mode === k ? "checked" : ""} ${k === "bluetooth" && !bleSupported() ? "disabled" : ""} style="margin-top:4px;width:auto;flex:none;min-height:0"><div class="grow"><b>${t}</b><span class="muted small">${d}</span></div></label>`).join("")}</div>
    <div class="field" style="margin-top:12px"><label for="pr-w">Paper width</label><select id="pr-w"><option value="32" ${+c.width === 32 ? "selected" : ""}>58 mm (2 inch)</option><option value="48" ${+c.width === 48 ? "selected" : ""}>80 mm (3 inch)</option></select></div>
    <p class="small" id="pr-st" style="margin:10px 0 0">${c.mode === "bluetooth" ? (bleConnected() ? `✓ Connected to ${esc(printerName())}` : printerName() ? `Last used: ${esc(printerName())}. Tap Connect.` : "Not connected yet.") : ""}</p>
    <div class="modal-foot"><button class="btn" id="pr-test">Test print</button><button class="btn primary" id="pr-con">Connect Bluetooth printer</button><button class="btn primary" id="pr-save">Save</button></div>`);
  const mode = () => m.querySelector('[name="pr-mode"]:checked')?.value || "browser";
  const sync = () => { $("#pr-con", m).hidden = mode() !== "bluetooth"; };
  const save = () => savePrinterCfg({ ...printerCfg(), mode: mode(), width: +$("#pr-w", m).value });
  sync(); m.querySelectorAll('[name="pr-mode"]').forEach((r) => (r.onchange = () => { save(); sync(); }));
  $("#pr-w", m).onchange = save;
  $("#pr-con", m).onclick = async () => { try { save(); const n = await connectBle(); $("#pr-st", m).textContent = `✓ Connected to ${n}`; toast("Printer connected"); } catch (err) { if (err.name !== "NotFoundError") toast(err.message, "error"); } };
  $("#pr-test", m).onclick = () => { save(); tryPrint([{ text: ctx().D.biz.name, big: true, bold: true, center: true }, { text: "Printer test", center: true }, { rule: true }, { left: "1 x Test item", right: "Rs.99.00" }, { left: "TOTAL", right: "Rs.99", bold: true }, { rule: true }, { text: "If you can read this, the printer works.", center: true }],
    () => printHTML(`<div style="font-family:ui-monospace,monospace;width:72mm"><b>${esc(ctx().D.biz.name)}</b><br>Printer test<hr>If you can read this, the printer works.</div>`, "Printer test")); };
  $("#pr-save", m).onclick = () => { save(); closeModal(); toast("Printer saved"); draw(); };
}
function settingsForm() {
  const s = P.d.settings;
  formModal({ title: "Bill settings", submitLabel: "Save", values: { gst_rate: String(+s.gst_rate || 0), gst_inclusive: !!s.gst_inclusive, service_charge: +s.service_charge || 0, gstin: s.gstin || "", bill_footer: s.bill_footer || "" },
    fields: [{ key: "gst_rate", label: "GST on food", type: "select", options: [["0", "No GST"], ["5", "5% (most restaurants)"], ["12", "12%"], ["18", "18%"], ["28", "28%"]] },
      { key: "gst_inclusive", label: "Menu prices already include GST", type: "checkbox" },
      { key: "service_charge", label: "Service charge %", type: "number", min: 0, max: 20, step: "0.5", help: "Optional. Customers can ask to remove it, so keep 0 unless you show it on the menu." },
      { key: "gstin", label: "GSTIN (printed on the bill)", placeholder: "Optional" }, { key: "bill_footer", label: "Line at the bottom of the bill", full: true, placeholder: "Thank you! Visit again." }],
    onSave: async (v) => { await q(sb.from("menu_settings").upsert({ business_id: BID(), gst_rate: +v.gst_rate, gst_inclusive: !!v.gst_inclusive, service_charge: +v.service_charge || 0, gstin: (v.gstin || "").trim().toUpperCase(), bill_footer: (v.bill_footer || "").trim(), updated_at: new Date().toISOString() }));
      toast("Bill settings saved"); await reload(); } });
}

document.addEventListener("click", async (e) => {
  if (!$("#pos-view")) return;
  const cat = e.target.closest("#pos-cats [data-cat]"); if (cat) { P.cat = cat.dataset.cat; $$("#pos-cats [data-cat]").forEach((y) => y.setAttribute("aria-pressed", y === cat)); return drawItems(); }
  const it = e.target.closest("#pos-items [data-it]"); if (it) { const m = P.d.items.find((i) => i.id === it.dataset.it), c = P.cart.find((y) => y.item_id === m.id && !y.note);
    if (c) c.qty++; else P.cart.push({ item_id: m.id, name: m.name, price: +m.price, qty: 1, note: "" }); P.settle = null; drawCart(); drawItems(); return; }
  const el = e.target.closest("[data-p]"); if (!el || !$("#pos-view").contains(el)) return;
  const a = el.dataset.p, id = el.dataset.id;
  try {
    if (a === "view") { if (P.view === "order" && P.cart.length && !el.dataset.sure) { el.dataset.sure = 1; return toast(`${P.cart.length} new item(s) not sent. Tap again to leave without them.`, "error"); } P.view = id; P.x = null; P.cart = []; P.settle = null; return draw(); }
    if (a === "sheet") { P.sheet = !P.sheet; $(".pos-ord")?.classList.toggle("sheet-open", P.sheet); return; }
    if (a === "open") return openOrder(id);
    if (a === "new") { const kind = el.dataset.kind; return openOrder("new", { key: "new", table_id: null, ref: null, label: kind === "takeaway" ? "New takeaway" : "New delivery", kind, orders: [], total: 0 }); }
    if (a === "settings") return settingsForm();
    if (a === "printer") return printerForm();
    const b = [...P.d.bills, ...P.d.unpaid].find((x) => x.id === id); if (!b) return;
    if (a === "reprint") return printBill(b);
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
  window.addEventListener("hashchange", () => { if (!A.isRoute("pos")) document.body.classList.remove("pos-mode"); });
  api.VIEWS.pos = () => `<div id="pos-view"><div class="loading"><span class="spinner"></span></div></div>`;
  api.after.pos = async () => {
    document.body.classList.add("pos-mode");
    try { await load(); draw(); } catch (e) { $("#pos-view").innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
    clearInterval(P.timer);
    P.timer = setInterval(async () => { if (!A.isRoute("pos")) { document.body.classList.remove("pos-mode"); return clearInterval(P.timer); }
      if (document.querySelector(".modal") || P.view === "order") return; try { await load(); draw(); } catch {} }, 15000);
  };
}
