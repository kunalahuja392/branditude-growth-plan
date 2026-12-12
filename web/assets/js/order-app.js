// Restaurant ordering app (o.html). One app for both sides:
//   customers: menu, cart, checkout (delivery / pickup, coupon, online or cash), live tracking, my orders, reorder, rating
//   restaurant owner / staff (signed in, member of this business): "Restaurant" tab with the live online-orders board
// Which restaurant: <sub>.fooddeliveryapp.branditudeglobal.com, /r/<sub> (404.html sends it here), ?r=<sub>, or a custom domain.
// Prices, fees, coupons and distance are always worked out again on the server (fd_quote / fd_place_order).
import { sb } from "./sb.js";
import { mountBoard } from "./fd-board.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = (n) => "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(+n || 0);
const t12 = (t) => { if (!t) return ""; const [h, m] = String(t).split(":").map(Number); return `${((h + 11) % 12) + 1}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`; };
const IN_APP = new URLSearchParams(location.search).has("app") || sessionStorage.getItem("fd_app") === "1";
if (IN_APP) sessionStorage.setItem("fd_app", "1");

function subFromUrl() {
  const p = new URLSearchParams(location.search).get("r");
  if (p) return p.toLowerCase();
  const m = location.pathname.match(/^\/r\/([a-z0-9-]+)/i); if (m) return m[1].toLowerCase();
  const h = location.hostname.toLowerCase();
  const w = h.match(/^([a-z0-9-]+)\.fooddeliveryapp\./); if (w) return w[1];
  if (!/branditudeglobal\.com$|github\.io$|localhost|127\.0\.0\.1/.test(h)) return h; // custom domain
  return "";
}
const SUB = subFromUrl();
// All-restaurants app (Zomato-style home): /eat, or the fooddeliveryapp home page
const MARKET = !SUB && (/^\/eat\/?$/.test(location.pathname) || (/^fooddeliveryapp\./.test(location.hostname) && /^\/(index\.html)?$/.test(location.pathname)));
const CK = `fd_cart_${SUB}`;
const S = { store: null, user: null, cart: load(CK, {}), veg: false, qtext: "", cat: "", mode: load("fd_mode", "delivery"), pay: "online", coupon: "", addr: null, quote: null, note: "", board: null };
function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600); }
const route = () => location.hash.slice(1).split("=")[0] || "menu";
const items = () => S.store?.items || [];
const itemById = (id) => items().find((i) => i.id === id);
// cart: { key: { id, qty, o:[[group, choice]…] } }, key = id|options (older carts were { id: qty })
const okey = (id, o = []) => id + "|" + JSON.stringify(o);
function optInfo(it, o = []) {
  let unit = +it.price; const names = [];
  for (const [g, c] of o) { const ch = it.options?.[g]?.c?.[c]; if (!ch) return null; unit += +ch.p || 0; names.push(ch.n); }
  return { unit, label: names.join(", ") };
}
const cartList = () => Object.entries(S.cart).map(([key, v]) => {
  const x = typeof v === "number" ? { id: key.split("|")[0], qty: v, o: [] } : v; const it = itemById(x.id); const oi = it && optInfo(it, x.o || []);
  return { key, it, qty: x.qty, o: x.o || [], unit: oi?.unit, label: oi?.label || "" };
}).filter((x) => x.it && x.qty > 0 && x.unit != null);
const cartCount = () => cartList().reduce((t, x) => t + x.qty, 0);
const cartSum = () => cartList().reduce((t, x) => t + x.qty * x.unit, 0);
const itemQty = (id) => cartList().filter((x) => x.it.id === id).reduce((t, x) => t + x.qty, 0);
function addToCart(id, o = [], d = 1) {
  const k = okey(id, o), cur = S.cart[k]; const q = Math.max(0, Math.min(50, (typeof cur === "number" ? cur : cur?.qty || 0) + d));
  if (q) S.cart[k] = { id, qty: q, o }; else delete S.cart[k]; save(CK, S.cart);
}
const ft = (t) => `<span class="ft ${t === "nonveg" ? "nonveg" : t === "egg" ? "egg" : ""}" title="${t === "nonveg" ? "Non-veg" : t === "egg" ? "Egg" : "Veg"}"></span>`;
async function fn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch {} throw new Error(m); }
  if (data?.error) throw new Error(data.error);
  return data;
}
const rpc = async (f, a) => { const { data, error } = await sb.rpc(f, a); if (error) throw new Error(error.message.replace(/^.*?: /, "")); return data; };

/* ---------------- boot ---------------- */
async function boot() {
  if (MARKET) return bootMarket();
  if (!SUB) { $("#app").innerHTML = `<div class="empty"><h2>Page not found</h2><p>Check the link you were given.</p><p><a href="/">Go to the home page</a></p></div>`; return; }
  const { data: ss } = await sb.auth.getSession(); S.user = ss?.session?.user || null;
  sb.auth.onAuthStateChange((_e, s) => { const was = S.user?.id; S.user = s?.user || null; if (was !== S.user?.id) refresh(); });
  await refresh();
  window.addEventListener("hashchange", render);
  setupPwa();
}
async function refresh() {
  try { S.store = await rpc("fd_store", { p_sub: SUB }); } catch (e) { $("#app").innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (!S.store) { $("#app").innerHTML = `<div class="empty"><h2>Restaurant not found</h2><p>This link isn't set up. Check the address.</p></div>`; return; }
  document.documentElement.style.setProperty("--brand", S.store.color || "#e23744");
  document.querySelector('meta[name=theme-color]').content = S.store.color || "#e23744";
  document.title = `${S.store.name} · Order online`;
  if (!S.store.live && !S.store.owner) { $("#app").innerHTML = `<div class="empty">${S.store.logo_url ? `<img src="${esc(S.store.logo_url)}" style="width:80px;border-radius:18px">` : ""}<h2>${esc(S.store.name)}</h2><p>Online ordering is coming soon.</p></div>`; return; }
  // drop cart lines that are no longer on the menu
  for (const k of Object.keys(S.cart)) { const v = S.cart[k]; const id = typeof v === "number" ? k : v.id; if (!itemById(id)) delete S.cart[k]; else if (typeof v === "number") { delete S.cart[k]; S.cart[okey(id)] = { id, qty: v, o: [] }; } }
  render();
}

/* ---------------- views ---------------- */
const ICON = {
  menu: '<path d="M4 7h16M4 12h16M4 17h10"/>', orders: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  account: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>', restaurant: '<path d="M3 10l9-6 9 6v10H3z"/><path d="M9 20v-6h6v6"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
function tabs() {
  const r = route();
  const t = [["menu", "Menu"], ["orders", "Orders"], ["account", S.user ? "Account" : "Sign in"]];
  if (S.store?.owner) t.push(["restaurant", "Restaurant"]);
  return `<nav class="tabs">${t.map(([k, l]) => `<a href="#${k === "menu" ? "" : k}" ${r === k || (k === "orders" && r === "track") ? 'aria-current="page"' : ""}>${svg(k)}${l}</a>`).join("")}</nav>`;
}
function render() {
  if (!S.store) return;
  if (S.board && route() !== "restaurant") { S.board.stop(); S.board = null; }
  const r = route();
  const body = r === "orders" ? ordersView() : r === "track" ? `<div class="wrap" id="trk" style="padding:12px"><div class="boot"><span class="spin"></span></div></div>`
    : r === "account" ? accountView() : r === "restaurant" ? `<div class="wrap rtab"><h2 style="margin:4px 0 12px">${esc(S.store.name)}: online orders</h2><div id="board"></div><p class="small muted">Menu, coupons, delivery and payment settings: <a href="/app.html#fdstore">open the full dashboard</a>.</p></div>` : menuView();
  $("#app").innerHTML = body + (r === "menu" && cartCount() ? `<button class="cartbar" data-a="checkout"><span>${cartCount()} item${cartCount() > 1 ? "s" : ""} · ${inr(cartSum())}</span><span>View cart ›</span></button>` : "") + tabs();
  if (r === "track") drawTrack(); if (r === "orders") drawOrders();
  if (r === "account") { if (!S.user) drawLogin($("#login")); else drawAddrs(); }
  if (r === "restaurant" && S.store.owner && !S.board) S.board = mountBoard($("#board"), { business: S.store.id, canOwner: true });
}
function menuView() {
  const st = S.store, q = S.qtext.trim().toLowerCase();
  const list = items().filter((i) => (!S.veg || i.food_type === "veg") && (!q || (i.name + " " + i.description).toLowerCase().includes(q)));
  const cats = [...st.categories, { id: null, name: "More" }].map((c) => ({ ...c, items: list.filter((i) => (i.category_id || null) === c.id || (c.id === null && !st.categories.some((x) => x.id === i.category_id))) })).filter((c) => c.items.length);
  const best = !q && !S.veg ? list.filter((i) => i.bestseller && i.available).slice(0, 8) : [];
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const deliveryTxt = st.delivery_on ? `${st.prep_minutes + 15}–${st.prep_minutes + 30} min` : "Pickup only";
  const offers = [...(st.banners || []).map((b) => `<div class="offer" ${b.image_url ? `style="background-image:linear-gradient(90deg,#000a,#0003),url('${esc(b.image_url)}')"` : ""}><b>${esc(b.title)}</b><span>${esc(b.subtitle)}</span>${b.coupon_code ? `<br><code>${esc(b.coupon_code)}</code>` : ""}</div>`),
    ...(st.coupons || []).map((c) => `<div class="offer cp"><b>${c.kind === "percent" ? `${+c.value}% OFF${c.max_off ? ` up to ${inr(c.max_off)}` : ""}` : c.kind === "flat" ? `${inr(c.value)} OFF` : "FREE DELIVERY"}</b><span>${esc(c.title || "")}${+c.min_order ? ` On orders above ${inr(c.min_order)}.` : ""}${c.first_order ? " First order only." : ""}</span><br><code>${esc(c.code)}</code></div>`)];
  const dish = (i) => {
    const n = itemQty(i.id), hasOpt = (i.options || []).length > 0;
    const btn = !i.available ? `<div class="so">Sold out</div>` : n ? `<div class="add has"><button data-a="minus" data-id="${i.id}" aria-label="Remove one">−</button><span class="n">${n}</span><button data-a="plus" data-id="${i.id}" aria-label="Add one">+</button></div>` : `<div class="add"><button data-a="plus" data-id="${i.id}" style="width:100%">ADD</button></div>`;
    const custom = hasOpt && i.available ? `<div class="small muted" style="margin-top:4px">customisable</div>` : "";
    return `<div class="dish"><div class="i">${ft(i.food_type)}${i.bestseller ? '<span class="best">★ Bestseller</span>' : ""}<div class="nm">${esc(i.name)}</div><div class="pr">${inr(i.price)}</div>${i.description ? `<div class="ds">${esc(i.description)}</div>` : ""}</div>
      <div class="pic ${i.image_url ? "" : "nopic"}">${i.image_url ? `<img src="${esc(i.image_url)}" alt="" loading="lazy">` : ""}${btn}${custom}</div></div>`;
  };
  return `<header class="hero" style="${st.cover_url ? `background-image:url('${esc(st.cover_url)}')` : `background:linear-gradient(135deg,var(--brand),#ff8a3d)`}">
      <div class="tb">${!IN_APP && st.on_market ? `<a class="pillbtn" href="/eat">‹ All restaurants</a>` : "<span></span>"}${st.phone ? `<a class="pillbtn" href="tel:+${esc(st.phone)}">📞 Call</a>` : ""}</div></header>
    <div class="wrap"><div class="info">${st.logo_url ? `<img src="${esc(st.logo_url)}" alt="">` : ""}<div style="flex:1;min-width:0"><h1>${esc(st.name)}</h1><div class="cu">${esc(st.cuisines || st.tagline || "")}</div>
      <div class="row">${st.rating?.count ? `<span class="rate">${st.rating.avg} ★</span><span>${st.rating.count} ratings</span>·` : ""}<span>🕒 ${deliveryTxt}</span>·<span>${esc(st.city || "")}</span></div></div></div>
    ${!st.live ? `<div class="closed">Preview: your store goes live for customers once the setup is paid.</div>` : !st.open_now ? `<div class="closed">Closed now. ${st.accepting ? `Open ${t12(st.open_time)} – ${t12(st.close_time)}${st.closed_days?.length ? `, closed ${st.closed_days.map((d) => days[d]).join(", ")}` : ""}.` : "Not taking orders right now."} You can still look at the menu.</div>` : ""}
    ${!IN_APP && (st.play_url || st.appstore_url) ? `<div class="appbn"><b>Get the ${esc(st.app_name || st.name)} app</b>${st.play_url ? `<a class="btn sm" href="${esc(st.play_url)}">Android</a>` : ""}${st.appstore_url ? `<a class="btn sm" href="${esc(st.appstore_url)}">iPhone</a>` : ""}</div>` : ""}
    ${offers.length ? `<div class="offers">${offers.join("")}</div>` : ""}
    <div class="bar"><div class="search"><input id="q" type="search" placeholder="Search for dishes" value="${esc(S.qtext)}" autocomplete="off"><button class="vegt" data-a="veg" aria-pressed="${S.veg}">${ft("veg")} Veg</button></div>
      <div class="cats">${cats.map((c) => `<button class="chip" data-a="cat" data-id="${c.id ?? "more"}">${esc(c.name)}</button>`).join("")}</div></div>
    ${best.length ? `<section class="sec"><h2>Bestsellers</h2>${best.map(dish).join("")}</section>` : ""}
    ${cats.map((c) => `<section class="sec" id="c-${c.id ?? "more"}"><h2>${esc(c.name)} <span class="muted small">(${c.items.length})</span></h2>${c.items.map(dish).join("")}</section>`).join("") || `<div class="empty">${q ? "No dishes match your search." : "The menu is being set up."}</div>`}
    <div class="foot">${esc(st.address || "")}<br>Powered by <a href="https://fooddeliveryapp.branditudeglobal.com" target="_blank" rel="noopener">Branditude</a></div></div>`;
}
function accountView() {
  if (!S.user) return `<div class="wrap" style="padding:12px"><div class="card"><h3>Sign in with your mobile</h3><p class="small muted">We send a code on WhatsApp. Your orders and addresses are saved.</p><div id="login"></div></div>
    <div class="card"><h3>Restaurant team?</h3><p class="small muted">Sign in with your restaurant login to take orders in this app.</p><a class="btn sm" href="/login.html?next=${encodeURIComponent(location.pathname + location.search + "#restaurant")}">Restaurant login</a></div></div>`;
  const ph = S.user.phone ? "+" + S.user.phone : S.user.email || "";
  return `<div class="wrap" style="padding:12px"><div class="card"><h3>Signed in</h3><p>${esc(ph)}</p><button class="btn sm" data-a="logout">Sign out</button></div>
    <div class="card"><h3>Saved addresses</h3><div id="addrs" class="small muted">Loading…</div></div>
    ${S.store.owner ? `<div class="card"><h3>Restaurant</h3><a class="btn sm" href="#restaurant">Open live orders</a> <a class="btn sm" href="/app.html#fdstore">Full dashboard</a></div>` : ""}</div>`;
}
function ordersView() {
  if (!S.user) return `<div class="wrap" style="padding:12px"><div class="card"><h3>Your orders</h3><p class="small muted">Sign in with your mobile to see your orders.</p><div id="login"></div></div></div>`;
  return `<div class="wrap" style="padding:12px"><h2 style="margin:4px 0 12px">Your orders</h2><div id="olist"><div class="boot"><span class="spin"></span></div></div></div>`;
}
async function drawOrders() {
  if (!S.user) return drawLogin($("#login"));
  const el = $("#olist"); if (!el) return;
  try {
    const list = await rpc("fd_my_orders", { p_sub: SUB });
    el.innerHTML = list.length ? list.map((o) => `<div class="card"><div class="ord"><div><b>Order #${o.order_no}</b><div class="small muted">${new Date(o.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · ${STATUS_TXT[o.status] || o.status}</div></div><b>${inr(o.total)}</b></div>
      <div class="small" style="margin:6px 0 10px">${(o.items || []).map((i) => `${i.qty} × ${esc(i.name)}`).join(", ")}</div>
      <a class="btn sm" href="#track=${o.id}.${o.token}">${["delivered", "served", "cancelled", "rejected"].includes(o.status) ? "Details" : "Track"}</a> <button class="btn sm" data-a="reorder" data-id="${o.id}">Reorder</button></div>`).join("") : `<div class="empty">No orders yet. <a href="#">Order something</a></div>`;
    el._list = list;
  } catch (e) { el.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}
const STATUS_TXT = { pending_payment: "Waiting for payment", new: "Placed: waiting for the restaurant", preparing: "Being prepared", ready: "Ready", out_for_delivery: "On the way", delivered: "Delivered", served: "Picked up", cancelled: "Cancelled", rejected: "Rejected by the restaurant" };

/* ---------------- login (mobile + WhatsApp code) ---------------- */
function drawLogin(el, after) {
  if (!el) return;
  el.innerHTML = `<div class="fld"><label>Mobile number</label><input id="lp" type="tel" inputmode="numeric" placeholder="10-digit mobile" maxlength="14" autocomplete="tel"></div>
    <div class="fld" id="lcw" hidden><label>Code from WhatsApp</label><input id="lc" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></div><div id="lerr"></div>
    <button class="btn pri" id="lbtn">Send code on WhatsApp</button>`;
  let sent = false, phone = "";
  $("#lbtn", el).onclick = async (e) => {
    const b = e.target; $("#lerr", el).innerHTML = ""; b.disabled = true;
    try {
      if (!sent) {
        const d = $("#lp", el).value.replace(/\D/g, "").replace(/^0+/, ""); phone = "+" + (d.length === 10 ? "91" + d : d);
        if (!/^\+91\d{10}$|^\+\d{11,15}$/.test(phone)) throw new Error("Enter a 10-digit mobile number");
        const { error } = await sb.auth.signInWithOtp({ phone, options: { shouldCreateUser: true } }); if (error) throw error;
        sent = true; $("#lcw", el).hidden = false; $("#lc", el).focus(); b.textContent = "Verify"; toast("Code sent on WhatsApp");
      } else {
        const { error } = await sb.auth.verifyOtp({ phone, token: $("#lc", el).value.trim(), type: "sms" });
        if (error) throw new Error("That code didn't work. Check it and try again.");
        const { data } = await sb.auth.getSession(); S.user = data.session?.user || null; toast("Signed in");
        after ? after() : render();
      }
    } catch (err) { $("#lerr", el).innerHTML = `<div class="err">${esc(err.message)}</div>`; } finally { b.disabled = false; }
  };
}

/* ---------------- checkout ---------------- */
function openSheet(html) { const s = $("#sheet"); s.innerHTML = `<div class="box">${html}</div>`; s.hidden = false; document.body.style.overflow = "hidden"; }
function closeSheet() { const s = $("#sheet"); s.hidden = true; s.innerHTML = ""; document.body.style.overflow = ""; }
async function addresses() { if (!S.user) return []; const { data } = await sb.from("fd_addresses").select("*").order("created_at", { ascending: false }).limit(10); return data || []; }
async function checkout() {
  const st = S.store;
  if (!st.delivery_on) S.mode = "pickup"; if (!st.pickup_on) S.mode = "delivery";
  if (!st.online_on) S.pay = "cod"; else if (!st.cod_on) S.pay = "online";
  if (S.mode === "delivery" && st.delivery_by === "porter") S.pay = st.online_on ? "online" : S.pay;
  const saved = await addresses(); if (!S.addr && saved[0]) S.addr = saved[0];
  openSheet(`<h2>Your order <button class="x" data-a="close" aria-label="Close">×</button></h2><div id="co"></div>`);
  S._saved = saved; await drawCheckout();
}
async function requote() {
  const p = { sub: SUB, items: cartList().map((x) => ({ id: x.it.id, qty: x.qty, o: x.o })), mode: S.mode, pay: S.pay, coupon: S.coupon, lat: S.addr?.lat ?? null, lng: S.addr?.lng ?? null, when: S.when || null };
  try { S.quote = await rpc("fd_quote", { p }); } catch (e) { S.quote = { error: e.message }; }
}
async function drawCheckout() {
  const el = $("#co"); if (!el) return;
  if (!cartCount()) { el.innerHTML = `<div class="empty">Your cart is empty.</div>`; return; }
  await requote();
  const st = S.store, qt = S.quote || {}, porter = S.mode === "delivery" && st.delivery_by === "porter";
  const codOk = st.cod_on && !porter;
  el.innerHTML = `
    <div class="card">${cartList().map((x) => `<div class="line"><span>${ft(x.it.food_type)} ${esc(x.it.name)}${x.label ? `<br><span class="small muted">${esc(x.label)}</span>` : ""}</span><span style="display:flex;gap:10px;align-items:center"><span class="add has" style="min-width:84px;height:30px"><button data-a="kminus" data-k="${esc(x.key)}">−</button><span class="n">${x.qty}</span><button data-a="kplus" data-k="${esc(x.key)}">+</button></span>${inr(x.qty * x.unit)}</span></div>`).join("")}
      <div class="fld" style="margin:10px 0 0"><input id="note" placeholder="Cooking requests (less spicy, no onion…)" value="${esc(S.note)}" maxlength="200"></div></div>
    ${st.delivery_on && st.pickup_on ? `<div class="seg" style="margin-bottom:12px"><button data-a="mode" data-v="delivery" aria-pressed="${S.mode === "delivery"}">Delivery</button><button data-a="mode" data-v="pickup" aria-pressed="${S.mode === "pickup"}">Pickup</button></div>` : ""}
    ${S.mode === "delivery" ? `<div class="card"><h3>Deliver to</h3>${S.addr ? `<p style="margin:0 0 8px"><b>${esc(S.addr.label || "Address")}</b><br><span class="small">${esc(S.addr.line)}${S.addr.landmark ? ", " + esc(S.addr.landmark) : ""}</span></p>` : `<p class="small muted">Add where we should deliver.</p>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap">${(S._saved || []).filter((a) => a.id !== S.addr?.id).slice(0, 3).map((a) => `<button class="btn sm" data-a="useaddr" data-id="${a.id}">${esc(a.label)}: ${esc(a.line.slice(0, 22))}…</button>`).join("")}<button class="btn sm" data-a="newaddr">+ New address</button></div></div>`
    : `<div class="card"><h3>Pickup from</h3><p class="small" style="margin:0">${esc(st.address || st.name)}${st.lat ? ` · <a href="https://maps.google.com/?q=${st.lat},${st.lng}" target="_blank" rel="noopener">Directions</a>` : ""}</p></div>`}
    ${scheduleCard()}
    <div class="card"><h3>Offers</h3><div style="display:flex;gap:8px"><input id="cp" placeholder="Coupon code" value="${esc(S.coupon)}" style="flex:1;border:1px solid #ddd;border-radius:12px;padding:10px;text-transform:uppercase"><button class="btn sm" data-a="coupon">Apply</button></div>
      ${qt.coupon_message ? `<p class="small ${qt.discount > 0 ? "ok" : ""}" style="margin:6px 0 0;${qt.discount > 0 ? "" : "color:#a51d1d"}">${esc(qt.coupon_message)}</p>` : ""}
      ${(st.coupons || []).length && !S.coupon ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${st.coupons.map((c) => `<button class="chip" data-a="pickcp" data-code="${esc(c.code)}">${esc(c.code)}</button>`).join("")}</div>` : ""}</div>
    <div class="card"><h3>Pay with</h3>
      ${st.online_on ? `<label class="opt ${S.pay === "online" ? "on" : ""}"><input type="radio" name="pay" value="online" ${S.pay === "online" ? "checked" : ""}><span><b>UPI, card or netbanking</b><br><span class="small muted">GPay, PhonePe, Paytm and all cards</span></span></label>` : ""}
      ${st.cod_on ? `<label class="opt ${S.pay === "cod" ? "on" : ""}" ${codOk ? "" : 'style="opacity:.5"'}><input type="radio" name="pay" value="cod" ${S.pay === "cod" ? "checked" : ""} ${codOk ? "" : "disabled"}><span><b>${S.mode === "pickup" ? "Pay at the counter" : "Cash on delivery"}</b>${codOk ? "" : '<br><span class="small muted">Not available with partner delivery</span>'}</span></label>` : ""}</div>
    <div class="card"><h3>Bill details</h3>
      <div class="line"><span>Item total</span><span>${inr(qt.subtotal)}</span></div>
      ${qt.discount > 0 ? `<div class="line ok"><span>Coupon ${esc(qt.coupon)}</span><span>−${inr(qt.discount)}</span></div>` : ""}
      ${S.mode === "delivery" ? `<div class="line"><span>Delivery fee${qt.distance_km != null ? ` · ${qt.distance_km} km` : ""}</span><span>${+qt.delivery_fee ? inr(qt.delivery_fee) : "FREE"}</span></div>` : ""}
      ${+qt.packaging_fee ? `<div class="line"><span>Packaging</span><span>${inr(qt.packaging_fee)}</span></div>` : ""}
      ${+qt.tax ? `<div class="line"><span>GST ${+qt.tax_rate}%${qt.tax_inclusive ? " (included)" : ""}</span><span>${qt.tax_inclusive ? "" : inr(qt.tax)}</span></div>` : ""}
      ${+qt.convenience_fee ? `<div class="line"><span>Payment convenience fee</span><span>${inr(qt.convenience_fee)}</span></div>` : ""}
      <div class="line t"><span>To pay</span><span>${inr(qt.total)}</span></div></div>
    ${qt.error ? `<div class="err">${esc(qt.error)}</div>` : !st.open_now && st.live && !S.when ? `<div class="err">The restaurant is closed right now.${st.schedule_on ? " Pick a time above to order for later." : ""}</div>` : ""}
    <div id="lg"></div>
    <button class="btn pri" data-a="place" ${qt.error || (!st.open_now && st.live && !S.when) ? "disabled" : ""}>${S.user ? (S.pay === "online" ? `Pay ${inr(qt.total)}` : `Place order · ${inr(qt.total)}`) : "Sign in to order"}</button>`;
  $("#note").oninput = (e) => (S.note = e.target.value);
}
function newAddress() {
  const box = $("#co");
  box.innerHTML = `<div class="card"><h3>New address</h3>
    <button class="btn sm" data-a="locate" style="margin-bottom:10px">📍 Use my current location</button><p id="locmsg" class="small muted" style="margin:0 0 8px">${S._pin ? "Location pinned ✓" : "Pin your location so the rider finds you."}</p>
    <div class="fld"><label>House / flat, building, street</label><textarea id="al" rows="2" maxlength="200"></textarea></div>
    <div class="fld"><label>Landmark (optional)</label><input id="alm" maxlength="80"></div>
    <div class="fld"><label>Pincode</label><input id="apc" inputmode="numeric" maxlength="6"></div>
    <div class="seg" style="margin-bottom:12px"><button data-a="albl" data-v="Home" aria-pressed="true">Home</button><button data-a="albl" data-v="Work" aria-pressed="false">Work</button></div>
    <button class="btn pri" data-a="saveaddr">Save address</button> <button class="btn sm" data-a="backco" style="margin-top:8px">Back</button></div>`;
}
async function locate(btn) {
  if (!navigator.geolocation) return toast("Location isn't available on this phone");
  btn.disabled = true; $("#locmsg").textContent = "Finding you…";
  navigator.geolocation.getCurrentPosition((p) => { S._pin = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }; $("#locmsg").innerHTML = `Location pinned ✓ <a href="https://maps.google.com/?q=${S._pin.lat},${S._pin.lng}" target="_blank" rel="noopener">check on map</a>`; btn.disabled = false; },
    () => { $("#locmsg").textContent = "Couldn't get your location. Allow location access and try again."; btn.disabled = false; }, { enableHighAccuracy: true, timeout: 15000 });
}
async function place(btn) {
  if (!S.user) { drawLogin($("#lg"), () => drawCheckout()); $("#lg").scrollIntoView({ behavior: "smooth" }); return; }
  if (S.mode === "delivery" && !S.addr) return toast("Add your delivery address");
  btn.disabled = true; btn.textContent = "Placing order…";
  try {
    const o = await rpc("fd_place_order", { p: { sub: SUB, items: cartList().map((x) => ({ id: x.it.id, qty: x.qty, o: x.o })), mode: S.mode, pay: S.pay, coupon: S.coupon, note: S.note, when: S.when || null,
      lat: S.addr?.lat ?? null, lng: S.addr?.lng ?? null, address: S.mode === "delivery" ? { label: S.addr.label, name: S.addr.name, line: S.addr.line, landmark: S.addr.landmark, pincode: S.addr.pincode, lat: S.addr.lat, lng: S.addr.lng } : null } });
    S.cart = {}; save(CK, S.cart); S.coupon = ""; S.note = ""; S.when = "";
    if (o.pay === "online") await payNow(o);
    closeSheet(); location.hash = `#track=${o.id}.${o.token}`;
  } catch (e) { toast(e.message); btn.disabled = false; drawCheckout(); }
}
let loading = {};
const script = (src) => (loading[src] ||= new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => { loading[src] = null; rej(new Error("Couldn't load the payment window. Check your internet.")); }; document.head.append(s); }));
async function payNow(o) {
  const ret = `${location.origin}${location.pathname}${location.search}#track=${o.id}.${o.token}`;
  const g = await fn("fd-pay", { action: "start", order_id: o.id, token: o.token, return_url: ret });
  if (g.paid) return;
  if (g.provider === "cashfree") {
    await script("https://sdk.cashfree.com/js/v3/cashfree.js");
    const cf = window.Cashfree({ mode: g.mode });
    await cf.checkout({ paymentSessionId: g.payment_session_id, redirectTarget: "_self" });   // comes back to the tracking page
    return;
  }
  await script("https://checkout.razorpay.com/v1/checkout.js");
  await new Promise((resolve) => {
    const rz = new window.Razorpay({ key: g.key_id, order_id: g.order_id, amount: g.amount, currency: g.currency, name: g.name, description: g.description, prefill: g.prefill,
      theme: { color: S.store.color }, handler: async (r) => { try { await fn("fd-pay", { action: "verify", order_id: o.id, token: o.token, ...r }); } catch (e) { toast(e.message); } resolve(); },
      modal: { ondismiss: resolve } });
    rz.on("payment.failed", () => toast("Payment didn't go through. You can try again from the order page."));
    rz.open();
  });
}

/* ---------------- dish options ---------------- */
function pickOptions(it) {
  openSheet(`<h2>${esc(it.name)} <button class="x" data-a="close" aria-label="Close">×</button></h2>
    ${(it.options || []).map((g, gi) => { const one = (+g.max || 1) === 1;
      return `<div class="card"><h3>${esc(g.n)} <span class="small muted">${+g.min ? (one ? "· pick 1" : `· pick ${g.min}–${g.max}`) : one ? "· optional" : `· up to ${g.max}`}</span></h3>
        ${g.c.map((c, ci) => `<label class="opt"><input type="${one ? "radio" : "checkbox"}" name="og${gi}" value="${ci}" ${one && +g.min && ci === 0 ? "checked" : ""}><span style="flex:1">${esc(c.n)}</span><span>${+c.p ? "+" + inr(c.p) : ""}</span></label>`).join("")}</div>`; }).join("")}
    <div class="ord" style="gap:12px"><span class="add has" style="min-width:100px;height:44px"><button data-a="oq" data-d="-1">−</button><span class="n" id="oq">1</span><button data-a="oq" data-d="1">+</button></span>
      <button class="btn pri" data-a="optadd" data-id="${it.id}" id="optbtn" style="flex:1">Add item</button></div>`);
  $("#sheet").onchange = optTotal; $("#sheet").dataset.item = it.id; optTotal();
}
function optTotal() {
  const it = itemById($("#sheet").dataset.item), btn = $("#optbtn"); if (!it || !btn) return;
  let u = +it.price; (it.options || []).forEach((g, gi) => document.querySelectorAll(`[name="og${gi}"]:checked`).forEach((x) => (u += +g.c[+x.value]?.p || 0)));
  btn.textContent = `Add item · ${inr(u * (+$("#oq").textContent || 1))}`;
}

/* ---------------- order for later ---------------- */
function slots() {
  const st = S.store, out = [], step = 30 * 6e4, start = Date.now() + (st.prep_minutes + 20) * 6e4, end = Date.now() + st.schedule_days * 864e5;
  const [oh, om] = String(st.open_time).split(":").map(Number), [ch, cm] = String(st.close_time).split(":").map(Number);
  for (let t = Math.ceil(start / step) * step; t <= end && out.length < 200; t += step) {
    const d = new Date(t), ist = new Date(t + (330 + d.getTimezoneOffset()) * 6e4), mins = ist.getHours() * 60 + ist.getMinutes(), o = oh * 60 + om, c = ch * 60 + cm;
    if ((st.closed_days || []).includes(ist.getDay())) continue;
    if (c > o ? mins < o || mins > c : mins < o && mins > c) continue;
    out.push(d);
  }
  return out;
}
function scheduleCard() {
  const st = S.store; if (!st.schedule_on) return "";
  const list = slots(); if (!list.length) return "";
  const day = (d) => { const t = new Date(); const dd = Math.round((new Date(d.toDateString()) - new Date(t.toDateString())) / 864e5); return dd === 0 ? "Today" : dd === 1 ? "Tomorrow" : d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); };
  const sel = S.when ? new Date(S.when) : null;
  return `<div class="card"><h3>When</h3><div class="seg" style="margin-bottom:${sel || !st.open_now ? 10 : 0}px"><button data-a="when" data-v="" aria-pressed="${!S.when}" ${st.open_now ? "" : "disabled"}>${st.open_now ? "Now" : "Closed now"}</button><button data-a="whenpick" aria-pressed="${!!S.when}">${sel ? day(sel) + ", " + sel.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "Schedule for later"}</button></div>
    <select id="whensel" style="width:100%;border:1px solid #ddd;border-radius:12px;padding:10px;${S.when || !st.open_now ? "" : "display:none"}"><option value="">Pick a time…</option>${list.map((d) => `<option value="${d.toISOString()}" ${sel && +sel === +d ? "selected" : ""}>${day(d)}, ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</option>`).join("")}</select></div>`;
}

/* ---------------- tracking ---------------- */
let trackTimer;
async function drawTrack() {
  clearTimeout(trackTimer);
  const [id, token] = (location.hash.split("=")[1] || "").split(".");
  const el = $("#trk"); if (!el) return;
  let o;
  try { o = await rpc("fd_order", { p_id: id, p_token: token }); } catch (e) { el.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  if (!o) { el.innerHTML = `<div class="empty">Order not found.</div>`; return; }
  if (o.pay_mode === "online" && o.pay_status === "pending" && !drawTrack.checked) { drawTrack.checked = true; try { await fn("fd-pay", { action: "verify", order_id: id, token }); o = await rpc("fd_order", { p_id: id, p_token: token }); } catch {} }
  const deliv = o.kind === "delivery";
  const flow = deliv ? [["new", "Order placed"], ["preparing", "Restaurant is preparing"], ["ready", "Food is ready"], ["out_for_delivery", "On the way"], ["delivered", "Delivered"]]
    : [["new", "Order placed"], ["preparing", "Being prepared"], ["ready", "Ready for pickup"], ["delivered", "Picked up"]];
  const ix = Math.max(0, flow.findIndex((f) => f[0] === (o.status === "served" ? "delivered" : o.status)));
  const bad = ["cancelled", "rejected"].includes(o.status), waitPay = o.status === "pending_payment";
  const sched = o.scheduled_for ? new Date(o.scheduled_for) : null;
  const eta = sched || (o.accepted_at && o.prep_minutes ? new Date(new Date(o.accepted_at).getTime() + (o.prep_minutes + (deliv ? 20 : 0)) * 6e4) : null);
  const head = bad ? `<div class="big" style="color:#a51d1d">${o.status === "rejected" ? "Restaurant couldn't take this order" : "Order cancelled"}</div><p>${esc(o.reject_reason || "")}${o.pay_status === "refund_due" || o.pay_status === "refunded" ? " Your money will be refunded to the same account in 5–7 working days." : ""}</p>`
    : waitPay ? `<div class="big">Payment pending</div><p class="small muted">Finish paying to send this order to the restaurant.</p><button class="btn pri" data-a="retrypay" data-id="${o.id}" data-t="${token}">Pay ${inr(o.total)}</button>`
    : `<div class="small muted">Order #${o.order_no} · ${esc(o.restaurant)}</div><div class="big">${STATUS_TXT[o.status] || o.status}</div>${eta && !["delivered", "served"].includes(o.status) ? `<p class="small">${sched ? `Scheduled for ${sched.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : `Expected by about ${eta.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`}</p>` : ""}`;
  el.innerHTML = `<div class="card">${head}
      ${!bad && !waitPay ? `<ul class="steps">${flow.map((f, i) => `<li class="${i < ix ? "done" : i === ix ? (o.status === "delivered" || o.status === "served" ? "done" : "now") : ""}">${f[1]}</li>`).join("")}</ul>` : ""}
      ${o.rider_name || o.tracking_url ? `<div class="card" style="margin:6px 0 0">🛵 ${esc(o.rider_name || "Delivery partner")} ${o.rider_phone ? `· <a href="tel:${esc(o.rider_phone)}">Call rider</a>` : ""} ${o.tracking_url ? `· <a href="${esc(o.tracking_url)}" target="_blank" rel="noopener">Live tracking</a>` : ""}</div>` : ""}
      ${o.restaurant_phone ? `<a class="btn sm" href="tel:+${esc(o.restaurant_phone)}" style="margin-top:8px;display:inline-block">Call restaurant</a>` : ""}</div>
    ${["delivered", "served"].includes(o.status) ? `<div class="card"><h3>How was your food?</h3>${o.rating ? `<p>You rated ${"★".repeat(o.rating)}. Thank you!</p>${o.rating >= 4 && o.review_link ? `<a class="btn sm" href="${esc(o.review_link)}" target="_blank" rel="noopener">Share it on Google</a>` : ""}`
      : `<div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button data-a="star" data-n="${n}">★</button>`).join("")}</div><div class="fld" style="margin-top:8px"><input id="rnote" placeholder="Tell us more (optional)" maxlength="200"></div><button class="btn sm" data-a="rate" data-id="${o.id}">Submit</button>`}</div>` : ""}
    <div class="card"><h3>Order details</h3>${o.items.map((i) => `<div class="line"><span>${ft(i.food_type)} ${i.qty} × ${esc(i.name)}</span><span>${inr(i.qty * i.price)}</span></div>`).join("")}
      <div class="line"><span class="muted">Item total</span><span>${inr(o.subtotal)}</span></div>${+o.discount ? `<div class="line ok"><span>Coupon ${esc(o.coupon_code)}</span><span>−${inr(o.discount)}</span></div>` : ""}
      ${deliv ? `<div class="line"><span class="muted">Delivery</span><span>${inr(o.delivery_fee)}</span></div>` : ""}${+o.packaging_fee ? `<div class="line"><span class="muted">Packaging</span><span>${inr(o.packaging_fee)}</span></div>` : ""}${+o.tax ? `<div class="line"><span class="muted">GST</span><span>${inr(o.tax)}</span></div>` : ""}${+o.convenience_fee ? `<div class="line"><span class="muted">Convenience fee</span><span>${inr(o.convenience_fee)}</span></div>` : ""}
      <div class="line t"><span>${o.pay_status === "paid" ? "Paid online" : o.pay_mode === "cod" ? (deliv ? "Pay cash on delivery" : "Pay at the counter") : "Total"}</span><span>${inr(o.total)}</span></div>
      ${deliv && o.address ? `<p class="small muted" style="margin:8px 0 0">Delivering to: ${esc(o.address.line)}</p>` : ""}</div>`;
  if (!["delivered", "served", "cancelled", "rejected"].includes(o.status) && route() === "track") trackTimer = setTimeout(drawTrack, waitPay ? 6000 : 12000);
}

/* ---------------- events ---------------- */
document.addEventListener("input", (e) => {
  if (e.target.id === "q") { S.qtext = e.target.value; const pos = e.target.selectionStart; render(); const q = $("#q"); q.focus(); q.setSelectionRange(pos, pos); }
});
document.addEventListener("change", (e) => {
  if (e.target.name === "pay") { S.pay = e.target.value; drawCheckout(); }
  if (e.target.id === "whensel") { S.when = e.target.value; drawCheckout(); }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-a]"); if (!b) { if (e.target.id === "sheet") closeSheet(); return; }
  const a = b.dataset.a, id = b.dataset.id;
  const inSheet = !!b.closest("#sheet");
  try {
    if (a === "plus" || a === "minus") {
      const it = itemById(id); if (!it?.available) return;
      const lines = cartList().filter((x) => x.it.id === id);
      if (a === "plus") { if ((it.options || []).length) return pickOptions(it); addToCart(id, [], 1); }
      else { const last = lines[lines.length - 1]; if (!last) return; if (lines.length > 1) toast("Removed one. Change the rest in the cart."); addToCart(id, last.o, -1); }
      return render();
    }
    if (a === "kplus" || a === "kminus") {
      const v = S.cart[b.dataset.k]; if (!v) return; addToCart(v.id, v.o || [], a === "kplus" ? 1 : -1);
      if (!cartCount()) { closeSheet(); return render(); } return drawCheckout();
    }
    if (a === "optadd") {
      const it = itemById(id), o = []; let bad = "";
      (it.options || []).forEach((g, gi) => { const picked = [...document.querySelectorAll(`[name="og${gi}"]:checked`)].map((x) => [gi, +x.value]);
        if (picked.length < (+g.min || 0)) bad ||= `Choose ${g.n.toLowerCase()}`; if (picked.length > (+g.max || 1)) bad ||= `Up to ${g.max} in ${g.n.toLowerCase()}`; o.push(...picked); });
      if (bad) return toast(bad);
      addToCart(id, o, Math.max(1, +$("#oq").textContent || 1)); closeSheet(); return render();
    }
    if (a === "oq") { const el = $("#oq"); el.textContent = Math.max(1, Math.min(20, +el.textContent + (+b.dataset.d))); return optTotal(); }
    if (a === "whenpick") { const el = $("#whensel"); el.style.display = ""; el.focus(); return; }
    if (a === "when") { S.when = b.dataset.v || ""; return drawCheckout(); }
    if (a === "veg") { S.veg = !S.veg; return render(); }
    if (a === "cat") { document.getElementById("c-" + id)?.scrollIntoView({ behavior: "smooth" }); return; }
    if (a === "checkout") return checkout();
    if (a === "close") { closeSheet(); return render(); }
    if (a === "mode") { S.mode = b.dataset.v; save("fd_mode", S.mode); if (S.mode === "delivery" && S.store.delivery_by === "porter" && S.pay === "cod") S.pay = "online"; return drawCheckout(); }
    if (a === "coupon") { S.coupon = $("#cp").value.trim().toUpperCase(); return drawCheckout(); }
    if (a === "pickcp") { S.coupon = b.dataset.code; return drawCheckout(); }
    if (a === "useaddr") { S.addr = S._saved.find((x) => x.id === id); return drawCheckout(); }
    if (a === "newaddr") { S._pin = null; S._lbl = "Home"; return newAddress(); }
    if (a === "albl") { S._lbl = b.dataset.v; b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b)); return; }
    if (a === "locate") return locate(b);
    if (a === "backco") return drawCheckout();
    if (a === "saveaddr") {
      const line = $("#al").value.trim(); if (line.length < 5) return toast("Write your full address");
      if (!S._pin) return toast("Tap “Use my current location” so the rider can find you");
      const ad = { label: S._lbl || "Home", line, landmark: $("#alm").value.trim(), pincode: $("#apc").value.trim(), ...S._pin };
      if (S.user) { const { data } = await sb.from("fd_addresses").insert({ ...ad, user_id: S.user.id }).select().single(); if (data) { S._saved.unshift(data); S.addr = data; } else S.addr = ad; } else S.addr = ad;
      return drawCheckout();
    }
    if (a === "place") return place(b);
    if (a === "retrypay") { b.disabled = true; await payNow({ id, token: b.dataset.t }); return drawTrack(); }
    if (a === "star") { const n = +b.dataset.n; b.parentElement.querySelectorAll("button").forEach((x, i) => x.classList.toggle("on", i < n)); b.parentElement.dataset.n = n; return; }
    if (a === "rate") { const n = +($(".stars")?.dataset.n || 0); if (!n) return toast("Tap the stars first"); await rpc("fd_rate", { p_id: id, p_stars: n, p_note: $("#rnote")?.value || "" }); toast("Thanks for rating!"); return drawTrack(); }
    if (a === "reorder") {
      const o = ($("#olist")._list || []).find((x) => x.id === id); let n = 0;
      for (const i of o?.items || []) { const it = itemById(i.id); if (!it?.available) continue;
        // rebuild the chosen options from their names; skip the dish if they no longer exist
        const oo = []; let ok = true;
        for (const c of i.options || []) { const gi = (it.options || []).findIndex((g) => g.n === c.g); const ci = gi < 0 ? -1 : it.options[gi].c.findIndex((x) => x.n === c.c); if (ci < 0) { ok = false; break; } oo.push([gi, ci]); }
        if (!ok || (!oo.length && (it.options || []).some((g) => +g.min > 0))) continue;
        addToCart(it.id, oo, i.qty); n++; } if (!n) return toast("Those dishes aren't available right now"); location.hash = ""; return checkout();
    }
    if (a === "deladdr") { await sb.from("fd_addresses").delete().eq("id", id); return drawAddrs(); }
    if (a === "logout") { await sb.auth.signOut(); S.user = null; return render(); }
  } catch (err) { toast(err.message || String(err)); }
});
async function drawAddrs() {
  const l = await addresses(), el = $("#addrs"); if (!el) return;
  el.innerHTML = l.length ? l.map((a) => `<div class="line"><span><b>${esc(a.label)}</b> ${esc(a.line)}</span><button class="btn sm" data-a="deladdr" data-id="${a.id}">Remove</button></div>`).join("") : "None yet.";
}

/* ---------------- install as an app (PWA) ---------------- */
function setupPwa() {
  const st = S.store; if (!st) return;
  const icon = st.logo_url || `${location.origin}/assets/icons/apple-touch-icon.png`;
  const man = { name: st.app_name || st.name, short_name: (st.app_name || st.name).slice(0, 12), start_url: location.href.split("#")[0], scope: location.origin + "/", display: "standalone", background_color: "#ffffff", theme_color: st.color,
    icons: [{ src: icon, sizes: "192x192", type: "image/png", purpose: "any" }, { src: icon, sizes: "512x512", type: "image/png", purpose: "any" }] };
  const l = document.createElement("link"); l.rel = "manifest"; l.href = URL.createObjectURL(new Blob([JSON.stringify(man)], { type: "application/manifest+json" })); document.head.append(l);
  const ap = document.createElement("link"); ap.rel = "apple-touch-icon"; ap.href = icon; document.head.append(ap);
  const t = document.createElement("meta"); t.name = "apple-mobile-web-app-title"; t.content = man.short_name; document.head.append(t);
}

boot();


/* ---------------- all-restaurants app (/eat) ---------------- */
const M = { list: [], q: "", veg: false, open: false, loc: load("fd_loc", null), user: null };
async function bootMarket() {
  document.title = "Order food online · Branditude";
  const { data: ss } = await sb.auth.getSession(); M.user = S.user = ss?.session?.user || null;
  sb.auth.onAuthStateChange((_e, s2) => { M.user = S.user = s2?.user || null; });
  window.addEventListener("hashchange", drawMarket);
  await fetchMarket(); drawMarket();
}
async function fetchMarket() {
  try { M.list = await rpc("fd_market", { p: { q: M.q, lat: M.loc?.lat ?? null, lng: M.loc?.lng ?? null } }); } catch (e) { M.err = e.message; }
}
function marketTabs(r) {
  return `<nav class="tabs"><a href="#" ${r === "" ? 'aria-current="page"' : ""}>${svg("menu")}Home</a><a href="#orders" ${r === "orders" ? 'aria-current="page"' : ""}>${svg("orders")}Orders</a><a href="#account" ${r === "account" ? 'aria-current="page"' : ""}>${svg("account")}${M.user ? "Account" : "Sign in"}</a></nav>`;
}
function drawMarket() {
  const r = location.hash.slice(1).split("=")[0];
  if (r === "orders" || r === "account") {
    $("#app").innerHTML = `<div class="wrap" style="padding:12px"><h2 style="margin:4px 0 12px">${r === "orders" ? "Your orders" : "Account"}</h2><div id="mx"></div></div>` + marketTabs(r);
    const el = $("#mx");
    if (!M.user) { el.innerHTML = `<div class="card"><h3>Sign in with your mobile</h3><div id="login"></div></div>`; drawLogin($("#login"), drawMarket); return; }
    if (r === "account") { el.innerHTML = `<div class="card"><p>${esc(M.user.phone ? "+" + M.user.phone : M.user.email || "")}</p><button class="btn sm" data-m="logout">Sign out</button></div>
      <div class="card"><h3>Own a restaurant?</h3><p class="small muted">Get your own ordering website and app with 0% commission.</p><a class="btn sm" href="/restaurant-app">See plans</a></div>`; return; }
    el.innerHTML = '<div class="boot"><span class="spin"></span></div>';
    rpc("fd_my_orders", { p_sub: null }).then((list) => {
      el.innerHTML = list.length ? list.map((o) => `<div class="card"><div class="ord"><div><b>${esc(o.restaurant)} · #${o.order_no}</b><div class="small muted">${new Date(o.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · ${STATUS_TXT[o.status] || o.status}</div></div><b>${inr(o.total)}</b></div>
        <div class="small" style="margin:6px 0 10px">${(o.items || []).map((i) => `${i.qty} × ${esc(i.name)}`).join(", ")}</div><a class="btn sm" href="/r/${esc(o.sub)}#track=${o.id}.${o.token}">Open</a> <a class="btn sm" href="/r/${esc(o.sub)}#orders">Reorder</a></div>`).join("") : `<div class="empty">No orders yet.</div>`;
    }).catch((e) => (el.innerHTML = `<div class="err">${esc(e.message)}</div>`));
    return;
  }
  const list = M.list.filter((x) => (!M.veg || x.pure_veg) && (!M.open || x.open_now));
  const card = (x) => `<a class="card" href="/r/${esc(x.sub)}" style="display:block;padding:0;overflow:hidden;text-decoration:none;color:inherit;${x.open_now ? "" : "opacity:.75"}">
      <div style="height:150px;background:${x.cover_url ? `#ddd url('${esc(x.cover_url)}') center/cover` : `linear-gradient(135deg,${esc(x.color || "#e23744")},#ff8a3d)`};position:relative">
        ${x.offer ? `<span style="position:absolute;left:0;bottom:12px;background:#256fef;color:#fff;font-weight:800;font-size:13px;padding:4px 10px;border-radius:0 8px 8px 0">${esc(x.offer)}</span>` : ""}
        ${x.open_now ? "" : `<span style="position:absolute;right:10px;top:10px;background:#000c;color:#fff;font-size:12px;font-weight:700;padding:3px 8px;border-radius:8px">${x.schedule_on ? "Closed · order for later" : "Closed now"}</span>`}</div>
      <div style="padding:12px 14px"><div class="ord"><b style="font-size:17px">${esc(x.name)}</b>${x.rating?.count ? `<span class="rate">${x.rating.avg} ★</span>` : ""}</div>
        <div class="small muted">${esc(x.cuisines || x.tagline || "")}${x.pure_veg ? " · Pure veg" : ""}</div>
        <div class="small" style="margin-top:4px">${x.delivery_on ? `🕒 ${x.prep_minutes + 15}–${x.prep_minutes + 30} min` : "Pickup only"}${x.km != null ? ` · ${x.km} km` : ""}${x.delivery_on && !x.deliverable ? " · <b>too far for delivery</b>" : ""}${+x.free_above ? ` · free delivery above ${inr(x.free_above)}` : ""}</div>
        ${(x.dishes || []).length ? `<div class="small" style="margin-top:6px">${x.dishes.map((d) => `${ft(d.food_type)} ${esc(d.name)} ${inr(d.price)}`).join(" · ")}</div>` : ""}</div></a>`;
  $("#app").innerHTML = `<div class="wrap">
    <div style="background:linear-gradient(135deg,#e23744,#ff6b4a);color:#fff;padding:calc(16px + env(safe-area-inset-top)) 14px 18px">
      <div class="ord"><b style="font-size:13px;opacity:.9">📍 ${M.loc ? "Delivering near you" : "Set your location"}</b><button class="pillbtn" data-m="loc">${M.loc ? "Change" : "Use my location"}</button></div>
      <h1 style="margin:10px 0 12px;font-size:24px;line-height:1.15">Order from restaurants near you</h1>
      <div class="search"><input id="mq" type="search" placeholder="Search restaurant, cuisine or dish" value="${esc(M.q)}" autocomplete="off" enterkeyhint="search"></div></div>
    <div class="bar" style="position:static"><div class="cats"><button class="chip" data-m="veg" aria-pressed="${M.veg}">${ft("veg")} Pure veg</button><button class="chip" data-m="open" aria-pressed="${M.open}">Open now</button></div></div>
    <div style="padding:0 12px">${M.err ? `<div class="err">${esc(M.err)}</div>` : ""}<p class="small muted" style="margin:4px 2px 10px">${list.length} restaurant${list.length === 1 ? "" : "s"}${M.q ? ` for “${esc(M.q)}”` : ""}</p>
      ${list.map(card).join("") || `<div class="empty">${M.q ? "Nothing found. Try another dish or restaurant." : "No restaurants here yet."}</div>`}
      <div class="foot">Own a restaurant? <a href="/restaurant-app">Get your own ordering app</a> · 0% commission<br>Powered by Branditude</div></div></div>` + marketTabs("");
  const qi = $("#mq"); qi.onkeydown = async (e) => { if (e.key === "Enter") { M.q = qi.value.trim(); await fetchMarket(); drawMarket(); } };
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-m]"); if (!b || !MARKET) return;
  const a = b.dataset.m;
  if (a === "veg") { M.veg = !M.veg; return drawMarket(); }
  if (a === "open") { M.open = !M.open; return drawMarket(); }
  if (a === "logout") { await sb.auth.signOut(); M.user = null; return drawMarket(); }
  if (a === "loc") {
    if (!navigator.geolocation) return toast("Location isn't available on this phone");
    b.textContent = "Finding you…";
    navigator.geolocation.getCurrentPosition(async (p) => { M.loc = { lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) }; save("fd_loc", M.loc); await fetchMarket(); drawMarket(); },
      () => { toast("Allow location access to see restaurants near you"); drawMarket(); }, { enableHighAccuracy: false, timeout: 15000 });
  }
});
