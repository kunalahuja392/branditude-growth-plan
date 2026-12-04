// Business portal: restaurant POS (#pos). Tables → tap items → Send KOT → Bill (discount, service charge, GST, round-off, split pay or unpaid).
// Each KOT is an order (source 'pos'); QR orders from a table join its bill. Money maths runs in the database (pos_bill).
import { sb, q } from "./sb.js";
import { $, $$, esc, inr, inr2, toast, openModal, closeModal, confirmBox, formModal, ico, phoneInput, readPhone } from "./ui.js";
// Note: modals don't stack here, so confirmations inside the order screen are "tap again" buttons.
import { printHTML } from "./staff.js";
import { foodMark } from "./menu-admin.js";
import { printReceipt, printerCfg, savePrinterCfg, connectBle, bleSupported, printerName, bleConnected } from "./btprint.js";

let A;
const P = { d: null, tab: "tables", cat: "", search: "", cart: [], open: null, timer: null };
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

function draw() {
  const el = $("#pos-view"); if (!el || !P.d) return;
  const g = groups(), live = P.d.bills.filter((b) => b.status !== "void"), sales = live.reduce((t, b) => t + +b.total, 0);
  const byMode = Object.fromEntries(MODES.map(([m]) => [m, live.reduce((t, b) => t + (b.payments || []).filter((p) => p.mode === m).reduce((s, p) => s + +p.amount, 0), 0)]));
  const due = [...live, ...P.d.unpaid].reduce((t, b) => t + +b.due, 0), running = [...g.values()].reduce((t, x) => t + x.total, 0);
  const tabs = [["tables", "Tables"], ["bills", `Bills today (${live.length})`]];
  el.innerHTML = A.head("POS & billing", "Tap a table, add items, send the KOT to the kitchen, then make the bill. Takeaway and delivery too.",
    `<button class="btn" data-p="new" data-kind="takeaway" ${can() ? "" : "disabled"}>${ico("plus")} Takeaway</button><button class="btn" data-p="new" data-kind="delivery" ${can() ? "" : "disabled"}>${ico("plus")} Delivery</button><button class="btn ghost" data-p="printer">🖨️ Printer${printerCfg().mode === "browser" ? "" : printerCfg().mode === "rawbt" ? " · RawBT" : bleConnected() ? " · connected" : " · connect"}</button><button class="btn ghost" data-p="settings">${ico("cog")} Bill settings</button>`)
    + `<div class="grid g4" style="margin-bottom:16px">${A.kpi("Sales today", inr(sales), `${live.length} bills`)}${A.kpi("Cash · UPI · Card", `${inr(byMode.cash)} · ${inr(byMode.upi)} · ${inr(byMode.card)}`, "")}${A.kpi("Running tables", inr(running), `${g.size} open`)}${A.kpi("To collect", inr(due), "unpaid bills")}</div>
    <div class="tabs" role="tablist" style="margin-bottom:16px;max-width:420px">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${P.tab === k}" data-p="tab" data-id="${k}">${l}</button>`).join("")}</div>`
    + (P.tab === "bills" ? billsTab(live) : tablesTab(g));
}
function tablesTab(g) {
  if (!P.d.tables.length && !g.size) return `<div class="card empty">No tables yet. Add them under <a href="#menu">QR menu → Tables</a>, or start a takeaway.</div>`;
  const card = (x, t) => { const run = x && x.total > 0;
    return `<button class="pos-t ${run ? "busy" : ""}" data-p="open" data-id="${x ? x.key : "t:" + t.id}"><b>${esc(x ? x.label : t.label)}</b>${run ? `<span class="num">${inr(x.total)}</span><span class="small">${since(x.first)} · ${x.orders.reduce((n, o) => n + o.order_items.reduce((s, i) => s + i.qty, 0), 0)} items${x.orders.some((o) => o.source === "qr") ? " · QR" : ""}</span>` : `<span class="small muted">Free</span>`}</button>`; };
  const others = [...g.values()].filter((x) => !x.table_id);
  const unpaid = [...P.d.unpaid, ...P.d.bills.filter((b) => b.status === "unpaid" || b.status === "partial")];
  return `<div class="pos-grid">${P.d.tables.map((t) => card(g.get("t:" + t.id), t)).join("")}${others.map((x) => card(x)).join("")}</div>
    ${unpaid.length ? `<div class="card" style="margin-top:16px;border-color:var(--warn)"><div class="card-head"><h2>📌 Unpaid bills</h2></div><div class="list">${unpaid.map((b) => billRow(b)).join("")}</div></div>` : ""}`;
}
const billRow = (b) => `<div class="item"><div class="grow"><b>Bill ${b.bill_no} · ${esc(b.table_label)}</b><span class="muted small">${new Date(b.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}${b.customer_name ? " · " + esc(b.customer_name) : ""}${(b.payments || []).length ? " · " + b.payments.map((p) => `${p.mode.toUpperCase()} ${inr(p.amount)}`).join(" + ") : ""}</span></div>
  <span class="pill ${b.status === "paid" ? "good" : b.status === "void" ? "" : "warn"}">${b.status === "void" ? "cancelled" : b.status === "paid" ? "paid" : "due " + inr(b.due)}</span><b class="num">${inr(b.total)}</b>
  ${+b.due > 0 && b.status !== "void" && can() ? `<button class="btn sm primary" data-p="collect" data-id="${b.id}">Collect</button>` : ""}<button class="btn sm" data-p="reprint" data-id="${b.id}">Print</button>${b.status !== "void" && ctx().D.me?.role !== "staff" ? `<button class="btn sm ghost" data-p="void" data-id="${b.id}">Cancel</button>` : ""}</div>`;
const billsTab = (live) => `<div class="card">${P.d.bills.length ? `<div class="list">${P.d.bills.map(billRow).join("")}</div>` : `<div class="empty">No bills yet today.</div>`}</div>`;

// ---------- order screen for one table / takeaway ----------
function openOrder(key, fresh) {
  const g = groups(), x = g.get(key) || (key.startsWith("t:") ? { key, table_id: key.slice(2), label: P.d.tables.find((t) => t.id === key.slice(2))?.label, kind: "dine_in", orders: [], total: 0 } : fresh);
  if (!x) return toast("This order was already billed", "error");
  P.open = x; P.cart = []; P.search = ""; P.cat = "";
  const m = openModal(`<div class="modal-head"><h2>${esc(x.label)} ${x.kind !== "dine_in" ? `<span class="pill">${x.kind === "takeaway" ? "Takeaway" : "Delivery"}</span>` : ""}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="pos-order"><div><div class="row" style="gap:8px;flex-wrap:wrap"><input id="pos-q" type="search" placeholder="Search items" style="flex:1;min-width:160px" autocomplete="off"></div>
      <div class="chips" id="pos-cats" style="margin:10px 0">${[["", "All"], ...P.d.cats.map((c) => [c.id, c.name])].map(([id, n]) => `<button type="button" class="chip" data-cat="${id}" aria-pressed="${P.cat === id}">${esc(n)}</button>`).join("")}</div>
      <div id="pos-items" class="pos-items"></div></div>
    <div><h3 style="margin:0 0 6px">Sent to kitchen</h3><div id="pos-sent"></div><h3 style="margin:14px 0 6px">New</h3><div id="pos-cart"></div>
      <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn primary" id="pos-kot" ${can() ? "" : "disabled"}>🧾 Send KOT</button><button class="btn" id="pos-bill" ${can() ? "" : "disabled"}>₹ Bill</button>${x.table_id ? `<button class="btn ghost" id="pos-move" ${can() ? "" : "disabled"}>Move table</button>` : ""}</div></div></div>`, { wide: true });
  m.style.maxWidth = "min(1100px, 96vw)";
  const drawItems = () => { const s = P.search.trim().toLowerCase();
    const list = P.d.items.filter((i) => (!P.cat || i.category_id === P.cat) && (!s || i.name.toLowerCase().includes(s)));
    $("#pos-items", m).innerHTML = list.map((i) => `<button type="button" class="pos-i" data-it="${i.id}" ${i.available ? "" : "disabled"}>${foodMark(i.food_type)} <span>${esc(i.name)}</span><b class="num">${inr(i.price)}</b>${i.available ? "" : `<small>sold out</small>`}</button>`).join("") || `<p class="muted small">No items. Add them under QR menu.</p>`; };
  const drawSide = () => {
    const sent = x.orders.flatMap((o) => o.order_items.map((i) => ({ ...i, o })));
    $("#pos-sent", m).innerHTML = sent.length ? sent.map((i) => `<div class="row small" style="justify-content:space-between;padding:4px 0;gap:6px"><span>${i.qty} × ${esc(i.name)}${i.note ? ` <i class="muted">(${esc(i.note)})</i>` : ""}${i.o.source === "qr" ? ` <span class="pill">QR</span>` : ""}</span><span class="row" style="gap:6px"><span class="num">${inr2(i.qty * i.price)}</span>${can() ? `<button class="btn sm ghost" data-rm="${i.id}" title="Remove from order" aria-label="Remove ${esc(i.name)}">✕</button>` : ""}</span></div>`).join("") + `<div class="row" style="justify-content:space-between;margin-top:6px"><b>Running total</b><b class="num">${inr2(x.orders.reduce((t, o) => t + +o.total, 0))}</b></div>` : `<p class="muted small">Nothing yet.</p>`;
    $("#pos-cart", m).innerHTML = P.cart.length ? P.cart.map((c, n) => `<div class="row small" style="justify-content:space-between;gap:6px;padding:4px 0"><span style="flex:1">${esc(c.name)}<input data-note="${n}" value="${esc(c.note)}" placeholder="note (e.g. less spicy)" style="display:block;width:100%;margin-top:2px;font-size:12px;padding:3px 6px"></span>
      <span class="row" style="gap:4px"><button class="btn sm" data-dec="${n}" aria-label="One less">−</button><b class="num" style="min-width:20px;text-align:center">${c.qty}</b><button class="btn sm" data-inc="${n}" aria-label="One more">+</button><span class="num" style="min-width:64px;text-align:right">${inr2(c.qty * c.price)}</span></span></div>`).join("") : `<p class="muted small">Tap items to add them.</p>`; };
  drawItems(); drawSide(); setTimeout(() => $("#pos-q", m)?.focus(), 50);
  $("#pos-q", m).oninput = (e) => { P.search = e.target.value; drawItems(); };
  $("#pos-cats", m).onclick = (e) => { const b = e.target.closest("[data-cat]"); if (!b) return; P.cat = b.dataset.cat; $$("#pos-cats [data-cat]", m).forEach((y) => y.setAttribute("aria-pressed", y === b)); drawItems(); };
  $("#pos-items", m).onclick = (e) => { const b = e.target.closest("[data-it]"); if (!b) return; const it = P.d.items.find((i) => i.id === b.dataset.it), c = P.cart.find((y) => y.item_id === it.id && !y.note);
    if (c) c.qty++; else P.cart.push({ item_id: it.id, name: it.name, price: +it.price, qty: 1, note: "" }); drawSide(); };
  $("#pos-cart", m).onclick = (e) => { const i = e.target.closest("[data-inc]"), d = e.target.closest("[data-dec]");
    if (i) P.cart[+i.dataset.inc].qty++; if (d) { const c = P.cart[+d.dataset.dec]; c.qty--; if (c.qty <= 0) P.cart.splice(+d.dataset.dec, 1); } if (i || d) drawSide(); };
  $("#pos-cart", m).oninput = (e) => { const n = e.target.dataset.note; if (n != null) P.cart[+n].note = e.target.value; };
  $("#pos-sent", m).onclick = async (e) => { const b = e.target.closest("[data-rm]"); if (!b) return;
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Remove?"; b.classList.add("danger"); setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "✕"; b.classList.remove("danger"); } }, 4000); return; }
    try { await q(sb.rpc("pos_remove_item", { p_item: b.dataset.rm })); await refreshOpen(x); drawSide(); toast("Removed"); } catch (err) { toast(err.message, "error"); } };
  $("#pos-kot", m).onclick = async (e) => { if (!P.cart.length) return toast("Tap items to add them first", "error"); const btn = e.currentTarget; btn.disabled = true;
    try { const r = await q(sb.rpc("pos_kot", { p_business: BID(), p: { table_id: x.table_id || null, kind: x.kind, ref: x.ref || null, items: P.cart.map((c) => ({ item_id: c.item_id, qty: c.qty, note: c.note })) } }));
      printKot(r, P.cart, x); x.ref = r.ref; x.label = r.label; P.cart = []; await refreshOpen(x); drawSide(); toast(`KOT ${r.order_no} sent`); }
    catch (err) { toast(err.message, "error"); } btn.disabled = false; };
  $("#pos-bill", m).onclick = (e) => { if (!x.orders.length) return toast(P.cart.length ? "Send the KOT first, then make the bill" : "Nothing to bill yet", "error");
    if (P.cart.length && !e.currentTarget.dataset.sure) { e.currentTarget.dataset.sure = 1; e.currentTarget.textContent = "Bill without new items?"; return toast(`${P.cart.length} new item(s) aren't sent yet. Send KOT first, or tap again to bill without them.`, "error"); }
    billModal(x); };
  const mv = $("#pos-move", m); if (mv) mv.onclick = () => { if (!x.orders.length) return toast("Nothing on this table yet", "error");
    formModal({ title: `Move ${x.label} to`, submitLabel: "Move", fields: [{ key: "to", label: "Table", type: "select", options: P.d.tables.filter((t) => t.id !== x.table_id).map((t) => [t.id, t.label + (groups().get("t:" + t.id) ? " (running: joins it)" : "")]) }],
      onSave: async (v) => { const r = await q(sb.rpc("pos_move", { p_business: BID(), p_from: x.table_id, p_to: v.to })); toast(`Moved to ${r.to}`); await reload(); } }); };
}
async function refreshOpen(x) { await load(); const g = groups().get(x.table_id ? "t:" + x.table_id : "r:" + x.ref); x.orders = g ? g.orders : []; x.total = g ? g.total : 0; if (g) x.label = g.label; draw(); }
const reload = async () => { await load(); draw(); };

const tryPrint = (lines, html) => printReceipt(lines, html).catch((err) => { toast(`Printer: ${err.message}. Opening the normal print window.`, "error"); html(); });
function printKot(r, cart, x) {
  const when = new Date().toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" });
  return tryPrint([{ text: `KOT ${r.order_no}`, big: true, bold: true }, { text: `${r.label}${x.kind !== "dine_in" ? " - " + x.kind : ""}`, bold: true, big: true }, { text: when }, { rule: true },
    ...cart.flatMap((c) => [{ text: `${c.qty} x ${c.name}`, bold: true, big: true }, ...(c.note ? [{ text: `  -> ${c.note}` }] : [])]), { rule: true }], () => printHTML(`<div style="font-family:ui-monospace,monospace;width:72mm;font-size:15px"><b style="font-size:20px">KOT ${r.order_no}</b><br><b style="font-size:18px">${esc(r.label)}</b>${x.kind !== "dine_in" ? ` · ${x.kind}` : ""}<br>${new Date().toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" })}<hr>
    ${cart.map((c) => `<div><b>${c.qty} × ${esc(c.name)}</b>${c.note ? `<br>&nbsp;&nbsp;→ ${esc(c.note)}` : ""}</div>`).join("")}<hr></div>`, `KOT ${r.order_no}`));
}

// ---------- bill ----------
function billModal(x) {
  const st = P.d.settings, lines = new Map(); x.orders.forEach((o) => o.order_items.forEach((i) => { const k = i.name + "|" + i.price, l = lines.get(k) || { name: i.name, price: +i.price, qty: 0 }; l.qty += +i.qty; lines.set(k, l); }));
  const L = [...lines.values()], sub = L.reduce((t, l) => t + l.qty * l.price, 0), first = x.orders.find((o) => o.customer_name || o.customer_phone) || {};
  const pay = { mode: "cash", split: { cash: 0, upi: 0, card: 0 }, unpaid: false };
  const calc = () => { const dv = +($("#pb-d")?.value || 0), pct = $("#pb-dt")?.value === "percent";
    const disc = pct ? Math.round(sub * Math.min(100, Math.max(0, dv))) / 100 : Math.min(sub, Math.max(0, dv)), serv = Math.round((sub - disc) * (+st.service_charge || 0)) / 100, base = sub - disc + serv;
    let tax = 0, tot = base; if (+st.gst_rate) { if (st.gst_inclusive) tax = Math.round((base - base / (1 + st.gst_rate / 100)) * 100) / 100; else { tax = Math.round(base * st.gst_rate) / 100; tot = base + tax; } }
    const r = Math.round(tot); return { disc, serv, tax, round: +(r - tot).toFixed(2), total: r }; };
  const m = openModal(`<div class="modal-head"><h2>Bill · ${esc(x.label)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="table-wrap"><table style="min-width:0"><tbody>${L.map((l) => `<tr><td>${l.qty} × ${esc(l.name)}</td><td class="num">${inr2(l.qty * l.price)}</td></tr>`).join("")}</tbody></table></div>
    <div class="fields" style="margin-top:10px"><div class="field"><label for="pb-d">Discount</label><div class="row" style="gap:6px;flex-wrap:nowrap"><input id="pb-d" type="number" min="0" step="1" value="0"><select id="pb-dt" style="width:auto"><option value="amount">₹</option><option value="percent">%</option></select></div></div>
      <div class="field"><label for="pb-n">Customer name</label><input id="pb-n" value="${esc(first.customer_name || "")}" placeholder="Optional"></div>
      <div class="field"><label for="pb-p">WhatsApp number</label>${phoneInput("pb-p", { value: first.customer_phone || "", placeholder: "Optional" })}</div></div>
    <table class="gc-tot" style="width:100%;margin-top:8px"><tbody id="pb-t"></tbody></table>
    <div class="field" style="margin-top:10px"><label>Payment</label><div class="chips" id="pb-m">${[...MODES, ["split", "Split"], ["unpaid", "Keep unpaid"]].map(([k, l]) => `<button type="button" class="chip" data-m="${k}" aria-pressed="${k === "cash"}">${l}</button>`).join("")}</div>
      <div id="pb-split" class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap" hidden>${MODES.map(([k, l]) => `<label class="small">${l} ₹<input data-sp="${k}" type="number" min="0" step="1" value="0" style="width:100px"></label>`).join("")}</div><p class="small" id="pb-msg" style="margin:6px 0 0"></p></div>
    <div class="modal-foot"><button class="btn" id="pb-back">Back</button><button class="btn primary" id="pb-go">✓ Save & print bill</button></div>`);
  $("#pb-back", m).onclick = () => openOrder(x.table_id ? "t:" + x.table_id : "r:" + x.ref, x);
  const drawT = () => { const c = calc(); $("#pb-t", m).innerHTML = `<tr><td>Subtotal</td><td class="num">${inr2(sub)}</td></tr>${c.disc ? `<tr><td>Discount</td><td class="num">−${inr2(c.disc)}</td></tr>` : ""}${c.serv ? `<tr><td>Service charge ${+st.service_charge}%</td><td class="num">${inr2(c.serv)}</td></tr>` : ""}${c.tax ? `<tr><td>GST ${+st.gst_rate}%${st.gst_inclusive ? " (included)" : ""}</td><td class="num">${inr2(c.tax)}</td></tr>` : ""}${Math.abs(c.round) >= 0.01 ? `<tr><td>Round off</td><td class="num">${inr2(c.round)}</td></tr>` : ""}<tr class="g"><td>Total</td><td class="num">${inr(c.total)}</td></tr>`;
    if (pay.mode === "split") { const s = Object.values(pay.split).reduce((t, v) => t + v, 0); $("#pb-msg", m).innerHTML = s === c.total ? `<span style="color:var(--good)">✓ Adds up to ${inr(c.total)}</span>` : s < c.total ? `${inr(c.total - s)} left (stays as due)` : `<span style="color:var(--bad)">${inr(s - c.total)} too much</span>`; }
    else $("#pb-msg", m).textContent = pay.mode === "unpaid" ? "The bill is saved as unpaid and pinned on the POS until you collect it." : ""; };
  drawT(); m.oninput = (e) => { if (e.target.dataset.sp) pay.split[e.target.dataset.sp] = +e.target.value || 0; drawT(); }; $("#pb-dt", m).onchange = drawT;
  $("#pb-m", m).onclick = (e) => { const b = e.target.closest("[data-m]"); if (!b) return; pay.mode = b.dataset.m; $$("#pb-m [data-m]", m).forEach((y) => y.setAttribute("aria-pressed", y === b)); $("#pb-split", m).hidden = pay.mode !== "split";
    if (pay.mode === "split" && !Object.values(pay.split).some(Boolean)) { pay.split.cash = calc().total; $('[data-sp="cash"]', m).value = pay.split.cash; } drawT(); };
  $("#pb-go", m).onclick = async (e) => { const btn = e.currentTarget, c = calc();
    const payments = pay.mode === "unpaid" ? [] : pay.mode === "split" ? Object.entries(pay.split).filter(([, a]) => a > 0).map(([mode, amount]) => ({ mode, amount })) : [{ mode: pay.mode, amount: c.total }];
    if (payments.reduce((t, p) => t + p.amount, 0) > c.total) return toast("Payments are more than the bill", "error");
    btn.disabled = true;
    try { const b = await q(sb.rpc("pos_bill", { p_business: BID(), p: { table_id: x.table_id || null, ref: x.table_id ? null : x.ref, discount: +$("#pb-d", m).value || 0, discount_type: $("#pb-dt", m).value, payments, unpaid: pay.mode === "unpaid", customer_name: $("#pb-n", m).value.trim(), customer_phone: readPhone("pb-p", m) || "" } }));
      closeModal(); printBill(b); toast(b.status === "paid" ? `Bill ${b.bill_no} paid ✓` : `Bill ${b.bill_no} saved · due ${inr(b.due)}`); await reload(); }
    catch (err) { btn.disabled = false; toast(err.message, "error"); } };
}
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
  const el = e.target.closest("[data-p]"); if (!el || !$("#pos-view")?.contains(el)) return;
  const a = el.dataset.p, id = el.dataset.id;
  try {
    if (a === "tab") { P.tab = id; return draw(); }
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

export function registerPos(api) {
  A = api;
  api.VIEWS.pos = () => `<div id="pos-view"><div class="loading"><span class="spinner"></span></div></div>`;
  api.after.pos = async () => {
    try { await load(); draw(); } catch (e) { $("#pos-view").innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
    clearInterval(P.timer);
    P.timer = setInterval(async () => { if (!A.isRoute("pos")) return clearInterval(P.timer); if (document.querySelector(".modal")) return; try { await load(); draw(); } catch {} }, 15000);
  };
}
