// Business portal: Accounts & GST (#accounts).
// Owners record income and expenses in plain words; underneath every entry is a balanced double entry,
// so the P&L, balance sheet, GST summary and trial balance always agree, and the books export to Tally.
import { sb, q } from "./sb.js";
import { $, $$, esc, inr, inr2, toast, openModal, closeModal, confirmBox, fmtDate, hbars } from "./ui.js";
import { downloadCSV } from "./staff.js";

let A;
const S = { tab: "overview", period: "fy", from: null, to: null, heads: [], bal: [], vouchers: [], q: "", f: "all", ready: false, autoRan: false, set: null, rec: [], dues: null, cashHead: null, flow: null };
const ctx = () => A.ctx();
const BID = () => ctx().BID;
const can = () => ctx().canWrite;
const isAdmin = () => ["owner", "admin"].includes(ctx().D.me?.role);

/* ---------- categories: kinds, classes and their Tally groups ---------- */
export const CLASSES = {
  income: [["sales", "Sales of goods or services"], ["other_income", "Other income (interest, rent received, commission)"]],
  expense: [["operating", "Regular running expense (rent, bills, salaries)"], ["purchase", "Stock & raw material bought for sale"], ["direct", "Direct cost of what you sell (packing, delivery, job work)"],
    ["finance", "Interest & bank charges"], ["depreciation", "Depreciation (wear and tear of assets)"]],
  asset: [["fixed", "Long-term asset (furniture, equipment, vehicle)"], ["cash", "Cash"], ["bank", "Bank / UPI account"], ["receivable", "Money people owe you"],
    ["advance", "Advances given"], ["deposit", "Deposits (rent deposit, security)"], ["stock", "Stock in hand"], ["investment", "Investments (FD, shares)"]],
  liability: [["loan", "Loan taken"], ["payable", "Money you owe suppliers"], ["tax", "Taxes (GST)"], ["other_liability", "Other dues"]],
  equity: [["capital", "Owner's money put in"], ["drawings", "Owner's money taken out"]],
};
const KIND = { income: "Income", expense: "Expense", asset: "Asset", liability: "Liability", equity: "Owner's equity" };
const TALLY = { sales: "Sales Accounts", other_income: "Indirect Incomes", purchase: "Purchase Accounts", direct: "Direct Expenses", operating: "Indirect Expenses", finance: "Indirect Expenses",
  depreciation: "Indirect Expenses", fixed: "Fixed Assets", cash: "Cash-in-Hand", bank: "Bank Accounts", receivable: "Sundry Debtors", advance: "Loans & Advances (Asset)", deposit: "Deposits (Asset)",
  stock: "Stock-in-Hand", investment: "Investments", loan: "Loans (Liability)", payable: "Sundry Creditors", tax: "Duties & Taxes", other_liability: "Current Liabilities", capital: "Capital Account", drawings: "Capital Account" };
const classLabel = (k, c) => (CLASSES[k]?.find((x) => x[0] === c) || [, c])[1];
const RATES = [0, 3, 5, 12, 18, 28, 40];

// Entry types an owner chooses from
const ENTRIES = {
  income: { t: "Money in: sale or income", head: (h) => h.kind === "income", money: "in", gst: true, verb: "Received in" },
  expense: { t: "Money out: expense or purchase", head: (h) => h.kind === "expense", money: "out", gst: true, verb: "Paid from", headLabel: "Expense category", bill: true },
  asset: { t: "Bought an asset", sub: "furniture, equipment, deposit", head: (h) => h.kind === "asset" && !["cash", "bank", "receivable"].includes(h.class), money: "out", gst: true, verb: "Paid from", bill: true },
  capital_in: { t: "Owner put money in", head: (h) => h.class === "capital", money: "in", verb: "Received in" },
  drawings: { t: "Owner took money out", head: (h) => h.class === "drawings", money: "out", verb: "Paid from" },
  loan_in: { t: "Took a loan", head: (h) => h.kind === "liability" && h.class === "loan", money: "in", verb: "Received in" },
  loan_out: { t: "Repaid a loan", head: (h) => h.kind === "liability" && h.class === "loan", money: "out", verb: "Paid from" },
  transfer: { t: "Moved money / settled dues", sub: "customer paid, paid a supplier, cash to bank", head: (h) => ["cash", "bank", "payable"].includes(h.class), money: "any", verb: "From", headLabel: "To" },
  opening: { t: "Opening balance", sub: "what you had when you started using this", head: (h) => !["income", "expense", "equity"].includes(h.kind) && h.class !== "tax", money: "none" },
};
const ENTRY_LABEL = { adjust: "Adjustment", income: "Income", expense: "Expense", asset: "Asset bought", capital_in: "Capital in", drawings: "Drawings", loan_in: "Loan taken", loan_out: "Loan repaid",
  transfer: "Transfer", opening: "Opening balance", salary: "Salary", advance: "Staff advance" };
const SOURCE = { visits: "From visits", salary: "From salary", advance: "From advances", gaming: "From gaming bills", pos: "From POS bills", recurring: "Monthly", cash_count: "Cash count" };
const HAND_DELETE = ["manual", "visits", "salary", "recurring", "cash_count"];

/* ---------- periods (Indian financial year Apr–Mar) ---------- */
const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
function periodRange(p) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth(), fyStart = m >= 3 ? y : y - 1;
  const q0 = Math.floor(((m + 9) % 12) / 3), qStartMonth = (q0 * 3 + 3) % 12, qStartYear = qStartMonth > m ? y - 1 : y;
  switch (p) {
    case "month": return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
    case "lastmonth": return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
    case "quarter": return [iso(new Date(qStartYear, qStartMonth, 1)), iso(new Date(qStartYear, qStartMonth + 3, 0))];
    case "lastfy": return [`${fyStart - 1}-04-01`, `${fyStart}-03-31`];
    case "custom": return [S.from, S.to];
    default: return [`${fyStart}-04-01`, `${fyStart + 1}-03-31`];
  }
}
const PERIODS = [["month", "This month"], ["lastmonth", "Last month"], ["quarter", "This quarter"], ["fy", "This financial year"], ["lastfy", "Last financial year"], ["custom", "Custom dates"]];
const periodText = () => `${fmtDate(S.from)} – ${fmtDate(S.to)}`;

/* ---------- data ---------- */
async function load() {
  [S.from, S.to] = periodRange(S.period);
  if (!S.ready) { if (can()) await q(sb.rpc("acc_setup", { p_business: BID() })).catch(() => {}); S.ready = true; }
  // bring sales from bills up to date + post due monthly entries (once each time Accounts opens)
  if (!S.autoRan) { S.autoRan = true; if (can()) S.autoRes = await q(sb.rpc("acc_auto", { p_business: BID() })).catch(() => null); }
  S.dues = null; S.flow = null;
  const [heads, bal, vouchers, set, rec] = await Promise.all([
    q(sb.from("acc_heads").select("*").eq("business_id", BID()).order("sort").order("name")),
    q(sb.rpc("acc_balances", { p_business: BID(), p_from: S.from, p_to: S.to })),
    q(sb.from("acc_vouchers").select("*").eq("business_id", BID()).gte("vdate", S.from).lte("vdate", S.to).order("vdate", { ascending: false }).order("created_at", { ascending: false }).limit(5000)),
    q(sb.from("acc_settings").select("*").eq("business_id", BID()).maybeSingle()).catch(() => null),
    q(sb.from("acc_recurring").select("*").eq("business_id", BID()).order("created_at")).catch(() => []),
  ]);
  Object.assign(S, { heads, bal, vouchers, set, rec });
}
const H = (id) => S.heads.find((h) => h.id === id);
const sys = (k) => S.heads.find((h) => h.system_key === k);
const money = () => S.heads.filter((h) => h.active && ["cash", "bank"].includes(h.class));
const B = (id) => S.bal.find((b) => b.id === id) || { p_dr: 0, p_cr: 0, c_dr: 0, c_cr: 0, o_dr: 0, o_cr: 0 };
// natural-side amounts
const per = (b) => (["income", "liability", "equity"].includes(b.kind) ? +b.p_cr - +b.p_dr : +b.p_dr - +b.p_cr);
const clo = (b) => (["income", "liability", "equity"].includes(b.kind) ? +b.c_cr - +b.c_dr : +b.c_dr - +b.c_cr);
const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
const r2 = (n) => Math.round(n * 100) / 100;

/* ---------- statements ---------- */
function pnl() {
  const rows = (cls) => S.bal.filter((b) => cls.includes(b.class) && Math.abs(per(b)) >= 0.005).map((b) => ({ id: b.id, name: b.name, v: per(b) }));
  const sales = rows(["sales"]), other = rows(["other_income"]), cogs = rows(["purchase", "direct"]), opex = rows(["operating"]), fin = rows(["finance", "depreciation"]);
  const t = (r) => sum(r, (x) => x.v);
  const revenue = t(sales), gross = revenue - t(cogs), net = gross + t(other) - t(opex) - t(fin);
  return { sales, other, cogs, opex, fin, revenue, gross, net, totalIncome: revenue + t(other), totalExp: t(cogs) + t(opex) + t(fin) };
}
function sheet() {
  const nz = (b) => Math.abs(clo(b)) >= 0.005;
  const assets = S.bal.filter((b) => b.kind === "asset" && nz(b)).map((b) => ({ id: b.id, name: b.name, cls: b.class, v: clo(b) }));
  const taxNet = sum(S.bal.filter((b) => b.class === "tax"), clo);       // + = GST payable, − = GST credit
  const liabs = S.bal.filter((b) => b.kind === "liability" && b.class !== "tax" && nz(b)).map((b) => ({ id: b.id, name: b.name, cls: b.class, v: clo(b) }));
  if (taxNet < -0.005) assets.push({ name: "GST credit to claim", cls: "tax", v: -taxNet, tax: true }); else if (taxNet > 0.005) liabs.push({ name: "GST payable", cls: "tax", v: taxNet, tax: true });
  const capital = sum(S.bal.filter((b) => b.class === "capital"), clo), drawings = -sum(S.bal.filter((b) => b.class === "drawings"), clo);
  const profitToDate = sum(S.bal.filter((b) => b.kind === "income"), clo) - sum(S.bal.filter((b) => b.kind === "expense"), clo);
  const ta = sum(assets, (x) => x.v), tl = sum(liabs, (x) => x.v), te = capital - drawings + profitToDate;
  return { assets, liabs, capital, drawings, profitToDate, ta, tl, te, balanced: Math.abs(ta - tl - te) < 0.01 };
}
function gst() {
  const out = {}, inp = {}, b2b = [];
  for (const v of S.vouchers) {
    if (!(+v.gst > 0)) continue;
    const side = v.entry === "income" ? out : ["expense", "asset"].includes(v.entry) ? inp : null; if (!side) continue;
    const k = `${+v.gst_rate}`; side[k] = side[k] || { rate: +v.gst_rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, n: 0 };
    const r = side[k]; r.taxable += +v.taxable; r.n++;
    if (v.igst) r.igst += +v.gst; else { const h = r2(+v.gst / 2); r.cgst += h; r.sgst += +v.gst - h; }
    if (v.entry === "income" && v.gstin) b2b.push(v);
  }
  const zeroOut = sum(S.vouchers.filter((v) => v.entry === "income" && !(+v.gst > 0)), (v) => +v.taxable);
  const tot = (o) => Object.values(o).reduce((t, r) => ({ taxable: t.taxable + r.taxable, cgst: t.cgst + r.cgst, sgst: t.sgst + r.sgst, igst: t.igst + r.igst }), { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  const O = tot(out), I = tot(inp);
  return { out: Object.values(out).sort((a, b) => a.rate - b.rate), inp: Object.values(inp).sort((a, b) => a.rate - b.rate), O, I, b2b, zeroOut,
    net: { cgst: O.cgst - I.cgst, sgst: O.sgst - I.sgst, igst: O.igst - I.igst, all: O.cgst + O.sgst + O.igst - I.cgst - I.sgst - I.igst } };
}

/* ---------- UI ---------- */
const TABS = [["overview", "Overview"], ["entries", "Entries"], ["dues", "Who owes"], ["cashbook", "Cash book"], ["spend", "Expense report"], ["pnl", "Profit & loss"], ["bs", "Balance sheet"], ["gst", "GST"], ["tb", "Trial balance"], ["auto", "Automatic"], ["heads", "Categories"], ["export", "Export & Tally"]];
const amt = (n, cls = "") => `<td class="num ${cls}" style="text-align:right;white-space:nowrap">${n < 0 ? "−" : ""}${inr2(Math.abs(n))}</td>`;
const link = (id, name) => (id ? `<a href="#accounts" data-ac="ledger" data-id="${id}">${esc(name)}</a>` : esc(name));

function draw() {
  const el = $("#acc-view"); if (!el) return;
  const actions = can() ? `<button class="btn primary" data-ac="new" data-id="income">+ Money in</button><button class="btn primary" data-ac="new" data-id="expense">− Money out</button><button class="btn" data-ac="more">More entries</button>` : "";
  el.innerHTML = A.head("Accounts & GST", "Add what comes in and goes out. Profit & loss, balance sheet and GST reports build themselves, and you can send everything to your CA or Tally.", actions) + `
    <div class="row acc-bar" style="margin-bottom:12px;gap:8px;flex-wrap:wrap">
      <select id="ac-period" aria-label="Period" style="width:auto">${PERIODS.map(([k, l]) => `<option value="${k}" ${S.period === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      ${S.period === "custom" ? `<input type="date" id="ac-from" value="${S.from}" aria-label="From" style="width:auto"><input type="date" id="ac-to" value="${S.to}" aria-label="To" style="width:auto">` : `<span class="muted small">${periodText()}</span>`}
    </div>
    <div class="chips acc-tabs" role="tablist" style="margin-bottom:16px">${TABS.map(([k, l]) => `<button class="chip" role="tab" data-ac="tab" data-id="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join("")}</div>
    <div id="ac-body">${(VIEW[S.tab] || VIEW_EXTRA[S.tab])()}</div>`;
  if (S.tab === "overview") drawFlow().catch(() => {});
}
const VIEW_EXTRA = {};
const VIEW = {
  overview() {
    const P = pnl(), sh = sheet(), cash = sum(S.bal.filter((b) => ["cash", "bank"].includes(b.class)), clo), G = gst();
    const owed = sum(S.bal.filter((b) => b.class === "receivable"), clo), owe = sum(S.bal.filter((b) => b.class === "payable"), clo);
    const exp = S.bal.filter((b) => b.kind === "expense" && per(b) > 0).map((b) => ({ label: b.name, value: per(b) })).sort((a, b) => b.value - a.value).slice(0, 8);
    const recent = S.vouchers.slice(0, 8);
    return `<div class="grid g4">${A.kpi("Income", inr(P.totalIncome), "this period")}${A.kpi("Expenses", inr(P.totalExp), "this period")}
      ${A.kpi(P.net >= 0 ? "Profit" : "Loss", `<span style="color:${P.net >= 0 ? "var(--good)" : "var(--bad)"}">${inr(Math.abs(P.net))}</span>`, P.revenue && Math.abs(P.net) <= P.revenue ? `${Math.round((P.net / P.revenue) * 100)}% margin on sales` : "this period")}
      ${A.kpi("Cash + bank now", inr(cash), `${owed > 0 ? `<a href="#accounts" data-ac="tab" data-id="dues">${inr(owed)} owed to you</a>` : ""}${owed > 0 && owe > 0 ? " · " : ""}${owe > 0 ? `<a href="#accounts" data-ac="tab" data-id="dues">${inr(owe)} you owe</a>` : ""}`)}</div>
      ${autoBanner()}
      <div class="card" style="margin-top:16px"><div class="card-head"><h2>Money in & out</h2><span class="muted small">cash + bank, by month</span><button class="btn sm wa" data-ac="share-sum">Send summary on WhatsApp</button></div><div id="ac-flow"><div class="loading"><span class="spinner"></span></div></div></div>
      <div class="grid g2" style="margin-top:16px">
        <div class="card"><div class="card-head"><h2>Where the money went</h2></div>${exp.length ? hbars(exp, inr) : `<div class="empty">No expenses in this period yet.</div>`}</div>
        <div class="card"><div class="card-head"><h2>GST this period</h2><button class="btn sm ghost" data-ac="tab" data-id="gst">Details</button></div>
          <div class="list"><div class="item"><div class="grow">GST on sales</div><b class="num">${inr2(G.O.cgst + G.O.sgst + G.O.igst)}</b></div>
          <div class="item"><div class="grow">GST paid on purchases (credit)</div><b class="num">${inr2(G.I.cgst + G.I.sgst + G.I.igst)}</b></div>
          <div class="item"><div class="grow"><b>${G.net.all >= 0 ? "To pay" : "Extra credit"}</b></div><b class="num">${inr2(Math.abs(G.net.all))}</b></div></div></div>
      </div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h2>Latest entries</h2><button class="btn sm ghost" data-ac="tab" data-id="entries">See all</button></div>
        ${recent.length ? `<div class="list">${recent.map(vRow).join("")}</div>` : `<div class="empty">Nothing here yet. Start with <b>Money in</b> or <b>Money out</b>, or bring in sales from your logged visits under <i>Entries</i>.</div>`}</div>
      ${!sh.balanced ? `<div class="banner" style="margin-top:16px"><p>The balance sheet is off by ${inr2(sh.ta - sh.tl - sh.te)}. Contact Branditude.</p></div>` : ""}`;
  },
  entries() {
    const qv = S.q.trim().toLowerCase();
    const list = S.vouchers.filter((v) => (S.f === "all" || (S.f === "in" ? v.entry === "income" : S.f === "out" ? ["expense", "asset", "salary", "advance"].includes(v.entry) : S.f === "auto" ? v.source !== "manual" : true))
      && (!qv || [H(v.head_id)?.name, H(v.money_id)?.name, v.party, v.narration, v.invoice_no, ENTRY_LABEL[v.entry]].join(" ").toLowerCase().includes(qv)));
    return `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><input type="search" id="ac-q" placeholder="Search category, party, note" value="${esc(S.q)}" style="flex:1;min-width:200px">
      <select id="ac-f" style="width:auto">${[["all", "All entries"], ["in", "Money in"], ["out", "Money out"], ["auto", "Added automatically"]].map(([k, l]) => `<option value="${k}" ${S.f === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      ${can() ? `${S.set?.sources?.includes("visits") ? "" : `<button class="btn" data-ac="import-visits">Bring in sales from visits</button>`}${A.can("attendance") ? `<button class="btn" data-ac="import-salary">Bring in paid salaries</button>` : ""}` : ""}</div>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Entry</th><th>Category</th><th>Paid / received</th><th style="text-align:right">GST</th><th style="text-align:right">Total</th><th></th></tr></thead><tbody>
      ${list.length ? list.slice(0, 800).map((v) => `<tr><td style="white-space:nowrap">${fmtDate(v.vdate)}<br><span class="muted small">${esc(v.vtype)} #${v.number}</span></td>
        <td>${esc(ENTRY_LABEL[v.entry])}${v.due_date && ["creditors", "debtors"].includes(H(v.money_id)?.system_key) ? `<br><span class="small ${v.due_date < iso(new Date()) ? "bad" : "muted"}">due ${fmtDate(v.due_date)}</span>` : ""}${v.source !== "manual" ? `<br><span class="pill info">${SOURCE[v.source] || v.source}</span>` : ""}${v.party ? `<br><span class="small">${esc(v.party)}</span>` : ""}</td>
        <td>${link(v.head_id, H(v.head_id)?.name || "")}${v.narration ? `<br><span class="muted small">${esc(v.narration)}</span>` : ""}</td><td>${link(v.money_id, H(v.money_id)?.name || (v.entry === "opening" ? "Opening" : ""))}</td>
        ${amt(+v.gst)}${amt(+v.total)}<td style="text-align:right;white-space:nowrap">${v.bill_path ? `<button class="btn sm ghost" data-ac="bill" data-id="${esc(v.bill_path)}" title="View bill">📎</button>` : ""}${can() && ["manual", "recurring"].includes(v.source) ? `<button class="btn sm ghost" data-ac="edit" data-id="${v.id}">Edit</button>` : ""}${can() && HAND_DELETE.includes(v.source) ? `<button class="btn sm ghost danger" data-ac="del" data-id="${v.id}" aria-label="Delete">✕</button>` : ""}</td></tr>`).join("")
        : `<tr><td colspan="7"><div class="empty">No entries match.</div></td></tr>`}</tbody></table></div>`;
  },
  spend() {
    const X = spend(), cols = X.months.length <= 12 ? X.months : X.months.slice(-12), top = X.rows[0];
    const exp = X.rows.filter((r) => !r.asset), assets = X.rows.filter((r) => r.asset);
    const row = (r) => `<tr class="sel-row" data-ac="spend-cat" data-id="${r.id}"><td style="min-width:210px"><b>${esc(r.name)}</b><br><span class="muted small">${r.n} entr${r.n === 1 ? "y" : "ies"} · ${r.bills}/${r.n} with bill</span>
        <div class="bar" style="margin-top:6px;max-width:220px"><i style="width:${X.total ? Math.round((r.total / X.total) * 100) : 0}%"></i></div></td>
      ${cols.map((m) => (r.byMonth[m] ? amt(r.byMonth[m]) : `<td class="muted" style="text-align:right">—</td>`)).join("")}${amt(r.total)}<td class="num" style="text-align:right">${X.total ? Math.round((r.total / X.total) * 100) : 0}%</td></tr>`;
    const missing = X.n - X.bills;
    return `<div class="grid g4" style="margin-bottom:16px">${A.kpi("Spent this period", inr(X.total), `${X.n} entries`)}${A.kpi("Biggest category", top ? esc(top.name) : "—", top ? `${inr(top.total)} · ${Math.round((top.total / X.total) * 100)}%` : "")}
      ${A.kpi("Monthly average", inr(X.total / Math.max(1, X.months.length)), `${X.months.length} month${X.months.length === 1 ? "" : "s"}`)}${A.kpi("Bills attached", `${X.bills}/${X.n}`, missing ? `<button class="btn sm ghost" data-ac="spend-missing" style="padding:0">${missing} without a bill: see them</button>` : "All entries have bills")}</div>
      ${X.rows.length ? `<div class="card"><div class="card-head"><h2>Where the money is going</h2><button class="btn sm" data-ac="csv" data-id="expenses">Download CSV</button></div>
        <p class="small muted" style="margin:-4px 0 10px">Amounts include GST. Tap a category to see each entry and its bill.${X.months.length > 12 ? " Showing the last 12 months in columns; totals cover the whole period." : ""}</p>
        <div class="list spend-m">${X.rows.map((r) => `<div class="item sel-row" data-ac="spend-cat" data-id="${r.id}"><div class="grow"><b>${esc(r.name)}</b><span class="muted small">${r.asset ? "Asset · " : ""}${r.n} entr${r.n === 1 ? "y" : "ies"} · ${r.bills}/${r.n} with bill</span><div class="bar" style="margin-top:6px"><i style="width:${X.total ? Math.round((r.total / X.total) * 100) : 0}%"></i></div></div><div style="text-align:right"><b class="num">${inr(r.total)}</b><br><span class="muted small">${X.total ? Math.round((r.total / X.total) * 100) : 0}%</span></div></div>`).join("")}</div>
        <div class="table-wrap spend-t"><table><thead><tr><th>Category</th>${cols.map((m) => `<th style="text-align:right">${monthLabel(m)}</th>`).join("")}<th style="text-align:right">Total</th><th style="text-align:right">Share</th></tr></thead><tbody>
        ${exp.map(row).join("")}${assets.length ? `<tr class="sec"><td colspan="${cols.length + 3}"><b>Assets bought</b></td></tr>${assets.map(row).join("")}` : ""}
        <tr class="tot"><td><b>Total</b></td>${cols.map((m) => amt(sum(X.rows, (r) => r.byMonth[m] || 0))).join("")}${amt(X.total)}<td></td></tr></tbody></table></div></div>`
      : `<div class="card empty">No expenses in this period yet. Use <b>Money out</b> to add one, with its bill.</div>`}`;
  },
  pnl() {
    const P = pnl(), sec = (title, rows) => rows.length ? `<tr class="sec"><td colspan="2"><b>${title}</b></td></tr>${rows.map((r) => `<tr><td style="padding-left:18px">${link(r.id, r.name)}</td>${amt(r.v)}</tr>`).join("")}` : "";
    return `<div class="card statement"><div class="card-head"><h2>Profit & loss · ${periodText()}</h2><button class="btn sm" data-ac="csv" data-id="pnl">Download CSV</button></div>
      <table>${sec("Sales", P.sales)}<tr class="tot"><td>Total sales</td>${amt(P.revenue)}</tr>
      ${sec("Less: stock, raw material & direct costs", P.cogs)}<tr class="tot"><td>Gross profit</td>${amt(P.gross)}</tr>
      ${sec("Add: other income", P.other)}${sec("Less: running expenses", P.opex)}${sec("Less: interest, bank charges & depreciation", P.fin)}
      <tr class="grand"><td>${P.net >= 0 ? "Net profit" : "Net loss"}</td>${amt(P.net)}</tr></table>
      <p class="small muted" style="margin-top:12px">Stock bought is counted as an expense when bought. If you keep a lot of unsold stock, ask your CA to adjust for closing stock at year end.</p></div>`;
  },
  bs() {
    const sh = sheet(), grp = (rows, kind) => Object.entries(rows.reduce((g, r) => ((g[r.cls] = g[r.cls] || []).push(r), g), {}))
      .map(([c, rs]) => `<tr class="sec"><td colspan="2"><b>${c === "tax" ? "GST" : esc(classLabel(kind, c))}</b></td></tr>${rs.map((r) => `<tr><td style="padding-left:18px">${link(r.id, r.name)}</td>${amt(r.v)}</tr>`).join("")}`).join("");
    return `<div class="card statement"><div class="card-head"><h2>Balance sheet · as on ${fmtDate(S.to)}</h2>${sh.balanced ? `<span class="pill good">✓ Balanced</span>` : `<span class="pill bad">Not balanced</span>`}<button class="btn sm" data-ac="csv" data-id="bs">Download CSV</button></div>
      <div class="grid g2"><table><tr class="head"><td colspan="2"><b>What the business owns</b></td></tr>${grp(sh.assets, "asset") || `<tr><td class="muted">Nothing yet</td><td></td></tr>`}<tr class="grand"><td>Total assets</td>${amt(sh.ta)}</tr></table>
      <table><tr class="head"><td colspan="2"><b>What the business owes</b></td></tr>${grp(sh.liabs, "liability") || `<tr><td class="muted">Nothing owed</td><td></td></tr>`}<tr class="tot"><td>Total owed</td>${amt(sh.tl)}</tr>
        <tr class="head"><td colspan="2"><b>Owner's equity</b></td></tr><tr><td style="padding-left:18px">Capital put in</td>${amt(sh.capital)}</tr><tr><td style="padding-left:18px">Less: taken out</td>${amt(-sh.drawings)}</tr>
        <tr><td style="padding-left:18px">Profit kept in the business (to date)</td>${amt(sh.profitToDate)}</tr><tr class="tot"><td>Total equity</td>${amt(sh.te)}</tr>
        <tr class="grand"><td>Total owed + equity</td>${amt(sh.tl + sh.te)}</tr></table></div></div>`;
  },
  gst() {
    const G = gst(), t = (rows, T) => `<table><thead><tr><th>Rate</th><th style="text-align:right">Taxable value</th><th style="text-align:right">CGST</th><th style="text-align:right">SGST</th><th style="text-align:right">IGST</th><th style="text-align:right">Total GST</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${r.rate}% <span class="muted small">(${r.n})</span></td>${amt(r.taxable)}${amt(r.cgst)}${amt(r.sgst)}${amt(r.igst)}${amt(r.cgst + r.sgst + r.igst)}</tr>`).join("") || `<tr><td colspan="6" class="muted">None in this period</td></tr>`}
      <tr class="tot"><td>Total</td>${amt(T.taxable)}${amt(T.cgst)}${amt(T.sgst)}${amt(T.igst)}${amt(T.cgst + T.sgst + T.igst)}</tr></tbody></table>`;
    return `<div class="grid g4" style="margin-bottom:16px">${A.kpi("GST on sales", inr2(G.O.cgst + G.O.sgst + G.O.igst), inr(G.O.taxable) + " taxable")}${A.kpi("Input credit", inr2(G.I.cgst + G.I.sgst + G.I.igst), inr(G.I.taxable) + " taxable")}
      ${A.kpi(G.net.all >= 0 ? "GST to pay" : "Credit carried forward", inr2(Math.abs(G.net.all)), `CGST ${inr2(G.net.cgst)} · SGST ${inr2(G.net.sgst)} · IGST ${inr2(G.net.igst)}`)}${A.kpi("Sales without GST", inr(G.zeroOut), "exempt / nil-rated / not registered")}</div>
      <div class="card"><div class="card-head"><h2>Outward supplies: sales (GSTR-1, GSTR-3B 3.1)</h2><button class="btn sm" data-ac="csv" data-id="gst">Download CSV</button></div><div class="table-wrap">${t(G.out, G.O)}</div></div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h2>Input tax credit: purchases & expenses (GSTR-3B 4)</h2></div><div class="table-wrap">${t(G.inp, G.I)}</div>
        <p class="small muted" style="margin-top:8px">Claim credit only for bills that show in your GSTR-2B. Credit on some items (like food and personal use) isn't allowed.</p></div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h2>B2B sales with GSTIN (GSTR-1 table 4)</h2><button class="btn sm" data-ac="csv" data-id="b2b">Download CSV</button></div>
        ${G.b2b.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Invoice</th><th>Customer</th><th>GSTIN</th><th>Rate</th><th style="text-align:right">Taxable</th><th style="text-align:right">GST</th></tr></thead><tbody>
        ${G.b2b.map((v) => `<tr><td>${fmtDate(v.vdate)}</td><td>${esc(v.invoice_no || "#" + v.number)}</td><td>${esc(v.party)}</td><td class="num">${esc(v.gstin)}</td><td>${+v.gst_rate}%${v.igst ? " IGST" : ""}</td>${amt(+v.taxable)}${amt(+v.gst)}</tr>`).join("")}</tbody></table></div>` : `<div class="empty">No sales with a customer GSTIN in this period.</div>`}</div>
      <p class="small muted" style="margin-top:12px">A summary to help you or your CA file returns. Check it against your sales and purchase bills before filing.</p>`;
  },
  tb() {
    const rows = S.bal.filter((b) => Math.abs(+b.c_dr - +b.c_cr) >= 0.005).map((b) => { const d = +b.c_dr - +b.c_cr; return { ...b, dr: d > 0 ? d : 0, cr: d < 0 ? -d : 0 }; });
    const dr = sum(rows, (r) => r.dr), cr = sum(rows, (r) => r.cr);
    return `<div class="card statement"><div class="card-head"><h2>Trial balance · as on ${fmtDate(S.to)}</h2>${Math.abs(dr - cr) < 0.01 ? `<span class="pill good">✓ Totals match</span>` : ""}<button class="btn sm" data-ac="csv" data-id="tb">Download CSV</button></div>
      <div class="table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>Tally group</th><th style="text-align:right">Debit</th><th style="text-align:right">Credit</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${link(r.id, r.name)}</td><td class="small">${KIND[r.kind]}</td><td class="small muted">${TALLY[r.class]}</td>${r.dr ? amt(r.dr) : "<td></td>"}${r.cr ? amt(r.cr) : "<td></td>"}</tr>`).join("") || `<tr><td colspan="5" class="muted">No entries yet</td></tr>`}
      <tr class="grand"><td colspan="3">Total</td>${amt(dr)}${amt(cr)}</tr></tbody></table></div></div>`;
  },
  heads() {
    return `<p class="muted" style="margin-bottom:12px">Every entry goes into a category. The type of each category decides where it shows: in profit & loss (income and expenses) or in the balance sheet (assets, loans, capital). Add your own, like <i>Swiggy commission</i> or <i>Generator diesel</i>.</p>
      ${can() && isAdmin() ? `<button class="btn primary" data-ac="head-new" style="margin-bottom:14px">+ Add a category</button>` : `<p class="note" style="margin-bottom:14px">Only the owner or an admin can add or change categories.</p>`}
      ${Object.keys(KIND).map((k) => { const hs = S.heads.filter((h) => h.kind === k); return `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>${KIND[k]}</h2></div><div class="list">
        ${hs.map((h) => `<div class="item"><div class="grow"><b>${esc(h.name)}</b>${h.active ? "" : ' <span class="pill">Hidden</span>'}<span class="muted small">${esc(classLabel(k, h.class))}${+h.gst_rate ? ` · usual GST ${+h.gst_rate}%` : ""} · Tally: ${TALLY[h.class]}</span></div>
          <span class="num small">${inr(clo(B(h.id)))}</span>${can() && isAdmin() && h.class !== "tax" ? `<button class="btn sm ghost" data-ac="head-edit" data-id="${h.id}">Edit</button>` : ""}</div>`).join("")}</div></div>`; }).join("")}`;
  },
  export() {
    return `<div class="grid g2">
      <div class="card"><div class="card-head"><h2>Tally Prime / Tally ERP 9</h2></div>
        <p class="small">Two files for ${periodText()}. In Tally, open your company, then <b>Import → Masters</b> and pick the masters file, then <b>Import → Transactions</b> and pick the vouchers file.</p>
        <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn primary" data-ac="tally" data-id="masters">1. Download masters (ledgers)</button><button class="btn primary" data-ac="tally" data-id="vouchers">2. Download vouchers</button></div>
        <p class="small muted" style="margin-top:10px">Ledgers are created under Tally's standard groups (Sales Accounts, Indirect Expenses, Sundry Creditors, Duties & Taxes…). GST is split into CGST, SGST and IGST ledgers. Import into a test company first if you already have ledgers with the same names.</p></div>
      <div class="card"><div class="card-head"><h2>Excel / CSV for your CA</h2></div><div class="list">
        ${[["daybook", "Day book: every entry with its debit and credit lines"], ["expenses", "Expense report by category and month"], ["pnl", "Profit & loss"], ["bs", "Balance sheet"], ["tb", "Trial balance"], ["gst", "GST summary by rate"], ["b2b", "B2B sales with GSTIN"]]
          .map(([k, l]) => `<div class="item"><div class="grow">${l}</div><button class="btn sm" data-ac="csv" data-id="${k}">Download</button></div>`).join("")}</div></div></div>`;
  },
};
const vRow = (v) => `<div class="item"><div class="grow"><b>${esc(H(v.head_id)?.name || ENTRY_LABEL[v.entry])}</b><span class="muted small">${fmtDate(v.vdate)} · ${esc(ENTRY_LABEL[v.entry])}${v.party ? " · " + esc(v.party) : ""}${v.source !== "manual" ? " · " + (SOURCE[v.source] || "") : ""}</span></div>
  <b class="num" style="color:${v.entry === "income" ? "var(--good)" : "inherit"}">${v.entry === "income" ? "+" : ""}${inr2(+v.total)}</b></div>`;

/* ---------- entry form ---------- */
function entryForm(entry, v = null) {
  const E = ENTRIES[entry]; if (!E) return;
  const heads = S.heads.filter((h) => h.active && E.head(h)), mo = money();
  const moneyOpts = E.money === "in" ? [...mo, ...(entry === "income" ? [sys("debtors")] : [])] : E.money === "out" ? [...mo, ...(["expense", "asset"].includes(entry) ? [sys("creditors")] : [])]
    : S.heads.filter((h) => h.active && ["cash", "bank", "receivable", "payable"].includes(h.class));
  const label = (h) => h.system_key === "debtors" ? "Not received yet (customer owes you)" : h.system_key === "creditors" ? "Not paid yet (you owe the supplier)" : h.name;
  const group = (hs) => Object.entries(hs.reduce((g, h) => ((g[h.class] = g[h.class] || []).push(h), g), {})).map(([c, list]) => `<optgroup label="${esc(classLabel(list[0].kind, c))}">${list.map((h) => `<option value="${h.id}" ${v?.head_id === h.id ? "selected" : ""}>${esc(h.name)}</option>`).join("")}</optgroup>`).join("");
  const today = iso(new Date());
  const m = openModal(`<div class="modal-head"><h2>${v ? "Edit entry" : esc(E.t)}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="ae-f"><div class="fields">
      <div class="field"><label for="ae-date">Date</label><input id="ae-date" type="date" required value="${v?.vdate || (today > S.to ? S.to : today)}"></div>
      <div class="field"><label for="ae-head">${E.headLabel || (entry === "opening" ? "Account" : "Category")}</label><select id="ae-head" required>${group(heads)}${entry !== "opening" && entry !== "transfer" && isAdmin() ? `<option value="__new">+ New category…</option>` : ""}</select>${!isAdmin() && entry === "expense" ? `<span class="small muted">The owner or an admin adds categories.</span>` : ""}</div>
      <div class="field"><label for="ae-amt">${E.gst ? "Amount" : "Amount ₹"}</label><input id="ae-amt" type="number" min="0.01" step="0.01" required inputmode="decimal" value="${v ? (+v.taxable).toFixed(2) : ""}"></div>
      ${E.money !== "none" ? `<div class="field"><label for="ae-money">${E.verb}</label><select id="ae-money" required>${moneyOpts.filter(Boolean).map((h) => `<option value="${h.id}" ${v?.money_id === h.id ? "selected" : ""}>${esc(label(h))}</option>`).join("")}</select></div>` : ""}
      ${E.gst ? `<div class="field"><label for="ae-rate">GST rate</label><select id="ae-rate">${RATES.map((r) => `<option value="${r}" ${+(v?.gst_rate ?? 0) === r ? "selected" : ""}>${r ? r + "%" : "No GST"}</option>`).join("")}</select></div>
        <div class="field" id="ae-gstopts"><label>&nbsp;</label><label class="check" style="margin:0"><input type="checkbox" id="ae-incl" ${v ? "" : "checked"}> Amount includes GST</label><label class="check" style="margin:0"><input type="checkbox" id="ae-igst" ${v?.igst ? "checked" : ""}> Other state (IGST)</label></div>` : ""}
      <div class="field ae-credit" hidden><label for="ae-due">Pay by <span class="muted">(optional)</span></label><input id="ae-due" type="date" value="${v?.due_date || ""}"></div>
      <div class="field ae-credit" hidden><label for="ae-phone">Their mobile <span class="muted">(for reminders)</span></label><input id="ae-phone" type="tel" inputmode="tel" value="${esc(v?.party_phone || "")}" placeholder="98765 43210"></div>
      ${entry !== "opening" ? `<div class="field"><label for="ae-party">${entry === "income" ? "Customer" : entry === "transfer" ? "Who (optional)" : "Paid to / supplier"} <span class="muted">(optional)</span></label><input id="ae-party" value="${esc(v?.party || "")}"></div>` : ""}
      ${E.gst ? `<div class="field ae-g"><label for="ae-gstin">Their GSTIN <span class="muted">(optional)</span></label><input id="ae-gstin" maxlength="15" style="text-transform:uppercase" value="${esc(v?.gstin || "")}"></div>
        <div class="field ae-g"><label for="ae-inv">Bill / invoice no. <span class="muted">(optional)</span></label><input id="ae-inv" value="${esc(v?.invoice_no || "")}"></div>` : ""}
      <div class="field" style="grid-column:1/-1"><label for="ae-note">Note <span class="muted">(optional)</span></label><input id="ae-note" value="${esc(v?.narration || "")}"></div>
      ${E.bill ? `<div class="field" style="grid-column:1/-1"><label for="ae-bill">Bill <span class="muted">(optional: photo or PDF, up to 5 MB)</span></label>
        ${v?.bill_path ? `<div class="row" style="gap:8px;margin-bottom:6px"><button type="button" class="btn sm" data-ac="bill" data-id="${esc(v.bill_path)}">📎 View current bill</button><label class="check" style="margin:0"><input type="checkbox" id="ae-bill-rm"> Remove it</label></div>` : ""}
        <div class="row" style="gap:8px;flex-wrap:nowrap"><input id="ae-bill" type="file" accept="image/*,application/pdf" style="flex:1"><button type="button" class="btn sm" id="ae-read" hidden>✨ Fill from bill</button></div>
        <span class="small muted" id="ae-readmsg"></span></div>` : ""}
      ${!v && ["expense", "income"].includes(entry) ? `<div class="field" style="grid-column:1/-1"><label class="check" style="margin:0"><input type="checkbox" id="ae-rep"> Repeat every month on this date <span class="muted">(rent, salary of a vendor, internet…)</span></label></div>` : ""}
    </div>
    <div id="ae-sum" class="note" style="margin-top:12px"></div><p class="err" id="ae-err"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${v ? "Save changes" : "Save entry"}</button></div></form>`, { wide: true });
  const g = (id) => m.querySelector(id);
  const calc = () => {
    const raw = +g("#ae-amt").value || 0, rate = E.gst ? +g("#ae-rate").value : 0, incl = E.gst && g("#ae-incl")?.checked;
    const taxable = rate && incl ? r2(raw / (1 + rate / 100)) : raw, tax = rate ? r2(taxable * rate / 100) : 0;
    if (E.gst) { g("#ae-gstopts").style.display = rate ? "" : "none"; m.querySelectorAll(".ae-g").forEach((x) => (x.style.display = rate ? "" : "none")); }
    const ig = E.gst && g("#ae-igst")?.checked;
    g("#ae-sum").innerHTML = raw ? (rate ? `Value ${inr2(taxable)} + GST ${inr2(tax)} ${ig ? "(IGST)" : `(CGST ${inr2(r2(tax / 2))} + SGST ${inr2(tax - r2(tax / 2))})`} = <b>${inr2(taxable + tax)}</b>` : `Total <b>${inr2(raw)}</b>`) : "Enter the amount.";
    return { taxable, rate };
  };
  const setRateFromHead = () => { const h = H(g("#ae-head").value); if (E.gst && h && !v) g("#ae-rate").value = String(+h.gst_rate || 0); calc(); };
  m.addEventListener("input", calc); m.addEventListener("change", (e) => { if (e.target.id === "ae-head") { if (e.target.value === "__new") return headForm(null, ENTRIES[entry], (id) => { entryForm(entry); const sel = $("#ae-head"); if (sel && id) { sel.value = id; sel.dispatchEvent(new Event("change", { bubbles: true })); } }); setRateFromHead(); } else calc(); });
  setRateFromHead();
  const credit = () => { const k = H(g("#ae-money")?.value)?.system_key; m.querySelectorAll(".ae-credit").forEach((x) => (x.hidden = !["debtors", "creditors"].includes(k))); };
  g("#ae-money")?.addEventListener("change", credit); credit();
  let pre = null; // bill uploaded early for reading: { file, path }
  const fileIn = g("#ae-bill"), readBtn = g("#ae-read");
  if (fileIn) fileIn.onchange = () => { readBtn.hidden = !fileIn.files?.[0]; g("#ae-readmsg").textContent = ""; };
  if (readBtn) readBtn.onclick = async () => {
    const f = fileIn.files?.[0]; if (!f) return; readBtn.disabled = true; g("#ae-readmsg").textContent = "Reading the bill…";
    try {
      if (!pre || pre.file !== f) pre = { file: f, path: await uploadBill(f) };
      const r = await readBill(pre.path, heads.map((h) => h.name));
      if (r.date) g("#ae-date").value = r.date;
      if (r.total) { g("#ae-amt").value = r.total.toFixed(2); if (g("#ae-incl")) g("#ae-incl").checked = true; }
      if (g("#ae-rate")) g("#ae-rate").value = String(r.gst_rate || 0);
      if (g("#ae-igst")) g("#ae-igst").checked = !!r.igst;
      const hd = heads.find((h) => h.name === r.category); if (hd) g("#ae-head").value = hd.id;
      if (r.supplier && g("#ae-party")) g("#ae-party").value = r.supplier;
      if (r.gstin && g("#ae-gstin")) g("#ae-gstin").value = r.gstin;
      if (r.bill_no && g("#ae-inv")) g("#ae-inv").value = r.bill_no;
      if (r.items && !g("#ae-note").value) g("#ae-note").value = r.items;
      calc(); g("#ae-readmsg").innerHTML = `✓ Filled from the bill${r.total ? `: <b>${inr2(r.total)}</b>` : ""}. Check the details before saving.`;
    } catch (err) { g("#ae-readmsg").textContent = err.message; }
    readBtn.disabled = false;
  };
  g("#ae-f").onsubmit = async (e) => {
    e.preventDefault(); const btn = m.querySelector("button.primary"); btn.disabled = true; const { taxable, rate } = calc();
    let uploaded = null;
    try {
      const file = g("#ae-bill")?.files?.[0], rm = g("#ae-bill-rm")?.checked;
      if (file && pre?.file === file) uploaded = pre.path;
      else if (file) { btn.textContent = "Uploading bill…"; uploaded = await uploadBill(file); }
      const billPart = uploaded ? { bill_path: uploaded } : rm ? { bill_path: null } : {};
      await q(sb.rpc("acc_post", { p_business: BID(), p: { ...billPart, id: v?.id || null, entry, date: g("#ae-date").value, head_id: g("#ae-head").value, money_id: g("#ae-money")?.value || null, amount: taxable,
        gst_rate: rate, igst: !!(E.gst && g("#ae-igst")?.checked), party: g("#ae-party")?.value.trim() || "", gstin: g("#ae-gstin")?.value.trim() || "", invoice_no: g("#ae-inv")?.value.trim() || "", narration: g("#ae-note").value.trim(),
        ...(g(".ae-credit") && !g(".ae-credit").hidden ? { due_date: g("#ae-due").value || null, party_phone: g("#ae-phone").value.trim() } : {}) } }));
      if (g("#ae-rep")?.checked) { const d0 = new Date(g("#ae-date").value + "T00:00:00"), nx = new Date(d0.getFullYear(), d0.getMonth() + 1, Math.min(d0.getDate(), 28));
        await q(sb.rpc("acc_recurring_save", { p_business: BID(), p: { name: g("#ae-note").value.trim() || H(g("#ae-head").value)?.name, entry, head_id: g("#ae-head").value, money_id: g("#ae-money").value,
          amount: r2(taxable + (rate ? r2(taxable * rate / 100) : 0)), gst_rate: rate, party: g("#ae-party")?.value.trim() || "", day: d0.getDate(), starts: iso(nx) } })); }
      pre = null; if (v?.bill_path && (uploaded || rm)) sb.storage.from("bills").remove([v.bill_path]).catch?.(() => {});
      closeModal(); toast(v ? "Entry updated" : uploaded ? "Saved with bill" : "Saved"); await refresh();
    } catch (err) { if (uploaded && pre?.path !== uploaded) sb.storage.from("bills").remove([uploaded]).catch?.(() => {}); g("#ae-err").textContent = err.message; btn.disabled = false; btn.textContent = v ? "Save changes" : "Save entry"; }
  };
}
function moreMenu() {
  openModal(`<div class="modal-head"><h2>Add an entry</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="list">${Object.entries(ENTRIES).map(([k, E]) => `<button class="item" data-ac="new" data-id="${k}" style="text-align:left;width:100%;background:none;border-left:0;border-right:0;cursor:pointer"><div class="grow"><b>${esc(E.t)}</b>${E.sub ? `<span class="muted small">${esc(E.sub)}</span>` : ""}</div><span aria-hidden="true">›</span></button>`).join("")}</div>`);
}
function headForm(h, E = null, after = null) {
  const kinds = E ? Object.keys(KIND).filter((k) => S.heads.some((x) => x.kind === k && E.head(x))) : Object.keys(KIND);
  const kind0 = h?.kind || kinds[0], used = h && S.bal.some((b) => b.id === h.id && (+b.c_dr || +b.c_cr));
  const m = openModal(`<div class="modal-head"><h2>${h ? "Edit category" : "New category"}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="ah-f"><div class="fields">
      <div class="field" style="grid-column:1/-1"><label for="ah-name">Name</label><input id="ah-name" required maxlength="80" value="${esc(h?.name || "")}" placeholder="e.g. Swiggy commission"></div>
      <div class="field"><label for="ah-kind">It is</label><select id="ah-kind" ${h?.system_key || used ? "disabled" : ""}>${kinds.map((k) => `<option value="${k}" ${kind0 === k ? "selected" : ""}>${KIND[k]}</option>`).join("")}</select></div>
      <div class="field"><label for="ah-class">Type</label><select id="ah-class" ${h?.system_key || used ? "disabled" : ""}></select></div>
      <div class="field"><label for="ah-rate">Usual GST rate</label><select id="ah-rate">${RATES.map((r) => `<option value="${r}" ${+(h?.gst_rate || 0) === r ? "selected" : ""}>${r ? r + "%" : "No GST"}</option>`).join("")}</select></div>
      ${h ? `<div class="field"><label>&nbsp;</label><label class="check" style="margin:0"><input type="checkbox" id="ah-active" ${h.active ? "checked" : ""}> Show in lists</label></div>` : ""}
    </div><p class="small muted" id="ah-tally" style="margin-top:8px"></p><p class="err" id="ah-err"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`);
  const fill = () => { const k = m.querySelector("#ah-kind").value, cur = h?.class; m.querySelector("#ah-class").innerHTML = CLASSES[k].filter(([c]) => !E || S.heads.some((x) => x.class === c && E.head(x)) || !h).map(([c, l]) => `<option value="${c}" ${cur === c ? "selected" : ""}>${esc(l)}</option>`).join(""); tally(); };
  const tally = () => (m.querySelector("#ah-tally").textContent = "Tally group: " + TALLY[m.querySelector("#ah-class").value]);
  m.querySelector("#ah-kind").onchange = fill; m.querySelector("#ah-class").onchange = tally; fill();
  m.querySelector("#ah-f").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const id = await q(sb.rpc("acc_head_save", { p_business: BID(), p: { id: h?.id || null, name: m.querySelector("#ah-name").value.trim(), kind: m.querySelector("#ah-kind").value, class: m.querySelector("#ah-class").value,
        gst_rate: +m.querySelector("#ah-rate").value, active: h ? m.querySelector("#ah-active").checked : true } }));
      closeModal(); toast("Category saved"); await refresh(false); if (after) after(id); else draw();
    } catch (err) { m.querySelector("#ah-err").textContent = err.message; }
  };
}

/* ---------- bills ---------- */
async function shrinkImage(file) {
  if (!file.type.startsWith("image/") || file.size < 1.5e6) return file;
  const img = await createImageBitmap(file).catch(() => null); if (!img) return file;
  const k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((res) => c.toBlob((b) => res(b ? new File([b], "bill.jpg", { type: "image/jpeg" }) : file), "image/jpeg", 0.82));
}
async function uploadBill(file0) {
  if (!/^image\/|^application\/pdf$/.test(file0.type)) throw new Error("The bill must be a photo or a PDF");
  const file = await shrinkImage(file0);
  if (file.size > 5 * 1024 * 1024) throw new Error("The bill is bigger than 5 MB. Take a photo instead, or make the PDF smaller.");
  const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${BID()}/${iso(new Date()).slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from("bills").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error("Couldn't upload the bill: " + error.message);
  return path;
}
async function openBill(path) {
  const w = window.open("", "_blank");
  const { data, error } = await sb.storage.from("bills").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) { w?.close(); throw new Error("Couldn't open the bill" + (error ? ": " + error.message : "")); }
  if (w) w.location.href = data.signedUrl; else location.href = data.signedUrl;
}

async function readBill(path, categories) {
  const { data, error } = await sb.functions.invoke("bill-read", { body: { business_id: BID(), path, categories } });
  if (error) { let j = null; try { j = await error.context.json(); } catch {} throw new Error(j?.error || "Couldn't read this bill. Fill the details by hand."); }
  return data;
}

/* ---------- expense report: where the money goes ---------- */
const monthLabel = (m) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
const SPEND_ENTRIES = ["expense", "salary", "asset"];
function spend() {
  const last = [S.to.slice(0, 7), iso(new Date()).slice(0, 7)].sort()[0], months = [];   // stop at this month: no empty future columns
  for (let d = new Date(S.from.slice(0, 7) + "-01T00:00:00"); iso(d).slice(0, 7) <= last; d.setMonth(d.getMonth() + 1)) months.push(iso(d).slice(0, 7));
  if (!months.length) months.push(S.from.slice(0, 7));
  const by = {};
  for (const v of S.vouchers) {
    if (!SPEND_ENTRIES.includes(v.entry)) continue;
    const h = H(v.head_id); if (!h) continue;
    const r = (by[h.id] = by[h.id] || { id: h.id, name: h.name, type: v.entry === "asset" ? "Asset bought" : classLabel("expense", h.class).split(" (")[0], asset: v.entry === "asset", total: 0, n: 0, bills: 0, byMonth: {} });
    const amtV = +v.total, m = v.vdate.slice(0, 7);
    r.total += amtV; r.n++; if (v.bill_path) r.bills++; r.byMonth[m] = r2((r.byMonth[m] || 0) + amtV);
  }
  const rows = Object.values(by).sort((a, b) => b.total - a.total);
  return { months, rows, total: sum(rows, (r) => r.total), n: sum(rows, (r) => r.n), bills: sum(rows, (r) => r.bills) };
}
// headId = null lists every expense that has no bill yet
function spendDetail(headId) {
  const h = headId ? H(headId) : null; if (headId && !h) return;
  const list = S.vouchers.filter((v) => SPEND_ENTRIES.includes(v.entry) && (headId ? v.head_id === headId : !v.bill_path));
  openModal(`<div class="modal-head"><h2>${h ? esc(h.name) : "Expenses without a bill"}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small">${periodText()} · ${list.length} entr${list.length === 1 ? "y" : "ies"} · ${inr2(sum(list, (v) => +v.total))}</p>
    <div class="table-wrap" style="margin-top:10px"><table style="min-width:0"><thead><tr><th>Date</th><th>Paid to / note</th><th style="text-align:right">Amount</th><th>Bill</th></tr></thead><tbody>
    ${list.map((v) => `<tr><td style="white-space:nowrap">${fmtDate(v.vdate)}</td><td>${h ? "" : `<b>${esc(H(v.head_id)?.name || "")}</b><br>`}${esc(v.party || "—")}${v.narration ? `<br><span class="muted small">${esc(v.narration)}</span>` : ""}${v.invoice_no ? `<br><span class="muted small">Bill no. ${esc(v.invoice_no)}</span>` : ""}</td>${amt(+v.total)}
      <td>${v.bill_path ? `<button class="btn sm" data-ac="bill" data-id="${esc(v.bill_path)}">📎 View</button>` : can() && v.source === "manual" ? `<button class="btn sm ghost" data-ac="edit" data-id="${v.id}">Add bill</button>` : `<span class="muted small">—</span>`}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Nothing here</td></tr>`}
    </tbody></table></div>`, { wide: true });
}

/* ---------- ledger for one account ---------- */
async function ledger(id) {
  const h = H(id); if (!h) return;
  const lines = await q(sb.from("acc_lines").select("voucher_id,vdate,dr,cr").eq("head_id", id).gte("vdate", S.from).lte("vdate", S.to).order("vdate"));
  const b = B(id), natural = ["income", "liability", "equity"].includes(h.kind) ? -1 : 1;
  const bs = ["asset", "liability", "equity"].includes(h.kind);
  let run = bs ? natural * (+b.o_dr - +b.o_cr) : 0;
  const vs = Object.fromEntries(S.vouchers.map((v) => [v.id, v]));
  openModal(`<div class="modal-head"><h2>${esc(h.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small">${esc(KIND[h.kind])} · ${esc(classLabel(h.kind, h.class))} · ${periodText()}</p>
    <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Date</th><th>Entry</th><th style="text-align:right">Debit</th><th style="text-align:right">Credit</th><th style="text-align:right">Balance</th></tr></thead><tbody>
    ${["asset", "liability", "equity"].includes(h.kind) ? `<tr><td colspan="4">Opening balance</td>${amt(run)}</tr>` : ""}
    ${lines.map((l) => { run += natural * (+l.dr - +l.cr); const v = vs[l.voucher_id]; return `<tr><td>${fmtDate(l.vdate)}</td><td class="small">${esc(v ? ENTRY_LABEL[v.entry] + (v.party ? " · " + v.party : "") + (v.narration ? " · " + v.narration : "") : "")}</td>${+l.dr ? amt(+l.dr) : "<td></td>"}${+l.cr ? amt(+l.cr) : "<td></td>"}${amt(run)}</tr>`; }).join("") || `<tr><td colspan="5" class="muted">No entries in this period</td></tr>`}
    </tbody></table></div>`, { wide: true });
}

/* ---------- imports ---------- */
function importVisits() {
  const mo = money();
  const m = openModal(`<div class="modal-head"><h2>Bring in sales from visits</h2><button class="btn ghost" data-close>Close</button></div>
    <p>Adds one sales entry per day from the bills you logged (${periodText()}). Running it again updates those days, so nothing is counted twice.</p>
    <div class="fields" style="margin-top:12px"><div class="field"><label for="iv-money">Money received in</label><select id="iv-money">${mo.map((h) => `<option value="${h.id}">${esc(h.name)}</option>`).join("")}</select></div>
      <div class="field"><label for="iv-rate">GST on your sales</label><select id="iv-rate">${RATES.map((r) => `<option value="${r}" ${r === 5 ? "selected" : ""}>${r ? r + "%" : "No GST / not registered"}</option>`).join("")}</select></div>
      <div class="field" style="grid-column:1/-1"><label class="check"><input type="checkbox" id="iv-incl" checked> Bill amounts already include GST</label></div></div>
    <p class="err" id="iv-err"></p><div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="iv-go">Bring in sales</button></div>`);
  m.querySelector("#iv-go").onclick = async () => {
    try { const n = await q(sb.rpc("acc_import_visits", { p_business: BID(), p_from: S.from, p_to: S.to, p_money: m.querySelector("#iv-money").value, p_gst_rate: +m.querySelector("#iv-rate").value, p_inclusive: m.querySelector("#iv-incl").checked }));
      closeModal(); toast(n ? `Added sales for ${n} day${n === 1 ? "" : "s"}` : "No logged bills in this period"); await refresh(); }
    catch (err) { m.querySelector("#iv-err").textContent = err.message; }
  };
}
function importSalary() {
  const mo = money();
  const m = openModal(`<div class="modal-head"><h2>Bring in paid salaries</h2><button class="btn ghost" data-close>Close</button></div>
    <p>Adds each salary marked as paid (${periodText()}) as a salary expense. Advance cuts reduce the staff advance instead of being counted twice.</p>
    <div class="field" style="margin-top:12px"><label for="is-money">Paid from</label><select id="is-money">${mo.map((h) => `<option value="${h.id}" ${h.class === "bank" ? "selected" : ""}>${esc(h.name)}</option>`).join("")}</select></div>
    <p class="err" id="is-err"></p><div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="is-go">Bring in salaries</button></div>`);
  m.querySelector("#is-go").onclick = async () => {
    try { const n = await q(sb.rpc("acc_import_salary", { p_business: BID(), p_from: S.from, p_to: S.to, p_money: m.querySelector("#is-money").value }));
      closeModal(); toast(n ? `Added ${n} salary payment${n === 1 ? "" : "s"}` : "No paid salaries in this period"); await refresh(); }
    catch (err) { m.querySelector("#is-err").textContent = err.message; }
  };
}

/* ---------- exports ---------- */
const fname = (k, ext) => `${ctx().D.biz.slug || "business"}-${k}-${S.from}-to-${S.to}.${ext}`;
async function dayLines() {
  const lines = await q(sb.from("acc_lines").select("voucher_id,head_id,dr,cr").eq("business_id", BID()).gte("vdate", S.from).lte("vdate", S.to).limit(20000));
  const by = {}; lines.forEach((l) => (by[l.voucher_id] = by[l.voucher_id] || []).push(l)); return by;
}
async function csv(k) {
  if (k === "expenses") { const X = spend(); return downloadCSV([["Category", "Type", ...X.months.map(monthLabel), "Total", "Share %", "Entries", "With bill"],
    ...X.rows.map((r) => [r.name, r.type, ...X.months.map((m) => r.byMonth[m] || 0), r2(r.total), X.total ? Math.round((r.total / X.total) * 1000) / 10 : 0, r.n, r.bills]),
    ["Total", "", ...X.months.map((m) => r2(sum(X.rows, (r) => r.byMonth[m] || 0))), r2(X.total)]], fname("expense-report", "csv")); }
  if (k === "pnl") { const P = pnl(); return downloadCSV([["Profit & loss", periodText()], [], ["Sales"], ...P.sales.map((r) => [r.name, r2(r.v)]), ["Total sales", r2(P.revenue)],
    ["Stock & direct costs"], ...P.cogs.map((r) => [r.name, r2(r.v)]), ["Gross profit", r2(P.gross)], ["Other income"], ...P.other.map((r) => [r.name, r2(r.v)]),
    ["Running expenses"], ...P.opex.map((r) => [r.name, r2(r.v)]), ["Interest, bank charges & depreciation"], ...P.fin.map((r) => [r.name, r2(r.v)]), [P.net >= 0 ? "Net profit" : "Net loss", r2(P.net)]], fname("profit-and-loss", "csv")); }
  if (k === "bs") { const s = sheet(); return downloadCSV([["Balance sheet as on", S.to], [], ["Assets"], ...s.assets.map((r) => [r.name, r2(r.v)]), ["Total assets", r2(s.ta)], [],
    ["Liabilities"], ...s.liabs.map((r) => [r.name, r2(r.v)]), ["Total liabilities", r2(s.tl)], ["Capital", r2(s.capital)], ["Drawings", r2(-s.drawings)], ["Profit to date", r2(s.profitToDate)], ["Total equity", r2(s.te)], ["Liabilities + equity", r2(s.tl + s.te)]], fname("balance-sheet", "csv")); }
  if (k === "tb") return downloadCSV([["Account", "Type", "Tally group", "Debit", "Credit"], ...S.bal.filter((b) => Math.abs(+b.c_dr - +b.c_cr) >= 0.005).map((b) => { const d = r2(+b.c_dr - +b.c_cr); return [b.name, KIND[b.kind], TALLY[b.class], d > 0 ? d : "", d < 0 ? -d : ""]; })], fname("trial-balance", "csv"));
  if (k === "gst") { const G = gst(), rows = (t, list) => list.map((r) => [t, r.rate, r2(r.taxable), r2(r.cgst), r2(r.sgst), r2(r.igst), r2(r.cgst + r.sgst + r.igst)]);
    return downloadCSV([["Type", "Rate %", "Taxable value", "CGST", "SGST", "IGST", "Total GST"], ...rows("Sales (output)", G.out), ...rows("Purchases (input credit)", G.inp), [], ["Net GST payable", "", "", r2(G.net.cgst), r2(G.net.sgst), r2(G.net.igst), r2(G.net.all)]], fname("gst-summary", "csv")); }
  if (k === "b2b") { const G = gst(); return downloadCSV([["GSTIN of recipient", "Receiver name", "Invoice number", "Invoice date", "Invoice value", "Rate", "Taxable value", "IGST", "CGST", "SGST"],
    ...G.b2b.map((v) => { const h = r2(+v.gst / 2); return [v.gstin, v.party, v.invoice_no || v.number, v.vdate, r2(+v.total), +v.gst_rate, r2(+v.taxable), v.igst ? r2(+v.gst) : "", v.igst ? "" : h, v.igst ? "" : r2(+v.gst - h)]; })], fname("b2b-sales", "csv")); }
  if (k === "daybook") { const by = await dayLines(); const out = [["Date", "Voucher type", "No.", "Entry", "Party", "GSTIN", "Invoice", "Note", "Account", "Debit", "Credit"]];
    [...S.vouchers].reverse().forEach((v) => (by[v.id] || []).forEach((l) => out.push([v.vdate, v.vtype, v.number, ENTRY_LABEL[v.entry], v.party, v.gstin, v.invoice_no, v.narration, H(l.head_id)?.name || "", +l.dr || "", +l.cr || ""])));
    return downloadCSV(out, fname("day-book", "csv")); }
}
const x = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const envelope = (report, body) => `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${body}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
const DUTY = { gst_out_c: "Central Tax", gst_in_c: "Central Tax", gst_out_s: "State Tax", gst_in_s: "State Tax", gst_out_i: "Integrated Tax", gst_in_i: "Integrated Tax" };
const TALLY_VTYPE = { sales: "Sales", purchase: "Purchase", receipt: "Receipt", payment: "Payment", journal: "Journal", contra: "Contra" };
function save(text, name, type = "application/xml") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
async function tally(kind) {
  if (kind === "masters") {
    const body = S.heads.filter((h) => h.name !== "Cash").map((h) => `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${x(h.name)}" ACTION="Create"><NAME.LIST><NAME>${x(h.name)}</NAME></NAME.LIST><PARENT>${x(TALLY[h.class])}</PARENT>`
      + (DUTY[h.system_key] ? `<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${DUTY[h.system_key]}</GSTDUTYHEAD>` : "") + `<ISBILLWISEON>No</ISBILLWISEON></LEDGER></TALLYMESSAGE>`).join("\n");
    return save(envelope("All Masters", body), fname("tally-masters", "xml"));
  }
  const by = await dayLines(), d8 = (s) => s.replace(/-/g, "");
  const body = [...S.vouchers].reverse().map((v) => { const ls = by[v.id] || []; const party = H(v.money_id)?.name || H(v.head_id)?.name || "";
    return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${TALLY_VTYPE[v.vtype]}" ACTION="Create"><DATE>${d8(v.vdate)}</DATE><EFFECTIVEDATE>${d8(v.vdate)}</EFFECTIVEDATE><VOUCHERTYPENAME>${TALLY_VTYPE[v.vtype]}</VOUCHERTYPENAME><VOUCHERNUMBER>${v.number}</VOUCHERNUMBER>`
      + (v.invoice_no ? `<REFERENCE>${x(v.invoice_no)}</REFERENCE>` : "") + `<PARTYLEDGERNAME>${x(party)}</PARTYLEDGERNAME><NARRATION>${x([v.party, v.gstin && "GSTIN " + v.gstin, v.narration].filter(Boolean).join(" · "))}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>`
      + ls.map((l) => { const dr = +l.dr > 0, a = dr ? +l.dr : +l.cr; return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(H(l.head_id)?.name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${dr ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${(dr ? -a : a).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`; }).join("")
      + `</VOUCHER></TALLYMESSAGE>`; }).join("\n");
  save(envelope("Vouchers", body), fname("tally-vouchers", "xml"));
}

/* ---------- automatic: sales from bills + monthly entries ---------- */
const SRC_INFO = {
  gaming: ["Gaming bills", "Every gaming bill (play time, snacks, memberships), payments by cash / UPI / card, and the day-sheet expenses and bank deposits", "gaming"],
  pos: ["Restaurant POS bills", "Every POS bill with its GST, and payments by cash / UPI / card", "menu"],
  visits: ["Logged visits", "Daily total of the visits you log at the counter. Don't turn this on if the same bills are already counted as gaming or POS bills.", null],
};
const srcOn = (k) => !!S.set?.sources?.includes(k);
const suggestSrc = () => Object.keys(SRC_INFO).filter((k) => (SRC_INFO[k][2] ? A.hasMod(SRC_INFO[k][2]) : !A.hasMod("gaming") && !A.hasMod("menu")));
function autoBanner() {
  if (S.set?.sources?.length) { const r = S.autoRes; return r?.entries || r?.recurring ? `<p class="note" style="margin-top:16px">✓ Books are up to date: sales from ${S.set.sources.map((k) => SRC_INFO[k][0].toLowerCase()).join(" and ")} are added automatically${r.recurring ? `, and ${r.recurring} monthly entr${r.recurring === 1 ? "y was" : "ies were"} added` : ""}.</p>` : ""; }
  if (!can()) return "";
  const sg = suggestSrc();
  return `<div class="card" style="margin-top:16px;border-left:4px solid var(--brand)"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:10px"><div>
    <b>Stop typing in sales by hand</b><div class="muted small">Turn on automatic sales and every ${sg.map((k) => SRC_INFO[k][0].toLowerCase()).join(" and ") || "bill"} goes into the books by itself: split into cash, UPI and card, with GST, and unpaid bills shown as money owed to you.</div></div>
    <button class="btn primary" data-ac="tab" data-id="auto">Set it up</button></div></div>`;
}
function headOpts(list, sel) { return list.map((h) => `<option value="${h.id}" ${sel === h.id ? "selected" : ""}>${esc(h.name)}</option>`).join(""); }
function nextDate(r) {
  const t = new Date(); for (let i = 0; i < 14; i++) { const m = new Date(t.getFullYear(), t.getMonth() + i, 1), last = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate(), d = new Date(m.getFullYear(), m.getMonth(), Math.min(r.day, last));
    if (iso(d) >= iso(t) && iso(d) >= r.starts && (!r.ends || iso(d) <= r.ends) && !(r.skipped || []).includes(iso(d).slice(0, 7))) return iso(d); } return null;
}
VIEW_EXTRA.auto = () => {
  const st = S.set || {}, on = st.sources || (S.set ? [] : suggestSrc()), mo = money(), mm = st.money_map || {};
  const def = (k) => mm[k] || (k === "cash" || k === "visits" ? sys("cash")?.id : sys("bank")?.id);
  return `<div class="card"><div class="card-head"><h2>Sales from your bills</h2>${S.set?.synced_at ? `<span class="muted small">Updated ${new Date(S.set.synced_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>` : ""}</div>
    <p class="muted small" style="margin-top:-6px">Each day's sales become one sales entry. Payments move the money into Cash or Bank by how the customer paid, and anything not paid yet shows under <b>Who owes</b>. Voided bills drop out. Runs every night and whenever you open Accounts.</p>
    <div class="list" style="margin:10px 0">${Object.entries(SRC_INFO).map(([k, [t, d]]) => `<label class="item" style="cursor:pointer"><input type="checkbox" class="au-src" value="${k}" ${on.includes(k) ? "checked" : ""} style="width:auto;margin-right:10px"><div class="grow"><b>${t}</b><span class="muted small">${d}</span></div></label>`).join("")}</div>
    <div class="fields">
      <div class="field"><label for="au-cash">Cash payments go to</label><select id="au-cash">${headOpts(mo, def("cash"))}</select></div>
      <div class="field"><label for="au-upi">UPI payments go to</label><select id="au-upi">${headOpts(mo, def("upi"))}</select></div>
      <div class="field"><label for="au-card">Card payments go to</label><select id="au-card">${headOpts(mo, def("card"))}</select></div>
      <div class="field"><label for="au-vis">Logged visits are paid into</label><select id="au-vis">${headOpts(mo, def("visits"))}</select></div>
      <div class="field"><label for="au-gst">GST inside gaming / visit amounts</label><select id="au-gst">${RATES.map((r) => `<option value="${r}" ${+(st.gst_rate || 0) === r ? "selected" : ""}>${r ? r + "% (prices include GST)" : "No GST / not registered"}</option>`).join("")}</select><span class="small muted">POS bills use the GST on each bill.</span></div>
      <div class="field"><label for="au-from">Start from</label><input id="au-from" type="date" value="${st.sync_from || iso(new Date(new Date().getFullYear(), new Date().getMonth() - 2, 1))}"><span class="small muted">If you already typed in sales before this, start after them so nothing is counted twice.</span></div>
    </div>
    <div class="modal-foot" style="justify-content:flex-start">${can() ? `<button class="btn primary" data-ac="au-save">${S.set ? "Save & update books" : "Turn on automatic sales"}</button>${S.set?.sources?.length ? `<button class="btn" data-ac="au-sync">Re-check ${esc(periodText())}</button>` : ""}` : ""}</div></div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h2>Monthly entries</h2>${can() ? `<button class="btn sm primary" data-ac="rec-new">+ Add monthly entry</button>` : ""}</div>
    <p class="muted small" style="margin-top:-6px">Rent, internet, a fixed vendor bill… added on the same date every month. Deleting one month's entry skips just that month.</p>
    ${S.rec.length ? `<div class="list">${S.rec.map((r) => { const nx = nextDate(r); return `<div class="item"><div class="grow"><b>${esc(r.name)}</b>${r.active ? "" : ' <span class="pill">Paused</span>'}<span class="muted small">${r.entry === "income" ? "Money in" : "Money out"} · ${esc(H(r.head_id)?.name || "")} · ${esc(H(r.money_id)?.name || "")} · day ${r.day} of each month${+r.gst_rate ? ` · GST ${+r.gst_rate}%` : ""}${r.active && nx ? ` · next ${fmtDate(nx)}` : ""}</span></div>
      <b class="num">${inr2(+r.amount)}</b>${can() ? `<button class="btn sm ghost" data-ac="rec-edit" data-id="${r.id}">Edit</button><button class="btn sm ghost danger" data-ac="rec-del" data-id="${r.id}" aria-label="Delete">✕</button>` : ""}</div>`; }).join("")}</div>` : `<div class="empty">No monthly entries yet. Add rent or a fixed bill once and it's entered every month.</div>`}</div>`;
};
function recForm(r = null) {
  const heads = (e) => S.heads.filter((h) => h.active && h.kind === e), mo = [...money(), sys("creditors")].filter(Boolean);
  const m = openModal(`<div class="modal-head"><h2>${r ? "Edit monthly entry" : "New monthly entry"}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="rc-f"><div class="fields">
      <div class="field"><label for="rc-name">Name</label><input id="rc-name" required maxlength="80" value="${esc(r?.name || "")}" placeholder="e.g. Shop rent"></div>
      <div class="field"><label for="rc-entry">Type</label><select id="rc-entry"><option value="expense">Money out</option><option value="income" ${r?.entry === "income" ? "selected" : ""}>Money in</option></select></div>
      <div class="field"><label for="rc-head">Category</label><select id="rc-head"></select></div>
      <div class="field"><label for="rc-money">Paid from / into</label><select id="rc-money">${mo.map((h) => `<option value="${h.id}" ${r?.money_id === h.id ? "selected" : ""}>${esc(h.system_key === "creditors" ? "Not paid yet (we owe)" : h.name)}</option>`).join("")}</select></div>
      <div class="field"><label for="rc-amt">Amount ₹ <span class="muted">(including GST)</span></label><input id="rc-amt" type="number" min="1" step="0.01" required value="${r ? +r.amount : ""}"></div>
      <div class="field"><label for="rc-rate">GST rate</label><select id="rc-rate">${RATES.map((x) => `<option value="${x}" ${+(r?.gst_rate || 0) === x ? "selected" : ""}>${x ? x + "%" : "No GST"}</option>`).join("")}</select></div>
      <div class="field"><label for="rc-day">Day of the month</label><input id="rc-day" type="number" min="1" max="31" required value="${r?.day || new Date().getDate()}"></div>
      <div class="field"><label for="rc-party">Paid to <span class="muted">(optional)</span></label><input id="rc-party" value="${esc(r?.party || "")}"></div>
      <div class="field"><label for="rc-start">Starts</label><input id="rc-start" type="date" value="${r?.starts || iso(new Date())}"></div>
      <div class="field"><label for="rc-end">Ends <span class="muted">(optional)</span></label><input id="rc-end" type="date" value="${r?.ends || ""}"></div>
      ${r ? `<div class="field"><label>&nbsp;</label><label class="check" style="margin:0"><input type="checkbox" id="rc-active" ${r.active ? "checked" : ""}> Active</label></div>` : ""}
    </div><p class="small muted" style="margin-top:8px">Months that are already due from the start date are added straight away.</p><p class="err" id="rc-err"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`, { wide: true });
  const g = (i) => m.querySelector(i), fill = () => { g("#rc-head").innerHTML = headOpts(heads(g("#rc-entry").value), r?.head_id); };
  g("#rc-entry").onchange = fill; fill();
  g("#rc-f").onsubmit = async (e) => { e.preventDefault();
    try { await q(sb.rpc("acc_recurring_save", { p_business: BID(), p: { id: r?.id || null, name: g("#rc-name").value.trim(), entry: g("#rc-entry").value, head_id: g("#rc-head").value, money_id: g("#rc-money").value,
        amount: +g("#rc-amt").value, gst_rate: +g("#rc-rate").value, day: +g("#rc-day").value, party: g("#rc-party").value.trim(), starts: g("#rc-start").value, ends: g("#rc-end").value || null, active: r ? g("#rc-active").checked : true } }));
      closeModal(); toast("Monthly entry saved"); await refresh(); } catch (err) { g("#rc-err").textContent = err.message; } };
}

/* ---------- who owes: customer dues + supplier bills ---------- */
async function loadDues() {
  const deb = sys("debtors")?.id, cred = sys("creditors")?.id, ids = [deb, cred].filter(Boolean);
  const cols = "id,vdate,entry,party,party_phone,due_date,total,head_id,money_id,invoice_no,narration,source";
  const [open, a, b] = await Promise.all([q(sb.rpc("acc_open_bills", { p_business: BID() })).catch(() => []),
    ids.length ? q(sb.from("acc_vouchers").select(cols).eq("business_id", BID()).in("money_id", ids).limit(5000)) : [],
    ids.length ? q(sb.from("acc_vouchers").select(cols).eq("business_id", BID()).in("head_id", ids).limit(5000)) : []]);
  const manual = [...a, ...b].filter((v) => ["manual", "recurring"].includes(v.source));
  // per party: bills (+) and payments (−), payments settle the oldest bills first
  const parties = (key) => {
    const id = sys(key)?.id, by = {};
    for (const v of manual) {
      const name = (v.party || "").trim() || "(no name)", P = (by[name.toLowerCase()] = by[name.toLowerCase()] || { name, phone: "", bills: [], paid: 0 });
      if (v.party_phone) P.phone = v.party_phone;
      if (v.money_id === id && v.entry !== "transfer") P.bills.push(v);                 // credit sale / supplier bill
      else if (v.money_id === id && v.entry === "transfer") P.paid += +v.total;          // customer paid us (money left debtors)
      else if (v.head_id === id && v.entry === "transfer") P.paid += +v.total;           // we paid the supplier
    }
    return Object.values(by).map((P) => { let left = P.paid; const open = P.bills.sort((x, y) => x.vdate.localeCompare(y.vdate)).map((v) => { const d = Math.max(0, +v.total - Math.max(0, left)); left -= +v.total; return { ...v, open: r2(d) }; }).filter((v) => v.open > 0.004);
      return { ...P, open, due: r2(sum(open, (v) => v.open)) }; }).filter((P) => P.due > 0.004).sort((x, y) => (x.open[0].due_date || x.open[0].vdate).localeCompare(y.open[0].due_date || y.open[0].vdate));
  };
  S.dues = { open, recv: parties("debtors"), pay: parties("creditors") };
}
const ageDays = (d) => Math.max(0, Math.round((new Date(iso(new Date()) + "T00:00:00") - new Date(d + "T00:00:00")) / 864e5));
const BUCKETS = [["0–7 days", 0, 7], ["8–30 days", 8, 30], ["31–60 days", 31, 60], ["Over 60 days", 61, 1e9]];
const waTo = (phone, text) => { const p = String(phone || "").replace(/\D/g, ""); return `https://wa.me/${p ? (p.length === 10 ? "91" + p : p) : ""}?text=${encodeURIComponent(text)}`; };
const remindText = (name, amt, what) => `Hi ${String(name || "").split(" ")[0] || "there"}, a gentle reminder from ${ctx().D.biz.name}: ${inr(amt)} is pending${what ? " for " + what : ""}. You can pay by UPI or at the counter. Thank you!`;
VIEW_EXTRA.dues = () => {
  if (!S.dues) { loadDues().then(() => { if (S.tab === "dues") $("#ac-body").innerHTML = VIEW_EXTRA.dues(); }).catch((e) => toast(e.message, "error")); return `<div class="loading"><span class="spinner"></span></div>`; }
  const D = S.dues;
  const recv = [...D.open.map((b) => ({ kind: b.src, id: b.id, name: b.name, phone: b.phone, date: b.date, due: +b.due, what: `${b.src === "pos" ? "POS" : "gaming"} bill #${b.no}`, total: +b.total })),
    ...D.recv.flatMap((P) => P.open.map((v) => ({ kind: "manual", id: v.id, name: P.name, phone: P.phone, date: v.vdate, due: v.open, what: v.invoice_no ? "invoice " + v.invoice_no : v.narration || "credit sale", total: +v.total, dueBy: v.due_date })))]
    .sort((a, b) => a.date.localeCompare(b.date));
  const tR = sum(recv, (x) => x.due), tP = sum(D.pay, (P) => P.due), today = iso(new Date());
  const bucket = (list, getDate) => BUCKETS.map(([l, a, b]) => { const xs = list.filter((x) => { const d = ageDays(getDate(x)); return d >= a && d <= b; }); return `<div class="age-b"><span class="muted small">${l}</span><b class="num">${inr(sum(xs, (x) => x.due))}</b><span class="muted small">${xs.length} bill${xs.length === 1 ? "" : "s"}</span></div>`; }).join("");
  const overdue = D.pay.filter((P) => P.open.some((v) => v.due_date && v.due_date < today));
  return `<div class="grid g4" style="margin-bottom:16px">${A.kpi("Customers owe you", inr(tR), `${recv.length} open bill${recv.length === 1 ? "" : "s"}`)}${A.kpi("You owe suppliers", inr(tP), `${D.pay.length} supplier${D.pay.length === 1 ? "" : "s"}`)}
      ${A.kpi("Overdue to pay", inr(sum(overdue, (P) => sum(P.open.filter((v) => v.due_date && v.due_date < today), (v) => v.open))), overdue.length ? `${overdue.length} supplier${overdue.length === 1 ? "" : "s"} past the date` : "nothing overdue")}
      ${A.kpi("Net", inr(tR - tP), tR >= tP ? "more coming in than going out" : "you owe more than you're owed")}</div>
    <div class="card"><div class="card-head"><h2>Customers who owe you</h2>${can() ? `<button class="btn sm" data-ac="new" data-id="income">+ Credit sale</button>` : ""}</div>
      ${recv.length ? `<div class="grid g4" style="margin-bottom:12px">${bucket(recv, (x) => x.date)}</div><div class="table-wrap"><table><thead><tr><th>Customer</th><th>For</th><th>Date</th><th style="text-align:right">Pending</th><th></th></tr></thead><tbody>
        ${recv.map((x) => { const ag = ageDays(x.date); return `<tr><td><b>${esc(x.name)}</b>${x.phone ? `<br><span class="muted small num">${esc(x.phone)}</span>` : ""}</td><td class="small">${esc(x.what)}${x.due < x.total ? `<br><span class="muted">of ${inr(x.total)}</span>` : ""}</td>
          <td class="small" style="white-space:nowrap">${fmtDate(x.date)}<br><span class="${ag > 30 ? "bad" : "muted"}">${ag ? ag + " day" + (ag === 1 ? "" : "s") + " ago" : "today"}</span></td>${amt(x.due)}
          <td style="text-align:right;white-space:nowrap">${x.phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(waTo(x.phone, remindText(x.name, x.due, x.what)))}">Remind</a>` : ""}${can() ? `<button class="btn sm" data-ac="due-recv" data-id="${x.kind}:${x.id}">Received</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>`
      : `<div class="empty">No one owes you anything right now. 🎉</div>`}</div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h2>Suppliers you owe</h2>${can() ? `<button class="btn sm" data-ac="sup-bill">+ Supplier bill (pay later)</button>` : ""}</div>
      ${D.pay.length ? `<div class="list">${D.pay.map((P) => { const first = P.open[0], od = P.open.filter((v) => v.due_date && v.due_date < today); return `<div class="item"><div class="grow"><b>${esc(P.name)}</b>${od.length ? ` <span class="pill bad">${od.length} overdue</span>` : ""}
          <div class="muted small">${P.open.length} bill${P.open.length === 1 ? "" : "s"} · oldest ${fmtDate(first.vdate)}${first.due_date ? ` · pay by ${fmtDate(first.due_date)}` : ""}</div>
          <div class="small" style="margin-top:2px">${P.open.map((v) => `${v.invoice_no ? esc(v.invoice_no) + " " : ""}${inr(v.open)}${v.due_date ? ` (by ${fmtDate(v.due_date)})` : ""}`).join(" · ")}</div></div>
          <b class="num">${inr2(P.due)}</b>${can() ? `<button class="btn sm primary" data-ac="sup-pay" data-id="${esc(P.name)}">Pay</button>` : ""}</div>`; }).join("")}</div>`
      : `<div class="empty">You don't owe any supplier. Add a supplier bill with <b>Not paid yet</b> and it shows here with its pay-by date.</div>`}</div>`;
};
function settleForm(kind, x) {
  // kind: gaming | pos | manual (customer pays)  |  supplier (we pay)
  const mo = money(), supplier = kind === "supplier";
  const m = openModal(`<div class="modal-head"><h2>${supplier ? `Pay ${esc(x.name)}` : `Money received from ${esc(x.name)}`}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="sf-f"><div class="fields">
      <div class="field"><label for="sf-amt">Amount ₹</label><input id="sf-amt" type="number" min="0.01" step="0.01" required value="${r2(x.due)}"></div>
      ${kind === "gaming" || kind === "pos" ? `<div class="field"><label for="sf-mode">Paid by</label><select id="sf-mode"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option></select></div>`
        : `<div class="field"><label for="sf-money">${supplier ? "Paid from" : "Received in"}</label><select id="sf-money">${headOpts(mo, (supplier ? sys("bank") : sys("cash"))?.id)}</select></div>
           <div class="field"><label for="sf-date">Date</label><input id="sf-date" type="date" value="${iso(new Date())}"></div>`}
    </div><p class="small muted" style="margin-top:8px">${supplier ? `Total pending: ${inr2(x.due)}. Part payments are fine; the oldest bill is settled first.` : kind === "manual" ? `Pending: ${inr2(x.due)}.` : `Marks the ${kind === "pos" ? "POS" : "gaming"} bill paid. It moves into Cash / Bank in the books right away.`}</p><p class="err" id="sf-err"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`);
  const g = (i) => m.querySelector(i);
  g("#sf-f").onsubmit = async (e) => { e.preventDefault(); const a = +g("#sf-amt").value;
    try {
      if (kind === "gaming") await q(sb.rpc("gc_bill_pay", { p_bill: x.id, p_mode: g("#sf-mode").value, p_amount: a }));
      else if (kind === "pos") await q(sb.rpc("pos_bill_pay", { p_bill: x.id, p_mode: g("#sf-mode").value, p_amount: a }));
      else await q(sb.rpc("acc_post", { p_business: BID(), p: { entry: "transfer", date: g("#sf-date").value, amount: a, party: x.name, party_phone: x.phone || "",
        head_id: supplier ? sys("creditors").id : g("#sf-money").value, money_id: supplier ? g("#sf-money").value : sys("debtors").id, narration: supplier ? "Paid supplier" : "Customer paid " + (x.what || "") } }));
      closeModal(); toast(supplier ? `Paid ${inr(a)} to ${x.name}` : `${inr(a)} received`);
      if (kind !== "manual" && kind !== "supplier") S.autoRan = false; await refresh();
    } catch (err) { g("#sf-err").textContent = err.message; } };
}

/* ---------- cash book + count ---------- */
async function moneyLines(ids) {
  return q(sb.from("acc_lines").select("voucher_id,head_id,vdate,dr,cr").eq("business_id", BID()).in("head_id", ids).gte("vdate", S.from).lte("vdate", S.to).order("vdate").limit(20000));
}
VIEW_EXTRA.cashbook = () => {
  const mo = money(); if (!mo.length) return `<div class="card empty">Add a cash or bank account under Categories first.</div>`;
  const hid = S.cashHead && mo.some((h) => h.id === S.cashHead) ? S.cashHead : mo[0].id; S.cashHead = hid;
  setTimeout(() => drawCashbook(hid), 0);
  return `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><select id="cb-head" style="width:auto" aria-label="Account">${headOpts(mo, hid)}</select>
    ${can() ? `<button class="btn primary" data-ac="cb-count">Count ${esc(H(hid).class === "cash" ? "cash" : "balance")}</button>` : ""}<span class="muted small">${periodText()}</span></div><div id="cb-body"><div class="loading"><span class="spinner"></span></div></div>`;
};
async function drawCashbook(hid) {
  const el = $("#cb-body"); if (!el) return;
  const [lines, counts] = await Promise.all([moneyLines([hid]), q(sb.from("acc_cash_counts").select("*").eq("business_id", BID()).eq("head_id", hid).gte("day", S.from).lte("day", S.to)).catch(() => [])]);
  const b = B(hid); let run = +b.o_dr - +b.o_cr; const open0 = run, days = {};
  lines.forEach((l) => { const d = (days[l.vdate] = days[l.vdate] || { in: 0, out: 0, n: 0 }); d.in += +l.dr; d.out += +l.cr; d.n++; });
  const cmap = Object.fromEntries(counts.map((c) => [c.day, c]));
  const rows = Object.keys(days).sort().map((d) => { const o = run; run += days[d].in - days[d].out; return { d, open: o, ...days[d], close: run, c: cmap[d] }; });
  const tin = sum(rows, (r) => r.in), tout = sum(rows, (r) => r.out), shown = [...rows].reverse();
  el.innerHTML = `<div class="grid g4" style="margin-bottom:16px">${A.kpi("Opening", inr2(open0), fmtDate(S.from))}${A.kpi("Money in", inr2(tin), `${rows.length} day${rows.length === 1 ? "" : "s"}`)}${A.kpi("Money out", inr2(tout), "")}${A.kpi("Closing", inr2(run), counts.length ? `${counts.length} count${counts.length === 1 ? "" : "s"} · ${inr2(sum(counts, (c) => +c.diff))} difference` : "not counted in this period")}</div>
    <div class="table-wrap"><table><thead><tr><th>Day</th><th style="text-align:right">Opening</th><th style="text-align:right">In</th><th style="text-align:right">Out</th><th style="text-align:right">Closing</th><th>Counted</th></tr></thead><tbody>
    ${shown.length ? shown.slice(0, 400).map((r) => `<tr class="sel-row" data-ac="cb-day" data-id="${r.d}"><td style="white-space:nowrap"><b>${fmtDate(r.d)}</b><br><span class="muted small">${r.n} entr${r.n === 1 ? "y" : "ies"}</span></td>${amt(r.open)}${amt(r.in, "good")}${amt(r.out)}${amt(r.close)}
      <td class="small">${r.c ? `${inr2(+r.c.counted)} ${+r.c.diff ? `<span class="pill ${+r.c.diff < 0 ? "bad" : "warn"}">${+r.c.diff < 0 ? "short" : "extra"} ${inr2(Math.abs(+r.c.diff))}</span>` : `<span class="pill good">✓ matched</span>`}` : `<span class="muted">—</span>`}</td></tr>`).join("")
      : `<tr><td colspan="6"><div class="empty">No money moved in this period.</div></td></tr>`}</tbody></table></div>`;
}
async function cbDay(d) {
  const hid = S.cashHead, lines = (await moneyLines([hid])).filter((l) => l.vdate === d), vs = Object.fromEntries(S.vouchers.map((v) => [v.id, v]));
  openModal(`<div class="modal-head"><h2>${esc(H(hid).name)} · ${fmtDate(d)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="table-wrap"><table style="min-width:0"><thead><tr><th>Entry</th><th style="text-align:right">In</th><th style="text-align:right">Out</th></tr></thead><tbody>
    ${lines.map((l) => { const v = vs[l.voucher_id]; return `<tr><td><b>${esc(v ? (H(v.head_id)?.name || ENTRY_LABEL[v.entry]) : "")}</b>${v ? `<br><span class="muted small">${esc([ENTRY_LABEL[v.entry], v.party, v.narration].filter(Boolean).join(" · "))}</span>` : ""}</td>${+l.dr ? amt(+l.dr, "good") : "<td></td>"}${+l.cr ? amt(+l.cr) : "<td></td>"}</tr>`; }).join("")}
    <tr class="tot"><td>Total</td>${amt(sum(lines, (l) => +l.dr))}${amt(sum(lines, (l) => +l.cr))}</tr></tbody></table></div>`, { wide: true });
}
async function countForm() {
  const hid = S.cashHead, h = H(hid), today = iso(new Date());
  const m = openModal(`<div class="modal-head"><h2>Count ${esc(h.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="cc-f"><div class="fields">
      <div class="field"><label for="cc-day">Day</label><input id="cc-day" type="date" max="${today}" value="${today > S.to ? S.to : today}"></div>
      <div class="field"><label for="cc-amt">${h.class === "cash" ? "Cash in the drawer" : "Balance in the bank app"} ₹</label><input id="cc-amt" type="number" min="0" step="0.01" required inputmode="decimal"></div>
      ${h.class === "cash" ? `<div class="field" style="grid-column:1/-1"><label>Or count notes <span class="muted">(optional)</span></label><div class="row" style="gap:6px;flex-wrap:wrap">${[500, 200, 100, 50, 20, 10, 5, 2, 1].map((n) => `<label class="small" style="display:flex;align-items:center;gap:4px">₹${n} × <input class="cc-n" data-n="${n}" type="number" min="0" style="width:64px"></label>`).join("")}</div></div>` : ""}
      <div class="field" style="grid-column:1/-1"><label for="cc-note">Note <span class="muted">(optional)</span></label><input id="cc-note" placeholder="e.g. ₹50 given as change from pocket"></div>
    </div><div class="note" id="cc-exp" style="margin-top:12px">Books say: …</div><p class="err" id="cc-err"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save count</button></div></form>`);
  const g = (i) => m.querySelector(i);
  const expected = async () => { const d = g("#cc-day").value; const ls = await q(sb.from("acc_lines").select("dr,cr,voucher_id").eq("business_id", BID()).eq("head_id", hid).lte("vdate", d).limit(50000));
    const own = await q(sb.from("acc_vouchers").select("id").eq("business_id", BID()).eq("source", "cash_count").eq("source_ref", `${hid}:${d}`)).catch(() => []); const skip = new Set(own.map((x) => x.id));
    return r2(sum(ls.filter((l) => !skip.has(l.voucher_id)), (l) => +l.dr - +l.cr)); };
  let E = 0; const show = () => { const c = +g("#cc-amt").value, df = r2(c - E); g("#cc-exp").innerHTML = `Books say <b>${inr2(E)}</b> at the end of ${fmtDate(g("#cc-day").value)}.${g("#cc-amt").value === "" ? "" : df === 0 ? ` <b style="color:var(--good)">✓ Matches</b>` : ` You're <b style="color:${df < 0 ? "var(--bad)" : "var(--warn,#b45309)"}">${df < 0 ? "short" : "over"} by ${inr2(Math.abs(df))}</b>. Saving adds it to <i>Cash short / excess</i>.`}`; };
  const upd = async () => { E = await expected(); show(); }; g("#cc-day").onchange = upd; await upd();
  m.addEventListener("input", (e) => { if (e.target.classList.contains("cc-n")) g("#cc-amt").value = sum([...m.querySelectorAll(".cc-n")], (i) => (+i.value || 0) * +i.dataset.n); show(); });
  g("#cc-f").onsubmit = async (e) => { e.preventDefault();
    try { const r = await q(sb.rpc("acc_cash_count", { p_business: BID(), p_head: hid, p_day: g("#cc-day").value, p_counted: +g("#cc-amt").value, p_note: g("#cc-note").value }));
      closeModal(); toast(+r.diff ? `Saved. ${+r.diff < 0 ? "Short" : "Extra"} ${inr2(Math.abs(+r.diff))} recorded` : "Counted ✓ matches the books"); await refresh(); } catch (err) { g("#cc-err").textContent = err.message; } };
}

/* ---------- overview: money in & out chart + WhatsApp summary ---------- */
async function drawFlow() {
  const el = $("#ac-flow"); if (!el) return;
  const mo = S.heads.filter((h) => ["cash", "bank"].includes(h.class)).map((h) => h.id); if (!mo.length) { el.innerHTML = ""; return; }
  if (!S.flow) { const lines = await moneyLines(mo), vt = Object.fromEntries(S.vouchers.map((v) => [v.id, v.vtype])), by = {};
    lines.filter((l) => vt[l.voucher_id] !== "contra").forEach((l) => { const k = l.vdate.slice(0, 7), r = (by[k] = by[k] || { in: 0, out: 0 }); r.in += +l.dr; r.out += +l.cr; });
    S.flow = Object.entries(by).sort().slice(-12); }
  if (!$("#ac-flow")) return;
  const F = S.flow, mx = Math.max(1, ...F.flatMap(([, r]) => [r.in, r.out]));
  $("#ac-flow").innerHTML = F.length ? `<div class="flow">${F.map(([k, r]) => `<div class="flow-m" title="${monthLabel(k)}: in ${inr(r.in)}, out ${inr(r.out)}"><div class="flow-bars"><i class="in" style="height:${Math.round((r.in / mx) * 100)}%"></i><i class="out" style="height:${Math.round((r.out / mx) * 100)}%"></i></div>
      <b class="num small" style="color:${r.in - r.out >= 0 ? "var(--good)" : "var(--bad)"}">${r.in - r.out >= 0 ? "+" : "−"}${inr(Math.abs(r.in - r.out))}</b><span class="muted small">${monthLabel(k)}</span></div>`).join("")}</div>
    <p class="small muted" style="margin-top:8px"><span class="flow-key in"></span> Money in <span class="flow-key out" style="margin-left:12px"></span> Money out · cash moved between your own accounts isn't counted.</p>`
    : `<div class="empty">No money moved in this period yet.</div>`;
}
function shareSummary() {
  const P = pnl(), cash = sum(S.bal.filter((b) => b.class === "cash"), clo), bank = sum(S.bal.filter((b) => b.class === "bank"), clo);
  const owed = sum(S.bal.filter((b) => b.class === "receivable"), clo), owe = sum(S.bal.filter((b) => b.class === "payable"), clo), G = gst();
  const t = [`*${ctx().D.biz.name}: accounts summary*`, `${periodText()}`, ``, `Sales: ${inr(P.revenue)}`, `Other income: ${inr(P.totalIncome - P.revenue)}`, `Expenses: ${inr(P.totalExp)}`,
    `*${P.net >= 0 ? "Profit" : "Loss"}: ${inr(Math.abs(P.net))}*`, ``, `Cash in hand: ${inr(cash)}`, `Bank: ${inr(bank)}`, owed > 0 ? `Customers owe us: ${inr(owed)}` : "", owe > 0 ? `We owe suppliers: ${inr(owe)}` : "",
    Math.abs(G.net.all) >= 1 ? `GST ${G.net.all >= 0 ? "to pay" : "credit"}: ${inr(Math.abs(G.net.all))}` : ""].filter((x) => x !== "").join("\n");
  window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, "_blank", "noopener");
}

/* ---------- events ---------- */
async function refresh(redraw = true) { await load(); if (redraw) draw(); }
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-ac]"); if (!el || !A || !A.isRoute("accounts")) return;
  const a = el.dataset.ac, id = el.dataset.id;
  if (el.tagName === "A") e.preventDefault();
  try {
    if (a === "tab") { S.tab = id; closeModal(); draw(); }
    if (a === "new") { closeModal(); entryForm(id); }
    if (a === "more") moreMenu();
    if (a === "edit") { const v = S.vouchers.find((x) => x.id === id); entryForm(v.entry, v); }
    if (a === "del") { if (!(await confirmBox("Delete this entry?", "It's removed from all reports.", "Delete", { danger: true }))) return; const bp = S.vouchers.find((x) => x.id === id)?.bill_path; await q(sb.rpc("acc_delete", { p_business: BID(), p_id: id })); if (bp) sb.storage.from("bills").remove([bp]).catch?.(() => {}); toast("Deleted"); await refresh(); }
    if (a === "ledger") { closeModal(); await ledger(id); }
    if (a === "bill") await openBill(id);
    if (a === "spend-cat") spendDetail(id);
    if (a === "spend-missing") spendDetail(null);
    if (a === "head-new") headForm(null);
    if (a === "head-edit") headForm(H(id));
    if (a === "import-visits") importVisits();
    if (a === "import-salary") importSalary();
    if (a === "csv") await csv(id);
    if (a === "au-save") { const src = [...$$(".au-src")].filter((x) => x.checked).map((x) => x.value);
      if (src.includes("visits") && (src.includes("gaming") || src.includes("pos")) && !(await confirmBox("Count logged visits too?", "Gaming and POS bills already add a visit for loyalty. Turning on logged visits as well can count the same sale twice.", "Yes, count both"))) return;
      el.disabled = true; const r = await q(sb.rpc("acc_settings_save", { p_business: BID(), p: { sources: src, sync_from: $("#au-from").value, gst_rate: +$("#au-gst").value,
        money_map: { cash: $("#au-cash").value, upi: $("#au-upi").value, card: $("#au-card").value, visits: $("#au-vis").value } } }));
      toast(src.length ? `Books updated: ${r?.entries || 0} entr${r?.entries === 1 ? "y" : "ies"} from your bills` : "Automatic sales switched off"); await refresh(); }
    if (a === "au-sync") { el.disabled = true; const r = await q(sb.rpc("acc_sync", { p_business: BID(), p_from: S.from, p_to: S.to })); toast(`Checked ${periodText()}: ${r?.entries || 0} entries`); await refresh(); }
    if (a === "rec-new") recForm();
    if (a === "rec-edit") recForm(S.rec.find((r) => r.id === id));
    if (a === "rec-del") { if (!(await confirmBox("Stop this monthly entry?", "Entries already added stay in the books. Nothing new is added from now on.", "Stop it", { danger: true }))) return; await q(sb.rpc("acc_recurring_delete", { p_business: BID(), p_id: id })); toast("Stopped"); await refresh(); }
    if (a === "due-recv") { const [k, i] = id.split(":"); const D = S.dues; const b = D.open.find((x) => x.id === i);
      const x = b ? { id: b.id, name: b.name, phone: b.phone, due: +b.due } : (() => { for (const P of D.recv) { const v = P.open.find((y) => y.id === i); if (v) return { id: v.id, name: P.name, phone: P.phone, due: v.open, what: v.invoice_no || v.narration }; } })();
      if (x) settleForm(k, x); }
    if (a === "sup-pay") { const P = S.dues.pay.find((x) => x.name === id); if (P) settleForm("supplier", { name: P.name, phone: P.phone, due: P.due }); }
    if (a === "sup-bill") { closeModal(); entryForm("expense"); const sel = $("#ae-money"); if (sel && sys("creditors")) { sel.value = sys("creditors").id; sel.dispatchEvent(new Event("change", { bubbles: true })); } }
    if (a === "cb-day") await cbDay(id);
    if (a === "cb-count") await countForm();
    if (a === "share-sum") shareSummary();
    if (a === "tally") await tally(id);
  } catch (err) { toast(err.message, "error"); }
});
document.addEventListener("change", async (e) => {
  if (!A || !A.isRoute("accounts")) return;
  const t = e.target;
  if (t.id === "ac-period") { S.period = t.value; if (t.value === "custom") { [S.from, S.to] = periodRange("fy"); } await refresh(); }
  if (t.id === "ac-from" || t.id === "ac-to") { S[t.id === "ac-from" ? "from" : "to"] = t.value; if (S.from && S.to && S.from <= S.to) await refresh(); }
  if (t.id === "ac-f") { S.f = t.value; $("#ac-body").innerHTML = VIEW.entries(); }
  if (t.id === "cb-head") { S.cashHead = t.value; $("#ac-body").innerHTML = VIEW_EXTRA.cashbook(); }
});
document.addEventListener("input", (e) => { if (e.target.id === "ac-q" && A?.isRoute("accounts")) { S.q = e.target.value; const pos = e.target.selectionStart; $("#ac-body").innerHTML = VIEW.entries(); const i = $("#ac-q"); i.focus(); i.setSelectionRange(pos, pos); } });

export function registerAccounts(api) {
  A = api;
  api.VIEWS.accounts = () => `<div id="acc-view"><div class="loading"><span class="spinner"></span></div></div>`;
  api.after.accounts = async () => { S.autoRan = false; try { await load(); draw(); } catch (e) { $("#acc-view").innerHTML = `<div class="card empty">${esc(e.message)}</div>`; } };
}
