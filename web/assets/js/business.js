// Business portal: everything a shop owner manages (customers, loyalty, reviews, offers, WhatsApp, billing)
import { SOCIALS, cleanUrl } from "./socials.js";
import { logoField } from "./logo.js";
import { sb, q, friendly } from "./sb.js";
import { $, $$, esc, inr, inr2, nfmt, fmtDate, fmtShort, fmtDT, ago, daysSince, daysToBirthday, todayISO, normPhone, prettyPhone, phoneInput, readPhone, phoneOk, phoneHint, ccOptions, toast, copy,
  openModal, closeModal, modalOpen, confirmBox, formModal, ico, shell, barChart, statusPill, THEMES, rwLabel, rwShort, rewardAt, nextReward, loyaltyCard } from "./ui.js";
import { registerStaff } from "./staff.js";
import { phoneLinkHTML, bindPhoneLink } from "./phone-link.js";
import { registerMenu, newOrderCount } from "./menu-admin.js";
import { registerPos } from "./pos.js";
import { registerInventory } from "./inventory.js";
import { registerWaiter } from "./waiter.js";
import { rzpOn, payOnline } from "./razorpay.js";
import { registerTeam, AREA_OF } from "./team.js";
import { registerAccounts } from "./accounts.js";
import { registerGaming } from "./gaming.js";
import { registerClasses } from "./classes.js";
import { registerSchool } from "./school.js";
import { registerEdu, eduItems, EDU_ROUTE_MOD } from "./edu.js";
import { registerFood } from "./food.js";
import { scanCard } from "./card-scan.js";
import { bulkCardsModal } from "./bulk-cards.js";

let C, D = {}, BID;
const gstOn = () => +(D.settings?.gst?.rate ?? 0) > 0;
const plusGst = () => (gstOn() ? " + GST" : "");
// Shop's own WhatsApp rates (set from Admin, e.g. Glapss): show 4 decimals, "+ GST" and hide the standard packs
const ownRates = () => !!D.waRates?.own;
const rateFmt = (v) => (ownRates() ? "₹" + (+v).toFixed(4) : inr2(+v));
const ratePlus = () => (ownRates() ? " + GST" : plusGst());
const trialLeft = () => (D.biz?.status === "trial" && D.biz.subscription_ends ? Math.round((new Date(D.biz.subscription_ends + "T23:59:59") - Date.now()) / 864e5) : null);
const trialOpen = () => D.biz?.status === "trial" && D.biz.subscription_ends >= todayISO();
const GRACE = 3; // days a paid plan keeps working after its end date (same rule as the database)
const planLeft = () => (D.biz?.subscription_ends ? -daysSince(D.biz.subscription_ends) : null); // days until the plan ends (negative = ended)
const activeOpen = () => D.biz?.status === "active" && (planLeft() === null || planLeft() >= -GRACE);
const canWrite = () => activeOpen() || trialOpen() || (["trial", "pending_payment"].includes(D.biz?.status) && D.payWaiting);
const waOn = () => !!D.biz?.wa_enabled;

// Which module each page belongs to. Pages without an entry are in every plan.
const ROUTE_MOD = { checkin: "attendance", waiter: "menu", inventory: "menu", insights: "menu", fdorders: "food_online", fdstore: "food_online", fdoffers: "food_online", fdmoney: "food_online", cdash: "classes", cstudents: "classes", cbatches: "classes", catt: "classes", cfees: "classes", cenq: "classes", ctests: "classes", sclasses: "classes", sfeeset: "classes", sadv: "classes", sreport: "classes", shw: "classes", sbus: "classes", scert: "classes", feedback: "reviews", offers: "loyalty", loyalty: "loyalty", templates: "bulk_whatsapp", alerts: "campaigns", seo: "seo", replies: "google_replies", pos: "menu", orders: "menu", menu: "menu", staff: "attendance", salary: "attendance", accounts: "accounting",
  gboard: "gaming", gbookings: "gaming", gbills: "gaming", gstock: "gaming", gmembers: "gaming", gcash: "gaming", greports: "gaming", gsetup: "gaming", ...EDU_ROUTE_MOD };
// What this login may do: owner and admin everything, staff only the areas the owner ticked. The database checks the same.
const can = (area) => ["owner", "admin"].includes(D.me?.role) || (D.me?.perms || []).includes(area);
const allowed = (r) => r === "signout" || (r === "password" ? ["owner", "admin"].includes(D.me?.role) : can(AREA_OF[r] || "customers"));
const lockBadge = (r, badge) => (ROUTE_MOD[r] && !hasMod(ROUTE_MOD[r]) ? "🔒" : badge);
const item = (r, label, icon, badge = "") => [r, label, icon, lockBadge(r, badge)];
// Each kind of business sees only its own pages: a school never sees POS or Zomato, a gaming club never sees the QR menu.
const SLUG = () => D.biz?.categories?.slug || "";
const SCHOOLISH = () => ["school", "college"].includes(SLUG());
const EDU = () => ["school", "college", "coaching-education"].includes(SLUG());
const HIDE_FOR = { edu: ["dashboard", "offers", "loyalty", "pos", "waiter", "orders", "menu", "inventory", "insights", "fdorders", "fdstore", "fdoffers", "fdmoney", "gboard", "gbookings", "gbills", "gstock", "gmembers", "gcash", "greports", "gsetup"] };
const typeHides = (r) => (EDU() ? HIDE_FOR.edu.includes(r) : false);
const ROUTES = () => [
  // Coaching & tuition classes: students, batches, fees, attendance (business type "Coaching & Education" only)
  // Schools: same module, school pages (academic year, fee structure, report cards, homework, transport, certificates)
  ...(SCHOOLISH() ? [{ label: SLUG() === "college" ? "College" : "School", items: [item("cdash", "Today", "dash"), item("cstudents", "Students", "users"), item("sclasses", SLUG() === "college" ? "Courses & year" : "Classes & year", "grid"),
    item("catt", "Attendance", "check"), item("cfees", "Fees", "rupee"), item("sfeeset", "Fee structure", "receipt"), item("sadv", "Advance fee rewards", "card"), item("ctests", "Exams & marks", "book"), item("sreport", "Report cards", "chart"),
    item("shw", "Homework & notices", "bell"), item("sbus", "Transport", "clock"), item("scert", "Certificates & ID cards", "card"), item("cenq", "Admission enquiries", "users")] }]
  : (modInfo("classes")?.categories || []).includes(D.biz?.categories?.slug) ? [{ label: "Classes", items: [item("cdash", "Today", "dash"), item("cstudents", "Students", "users"), item("cbatches", "Batches & timetable", "clock"),
    item("catt", "Attendance", "check"), item("cfees", "Fees", "rupee"), item("cenq", "Enquiries", "bell"), item("ctests", "Tests & marks", "book")] }] : []),
  // New for schools, colleges and coaching (edu.js): only education types ever see this group
  ...(EDU() ? [{ label: "New this week", items: eduItems(SCHOOLISH()).map(([r, label, icon]) => item(r, label, icon)) }] : []),
  // Gaming clubs: station timers, LP bills, bookings (business type "Gaming Club" only)
  ...((modInfo("gaming")?.categories || []).includes(D.biz?.categories?.slug) ? [{ label: "Gaming", items: [item("gboard", "Live board", "grid"), item("gbookings", "Bookings", "clock"), item("gbills", "Bills", "receipt"),
    item("gstock", "Snacks & stock", "box"), item("gmembers", "Memberships", "card"), item("gcash", "Cash & day close", "rupee"), item("greports", "Gaming reports", "chart"), item("gsetup", "Stations & pricing", "cog")] }] : []),
  // Online ordering & delivery (restaurants, cafés, bakeries, cloud kitchens): own website + app, orders feed POS and sales
  ...(modInfo("food_online") && fitsBiz("food_online") && (hasMod("food_online") || /^food-/.test(D.biz?.packages?.slug || "")) ? [{ label: "Online ordering", items: [item("fdorders", "Online orders", "receipt", D.newOnline || ""),
    item("fdstore", "Online store", "store"), item("fdoffers", "Coupons & banners", "tag"), item("fdmoney", "Online sales & payouts", "rupee")] }] : []),
  { label: EDU() ? "Office" : "Daily", items: [item("dashboard", "Dashboard", "dash"), item("customers", EDU() ? "Parents & contacts" : "Customers", "users"), item("feedback", "Reviews & feedback", "star", openComplaints() || ""), item("alerts", "Alerts", "bell", hasMod("campaigns") ? alerts().length || "" : ""),
    ...(fitsBiz("menu") ? [item("pos", "POS & billing", "rupee"), item("waiter", "Waiter app", "users"), item("orders", "Orders", "receipt", hasMod("menu") ? D.newOrders || "" : ""), item("menu", "QR menu", "food"), item("inventory", "Inventory", "box"), item("insights", "Menu insights & combos", "spark")] : []), item("staff", "Staff & attendance", "clock")] },
  ...((D.me?.perms || []).includes("att_qr") && !(D.me?.perms || []).includes("attendance") && D.me?.role === "staff" ? [{ label: "Staff", items: [item("checkin", "Staff check-in QR", "check")] }] : []),
  { label: "Grow", items: [item("loyalty", "Loyalty card & coupons", "card"), item("whatsapp", "WhatsApp", "wa"), item("replies", "Google auto-reply", "star"), item("seo", "Keywords & SEO", "spark")] },
  { label: "Money", items: [item("salary", "Salary", "rupee"), item("accounts", "Accounts & GST", "chart")] },
  { label: "Account", items: [["plan", "Plan & services", "box"], ["profile", "Business profile", "store"], ["team", "Team & logins", "shield"], ["password", "Change password", "shield"], ["signout", "Sign out", "out"]] },
].map((g) => ({ ...g, items: g.items.filter((i) => allowed(i[0]) && !typeHides(i[0]) && relevant(i[0])) })).filter((g) => g.items.length);
// Bought → open; fits this kind of business but not bought → 🔒; switched off by us or not for this kind of business → not shown at all.
function relevant(r) { const k = ROUTE_MOD[r]; if (!k) return true; if (hasMod(k)) return true; return !!modInfo(k) && fitsBiz(k); }
// On when: core module, in the plan, bought as an add-on, or on the free trial (everything unlocked). The database checks the same rule.
const hasMod = (m) => D.biz?.status === "trial" || (D.biz?.lifetime && D.biz?.status === "active") || !!(D.mods || []).find((x) => x.key === m && x.core) || (D.biz?.packages?.modules || []).includes(m) || (D.biz?.addon_modules || []).includes(m);
const modInfo = (k) => (D.mods || []).find((x) => x.key === k);
// Hide features that don't fit this kind of business (e.g. table ordering for a salon). Set per module in modules.categories.
const fitsBiz = (k) => { const m = modInfo(k), slug = D.biz?.categories?.slug; return !m?.categories || !slug || m.categories.includes(slug); };
const route = () => { const h = location.hash.slice(1).split("?")[0], all = ROUTES().flatMap((g) => g.items).map((r) => r[0]); return all.includes(h) ? h : all.includes("fdorders") && /^food-/.test(D.biz?.packages?.slug || "") ? "fdorders" : all.includes("gboard") ? "gboard" : all.includes("cdash") ? "cdash" : all.includes("dashboard") ? "dashboard" : all[0]; };

export async function mount(ctx) {
  C = ctx;
  const m = await q(sb.from("business_members").select("business_id,role,perms").eq("user_id", C.user.id).order("created_at").limit(1));
  if (!m.length) { $("#main").innerHTML = `<div class="auth-wrap"><div class="auth"><h2>No business yet</h2><p>Choose a plan to set up your business.</p><a class="btn primary" href="/#products">See plans</a></div></div>`; return; }
  // A new account that came from a partner's link (?partner=…): attach it to that partner (server checks it's new and unpaid)
  try { const pc = localStorage.getItem("bgp_partner"); if (pc) { await sb.rpc("partner_claim", { p_code: pc }); localStorage.removeItem("bgp_partner"); } } catch {}
  BID = m[0].business_id; D.me = { role: m[0].role, perms: m[0].perms || [] };
  const pre = await q(sb.from("businesses").select("needs_setup,email,reseller_id").eq("id", BID).single()).catch(() => ({}));
  D.RES = !!pre.reseller_id;
  if (pre.needs_setup) return setupForm(m[0].role === "owner");
  let lastRoute = location.hash === "#password" ? "" : location.hash;
  window.addEventListener("hashchange", () => { if (location.hash === "#signout") return C.signOut();
    if (location.hash === "#password") { history.replaceState(null, "", lastRoute || location.pathname); render(); return changePassword(); }
    lastRoute = location.hash; if (location.hash === "#templates") { WA.tab = "templates"; return (location.hash = "#whatsapp"); }
    if (location.hash === "#offers") { LYT = "coupons"; return (location.hash = "#loyalty"); } render(); });
  if (location.hash === "#templates") { WA.tab = "templates"; location.hash = "#whatsapp"; }
  if (location.hash === "#offers") { LYT = "coupons"; history.replaceState(null, "", "#loyalty"); }
  if (location.hash === "#password") { history.replaceState(null, "", location.pathname); setTimeout(changePassword, 300); }
  await loadAll(); render(); mountAssistant();
  if (hasMod("food_online")) {
    const ftick = async () => { if (route() === "fdorders") return; try { const { count } = await sb.from("orders").select("id", { count: "exact", head: true }).eq("business_id", BID).eq("source", "online").eq("status", "new");
      if ((count || 0) !== (D.newOnline || 0)) { D.newOnline = count || 0; nav(); } } catch {} };
    ftick(); setInterval(ftick, 20000);
  }
  if (hasMod("menu")) {
    const tick = async () => { if (route() === "orders") return; try { const n = await newOrderCount(BID); if (n !== (D.newOrders || 0)) { D.newOrders = n; nav(); } } catch {} };
    tick(); setInterval(tick, 30000);
  }
}

// Owner/admin changes their own password (checks the current one first when the login has an email)
function changePassword() {
  const email = C.user?.email || "";
  const m = openModal(`<div class="modal-head"><h2>🔑 Change password</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="cp"><p class="muted small" style="margin-top:-4px">For <b>${esc(email || C.user?.phone || "this login")}</b>. Staff passwords are changed from Team &amp; logins.</p>
      ${email ? `<div class="field"><label for="cp0">Current password</label><input id="cp0" type="password" required autocomplete="current-password"></div>` : ""}
      <div class="field"><label for="cp1">New password (8+ characters)</label><input id="cp1" type="password" minlength="8" required autocomplete="new-password"></div>
      <div class="field"><label for="cp2">New password again</label><input id="cp2" type="password" minlength="8" required autocomplete="new-password"></div>
      <label class="small" style="display:inline-flex;gap:6px;align-items:center;margin-top:4px;cursor:pointer"><input type="checkbox" id="cp-show" style="width:auto;margin:0"> Show passwords</label>
      <p class="err" id="cp-err"></p>
      <div class="modal-foot"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" id="cp-go">Save new password</button></div></form>`);
  const err = (t) => ($("#cp-err", m).textContent = t);
  $("#cp-show", m).onchange = (e) => m.querySelectorAll("input[type=password],input[data-pw]").forEach((i) => { i.dataset.pw = 1; i.type = e.target.checked ? "text" : "password"; });
  $("#cp", m).onsubmit = async (e) => {
    e.preventDefault(); err("");
    const a = $("#cp1", m).value, b = $("#cp2", m).value, btn = $("#cp-go", m);
    if (a.length < 8) return err("Use at least 8 characters.");
    if (a !== b) return err("The two new passwords don't match.");
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      if (email) {
        if ($("#cp0", m).value === a) throw new Error("The new password is the same as the current one.");
        const { error } = await sb.auth.signInWithPassword({ email, password: $("#cp0", m).value });
        if (error) throw new Error("The current password is wrong.");
      }
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) throw new Error(friendly(error));
      closeModal(); toast("Password changed. Use the new one next time you sign in.");
    } catch (x) { err(x.message); btn.disabled = false; btn.textContent = "Save new password"; }
  };
}

// First sign-in for an account Branditude created: collect the business details
async function setupForm(isOwner) {
  if (!isOwner) { $("#main").innerHTML = `<div class="auth-wrap"><div class="auth"><h2>Almost ready</h2><p>The owner needs to finish setting up this business. Try again after they sign in.</p><button class="btn" id="su-out">Sign out</button></div></div>`; $("#su-out").onclick = C.signOut; return; }
  const cats = await q(sb.from("categories").select("id,name").eq("active", true).order("sort")).catch(() => []);
  $("#main").innerHTML = `<div class="auth-wrap"><form class="auth" id="su-f" style="max-width:460px">
    <h2>Welcome! Tell us about your business</h2>
    <p class="muted small">Sorry for the mix-up at sign-up. Your account is ready; add these details once to open your dashboard.</p>
    <div class="field"><label for="su-name">Business name</label><input id="su-name" required autocomplete="organization"></div>
    <div class="field"><label for="su-cat">Type of business</label><select id="su-cat" required><option value="">Choose…</option>${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></div>
    <div class="field"><label for="su-contact">Your name</label><input id="su-contact" autocomplete="name" value="${esc(C.profile?.full_name || "")}"></div>
    <div class="field"><label for="su-phone">Business phone (WhatsApp)</label>${phoneInput("su-phone", { cc: "91", required: true })}</div>
    <div class="field"><label for="su-city">City</label><input id="su-city" autocomplete="address-level2"></div>
    <div class="field"><label for="su-addr">Address</label><textarea id="su-addr" rows="2" autocomplete="street-address"></textarea></div>
    <p class="err" id="su-err" role="alert"></p>
    <button class="btn primary" type="submit" style="width:100%;justify-content:center">Open my dashboard</button>
    <button class="btn ghost sm" type="button" id="su-out" style="margin-top:8px">Sign out</button></form></div>`;
  $("#su-out").onclick = C.signOut;
  $("#su-f").onsubmit = async (e) => {
    e.preventDefault(); const btn = e.submitter; const phone = readPhone("su-phone");
    if (!phoneOk(phone)) { $("#su-err").textContent = "Enter a valid phone number"; return; }
    btn.disabled = true; $("#su-err").textContent = "";
    try { await q(sb.rpc("finish_business_setup", { p_business: BID, p: { name: $("#su-name").value, category_id: $("#su-cat").value, contact_name: $("#su-contact").value, phone, city: $("#su-city").value, address: $("#su-addr").value } }));
      location.hash = "#profile"; location.reload(); }
    catch (err) { $("#su-err").textContent = err.message; btn.disabled = false; }
  };
}

// Shops sold by a reseller never load a Branditude price: no price columns, no price tables (the database refuses them too).
const BIZ_RES_COLS = "id,slug,name,category_id,owner_id,phone,email,city,address,country_code,google_review_link,review_template,package_id,billing,status,subscription_ends,wa_enabled,wa_phone_number_id,created_at,gbp_reply_mode,addon_modules,locality,description,services,agent_id,referred_at,lifetime,needs_setup,table_limit,early_access,is_demo,logo_url,socials,reseller_id";
async function getBiz() {
  if (!D.RES) return q(sb.from("businesses").select("*, categories(id,name,icon,slug), packages(*)").eq("id", BID).single());
  const [b, pk, r] = await Promise.all([q(sb.from("businesses").select(BIZ_RES_COLS + ", categories(id,name,icon,slug)").eq("id", BID).single()),
    q(sb.rpc("my_plan", { p_business: BID })).catch(() => null), q(sb.rpc("reseller_contact", { p_business: BID })).catch(() => null)]);
  D.reseller = r || D.reseller || null; b.packages = pk; return b;
}
async function loadAll() {
  const since = new Date(Date.now() - 60 * 864e5).toISOString();
  const [biz, customers, coupons, feedback, reminders, visits, prog, rewards, wallet, settings] = await Promise.all([
    getBiz(),
    q(sb.from("customers").select("*").eq("business_id", BID).order("last_visit", { ascending: false, nullsFirst: false }).limit(5000)),
    q(sb.from("coupons").select("*").eq("business_id", BID).order("created_at", { ascending: false })),
    q(sb.from("feedback").select("*").eq("business_id", BID).order("created_at", { ascending: false }).limit(500)),
    q(sb.from("reminders").select("*").eq("business_id", BID).order("due")),
    q(sb.from("visits").select("*").eq("business_id", BID).gte("created_at", since).order("created_at", { ascending: false })),
    q(sb.from("loyalty_programs").select("*").eq("business_id", BID).maybeSingle()),
    q(sb.from("loyalty_rewards").select("*").eq("business_id", BID).order("visit_no")),
    q(sb.from("wa_wallets").select("balance,utility_balance").eq("business_id", BID).maybeSingle()),
    q(sb.from("settings").select("key,value").in("key", D.RES ? ["gst"] : ["payment", "whatsapp", "agency", "gst", "razorpay"])),
  ]);
  D.partner = await q(sb.rpc("my_partner", { p_business: BID })).catch(() => null);
  D.mods = D.RES ? await q(sb.rpc("my_modules")).catch(() => []) : await q(sb.from("modules").select("*").eq("active", true).order("sort")).catch(() => []);
  D.payWaiting = D.RES ? false : (await q(sb.from("payments").select("id").eq("business_id", BID).eq("kind", "subscription").eq("status", "pending").not("utr", "is", null).limit(1))).length > 0;
  Object.assign(D, { biz, customers, coupons, feedback, reminders, visits, prog: prog || { enabled: false, name: "Loyalty card", stamps: 10, theme: "saffron" }, rewards, wallet: wallet?.balance ?? 0, walletU: wallet?.utility_balance ?? 0 });
  D.settings = Object.fromEntries(settings.map((s) => [s.key, s.value]));
  await loadRhythm();
}
// Each regular's recent visit days (3+ visits), used to spot people who broke their usual pattern
async function loadRhythm() { D.rhythm = {}; try { (await q(sb.rpc("customer_rhythm", { p_business: BID }))).forEach((r) => (D.rhythm[r.c] = rhythmOf(r.d))); } catch {} }
async function reload(...keys) {
  const map = {
    biz: async () => (D.biz = await getBiz()),
    customers: async () => (D.customers = await q(sb.from("customers").select("*").eq("business_id", BID).order("last_visit", { ascending: false, nullsFirst: false }).limit(5000))),
    coupons: async () => (D.coupons = await q(sb.from("coupons").select("*").eq("business_id", BID).order("created_at", { ascending: false }))),
    feedback: async () => (D.feedback = await q(sb.from("feedback").select("*").eq("business_id", BID).order("created_at", { ascending: false }).limit(500))),
    reminders: async () => (D.reminders = await q(sb.from("reminders").select("*").eq("business_id", BID).order("due"))),
    rhythm: loadRhythm,
    visits: async () => (D.visits = await q(sb.from("visits").select("*").eq("business_id", BID).gte("created_at", new Date(Date.now() - 60 * 864e5).toISOString()).order("created_at", { ascending: false }))),
    loyalty: async () => { D.menuCats = await q(sb.from("menu_categories").select("id,name,sort").eq("business_id", BID).order("sort")).catch(() => []); D.prog = (await q(sb.from("loyalty_programs").select("*").eq("business_id", BID).maybeSingle())) || { enabled: false, name: "Loyalty card", stamps: 10, theme: "saffron" }; D.rewards = await q(sb.from("loyalty_rewards").select("*").eq("business_id", BID).order("visit_no")); },
    wallet: async () => { const w = await q(sb.from("wa_wallets").select("balance,utility_balance").eq("business_id", BID).maybeSingle()); D.wallet = w?.balance ?? 0; D.walletU = w?.utility_balance ?? 0; },
  };
  await Promise.all(keys.map((k) => map[k]()));
}

/* ---------- digital loyalty card link ---------- */
const cardUrl = (c) => new URL("c.html?t=" + c.card_token, location.href).href;
const cardMsg = (c) => `Hi ${(c.name || "there").split(" ")[0]}, here's your ${D.prog?.name || "loyalty card"} from ${D.biz.name}: ${cardUrl(c)}\nSave it on your phone and show the QR at the counter on every visit to collect stamps and rewards.`;
const waLink = (c) => `https://wa.me/${String(c.phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(cardMsg(c))}`;
// Email the card: on phones the mail app (mailto:); on laptops Gmail's compose window, since most laptops have no mail app set up for mailto: links
const mailSubject = () => `Your ${D.prog?.name || "loyalty card"} from ${D.biz.name}`;
const onPhone = () => /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
const mailLink = (c) => onPhone() ? `mailto:${encodeURIComponent(c.email || "")}?subject=${encodeURIComponent(mailSubject())}&body=${encodeURIComponent(cardMsg(c))}`
  : `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(c.email || "")}&su=${encodeURIComponent(mailSubject())}&body=${encodeURIComponent(cardMsg(c))}`;
// Manual sending: one press copies the full message and opens WhatsApp (app on phones, WhatsApp Web on laptops) or a new mail, filled in.
const waOpenLink = (c) => { const n = String(c.phone || "").replace(/\D/g, ""), t = encodeURIComponent(cardMsg(c)); return onPhone() ? `https://wa.me/${n}?text=${t}` : `https://web.whatsapp.com/send?phone=${n}&text=${t}`; };
const sendCardBtns = (c) => `${String(c.phone || "").replace(/\D/g, "").length >= 10 ? `<a class="btn sm wa" href="${esc(waOpenLink(c))}" target="_blank" rel="noopener" data-a="copy-open" data-id="${c.id}">${ico("wa")} Copy and open WhatsApp</a>` : `<span class="btn sm" aria-disabled="true" title="Add their mobile number first">${ico("wa")} No mobile number</span>`}<a class="btn sm" href="${esc(mailLink(c))}"${onPhone() ? "" : ' target="_blank" rel="noopener"'} data-a="copy-open" data-id="${c.id}">✉️ Copy and open mail${c.email ? "" : " (type their address)"}</a><button class="btn sm ghost" data-a="card-copy" data-id="${c.id}">${ico("copy")} Copy link</button>`;
async function startScan() {
  const tok = await scanCard();
  if (!tok) return;
  try {
    const c = await q(sb.rpc("card_lookup", { p_business: BID, p_token: tok }));
    if (!c) { toast("This card isn't from your business", "error"); return; }
    visitModal({ phone: c.phone, name: c.name, scanned: c });
  } catch (e) { toast(e.message, "error"); }
}

/* ---------- derived ---------- */
const reviewLink = () => (D.biz.google_review_link || "").trim();
const fill = (tpl, c) => String(tpl || "").replace(/\{(\w+)\}/g, (m, k) => ({ name: (c?.name || "there").split(" ")[0], business: D.biz.name, review_link: reviewLink() || "[add your Google review link]" }[k] ?? m));
const openComplaints = () => (D.feedback || []).filter((f) => f.status === "open").length;
const loyOn = () => !!D.prog?.enabled;
const ptsOn = () => !!D.prog?.points_enabled;
/* Visit pattern: "every Sunday" (60%+ of recent visits on one weekday, about weekly) or "about every N days".
   missed = how many of their usual visits have gone by since the last one. 2+ missed = lapsed, 1 = missed once. */
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function rhythmOf(days) {
  const dt = (days || []).map((d) => new Date(d + "T00:00:00")).sort((a, b) => b - a); if (dt.length < 3) return null;
  const today = new Date(todayISO() + "T00:00:00"), since = Math.round((today - dt[0]) / 864e5);
  const recent = dt.slice(0, 12), gaps = recent.slice(0, -1).map((d, i) => Math.round((d - recent[i + 1]) / 864e5)).sort((a, b) => a - b);
  const med = gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2;
  const cnt = Array(7).fill(0); recent.forEach((d) => cnt[d.getDay()]++); const wd = cnt.indexOf(Math.max(...cnt));
  if (cnt[wd] >= 3 && cnt[wd] / recent.length >= 0.6 && med <= 10) {
    let missed = 0; const d = new Date(dt[0]); for (;;) { d.setDate(d.getDate() + 1); if (d >= today) break; if (d.getDay() === wd) missed++; }
    return { wd, every: 7, since, missed, label: `Usually every ${DAYS[wd]}`, unit: DAYS[wd] + (missed === 1 ? "" : "s") };
  }
  if (!(med >= 1 && med <= 60)) return null;
  const every = Math.max(1, Math.round(med)), missed = Math.floor(since / every);
  return { every, since, missed, label: every >= 6 && every <= 8 ? "Usually every week" : every === 1 ? "Usually daily" : `Usually every ${every} days`, unit: every >= 6 && every <= 8 ? (missed === 1 ? "week" : "weeks") : missed === 1 ? "usual visit" : "usual visits" };
}
const rhy = (c) => D.rhythm?.[c.id] || null;
const isLapsed = (c) => { const r = rhy(c); return !!r && r.missed >= 2; };
const isSlipping = (c) => { const r = rhy(c); return !!r && r.missed === 1; };
const rhyText = (r) => (r ? `${r.label}${r.missed ? ` · missed ${r.missed} ${r.unit}` : " · on track"}` : "");
const missMsg = (c) => `Hi ${(c.name || "").split(" ")[0] || "there"}, we've missed you at ${D.biz.name}! It's been a while since your last visit. Come by this week, we'd love to see you again.`;
const missLink = (c) => `https://wa.me/${String(c.phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(missMsg(c))}`;
const missBtn = (c, label = "Message") => waBtn(label, `data-a="wa-one" data-id="${c.id}" data-tpl="we_miss_you"`) || `<a class="btn sm wa" href="${esc(missLink(c))}" target="_blank" rel="noopener">${ico("wa")} ${label}</a>`;
const byLapse = (a, b) => rhy(a).missed - rhy(b).missed || (b.visits || 0) - (a.visits || 0);
function segments() {
  const c = D.customers || [];
  return { all: ["All customers", c], lapsedreg: ["Lapsed regulars (broke their usual pattern)", c.filter(isLapsed).sort(byLapse)], slipping: ["Missed their usual visit once", c.filter(isSlipping).sort(byLapse)], birthday: ["Birthday in next 30 days", c.filter((x) => daysToBirthday(x.birthday) <= 30)], recent: ["Visited in the last 30 days", c.filter((x) => x.last_visit && daysSince(x.last_visit) < 30)], inactive: ["Not visited in 30+ days", c.filter((x) => daysSince(x.last_visit) >= 30)], lapsed60: ["Not visited in 60+ days", c.filter((x) => daysSince(x.last_visit) >= 60)],
    noreview: ["Haven't reviewed yet", c.filter((x) => x.review_status !== "reviewed")], newbies: ["New (1 visit)", c.filter((x) => (x.visits || 0) <= 1)], loyal: ["Regulars (5+ visits)", c.filter((x) => (x.visits || 0) >= 5)],
    holders: ["Loyalty card holders", c.filter((x) => (x.stamps || 0) > 0 || x.cards_completed)], nearreward: ["One visit from final reward", c.filter((x) => loyOn() && (x.stamps || 0) === D.prog.stamps - 1)] };
}
const allTags = () => [...new Set((D.customers || []).flatMap((c) => c.tags || []))].filter((t) => t !== "New").sort();
const GROUP_IDEAS = ["VIP", "Regular", "Corporate", "Family", "Students"];
const groupOptions = (extra = []) => [...new Set([...allTags(), ...GROUP_IDEAS, ...extra])].map((g) => [g, g]);
const audience = (key) => (key?.startsWith("tag:") ? D.customers.filter((c) => (c.tags || []).includes(key.slice(4))) : (segments()[key] || [, []])[1]);
function couponStatus(k) {
  if (!k.active) return ["Paused", ""]; if (k.expiry && k.expiry < todayISO()) return ["Expired", "bad"];
  if (k.usage_limit && k.used >= k.usage_limit) return ["Used up", "warn"]; if (k.expiry && (new Date(k.expiry) - new Date()) / 864e5 < 7) return ["Ending soon", "warn"]; return ["Active", "good"];
}
const couponDeal = (k) => (k.type === "percent" ? `${+k.value}% off${+k.max_discount ? ` (up to ${inr(k.max_discount)})` : ""}` : `${inr(k.value)} off`);
function alerts() {
  if (!D.customers) return [];
  const out = [];
  if (D.biz.status === "pending_payment" && !D.payWaiting) out.push({ sev: "warn", kind: "pay", title: "Complete your payment to activate your plan", sub: D.RES ? resSub() : "Your account is waiting for payment" });
  if (D.biz.status === "trial" && !D.payWaiting) { const l = trialLeft(); if (!trialOpen()) out.push({ sev: "bad", kind: "pay", title: "Your free trial has ended", sub: D.RES ? resSub() : "Pay for your plan to keep using the app" }); else if (l <= 1) out.push({ sev: "warn", kind: "pay", title: l <= 0 ? "Your free trial ends today" : "Your free trial ends tomorrow", sub: D.RES ? resSub() : "Pay now so nothing stops" }); }
  if (D.biz.status === "active" && planLeft() !== null && planLeft() <= 3) out.push({ sev: planLeft() < 0 ? "bad" : "warn", kind: "pay", title: planLeft() < 0 ? "Your plan has ended: renew to avoid a pause" : `Your plan ends ${planLeft() === 0 ? "today" : planLeft() === 1 ? "tomorrow" : "in " + planLeft() + " days"}`, sub: D.RES ? resSub() : "Renew now so nothing stops" });
  D.feedback.filter((f) => f.status === "open").forEach((f) => out.push({ sev: "bad", kind: "feedback", f, title: `Unhappy customer: ${f.name || "Walk-in"} rated ${f.rating}★`, sub: [(f.tags || []).join(", "), f.text].filter(Boolean).join(" · ") || "No details given" }));
  D.customers.forEach((c) => {
    const b = daysToBirthday(c.birthday); if (b <= 7) out.push({ sev: b === 0 ? "bad" : "warn", kind: "birthday", c, title: b === 0 ? `${c.name}'s birthday is today` : `${c.name}'s birthday in ${b} day${b > 1 ? "s" : ""}`, sub: "Send a birthday offer" });
    if (c.review_status === "requested" && daysSince(c.review_requested_at) >= 3) out.push({ sev: "info", kind: "followup", c, title: `Follow up on ${c.name}'s review`, sub: `Asked ${ago(c.review_requested_at)}` });
    const r = rhy(c);
    if (r && r.missed >= 2 && r.missed <= 6) out.push({ sev: "warn", kind: "winback", c, title: `${c.name} has missed ${r.missed} ${r.unit}`, sub: `${r.label} · last came ${ago(c.last_visit)} · ${c.visits} visits` });
    else if (!(r && r.missed > 6) && daysSince(c.last_visit) >= 45 && (c.visits || 0) >= 2 && !r) out.push({ sev: "warn", kind: "winback", c, title: `${c.name} hasn't visited in ${daysSince(c.last_visit)} days`, sub: `${c.visits} past visits · ${inr(c.spend)} lifetime` });
    if (loyOn() && (c.stamps || 0) === D.prog.stamps - 1 && daysSince(c.last_visit) >= 7) out.push({ sev: "info", kind: "nearreward", c, title: `${c.name} is one visit from the final reward`, sub: `Last visit ${ago(c.last_visit)}` });
  });
  D.coupons.forEach((k) => { if (couponStatus(k)[0] === "Ending soon") out.push({ sev: "warn", kind: "coupon", k, title: `${k.code} expires ${fmtShort(k.expiry)}`, sub: `${k.used} used so far` }); });
  D.reminders.filter((r) => !r.done && r.due && r.due <= todayISO()).forEach((r) => out.push({ sev: "bad", kind: "reminder", r, title: r.text, sub: r.due < todayISO() ? "Overdue since " + fmtShort(r.due) : "Due today" }));
  const o = { bad: 0, warn: 1, info: 2 }; return out.sort((a, b) => o[a.sev] - o[b.sev]);
}

/* ---------- render ---------- */
function nav() {
  const g = ROUTES(), has = (k) => g.some((x) => x.items.some((i) => i[0] === k));
  $("#nav").innerHTML = shell({ brandSub: "Growth Plan", groups: g, current: route(),
    mobile: has("cdash") ? { primary: ["cdash", "cstudents", SCHOOLISH() ? "cfees" : "catt"].filter(has), short: { cdash: "Today", cstudents: "Students", cfees: "Fees", catt: "Attendance" }, action: null }
      : has("gboard") ? { primary: ["gboard", "gbills", "customers"].filter(has), short: { gboard: "Board", gbills: "Bills", customers: "Customers" }, action: null }
      : { primary: ["dashboard", "customers", "feedback"].filter(has), short: { dashboard: "Home", feedback: "Reviews", customers: "Customers" }, action: can("customers") && canWrite() ? { a: "visit", label: "Log visit", icon: "plus" } : null },
    footer: `<div class="who-box"><b>${esc(D.biz.name)}</b><span>${esc(D.biz.packages?.name || "")} plan · ${esc(D.biz.status.replace("_", " "))}</span></div>` });
}
let pendingRender = false;
let lastRoute = "";
function render() {
  nav(); const r = route(), m = $("#main");
  if (!r) { m.innerHTML = `<div class="card empty" style="margin-top:40px">Your login doesn't have access to anything yet. Ask the owner to give you access under Team &amp; logins.</div>`; return; }
  const lock = ROUTE_MOD[r] && !hasMod(ROUTE_MOD[r]);
  m.innerHTML = banner() + (lock ? lockedView(ROUTE_MOD[r]) : VIEWS[r]()); !lock && after[r] && after[r](); m.scrollTop = 0;
  if (r !== lastRoute) { m.classList.remove("route-in"); void m.offsetWidth; m.classList.add("route-in"); lastRoute = r; }
}
function softRender() { const a = document.activeElement; if (a && $("#main").contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) { pendingRender = true; nav(); return; } render(); }
document.addEventListener("focusout", () => { if (pendingRender) setTimeout(() => { const a = document.activeElement; if (a && $("#main").contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return; pendingRender = false; render(); }); });
function planPriceText() { const pk = D.biz.packages; if (!pk) return ""; const y = D.biz.billing === "yearly", v = (y ? pk.yearly_price : pk.monthly_price) * (1 - (+pk.discount_percent || 0) / 100);
  return `${inr(v)}/${y ? "year" : "month"}${plusGst()}`; }
const payPlanBtn = (label, primary = true) => `<button class="btn ${primary ? "primary" : ""}" data-a="pay-plan">${label}</button>`;
// One tap: pay for the plan the business is on (reuses an unfinished checkout for the same plan)
async function payPlan() {
  const pk = D.biz.packages; if (!pk) { location.hash = "#plan"; return; }
  const bill = D.biz.billing || "monthly";
  const ex = (await q(sb.from("payments").select("id,meta,created_at").eq("business_id", BID).eq("kind", "subscription").eq("status", "pending")))
    .find((p) => p.meta?.package_id === pk.id && (p.meta?.billing || "monthly") === bill && daysSince(p.created_at) < 7);
  if (ex) return payModal(ex.id);
  return order("subscription", pk.id, bill);
}
// "Connect to your reseller" in place of every price, plan or upgrade for reseller shops
const resPhone = () => String(D.reseller?.phone || "").replace(/\D/g, "");
const resWa = (txt) => `https://wa.me/${resPhone()}?text=${encodeURIComponent(txt || `Hi ${D.reseller?.name || ""}, this is ${D.biz?.name || ""}. `)}`;
const resBtns = (txt) => D.reseller ? `<a class="btn sm wa" href="${esc(resWa(txt))}" target="_blank" rel="noopener">${ico("wa")} WhatsApp ${esc(D.reseller.name)}</a><a class="btn sm" href="tel:+${esc(resPhone())}">📞 ${esc(prettyPhone(resPhone()))}</a>` : "";
const resSub = () => `Connect to your reseller${D.reseller ? `, ${D.reseller.name} (${prettyPhone(resPhone())})` : ""}`;
const resLine = () => D.reseller ? `Connect to your reseller, <b>${esc(D.reseller.name)}</b> (${esc(prettyPhone(resPhone()))}).` : "Connect to your reseller.";
const resCard = (title, txt, ask) => `<div class="card res-card"><h2>${title}</h2><p class="muted">${txt} ${resLine()}</p><div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">${resBtns(ask)}</div></div>`;
function resModal(what) {
  openModal(`<div class="modal-head"><h2>Connect to your reseller</h2><button class="btn ghost sm" data-close>Close</button></div><p>${esc(what || "For plans, add-ons and WhatsApp credits")}, ${D.reseller ? `contact <b>${esc(D.reseller.name)}</b> on ${esc(prettyPhone(resPhone()))}.` : "contact your reseller."}</p>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">${resBtns(`Hi ${D.reseller?.name || ""}, this is ${D.biz?.name || ""}. ${what || ""}`)}</div>`);
}
function resBanner() {
  const bad = ' style="border-color:var(--bad);background:var(--bad-soft)"', b = D.biz, l = planLeft(), box = (txt, red) => `<div class="banner"${red ? bad : ""}><p>${txt} ${resLine()}</p>${resBtns()}</div>`;
  if (b.lifetime) return "";
  if (b.status === "trial") { const left = trialLeft(); return trialOpen() ? box(`<b>Free trial: ${left <= 0 ? "last day today" : `${left} day${left === 1 ? "" : "s"} left`}</b> (until ${fmtDate(b.subscription_ends)}). To keep going after the trial:`, left <= 1)
    : box("<b>Your free trial has ended.</b> Your customers and data are safe. To continue:", true); }
  if (b.status === "pending_payment") return box("<b>Your plan isn't active yet.</b> To switch it on:");
  if (b.status === "cancelled") return box("<b>Your plan is cancelled.</b> To start again:", true);
  if (b.status === "paused" || (b.status === "active" && l !== null && l < -GRACE)) return box(`<b>Your account is paused${b.subscription_ends ? ` (plan ended ${fmtDate(b.subscription_ends)})` : ""}.</b> Your customers and data are safe. To renew:`, true);
  if (b.status === "active" && l !== null && l < 0) return box(`<b>Your plan ended on ${fmtDate(b.subscription_ends)}.</b> It keeps working for ${GRACE + l + 1 > 1 ? `${GRACE + l + 1} more days` : "today only"}, then pauses. To renew:`, true);
  if (b.status === "active" && l !== null && l <= 7 && (l <= 3 || ["dashboard", "plan"].includes(route()))) return box(`<b>Your plan ${l === 0 ? "ends today" : l === 1 ? "ends tomorrow" : `ends on ${fmtDate(b.subscription_ends)} (${l} days)`}.</b> To renew:`);
  return "";
}
function banner() {
  if (D.RES) return resBanner();
  if (D.biz?.lifetime) return "";
  const bad = ' style="border-color:var(--bad);background:var(--bad-soft)"', pk = D.biz.packages, plan = pk ? `${esc(pk.name)} plan` : "your plan";
  if (D.biz.status === "trial") {
    const left = trialLeft();
    if (D.payWaiting) return `<div class="banner"><p><b>Thanks, we've got your payment details.</b> Your account stays open while Branditude confirms the payment.</p></div>`;
    if (trialOpen()) return `<div class="banner"${left <= 1 ? bad : ""}><p><b>Free trial: ${left <= 0 ? "last day today" : `${left} day${left === 1 ? "" : "s"} left`}</b> (until ${fmtDate(D.biz.subscription_ends)}). Everything is unlocked. Continue with the ${plan} for ${planPriceText()} and nothing stops.</p>${payPlanBtn("Continue: pay " + planPriceText().replace(plusGst(), ""))}<a class="btn ghost sm" href="#plan">Other plans</a></div>`;
    return `<div class="banner"${bad}><p><b>Your free trial has ended.</b> Your customers and data are safe. Pay for the ${plan} to keep logging visits and sending offers.</p>${payPlanBtn("Pay " + planPriceText().replace(plusGst(), ""))}<a class="btn ghost sm" href="#plan">Other plans</a></div>`;
  }
  if (D.biz.status === "pending_payment" && D.payWaiting) return `<div class="banner"><p><b>Thanks, we've got your payment details.</b> You can use everything while Branditude confirms the payment.</p></div>`;
  if (D.biz.status === "pending_payment") return `<div class="banner"><p><b>Your plan isn't active yet.</b> You can set things up now. It switches on as soon as you pay.</p>${payPlanBtn("Pay " + planPriceText().replace(plusGst(), ""))}</div>`;
  if (D.biz.status === "cancelled") return `<div class="banner"${bad}><p><b>Your plan is cancelled.</b> Choose a plan to start again.</p><a class="btn" href="#plan">See plans</a></div>`;
  const l = planLeft();
  if (D.biz.status === "paused" || (D.biz.status === "active" && l !== null && l < -GRACE)) return `<div class="banner"${bad}><p><b>Your account is paused${D.biz.subscription_ends ? ` (plan ended ${fmtDate(D.biz.subscription_ends)})` : ""}.</b> Your customers and data are safe; you can look but not make changes. Renew to switch everything back on.</p>${payPlanBtn("Renew: pay " + planPriceText().replace(plusGst(), ""))}<a class="btn ghost sm" href="#plan">Other plans</a></div>`;
  if (D.biz.status === "active" && l !== null && l < 0) return `<div class="banner"${bad}><p><b>Your plan ended on ${fmtDate(D.biz.subscription_ends)}.</b> It keeps working for ${GRACE + l + 1 > 1 ? `${GRACE + l + 1} more days` : "today only"}, then pauses. Renew now to keep reviews, loyalty and offers running.</p>${payPlanBtn("Renew: pay " + planPriceText().replace(plusGst(), ""))}</div>`;
  if (D.biz.status === "active" && l !== null && l <= 7 && (l <= 3 || ["dashboard", "plan"].includes(route()))) return `<div class="banner"><p><b>Your plan ${l === 0 ? "ends today" : l === 1 ? "ends tomorrow" : `ends on ${fmtDate(D.biz.subscription_ends)} (${l} days)`}.</b> Renew now and the new period starts when this one ends, so you lose nothing.</p>${payPlanBtn("Renew: pay " + planPriceText().replace(plusGst(), ""))}</div>`;
  return "";
}
const head = (t, p, actions = "") => `<div class="page-head"><div><h1>${t}</h1>${p ? `<p>${p}</p>` : ""}</div><div class="row">${actions}</div></div>`;
const kpi = (label, value, sub = "") => `<div class="card kpi"><div class="label">${label}</div><div class="value num">${value}</div><div class="sub">${sub}</div></div>`;
const waBtn = (label, attrs, cls = "sm") => (waOn() ? `<button class="btn ${cls} wa" ${attrs}>${ico("wa")} ${label}</button>` : "");
const after = {};
const VIEWS = {};

/* ---------- Dashboard ---------- */
VIEWS.dashboard = () => {
  const v = D.visits, c = D.customers;
  const v30 = v.filter((x) => daysSince(x.created_at) < 30), rev = v30.reduce((a, x) => a + +x.net, 0), prev = v.filter((x) => daysSince(x.created_at) >= 30).reduce((a, x) => a + +x.net, 0);
  const delta = prev ? Math.round(((rev - prev) / prev) * 100) : null, repeat = c.length ? Math.round((c.filter((x) => x.visits > 1).length / c.length) * 100) : 0;
  const reviewed = c.filter((x) => x.review_status === "reviewed").length, asked = c.filter((x) => x.review_status !== "none").length;
  const days = [...Array(14)].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (13 - i)); const e = new Date(d.getTime() + 864e5);
    return { label: i === 13 ? "Today" : fmtShort(d), value: v.filter((x) => { const t = new Date(x.created_at); return t >= d && t < e; }).reduce((a, x) => a + +x.net, 0) }; });
  const setup = [["Add your Google review link", !!reviewLink(), "#profile"], ["Log your first visit", v.length > 0, "#dashboard"], ["Set up your loyalty card", D.rewards.length > 0, "#loyalty"], ["Create a coupon", D.coupons.length > 0, "#offers"], ["Print your feedback QR code", false, "#feedback"]];
  const al = alerts().slice(0, 5);
  return head(`Hello, ${esc(D.biz.name)}`, "Log every visit. It builds your customer list, stamps loyalty cards and brings in reviews.", `<button class="btn primary" data-a="visit" ${canWrite() ? "" : "disabled"}>${ico("plus")} Log a visit</button><button class="btn" data-a="scan" ${canWrite() ? "" : "disabled"}>${ico("grid")} Scan card</button><button class="btn" data-a="kiosk">${ico("smile")} Feedback screen</button>`) + `
  <div class="grid g4">${kpi("Revenue logged · 30 days", inr(rev), delta === null ? `${v30.length} visits` : `<span class="pill ${delta >= 0 ? "good" : "bad"}">${delta >= 0 ? "▲" : "▼"} ${Math.abs(delta)}%</span> vs previous 30 days`)}
    ${kpi("Customers", nfmt(c.length), `${repeat}% come back`)}${(() => { const f30 = (D.feedback || []).filter((f) => daysSince(f.created_at) < 30); return kpi("Average rating · 30 days", f30.length ? (f30.reduce((a, f) => a + f.rating, 0) / f30.length).toFixed(1) + " ★" : "–", f30.length ? `${f30.length} ratings · ${f30.filter((f) => f.rating <= 3).length} need attention` : "Use the feedback screen"); })()}
    ${kpi("Loyalty rewards · 30 days", v30.filter((x) => x.loyalty_reward).length, inr(v30.reduce((a, x) => a + +x.discount, 0)) + " discounts given")}</div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><div class="card-head"><h2>Daily revenue, last 14 days</h2></div>${barChart(days)}</div>
    <div class="card"><div class="card-head"><h2>Needs your attention</h2><a class="btn sm ghost" href="#alerts">See all</a></div>${al.length ? `<div class="list">${al.map(alertRow).join("")}</div>` : `<div class="empty">All clear.</div>`}</div>
  </div>
  ${setup.some((s) => !s[1]) ? `<div class="card" style="margin-top:16px"><div class="card-head"><h2>Get set up</h2><span class="pill acc">${setup.filter((s) => s[1]).length} of ${setup.length}</span></div><div class="steps">${setup.map((s, i) => `<a class="step ${s[1] ? "done" : ""}" href="${s[2]}" style="text-decoration:none;color:inherit"><div class="dot">${s[1] ? "✓" : i + 1}</div><span>${s[0]}</span></a>`).join("")}</div></div>` : ""}`;
};
function alertRow(a) {
  let act = "";
  if (a.kind === "feedback") act = `<a class="btn sm" href="#feedback">Respond</a>`;
  else if (a.kind === "pay") act = `<button class="btn sm primary" data-a="pay-plan">${D.RES ? "Contact reseller" : "Pay"}</button>`;
  else if (a.kind === "followup") act = `<button class="btn sm" data-a="mark-reviewed" data-id="${a.c.id}">Mark reviewed</button>`;
  else if (a.kind === "reminder") act = `<button class="btn sm" data-a="rem-done" data-id="${a.r.id}">Done</button>`;
  else if (a.kind === "coupon") act = waBtn("Remind", `data-a="wa-compose" data-aud="all"`);
  else if (a.c) act = waBtn(a.kind === "birthday" ? "Wish" : a.kind === "nearreward" ? "Send card" : "Invite back", `data-a="wa-one" data-id="${a.c.id}" data-tpl="${a.kind === "birthday" ? "birthday_wish" : a.kind === "nearreward" ? "loyalty_update" : "we_miss_you"}"`) || `<button class="btn sm" data-a="card" data-id="${a.c.id}">View</button>`;
  return `<div class="item"><div class="stripe ${a.sev}"></div><div class="grow"><b>${esc(a.title)}</b><span class="muted small">${esc(a.sub)}</span></div>${act}</div>`;
}

/* ---------- Customers ---------- */
let custQ = "", custSeg = "all";
VIEWS.customers = () => {
  const sg = segments();
  return head("Customers", "Your own customer list. Tap a customer to see their visits, or log a new visit for them.", `<button class="btn" data-a="import" ${canWrite() ? "" : "disabled"}>Import list</button><button class="btn" data-a="export">${ico("copy")} Copy as CSV</button><button class="btn" data-a="scan" ${canWrite() ? "" : "disabled"}>${ico("grid")} Scan card</button><button class="btn primary" data-a="cust-new" ${canWrite() ? "" : "disabled"}>${ico("plus")} Add customer</button>`) + `
  ${lapsedBanner(sg)}
  <div class="chips" style="margin-bottom:10px" role="group" aria-label="Quick filters">${[["all", "All"], ["lapsedreg", "Lapsed regulars"], ["slipping", "Missed once"], ["recent", "Visited in 30 days"], ["loyal", "Regulars"]].map(([k, l]) => `<button class="chip" data-cseg="${k}" aria-pressed="${custSeg === k}">${l} <span class="num">${sg[k][1].length}</span></button>`).join("")}</div>
  <div class="cust-bar"><input id="cust-q" type="search" placeholder="Search by name, phone or group" value="${esc(custQ)}" aria-label="Search customers">
    <select id="cust-seg" aria-label="Show">${Object.entries(sg).map(([k, [l, list]]) => `<option value="${k}" ${custSeg === k ? "selected" : ""}>${l} (${list.length})</option>`).join("")}${allTags().map((t) => `<option value="tag:${esc(t)}" ${custSeg === "tag:" + t ? "selected" : ""}>Group: ${esc(t)} (${D.customers.filter((c) => (c.tags || []).includes(t)).length})</option>`).join("")}</select></div>
  <div class="table-wrap cust-table"><table><thead><tr><th>Customer</th><th>Visits</th><th>Spent</th><th>Last visit</th><th>Loyalty</th><th>Review</th><th style="text-align:right">Actions</th></tr></thead><tbody id="cust-rows"></tbody></table></div>
  <div class="card cust-cards" id="cust-cards"></div>`;
};
function lapsedBanner(sg) {
  const L = sg.lapsedreg[1]; if (!Object.keys(D.rhythm || {}).length) return "";
  if (!L.length) return `<p class="note" style="margin-bottom:12px">✓ No lapsed regulars. Everyone who comes on a pattern (like every Sunday) is still coming.</p>`;
  return `<div class="card" style="margin-bottom:12px;border-left:4px solid var(--warn,#d97706)"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:10px">
    <div><b>${L.length} regular${L.length > 1 ? "s have" : " has"} stopped coming</b><div class="muted small">They used to come on a pattern (like ${esc(rhy(L[0]).label.replace(/^Usually /, ""))}) and have missed 2 or more of those visits. A quick message now wins most of them back.</div></div>
    <div class="row" style="gap:8px">${custSeg === "lapsedreg" ? "" : `<button class="btn sm" data-cseg="lapsedreg">Show them</button>`}${waOn() ? `<button class="btn sm primary" data-a="wa-compose" data-aud="lapsedreg">${ico("send")} ${L.length > 1 ? `Message all ${L.length}` : "Message them"}</button>` : ""}</div></div></div>`;
}
after.customers = () => {
  $$("[data-cseg]").forEach((b) => (b.onclick = () => { custSeg = b.dataset.cseg; render(); }));
  const draw = () => {
    const qv = custQ.trim().toLowerCase(); const rv = { reviewed: ["Reviewed", "good"], requested: ["Asked", "info"], none: ["Not asked", ""] };
    const list = audience(custSeg).filter((c) => !qv || [c.name, c.phone, (c.tags || []).join(" ")].join(" ").toLowerCase().includes(qv)).slice(0, 500);
    const visitBtn = (c) => (canWrite() ? `<button class="btn sm" data-a="cust-visit" data-id="${c.id}" title="Log a visit for ${esc(c.name)}">${ico("plus")} Visit</button>` : "");
    const tags = (c) => ((c.tags || []).length ? `<div class="chips" style="margin-top:4px">${c.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : "");
    const empty = `<div class="empty">${D.customers.length ? "No customers match." : "No customers yet. Log a visit or import your list."}</div>`;
    const lapseLine = (c) => { const r = rhy(c); if (!r) return ""; const tone = r.missed >= 2 ? "bad" : r.missed === 1 ? "warn" : "good";
      return (custSeg === "lapsedreg" || custSeg === "slipping" || r.missed >= 1) ? `<div class="small" style="margin-top:4px"><span class="pill ${tone}">${r.missed >= 2 ? "Lapsed" : r.missed === 1 ? "Missed once" : "On track"}</span> <span class="muted">${esc(rhyText(r))}</span></div>` : ""; };
    const waCell = (c) => (rhy(c)?.missed >= 1 ? missBtn(c, "Invite back") : waBtn("", `data-a="wa-one" data-id="${c.id}" title="Send WhatsApp"`));
    $("#cust-rows").innerHTML = list.length ? list.map((c) => `<tr><td><button class="who link-like" data-a="cust-open" data-id="${c.id}"><b>${esc(c.name)}</b><span class="num">${esc(prettyPhone(c.phone))}</span></button>${lapseLine(c)}${tags(c)}</td>
      <td class="num">${c.visits}</td><td class="num">${inr(c.spend)}</td><td>${ago(c.last_visit)}</td>
      <td>${loyOn() ? `<button class="btn sm" data-a="card" data-id="${c.id}">${ico("card")} ${Math.min(c.stamps, D.prog.stamps)}/${D.prog.stamps}</button>` : ""}${ptsOn() ? `<div class="small num" style="margin-top:4px">⭐ ${nfmt(c.points || 0)} pts</div>` : ""}${!loyOn() && !ptsOn() ? "—" : ""}</td>
      <td><span class="pill ${rv[c.review_status][1]}">${rv[c.review_status][0]}</span></td>
      <td><div class="row" style="justify-content:flex-end;flex-wrap:nowrap">${visitBtn(c)}${waCell(c)}<button class="btn sm ghost" data-a="cust-edit" data-id="${c.id}">Edit</button></div></td></tr>`).join("")
      : `<tr><td colspan="7">${empty}</td></tr>`;
    $("#cust-cards").innerHTML = list.length ? `<div class="list">${list.map((c) => `<div class="item"><button class="grow who link-like" data-a="cust-open" data-id="${c.id}"><b>${esc(c.name)}</b>
        <span class="muted small num">${c.visits} visit${c.visits === 1 ? "" : "s"} · ${inr(c.spend)} · ${ago(c.last_visit)}${loyOn() ? ` · ${Math.min(c.stamps, D.prog.stamps)}/${D.prog.stamps} stamps` : ""}${ptsOn() ? ` · ${nfmt(c.points || 0)} pts` : ""}</span>${lapseLine(c)}${tags(c)}</button>${rhy(c)?.missed >= 1 ? missBtn(c, "Invite") : visitBtn(c)}</div>`).join("")}</div>` : empty;
  };
  $("#cust-q").oninput = (e) => { custQ = e.target.value; draw(); };
  $("#cust-seg").onchange = (e) => { custSeg = e.target.value; $$("[data-cseg]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.cseg === custSeg)); draw(); };
  draw();
};
// One customer: their details and visit history
async function customerSheet(id) {
  const c = D.customers.find((x) => x.id === id); if (!c) return;
  const m = openModal(`<div class="modal-head"><h2>${esc(c.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted num" style="margin-top:-8px">${esc(prettyPhone(c.phone))}${c.birthday ? ` · birthday ${fmtShort(c.birthday)}` : ""}${(c.tags || []).length ? ` · ${c.tags.map(esc).join(", ")}` : ""}</p>
    <div class="grid g4" style="margin:12px 0">${kpi("Visits", nfmt(c.visits))}${kpi("Spent", inr(c.spend))}${kpi("Last visit", c.last_visit ? ago(c.last_visit) : "—")}${ptsOn() ? kpi("Points", nfmt(c.points || 0), `worth ${inr((c.points || 0) * (+D.prog.point_value || 1))}`) : loyOn() ? kpi("Stamps", `${Math.min(c.stamps, D.prog.stamps)}/${D.prog.stamps}`) : kpi("Review", c.review_status === "reviewed" ? "Yes" : "Not yet")}</div>
    ${rhy(c) ? `<div class="note" style="margin-bottom:12px;${rhy(c).missed >= 2 ? "background:var(--bad-soft,#fde8e8)" : ""}">📅 <b>${esc(rhy(c).label)}</b> · ${rhy(c).missed >= 2 ? `<b>lapsed</b>: missed the last ${rhy(c).missed} ${rhy(c).unit}` : rhy(c).missed === 1 ? `missed 1 ${rhy(c).unit}` : "on track"} · last came ${ago(c.last_visit)}${rhy(c).missed >= 1 ? ` <span style="margin-left:6px">${missBtn(c, "Invite back")}</span>` : ""}</div>` : ""}
    <div class="row" style="gap:8px;flex-wrap:wrap">${canWrite() ? `<button class="btn primary sm" data-a="cust-visit" data-id="${c.id}">${ico("plus")} Log a visit</button>` : ""}${loyOn() ? `<button class="btn sm" data-a="card" data-id="${c.id}">${ico("card")} Loyalty card</button>` : ""}${waBtn("WhatsApp", `data-a="wa-one" data-id="${c.id}"`)}<a class="btn sm" href="tel:+${esc(c.phone)}">Call</a>${ptsOn() && canWrite() ? `<button class="btn sm" data-a="pts-adjust" data-id="${c.id}">⭐ Add / use points</button>` : ""}<button class="btn sm ghost" data-a="cust-edit" data-id="${c.id}">Edit</button></div>
    <h3 style="margin:18px 0 6px">Visits</h3><div id="cs-visits"><div class="loading" style="height:80px"><span class="spinner"></span></div></div>`);
  let v = []; try { v = await q(sb.from("visits").select("*").eq("business_id", BID).eq("customer_id", id).order("created_at", { ascending: false }).limit(50)); } catch {}
  const box = m.querySelector("#cs-visits"); if (!box) return;
  box.innerHTML = v.length ? `<div class="list">${v.map((x) => `<div class="item small"><div class="grow"><b>${fmtDT(x.created_at)}</b><span class="muted">${+x.discount ? `${inr(x.gross)} − ${inr(x.discount)} ${x.coupon_code ? "coupon " + esc(x.coupon_code) : +x.points_used && +x.discount === +x.points_value ? "points" : "loyalty reward"}` : "No discount"}${x.loyalty_visit ? ` · visit ${x.loyalty_visit}` : ""}${+x.points_used ? ` · used ${x.points_used} pts` : ""}${+x.points_earned ? ` · +${x.points_earned} pts` : ""}</span></div><b class="num">${inr(x.net)}</b></div>`).join("")}</div>` : `<div class="empty">No visits saved yet.</div>`;
}

/* ---------- Reviews ---------- */
VIEWS.reviews = () => {
  const c = D.customers, link = reviewLink(), toAsk = c.filter((x) => x.review_status === "none"), asked = c.filter((x) => x.review_status === "requested"), done = c.filter((x) => x.review_status === "reviewed");
  return head("Google reviews", "Ask every customer. Happy ones review you on Google. Unhappy ones can tell you privately first through the feedback screen or link.") + `
  <div class="grid g4">${kpi("Never asked", toAsk.length, "customers")}${kpi("Asked, waiting", asked.length, "")}${kpi("Reviewed", done.length, (asked.length + done.length ? Math.round((done.length / (asked.length + done.length)) * 100) : 0) + "% of people asked")}</div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><div class="card-head"><h2>Your review link</h2>${link ? '<span class="pill good">Set</span>' : '<span class="pill warn">Not set</span>'}</div>
      ${link ? `<div class="row" style="align-items:flex-start;gap:18px"><div class="qr" id="qr-review"></div><div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:10px"><p class="small muted">Print this for your counter or bill folder. It opens your Google review form.</p><p class="small" style="word-break:break-all">${esc(link)}</p><div class="row"><button class="btn sm" data-a="copy" data-text="${esc(link)}">${ico("copy")} Copy link</button><a class="btn sm" href="${esc(link)}" target="_blank" rel="noopener">Test</a></div></div></div>`
      : `<p class="muted" style="margin-bottom:12px">Copy it from Google Business Profile → <b>Ask for reviews</b>.</p><a class="btn primary" href="#profile">Add review link</a>`}</div>
    <div class="card"><div class="card-head"><h2>Waiting for review</h2></div>${asked.length ? `<div class="list">${asked.map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="muted small">Asked ${ago(x.review_requested_at)}</span></div>${waBtn("Remind", `data-a="wa-one" data-id="${x.id}" data-tpl="review_request"`)}<button class="btn sm" data-a="mark-reviewed" data-id="${x.id}">Reviewed ✓</button></div>`).join("")}</div>` : `<div class="empty">No pending requests.</div>`}</div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Ask for a review</h2><span class="muted small">most recent visitors first</span></div>
    ${toAsk.length ? `<div class="list">${toAsk.slice(0, 20).map((x) => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="muted small">Visited ${ago(x.last_visit)}</span></div>${waBtn("Ask on WhatsApp", `data-a="wa-one" data-id="${x.id}" data-tpl="review_request"`)}<button class="btn sm" data-a="mark-asked" data-id="${x.id}">Asked in person</button></div>`).join("")}</div>` : `<div class="empty">Everyone has been asked.</div>`}
    ${waOn() ? "" : `<div class="note" style="margin-top:12px">Turn on the WhatsApp add-on to send review requests on WhatsApp. <a href="#whatsapp">See how</a></div>`}</div>`;
};
after.reviews = () => { const el = $("#qr-review"); if (el && window.QRCode) new QRCode(el, { text: reviewLink(), width: 150, height: 150, colorDark: "#16203a", colorLight: "#ffffff" }); };

/* ---------- Feedback ---------- */
const feedbackLink = () => new URL("f.html?b=" + D.biz.slug, location.href).href;
VIEWS.feedback = () => {
  const fb = D.feedback, f30 = fb.filter((f) => daysSince(f.created_at) < 30), avg = f30.length ? f30.reduce((a, f) => a + f.rating, 0) / f30.length : 0;
  const open = fb.filter((f) => f.status === "open"), stars = (n) => `<span class="stars-txt">${"★".repeat(n)}${"☆".repeat(5 - n)}</span>`;
  return head("Reviews &amp; feedback", "Every customer rates you on your own feedback screen or link. Unhappy customers reach you privately first, so you can fix it the same day.", `<button class="btn primary" data-a="kiosk">${ico("smile")} Open feedback screen</button>`) + `
  <div class="grid g4">${kpi("Average rating · 30 days", f30.length ? avg.toFixed(1) : "–", `${f30.length} ratings`)}${kpi("Happy customers", f30.filter((f) => f.rating >= 4).length, `${f30.filter((f) => f.opened_google).length} opened Google`)}${kpi("Problems caught privately", f30.filter((f) => f.rating <= 3).length, "rated 3★ or below")}${kpi("Open issues", open.length, open.length ? "reply today" : "all handled")}</div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><div class="card-head"><h2>Needs a reply</h2><span class="pill ${open.length ? "bad" : "good"}">${open.length}</span></div>
      ${open.length ? `<div class="list">${open.map((f) => `<div class="item" style="align-items:flex-start"><div class="stripe bad"></div><div class="grow"><b>${esc(f.name || "Walk-in customer")} ${stars(f.rating)}</b><span class="muted small">${ago(f.created_at)} · ${esc(f.source)}${f.phone ? " · " + esc(prettyPhone(f.phone)) : ""}</span>${(f.tags || []).length ? `<div class="chips" style="margin:6px 0">${f.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}${f.text ? `<p>“${esc(f.text)}”</p>` : ""}
        <div class="row" style="margin-top:8px">${f.phone ? `<a class="btn sm" href="tel:+${esc(f.phone)}">Call ${esc(prettyPhone(f.phone))}</a>` : ""}<button class="btn sm" data-a="fb-draft" data-id="${f.id}">${ico("spark")} Draft a reply</button><button class="btn sm" data-a="fb-resolve" data-id="${f.id}">Mark resolved</button></div></div></div>`).join("")}</div>` : `<div class="empty">No open complaints.</div>`}</div>
    <div class="card"><div class="card-head"><h2>Your feedback link & QR</h2></div>
      <div class="row" style="align-items:flex-start;gap:18px"><div class="qr" id="qr-fb"></div><div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:10px">
        <p class="small muted">Print this on bills and table tents. Customers rate you on their own phone. 4–5★ go to your Google review page, and 1–3★ come to this inbox.</p>
        <p class="small" style="word-break:break-all">${esc(feedbackLink())}</p><div class="row"><button class="btn sm" data-a="copy" data-text="${esc(feedbackLink())}">${ico("copy")} Copy link</button><a class="btn sm" href="${esc(feedbackLink())}" target="_blank" rel="noopener">Open</a></div>
        ${D.biz.qr_tools ? `<div class="row"><button class="btn sm primary" data-a="fb-qr-dl">⬇️ Download QR</button><button class="btn sm" data-a="fb-qr-print">🖨️ Print QR</button></div>` : ""}
        ${"qr_tools" in D.biz && ["owner", "admin"].includes(D.me?.role) ? `<label class="check small muted"><input type="checkbox" data-a="qr-tools" ${D.biz.qr_tools ? "checked" : ""}> Show Download and Print buttons for this QR</label>` : ""}</div></div>
      <div class="note" style="margin-top:14px">Everyone can still post on Google from the feedback screen. Google and India's review standard (IS 19000) don't allow hiding the review option from unhappy customers, so we never do.</div></div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>All feedback</h2></div>
    ${fb.length ? `<div class="list">${fb.slice(0, 50).map((f) => `<div class="item"><div class="grow"><b>${esc(f.name || "Walk-in customer")} ${stars(f.rating)}</b><span class="muted small">${fmtDT(f.created_at)} · ${esc(f.source)}${f.text ? " · “" + esc(f.text) + "”" : ""}</span></div>${statusPill(f.status)}${f.status === "resolved" ? `<button class="btn sm ghost" data-a="fb-reopen" data-id="${f.id}">Reopen</button>` : ""}</div>`).join("")}</div>` : `<div class="empty">No feedback yet.</div>`}</div>`;
};
// Feedback QR as a large PNG with a white border (for printing), drawn off-screen at 1000 px
function fbQrPng() {
  return new Promise((res) => { if (!window.QRCode) return res(null);
    const box = document.createElement("div"); box.style.cssText = "position:fixed;left:-9999px;top:0"; document.body.appendChild(box);
    new QRCode(box, { text: feedbackLink(), width: 1000, height: 1000, colorDark: "#000000", colorLight: "#ffffff", correctLevel: QRCode.CorrectLevel.M });
    setTimeout(() => { const src = box.querySelector("canvas"); if (!src) { box.remove(); return res(null); }
      const pad = 100, c = document.createElement("canvas"); c.width = c.height = src.width + pad * 2; const g = c.getContext("2d");
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, pad, pad); box.remove(); res(c.toDataURL("image/png")); }, 50); });
}
async function fbQrDownload() { const url = await fbQrPng(); if (!url) return toast("Couldn't make the QR. Reload and try again.", "bad");
  const a = document.createElement("a"); a.href = url; a.download = `feedback-qr-${D.biz.slug}.png`; document.body.appendChild(a); a.click(); a.remove(); }
async function fbQrPrint() { const url = await fbQrPng(); if (!url) return toast("Couldn't make the QR. Reload and try again.", "bad");
  const w = open("", "_blank"); if (!w) return toast("Allow pop-ups to print", "bad");
  w.document.write(`<!doctype html><title>Rate us</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:40px}h1{font-size:40px;margin:0 0 6px}p{font-size:22px;color:#444;margin:0 0 24px}img{width:360px;height:360px}</style>
    <h1>${esc(D.biz.name)}</h1><p>How was your visit? Scan with your phone camera and rate us</p><img src="${url}" alt=""><script>onload=()=>setTimeout(()=>print(),300)<\/script>`);
  w.document.close(); }
after.feedback = () => { const el = $("#qr-fb"); if (el && window.QRCode) new QRCode(el, { text: feedbackLink(), width: 150, height: 150, colorDark: "#16203a", colorLight: "#ffffff" }); };

/* ---------- Offers ---------- */
VIEWS.offers = () => {
  const v30 = D.visits.filter((x) => x.coupon_code && daysSince(x.created_at) < 30);
  return head("Offers & coupons", "Codes for festivals, birthdays and win-backs. If a customer also has a loyalty reward that visit, whichever is worth more is used.", `<button class="btn" data-a="offer-ai" ${canWrite() ? "" : "disabled"}>${ico("spark")} Ideas with AI</button><button class="btn primary" data-a="coupon-new" ${canWrite() ? "" : "disabled"}>${ico("plus")} New coupon</button>`) + `
  <div class="grid g4" style="margin-bottom:16px">${kpi("Active coupons", D.coupons.filter((k) => ["Active", "Ending soon"].includes(couponStatus(k)[0])).length, `of ${D.coupons.length}`)}${kpi("Sales with a coupon · 30 days", inr(v30.reduce((a, v) => a + +v.net, 0)), `${v30.length} redemption${v30.length === 1 ? "" : "s"}`)}${kpi("Discount given · 30 days", inr(v30.reduce((a, v) => a + +v.discount, 0)), "")}</div>
  ${D.coupons.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${D.coupons.map((k) => { const [s, cls] = couponStatus(k); return `<div class="coupon">
    <div class="row" style="justify-content:space-between"><span class="code">${esc(k.code)}</span><span class="pill ${cls}">${s}</span></div>
    <div><div class="deal">${esc(couponDeal(k))}</div><div class="muted small">${[k.title ? esc(k.title) : "", +k.min_bill ? "min bill " + inr(k.min_bill) : "", k.expiry ? "till " + fmtShort(k.expiry) : "", k.show_to_customers ? "shown in customer app" : ""].filter(Boolean).join(" · ")}</div></div>
    <div class="small">${k.used} used${k.usage_limit ? " of " + k.usage_limit : ""}</div>${k.usage_limit ? `<div class="bar"><i style="width:${Math.min(100, Math.round((k.used / k.usage_limit) * 100))}%"></i></div>` : ""}
    <div class="row">${waBtn("Broadcast", `data-a="wa-compose" data-aud="all"`)}<button class="btn sm" data-a="coupon-edit" data-id="${k.id}">Edit</button></div></div>`; }).join("")}</div>` : `<div class="card empty">No coupons yet.</div>`}`;
};

/* ---------- Loyalty ---------- */
let LD = null;
const draftFrom = () => { const N = D.prog?.stamps || 10; return { enabled: D.prog?.enabled ?? true, name: D.prog?.name || "Loyalty card", stamps: N, theme: D.prog?.theme || "saffron",
  final: { ...(rewardAt(D.rewards, N) || { type: "free", value: 0, max_discount: 0, note: "Free gift" }) }, mids: D.rewards.filter((r) => r.visit_no < N).map((r) => ({ ...r })) }; };
const compiled = (d = LD) => { const seen = new Set(); return { enabled: d.enabled, name: d.name, stamps: d.stamps, theme: d.theme,
  rewards: [...d.mids.filter((r) => r.visit_no >= 1 && r.visit_no < d.stamps && !seen.has(r.visit_no) && seen.add(r.visit_no)), { ...d.final, visit_no: d.stamps }] }; };
const sample = (N) => ({ name: "Priya Sharma", phone: "919876543210", stamps: Math.min(3, N - 1) });
const typeOpts = (v) => [["percent", "% off"], ["flat", "₹ off"], ["free", "Free item"]].map(([k, l]) => `<option value="${k}" ${v === k ? "selected" : ""}>${l}</option>`).join("");
const valLabel = (t) => (t === "percent" ? "Percent" : t === "flat" ? "Amount ₹" : "Worth up to ₹");
VIEWS.loyalty = () => {
  if (!LD) LD = draftFrom(); const d = LD, N = d.stamps, L = compiled(), used = new Set(d.mids.map((r) => r.visit_no));
  const holders = D.customers.filter((c) => c.stamps > 0 || c.cards_completed || c.card_started || +c.points > 0).sort((a, b) => b.stamps - a.stamps || (b.points || 0) - (a.points || 0));
  const tabs = [["counter", "Give & stamp"], ["setup", "Card setup"], ["scratch", "Scratch cards"], ["join", "Card request QR"], ["selfin", "Self check-in QR"], ["msgs", "Messages & reminders"], ["coupons", "Coupons"]];
  if (!tabs.some((t) => t[0] === LYT)) LYT = "counter";
  const top = head("Loyalty card", "Everything for your loyalty card is on this page: giving cards, stamps, points, scratch cards, rewards, coupons, messages and reminders.",
    `<button class="btn" data-a="scan">${ico("grid")} Scan card</button><button class="btn" data-a="bulk-cards" ${canWrite() ? "" : "disabled"}>Add many cards</button><button class="btn primary" data-a="cust-new" ${canWrite() ? "" : "disabled"}>${ico("plus")} Give a new card</button>`) + `
  <div class="grid g4" style="margin-bottom:16px">${kpi("Card holders", holders.length, `of ${D.customers.length} customers`)}${kpi("Rewards given · 30 days", D.visits.filter((v) => v.loyalty_reward && daysSince(v.created_at) < 30).length, "")}${ptsOn() ? kpi("Points with customers", nfmt(D.customers.reduce((a, c) => a + (+c.points || 0), 0)), `worth ${inr(D.customers.reduce((a, c) => a + (+c.points || 0), 0) * (+D.prog.point_value || 1))}`) : kpi("Cards completed", D.customers.reduce((a, c) => a + c.cards_completed, 0), "")}${kpi("One visit from final reward", loyOn() ? D.customers.filter((c) => c.stamps === (D.prog?.stamps || 0) - 1).length : "–", "")}</div>
  <div class="tabs ly-tabs" role="tablist" style="margin-bottom:16px">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${LYT === k}" data-lyt="${k}">${l}</button>`).join("")}</div>`;
  if (LYT === "msgs") return top + `<div id="ly-msgs"><div class="loading"><span class="spinner"></span></div></div>`;
  if (LYT === "scratch") return top + `<div id="ly-scratch"><div class="loading"><span class="spinner"></span></div></div>`;
  if (LYT === "join") return top + `<div id="ly-join"><div class="loading"><span class="spinner"></span></div></div>`;
  if (LYT === "selfin") return top + `<div id="ly-selfin"><div class="loading"><span class="spinner"></span></div></div>`;
  if (LYT === "coupons") return top + lyCoupons();
  if (LYT === "counter") return top + `<div id="ly-reqwait"></div>` + lyNextStep(holders) + lyCounter() + `
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Card holders</h2><span class="muted small">${holders.length}</span></div>${holders.length ? `<div class="list">${holders.slice(0, 60).map((c) => { const st = Math.min(c.stamps, D.prog.stamps), nx = nextReward(st, D.prog, D.rewards);
    return `<div class="item"><div class="grow"><b>${esc(c.name)}</b><span class="muted small">${ptsOn() ? `⭐ ${nfmt(c.points || 0)} pts${loyOn() ? " · " : ""}` : ""}${!loyOn() ? "" : nx ? (nx.visit === st + 1 ? "Next visit: " : `Visit ${nx.visit}: `) + esc(rwLabel(nx.r)) : "Card complete"}${c.cards_completed ? ` · ${c.cards_completed} completed` : ""}</span>${loyOn() ? `<div class="bar" style="margin-top:6px;max-width:280px"><i style="width:${Math.round((st / D.prog.stamps) * 100)}%"></i></div>` : ""}</div>${loyOn() ? `<span class="num small">${st}/${D.prog.stamps}</span>` : ""}<button class="btn sm" data-a="card" data-id="${c.id}">View card</button></div>`; }).join("")}</div>` : `<div class="empty">No card holders yet. Tap <b>Give a new card</b> to add your first one.</div>`}</div>`;
  const kind = lyKind();
  return top + `
  <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>1. How customers collect</h2></div>
    <div class="ly-kinds" role="radiogroup" aria-label="How customers collect">${[["stamps", "🎟️ Stamp card", "A stamp on every visit, a reward on chosen visits. Best for cafés and salons."], ["points", "⭐ Points (like malls)", "Points on every rupee spent, used as money off later. Best for shops with different bill sizes."], ["both", "🎟️ + ⭐ Both", "Stamps for visits and points on spend, together."]]
      .map(([k, t, h]) => `<label class="ly-kind ${kind === k ? "on" : ""}"><input type="radio" name="ly-kind" value="${k}" ${kind === k ? "checked" : ""} ${canWrite() ? "" : "disabled"}><b>${t}</b><span class="small muted">${h}</span></label>`).join("")}</div>
    ${kind === "off" ? `<p class="note" style="margin-top:12px">The loyalty card is off. Pick one above to switch it on.</p>` : ""}</div>
  ${kind === "stamps" || kind === "both" ? `<div class="grid g2">
    <form class="card" id="ly-form" onsubmit="return false">
      <div class="card-head"><h2>2. Stamp card design & rewards</h2></div>
      <div class="fields"><div class="field"><label for="ly-name">Card name</label><input id="ly-name" value="${esc(d.name)}"></div><div class="field"><label for="ly-n">Visits to complete the card</label><input id="ly-n" type="number" min="2" max="20" value="${N}"></div></div>
      <div class="field" style="margin-top:14px"><label>Card colour</label><div class="row">${Object.entries(THEMES).map(([k, c]) => `<button type="button" class="swatch" data-a="ly-theme" data-id="${k}" aria-label="${k}" aria-pressed="${d.theme === k}" style="background:linear-gradient(140deg,${c[0]},${c[1]})"></button>`).join("")}</div></div>
      <h3 style="margin:22px 0 4px">Rewards along the way</h3><p class="small muted">e.g. 1st visit 10% off, 3rd visit ₹100 off, 5th visit a free dessert</p>
      <div>${d.mids.map((r, i) => `<div class="ly-row" data-mid="${i}"><select data-ly="visit" aria-label="Visit number">${[...Array(N - 1)].map((_, k) => k + 1).map((v) => `<option value="${v}" ${r.visit_no === v ? "selected" : ""} ${used.has(v) && r.visit_no !== v ? "disabled" : ""}>Visit ${v}</option>`).join("")}</select>
        <select data-ly="type" aria-label="Reward type">${typeOpts(r.type)}</select><input data-ly="value" type="number" min="0" value="${esc(r.value)}" aria-label="${valLabel(r.type)}"><input data-ly="note" class="ly-note" value="${esc(r.note || "")}" placeholder="Shown to customer, e.g. Free dessert" aria-label="Reward text">
        <button type="button" class="btn sm ghost danger" data-a="ly-del" data-id="${i}" aria-label="Remove">✕</button></div>`).join("") || `<p class="muted small" style="padding:8px 0">None yet.</p>`}</div>
      <button type="button" class="btn sm" data-a="ly-add" style="margin-top:10px" ${used.size >= N - 1 ? "disabled" : ""}>${ico("plus")} Add a visit reward</button>
      <h3 style="margin:22px 0 4px">🏆 Final reward on visit ${N}</h3><p class="small muted">After this the card starts again.</p>
      <div class="fields" style="margin-top:8px"><div class="field"><label for="ly-f-type">Type</label><select id="ly-f-type">${typeOpts(d.final.type)}</select></div><div class="field"><label for="ly-f-val">${valLabel(d.final.type)}</label><input id="ly-f-val" type="number" min="0" value="${esc(d.final.value)}"></div>
        ${d.final.type === "percent" ? `<div class="field"><label for="ly-f-max">Max discount ₹</label><input id="ly-f-max" type="number" min="0" value="${esc(+d.final.max_discount || "")}"></div>` : ""}
        <div class="field" style="grid-column:1/-1"><label for="ly-f-note">Shown to customer</label><input id="ly-f-note" value="${esc(d.final.note || "")}" placeholder="e.g. Free meal for two"></div></div>
      <div class="modal-foot" style="justify-content:flex-start"><button type="button" class="btn primary" data-a="ly-save" ${canWrite() ? "" : "disabled"}>Save stamp card</button><button type="button" class="btn ghost" data-a="ly-reset">Undo changes</button></div>
    </form>
    <div class="card"><div class="card-head"><h2>What customers see</h2><span class="muted small">example: 3 visits</span></div><div id="ly-preview" style="display:flex;justify-content:center">${loyaltyCard({ bizName: D.biz.name, prog: L, rewards: L.rewards, customer: sample(N) })}</div></div>
  </div>
  ${rulesCard()}` : ""}
  ${kind === "points" || kind === "both" ? pointsCard(kind === "both" ? 3 : 2) : ""}
  ${kind !== "off" ? `<p class="small muted" style="margin-top:16px">Next: <a href="#loyalty" data-lyt-go="scratch">add scratch cards</a> (optional), <a href="#loyalty" data-lyt-go="msgs">set up messages & reminders</a>, then <a href="#loyalty" data-lyt-go="counter">give your first card</a>.</p>` : ""}
`;
};
// Switch between stamp card / points / both. Saves straight away; nothing else about the card changes.
async function lySetKind(k) {
  const stamps = k === "stamps" || k === "both", pts = k === "points" || k === "both";
  if (pts !== !!D.prog?.points_enabled) await q(sb.rpc("save_points", { p_business: BID, p: { points_enabled: pts, ...(pts && !(+D.prog?.points_per_100 > 0) ? { points_per_100: 1 } : {}) } }));
  if (stamps !== !!D.prog?.enabled) { if (!LD) LD = draftFrom(); LD.enabled = stamps; await q(sb.rpc("save_loyalty", { p_business: BID, p: compiled() })); }
  await reload("loyalty"); LD = null;
  toast(k === "both" ? "Stamps and points are on" : stamps ? "Stamp card is on" : "Points are on ⭐"); render();
}
// Which way this business's customers collect: stamp card, points, both or off
const lyKind = () => { const s = !!D.prog?.enabled, p = !!D.prog?.points_enabled; return s && p ? "both" : s ? "stamps" : p ? "points" : "off"; };
// Step-by-step guide at the top of "Give & stamp": always shows the one next thing to do
function lyNextStep(holders) {
  const setUp = (loyOn() && D.rewards.length > 0) || ptsOn(), stamped = D.visits.some((v) => v.customer_id && (+v.loyalty_visit > 1 || +v.points_earned > 0 || +v.points_used > 0)),
    rewarded = D.visits.some((v) => v.loyalty_reward || +v.points_used > 0);
  const steps = [["Set up your card", setUp], ["Give your first card", holders.length > 0], ["Stamp on their next visit", stamped], ["Reward is used at the counter", rewarded]];
  const cur = steps.findIndex((s) => !s[1]);
  if (cur === -1) return "";
  const what = [
    [`Choose a stamp card or points, and the rewards customers get.`, `<button class="btn primary" data-lyt-go="setup">Set up the card →</button>`],
    [`Tap <b>Give a new card</b>, type the customer's name and mobile, then send them their card link on WhatsApp or let them scan the QR. That's all they need.`, `<button class="btn primary" data-a="cust-new" ${canWrite() ? "" : "disabled"}>${ico("plus")} Give a new card</button>`],
    [`When they come back, type their mobile number below (or tap <b>Scan card</b> and scan the QR on their phone), then tap <b>+ Stamp</b>. The card fills up by itself.`, `<button class="btn primary" data-a="ly-focus">Find the customer →</button>`],
    [`On the visit a reward is due, the visit screen shows it and takes it off the bill. Just tap <b>Save</b>.${ptsOn() ? " Points: type how many they want to use on the visit screen." : ""}`, `<button class="btn primary" data-a="ly-focus">Find the customer →</button>`]][cur];
  return `<div class="card ly-steps" style="margin-bottom:16px"><ol class="ly-step-list">${steps.map(([t, ok], i) => `<li class="${ok ? "done" : i === cur ? "now" : ""}"><span>${ok ? "✓" : i + 1}</span>${t}</li>`).join("")}</ol>
    <div class="ly-step-now"><p><b>Step ${cur + 1}:</b> ${what[0]}</p>${what[1]}</div></div>`;
}
// Scratch cards: the business sets prizes and when a customer gets one; the server draws the prize on the visit.
let SCP = null;
const SC_TYPES = [["percent", "% off"], ["flat", "₹ off"], ["free", "Free item"], ["points", "Bonus points"], ["none", "Better luck next time"]];
// Self check-in: customers scan the shop's QR to add their own visit (26 Dec 2026)
// Card request QR: customers scan it, fill in their details and ask for a card; the owner approves, or lets everyone in (27 Dec 2026)
const jnUrl = () => `${location.origin}/join.html?s=${encodeURIComponent(D.prog.req_code || "")}`;
async function lyReqWait() {
  const el = $("#ly-reqwait"); if (!el || !D.prog?.req_enabled) return;
  const n = (await q(sb.from("card_requests").select("id").eq("business_id", BID).eq("status", "pending")).catch(() => [])).length;
  if (n && $("#ly-reqwait")) $("#ly-reqwait").innerHTML = `<div class="banner" style="margin-bottom:16px"><p><b>${n} card request${n === 1 ? "" : "s"} waiting for you.</b> Customers asked for a card by scanning your QR.</p><button class="btn sm primary" id="ly-reqgo">Review requests</button></div>`;
  const go = $("#ly-reqgo"); if (go) go.onclick = () => { LYT = "join"; render(); };
}
async function lyJoin() {
  const el = $("#ly-join"); if (!el) return; const P = D.prog, on = !!P.req_enabled && !!P.req_code;
  const rows = await q(sb.from("card_requests").select("id,name,phone,birthday,email,status,customer_id,created_at,decided_at").eq("business_id", BID).order("created_at", { ascending: false }).limit(60)).catch(() => []);
  const pend = rows.filter((r) => r.status === "pending"), done = rows.filter((r) => r.status !== "pending").slice(0, 12), cw = canWrite() ? "" : "disabled";
  el.innerHTML = `
  ${pend.length ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Waiting for your approval</h2><span class="pill warn">${pend.length}</span></div>
    ${pend.length > 1 ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px"><label class="check"><input type="checkbox" id="jn-all" ${cw}> Select all</label><button class="btn sm" data-a="jn-oksel" ${cw}>Approve selected</button><button class="btn sm" data-a="jn-okall" ${cw}>Approve all (${pend.length})</button></div>` : ""}<div class="list">${pend.map((r) => `
    <div class="item">${pend.length > 1 ? `<input type="checkbox" class="jn-sel" value="${r.id}" aria-label="Select ${esc(r.name)}" ${cw}>` : ""}<div class="grow"><b>${esc(r.name)}</b><span class="muted small">${prettyPhone(r.phone)}${r.birthday ? " · birthday " + fmtDate(r.birthday) : ""}${r.email ? " · " + esc(r.email) : ""} · asked ${ago(r.created_at)}</span></div>
      <button class="btn sm primary" data-a="jn-ok" data-id="${r.id}" ${cw}>Approve card</button><button class="btn sm ghost" data-a="jn-no" data-id="${r.id}" ${cw}>Turn down</button></div>`).join("")}</div></div>` : ""}
  <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Customers ask for a card by QR</h2><span class="pill ${on ? "good" : ""}">${on ? "On" : "Off"}</span></div>
    <p class="muted small" style="margin-top:0">For <b>new customers</b>. They scan this QR, type their name and mobile number (birthday and email are optional), and ask for a loyalty card. It isn't the Self check-in QR, which adds a visit for someone who already has a card.</p>
    <label class="check" style="margin:8px 0"><input type="checkbox" id="jn-on" ${P.req_enabled ? "checked" : ""} ${cw}> Let customers ask for a card by scanning the QR</label>
    <label class="check" style="margin:8px 0"><input type="checkbox" id="jn-auto" ${P.req_auto ? "checked" : ""} ${cw}> Allow everyone: give the card straight away, no approval needed</label>
    <button class="btn primary" data-a="jn-save" style="margin-top:8px" ${cw}>Save</button>
    <div class="note" style="margin-top:14px"><b>How it stays safe:</b> a number that's already your customer gets no second card, and the person who typed it sees nothing of the existing one (they're asked to come to the counter). One open request per number; a turned-down number can ask again after 24 hours. If the QR gets shared outside the shop, tap <b>Replace QR</b> and the old one stops working. No message is sent by itself: after approving, use <b>Copy and open WhatsApp</b> to send the card link.</div></div>
  ${on ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Your "Get your loyalty card" QR</h2></div>
    <div class="row" style="gap:20px;align-items:center;flex-wrap:wrap"><div id="jn-qr" class="si-qr" aria-label="Get your loyalty card QR"></div>
      <div class="grow"><p style="margin-top:0"><b>Print it for the counter, the menu or the door.</b> The printout says "Get your loyalty card", so it isn't confused with the Self check-in QR.</p>
        <p class="muted small">Or share the same form as a link, for example on WhatsApp or Instagram. It works like the QR: same form, same approval.</p>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" data-a="jn-print">🖨️ Print QR</button><button class="btn" data-a="jn-copy">${ico("copy")} Copy link</button><button class="btn" data-a="jn-wa">Share on WhatsApp</button><button class="btn ghost" data-a="jn-new" ${cw}>Replace QR</button></div></div></div></div>` : ""}
  <div class="card"><div class="card-head"><h2>Recent requests</h2><span class="muted small">latest 12</span></div>${done.length ? `<div class="list">${done.map((r) => `
    <div class="item"><div class="grow"><b>${esc(r.name)}</b><span class="muted small">${prettyPhone(r.phone)} · ${fmtDT(r.decided_at || r.created_at)}</span></div>
      ${r.status === "approved" ? `<span class="pill good">Card given</span>${r.customer_id ? `<button class="btn sm" data-a="jn-send" data-id="${r.customer_id}">Send card</button>` : ""}` : `<span class="pill">Turned down</span>`}</div>`).join("")}</div>` : `<p class="muted small">No requests yet.</p>`}</div>`;
  if (on && window.QRCode) new QRCode($("#jn-qr"), { text: jnUrl(), width: 170, height: 170, colorDark: "#16203a", colorLight: "#ffffff", correctLevel: QRCode.CorrectLevel.M });
}
function jnPrint() {
  const img = $("#jn-qr img")?.src || $("#jn-qr canvas")?.toDataURL(); if (!img) return;
  const w = open("", "_blank"); if (!w) return toast("Allow pop-ups to print", "bad");
  w.document.write(`<!doctype html><title>Get your loyalty card</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:40px}h1{font-size:40px;margin:0 0 6px}h2{font-size:30px;margin:0 0 8px}p{font-size:20px;color:#444;margin:0 0 24px}img{width:340px;height:340px;image-rendering:pixelated}small{display:block;margin-top:24px;color:#777;font-size:14px}</style>
    <h1>${esc(D.biz.name)}</h1><h2>Get your loyalty card</h2><p>Scan with your phone camera and fill in your name and mobile number</p><img src="${img}" alt=""><small>${D.prog.req_auto ? "Your card opens straight away." : "The shop approves your card, then it opens on your phone."}</small><script>onload=()=>setTimeout(()=>print(),300)<\/script>`);
  w.document.close();
}
const siUrl = () => `${location.origin}/c.html?in=${encodeURIComponent(D.prog.selfin_code || "")}`;
async function lySelfin() {
  const el = $("#ly-selfin"); if (!el) return; const P = D.prog, on = !!P.selfin_enabled && !!P.selfin_code;
  const rows = await q(sb.from("self_checkins").select("id,status,created_at,customer_id").eq("business_id", BID).order("created_at", { ascending: false }).limit(40)).catch(() => []);
  const who = (id) => D.customers.find((c) => c.id === id), pend = rows.filter((r) => r.status === "pending"), done = rows.filter((r) => r.status === "added").slice(0, 10);
  const hrs = [4, 8, 12, 24, 48].includes(+P.selfin_hours) ? +P.selfin_hours : 12;
  el.innerHTML = `
  ${loyOn() ? "" : `<div class="note" style="margin-bottom:16px">Self check-in adds stamps, so it needs the stamp card on (Card setup → Stamp card or Both).</div>`}
  ${pend.length ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Waiting for your OK</h2><span class="pill warn">${pend.length}</span></div><div class="list">${pend.map((r) => { const c = who(r.customer_id);
      return `<div class="item"><div class="grow"><b>${esc(c?.name || "Customer")}</b><span class="muted small">${c ? prettyPhone(c.phone) + " · " : ""}scanned ${ago(r.created_at)}</span></div><button class="btn sm primary" data-a="si-ok" data-id="${r.id}" ${canWrite() ? "" : "disabled"}>OK, add visit</button><button class="btn sm ghost" data-a="si-no" data-id="${r.id}" ${canWrite() ? "" : "disabled"}>Turn down</button></div>`; }).join("")}</div></div>` : ""}
  <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Customers add their own visit</h2><span class="pill ${on ? "good" : ""}">${on ? "On" : "Off"}</span></div>
    <p class="muted small" style="margin-top:0">For busy times. Put the QR on the counter. A customer scans it with their phone camera and the visit goes on their card, no staff needed.</p>
    <label class="check" style="margin:8px 0"><input type="checkbox" id="si-on" ${P.selfin_enabled ? "checked" : ""} ${canWrite() ? "" : "disabled"}> Let customers add their own visit by scanning the QR</label>
    <div class="row" style="gap:12px;flex-wrap:wrap;align-items:end">
      <div class="field" style="margin:0"><label for="si-hours">One visit per customer every</label><select id="si-hours">${[4, 8, 12, 24, 48].map((h) => `<option value="${h}" ${h === hrs ? "selected" : ""}>${h} hours</option>`).join("")}</select></div>
      <label class="check" style="margin:0 0 10px"><input type="checkbox" id="si-ok" ${P.selfin_approve ? "checked" : ""}> I'll OK each scan first (it waits on this page)</label></div>
    <button class="btn primary" data-a="si-save" style="margin-top:12px" ${canWrite() ? "" : "disabled"}>Save</button>
    <div class="note" style="margin-top:14px"><b>How it stays safe:</b> it only works for a customer who has opened their own card link on that phone (so they can't stamp someone else's card). Each customer gets one visit in the time you choose, counting visits your staff add too. A visit that gives a reward, or a card that isn't started yet, is never added by scan: the customer is asked to come to the counter. Scanned visits earn stamps only, no points or scratch cards (there's no bill). If the QR gets shared outside the shop, tap <b>Change QR</b>: the old one stops working.</div></div>
  ${on ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Your counter QR</h2></div>
    <div class="row" style="gap:20px;align-items:center;flex-wrap:wrap"><div id="si-qr" class="si-qr" aria-label="Self check-in QR"></div>
      <div class="grow"><p style="margin-top:0"><b>Print it and keep it on the counter.</b> It says "Scan to add your visit".</p>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" data-a="si-print">🖨️ Print QR</button><button class="btn" data-a="si-copy">${ico("copy")} Copy link</button><button class="btn ghost" data-a="si-new" ${canWrite() ? "" : "disabled"}>Change QR</button></div></div></div></div>` : ""}
  <div class="card"><div class="card-head"><h2>Added by scan</h2><span class="muted small">latest 10</span></div>${done.length ? `<div class="list">${done.map((r) => { const c = who(r.customer_id);
      return `<div class="item"><div class="grow"><b>${esc(c?.name || "Customer")}</b><span class="muted small">${c ? prettyPhone(c.phone) + " · " : ""}${fmtDT(r.created_at)}</span></div></div>`; }).join("")}</div>` : `<p class="muted small">No visits added by scan yet.</p>`}</div>`;
  if (on && window.QRCode) new QRCode($("#si-qr"), { text: siUrl(), width: 170, height: 170, colorDark: "#16203a", colorLight: "#ffffff", correctLevel: QRCode.CorrectLevel.M });
}
function siPrint() {
  const img = $("#si-qr img")?.src || $("#si-qr canvas")?.toDataURL(); if (!img) return;
  const w = open("", "_blank"); if (!w) return toast("Allow pop-ups to print", "bad");
  w.document.write(`<!doctype html><title>Scan to add your visit</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:40px}h1{font-size:40px;margin:0 0 6px}p{font-size:20px;color:#444;margin:0 0 24px}img{width:340px;height:340px;image-rendering:pixelated}small{display:block;margin-top:24px;color:#777;font-size:14px}</style>
    <h1>${esc(D.biz.name)}</h1><p>Scan with your phone camera to add your visit to your loyalty card</p><img src="${img}" alt=""><small>Open your card link once on your phone first. One visit per ${+D.prog.selfin_hours || 12} hours. Rewards are given at the counter.</small><script>onload=()=>setTimeout(()=>print(),300)<\/script>`);
  w.document.close();
}
async function lyScratch() {
  const el = $("#ly-scratch"); if (!el) return;
  const [prizes, cards] = await Promise.all([q(sb.from("scratch_prizes").select("*").eq("business_id", BID).order("sort")).catch(() => []),
    q(sb.from("scratch_cards").select("id,customer_id,label,type,created_at,scratched_at,used_at,expires_at").eq("business_id", BID).order("created_at", { ascending: false }).limit(30)).catch(() => [])]);
  if (!SCP) SCP = prizes.length ? prizes.map((x) => ({ ...x })) : [{ type: "percent", value: 10, label: "", weight: 5, active: true }, { type: "flat", value: 50, label: "", weight: 3, active: true }, { type: "none", value: 0, label: "", weight: 2, active: true }];
  const P = D.prog || {}, on = !!P.scratch_enabled, tw = SCP.filter((x) => x.active !== false).reduce((a, x) => a + (+x.weight || 0), 0) || 1, cname = (id) => D.customers.find((c) => c.id === id)?.name || "Customer";
  el.innerHTML = `<div class="grid g2">
    <div class="card" id="sc-form"><div class="card-head"><h2>🎁 Scratch cards</h2><label class="switch"><input type="checkbox" id="sc-on" ${on ? "checked" : ""} ${canWrite() ? "" : "disabled"} aria-label="Scratch cards on"><span></span></label></div>
      <p class="muted small" style="margin-top:-6px">Customers get a scratch card on their phone after a visit and scratch it to win a prize you choose. The prize is picked by our server, so no one can cheat, and each prize can be used only once.</p>
      <h3 style="margin:16px 0 6px">When does a customer get one?</h3>
      <div class="fields"><div class="field"><label for="sc-every">Every</label><select id="sc-every">${[1, 2, 3, 4, 5, 10].map((n) => `<option value="${n}" ${+P.scratch_every === n || (!P.scratch_every && n === 1) ? "selected" : ""}>${n === 1 ? "visit" : n + " visits"}</option>`).join("")}</select></div>
        <div class="field"><label for="sc-min">On bills of at least ₹</label><input id="sc-min" type="number" min="0" step="1" value="${+P.scratch_min_bill || 0}"><span class="help">0 = any bill</span></div>
        <div class="field"><label for="sc-days">Prize can be used for (days)</label><input id="sc-days" type="number" min="0" max="365" value="${P.scratch_days ?? 30}"><span class="help">0 = no end date</span></div></div>
      <h3 style="margin:18px 0 6px">Prizes</h3><p class="small muted" style="margin:0 0 8px">"Chance" sets how often each prize comes up compared with the others.</p>
      <div id="sc-prizes">${SCP.map((x, i) => `<div class="ly-row sc-row" data-sp="${i}"><select data-sp-k="type" aria-label="Prize type">${SC_TYPES.map(([k, l]) => `<option value="${k}" ${x.type === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        ${x.type === "none" ? `<span></span>` : `<input data-sp-k="value" type="number" min="0" value="${esc(+x.value || 0)}" aria-label="Value" placeholder="${x.type === "free" ? "Worth ₹" : x.type === "points" ? "Points" : "Value"}">`}
        <input data-sp-k="label" class="ly-note" value="${esc(x.label || "")}" placeholder="${x.type === "free" ? "e.g. Free cold coffee" : "Text on the card (optional)"}" aria-label="Prize text">
        <label class="small sc-ch">Chance <input data-sp-k="weight" type="number" min="1" max="1000" value="${+x.weight || 1}" aria-label="Chance"><span class="muted num">${x.active === false ? "off" : Math.round(((+x.weight || 0) / tw) * 100) + "%"}</span></label>
        <button type="button" class="btn sm ghost danger" data-a="sc-del" data-id="${i}" aria-label="Remove">✕</button></div>`).join("")}</div>
      <button type="button" class="btn sm" data-a="sc-add" style="margin-top:10px" ${SCP.length >= 12 ? "disabled" : ""}>${ico("plus")} Add a prize</button>
      <div class="modal-foot" style="justify-content:flex-start"><button type="button" class="btn primary" data-a="sc-save" ${canWrite() ? "" : "disabled"}>Save scratch cards</button></div></div>
    <div class="card"><div class="card-head"><h2>What customers see</h2></div>
      <div class="sc-demo"><div class="sc-demo-card"><div class="sc-demo-prize">${esc(scLabel(SCP.find((x) => x.type !== "none") || SCP[0] || {}))}</div><div class="sc-demo-foil">Scratch here ✨</div></div>
      <p class="small muted" style="margin-top:10px">It appears on their loyalty card link after the visit. Prizes like % off or a free item are used at the counter: open the customer's card and tap <b>Use</b>. Bonus points go to their balance by themselves.</p></div>
      <h3 style="margin:16px 0 6px">Latest scratch cards</h3>
      ${cards.length ? `<div class="list">${cards.map((c) => `<div class="item small"><div class="grow"><b>${esc(cname(c.customer_id))}</b><span class="muted">${fmtDT(c.created_at)} · ${esc(c.label)}</span></div><span class="pill ${c.used_at ? "" : c.scratched_at ? "info" : ""}">${c.used_at ? "Used" : c.expires_at && c.expires_at < new Date().toISOString().slice(0, 10) ? "Expired" : c.scratched_at ? "Scratched" : "Not scratched"}</span></div>`).join("")}</div>` : `<div class="empty">None yet. They appear after visits once scratch cards are on.</div>`}</div></div>`;
}
const scLabel = (x) => (x.label || "").trim() || (x.type === "percent" ? `${+x.value || 0}% off` : x.type === "flat" ? `${inr(+x.value || 0)} off` : x.type === "points" ? `${+x.value || 0} bonus points` : x.type === "free" ? "A free gift" : "Better luck next time");
const scRead = () => { SCP = $$("[data-sp]").map((row) => { const i = +row.dataset.sp, g = (k) => row.querySelector(`[data-sp-k="${k}"]`); return { ...SCP[i], type: g("type").value, value: +(g("value")?.value || 0), label: g("label").value.trim(), weight: Math.max(1, +g("weight").value || 1) }; }); };
document.addEventListener("change", (e) => { if (e.target.matches?.('[data-sp-k="type"]')) { scRead(); lyScratch(); } });
document.addEventListener("change", (e) => { if (e.target.id === "jn-all") document.querySelectorAll(".jn-sel").forEach((x) => (x.checked = e.target.checked)); });
document.addEventListener("input", (e) => { if (e.target.matches?.('[data-sp-k="weight"]')) { scRead(); const tw = SCP.filter((x) => x.active !== false).reduce((a, x) => a + x.weight, 0) || 1; $$("[data-sp]").forEach((row, i) => { const sp = row.querySelector(".sc-ch .num"); if (sp) sp.textContent = Math.round((SCP[i].weight / tw) * 100) + "%"; }); } });
// Unused scratch prizes for one customer (counter and card screen)
async function scFor(cid) { return q(sb.from("scratch_cards").select("id,label,type,scratched_at,expires_at").eq("business_id", BID).eq("customer_id", cid).is("used_at", null).order("created_at")).catch(() => []); }
// How the card link and loyalty messages go out: Automatic or Manual, chosen separately for WhatsApp and mail.
// WhatsApp Automatic = the existing "thank-you after visit" and "reward used" messages (both carry the card link), so no new template is needed.
const WA_AUTO = ["visit_update", "reward_used"];
const waAutoOn = () => WA_AUTO.some((k) => (D.autoRules || []).find((r) => r.kind === k)?.enabled);
function lyModes(rate) {
  const on = waAutoOn(), seg = (name, val, cur, label, dis = false) => `<label class="ly-mode ${cur === val ? "on" : ""} ${dis ? "dis" : ""}"><input type="radio" name="${name}" value="${val}" ${cur === val ? "checked" : ""} ${dis || !canWrite() ? "disabled" : ""}>${label}</label>`;
  return `<div class="card" style="margin-bottom:16px" id="ly-modes"><div class="card-head"><h2>How the card link goes out</h2></div>
    <div class="ly-mode-row"><div class="grow"><b>${ico("wa")} WhatsApp</b>
      <p class="small muted" style="margin:4px 0 0">${on ? `<b>Automatic:</b> the customer gets their card link by itself in the thank-you message right after each visit (and the reward message when they use a reward).` : `<b>Manual:</b> you send it. On the "card is ready" screen tap <b>Copy and open WhatsApp</b>: the message is copied and WhatsApp opens at their number, so you just press send. It goes from the WhatsApp number that's open on this phone or laptop. To send from another number, open this page on the phone with that WhatsApp, or link that number to WhatsApp Web on the laptop.`}</p>
      <p class="small" style="margin:4px 0 0">${rate("utility") ? `Automatic costs <b>${rate("utility")} per message</b> (1 utility credit). ` : "Automatic uses 1 utility credit per message. "}You have <b class="num">${nfmt(D.walletU || 0)}</b> utility credits.${waOn() ? "" : " Automatic needs your WhatsApp business number connected (WhatsApp → Credits)."}</p></div>
      <div class="ly-mode-seg" role="radiogroup" aria-label="WhatsApp sending">${seg("ly-wa-mode", "manual", on ? "auto" : "manual", "Manual")}${seg("ly-wa-mode", "auto", on ? "auto" : "manual", "Automatic")}</div></div>
    <div class="ly-mode-row"><div class="grow"><b>✉️ Mail</b>
      <p class="small muted" style="margin:4px 0 0"><b>Manual:</b> tap <b>Copy and open mail</b> on the customer's card. A new mail opens with their address, subject and message filled in (Gmail on a laptop, the mail app on a phone).</p>
      <p class="small muted" style="margin:4px 0 0">Automatic mail isn't available yet. Ask Branditude if you'd like it.</p></div>
      <div class="ly-mode-seg" role="radiogroup" aria-label="Mail sending">${seg("ly-mail-mode", "manual", "manual", "Manual")}${seg("ly-mail-mode", "auto", "manual", "Automatic", true)}</div></div></div>`;
}
async function lySetWaMode(auto) {
  if (auto && !(await confirmBox("Send card links automatically on WhatsApp?", `After each visit the customer gets a thank-you message with their card link (and a message when they use a reward). Each message uses 1 utility credit${D.waRates ? ` (about ${inr2(+D.waRates.utility)})` : ""}. You have ${nfmt(D.walletU || 0)} utility credits. You can switch back to Manual any time.`, "Switch to Automatic"))) return lyMsgs();
  for (const k of WA_AUTO) await q(sb.from("auto_msgs").upsert({ business_id: BID, kind: k, enabled: auto, daily_cap: 1000, updated_at: new Date().toISOString() }, { onConflict: "business_id,kind" }));
  toast(auto ? "WhatsApp is Automatic: card links go out after each visit." : "WhatsApp is Manual: use Copy and open WhatsApp."); lyMsgs();
}
document.addEventListener("change", (e) => { if (e.target.name === "ly-wa-mode") lySetWaMode(e.target.value === "auto").catch((err) => { toast(err.message || "Couldn't save", "error"); lyMsgs(); }); });
// Coupons live on the Loyalty page (the old "Offers & coupons" page redirects here)
function lyCoupons() {
  const v30 = D.visits.filter((x) => x.coupon_code && daysSince(x.created_at) < 30);
  return `<div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px"><p class="muted small" style="margin:0;max-width:620px">Codes for festivals, birthdays and win-backs. If a customer also has a loyalty reward that visit, whichever is worth more is used.</p>
    <div class="row" style="gap:8px"><button class="btn" data-a="offer-ai" ${canWrite() ? "" : "disabled"}>${ico("spark")} Ideas with AI</button><button class="btn primary" data-a="coupon-new" ${canWrite() ? "" : "disabled"}>${ico("plus")} New coupon</button></div></div>
  <div class="grid g3" style="margin-bottom:16px">${kpi("Active coupons", D.coupons.filter((k) => ["Active", "Ending soon"].includes(couponStatus(k)[0])).length, `of ${D.coupons.length}`)}${kpi("Sales with a coupon · 30 days", inr(v30.reduce((a, v) => a + +v.net, 0)), `${v30.length} redemption${v30.length === 1 ? "" : "s"}`)}${kpi("Discount given · 30 days", inr(v30.reduce((a, v) => a + +v.discount, 0)), "")}</div>
  ${D.coupons.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${D.coupons.map((k) => { const [st, cls] = couponStatus(k); return `<div class="coupon">
    <div class="row" style="justify-content:space-between"><span class="code">${esc(k.code)}</span><span class="pill ${cls}">${st}</span></div>
    <div><div class="deal">${esc(couponDeal(k))}</div><div class="muted small">${[k.title ? esc(k.title) : "", +k.min_bill ? "min bill " + inr(k.min_bill) : "", k.expiry ? "till " + fmtShort(k.expiry) : "", k.show_to_customers ? "shown on customers' cards" : ""].filter(Boolean).join(" · ")}</div></div>
    <div class="small">${k.used} used${k.usage_limit ? " of " + k.usage_limit : ""}</div>${k.usage_limit ? `<div class="bar"><i style="width:${Math.min(100, Math.round((k.used / k.usage_limit) * 100))}%"></i></div>` : ""}
    <div class="row">${waBtn("Send to customers", `data-a="wa-compose" data-aud="holders"`)}<button class="btn sm" data-a="coupon-edit" data-id="${k.id}">Edit</button></div></div>`; }).join("")}</div>` : `<div class="card empty">No coupons yet. Tap <b>New coupon</b> to make one.</div>`}`;
}
// Loyalty points: earn on every bill, use as money off. Optional, works with or without the stamp card.
// Card rules: cards on request (POS tick), validity, which menu categories the rewards apply to, reward worked out on the POS bill
function rulesCard() {
  if (D.menuCats === undefined) { D.menuCats = []; sb.from("menu_categories").select("id,name,sort").eq("business_id", BID).order("sort").then(({ data }) => { if (data?.length) { D.menuCats = data; if (location.hash.includes("loyalty")) render(); } }); }
  const p = D.prog || {}, picked = new Set(p.reward_categories || []), cats = D.menuCats || [];
  return `<form class="card" id="lr-form" onsubmit="return false" style="margin-top:16px"><div class="card-head"><h2>Card rules</h2></div>
    <label class="check"><input type="checkbox" id="lr-optin" ${p.card_optin ? "checked" : ""}> <span><b>Give cards on request</b>: only customers you give a card to (tick "Give loyalty card" on the POS bill) collect visits</span></label>
    <div class="fields" style="margin-top:12px"><div class="field"><label for="lr-days">Card valid for (days)</label><input id="lr-days" type="number" min="0" max="3650" value="${+p.card_days || 0}"><span class="help">0 = never expires. An expired card starts again from visit 1.</span></div>
      <div class="field"><label for="lr-scope">Rewards are on</label><input id="lr-scope" value="${esc(p.reward_scope || "")}" placeholder="e.g. coffee" maxlength="40"><span class="help">Shown as "20% off coffee". Leave empty for the whole bill.</span></div></div>
    ${cats.length ? `<fieldset style="border:0;padding:0;margin:12px 0 0"><legend class="small" style="font-weight:700;margin-bottom:6px">Only these menu sections get the reward (none ticked = whole bill)</legend>
      <div class="row" style="flex-wrap:wrap;gap:6px 16px">${cats.map((c) => `<label class="check"><input type="checkbox" data-lrcat="${c.id}" ${picked.has(c.id) ? "checked" : ""}> ${esc(c.name)}</label>`).join("")}</div></fieldset>` : ""}
    <label class="check" style="margin-top:12px"><input type="checkbox" id="lr-pos" ${p.pos_rewards ? "checked" : ""}> <span><b>POS takes the reward off the bill by itself</b> (visit 1 → 10% off, and so on)</span></label>
    <div class="modal-foot" style="justify-content:flex-start"><button type="button" class="btn primary" data-a="lr-save" ${canWrite() ? "" : "disabled"}>Save card rules</button></div></form>`;
}
function pointsCard(no = 2) {
  const P = D.prog || {}, val = (k, d) => esc(P[k] ?? d), per100 = +(P.points_per_100 ?? 1), spend = 1000;
  return `<div class="card" style="margin-top:16px" id="pt-card"><div class="card-head"><h2>${no}. ⭐ Points, like malls</h2></div>
    <p class="muted small" style="margin-top:-6px">Customers earn points on every bill and use them as money off on a later visit. You set everything.</p>
    <div class="pt-rule"><span>On a bill of</span><span class="pt-in">₹ <input id="pt-spend" type="number" min="1" step="1" value="${spend}" aria-label="Bill amount"></span><span>customers get</span><span class="pt-in"><input id="pt-get" type="number" min="0" step="0.5" value="${+(per100 * spend / 100).toFixed(2)}" aria-label="Points earned"> points</span></div>
    <div class="fields" style="margin-top:12px">
      <div class="field"><label for="pt-val">1 point is worth ₹</label><input id="pt-val" type="number" min="0.01" max="100" step="0.01" value="${val("point_value", 1)}"><span class="help">e.g. 1 or 5</span></div>
      <div class="field"><label for="pt-min">Can use points once they have</label><input id="pt-min" type="number" min="0" step="1" value="${val("points_min_redeem", 50)}"></div>
      <div class="field"><label for="pt-max">Points can pay up to (% of a bill)</label><input id="pt-max" type="number" min="1" max="100" step="1" value="${val("points_max_pct", 50)}"></div></div>
    <input id="pt-earn" type="hidden" value="${per100}">
    <p class="note" id="pt-ex" style="margin-top:12px">${ptsExample(P)}</p>
    <div class="modal-foot" style="justify-content:flex-start"><button type="button" class="btn primary" data-a="pts-save" ${canWrite() ? "" : "disabled"}>Save points</button></div></div>`;
}
// Points per ₹100 from the "On a bill of ₹X customers get Y points" rule
const ptsPer100 = () => { const sp = +$("#pt-spend")?.value || 0, g = +$("#pt-get")?.value || 0; return sp > 0 ? Math.round((g / sp) * 100 * 10000) / 10000 : 0; };
function ptsExample(P) {
  const e = +P.points_per_100 || 0, v = +P.point_value || 1, mn = +P.points_min_redeem || 0, mx = +P.points_max_pct || 50;
  if (!e) return "Set how many points customers earn per ₹100.";
  const back = (e * v); return `On a ₹1,000 bill the customer earns <b>${nfmt(Math.floor(e * 10))} points</b> (worth ${inr(Math.floor(e * 10) * v)}), so they get <b>${back % 1 ? back.toFixed(1) : back}% back</b>. They can start using points at ${nfmt(mn)} points, and points can pay up to ${mx}% of a bill.`;
}
// Counter: find a customer by mobile, name or last digits, then add a stamp (log a visit, rewards apply on their own) or send their card.
let LYT = "counter", LQ = "";
const lyFind = (qs) => { const t = qs.trim().toLowerCase(), d = t.replace(/\D/g, ""); if (!t) return [];
  return D.customers.filter((c) => (d.length >= 3 && String(c.phone || "").replace(/\D/g, "").includes(d)) || (!d && (c.name || "").toLowerCase().includes(t))).slice(0, 12); };
const lyRow = (c) => { const N = D.prog.stamps, st = Math.min(c.stamps || 0, N), nx = nextReward(st, D.prog, D.rewards);
  return `<div class="item"><div class="grow"><b>${esc(c.name)}</b> <span class="muted small num">${esc(prettyPhone(c.phone || ""))}</span><div class="muted small">${ptsOn() ? `<b>⭐ ${nfmt(c.points || 0)} pts</b> · ` : ""}${loyOn() ? `${st}/${N} stamps · ` : ""}${!loyOn() ? "" : nx ? (nx.visit === st + 1 ? "<b>Reward on this visit: " + esc(rwLabel(nx.r)) + "</b> · " : `Visit ${nx.visit}: ` + esc(rwLabel(nx.r)) + " · ") : "Card complete · "}${c.visits || 0} visits${rhy(c)?.missed >= 2 ? ` · <span class="pill bad">Lapsed</span>` : ""}</div>
    ${loyOn() ? `<div class="bar" style="margin-top:6px;max-width:280px"><i style="width:${Math.round((st / N) * 100)}%"></i></div>` : ""}</div>
    <button class="btn sm primary" data-a="cust-visit" data-id="${c.id}" ${canWrite() ? "" : "disabled"}>${loyOn() ? "+ Stamp / use reward" : "+ Visit / use points"}</button><button class="btn sm" data-a="card" data-id="${c.id}">Card & link</button></div>`; };
function lyCounter() {
  const found = lyFind(LQ), d = LQ.replace(/\D/g, "");
  return `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Find a customer</h2></div>
    <input id="ly-q" type="search" value="${esc(LQ)}" placeholder="Mobile number, last 4 digits or name" autocomplete="off" style="width:100%;font-size:17px" aria-label="Search customers">
    <div id="ly-res" style="margin-top:10px">${lyResults(found, d)}</div>
    <p class="small muted" style="margin:10px 0 0">Adding a stamp logs the visit: the card fills up and any reward due is applied automatically. New customer? Tap <b>Give a new card</b>, or just log a visit with their number.</p></div>`;
}
const lyResults = (found, d) => !LQ.trim() ? "" : found.length ? `<div class="list">${found.map(lyRow).join("")}</div>`
  : `<div class="empty" style="padding:12px">No customer found.${d.length >= 10 ? ` <button class="btn sm primary" data-a="ly-newvisit" data-id="${esc(d)}">Give a card to ${esc(d)}</button>` : ""}</div>`;
async function lyMsgs() {
  const el = $("#ly-msgs"); if (!el) return;
  [D.autoRules, D.autoPrev, D.autoLog, D.waRates] = await Promise.all([q(sb.from("auto_msgs").select("*").eq("business_id", BID)).catch(() => []), q(sb.rpc("auto_msgs_preview", { p_business: BID })).catch(() => ({})),
    q(sb.from("auto_msg_log").select("kind,status,created_at").eq("business_id", BID).order("created_at", { ascending: false }).limit(200)).catch(() => []), D.waRates ? D.waRates : D.RES ? null : q(sb.rpc("wa_custom_rates", { p_business: BID })).catch(() => null)]);
  const live = (D.coupons || []).filter((k) => k.active && couponStatus(k)[1] !== "bad"), holders = (D.customers || []).filter((c) => c.stamps > 0 || c.cards_completed).length;
  const R = D.waRates, rate = (k) => (R && +R[k] ? rateFmt(+R[k]) + (ownRates() ? " + GST" : "") : null);
  el.innerHTML = `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Send messages</h2></div>
      <p class="muted small" style="margin-top:-6px">Send an offer or update to your card holders on WhatsApp, or send one customer their card from <b>Give & stamp</b> → <b>View card</b>.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" data-a="wa-compose" data-aud="holders">${ico("send")} Send a message to ${holders} card holders</button><button class="btn" data-lyt-go="coupons">${ico("tag")} Make an offer first</button></div></div>
    <div class="card ly-credits" style="margin-bottom:16px"><div class="card-head"><h2>${D.RES ? "Credits" : "Credits & rates"}</h2><button class="btn sm" data-a="ly-buy">${ico("plus")} ${D.RES ? "Add credits" : "Buy credits"}</button></div>
      <div class="grid g2" style="gap:10px">
        <div class="ly-cr"><b class="num">${nfmt(D.walletU || 0)}</b><span>utility credits left</span><span class="small muted">Thank-you, reward used and loyalty reminders${rate("utility") ? ` · <b>${rate("utility")} per message</b>` : ""}</span></div>
        <div class="ly-cr"><b class="num">${nfmt(D.wallet || 0)}</b><span>promotional credits left</span><span class="small muted">Birthday, we miss you, offer ending and offers you send${rate("marketing") ? ` · <b>${rate("marketing")} per message</b>` : ""}</span></div></div>
      <p class="small muted" style="margin:10px 0 0">1 message = 1 credit. ${D.RES ? "" : "Rates are what you pay when you buy exact credits; packs cost less per message. "}Failed messages are refunded. Nothing is sent while a reminder is off or you have no credits of its type.</p></div>
    ${lyModes(rate)}
    ${remindersCard(["visit_update", "reward_used", "loyalty", "win_back", "birthday", "offer_expiry"], "Send reminders", "Switch each one on (yes) or off (no). Thank-you and reward messages go right after a visit; the others go out every morning around 10 am to customers who are due.").replace('style="margin-top:16px"', "")}`;
  $$("#ly-msgs [data-lyt-go]").forEach((b) => (b.onclick = (e) => { e.preventDefault(); LYT = b.dataset.lytGo; render(); }));
}
function lyRead() {
  if (!$("#ly-form")) return; const d = LD;
  d.name = $("#ly-name").value; d.stamps = Math.max(2, Math.min(20, parseInt($("#ly-n").value, 10) || d.stamps));
  d.final = { type: $("#ly-f-type").value, value: +$("#ly-f-val").value || 0, max_discount: +($("#ly-f-max")?.value || 0), note: $("#ly-f-note").value };
  d.mids = $$("[data-mid]").map((row) => ({ visit_no: +row.querySelector("[data-ly=visit]").value, type: row.querySelector("[data-ly=type]").value, value: +row.querySelector("[data-ly=value]").value || 0, max_discount: 0, note: row.querySelector("[data-ly=note]").value }));
}
const lyPreview = () => { const L = compiled(); $("#ly-preview").innerHTML = loyaltyCard({ bizName: D.biz.name, prog: L, rewards: L.rewards, customer: sample(L.stamps) }); };
after.loyalty = () => {
  $$("[data-lyt]").forEach((b) => (b.onclick = () => { LYT = b.dataset.lyt; render(); }));
  $$("[data-lyt-go]").forEach((b) => (b.onclick = (e) => { e.preventDefault(); LYT = b.dataset.lytGo; render(); scrollTo(0, 0); }));
  $$('input[name="ly-kind"]').forEach((r) => (r.onchange = () => lySetKind(r.value).catch((e) => { toast(e.message || "Couldn't save", "bad"); render(); })));
  if (LYT === "scratch") return lyScratch();
  if (LYT === "selfin") return lySelfin();
  if (LYT === "join") return lyJoin();
  if (LYT === "counter") return lyReqWait();
  if (LYT === "msgs") { lyMsgs(); $("#ly-msgs").addEventListener("change", (e) => { if (e.target.matches('[data-am="enabled"]')) e.target.closest("[data-auto]").querySelector('[data-a="am-save"]').click(); }); return; }
  const qi = $("#ly-q"); if (qi) { qi.focus(); const n = qi.value.length; qi.setSelectionRange(n, n);
    qi.oninput = () => { LQ = qi.value; $("#ly-res").innerHTML = lyResults(lyFind(LQ), LQ.replace(/\D/g, "")); };
    qi.onkeydown = (e) => { if (e.key === "Enter") { const f = lyFind(LQ); if (f.length === 1) $("#ly-res [data-a=cust-visit]")?.click(); } }; }
  const pc = $("#pt-card"); if (pc) pc.addEventListener("input", () => { $("#pt-earn").value = ptsPer100(); $("#pt-ex").innerHTML = ptsExample({ points_per_100: ptsPer100(), point_value: $("#pt-val").value, points_min_redeem: $("#pt-min").value, points_max_pct: $("#pt-max").value }); });
  const f = $("#ly-form"); if (!f) return;
  f.addEventListener("input", (e) => { if (e.target.tagName === "INPUT" && e.target.type !== "checkbox" && e.target.id !== "ly-n") { lyRead(); lyPreview(); } });
  f.addEventListener("change", (e) => { lyRead(); if (e.target.tagName === "SELECT" || e.target.id === "ly-n") render(); else lyPreview(); });
};
function ptsAdjust(c) {
  const pv = +D.prog.point_value || 1;
  formModal({ title: `${c.name}'s points`, submitLabel: "Save", values: { kind: "use", pts: "", note: "" },
    fields: [{ key: "kind", label: `Balance: ${nfmt(c.points || 0)} points (worth ${inr((c.points || 0) * pv)})`, type: "select", full: true, options: [["use", "Use points (take away)"], ["add", "Add points (bonus / correction)"]] },
      { key: "pts", label: "Points", type: "number", required: true, min: 1 }, { key: "note", label: "Note", placeholder: "e.g. Used on gaming bill, Birthday bonus" }],
    onSave: async (v) => { const n = Math.round(+v.pts || 0); if (n <= 0) throw new Error("Enter the number of points");
      const left = await q(sb.rpc("adjust_points", { p_business: BID, p_customer: c.id, p_delta: v.kind === "use" ? -n : n, p_note: v.note }));
      await reload("customers"); toast(v.kind === "use" ? `${n} points used (${inr(n * pv)} off). ${nfmt(left)} left` : `${n} points added. Balance ${nfmt(left)}`); softRender(); } });
}
function cardModal(c) {
  openModal(`<div class="modal-head"><h2>${esc(c.name)}'s loyalty card</h2><button class="btn ghost" data-close>Close</button></div>
    <div style="display:flex;justify-content:center">${loyaltyCard({ bizName: D.biz.name, prog: D.prog, rewards: D.rewards, customer: c })}</div>
    ${D.prog?.points_enabled ? `<p class="center" style="margin:10px 0 0"><b>⭐ ${nfmt(c.points || 0)} points</b> <span class="muted small">worth ${inr((c.points || 0) * (+D.prog.point_value || 1))}</span></p>` : ""}
    <div id="sc-cust"></div>
    <div class="note" style="margin-top:14px"><b>Their own digital card.</b> Send this link once. It always shows their latest stamps${D.prog?.points_enabled ? ", points" : ""}${D.prog?.scratch_enabled ? " and scratch cards" : ""}, and staff scan its QR at the counter to add a visit.</div>
    <div class="row" style="margin-top:10px;flex-wrap:wrap;gap:8px">${sendCardBtns(c)}</div>
    <div class="modal-foot"><button class="btn" data-a="card-full" data-id="${c.id}">Show full screen</button>${waBtn("Send stamp update", `data-a="wa-one" data-id="${c.id}" data-tpl="loyalty_update"`, "")}</div>`);
  scFor(c.id).then((list) => { const box = $("#sc-cust"); if (!box || !list.length) return; const today = new Date().toISOString().slice(0, 10);
    box.innerHTML = `<div class="card" style="box-shadow:none;border:1px solid var(--line);margin-top:12px;padding:12px"><b>🎁 Scratch card prizes to use</b>${list.map((x) => `<div class="item sc-item small"><div class="grow">${x.scratched_at ? esc(x.label) : "Not scratched yet (prize shows when used)"}<span class="muted">${x.expires_at ? (x.expires_at < today ? "expired" : "use by " + fmtShort(x.expires_at)) : ""}</span></div>${canWrite() && !(x.expires_at && x.expires_at < today) && !["points", "none"].includes(x.type) ? `<button class="btn sm primary" data-a="sc-use" data-id="${x.id}" data-label="${esc(x.scratched_at ? x.label : "the scratch prize")}">Use</button>` : ""}</div>`).join("")}</div>`; });
}

/* ---------- WhatsApp ---------- */
let WA = { aud: "all", tpl: null, params: [] };
// Two kinds of WhatsApp credits, matching Meta's message categories
const CREDIT = {
  marketing: { name: "Promotional credits", short: "promotional", for: "Offers and coupons, festival greetings, birthday wishes, \u201cwe miss you\u201d messages and Google review requests." },
  utility: { name: "Utility credits", short: "utility", for: "Loyalty stamp and reward updates, and service updates like order or appointment confirmations. Much cheaper." },
};
const kindOf = (t) => (t?.category === "utility" ? "utility" : "marketing");
const balOf = (t) => (kindOf(t) === "utility" ? D.walletU || 0 : D.wallet || 0);
const balText = () => `<b class="num">${nfmt(D.wallet || 0)}</b> promotional · <b class="num">${nfmt(D.walletU || 0)}</b> utility credits`;
/* Type your own quantity of each credit type */
const customBuy = () => { const r = D.waRates; if (!r) return "";
  const row = (k, id) => `<div class="field"><label for="${id}">${CREDIT[k].name} <span class="muted small num">${rateFmt(+r[k])} each${ownRates() ? " + GST" : ""}</span></label><input id="${id}" type="number" min="0" step="1" inputmode="numeric" placeholder="0"><span class="small muted">${esc(CREDIT[k].for)}</span></div>`;
  return `<div class="card" style="background:var(--surface-2, #f7f7f5);box-shadow:none;margin-top:10px"><h3 style="margin:0 0 4px">Buy exactly what you need</h3><p class="small muted" style="margin:0 0 12px">${ownRates() ? "Type how many of each. Your rates are shown above." : "Type how many of each. Packs below cost less per message."}</p>
    <div class="fields">${row("marketing", "cb-m")}${row("utility", "cb-u")}</div>
    <div class="row" style="justify-content:space-between;margin-top:12px;gap:10px;flex-wrap:wrap"><span id="cb-total" class="num">${cbTotalTxt({ total: 0, gst: 0, pay: 0 })}</span>
    <button class="btn primary" data-a="buy-custom" ${D.biz.status === "active" ? "" : "disabled"}>Buy credits</button></div><p id="cb-err" class="small" style="color:var(--bad);margin:6px 0 0"></p></div>`; };
const customTotal = () => { const r = D.waRates || {}, m = Math.max(0, Math.floor(+($("#cb-m")?.value || 0))), u = Math.max(0, Math.floor(+($("#cb-u")?.value || 0)));
  const total = Math.round((m * +r.marketing + u * +r.utility) * 100) / 100, gst = ownRates() ? Math.round(total * +r.gst) / 100 : 0;
  return { m, u, total, gst, pay: Math.round((total + gst) * 100) / 100 }; };
// Own rates: credits, then GST on its own line, then the total to pay (the database works out the same when you buy)
const cbTotalTxt = (t) => ownRates() ? `<span style="display:inline-grid;grid-template-columns:auto auto;gap:2px 14px"><span>Credits</span><b>${inr2(t.total)}</b><span>GST ${+D.waRates.gst}%</span><b>${inr2(t.gst)}</b><span>Total to pay</span><b>${inr2(t.pay)}</b></span>` : `Total: <b>${inr2(t.total)}</b>${plusGst()}`;
document.addEventListener("input", (e) => { if (e.target.id === "cb-m" || e.target.id === "cb-u") { const t = $("#cb-total"); if (t) t.innerHTML = cbTotalTxt(customTotal()); } });
const packGroups = (packs, compact = false) => ownRates() ? "" : ["marketing", "utility"].map((k) => { const list = packs.filter((p) => (p.kind || "marketing") === k); if (!list.length) return "";
  return `<div style="margin-top:${compact ? 10 : 16}px"><h3 style="margin:0 0 2px">${CREDIT[k].name}</h3><p class="small muted" style="margin:0 0 10px">For: ${esc(CREDIT[k].for)}</p>
    ${compact ? `<div class="list">${list.map((p) => `<div class="item"><div class="grow"><b>${esc(p.name)}</b><span class="muted small num">${nfmt(p.credits)} messages · ${inr2(p.price / p.credits)}/message</span></div><b class="num">${inr(p.price)}${plusGst()}</b><button class="btn sm primary" data-a="buy-pack" data-id="${p.id}">Buy</button></div>`).join("")}</div>`
      : `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(190px,1fr))">${list.map((p) => `<div class="coupon" style="border-style:solid"><b style="font-size:16px">${esc(p.name)}</b><div class="num"><b style="font-size:22px">${nfmt(p.credits)}</b> messages</div><div class="muted small num">${inr(p.price)}${plusGst()} · ${inr2(p.price / p.credits)}/message</div><button class="btn sm primary" data-a="buy-pack" data-id="${p.id}" ${D.biz.status === "active" ? "" : "disabled"}>Buy</button></div>`).join("")}</div>`}</div>`; }).join("");
VIEWS.whatsapp = () => `<div id="wa-view"><div class="loading"><span class="spinner"></span></div></div>`;
after.whatsapp = async () => {
  const [packs, tpls, bcs, ledger] = await Promise.all([
    D.RES ? [] : q(sb.from("wa_credit_packs").select("*").eq("active", true).order("sort")), q(sb.from("wa_templates").select("*").eq("active", true).order("created_at")),
    q(sb.from("broadcasts").select("*").eq("business_id", BID).order("created_at", { ascending: false }).limit(20)), q(sb.from("wa_ledger").select("*").eq("business_id", BID).order("created_at", { ascending: false }).limit(15)),
  ]);
  D.tpls = tpls; D.packs = packs;
  D.waRates = D.RES ? null : await q(sb.rpc("wa_custom_rates", { p_business: BID })).catch(() => null);
  const note = D.RES ? "" : D.settings.whatsapp?.price_note || "";
  const packsHtml = D.RES ? "" : customBuy() + packGroups(packs);
  const el = $("#wa-view"); if (!el) return;
  D.autoRules = await q(sb.from("auto_msgs").select("*").eq("business_id", BID)).catch(() => []);
  D.waReport = await q(sb.rpc("wa_delivery_report", { p_business: BID })).catch(() => null);
  D.autoPrev = await q(sb.rpc("auto_msgs_preview", { p_business: BID })).catch(() => ({}));
  D.autoLog = await q(sb.from("auto_msg_log").select("kind,status,created_at").eq("business_id", BID).order("created_at", { ascending: false }).limit(200)).catch(() => []);
  const promo = packs.filter((p) => (p.kind || "marketing") === "marketing"), perMsg = promo.length ? [Math.min(...promo.map((p) => p.price / p.credits)), Math.max(...promo.map((p) => p.price / p.credits))] : null;
  D.perMsg = perMsg;
  const sg = segments(), histCard = `<div class="card"><div class="card-head"><h2>Credit history</h2></div>${ledger.length ? `<div class="list">${ledger.map((x) => `<div class="item small"><div class="grow">${esc(x.reason)} <span class="muted">${x.kind === "utility" ? "utility" : "promotional"} · ${fmtDT(x.created_at)}</span></div><b class="num" style="color:${x.delta > 0 ? "var(--good)" : "var(--ink-2)"}">${x.delta > 0 ? "+" : ""}${x.delta}</b></div>`).join("")}</div>` : `<div class="empty">No credits used yet.</div>`}</div>`;
  const tabs = [["reminders", "Reminders"], ["broadcast", "Broadcast"], ["templates", "Templates"], ["credits", "Credits & report"]];
  if (!tabs.some((x) => x[0] === WA.tab)) WA.tab = waOn() ? "reminders" : "credits";
  const top = head("WhatsApp", waOn() ? `Balance: ${balText()}. Charges apply per message.` : "Optional. Reminders, offers and updates to your customers from a verified WhatsApp business number. Charges apply per message.", waOn() ? `<button class="btn" data-a="wa-buy">${ico("plus")} Buy credits</button>` : "")
    + `<div class="tabs" role="tablist" style="margin-bottom:16px;max-width:720px">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${WA.tab === k}" data-wa-tab="${k}">${l}</button>`).join("")}</div>`;
  let body = "";
  if (WA.tab === "reminders" && hasMod("loyalty") && !EDU()) body = `<div class="card"><h2>Reminders are on the Loyalty card page now</h2><p class="muted">Thank-you, reward, loyalty, birthday, we miss you and offer ending reminders, with their rates and your credits, are all in one place.</p><button class="btn primary" data-a="ly-reminders">Open reminders →</button></div>`;
  else if (WA.tab === "reminders") body = (waOn() ? "" : `<p class="note" style="margin-bottom:12px">Buy credits under <b>Credits &amp; report</b> to start sending. You can set reminders up now; nothing is sent until you have credits.</p>`) + remindersCard().replace('style="margin-top:16px"', "");
  else if (WA.tab === "credits") body = (waOn() ? "" : `<div class="card" style="margin-bottom:16px"><h2>How charges work</h2><p>Buy prepaid credits; each message uses 1 credit of its type. <b>Promotional</b> messages (offers, wishes, review requests) use promotional credits; <b>utility</b> messages (loyalty and visit updates) use the cheaper utility credits. Failed messages are refunded automatically.</p>${D.biz.status === "active" ? "" : `<p class="note" style="margin-top:10px">Your plan needs to be active before you can buy credits.</p>`}</div>`)
    + (D.RES ? `<div style="margin-bottom:16px">${resCard("Add WhatsApp credits", "To add credits:", `Hi ${D.reseller?.name || ""}, this is ${D.biz.name}. I'd like to add WhatsApp credits.`)}</div>` : `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Buy credits</h2></div>${packsHtml}${note ? `<p class="small muted" style="margin-top:10px">${esc(note)}</p>` : ""}</div>`) + `<div class="grid g2">${deliveryCard(bcs)}${histCard}</div>`;
  else if (WA.tab === "templates") body = hasMod("bulk_whatsapp") ? `<div id="tpl-view"></div>` : bulkUpsell().replace('style="margin-top:16px"', "");
  else if (!hasMod("bulk_whatsapp")) body = bulkUpsell().replace('style="margin-top:16px"', "");
  else {
    if (!WA.tpl && tpls.length) WA.tpl = tpls[0].id;
    const t = tpls.find((x) => x.id === WA.tpl) || tpls[0], aud = audience(WA.aud).filter((c) => c.phone), cost = aud.length * (t?.credits_per_message || 1);
    const auto = (lab) => /business/i.test(lab); // filled in for you
    (t?.params || []).forEach((p, i) => { if (auto(p)) WA.params[i] = D.biz.name; else if (WA.params[i] == null) WA.params[i] = defaultParam(p); });
    const preview = t ? t.body_preview.replace(/\{\{(\d+)\}\}/g, (m, n) => (n === "1" ? (aud[0]?.name || "Priya").split(" ")[0] : WA.params[n - 2] || `[${t.params[n - 2] || "…"}]`)) : "";
    body = `<div class="grid g2">
    <div class="card"><div class="card-head"><h2>New broadcast</h2></div>
      <div class="fields">
        <div class="field"><label for="wa-aud">Send to</label><select id="wa-aud">${Object.entries(sg).map(([k, [l, list]]) => `<option value="${k}" ${WA.aud === k ? "selected" : ""}>${l} (${list.length})</option>`).join("")}${allTags().map((x) => `<option value="tag:${esc(x)}" ${WA.aud === "tag:" + x ? "selected" : ""}>Group: ${esc(x)} (${D.customers.filter((c) => (c.tags || []).includes(x)).length})</option>`).join("")}</select></div>
        <div class="field"><label for="wa-tpl">Message</label><select id="wa-tpl">${tpls.map((x) => `<option value="${x.id}" ${t?.id === x.id ? "selected" : ""}>${esc(x.title)}</option>`).join("")}</select></div>
      </div>
      ${(t?.params || []).map((p, i) => (auto(p) ? "" : `<div class="field" style="margin-top:12px"><label for="wa-p${i}">${esc(p)}</label><input id="wa-p${i}" data-wp="${i}" value="${esc(WA.params[i] ?? "")}"></div>`)).join("")}
      <div class="row" style="margin-top:14px;justify-content:space-between"><span class="small">${aud.length} customers × ${t?.credits_per_message || 1} ${CREDIT[kindOf(t)].short} credit = <b class="num">${nfmt(cost)} credits</b>${cost > balOf(t) ? ` <span class="pill bad">Not enough ${CREDIT[kindOf(t)].short} credits</span>` : ""}</span>
        <button class="btn primary" data-a="wa-send" ${aud.length && cost <= balOf(t) && t ? "" : "disabled"}>${ico("send")} Send to ${aud.length}</button></div>
    </div>
    <div class="card"><div class="card-head"><h2>Preview</h2></div><div class="bubble" id="wa-prev">${esc(preview)}</div><p class="small muted" style="margin-top:12px">WhatsApp only allows approved wording, so you fill in the blanks. Your business name is added for you. Want different wording? Write it under <b>Templates</b>.</p></div>
  </div>`;
  }
  el.innerHTML = top + body;
  $$("[data-wa-tab]").forEach((b) => (b.onclick = () => { WA.tab = b.dataset.waTab; history.replaceState(null, "", "#whatsapp"); after.whatsapp(); }));
  $$('[data-am="enabled"]').forEach((cb) => (cb.onchange = () => cb.closest("[data-auto]").querySelector('[data-a="am-save"]').click()));
  if (WA.tab === "templates" && hasMod("bulk_whatsapp")) return after.templates(true);
  if (WA.tab !== "broadcast" || !$("#wa-aud")) return;
  $("#wa-aud").onchange = (e) => { WA.aud = e.target.value; after.whatsapp(); };
  $("#wa-tpl").onchange = (e) => { WA.tpl = e.target.value; WA.params = []; after.whatsapp(); };
  $$("[data-wp]").forEach((inp) => (inp.oninput = () => { WA.params[+inp.dataset.wp] = inp.value; const tt = tpls.find((x) => x.id === WA.tpl) || tpls[0], aud = audience(WA.aud).filter((c) => c.phone);
    $("#wa-prev").textContent = tt.body_preview.replace(/\{\{(\d+)\}\}/g, (m, n) => (n === "1" ? (aud[0]?.name || "Priya").split(" ")[0] : WA.params[n - 2] || `[${tt.params[n - 2]}]`)); }));
};
/* ---------- Automatic reminders (every plan, optional, charged per message) ---------- */
const AUTO = {
  birthday: { t: "Birthday wish", when: "days before their birthday", d: 3, times: false, offer: "Birthday treat in the message", ex: "Happy birthday Priya! 🎂 Everyone at {biz} wishes you a wonderful year. Enjoy {offer} this week." },
  visit_update: { t: "Welcome / thank-you after each visit", instant: true, util: true, ex: "Hi Priya, thank you for visiting {biz} today. Bill paid: ₹450. Your loyalty card at this store now has {stamps} stamps, and your next reward is {next}. You can see your card any time here: (card link)", help: "Sent straight after you save a visit. Needs the loyalty card." },
  reward_used: { t: "Reward or coupon used", instant: true, util: true, ex: "Hi Priya, you have used your loyalty reward ({used}) at {biz} today and saved ₹(amount). Your loyalty card at this store now has {after} stamps. You can see your card any time here: (card link)", help: "Sent instead of the thank-you when a reward or coupon was used on the visit." },
  loyalty: { t: "Loyalty reward reminder", util: true, when: "days after their last visit", d: 7, times: true, ex: "Hi Priya, thank you for your visit! Your {biz} loyalty card now has {stamps} stamps. Your next reward: {next}." },
  offer_expiry: { t: "Offer ending reminder", when: "days before an offer ends", d: 3, times: true, ex: "Hi Priya! 🎉 {biz} has a treat for you: {coupon}. Valid till {till}.", help: "Goes to customers who visited in the last 120 days, for offers marked 'show to customers'." },
  win_back: { t: "We miss you", when: "days after their last visit", d: 30, times: true, offer: "Offer in the message", ex: "Hi Priya, it's been a while! We'd love to see you again at {biz}. Here's {offer} on your next visit." },
};
// Example numbers in reminder previews come from this business's own loyalty card.
function loyEx() {
  const N = Math.max(2, +D.prog?.stamps || 10), at = Math.min(N - 1, Math.max(1, Math.ceil(N / 3))), nx = nextReward(at, D.prog || { stamps: N }, D.rewards);
  const r1 = (D.rewards || []).find((r) => +r.visit_no < N) || (D.rewards || [])[0];
  return { stamps: `${at} of ${N}`, next: nx ? `${rwLabel(nx.r)} on visit ${nx.visit}` : "a reward on your next visits", used: r1 ? rwLabel(r1) : "10% off", after: `0 of ${N}` };
}
function remindersCard(only, title = "Automatic reminders", intro) {
  const rule = (k) => (D.autoRules || []).find((r) => r.kind === k) || { kind: k, enabled: false, days: AUTO[k].d, times: 1, gap_days: 3, offer: "", daily_cap: 50 };
  const sentMonth = (k) => (D.autoLog || []).filter((l) => l.kind === k && l.status === "sent" && l.created_at >= new Date(Date.now() - 30 * 864e5).toISOString()).length;
  const pm = ownRates() ? ` (${rateFmt(D.waRates.marketing)} + GST)` : D.perMsg ? ` (about ${inr2(D.perMsg[0])}–${inr2(D.perMsg[1])})` : "";
  return `<div class="card" style="margin-top:16px"><div class="card-head"><h2>${title}</h2><span class="pill">Optional</span></div>
    <p class="small muted" style="margin-top:-6px">${intro ? intro + " " : "Flip a switch to turn a reminder on or off. Reminders go out every morning around 10 am to the customers who are due. "}<b>Charges apply:</b> each message uses 1 credit of the type shown on the reminder. Nothing is sent while a reminder is off or you have no credits of that type.</p>
    <div class="auto-grid">${(only || Object.keys(AUTO)).map((k) => { const r = rule(k), a = AUTO[k], loyOff = (k === "loyalty" || a.instant) && !hasMod("loyalty");
      const L = loyEx(), ex = a.ex.replace("{biz}", D.biz.name).replace("{card}", D.prog?.name || "Loyalty").replace("{offer}", r.offer || "a special treat")
        .replace("{coupon}", (() => { const k = (D.coupons || []).find((x) => couponStatus(x)[1] !== "bad" && x.active); return k ? `${couponDeal(k)} with code ${k.code}` : "20% off with code DIWALI20"; })())
        .replace("{till}", (() => { const k = (D.coupons || []).find((x) => x.active && x.expiry); return k ? fmtShort(k.expiry) : fmtShort(new Date(Date.now() + 7 * 864e5)); })())
        .replace("{stamps}", L.stamps).replace("{next}", L.next).replace("{used}", L.used).replace("{after}", L.after);
      return `<div class="auto ${r.enabled ? "on" : ""}" data-auto="${k}">
        <div class="row" style="justify-content:space-between;align-items:center"><b>${a.t} <span class="pill ${a.util ? "info" : ""}" style="font-weight:500">${a.util ? "utility" : "promotional"}</span></b><label class="switch"><input type="checkbox" data-am="enabled" ${r.enabled ? "checked" : ""} ${loyOff ? "disabled" : ""} aria-label="Turn ${a.t} on"><span></span></label></div>
        <p class="small am-rate">${r.enabled ? "<b>On</b>" : "Off"} · ${D.waRates && +D.waRates[a.util ? "utility" : "marketing"] ? `${rateFmt(+D.waRates[a.util ? "utility" : "marketing"])}${ratePlus()} per message, ` : ""}uses ${a.util ? "utility" : "promotional"} credits (<b class="num">${nfmt(a.util ? D.walletU || 0 : D.wallet || 0)}</b> left)</p>
        <div class="bubble small">${esc(ex)}</div>
        ${a.instant ? "" : `<div class="auto-f"><label>Send <input type="number" min="0" max="365" data-am="days" value="${r.days}" aria-label="Days"> ${a.when}</label>
          ${a.times ? `<label>Up to <input type="number" min="1" max="5" data-am="times" value="${r.times}" aria-label="Times"> time(s), every <input type="number" min="1" max="60" data-am="gap_days" value="${r.gap_days}" aria-label="Gap days"> days</label>` : ""}
          ${a.offer ? `<label class="full">${a.offer}<input data-am="offer" maxlength="80" value="${esc(r.offer)}" placeholder="e.g. 20% off"></label>` : ""}
          <label>At most <input type="number" min="1" max="1000" data-am="daily_cap" value="${r.daily_cap}" aria-label="Daily limit"> messages a day</label></div>`}
        ${a.help ? `<p class="small muted">${a.help}</p>` : ""}
        <p class="small muted">${loyOff ? "Needs the loyalty card." : `${a.instant ? "" : `Due today: <b class="num">${D.autoPrev?.[k] ?? 0}</b> · `}sent in 30 days: <b class="num">${sentMonth(k)}</b>${r.last_note ? ` · last run: ${esc(r.last_note)}` : ""}`}</p>
        ${a.instant ? `<button class="btn sm" data-a="am-save" data-id="${k}" hidden>Save</button>` : `<button class="btn sm" data-a="am-save" data-id="${k}">Save changes</button>`}</div>`; }).join("")}</div></div>`;
}
const KIND_NAME = { birthday: "Birthday wish", loyalty: "Loyalty reminder", offer_expiry: "Offer ending", win_back: "We miss you", visit_update: "Thank-you after visit", reward_used: "Reward used" };
function deliveryCard(bcs) {
  const R = D.waReport || { broadcasts: [], auto: [], problems: [], tracking: false };
  const stat = (x) => `<span class="small num">${x.sent ?? 0} sent${R.tracking ? ` · <b>${x.delivered ?? 0}</b> delivered · ${x.read ?? 0} read` : ""}${(+x.failed || 0) + (+x.failed_later || 0) ? ` · <span style="color:var(--bad)">${(+x.failed || 0) + (+x.failed_later || 0)} failed</span>` : ""}</span>`;
  const list = R.broadcasts.length ? R.broadcasts : bcs;
  return `<div class="card"><div class="card-head"><h2>Message report</h2>${R.tracking ? "" : '<span class="pill">Delivery tracking starting soon</span>'}</div>
    <h3 style="margin:0 0 6px">Broadcasts</h3>${list.length ? `<div class="list">${list.map((b) => `<div class="item"><div class="grow"><b>${esc(b.title)}</b><span class="muted small">${fmtDT(b.created_at)} · ${esc(b.audience)}</span></div>${stat(b)}</div>`).join("")}</div>` : `<div class="empty">No broadcasts yet.</div>`}
    ${R.auto.length ? `<h3 style="margin:14px 0 6px">Automatic messages · last 30 days</h3><div class="list">${R.auto.map((a) => `<div class="item"><div class="grow"><b>${esc(KIND_NAME[a.kind] || a.kind)}</b></div>${stat(a)}</div>`).join("")}</div>` : ""}
    ${R.problems.length ? `<details style="margin-top:12px"><summary class="small">Why some messages failed (${R.problems.length})</summary><div class="list">${R.problems.map((p) => `<div class="item small"><div class="grow"><b class="num">${esc(prettyPhone(p.phone || ""))}</b><span class="muted">${fmtDT(p.at)} · ${esc(KIND_NAME[p.template_name] || p.template_name || "")}</span><span style="color:var(--bad)">${esc(p.error || "Not delivered")}</span></div></div>`).join("")}</div><p class="small muted">Common reasons: the number isn't on WhatsApp, the person blocked business messages, or WhatsApp limits how many offers one person gets. Failed messages are refunded.</p></details>` : ""}</div>`;
}
function bulkUpsell() {
  if (hasMod("bulk_whatsapp")) return "";
  return `<div class="card upsell" style="margin-top:16px"><div><h2>📣 Bulk messaging is in Pro</h2><p class="muted">Send one offer to hundreds of customers in one click, with your own message templates approved by WhatsApp. Starter and Growth can message customers one at a time and use automatic reminders.</p></div>
    <button class="btn primary" data-a="upgrade-to" data-id="bulk_whatsapp">Upgrade to Pro</button></div>`;
}

/* ---------- Message templates (Pro): submit your own for bulk messaging ---------- */
VIEWS.templates = () => `<div id="tpl-view"><div class="loading"><span class="spinner"></span></div></div>`;
// "[Customer name]" and other [Blanks] → WhatsApp's {{1}}, {{2}}… ({{1}} is always the customer's first name)
const tplReadable = (t) => String(t.body_preview || "").replace(/\{\{(\d+)\}\}/g, (m, n) => (n === "1" ? "[Customer name]" : `[${t.params?.[n - 2] || "Detail " + n}]`));
function tplBlanks(text) {
  const labels = [], body = String(text || "").replace(/\{\{(\d+)\}\}/g, (m, n) => (n === "1" ? "[Customer name]" : `[Detail ${n}]`))
    .replace(/\[([^\]\n]{1,40})\]/g, (m, l) => { l = l.trim(); if (/^customer('?s)? (first )?name$/i.test(l)) return "{{1}}";
      let i = labels.findIndex((x) => x.toLowerCase() === l.toLowerCase()); if (i < 0) { labels.push(l); i = labels.length - 1; } return `{{${i + 2}}}`; });
  return { body, labels };
}
after.templates = async (embedded) => {
  const all = await q(sb.from("wa_templates").select("*").order("created_at", { ascending: false }));
  const mine = all.filter((t) => t.business_id === BID), shared = all.filter((t) => !t.business_id);
  const el = $("#tpl-view"); if (!el) return;
  const st = { pending: ["warn", "Waiting for Branditude"], submitted: ["info", "With WhatsApp for approval"], approved: ["good", "Approved"], rejected: ["bad", "Not approved"] };
  el.innerHTML = (embedded ? `<p class="muted" style="margin:0 0 14px;max-width:760px">WhatsApp only allows business messages from approved wording. Write your own here; Branditude checks it and sends it to WhatsApp for approval (usually within a day).</p>` : head("Message templates", "WhatsApp only allows business messages from approved templates. Write yours here; Branditude checks it and sends it to WhatsApp for approval (usually within a day).")) + `
  <div class="grid g2">
    <div class="card"><div class="card-head"><h2>New template</h2></div>
      <div class="fields">
        <div class="field full"><label for="nt-title">Title (for you)</label><input id="nt-title" maxlength="60" placeholder="Diwali offer"></div>
        <div class="field"><label for="nt-cat">Type</label><select id="nt-cat"><option value="marketing">Offer or promotion</option><option value="utility">Update about their account or order</option></select></div>
        <div class="field"><label for="nt-lang">Language</label><select id="nt-lang"><option value="en">English</option><option value="hi">Hindi</option><option value="mr">Marathi</option><option value="gu">Gujarati</option></select></div>
        <div class="field full"><label for="nt-body">Message</label><textarea id="nt-body" rows="5" maxlength="1024" placeholder="Hi [Customer name], this Diwali enjoy [Offer] at ${esc(D.biz.name)}. Valid till [Valid till]."></textarea>
          <div class="row" style="gap:6px;margin-top:6px"><button class="btn sm ghost" type="button" data-ins="[Customer name]">+ Customer name</button><button class="btn sm ghost" type="button" data-ins="[Offer]">+ Offer</button><button class="btn sm ghost" type="button" data-ins="[Date]">+ Date</button></div>
          <p class="small muted">Put anything that changes in square brackets, like <b>[Offer]</b> or <b>[Date]</b>. <b>[Customer name]</b> becomes each customer's first name.</p></div>
      </div>
      <div id="nt-params"></div><div class="bubble" id="nt-prev" style="margin-top:12px">Your preview appears here.</div><p class="err" id="nt-err"></p>
      <div class="row" style="margin-top:12px"><button class="btn" data-a="tpl-ai" type="button">${ico("spark")} Write with AI</button><button class="btn primary" data-a="tpl-submit">Send for approval</button></div>
      <p class="small muted" style="margin-top:8px">Avoid: all-caps, many emojis, links to other businesses, and asking for payments or passwords. Charges apply per message when you send.</p></div>
    <div class="card"><div class="card-head"><h2>Your templates</h2></div>${mine.length ? `<div class="list">${mine.map((t) => `<div class="item"><div class="grow"><b>${esc(t.title)}</b><span class="muted small">${esc(tplReadable(t))}</span>${t.reject_reason ? `<span class="small" style="color:var(--bad)">${esc(t.reject_reason)}</span>` : ""}</div><span class="pill ${st[t.status][0]}">${st[t.status][1]}</span></div>`).join("")}</div>` : `<div class="empty">No templates yet. Approved ones appear in WhatsApp → New broadcast.</div>`}
      <h3 style="margin:18px 0 8px;font-size:16px">Ready-made templates</h3><div class="list">${shared.map((t) => `<div class="item small"><div class="grow"><b>${esc(t.title)}</b><span class="muted">${esc(tplReadable(t))}</span></div></div>`).join("")}</div></div>
  </div>`;
  const body = $("#nt-body"), params = () => {
    const blanks = tplBlanks(body.value).labels, cur = Object.fromEntries([...$$("[data-nts]")].map((i) => [i.dataset.nts, i.value]));
    $("#nt-params").innerHTML = blanks.length ? `<div class="fields" style="margin-top:10px">${blanks.map((l, i) => `<div class="field"><label for="nt-s${i}">Example for [${esc(l)}]</label><input id="nt-s${i}" data-nts="${esc(l)}" value="${esc(cur[l] || "")}" placeholder="${/date|till|valid/i.test(l) ? "14 Nov" : /offer|discount/i.test(l) ? "20% off" : "example"}"></div>`).join("")}</div>` : "";
    prev(); $$("#nt-params input").forEach((x) => (x.oninput = prev)); };
  const prev = () => { const ex = Object.fromEntries([...$$("[data-nts]")].map((i) => [i.dataset.nts.toLowerCase(), i.value]));
    $("#nt-prev").textContent = body.value.replace(/\[([^\]\n]{1,40})\]/g, (m, l) => (/^customer name$/i.test(l.trim()) ? "Priya" : ex[l.trim().toLowerCase()] || m)) || "Your preview appears here."; };
  $$("[data-ins]").forEach((b) => (b.onclick = () => { const t = b.dataset.ins, p0 = body.selectionStart ?? body.value.length; body.value = body.value.slice(0, p0) + t + body.value.slice(body.selectionEnd ?? p0); body.focus(); body.selectionStart = body.selectionEnd = p0 + t.length; params(); }));
  body.oninput = params; params();
};
function defaultParam(label) {
  const l = label.toLowerCase();
  if (l.includes("business")) return D.biz.name; if (l.includes("review link")) return reviewLink(); if (l.includes("card name")) return D.prog?.name || "";
  if (l.includes("valid")) return fmtShort(new Date(Date.now() + 7 * 864e5)); return "";
}
async function sendWA(customerIds, templateName, params, title) {
  const t = (D.tpls || (D.tpls = await q(sb.from("wa_templates").select("*").eq("active", true)))).find((x) => x.name === templateName || x.id === templateName);
  if (!t) throw new Error("This WhatsApp template isn't set up yet. Ask Branditude.");
  const { data, error } = await sb.functions.invoke("whatsapp-send", { body: { business_id: BID, template_id: t.id, customer_ids: customerIds, params, title: title || t.title, audience: customerIds.length === 1 ? "one customer" : audienceLabel(WA.aud) } });
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch {} throw new Error(msg); }
  return data;
}
const audienceLabel = (k) => (k?.startsWith("tag:") ? "Group: " + k.slice(4) : segments()[k]?.[0] || k);
async function waOne(c, tplName) {
  if (!D.tpls) D.tpls = await q(sb.from("wa_templates").select("*").eq("active", true).order("created_at"));
  const tpls = D.tpls; let t = tpls.find((x) => x.name === tplName) || tpls[0]; if (!t) return toast("No WhatsApp templates yet. Ask Branditude.", "error");
  const st = Math.min(c.stamps || 0, D.prog?.stamps || 0), nx = nextReward(st, D.prog || { stamps: 0 }, D.rewards);
  const auto = (label) => { const l = label.toLowerCase(); if (l.includes("stamps")) return `${st} of ${D.prog?.stamps}`; if (l.includes("next reward")) return nx ? `visit ${nx.visit}: ${rwLabel(nx.r)}` : "card complete"; return defaultParam(label); };
  const draw = () => {
    const m = openModal(`<div class="modal-head"><h2>WhatsApp ${esc(c.name.split(" ")[0])}</h2><button class="btn ghost" data-close>Close</button></div>
      <div class="field"><label for="w1-t">Message</label><select id="w1-t">${tpls.map((x) => `<option value="${x.id}" ${x.id === t.id ? "selected" : ""}>${esc(x.title)}</option>`).join("")}</select></div>
      ${t.params.map((p, i) => `<div class="field" style="margin-top:12px"><label for="w1-p${i}">${esc(p)}</label><input id="w1-p${i}" value="${esc(auto(p))}"></div>`).join("")}
      <div class="bubble" id="w1-prev" style="margin-top:14px"></div><p class="small muted" style="margin-top:8px">Uses ${t.credits_per_message} ${CREDIT[kindOf(t)].short} credit · you have ${nfmt(balOf(t))}</p><p class="err" id="w1-err"></p>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn wa" id="w1-send">${ico("send")} Send</button></div>`);
    const prev = () => { m.querySelector("#w1-prev").textContent = t.body_preview.replace(/\{\{(\d+)\}\}/g, (x, n) => (n === "1" ? c.name.split(" ")[0] : m.querySelector("#w1-p" + (n - 2))?.value || "…")); };
    m.querySelectorAll("input").forEach((i) => (i.oninput = prev)); prev();
    m.querySelector("#w1-t").onchange = (e) => { t = tpls.find((x) => x.id === e.target.value); draw(); };
    m.querySelector("#w1-send").onclick = async (e) => {
      e.target.disabled = true;
      try { const r = await sendWA([c.id], t.id, t.params.map((_, i) => m.querySelector("#w1-p" + i).value));
        if (!r.sent) throw new Error("WhatsApp couldn't deliver this message. No credits were used.");
        D.wallet = r.balance; D.walletU = r.utility_balance ?? D.walletU; closeModal(); toast("Sent on WhatsApp");
        if (t.name === "review_request" && c.review_status === "none") { await q(sb.from("customers").update({ review_status: "requested", review_requested_at: new Date().toISOString() }).eq("id", c.id)); await reload("customers"); softRender(); }
      } catch (err) { m.querySelector("#w1-err").textContent = err.message; e.target.disabled = false; }
    };
  };
  draw();
}

/* ---------- Alerts ---------- */
VIEWS.alerts = () => {
  const al = alerts(), rem = [...D.reminders].sort((a, b) => a.done - b.done || String(a.due).localeCompare(String(b.due)));
  return head("Alerts", "Complaints, birthdays, customers drifting away, offers about to end, and your own to-dos.") + `
  <div class="grid g2"><div class="card"><div class="card-head"><h2>Today's alerts</h2><span class="pill ${al.length ? "bad" : "good"}">${al.length}</span></div>${al.length ? `<div class="list">${al.map(alertRow).join("")}</div>` : `<div class="empty">Nothing needs attention.</div>`}</div>
  <div class="card"><div class="card-head"><h2>My reminders</h2></div>
    <form id="rem-form" class="row" style="margin-bottom:10px"><input id="rem-text" placeholder="e.g. Order festive stock" style="flex:2;min-width:180px" required aria-label="Reminder"><input id="rem-due" type="date" value="${todayISO()}" style="flex:1;min-width:140px" aria-label="Due date"><button class="btn primary" ${canWrite() ? "" : "disabled"}>Add</button></form>
    ${rem.length ? `<div class="list">${rem.map((r) => `<div class="item"><input type="checkbox" id="r-${r.id}" data-a="rem-toggle" data-id="${r.id}" ${r.done ? "checked" : ""} style="width:auto"><label for="r-${r.id}" class="grow" style="margin:0;font-weight:500;color:var(--ink);${r.done ? "text-decoration:line-through;color:var(--ink-3)" : ""}">${esc(r.text)}<span class="muted small" style="display:block">${r.due ? "Due " + fmtDate(r.due) : ""}</span></label><button class="btn sm ghost danger" data-a="rem-del" data-id="${r.id}">Delete</button></div>`).join("")}</div>` : `<div class="empty">No reminders.</div>`}</div></div>`;
};
after.alerts = () => { $("#rem-form").onsubmit = async (e) => { e.preventDefault(); try { await q(sb.from("reminders").insert({ business_id: BID, text: $("#rem-text").value.trim(), due: $("#rem-due").value || null })); await reload("reminders"); render(); } catch (err) { toast(err.message, "error"); } }; };

/* ---------- Plan & services ---------- */
VIEWS.plan = () => `<div id="plan-view"><div class="loading"><span class="spinner"></span></div></div>`;
after.plan = async () => {
  if (D.RES) { const el = $("#plan-view"), b = D.biz; if (!el) return;
    el.innerHTML = head("Plan & services", "") + `<div class="grid g2"><div class="card"><div class="card-head"><h2>Your plan</h2>${statusPill(b.status)}</div>
      <b style="font:800 24px var(--display)">${esc(b.packages?.name || "Your plan")}</b>
      <p class="muted small" style="margin-top:4px">${b.lifetime ? "No renewal needed" : b.subscription_ends ? (b.status === "trial" ? "Free trial until " : "Active until ") + fmtDate(b.subscription_ends) : ""}</p>
      ${(b.packages?.features || []).length ? `<ul class="small" style="padding-left:18px">${b.packages.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}</div>
      ${resCard("Plans, renewals and add-ons", "To renew, change your plan, add a feature or buy WhatsApp credits:", `Hi ${D.reseller?.name || ""}, this is ${b.name}. I'd like to talk about my plan.`)}</div>`; return; }
  if (D.biz.lifetime) { const el = $("#plan-view"); if (!el) return;
    el.innerHTML = head("Plan & services", "") + `<div class="card" style="text-align:center;padding:34px 20px"><div style="font-size:46px">🏆</div><h2 style="margin:6px 0">Lifetime access</h2>
      <p class="muted" style="max-width:460px;margin:6px auto 0">${esc(D.biz.name)} has every feature switched on for life. There is nothing to pay or renew.</p></div>`; return; }
  const [pkgs, prods, pays] = await Promise.all([
    q(sb.from("packages").select("*").eq("active", true).order("sort")).then(plansForBiz),
    q(sb.from("products").select("*, product_categories(category_id)").eq("active", true).order("sort")),
    q(sb.from("payments").select("*").eq("business_id", BID).order("created_at", { ascending: false })),
  ]);
  const myCat = D.biz.category_id, services = prods.filter((p) => !p.product_categories.length || p.product_categories.some((x) => x.category_id === myCat));
  const pend = pays.filter((p) => p.status === "pending"), unpaid = pend.filter((p) => daysSince(p.created_at) < 7), b = D.biz, price = (p, bill) => (bill === "yearly" ? p.yearly_price : p.monthly_price) * (1 - p.discount_percent / 100);
  const el = $("#plan-view"); if (!el) return;
  el.innerHTML = head("Plan & services", "Your Growth Plan, payments, and extra services for " + esc(b.categories?.name || "your business") + ".") + `
  <div class="grid g2">
    <div class="card"><div class="card-head"><h2>Your plan</h2>${statusPill(b.status)}</div>
      <div class="row" style="align-items:baseline;gap:8px"><b style="font:800 26px var(--display)">${esc(b.packages?.name || "No plan")}</b><span class="muted">${esc(b.billing)}</span></div>
      <p class="muted small" style="margin-top:4px">${b.subscription_ends ? "Paid until " + fmtDate(b.subscription_ends) : b.status === "active" ? "Lifetime access, no renewal needed" : "Not paid yet"}${b.wa_enabled ? " · WhatsApp add-on on" : ""}</p>
      ${b.packages ? `<ul class="small" style="padding-left:18px">${b.packages.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
      <div class="row" style="margin-top:12px">${b.package_id ? `<button class="btn primary" data-a="renew" data-id="${b.package_id}" data-bill="${b.billing}">Renew ${esc(b.billing)} · ${inr(price(b.packages, b.billing))}${plusGst()}</button>` : ""}</div></div>
    <div class="card"><div class="card-head"><h2>Not paid yet</h2><span class="pill ${unpaid.length ? "warn" : "good"}">${unpaid.length}</span></div>
      ${unpaid.length ? `<div class="list">${unpaid.map((p) => `<div class="item"><div class="grow"><b>${esc(p.description)}</b><span class="muted small">Started ${fmtDT(p.created_at)}</span></div><b class="num">${inr2(p.total)}</b><button class="btn sm primary" data-a="pay" data-id="${p.id}">Pay</button><button class="btn sm ghost" data-a="pay-cancel" data-id="${p.id}" aria-label="Cancel this payment">✕</button></div>`).join("")}</div>` : `<div class="empty">Nothing to pay.</div>`}</div>
  </div>
  ${[["Change plan", pkgs.filter((p) => (p.kind || "plan") === "plan")], ["Or pay for just one product", pkgs.filter((p) => p.kind === "single")]].filter(([, l]) => l.length).map(([title, list]) => `<div class="card" style="margin-top:16px"><div class="card-head"><h2>${title}</h2></div><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">
    ${list.map((p) => `<div class="coupon" style="border-style:solid;${p.id === b.package_id ? "border-color:var(--accent)" : ""}"><div class="row" style="justify-content:space-between"><b style="font-size:18px">${esc(pkgTitle(p))}</b>${p.id === b.package_id ? '<span class="pill acc">Current</span>' : p.is_popular ? '<span class="pill">Popular</span>' : ""}</div>
      <div><b class="num" style="font-size:20px">${inr(price(p, "monthly"))}</b><span class="muted">/month</span>${+p.discount_percent ? ` <span class="pill warn">${+p.discount_percent}% off</span>` : ""}<div class="muted small num">or ${inr(price(p, "yearly"))}/year</div></div>
      <p class="small muted">${esc(p.tagline)}</p>${p.id !== b.package_id ? `<div class="row"><button class="btn sm" data-a="renew" data-id="${p.id}" data-bill="monthly">Monthly</button><button class="btn sm" data-a="renew" data-id="${p.id}" data-bill="yearly">Yearly</button></div>` : ""}</div>`).join("")}</div></div>`).join("")}
  ${addonsCard(pend)}
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Services for ${esc(b.categories?.name || "you")}</h2></div>
    ${services.length ? `<div class="list">${services.map((p) => `<div class="item"><div class="grow"><b>${esc(p.name)}</b><span class="muted small">${esc(p.description || "")}</span></div><b class="num">${inr(p.price)}${p.billing === "monthly" ? "/mo" : ""}</b><button class="btn sm" data-a="buy-product" data-id="${p.id}" ${b.status === "active" ? "" : "disabled"}>Buy</button></div>`).join("")}</div>` : `<div class="empty">No extra services right now.</div>`}</div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Payment history</h2></div>${pays.filter((p) => p.status === "confirmed").map((p) => `<div class="item"><div class="grow"><b>${esc(p.description)}</b><span class="muted small">${fmtDT(p.created_at)}</span></div><span class="num">${inr2(p.total)}</span>${statusPill(p.status)}</div>`).join("") || `<div class="empty">No payments yet.</div>`}</div>`;
  D.pays = pays;
  if (["owner", "admin"].includes(D.me.role)) referCard();
};
async function referCard() {
  const el = $("#plan-view"); if (!el) return;
  let r; try { r = await q(sb.rpc("my_referral", { p_business: BID })); } catch { return; }
  const link = `${location.origin}/?ref=${encodeURIComponent(r.code)}`, msg = `I use Branditude Growth Plan for ${D.biz.name}: Google reviews, loyalty cards and WhatsApp offers in one app. Sign up with my link: ${link}`;
  const box = document.createElement("div"); box.className = "card"; box.style.marginTop = "16px";
  box.innerHTML = `<div class="card-head"><h2>🎁 Refer a business, earn ${+r.pct}%</h2></div>
    <p class="muted small" style="margin-top:-6px">When a business signs up with your link or code, you get ${+r.pct}% of what they pay for their plan and add-ons${r.months ? ` for their first ${r.months} months` : ""}. Branditude pays you by UPI or bank.</p>
    <div class="row" style="margin:12px 0;gap:8px;flex-wrap:wrap"><span class="tag" style="font-size:15px;padding:6px 12px">Code: <b>${esc(r.code)}</b></span><button class="btn sm" data-a="copy" data-text="${esc(link)}">${ico("copy")} Copy link</button><a class="btn sm wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">${ico("wa")} Share on WhatsApp</a></div>
    <div class="grid g4">${kpi("Businesses referred", r.referred, `${r.paying} paying`)}${kpi("Earned, to be paid", inr2(r.due), "")}${kpi("Paid to you", inr2(r.paid), r.payouts?.[0] ? "last " + fmtDate(r.payouts[0].paid_on) : "")}</div>
    ${(r.businesses || []).length ? `<div class="list" style="margin-top:10px">${r.businesses.map((x) => `<div class="item small"><div class="grow">${esc(x.name)}</div><span class="pill ${x.status === "active" ? "good" : ""}">${x.status === "active" ? "Paying" : "Not paying yet"}</span></div>`).join("")}</div>` : ""}`;
  el.appendChild(box);
}
function addonsCard(pend) {
  const b = D.biz, mods = (D.mods || []).filter((m) => !m.core && fitsBiz(m.key)), yr = b.billing === "yearly";
  if (!mods.length || (b.packages?.categories || []).includes(b.categories?.slug)) return "";  // gaming clubs: plans only, no add-ons
  const inPlan = (k) => (b.packages?.modules || []).includes(k), bought = (k) => (b.addon_modules || []).includes(k);
  const waiting = (k) => pend.some((p) => p.kind === "module" && p.meta?.module === k);
  return `<div class="card" style="margin-top:16px"><div class="card-head"><h2>Features & add-ons</h2>${b.status === "trial" ? '<span class="pill acc">All unlocked on trial</span>' : ""}</div>
    <p class="muted small" style="margin-top:-6px">Add any single feature to your plan. Add-ons renew with your plan.</p>
    <div class="list">${(D.mods || []).filter((m) => fitsBiz(m.key)).map((m) => `<div class="item"><span style="font-size:20px" aria-hidden="true">${esc(m.icon)}</span><div class="grow"><b>${esc(m.name)}</b><span class="muted small">${esc(m.blurb)}</span></div>
      ${m.core || inPlan(m.key) ? '<span class="pill good">In your plan</span>' : bought(m.key) ? '<span class="pill good">Add-on on</span>' : waiting(m.key) ? '<span class="pill warn">Payment waiting</span>'
        : m.addon_price != null ? `${+m.addon_price ? `<b class="num">${inr(m.addon_price * (yr ? 10 : 1))}${yr ? "/yr" : "/mo"}</b>` : '<b>Free</b>'}<button class="btn sm" data-a="buy-module" data-id="${m.id}">${+m.addon_price ? "Add" : "Switch on"}</button>` : ""}</div>`).join("")}</div></div>`;
}
// All payments go through Razorpay (UPI, cards, netbanking, wallets) and switch on by themselves once paid.
async function payModal(paymentId) {
  const p = D.pays?.find((x) => x.id === paymentId) || (await q(sb.from("payments").select("*").eq("id", paymentId).single()));
  const m = openModal(`<div class="modal-head"><h2>Pay ${inr2(p.total)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small">${esc(p.description)}${+p.gst ? ` · ${inr2(p.amount)} + GST ${inr2(p.gst)}` : ""}</p>
    ${D.partner ? `<p class="small">Paid to <b>${esc(D.partner.name)}</b>, who looks after your account.</p>` : ""}
    <div class="rzp-box"><button class="btn primary" id="rzp-go" style="width:100%;justify-content:center">Pay ${inr2(p.total)}</button>
    <p class="small muted" style="margin-top:8px;text-align:center">UPI, cards, netbanking or wallets. It switches on as soon as you pay.</p></div>
    ${p.kind === "subscription" && !p.meta?.promo_code ? `<details style="margin-top:12px"><summary class="muted small">Have a coupon code?</summary><div class="row" style="margin-top:8px;flex-wrap:nowrap"><input id="pay-promo" placeholder="Coupon code" style="flex:1;text-transform:uppercase"><button class="btn" id="pay-apply">Apply</button></div><p class="err small" id="pay-perr"></p></details>`
      : p.meta?.promo_code ? `<p class="small" style="margin-top:10px"><span class="pill good">Coupon ${esc(p.meta.promo_code)} applied</span></p>` : ""}
    <div class="modal-foot"><button class="btn ghost" id="pay-cancel">Cancel this payment</button><button class="btn" data-close>Later</button></div>`);
  const rz = m.querySelector("#rzp-go");
  rz.onclick = async () => {
    rz.disabled = true; rz.innerHTML = `<span class="spinner"></span> Opening…`;
    try { const r = await payOnline(sb, p.id);
      if (r === "paid") { closeModal(); toast("Payment received. Thank you!"); D.pays = null; await reload("biz"); render(); return; } }
    catch (e) { toast(/switched on yet/.test(e.message) ? "Online payment is being set up. Please try again in a little while or contact Branditude." : e.message, "error"); }
    rz.disabled = false; rz.textContent = `Pay ${inr2(p.total)}`;
  };
  m.querySelector("#pay-cancel").onclick = () => cancelPay(p.id);
  const ap = m.querySelector("#pay-apply");
  if (ap) ap.onclick = async () => { const code = m.querySelector("#pay-promo").value.trim(); if (!code) return;
    ap.disabled = true; try { await q(sb.rpc("apply_promo", { p_payment: p.id, p_code: code })); D.pays = null; toast("Coupon applied"); payModal(p.id); }
    catch (e) { m.querySelector("#pay-perr").textContent = e.message; ap.disabled = false; } };
}
async function cancelPay(id) {
  if (!(await confirmBox("Cancel this payment?", "Nothing has been charged. You can start it again any time.", "Cancel payment"))) return;
  try { await q(sb.rpc("cancel_payment", { p_payment: id })); closeModal(); toast("Payment cancelled"); D.pays = null; render(); } catch (e) { toast(e.message, "error"); }
}
async function order(kind, ref, billing) {
  let r;
  try { r = await q(sb.rpc("create_order", { p_business: BID, p_kind: kind, p_ref: ref, p_billing: billing || "monthly" })); }
  catch (e) { // an unpaid one is already waiting: open it instead of failing
    if (kind === "module" && /payment waiting/.test(e.message)) {
      const key = (D.mods || []).find((m) => m.id === ref)?.key;
      const pend = await q(sb.from("payments").select("id,meta").eq("business_id", BID).eq("kind", "module").eq("status", "pending"));
      const hit = pend.find((x) => x.meta?.module === key); if (hit) { D.pays = null; return payModal(hit.id); }
    }
    throw e;
  }
  if (r.free) { toast(`${r.description.replace(/^Add-on: /, "").replace(/ \(.*\)$/, "")} is on`); await reload("biz"); render(); return; }
  D.pays = null; await payModal(r.payment_id);
}

/* ---------- Locked feature: explain it and offer the add-on or the plan that has it ---------- */
let PKGS_CACHE = null;
// Plans offered to this business: a type with its own plans (e.g. Gaming Club) sees only those; others see the general plans
// Bundles: a business type with its own plans (gaming) sees only those. Single products: only where they fit, never for gaming.
const plansForBiz = (list) => { const sl = D.biz?.categories?.slug, plans = list.filter((p) => (p.kind || "plan") === "plan"), own = sl && plans.some((p) => (p.categories || []).includes(sl));
  return list.filter((p) => (p.kind || "plan") === "plan" ? (own ? (p.categories || []).includes(sl) : !p.categories)
    : !own && (!p.categories || !sl || p.categories.includes(sl))); };
const pkgTitle = (p) => p.name + (p.max_tables && p.kind === "single" ? ` · ${p.max_tables} tables` : "");
function lockedView(key) {
  const md = modInfo(key) || { name: "This feature", blurb: "", icon: "🔒" };
  if (D.RES) return head(`${esc(md.icon)} ${esc(md.name)}`, "") + `<div class="card lock-card"><div class="lock-ic" aria-hidden="true">🔒</div>
    <h2>${esc(md.name)} isn't switched on for your shop yet</h2><p class="muted">${esc(md.blurb)}</p><p class="small" style="margin-top:10px">To add it, ${resLine().replace(/^C/, "c")}</p>
    <div class="row" style="justify-content:center;margin-top:16px;flex-wrap:wrap;gap:10px">${resBtns(`Hi ${D.reseller?.name || ""}, this is ${D.biz.name}. I'd like to add ${md.name}.`)}</div>
    <p class="small muted" style="margin-top:14px">Your data is safe.</p></div>`;
  setTimeout(async () => {
    PKGS_CACHE = PKGS_CACHE || plansForBiz(await q(sb.from("packages").select("*").eq("active", true).order("sort")).catch(() => []));
    const plan = PKGS_CACHE.find((p) => (p.modules || []).includes(key)), el = $("#lock-plan");
    if (el && plan) el.innerHTML = `<button class="btn ${md.addon_price == null ? "primary" : ""}" data-a="renew" data-id="${plan.id}" data-bill="${esc(D.biz.billing || "monthly")}">Upgrade to ${esc(plan.name)} · ${inr(plan.monthly_price)}/month</button>`;
  });
  const yr = D.biz.billing === "yearly", price = md.addon_price != null ? md.addon_price * (yr ? 10 : 1) : null;
  return head(`${esc(md.icon)} ${esc(md.name)}`, "") + `<div class="card lock-card"><div class="lock-ic" aria-hidden="true">🔒</div>
    <h2>${esc(md.name)} isn't in your ${esc(D.biz.packages?.name || "")} plan yet</h2><p class="muted">${esc(md.blurb)}</p>
    <p class="small" style="margin-top:10px">${md.addon_price == null ? "Upgrade your plan to use it." : "Add just this feature, or upgrade to get it with more."}</p>
    <div class="row" style="justify-content:center;margin-top:16px;flex-wrap:wrap;gap:10px">
      ${price != null ? `<button class="btn primary" data-a="buy-module" data-id="${md.id}">${price ? `Add it for ${inr(price)}${yr ? "/year" : "/month"}${plusGst()}` : "Switch it on (free)"}</button>` : ""}
      <span id="lock-plan"></span></div>
    <p class="small muted" style="margin-top:14px">Your data is safe. ${rzpOn(D.settings) ? "Pay online and it switches on straight away." : "Pay by UPI and it switches on as soon as Branditude confirms the payment."}</p></div>`;
}

/* ---------- Profile ---------- */
function readSocials() {
  const o = {}; for (const x of SOCIALS) { const raw = $("#p-s-" + x.key)?.value.trim() || ""; if (!raw) continue; const u = cleanUrl(raw); if (!u) throw new Error(`${x.label}: that doesn't look like a link`); o[x.key] = u; }
  const wa = readPhone("p-s-wa"); if (wa) o.whatsapp = wa; const t = $("#p-s-wat")?.value.trim(); if (t) o.whatsapp_text = t.slice(0, 300); return o;
}
VIEWS.profile = () => { const b = D.biz;
  return head("Business profile", "These details appear in your messages, feedback page and customer app.") + `
  <form id="prof" class="card" style="max-width:820px"><div class="fields">
    <div class="field"><label for="p-phone">Business phone</label>${phoneInput("p-phone", { value: b.phone, cc: b.country_code || "91" })}</div>
    <div class="field"><label for="p-cc">Country</label><select id="p-cc">${ccOptions(b.country_code || "91")}</select><span class="muted small" style="margin-top:4px">Used when a customer number is typed without a country code</span></div>
    ${[["p-name", "Business name", b.name], ["p-email", "Email", b.email], ["p-city", "City", b.city], ["p-loc", "Locality / area (e.g. Khamla)", b.locality]].map(([id, l, v]) => `<div class="field"><label for="${id}">${l}</label><input id="${id}" value="${esc(v || "")}"></div>`).join("")}
    <div class="field"><label>Category</label><input value="${esc(b.categories?.name || "")}" disabled title="Ask Branditude to change your category"></div></div>
    <div class="field" style="margin-top:14px"><label for="p-addr">Address</label><input id="p-addr" value="${esc(b.address || "")}"></div>
    <div class="field" style="margin-top:14px"><label for="p-desc">About your business</label><textarea id="p-desc" rows="4" maxlength="1500" placeholder="Paste the description from your Google Business Profile, or write a few lines: what you offer, what you're known for, who comes to you.">${esc(b.description || "")}</textarea></div>
    <div class="field" style="margin-top:14px"><label for="p-svc">Services & products</label><textarea id="p-svc" rows="2" maxlength="1000" placeholder="e.g. cold coffee, filter coffee, south indian breakfast, birthday parties">${esc(b.services || "")}</textarea><span class="muted small" style="margin-top:4px">Separate with commas. When you save, we create your keywords from these details automatically.</span></div>
    <div class="field" style="margin-top:14px"><label for="p-review">Google review link</label><input id="p-review" value="${esc(b.google_review_link || "")}" placeholder="https://g.page/r/…/review"><span class="muted small" style="margin-top:4px">Google Business Profile → Ask for reviews → copy link</span></div>
    ${"socials" in b ? `<fieldset class="soc-edit" style="margin-top:18px;border:1px solid var(--line);border-radius:12px;padding:14px"><legend style="font-weight:700;padding:0 6px">Social media & WhatsApp</legend>
      <p class="muted small" style="margin:0 0 10px">Shown as "Follow us" buttons on your review QR page. Leave blank to hide.</p>
      <div class="fields">${SOCIALS.map((x) => `<div class="field"><label for="p-s-${x.key}">${x.label}</label><input id="p-s-${x.key}" type="text" inputmode="url" autocomplete="url" value="${esc((b.socials || {})[x.key] || "")}" placeholder="${esc(x.ph)}"></div>`).join("")}
        <div class="field"><label for="p-s-wa">WhatsApp number for customers</label>${phoneInput("p-s-wa", { value: (b.socials || {}).whatsapp || "", cc: b.country_code || "91" })}</div>
        <div class="field" style="grid-column:1/-1"><label for="p-s-wat">WhatsApp message (filled in for the customer)</label><textarea id="p-s-wat" rows="2" maxlength="300" placeholder="Hi! I just visited and would love to know about your offers.">${esc((b.socials || {}).whatsapp_text || "")}</textarea></div></div></fieldset>` : ""}
    <div class="modal-foot" style="justify-content:flex-start"><button class="btn primary" ${canWrite() ? "" : "disabled"}>Save profile</button></div></form>
  <div class="card" style="max-width:820px;margin-top:16px"><div class="card-head"><h2>Your keywords</h2><div class="row" style="gap:8px"><button class="btn sm" data-a="kw-auto" ${canWrite() ? "" : "disabled"}>${ico("spark")} Create again</button><a class="btn sm ghost" href="#seo">Edit</a></div></div>
    <p class="small muted" style="margin-top:-6px">Made from your profile. Short ones appear as "what did you like?" options when happy customers write a Google review; local search phrases are used in your Google posts and descriptions.</p>
    <div class="chips" id="kw-list" style="margin-top:8px"><span class="muted small">Loading…</span></div></div>
  ${["owner", "admin"].includes(D.me?.role) ? `<div class="card" style="max-width:820px;margin-top:16px"><div class="card-head"><h2>Logo</h2></div><div id="bz-logo"></div></div>` : ""}
  ${["owner", "admin"].includes(D.me?.role) ? `<div class="card" style="max-width:820px;margin-top:16px" id="orep"><div class="card-head"><h2>Daily report on WhatsApp</h2></div><span class="muted small">Loading…</span></div>` : ""}
  ${phoneLinkHTML(C.user)}
  <div class="card" style="max-width:820px;margin-top:16px"><div class="card-head"><h2>Account</h2></div><dl class="kv"><dt>Signed in as</dt><dd>${esc(C.user.email || C.user.phone || "")}</dd><dt>Feedback page</dt><dd><a href="${esc(feedbackLink())}" target="_blank" rel="noopener">${esc(feedbackLink())}</a></dd></dl></div>`; };
async function drawKwList() { const el = $("#kw-list"); if (!el) return;
  const kw = await q(sb.from("business_keywords").select("keyword,source").eq("business_id", BID).order("created_at")).catch(() => []);
  el.innerHTML = kw.length ? kw.map((k) => `<span class="tag">${esc(k.keyword)}</span>`).join("") : `<span class="muted small">No keywords yet. Fill in About and Services, then save.</span>`; return kw; }
// AI (when switched on) builds keywords from the profile and saves them; otherwise we use the services list and the category's suggestions.
async function autoKeywords(quiet) {
  const { data, error } = await sb.functions.invoke("ai-content", { body: { business_id: BID, kind: "auto_keywords" } });
  let j = data; if (error) { try { j = await error.context.json(); } catch { j = { error: error.message }; } }
  if (j && !j.error) { if (!quiet || j.added) toast(j.added ? `${j.added} keywords created from your profile` : "Your keywords are up to date"); return drawKwList(); }
  const have = new Set(((await drawKwList()) || []).map((k) => k.keyword.toLowerCase()));
  const svc = (D.biz.services || "").split(/[,\n;]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 2 && x.length <= 40);
  const cat = D.biz.category_id ? (await q(sb.from("category_keywords").select("keyword").eq("category_id", D.biz.category_id).order("sort")).catch(() => [])).map((x) => fillCity(x.keyword).toLowerCase()) : [];
  const loc = (D.biz.locality || "").trim().toLowerCase(), extra = loc ? svc.slice(0, 3).map((x) => `${x} in ${loc}`) : [];
  let n = 0; for (const k of [...svc, ...extra, ...cat]) { if (have.has(k) || have.size >= 30) continue; have.add(k);
    try { await q(sb.from("business_keywords").insert({ business_id: BID, keyword: k, source: svc.includes(k) ? "own" : "suggested" })); n++; } catch {} }
  if (!quiet || n) toast(n ? `${n} keywords added from your services${j?.fallback ? " (AI keywords switch on once the Groq key is added)" : ""}` : (j?.error || "No new keywords")); drawKwList();
}
after.profile = () => { drawKwList(); drawOwnerReport(); const lg = $("#bz-logo"); if (lg) logoField(lg, BID, D.biz.logo_url || "", (u) => { D.biz.logo_url = u; }); bindPhoneLink(async () => { const { data } = await sb.auth.getUser(); if (data?.user) C.user = data.user; render(); });
  $("#prof").onsubmit = async (e) => { e.preventDefault();
  const before = [D.biz.description, D.biz.services, D.biz.city, D.biz.locality].join("|");
  const extra = {}; if ("description" in D.biz) { extra.description = $("#p-desc").value.trim(); extra.services = $("#p-svc").value.trim(); }
  try { await q(sb.from("businesses").update({ ...extra, name: $("#p-name").value.trim(), phone: readPhone("p-phone"), email: $("#p-email").value.trim(), city: $("#p-city").value.trim(), ...("locality" in D.biz ? { locality: $("#p-loc").value.trim().slice(0, 60) } : {}), country_code: $("#p-cc").value.replace(/\D/g, "") || "91", address: $("#p-addr").value.trim(), google_review_link: $("#p-review").value.trim(), ...("socials" in D.biz ? { socials: readSocials() } : {}) }).eq("id", BID));
    await reload("biz"); toast("Profile saved"); render();
    if ([D.biz.description, D.biz.services, D.biz.city, D.biz.locality].join("|") !== before && (D.biz.description || D.biz.services)) autoKeywords(true);
  } catch (err) { toast(err.message, "error"); } }; };

// Daily sales report to the owner on WhatsApp (owner-report edge function, sent at the chosen hour IST)
async function drawOwnerReport() { const el = $("#orep"); if (!el) return;
  const r = (await q(sb.from("owner_reports").select("*").eq("business_id", BID).maybeSingle()).catch(() => null)) || { enabled: false, phone: D.biz.phone || "", name: "", hour: 23 };
  const hours = Array.from({ length: 24 }, (_, h) => [h, `${((h + 11) % 12) + 1}:00 ${h < 12 ? "am" : "pm"}`]);
  const last = r.last_status ? `<p class="small muted" style="margin:10px 0 0">Last: ${esc(r.last_status)}${r.last_day ? " for " + esc(r.last_day) : ""}${r.last_error ? ` · ${esc(r.last_error)}` : ""}</p>` : "";
  el.innerHTML = `<div class="card-head"><h2>Daily report on WhatsApp</h2></div>
    <p class="small muted" style="margin-top:-6px">Every day at the time you pick, get the day's sales, cash / UPI / card, Zomato & Swiggy, expenses, money still to collect and your top seller on WhatsApp.</p>
    <form id="orep-f"><div class="fields">
      <div class="field"><label for="or-phone">Send to (WhatsApp)</label>${phoneInput("or-phone", { value: r.phone, cc: D.biz.country_code || "91" })}</div>
      <div class="field"><label for="or-name">Your name</label><input id="or-name" value="${esc(r.name || "")}" placeholder="e.g. Kunal" maxlength="40"></div>
      <div class="field"><label for="or-hour">Send at</label><select id="or-hour">${hours.map(([h, l]) => `<option value="${h}" ${+r.hour === h ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <label class="check" style="align-self:end"><input type="checkbox" id="or-on" ${r.enabled ? "checked" : ""}> <span>Send the report every day</span></label></div>
      <div class="row" style="gap:8px;margin-top:12px"><button class="btn primary">Save</button><button type="button" class="btn" id="or-now">Send today's report now</button></div></form>${last}`;
  const save = async () => q(sb.rpc("owner_report_save", { p_business: BID, p: { enabled: $("#or-on").checked, phone: readPhone("or-phone"), name: $("#or-name").value.trim(), hour: +$("#or-hour").value } }));
  $("#orep-f").onsubmit = async (e) => { e.preventDefault(); try { await save(); toast($("#or-on").checked ? "Daily report switched on" : "Saved"); drawOwnerReport(); } catch (err) { toast(err.message, "error"); } };
  $("#or-now").onclick = async (e) => { e.target.disabled = true;
    try { await save(); const { data, error } = await sb.functions.invoke("owner-report", { body: { action: "send_now", business_id: BID } });
      let j = data; if (error) { try { j = await error.context.json(); } catch { j = { error: error.message }; } }
      if (j?.ok) toast("Report sent on WhatsApp"); else toast(j?.error || "Couldn't send", "error"); } catch (err) { toast(err.message, "error"); }
    drawOwnerReport(); };
}

/* ---------- Keywords & SEO ---------- */
const SEO_KINDS = {
  description: { label: "Profile description", max: 750, where: "Google Business Profile → Edit profile → Description" },
  post: { label: "Google post", max: 1500, where: "Google Business Profile → Add update" },
  faq: { label: "FAQ", max: 3000, where: "Your website, and Google Business Profile → Q&A" },
  reply: { label: "Reply to a review", max: 4096, where: "Google Business Profile → Reviews → Reply" },
};
let SEO = { kind: "description", out: "", input: {} };
const cityOf = () => (D.biz.city || "").trim();
const fillCity = (k) => k.replace(/\{city\}/g, cityOf() || "your city").replace(/\s+/g, " ").trim();
VIEWS.seo = () => `<div id="seo-view"><div class="loading"><span class="spinner"></span></div></div>`;
async function seoLoad() {
  const [kw, sug, saved] = await Promise.all([
    q(sb.from("business_keywords").select("*").eq("business_id", BID).order("created_at")),
    D.biz.category_id ? q(sb.from("category_keywords").select("keyword").eq("category_id", D.biz.category_id).order("sort")) : [],
    q(sb.from("business_content").select("*").eq("business_id", BID).order("created_at", { ascending: false }).limit(30)),
  ]);
  D.kw = kw; D.kwSug = sug.map((x) => fillCity(x.keyword)); D.saved = saved; D.kwAi = D.kwAi || [];
}
after.seo = async () => { try { await seoLoad(); } catch (e) { toast(e.message, "error"); } drawSeo(); };
function drawSeo() {
  const el = $("#seo-view"); if (!el) return;
  const have = new Set(D.kw.map((k) => k.keyword.toLowerCase()));
  const sugg = [...new Set([...D.kwSug, ...D.kwAi])].filter((k) => !have.has(k.toLowerCase()));
  const k = SEO_KINDS[SEO.kind], len = (SEO.out || "").length;
  const inputs = {
    description: `<div class="field"><label for="seo-in">Anything special to mention? (optional)</label><input id="seo-in" data-in="details" value="${esc(SEO.input.details || "")}" placeholder="e.g. rooftop seating, open till midnight, pure veg"></div>`,
    post: `<div class="field"><label for="seo-in">What is the post about?</label><input id="seo-in" data-in="topic" value="${esc(SEO.input.topic || "")}" placeholder="e.g. Diwali offer: 20% off sweets till 15 Nov"></div>`,
    faq: `<div class="field"><label for="seo-in">Facts to include (optional)</label><input id="seo-in" data-in="details" value="${esc(SEO.input.details || "")}" placeholder="e.g. open 8am–11pm, free parking, UPI accepted"></div>`,
    reply: `<div class="fields"><div class="field"><label for="seo-rn">Customer's name</label><input id="seo-rn" data-in="reviewer" value="${esc(SEO.input.reviewer || "")}"></div>
      <div class="field"><label for="seo-rs">Stars</label><select id="seo-rs" data-in="stars">${[5, 4, 3, 2, 1].map((n) => `<option ${String(SEO.input.stars || 5) === String(n) ? "selected" : ""}>${n}</option>`).join("")}</select></div></div>
      <div class="field" style="margin-top:12px"><label for="seo-in">Paste their Google review</label><textarea id="seo-in" data-in="review" style="min-height:80px">${esc(SEO.input.review || "")}</textarea></div>`,
  }[SEO.kind];
  el.innerHTML = head("Keywords & SEO", "Pick the searches you want to be found for. They go into content <b>you</b> publish on your Google profile: the description, posts, FAQs and replies to reviews. That helps you show up on Google Maps and in AI assistants like ChatGPT and Gemini.") + `
  <div class="note" style="margin-bottom:16px">Short keywords (like "cold coffee") also appear as "what did you like?" options for happy customers. They choose, edit and post their own review; please don't ask customers to post the suggestion unchanged.</div>
  <div class="grid g2">
    <div class="card"><div class="card-head"><h2>Your keywords</h2><span class="pill ${D.kw.length ? "good" : ""} num">${D.kw.length}/30</span></div>
      ${D.kw.length ? `<div class="chips">${D.kw.map((x) => `<span class="chip" aria-pressed="true" style="cursor:default">${esc(x.keyword)} <button class="btn sm ghost" data-a="kw-del" data-id="${x.id}" aria-label="Remove ${esc(x.keyword)}" style="padding:0 4px;color:inherit">✕</button></span>`).join("")}</div>` : `<p class="muted small">No keywords yet. Tap suggestions below or add your own.</p>`}
      <form id="kw-add" class="row" style="margin-top:12px"><input id="kw-new" placeholder="Add your own, e.g. best filter coffee in ${esc(cityOf() || "your city")}" style="flex:1;min-width:200px" aria-label="New keyword" maxlength="80"><button class="btn" ${canWrite() ? "" : "disabled"}>Add</button></form>
      <h3 style="margin:18px 0 8px">Suggested for ${esc(D.biz.categories?.name || "you")}${cityOf() ? " in " + esc(cityOf()) : ""}</h3>
      ${sugg.length ? `<div class="chips">${sugg.map((x) => `<button class="chip" data-a="kw-add-s" data-kw="${esc(x)}" ${canWrite() && D.kw.length < 30 ? "" : "disabled"}>+ ${esc(x)}</button>`).join("")}</div>` : `<p class="muted small">You've added all the suggestions.</p>`}
      <div class="row" style="margin-top:12px"><button class="btn sm" data-a="kw-ai" ${canWrite() ? "" : "disabled"}>${ico("spark")} Suggest more with AI</button>${cityOf() ? "" : `<span class="small muted">Add your city in <a href="#profile">Business profile</a> for better suggestions.</span>`}</div>
    </div>
    <div class="card"><div class="card-head"><h2>Write with your keywords</h2></div>
      <div class="chips" style="margin-bottom:14px">${Object.entries(SEO_KINDS).map(([key, v]) => `<button class="chip" data-a="seo-kind" data-id="${key}" aria-pressed="${SEO.kind === key}">${v.label}</button>`).join("")}</div>
      ${inputs}
      <div class="row" style="margin-top:12px"><button class="btn primary" data-a="seo-go" ${canWrite() ? "" : "disabled"}>${ico("spark")} Write it</button></div>
      <div class="field" style="margin-top:14px"><label for="seo-out">Draft (edit freely)</label><textarea id="seo-out" style="min-height:180px" placeholder="Your draft appears here">${esc(SEO.out)}</textarea>
        <span class="small ${len > k.max ? "err" : "muted"}" id="seo-len" style="margin-top:4px">${len}/${k.max} characters · paste into ${esc(k.where)}</span></div>
      <div class="row" style="margin-top:10px"><button class="btn sm" data-a="seo-copy">${ico("copy")} Copy</button><button class="btn sm" data-a="seo-save" ${canWrite() ? "" : "disabled"}>Save to library</button></div>
    </div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Saved drafts</h2></div>
    ${D.saved.length ? `<div class="list">${D.saved.map((c) => `<div class="item" style="align-items:flex-start"><div class="grow"><b>${esc(SEO_KINDS[c.kind]?.label || c.kind)}${c.title ? " · " + esc(c.title) : ""}</b><span class="muted small">${fmtDT(c.created_at)}</span><p class="small" style="white-space:pre-wrap;margin-top:4px">${esc(c.body.length > 280 ? c.body.slice(0, 280) + "…" : c.body)}</p></div><button class="btn sm" data-a="copy" data-text="${esc(c.body)}">${ico("copy")}</button><button class="btn sm ghost danger" data-a="seo-del" data-id="${c.id}">Delete</button></div>`).join("")}</div>` : `<div class="empty">Drafts you save appear here.</div>`}
  </div>`;
  $("#kw-add").onsubmit = async (e) => { e.preventDefault(); await addKw($("#kw-new").value, "own"); };
  $$("[data-in]").forEach((i) => (i.oninput = i.onchange = () => (SEO.input[i.dataset.in] = i.value)));
  $("#seo-out").oninput = (e) => { SEO.out = e.target.value; const n = SEO.out.length; const l = $("#seo-len"); l.textContent = `${n}/${k.max} characters · paste into ${k.where}`; l.className = "small " + (n > k.max ? "err" : "muted"); };
}
async function addKw(kw, source) {
  kw = String(kw || "").trim().replace(/\s+/g, " ");
  if (kw.length < 2) return toast("Type a keyword first", "error");
  if (D.kw.length >= 30) return toast("Keep it to 30 keywords. Remove one first.", "error");
  try { await q(sb.from("business_keywords").insert({ business_id: BID, keyword: kw.slice(0, 80), source })); await seoLoad(); drawSeo(); } catch (e) { toast(/exists/.test(e.message) ? "You already have that keyword" : e.message, "error"); }
}
/* ---------- Ask AI: questions about your numbers or how to use the software ---------- */
const AI = { open: false, log: [], busy: false };
const AI_SUGS = ["How was this week compared to last week?", "Who are my top customers?", "Which customers haven't come back in a while?", "Why aren't my WhatsApp messages sending?", "How do I add a staff member?", "Give me 3 ideas to get more visits"];
const mdLite = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^[-•]\s+/gm, "• ");
function mountAssistant() {
  if ($("#ai-fab")) return;
  const fab = Object.assign(document.createElement("button"), { id: "ai-fab", className: "ai-fab", type: "button", innerHTML: `${ico("spark")} Ask AI` });
  fab.setAttribute("aria-label", "Ask AI about your business or the software");
  fab.onclick = () => { AI.open = true; drawAssistant(); };
  document.body.appendChild(fab);
}
function drawAssistant() {
  let p = $("#ai-panel");
  if (!AI.open) { p?.remove(); $("#ai-fab").hidden = false; $("#ai-fab").focus(); return; }
  $("#ai-fab").hidden = true;
  if (!p) { p = document.createElement("section"); p.id = "ai-panel"; p.className = "ai-panel"; p.setAttribute("aria-label", "Ask AI"); document.body.appendChild(p); }
  p.innerHTML = `<div class="ai-head"><b>${ico("spark")} Ask AI</b><div class="row" style="gap:4px">${AI.log.length ? `<button class="btn sm ghost" id="ai-new">New chat</button>` : ""}<button class="btn sm ghost" id="ai-x" aria-label="Close">✕</button></div></div>
    <div class="ai-log" id="ai-log" aria-live="polite">${AI.log.length ? "" : `<div class="ai-msg bot">Hi! Ask me about your customers, sales, feedback, WhatsApp or staff, or how to do anything in the app. You can ask in Hindi too.</div><div class="ai-sugs">${AI_SUGS.map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div>`}
      ${AI.log.map((m) => `<div class="ai-msg ${m.role === "user" ? "me" : "bot"}${m.err ? " err" : ""}">${m.role === "user" ? esc(m.content) : mdLite(m.content)}</div>`).join("")}${AI.busy ? `<div class="ai-msg bot"><span class="spinner"></span> Thinking…</div>` : ""}</div>
    <form class="ai-form" id="ai-form"><textarea id="ai-q" rows="1" maxlength="1000" placeholder="Ask a question…" aria-label="Your question"></textarea><button class="btn primary" ${AI.busy ? "disabled" : ""}>Send</button></form>`;
  const log = $("#ai-log"); log.scrollTop = log.scrollHeight;
  $("#ai-x").onclick = () => { AI.open = false; drawAssistant(); };
  if ($("#ai-new")) $("#ai-new").onclick = () => { AI.log = []; drawAssistant(); };
  p.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => askAI(b.dataset.q)));
  const ta = $("#ai-q"); ta.focus();
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#ai-form").requestSubmit(); } };
  $("#ai-form").onsubmit = (e) => { e.preventDefault(); const q = ta.value.trim(); if (q && !AI.busy) askAI(q); };
  p.onkeydown = (e) => { if (e.key === "Escape") { AI.open = false; drawAssistant(); } };
}
async function askAI(q) {
  AI.log.push({ role: "user", content: q }); AI.busy = true; drawAssistant();
  try {
    const { data, error } = await sb.functions.invoke("assistant", { body: { business_id: BID, messages: AI.log.filter((m) => !m.err).map(({ role, content }) => ({ role, content })) } });
    let j = data; if (error) { try { j = await error.context.json(); } catch { j = { error: "The assistant isn't available right now." }; } }
    AI.log.push(j?.reply ? { role: "assistant", content: j.reply } : { role: "assistant", content: j?.error || "Something went wrong. Try again.", err: true });
  } catch { AI.log.push({ role: "assistant", content: "Couldn't reach the assistant. Check your internet and try again.", err: true }); }
  AI.busy = false; if (AI.open) drawAssistant();
}

async function aiCall(kind, input) {
  const { data, error } = await sb.functions.invoke("ai-content", { body: { business_id: BID, kind, input } });
  if (error) { let m = error.message, fb = true; try { const j = await error.context.json(); m = j.error || m; fb = !!j.fallback; } catch {} const e = new Error(m); e.fallback = fb; throw e; }
  return data;
}
// Template drafts used when AI writing isn't switched on
function templateDraft(kind, input) {
  const b = D.biz, name = b.name, city = cityOf(), cat = (b.categories?.name || "local business").toLowerCase(), kws = D.kw.map((x) => x.keyword);
  const k = (i) => kws[i % Math.max(kws.length, 1)] || `${cat} in ${city || "town"}`;
  if (kind === "description") return `${name} is a ${cat}${city ? ` in ${city}` : ""} that customers come back to. ${input.details ? input.details.trim().replace(/^./, (c) => c.toUpperCase()).replace(/\.?$/, ". ") : ""}If you're searching for ${k(0)}, we'd love to welcome you. Our team takes care of every visit personally, and regulars earn rewards on our loyalty card. ${kws[1] ? `People also find us when looking for ${k(1)}. ` : ""}Drop by, or message us on WhatsApp to plan your visit.`.slice(0, 750);
  if (kind === "post") return `${(input.topic || "Something new at " + name).trim()}\n\n${name}${city ? `, ${city}` : ""} is ready for you. ${kws[0] ? `If you've been looking for ${k(0)}, this is a great time to visit. ` : ""}Show this post at the counter or message us on WhatsApp to know more.\n\nSee you soon!`;
  if (kind === "faq") return [
    [`Where is ${name} located?`, `We're at [address]${city ? `, ${city}` : ""}. Search "${name}" on Google Maps for directions.`],
    [`What are your timings?`, `We're open [timings], all days except [closed day].`],
    [`What do you offer?`, `${name} is a ${cat}${kws[0] ? ` known for ${k(0)}` : ""}. ${input.details || "[main services or products]"}.`],
    [`Do I need to book in advance?`, `[Walk-ins are welcome / Booking is recommended]. You can message us on WhatsApp at [number].`],
    [`Is parking available?`, `[Parking details].`],
    [`Which payment methods do you accept?`, `We accept UPI, cards and cash.`],
  ].map(([qq, a]) => `Q: ${qq}\nA: ${a}`).join("\n\n");
  if (kind === "reply") { const first = (input.reviewer || "").split(" ")[0]; const st = +input.stars || 5;
    return st >= 4 ? `Thank you so much${first ? `, ${first}` : ""}! We're really glad you enjoyed your visit to ${name}. ${kws[0] ? `It means a lot to us as a ${cat}${city ? ` in ${city}` : ""}. ` : ""}Hope to see you again soon!`
      : `Hi${first ? ` ${first}` : ""}, thank you for telling us about this, and we're sorry your visit wasn't up to the mark. This isn't the experience we want for anyone at ${name}. Please message us on WhatsApp or call us so we can understand what happened and make it right.`; }
  return "";
}

/* ---------- Google auto-reply (owner's replies to Google reviews) ---------- */
const GBP_MODES = [
  ["positive", "Auto-reply to 4–5★, I approve 1–3★", "Recommended. Happy reviews get a warm reply within the hour. Unhappy ones wait for you, because they need a human touch."],
  ["all", "Auto-reply to every review", "Every new review gets an AI reply automatically, including complaints. You can still edit any reply later."],
  ["drafts", "Draft only, I post", "AI writes a draft for each review. Nothing goes live until you tap Post."],
  ["off", "Off", "Reviews still show here, but no drafts or replies."],
];
const gbpPending = () => (D.gbpReviews || []).filter((r) => ["draft", "error"].includes(r.status)).length;
async function gbpLoad() {
  const [st, rv] = await Promise.all([q(sb.rpc("gbp_status", { b: BID })), q(sb.from("gbp_reviews").select("*").eq("business_id", BID).order("review_time", { ascending: false, nullsFirst: false }).limit(200))]);
  D.gbp = st || { connected: false }; D.gbpReviews = rv;
}
async function gbpFn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body: { business_id: BID, ...body } });
  if (error) { let m = error.message, setup = false; try { const j = await error.context.json(); m = j.error || m; setup = !!j.setup; } catch {} const e = new Error(m); e.setup = setup; throw e; }
  return data;
}
VIEWS.replies = () => `<div id="gbp-view"><div class="loading"><span class="spinner"></span></div></div>`;
after.replies = async () => {
  const hq = new URLSearchParams(location.hash.split("?")[1] || "");
  if (hq.get("gbp")) { toast(hq.get("gbp") === "ok" ? "Google Business Profile connected ✓" : hq.get("msg") || "Couldn't connect Google", hq.get("gbp") === "ok" ? "" : "error"); history.replaceState(null, "", "#replies"); }
  try { await gbpLoad(); } catch (e) { toast(e.message, "error"); D.gbp = { connected: false }; D.gbpReviews = []; }
  await gbpKwLoad(); drawGbp();
};
const gbpKwLoad = async () => { D.gbpKw = await q(sb.from("business_keywords").select("id,keyword").eq("business_id", BID).order("created_at")).catch(() => D.gbpKw || []); };
function drawGbp() {
  const el = $("#gbp-view"); if (!el) return;
  const g = D.gbp, rv = D.gbpReviews || [], mode = D.biz.gbp_reply_mode || "positive", stars = (n) => `<span class="stars-txt">${"★".repeat(n || 0)}${"☆".repeat(5 - (n || 0))}</span>`;
  const todo = rv.filter((r) => ["draft", "error", "new"].includes(r.status)), done = rv.filter((r) => ["posted", "skipped"].includes(r.status));
  const intro = head("Google auto-reply", "Reply to every Google review, automatically. Replies show you care, and Google treats an active, responsive profile as a good sign.",
    g.connected ? `<button class="btn" data-g="sync" ${canWrite() ? "" : "disabled"}>${ico("spark")} Check for new reviews</button>` : "");
  const kwCard = `<div class="card" style="margin-top:16px"><div class="card-head"><h2>Keywords used in replies</h2><button class="btn sm" data-g="kw-auto" ${canWrite() ? "" : "disabled"}>${ico("spark")} Suggest from my profile</button></div>
      <p class="small muted" style="margin-top:-6px">Happy replies mention one of these, a different one each time, e.g. "best cold coffee in Nagpur". Short phrases people search on Google work best. Never used on complaints.</p>
      <div class="row" style="flex-wrap:wrap;gap:6px;margin:8px 0 12px">${(D.gbpKw || []).map((k) => `<span class="tag">${esc(k.keyword)} <a href="javascript:void 0" data-g="kw-del" data-id="${k.id}" aria-label="Remove ${esc(k.keyword)}" style="margin-left:4px">✕</a></span>`).join("") || `<span class="muted small">No keywords yet. Add a few or tap Suggest.</span>`}</div>
      <div class="row" style="gap:8px;flex-wrap:nowrap"><input id="gbp-kw" maxlength="60" placeholder="e.g. gaming cafe in Nagpur" style="flex:1" ${canWrite() ? "" : "disabled"}><button class="btn primary" data-g="kw-add" ${canWrite() ? "" : "disabled"}>Add</button></div></div>`;
  const wireKw = () => { const ki = $("#gbp-kw"); if (ki) ki.onkeydown = (e) => { if (e.key === "Enter") el.querySelector('[data-g="kw-add"]').click(); }; };
  if (!g.connected) { el.innerHTML = intro + `<div class="card" style="max-width:720px">
      <h2>Connect your Google Business Profile</h2>
      <p class="muted" style="margin:8px 0 14px">Sign in with the Google account that owns or manages your profile. We'll read new reviews and post your replies. You can disconnect any time.</p>
      <ol class="small" style="margin:0 0 16px 18px;display:grid;gap:6px"><li>Tap <b>Connect Google</b> and choose your Google account.</li><li>Allow "manage your business listings". That's what lets us post replies.</li><li>Choose how replies go out. We recommend auto-replying to 4–5★ and approving 1–3★ yourself.</li></ol>
      <button class="btn primary" data-g="connect" ${canWrite() ? "" : "disabled"}>Connect Google</button>
      <div class="note" style="margin-top:14px">Until it's connected, you can still write replies in <a href="#seo">Keywords &amp; SEO → Review reply</a> and paste them on Google yourself.</div></div>
      <div style="max-width:720px">${kwCard}</div>`; wireKw(); return; }
  el.innerHTML = intro + `
    ${g.last_error ? `<div class="note" style="background:var(--bad-soft,#fde8e8);margin-bottom:14px"><b>Google says:</b> ${esc(g.last_error)}</div>` : ""}
    <div class="grid g4" style="margin-bottom:16px">${kpi("Waiting for you", todo.filter((r) => r.status !== "new").length, "drafts to approve")}${kpi("Replied", rv.filter((r) => r.status === "posted").length, `of ${rv.length} reviews`)}${kpi("Average rating", rv.length ? (rv.reduce((a, r) => a + (r.stars || 0), 0) / rv.length).toFixed(1) : "–", "latest 200 reviews")}${kpi("Last checked", g.last_sync_at ? ago(g.last_sync_at) : "never", "checks every hour")}</div>
    <div class="grid g2" style="align-items:start">
      <div class="card"><div class="card-head"><h2>How replies go out</h2></div>
        <div class="list">${GBP_MODES.map(([v, t, d]) => `<label class="item" style="cursor:pointer;align-items:flex-start"><input type="radio" name="gbp-mode" value="${v}" ${mode === v ? "checked" : ""} ${canWrite() ? "" : "disabled"} style="margin-top:4px;width:auto;flex:none;min-height:0"><div class="grow"><b>${t}</b><span class="muted small">${d}</span></div></label>`).join("")}</div></div>
      <div class="card"><div class="card-head"><h2>Connected profile</h2></div>
        <dl class="kv"><dt>Location</dt><dd>${esc(g.location_title || "Not chosen")}</dd><dt>Connected</dt><dd>${g.connected_at ? fmtDate(g.connected_at) : "–"}</dd></dl>
        ${(g.locations || []).length > 1 ? `<div class="field" style="margin-top:12px"><label for="gbp-loc">Use this location</label><select id="gbp-loc">${g.locations.map((l) => `<option value="${esc(l.name)}" ${l.name === g.location_name ? "selected" : ""}>${esc(l.title)}${l.address ? " · " + esc(l.address) : ""}</option>`).join("")}</select></div>` : ""}
        <div class="row" style="margin-top:12px"><button class="btn sm ghost" data-g="disconnect">Disconnect</button></div>
        <p class="small muted" style="margin-top:10px">Replies use your keywords only where they read naturally, and never on complaints.</p></div>
    </div>
    ${kwCard}
    <div class="card" style="margin-top:16px"><div class="card-head"><h2>Needs your OK</h2><div class="row" style="gap:8px">${todo.filter((r) => r.status !== "new").length > 1 && canWrite() ? `<button class="btn sm primary" data-g="post-all">Post all ${todo.filter((r) => r.status !== "new").length} replies</button>` : ""}<span class="pill ${todo.length ? "warn" : "good"}">${todo.length}</span></div></div>
      ${todo.length ? `<div class="list">${todo.map((r) => `<div class="item" style="align-items:flex-start;flex-direction:column;gap:8px">
        <div><b>${esc(r.reviewer || "Google user")} ${stars(r.stars)}</b><span class="muted small"> · ${r.review_time ? ago(r.review_time) : ""}${r.status === "error" ? ` · <span class="err">${esc(r.error || "couldn't post")}</span>` : ""}</span></div>
        ${r.comment ? `<p>“${esc(r.comment)}”</p>` : `<p class="muted small">Star rating only, no text.</p>`}
        <textarea data-draft="${r.id}" style="width:100%;min-height:80px" placeholder="Write your reply">${esc(r.draft || "")}</textarea>
        <div class="row"><button class="btn sm primary" data-g="post" data-id="${r.id}" ${canWrite() ? "" : "disabled"}>Post reply on Google</button><button class="btn sm" data-g="redraft" data-id="${r.id}" ${canWrite() ? "" : "disabled"}>${ico("spark")} New draft</button><button class="btn sm ghost" data-g="skip" data-id="${r.id}">Don't reply</button></div></div>`).join("")}</div>` : `<div class="empty">All caught up. New reviews are checked every hour.</div>`}</div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h2>Replied</h2></div>
      ${done.length ? `<div class="list">${done.slice(0, 50).map((r) => `<div class="item" style="align-items:flex-start"><div class="grow"><b>${esc(r.reviewer || "Google user")} ${stars(r.stars)}</b>${r.comment ? `<span class="small">“${esc(r.comment)}”</span>` : ""}${r.reply_text ? `<span class="small muted" style="display:block;margin-top:4px">↳ ${esc(r.reply_text)}</span>` : ""}</div>${r.status === "skipped" ? `<span class="pill">skipped</span>` : `<span class="pill good">replied</span>`}</div>`).join("")}</div>` : `<div class="empty">No replies yet.</div>`}</div>`;
  wireKw();
  el.querySelectorAll('[name="gbp-mode"]').forEach((r) => (r.onchange = async () => {
    try { await q(sb.from("businesses").update({ gbp_reply_mode: r.value }).eq("id", BID)); D.biz.gbp_reply_mode = r.value; toast("Saved"); } catch (e) { toast(e.message, "error"); drawGbp(); }
  }));
  const loc = $("#gbp-loc"); if (loc) loc.onchange = async () => { try { await gbpFn("gbp-sync", { action: "set_location", location: loc.value }); await gbpLoad(); drawGbp(); toast("Location changed"); } catch (e) { toast(e.message, "error"); } };
}
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-g]"); if (!el || !D.biz) return;
  const a = el.dataset.g, id = el.dataset.id;
  el.disabled = true;
  try {
    if (a === "connect") { const r = await gbpFn("gbp-connect", {}); location.href = r.url; return; }
    if (a === "sync") { const r = await gbpFn("gbp-sync", { action: "sync" }); toast(`Checked ${r.synced || 0} reviews · ${r.posted || 0} replied · ${r.drafted || 0} drafts`); }
    if (a === "disconnect") { if (!(await confirmBox("Disconnect Google?", "Auto-replies stop until you connect again. Your past replies stay on Google.", "Disconnect", { danger: true }))) { el.disabled = false; return; } await gbpFn("gbp-sync", { action: "disconnect" }); }
    if (a === "post") { const text = document.querySelector(`[data-draft="${id}"]`)?.value || ""; await gbpFn("gbp-sync", { action: "post", review_id: id, text }); toast("Reply posted on Google ✓"); }
    if (a === "redraft") { const r = await gbpFn("gbp-sync", { action: "redraft", review_id: id }); const t = document.querySelector(`[data-draft="${id}"]`); if (t) t.value = r.draft || ""; el.disabled = false; return; }
    if (a === "skip") await gbpFn("gbp-sync", { action: "skip", review_id: id });
    if (a === "kw-add" || a === "kw-del" || a === "kw-auto") {
      if (a === "kw-add") { const v = ($("#gbp-kw")?.value || "").trim().replace(/\s+/g, " ");
        if (v.length < 2) throw new Error("Type a keyword first"); if ((D.gbpKw || []).length >= 30) throw new Error("Keep it to 30 keywords. Remove one first.");
        if ((D.gbpKw || []).some((k) => k.keyword.toLowerCase() === v.toLowerCase())) throw new Error("Already added");
        await q(sb.from("business_keywords").insert({ business_id: BID, keyword: v, source: "own" })); toast("Keyword added"); }
      if (a === "kw-del") { await q(sb.from("business_keywords").delete().eq("id", id)); toast("Removed"); }
      if (a === "kw-auto") await autoKeywords(false);
      await gbpKwLoad(); drawGbp(); $("#gbp-kw")?.focus(); return; }
    if (a === "post-all") { const ids = (D.gbpReviews || []).filter((r) => ["draft", "error"].includes(r.status)).map((r) => r.id);
      const texts = ids.map((rid) => [rid, (document.querySelector(`[data-draft="${rid}"]`)?.value || "").trim()]).filter(([, t]) => t);
      if (!(await confirmBox(`Post ${texts.length} replies on Google?`, "Each reply goes live on your Google profile as written above.", "Post all"))) { el.disabled = false; return; }
      let ok = 0, bad = 0; for (const [rid, text] of texts) { try { await gbpFn("gbp-sync", { action: "post", review_id: rid, text }); ok++; } catch { bad++; } }
      toast(`${ok} replies posted${bad ? ` · ${bad} failed` : ""}`, bad ? "error" : ""); }
    await gbpLoad(); drawGbp(); nav();
  } catch (err) { toast(err.message, "error"); el.disabled = false; }
});

/* ---------- Log a visit ---------- */
function visitModal(pre = {}) {
  const m = openModal(`<div class="modal-head"><h2>${pre.scanned ? "Card scanned" : "Log a visit"}</h2><button class="btn ghost" data-close>Close</button></div>
    ${pre.scanned ? `<div class="result ok" style="margin-bottom:12px">✓ <b>${esc(pre.scanned.name)}</b> · ${pre.scanned.visits} visits so far. Enter the bill to add this visit.</div>` : ""}
    <form id="vf"><div class="fields">
      <div class="field"><label for="v-phone">Customer's mobile number</label>${phoneInput("v-phone", { cc: D.biz.country_code || "91", value: pre.phone || "", required: true, placeholder: "98xxxxxxxx" })}</div>
      <div class="field"><label for="v-name">Name</label><input id="v-name" placeholder="New customer? Enter name"></div>
      <div class="field"><label for="v-bill">Bill amount ₹</label><input id="v-bill" type="number" min="0" required></div>
      <div class="field"><label for="v-code">Coupon code</label><input id="v-code" style="text-transform:uppercase" placeholder="Optional"></div>
      ${ptsOn() ? `<div class="field" id="v-ptsf" hidden><label for="v-pts">Use points</label><div class="row" style="gap:6px;flex-wrap:nowrap"><input id="v-pts" type="number" min="0" step="1" placeholder="0" style="flex:1"><button type="button" class="btn sm" id="v-ptsmax">Use max</button></div></div>` : ""}
      <div class="field"><label for="v-grp">Add to group</label><select id="v-grp"><option value="">No group</option>${groupOptions().map(([g]) => `<option>${esc(g)}</option>`).join("")}</select></div></div>
      <div id="v-status" style="margin-top:12px"></div><p class="err" id="v-err"></p>
      <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save visit</button></div></form>`);
  let timer, seq = 0;
  const preview = async () => {
    const ph = readPhone("v-phone", m); if (!phoneOk(ph)) { m.querySelector("#v-status").innerHTML = ""; return; }
    const my = ++seq;
    try {
      const p = await q(sb.rpc("preview_visit", { p_business: BID, p_phone: "+" + ph, p_gross: +m.querySelector("#v-bill").value || 0, p_coupon: m.querySelector("#v-code").value.trim(), p_points: Math.max(0, Math.round(+m.querySelector("#v-pts")?.value || 0)) }));
      if (my !== seq || !modalOpen()) return;
      let h = "";
      if (p.customer) { h += `<div class="note" style="margin-bottom:8px">Returning: <b>${esc(p.customer.name)}</b> · ${p.customer.visits} visits · ${inr(p.customer.spend)}</div>`; m.querySelector("#v-name").placeholder = p.customer.name; }
      if (p.loyalty_enabled) { let t = `🎟️ Loyalty visit <b>${p.visit_no} of ${p.loyalty_stamps}</b>`;
        if (p.loyalty_reward) t += p.use === "loyalty" ? ` · reward <b>${esc(rwLabel({ ...p.loyalty_reward, max_discount: 0 }))}</b>` : ` · loyalty reward not used because the coupon gives more`;
        else if (p.next_reward) t += ` · next reward on visit ${p.next_reward.visit}`; if (p.completes_card) t += " · 🏆 completes the card";
        h += `<div class="note" style="margin-bottom:8px;background:var(--accent-soft)">${t}</div>`; }
      if (m.querySelector("#v-code").value.trim()) h += `<div class="result ${p.coupon_ok ? "ok" : "no"}" style="margin-bottom:8px">${esc(p.coupon_message || "")}${p.coupon_ok && p.use === "loyalty" ? " (loyalty reward is better)" : ""}</div>`;
      if (p.points_enabled) { const pf = m.querySelector("#v-ptsf"); if (pf) pf.hidden = !p.customer || !(+p.points >= +p.points_min);
        m.querySelector("#v-ptsmax") && (m.querySelector("#v-ptsmax").onclick = () => { m.querySelector("#v-pts").value = p.points_max_use || 0; preview(); });
        h += `<div class="note" style="margin-bottom:8px">⭐ ${p.customer ? `<b>${nfmt(p.points)} points</b> (worth ${inr(p.points * p.point_value)})${+p.points >= +p.points_min ? ` · can use up to <b>${nfmt(p.points_max_use)}</b> on this bill` : ` · can use points from ${nfmt(p.points_min)}`}` : "New customer: starts earning points today"}${+p.points_will_earn ? ` · earns <b>+${nfmt(p.points_will_earn)}</b> today` : ""}</div>`;
        if (p.points_error) h += `<div class="result no" style="margin-bottom:8px">${esc(p.points_error)}</div>`; }
      const g = +m.querySelector("#v-bill").value || 0, off = (+p.discount || 0) + (+p.points_discount || 0); if (g && off) h += `<div class="result ok">Customer pays ${inr(g - off)} (${inr(off)} off${+p.points_discount ? `, ${inr(p.points_discount)} from points` : ""})</div>`;
      m.querySelector("#v-status").innerHTML = h;
    } catch (e) { m.querySelector("#v-status").innerHTML = ""; }
  };
  m.querySelectorAll("input").forEach((i) => (i.oninput = () => { clearTimeout(timer); timer = setTimeout(preview, 300); })); m.querySelector("#v-phone-cc").onchange = preview;
  if (pre.phone) { if (pre.name) m.querySelector("#v-name").value = pre.name; preview(); m.querySelector("#v-bill").focus(); }
  m.querySelector("#vf").onsubmit = async (e) => {
    e.preventDefault(); const btn = e.submitter || m.querySelector("button.primary"); btn.disabled = true;
    try {
      const r = await q(sb.rpc("log_visit", { p_business: BID, p_phone: "+" + readPhone("v-phone", m), p_name: m.querySelector("#v-name").value, p_gross: +m.querySelector("#v-bill").value, p_coupon: m.querySelector("#v-code").value.trim(), p_points: Math.max(0, Math.round(+m.querySelector("#v-pts")?.value || 0)) }));
      const grp = m.querySelector("#v-grp")?.value; if (grp) { const cur = D.customers.find((x) => x.id === r.customer_id)?.tags || []; if (!cur.includes(grp)) await q(sb.from("customers").update({ tags: [...cur, grp] }).eq("id", r.customer_id)).catch(() => {}); }
      if (waOn()) sb.functions.invoke("wa-notify", { body: { business_id: BID, customer_id: r.customer_id } }).then(({ data }) => {
        if (data?.ok) toast("WhatsApp update sent to the customer"); else if (/credits/.test(data?.skipped || "")) toast("WhatsApp update not sent: no utility credits left", "error"); }).catch(() => {});
      await reload("customers", "visits", "coupons", "rhythm"); const c = D.customers.find((x) => x.id === r.customer_id);
      const shown = r.completed ? { ...c, stamps: D.prog.stamps } : c;
      openModal(`<div class="modal-head"><h2>${r.completed ? "🏆 Card completed!" : "Visit saved"}</h2><button class="btn ghost" data-close>Close</button></div>
        <p><b>${esc(c.name)}</b> pays <b class="num">${inr(r.net)}</b>${+r.discount ? ` after ${inr(r.discount)} off` : ""}${r.reward_label ? ` (${esc(r.reward_label)})` : r.use === "coupon" ? ` (coupon)` : ""}${+r.points_discount ? ` and ${inr(r.points_discount)} off with ${nfmt(r.points_use)} points` : ""}.</p>
        ${r.points_enabled ? `<p class="note">⭐ ${+r.points_earned ? `Earned <b>+${nfmt(r.points_earned)} points</b>. ` : ""}Balance now <b>${nfmt(r.points_after || 0)} points</b> (worth ${inr((r.points_after || 0) * (+r.point_value || 1))}).</p>` : ""}
        ${r.loyalty_enabled ? `<div style="display:flex;justify-content:center;margin-top:14px">${loyaltyCard({ bizName: D.biz.name, prog: D.prog, rewards: D.rewards, customer: shown })}</div>` : ""}
        ${r.loyalty_enabled || ptsOn() ? `<p class="note small" style="margin-top:12px"><b>Done.</b> ${c.visits <= 1 ? "Send them their card link below so they can see their stamps. " : ""}Next visit: find them on <b>Loyalty card → Give & stamp</b> and tap <b>+ Stamp</b> again.${D.prog?.scratch_enabled ? " If this visit earned a scratch card, it's waiting on their card link." : ""}</p>` : ""}
        <div class="modal-foot"><button class="btn" data-close>Done</button><button class="btn" data-a="kiosk" data-id="${c.id}">${ico("smile")} Feedback screen</button>${r.loyalty_enabled && c.visits <= 1 ? `<a class="btn wa" href="${esc(waLink(c))}" target="_blank" rel="noopener">${ico("wa")} Send card link</a>` : ""}${waBtn("Review request", `data-a="wa-one" data-id="${c.id}" data-tpl="review_request"`, "")}</div>`);
      softRender();
    } catch (err) { m.querySelector("#v-err").textContent = err.message; btn.disabled = false; }
  };
}

/* ---------- Counter feedback screen ---------- */
let K = null;
const FACES = ["", "Very bad", "Bad", "Okay", "Good", "Excellent"], ISSUES = ["Waiting time", "Staff behaviour", "Quality", "Price", "Cleanliness", "Something else"];
const freshK = (cid) => ({ step: "rate", rating: 0, cid: cid || "", tags: [], text: "", phone: "", fid: null });
function kiosk(cid) { K = freshK(cid); drawK(); }
function drawK() {
  const link = reviewLink(), c = D.customers.find((x) => x.id === K.cid);
  const gBtn = (cls) => (link ? `<a class="btn ${cls} k-btn" target="_blank" rel="noopener" href="${esc(link)}" data-k="opened">Write a Google review</a>` : "");
  let h;
  if (K.step === "rate") h = `<p class="k-biz">${esc(D.biz.name)}</p><h1 class="k-q">${c ? esc(c.name.split(" ")[0]) + ", how" : "How"} was your visit today?</h1><p class="k-sub">Tap a star. It takes 5 seconds.</p><div class="k-stars">${[1, 2, 3, 4, 5].map((n) => `<button class="k-star" data-k="rate" data-n="${n}" aria-label="${n} stars: ${FACES[n]}"><span aria-hidden="true">★</span><b class="num" style="font-size:20px;color:var(--ink)">${n}</b><small>${FACES[n]}</small></button>`).join("")}</div>`;
  else if (K.step === "happy") h = `<div class="k-big" aria-hidden="true">🎉</div><h1 class="k-q">Thank you! We're so glad you enjoyed it.</h1><p class="k-sub">Would you share that on Google? Scan this with your phone: we'll suggest a review you can edit, then copy it into Google.</p>${link ? `<div class="k-qr"><div id="k-qr"></div><span>Scan with your phone camera</span></div>` : ""}<div class="k-actions">${gBtn("primary")}<button class="btn ghost k-btn" data-k="done">Done</button></div>`;
  else if (K.step === "unhappy") h = `<h1 class="k-q">We're sorry we let you down.</h1><p class="k-sub">Please tell the owner what went wrong. It goes straight to them, privately, and they read every message.</p><div class="chips k-chips">${ISSUES.map((t) => `<button class="chip" data-k="tag" data-t="${t}" aria-pressed="${K.tags.includes(t)}">${t}</button>`).join("")}</div><textarea id="k-text" placeholder="Tell the owner what happened (optional)" aria-label="What happened">${esc(K.text)}</textarea>${c ? "" : `${phoneInput("k-phone", { cc: D.biz.country_code || "91", value: K.phone, placeholder: "Your number, so the owner can call you back (optional)", label: "Your phone number" })}`}<div class="k-actions"><button class="btn primary k-btn" data-k="send">Send privately to the owner</button></div>${link ? `<p class="k-quiet">You can also <a href="${esc(link)}" target="_blank" rel="noopener" data-k="opened">post a public review on Google</a>.</p>` : ""}`;
  else h = `<div class="k-big" aria-hidden="true">🙏</div><h1 class="k-q">${K.rating >= 4 && !K.text ? "Thank you for visiting! See you again soon." : "Thank you for telling us. The owner will see this today."}</h1>${link && K.rating <= 3 ? `<p class="k-quiet">You can also <a href="${esc(link)}" target="_blank" rel="noopener" data-k="opened">post a public review on Google</a>.</p>` : ""}<div class="k-actions"><button class="btn primary k-btn" data-k="again">Next customer</button></div>`;
  $("#kiosk-root").innerHTML = `<div class="kiosk" role="dialog" aria-modal="true" aria-label="Customer feedback"><button class="btn sm ghost k-exit" data-k="exit">Exit</button><div class="k-inner">${h}</div></div>`;
  if (K.step === "happy" && link && window.QRCode) new QRCode($("#k-qr"), { text: feedbackLink() + "&k=1&r=" + (K.rating || 5), width: 190, height: 190, colorDark: "#16203a", colorLight: "#ffffff" });
  clearTimeout(K.timer); if (K.step === "happy" || K.step === "thanks") K.timer = setTimeout(() => { if (K) { K = freshK(); drawK(); } }, K.step === "happy" ? 120000 : 20000);
}
async function saveK(extra = {}) {
  try { K.fid = await q(sb.rpc("counter_feedback", { p_business: BID, p_customer: K.cid || null, p_rating: K.rating, p_tags: K.tags, p_text: K.text, p_phone: K.phone ? "+" + K.phone : "", p_opened_google: !!extra.opened, p_id: K.fid })); }
  catch (e) { toast(e.message, "error"); }
}
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-k]"); if (!el || !K) return; const k = el.dataset.k;
  if (k === "exit") { clearTimeout(K.timer); K = null; $("#kiosk-root").innerHTML = ""; await reload("feedback"); softRender(); return; }
  if (k === "rate") { K.rating = +el.dataset.n; K.step = K.rating >= 4 ? "happy" : "unhappy"; drawK(); saveK(); }
  if (k === "opened") saveK({ opened: true });
  if (k === "improve") { K.step = "unhappy"; drawK(); }
  if (k === "tag") { K.text = $("#k-text")?.value || K.text; K.phone = $("#k-phone") ? readPhone("k-phone") : K.phone; K.tags = K.tags.includes(el.dataset.t) ? K.tags.filter((x) => x !== el.dataset.t) : [...K.tags, el.dataset.t]; drawK(); }
  if (k === "send") { K.text = ($("#k-text")?.value || "").trim(); K.phone = $("#k-phone") ? readPhone("k-phone") : ""; K.step = "thanks"; drawK(); saveK(); }
  if (k === "done") { K.step = "thanks"; drawK(); }
  if (k === "again") { K = freshK(); drawK(); }
});

/* ---------- forms ---------- */
// Loyalty page "Give a new card": name + mobile, then the card is ready to send, with the next step spelled out.
function giveCardForm() {
  formModal({ title: "Give a new loyalty card", submitLabel: "Create card", values: { phone: "" },
    fields: [{ key: "name", label: "Customer's name", required: true }, { key: "phone", label: "Mobile number", type: "phone", cc: D.biz.country_code || "91", required: true }, { key: "birthday", label: "Birthday (optional, for birthday wishes)", type: "date" }],
    onSave: async (v) => { if (!phoneOk(v.phone)) throw new Error(phoneHint(v.phone));
      const r = await q(sb.rpc("give_card", { p_business: BID, p_name: v.name, p_phone: v.phone, p_birthday: v.birthday || null }));
      await reload("customers"); const c = D.customers.find((x) => x.id === r.id) || { ...r, card_token: r.token, stamps: 0, points: 0 };
      setTimeout(() => cardReady(c), 50); } });
}
function cardReady(c) {
  openModal(`<div class="modal-head"><h2>✅ ${esc(c.name)}'s card is ready</h2><button class="btn ghost" data-close>Close</button></div>
    <ol class="ly-step-list ly-mini"><li class="done"><span>✓</span>Card created</li><li class="now"><span>2</span>Send it to them</li><li><span>3</span>Stamp on the next visit</li></ol>
    <p><b>Now send them their card.</b> Tap <b>Copy and open WhatsApp</b> to send the link, or let them scan this QR with their phone camera. They don't need an app.</p>
    <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:10px 0"><div id="cr-qr" style="background:#fff;padding:8px;border-radius:12px;line-height:0"></div><div class="row" style="flex-direction:column;align-items:stretch;gap:8px;flex:1;min-width:180px">${sendCardBtns(c)}</div></div>
    <div class="note"><b>Next step, on their next visit:</b> open <b>Loyalty card → Give & stamp</b>, type their mobile number (or tap <b>Scan card</b>), then tap <b>+ Stamp</b>. Rewards are applied by themselves.</div>
    <div class="modal-foot"><button class="btn" data-close>Done</button><button class="btn primary" data-a="cust-visit" data-id="${c.id}" ${canWrite() ? "" : "disabled"}>+ Stamp a visit now</button></div>`);
  if (window.QRCode) new QRCode($("#cr-qr"), { text: cardUrl(c), width: 130, height: 130, colorDark: "#16203a", colorLight: "#ffffff" });
}
function customerForm(c = { tags: [] }) {
  formModal({ title: c.id ? "Edit customer" : "Add customer", values: { ...c, groups: (c.tags || []).filter((t) => t !== "New"), phone: c.phone || "" },
    fields: [{ key: "name", label: "Name", required: true }, { key: "phone", label: "Mobile number", type: "phone", cc: D.biz.country_code || "91", required: true }, { key: "birthday", label: "Birthday", type: "date" }, { key: "email", label: "Email", type: "email" },
      { key: "groups", label: "Groups (for broadcasts)", type: "multiselect", full: true, options: groupOptions(c.tags || []) }, { key: "newgroup", label: "New group", full: true, placeholder: "e.g. Gym members, Wedding enquiry" }, { key: "notes", label: "Notes", type: "textarea", full: true }],
    extraFoot: c.id ? `<button type="button" class="btn danger" style="margin-right:auto" id="cust-del">Delete</button>` : "",
    onSave: async (v) => { const row = { name: v.name, phone: v.phone, birthday: v.birthday || null, email: v.email || null, tags: [...new Set([...(v.groups || []), ...String(v.newgroup || "").split(",").map((s) => s.trim().slice(0, 40)).filter(Boolean)])], notes: v.notes };
      if (!phoneOk(row.phone)) throw new Error(phoneHint(row.phone));
      if (c.id) await q(sb.from("customers").update(row).eq("id", c.id)); else await q(sb.from("customers").insert({ ...row, business_id: BID }));
      await reload("customers"); toast("Customer saved"); render(); } });
  if (c.id) $("#cust-del").onclick = async () => { if (await confirmBox(`Delete ${c.name}?`, "Their visits stay in your revenue numbers.", "Delete", { danger: true })) { await q(sb.from("customers").delete().eq("id", c.id)); await reload("customers"); render(); } };
}
function couponForm(k = { type: "percent", active: true }) {
  formModal({ title: k.id ? "Edit coupon" : "New coupon", values: k,
    fields: [{ key: "code", label: "Code", required: true, placeholder: "WELCOME10" }, { key: "title", label: "Name (for you)" }, { key: "type", label: "Type", type: "select", options: [["percent", "Percent off"], ["flat", "Flat ₹ off"]] },
      { key: "value", label: "Value", type: "number", required: true, min: 1 }, { key: "max_discount", label: "Max discount ₹ (percent only)", type: "number", min: 0 }, { key: "min_bill", label: "Minimum bill ₹", type: "number", min: 0 },
      { key: "expiry", label: "Valid till", type: "date" }, { key: "usage_limit", label: "Total uses (empty = unlimited)", type: "number", min: 0 },
      { key: "show_to_customers", label: "Show in the customer app", type: "checkbox", full: true }, { key: "active", label: "Active", type: "checkbox", full: true }],
    extraFoot: k.id ? `<button type="button" class="btn danger" style="margin-right:auto" id="cp-del">Delete</button>` : "",
    onSave: async (v) => { const row = { ...v, code: v.code.toUpperCase().replace(/\s+/g, ""), max_discount: v.max_discount || 0, min_bill: v.min_bill || 0, usage_limit: v.usage_limit || 0, expiry: v.expiry || null };
      if (k.id) await q(sb.from("coupons").update(row).eq("id", k.id)); else await q(sb.from("coupons").insert({ ...row, business_id: BID })); await reload("coupons"); toast("Coupon saved"); render(); } });
  if (k.id) $("#cp-del").onclick = async () => { if (await confirmBox("Delete coupon?", "Past redemptions stay in your sales.", "Delete", { danger: true })) { await q(sb.from("coupons").delete().eq("id", k.id)); await reload("coupons"); render(); } };
}
function importModal() {
  const m = openModal(`<div class="modal-head"><h2>Import customers</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-bottom:10px">One per line: <b>name, phone, birthday (YYYY-MM-DD), tags</b>. Paste from Excel or Google Sheets.</p>
    <textarea id="imp" style="min-height:180px" placeholder="Priya Sharma, 9876543210, 1990-11-10, VIP"></textarea><div class="row" style="margin-top:8px"><input type="file" id="imp-f" accept=".csv,.txt" aria-label="CSV file"></div><p class="err" id="imp-err"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="imp-go">Import</button></div>`);
  m.querySelector("#imp-f").onchange = async (e) => { const f = e.target.files[0]; if (f) m.querySelector("#imp").value = await f.text(); };
  m.querySelector("#imp-go").onclick = async () => {
    const have = new Set(D.customers.map((c) => c.phone)); let skipped = 0; const rows = [];
    for (const line of m.querySelector("#imp").value.split(/\r?\n/)) { const [name, phone, bday, ...tags] = line.split(/\t|,/).map((s) => s.trim().replace(/^"|"$/g, ""));
      const p = normPhone(phone, D.biz.country_code); if (!name || p.length < 11 || have.has(p) || /name/i.test(name)) { if (line.trim()) skipped++; continue; } have.add(p);
      rows.push({ business_id: BID, name, phone: p, birthday: /^\d{4}-\d{2}-\d{2}$/.test(bday || "") ? bday : null, tags: tags.flatMap((t) => t.split(/[;|]/)).map((t) => t.trim()).filter(Boolean), notes: "Imported" }); }
    try { for (let i = 0; i < rows.length; i += 500) await q(sb.from("customers").insert(rows.slice(i, i + 500))); closeModal(); await reload("customers"); toast(`Imported ${rows.length}${skipped ? `, skipped ${skipped}` : ""}`); render(); }
    catch (e) { m.querySelector("#imp-err").textContent = e.message; }
  };
}
function exportCSV() {
  const rows = [["name", "phone", "birthday", "tags", "visits", "spend", "last_visit", "stamps", "points", "review"]].concat(D.customers.map((c) => [c.name, c.phone, c.birthday || "", (c.tags || []).join(";"), c.visits, c.spend, (c.last_visit || "").slice(0, 10), c.stamps, c.points || 0, c.review_status]));
  copy(rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(",")).join("\n"), "Customer list copied as CSV");
}

/* ---------- actions ---------- */
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-a]"); if (!el || !D.biz) return;
  const a = el.dataset.a, id = el.dataset.id, cust = () => D.customers.find((c) => c.id === id);
  if (D.RES && ["buy-custom", "buy-module", "buy-pack", "buy-product", "pay", "pay-plan", "renew", "upgrade-to", "wa-buy"].includes(a)) {
    return resModal(a.includes("module") || a === "upgrade-to" ? "To add a feature or change your plan" : a.includes("pack") || a.includes("custom") || a === "wa-buy" ? "To add WhatsApp credits" : "To renew or pay for your plan"); }
  try {
    switch (a) {
      case "scan": startScan(); break;
      case "card-copy": copy(cardUrl(cust()), "Card link"); break;
      case "copy-open": { const c = cust() || D.customers.find((x) => x.id === id); if (c) { try { await navigator.clipboard.writeText(cardMsg(c)); toast("Message copied. Paste it if it isn't filled in, then press send."); } catch {} } return; }
      case "visit": visitModal(); break;
      case "cust-open": customerSheet(id); break;
      case "cust-visit": { const c = cust(); if (modalOpen()) closeModal(); visitModal({ phone: c.phone, name: c.name }); break; }
      case "kiosk": closeModal(); kiosk(id); break;
      case "seg": custSeg = id; render(); break;
      case "cust-new": if (location.hash.startsWith("#loyalty") && hasMod("loyalty")) giveCardForm(); else customerForm(); break;
      case "cust-edit": customerForm(cust()); break;
      case "import": importModal(); break;
      case "bulk-cards": bulkCardsModal({ D, BID, reload, render, cardUrl, sendCardBtns, ptsOn, loyOn, canWrite }); break;
      case "export": exportCSV(); break;
      case "card": cardModal(cust()); break;
      case "card-full": closeModal(); $("#kiosk-root").innerHTML = `<div class="kiosk"><button class="btn sm ghost k-exit" data-a="close-full">Close</button><div class="k-inner"><p class="k-biz">${esc(D.biz.name)}</p><h1 class="k-q">Your loyalty card</h1>${loyaltyCard({ bizName: D.biz.name, prog: D.prog, rewards: D.rewards, customer: cust() })}<div id="k-cardqr" style="background:#fff;padding:10px;border-radius:14px;margin:16px auto 0;width:max-content;line-height:0"></div><p class="k-fine">Scan to save this card on your phone.</p></div></div>`; if (window.QRCode) new QRCode($("#k-cardqr"), { text: cardUrl(cust()), width: 150, height: 150, colorDark: "#16203a", colorLight: "#ffffff" }); break;
      case "close-full": $("#kiosk-root").innerHTML = ""; break;
      case "mark-reviewed": await q(sb.from("customers").update({ review_status: "reviewed" }).eq("id", id)); await reload("customers"); toast("Marked as reviewed ⭐"); render(); break;
      case "mark-asked": await q(sb.from("customers").update({ review_status: "requested", review_requested_at: new Date().toISOString() }).eq("id", id)); await reload("customers"); render(); break;
      case "copy": copy(el.dataset.text); break;
      case "qr-tools": { const on = el.checked; await q(sb.from("businesses").update({ qr_tools: on }).eq("id", BID)); D.biz.qr_tools = on; toast(on ? "Download and Print buttons on" : "Buttons hidden"); render(); break; }
      case "fb-qr-dl": await fbQrDownload(); break;
      case "fb-qr-print": await fbQrPrint(); break;
      case "fb-resolve": await q(sb.from("feedback").update({ status: "resolved" }).eq("id", id)); await reload("feedback"); toast("Resolved"); render(); break;
      case "fb-reopen": await q(sb.from("feedback").update({ status: "open" }).eq("id", id)); await reload("feedback"); render(); break;
      case "coupon-new": couponForm(); break;
      case "coupon-edit": couponForm(D.coupons.find((k) => k.id === id)); break;
      case "rem-done": case "rem-toggle": { const r = D.reminders.find((x) => x.id === id); await q(sb.from("reminders").update({ done: a === "rem-done" ? true : !r.done }).eq("id", id)); await reload("reminders"); render(); break; }
      case "rem-del": await q(sb.from("reminders").delete().eq("id", id)); await reload("reminders"); render(); break;
      case "ly-theme": lyRead(); LD.theme = id; render(); break;
      case "ly-add": { lyRead(); const used = new Set(LD.mids.map((r) => r.visit_no)); let v = 1; while (used.has(v) && v < LD.stamps - 1) v++; if (!used.has(v) && v < LD.stamps) LD.mids.push({ visit_no: v, type: "percent", value: 10, max_discount: 0, note: "" }); LD.mids.sort((x, y) => x.visit_no - y.visit_no); render(); break; }
      case "ly-del": lyRead(); LD.mids.splice(+id, 1); render(); break;
      case "ly-reset": LD = null; render(); break;
      case "lr-save": { const v = { card_optin: $("#lr-optin").checked, card_days: +$("#lr-days").value || 0, reward_scope: $("#lr-scope").value.trim(), pos_rewards: $("#lr-pos").checked,
          ...(document.querySelector("[data-lrcat]") ? { reward_categories: [...document.querySelectorAll("[data-lrcat]:checked")].map((x) => x.dataset.lrcat) } : {}) };
        await q(sb.rpc("save_loyalty_rules", { p_business: BID, p: v })); await reload("loyalty"); toast("Card rules saved"); render(); break; }
      case "ly-save": lyRead(); await q(sb.rpc("save_loyalty", { p_business: BID, p: compiled() })); await reload("loyalty"); LD = null; toast("Loyalty card saved"); render(); break;
      case "wa-one": await waOne(cust(), el.dataset.tpl); break;
      case "pts-adjust": ptsAdjust(cust()); break;
      case "pts-save": { const v = { points_per_100: ptsPer100(), point_value: +$("#pt-val").value, points_min_redeem: +$("#pt-min").value, points_max_pct: +$("#pt-max").value };
        if (!(v.points_per_100 > 0)) throw new Error("Set how many points customers get on a bill");
        if (v.points_per_100 > 100) throw new Error("That's more than 100 points per ₹100. Lower the points or raise the bill amount.");
        await q(sb.rpc("save_points", { p_business: BID, p: v })); await reload("loyalty"); toast("Points saved ⭐"); render(); break; }
      case "sc-add": scRead(); SCP.push({ type: "percent", value: 10, label: "", weight: 1, active: true }); lyScratch(); break;
      case "sc-del": scRead(); SCP.splice(+id, 1); lyScratch(); break;
      case "jn-save": { const r = await q(sb.rpc("save_card_request", { p_business: BID, p: { enabled: $("#jn-on").checked, auto: $("#jn-auto").checked } }));
        Object.assign(D.prog, { req_enabled: r.enabled, req_auto: r.auto, req_code: r.code }); toast(r.enabled ? (r.auto ? "On: everyone gets a card straight away. Print the QR." : "On: requests wait for your approval. Print the QR.") : "Saved (off)"); lyJoin(); break; }
      case "jn-new": if (!(await confirmBox("Replace the QR and link?", "The old \"Get your loyalty card\" QR and the link you shared both stop working straight away. Print the new QR and share the new link.", "Replace QR and link"))) break;
        { const r = await q(sb.rpc("save_card_request", { p_business: BID, p: { new_code: true } })); D.prog.req_code = r.code; toast("New QR and link ready. Print the QR and share the new link."); lyJoin(); } break;
      case "jn-print": jnPrint(); break;
      case "jn-copy": copy(jnUrl(), "Card request link"); break;
      case "jn-wa": window.open(`https://wa.me/?text=${encodeURIComponent(`Get your ${D.biz.name} loyalty card: fill in your name and mobile number here ${jnUrl()}`)}`, "_blank", "noopener"); break;
      case "jn-oksel": case "jn-okall": { const ids = a === "jn-okall" ? [...document.querySelectorAll(".jn-sel")].map((x) => x.value) : [...document.querySelectorAll(".jn-sel:checked")].map((x) => x.value);
        if (!ids.length) { toast("Tick the requests to approve first", "bad"); break; }
        if (!(await confirmBox(`Approve ${ids.length} card request${ids.length === 1 ? "" : "s"}?`, `${ids.length} new loyalty card${ids.length === 1 ? "" : "s"} will be made. No message is sent; send each card link from Recent requests.`, `Approve ${ids.length}`))) break;
        let ok = 0, bad = 0; for (const x of ids) { try { await q(sb.rpc("card_request_decide", { p_business: BID, p_id: x, p_ok: true })); ok++; } catch { bad++; } }
        await reload("customers"); toast(`${ok} card${ok === 1 ? "" : "s"} given${bad ? `, ${bad} couldn't be approved (see the list)` : ""}`, bad ? "bad" : undefined); lyJoin(); break; }
      case "jn-ok": { const r = await q(sb.rpc("card_request_decide", { p_business: BID, p_id: id, p_ok: true })); await reload("customers");
        const c = D.customers.find((x) => x.id === r.id); toast("Card given"); lyJoin(); if (c) cardReady(c); break; }
      case "jn-no": if (!(await confirmBox("Turn down this request?", "No card is given. They can ask again after 24 hours.", "Turn down"))) break;
        await q(sb.rpc("card_request_decide", { p_business: BID, p_id: id, p_ok: false })); toast("Turned down"); lyJoin(); break;
      case "jn-send": { const c = D.customers.find((x) => x.id === id); if (c) cardReady(c); else toast("Customer not found", "bad"); break; }
      case "si-save": { const r = await q(sb.rpc("save_selfin", { p_business: BID, p: { enabled: $("#si-on").checked, hours: +$("#si-hours").value, approve: $("#si-ok").checked } }));
        Object.assign(D.prog, { selfin_enabled: r.enabled, selfin_hours: r.hours, selfin_approve: r.approve, selfin_code: r.code }); toast(r.enabled ? "Self check-in is on. Print the QR for your counter." : "Saved (off)"); lySelfin(); break; }
      case "si-new": if (!(await confirmBox("Change the QR?", "The old QR stops working straight away. Print the new one and put it on the counter.", "Change QR"))) break;
        { const r = await q(sb.rpc("save_selfin", { p_business: BID, p: { new_code: true } })); D.prog.selfin_code = r.code; toast("New QR ready. Print it."); lySelfin(); } break;
      case "si-print": siPrint(); break;
      case "si-copy": copy(siUrl(), "Check-in link"); break;
      case "si-ok": case "si-no": { const r = await q(sb.rpc("selfin_decide", { p_business: BID, p_id: id, p_ok: a === "si-ok" }));
        if (a === "si-ok") { await reload("customers"); toast(`Visit added: ${r.stamps} of ${r.of} stamps`); } else toast("Turned down"); lySelfin(); break; }
      case "sc-save": { scRead(); const v = { scratch_enabled: $("#sc-on").checked, scratch_every: +$("#sc-every").value, scratch_min_bill: +$("#sc-min").value || 0, scratch_days: +$("#sc-days").value || 0,
          prizes: SCP.map((x) => ({ id: x.id || null, type: x.type, value: x.value, label: x.label, weight: x.weight, active: x.active !== false })) };
        if (v.scratch_enabled && !v.prizes.length) throw new Error("Add at least one prize");
        await q(sb.rpc("save_scratch", { p_business: BID, p: v })); await reload("loyalty"); SCP = null; toast(v.scratch_enabled ? "Scratch cards are on 🎁" : "Scratch cards saved (off)"); render(); break; }
      case "sc-use": { if (!(await confirmBox("Use this prize?", `Give the customer <b>${esc(el.dataset.label || "the prize")}</b> on this bill. A prize can be used only once.`, "Use prize"))) break;
        const r = await q(sb.rpc("scratch_use", { p_business: BID, p_card: id })); toast(`Prize used: ${r.label}`); el.closest(".sc-item")?.remove(); break; }
      case "ly-reminders": LYT = "msgs"; location.hash = "loyalty"; break;
      case "ly-buy": WA.tab = "credits"; location.hash = "whatsapp"; break;
      case "ly-focus": LYT = "counter"; if (!$("#ly-q")) render(); $("#ly-q")?.focus(); $("#ly-q")?.scrollIntoView({ block: "center", behavior: "smooth" }); break;
      case "kw-add-s": await addKw(el.dataset.kw, "suggested"); break;
      case "kw-del": await q(sb.from("business_keywords").delete().eq("id", id)); await seoLoad(); drawSeo(); break;
      case "kw-ai": { el.disabled = true; el.innerHTML = `<span class="spinner"></span> Thinking…`;
        try { const r = await aiCall("suggest_keywords", {}); D.kwAi = r.keywords || []; toast(`${D.kwAi.length} new ideas added to suggestions`); }
        catch (e) { if (e.fallback) { const cat = (D.biz.categories?.name || "shop").toLowerCase().split(" & ")[0], c = cityOf() || "my city";
            D.kwAi = [`${cat} near me`, `best ${cat} in ${c}`, `${cat} in ${c}`, `affordable ${cat} ${c}`, `top rated ${cat} ${c}`, `${cat} open now ${c}`]; toast("Added a few common search ideas below");
          } else toast(e.message, "error"); }
        drawSeo(); break; }
      case "seo-kind": SEO = { kind: id, out: "", input: SEO.kind === id ? SEO.input : {} }; drawSeo(); break;
      case "seo-go": {
        if (SEO.kind === "post" && !(SEO.input.topic || "").trim()) { toast("Write what the post is about", "error"); break; }
        if (SEO.kind === "reply" && !(SEO.input.review || "").trim()) { toast("Paste the customer's review first", "error"); break; }
        el.disabled = true; el.innerHTML = `<span class="spinner"></span> Writing…`;
        try { const r = await aiCall(SEO.kind, SEO.input); SEO.out = r.text || ""; }
        catch (e) { if (e.fallback) { SEO.out = templateDraft(SEO.kind, SEO.input); toast("Drafted from a template (AI writing isn't switched on yet). Edit it to make it yours."); } else toast(e.message, "error"); }
        drawSeo(); break; }
      case "seo-copy": copy($("#seo-out").value, "Draft copied"); break;
      case "seo-save": { const body = $("#seo-out").value.trim(); if (!body) { toast("Nothing to save yet", "error"); break; }
        await q(sb.from("business_content").insert({ business_id: BID, kind: SEO.kind, title: (SEO.input.topic || SEO.input.reviewer || "").slice(0, 80), body })); await seoLoad(); drawSeo(); toast("Saved to your library"); break; }
      case "seo-del": await q(sb.from("business_content").delete().eq("id", id)); await seoLoad(); drawSeo(); break;
      case "wa-compose": WA.aud = el.dataset.aud || "all"; if (el.dataset.aud) WA.tab = "broadcast"; location.hash = "whatsapp"; break;
      case "ly-newvisit": visitModal({ phone: id }); break;
      case "wa-buy": location.hash = "whatsapp"; document.querySelector("#wa-view") && openModal(`<div class="modal-head"><h2>Buy WhatsApp credits</h2><button class="btn ghost" data-close>Close</button></div><p class="small">You have ${balText()}.</p>${customBuy()}${packGroups(D.packs || [], true)}`, { wide: true }); break;
      case "buy-pack": closeModal(); await order("wa_credits", id); break;
      case "kw-auto": el.disabled = true; await autoKeywords(false); el.disabled = false; break;
      case "fb-draft": { const f = D.feedback.find((x) => x.id === id); if (!f) break; el.disabled = true; el.textContent = "Writing…";
        let text = ""; try { text = (await aiCall("complaint_reply", { name: f.name || "", rating: String(f.rating), tags: (f.tags || []).join(", "), text: f.text || "" })).text; }
        catch { text = `Hi ${(f.name || "").split(" ")[0] || "there"}, thank you for telling us about your visit to ${D.biz.name}. We're really sorry we let you down${(f.tags || []).length ? ` on ${f.tags.join(", ").toLowerCase()}` : ""}. We're looking into it so it doesn't happen again. We'd love the chance to make it right on your next visit. – ${D.biz.name}`; }
        el.disabled = false; el.innerHTML = `${ico("spark")} Draft a reply`;
        const m = openModal(`<div class="modal-head"><h2>Reply to ${esc(f.name || "the customer")}</h2><button class="btn ghost" data-close>Close</button></div>
          <p class="small muted">Edit it so it sounds like you. Sending from WhatsApp on your phone is free.</p><textarea id="fbd" rows="6" style="width:100%">${esc(text)}</textarea>
          <div class="modal-foot"><button class="btn" id="fbd-copy">${ico("copy")} Copy</button>${f.phone ? `<a class="btn primary" id="fbd-wa" target="_blank" rel="noopener">${ico("wa")} Open in WhatsApp</a>` : ""}</div>`);
        const t = m.querySelector("#fbd"), wa = m.querySelector("#fbd-wa"), upd = () => { if (wa) wa.href = `https://wa.me/${f.phone}?text=${encodeURIComponent(t.value)}`; }; upd(); t.oninput = upd;
        m.querySelector("#fbd-copy").onclick = () => copy(t.value); break; }
      case "offer-ai": { const goal = await new Promise((res) => { const m = openModal(`<div class="modal-head"><h2>Offer ideas with AI</h2><button class="btn ghost" data-close>Close</button></div>
          <div class="field"><label for="oa-g">What's the occasion or goal?</label><input id="oa-g" placeholder="e.g. Diwali, slow Mondays, bring back old customers" maxlength="120"></div>
          <div class="modal-foot"><button class="btn primary" id="oa-go">Suggest offers</button></div>`); m.querySelector("#oa-go").onclick = () => res(m.querySelector("#oa-g").value.trim() || "bring customers back"); });
        const box = document.querySelector(".modal"); box.querySelector(".modal-foot").innerHTML = `<span class="spinner"></span> Thinking…`;
        try { const { ideas } = await aiCall("offer_ideas", { goal });
          if (!ideas?.length) throw new Error("No ideas came back. Try again.");
          box.innerHTML = `<div class="modal-head"><h2>Pick an offer</h2><button class="btn ghost" data-close>Close</button></div><div class="list">${ideas.map((o, i) => `<div class="item" style="align-items:flex-start"><div class="grow"><b>${esc(o.title || o.code)}</b> <span class="tag">${esc(o.code)}</span><span class="muted small">${o.type === "percent" ? o.value + "% off" : inr(o.value) + " off"}${o.min_bill ? ` on bills over ${inr(o.min_bill)}` : ""} · ${o.days} days${o.why ? ` · ${esc(o.why)}` : ""}</span></div><button class="btn sm primary" data-i="${i}">Use this</button></div>`).join("")}</div>`;
          box.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { const o = ideas[+b.dataset.i]; closeModal(); couponForm({ code: o.code, title: o.title, type: o.type, value: o.value, min_bill: o.min_bill, expiry: new Date(Date.now() + o.days * 864e5).toISOString().slice(0, 10), active: true, show_to_customers: true }); }));
        } catch (e2) { box.querySelector(".modal-foot").innerHTML = `<p class="err">${esc(e2.fallback ? "AI isn't available right now. Try again later." : e2.message)}</p>`; } break; }
      case "tpl-ai": { const idea = await new Promise((res) => { const m = openModal(`<div class="modal-head"><h2>Write with AI</h2><button class="btn ghost" data-close>Close</button></div>
          <div class="field"><label for="ta-i">What should the message be about?</label><input id="ta-i" maxlength="160" placeholder="e.g. Diwali offer, new menu, appointment reminder"></div>
          <div class="modal-foot"><button class="btn primary" id="ta-go">Write it</button></div>`); const i = m.querySelector("#ta-i");
          m.querySelector("#ta-go").onclick = () => { const v = i.value.trim(); if (v) { closeModal(); res(v); } }; i.onkeydown = (e) => { if (e.key === "Enter") m.querySelector("#ta-go").click(); }; });
        el.disabled = true; el.textContent = "Writing…";
        try { const r = await aiCall("template", { idea, category: $("#nt-cat").value }); $("#nt-body").value = r.text.trim(); $("#nt-body").dispatchEvent(new Event("input")); if (!$("#nt-title").value) $("#nt-title").value = idea.slice(0, 60); toast("Draft ready. Edit it, then send for approval."); }
        catch (e2) { toast(e2.fallback ? "AI isn't available right now." : e2.message, "error"); }
        el.disabled = false; el.innerHTML = `${ico("spark")} Write with AI`; break; }
      case "buy-custom": { const { m, u } = customTotal(), err = $("#cb-err");
        try { const r = await q(sb.rpc("order_wa_credits", { p_business: BID, p_marketing: m, p_utility: u })); closeModal(); D.pays = null; await payModal(r.payment_id); }
        catch (e2) { if (err) err.textContent = e2.message; else toast(e2.message, "error"); } break; }
      case "buy-product": if (await confirmBox("Buy this service?", "We'll create a payment for it. Branditude's team will contact you to get started once it's paid.", "Continue to payment")) await order("product", id); break;
      case "buy-module": {
        const m = (D.mods || []).find((x) => x.id === id); if (!m) break;
        const want = [...new Set([...(D.biz.addon_modules || []), m.key])];
        PKGS_CACHE = PKGS_CACHE || plansForBiz(await q(sb.from("packages").select("*").eq("active", true).order("sort")).catch(() => []));
        const cost = (D.biz.packages?.monthly_price || 0) + want.reduce((t, k) => t + (+(modInfo(k)?.addon_price) || 0), 0);
        const better = PKGS_CACHE.find((p) => p.id !== D.biz.package_id && want.every((k) => (p.modules || []).includes(k)) && +p.monthly_price <= cost);
        const msg = better ? `The ${better.name} plan (${inr(better.monthly_price)}/month) already includes ${m.name}${want.length > 1 ? " and your other add-ons" : ""}, for the same or less than adding them one by one.` : m.blurb;
        if (better && await confirmBox(`Switch to ${better.name} instead?`, msg, `Switch to ${better.name}`)) { await order("subscription", better.id, D.biz.billing || "monthly"); break; }
        if (await confirmBox(`Add ${m.name}?`, better ? "We'll create a payment for the add-on only." : msg, +m.addon_price ? "Continue to payment" : "Switch on")) await order("module", id);
        break; }
      case "renew": await order("subscription", id, el.dataset.bill); break;
      case "upgrade-to": { PKGS_CACHE = PKGS_CACHE || plansForBiz(await q(sb.from("packages").select("*").eq("active", true).order("sort")));
        const pl = PKGS_CACHE.find((p) => (p.modules || []).includes(id));
        if (pl && await confirmBox(`Upgrade to ${pl.name}?`, `${pl.name} is ${inr(pl.monthly_price)}/month and includes ${modInfo(id)?.name || "this"}. Your current plan's paid days carry on until you pay.`, `Continue to payment`)) await order("subscription", pl.id, D.biz.billing || "monthly");
        break; }
      case "am-save": { const box = el.closest("[data-auto]"), v = (k) => box.querySelector(`[data-am="${k}"]`);
        const row = { business_id: BID, kind: id, enabled: v("enabled").checked, days: v("days") ? +v("days").value || 0 : 0, times: v("times") ? Math.min(5, Math.max(1, +v("times").value || 1)) : 1,
          gap_days: v("gap_days") ? Math.min(60, Math.max(1, +v("gap_days").value || 3)) : 3, offer: v("offer") ? v("offer").value.trim() : "", daily_cap: v("daily_cap") ? Math.min(1000, Math.max(1, +v("daily_cap").value || 50)) : 1000, updated_at: new Date().toISOString() };
        if (row.enabled && !(await confirmBox("Turn this reminder on?", `Charges apply: each message uses 1 ${AUTO[id].util ? "utility" : "promotional"} credit${ownRates() ? ` (${rateFmt(D.waRates[AUTO[id].util ? "utility" : "marketing"])} + GST)` : AUTO[id].util ? (D.waRates ? ` (about ${inr2(+D.waRates.utility)})` : "") : D.perMsg ? ` (about ${inr2(D.perMsg[0])}–${inr2(D.perMsg[1])})` : ""}. ${AUTO[id].instant ? "One message per visit, using a utility credit." : `Up to ${row.daily_cap} messages a day.`} You can turn it off any time.`, "Turn on")))
          { v("enabled").checked = false; box.classList.remove("on"); break; }
        await q(sb.from("auto_msgs").upsert(row, { onConflict: "business_id,kind" })); toast(row.enabled ? (AUTO[id].instant ? "On. Customers get it right after each visit." : "Reminder on. It runs every morning.") : "Reminder saved (off)"); if ($("#ly-msgs")) lyMsgs(); else after.whatsapp(); break; }
      case "tpl-submit": { const v = (x) => $("#" + x).value.trim(), t = tplBlanks(v("nt-body"));
        if (!t.body.includes("{{1}}")) { $("#nt-err").textContent = "Add [Customer name] so the message greets each customer by name."; break; }
        const ex = Object.fromEntries([...$$("[data-nts]")].map((i) => [i.dataset.nts.toLowerCase(), i.value.trim()]));
        if (t.labels.some((l) => !ex[l.toLowerCase()])) { $("#nt-err").textContent = "Fill in an example for every [blank]. WhatsApp needs them to approve the message."; break; }
        try { await q(sb.rpc("submit_wa_template", { p_business: BID, p: { title: v("nt-title"), category: v("nt-cat"), language: v("nt-lang"), body: t.body,
            params: t.labels, sample: t.labels.map((l) => ex[l.toLowerCase()]) } }));
          toast("Sent to Branditude for approval"); WA.tab = "templates"; after.whatsapp(); } catch (e) { $("#nt-err").textContent = e.message; }
        break; }
      case "pay": await payModal(id); break;
      case "pay-cancel": await cancelPay(id); break;
      case "pay-plan": await payPlan(); break;
      case "wa-send": {
        const t = D.tpls.find((x) => x.id === WA.tpl), aud = audience(WA.aud).filter((c) => c.phone);
        if (!(await confirmBox(`Send to ${aud.length} customers?`, `This uses ${aud.length * t.credits_per_message} ${CREDIT[kindOf(t)].short} credits. Failed messages are refunded.`, "Send now"))) break;
        el.disabled = true; el.innerHTML = `<span class="spinner"></span> Sending…`;
        const r = await sendWA(aud.map((c) => c.id), t.id, WA.params.slice(0, t.params.length), t.title);
        D.wallet = r.balance; D.walletU = r.utility_balance ?? D.walletU; toast(`Sent ${r.sent}${r.failed ? `, ${r.failed} failed (refunded)` : ""}`); WA.params = []; after.whatsapp(); break;
      }
    }
  } catch (err) { toast(err.message, "error"); }
});

/* ---------- Staff, salary, QR menu, orders (separate modules) ---------- */
const moduleApi = { VIEWS, after, head, kpi, can, hasMod, reload, render, softRender, ctx: () => ({ D, BID, canWrite: canWrite() }), isRoute: (r) => route() === r, setOrderBadge: (n) => { if (D.newOrders !== n) { D.newOrders = n; nav(); } } };
registerStaff(moduleApi);
registerMenu(moduleApi);
registerPos(moduleApi);
registerInventory(moduleApi);
registerWaiter(moduleApi);
registerTeam(moduleApi);
registerAccounts(moduleApi);
registerGaming(moduleApi);
registerClasses(moduleApi);
registerSchool(moduleApi);
registerEdu(moduleApi);
registerFood({ ...moduleApi, setOrderBadge: (n) => { if (D.newOnline !== n) { D.newOnline = n; nav(); } } });
