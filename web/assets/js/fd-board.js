// Online orders board (food delivery). Used in two places:
//   * the business portal  → Online orders page (food.js)
//   * the restaurant's own ordering app (o.html) when the owner / staff is signed in ("Restaurant" tab)
// Every move goes through fd_set_status(); delivery partners (Borzo, Shadowfax, Shiprocket Quick) through fd-delivery; refunds through fd-pay.
import { sb, q } from "./sb.js";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = (n) => "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(+n || 0);
const mins = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso)) / 6e4));
const ago = (iso) => { const m = mins(iso); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`; };
export const FD_STATUS = {
  pending_payment: ["Waiting for payment", "muted"], new: ["New", "acc"], preparing: ["Preparing", "info"], ready: ["Ready", "good"],
  out_for_delivery: ["On the way", "info"], delivered: ["Delivered", "good"], served: ["Completed", "good"], cancelled: ["Cancelled", "bad"], rejected: ["Rejected", "bad"],
};
const PAY = { paid: "Paid online", pending: "Payment pending", cod: "Cash", refund_due: "Refund due", refunded: "Refunded", failed: "Payment failed" };

async function fn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch {} throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
let beepCtx;
function beep() {
  try { beepCtx ||= new (window.AudioContext || window.webkitAudioContext)(); const o = beepCtx.createOscillator(), g = beepCtx.createGain();
    o.connect(g); g.connect(beepCtx.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.25, beepCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, beepCtx.currentTime + 0.9);
    o.start(); o.stop(beepCtx.currentTime + 0.9); navigator.vibrate?.([200, 100, 200]); } catch {}
}

export const BOARD_CSS = `<style id="fdb-css">
.fdb-k{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:14px}
.fdb-k div{background:var(--card,#fff);border:1px solid var(--line,#e6e2da);border-radius:14px;padding:10px 12px}.fdb-k b{display:block;font-size:20px}.fdb-k span{font-size:12px;opacity:.7}
.fdb-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;align-items:start}
.fdb-col h3{margin:0 0 8px;font-size:15px;display:flex;gap:8px;align-items:center}
.fdb-o{background:var(--card,#fff);border:1px solid var(--line,#e6e2da);border-radius:16px;padding:12px;margin-bottom:10px}
.fdb-o.st-new{border:2px solid #e23744;box-shadow:0 0 0 4px #e2374422}
.fdb-o .top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.fdb-o .top b{font-size:16px}
.fdb-o .meta{font-size:12.5px;opacity:.75;margin:2px 0 8px}
.fdb-o ul{margin:0 0 8px;padding:0;list-style:none;font-size:14px}.fdb-o li{display:flex;justify-content:space-between;gap:6px;padding:1px 0}
.fdb-o .tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.fdb-t{font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:99px;background:#f1efe9}.fdb-t.acc{background:#e23744;color:#fff}.fdb-t.good{background:#dcf3e4;color:#11632f}.fdb-t.bad{background:#fde2e2;color:#9b1c1c}.fdb-t.info{background:#e1ecfb;color:#1d4b8f}.fdb-t.warn{background:#fff1d6;color:#7a4b00}
.fdb-o .acts{display:flex;flex-wrap:wrap;gap:6px}
.fdb-o .acts button,.fdb-o .acts a{font:600 13px inherit;border-radius:10px;padding:7px 11px;border:1px solid var(--line,#ddd);background:#fff;cursor:pointer;color:inherit;text-decoration:none}
.fdb-o .acts .go{background:#1f8a4c;color:#fff;border-color:#1f8a4c}.fdb-o .acts .no{color:#b42318}
.fdb-o .addr{font-size:13px;background:#faf8f4;border-radius:10px;padding:7px 9px;margin-bottom:8px}
.fdb-done{font-size:13px}.fdb-done div{display:flex;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid var(--line,#eee)}
.fdb-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-bottom:12px}
.fdb-sw{display:flex;gap:8px;align-items:center;font-weight:700}
.fdb-sw button{border:0;border-radius:99px;padding:8px 14px;font-weight:800;cursor:pointer}
.fdb-sw .on{background:#1f8a4c;color:#fff}.fdb-sw .off{background:#b42318;color:#fff}
</style>`;

// mount(el, { business, canOwner, onCount }) → returns { stop }
export function mountBoard(el, { business, canOwner = false, onCount } = {}) {
  const S = { list: [], settings: null, money: null, seen: new Set(), first: true, busy: false };
  async function load() {
    const since = new Date(Date.now() - 20 * 3600e3).toISOString();
    const [list, st, money] = await Promise.all([
      q(sb.from("orders").select("*, order_items(name,qty,price,food_type)").eq("business_id", business).eq("source", "online").gte("created_at", since).order("created_at", { ascending: false }).limit(200)),
      S.settings ? Promise.resolve(S.settings) : q(sb.rpc("fd_settings_get", { p_business: business })),
      q(sb.rpc("fd_money", { p_business: business, p_from: new Date().toISOString().slice(0, 10), p_to: new Date().toISOString().slice(0, 10) })).catch(() => null),
    ]);
    const fresh = list.filter((o) => o.status === "new" && !S.seen.has(o.id));
    if (!S.first && fresh.length) beep();
    list.forEach((o) => S.seen.add(o.id)); S.first = false;
    S.list = list; S.settings = st; S.money = money;
    onCount?.(list.filter((o) => o.status === "new").length);
    draw();
  }
  // scheduled orders more than an hour away wait in "Later" (sorted by their time)
  const later = (o) => o.scheduled_for && new Date(o.scheduled_for) - Date.now() > 60 * 6e4;
  const when = (o) => new Date(o.scheduled_for || o.created_at);
  const by = (st, lat = false) => S.list.filter((o) => st.includes(o.status) && (lat ? later(o) : !later(o) || !["new", "preparing"].includes(o.status))).sort((a, b) => when(a) - when(b));
  const PN = { porter: "Porter", borzo: "Borzo", shadowfax: "Shadowfax", shiprocket: "Shiprocket Quick" };
  function card(o) {
    const st = FD_STATUS[o.status] || [o.status, ""], a = o.address || {}, deliv = o.kind === "delivery";
    const late = o.accepted_at && o.prep_minutes && ["preparing"].includes(o.status) && mins(o.accepted_at) > o.prep_minutes;
    const acts = [];
    if (o.status === "new") acts.push(`<button class="go" data-fd="accept" data-id="${o.id}">Accept</button>`, `<button class="no" data-fd="reject" data-id="${o.id}">Reject</button>`);
    if (o.status === "preparing") acts.push(`<button class="go" data-fd="ready" data-id="${o.id}">Food ready</button>`);
    if (deliv && ["preparing", "ready"].includes(o.status)) {
      if (o.delivery_by === "porter" && o.pay_mode !== "cod") acts.push(o.porter_order ? `<button data-fd="ptrack" data-id="${o.id}">${esc(PN[o.delivery_partner] || "Rider")}: ${esc(o.porter_status || "booked")} ↻</button>` : `<button data-fd="porter" data-id="${o.id}">Book rider</button>`);
      acts.push(`<button data-fd="own" data-id="${o.id}">${o.status === "ready" ? "Send with own rider" : "Own rider"}</button>`);
    }
    if (!deliv && o.status === "ready") acts.push(`<button class="go" data-fd="handed" data-id="${o.id}">Picked up</button>`);
    if (o.status === "out_for_delivery") acts.push(`<button class="go" data-fd="delivered" data-id="${o.id}">Delivered</button>`);
    if (o.tracking_url) acts.push(`<a href="${esc(o.tracking_url)}" target="_blank" rel="noopener">Track rider</a>`);
    if (o.porter_order && ["preparing", "ready"].includes(o.status)) acts.push(`<button class="no" data-fd="pcancel" data-id="${o.id}">Cancel ${esc(PN[o.delivery_partner] || "rider")}</button>`);
    if (["preparing", "ready", "out_for_delivery"].includes(o.status) && canOwner) acts.push(`<button class="no" data-fd="cancel" data-id="${o.id}">Cancel</button>`);
    acts.push(`<a href="tel:+${esc(o.customer_phone)}">Call</a>`, `<button data-fd="print" data-id="${o.id}">Print</button>`);
    return `<div class="fdb-o st-${o.status}"><div class="top"><b>#${o.order_no} · ${esc(o.customer_name || "Customer")}</b><span class="meta">${ago(o.created_at)}</span></div>
      <div class="tags"><span class="fdb-t ${st[1]}">${st[0]}</span><span class="fdb-t">${deliv ? (o.delivery_by === "porter" ? (PN[o.delivery_partner] || "Partner") + " delivery" : "Own delivery") : "Pickup"}</span>
        <span class="fdb-t ${o.pay_status === "paid" ? "good" : o.pay_status === "refund_due" ? "bad" : "warn"}">${PAY[o.pay_status] || o.pay_status}</span>${late ? '<span class="fdb-t bad">Running late</span>' : ""}${o.prep_minutes && o.status === "preparing" ? `<span class="fdb-t">${o.prep_minutes} min</span>` : ""}${o.scheduled_for ? `<span class="fdb-t warn">⏰ For ${new Date(o.scheduled_for).toLocaleString("en-IN", { weekday: "short", hour: "numeric", minute: "2-digit" })}</span>` : ""}</div>
      <ul>${(o.order_items || []).map((i) => `<li><span>${i.food_type === "nonveg" ? "🔴" : i.food_type === "egg" ? "🟡" : "🟢"} ${i.qty} × ${esc(i.name)}</span><span>${inr(i.qty * i.price)}</span></li>`).join("")}</ul>
      ${o.note ? `<div class="addr">📝 ${esc(o.note)}</div>` : ""}
      ${deliv ? `<div class="addr">📍 ${esc(a.line || "")}${a.landmark ? ", " + esc(a.landmark) : ""}${o.distance_km ? ` · ${o.distance_km} km` : ""}${a.lat ? ` · <a href="https://maps.google.com/?q=${a.lat},${a.lng}" target="_blank" rel="noopener">Map</a>` : ""}${o.rider_name ? `<br>🛵 ${esc(o.rider_name)} ${o.rider_phone ? `<a href="tel:${esc(o.rider_phone)}">${esc(o.rider_phone)}</a>` : ""}` : ""}</div>` : ""}
      <div class="top" style="margin-bottom:8px"><span class="meta">${o.discount > 0 ? `Coupon ${esc(o.coupon_code)} −${inr(o.discount)} · ` : ""}${o.platform_fee > 0 ? `Gateway fee ${inr(o.platform_fee)}` : ""}</span><b>${inr(o.total)}</b></div>
      <div class="acts">${acts.join("")}</div></div>`;
  }
  function draw() {
    const st = S.settings || {}, m = S.money?.period || {};
    const done = S.list.filter((o) => ["delivered", "served", "cancelled", "rejected"].includes(o.status));
    const col = (title, sts, tag = "") => { const l = by(sts); return `<div class="fdb-col"><h3>${title} <span class="fdb-t ${tag}">${l.length}</span></h3>${l.map(card).join("") || '<div class="meta" style="padding:10px 2px;opacity:.6">None</div>'}</div>`; };
    el.innerHTML = BOARD_CSS + `
      <div class="fdb-bar"><div class="fdb-sw">${st.accepting ? `<button class="on" data-fd="toggle">● Open for orders</button>` : `<button class="off" data-fd="toggle">● Closed: not taking orders</button>`}
        ${st.live === false ? `<span class="fdb-t warn">Store not live yet: pay the setup to go live</span>` : ""}</div>
        ${st.store_url ? `<a class="fdb-t" href="${esc(st.store_url)}" target="_blank" rel="noopener">Open your store ↗</a>` : ""}</div>
      <div class="fdb-k"><div><b>${m.orders ?? 0}</b><span>Orders today</span></div><div><b>${inr(m.sales || 0)}</b><span>Sales today</span></div>
        <div><b>${inr(m.online || 0)}</b><span>Paid online</span></div><div><b>${inr(m.cash || 0)}</b><span>Cash orders</span></div></div>
      <div class="fdb-cols">${col("New", ["new"], "acc")}${col("Preparing", ["preparing"], "info")}${col("Ready / on the way", ["ready", "out_for_delivery"], "good")}</div>
      ${by(["new", "preparing"], true).length ? `<h3 style="margin:18px 0 6px;font-size:15px">Scheduled for later <span class="fdb-t warn">${by(["new", "preparing"], true).length}</span></h3><div class="fdb-cols">${by(["new", "preparing"], true).map(card).join("")}</div>` : ""}
      ${by(["pending_payment"]).length ? `<p class="meta" style="margin-top:10px">${by(["pending_payment"]).length} order(s) waiting for the customer to finish paying. They appear here as New once paid.</p>` : ""}
      <h3 style="margin:18px 0 6px;font-size:15px">Completed today</h3><div class="fdb-done">${done.map((o) => `<div><span>#${o.order_no} · ${esc(o.customer_name)} · ${(FD_STATUS[o.status] || [o.status])[0]}${o.pay_status === "refund_due" ? ` <button class="fdb-t bad" data-fd="refund" data-id="${o.id}">Refund ${inr(o.total)}</button>` : ""}${o.rating ? ` · ${"★".repeat(o.rating)}` : ""}</span><b>${inr(o.total)}</b></div>`).join("") || '<div class="meta" style="opacity:.6">Nothing yet.</div>'}</div>`;
  }
  function printOrder(o) {
    const w = window.open("", "_blank", "width=380,height=600"); if (!w) return;
    const a = o.address || {};
    w.document.write(`<html><body style="font:14px monospace;width:72mm;margin:0 auto"><h3 style="text-align:center;margin:4px 0">ONLINE #${o.order_no}</h3><p>${new Date(o.created_at).toLocaleString("en-IN")}<br>${esc(o.customer_name)} +${esc(o.customer_phone)}<br>${o.kind === "delivery" ? "DELIVERY: " + esc(a.line || "") : "PICKUP"}</p><hr>
      ${(o.order_items || []).map((i) => `<div style="display:flex;justify-content:space-between"><span>${i.qty} x ${esc(i.name)}</span><span>${(i.qty * i.price).toFixed(2)}</span></div>`).join("")}<hr>
      ${o.note ? `<p>Note: ${esc(o.note)}</p>` : ""}<div style="display:flex;justify-content:space-between;font-weight:bold"><span>TOTAL</span><span>${(+o.total).toFixed(2)}</span></div><p>${PAY[o.pay_status] || ""}</p>
      <script>window.print();setTimeout(()=>window.close(),500)<\/script></body></html>`);
  }
  async function act(a, id, btn) {
    const o = S.list.find((x) => x.id === id);
    const set = (status, extra = {}) => q(sb.rpc("fd_set_status", { p_order: id, p_status: status, p_prep: extra.prep ?? null, p_reason: extra.reason ?? "", p_rider: extra.rider ?? null }));
    if (a === "toggle") { S.settings = await q(sb.rpc("fd_settings_save", { p_business: business, p: { accepting: !S.settings.accepting } })); return; }
    if (a === "accept") { const p = prompt("Ready in how many minutes?", String(S.settings?.prep_minutes || 20)); if (p === null) return; await set("preparing", { prep: Math.max(5, Math.min(120, parseInt(p, 10) || 20)) }); return; }
    if (a === "reject") { const r = prompt("Reason (the customer sees this):", "Item not available"); if (r === null) return; const x = await set("rejected", { reason: r }); if (x?.refund) await refund(id, true); return; }
    if (a === "cancel") { const r = prompt("Why cancel? (the customer sees this)", ""); if (r === null) return; const x = await set("cancelled", { reason: r }); if (x?.refund) await refund(id, true); return; }
    if (a === "ready") return set("ready");
    if (a === "handed" || a === "delivered") return set("delivered");
    if (a === "own") { const n = prompt("Rider name (optional)", o.rider_name || ""); if (n === null) return; const ph = prompt("Rider mobile (optional)", o.rider_phone || "") ?? ""; return set("out_for_delivery", { rider: { name: n, phone: ph } }); }
    if (a === "porter") {
      const r = await fn("fd-delivery", { action: "quotes", order_id: id });
      const ok = (r.quotes || []).filter((x) => x.ok);
      if (!ok.length) { alert("No delivery partner can take this order right now:\n" + (r.quotes || []).map((x) => `${x.name}: ${x.error}`).join("\n") + "\n\nSend it with your own rider."); return; }
      const lines = ok.map((x, i) => `${i + 1}. ${x.name}: ${inr(x.fare)}${x.eta_min ? `, rider in ~${x.eta_min} min` : ""}${x.partner === r.best ? "  ← best" : ""}`).join("\n");
      const pick = prompt(`Delivery partners for #${o.order_no}:\n${lines}\n\nType a number to book (blank = best).`, "");
      if (pick === null) return;
      const ch = ok[parseInt(pick, 10) - 1];
      const b = await fn("fd-delivery", { action: "book", order_id: id, partner: ch?.partner || r.best });
      if (b?.name) alert(`${b.name} booked${b.fare ? ` for ${inr(b.fare)}` : ""}. The rider is on the way to you.`);
      return;
    }
    if (a === "ptrack") return fn("fd-delivery", { action: "track", order_id: id });
    if (a === "pcancel") { if (!confirm(`Cancel the ${PN[o.delivery_partner] || "rider"} booking?`)) return; return fn("fd-delivery", { action: "cancel", order_id: id }); }
    if (a === "refund") return refund(id);
    if (a === "print") return printOrder(o);
  }
  async function refund(id, auto = false) {
    if (!canOwner) { if (!auto) alert("Only the owner can refund."); return; }
    if (!confirm(auto ? "This order was paid online. Refund the customer now?" : "Refund the full amount to the customer?")) return;
    await fn("fd-pay", { action: "refund", order_id: id }); alert("Refund started. It reaches the customer in 5–7 working days.");
  }
  const onClick = async (e) => {
    const b = e.target.closest("[data-fd]"); if (!b || !el.contains(b) || S.busy) return;
    S.busy = true; b.disabled = true;
    try { await act(b.dataset.fd, b.dataset.id, b); await load(); } catch (err) { alert(err.message || String(err)); } finally { S.busy = false; b.disabled = false; }
  };
  el.addEventListener("click", onClick);
  el.innerHTML = '<p style="padding:20px;opacity:.6">Loading orders…</p>';
  load().catch((e) => (el.innerHTML = `<p style="padding:20px">${esc(e.message)}</p>`));
  const t = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 10000);
  return { stop: () => { clearInterval(t); el.removeEventListener("click", onClick); }, reload: load };
}
