// Business portal: online ordering & delivery (module "food_online", plans "Online Ordering" / "Online Ordering + Apps")
//   #fdorders Online orders (live board, same as the Restaurant tab in the ordering app)
//   #fdstore  Online store: link & QR, hours, delivery (Porter / own riders / pickup), payments (our gateway at 4% or your own), branding, apps
//   #fdoffers Coupons & banners shown on the store
//   #fdmoney  Online sales, gateway fees and payouts
// Online orders are normal orders with their own POS bill, so POS, kitchen board, sales, Accounts & GST and customers include them.
import { sb, q } from "./sb.js";
import { $, esc, inr, toast, copy, openModal, closeModal, confirmBox, formModal, fmtDate } from "./ui.js";
import { mountBoard } from "./fd-board.js";

let A, board = null, ST = null;
const ctx = () => A.ctx();
const BID = () => ctx().BID;
const owner = () => A.can("settings");
const spin = `<div class="loading"><span class="spinner"></span></div>`;
const err = (e) => toast(e.message || String(e), "error");
const rpc = (fn, args) => q(sb.rpc(fn, args));
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
async function settings(force = false) { if (!ST || force) ST = await rpc("fd_settings_get", { p_business: BID() }); return ST; }
async function saveSet(p, msg = "Saved") { ST = await rpc("fd_settings_save", { p_business: BID(), p }); toast(msg); return ST; }
async function shrink(file, max = 900) {
  const bmp = await createImageBitmap(file); const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
}
async function upload(file, max) {
  const blob = await shrink(file, max), path = `${BID()}/fd-${crypto.randomUUID()}.jpg`;
  const { error } = await sb.storage.from("menu").upload(path, blob, { contentType: "image/jpeg", upsert: false }); if (error) throw error;
  return sb.storage.from("menu").getPublicUrl(path).data.publicUrl;
}
const v = (id) => document.getElementById(id)?.value ?? "";
const chk = (id) => !!document.getElementById(id)?.checked;
const num = (id) => (v(id) === "" ? null : +v(id));
const fld = (id, label, val, type = "text", extra = "") => `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(val ?? "")}" ${extra}></div>`;
const tog = (id, label, on, help = "") => `<label class="check" style="grid-column:1/-1"><input type="checkbox" id="${id}" ${on ? "checked" : ""}> ${label}${help ? ` <span class="muted small">${help}</span>` : ""}</label>`;

/* ---------- Online orders ---------- */
function drawOrders() {
  board?.stop();
  board = mountBoard($("#fdo-view"), { business: BID(), canOwner: owner(), onCount: (n) => A.setOrderBadge?.(n) });
  const stop = () => { if (!A.isRoute("fdorders")) { board?.stop(); board = null; window.removeEventListener("hashchange", stop); } };
  window.addEventListener("hashchange", stop);
}

/* ---------- Online store settings ---------- */
async function drawStore() {
  const el = $("#fds-view"); const s = await settings(true);
  const qr = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(s.store_url)}`;
  const rz = s.keys?.razorpay, cf = s.keys?.cashfree, bz = s.keys?.borzo, sx = s.keys?.shadowfax;
  const own = (s.builds || []).filter((b) => b.status !== "failed");
  const bstat = { queued: "Queued", building: "Building", built: "Built: being submitted to the store", submitted: "Submitted, waiting for review", live: "Live", failed: "Failed: our team will retry" };
  el.innerHTML = `
  <div class="card"><div class="card-head"><h2>Your ordering link</h2>${s.live ? '<span class="pill good">Live</span>' : '<span class="pill warn">Not live yet</span>'}</div>
    ${s.live ? "" : `<p class="small" style="margin-top:0">Your store goes live for customers as soon as the one-time setup is paid (Plan &amp; services). You can set everything up and preview it now.</p>`}
    <div class="row" style="gap:16px;align-items:center;flex-wrap:wrap"><img src="${qr}" alt="QR code" width="130" height="130" style="border-radius:12px;border:1px solid var(--line)">
      <div style="flex:1;min-width:220px"><p style="margin:0 0 8px;word-break:break-all"><b>${esc(s.store_url)}</b></p>
        <div class="row" style="flex-wrap:wrap"><a class="btn sm primary" href="${esc(s.store_url)}" target="_blank" rel="noopener">Open store</a><button class="btn sm" data-fs="copy">Copy link</button>
        <a class="btn sm" href="https://wa.me/?text=${encodeURIComponent(`Order online from us: ${s.store_url}`)}" target="_blank" rel="noopener">Share on WhatsApp</a><a class="btn sm" href="${qr.replace("300x300", "1000x1000")}" target="_blank" rel="noopener" download>Download QR</a></div>
        <p class="small muted" style="margin:8px 0 0">Put the QR on bills, parcels and Instagram. Customers order straight from you: no commission.</p></div></div>
    ${owner() ? `<div class="fields" style="margin-top:12px"><div class="field"><label for="fs-sub">Web address name</label><input id="fs-sub" value="${esc(s.subdomain)}" maxlength="40"><span class="muted small">Letters, numbers and dashes. Changing it breaks old links and printed QRs.</span></div></div><button class="btn sm" data-fs="sub">Change address</button>` : ""}</div>

  <div class="card"><div class="card-head"><h2>Open hours</h2>${s.open_now ? '<span class="pill good">Open now</span>' : '<span class="pill bad">Closed now</span>'}</div>
    <div class="fields">${tog("fs-acc", "Taking online orders", s.accepting, "(switch off when you're too busy)")}${fld("fs-open", "Opens at", String(s.open_time).slice(0, 5), "time")}${fld("fs-close", "Closes at", String(s.close_time).slice(0, 5), "time")}
      ${fld("fs-prep", "Usual preparing time (minutes)", s.prep_minutes, "number", 'min="5" max="120"')}${fld("fs-min", "Minimum order (₹)", s.min_order, "number", 'min="0"')}
      <div class="field" style="grid-column:1/-1"><label>Weekly off</label><div class="chips">${DAYS.map((d, i) => `<button type="button" class="chip" data-day="${i}" aria-pressed="${(s.closed_days || []).includes(i)}">${d}</button>`).join("")}</div></div></div>
    <button class="btn primary" data-fs="hours">Save hours</button></div>

  <div class="card"><div class="card-head"><h2>Orders for later, WhatsApp &amp; listing</h2></div>
    <div class="fields">${tog("fs-sch", "Customers can order for later", s.schedule_on, "(even when you're closed)")}${fld("fs-schd", "How many days ahead", s.schedule_days, "number", 'min="0" max="7"')}
      ${tog("fs-wau", "WhatsApp updates to customers", s.wa_updates, "(confirmed, on the way, delivered…)")}${tog("fs-wao", "WhatsApp alert to me for every new order", s.wa_owner_alert)}
      ${fld("fs-oph", "My WhatsApp number for alerts", s.owner_phone || "", "tel", 'placeholder="91XXXXXXXXXX (blank = business number)"')}
      ${tog("fs-mkt", "Show my restaurant in the all-restaurants app", s.on_market, "(fooddeliveryapp.branditudeglobal.com)")}</div>
    <p class="small muted" style="margin-top:0">Each WhatsApp message uses 1 utility credit from your WhatsApp balance. Messages are sent from the Branditude WhatsApp number.</p>
    <button class="btn primary" data-fs="extras">Save</button></div>

  <div class="card"><div class="card-head"><h2>Delivery</h2></div>
    <div class="fields">${tog("fs-del", "Delivery", s.delivery_on)}${tog("fs-pick", "Pickup / takeaway", s.pickup_on)}
      <div class="field"><label for="fs-by">Who delivers</label><select id="fs-by"><option value="porter" ${s.delivery_by === "porter" ? "selected" : ""}>Delivery partner (Porter / Borzo / Shadowfax / Shiprocket Quick)</option><option value="own" ${s.delivery_by === "own" ? "selected" : ""}>Our own riders</option></select>
        <span class="muted small">Partners take prepaid orders only and bill per trip. Cash on delivery works with your own riders.</span></div>
      <div class="field"><label for="fs-pp">Which partner</label><select id="fs-pp">${[["auto", "Auto: fastest at a fair price"], ["porter", "Always Porter"], ["borzo", "Always Borzo"], ["shadowfax", "Always Shadowfax"], ["shiprocket", "Always Shiprocket Quick"]].map(([v, t]) => `<option value="${v}" ${(s.partner_pick || "auto") === v ? "selected" : ""}>${t}</option>`).join("")}</select>
        <span class="muted small">Auto asks every partner for a price and pickup time and books the quickest one that costs no more than 25% (+₹15) above the cheapest.</span></div>
      ${fld("fs-rad", "Deliver up to (km)", s.radius_km, "number", 'step="0.5" min="0.5" max="30"')}
      ${fld("fs-fb", "Delivery fee (₹)", s.fee_base, "number", 'min="0"')}${fld("fs-fbk", "…covers the first (km)", s.fee_base_km, "number", 'step="0.5" min="0"')}${fld("fs-fpk", "Then per km (₹)", s.fee_per_km, "number", 'min="0"')}
      ${fld("fs-free", "Free delivery above (₹, blank = never)", s.free_above ?? "", "number", 'min="0"')}${fld("fs-pack", "Packaging charge per order (₹)", s.packaging_fee, "number", 'min="0"')}
      <div class="field" style="grid-column:1/-1"><label>Restaurant location (for distance and rider pickup)</label><div class="row"><input id="fs-lat" placeholder="Latitude" value="${esc(s.lat ?? "")}" style="flex:1"><input id="fs-lng" placeholder="Longitude" value="${esc(s.lng ?? "")}" style="flex:1"><button class="btn sm" data-fs="here" type="button">📍 I'm at the restaurant</button></div></div>
      <div class="field" style="grid-column:1/-1"><label for="fs-addr">Pickup address</label><input id="fs-addr" value="${esc(s.pickup_address)}"></div>${fld("fs-pin", "Pincode", s.pincode)}${fld("fs-pph", "Pickup phone", s.pickup_phone)}</div>
    <button class="btn primary" data-fs="delivery">Save delivery</button>
    ${owner() ? `<details style="margin-top:12px"><summary><b>Your own partner accounts</b> <span class="muted small">(optional: otherwise Branditude's accounts are used)</span></summary>
      <p class="small muted">Have your own Borzo or Shadowfax business account? Save its API token so trips are billed to you directly.</p>
      <div class="row" style="flex-wrap:wrap"><input id="fs-bzk" placeholder="${bz?.set ? "Borzo token saved: paste to replace" : "Borzo API token"}" style="flex:1" autocomplete="off"><button class="btn sm" data-fs="bzkey">Save Borzo</button></div>
      <div class="row" style="flex-wrap:wrap;margin-top:6px"><input id="fs-sxc" placeholder="${sx?.set ? "Client code (" + esc(sx.key_id) + ")" : "Shadowfax client code"}" style="flex:1"><input id="fs-sxk" placeholder="${sx?.set ? "Shadowfax token saved" : "Shadowfax API token"}" style="flex:1" autocomplete="off"><button class="btn sm" data-fs="sxkey">Save Shadowfax</button></div></details>` : ""}</div>

  ${owner() ? `<div class="card"><div class="card-head"><h2>Payments</h2></div>
    <div class="fields">${tog("fs-on", "Online payment (UPI, cards, netbanking)", s.online_on)}${tog("fs-cod", "Cash (pay at the counter / cash on delivery with own riders)", s.cod_on)}</div>
    <label class="opt-row"><input type="radio" name="fs-gw" value="branditude" ${s.gateway === "branditude" ? "checked" : ""}> <b>Branditude's gateway</b> <span class="muted small">Nothing to set up. ${+s.fee_pct}% per online order covers gateway charges; we send the rest to your bank every week.</span></label>
    <label class="opt-row"><input type="radio" name="fs-gw" value="own_razorpay" ${s.gateway === "own_razorpay" ? "checked" : ""} ${rz?.set ? "" : "disabled"}> <b>My own Razorpay</b> <span class="muted small">Money goes straight to you; Razorpay's own charges apply, nothing to Branditude. ${rz?.set ? `Key ${esc(rz.key_id)}` : "Add your keys below first."}</span></label>
    <label class="opt-row"><input type="radio" name="fs-gw" value="own_cashfree" ${s.gateway === "own_cashfree" ? "checked" : ""} ${cf?.set ? "" : "disabled"}> <b>My own Cashfree</b> <span class="muted small">Same as above with Cashfree. ${cf?.set ? `App ID ${esc(cf.key_id)}` : "Add your keys below first."}</span></label>
    ${tog("fs-fee", `Add the ${+s.fee_pct}% to the customer's bill as a "convenience fee"`, s.fee_to_customer, "(Branditude gateway only; otherwise it comes out of your payout)")}
    <button class="btn primary" data-fs="pay">Save payments</button>
    <details style="margin-top:12px"><summary><b>Your own gateway keys</b></summary>
      <p class="small muted">Razorpay: Dashboard → Account &amp; Settings → API keys (Live). Cashfree: Payment Gateway → Developers → API keys. Keys are stored on the server and never shown again in full.</p>
      <div class="fields">${fld("fs-rzid", "Razorpay Key ID", "", "text", 'placeholder="rzp_live_…" autocomplete="off"')}${fld("fs-rzs", "Razorpay Key Secret", "", "password", 'autocomplete="new-password"')}</div>
      <div class="row"><button class="btn sm" data-fs="rzkey">Save Razorpay keys</button>${rz?.set ? '<button class="btn sm ghost" data-fs="rzdel">Remove</button>' : ""}</div>
      <div class="fields" style="margin-top:10px">${fld("fs-cfid", "Cashfree App ID", "", "text", 'autocomplete="off"')}${fld("fs-cfs", "Cashfree Secret Key", "", "password", 'autocomplete="new-password"')}</div>
      <div class="row"><button class="btn sm" data-fs="cfkey">Save Cashfree keys</button>${cf?.set ? '<button class="btn sm ghost" data-fs="cfdel">Remove</button>' : ""}</div></details>
    <details style="margin-top:12px"><summary><b>Where we send your money</b> <span class="muted small">(Branditude gateway)</span></summary>
      <div class="fields">${fld("fs-upi", "UPI ID", s.payout_upi)}${fld("fs-bank", "Or bank: name, account number, IFSC", s.payout_bank)}</div><button class="btn sm" data-fs="payout">Save</button></details></div>` : ""}

  <div class="card"><div class="card-head"><h2>Look of your store &amp; app</h2></div>
    <div class="fields">${fld("fs-tag", "Tagline", s.tagline, "text", 'maxlength="120" placeholder="Best biryani in Nagpur"')}${fld("fs-cui", "Cuisines", s.cuisines, "text", 'maxlength="120" placeholder="North Indian, Chinese, Desserts"')}
      ${fld("fs-app", "App name (on the phone's home screen)", s.app_name, "text", 'maxlength="30"')}<div class="field"><label for="fs-col">Brand colour</label><input id="fs-col" type="color" value="${esc(s.color)}"></div>
      <div class="field"><label>Logo (square)</label><div class="row">${s.logo_url ? `<img src="${esc(s.logo_url)}" width="48" height="48" style="border-radius:10px;object-fit:cover">` : ""}<input type="file" id="fs-logo" accept="image/*"></div></div>
      <div class="field"><label>Cover photo (wide)</label><div class="row">${s.cover_url ? `<img src="${esc(s.cover_url)}" width="86" height="48" style="border-radius:10px;object-fit:cover">` : ""}<input type="file" id="fs-cover" accept="image/*"></div></div></div>
    <button class="btn primary" data-fs="brand">Save look</button>
    <p class="small muted">Menu, photos, prices, veg/non-veg and sold-out are managed in <a href="#menu">QR menu</a>: one menu for table QR, POS and online orders. GST rate comes from POS bill settings.</p></div>

  <div class="card"><div class="card-head"><h2>Android &amp; iOS apps</h2></div>
    ${s.has_apps ? `${own.length ? `<div class="list">${own.map((b) => `<div class="item"><div class="grow"><b>${b.platform === "android" ? "Android (Google Play)" : "iPhone (App Store)"}</b><span class="muted small">${bstat[b.status] || b.status} · v${b.version}${b.store_url ? ` · <a href="${esc(b.store_url)}" target="_blank" rel="noopener">store link</a>` : ""}</span></div></div>`).join("")}</div>`
        : `<p>Your apps are built as soon as the setup is paid.</p>`}
      <p class="small muted">Apps open your store with your logo and colour; your team signs in inside the same app to take orders. Apple and Google publish apps under the business's own developer account: our team will help you create them (Google ₹2,100 one time, Apple $99 a year, paid to them).</p>`
      : `<p>Want your own app on Google Play and the App Store? Move to <b>Online Ordering + Apps</b> in <a href="#plan">Plan &amp; services</a>. You pay only the difference in setup.</p>`}</div>`;
  const days = new Set(s.closed_days || []);
  el.querySelectorAll("[data-day]").forEach((c) => (c.onclick = () => { const d = +c.dataset.day; days.has(d) ? days.delete(d) : days.add(d); c.setAttribute("aria-pressed", days.has(d)); }));
  el.onclick = async (e) => {
    const b = e.target.closest("[data-fs]"); if (!b) return; const a = b.dataset.fs; b.disabled = true;
    try {
      if (a === "copy") { copy(s.store_url); toast("Link copied"); }
      if (a === "sub") { if (!(await confirmBox("Change web address?", "Old links and printed QR codes will stop working.", "Change"))) return; await saveSet({ subdomain: v("fs-sub") }, "Address changed"); drawStore(); }
      if (a === "hours") await saveSet({ accepting: chk("fs-acc"), open_time: v("fs-open"), close_time: v("fs-close"), prep_minutes: num("fs-prep"), min_order: num("fs-min") ?? 0, closed_days: [...days] });
      if (a === "here") navigator.geolocation?.getCurrentPosition((p) => { $("#fs-lat").value = p.coords.latitude.toFixed(6); $("#fs-lng").value = p.coords.longitude.toFixed(6); toast("Location filled in: save delivery"); }, () => toast("Allow location access and try again", "error"), { enableHighAccuracy: true });
      if (a === "delivery") await saveSet({ delivery_on: chk("fs-del"), pickup_on: chk("fs-pick"), delivery_by: v("fs-by"), radius_km: num("fs-rad"), fee_base: num("fs-fb") ?? 0, fee_base_km: num("fs-fbk") ?? 0,
        fee_per_km: num("fs-fpk") ?? 0, free_above: v("fs-free"), packaging_fee: num("fs-pack") ?? 0, lat: v("fs-lat"), lng: v("fs-lng"), pickup_address: v("fs-addr"), pincode: v("fs-pin"), pickup_phone: v("fs-pph") });
      if (a === "delivery" && $("#fs-pp")) await rpc("fd_partner_save", { p_business: BID(), p_pick: v("fs-pp") });
      if (a === "bzkey") { await rpc("fd_keys_save", { p_business: BID(), p_provider: "borzo", p_key_id: "", p_secret: v("fs-bzk"), p_extra: "prod" }); toast(v("fs-bzk") ? "Borzo token saved" : "Borzo token removed"); drawStore(); }
      if (a === "sxkey") { await rpc("fd_keys_save", { p_business: BID(), p_provider: "shadowfax", p_key_id: v("fs-sxc"), p_secret: v("fs-sxk"), p_extra: "prod" }); toast(v("fs-sxk") ? "Shadowfax token saved" : "Shadowfax token removed"); drawStore(); }
      if (a === "pay") await saveSet({ online_on: chk("fs-on"), cod_on: chk("fs-cod"), gateway: document.querySelector('input[name="fs-gw"]:checked')?.value || "branditude", fee_to_customer: chk("fs-fee") });
      if (a === "rzkey" || a === "cfkey") {
        const rzp = a === "rzkey", id = v(rzp ? "fs-rzid" : "fs-cfid").trim(), sec = v(rzp ? "fs-rzs" : "fs-cfs").trim();
        if (!id || !sec) throw new Error("Enter both the ID and the secret");
        if (rzp && !/^rzp_(live|test)_/.test(id)) throw new Error("Razorpay Key ID starts with rzp_live_");
        await rpc("fd_keys_save", { p_business: BID(), p_provider: rzp ? "razorpay" : "cashfree", p_key_id: id, p_secret: sec, p_extra: rzp ? "" : (/test|TEST/.test(id) ? "sandbox" : "") });
        toast("Keys saved. Now choose it under Payments."); drawStore();
      }
      if (a === "rzdel" || a === "cfdel") { await rpc("fd_keys_save", { p_business: BID(), p_provider: a === "rzdel" ? "razorpay" : "cashfree", p_key_id: "", p_secret: "", p_extra: "" }); toast("Removed"); drawStore(); }
      if (a === "payout") await saveSet({ payout_upi: v("fs-upi"), payout_bank: v("fs-bank") });
      if (a === "extras") {
        const ph = v("fs-oph").replace(/\D/g, ""); if (ph && !/^\d{11,15}$/.test(ph.length === 10 ? "91" + ph : ph)) throw new Error("Enter the number with country code, e.g. 919876543210");
        await saveSet({ schedule_on: chk("fs-sch"), schedule_days: num("fs-schd") ?? 2, wa_updates: chk("fs-wau"), wa_owner_alert: chk("fs-wao"), owner_phone: ph.length === 10 ? "91" + ph : ph, on_market: chk("fs-mkt") });
      }
      if (a === "brand") {
        const p = { tagline: v("fs-tag"), cuisines: v("fs-cui"), app_name: v("fs-app"), color: v("fs-col") };
        const lf = $("#fs-logo").files[0], cf2 = $("#fs-cover").files[0];
        if (lf) { b.textContent = "Uploading…"; p.logo_url = await upload(lf, 512); }
        if (cf2) { b.textContent = "Uploading…"; p.cover_url = await upload(cf2, 1400); }
        await saveSet(p); drawStore();
      }
    } catch (x) { err(x); } finally { b.disabled = false; }
  };
}

/* ---------- Coupons & banners ---------- */
async function drawOffers() {
  const el = $("#fdf-view");
  const [cps, bns] = await Promise.all([
    q(sb.from("fd_coupons").select("*").eq("business_id", BID()).order("created_at", { ascending: false })),
    q(sb.from("fd_banners").select("*").eq("business_id", BID()).order("sort")),
  ]);
  const off = (c) => (c.kind === "percent" ? `${+c.value}% off${c.max_off ? ` up to ${inr(c.max_off)}` : ""}` : c.kind === "flat" ? `${inr(c.value)} off` : "Free delivery");
  el.innerHTML = `<div class="card"><div class="card-head"><h2>Coupons</h2><button class="btn primary sm" data-fo="newc">+ New coupon</button></div>
      <p class="small muted" style="margin-top:0">Ideas: <b>WELCOME50</b> ₹50 off the first order, <b>FREEDEL</b> free delivery above ₹399, <b>LUNCH20</b> 20% off up to ₹80. Send them to your customers with WhatsApp offers.</p>
      ${cps.length ? `<div class="list">${cps.map((c) => `<div class="item"><div class="grow"><b>${esc(c.code)}</b> · ${off(c)}<span class="muted small">${+c.min_order ? `Min ${inr(c.min_order)} · ` : ""}${c.first_order ? "First order · " : ""}${c.valid_till ? `Till ${fmtDate(c.valid_till)} · ` : ""}Used ${c.used}${c.max_uses ? ` of ${c.max_uses}` : ""}${c.show_on_store ? "" : " · hidden"}</span></div>
        <span class="pill ${c.active ? "good" : ""}">${c.active ? "On" : "Off"}</span><button class="btn sm" data-fo="editc" data-id="${c.id}">Edit</button></div>`).join("")}</div>` : '<div class="empty">No coupons yet.</div>'}</div>
    <div class="card"><div class="card-head"><h2>Banners on your store</h2><button class="btn primary sm" data-fo="newb">+ New banner</button></div>
      ${bns.length ? `<div class="list">${bns.map((b) => `<div class="item">${b.image_url ? `<img src="${esc(b.image_url)}" width="64" height="40" style="border-radius:8px;object-fit:cover">` : ""}<div class="grow"><b>${esc(b.title)}</b><span class="muted small">${esc(b.subtitle)}${b.coupon_code ? ` · code ${esc(b.coupon_code)}` : ""}${b.ends_on ? ` · till ${fmtDate(b.ends_on)}` : ""}</span></div>
        <span class="pill ${b.active ? "good" : ""}">${b.active ? "On" : "Off"}</span><button class="btn sm" data-fo="editb" data-id="${b.id}">Edit</button></div>`).join("")}</div>` : '<div class="empty">No banners yet. Add one for a festival, combo or new dish.</div>'}</div>`;
  el.onclick = async (e) => {
    const b = e.target.closest("[data-fo]"); if (!b) return;
    const c = cps.find((x) => x.id === b.dataset.id) || {}, bn = bns.find((x) => x.id === b.dataset.id) || {};
    if (b.dataset.fo === "newc" || b.dataset.fo === "editc") formModal({ title: c.id ? `Coupon ${c.code}` : "New coupon", values: c.id ? c : { kind: "percent", active: true, show_on_store: true },
      fields: [{ key: "code", label: "Code", required: true, placeholder: "WELCOME50" }, { key: "title", label: "Short line for customers", placeholder: "On your first order" },
        { key: "kind", label: "Type", type: "select", options: [["percent", "% off"], ["flat", "₹ off"], ["free_delivery", "Free delivery"]] }, { key: "value", label: "Value (% or ₹)", type: "number", min: 0 },
        { key: "max_off", label: "Max discount ₹ (for %)", type: "number", min: 0 }, { key: "min_order", label: "Minimum order ₹", type: "number", min: 0 },
        { key: "per_customer", label: "Uses per customer (0 = any)", type: "number", min: 0 }, { key: "max_uses", label: "Total uses (blank = no limit)", type: "number", min: 1 },
        { key: "valid_till", label: "Valid till", type: "date" }, { key: "first_order", label: "First order only", type: "checkbox" }, { key: "show_on_store", label: "Show on the store", type: "checkbox" }, { key: "active", label: "On", type: "checkbox" }],
      extraFoot: c.id ? `<button type="button" class="btn danger" id="fo-del">Delete</button>` : "",
      onSave: async (o) => {
        const row = { ...o, code: String(o.code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), value: o.value ?? 0, min_order: o.min_order ?? 0, per_customer: o.per_customer ?? 0, valid_till: o.valid_till || null, business_id: BID() };
        if (!/^[A-Z0-9]{3,20}$/.test(row.code)) throw new Error("Code: 3–20 letters or numbers");
        await q(c.id ? sb.from("fd_coupons").update(row).eq("id", c.id) : sb.from("fd_coupons").insert(row)); toast("Saved"); drawOffers();
      } });
    if (b.dataset.fo === "newb" || b.dataset.fo === "editb") {
      const m = formModal({ title: bn.id ? "Edit banner" : "New banner", values: bn.id ? bn : { active: true, sort: 100 },
        fields: [{ key: "title", label: "Headline", required: true, placeholder: "Weekend combo: 2 burgers + coke ₹299" }, { key: "subtitle", label: "Small text" },
          { key: "coupon_code", label: "Coupon code to show (optional)" }, { key: "ends_on", label: "Show till", type: "date" }, { key: "sort", label: "Order (lower first)", type: "number" }, { key: "active", label: "On", type: "checkbox" }],
        extraFoot: `<input type="file" id="fo-img" accept="image/*" style="margin-right:auto">${bn.id ? `<button type="button" class="btn danger" id="fo-del">Delete</button>` : ""}`,
        onSave: async (o) => {
          const row = { ...o, coupon_code: String(o.coupon_code || "").toUpperCase(), ends_on: o.ends_on || null, sort: o.sort ?? 100, business_id: BID() };
          const f = document.getElementById("fo-img")?.files[0]; if (f) row.image_url = await upload(f, 1200);
          await q(bn.id ? sb.from("fd_banners").update(row).eq("id", bn.id) : sb.from("fd_banners").insert(row)); toast("Saved"); drawOffers();
        } });
      void m;
    }
    const del = document.getElementById("fo-del");
    if (del) del.onclick = async () => { await q(c.id ? sb.from("fd_coupons").delete().eq("id", c.id) : sb.from("fd_banners").delete().eq("id", bn.id)); closeModal(); toast("Deleted"); drawOffers(); };
  };
}

/* ---------- Online sales & payouts ---------- */
let MF = 30;
async function drawMoney() {
  const el = $("#fdm-view");
  const from = new Date(Date.now() - (MF - 1) * 864e5).toISOString().slice(0, 10);
  const m = await rpc("fd_money", { p_business: BID(), p_from: from, p_to: null });
  const p = m.period, owed = +m.collected - +m.fee_total - +m.paid_out;
  el.innerHTML = `<div class="row" style="margin-bottom:12px">${[7, 30, 90].map((d) => `<button class="chip" data-mf="${d}" aria-pressed="${MF === d}">Last ${d} days</button>`).join("")}</div>
    <div class="grid g4" style="margin-bottom:16px">${A.kpi("Online orders", p.orders, `${p.delivery} delivery · ${p.pickup} pickup`)}${A.kpi("Online sales", inr(p.sales), `avg ${inr(p.avg)}`)}${A.kpi("Paid online", inr(p.online), `cash ${inr(p.cash)}`)}${A.kpi("Rating", p.rating ? p.rating + " ★" : "—", "from customers")}</div>
    <div class="grid g2"><div class="card"><div class="card-head"><h2>Branditude gateway account</h2></div>
      <div class="list"><div class="item"><div class="grow">Collected for you (all time)</div><b>${inr(m.collected)}</b></div><div class="item"><div class="grow">Gateway charges (${ST?.fee_pct ?? 4}%)</div><b>−${inr(m.fee_total)}</b></div>
      <div class="item"><div class="grow">Paid to you</div><b>−${inr(m.paid_out)}</b></div><div class="item"><div class="grow"><b>To be paid to you</b><span class="muted small">Sent every week to the UPI / bank in Online store → Payments</span></div><b>${inr(owed)}</b></div>
      ${+m.refund_due ? `<div class="item"><div class="grow" style="color:var(--bad)">Refunds to send (rejected / cancelled paid orders)</div><b>${inr(m.refund_due)}</b></div>` : ""}</div>
      ${m.payouts.length ? `<h3 style="margin:14px 0 6px;font-size:14px">Payouts</h3><div class="list">${m.payouts.map((x) => `<div class="item"><div class="grow">${fmtDate(x.paid_on)}<span class="muted small">${esc(x.utr || "")} ${esc(x.note || "")}</span></div><b>${inr(x.amount)}</b></div>`).join("")}</div>` : ""}</div>
    <div class="card"><div class="card-head"><h2>Top dishes online</h2></div>${m.top.length ? `<div class="list">${m.top.map((t) => `<div class="item"><div class="grow">${esc(t.name)}</div><span class="muted small">${t.qty} sold</span><b>${inr(t.amount)}</b></div>`).join("")}</div>` : '<div class="empty">No orders yet.</div>'}</div></div>
    <p class="small muted">Online orders are also in POS bills, <a href="#accounts">Accounts &amp; GST</a> (restaurant sales) and your <a href="#customers">customer list</a> (tagged “online”), so your WhatsApp offers and loyalty card reach them too.</p>`;
  el.onclick = (e) => { const c = e.target.closest("[data-mf]"); if (c) { MF = +c.dataset.mf; drawMoney(); } };
}

const wrap = (id, fn) => async () => { try { await fn(); } catch (e) { const el = document.getElementById(id); if (el) el.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; } };
const css = `<style id="fd-css">.opt-row{display:block;padding:10px 12px;border:1px solid var(--line);border-radius:12px;margin:8px 0;cursor:pointer}.opt-row input{margin-right:6px}details summary{cursor:pointer}</style>`;
export function registerFood(api) {
  A = api;
  const view = (id, title, sub) => () => (document.getElementById("fd-css") ? "" : css) + api.head(title, sub) + `<div id="${id}">${spin}</div>`;
  api.VIEWS.fdorders = view("fdo-view", "Online orders", "Orders from your website and app: accept, prepare, send with Porter or your rider");
  api.after.fdorders = wrap("fdo-view", drawOrders);
  api.VIEWS.fdstore = view("fds-view", "Online store", "Your ordering link, hours, delivery, payments and apps");
  api.after.fdstore = wrap("fds-view", drawStore);
  api.VIEWS.fdoffers = view("fdf-view", "Coupons & banners", "Offers customers see on your ordering site and app");
  api.after.fdoffers = wrap("fdf-view", drawOffers);
  api.VIEWS.fdmoney = view("fdm-view", "Online sales & payouts", "What you sold online and what Branditude collected and paid to you");
  api.after.fdmoney = wrap("fdm-view", drawMoney);
}
