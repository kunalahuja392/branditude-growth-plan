// Agency portal: super admin + team
import { logoField } from "./logo.js";
import { sb, q } from "./sb.js";
import { SUPABASE_URL } from "./config.js";
import { phoneLinkHTML, bindPhoneLink } from "./phone-link.js";
import { $, $$, esc, inr, inr2, nfmt, fmtDate, fmtDT, ago, daysSince, toast, openModal, closeModal, confirmBox, formModal, ico, shell, barChart, hbars, statusPill, prettyPhone, copy, todayISO } from "./ui.js";

let C, D = {};
const isSuper = () => C.profile.role === "super_admin";
const ROUTES = () => [
  { label: "", items: [["overview", "Overview", "dash"], ["leads", "Leads", "inbox", D.stats?.leads_open || ""], ["businesses", "Businesses", "store"], ["resellers", "Resellers", "users"], ["partners", "Partners", "users"], ["payments", "Payments", "rupee", D.stats?.payments_pending || ""], ["food", "Food delivery", "food"]] },
  { label: "Back of House Co", items: [["supply", "Supply orders", "receipt", D.supNew || ""], ["supcat", "Supply catalogue", "box"]] },
  { label: "Catalogue", items: [["packages", "Packages", "box"], ["promos", "Package discounts", "tag"], ["categories", "Categories", "grid"], ["products", "Category services", "spark"], ["keywords", "Keyword suggestions", "star"], ["whatsapp", "WhatsApp", "wa"]] },
  { label: "Agency", items: [...(isSuper() ? [["agents", "Agents & referrals", "users"], ["team", "Team", "shield"], ["settings", "Settings", "cog"]] : []), ["signout", "Sign out", "out"]] },
];
const route = () => { const h = location.hash.slice(1); return ROUTES().flatMap((g) => g.items).some((r) => r[0] === h) ? h : "overview"; };

export async function mount(ctx) {
  C = ctx;
  window.addEventListener("hashchange", () => { if (location.hash === "#signout") return C.signOut(); render(); });
  await loadStats(); render();
}
async function loadStats() { try { D.stats = await q(sb.rpc("admin_stats"));
  const soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  D.stats.ending_7d = (await q(sb.from("businesses").select("id").eq("status", "active").lte("subscription_ends", soon))).length; } catch (e) { toast(e.message, "error"); D.stats = D.stats || {}; }
  try { D.supNew = (await q(sb.from("sup_orders").select("id").eq("status", "placed"))).length; } catch { D.supNew = 0; } }
const cats = async (force) => (D.cats && !force ? D.cats : (D.cats = await q(sb.from("categories").select("*").order("sort"))));
const mods = async (force) => (D.mods && !force ? D.mods : (D.mods = await q(sb.from("modules").select("*").order("sort"))));
const modName = (k) => (D.mods || []).find((m) => m.key === k)?.name || k;
const partners = async (force) => (D.prt && !force ? D.prt : (D.prt = await q(sb.from("partners").select("id,code,name,phone,email,upi_id,share_pct,settle_weekday,pay_enabled,rzp_key_id,rzp_secret_vault,rzp_webhook_vault,active,note").order("name")).catch(() => [])));
const resellers = async (force) => (D.res && !force ? D.res : (D.res = await q(sb.from("resellers").select("*").order("name")).catch(() => [])));
const resOpts = (cur) => `<option value="">Direct (came to Branditude)</option>${(D.res || []).map((r) => `<option value="${r.id}" ${cur === r.id ? "selected" : ""}>${esc(r.name)}${r.active ? "" : " (not active)"}</option>`).join("")}`;
const pkgs = async (force) => (D.pkgs && !force ? D.pkgs : (D.pkgs = await q(sb.from("packages").select("*").order("sort"))));

function nav() {
  $("#nav").innerHTML = shell({ brandSub: isSuper() ? "Super admin" : "Team", groups: ROUTES(), current: route(),
    footer: `<div class="who-box"><b>${esc(C.profile.full_name || C.profile.email)}</b><span>${esc(C.profile.email || "")}</span></div>` });
}
async function render() {
  nav(); const r = route(), m = $("#main");
  m.innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
  try { m.innerHTML = await VIEWS[r](); after[r] && after[r](); } catch (e) { m.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
  m.scrollTop = 0;
}
const head = (t, p, actions = "") => `<div class="page-head"><div><h1>${t}</h1>${p ? `<p>${p}</p>` : ""}</div><div class="row">${actions}</div></div>`;
const kpi = (label, value, sub = "") => `<div class="card kpi"><div class="label">${label}</div><div class="value num">${value}</div><div class="sub">${sub}</div></div>`;
const after = {};

/* ---------------- Overview ---------------- */
const VIEWS = {
  async overview() {
    await loadStats(); nav(); const s = D.stats;
    const months = (s.revenue_by_month || []).map((x) => ({ label: new Date(x.month + "-01").toLocaleDateString("en-IN", { month: "short" }), value: +x.total }));
    const ls = s.leads_by_status || {};
    return head("Agency overview", "How the Growth Plan business is doing across every client.", `<a class="btn" href="#leads">${ico("inbox")} Leads</a><a class="btn primary" href="#payments">${ico("rupee")} Payments</a>`) + `
    <div class="grid g4">
      ${kpi("Active businesses", nfmt(s.businesses_active), `${s.businesses_pending} waiting for payment · ${s.businesses_total} total`)}
      ${kpi("Monthly recurring revenue", inr(s.mrr), "from active plans, before GST")}
      ${kpi("Revenue · 30 days", inr(s.revenue_30d), "confirmed payments incl. GST")}
      ${s.payments_pending ? kpi("UPI payments to check", nfmt(s.payments_pending), inr(s.payments_pending_amount) + " waiting") : kpi("Plans ending in 7 days", nfmt(s.ending_7d ?? 0), "renewal reminders go out on WhatsApp")}
    </div>
    <div class="grid g4" style="margin-top:16px">
      ${kpi("New leads · 7 days", nfmt(s.leads_new_7d), `${s.leads_open} open in total`)}
      ${kpi("WhatsApp credits sold · 30 days", nfmt(s.wa_credits_sold_30d), "")}
      ${kpi("WhatsApp messages sent · 30 days", nfmt(s.wa_messages_30d), "")}
      ${kpi("On free trial", nfmt(s.businesses_trial || 0), `${s.trials_ending_48h || 0} ending in 48h · ${s.trials_expired || 0} expired unpaid`)}
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h2>Revenue by month</h2><span class="muted small">confirmed payments</span></div>${months.length ? barChart(months) : `<div class="empty">No confirmed payments yet.</div>`}</div>
      <div class="card"><div class="card-head"><h2>Businesses by category</h2></div>${hbars((s.by_category || []).map((x) => ({ label: x.name, value: x.count })))}</div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h2>Lead funnel</h2></div>${hbars(["new", "contacted", "payment_pending", "won", "lost"].map((k) => ({ label: k.replace("_", " "), value: ls[k] || 0 })))}</div>
      <div class="card"><div class="card-head"><h2>Active businesses by package</h2></div>${hbars((s.by_package || []).map((x) => ({ label: x.name, value: x.count })))}</div>
    </div>`;
  },

  /* ---------------- Leads ---------------- */
  async leads() {
    await cats(); await pkgs();
    D.leads = await q(sb.from("leads").select("*, categories(name), packages(name)").order("created_at", { ascending: false }).limit(500));
    return head("Leads", "Every enquiry, store order and sign-up. Work them from new to won.", `<button class="btn primary" data-a="lead-new">${ico("plus")} Add lead</button>`) + `
    <div class="row" style="margin-bottom:12px"><input id="lf-q" type="search" placeholder="Search name, phone, city or ref" style="flex:2;min-width:200px" aria-label="Search leads">
      <select id="lf-cat" style="flex:1;min-width:160px" aria-label="Category"><option value="">All categories</option>${D.cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></div>
    <div class="chips" id="lf-status" style="margin-bottom:14px">${["all", "new", "contacted", "payment_pending", "won", "lost"].map((s, i) => `<button class="chip" data-s="${s}" aria-pressed="${i === 0}">${s.replace("_", " ")} <span class="num">${s === "all" ? D.leads.length : D.leads.filter((l) => l.status === s).length}</span></button>`).join("")}</div>
    <div class="table-wrap"><table><thead><tr><th>Lead</th><th>Category</th><th>Interested in</th><th>Value</th><th>Source</th><th>Status</th><th>Received</th></tr></thead><tbody id="lead-rows"></tbody></table></div>`;
  },
};
after.leads = () => {
  const draw = () => {
    const qv = $("#lf-q").value.trim().toLowerCase(), cat = $("#lf-cat").value, st = $('#lf-status .chip[aria-pressed="true"]').dataset.s;
    const rows = D.leads.filter((l) => (st === "all" || l.status === st) && (!cat || l.category_id === cat) &&
      (!qv || [l.business_name, l.contact_name, l.phone, l.city, l.ref].join(" ").toLowerCase().includes(qv)));
    $("#lead-rows").innerHTML = rows.length ? rows.map((l) => `<tr class="sel-row" data-a="lead-open" data-id="${l.id}"><td><div class="who"><b>${esc(l.business_name)}</b><span>${esc(l.contact_name || "")} · ${esc(prettyPhone(l.phone))}${l.city ? " · " + esc(l.city) : ""}</span></div></td>
      <td>${esc(l.categories?.name || "—")}</td><td>${esc(l.packages?.name || "—")}${l.product_ids?.length ? ` <span class="pill">+${l.product_ids.length} service${l.product_ids.length > 1 ? "s" : ""}</span>` : ""}</td>
      <td class="num">${l.total ? inr(l.total) : "—"}</td><td>${esc(l.source)}</td><td>${statusPill(l.status)}</td><td>${ago(l.created_at)}</td></tr>`).join("") : `<tr><td colspan="7"><div class="empty">No leads match.</div></td></tr>`;
  };
  $("#lf-q").oninput = draw; $("#lf-cat").onchange = draw;
  $$("#lf-status .chip").forEach((c) => (c.onclick = () => { $$("#lf-status .chip").forEach((x) => x.setAttribute("aria-pressed", x === c)); draw(); }));
  draw();
};
async function openLead(id) {
  const l = D.leads.find((x) => x.id === id); if (!l) return;
  const team = await q(sb.from("profiles").select("id,full_name,email").in("role", ["super_admin", "team"]));
  const prods = l.product_ids?.length ? await q(sb.from("products").select("name,price").in("id", l.product_ids)) : [];
  const m = openModal(`<div class="modal-head"><h2>${esc(l.business_name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <dl class="kv"><dt>Ref</dt><dd>${esc(l.ref)}</dd><dt>Contact</dt><dd>${esc(l.contact_name || "—")}</dd><dt>Phone</dt><dd>${esc(prettyPhone(l.phone))}</dd><dt>Email</dt><dd>${esc(l.email || "—")}</dd>
      <dt>City</dt><dd>${esc(l.city || "—")}</dd><dt>Category</dt><dd>${esc(l.categories?.name || "—")}</dd><dt>Package</dt><dd>${esc(l.packages?.name || "—")} (${esc(l.billing || "")})</dd>
      <dt>Services</dt><dd>${prods.length ? prods.map((p) => esc(p.name)).join(", ") : "—"}</dd><dt>Promo</dt><dd>${esc(l.promo_code || "—")}</dd>
      <dt>Value</dt><dd class="num">${inr2(l.amount)} + GST ${inr2(l.gst)} = <b>${inr2(l.total)}</b></dd><dt>Message</dt><dd>${esc(l.message || "—")}</dd><dt>Received</dt><dd>${fmtDT(l.created_at)} via ${esc(l.source)}</dd></dl>
    <div class="fields" style="margin-top:16px">
      <div class="field"><label for="ld-status">Status</label><select id="ld-status">${["new", "contacted", "payment_pending", "won", "lost"].map((s) => `<option ${l.status === s ? "selected" : ""} value="${s}">${s.replace("_", " ")}</option>`).join("")}</select></div>
      <div class="field"><label for="ld-assign">Assigned to</label><select id="ld-assign"><option value="">Nobody</option>${team.map((t) => `<option value="${t.id}" ${l.assigned_to === t.id ? "selected" : ""}>${esc(t.full_name || t.email)}</option>`).join("")}</select></div>
      <div class="field" style="grid-column:1/-1"><label for="ld-notes">Notes</label><textarea id="ld-notes">${esc(l.notes || "")}</textarea></div></div>
    <div class="modal-foot"><a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/${esc(l.phone)}?text=${encodeURIComponent(`Hi ${(l.contact_name || "").split(" ")[0] || "there"}, this is Branditude about the Growth Plan for ${l.business_name}.`)}">${ico("wa")} WhatsApp</a>
      ${l.business_id ? `<a class="btn" href="#businesses" data-close>View business</a>` : ""}<button class="btn primary" id="ld-save">Save</button></div>`, { wide: true });
  m.querySelector("#ld-save").onclick = async () => {
    try { await q(sb.from("leads").update({ status: $("#ld-status").value, assigned_to: $("#ld-assign").value || null, notes: $("#ld-notes").value, updated_at: new Date().toISOString() }).eq("id", l.id));
      closeModal(); toast("Lead updated"); render(); } catch (e) { toast(e.message, "error"); }
  };
}

/* ---------------- Businesses ---------------- */
VIEWS.businesses = async () => {
  await cats(); await pkgs(); await resellers(true); if (isSuper()) await partners(true);
  D.biz = await q(sb.from("businesses").select("*, categories(name), packages(name), wa_wallets(balance,utility_balance)").order("created_at", { ascending: false }));
  return head("Businesses", "All client accounts. Open one to see its report, change its plan, or switch WhatsApp on.", `<button class="btn" id="biz-convert">Turn a login into a business</button>`) + `
  <div class="row" style="margin-bottom:12px"><input id="bf-q" type="search" placeholder="Search name, city or phone" style="flex:2;min-width:200px" aria-label="Search businesses">
    <select id="bf-cat" style="flex:1;min-width:150px" aria-label="Category"><option value="">All categories</option>${D.cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select>
    <select id="bf-st" style="flex:1;min-width:150px" aria-label="Status"><option value="">All statuses</option>${["trial", "active", "pending_payment", "paused", "cancelled"].map((s) => `<option value="${s}">${s.replace("_", " ")}</option>`).join("")}</select></div>
  <div class="table-wrap"><table><thead><tr><th>Business</th><th>Category</th><th>Package</th><th>Status</th><th>Renews</th><th>WhatsApp</th><th>Joined</th></tr></thead><tbody id="biz-rows"></tbody></table></div>`;
};
after.businesses = () => {
  $("#biz-convert").onclick = () => formModal({ title: "Turn a login into a business", submitLabel: "Make business",
    values: { package_id: (D.pkgs.find((p) => /^pro$/i.test(p.name)) || {}).id, lifetime: true },
    fields: [{ key: "reseller_id", label: "Sold by (reseller)", type: "select", full: true, options: [["", "Direct (came to Branditude)"], ...(D.res || []).filter((r) => r.active).map((r) => [r.id, r.name])], help: "Reseller shops never see a Branditude price; they see the reseller's name and number instead." },
      { key: "email", label: "Their login email", type: "email", required: true, full: true, help: "For someone who signed up but landed as a customer. They'll fill in their business details next time they sign in." },
      { key: "package_id", label: "Plan", type: "select", options: D.pkgs.map((p) => [p.id, p.name]) },
      { key: "lifetime", label: "Lifetime free access (no payment)", type: "checkbox", full: true }],
    onSave: async (v) => { const nb = await q(sb.rpc("admin_make_business", { p_email: v.email, p_package: v.package_id || null, p_lifetime: !!v.lifetime }));
      if (v.reseller_id) await q(sb.rpc("admin_set_business_reseller", { p_business: nb, p_reseller: v.reseller_id }));
      toast("Done. They'll be asked for their business details when they sign in."); location.reload(); } });
  const draw = () => {
    const qv = $("#bf-q").value.trim().toLowerCase(), cat = $("#bf-cat").value, st = $("#bf-st").value;
    const rows = D.biz.filter((b) => (!cat || b.category_id === cat) && (!st || b.status === st) && (!qv || [b.name, b.city, b.phone].join(" ").toLowerCase().includes(qv)));
    $("#biz-rows").innerHTML = rows.length ? rows.map((b) => `<tr class="sel-row" data-a="biz-open" data-id="${b.id}"><td><div class="who"><b>${esc(b.name)}</b><span>${esc(b.city || "")}${b.phone ? " · " + esc(prettyPhone(b.phone)) : ""}</span></div></td>
      <td>${esc(b.categories?.name || "—")}${b.reseller_id ? `<br><span class="pill info small">via ${esc((D.res || []).find((r) => r.id === b.reseller_id)?.name || "reseller")}</span>` : ""}</td><td>${esc(b.packages?.name || "—")} <span class="muted small">${esc(b.billing)}</span></td><td>${statusPill(b.status)}</td>
      <td>${b.subscription_ends ? fmtDate(b.subscription_ends) + (new Date(b.subscription_ends) < new Date() ? ' <span class="pill bad">overdue</span>' : "") : "—"}</td>
      <td>${b.wa_enabled ? `<span class="pill good">On</span> <span class="num small" title="Promotional · utility credits">${nfmt(b.wa_wallets?.balance ?? 0)} · ${nfmt(b.wa_wallets?.utility_balance ?? 0)} cr</span>` : '<span class="pill">Off</span>'}</td><td>${fmtShort(b.created_at)}</td></tr>`).join("") : `<tr><td colspan="7"><div class="empty">No businesses match.</div></td></tr>`;
  };
  $("#bf-q").oninput = draw; $("#bf-cat").onchange = draw; $("#bf-st").onchange = draw; draw();
};
const fmtShort = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—");
// restore a club exactly to a backup (saved copy or a file the club emailed/downloaded). The club's current data is saved first, so it can be undone.
async function drawBizBackups(m, id, name) {
  const el = m.querySelector("#bz-bk"); if (!el) return;
  let list; try { list = await q(sb.rpc("gc_backup_list", { p_business: id })); } catch (e) { el.textContent = "No gaming data for this business."; return; }
  const kindTxt = { weekly: "Weekly", manual: "Saved by club", before_restore: "Before a restore (undo)" };
  el.className = "";
  el.innerHTML = `${list.length ? `<div class="list">${list.slice(0, 15).map((k) => `<div class="item small"><div class="grow"><b>${fmtDT(k.created_at)}</b><span class="muted">${kindTxt[k.kind] || k.kind} · ${k.rows} records</span></div>
      <button class="btn sm" data-bkd="${k.id}">⬇</button> <button class="btn sm danger" data-bkr="${k.id}" data-when="${esc(fmtDT(k.created_at))}" data-rows="${k.rows}">Restore</button></div>`).join("")}</div>` : `<p class="muted">No saved backups yet.</p>`}
    <div class="row" style="margin-top:8px;gap:8px;align-items:center"><label class="btn sm" style="cursor:pointer">📂 Restore from a backup file<input type="file" id="bz-bkf" accept=".json,application/json" hidden></label><button class="btn sm" id="bz-bkn">💾 Save a backup now</button></div>`;
  const doRestore = async (label, run) => {
    const v = prompt(`Restore ${name} to ${label}?\n\nEverything the club has now is replaced with this backup. (Its current data is saved first, so you can undo.)\n\nType RESTORE to continue.`);
    if (v !== "RESTORE") return toast("Restore cancelled");
    try { const r = await run(); toast(`Restored · ${r.restored} records${r.skipped_customers ? ` · ${r.skipped_customers} customers skipped (phone already used)` : ""}`); drawBizBackups(m, id, name); } catch (e) { toast(e.message, "error"); } };
  el.querySelectorAll("[data-bkd]").forEach((b) => (b.onclick = async () => { try { const d = await q(sb.rpc("gc_backup_get", { p_id: +b.dataset.bkd }));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type: "application/json" })); a.download = `${String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-backup-${String(d.exported_at).slice(0, 10)}.json`; a.click(); } catch (e) { toast(e.message, "error"); } }));
  el.querySelectorAll("[data-bkr]").forEach((b) => (b.onclick = () => doRestore(`the backup of ${b.dataset.when} (${b.dataset.rows} records)`, () => q(sb.rpc("gc_restore_saved", { p_id: +b.dataset.bkr, p_confirm: "RESTORE" })))));
  el.querySelector("#bz-bkn").onclick = async () => { try { await q(sb.rpc("gc_backup_save", { p_business: id, p_email: false })); toast("Backup saved"); drawBizBackups(m, id, name); } catch (e) { toast(e.message, "error"); } };
  el.querySelector("#bz-bkf").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; let d;
    try { d = JSON.parse(await f.text()); } catch { return toast("That file isn't a backup", "error"); }
    if (d.format !== "branditude-gaming-backup") return toast("That file isn't a Branditude club backup", "error");
    if (d.business?.id !== id) return toast(`That backup is for ${d.business?.name || "another club"}, not ${name}`, "error");
    doRestore(`the file from ${fmtDT(d.exported_at)} (${d.rows} records)`, () => q(sb.rpc("gc_restore", { p_business: id, p_data: d, p_confirm: "RESTORE" }))); };
}
async function openBiz(id) {
  await mods();
  const b = D.biz.find((x) => x.id === id); if (!b) return;
  const [rep, pays, owner, ledger] = await Promise.all([
    q(sb.rpc("business_report", { p_business: id })),
    q(sb.from("payments").select("*").eq("business_id", id).order("created_at", { ascending: false }).limit(20)),
    b.owner_id ? q(sb.from("profiles").select("full_name,email,phone").eq("id", b.owner_id).maybeSingle()) : null,
    q(sb.from("wa_ledger").select("*").eq("business_id", id).order("created_at", { ascending: false }).limit(10)),
  ]);
  const m = openModal(`<div class="modal-head"><h2>${esc(b.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="row" style="margin-bottom:14px">${statusPill(b.status)}<span class="pill">${esc(b.categories?.name || "No category")}</span><span class="pill acc">${esc(b.packages?.name || "No package")} · ${esc(b.billing)}</span></div>
    <dl class="kv"><dt>Owner</dt><dd>${esc(owner?.full_name || "—")} · ${esc(owner?.email || "")}</dd><dt>Phone</dt><dd>${esc(prettyPhone(b.phone))}</dd><dt>City</dt><dd>${esc(b.city || "—")}</dd>
      <dt>Feedback link</dt><dd><a href="f.html?b=${esc(b.slug)}" target="_blank" rel="noopener">f.html?b=${esc(b.slug)}</a></dd></dl>
    <h3 style="margin:18px 0 8px">Report · last 30 days</h3>
    <div class="grid" style="grid-template-columns:repeat(3,1fr);gap:10px">
      ${[["Customers", nfmt(rep.customers)], ["New customers", nfmt(rep.new_customers_30d)], ["Visits", nfmt(rep.visits_30d)], ["Revenue logged", inr(rep.revenue_30d)], ["Reviews earned", `${rep.reviews_reviewed} of ${rep.reviews_asked} asked`], ["Avg rating", rep.avg_rating_30d ?? "–"], ["Open complaints", rep.complaints_open], ["Loyalty rewards", rep.loyalty_rewards_30d], ["WhatsApp", `${nfmt(rep.wa_balance ?? 0)} credits · ${rep.wa_sent_30d} sent`]].map(([k, v]) => `<div class="card" style="padding:12px"><div class="muted small">${k}</div><b class="num">${v}</b></div>`).join("")}
    </div>
    <h3 style="margin:18px 0 8px">Logo</h3><div id="bz-logo"></div>
    <h3 style="margin:18px 0 8px">Account</h3>
    <div class="fields">
      <div class="field"><label for="bz-status">Status</label><select id="bz-status">${["trial", "pending_payment", "active", "paused", "cancelled"].map((s) => `<option value="${s}" ${b.status === s ? "selected" : ""}>${s.replace("_", " ")}</option>`).join("")}</select></div>
      <div class="field"><label for="bz-pkg">Package</label><select id="bz-pkg">${D.pkgs.map((p) => `<option value="${p.id}" ${b.package_id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>
      <div class="field"><label for="bz-bill">Billing</label><select id="bz-bill"><option ${b.billing === "monthly" ? "selected" : ""}>monthly</option><option ${b.billing === "yearly" ? "selected" : ""}>yearly</option></select></div>
      <div class="field"><label for="bz-ends">Paid / trial until</label><input id="bz-ends" type="date" value="${esc(b.subscription_ends || "")}"></div>
      <div class="field"><label for="bz-cat">Category</label><select id="bz-cat">${D.cats.map((c) => `<option value="${c.id}" ${b.category_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
      <div class="field"><label for="bz-res">Sold by (reseller)</label><select id="bz-res">${resOpts(b.reseller_id)}</select><span class="hint">Reseller shops see "Connect to your reseller" instead of any price.</span></div>
      ${isSuper() && D.prt?.length ? `<div class="field"><label for="bz-prt">Partner (client pays into the partner's Razorpay)</label><select id="bz-prt"><option value="">None: pays Branditude</option>${D.prt.map((x) => `<option value="${x.id}" ${b.partner_id === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select><span class="hint">Only Kunal can change this. Every change is logged.</span></div>` : ""}
      <div class="field"><label for="bz-waid">WhatsApp sender id (optional)</label><input id="bz-waid" value="${esc(b.wa_phone_number_id || "")}" placeholder="Uses agency number if empty"></div>
      <label class="check" style="grid-column:1/-1"><input type="checkbox" id="bz-wa" ${b.wa_enabled ? "checked" : ""}> WhatsApp add-on on</label>
      <label class="check" style="grid-column:1/-1"><input type="checkbox" id="bz-life" ${b.lifetime ? "checked" : ""}> <span><b>Lifetime access</b>: every feature on, never expires, no prices or payments shown to the business</span></label>
      <fieldset style="grid-column:1/-1;border:0;padding:0;margin:0"><legend class="small" style="font-weight:700;margin-bottom:6px">Add-on modules (on top of the plan)</legend>
        <div class="row" style="flex-wrap:wrap;gap:8px 16px">${(D.mods || []).filter((x) => !x.core).map((x) => `<label class="check"><input type="checkbox" data-addon="${esc(x.key)}" ${(b.addon_modules || []).includes(x.key) ? "checked" : ""}> ${esc(x.name)}</label>`).join("")}</div></fieldset>
    </div>
    <div class="row" style="margin-top:12px"><button class="btn primary" id="bz-save">Save account</button></div>
    <h3 style="margin:18px 0 8px">WhatsApp rates for this shop</h3>
    <p class="small muted" style="margin:-4px 0 8px">Price per message before GST. Leave both empty for the standard prices. When set, the shop sees only these rates, GST on its own line and the total; the standard packs are hidden.</p>
    <div class="row" style="flex-wrap:wrap"><input id="bz-rtu" type="number" step="0.0001" min="0" placeholder="Utility, e.g. 0.1219" value="${esc(b.wa_rates?.utility ?? "")}" style="max-width:190px" aria-label="Utility rate per message"><input id="bz-rtm" type="number" step="0.0001" min="0" placeholder="Promotional, e.g. 0.9149" value="${esc(b.wa_rates?.marketing ?? "")}" style="max-width:190px" aria-label="Promotional rate per message"><input id="bz-rtg" type="number" step="1" min="0" max="28" value="${esc(b.wa_rates?.gst ?? 18)}" style="max-width:90px" aria-label="GST %"><span class="small muted">% GST</span><button class="btn" id="bz-rts">Save rates</button></div>
    <h3 style="margin:18px 0 8px">WhatsApp credits · balance ${nfmt(rep.wa_balance ?? 0)}</h3>
    <div class="row"><select id="bz-crk" style="max-width:160px" aria-label="Credit type"><option value="marketing">Promotional</option><option value="utility">Utility</option></select><input id="bz-cr" type="number" placeholder="+500 or -100" style="max-width:160px" aria-label="Credits to add or remove"><input id="bz-crr" placeholder="Reason" style="flex:1;min-width:160px" aria-label="Reason"><button class="btn" id="bz-crb">Adjust</button></div>
    ${ledger.length ? `<div class="list" style="margin-top:8px">${ledger.map((x) => `<div class="item small"><div class="grow">${esc(x.reason)} <span class="muted">${x.kind === "utility" ? "utility" : "promotional"} · ${fmtDT(x.created_at)}</span></div><b class="num" style="color:${x.delta > 0 ? "var(--good)" : "var(--ink-2)"}">${x.delta > 0 ? "+" : ""}${x.delta}</b></div>`).join("")}</div>` : ""}
    <h3 style="margin:18px 0 8px">💾 Gaming backups &amp; restore</h3><div id="bz-bk" class="small muted">Loading…</div>
    <h3 style="margin:18px 0 8px">Payments</h3>
    ${pays.length ? `<div class="list">${pays.map((p) => `<div class="item small"><div class="grow"><b>${esc(p.description)}</b><span class="muted">${fmtDT(p.created_at)}${p.utr ? " · UTR " + esc(p.utr) : ""}</span></div><span class="num">${inr2(p.total)}</span>${statusPill(p.status)}</div>`).join("")}</div>` : `<div class="empty">No payments.</div>`}`, { wide: true });
  drawBizBackups(m, id, b.name);
  logoField(m.querySelector("#bz-logo"), id, b.logo_url || "", (u) => { b.logo_url = u; });
  m.querySelector("#bz-save").onclick = async () => {
    try { await q(sb.rpc("admin_update_business", { p_business: id, p: { status: $("#bz-status").value, package_id: $("#bz-pkg").value, billing: $("#bz-bill").value, subscription_ends: $("#bz-ends").value, category_id: $("#bz-cat").value, wa_enabled: $("#bz-wa").checked, lifetime: $("#bz-life").checked, wa_phone_number_id: $("#bz-waid").value.trim(),
      addon_modules: [...m.querySelectorAll("[data-addon]:checked")].map((x) => x.dataset.addon) } }));
      if (($("#bz-res").value || null) !== (b.reseller_id || null)) await q(sb.rpc("admin_set_business_reseller", { p_business: id, p_reseller: $("#bz-res").value || null }));
      const prtSel = $("#bz-prt");
      if (prtSel && (prtSel.value || null) !== (b.partner_id || null)) {
        const pv = await q(sb.rpc("partner_preview", { p_business: id }));
        const nm = prtSel.value ? D.prt.find((x) => x.id === prtSel.value)?.name : "Branditude (no partner)";
        const msg = `From now on ${pv.name} pays into ${nm}'s account for every purchase and renewal. Now: ${pv.partner_now || "no partner"} · status ${pv.status}${pv.paid_until ? ", paid until " + pv.paid_until : ""} · Pending payments: ${pv.pending_payments} (${pv.pending_with_our_order} already opened on the old account; they will be re-opened on the new one) · Paid before: ${pv.confirmed_payments} (stay where they were paid) · Autopay: none in this app, so nothing running is moved.`;
        if (await confirmBox("Change partner?", msg, "Change partner")) await q(sb.rpc("admin_set_partner", { p_business: id, p_partner: prtSel.value || null, p_note: "admin" }));
      }
      toast("Business updated"); closeModal(); render(); } catch (e) { toast(e.message, "error"); }
  };
  m.querySelector("#bz-rts").onclick = async () => {
    const u = $("#bz-rtu").value.trim(), k = $("#bz-rtm").value.trim();
    try { const r = await q(sb.rpc("admin_set_wa_rates", { p_business: id, p_utility: u === "" ? null : +u, p_marketing: k === "" ? null : +k, p_gst: +$("#bz-rtg").value || 0 }));
      b.wa_rates = r; toast(r ? `Rates saved: utility ₹${r.utility}, promotional ₹${r.marketing} + ${r.gst}% GST` : "Standard prices again"); } catch (e) { toast(e.message, "error"); }
  };
  m.querySelector("#bz-crb").onclick = async () => {
    const d = parseInt($("#bz-cr").value, 10); if (!d) return toast("Enter a number of credits", "error");
    try { const bal = await q(sb.rpc("admin_adjust_credits", { p_business: id, p_delta: d, p_reason: $("#bz-crr").value, p_kind: $("#bz-crk").value })); toast(`Balance is now ${bal}`); closeModal(); render(); } catch (e) { toast(e.message, "error"); }
  };
}

/* ---------------- Resellers ---------------- */
// Authorised resellers. Shops under a reseller see no Branditude price anywhere: they see "Connect to your reseller" with this name and number.
VIEWS.resellers = async () => {
  await resellers(true);
  const shops = await q(sb.from("businesses").select("id,name,city,status,reseller_id").not("reseller_id", "is", null).order("name")).catch(() => []);
  D.resShops = shops;
  return head("Resellers", "Authorised resellers and the shops they sell. Their shops see the reseller's name and number wherever a price, plan or upgrade would show.", `<button class="btn primary" data-a="res-new">${ico("plus")} Add reseller</button>`) + `
  <div class="card">${D.res.length ? `<div class="list">${D.res.map((r) => { const n = shops.filter((x) => x.reseller_id === r.id);
    return `<div class="item"><div class="grow"><b>${esc(r.name)}</b> ${r.active ? '<span class="pill good">Active</span>' : '<span class="pill">Not active</span>'}<span class="muted small">${esc(prettyPhone(r.phone))}${r.note ? " · " + esc(r.note) : ""}</span>
      ${n.length ? `<span class="small">${n.map((x) => `<a href="javascript:void 0" data-a="biz-open-res" data-id="${x.id}">${esc(x.name)}</a>`).join(" · ")}</span>` : `<span class="muted small">No shops yet</span>`}</div>
      <span class="muted small">${n.length} shop${n.length === 1 ? "" : "s"}</span><button class="btn sm" data-a="res-edit" data-id="${r.id}">Edit</button></div>`; }).join("")}</div>`
    : `<p class="muted">No resellers yet. Add one, then open a business (Businesses) and pick it under "Sold by", or pick it when you turn a login into a business.</p>`}</div>
  <div class="card" style="margin-top:16px"><h2>How to add a shop under a reseller</h2><ol class="small" style="padding-left:18px;line-height:1.7">
    <li>The shop owner signs in once at scale.branditudeglobal.com/login with their email (tab "I'm a customer" is fine). The sign-in page shows no prices.</li>
    <li>Businesses → <b>Turn a login into a business</b>: enter their email, pick the reseller under "Sold by", and the plan. Untick lifetime if you want a paid-until date.</li>
    <li>Open the business, set Status and "Paid / trial until", and Save. Already have the shop? Open it and pick the reseller under "Sold by".</li></ol></div>`;
};
function resForm(r = {}) {
  formModal({ title: r.id ? "Edit reseller" : "Add reseller", submitLabel: "Save", values: { name: r.name || "", phone: r.phone || "", active: r.id ? !!r.active : true, note: r.note || "" },
    fields: [{ key: "name", label: "Name shops will see", required: true, full: true }, { key: "phone", label: "Phone or WhatsApp number", type: "tel", required: true, help: "Shops see this number and a WhatsApp button." },
      { key: "note", label: "Note for the team (not shown to shops)", full: true }, { key: "active", label: "Active", type: "checkbox", full: true }],
    onSave: async (v) => { await q(sb.rpc("admin_save_reseller", { p: { id: r.id || null, ...v } })); toast("Reseller saved"); render(); } });
}

/* ---------------- Partners (clients pay into the partner's own Razorpay, e.g. MY OWN SERVICES) ---------------- */
const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
VIEWS.partners = async () => {
  await partners(true);
  if (!isSuper()) return head("Partners", "Only Kunal can see partners.") + "";
  const shops = await q(sb.from("businesses").select("id,name,status,partner_id").not("partner_id", "is", null).order("name")).catch(() => []);
  const led = await q(sb.from("partner_ledger").select("*").order("paid_on", { ascending: false }).limit(300)).catch(() => []);
  const dues = {}; for (const pr of D.prt) dues[pr.id] = await q(sb.rpc("partner_dues", { p_partner: pr.id })).catch(() => null);
  return head("Partners", "A partner's clients always pay into the partner's own Razorpay, for every purchase and renewal, wherever they buy. Everyone else pays into Branditude's account.", `<button class="btn primary" data-a="prt-new">${ico("plus")} Add partner</button>`) +
  (D.prt.length ? D.prt.map((pr) => { const n = shops.filter((x) => x.partner_id === pr.id), d = dues[pr.id] || {}, rows = led.filter((x) => x.partner_id === pr.id);
    const keysOk = pr.rzp_key_id && pr.rzp_secret_vault;
    return `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>${esc(pr.name)} <span class="muted small">(${esc(pr.code)})</span></h2>
      <div class="row" style="gap:6px">${pr.pay_enabled && keysOk ? '<span class="pill good">Online payment on</span>' : '<span class="pill warn">Online payment off: clients are asked to contact the partner</span>'}<button class="btn sm" data-a="prt-edit" data-id="${pr.id}">Edit</button><button class="btn sm" data-a="prt-keys" data-id="${pr.id}">Razorpay keys</button></div></div>
      <p class="small muted" style="margin-top:0">${esc(prettyPhone(pr.phone || ""))}${pr.upi_id ? " · UPI " + esc(pr.upi_id) : ""} · Share: partner ${+pr.share_pct}% / Branditude ${100 - +pr.share_pct}% · settles every ${WD[pr.settle_weekday]}
      · Keys: ${pr.rzp_key_id ? esc(pr.rzp_key_id.replace(/^(rzp_(test|live)_).*/, "$1…")) : "not set"}${pr.rzp_secret_vault ? ", secret saved" : ""}${pr.rzp_webhook_vault ? ", webhook secret saved" : ""}</p>
      <p class="small">Webhook URL for ${esc(pr.name)}'s Razorpay: <code>${esc(SUPABASE_URL)}/functions/v1/razorpay?partner=${pr.id}</code> (events: payment.captured, order.paid, refund.processed)</p>
      <p class="small">Partner's link for new clients: <code>${location.origin}/?partner=${esc(pr.code)}</code> or <code>${location.origin}/login.html?partner=${esc(pr.code)}</code></p>
      <div class="kpis" style="margin:10px 0"><div class="kpi"><span>Owed up to ${d.upto ? fmtDate(d.upto) : "—"}</span><b>${inr2(d.balance || 0)}</b><small class="muted">partner owes Branditude ${inr2(d.partner_owes || 0)} · Branditude owes ${inr2(d.branditude_owes || 0)} · settled ${inr2(d.settled || 0)}</small></div>
        <div class="kpi"><span>Clients</span><b>${n.length}</b></div></div>
      <div class="row" style="gap:6px;margin-bottom:8px"><button class="btn sm" data-a="prt-settle" data-id="${pr.id}" data-amt="${d.balance || 0}" data-upto="${d.upto || ""}">Record a settlement</button><button class="btn sm" data-a="prt-csv" data-id="${pr.id}">Download ledger (CSV)</button></div>
      ${n.length ? `<p class="small">${n.map((x) => `<a href="javascript:void 0" data-a="biz-open-res" data-id="${x.id}">${esc(x.name)}</a>`).join(" · ")}</p>` : `<p class="muted small">No clients yet.</p>`}
      ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Client</th><th>Product</th><th class="num">Amount</th><th class="num">Refund</th><th class="num">${esc(pr.name)}</th><th class="num">Branditude</th><th>Paid into</th><th>Payment id</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td>${fmtDate(x.paid_on)}</td><td>${esc(x.client)}</td><td>${esc(x.product)}</td><td class="num">${inr2(x.amount)}</td><td class="num">${+x.refund_amount ? inr2(x.refund_amount) : ""}</td><td class="num">${inr2(x.partner_share)}</td><td class="num">${inr2(x.branditude_share)}</td><td>${{ partner: "Partner Razorpay", partner_upi: "Partner UPI", branditude: "Branditude" }[x.pay_account] || "—"}</td><td class="small">${esc(x.gateway_payment || "")}</td></tr>`).join("")}</tbody></table></div>` : ""}
    </div>`; }).join("") : `<div class="card"><p class="muted">No partners yet. Add MY OWN SERVICES, enter its Razorpay keys, then mark its clients in Businesses.</p></div>`);
};
function prtForm(pr = {}) {
  formModal({ title: pr.id ? `Edit ${pr.name}` : "Add partner", submitLabel: "Save",
    values: { code: pr.code || "", name: pr.name || "", phone: pr.phone || "", email: pr.email || "", upi_id: pr.upi_id || "", share_pct: pr.share_pct ?? 35, settle_weekday: String(pr.settle_weekday ?? 3), note: pr.note || "", active: pr.id ? !!pr.active : true, pay_enabled: !!pr.pay_enabled },
    fields: [...(pr.id ? [] : [{ key: "code", label: "Short code for links (e.g. mos)", required: true, help: "Used in the partner's link: ?partner=code" }]),
      { key: "name", label: "Name clients see", required: true, full: true }, { key: "phone", label: "Phone or WhatsApp number", type: "tel" }, { key: "email", label: "Email" },
      { key: "upi_id", label: "UPI id (shown to clients when online payment is off)" },
      { key: "share_pct", label: "Partner's share %", type: "number", help: "Agreed: 35% partner, 65% Branditude, also on renewals. Check with Kunal before switching on." },
      { key: "settle_weekday", label: "Settlement day", type: "select", options: WD.map((w, i) => [String(i), w]) },
      { key: "note", label: "Note for the team", full: true }, { key: "active", label: "Active", type: "checkbox" },
      { key: "pay_enabled", label: "Take clients' payments online in this partner's Razorpay (needs the keys)", type: "checkbox", full: true }],
    onSave: async (v) => { await q(sb.rpc("admin_partner_save", { p: { id: pr.id || null, ...v, share_pct: +v.share_pct, settle_weekday: +v.settle_weekday } })); toast("Partner saved"); render(); } });
}
// Keys go straight to the database (Vault) and are never shown again; an empty box keeps the saved value.
function prtKeys(pr) {
  formModal({ title: `${pr.name}: Razorpay keys`, submitLabel: "Save keys", values: { key_id: pr.rzp_key_id || "", secret: "", webhook: "" },
    fields: [{ key: "key_id", label: "Key id (rzp_test_… or rzp_live_…)", full: true },
      { key: "secret", label: pr.rzp_secret_vault ? "Key secret (saved; leave empty to keep it)" : "Key secret", type: "password", full: true },
      { key: "webhook", label: pr.rzp_webhook_vault ? "Webhook secret (saved; leave empty to keep it)" : "Webhook secret", type: "password", full: true, help: "Kunal or the partner types these here. They are stored encrypted and never shown again." }],
    onSave: async (v) => { await q(sb.rpc("admin_partner_set_keys", { p_partner: pr.id, p_key_id: v.key_id.trim(), p_secret: v.secret, p_webhook_secret: v.webhook })); toast("Keys saved"); render(); } });
}

/* ---------------- Payments ---------------- */
VIEWS.payments = async () => {
  D.pay = await q(sb.from("payments").select("*, businesses(name, phone)").order("created_at", { ascending: false }).limit(300));
  const pend = D.pay.filter((p) => p.status === "pending"), started = pend.filter((p) => !p.utr && daysSince(p.created_at) < 7), old = pend.filter((p) => !p.utr && daysSince(p.created_at) >= 7), check = pend.filter((p) => p.utr);
  const how = (p) => (p.meta?.method === "razorpay" ? "Razorpay" : p.utr ? "UPI ref " + esc(p.utr) : p.confirmed_by ? "Marked paid by team" : "—");
  const row = (p, act) => `<tr><td><div class="who"><b>${esc(p.businesses?.name || "—")}</b><span>${esc(p.description)}</span></div></td><td>${esc(p.kind.replace("_", " "))}</td>
    <td class="num">${inr2(p.total)}<div class="muted small">${inr2(p.amount)} + ${inr2(p.gst)} GST</div></td><td class="small">${act === "hist" ? how(p) : p.utr ? `<b class="num">${esc(p.utr)}</b>` : ago(p.created_at)}</td><td>${fmtDT(p.created_at)}</td>
    <td>${act === "check" ? `<div class="row" style="flex-wrap:nowrap"><button class="btn sm primary" data-a="pay-ok" data-id="${p.id}">Confirm</button><button class="btn sm ghost danger" data-a="pay-no" data-id="${p.id}">Reject</button></div>`
      : act === "started" ? `<div class="row" style="flex-wrap:nowrap"><button class="btn sm" data-a="pay-ok" data-id="${p.id}" title="Use only if they paid you another way">Mark paid</button><button class="btn sm ghost" data-a="pay-cancel" data-id="${p.id}">Cancel</button></div>` : statusPill(p.status)}</td></tr>`;
  const table = (list, act, h4) => `<div class="table-wrap"><table><thead><tr><th>Business</th><th>Type</th><th>Amount</th><th>${h4}</th><th>Created</th><th></th></tr></thead><tbody>${list.map((p) => row(p, act)).join("")}</tbody></table></div>`;
  return head("Payments", "Businesses pay online through Razorpay, and their plan, add-on or credits switch on by themselves. Use this page to follow up on checkouts that weren't finished.") + `
  ${check.length ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Paid by UPI, check and confirm</h2><span class="pill warn num">${check.length}</span></div><p class="small muted" style="margin-top:-6px">From before online payments. Match the UPI reference with your bank statement.</p>${table(check, "check", "UPI ref")}</div>` : ""}
  <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Started, not paid yet</h2><span class="pill ${started.length ? "warn" : "good"} num">${started.length}</span></div>
    <p class="small muted" style="margin-top:-6px">Checkouts from the last 7 days. A call or WhatsApp often finishes the sale. "Mark paid" only if they paid you another way.</p>
    ${started.length ? table(started, "started", "Started") : `<div class="empty">No unfinished checkouts.</div>`}
    ${old.length ? `<div class="row" style="margin-top:10px;gap:8px"><span class="small muted">${old.length} older unfinished checkout${old.length > 1 ? "s" : ""} hidden.</span><button class="btn sm ghost" data-a="pay-clear-old">Cancel them</button></div>` : ""}</div>
  <div class="card"><div class="card-head"><h2>Paid</h2></div>${D.pay.some((p) => p.status === "confirmed") ? table(D.pay.filter((p) => p.status === "confirmed"), "hist", "How") : `<div class="empty">No payments yet.</div>`}</div>`;
};

/* ---------------- Packages ---------------- */
VIEWS.packages = async () => {
  await pkgs(true); await mods(true); await cats();
  return head("Packages", "The plans businesses buy on the store. A discount here shows a sale price to everyone.", `<button class="btn primary" data-a="pkg-new">${ico("plus")} New package</button>`) + `
  <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">${D.pkgs.map((p) => `<div class="coupon" style="border-style:solid">
    <div class="row" style="justify-content:space-between"><span class="code" style="font-size:20px">${esc(p.name)}</span>${p.active ? (p.is_popular ? '<span class="pill acc">Most popular</span>' : '<span class="pill good">Live</span>') : '<span class="pill">Hidden</span>'}</div>
    <div><b class="num" style="font-size:22px">${inr(p.monthly_price * (1 - p.discount_percent / 100))}</b><span class="muted">/month</span>${+p.discount_percent ? ` <s class="muted num">${inr(p.monthly_price)}</s> <span class="pill warn">${+p.discount_percent}% off${p.discount_label ? " · " + esc(p.discount_label) : ""}</span>` : ""}
      <div class="muted small num">${inr(p.yearly_price * (1 - p.discount_percent / 100))}/year · ${p.max_locations} location${p.max_locations > 1 ? "s" : ""}${p.includes_whatsapp ? " · WhatsApp on" : ""}</div></div>
    <ul class="small" style="margin:0;padding-left:18px">${p.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
    <p class="small muted" style="margin-top:8px">Unlocks: ${(p.modules || []).map((m) => esc(modName(m))).join(", ") || "no extra modules"}</p>
    ${p.categories?.length ? `<p class="small" style="margin:0">Only for: ${p.categories.map((c) => esc((D.cats || []).find((x) => x.slug === c)?.name || c)).join(", ")}</p>` : ""}
    <div class="row"><button class="btn sm" data-a="pkg-edit" data-id="${p.id}">Edit</button></div></div>`).join("")}</div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Modules & add-on prices</h2></div>
    <p class="muted small" style="margin-top:-6px">Core modules are in every plan. Others can be bought on their own per month (yearly = 10 × monthly). Leave the price empty to stop selling it on its own.</p>
    <div class="table-wrap"><table><thead><tr><th>Module</th><th>What it does</th><th>Add-on ₹/month</th><th></th></tr></thead><tbody>
    ${D.mods.map((m) => `<tr><td><b>${esc(m.icon)} ${esc(m.name)}</b>${m.core ? ' <span class="pill good">Core</span>' : ""}</td><td class="small muted">${esc(m.blurb)}</td>
      <td>${m.core ? '<span class="muted">In every plan</span>' : `<input type="number" min="0" id="mp-${m.id}" value="${m.addon_price ?? ""}" style="max-width:110px" aria-label="Add-on price for ${esc(m.name)}">`}</td>
      <td>${m.core ? "" : `<button class="btn sm" data-a="mod-save" data-id="${m.id}">Save</button>`}</td></tr>`).join("")}</tbody></table></div></div>`;
};
function pkgForm(p = { active: true, features: [], modules: ["reviews", "customers"], max_locations: 1, sort: 100, discount_percent: 0 }) {
  formModal({ title: p.id ? "Edit package" : "New package", values: p, submitLabel: "Save package",
    fields: [
      { key: "name", label: "Name", required: true }, { key: "slug", label: "Slug (URL)", placeholder: "growth", help: "Lower case, no spaces" },
      { key: "tagline", label: "Tagline", full: true },
      { key: "monthly_price", label: "Monthly price ₹", type: "number", required: true, min: 0 }, { key: "yearly_price", label: "Yearly price ₹", type: "number", required: true, min: 0 },
      { key: "discount_percent", label: "Discount %", type: "number", min: 0, help: "0 for no sale" }, { key: "discount_label", label: "Discount label", placeholder: "Diwali sale" },
      { key: "max_locations", label: "Locations included", type: "number", min: 1 },
      { key: "setup_fee", label: "One-time setup ₹ (0 = none)", type: "number", min: 0, help: "Charged once with the first plan payment; upgrading charges only the difference" }, { key: "setup_label", label: "Setup line on the bill", placeholder: "One-time setup: website & app" }, { key: "sort", label: "Order on page", type: "number" },
      { key: "features", label: "Features (one per line)", type: "lines", full: true },
      { key: "modules", label: "Modules switched on for this plan", type: "multiselect", options: (D.mods || []).map((m) => [m.key, m.name + (m.core ? " (core)" : "")]), full: true },
      { key: "categories", label: "Only for these business types (none ticked = every type)", type: "multiselect", options: (D.cats || []).map((c) => [c.slug, c.name]), full: true },
      { key: "includes_whatsapp", label: "Switch WhatsApp add-on on (credits still charged)", type: "checkbox", full: true },
      { key: "is_popular", label: "Highlight as most popular", type: "checkbox", full: true }, { key: "active", label: "Show on store", type: "checkbox", full: true },
    ],
    onSave: async (v) => { v.slug = (v.slug || v.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      v.discount_percent = v.discount_percent || 0; v.max_locations = v.max_locations || 1; v.sort = v.sort ?? 100; v.categories = v.categories?.length ? v.categories : null;
      if (p.id) await q(sb.from("packages").update(v).eq("id", p.id)); else await q(sb.from("packages").insert(v));
      toast("Package saved"); D.pkgs = null; render(); },
  });
}

/* ---------------- Promo codes ---------------- */
VIEWS.promos = async () => {
  await pkgs(); D.promos = await q(sb.from("promo_codes").select("*").order("created_at", { ascending: false }));
  return head("Package discounts", "Promo codes buyers can enter at checkout. For a sale everyone sees, set a discount on the package instead.", `<button class="btn primary" data-a="promo-new">${ico("plus")} New code</button>`) + `
  <div class="table-wrap"><table><thead><tr><th>Code</th><th>Discount</th><th>Packages</th><th>Valid until</th><th>Used</th><th>Status</th><th></th></tr></thead><tbody>
  ${D.promos.map((c) => `<tr><td><b>${esc(c.code)}</b></td><td>${c.agent_id && !+c.value ? "Referral code (no discount)" : c.type === "percent" ? +c.value + "% off plan" : inr(c.value) + " off plan"}</td>
    <td>${c.package_ids?.length ? c.package_ids.map((id) => esc(D.pkgs.find((p) => p.id === id)?.name || "?")).join(", ") : "All"}</td><td>${c.valid_until ? fmtDate(c.valid_until) : "No end"}</td>
    <td class="num">${c.used}${c.max_uses ? " / " + c.max_uses : ""}</td><td>${c.active ? '<span class="pill good">Active</span>' : '<span class="pill">Off</span>'}</td><td><button class="btn sm ghost" data-a="promo-edit" data-id="${c.id}">Edit</button></td></tr>`).join("") || `<tr><td colspan="7"><div class="empty">No promo codes yet.</div></td></tr>`}
  </tbody></table></div>`;
};
function promoForm(c = { type: "percent", active: true }) {
  formModal({ title: c.id ? "Edit promo code" : "New promo code", values: { ...c, package_ids: c.package_ids || [] },
    fields: [
      { key: "code", label: "Code", required: true, placeholder: "LAUNCH20" }, { key: "type", label: "Type", type: "select", options: [["percent", "Percent off plan"], ["flat", "₹ off plan"]] },
      { key: "value", label: "Value", type: "number", required: true, min: 1 }, { key: "valid_until", label: "Valid until", type: "date" },
      { key: "max_uses", label: "Max uses", type: "number", min: 1, help: "Empty = unlimited" },
      { key: "package_ids", label: "Applies to (none selected = all)", type: "multiselect", full: true, options: D.pkgs.map((p) => [p.id, p.name]) },
      { key: "active", label: "Active", type: "checkbox", full: true },
    ],
    onSave: async (v) => { v.code = v.code.toUpperCase().replace(/\s+/g, ""); v.package_ids = v.package_ids.length ? v.package_ids : null; v.valid_until = v.valid_until || null;
      if (c.id) await q(sb.from("promo_codes").update(v).eq("id", c.id)); else await q(sb.from("promo_codes").insert(v)); toast("Promo code saved"); render(); },
    extraFoot: c.id ? `<button type="button" class="btn danger" style="margin-right:auto" id="promo-del">Delete</button>` : "",
  });
  if (c.id) $("#promo-del").onclick = async () => { if (await confirmBox("Delete this code?", "Buyers won't be able to use it any more.", "Delete", { danger: true })) { await q(sb.from("promo_codes").delete().eq("id", c.id)); toast("Deleted"); render(); } };
}

/* ---------------- Categories ---------------- */
VIEWS.categories = async () => {
  await cats(true); const counts = await q(sb.from("businesses").select("category_id"));
  return head("Business categories", "Shown when a business registers. Category services are offered based on these.", `<button class="btn primary" data-a="cat-new">${ico("plus")} New category</button>`) + `
  <div class="table-wrap"><table><thead><tr><th>Category</th><th>Businesses</th><th>Order</th><th>Status</th><th></th></tr></thead><tbody>
  ${D.cats.map((c) => `<tr><td><b>${esc(c.icon || "")} ${esc(c.name)}</b> <span class="muted small">${esc(c.slug)}</span></td><td class="num">${counts.filter((x) => x.category_id === c.id).length}</td><td class="num">${c.sort}</td>
    <td>${c.active ? '<span class="pill good">Shown</span>' : '<span class="pill">Hidden</span>'}</td><td><button class="btn sm ghost" data-a="cat-edit" data-id="${c.id}">Edit</button></td></tr>`).join("")}
  </tbody></table></div>`;
};
function catForm(c = { active: true, icon: "🏪", sort: 100 }) {
  formModal({ title: c.id ? "Edit category" : "New category", values: c,
    fields: [{ key: "name", label: "Name", required: true, placeholder: "Pet grooming" }, { key: "icon", label: "Icon (emoji)" }, { key: "sort", label: "Order", type: "number" }, { key: "active", label: "Show at registration", type: "checkbox", full: true }],
    onSave: async (v) => { v.slug = c.slug || v.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); v.sort = v.sort ?? 100;
      if (c.id) await q(sb.from("categories").update(v).eq("id", c.id)); else await q(sb.from("categories").insert(v)); D.cats = null; toast("Category saved"); render(); } });
}

/* ---------------- Category services ---------------- */
VIEWS.products = async () => {
  await cats(); D.prods = await q(sb.from("products").select("*, product_categories(category_id)").order("sort"));
  return head("Category services", "Extra services offered to businesses in specific categories, e.g. Zomato optimisation for cafés. Leave categories empty to offer a service to everyone.", `<button class="btn primary" data-a="prod-new">${ico("plus")} New service</button>`) + `
  <div class="table-wrap"><table><thead><tr><th>Service</th><th>Price</th><th>Offered to</th><th>Status</th><th></th></tr></thead><tbody>
  ${D.prods.map((p) => { const cs = p.product_categories.map((x) => D.cats.find((c) => c.id === x.category_id)).filter(Boolean);
    return `<tr><td><div class="who"><b>${esc(p.name)}</b><span>${esc(p.description || "")}</span></div></td><td class="num">${inr(p.price)}${p.billing === "monthly" ? "/mo" : ""}</td>
    <td>${cs.length ? `<div class="chips">${cs.map((c) => `<span class="tag">${esc(c.icon)} ${esc(c.name)}</span>`).join("")}</div>` : '<span class="pill info">All categories</span>'}</td>
    <td>${p.active ? '<span class="pill good">Live</span>' : '<span class="pill">Hidden</span>'}</td><td><button class="btn sm ghost" data-a="prod-edit" data-id="${p.id}">Edit</button></td></tr>`; }).join("")}
  </tbody></table></div>`;
};
function prodForm(p = { active: true, billing: "one_time", sort: 100, product_categories: [] }) {
  formModal({ title: p.id ? "Edit service" : "New service", values: { ...p, cats: (p.product_categories || []).map((x) => x.category_id) },
    fields: [
      { key: "name", label: "Name", required: true, full: true, placeholder: "Zomato & Swiggy listing optimisation" }, { key: "description", label: "Description", type: "textarea", full: true },
      { key: "price", label: "Price ₹", type: "number", required: true, min: 0 }, { key: "billing", label: "Billing", type: "select", options: [["one_time", "One-time"], ["monthly", "Monthly"]] },
      { key: "sort", label: "Order", type: "number" },
      { key: "cats", label: "Offered to these categories (none = all)", type: "multiselect", full: true, options: D.cats.map((c) => [c.id, `${c.icon} ${c.name}`]) },
      { key: "active", label: "Show to businesses", type: "checkbox", full: true },
    ],
    onSave: async (v) => { const cs = v.cats; delete v.cats; v.sort = v.sort ?? 100;
      let id = p.id;
      if (id) await q(sb.from("products").update(v).eq("id", id)); else id = (await q(sb.from("products").insert(v).select("id").single())).id;
      await q(sb.from("product_categories").delete().eq("product_id", id));
      if (cs.length) await q(sb.from("product_categories").insert(cs.map((c) => ({ product_id: id, category_id: c }))));
      toast("Service saved"); render(); } });
}

/* ---------------- Back of House Co: supply orders & catalogue ---------------- */
const SUP_ST = { placed: ["New", "warn"], confirmed: ["Confirmed", "info"], dispatched: ["Out for delivery", "info"], delivered: ["Delivered", "good"], cancelled: ["Cancelled", ""] };
const SUP_PAY = { cod: "Cash on delivery", upi: "UPI on delivery", credit: "Monthly credit" };
let SUP_F = "open";
const supCfg = async () => (await q(sb.from("settings").select("value").eq("key", "boh_supply").maybeSingle()))?.value || {};
VIEWS.supply = async () => {
  const [orders, bizs] = await Promise.all([q(sb.from("sup_orders").select("*").order("created_at", { ascending: false }).limit(300)), q(sb.from("businesses").select("id,name,city,phone"))]);
  D.supOrders = orders; const bz = Object.fromEntries(bizs.map((b) => [b.id, b]));
  const f = { open: (o) => ["placed", "confirmed", "dispatched"].includes(o.status), placed: (o) => o.status === "placed", dispatched: (o) => o.status === "dispatched", delivered: (o) => o.status === "delivered", unpaid: (o) => o.status === "delivered" && !o.paid, all: () => true };
  const list = orders.filter(f[SUP_F]), tomorrow = new Date(Date.now() + 5.5 * 36e5 + 864e5).toISOString().slice(0, 10), todayI = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  // packing list: everything to deliver today and tomorrow that isn't delivered yet
  const pick = {}; orders.filter((o) => ["placed", "confirmed"].includes(o.status) && o.deliver_on && o.deliver_on <= tomorrow).forEach((o) => o.lines.forEach((l) => { const k = l.name + "|" + l.pack_size + "|" + l.unit; pick[k] = (pick[k] || 0) + +l.qty; }));
  const open = orders.filter(f.open), dueAmt = orders.filter((o) => o.status === "delivered" && !o.paid).reduce((t, o) => t + +o.total, 0);
  const tabs = [["open", "To deliver"], ["placed", "New"], ["dispatched", "Out for delivery"], ["delivered", "Delivered"], ["unpaid", "Not paid"], ["all", "All"]];
  return head("Supply orders", "Orders restaurants place with Back of House Co from their Inventory page.") + `
  <div class="grid g4" style="margin-bottom:16px">${kpi("New orders", orders.filter(f.placed).length, "confirm them")}${kpi("To deliver", open.length, inr(open.reduce((t, o) => t + +o.total, 0)))}
    ${kpi("Delivered, not paid", inr(dueAmt), `${orders.filter(f.unpaid).length} orders`)}${kpi("This month", inr(orders.filter((o) => o.status !== "cancelled" && o.created_at.slice(0, 7) === todayI.slice(0, 7)).reduce((t, o) => t + +o.total, 0)), "order value")}</div>
  ${Object.keys(pick).length ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Packing list: today & tomorrow</h2><button class="btn sm ghost" data-a="sup-print">Print</button></div>
    <div class="chips">${Object.entries(pick).sort().map(([k, n]) => { const [nm, ps, u] = k.split("|"); return `<span class="tag"><b>${n}</b> × ${esc(nm)} (${+ps} ${esc(u)})</span>`; }).join("")}</div></div>` : ""}
  <div class="row" style="gap:6px;margin-bottom:12px;flex-wrap:wrap">${tabs.map(([k, l]) => `<button class="chip" data-a="sup-f" data-id="${k}" aria-pressed="${SUP_F === k}">${l}</button>`).join("")}</div>
  ${list.length ? `<div class="list">${list.map((o) => { const b = bz[o.business_id] || {}; return `<div class="card" style="margin-bottom:10px">
    <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><div><b>#${o.order_no} · ${esc(b.name || "Restaurant")}</b> <span class="pill ${SUP_ST[o.status][1]}">${SUP_ST[o.status][0]}</span>${o.purchase_id ? ' <span class="pill good">Received</span>' : ""}
      <div class="small muted">${b.city ? esc(b.city) + " · " : ""}Placed ${fmtDT(o.created_at)}${o.deliver_on ? ` · deliver <b>${fmtDate(o.deliver_on)}</b>` : ""} · ${SUP_PAY[o.pay_mode] || o.pay_mode} · ${o.paid ? "paid" : "not paid"}</div>
      ${o.address ? `<div class="small">${esc(o.address)}</div>` : ""}${o.note ? `<div class="small">📝 ${esc(o.note)}</div>` : ""}${o.cancel_reason ? `<div class="small muted">Cancelled: ${esc(o.cancel_reason)}</div>` : ""}</div>
      <b class="num" style="font-size:18px">${inr(o.total)}</b></div>
    <div class="small" style="margin:8px 0">${o.lines.map((l) => `${l.qty} × ${esc(l.name)} <span class="muted">(${+l.pack_size} ${esc(l.unit)})</span>`).join(" · ")}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap">
      ${o.status === "placed" ? `<button class="btn sm primary" data-a="sup-st" data-id="${o.id}" data-st="confirmed">Confirm</button>` : ""}
      ${["placed", "confirmed"].includes(o.status) ? `<button class="btn sm" data-a="sup-st" data-id="${o.id}" data-st="dispatched">Out for delivery</button>` : ""}
      ${["confirmed", "dispatched"].includes(o.status) ? `<button class="btn sm" data-a="sup-st" data-id="${o.id}" data-st="delivered">Delivered</button>` : ""}
      ${o.status !== "cancelled" ? `<button class="btn sm ghost" data-a="sup-paid" data-id="${o.id}" data-st="${o.paid ? "0" : "1"}">${o.paid ? "Mark not paid" : "Mark paid"}</button>` : ""}
      ${(b.phone || o.phone) ? `<a class="btn sm ghost" target="_blank" rel="noopener" href="https://wa.me/${String(o.phone || b.phone).replace(/\D/g, "")}?text=${encodeURIComponent(`Hi ${b.name || ""}, about your Back of House Co order #${o.order_no} (${inr(o.total)}): `)}">WhatsApp</a>` : ""}
      ${!["delivered", "cancelled"].includes(o.status) ? `<button class="btn sm ghost" data-a="sup-cancel" data-id="${o.id}">Cancel</button>` : ""}</div></div>`; }).join("")}</div>` : `<div class="card empty">No orders here.</div>`}`;
};
VIEWS.supcat = async () => {
  D.supProds = await q(sb.from("sup_products").select("*").order("sort").order("name")); const cfg = await supCfg();
  return head("Supply catalogue", "What restaurants can order from Back of House Co. Prices are per pack, before GST.", `${isSuper() ? `<button class="btn" data-a="sup-cfg">Terms & delivery</button>` : ""}<button class="btn primary" data-a="sup-new">${ico("plus")} New product</button>`) + `
  <div class="card" style="margin-bottom:14px"><p class="small" style="margin:0">${cfg.active === false ? "<b>Not taking orders.</b> " : ""}Minimum order ${+cfg.min_order ? inr(cfg.min_order) : "none"} · Delivery ${+cfg.delivery_fee ? inr(cfg.delivery_fee) : "free"}${+cfg.free_above ? `, free above ${inr(cfg.free_above)}` : ""}${cfg.note ? ` · ${esc(cfg.note)}` : ""}</p></div>
  ${D.supProds.length ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th>Pack</th><th style="text-align:right">Price</th><th style="text-align:right">GST</th><th style="text-align:right">Min</th><th>Status</th><th></th></tr></thead><tbody>
  ${D.supProds.map((p) => `<tr><td><div class="who"><b>${esc(p.name)}</b><span>${esc(p.category || "")}${p.description ? " · " + esc(p.description) : ""}</span></div></td><td>${+p.pack_size} ${esc(p.unit)}</td>
    <td class="num" style="text-align:right">${inr2(p.price)}</td><td class="num" style="text-align:right">${+p.gst_rate}%</td><td class="num" style="text-align:right">${p.min_qty}</td>
    <td>${!p.active ? '<span class="pill">Hidden</span>' : p.in_stock ? '<span class="pill good">In stock</span>' : '<span class="pill warn">Out of stock</span>'}</td>
    <td style="white-space:nowrap"><button class="btn sm ghost" data-a="sup-stock" data-id="${p.id}">${p.in_stock ? "Out of stock" : "In stock"}</button><button class="btn sm ghost" data-a="sup-edit" data-id="${p.id}">Edit</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="card empty"><p><b>Add the first products</b></p><p class="muted">Paneer, oil, vegetables, packaging… Each with its pack size, price before GST and GST rate.</p></div>`}`;
};
function supProdForm(p = { unit: "kg", pack_size: 1, gst_rate: 0, min_qty: 1, in_stock: true, active: true, sort: 100 }) {
  formModal({ title: p.id ? `Edit ${p.name}` : "New supply product", values: { ...p, gst_rate: String(+p.gst_rate) },
    fields: [{ key: "name", label: "Name", required: true, full: true, placeholder: "Paneer (Amul) 1 kg" }, { key: "category", label: "Group", placeholder: "Dairy" },
      { key: "unit", label: "Unit", type: "select", options: ["kg", "g", "l", "ml", "pcs", "pack", "dozen", "box", "bottle", "tray"].map((u) => [u, u]) },
      { key: "pack_size", label: "Units in one pack", type: "number", min: 0.001, step: "any", required: true, help: "e.g. 15 for a 15 l oil tin, 50 for a pack of 50 boxes" },
      { key: "price", label: "Price per pack ₹ (before GST)", type: "number", min: 0, step: "any", required: true },
      { key: "gst_rate", label: "GST", type: "select", options: [["0", "0%"], ["5", "5%"], ["12", "12%"], ["18", "18%"], ["28", "28%"]] },
      { key: "min_qty", label: "Minimum packs", type: "number", min: 1 }, { key: "sort", label: "Order", type: "number" },
      { key: "description", label: "Short note (optional)", full: true, placeholder: "Brand, cut, shelf life…" },
      { key: "in_stock", label: "In stock", type: "checkbox" }, { key: "active", label: "Show to restaurants", type: "checkbox" }],
    onSave: async (v) => { const row = { name: v.name.trim(), category: (v.category || "").trim(), unit: v.unit, pack_size: +v.pack_size, price: +v.price, gst_rate: +v.gst_rate, min_qty: Math.max(1, +v.min_qty || 1),
        sort: +v.sort || 100, description: (v.description || "").trim(), in_stock: !!v.in_stock, active: !!v.active, updated_at: new Date().toISOString() };
      if (p.id) await q(sb.from("sup_products").update(row).eq("id", p.id)); else await q(sb.from("sup_products").insert(row));
      toast("Product saved"); render(); } });
}
async function supCfgForm() {
  const c = await supCfg();
  formModal({ title: "Back of House Co terms", values: { active: c.active !== false, name: c.name || "Back of House Co", phone: c.phone || "", min_order: +c.min_order || 0, delivery_fee: +c.delivery_fee || 0, free_above: +c.free_above || 0, note: c.note || "" },
    fields: [{ key: "active", label: "Taking orders", type: "checkbox", full: true }, { key: "name", label: "Name shown to restaurants", required: true }, { key: "phone", label: "Phone (on purchase entries)" },
      { key: "min_order", label: "Minimum order ₹ (before GST)", type: "number", min: 0 }, { key: "delivery_fee", label: "Delivery fee ₹", type: "number", min: 0 },
      { key: "free_above", label: "Free delivery above ₹ (0 = never)", type: "number", min: 0 }, { key: "note", label: "Note for restaurants", full: true, placeholder: "Order by 9 pm for next-day delivery." }],
    onSave: async (v) => { await q(sb.from("settings").upsert({ key: "boh_supply", public: true, updated_at: new Date().toISOString(),
        value: { active: !!v.active, name: v.name.trim(), phone: (v.phone || "").trim(), min_order: +v.min_order || 0, delivery_fee: +v.delivery_fee || 0, free_above: +v.free_above || 0, note: (v.note || "").trim() } }));
      toast("Terms saved"); render(); } });
}

/* ---------------- Keyword suggestions ---------------- */
let KW_CAT = null;
VIEWS.keywords = async () => {
  await cats(); if (!KW_CAT || !D.cats.some((c) => c.id === KW_CAT)) KW_CAT = D.cats[0]?.id;
  const all = await q(sb.from("category_keywords").select("*").order("sort"));
  D.ckw = all; const list = all.filter((k) => k.category_id === KW_CAT);
  return head("Keyword suggestions", "Search phrases suggested to businesses in each category on their Keywords & SEO page. Write <b>{city}</b> where the business's city should go. Businesses use these in their own Google profile content, never in customer reviews.") + `
  <div class="chips" style="margin-bottom:16px">${D.cats.map((c) => `<button class="chip" data-a="kw-cat" data-id="${c.id}" aria-pressed="${c.id === KW_CAT}">${esc(c.icon)} ${esc(c.name)} <span class="num">${all.filter((k) => k.category_id === c.id).length}</span></button>`).join("")}</div>
  <div class="grid g2">
    <div class="card"><div class="card-head"><h2>${esc(D.cats.find((c) => c.id === KW_CAT)?.name || "")}</h2><span class="pill num">${list.length}</span></div>
      ${list.length ? `<div class="list">${list.map((k) => `<div class="item"><div class="grow">${esc(k.keyword)}<span class="muted small" style="display:block">e.g. ${esc(k.keyword.replace(/\{city\}/g, "Pune"))}</span></div><button class="btn sm ghost danger" data-a="ckw-del" data-id="${k.id}">Remove</button></div>`).join("")}</div>` : `<div class="empty">No suggestions for this category yet.</div>`}</div>
    <div class="card"><div class="card-head"><h2>Add suggestions</h2></div>
      <form id="ckw-form"><div class="field"><label for="ckw-new">One per line</label><textarea id="ckw-new" placeholder="best café in {city}&#10;cafe near me&#10;filter coffee {city}"></textarea></div>
      <div class="modal-foot" style="justify-content:flex-start"><button class="btn primary">Add to this category</button></div></form></div>
  </div>`;
};
after.keywords = () => { const f = $("#ckw-form"); if (!f) return;
  f.onsubmit = async (e) => { e.preventDefault();
    const lines = [...new Set($("#ckw-new").value.split("\n").map((x) => x.trim().replace(/\s+/g, " ")).filter((x) => x.length >= 2 && x.length <= 80))];
    if (!lines.length) return toast("Type at least one keyword", "error");
    const start = (D.ckw.filter((k) => k.category_id === KW_CAT).reduce((m, k) => Math.max(m, k.sort), 0) || 0) + 1;
    try { await q(sb.from("category_keywords").upsert(lines.map((kw, i) => ({ category_id: KW_CAT, keyword: kw, sort: start + i })), { onConflict: "category_id,keyword", ignoreDuplicates: true })); toast(`Added ${lines.length}`); render(); }
    catch (err) { toast(err.message, "error"); } }; };

/* ---------------- Agents & referrals ---------------- */
VIEWS.agents = async () => {
  if (!isSuper()) return head("Agents & referrals", "Only the super admin can see this.");
  const [agents, codes, comms, payouts, ref, bizs] = await Promise.all([
    q(sb.from("agents").select("*").order("created_at", { ascending: false })), q(sb.from("promo_codes").select("*").not("agent_id", "is", null)),
    q(sb.from("commissions").select("*").order("created_at", { ascending: false }).limit(1000)), q(sb.from("agent_payouts").select("*").order("paid_on", { ascending: false }).limit(200)),
    q(sb.from("settings").select("*").eq("key", "referral").maybeSingle()), q(sb.from("businesses").select("id,name,status,agent_id,referred_at").not("agent_id", "is", null)),
  ]);
  const bname = new Map(bizs.map((b) => [b.id, b.name])); comms.forEach((c) => (c.businesses = { name: bname.get(c.business_id) || "" }));
  D.ag = { agents, codes, comms, payouts, ref: ref?.value || { business_pct: 10, business_months: 12 } };
  const sum = (a, st) => comms.filter((c) => c.agent_id === a.id && c.status === st).reduce((t, c) => t + +c.amount, 0);
  const period = (a) => (a.months ? `first ${a.months} months` : "lifetime");
  const totalDue = comms.filter((c) => c.status === "due").reduce((t, c) => t + +c.amount, 0);
  const row = (a) => { const cs = codes.filter((c) => c.agent_id === a.id), n = bizs.filter((b) => b.agent_id === a.id), due = sum(a, "due");
    return `<tr><td><div class="who"><b>${esc(a.name)}</b><span>${a.kind === "business" ? "Business referrer" : esc([a.phone, a.email].filter(Boolean).join(" · ") || "Sales agent")}</span></div></td>
      <td class="num">${+a.commission_pct}%<br><span class="small muted">${period(a)}</span></td>
      <td>${cs.map((c) => `<span class="tag" title="${+c.value ? c.value + "% off for the customer, " + (+a.commission_pct - +c.value) + "% to the agent" : "Referral code, no discount"}">${esc(c.code)}${+c.value ? ` · ${+c.value}% off` : ""} · ${c.used} used</span>`).join(" ") || '<span class="muted small">No code</span>'}</td>
      <td class="num">${n.length}<br><span class="small muted">${n.filter((b) => b.status === "active").length} paying</span></td>
      <td class="num"><b style="color:${due ? "var(--accent)" : "inherit"}">${inr2(due)}</b><br><span class="small muted">${inr2(sum(a, "paid"))} paid</span></td>
      <td><div class="row" style="gap:6px;justify-content:flex-end">${a.kind === "agent" ? `<button class="btn sm ghost" data-a="ag-code" data-id="${a.id}">+ Code</button>` : ""}<button class="btn sm ghost" data-a="ag-edit" data-id="${a.id}">Edit</button><button class="btn sm ${due ? "primary" : ""}" data-a="ag-pay" data-id="${a.id}" ${due ? "" : "disabled"}>Pay</button></div></td></tr>`; };
  return head("Agents & referrals", "Sales agents earn a percentage of the plan and add-on payments of businesses they bring in. Businesses that refer another business earn too. Pay them by UPI or bank, then record it here.",
    `<button class="btn" data-a="ag-settings">Business referral: ${+D.ag.ref.business_pct}% for ${D.ag.ref.business_months ? D.ag.ref.business_months + " months" : "lifetime"}</button><button class="btn primary" data-a="ag-new">${ico("plus")} New agent</button>`) + `
  <div class="grid g4" style="margin-bottom:16px"><div class="kpi"><div class="label">Commission to pay</div><div class="value num">${inr2(totalDue)}</div></div>
    <div class="kpi"><div class="label">Paid so far</div><div class="value num">${inr2(payouts.reduce((t, p) => t + +p.amount, 0))}</div></div>
    <div class="kpi"><div class="label">Referred businesses</div><div class="value num">${bizs.length}</div><div class="sub">${bizs.filter((b) => b.status === "active").length} paying</div></div>
    <div class="kpi"><div class="label">Agents</div><div class="value num">${agents.filter((a) => a.kind === "agent").length}</div><div class="sub">${agents.filter((a) => a.kind === "business").length} business referrers</div></div></div>
  <div class="card"><div class="table-wrap"><table><thead><tr><th>Agent</th><th>Commission</th><th>Codes</th><th>Businesses</th><th>Earned</th><th></th></tr></thead><tbody>
    ${agents.length ? agents.map(row).join("") : `<tr><td colspan="6"><div class="empty">No agents yet. Add your first sales agent.</div></td></tr>`}</tbody></table></div>
    <p class="small muted" style="margin-top:10px">Commission is on plan and add-on payments only (not WhatsApp credits or one-time services), worked out on the amount before GST once you confirm the payment. If an agent's code gives a discount, it comes out of their share.</p></div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Payout history</h2></div>
    ${payouts.length ? `<div class="list">${payouts.map((p) => `<div class="item"><div class="grow"><b>${esc(agents.find((a) => a.id === p.agent_id)?.name || "")}</b><span class="muted small">${fmtDate(p.paid_on)}${p.utr ? " · UTR " + esc(p.utr) : ""}${p.note ? " · " + esc(p.note) : ""}</span></div><b class="num">${inr2(p.amount)}</b>${p.proof_path ? `<button class="btn sm ghost" data-a="ag-proof" data-id="${esc(p.proof_path)}">Screenshot</button>` : ""}</div>`).join("")}</div>` : `<div class="empty">No payouts yet.</div>`}</div>`;
};
function agentForm(a = { kind: "agent", commission_pct: 20, active: true }) {
  formModal({ title: a.id ? "Edit " + (a.kind === "business" ? "business referrer" : "agent") : "New sales agent", values: { ...a, period: a.months ? "months" : "lifetime", months: a.months || 12 },
    fields: [{ key: "name", label: "Name", required: true }, { key: "phone", label: "Mobile", type: "phone" }, { key: "email", label: "Email (they sign in with it to see their earnings)", type: "email", full: true },
      { key: "commission_pct", label: "Commission %", type: "number", required: true, min: 0, step: "0.5" }, { key: "period", label: "Commission on renewals", type: "select", options: [["lifetime", "Lifetime (every renewal)"], ["months", "Only for some months"]] },
      { key: "months", label: "Months (if limited)", type: "number", min: 1 }, { key: "payout_details", label: "UPI ID or bank details", full: true }, { key: "active", label: "Active", type: "checkbox", full: true }],
    onSave: async (v) => { const row = { name: v.name.trim(), phone: v.phone || "", email: (v.email || "").trim(), commission_pct: +v.commission_pct, months: v.period === "months" ? Math.max(1, +v.months || 12) : null, payout_details: v.payout_details || "", active: !!v.active };
      if (a.id) await q(sb.from("agents").update(row).eq("id", a.id)); else await q(sb.from("agents").insert({ ...row, kind: "agent" }));
      toast("Saved"); render(); } });
}
function agentCodeForm(a) {
  formModal({ title: `Code for ${a.name}`, values: { code: a.name.split(" ")[0].toUpperCase().replace(/[^A-Z0-9]/g, "") + Math.round(Math.min(5, +a.commission_pct)), value: Math.min(5, +a.commission_pct) },
    fields: [{ key: "code", label: "Code", required: true }, { key: "value", label: `Discount for the customer % (0–${+a.commission_pct})`, type: "number", min: 0, help: "0 = referral only, no discount" },
      { key: "max_uses", label: "Max uses (empty = unlimited)", type: "number", min: 1 }, { key: "valid_until", label: "Valid until", type: "date" }],
    onSave: async (v) => { await q(sb.from("promo_codes").insert({ code: v.code.toUpperCase().replace(/\s+/g, ""), type: "percent", value: +v.value || 0, max_uses: v.max_uses || null, valid_until: v.valid_until || null, agent_id: a.id }));
      toast(`Code ready. Share: ${location.origin}/?ref=${v.code.toUpperCase().replace(/\s+/g, "")}`); render(); } });
}
function agentPay(a) {
  const due = D.ag.comms.filter((c) => c.agent_id === a.id && c.status === "due");
  const m = openModal(`<div class="modal-head"><h2>Pay ${esc(a.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    ${a.payout_details ? `<p class="small">Pay to: <b>${esc(a.payout_details)}</b></p>` : ""}
    <div class="list" style="margin:10px 0">${due.map((c) => `<label class="item" style="cursor:pointer"><input type="checkbox" data-c="${c.id}" data-amt="${c.amount}" checked style="width:auto;flex:none"><div class="grow"><b>${esc(c.businesses?.name || "")}</b><span class="muted small">${fmtDate(c.created_at)} · ${+c.pct}% of ${inr2(c.base)}</span></div><b class="num">${inr2(c.amount)}</b></label>`).join("")}</div>
    <div class="fields"><div class="field"><label for="ap-amt">Amount paid ₹</label><input id="ap-amt" type="number" min="1" step="0.01"></div><div class="field"><label for="ap-date">Paid on</label><input id="ap-date" type="date" value="${todayISO()}"></div>
      <div class="field"><label for="ap-utr">UTR / reference</label><input id="ap-utr" placeholder="12-digit UPI reference"></div><div class="field"><label for="ap-file">Screenshot (optional)</label><input id="ap-file" type="file" accept="image/*,application/pdf"></div>
      <div class="field full"><label for="ap-note">Note</label><input id="ap-note" placeholder="e.g. November commission"></div></div><p class="err" id="ap-err"></p>
    <div class="modal-foot"><button class="btn primary" id="ap-go">Record payout</button></div>`);
  const tot = () => { const t = [...m.querySelectorAll("[data-c]:checked")].reduce((s, x) => s + +x.dataset.amt, 0); m.querySelector("#ap-amt").value = t.toFixed(2); };
  tot(); m.querySelectorAll("[data-c]").forEach((x) => (x.onchange = tot));
  m.querySelector("#ap-go").onclick = async (e) => { const err = m.querySelector("#ap-err"); err.textContent = ""; e.target.disabled = true;
    try { let path = null; const f = m.querySelector("#ap-file").files[0];
      if (f) { if (f.size > 5 * 1024 * 1024) throw new Error("Screenshot must be under 5 MB"); path = `${a.id}/${Date.now()}-${f.name.replace(/[^\w.-]/g, "_")}`; const { error } = await sb.storage.from("payouts").upload(path, f); if (error) throw new Error("Couldn't upload the screenshot: " + error.message); }
      await q(sb.rpc("agent_payout", { p_agent: a.id, p_commissions: [...m.querySelectorAll("[data-c]:checked")].map((x) => x.dataset.c), p_amount: +m.querySelector("#ap-amt").value, p_paid_on: m.querySelector("#ap-date").value, p_utr: m.querySelector("#ap-utr").value, p_proof: path, p_note: m.querySelector("#ap-note").value }));
      closeModal(); toast("Payout recorded"); render(); } catch (x) { err.textContent = x.message; e.target.disabled = false; } };
}

/* ---------------- WhatsApp ---------------- */
const META_BILLING = "https://business.facebook.com/latest/billing_hub/accounts?business_id=1256389646022701";
function metaCard(S, recharges) {
  if (!S) return "";
  const spent = D.metaSpend?.total, est = S.used.marketing * S.cost.marketing + S.used.utility * S.cost.utility;
  const metaUsed = spent != null ? spent * (1 + (S.rates.gst ?? 18) / 100) : null;
  const used = Math.max(metaUsed ?? 0, est), left = S.recharged - used, owed = S.held.marketing * S.cost.marketing + S.held.utility * S.cost.utility;
  const low = left < owed; D.metaNeed = Math.max(0, Math.ceil((owed - left) / 100) * 100);
  return `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Meta account</h2>
      <div class="row" style="gap:8px"><button class="btn sm primary" data-a="mr-add">Add money</button><button class="btn sm ghost" data-a="mr-spend">Refresh</button><button class="btn sm ghost" data-a="mr-rates">Rates & margin</button></div></div>
    <div class="grid g4">
      <div class="kpi"><div class="label">Meta balance (approx.)</div><div class="value num" style="color:${low ? "var(--bad)" : "inherit"}">${inr2(left)}</div><div class="sub">${low ? `Add at least ${inr(D.metaNeed)} to cover unused credits` : "Covers businesses' unused credits"}</div></div>
      <div class="kpi"><div class="label">Added to Meta</div><div class="value num">${inr2(S.recharged)}</div><div class="sub">${recharges.length} top-up${recharges.length === 1 ? "" : "s"}</div></div>
      <div class="kpi"><div class="label">Used</div><div class="value num">${inr2(used)}</div><div class="sub">${nfmt(S.used.marketing)} promotional + ${nfmt(S.used.utility)} utility sent${metaUsed != null ? ` · Meta billed ${inr2(metaUsed)} incl. GST` : D.metaSpendErr ? " · couldn't read Meta's bill" : ""}</div></div>
      <div class="kpi"><div class="label">Pending credits (sold, not used)</div><div class="value num">${nfmt(S.held.marketing + S.held.utility)}</div><div class="sub">${nfmt(S.held.marketing)} promotional · ${nfmt(S.held.utility)} utility · need ${inr2(owed)} in Meta</div></div>
    </div>
    ${recharges.length ? `<details style="margin-top:12px"><summary class="small">Recharge history</summary><div class="list">${recharges.map((r) => `<div class="item small"><div class="grow">${fmtDate(r.paid_on)}${r.note ? " · " + esc(r.note) : ""}</div><b class="num">${inr2(r.amount)}</b><button class="btn sm ghost danger" data-a="mr-del" data-id="${r.id}" aria-label="Delete">✕</button></div>`).join("")}</div></details>` : ""}
    <details style="margin-top:8px"${(D.deliv || []).some((d) => d.status === "failed") ? " open" : ""}><summary class="small">Delivery of recent messages (from Meta)</summary>
      ${(D.deliv || []).length ? `<div class="list">${D.deliv.map((d) => `<div class="item small"><div class="grow"><span class="num">+${esc(d.recipient || "")}</span> <span class="muted">${fmtDT(d.updated_at)}</span>${d.error ? `<br><span style="color:var(--bad)">${esc(d.error)}${d.error_code ? ` (${d.error_code})` : ""}</span>` : ""}</div><span class="pill ${d.status === "failed" ? "bad" : d.status === "sent" ? "" : "good"}">${esc(d.status)}</span></div>`).join("")}</div>` : `<p class="small muted">Nothing yet. Statuses appear here once Meta's webhook is connected.</p>`}</details>
    <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap"><span class="small"><b>Login codes on WhatsApp:</b> message "login_code" must be approved by Meta.</span><button class="btn sm" data-a="otp-tpl">Submit / check login-code message</button></div>
    <p class="small muted" style="margin-top:10px">Meta doesn't share the prepaid balance with apps, so it's worked out here: money added minus what was used (the higher of Meta's bill and messages sent). Meta also emails you when the balance is low.</p></div>`;
}
async function loadMetaSpend(since) {
  D.metaSpendAt = Date.now(); D.metaSpendErr = null;
  const { data, error } = await sb.functions.invoke("wa-templates", { body: { action: "spend", since: since || "2026-11-01" } });
  let j = data; if (error) { try { j = await error.context.json(); } catch { j = { error: error.message }; } }
  if (j?.error) { D.metaSpendErr = j.error; D.metaSpend = null; } else D.metaSpend = j;
}
function addMoney() {
  const amt = D.metaNeed || 500;
  const m = openModal(`<div class="modal-head"><h2>Add money to Meta</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="field"><label for="am-amt">Amount ₹</label><input id="am-amt" type="number" min="1" value="${amt}"><span class="small muted">${D.metaNeed ? `Suggested: enough to cover the credits businesses haven't used yet.` : "Any amount. Meta takes UPI."}</span></div>
    <ol class="small" style="margin:14px 0;padding-left:18px;line-height:1.7"><li>Tap <b>Pay in Meta</b>. Meta's payment window opens; choose <b>Add funds</b>, enter the same amount and pay by UPI.</li><li>Come back here and tap <b>I've paid</b> so the balance updates.</li></ol>
    <div class="row" style="gap:10px;justify-content:flex-end"><button class="btn" id="am-open">Pay in Meta ↗</button><button class="btn primary" id="am-done">I've paid</button></div>`);
  m.querySelector("#am-open").onclick = () => { window.open(META_BILLING, "meta_pay", "width=1100,height=800"); };
  m.querySelector("#am-done").onclick = async () => { const v = +m.querySelector("#am-amt").value; if (!(v > 0)) return toast("Enter the amount you paid", "error");
    await q(sb.from("meta_recharges").insert({ amount: v, paid_on: todayISO(), note: "Added from admin" })); closeModal(); toast(`${inr2(v)} added to the Meta balance`); render(); };
}
function rechargeForm() {
  formModal({ title: "Record a Meta recharge", submitLabel: "Save", values: { paid_on: todayISO() },
    fields: [{ key: "amount", label: "Amount added in Meta ₹", type: "number", required: true, min: 1 }, { key: "paid_on", label: "Date", type: "date", required: true }, { key: "note", label: "Note", full: true, placeholder: "UPI, card…" }],
    onSave: async (v) => { if (!(v.amount > 0)) throw new Error("Enter the amount"); await q(sb.from("meta_recharges").insert({ amount: v.amount, paid_on: v.paid_on, note: v.note || "" })); toast("Recharge recorded"); render(); } });
}
async function ratesForm() {
  const row = await q(sb.from("settings").select("*").eq("key", "meta_rates").maybeSingle()); const r = row?.value || {};
  formModal({ title: "Meta rates & your margin", submitLabel: "Save", values: r,
    fields: [{ key: "marketing", label: "Meta rate: marketing (₹, before GST)", type: "number", required: true, min: 0 }, { key: "utility", label: "Meta rate: utility (₹, before GST)", type: "number", required: true, min: 0 },
      { key: "gst", label: "GST on Meta bill %", type: "number", required: true, min: 0 }, { key: "min_margin", label: "Minimum margin %", type: "number", required: true, min: 0 }, { key: "max_margin", label: "Maximum margin %", type: "number", required: true, min: 0 },
      { key: "custom_margin", label: "Margin when a business types its own quantity %", type: "number", required: true, min: 0, help: "Kept between the minimum and maximum" }],
    onSave: async (v) => { if (+v.min_margin > +v.max_margin) throw new Error("Minimum margin can't be above maximum");
      await q(sb.from("settings").upsert({ key: "meta_rates", value: { marketing: +v.marketing, utility: +v.utility, gst: +v.gst, min_margin: +v.min_margin, max_margin: +v.max_margin, custom_margin: Math.min(Math.max(+v.custom_margin, +v.min_margin), +v.max_margin) }, public: false }));
      toast("Saved. Packs outside the new margin can't be saved until you reprice them."); render(); } });
}
VIEWS.whatsapp = async () => {
  const [packs, tpls, wallets, settings] = await Promise.all([
    q(sb.from("wa_credit_packs").select("*").order("sort")), q(sb.from("wa_templates").select("*, businesses(name)").order("created_at", { ascending: false })),
    q(sb.from("wa_wallets").select("balance, utility_balance, businesses(name, wa_enabled)").order("balance", { ascending: false }).limit(50)),
    q(sb.from("settings").select("*").eq("key", "whatsapp").maybeSingle()),
  ]);
  D.packs = packs; D.tpls = tpls;
  const S = await q(sb.rpc("wa_admin_summary")).catch(() => null); D.waSum = S;
  if (isSuper() && S && (!D.metaSpendAt || Date.now() - D.metaSpendAt > 300000)) await loadMetaSpend(S.first_recharge);
  D.deliv = isSuper() ? await q(sb.from("wa_delivery").select("*").order("updated_at", { ascending: false }).limit(15)).catch(() => []) : [];
  const recharges = isSuper() ? await q(sb.from("meta_recharges").select("*").order("paid_on", { ascending: false })).catch(() => []) : [];
  const margin = (p) => S?.cost ? Math.round(((p.price / p.credits - S.cost[p.kind || "marketing"]) / S.cost[p.kind || "marketing"]) * 100) : null;
  return head("WhatsApp add-on", "Optional for businesses. They prepay for promotional or utility credits and each message uses one credit of its type. Templates must be approved by Meta.") + (isSuper() ? metaCard(S, recharges) : "") + `
  <div class="grid g2">
    <div class="card"><div class="card-head"><h2>Credit packs</h2><button class="btn sm" data-a="pack-new">${ico("plus")} New pack</button></div>
      ${S?.cost ? `<p class="small muted" style="margin:-6px 0 8px">Meta cost incl. GST: promotional ${inr2(S.cost.marketing)}, utility ${inr2(S.cost.utility)} per message. Pack prices must give you a ${S.rates.min_margin}–${S.rates.max_margin}% margin.</p>` : ""}
      <div class="list">${packs.map((p) => `<div class="item"><div class="grow"><b>${esc(p.name)}</b> <span class="pill ${p.kind === "utility" ? "info" : ""}">${p.kind === "utility" ? "Utility" : "Promotional"}</span><span class="muted small num">${nfmt(p.credits)} messages · ${inr2(p.price / p.credits)} per message${margin(p) != null ? ` · <b>${margin(p)}% margin</b>` : ""}</span></div><b class="num">${inr(p.price)}</b>${p.active ? "" : '<span class="pill">Hidden</span>'}<button class="btn sm ghost" data-a="pack-edit" data-id="${p.id}">Edit</button></div>`).join("") || `<div class="empty">No packs.</div>`}</div>
      <p class="small muted" style="margin-top:10px">${esc(settings?.value?.price_note || "")}</p></div>
    <div class="card"><div class="card-head"><h2>Credit balances</h2></div>
      <div class="list">${wallets.map((w) => `<div class="item"><div class="grow"><b>${esc(w.businesses?.name || "")}</b><span class="muted small num">${nfmt(w.balance)} promotional · ${nfmt(w.utility_balance || 0)} utility</span></div>${w.businesses?.wa_enabled ? '<span class="pill good">On</span>' : '<span class="pill">Off</span>'}</div>`).join("") || `<div class="empty">No balances yet.</div>`}</div></div>
  </div>
  ${(() => { const req = tpls.filter((t) => t.business_id); const st = { pending: ["warn", "New"], submitted: ["info", "With Meta"], approved: ["good", "Approved"], rejected: ["bad", "Rejected"] };
    return `<div class="card" style="margin-top:16px"><div class="card-head"><h2>Templates from businesses (Pro)</h2><span class="pill ${req.some((t) => t.status === "pending") ? "warn" : "good"} num">${req.filter((t) => t.status === "pending").length} new</span></div>
    <p class="small muted" style="margin-top:-6px">Check the wording, then send it to Meta (needs WA_TOKEN and WA_WABA_ID secrets), or create it in WhatsApp Manager with the same name and mark it approved here.</p>
    ${req.length ? `<div class="table-wrap"><table><thead><tr><th>Business</th><th>Template</th><th>Message</th><th>Status</th><th></th></tr></thead><tbody>${req.map((t) => `<tr><td>${esc(t.businesses?.name || "")}</td>
      <td><div class="who"><b>${esc(t.title)}</b><span>${esc(t.name)} · ${esc(t.language)} · ${esc(t.category)}</span></div></td><td class="small" style="max-width:340px">${esc(t.body_preview)}${t.params.length ? `<br><span class="muted">Blanks: ${t.params.map(esc).join(", ")}</span>` : ""}${t.reject_reason ? `<br><span style="color:var(--bad)">${esc(t.reject_reason)}</span>` : ""}</td>
      <td><span class="pill ${st[t.status][0]}">${st[t.status][1]}</span></td>
      <td><div class="row" style="flex-wrap:wrap;gap:6px">${t.status !== "approved" ? `<button class="btn sm" data-a="wt-meta" data-id="${t.id}">Send to Meta</button>` : ""}${t.status === "submitted" ? `<button class="btn sm ghost" data-a="wt-status" data-id="${t.id}">Check status</button>` : ""}
        ${t.status !== "approved" ? `<button class="btn sm primary" data-a="wt-ok" data-id="${t.id}">Mark approved</button>` : ""}${t.status !== "rejected" ? `<button class="btn sm ghost danger" data-a="wt-no" data-id="${t.id}">Reject</button>` : ""}</div></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No requests yet.</div>`}</div>`; })()}
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Shared message templates</h2><button class="btn sm" data-a="tpl-new">${ico("plus")} New template</button></div>
    <div class="table-wrap"><table><thead><tr><th>Template</th><th>Message</th><th>Meta category</th><th>Status</th><th></th></tr></thead><tbody>
    ${tpls.filter((t) => !t.business_id).map((t) => { const ps = { pending: ["warn", "Not sent to Meta"], submitted: ["info", "With Meta"], approved: ["good", "Approved"], rejected: ["bad", "Rejected"] }[t.status] || ["", t.status];
      return `<tr><td><div class="who"><b>${esc(t.title)}</b><span>${esc(t.name)} · ${esc(t.language)}</span></div></td><td class="small" style="max-width:380px">${esc(t.body_preview)}${t.reject_reason ? `<br><span style="color:var(--bad)">${esc(t.reject_reason)}</span>` : ""}</td><td>${esc(t.category)}</td><td><span class="pill ${ps[0]}">${ps[1]}</span></td>
      <td><div class="row" style="flex-wrap:wrap;gap:6px">${["pending", "rejected"].includes(t.status) ? `<button class="btn sm primary" data-a="wt-meta" data-id="${t.id}">Send to Meta</button>` : ""}${t.status === "submitted" ? `<button class="btn sm" data-a="wt-status" data-id="${t.id}">Check status</button>` : ""}<button class="btn sm ghost" data-a="tpl-edit" data-id="${t.id}">Edit</button></div></td></tr>`; }).join("")}
    </tbody></table></div></div>`;
};
function packForm(p = { active: true, sort: 100 }) {
  formModal({ title: p.id ? "Edit credit pack" : "New credit pack", values: { kind: "marketing", ...p },
    fields: [{ key: "name", label: "Name", required: true }, { key: "kind", label: "Credit type", type: "select", required: true, options: [["marketing", "Promotional (offers, festival, win-back)"], ["utility", "Utility (loyalty, reminders, updates)"]] }, { key: "credits", label: "Credits (messages)", type: "number", required: true, min: 1 }, { key: "price", label: "Price ₹ (before GST)", type: "number", required: true, min: 0 }, { key: "sort", label: "Order", type: "number" }, { key: "active", label: "Show to businesses", type: "checkbox", full: true }],
    onSave: async (v) => { v.sort = v.sort ?? 100; if (p.id) await q(sb.from("wa_credit_packs").update(v).eq("id", p.id)); else await q(sb.from("wa_credit_packs").insert(v)); toast("Pack saved"); render(); } });
}
function tplForm(t = { language: "en", category: "marketing", credits_per_message: 1, active: true, params: [] }) {
  formModal({ title: t.id ? "Edit template" : "New template", values: t,
    fields: [
      { key: "title", label: "Title shown to businesses", required: true }, { key: "name", label: "Meta template name", required: true, placeholder: "festival_offer" },
      { key: "body_preview", label: "Message text, exactly as approved. {{1}} is always the customer's first name.", type: "textarea", full: true, required: true },
      { key: "params", label: "Labels for {{2}}, {{3}}… (one per line)", type: "lines", full: true },
      { key: "language", label: "Language code", placeholder: "en" }, { key: "category", label: "Meta category", type: "select", options: [["marketing", "Marketing"], ["utility", "Utility"]] },
      { key: "credits_per_message", label: "Credits per message", type: "number", min: 1 }, { key: "active", label: "Available to businesses", type: "checkbox", full: true },
    ],
    onSave: async (v) => { if (t.id) await q(sb.from("wa_templates").update(v).eq("id", t.id)); else await q(sb.from("wa_templates").insert(v)); toast("Template saved"); render(); } });
}

/* ---------------- Team ---------------- */
VIEWS.team = async () => {
  if (!isSuper()) return `<div class="card empty">Only a super admin can manage the team.</div>`;
  const team = await q(sb.from("profiles").select("*").in("role", ["super_admin", "team"]).order("created_at"));
  return head("Team", "People at Branditude who can sign in to this portal. Team members can do everything except manage the team and settings.", `<button class="btn primary" data-a="team-add">${ico("plus")} Add team member</button>`) + `
  <div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Since</th><th></th></tr></thead><tbody>
  ${team.map((t) => `<tr><td><b>${esc(t.full_name || "—")}</b></td><td>${esc(t.email || "")}</td><td>${t.role === "super_admin" ? '<span class="pill acc">Super admin</span>' : '<span class="pill info">Team</span>'}</td><td>${fmtDate(t.created_at)}</td>
    <td>${t.id !== C.user.id ? `<div class="row" style="flex-wrap:nowrap">${t.role === "team" ? `<button class="btn sm ghost" data-a="team-role" data-email="${esc(t.email)}" data-role="super_admin">Make super admin</button>` : `<button class="btn sm ghost" data-a="team-role" data-email="${esc(t.email)}" data-role="team">Make team</button>`}<button class="btn sm ghost danger" data-a="team-role" data-email="${esc(t.email)}" data-role="customer">Remove</button></div>` : '<span class="muted small">You</span>'}</td></tr>`).join("")}
  </tbody></table></div>
  <div class="note" style="margin-top:14px">To add someone: ask them to create an account on the sign-in page (Business tab → they can sign up from the store, or you can invite them from Supabase → Authentication → Users). Then add their email here.</div>`;
};

/* ---------------- Settings ---------------- */
VIEWS.settings = async () => {
  if (!isSuper()) return `<div class="card empty">Only a super admin can change settings.</div>`;
  const rows = await q(sb.from("settings").select("*")); const g = (k) => rows.find((r) => r.key === k)?.value || {};
  D.settings = { agency: g("agency"), payment: g("payment"), gst: g("gst"), whatsapp: g("whatsapp"), trial: g("trial"), razorpay: g("razorpay"), gaming: g("gaming") };
  const a = D.settings.agency, p = D.settings.payment;
  const f = (id, label, val, ph = "") => `<div class="field"><label for="${id}">${label}</label><input id="${id}" value="${esc(val || "")}" placeholder="${esc(ph)}"></div>`;
  return head("Settings", "Agency details shown on the store and in emails, and how businesses pay you.") + `
  <form id="set-form" class="card" style="max-width:860px">
    <h2 style="margin-bottom:12px">Agency details</h2>
    <div class="fields">${f("s-name", "Brand name", a.name)}${f("s-legal", "Legal name", a.legal_name)}${f("s-web", "Website", a.website, "branditudeglobal.com")}${f("s-wa", "WhatsApp number (with country code)", a.whatsapp, "919800000000")}
      ${f("s-phone", "Phone", a.phone)}${f("s-email", "Email", a.email)}${f("s-hours", "Working hours", a.hours)}</div>
    <div class="field" style="margin-top:14px"><label for="s-addr">Office address</label><input id="s-addr" value="${esc(a.address || "")}"></div>
    <h2 style="margin:22px 0 12px">Payments</h2>
    <p class="small muted" style="margin-top:-6px">Businesses pay online through Razorpay (UPI, cards, netbanking, wallets). Plans, add-ons and credits switch on by themselves once paid.</p>
    <div class="row" style="gap:8px;margin:8px 0 14px"><span class="pill" id="rzp-state">Checking Razorpay…</span></div>
    <div class="fields">${f("s-gstin", "GSTIN", p.gstin)}
      <div class="field"><label for="s-gst">GST rate %</label><input id="s-gst" type="number" min="0" max="28" value="${Math.round((D.settings.gst.rate ?? 0.18) * 100)}"></div></div>
    <p class="small muted" style="margin-top:6px">Razorpay needs the Supabase secrets RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, and a webhook to <code>https://dumninwceiqvevndpupc.supabase.co/functions/v1/razorpay</code> (events payment.captured and order.paid) with its secret in RAZORPAY_WEBHOOK_SECRET.</p>
    <h2 style="margin:22px 0 12px">Free trial</h2>
    <div class="fields"><div class="field"><label for="s-trial">Free trial for new businesses (days, 0 = no trial)</label><input id="s-trial" type="number" min="0" max="60" value="${D.settings.trial.days ?? 3}"></div></div>
    <h2 style="margin:22px 0 12px">WhatsApp</h2>
    <div class="field"><label for="s-wanote">Pricing note shown to businesses</label><input id="s-wanote" value="${esc(D.settings.whatsapp.price_note || "")}"></div>
    <h2 style="margin:22px 0 12px">🎮 Gaming store</h2>
    <p class="small muted" style="margin-top:-6px">The store opened for gaming clubs (gamingclubs.branditudeglobal.com or <code>?for=gaming-club</code>). The site address is used in WhatsApp bill links.</p>
    <div class="fields">${f("s-gh", "Headline", D.settings.gaming.headline, "Run your gaming club on autopilot.")}${f("s-gurl", "Gaming site address", D.settings.gaming.site_url, "https://gamingclubs.branditudeglobal.com")}</div>
    <div class="field" style="margin-top:14px"><label for="s-gsub">Line under the headline</label><input id="s-gsub" value="${esc(D.settings.gaming.subline || "")}"></div>
    <div class="modal-foot" style="justify-content:flex-start"><button class="btn primary">Save settings</button></div>
  </form>
  <div class="card" style="max-width:860px;margin-top:16px" id="em-card"><h2 style="margin-bottom:6px">📧 Email for club backups</h2>
    <p class="small muted">Weekly backups are emailed through Resend (resend.com). Paste an API key from Resend; it's stored on the server and never shown again.</p>
    <p><span class="pill" id="em-state">Checking…</span></p>
    <div class="fields"><div class="field"><label for="em-key">Resend API key</label><input id="em-key" type="password" autocomplete="off" placeholder="re_..."></div>
      <div class="field"><label for="em-from">Send from</label><input id="em-from" placeholder="Branditude Backups &lt;backups@branditudeglobal.com&gt;"></div></div>
    <div class="row" style="margin-top:10px"><button class="btn" id="em-save">Save email settings</button></div></div>`;
};
after.settings = () => {
  sb.rpc("admin_email_status").then(({ data }) => { const el = $("#em-state"); if (!el || !data) return; el.className = "pill " + (data.key_set ? "good" : "bad"); el.textContent = data.key_set ? `Email on · from ${data.from}` : "Email not set up: backups are saved but not emailed"; if ($("#em-from")) $("#em-from").placeholder = data.from; });
  const es = $("#em-save"); if (es) es.onclick = async () => { try { await q(sb.rpc("admin_set_email_key", { p_key: $("#em-key").value, p_from: $("#em-from").value })); $("#em-key").value = ""; toast("Email settings saved"); after.settings(); } catch (e) { toast(e.message, "error"); } };
  const host = $("#main"); if (host && !$("#pl-card")) { host.insertAdjacentHTML("beforeend", phoneLinkHTML(C.user)); bindPhoneLink(async () => { const { data } = await sb.auth.getUser(); if (data?.user) C.user = data.user; render(); }); }
  const f = $("#set-form"); if (!f) return;
  sb.functions.invoke("razorpay", { body: { action: "status" } }).then(({ data }) => { const el = $("#rzp-state"); if (!el) return;
    const ok = data?.keys && data?.webhook && data?.valid !== false;
    el.className = "pill " + (ok ? "good" : "bad");
    el.textContent = !data ? "Couldn't check Razorpay" : !data.keys ? "Razorpay keys missing: businesses can't pay yet"
      : data.valid === false ? "Razorpay rejected the key ID / secret: check they're from the same pair"
      : !data.webhook ? "Razorpay webhook secret missing"
      : `Razorpay connected${data.valid ? " and keys verified" : ""}${data.mode === "test" ? " (TEST mode: no real money)" : data.mode === "live" ? " (live)" : ""}`; });
  f.onsubmit = async (e) => { e.preventDefault(); const v = (id) => $("#" + id).value.trim();
    const up = [
      { key: "agency", public: true, value: { name: v("s-name"), legal_name: v("s-legal"), website: v("s-web"), whatsapp: v("s-wa").replace(/\D/g, ""), phone: v("s-phone"), email: v("s-email"), hours: v("s-hours"), address: v("s-addr") } },
      { key: "payment", public: true, value: { ...(D.settings.payment || {}), gstin: v("s-gstin") } },
      { key: "gst", public: true, value: { rate: (+v("s-gst") || 0) / 100 } },
      { key: "whatsapp", public: true, value: { price_note: v("s-wanote") } },
      { key: "razorpay", public: true, value: { ...(D.settings.razorpay || {}), enabled: true } },
      { key: "gaming", public: true, value: { ...(D.settings.gaming || {}), headline: v("s-gh"), subline: v("s-gsub"), site_url: v("s-gurl").replace(/\/$/, "") } },
      { key: "trial", public: true, value: { days: Math.max(0, Math.min(60, parseInt(v("s-trial"), 10) || 0)) } },
    ].map((r) => ({ ...r, updated_at: new Date().toISOString() }));
    try { await q(sb.from("settings").upsert(up)); toast("Settings saved"); } catch (err) { toast(err.message, "error"); } };
};

/* ---------------- actions ---------------- */
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-a]"); if (!el || !C) return;
  if (/^sup-/.test(el.dataset.a)) { const a = el.dataset.a, id = el.dataset.id;
    try {
      if (a === "sup-f") { SUP_F = id; return render(); }
      if (a === "sup-st") { await q(sb.rpc("sup_set_status", { p_id: id, p_status: el.dataset.st, p_paid: null })); toast("Updated"); await loadStats(); return render(); }
      if (a === "sup-paid") { await q(sb.rpc("sup_set_status", { p_id: id, p_status: null, p_paid: el.dataset.st === "1" })); toast("Updated"); return render(); }
      if (a === "sup-cancel") return formModal({ title: "Cancel this order?", submitLabel: "Cancel order", fields: [{ key: "why", label: "Reason (the restaurant sees it)", required: true }],
        onSave: async (v) => { await q(sb.rpc("sup_cancel_order", { p_id: id, p_reason: v.why })); toast("Order cancelled"); await loadStats(); render(); } });
      if (a === "sup-print") { const w = window.open("", "_blank"); if (w) { w.document.write(`<title>Packing list</title><body style="font-family:sans-serif">${$("#main .chips")?.outerHTML || ""}<script>print()<\/script></body>`); w.document.close(); } return; }
      if (a === "sup-new") return supProdForm();
      if (a === "sup-edit") return supProdForm(D.supProds.find((p) => p.id === id));
      if (a === "sup-stock") { const p = D.supProds.find((x) => x.id === id); await q(sb.from("sup_products").update({ in_stock: !p.in_stock, updated_at: new Date().toISOString() }).eq("id", id)); return render(); }
      if (a === "sup-cfg") return supCfgForm();
    } catch (err) { return toast(err.message, "error"); } }
  const a = el.dataset.a, id = el.dataset.id;
  try {
    switch (a) {
      case "lead-open": openLead(id); break;
      case "lead-new": await cats(); await pkgs(); formModal({ title: "Add a lead", fields: [
          { key: "business_name", label: "Business name", required: true }, { key: "contact_name", label: "Contact name" }, { key: "phone", label: "Phone", type: "phone", required: true }, { key: "city", label: "City" },
          { key: "category_id", label: "Category", type: "select", options: [["", "—"], ...D.cats.map((c) => [c.id, c.name])] }, { key: "package_id", label: "Interested in", type: "select", options: [["", "—"], ...D.pkgs.map((p) => [p.id, p.name])] },
          { key: "message", label: "Notes", type: "textarea", full: true }],
          onSave: async (v) => { await q(sb.rpc("submit_lead", { p: { ...v, phone: v.phone ? "+" + v.phone : "", source: "manual" } })); toast("Lead added"); render(); } }); break;
      case "biz-open": openBiz(id); break;
      case "res-new": resForm(); break;
      case "res-edit": resForm((D.res || []).find((r) => r.id === id)); break;
      case "prt-new": prtForm(); break;
      case "prt-edit": prtForm((D.prt || []).find((r) => r.id === id)); break;
      case "prt-keys": prtKeys((D.prt || []).find((r) => r.id === id)); break;
      case "prt-settle": { const pr = (D.prt || []).find((r) => r.id === id);
        formModal({ title: `${pr.name}: record a settlement`, submitLabel: "Save", values: { amount: Math.max(0, +el.dataset.amt || 0), upto: el.dataset.upto || todayISO(), note: "" },
          fields: [{ key: "amount", label: "Amount received (₹)", type: "number", required: true }, { key: "upto", label: "Covers sales up to", type: "date", required: true }, { key: "note", label: "Note (UTR etc.)", full: true }],
          onSave: async (v) => { await q(sb.rpc("admin_partner_settle", { p_partner: id, p_amount: +v.amount, p_upto: v.upto, p_note: v.note })); toast("Settlement saved"); render(); } }); break; }
      case "prt-csv": { const rows = await q(sb.from("partner_ledger").select("*").eq("partner_id", id).order("paid_on"));
        const head = ["date", "client", "product", "amount", "gst", "refund", "partner share", "branditude share", "paid into", "payment id", "settles on"];
        const cell = (v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
        const csv = [head, ...rows.map((x) => [x.paid_on, x.client, x.product, x.amount, x.gst, x.refund_amount, x.partner_share, x.branditude_share, x.pay_account, x.gateway_payment, x.settle_on])].map((r) => r.map(cell).join(",")).join("\n");
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" })); a.download = `partner-ledger-${todayISO()}.csv`; a.click(); break; }
      case "biz-open-res": { if (!D.biz || !Array.isArray(D.biz)) { await cats(); await pkgs(); D.biz = await q(sb.from("businesses").select("*, categories(name), packages(name), wa_wallets(balance,utility_balance)").order("created_at", { ascending: false })); } openBiz(id); break; }
      case "pay-ok": if (await confirmBox("Confirm this payment?", "Only confirm after you've seen the money in your bank account.", "Confirm payment")) { await q(sb.rpc("admin_confirm_payment", { p_payment: id, p_approve: true })); toast("Payment confirmed"); await loadStats(); render(); } break;
      case "pay-no": if (await confirmBox("Reject this payment?", "The business will see it as rejected and can pay again.", "Reject", { danger: true })) { await q(sb.rpc("admin_confirm_payment", { p_payment: id, p_approve: false })); toast("Payment rejected"); await loadStats(); render(); } break;
      case "pay-cancel": if (await confirmBox("Cancel this checkout?", "Use this when they don't want it any more. If they pay it later through Razorpay, it still goes through.", "Cancel checkout")) { await q(sb.rpc("cancel_payment", { p_payment: id })); toast("Checkout cancelled"); render(); } break;
      case "pay-clear-old": { const old = (D.pay || []).filter((p) => p.status === "pending" && !p.utr && daysSince(p.created_at) >= 7);
        if (await confirmBox(`Cancel ${old.length} old checkout${old.length > 1 ? "s" : ""}?`, "These were started more than 7 days ago and never paid.", "Cancel them")) { for (const p of old) await q(sb.rpc("cancel_payment", { p_payment: p.id })); toast("Old checkouts cancelled"); render(); } break; }
      case "pkg-new": pkgForm(); break;
      case "pkg-edit": pkgForm(D.pkgs.find((p) => p.id === id)); break;
      case "mod-save": { const v = $("#mp-" + id).value.trim();
        await q(sb.from("modules").update({ addon_price: v === "" ? null : +v }).eq("id", id)); D.mods = null; toast("Add-on price saved"); break; }
      case "promo-new": promoForm(); break;
      case "promo-edit": promoForm(D.promos.find((p) => p.id === id)); break;
      case "cat-new": catForm(); break;
      case "cat-edit": catForm(D.cats.find((c) => c.id === id)); break;
      case "prod-new": prodForm(); break;
      case "prod-edit": prodForm(D.prods.find((p) => p.id === id)); break;
      case "kw-cat": KW_CAT = id; render(); break;
      case "ckw-del": await q(sb.from("category_keywords").delete().eq("id", id)); render(); break;
      case "pack-new": packForm(); break;
      case "mr-new": rechargeForm(); break;
      case "ag-new": agentForm(); break;
      case "ag-edit": agentForm(D.ag.agents.find((x) => x.id === id)); break;
      case "ag-code": agentCodeForm(D.ag.agents.find((x) => x.id === id)); break;
      case "ag-pay": agentPay(D.ag.agents.find((x) => x.id === id)); break;
      case "ag-proof": { const { data } = await sb.storage.from("payouts").createSignedUrl(id, 300); if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener"); else toast("Couldn't open the screenshot", "error"); break; }
      case "ag-settings": formModal({ title: "Business referral reward", values: D.ag.ref, fields: [{ key: "business_pct", label: "Referrer gets % of the referred business's plan payments", type: "number", min: 0 }, { key: "business_months", label: "For how many months (0 = lifetime)", type: "number", min: 0 }],
        onSave: async (v) => { await q(sb.from("settings").upsert({ key: "referral", value: { business_pct: +v.business_pct, business_months: +v.business_months }, public: false })); toast("Saved. Applies to new business referrers."); render(); } }); break;
      case "mr-add": addMoney(); break;
      case "otp-tpl": { el.disabled = true; const call = async (action) => { const { data, error } = await sb.functions.invoke("wa-templates", { body: { action } }); if (error) { try { return await error.context.json(); } catch { return { error: error.message }; } } return data; };
        let st = await call("auth_template_status"); const t = st?.templates?.[0];
        if (!t) { const r = await call("auth_template"); toast(r.error ? "Meta: " + r.error : `Login-code message sent to Meta (${r.status || "pending"})`, r.error ? "error" : ""); }
        else toast(`Login-code message: ${t.status}${t.rejected_reason && t.rejected_reason !== "NONE" ? " · " + t.rejected_reason : ""}`);
        el.disabled = false; break; }
      case "mr-rates": await ratesForm(); break;
      case "mr-del": if (await confirmBox("Delete this recharge entry?", "", "Delete", { danger: true })) { await q(sb.from("meta_recharges").delete().eq("id", id)); render(); } break;
      case "mr-spend": el.disabled = true; D.metaSpendAt = 0; render(); break;
      case "pack-edit": packForm(D.packs.find((p) => p.id === id)); break;
      case "tpl-new": tplForm(); break;
      case "wt-ok": await q(sb.from("wa_templates").update({ status: "approved", active: true, reject_reason: null }).eq("id", id)); toast("Approved. The business can use it now."); render(); break;
      case "wt-no": { const why = prompt("Reason shown to the business (e.g. 'Too promotional for a utility template')"); if (why === null) break;
        await q(sb.from("wa_templates").update({ status: "rejected", active: false, reject_reason: why || "Not approved" }).eq("id", id)); toast("Rejected"); render(); break; }
      case "wt-meta": case "wt-status": {
        const { data, error } = await sb.functions.invoke("wa-templates", { body: { action: a === "wt-meta" ? "submit" : "status", template_id: id } });
        if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} toast(m, "error"); break; }
        toast("Meta status: " + (data.status || "sent")); render(); break; }
      case "tpl-edit": tplForm(D.tpls.find((t) => t.id === id)); break;
      case "team-add": formModal({ title: "Add team member", fields: [{ key: "email", label: "Their account email", type: "email", required: true, full: true }, { key: "role", label: "Role", type: "select", options: [["team", "Team"], ["super_admin", "Super admin"]] }],
          onSave: async (v) => { await q(sb.rpc("set_user_role", { p_email: v.email, p_role: v.role })); toast("Team updated"); render(); } }); break;
      case "team-role": if (await confirmBox("Change role?", `${el.dataset.email} will become: ${el.dataset.role.replace("_", " ")}.`, "Change role", { danger: el.dataset.role === "customer" })) {
          await q(sb.rpc("set_user_role", { p_email: el.dataset.email, p_role: el.dataset.role })); toast("Role changed"); render(); } break;
    }
  } catch (err) { toast(err.message, "error"); }
});

/* ---------------- Food delivery division: stores, money owed, app builds ---------------- */
VIEWS.food = async () => {
  const d = (D.fd = await q(sb.rpc("fd_admin")));
  const site = (await q(sb.from("settings").select("value").eq("key", "food").maybeSingle()))?.value || {};
  const owed = (x) => +x.collected - +x.fees - +x.paid_out;
  const bstat = { queued: "warn", building: "info", built: "acc", submitted: "info", live: "good", failed: "bad" };
  return head("Food delivery", "Restaurant ordering sites and apps (fooddeliveryapp.branditudeglobal.com): payouts from our gateway and app builds.", `<a class="btn" href="${esc(site.site_url || "#")}" target="_blank" rel="noopener">Open division site</a>`) + `
  <div class="grid g4">${kpi("Restaurants", d.stores.length, `${d.stores.filter((x) => x.live).length} live`)}${kpi("Orders · 30 days", nfmt(d.stores.reduce((t, x) => t + +x.orders_30d, 0)), "")}
    ${kpi("Gateway fees earned", inr(d.stores.reduce((t, x) => t + +x.fees, 0)), `${site.fee_pct ?? 4}% of online orders, all time`)}${kpi("To pay restaurants", inr(d.stores.reduce((t, x) => t + Math.max(0, owed(x)), 0)), "collected − fees − paid")}</div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Restaurants</h2>${isSuper() ? `<button class="btn sm" data-fda="site">Division settings</button>` : ""}</div>
    ${d.stores.length ? `<div class="table-wrap"><table><thead><tr><th>Restaurant</th><th>Plan</th><th>Gateway</th><th class="num">Collected</th><th class="num">Fees</th><th class="num">Paid out</th><th class="num">To pay</th><th></th></tr></thead><tbody>
    ${d.stores.map((x) => `<tr><td><b>${esc(x.name)}</b><br><span class="muted small">${esc(x.subdomain)} · ${x.live ? "live" : "not live"} · ${esc(x.status)}</span>${+x.refund_due ? `<br><span class="pill bad">Refund due ${inr(x.refund_due)}</span>` : ""}</td><td>${esc(x.package || "")}<br><span class="muted small">setup paid ${inr(x.setup_paid)}</span></td>
      <td>${esc(x.gateway.replace("_", " "))}</td><td class="num">${inr(x.collected)}</td><td class="num">${inr(x.fees)}</td><td class="num">${inr(x.paid_out)}</td><td class="num"><b>${inr(owed(x))}</b></td>
      <td>${isSuper() && owed(x) > 0 ? `<button class="btn sm primary" data-fda="pay" data-id="${x.business_id}">Record payout</button>` : ""}<br><span class="muted small">${esc(x.payout_upi || x.payout_bank || "no payout details yet")}</span></td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">No restaurants yet.</div>'}</div>
  ${isSuper() ? `<div class="card" style="margin-top:16px" id="porter-bot"><div class="card-head"><h2>Porter robot</h2><span class="pill" id="pb-pill">…</span></div>
    <p class="small muted" style="margin-top:0">Books Porter trips for restaurants' online orders from the Branditude Porter Enterprise account (Porter agreed). It runs on our server (bots/porter-bot in the repo) and competes with Borzo / Shadowfax / Shiprocket Quick on "fastest at a fair price". Trips are charged to our Porter wallet.</p>
    <p class="small" id="pb-info"></p><div class="row" style="flex-wrap:wrap"><button class="btn sm primary" data-fda="pb-in">Sign in</button><button class="btn sm" data-fda="pb-otp">Enter code</button><button class="btn sm" data-fda="pb-out">Sign out</button><button class="btn sm" data-fda="pb-ref">Refresh</button></div></div>` : ""}
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Android &amp; iOS apps</h2></div>
    <p class="small muted" style="margin-top:0">Paying the "Online Ordering + Apps" setup queues both apps. GitHub picks up queued builds every 10 minutes by itself (no tokens). Android comes signed (.aab for Google Play + .apk to test; the restaurant's upload key is kept privately in Supabase). The iOS archive is signed and uploaded with the restaurant's own Apple account.</p>
    ${d.builds.length ? `<div class="list">${d.builds.map((b) => `<div class="item"><div class="grow"><b>${esc(b.name)} · ${b.platform === "android" ? "Android" : "iOS"} v${b.version}</b><span class="muted small">${esc(b.app_name || "")} · ${esc(b.subdomain || "")}${b.note ? " · " + esc(b.note) : ""}${b.run_url ? ` · <a href="${esc(b.run_url)}" target="_blank" rel="noopener">build log</a>` : ""}${b.artifact_url ? ` · <a href="${esc(b.artifact_url)}" target="_blank" rel="noopener">download</a>` : ""}${b.store_url ? ` · <a href="${esc(b.store_url)}" target="_blank" rel="noopener">store</a>` : ""}</span></div>
      <span class="pill ${bstat[b.status] || ""}">${b.status}</span><button class="btn sm" data-fda="build" data-id="${b.id}">${b.status === "queued" || b.status === "failed" ? "Build now" : "Rebuild"}</button><button class="btn sm" data-fda="bset" data-id="${b.id}">Update</button></div>`).join("")}</div>` : '<div class="empty">No app builds yet.</div>'}</div>`;
};
// Porter robot status: online = it asked for work in the last 2 minutes
const PB = { offline: ["Offline", "bad"], signed_out: ["Signed out", "warn"], awaiting_otp: ["Waiting for code", "warn"], ready: ["Ready", "good"], broken: ["Problem", "bad"] };
const pbFn = async (body) => { const { data, error } = await sb.functions.invoke("fd-delivery", { body }); if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); } if (data?.error) throw new Error(data.error); return data; };
async function drawPorterBot() {
  const box = document.getElementById("pb-pill"); if (!box) return;
  try {
    const b = await pbFn({ action: "porter_bot" });
    const fresh = b.last_seen && Date.now() - new Date(b.last_seen) < 120000;
    const [t, c] = PB[fresh ? b.state : "offline"] || [b.state, ""];
    box.textContent = t; box.className = "pill " + c;
    document.getElementById("pb-info").textContent = [b.phone ? "Account: " + b.phone : "", b.wallet != null ? "Wallet ₹" + b.wallet : "", b.last_seen ? "Last seen " + new Date(b.last_seen).toLocaleString("en-IN") : "Never connected: start it on the server (see bots/porter-bot/README.md)", b.note].filter(Boolean).join(" · ");
  } catch (err) { box.textContent = "Error"; document.getElementById("pb-info").textContent = err.message; }
}
new MutationObserver(() => { const c = document.getElementById("porter-bot"); if (c && !c.dataset.done) { c.dataset.done = 1; drawPorterBot(); } }).observe(document.body, { childList: true, subtree: true });
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-fda]"); if (!el) return; const a = el.dataset.fda, id = el.dataset.id;
  const fn = async (body) => { const { data, error } = await sb.functions.invoke("fd-app-build", { body }); if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); } if (data?.error) throw new Error(data.error); return data; };
  try {
    if (a === "pb-ref") return drawPorterBot();
    if (a === "pb-in") { const login = prompt("Porter Enterprise account email:"); if (!login) return; el.disabled = true; toast("Asking Porter for a code…");
      const r = await pbFn({ action: "porter_signin", login }); el.disabled = false; toast(r.message || "Done"); drawPorterBot();
      if (!r.signedIn) { const code = prompt("Type the code Porter just sent:"); if (code) { const x = await pbFn({ action: "porter_otp", otp: code }); toast(x.message || "Signed in"); drawPorterBot(); } } return; }
    if (a === "pb-otp") { const code = prompt("Type the code Porter sent:"); if (!code) return; const x = await pbFn({ action: "porter_otp", otp: code }); toast(x.message || "Signed in"); return drawPorterBot(); }
    if (a === "pb-out") { if (!confirm("Sign the robot out of Porter? Porter bookings stop until someone signs in again.")) return; await pbFn({ action: "porter_signout" }); toast("Signed out"); return drawPorterBot(); }
    if (a === "pay") { const x = D.fd.stores.find((s) => s.business_id === id);
      formModal({ title: `Payout to ${x.name}`, values: { amount: Math.max(0, +x.collected - +x.fees - +x.paid_out).toFixed(2), paid_on: new Date().toISOString().slice(0, 10) },
        fields: [{ key: "amount", label: "Amount ₹", type: "number", required: true, min: 1, step: "0.01" }, { key: "paid_on", label: "Paid on", type: "date" }, { key: "utr", label: "UTR / reference", required: true }, { key: "note", label: "Note", placeholder: "Week of 8–14 Dec" }],
        onSave: async (v) => { await q(sb.from("fd_payouts").insert({ business_id: id, amount: v.amount, paid_on: v.paid_on || null, utr: v.utr, note: v.note || "", created_by: C.user?.id })); toast("Payout recorded"); render(); } }); }
    if (a === "site") { const cur = (await q(sb.from("settings").select("value").eq("key", "food").maybeSingle()))?.value || {};
      formModal({ title: "Food delivery division", values: cur,
        fields: [{ key: "site_url", label: "Site address", full: true }, { key: "fee_pct", label: "Our gateway fee %", type: "number", min: 0, step: "0.1" },
          { key: "platform_gateway", label: "Our gateway", type: "select", options: [["razorpay", "Razorpay"], ["cashfree", "Cashfree"]] }, { key: "headline", label: "Headline on the division page", full: true },
          { key: "wildcard", label: "Each restaurant gets its own subdomain (name.fooddeliveryapp…) — tick only after wildcard DNS + hosting are set up", type: "checkbox", full: true }],
        onSave: async (v) => { await q(sb.from("settings").upsert({ key: "food", value: { ...cur, ...v, fee_pct: +v.fee_pct }, public: true })); toast("Saved"); render(); } }); }
    if (a === "build") { el.disabled = true; const b = D.fd.builds.find((x) => x.id === id);
      await fn(b.status === "queued" || b.status === "failed" ? { action: "dispatch", build_id: id } : { action: "rebuild", build_id: id }); toast("Queued: GitHub builds it within 10 minutes"); render(); }
    if (a === "bset") { const b = D.fd.builds.find((x) => x.id === id);
      formModal({ title: `${b.name} · ${b.platform}`, values: b, fields: [{ key: "status", label: "Status", type: "select", options: ["queued", "building", "built", "submitted", "live", "failed"] }, { key: "store_url", label: "Store link (Play / App Store)", full: true }, { key: "note", label: "Note", full: true }],
        onSave: async (v) => { await fn({ action: "update", build_id: id, ...v }); toast("Updated"); render(); } }); }
  } catch (err) { el.disabled = false; toast(err.message, "error"); }
});
