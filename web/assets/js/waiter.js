// Waiter app (route #waiter, full screen, phone first): tables by section, takeaway, delivery, Zomato / Swiggy orders,
// add items (search, short codes, sizes & add-ons, notes), send KOT, print the bill or collect payment, plus live
// "Call waiter" requests from the QR menu and "ready to serve" alerts from the kitchen. Uses the same server
// functions as the POS (pos_kot, pos_bill, pos_mark_printed), so prices, stock and reports stay in one place.
import { sb, q } from "./sb.js";
import { $, esc, inr, inr2, toast, openModal, closeModal, formModal } from "./ui.js";
import { printReceipt } from "./btprint.js";

let A = null;
const BID = () => A.ctx().D.biz.id;
const W = { view: "tables", d: null, x: null, cart: [], cat: "", q: "", timer: null, seenCalls: new Set(), seenReady: new Set(), first: true };
const APPS = { zomato: "Zomato", swiggy: "Swiggy", boh: "Back of House Co" };
const APP_TAB = { zomato: "Zomato", swiggy: "Swiggy", boh: "BOH Co" };
const KIND = { dine_in: "Table", takeaway: "Takeaway", delivery: "Delivery" };
const CALL = { waiter: ["🙋", "Needs a waiter"], water: ["💧", "Water"], bill: ["🧾", "Wants the bill"], cutlery: ["🍴", "Cutlery"] };
const mins = (t) => Math.max(0, Math.round((Date.now() - new Date(t)) / 6e4));

async function load() {
  const b = BID(), from24 = new Date(Date.now() - 24 * 36e5).toISOString();
  const [tables, items, cats, settings, open, calls] = await Promise.all([
    q(sb.from("dining_tables").select("id,label,sort,section").eq("business_id", b).eq("active", true).order("sort").order("label")),
    q(sb.from("menu_items").select("id,name,price,food_type,available,category_id,sort,short_code,options,combo").eq("business_id", b).order("sort").order("name")),
    q(sb.from("menu_categories").select("id,name,sort").eq("business_id", b).eq("active", true).order("sort")),
    q(sb.from("menu_settings").select("*").eq("business_id", b).maybeSingle()).catch(() => null),
    q(sb.from("orders").select("id,order_no,table_id,table_label,kind,pos_ref,channel,channel_ref,source,status,total,created_at,printed_at,customer_name,order_items(id,item_id,name,qty,price,note)")
      .eq("business_id", b).is("bill_id", null).neq("status", "cancelled").gte("created_at", from24).order("created_at")),
    q(sb.from("table_calls").select("*").eq("business_id", b).eq("status", "new").gte("created_at", new Date(Date.now() - 3 * 36e5).toISOString()).order("created_at")).catch(() => []),
  ]);
  W.d = { tables, items, cats, settings: settings || {}, open, calls };
  // new calls / ready dishes → sound + vibrate (not on first load)
  const newCalls = calls.filter((c) => !W.seenCalls.has(c.id)), ready = open.filter((o) => o.status === "ready" && !W.seenReady.has(o.id));
  if (!W.first && (newCalls.length || ready.length)) { beep(); try { navigator.vibrate?.([200, 100, 200]); } catch {} }
  calls.forEach((c) => W.seenCalls.add(c.id)); open.filter((o) => o.status === "ready").forEach((o) => W.seenReady.add(o.id)); W.first = false;
}
function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.3].forEach((t) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 988; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(0.3, a.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + t + 0.25); o.start(a.currentTime + t); o.stop(a.currentTime + t + 0.25); }); } catch {} }
function groups() {
  const m = new Map();
  for (const o of W.d.open) {
    const key = o.kind === "dine_in" && o.table_id ? "t:" + o.table_id : "r:" + (o.pos_ref || o.id);
    if (!m.has(key)) m.set(key, { key, table_id: o.kind === "dine_in" ? o.table_id : null, ref: o.kind === "dine_in" ? null : o.pos_ref, label: o.table_label, kind: o.kind, channel: o.channel, orders: [], total: 0, first: o.created_at });
    const g = m.get(key); g.orders.push(o); g.total += +o.total;
  }
  for (const g of m.values()) g.printed = g.orders.every((o) => o.printed_at);
  return m;
}
const sent = (x) => (x?.orders || []).flatMap((o) => o.order_items.map((i) => ({ ...i, order_status: o.status, order_id: o.id })));
const calc = (lines, channel) => { const st = W.d.settings, sub = lines.reduce((t, l) => t + l.qty * l.price, 0);
  const byApp = channel && (st.channels?.[channel]?.gst_by_platform ?? (channel === "zomato" || channel === "swiggy"));
  if (byApp) return Math.round(sub);
  const serv = channel ? 0 : Math.round(sub * (+st.service_charge || 0)) / 100, base = sub + serv;
  const tot = !+st.gst_rate ? base : st.gst_inclusive ? base : base * (1 + +st.gst_rate / 100); return Math.round(tot); };

function draw() {
  const el = $("#waiter-view"); if (!el || !W.d) return;
  const g = groups(), calls = W.d.calls, ready = W.d.open.filter((o) => o.status === "ready"), appsOn = Object.keys(APPS).filter((k) => W.d.settings.channels?.[k]?.on);
  const tab = (v, l, n = 0) => `<button type="button" data-w="tab" data-v="${v}" aria-pressed="${W.view === v}">${l}${n ? ` <b class="w-badge">${n}</b>` : ""}</button>`;
  const top = `<div class="w-top"><a href="#dashboard" class="w-back" aria-label="Back to dashboard">←</a><b>${esc(A.ctx().D.biz.name)}</b><span class="w-me">${esc(A.ctx().D.me?.name || "")}</span></div>
    <div class="w-tabs">${tab("tables", "Tables")}${tab("takeaway", "Takeaway", [...g.values()].filter((x) => x.kind === "takeaway").length)}${tab("delivery", "Delivery", [...g.values()].filter((x) => x.kind === "delivery").length)}
      ${tab("alerts", "🔔 Alerts", calls.length + ready.length)}</div>`;
  if (W.view === "order") return (el.innerHTML = orderView());
  let body = "";
  if (W.view === "tables") {
    const secs = {}; W.d.tables.forEach((t) => (secs[t.section || ""] = secs[t.section || ""] || []).push(t));
    body = Object.entries(secs).map(([s, ts]) => `${s ? `<h3 class="w-sec">${esc(s)}</h3>` : ""}<div class="w-grid">${ts.map((t) => { const x = g.get("t:" + t.id), c = calls.filter((k) => k.table_id === t.id).length;
      return `<button type="button" class="w-t ${x ? (x.printed ? "printed" : mins(x.first) > 90 ? "late" : "busy") : ""}" data-w="open" data-k="t:${t.id}" data-t="${t.id}"><b>${esc(t.label)}</b>
        ${x ? `<span>${inr(calc(sent(x)))} · ${mins(x.first)}m</span>${x.printed ? "<i>bill printed</i>" : ""}` : "<span>Free</span>"}${c ? `<em>🙋 ${c}</em>` : ""}</button>`; }).join("")}</div>`).join("") || `<p class="muted">No tables yet. Add them in QR menu → Tables.</p>`;
  } else if (W.view === "takeaway" || W.view === "delivery") {
    const list = [...g.values()].filter((x) => x.kind === W.view);
    body = `<div class="w-new"><button class="btn primary" data-w="new" data-v="${W.view}">+ New ${W.view}</button>${W.view === "delivery" ? appsOn.map((k) => `<button class="btn" data-w="new" data-v="${k}">+ ${APP_TAB[k]}</button>`).join("") : ""}</div>
      <div class="list">${list.map((x) => `<button type="button" class="item w-row" data-w="open" data-k="${esc(x.key)}"><div class="grow"><b>${x.channel ? `<span class="pos-app app-${x.channel}">${APPS[x.channel]}</span> ` : ""}${esc(x.label)}</b>
        <span class="small muted">${sent(x).reduce((t, i) => t + i.qty, 0)} items · ${mins(x.first)} min</span></div><b class="num">${inr(calc(sent(x), x.channel))}</b></button>`).join("") || `<p class="muted small">No open ${W.view} orders.</p>`}</div>`;
  } else {
    body = `<div class="list">${calls.map((c) => `<div class="item w-call"><span style="font-size:26px">${CALL[c.kind][0]}</span><div class="grow"><b>${esc(c.table_label)}</b><span class="small">${CALL[c.kind][1]} · ${mins(c.created_at)} min ago</span></div>
        <button class="btn sm primary" data-w="calldone" data-id="${c.id}">Done</button></div>`).join("")}
      ${ready.map((o) => `<div class="item w-call"><span style="font-size:26px">🍽️</span><div class="grow"><b>${esc(o.table_label)} · #${o.order_no}</b><span class="small">Ready to serve: ${o.order_items.map((i) => `${i.qty}× ${esc(i.name)}`).join(", ")}</span></div>
        <button class="btn sm primary" data-w="served" data-id="${o.id}">Served</button></div>`).join("")}</div>
      ${calls.length + ready.length ? "" : `<p class="muted" style="text-align:center;margin-top:30px">Nothing waiting. Guests' "Call waiter" taps and dishes the kitchen marks ready show up here with a sound.</p>`}`;
  }
  el.innerHTML = top + `<div class="w-body">${body}</div>`;
}

function orderView() {
  const x = W.x, lines = sent(x), live = W.d.items.filter((i) => i.available), ql = W.q.trim().toLowerCase();
  const shown = live.filter((i) => (!W.cat || i.category_id === W.cat) && (!ql || i.name.toLowerCase().includes(ql) || (i.short_code || "").toLowerCase() === ql))
    .sort((a, b) => ((b.short_code || "").toLowerCase() === ql) - ((a.short_code || "").toLowerCase() === ql)).slice(0, 80);
  const cartQty = W.cart.reduce((t, l) => t + l.qty, 0), all = [...lines, ...W.cart.map((l) => ({ ...l }))], total = calc(all, x.channel);
  return `<div class="w-top"><button type="button" class="w-back" data-w="back" aria-label="Back">←</button><b>${x.channel ? `<span class="pos-app app-${x.channel}">${APPS[x.channel]}</span> ` : ""}${esc(x.label)}</b><span class="w-me">${inr(total)}</span></div>
    <div class="w-search"><input id="w-q" type="search" placeholder="Search dish or code" value="${esc(W.q)}" autocomplete="off"></div>
    <div class="w-cats"><button type="button" class="chip" data-w="cat" data-v="" aria-pressed="${!W.cat}">All</button>${W.d.cats.map((c) => `<button type="button" class="chip" data-w="cat" data-v="${c.id}" aria-pressed="${W.cat === c.id}">${esc(c.name)}</button>`).join("")}</div>
    <div class="w-body w-items">${shown.map((i) => { const n = W.cart.filter((l) => l.item_id === i.id).reduce((t, l) => t + l.qty, 0);
      return `<div class="w-it"><div class="grow"><b>${esc(i.name)}</b><span class="small muted">${inr(i.price)}${i.short_code ? ` · ${esc(i.short_code)}` : ""}${(i.options || []).length ? " · options" : ""}</span></div>
        ${n ? `<span class="pos-qty"><button type="button" data-w="dec" data-id="${i.id}" aria-label="One less">−</button><b class="num">${n}</b><button type="button" data-w="add" data-id="${i.id}" aria-label="One more">+</button></span>` : `<button type="button" class="btn sm" data-w="add" data-id="${i.id}">Add</button>`}</div>`; }).join("") || `<p class="muted small">No dishes match.</p>`}</div>
    <div class="w-foot">
      ${lines.length ? `<details class="w-sent"><summary>${lines.reduce((t, i) => t + i.qty, 0)} sent to kitchen</summary>${lines.map((i) => `<div class="small">${i.qty} × ${esc(i.name)}${i.note ? ` <i>(${esc(i.note)})</i>` : ""}${i.order_status === "ready" ? " · <b>ready</b>" : ""}</div>`).join("")}</details>` : ""}
      ${W.cart.length ? `<div class="w-cart">${W.cart.map((l, k) => `<div class="small row" style="gap:6px;flex-wrap:nowrap"><span style="flex:1">${l.qty} × ${esc(l.name)}${l.note ? ` <i>(${esc(l.note)})</i>` : ""}</span><button type="button" class="btn sm ghost" data-w="note" data-i="${k}">Note</button></div>`).join("")}</div>` : ""}
      <div class="w-acts">${W.cart.length ? `<button class="btn primary" data-w="kot" style="flex:2">Send KOT (${cartQty})</button>` : ""}
        ${lines.length && !W.cart.length ? `<button class="btn" data-w="print">🖨️ Print bill</button>${A.can("menu") ? `<button class="btn primary" data-w="pay">Collect ${inr(calc(lines, x.channel))}</button>` : ""}` : ""}</div></div>`;
}

function optPicker(m) {
  const pick = {}; (m.options || []).forEach((g) => (pick[g.n] = g.min >= 1 && g.max === 1 && g.c[0] ? [g.c[0].n] : []));
  let qty = 1, note = "";
  const md = openModal(`<div class="modal-head"><h2>${esc(m.name)}</h2><button class="btn ghost" data-close>Close</button></div><div id="wo-b"></div>
    <div class="field"><label for="wo-n">Note for the kitchen</label><input id="wo-n" placeholder="Less spicy, no onion…"></div>
    <div class="modal-foot" style="justify-content:space-between"><span class="pos-qty"><button type="button" id="wo-m">−</button><b class="num" id="wo-q">1</b><button type="button" id="wo-p">+</button></span><button class="btn primary" id="wo-go">Add</button></div>`);
  const price = () => +m.price + (m.options || []).reduce((t, g) => t + (pick[g.n] || []).reduce((s, n) => s + +(g.c.find((c) => c.n === n)?.p || 0), 0), 0);
  const draw2 = () => { md.querySelector("#wo-b").innerHTML = (m.options || []).map((g) => `<p class="small" style="margin:10px 0 4px"><b>${esc(g.n)}</b>${g.min ? " (pick " + (g.max === 1 ? "one" : `${g.min}–${g.max}`) + ")" : g.max ? ` (up to ${g.max})` : ""}</p>
      <div class="chips">${g.c.map((c) => `<button type="button" class="chip" data-g="${esc(g.n)}" data-c="${esc(c.n)}" aria-pressed="${(pick[g.n] || []).includes(c.n)}">${esc(c.n)}${+c.p ? ` +${inr(c.p)}` : ""}</button>`).join("")}</div>`).join("");
    md.querySelector("#wo-go").textContent = `Add · ${inr(price() * qty)}`; md.querySelector("#wo-q").textContent = qty; };
  draw2();
  md.addEventListener("click", (e) => { const c = e.target.closest("[data-c]");
    if (c) { const g = m.options.find((y) => y.n === c.dataset.g), cur = pick[g.n] || [], n = c.dataset.c;
      pick[g.n] = cur.includes(n) ? (g.min >= 1 && cur.length <= g.min ? cur : cur.filter((y) => y !== n)) : g.max === 1 ? [n] : g.max && cur.length >= g.max ? cur : [...cur, n]; draw2(); }
    if (e.target.id === "wo-m") { qty = Math.max(1, qty - 1); draw2(); } if (e.target.id === "wo-p") { qty = Math.min(50, qty + 1); draw2(); }
    if (e.target.id === "wo-go") { const bad = (m.options || []).find((g) => (pick[g.n] || []).length < (g.min || 0)); if (bad) return toast(`Pick ${bad.n}`, "error");
      note = md.querySelector("#wo-n").value.trim();
      const o = Object.entries(pick).flatMap(([g, cs]) => cs.map((c) => [g, c])), label = o.map(([, c]) => c).join(", ");
      W.cart.push({ key: m.id + "|" + label + "|" + note + "|" + Math.random(), item_id: m.id, name: m.name + (label ? ` (${label})` : ""), price: price(), qty, note, o }); closeModal(); draw(); } });
}
function addItem(id) { const m = W.d.items.find((i) => i.id === id); if (!m) return;
  if ((m.options || []).length) return optPicker(m);
  const l = W.cart.find((y) => y.item_id === id && !y.o?.length && !y.note); if (l) l.qty++; else W.cart.push({ key: id + Math.random(), item_id: id, name: m.name, price: +m.price, qty: 1, note: "", o: [] }); draw(); }
function decItem(id) { const i = W.cart.map((l) => l.item_id).lastIndexOf(id); if (i < 0) return; W.cart[i].qty--; if (!W.cart[i].qty) W.cart.splice(i, 1); draw(); }

async function sendKot() {
  const x = W.x; if (!W.cart.length) return;
  const r = await q(sb.rpc("pos_kot", { p_business: BID(), p: { table_id: x.table_id || null, kind: x.kind, ref: x.ref || null, channel: x.ref ? null : x.channel || null, channel_ref: x.ref ? null : x.channel_ref || null,
    customer_name: x.customer || "", items: W.cart.map((l) => ({ item_id: l.item_id, qty: l.qty, note: l.note, o: l.o })) } }));
  toast(`KOT #${r.order_no} sent to the kitchen`); W.cart = []; await load();
  const g = groups(); W.x = g.get(x.table_id ? "t:" + x.table_id : "r:" + r.ref) || W.x; draw();
}
function newOrder(v) {
  if (APPS[v]) return formModal({ title: `New ${APPS[v]} order`, submitLabel: "Start order", fields: [{ key: "ref", label: `${APPS[v]} order number`, required: true }],
    onSave: async (f) => { const r = String(f.ref || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24); if (r.length < 3) throw new Error(`Enter the ${APPS[v]} order number`);
      setTimeout(() => openOrder({ key: "new", table_id: null, ref: null, label: `${APPS[v]} #${r}`, kind: "delivery", channel: v, channel_ref: r, orders: [] }), 0); } });
  formModal({ title: `New ${v}`, submitLabel: "Start order", fields: [{ key: "name", label: "Customer name (optional)" }],
    onSave: async (f) => { setTimeout(() => openOrder({ key: "new", table_id: null, ref: null, label: (f.name || "").trim() || KIND[v], customer: (f.name || "").trim(), kind: v, orders: [] }), 0); } });
}
function openOrder(x) { W.x = x; W.cart = []; W.q = ""; W.cat = ""; W.view = "order"; draw(); }
async function printBill() {
  const x = W.x, lines = sent(x), st = W.d.settings, biz = A.ctx().D.biz, sub = lines.reduce((t, l) => t + l.qty * l.price, 0), total = calc(lines, x.channel);
  const html = () => { const w = window.open("", "_blank", "width=400,height=600"); if (!w) return toast("Allow pop-ups to print", "error");
    w.document.write(`<html><head><title>Bill ${esc(x.label)}</title></head><body style="font-family:ui-monospace,monospace;width:72mm;font-size:13px"><div style="text-align:center"><b style="font-size:17px">${esc(biz.name)}</b>${st.gstin ? `<br>GSTIN ${esc(st.gstin)}` : ""}</div><hr><b>BILL (not paid) · ${esc(x.label)}</b><hr>
    ${lines.map((l) => `<div style="display:flex;justify-content:space-between"><span>${l.qty} × ${esc(l.name)}</span><span>${inr2(l.qty * l.price)}</span></div>`).join("")}<hr><div style="display:flex;justify-content:space-between"><span>Subtotal</span><span>${inr2(sub)}</span></div>
    <div style="display:flex;justify-content:space-between;font-weight:700;font-size:17px"><span>TOTAL</span><span>${inr(total)}</span></div><p style="text-align:center">${esc(st.bill_footer || "Thank you! Visit again.")}</p><script>print();setTimeout(close,500)<\/script></body></html>`); w.document.close(); };
  const R = (n) => "Rs." + (+n).toFixed(2);
  await printReceipt([{ text: biz.name, big: true, bold: true, center: true }, ...(st.gstin ? [{ text: "GSTIN " + st.gstin, center: true }] : []), { rule: true }, { left: "BILL (not paid)", right: x.label, bold: true }, { rule: true },
    ...lines.map((l) => ({ left: `${l.qty} x ${l.name}`, right: R(l.qty * l.price) })), { rule: true }, { left: "TOTAL", right: "Rs." + total, bold: true }, { text: st.bill_footer || "Thank you! Visit again.", center: true }], html)
    .catch((err) => { toast(`Printer: ${err.message}`, "error"); html(); });
  if (x.table_id || x.ref) await q(sb.rpc("pos_mark_printed", { p_business: BID(), p_table: x.table_id || null, p_ref: x.table_id ? null : x.ref })).catch(() => {});
  toast("Bill sent to print"); await load(); draw();
}
function pay() {
  const x = W.x, total = calc(sent(x), x.channel);
  if (x.channel) return toast(`Close ${APPS[x.channel]} orders from the POS`, "error");
  formModal({ title: `Collect ${inr(total)} · ${x.label}`, submitLabel: "Save bill", fields: [{ key: "mode", label: "Paid by", type: "select", options: [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["unpaid", "Not paid yet (pay at counter)"]] }],
    onSave: async (f) => {
      const base = { table_id: x.table_id || null, ref: x.table_id ? null : x.ref, discount: 0, discount_type: "amount" };
      const b = await q(sb.rpc("pos_bill", { p_business: BID(), p: f.mode === "unpaid" ? { ...base, unpaid: true } : { ...base, payments: [{ mode: f.mode, amount: total }] } }));
      toast(b.status === "paid" ? `Bill ${b.bill_no} · ${inr(b.total)} paid ✓` : `Bill ${b.bill_no} saved · pay at counter`);
      setTimeout(async () => { W.view = x.kind === "dine_in" ? "tables" : x.kind; W.x = null; await load(); draw(); }, 0); } });
}

export function registerWaiter(api) {
  A = api;
  window.addEventListener("hashchange", () => { if (!A.isRoute("waiter")) document.body.classList.remove("pos-mode", "w-mode"); });
  api.VIEWS.waiter = () => `<div id="waiter-view"><div class="loading"><span class="spinner"></span></div></div>`;
  api.after.waiter = async () => {
    document.body.classList.add("pos-mode", "w-mode");
    try { await load(); draw(); } catch (e) { $("#waiter-view").innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
    clearInterval(W.timer);
    W.timer = setInterval(async () => { if (!A.isRoute("waiter")) { document.body.classList.remove("pos-mode", "w-mode"); return clearInterval(W.timer); }
      if (document.querySelector(".modal")) return;
      try { const typing = document.activeElement?.id === "w-q"; await load(); if (W.view === "order") { const g = groups(); if (W.x?.key !== "new") W.x = g.get(W.x.key) || W.x; } if (!typing) draw(); } catch {} }, 8000);
  };
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-w]"); if (!b || !A.isRoute("waiter")) return;
    const a = b.dataset.w;
    try {
      if (a === "tab") { W.view = b.dataset.v; draw(); }
      if (a === "open") { const g = groups(), x = g.get(b.dataset.k); if (x) openOrder(x);
        else { const t = W.d.tables.find((y) => y.id === b.dataset.t); if (t) openOrder({ key: "t:" + t.id, table_id: t.id, ref: null, label: t.label, kind: "dine_in", orders: [] }); } }
      if (a === "back") { if (W.cart.length && !confirm("Leave without sending these items to the kitchen?")) return; W.cart = []; W.view = W.x?.kind === "dine_in" ? "tables" : W.x?.kind || "tables"; W.x = null; draw(); }
      if (a === "cat") { W.cat = b.dataset.v; draw(); }
      if (a === "add") addItem(b.dataset.id);
      if (a === "dec") decItem(b.dataset.id);
      if (a === "note") { const l = W.cart[+b.dataset.i]; formModal({ title: `Note: ${l.name}`, values: { note: l.note }, fields: [{ key: "note", label: "Note for the kitchen", placeholder: "Less spicy, no onion…" }], submitLabel: "Save",
        onSave: async (f) => { l.note = (f.note || "").trim().slice(0, 120); setTimeout(draw, 0); } }); }
      if (a === "kot") { b.disabled = true; await sendKot(); }
      if (a === "new") newOrder(b.dataset.v);
      if (a === "print") await printBill();
      if (a === "pay") pay();
      if (a === "calldone") { await q(sb.rpc("table_call_done", { p_id: b.dataset.id })); await load(); draw(); }
      if (a === "served") { await q(sb.from("orders").update({ status: "served", updated_at: new Date().toISOString() }).eq("id", b.dataset.id)); toast("Marked served"); await load(); draw(); }
    } catch (err) { toast(err.message, "error"); b.disabled = false; }
  });
  document.addEventListener("input", (e) => { if (e.target.id === "w-q" && A.isRoute("waiter")) { W.q = e.target.value; const p = e.target.selectionStart; draw(); const i = $("#w-q"); if (i) { i.focus(); i.setSelectionRange(p, p); } } });
  document.addEventListener("keydown", (e) => { if (e.target.id === "w-q" && e.key === "Enter" && A.isRoute("waiter")) { const ql = W.q.trim().toLowerCase(), m = W.d.items.find((i) => i.available && (i.short_code || "").toLowerCase() === ql) || W.d.items.find((i) => i.available && i.name.toLowerCase().includes(ql));
    if (m) { W.q = ""; addItem(m.id); } } });
}
