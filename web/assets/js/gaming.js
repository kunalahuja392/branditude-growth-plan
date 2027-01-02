// Business portal: gaming clubs (module "gaming", business type "Gaming Club")
//   #gboard    Live board: station timers, LP matches and splits, 15-min "time up" popup, snacks, billing
//   #gbookings Bookings (staff + online requests)      #gbills  Bills, pending amounts, WhatsApp follow-ups
//   #gstock    Snacks & stock, counter sale             #greports Gaming reports (owner)
//   #gsetup    Stations, pricing rules (happy hours…), bill settings, WhatsApp add-on (owner)
// All money maths runs in the database (gc_* functions); this file only draws and calls them.
import { sb, q } from "./sb.js";
import { $, $$, esc, inr, inr2, toast, copy, openModal, closeModal, modalOpen, confirmBox, formModal, phoneInput, readPhone, prettyPhone, fmtDT, todayISO } from "./ui.js";

let A;
const G = { board: null, at: 0, products: null, dismissed: {}, pauseAsk: {}, reminderOpen: false, ticker: null, poll: null, chan: null, site: null, setupTab: "stations", billQ: { from: "", to: "", status: "" }, repFrom: "", repTo: "" };
try { G.dismissed = JSON.parse(localStorage.getItem("gc_dismissed") || "{}"); } catch {}
const ctx = () => A.ctx();
const BID = () => ctx().BID;
const biz = () => ctx().D.biz;
const owner = () => A.can("settings");
// Part payments on unpaid bills: only for clubs Branditude switches on (early access "part_pay")
const partOn = () => (biz()?.early_access || []).includes("part_pay");
// Business day: a club can end its day at e.g. 2 am, so 1:30 am still counts as the day before
const dayEnd = () => String(G.board?.settings?.day_end || "00:00").slice(0, 5);
const bizToday = () => { const [h, m] = dayEnd().split(":").map(Number); return new Date(Date.now() + 5.5 * 36e5 - (h * 60 + m) * 6e4).toISOString().slice(0, 10); };
const dayStart = (d) => `${d}T${dayEnd()}:00+05:30`;
const bdayOf = (t) => { const [h, m] = dayEnd().split(":").map(Number); return new Date(Date.parse(t) + 5.5 * 36e5 - (h * 60 + m) * 6e4).toISOString().slice(0, 10); };
const nextDay = (d) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const canSales = () => A.can("g_sales"), canStock = () => A.can("g_stock"), canDisc = () => A.can("g_discount");
const rpc = (fn, args) => q(sb.rpc(fn, args));
const hasWA = () => A.hasMod("wa_billing");
const mins = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)}m`);
const dur = (ms) => { ms = Math.max(0, ms); const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
const tm = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "");
const TYPES = ["PS5", "PS4", "Xbox", "PC", "VR", "Racing sim", "Nintendo Switch", "Pool", "Snooker", "Foosball", "Table Tennis", "Other"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const spin = `<div class="loading"><span class="spinner"></span></div>`;
const err = (e) => toast(e.message || String(e), "error");
async function guard(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { err(e); } finally { if (btn) btn.disabled = false; } }
function pick(el, { multi = false, onChange } = {}) {
  el.addEventListener("click", (e) => { const b = e.target.closest("button[data-v]"); if (!b) return;
    if (multi) b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"); else $$("button[data-v]", el).forEach((x) => x.setAttribute("aria-pressed", x === b));
    onChange && onChange(picked(el)); });
}
const picked = (el) => $$('button[data-v][aria-pressed="true"]', el).map((b) => b.dataset.v);
// snack categories: the club's own list plus any category an item already uses
const catList = (prods, cf) => [...new Set([...(cf?.snack_categories || []), ...prods.map((p) => p.category).filter(Boolean)])];
const catBar = (prods, cf) => { const cs = catList(prods, cf).filter((c) => prods.some((p) => p.category === c)); return cs.length > 1 ? `<div class="chips" id="g-cat" style="margin-top:10px">${chips([["", "All"], ...cs.map((c) => [c, c])], [""])}</div>` : ""; };
const chips = (vals, sel = []) => vals.map(([v, l]) => `<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="${sel.includes(v)}">${esc(l)}</button>`).join("");
function beep(n = 2) { try { const c = new (window.AudioContext || window.webkitAudioContext)();
  for (let i = 0; i < n; i++) { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; o.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(0.15, c.currentTime + i * 0.35); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + i * 0.35 + 0.3); o.start(c.currentTime + i * 0.35); o.stop(c.currentTime + i * 0.35 + 0.3); } } catch {} }
async function site() {
  if (G.site) return G.site;
  const r = await q(sb.from("settings").select("value").eq("key", "gaming").maybeSingle()).catch(() => null);
  return (G.site = (r?.value?.site_url || location.origin).replace(/\/$/, ""));
}
const styles = `<style id="gc-css">
.tl-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:14px;background:var(--card)}
.tl{position:relative;min-width:max-content}
.tl-row{display:flex;border-top:1px solid var(--line);height:46px}
.tl-row:first-child{border-top:0}
.tl-lab{position:sticky;left:0;z-index:3;width:120px;min-width:120px;background:var(--card);border-right:1px solid var(--line);padding:6px 10px;display:flex;flex-direction:column;justify-content:center;font-size:13px;line-height:1.2}
.tl-lab small{color:var(--muted);font-size:11px}
.tl-track{position:relative;cursor:pointer;background-image:repeating-linear-gradient(90deg,transparent 0 59px,var(--line) 59px 60px)}
.tl-track:hover{background-color:rgba(0,0,0,.015)}
.tl-head .tl-track{cursor:default;height:28px}
.tl-hr{position:absolute;top:6px;font-size:11px;color:var(--muted);transform:translateX(4px)}
.tl-b{position:absolute;top:6px;bottom:6px;border-radius:8px;padding:3px 7px;font-size:12px;line-height:1.25;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:#fff;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.15)}
.tl-b small{display:block;opacity:.85;font-size:10.5px}
.tl-b.bk{background:#3b6fd8}.tl-b.pend{background:repeating-linear-gradient(135deg,#d9902a 0 8px,#c98420 8px 16px)}.tl-b.play{background:#2f9b62}.tl-b.open{background:linear-gradient(90deg,#2f9b62 60%,rgba(47,155,98,.25))}
.tl-now{position:absolute;top:0;bottom:0;width:2px;background:#e0413a;z-index:2;pointer-events:none}
.tl-now.nl::before{display:none}
.tl-now::before{content:"now";position:absolute;top:-1px;left:3px;font-size:10px;color:#e0413a;font-weight:700}
.wk-strip{display:flex;gap:6px;overflow-x:auto;margin:0 0 12px;padding-bottom:2px}
.wk-d{flex:1 0 52px;text-align:center;border:1px solid var(--line);border-radius:12px;padding:6px 4px;cursor:pointer;background:var(--card);font-size:12px;color:var(--muted)}
.wk-d b{display:block;font-size:17px;color:var(--ink,inherit)}.wk-d.on{background:#e0413a;border-color:#e0413a;color:#fff}.wk-d.on b{color:#fff}.wk-d.td:not(.on){border-color:#e0413a}
.vg-wrap{overflow:auto;max-height:72vh;border:1px solid var(--line);border-radius:14px;background:var(--card)}
.vg{display:grid;position:relative;min-width:max-content}
.vg-h{position:sticky;top:0;z-index:4;background:var(--card);border-bottom:1px solid var(--line);padding:8px 6px;text-align:center;font-size:13px;line-height:1.2}.vg-h small{display:block;color:var(--muted);font-size:11px}
.vg-c0{position:sticky;left:0;z-index:5;background:var(--card)}
.vg-t{position:sticky;left:0;z-index:3;background:var(--card);border-right:1px solid var(--line);font-size:11px;color:var(--muted);text-align:right;padding:2px 6px 0 2px}
.vg-col{position:relative;border-right:1px solid var(--line);cursor:pointer}
.vg-col .hl{position:absolute;left:0;right:0;border-top:1px solid var(--line)}.vg-col .hl.half{border-top-style:dashed;opacity:.6}
.vg-b{position:absolute;left:4px;right:4px;border-radius:8px;padding:4px 6px;font-size:12px;line-height:1.25;overflow:hidden;color:#fff;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.15);z-index:2}
.vg-b small{display:block;opacity:.85;font-size:10.5px}
.vg-b.bk{background:#1f3f8f}.vg-b.pend{background:repeating-linear-gradient(135deg,#d9902a 0 8px,#c98420 8px 16px)}.vg-b.play{background:#2f9b62}.vg-b.open{background:linear-gradient(180deg,#2f9b62 60%,rgba(47,155,98,.35))}
.vg-now{position:absolute;left:0;right:0;height:2px;background:#e0413a;z-index:3;pointer-events:none}
.tl-key{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin:8px 2px 0}
.tl-key i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-2px;margin-right:5px}
.av-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
.av{border:1px solid var(--line);border-radius:12px;padding:9px 11px;background:var(--card);cursor:pointer}
.av b{display:block}.av span{font-size:12.5px}
.av.free{border-left:4px solid #2f9b62}.av.busy{border-left:4px solid #e0413a}.av.soon{border-left:4px solid #d9902a}
.gc-board{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.gc-st{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:9px;position:relative;overflow:hidden;min-height:210px}
.gc-st::before{content:"";position:absolute;inset:0 0 auto;height:4px;background:var(--line)}
.gc-st.running::before{background:var(--good)}.gc-st.paused::before{background:var(--warn)}.gc-st.billing::before{background:var(--info)}
.gc-st.warn{border-color:var(--bad);box-shadow:0 0 0 3px var(--bad-soft)}.gc-st.warn::before{background:var(--bad)}
.gc-hd{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.gc-nm{font:800 17px var(--display)}
.gc-timer{font:800 34px/1 var(--display);font-variant-numeric:tabular-nums;letter-spacing:.5px}
.gc-bar{height:6px;border-radius:99px;background:var(--soft);overflow:hidden}.gc-bar i{display:block;height:100%;background:var(--good);transition:width .5s}
.gc-amt{font:800 19px var(--display);color:var(--good)}
.gc-acts{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:auto}.gc-acts .btn{justify-content:center;padding-left:4px;padding-right:4px}
.gc-free{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:var(--ink-3)}
.gc-lp{background:var(--accent-soft);border:1px dashed var(--accent);border-radius:10px;padding:8px 10px;font-size:13px}
.gc-choice{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}
.gc-choice button{padding:24px 10px;border-radius:14px;border:2px solid var(--line);background:var(--card);color:var(--ink);font:800 18px var(--display);cursor:pointer}
.gc-choice button:hover{border-color:var(--accent)}.gc-choice small{display:block;font:500 13px var(--body);color:var(--ink-3);margin-top:6px}
.gc-alarm{animation:gcpulse 1.2s infinite}@keyframes gcpulse{50%{box-shadow:0 0 0 10px var(--bad-soft)}}
.gc-big{font:800 40px/1 var(--display);color:var(--bad);text-align:center;margin:8px 0}
.gc-tot td{border:0!important;padding:4px 8px}.gc-tot tr.g td{font:800 20px var(--display);border-top:1px solid var(--line)!important}
.gc-prow{display:flex;gap:6px;align-items:center;margin-bottom:6px}.gc-prow select{max-width:110px}
.gc-prods{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;max-height:260px;overflow:auto;margin-top:10px}
.gc-prods button{text-align:left;display:flex;flex-direction:column;gap:2px;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);cursor:pointer}
.gc-prods button:disabled{opacity:.45}
.gc-bars{display:flex;align-items:flex-end;gap:3px;height:120px}.gc-bars i{flex:1;background:var(--accent);border-radius:4px 4px 0 0;min-height:2px}
</style>`;

// =====================================================================================
//  Live board
// =====================================================================================
async function loadBoard() { const [b, d] = await Promise.all([rpc("gc_board", { p_business: BID() }), loadDues().catch(() => G.dues)]); G.board = b; G.dues = d; G.at = Date.now(); }
// ---------- unpaid bills: pinned on the live board and dashboard until they are paid ----------
const loadDues = () => q(sb.from("gc_bills").select("id,number,created_at,unpaid_at,customer_name,customer_phone,station_name,station_type,total,paid,due,status,game_amount,items_amount,discount,lp,lines").eq("business_id", BID()).in("status", ["partial", "unpaid"]).gte("due", 0.01).order("unpaid_at", { ascending: false, nullsFirst: false }).order("created_at"));
const ago = (t) => { const h = (Date.now() - Date.parse(t)) / 36e5; return h < 1 ? "just now" : h < 24 ? `${Math.floor(h)} hr ago` : `${Math.floor(h / 24)} day${h < 48 ? "" : "s"} ago`; };
// what a pending bill is for: game time and snacks shown separately (LP: per player)
const dueSplit = (b) => { const g = +b.game_amount > 0 ? +b.total - +b.items_amount : 0, it = +b.total - g;
  const gl = (b.lines || []).some((l) => l.kind === "game" && /frame/i.test(l.desc || "")) ? "🎱 Frame" : /snooker|pool/i.test(b.station_type || "") ? "🎱 Table" : "🎮 Game";
  if (b.lp?.players?.length) return `<div class="small" style="margin-top:2px">${b.lp.players.map((p) => `${esc(p.player)}: 🎮 ${inr(p.game)}${+p.items ? ` + 🍿 ${inr(p.items)}` : ""} = <b>${inr(p.payable)}</b>`).join(" · ")}</div>`;
  return g || it ? `<div class="small" style="margin-top:2px">${g ? `${gl} <b>${inr(g)}</b>` : ""}${g && it ? " · " : ""}${it ? `🍿 Snacks <b>${inr(it)}</b>` : ""}</div>` : ""; };
function duesHtml(rows) {
  if (!rows?.length) return "";
  const tot = rows.reduce((t, b) => t + +b.due, 0), w = ctx().canWrite;
  G.dueSel = new Set([...(G.dueSel || [])].filter((id) => rows.some((b) => b.id === id))); const ns = G.dueSel.size, st = rows.filter((b) => G.dueSel.has(b.id)).reduce((t, b) => t + +b.due, 0);
  return `<div class="card gc-dues" style="margin-top:14px;border-color:var(--warn);border-width:2px"><div class="row" style="justify-content:space-between"><b>📌 Unpaid bills · ${rows.length} · ${inr(tot)} to collect</b><a href="#gbills" class="small" data-dueall>All bills</a></div>
    ${w && rows.length > 1 ? `<div class="row" style="gap:10px;margin-top:8px;flex-wrap:wrap;align-items:center"><label class="check" style="margin:0"><input type="checkbox" data-duesall ${ns === rows.length ? "checked" : ""}> Select all</label>
      <button class="btn sm primary" data-duepaysel ${ns ? "" : "disabled"}>✓ Mark ${ns ? `${ns} selected (${inr(st)})` : "selected"} paid</button></div>` : ""}
    <div class="table-wrap" style="margin-top:8px"><table style="min-width:0"><tbody>${rows.map((b) => `<tr>${w && rows.length > 1 ? `<td style="width:34px;vertical-align:middle"><input type="checkbox" data-duesel="${b.id}" ${G.dueSel.has(b.id) ? "checked" : ""} style="width:22px;height:22px" aria-label="Select ${esc(b.number)}"></td>` : ""}<td><b>${esc(b.customer_name || "Walk-in")}</b> <span class="pill info">${esc(b.station_name || "Counter")}</span> ${dueSplit(b)} <span class="muted small">${esc(prettyPhone(b.customer_phone || ""))}</span><div class="muted small">${esc(b.number)} · ${Date.now() - Date.parse(b.created_at) < 864e5 ? tm(b.created_at) : fmtDT(b.created_at)} · ${ago(b.created_at)}${b.unpaid_at ? ` · <span class="pill warn">↩ marked unpaid ${ago(b.unpaid_at)}</span>` : ""}${+b.paid ? ` · paid ${inr(b.paid)} of ${inr(b.total)}` : ""}</div></td>
      <td class="num" style="color:var(--bad)"><b>${inr2(b.due)}</b></td><td style="text-align:right;white-space:nowrap">${w && b.customer_phone ? `<button class="btn sm wa" data-duewa="${b.id}" title="Send payment reminder on WhatsApp">💬</button> ` : ""}<button class="btn sm" data-dueopen="${b.id}">View</button> <button class="btn sm" data-dueadd="${b.id}" title="Add snacks to this bill">＋ 🍿</button>${w && partOn() ? ` <button class="btn sm" data-duepart="${b.id}" title="Someone paid part of this bill">＋ Part payment</button>` : ""}${w ? ` <button class="btn sm primary" data-duepay="${b.id}">✓ Mark paid</button>` : ""}</td></tr>`).join("")}</tbody></table></div></div>`;
}
// fix how a bill was paid (e.g. entered as cash, was UPI); the amount paid stays the same
function payModeModal(b, pays) {
  const paid = +b.paid, sum = (k) => pays.filter((p) => p.mode === k).reduce((t, p) => t + +p.amount, 0);
  const m = openModal(`<div class="modal-head"><h2>Change payment · ${esc(b.number)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p style="margin-top:-4px">Paid <b>${inr2(paid)}</b>. Change how it was paid; the total stays the same.</p>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0 12px"><button class="btn sm" data-all="cash">All cash</button><button class="btn sm" data-all="upi">All UPI</button><button class="btn sm" data-all="card">All card</button></div>
    <div class="fields"><div class="field"><label>💵 Cash (₹)</label><input id="pm-cash" type="number" inputmode="decimal" min="0" step="1" value="${sum("cash") || ""}"></div>
      <div class="field"><label>📱 UPI / online (₹)</label><input id="pm-upi" type="number" inputmode="decimal" min="0" step="1" value="${sum("upi") || ""}"></div>
      <div class="field"><label>💳 Card (₹)</label><input id="pm-card" type="number" inputmode="decimal" min="0" step="1" value="${sum("card") || ""}"></div></div>
    <p id="pm-sum" style="margin:10px 0 0"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pm-go">✓ Save</button></div>`);
  const v = (id) => Math.max(0, +$(id, m).value || 0), tot = () => v("#pm-cash") + v("#pm-upi") + v("#pm-card");
  const draw = () => { const d = Math.round((paid - tot()) * 100) / 100; $("#pm-sum", m).innerHTML = d === 0 ? '<span style="color:var(--good)">✓ Adds up to ' + inr2(paid) + "</span>" : `<span style="color:var(--bad)">${d > 0 ? inr2(d) + " still to put somewhere" : inr2(-d) + " too much"}</span>`; };
  m.addEventListener("input", draw);
  m.querySelectorAll("[data-all]").forEach((x) => (x.onclick = () => { ["cash", "upi", "card"].forEach((k) => ($(`#pm-${k}`, m).value = k === x.dataset.all ? paid : "")); draw(); }));
  // typing cash fills the rest as UPI (most common fix)
  $("#pm-cash", m).addEventListener("input", () => { $("#pm-upi", m).value = Math.max(0, Math.round((paid - v("#pm-cash") - v("#pm-card")) * 100) / 100) || ""; draw(); });
  draw();
  $("#pm-go", m).onclick = () => guard($("#pm-go", m), async () => { if (Math.round((paid - tot()) * 100) !== 0) throw new Error(`Must add up to ${inr2(paid)}`);
    const nb = await rpc("gc_bill_payments_edit", { p_bill: b.id, p: { cash: v("#pm-cash"), upi: v("#pm-upi"), card: v("#pm-card") } });
    closeModal(); toast("Payment updated"); if (A.isRoute("gbills")) drawBills(); billModal({ ...b, ...nb }); });
}
// discount on an unpaid / part-paid bill
function billDiscModal(b) {
  let kind = "amt"; const sub = +b.subtotal;
  const m = openModal(`<div class="modal-head"><h2>％ Discount · ${esc(b.number)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin-top:-4px">Bill before discount: <b>${inr2(sub)}</b>${+b.paid > 0 ? ` · already paid ${inr2(b.paid)}` : ""}</p>
    <div class="row" style="gap:6px;margin-bottom:8px"><button class="chip" data-k="amt" aria-pressed="true">₹ Amount</button><button class="chip" data-k="pct" aria-pressed="false">% Percent</button>
      ${[5, 10, 20].map((x) => `<button class="chip" data-q="${x}">${x}%</button>`).join("")}</div>
    <div class="field"><label id="bd-l">Discount (₹)</label><input id="bd-v" type="number" inputmode="decimal" min="0" step="1" value="${+b.discount || ""}" placeholder="0"></div>
    <p id="bd-n" style="margin:10px 0 0;font-size:1.15rem"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="bd-go">Save discount</button></div>`);
  const amt = () => { const v = Math.max(0, +$("#bd-v", m).value || 0); return Math.min(sub, kind === "pct" ? Math.round(sub * v) / 100 : v); };
  const draw = () => { const a = amt(); $("#bd-l", m).textContent = kind === "pct" ? "Discount (%)" : "Discount (₹)";
    $("#bd-n", m).innerHTML = a ? `${inr2(sub)} − ${inr2(a)} = <b>${inr2(sub - a)}</b> <span class="muted small">(round-off applied on save)</span>` : `<span class="muted">No discount</span>`; };
  m.querySelectorAll("[data-k]").forEach((x) => (x.onclick = () => { kind = x.dataset.k; m.querySelectorAll("[data-k]").forEach((y) => y.setAttribute("aria-pressed", String(y === x))); $("#bd-v", m).value = ""; draw(); }));
  m.querySelectorAll("[data-q]").forEach((x) => (x.onclick = () => { kind = "pct"; m.querySelectorAll("[data-k]").forEach((y) => y.setAttribute("aria-pressed", String(y.dataset.k === "pct"))); $("#bd-v", m).value = x.dataset.q; draw(); }));
  $("#bd-v", m).addEventListener("input", draw); draw();
  $("#bd-go", m).onclick = () => guard($("#bd-go", m), async () => {
    const nb = await rpc("gc_bill_discount", { p_bill: b.id, p_amount: amt() }); closeModal(); toast(`Discount saved · now ${inr(nb.total)} to collect ${inr(nb.due)}`);
    if (A.isRoute("gbills")) drawBills(); refreshDues(); billModal((await q(sb.from("gc_bills").select("*").eq("id", b.id)))[0]); });
}
// collect a pending bill: cash, UPI and card in any mix (e.g. ₹100 cash + ₹55 UPI)
function payModal(b, after) {
  const due = +b.due;
  const m = openModal(`<div class="modal-head"><h2>Collect · ${esc(b.number)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p style="margin-top:-4px">Pending <b style="color:var(--bad)">${inr2(due)}</b>${b.station_name ? ` · ${esc(b.station_name)}` : ""} · ${esc(b.customer_name || "Walk-in")}</p>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0 12px"><button class="btn sm" data-all="cash">All cash</button><button class="btn sm" data-all="upi">All UPI</button><button class="btn sm" data-all="split">Cash + UPI</button></div>
    <div class="fields"><div class="field"><label>💵 Cash (₹)</label><input id="py-cash" type="number" inputmode="decimal" min="0" step="1" value="${due}"></div>
      <div class="field"><label>📱 UPI / online (₹)</label><input id="py-upi" type="number" inputmode="decimal" min="0" step="1" placeholder="0"></div>
      <div class="field"><label>💳 Card (₹)</label><input id="py-card" type="number" inputmode="decimal" min="0" step="1" placeholder="0"></div></div>
    <p id="py-sum" style="margin:10px 0 0"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="py-go">✓ Save payment</button></div>`);
  const v = (id) => Math.max(0, +$(id, m).value || 0), tot = () => v("#py-cash") + v("#py-upi") + v("#py-card");
  let upiTouched = false;
  const draw = () => { const t = tot(), left = Math.round((due - t) * 100) / 100;
    $("#py-sum", m).innerHTML = `Received <b>${inr2(t)}</b> · ${left > 0 ? `<span style="color:var(--bad)">still pending ${inr2(left)}</span>` : left < 0 ? `<span style="color:var(--bad)">${inr2(-left)} more than pending</span>` : '<span style="color:var(--good)">✓ fully paid</span>'}`; };
  $("#py-cash", m).addEventListener("input", () => { if (!upiTouched) $("#py-upi", m).value = Math.max(0, Math.round((due - v("#py-cash") - v("#py-card")) * 100) / 100) || ""; draw(); });
  $("#py-upi", m).addEventListener("input", () => { upiTouched = true; draw(); }); $("#py-card", m).addEventListener("input", draw);
  m.querySelectorAll("[data-all]").forEach((x) => (x.onclick = () => { const k = x.dataset.all; upiTouched = false; $("#py-card", m).value = "";
    if (k === "cash") { $("#py-cash", m).value = due; $("#py-upi", m).value = ""; } else if (k === "upi") { $("#py-cash", m).value = ""; $("#py-upi", m).value = due; upiTouched = true; }
    else { $("#py-cash", m).value = ""; $("#py-upi", m).value = ""; $("#py-cash", m).focus(); } draw(); }));
  draw();
  $("#py-go", m).onclick = () => guard($("#py-go", m), async () => {
    const parts = [["cash", v("#py-cash")], ["upi", v("#py-upi")], ["card", v("#py-card")]].filter(([, a]) => a > 0), t = tot();
    if (!parts.length) throw new Error("Enter the amount received");
    if (t > due + 0.001) throw new Error(`That's ${inr2(t - due)} more than pending`);
    for (const [mode, a] of parts) await rpc("gc_bill_pay", { p_bill: b.id, p_mode: mode, p_amount: a });
    closeModal(); toast(t >= due - 0.001 ? `${b.number} paid ✓ (${parts.map(([k, a]) => `${k === "upi" ? "UPI" : k} ${inr(a)}`).join(" + ")})` : "Payment saved"); after && after(); });
}
// record part of an unpaid bill (e.g. one player paid ₹120 and left): amount, how, who (optional) and when
function partPayModal(b, after) {
  const due = +b.due; let mode = "cash";
  const loc = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const m = openModal(`<div class="modal-head"><h2>＋ Part payment · ${esc(b.number)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p style="margin-top:-4px">Total <b>${inr2(b.total)}</b> · paid so far <b>${inr2(b.paid)}</b> · left <b style="color:var(--bad)">${inr2(due)}</b></p>
    <div class="fields"><div class="field"><label for="pp-amt">Amount paid now (₹)</label><input id="pp-amt" type="number" inputmode="decimal" min="1" max="${due}" step="1" placeholder="e.g. 120" autofocus></div>
      <div class="field"><label>Paid by</label><div class="row" style="gap:6px">${[["cash", "💵 Cash"], ["upi", "📱 UPI"], ["card", "💳 Card"]].map(([k, l]) => `<button type="button" class="chip" data-pm="${k}" aria-pressed="${k === "cash"}">${l}</button>`).join("")}</div></div>
      <div class="field"><label for="pp-who">Who paid (optional)</label><input id="pp-who" maxlength="60" placeholder="e.g. Rahul"></div>
      <div class="field"><label for="pp-at">Time</label><input id="pp-at" type="datetime-local" value="${loc(new Date())}" max="${loc(new Date())}"></div></div>
    <p id="pp-sum" style="margin:10px 0 0"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pp-go">✓ Save part payment</button></div>`);
  const amt = () => Math.max(0, +$("#pp-amt", m).value || 0);
  const draw = () => { const a = amt(), left = Math.round((due - a) * 100) / 100;
    $("#pp-sum", m).innerHTML = !a ? "" : left < 0 ? `<span style="color:var(--bad)">${inr2(-left)} more than what's left</span>` : left === 0 ? '<span style="color:var(--good)">✓ Bill fully paid</span>' : `Still left after this: <b style="color:var(--bad)">${inr2(left)}</b>`; };
  $("#pp-amt", m).addEventListener("input", draw);
  m.querySelectorAll("[data-pm]").forEach((x) => (x.onclick = () => { mode = x.dataset.pm; m.querySelectorAll("[data-pm]").forEach((y) => y.setAttribute("aria-pressed", String(y === x))); }));
  $("#pp-go", m).onclick = () => guard($("#pp-go", m), async () => {
    const a = amt(); if (!a) throw new Error("Enter the amount paid"); if (a > due + 0.001) throw new Error(`That's more than what's left (${inr2(due)})`);
    const at = $("#pp-at", m).value ? new Date($("#pp-at", m).value).toISOString() : null;
    const nb = await rpc("gc_bill_part_pay", { p_bill: b.id, p_mode: mode, p_amount: a, p_paid_by: $("#pp-who", m).value.trim() || null, p_at: at });
    closeModal(); toast(+nb.due > 0 ? `Saved ${inr(a)} · ${inr(nb.due)} still left on ${b.number}` : `${b.number} paid ✓`); after && after(); });
}
// redraw the pinned list wherever it is on screen (live board, dashboard)
async function refreshDues() { G.dues = await loadDues().catch(() => G.dues); ["#gb-due", "#gd-due"].forEach((id) => { const el = $(id); if (el) el.innerHTML = duesHtml(G.dues); }); }
// mark many pending bills paid at once (same mode for all)
function payManyModal(list) {
  const tot = list.reduce((t, b) => t + +b.due, 0); let mode = "cash";
  const m = openModal(`<div class="modal-head"><h2>Mark ${list.length} bills paid</h2><button class="btn ghost" data-close>Close</button></div>
    <div style="margin:-2px 0 10px"><div class="muted small">Total to collect</div><div style="font-size:2rem;font-weight:800;color:var(--bad);line-height:1.1">${inr2(tot)}</div></div>
    <div class="table-wrap"><table style="min-width:0"><tbody>${list.map((b) => `<tr><td>${esc(b.number)} · ${esc(b.customer_name || "Walk-in")} <span class="pill info">${esc(b.station_name || "Counter")}</span></td><td class="num">${inr2(b.due)}</td></tr>`).join("")}<tr><td><b>Total · ${list.length} bills</b></td><td class="num"><b>${inr2(tot)}</b></td></tr></tbody></table></div>
    <p style="margin:12px 0 6px"><b>Paid by</b></p><div class="row" style="gap:6px;flex-wrap:wrap"><button class="chip" data-md="cash" aria-pressed="true">💵 All cash</button><button class="chip" data-md="upi" aria-pressed="false">📱 All UPI</button><button class="chip" data-md="card" aria-pressed="false">💳 All card</button><button class="chip" data-md="mix" aria-pressed="false">💵+📱 Cash + UPI</button></div>
    <div id="pmn-mix" hidden style="margin-top:10px"><div class="fields"><div class="field"><label>💵 Cash received (₹)</label><input id="pmn-cash" type="number" inputmode="decimal" min="0" step="1" placeholder="0"></div>
      <div class="field"><label>📱 UPI / online (₹)</label><input id="pmn-upi" type="number" inputmode="decimal" min="0" step="1" placeholder="0"></div></div><p id="pmn-sum" class="small" style="margin:6px 0 0"></p></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pmn-go">✓ Mark ${list.length} paid</button></div>`);
  const nv = (id) => Math.max(0, +$(id, m).value || 0);
  const mixDraw = () => { const d = Math.round((tot - nv("#pmn-cash") - nv("#pmn-upi")) * 100) / 100;
    $("#pmn-sum", m).innerHTML = d === 0 ? `<span style="color:var(--good)">✓ Cash ${inr2(nv("#pmn-cash"))} + UPI ${inr2(nv("#pmn-upi"))} = ${inr2(tot)}</span>` : `<span style="color:var(--bad)">${d > 0 ? inr2(d) + " still to put in cash or UPI" : inr2(-d) + " more than the total"}</span>`; };
  $("#pmn-cash", m).addEventListener("input", () => { $("#pmn-upi", m).value = Math.max(0, Math.round((tot - nv("#pmn-cash")) * 100) / 100) || ""; mixDraw(); });
  $("#pmn-upi", m).addEventListener("input", mixDraw);
  m.querySelectorAll("[data-md]").forEach((x) => (x.onclick = () => { mode = x.dataset.md; m.querySelectorAll("[data-md]").forEach((y) => y.setAttribute("aria-pressed", String(y === x)));
    $("#pmn-mix", m).hidden = mode !== "mix"; if (mode === "mix") { mixDraw(); $("#pmn-cash", m).focus(); } }));
  $("#pmn-go", m).onclick = () => guard($("#pmn-go", m), async () => {
    let cashLeft = 0;
    if (mode === "mix") { if (Math.round((tot - nv("#pmn-cash") - nv("#pmn-upi")) * 100) !== 0) throw new Error(`Cash + UPI must add up to ${inr2(tot)}`); cashLeft = nv("#pmn-cash"); }
    let ok = 0; const bad = [];
    for (const b of list) { try {
        // Cash + UPI: cash fills bills one by one, the rest of each bill is UPI
        const parts = mode !== "mix" ? [[mode, +b.due]] : (() => { const c = Math.min(+b.due, cashLeft); cashLeft = Math.round((cashLeft - c) * 100) / 100; return [["cash", c], ["upi", Math.round((+b.due - c) * 100) / 100]].filter(([, a]) => a > 0); })();
        for (const [md, a] of parts) await rpc("gc_bill_pay", { p_bill: b.id, p_mode: md, p_amount: a });
        ok++; G.dueSel.delete(b.id); } catch (er) { bad.push(`${b.number}: ${er.message}`); } }
    closeModal(); await refreshDues();
    const how = mode === "mix" ? `cash ${inr(nv("#pmn-cash"))} + UPI ${inr(nv("#pmn-upi"))}` : `${mode === "upi" ? "UPI" : mode} ${inr(tot)}`;
    if (bad.length) toast(`${ok} paid · ${bad.length} not saved — ${bad[0]}`, "error"); else toast(`${ok} bills paid ✓ (${how})`);
  });
}
function wireDues(el) {
  el.addEventListener("change", (e) => {
    const one = e.target.closest("[data-duesel]"), all = e.target.closest("[data-duesall]"); if (!one && !all) return;
    G.dueSel = G.dueSel || new Set();
    if (one) one.checked ? G.dueSel.add(one.dataset.duesel) : G.dueSel.delete(one.dataset.duesel);
    if (all) G.dueSel = new Set(all.checked ? (G.dues || []).map((b) => b.id) : []);
    const box = e.target.closest(".gc-dues"); if (box) box.outerHTML = duesHtml(G.dues);
  });
  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-duepaysel]")) { const list = (G.dues || []).filter((b) => G.dueSel?.has(b.id)); if (list.length) payManyModal(list); return; }
    const add = e.target.closest("[data-dueadd]"); if (add) return snackModal(null, null, refreshDues, add.dataset.dueadd);
    const pp = e.target.closest("[data-duepart]"); if (pp) { const b = (G.dues || []).find((x) => x.id === pp.dataset.duepart); if (b) partPayModal(b, refreshDues); return; }
    const pay = e.target.closest("[data-duepay]"), op = e.target.closest("[data-dueopen]"), wa = e.target.closest("[data-duewa]"); if (!pay && !op && !wa) return;
    const b = (G.dues || []).find((x) => x.id === (pay || op || wa).dataset[pay ? "duepay" : op ? "dueopen" : "duewa"]); if (!b) return;
    if (op) return guard(op, async () => billModal((await q(sb.from("gc_bills").select("*").eq("id", b.id)))[0]));
    if (wa) return guard(wa, async () => sendWA("due", b.id, b.customer_phone, await dueText(b)));
    payModal(b, refreshDues);
  });
}
const liveOf = (s) => { const d = s.status === "running" ? Date.now() - G.at : 0, active = s.calc.active_ms + d;
  return { active, amount: s.calc.amount + (s.status === "running" ? (s.calc.rate_now * d) / 3600000 : 0), remaining: s.booked_minutes ? s.booked_minutes * 60000 - active : null }; };
const remindAt = () => (G.board?.settings?.reminder_minutes || 15) * 60000;
function drawBoard() {
  const el = $("#gb-view"); if (!el || !G.board) return;
  const b = G.board, t = b.today, w = ctx().canWrite;
  const by = Object.fromEntries(b.sessions.map((s) => [s.station_id, s]));
  el.innerHTML = `<div class="grid g4">${t ? `${A.kpi("Today's sales", inr(t.sales), `${t.bills} bills`)}${A.kpi("Collected today", inr(t.collected), "cash + UPI + card")}` : ""}
      ${A.kpi("Playing now", `${b.sessions.length} / ${b.stations.length}`, "stations in use")}${t ? A.kpi("Pending today", inr(t.due), "pay later") : A.kpi("Bookings next 24 h", b.bookings.length, "")}</div>
    <div id="gb-due">${duesHtml(G.dues)}</div>
    ${b.bookings.length ? `<div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><b>📅 Next 24 hours</b><a href="#gbookings" class="small">All bookings</a></div>
      <div class="chips" style="margin-top:8px">${b.bookings.slice(0, 10).map((k) => `<button type="button" class="chip" data-bk="${k.id}" style="${k.status === "pending" ? "border-color:var(--warn)" : ""}">${bkWhen(k)} · <b>${esc(k.customer_name)}</b> · ${esc(k.station_name || k.station_type || "Any station")} · ${mins(k.minutes)}${k.status === "pending" ? " · ⏳ approve" : ""}</button>${w ? `<button type="button" class="chip" data-bksn="${k.id}" title="Add snacks before the game" style="margin-left:-4px">🍿 ＋ Snacks</button>` : ""}`).join("")}</div></div>` : ""}
    <div id="gb-cnt"></div>
    ${b.low_stock.length ? `<div class="card" style="margin-top:10px;border-color:var(--warn)">⚠️ <b>Low stock:</b> ${b.low_stock.map((p) => `${esc(p.name)} (${p.stock})`).join(", ")}</div>` : ""}
    <div class="row" style="justify-content:space-between;margin:18px 0 10px"><h2 style="margin:0">Stations</h2>
      <div class="row">${w ? `<button class="btn" data-g="sale">🧾 Counter sale</button><button class="btn" data-g="book">📅 New booking</button>` : ""}${owner() ? `<button class="btn" data-g="past" title="Add a game that wasn't started on time">＋ Past entry</button>` : ""}${owner() ? `<a class="btn" href="#gsetup">＋ Station</a>` : ""}</div></div>
    ${b.stations.length ? `<div class="gc-board">${b.stations.map((st) => card(st, by[st.id], w)).join("")}</div>`
      : `<div class="card empty">No stations yet. ${owner() ? `<a href="#gsetup">Add your PS5, PC, VR and pool stations →</a>` : "Ask the owner to add stations."}</div>`}`;
  drawCnt(); tick();
}
function drawCnt() { const el = $("#gb-cnt"), ss = G.stockStat; if (!el || !ss || !+ss.products) { if (el) el.innerHTML = ""; return; }
  const parts = [];
  if (!ss.opening_at && ctx().canWrite) parts.push(`📋 <b>Opening stock count not done yet.</b> <button class="btn sm" data-cnt="opening">Count now</button>`);
  else if (ss.opening_at && !ss.closing_at && new Date().getHours() >= 21 && ctx().canWrite) parts.push(`📋 <b>Closing stock count is due.</b> <button class="btn sm" data-cnt="closing">Count now</button>`);
  if (+ss.to_check && owner()) parts.push(`⚠️ <b>${ss.to_check} stock difference${+ss.to_check === 1 ? "" : "s"} to check.</b> <button class="btn sm danger" data-cnt="review">Review</button>`);
  el.innerHTML = parts.map((x) => `<div class="card" style="margin-top:10px;border-color:var(--warn);padding:10px 14px">${x}</div>`).join("");
  wireCountCard(el, async () => { G.stockStat = await rpc("gc_stock_status", { p_business: BID() }).catch(() => G.stockStat); drawCnt(); }); }
// ---------- bookings on the board ----------
const bkWhen = (k) => { const d = new Date(k.start_at), today = new Date().toDateString() === d.toDateString(); return (today ? "" : d.toLocaleDateString("en-IN", { weekday: "short" }) + " ") + tm(k.start_at); };
const bkIn = (k) => { const m = Math.round((Date.parse(k.start_at) - Date.now()) / 60000); return m > 0 ? `in ${mins(m)}` : m === 0 ? "now" : `${mins(-m)} late`; };
const nextBooking = (st) => (G.board?.bookings || []).filter((k) => (k.station_id === st.id || (!k.station_id && k.station_type === st.type)) && Date.parse(k.start_at) + k.minutes * 60000 > Date.now())
  .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))[0];
function bookingView(k, after) {
  const st = (G.board?.stations || []).find((x) => x.id === k.station_id), w = ctx().canWrite;
  const m = openModal(`<div class="modal-head"><h2>📅 ${esc(k.customer_name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="list"><div class="item"><span class="grow">When</span><b>${fmtDT(k.start_at)} <span class="muted">(${bkIn(k)})</span></b></div>
      <div class="item"><span class="grow">Station</span><b>${esc(k.station_name || st?.name || k.station_type || "Any station")}</b></div>
      <div class="item"><span class="grow">Time</span><b>${mins(k.minutes)} · until ${tm(new Date(Date.parse(k.start_at) + k.minutes * 60000).toISOString())}</b></div>
      <div class="item"><span class="grow">Players</span><b>${k.players}</b></div>
      <div class="item"><span class="grow">Mobile</span><b>${k.customer_phone ? esc(prettyPhone(k.customer_phone)) : "—"}</b></div>
      <div class="item"><span class="grow">Status</span><span class="pill ${BK[k.status]}">${k.status.replace("_", "-")}</span>${k.source === "online" ? ' <span class="pill">🌐 online</span>' : ""}</div>
      ${k.notes ? `<div class="item"><span class="grow">Notes</span><span>${esc(k.notes)}</span></div>` : ""}
      ${["pending", "confirmed"].includes(k.status) ? `<div class="item"><span class="grow">🍿 Snacks before the game<div class="muted small" id="bk-sn">…</div></span>${w ? `<button class="btn sm" id="bk-snack">＋ Snacks</button>` : ""}</div>` : ""}</div>
    <div class="modal-foot">${w && ["pending", "confirmed"].includes(k.status) ? `${k.status === "pending" ? `<button class="btn" data-bka="confirmed">✓ Approve</button>` : ""}<button class="btn ghost" data-bka="no_show">No-show</button><button class="btn ghost" data-bka="cancelled">Cancel booking</button><button class="btn" id="bk-edit">✎ Edit time</button><button class="btn primary" id="bk-start">▶ Start</button>` : `<button class="btn primary" data-close>Done</button>`}</div>`);
  $$("[data-bka]", m).forEach((b) => (b.onclick = () => guard(b, async () => { await rpc("gc_booking_save", { p_business: BID(), p: { id: k.id, status: b.dataset.bka } });
    const r = ["confirmed", "cancelled"].includes(b.dataset.bka) ? await viaAddon("booking", k.id) : {}; closeModal(); toast(r.ok ? "Updated · customer told on WhatsApp" : "Updated"); after ? after() : refresh(); })));
  const sb2 = $("#bk-start", m); if (sb2) sb2.onclick = () => startBooking(k);
  const ed = $("#bk-edit", m); if (ed) ed.onclick = () => { const t = ist16(k.start_at);
    bookingModal(after, { __start: k.start_at, __type: k.station_type || null, id: k.id, customer_name: k.customer_name, customer_phone: k.customer_phone || "", date: t.slice(0, 10), time: t.slice(11, 16), station_id: k.station_id || "", minutes: k.minutes, players: k.players, notes: k.notes || "" }); };
  const sn = $("#bk-sn", m);
  if (sn) rpc("gc_booking_items", { p_booking: k.id }).then((v) => { const g = {}; v.calc.items.forEach((i) => (g[i.name] = (g[i.name] || 0) + +i.qty)); const it = Object.entries(g); sn.innerHTML = it.length ? `${it.map(([n, q]) => `${q}× ${esc(n)}`).join(", ")} · <b>${inr(v.calc.items_total)}</b>` : "None yet. Add what they take while waiting."; }).catch(() => (sn.textContent = ""));
  const sa = $("#bk-snack", m); if (sa) sa.onclick = () => snackModal(null, k, () => bookingView(k, after));
}
// pick a free station for a booking, then the usual start flow
async function startBooking(k) {
  await loadBoard().catch(err); const free = G.board.stations.filter((x) => !G.board.sessions.some((y) => y.station_id === x.id));
  if (!free.length) return toast("No station is free right now", "error");
  const pre = free.find((x) => x.id === k.station_id) || free.find((x) => x.type === k.station_type);
  if (pre && pre.id === k.station_id) return startFlow(pre, k);
  const m = openModal(`<div class="modal-head"><h2>Start booking · ${esc(k.customer_name)}</h2><button class="btn ghost" data-close>Close</button></div>${k.station_id ? `<p class="small" style="color:var(--warn)">The booked station isn't free. Pick another.</p>` : ""}<div class="field"><label>Station</label><select id="g-bs">${free.map((x) => `<option value="${x.id}" ${x.id === (pre || free[0]).id ? "selected" : ""}>${esc(x.name)} (${esc(x.type)})</option>`).join("")}</select></div><div class="modal-foot"><button class="btn primary" id="g-go">Next</button></div>`);
  $("#g-go", m).onclick = () => startFlow(free.find((x) => x.id === $("#g-bs", m).value), k);
}
function card(st, s, w) {
  if (!s) { const nb = nextBooking(st), soon = nb && Date.parse(nb.start_at) - Date.now() < 3 * 3600000;
    return `<div class="gc-st"><div class="gc-hd"><div><div class="gc-nm">${esc(st.name)}</div><div class="muted small">${esc(st.type)} · ${inr(st.rate)}/hr</div></div><span class="pill ${soon ? "warn" : ""}">${soon ? "Booked soon" : "Free"}</span></div>
    ${soon ? `<button type="button" class="card" data-bk="${nb.id}" style="width:100%;text-align:left;margin:8px 0 0;padding:8px 10px;border-color:var(--warn);cursor:pointer">📅 <b>${esc(nb.customer_name)}</b> · ${bkWhen(nb)} <span class="muted">(${bkIn(nb)})</span> · ${mins(nb.minutes)}${nb.status === "pending" ? ' · <span class="pill warn">approve</span>' : ""}</button>` : ""}
    <div class="gc-free"><div style="font-size:34px">🎮</div>${w ? `<div class="row" style="justify-content:center">${soon ? `<button class="btn primary" data-g="startbk" data-bkid="${nb.id}">▶ Start ${esc(nb.customer_name.split(" ")[0])}'s booking</button>` : ""}<button class="btn ${soon ? "" : "primary"}" data-g="start" data-st="${st.id}">▶ ${soon ? "Walk-in" : "Start session"}</button></div>` : ""}</div></div>`; }
  const c = s.calc, games = c.segments.filter((x) => !x.open).length;
  const lp = s.is_lp ? `<div class="gc-lp"><div class="row" style="justify-content:space-between"><b>🏆 LP: ${s.lp_players.map(esc).join(" vs ")}</b><span>${games} game${games === 1 ? "" : "s"}</span></div>
    <div class="muted">Since last split: <b data-gl="${s.id}">—</b></div>
    <div>${(() => { const pl = s.lp_players, common = c.items.filter((i) => !i.assigned_to).reduce((t, i) => t + i.qty * i.price, 0) / (pl.length || 1);
      return pl.map((p) => { const g = +(c.per_player[p] || 0), sn = c.items.filter((i) => i.assigned_to === p).reduce((t, i) => t + i.qty * i.price, 0) + common;
        return `${esc(p)}: 🎮 ${inr(g)}${sn ? ` + 🍿 ${inr(sn)}` : ""}${sn ? ` = <b>${inr(g + sn)}</b>` : ""}`; }).join(" · "); })()}</div></div>` : "";
  const ig = {}; c.items.forEach((i) => (ig[i.name] = (ig[i.name] || 0) + +i.qty));
  const items = c.items.length ? `<div class="muted small">🍿 ${Object.entries(ig).map(([n, q]) => `${q}× ${esc(n)}`).join(", ")} · ${inr(c.items_total)}</div>` : "";
  const offers = offersFor(s), offBtn = !s.game && offers.length ? `<button class="btn sm" data-g="offer" data-s="${s.id}" title="Charge the offer price from the start">❄ ${esc(offers.length === 1 ? offers[0].name : "Offer")}</button>` : "";
  const acts = !w ? "" : s.status === "billing"
    ? `<button class="btn sm" data-g="resume" data-s="${s.id}">↺ Resume</button><button class="btn sm" data-g="more" data-s="${s.id}">⋯ More</button><button class="btn sm primary" data-g="bill" data-s="${s.id}">🧾 Bill</button>`
    : `${s.status === "paused" ? `<button class="btn sm primary" data-g="resume" data-s="${s.id}">▶ Resume</button>` : `<button class="btn sm" data-g="pause" data-s="${s.id}">⏸ Pause</button>`}
       <button class="btn sm" data-g="extend" data-s="${s.id}">＋ Time</button><button class="btn sm" data-g="snack" data-s="${s.id}">🍿 Snack</button>${+st.included_players === 1 && +st.extra_player_rate > 0 && !s.is_lp && !s.game && s.players <= 2 ? `<button class="btn sm" data-g="duo" data-s="${s.id}" title="Change players for the whole game">${s.players === 2 ? "👤 Make Solo" : "👥 Make Duo"}</button>` : ""}
       ${s.is_lp ? `<button class="btn sm primary" data-g="split" data-s="${s.id}">✂ LP split</button>` : `<button class="btn sm" data-g="edit" data-s="${s.id}">✎ Edit</button>${s.source === "khelomore" ? "" : `<button class="btn sm" data-g="mklp" data-s="${s.id}" title="Customer says it's an LP match">🏆 Make LP</button>`}`}${offBtn}
       <button class="btn sm" data-g="more" data-s="${s.id}">⋯ More</button><button class="btn sm primary" data-g="stop" data-s="${s.id}" style="background:var(--good);border-color:var(--good)">■ Stop & bill</button>`;
  return `<div class="gc-st ${s.status}" data-gc="${s.id}">
    <div class="gc-hd"><div><div class="gc-nm">${esc(st.name)}</div><div class="muted small">${esc(st.type)} · ${s.source === "khelomore" ? '<span class="pill info">📱 KheloMore −4%</span> ' : ""}${s.game ? `🕹️ <b>${esc(s.game)}</b>` : +st.included_players === 1 && +st.extra_player_rate > 0 && s.players <= 2 && !s.is_lp ? (s.players === 2 ? "Duo" : "Solo") : `${s.players} player${s.players > 1 ? "s" : ""}`}</div></div>
      <div class="row" style="gap:4px">${s.is_lp ? '<span class="pill acc">LP</span>' : ""}<span class="pill ${s.status === "running" ? "good" : s.status === "paused" ? "warn" : "info"}">${s.status === "billing" ? "stopped" : s.status}</span></div></div>
    <div class="muted small">${esc(s.customer_name || "Walk-in")}${s.customer_phone ? " · " + esc(prettyPhone(s.customer_phone)) : ""} · from ${tm(s.start_at)}</div>
    <div class="gc-timer" data-gt="${s.id}">0:00</div>
    ${s.booked_minutes ? `<div class="gc-bar"><i data-gb="${s.id}"></i></div><div class="small" data-gr="${s.id}"></div>` : `<div class="muted small">Open time (no fixed duration)</div>`}
    <div class="row" style="justify-content:space-between"><span class="small">${inr(c.rate_now)}/hr ${c.rule_now ? `<span class="pill warn">${esc(c.rule_now)}</span>` : ""}</span><span class="gc-amt" data-ga="${s.id}">${inr(c.amount)}</span></div>
    ${lp}${items}<div class="gc-acts">${acts}</div></div>`;
}
function tick() {
  if (!A.isRoute("gboard") || !G.board) return;
  for (const s of G.board.sessions) {
    const L = liveOf(s), t = $(`[data-gt="${s.id}"]`); if (!t) continue;
    t.textContent = dur(L.active);
    const a = $(`[data-ga="${s.id}"]`); if (a) a.textContent = "≈" + inr(L.amount);
    if (s.booked_minutes) {
      const warn = s.status === "running" && L.remaining <= remindAt();
      const bar = $(`[data-gb="${s.id}"]`); if (bar) { bar.style.width = Math.min(100, (L.active / (s.booked_minutes * 60000)) * 100) + "%"; bar.style.background = warn ? "var(--bad)" : "var(--good)"; }
      const r = $(`[data-gr="${s.id}"]`); if (r) r.innerHTML = L.remaining > 0 ? `<span class="${warn ? "" : "muted"}" style="${warn ? "color:var(--bad);font-weight:700" : ""}">⏳ ${dur(L.remaining)} left of ${mins(s.booked_minutes)}</span>`
        : `<span style="color:var(--bad);font-weight:700">⏰ Over by ${dur(-L.remaining)}</span>`;
      $(`[data-gc="${s.id}"]`)?.classList.toggle("warn", warn);
      const key = `${s.id}:${s.booked_minutes}`;
      if (warn && !G.dismissed[key] && !G.reminderOpen && !modalOpen() && ctx().canWrite) reminder(s, key);
    }
    if (s.status === "paused" && s.paused_at && ctx().canWrite && !G.reminderOpen && !modalOpen()) {
      const since = Date.now() - Date.parse(s.paused_at), next = G.pauseAsk[s.id + s.paused_at] || 3 * 60000;
      if (since >= next) pausedAsk(s, since);
    }
    if (s.is_lp) { const el = $(`[data-gl="${s.id}"]`); if (el) { const done = s.calc.segments.filter((x) => !x.open);
      el.textContent = `${dur(L.active - done.reduce((t2, x) => t2 + x.minutes * 60000, 0))} · ≈${inr(L.amount - done.reduce((t2, x) => t2 + x.amount, 0))}`; } }
  }
}
function startLive() {
  stopLive();
  G.ticker = setInterval(() => (A.isRoute("gboard") ? tick() : stopLive()), 1000);
  G.poll = setInterval(async () => { if (!A.isRoute("gboard")) return stopLive(); if (modalOpen()) return; try { await loadBoard(); drawBoard(); } catch {} }, 20000);
  try { // instant refresh when another staff phone changes a session (Supabase Realtime)
    if (sb.channel) G.chan = sb.channel("gc-" + BID()).on("postgres_changes", { event: "*", schema: "public", table: "gc_sessions", filter: `business_id=eq.${BID()}` },
      async () => { if (!A.isRoute("gboard") || modalOpen()) return; try { await loadBoard(); drawBoard(); } catch {} }).subscribe();
  } catch {}
}
function stopLive() { clearInterval(G.ticker); clearInterval(G.poll); G.ticker = G.poll = null; try { G.chan && sb.removeChannel(G.chan); } catch {} G.chan = null; }
const findS = (id) => G.board?.sessions.find((s) => s.id === id);
async function refresh() { await loadBoard(); drawBoard(); }

document.addEventListener("click", async (e) => {
  const bks = e.target.closest("[data-bksn]"); if (bks && $("#gb-view")?.contains(bks)) { const k = (G.board?.bookings || []).find((x) => x.id === bks.dataset.bksn); if (k) return snackModal(null, k, refresh); }
  const bk = e.target.closest("[data-bk]"); if (bk && $("#gb-view")?.contains(bk) && !e.target.closest("[data-g]")) { const k = (G.board?.bookings || []).find((x) => x.id === bk.dataset.bk); if (k) return bookingView(k); }
  const b = e.target.closest("[data-g]"); if (!b || !$("#main")?.contains(b)) return;
  const a = b.dataset.g, s = b.dataset.s ? findS(b.dataset.s) : null;
  if (a === "start") { const st = G.board.stations.find((x) => x.id === b.dataset.st), nb = nextBooking(st);
    if (nb && Date.parse(nb.start_at) - Date.now() < 60 * 60000) return clashModal(st, nb);
    return startFlow(st); }
  if (a === "startbk") { const k = G.board.bookings.find((x) => x.id === b.dataset.bkid); if (k) return startBooking(k); }
  if (a === "pause" || a === "resume") return guard(b, async () => { await rpc("gc_action", { p_session: s.id, p_action: a, p: {} }); await refresh(); });
  if (a === "extend") return extendModal(s);
  if (a === "snack") return snackModal(s.id);
  if (a === "split") return splitModal(s.id);
  if (a === "mklp") return makeLP(s);
  if (a === "offer") return offerSwitch(s);
  if (a === "duo") return guard(b, async () => { const n = s.players === 2 ? 1 : 2; await rpc("gc_action", { p_session: s.id, p_action: "update", p: { players: n } }); toast(n === 2 ? "Now Duo · Duo price for the whole game" : "Now Solo · Solo price for the whole game"); await refresh(); });
  if (a === "edit") return editModal(s);
  if (a === "more") return moreModal(s);
  if (a === "stop" || a === "bill") return checkout(s.id, b);
  if (a === "sale") return counterSale();
  if (a === "past") return pastEntry();
  if (a === "book") return bookingModal();
});

// ---------- start: "Is this match an LP?" popup first ----------
// ---------- owner: add a game that wasn't started on time (e.g. snooker 10–11 entered at 12) ----------
async function pastEntry() {
  if (!G.board) await loadBoard().catch(err); const sts = G.board?.stations || []; if (!sts.length) return toast("Add stations first", "error");
  const prods = (await q(sb.from("gc_products").select("id,name,price,stock,track_stock,category,active").eq("business_id", BID()).order("category").order("name")).catch(() => [])) || [];
  const now = new Date(Date.now() + 5.5 * 36e5), hh = now.getUTCHours(), d = now.toISOString().slice(0, 10), pad = (n) => String(n).padStart(2, "0");
  const items = []; let qt = null, own = null;
  const m = openModal(`<div class="modal-head"><h2>＋ Add past entry</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small" style="margin-top:-4px">For a game that wasn't started on the app. The price is worked out from your rates at that time, and the bill is dated when it was played.</p>
    <div class="fields"><div class="field"><label>Station</label><select id="pe-st">${sts.map((x) => `<option value="${x.id}">${esc(x.name)} (${esc(x.type)})</option>`).join("")}</select></div>
      <div class="field"><label>Date</label><input id="pe-d" type="date" value="${d}" max="${d}"></div>
      <div class="field"><label>From</label><input id="pe-a" type="time" value="${pad((hh + 22) % 24)}:00"></div><div class="field"><label>To</label><input id="pe-z" type="time" value="${pad((hh + 23) % 24)}:00"></div>
      <div class="field"><label>Players</label><input id="pe-pl" type="number" min="1" max="32" value="1"></div><div class="field"><label>Customer name</label><input id="g-cname"></div>
      <div class="field"><label>WhatsApp number</label>${phoneInput("g-cph")}</div><div class="field"><label>Note</label><input id="pe-n" placeholder="e.g. power cut, entered later"></div></div>
    <div class="card" style="margin-top:10px;padding:10px 12px" id="pe-q"></div>
    <div class="field" style="margin-top:10px"><label>Food, drinks & other items (optional)</label>
      ${prods.length ? `<div class="row" style="flex-wrap:nowrap;gap:6px"><select id="pe-p" style="flex:1"><option value="">Pick from your items…</option>${[...new Set(prods.map((x) => x.category || "Other"))].map((c) => `<optgroup label="${esc(c)}">${prods.filter((x) => (x.category || "Other") === c).map((x) => `<option value="${x.id}">${esc(x.name)} · ${inr(x.price)}${x.active ? "" : " (hidden)"}</option>`).join("")}</optgroup>`).join("")}</select><input id="pe-pq" type="number" min="1" value="1" style="width:70px" title="Qty"><button class="btn" id="pe-pa">Add</button></div>` : ""}
      <div class="row" style="flex-wrap:nowrap;gap:6px;margin-top:6px"><input id="pe-on" placeholder="Something else, e.g. Maggi, cue rent" style="flex:1"><input id="pe-op" type="number" min="0" step="1" placeholder="₹ each" style="width:90px"><input id="pe-oq" type="number" min="1" value="1" style="width:70px" title="Qty"><button class="btn" id="pe-oa">Add</button></div>
      <div id="pe-il" class="small" style="margin-top:6px"></div></div>
    <div class="fields" style="margin-top:6px">${discField()}</div>
    <table class="gc-tot" style="width:100%;margin-top:8px"><tbody id="g-tots"></tbody></table><div id="g-pays"></div>
    <label class="check" id="pe-ovl" hidden style="margin-top:8px"><input type="checkbox" id="pe-ok"> <span>Add anyway</span></label><p class="err" id="pe-err"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pe-go">✓ Add & make bill</button></div>`, { wide: true });
  const times = () => { const day = $("#pe-d", m).value, a = new Date(`${day}T${$("#pe-a", m).value || "00:00"}:00+05:30`); let z = new Date(`${day}T${$("#pe-z", m).value || "00:00"}:00+05:30`); if (z <= a) z = new Date(z.getTime() + 864e5); return [a, z]; };
  const game = () => (own != null ? own : qt ? +qt.amount : 0), snacks = () => items.reduce((t, x) => t + x.qty * x.price, 0), sub = () => +(game() + snacks()).toFixed(2);
  const draw = () => { const t = totals(sub(), discOf(m, sub()));
    $("#g-tots", m).innerHTML = `<tr><td>Gaming</td><td class="num">${inr2(game())}</td></tr>${snacks() ? `<tr><td>Snacks</td><td class="num">${inr2(snacks())}</td></tr>` : ""}${discRow(m, sub())}${t.t ? `<tr><td>GST ${t.t}%${t.incl ? " (included)" : ""}</td><td class="num">${inr2(t.tax)}</td></tr>` : ""}${Math.abs(t.round) >= 0.01 ? `<tr><td>Round off</td><td class="num">${inr2(t.round)}</td></tr>` : ""}<tr class="g"><td>Total</td><td class="num">${inr(t.total)}</td></tr>`;
    const il = $("#pe-il", m); if (il) il.innerHTML = items.map((x, i) => `<span class="pill">${esc(x.name)} × ${x.qty} · ${inr(x.qty * x.price)} <a href="javascript:void 0" data-rmi="${i}">✕</a></span>`).join(" ");
    m.syncPay && m.syncPay(); };
  const quote = async () => { const [a, z] = times(); own = null;
    try { qt = await rpc("gc_past_quote", { p_business: BID(), p_station: $("#pe-st", m).value, p_from: a.toISOString(), p_to: z.toISOString(), p_players: +$("#pe-pl", m).value || 1 }); }
    catch (e) { qt = null; $("#pe-q", m).innerHTML = `<span class="err">${esc(e.message)}</span>`; draw(); return; }
    const ov = qt.overlap; $("#pe-ovl", m).hidden = !ov;
    $("#pe-q", m).innerHTML = `<div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:6px"><div><b>${tm(a.toISOString())} – ${tm(z.toISOString())}</b> · ${mins(qt.minutes)}${qt.charged_minutes !== qt.minutes ? ` (charged ${qt.charged_minutes} min)` : ""}
        <div class="muted small">${qt.by_rule.map((r) => `${esc(r.rule)} ${mins(r.minutes)}`).join(" · ")}</div></div>
      <div class="row" style="flex-wrap:nowrap;gap:6px">Gaming ₹ <input id="pe-amt" type="number" min="0" step="1" value="${Math.round(qt.amount * 100) / 100}" style="width:100px"></div></div>
      ${ov ? `<p class="small" style="color:var(--bad);margin:6px 0 0">⚠️ This station already has a game recorded at that time (${ov.map((o) => `${tm(o.from)}–${tm(o.to)}${o.customer ? " " + esc(o.customer) : ""}`).join(", ")}).</p>` : ""}`;
    $("#pe-amt", m).oninput = (e) => { own = e.target.value === "" ? null : +e.target.value; draw(); };
    draw(); };
  const getPays = payBox(m, { total: () => totals(sub(), discOf(m, sub())).total }); wireDisc(m, draw);
  ["#pe-st", "#pe-d", "#pe-a", "#pe-z", "#pe-pl"].forEach((x) => $(x, m).addEventListener("change", quote));
  const pa = $("#pe-pa", m); if (pa) pa.onclick = () => { const p = prods.find((x) => x.id === $("#pe-p", m).value); if (!p) return; items.push({ product_id: p.id, name: p.name, price: +p.price, qty: Math.max(1, +$("#pe-pq", m).value || 1) }); $("#pe-p", m).value = ""; $("#pe-pq", m).value = 1; draw(); };
  $("#pe-oa", m).onclick = () => { const n = $("#pe-on", m).value.trim(), pr = +$("#pe-op", m).value; if (!n) return toast("Type what it was", "error"); if (!(pr > 0)) return toast("Enter the price", "error");
    items.push({ name: n, price: pr, qty: Math.max(1, +$("#pe-oq", m).value || 1) }); $("#pe-on", m).value = ""; $("#pe-op", m).value = ""; $("#pe-oq", m).value = 1; draw(); };
  m.addEventListener("click", (e) => { const r = e.target.closest("[data-rmi]"); if (r) { items.splice(+r.dataset.rmi, 1); draw(); } });
  await quote();
  $("#pe-go", m).onclick = () => guard($("#pe-go", m), async () => { const [a, z] = times(); if (z > new Date(Date.now() + 120000)) throw new Error("The end time is in the future. Use Start session for a game that is still on.");
    const bl = await rpc("gc_past_entry", { p_business: BID(), p: { station_id: $("#pe-st", m).value, start_at: a.toISOString(), end_at: z.toISOString(), players: +$("#pe-pl", m).value || 1,
      customer_name: $("#g-cname", m).value.trim(), customer_phone: readPhone("g-cph", m), amount: own != null ? own : null, items: items.map(({ product_id, name, price, qty }) => (product_id ? { product_id, qty } : { name, price, qty })),
      discount: discOf(m, sub()), payments: getPays(), notes: $("#pe-n", m).value.trim(), allow_overlap: $("#pe-ok", m).checked } });
    closeModal(); toast("Past entry added"); if ($("#gi-view")) drawBills(); else refresh(); billDone(bl, false); });
}

// Walk-in on a station booked within the hour: check first
function clashModal(st, k) {
  const m = openModal(`<div class="modal-head"><h2>⚠️ ${esc(st.name)} is booked soon</h2><button class="btn ghost" data-close>Close</button></div>
    <p><b>${esc(k.customer_name)}</b> booked it for <b>${bkWhen(k)}</b> (${bkIn(k)}) for ${mins(k.minutes)}.</p><p class="muted">A walk-in now may still be playing when they arrive.</p>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:8px"><button class="btn primary" id="cl-bk">▶ This is ${esc(k.customer_name.split(" ")[0])}'s booking</button><button class="btn" id="cl-walk">Start walk-in anyway</button></div>`);
  $("#cl-bk", m).onclick = () => startFlow(st, k);
  $("#cl-walk", m).onclick = () => startFlow(st, null, true);
}
async function startFlow(st, booking, skipCheck) {
  // Booking started before its time: confirm once
  if (booking && !skipCheck) { const early = Math.round((Date.parse(booking.start_at) - Date.now()) / 60000);
    if (early > 5) { const ok = await confirmBox(`Start ${booking.customer_name}'s booking early?`, `The booking is for ${bkWhen(booking)}, ${mins(early)} from now. The timer starts now and the booked ${mins(booking.minutes)} count from now.`, "Yes, start now");
      if (!ok) return; booking = { ...booking, _early: early }; } }
  const nowT = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(11, 16);
  const dow = new Date(Date.now() + 5.5 * 36e5).getUTCDay() || 7;   // 1 = Monday … 7 = Sunday (India time)
  const games = (st.games || []).filter((g) => (!g.from || nowT >= g.from) && (!g.until || nowT < g.until) && (!g.days || g.days.includes(dow))), duo = +st.included_players === 1 && +st.extra_player_rate > 0;
  const m = duo ? openModal(`<div class="modal-head"><h2>Start ${esc(st.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <h3 style="margin-top:4px">What are they playing?</h3>
    <div class="gc-choice">${duo ? `<button data-pre='{"players":1}'>🎮 Solo<small>${inr(st.rate)}/hr</small></button><button data-pre='{"players":2}'>👥 Duo<small>${inr(+st.rate + +st.extra_player_rate)}/hr</small></button>` : `<button data-pre='{}'>🎮 Normal<small>${inr(st.rate)}/hr</small></button>`}
      ${games.map((g, i) => `<button data-game="${i}">🕹️ ${esc(g.name)}<small>${inr(g.rate)}/hr</small></button>`).join("")}<button data-km="1">📱 KheloMore booking<small>Normal price, 4% off the table bill automatically</small></button></div>
    <p class="muted small" style="margin:8px 0 0">Happy hour and night prices apply on their own. <a href="javascript:void 0" data-lp="1">LP match instead</a></p>`)
    : openModal(`<div class="modal-head"><h2>Start ${esc(st.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin:0">${esc(st.type)} · ${inr(st.rate)}/hr</p><h3 style="margin-top:16px">Is this match an LP?</h3>
    <div class="gc-choice"><button data-lp="1">🏆 Yes, LP<small>Loser pays: split the time game by game and note winners</small></button><button data-lp="0">🎮 No<small>Normal timed session</small></button><button data-km="1">📱 KheloMore booking<small>Normal price, 4% off the table bill automatically</small></button></div>`);
  // stations with offers but no Solo/Duo (e.g. snooker winter offer): LP or not first, then which price
  const offerStep = (lp) => { const m2 = openModal(`<div class="modal-head"><h2>${lp ? "🏆 LP match" : "🎮 Normal"} · ${esc(st.name)}</h2><button class="btn ghost" data-close>Close</button></div>
      <h3 style="margin-top:4px">Which price?</h3>
      <div class="gc-choice"><button data-off="">🎮 Normal<small>${inr(st.rate)}/hr · happy hour and night prices apply</small></button>
        ${games.map((g, i) => `<button data-off="${i}">🕹️ ${esc(g.name)}<small>${inr(g.rate)}/hr</small></button>`).join("")}</div>`);
    $$("[data-off]", m2).forEach((x) => (x.onclick = () => startForm(st, lp, booking, x.dataset.off === "" ? {} : { game: games[+x.dataset.off].name }))); };
  $$("[data-lp]", m).forEach((x) => (x.onclick = () => (!duo && games.length ? offerStep(x.dataset.lp === "1") : startForm(st, x.dataset.lp === "1", booking))));
  $$("[data-pre]", m).forEach((x) => (x.onclick = () => startForm(st, false, booking, JSON.parse(x.dataset.pre))));
  $$("[data-km]", m).forEach((x) => (x.onclick = () => startForm(st, false, booking, { source: "khelomore" })));
  $$("[data-game]", m).forEach((x) => (x.onclick = () => startForm(st, false, booking, { players: 1, game: games[+x.dataset.game].name })));
  if (booking) $(".modal-head", m).insertAdjacentHTML("afterend", `<div class="card" style="padding:8px 12px;margin:0 0 8px">📅 Booking: <b>${esc(booking.customer_name)}</b> · ${bkWhen(booking)} · ${mins(booking.minutes)} · ${booking.players} player${booking.players === 1 ? "" : "s"}${booking.notes ? ` · ${esc(booking.notes)}` : ""}${booking._early ? ` · <span class="pill warn">${mins(booking._early)} early</span>` : ""}</div>`);
}
function durPick(def) {
  return `<div class="field" style="grid-column:1/-1"><label>Booked time (staff get a popup ${G.board?.settings?.reminder_minutes || 15} min before it ends)</label>
    <div class="chips" id="g-dur">${chips([["0", "Open"], ["30", "30 min"], ["60", "1 hr"], ["90", "1.5 hr"], ["120", "2 hr"], ["180", "3 hr"]], [String(def)])}<input id="g-durc" type="number" min="1" placeholder="Other (min)" style="width:120px"></div></div>`;
}
const readDur = (m) => +($("#g-durc", m).value || picked($("#g-dur", m))[0] || 0);
function custHint(m, id, onFound) {
  const box = $("#g-cinfo", m); if (!box) return;
  m.addEventListener("input", async (e) => {
    if (!e.target.closest(`#${id}`) && !e.target.closest(`[data-phone-for="${id}"]`) && e.target.id !== id) return;
    const ph = readPhone(id, m); if (!ph || ph.length < 11) { box.innerHTML = ""; return; }
    const c = await q(sb.from("customers").select("id,name,visits,stamps,spend").eq("business_id", BID()).eq("phone", ph).maybeSingle()).catch(() => null);
    box.innerHTML = c ? `<span class="pill good">Regular: ${esc(c.name)} · ${c.visits} visits</span>` : `<span class="pill">New customer</span>`;
    if (c && onFound) onFound(c);
  });
}
function startForm(st, lp, booking, pre = {}) {
  const late = booking ? Math.floor((Date.now() - Date.parse(booking.start_at)) / 60000) : 0;
  const m = openModal(`<div class="modal-head"><h2>${lp ? `🏆 LP match${pre.game ? ` · ${esc(pre.game)}` : ""}` : pre.game ? `🕹️ ${esc(pre.game)}` : pre.source === "khelomore" ? "📱 KheloMore booking" : pre.players === 1 ? "🎮 Solo" : pre.players === 2 ? "👥 Duo" : "🎮 New session"} · ${esc(st.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="g-sf"><div class="fields">
    ${lp ? `<div class="field" style="grid-column:1/-1"><label>Player names <b style="color:var(--bad)">· required for LP</b></label><div class="grid" id="g-lpp" style="grid-template-columns:1fr 1fr;gap:8px">
        <input class="g-lpn" placeholder="Player 1" required><input class="g-lpn" placeholder="Player 2" required></div>
        <button type="button" class="btn sm" id="g-addp" style="margin-top:8px;align-self:flex-start">＋ Add player</button></div>`
      : `<div class="field"><label>Customer name</label><input id="g-name" value="${esc(booking?.customer_name || "")}"></div>
         <div class="field"><label>Players</label><input id="g-pl" type="number" min="1" max="16" value="${pre.players || booking?.players || 1}"></div>`}
    <div class="field"><label>WhatsApp number (bill & reminders)</label>${phoneInput("g-ph", { value: booking?.customer_phone || "" })}</div>
    ${lp ? `<div class="field"><label>Bill to (optional)</label><input id="g-name" placeholder="Player 1 vs Player 2"></div>` : "<div></div>"}
    <div id="g-cinfo" class="row" style="grid-column:1/-1"></div>
    ${durPick(booking?.minutes || 60)}
    ${late ? `<div class="field" style="grid-column:1/-1"><label>⏰ They came ${mins(late)} late. Start the timer from</label><div class="chips" id="g-from">${chips([["now", `Now · ${tm(new Date().toISOString())}`], ["booking", `Booked time · ${tm(booking.start_at)}`]], ["now"])}</div>
      <div class="muted small" style="margin-top:4px">Booked time charges the ${mins(late)} they missed too.</div></div>` : ""}
    <div class="field" style="grid-column:1/-1"><label>Notes</label><input id="g-notes" value="${esc([booking?.notes, booking?._early ? `Started ${mins(booking._early)} before the booking` : ""].filter(Boolean).join(" · "))}"></div></div>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">▶ Start timer</button></div></form>`, { wide: true });
  pick($("#g-dur", m), { onChange: () => ($("#g-durc", m).value = "") });
  let from = "now"; if (late > 0) pick($("#g-from", m), { onChange: (v) => (from = v[0] || "now") });
  custHint(m, "g-ph", (c) => { const n = $("#g-name", m); if (n && !n.value && !lp) n.value = c.name; });
  if (lp) $("#g-addp", m).onclick = () => { const i = document.createElement("input"); i.className = "g-lpn"; i.placeholder = `Player ${$$(".g-lpn", m).length + 1}`; $("#g-lpp", m).appendChild(i); i.focus(); };
  $("#g-sf", m).onsubmit = (e) => { e.preventDefault(); guard($("button.primary", m), async () => {
    const p = { station_id: st.id, customer_name: $("#g-name", m)?.value.trim() || "", customer_phone: readPhone("g-ph", m) || "", players: +($("#g-pl", m)?.value || 1),
      booked_minutes: readDur(m), notes: $("#g-notes", m).value, booking_id: booking?.id || null, start_from: late > 0 ? from : "now", game: pre.game || null };
    if (lp) { p.is_lp = true; p.lp_players = $$(".g-lpn", m).map((i) => i.value.trim()).filter(Boolean); if (p.lp_players.length < 2) throw new Error("Enter at least 2 player names for an LP match"); }
    const ns = await rpc("gc_start", { p_business: BID(), p });
    if (pre.source === "khelomore" && ns?.id) await rpc("gc_set_source", { p_session: ns.id, p_source: "khelomore" }).catch((e2) => toast(`Started, but not marked KheloMore: ${e2.message}`, "error"));
    closeModal(); toast(`${st.name} started${pre.source === "khelomore" ? " · KheloMore booking" : ""}`);
    if (A.isRoute("gboard")) await refresh(); else location.hash = "#gboard";
  }); };
}

// ---------- LP split ----------
async function splitModal(sid) {
  const s = await rpc("gc_session", { p_session: sid }).catch(err); if (!s) return;
  const c = s.calc, pl = s.lp_players, done = c.segments.filter((x) => !x.open), pp = pl.map((p) => [p, p]);
  const m = openModal(`<div class="modal-head"><h2>✂ LP split · ${esc(c.station.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="gc-lp" style="font-size:15px">Since the last split: <b>${c.tail ? mins(c.tail.minutes) : "0m"}</b> · about <b>${inr(c.tail?.amount || 0)}</b>
      <div class="muted small">This time goes on the player(s) you pick below. The timer keeps running.</div></div>
    <h3 style="margin-top:14px">Who won?</h3><div class="chips" id="g-win">${chips([...pp, ["Draw", "🤝 Draw"]])}</div>
    <h3 style="margin-top:14px">Put this time on</h3><div class="chips" id="g-pay">${chips(pp)}</div>
    <p class="muted small">Picking a winner selects the other player(s). Pick more than one to share it equally.</p>
    <div class="field" style="max-width:260px;margin-top:10px"><label>Charge for this frame (₹)</label><input id="g-fp" type="number" min="0" step="1" value="${Math.round(c.tail?.amount || 0)}"><div class="muted small">Timer price ${inr(c.tail?.amount || 0)}. Change it to charge more or less.</div></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="g-go">Save split</button></div>
    ${done.length ? `<h3 style="margin-top:16px">Games so far</h3><div class="table-wrap"><table><thead><tr><th>#</th><th>Time</th><th>Winner</th><th>Paid by</th><th class="num">Amount</th></tr></thead><tbody>
      ${done.map((g, i) => `<tr><td>${i + 1}</td><td>${tm(g.from_at)}–${tm(g.to_at)} (${mins(g.minutes)})</td><td>${esc(g.winner || "—")}</td><td>${esc(g.payers.join(" + "))}</td><td class="num">${inr(g.amount)}${g.price_set ? ` <span class="pill warn" title="Timer price ${inr(g.auto_amount)}">set</span>` : ""} <button class="btn sm ghost" data-fp="${g.id}" data-a="${g.amount}" data-auto="${g.auto_amount}" title="Change price">✎</button></td></tr>`).join("")}</tbody></table></div>
      <div class="row" style="justify-content:space-between;margin-top:10px"><div class="chips">${Object.entries(c.per_player).map(([p, a]) => `<span class="pill acc">${esc(p)}: ${inr(a)}</span>`).join("")}</div><button class="btn sm" id="g-undo">↶ Undo last split</button></div>` : ""}`, { wide: true });
  const win = $("#g-win", m), pay = $("#g-pay", m);
  pick(win, { onChange: (w) => $$("button", pay).forEach((x) => x.setAttribute("aria-pressed", !!w[0] && w[0] !== "Draw" && x.dataset.v !== w[0])) });
  pick(pay, { multi: true });
  $("#g-go", m).onclick = () => guard($("#g-go", m), async () => {
    const payers = picked(pay); if (!payers.length) throw new Error("Pick who pays for this time");
    const fp = $("#g-fp", m).value.trim(), price = fp === "" || Math.round(+fp) === Math.round(c.tail?.amount || 0) ? null : +fp;
    await rpc("gc_lp_split", { p_session: sid, p_winner: picked(win)[0] || "", p_payers: payers, p_price: price }); closeModal(); toast("Split saved"); await refresh(); });
  $$("[data-fp]", m).forEach((b) => (b.onclick = () => formModal({ title: "Frame price", submitLabel: "Save", values: { price: Math.round(+b.dataset.a) },
    fields: [{ key: "price", label: `Charge for this frame (₹) · timer price ${inr(b.dataset.auto)}`, type: "number", step: "1", help: "Leave empty to go back to the timer price." }],
    onSave: async (v) => { await rpc("gc_lp_price", { p_segment: +b.dataset.fp, p_price: v.price === "" || v.price == null ? null : +v.price }); toast("Frame price saved"); refresh(); splitModal(sid); } })));
  const u = $("#g-undo", m); if (u) u.onclick = () => guard(u, async () => { await rpc("gc_lp_undo", { p_session: sid }); closeModal(); toast("Last split removed"); await refresh(); });
}

// ---------- extend, edit, more ----------
function extendModal(s) {
  const m = openModal(`<div class="modal-head"><h2>＋ Add time · ${esc(s.calc.station.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted">Booked now: ${s.booked_minutes ? mins(s.booked_minutes) : "open time"}</p><div class="chips" id="g-ex">${chips([["15", "+15m"], ["30", "+30m"], ["60", "+1 hr"], ["90", "+1.5 hr"], ["120", "+2 hr"]])}</div>
    <div class="field" style="margin-top:10px"><label>Other (minutes)</label><input id="g-exc" type="number" min="1"></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="g-go">Add time</button></div>`);
  pick($("#g-ex", m));
  $("#g-go", m).onclick = () => guard($("#g-go", m), async () => { const v = +($("#g-exc", m).value || picked($("#g-ex", m))[0] || 0); if (!v) throw new Error("Choose how much time");
    await rpc("gc_action", { p_session: s.id, p_action: "extend", p: { minutes: v } }); closeModal(); toast(`Added ${mins(v)}`); await refresh(); });
}
const ist16 = (t) => new Date(Date.parse(t) + 5.5 * 36e5).toISOString().slice(0, 16);
function editModal(s) {
  const canStart = owner() && ["running", "paused", "billing"].includes(s.status);
  formModal({ title: `Edit · ${s.calc.station.name}`, submitLabel: "Save",
    fields: [{ key: "customer_name", label: "Customer name" }, { key: "customer_phone", label: "WhatsApp number", type: "phone" },
      { key: "players", label: "Players", type: "number", min: 1 }, { key: "booked_minutes", label: "Booked minutes (0 = open)", type: "number", min: 0 },
      ...(canStart ? [{ key: "start_local", label: "🔒 Started at (owner)", type: "datetime-local" }] : []), { key: "notes", label: "Notes", full: true }],
    values: { customer_name: s.customer_name, customer_phone: s.customer_phone || "", players: s.players, booked_minutes: s.booked_minutes, notes: s.notes, start_local: ist16(s.start_at) },
    onSave: async (v) => { const { start_local, ...rest } = v;
      if (canStart && start_local && start_local !== ist16(s.start_at)) await rpc("gc_set_start", { p_session: s.id, p_start: new Date(start_local + ":00+05:30").toISOString() });
      await rpc("gc_action", { p_session: s.id, p_action: "update", p: rest }); toast("Saved"); refresh(); } });
}
// offers (e.g. winter offer) this game can switch to: set on its station, and the game started inside the offer's days and hours
function offersFor(s) {
  const st = (G.board?.stations || []).find((x) => x.id === s.station_id); if (!st || !(st.games || []).length) return [];
  const ist = new Date(Date.parse(s.start_at) + 5.5 * 36e5), t = ist.toISOString().slice(11, 16), dow = ist.getUTCDay() || 7;
  return st.games.filter((g) => (g.from || g.until || g.days) && (!g.from || t >= g.from) && (!g.until || t < g.until) && (!g.days || g.days.includes(dow)));
}
async function offerSwitch(s) {
  const offers = offersFor(s); if (!offers.length) return;
  const pick1 = async (g) => { if (!(await confirmBox(`Switch to ${g.name}?`, `${esc(s.calc.station.name)} will be charged ${inr(g.rate)}/hr from the start (${tm(s.start_at)}) instead of ${inr(s.calc.rate_hour)}/hr.`, `❄ ${g.name}`))) return;
    guard(null, async () => { await rpc("gc_set_game", { p_session: s.id, p_game: g.name }); toast(`Now on ${g.name} · ${inr(g.rate)}/hr`); await refresh(); }); };
  if (offers.length === 1) return pick1(offers[0]);
  const m = openModal(`<div class="modal-head"><h2>Switch price · ${esc(s.calc.station.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="gc-choice">${offers.map((g, i) => `<button data-of="${i}">❄ ${esc(g.name)}<small>${inr(g.rate)}/hr from the start</small></button>`).join("")}</div>`);
  m.querySelectorAll("[data-of]").forEach((x) => (x.onclick = () => { closeModal(); pick1(offers[+x.dataset.of]); }));
}
// normal game → LP match (the customer tells after starting); time so far is the first game, split it with ✂ LP split
function makeLP(s) {
  const first = (s.customer_name || "").split(/\s+vs\s+/i)[0].trim();
  const m = openModal(`<div class="modal-head"><h2>🏆 Make LP · ${esc(s.calc.station.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small" style="margin-top:-4px">Started ${tm(s.start_at)}. The time played so far becomes the first game. Use ✂ LP split to say who lost it.</p>
    <div class="field"><label>Player names</label><div id="ml-p" class="fields" style="grid-template-columns:1fr 1fr">${[first, ""].map((v, i) => `<input class="ml-n" placeholder="Player ${i + 1}" value="${esc(v)}">`).join("")}</div>
      <button type="button" class="btn sm" id="ml-add" style="margin-top:6px">＋ Add player</button></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ml-go">🏆 Make LP</button></div>`);
  $("#ml-add", m).onclick = () => { const i = m.querySelectorAll(".ml-n").length; $("#ml-p", m).insertAdjacentHTML("beforeend", `<input class="ml-n" placeholder="Player ${i + 1}">`); m.querySelectorAll(".ml-n")[i].focus(); };
  setTimeout(() => (first ? m.querySelectorAll(".ml-n")[1] : m.querySelector(".ml-n")).focus(), 50);
  $("#ml-go", m).onclick = () => guard($("#ml-go", m), async () => { const pl = [...m.querySelectorAll(".ml-n")].map((x) => x.value.trim()).filter(Boolean);
    if (pl.length < 2) throw new Error("Enter at least 2 player names");
    await rpc("gc_make_lp", { p_session: s.id, p_players: pl }); closeModal(); toast("Now an LP match 🏆"); await refresh(); });
}
function moreModal(s) {
  const free = G.board.stations.filter((st) => !G.board.sessions.some((x) => x.station_id === st.id));
  const m = openModal(`<div class="modal-head"><h2>${esc(s.calc.station.name)}</h2><button class="btn ghost" data-close>Close</button></div><div class="grid" style="gap:8px">
    <button class="btn" data-m="edit">✎ Customer, players, booked time</button>${s.is_lp ? `<button class="btn" data-m="split">✂ LP games so far</button>` : s.source === "khelomore" ? `<button class="btn" data-m="km0">↩ Not a KheloMore booking (no 4% off)</button>` : `<button class="btn" data-m="mklp">🏆 Make it an LP match</button><button class="btn" data-m="km1">📱 This is a KheloMore booking (4% off table)</button>`}${s.game ? `<button class="btn" data-m="normal">↩ Back to normal price (not ${esc(s.game)})</button>` : ""}
    <button class="btn" data-m="snack">🍿 Snacks on this session</button>${s.customer_phone ? `<button class="btn wa" data-m="wa">💬 Time reminder on WhatsApp</button>` : ""}
    <div class="row"><select id="g-to" style="flex:1"><option value="">Move to another station…</option>${free.map((st) => `<option value="${st.id}">${esc(st.name)} (${esc(st.type)})</option>`).join("")}</select><button class="btn" data-m="move">Move</button></div>
    <button class="btn danger" data-m="cancel">✕ Cancel session (no bill)</button></div>`);
  m.onclick = async (e) => { const x = e.target.closest("[data-m]")?.dataset.m; if (!x) return;
    if (x === "edit") return editModal(s); if (x === "split") return splitModal(s.id); if (x === "snack") return snackModal(s.id);
    if (x === "wa") return remindWA(s); if (x === "mklp") return makeLP(s);
    if (x === "km1" || x === "km0") return guard(null, async () => { await rpc("gc_set_source", { p_session: s.id, p_source: x === "km1" ? "khelomore" : null }); closeModal(); toast(x === "km1" ? "Marked as KheloMore booking · 4% off the table bill" : "Not KheloMore any more"); await refresh(); });
    if (x === "normal") return guard(null, async () => { await rpc("gc_set_game", { p_session: s.id, p_game: null }); closeModal(); toast("Back to normal price"); await refresh(); });
    if (x === "move") { const v = $("#g-to", m).value; if (!v) return toast("Pick a station", "error");
      const to = G.board.stations.find((t) => t.id === v), duoSt = to && +to.included_players === 1 && +to.extra_player_rate > 0 && !s.is_lp;
      const doMove = (players) => guard(null, async () => { await rpc("gc_action", { p_session: s.id, p_action: "transfer", p: { station_id: v } });
        if (players) await rpc("gc_action", { p_session: s.id, p_action: "update", p: { players } });
        closeModal(); toast(`Moved to ${to?.name || "station"}${players ? (players === 2 ? " · Duo" : " · Solo") : ""}`); await refresh(); });
      if (!duoSt) return doMove(null);
      const q = openModal(`<div class="modal-head"><h2>Move to ${esc(to.name)}</h2><button class="btn ghost" data-close>Close</button></div><p style="margin-top:-4px">Solo or Duo?</p>
        <div class="gc-choice"><button data-pl="1">👤 Solo<small>${inr(+to.rate)}/hr</small></button><button data-pl="2">👥 Duo<small>${inr(+to.rate + +to.extra_player_rate)}/hr</small></button></div>`);
      return $$("[data-pl]", q).forEach((y) => (y.onclick = () => doMove(+y.dataset.pl))); }
    if (x === "cancel") formModal({ title: "Cancel session", submitLabel: "Cancel session", fields: [{ key: "reason", label: "Reason", required: true, full: true }],
      onSave: async (v) => { await rpc("gc_action", { p_session: s.id, p_action: "cancel", p: v }); toast("Session cancelled"); refresh(); } });
  };
}

// ---------- WhatsApp: add-on sends from the Branditude number; otherwise a free link from the club's own phone ----------
async function viaAddon(kind, ref) {
  if (!hasWA() || !sb.functions) return { skipped: "addon" };
  const { data, error } = await sb.functions.invoke("gc-notify", { body: { business_id: BID(), kind, ref } });
  if (error) { let j = null; try { j = await error.context?.json?.(); } catch {} return { error: j?.error || error.message }; }
  return data || {};
}
function waLink(phone, text) { window.open(`https://wa.me/${String(phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`, "_blank"); }
async function sendWA(kind, ref, phone, text) {
  const r = await viaAddon(kind, ref);
  if (r.ok) return toast("✅ Sent on WhatsApp (1 credit)");
  if (r.skipped && r.skipped !== "addon") toast(`Couldn't send automatically: ${r.skipped}. Opening WhatsApp on this phone…`);
  else if (r.error) toast(`WhatsApp: ${r.error}. Opening WhatsApp on this phone…`, "error");
  waLink(phone, text);
}
async function billText(bl) { const s = await site(); return `Hi ${(bl.customer_name || "there").split(" ")[0]}, thank you for playing at ${biz().name}. Your bill ${bl.number} for ${inr(bl.total)}: ${s}/g.html?t=${bl.token}${bl.due > 0 ? ` (pending ${inr(bl.due)})` : ""} How was your time? Rate us: ${s}/f.html?b=${biz().slug}`; }
async function dueText(bl) { const s = await site(); return `Hi ${(bl.customer_name || "there").split(" ")[0]}, a reminder from ${biz().name}: ${inr(bl.due)} is still pending on bill ${bl.number}. See the bill here: ${s}/g.html?t=${bl.token} Thank you!`; }
function remindWA(s) { const L = liveOf(s);
  return sendWA("reminder", s.id, s.customer_phone, `Hi ${(s.customer_name || "there").split(" ")[0]}, your time on ${s.calc.station.name} at ${biz().name} ends in ${Math.max(0, Math.round(L.remaining / 60000))} minutes. Want to keep playing? Just tell us at the counter.`); }

// ---------- 15 minutes left popup ----------
// Paused for 3 minutes or more: still paused? Asks again every 3 minutes.
function pausedAsk(s, since) {
  G.reminderOpen = true; beep(2);
  const m = openModal(`<div class="modal-head"><h2>⏸ ${esc(s.calc.station.name)} is paused</h2></div>
    <p style="text-align:center;margin:0">${esc(s.customer_name || "Walk-in")} · paused for <b id="g-pz">${dur(since)}</b></p>
    <h3 style="text-align:center;margin:14px 0">Still paused?</h3>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:8px"><button class="btn" id="g-pyes">Yes, keep paused</button><button class="btn primary" id="g-pno">No, start the timer</button></div>
    <div class="modal-foot"><button class="btn ghost" id="g-pbill">■ Stop & bill</button></div>`);
  m.classList.add("gc-alarm");
  const iv = setInterval(() => { const el = $("#g-pz"); if (!el) return end(false); el.textContent = dur(Date.now() - Date.parse(s.paused_at)); }, 1000);
  const end = (close = true) => { clearInterval(iv); G.reminderOpen = false; G.pauseAsk[s.id + s.paused_at] = Date.now() - Date.parse(s.paused_at) + 3 * 60000; if (close) closeModal(); };
  $("#g-pyes", m).onclick = () => end();
  $("#g-pno", m).onclick = () => guard($("#g-pno", m), async () => { await rpc("gc_action", { p_session: s.id, p_action: "resume", p: {} }); end(); toast("Timer started"); await refresh(); });
  $("#g-pbill", m).onclick = () => { end(); checkout(s.id, null); };
}
function reminder(s, key) {
  G.reminderOpen = true; beep(3);
  const L = liveOf(s);
  const m = openModal(`<div class="modal-head"><h2>⏰ ${Math.max(0, Math.round(L.remaining / 60000))} minutes left on ${esc(s.calc.station.name)}</h2></div>
    <p class="muted" style="text-align:center">${esc(s.customer_name || "Walk-in")}${s.customer_phone ? " · " + esc(prettyPhone(s.customer_phone)) : ""} · booked ${mins(s.booked_minutes)} from ${tm(s.start_at)}</p>
    <div class="gc-big" id="g-rem">${dur(L.remaining)}</div><p style="text-align:center">Remind the customer and ask if they want more time.</p>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:8px">${s.customer_phone ? `<button class="btn wa" id="g-wa">💬 WhatsApp reminder</button>` : `<button class="btn" disabled>No number for WhatsApp</button>`}
      <button class="btn primary" id="g-more">＋ Add time</button><button class="btn" id="g-30">+30 min</button><button class="btn" id="g-60">+1 hour</button></div>
    <div class="modal-foot"><button class="btn" id="g-ok">✓ Reminded</button></div>`);
  m.classList.add("gc-alarm");
  const iv = setInterval(() => { const x = liveOf(findS(s.id) || s), el = $("#g-rem"); if (!el) { clearInterval(iv); G.reminderOpen = false; G.dismissed[key] = 1; save(); return; } el.textContent = x.remaining > 0 ? dur(x.remaining) : "Time over"; }, 1000);
  const save = () => { try { localStorage.setItem("gc_dismissed", JSON.stringify(G.dismissed)); } catch {} };
  const done = () => { G.dismissed[key] = 1; save(); clearInterval(iv); G.reminderOpen = false; closeModal(); };
  $("#g-ok", m).onclick = done;
  const w = $("#g-wa", m); if (w) w.onclick = () => guard(w, () => remindWA(s));
  $("#g-more", m).onclick = () => { done(); extendModal(s); };
  const add = (v) => guard(null, async () => { await rpc("gc_action", { p_session: s.id, p_action: "extend", p: { minutes: v } }); done(); toast(`Added ${mins(v)}`); await refresh(); });
  $("#g-30", m).onclick = () => add(30); $("#g-60", m).onclick = () => add(60);
}

// ---------- snacks ----------
async function products(force) { if (!G.products || force) G.products = await q(sb.from("gc_products").select("*").eq("business_id", BID()).eq("active", true).order("category").order("name")); return G.products; }
// sid = a running game; bk = a booking not started yet (snacks wait on the booking and move onto the game when it starts)
// billId = a bill already made (e.g. unpaid): snacks are added to it and its total and due go up
async function snackModal(sid, bk, onDone, billId) {
  const [prods, s] = await Promise.all([products(true), billId ? rpc("gc_bill_items", { p_bill: billId }) : bk ? rpc("gc_booking_items", { p_booking: bk.id }) : rpc("gc_session", { p_session: sid })]).catch((e) => (err(e), [])); if (!s) return;
  const addItem = (p) => (billId ? rpc("gc_bill_item_add", { p_bill: billId, p }) : bk ? rpc("gc_booking_item_add", { p_booking: bk.id, p }) : rpc("gc_item_add", { p_session: sid, p }));
  const delItem = (id) => (billId ? rpc("gc_bill_item_remove", { p_item: id }) : bk ? rpc("gc_booking_item_remove", { p_item: id }) : rpc("gc_item_remove", { p_item: id }));
  const pl = s.is_lp ? s.lp_players : [];
  const m = openModal(`<div class="modal-head"><h2>🍿 Snacks · ${esc(s.calc.station.name)}${bk ? ` <span class="muted small">before the game</span>` : billId ? ` <span class="muted small">add to bill</span>` : ""}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="row"><input id="g-q" placeholder="Search…" style="flex:1"><span class="muted small">Qty</span><input id="g-qty" type="number" min="1" value="1" style="width:70px"></div>
    ${catBar(prods, G.board?.settings)}
    ${pl.length ? `<div class="field" style="margin-top:10px"><label>Charge to (LP)</label><div class="chips" id="g-who">${chips([["", "Shared"], ...pl.map((p) => [p, p])], [""])}</div></div>` : ""}
    <div class="gc-prods" id="g-pl"></div>
    <details style="margin-top:10px"><summary class="muted">Something not in the list</summary><div class="row" style="margin-top:8px"><input id="g-cn" placeholder="Item" style="flex:1"><input id="g-cp" type="number" placeholder="Price" style="width:100px"><button class="btn" id="g-ca">Add</button></div></details>
    ${bk ? `<p class="small muted" style="margin:10px 0 0">These go on ${esc(bk.customer_name)}'s bill and show under the timer once the game starts.</p>` : ""}${billId ? `<p class="small" style="margin:10px 0 0" id="g-billtot">Bill total <b>${inr2(s.bill.total)}</b> · to collect <b style="color:var(--bad)">${inr2(s.bill.due)}</b></p>` : ""}<h3 style="margin-top:14px">${billId ? "Added to this bill" : bk ? "On this booking" : "On this session"}</h3><div id="g-cur"></div>`, { wide: true });
  if (pl.length) pick($("#g-who", m));
  const who = () => (pl.length ? picked($("#g-who", m))[0] || null : null);
  let cat = ""; const cb = $("#g-cat", m); if (cb) pick(cb, { onChange: (v) => { cat = v[0] || ""; list(); } });
  const list = () => { const t = $("#g-q", m).value.toLowerCase();
    $("#g-pl", m).innerHTML = prods.filter((p) => p.name.toLowerCase().includes(t) && (!cat || p.category === cat)).map((p) => `<button data-p="${p.id}" ${p.track_stock && p.stock <= 0 ? "disabled" : ""}><b>${esc(p.name)}</b><span class="muted small">${inr(p.price)}${p.track_stock ? ` · ${p.stock} left` : ""}</span></button>`).join("")
      || `<p class="muted">No items yet.${canStock() ? ` Add them in <a href="#gstock">Snacks & stock</a>.` : ""}</p>`; };
  // Same item added several times shows as one line with a total; + adds one more, − takes one off.
  let lines = [];
  const cur = (v) => { const g = new Map();
    v.calc.items.forEach((i) => { const k = [i.product_id || "", i.name, +i.price, i.assigned_to || ""].join("|"); const x = g.get(k); if (x) { x.qty += +i.qty; x.ids.push(i.id); } else g.set(k, { ...i, qty: +i.qty, ids: [i.id] }); });
    lines = [...g.values()];
    if (v.bill && $("#g-billtot", m)) $("#g-billtot", m).innerHTML = `Bill total <b>${inr2(v.bill.total)}</b> · to collect <b style="color:var(--bad)">${inr2(v.bill.due)}</b>`;
    $("#g-cur", m).innerHTML = lines.length ? `<div class="table-wrap"><table style="min-width:0"><tbody>${lines.map((i, n) => `<tr><td>${i.qty}× ${esc(i.name)} ${i.assigned_to ? `<span class="pill acc">${esc(i.assigned_to)}</span>` : ""}</td><td class="num">${inr(i.qty * i.price)}</td><td style="text-align:right;white-space:nowrap"><button class="btn sm" style="min-width:38px;font-size:17px" data-dec="${n}" title="Remove one" aria-label="Remove one ${esc(i.name)}">−</button> <button class="btn sm primary" style="min-width:38px;font-size:17px" data-inc="${n}" title="Add one more" aria-label="Add one more ${esc(i.name)}">+</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nothing yet.</p>`; };
  list(); cur(s); $("#g-q", m).oninput = list;
  const add = (p) => guard(null, async () => { const v = await addItem({ ...p, qty: +($("#g-qty", m).value || 1), assigned_to: who() }); toast("Added"); cur(v);
    if (p.product_id) { const x = prods.find((y) => y.id === p.product_id); if (x?.track_stock) x.stock -= +($("#g-qty", m).value || 1); list(); } loadBoard().then(() => {}).catch(() => {}); });
  $("#g-pl", m).onclick = (e) => { const b = e.target.closest("[data-p]"); if (b) add({ product_id: b.dataset.p }); };
  $("#g-ca", m).onclick = () => add({ name: $("#g-cn", m).value, price: +($("#g-cp", m).value || 0) });
  $("#g-cur", m).onclick = (e) => {
    const inc = e.target.closest("[data-inc]"), dec = e.target.closest("[data-dec]");
    if (inc) { const i = lines[+inc.dataset.inc]; if (!i) return;
      guard(inc, async () => { const v = await addItem(i.product_id ? { product_id: i.product_id, qty: 1, assigned_to: i.assigned_to || null } : { name: i.name, price: +i.price, qty: 1, assigned_to: i.assigned_to || null }); toast(`+1 ${i.name}`); cur(v);
        const x = i.product_id && prods.find((y) => y.id === i.product_id); if (x?.track_stock) { x.stock -= 1; list(); } loadBoard().catch(() => {}); }); }
    if (dec) { const i = lines[+dec.dataset.dec]; if (!i) return;
      guard(dec, async () => { const v = await delItem(i.ids[i.ids.length - 1]); cur(v);
        const x = i.product_id && prods.find((y) => y.id === i.product_id); if (x?.track_stock) { x.stock = (await products(true)).find((y) => y.id === x.id)?.stock ?? x.stock; list(); } loadBoard().catch(() => {}); }); } };
  m.addEventListener("click", (e) => { if (!e.target.closest("[data-close]")) return; if (onDone) return setTimeout(onDone, 60); if (A.isRoute("gboard")) refresh(); });
}

// ---------- billing ----------
// ---------- discount: ₹ or %, with quick % buttons ----------
const discField = () => !canDisc() ? "" : `<div class="field"><label>Discount</label><div class="row" style="flex-wrap:nowrap"><input id="g-disc" type="number" min="0" step="0.01" value="0"><select id="g-dt" style="width:70px" aria-label="Discount in rupees or percent"><option value="amt">₹</option><option value="pct">%</option></select></div>
  <div class="chips" id="g-dq" style="margin-top:6px">${[5, 10, 15, 20].map((v) => `<button type="button" class="chip" data-dq="${v}">${v}%</button>`).join("")}</div></div>`;
const discOf = (m, base) => { const v = Math.max(0, +($("#g-disc", m)?.value || 0)); return +Math.min(base, $("#g-dt", m)?.value === "pct" ? (base * Math.min(v, 100)) / 100 : v).toFixed(2); };
const discRow = (m, base) => { const d = discOf(m, base); if (!d) return ""; const pct = base ? (d / base) * 100 : 0;
  return `<tr><td>Discount ${$("#g-dt", m)?.value === "pct" ? `${+(+$("#g-disc", m).value).toFixed(2)}%` : `(${+pct.toFixed(1)}%)`}</td><td class="num">−${inr2(d)}</td></tr>`; };
function wireDisc(m, draw) {
  if (!$("#g-disc", m)) return;
  ["#g-disc", "#g-dt"].forEach((x) => { const el = $(x, m); el.addEventListener("input", () => { syncQuick(); draw(); }); el.addEventListener("change", () => { syncQuick(); draw(); }); });
  const syncQuick = () => $$("#g-dq [data-dq]", m).forEach((b) => b.setAttribute("aria-pressed", $("#g-dt", m).value === "pct" && +$("#g-disc", m).value === +b.dataset.dq));
  $("#g-dq", m).onclick = (e) => { const b = e.target.closest("[data-dq]"); if (!b) return; const on = b.getAttribute("aria-pressed") === "true";
    $("#g-dt", m).value = "pct"; $("#g-disc", m).value = on ? 0 : b.dataset.dq; syncQuick(); draw(); };
  syncQuick();
}
function totals(sub, disc) {
  const cf = G.board?.settings || { tax_percent: 18, tax_inclusive: false }, t = +cf.tax_percent || 0, taxable = Math.max(0, sub - disc);
  let tax, total; if (cf.tax_inclusive) { total = taxable; tax = total - total / (1 + t / 100); } else { tax = (taxable * t) / 100; total = taxable + tax; }
  const to = +cf.round_to || 1, x = +total.toFixed(2) / to, r = to > 1 ? (cf.round_mode === "nearest" ? Math.round(x) : Math.ceil(x)) * to : Math.round(total); return { tax, round: r - total, total: r, t, incl: cf.tax_inclusive };
}
function payBox(m, { players = [], total, shares }) {
  const box = $("#g-pays", m);
  const row = (mode = "cash", amt = "", by = "") => `<div class="gc-prow"><select class="g-pm">${["cash", "upi", "card"].map((x) => `<option value="${x}" ${x === mode ? "selected" : ""}>${x.toUpperCase()}</option>`).join("")}</select>
    <input class="g-pa" type="number" step="0.01" min="0" placeholder="Amount" value="${amt}" style="flex:1">${players.length ? `<select class="g-pb"><option value="">Paid by…</option>${players.map((p) => `<option ${p === by ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>` : ""}<button type="button" class="btn sm" data-rm>✕</button></div>`;
  box.innerHTML = `<label class="muted small" style="font-weight:600">Payment</label><div class="chips" id="g-pq">${chips([["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["split", "Split"], ...(players.length ? [["lp", "Each player pays"]] : []), ["later", "Keep unpaid (pay later)"]], ["cash"])}</div>
    <div id="g-prows" style="margin-top:8px"></div><button type="button" class="btn sm" id="g-addpay">＋ Payment</button><div id="g-due" style="margin-top:8px;font-weight:700"></div>`;
  const set = (rows) => { $("#g-prows", m).innerHTML = rows.map((r) => row(...r)).join(""); upd(); };
  const upd = () => { const paid = $$(".g-pa", m).reduce((t, i) => t + +(i.value || 0), 0), T = total();
    $("#g-due", m).innerHTML = paid >= T ? (paid > T ? `<span style="color:var(--good)">Give back ${inr2(paid - T)} change</span>` : `<span style="color:var(--good)">✓ Fully paid</span>`) : `<span style="color:var(--warn)">Pending (pay later): ${inr2(T - paid)}</span>`; };
  const mode = () => picked($("#g-pq", m))[0];
  m.syncPay = () => { const k = mode(); if (["cash", "upi", "card"].includes(k)) set([[k, total()]]); else if (k === "lp") set(shares().map((x) => ["cash", x.amount, x.player])); else upd(); };
  pick($("#g-pq", m), { onChange: (v) => { const k = v[0]; if (k === "split") set([["cash", ""], ["upi", ""]]); else if (k === "later") set([]); else m.syncPay(); } });
  box.addEventListener("click", (e) => { if (e.target.closest("[data-rm]")) { e.target.closest(".gc-prow").remove(); upd(); } if (e.target.id === "g-addpay") { $("#g-prows", m).insertAdjacentHTML("beforeend", row()); upd(); } });
  box.addEventListener("input", upd);
  m.syncPay();
  return () => $$(".gc-prow", m).map((r) => ({ mode: $(".g-pm", r).value, amount: +($(".g-pa", r).value || 0), by: $(".g-pb", r)?.value || null })).filter((p) => p.amount > 0);
}
async function checkout(sid, btn) {
  const s = await guard(btn, async () => { let x = await rpc("gc_session", { p_session: sid }); if (["running", "paused"].includes(x.status)) x = await rpc("gc_action", { p_session: sid, p_action: "stop", p: {} }); return x; });
  if (!s) return; refresh().catch(() => {});
  const pre = G.coPre?.sid === sid ? G.coPre : {}; G.coPre = null;
  let c = s.calc; const pl = s.lp_players || [], needTail = s.is_lp && c.tail && c.tail.minutes >= 1, mem = { id: null, bucket: 0, opts: [] };
  const headLine = () => `${esc(s.customer_name || "Walk-in")} · ${tm(s.start_at)}–${tm(s.end_at)} · played ${mins(c.active_minutes)} · charging <b>${c.bill_mode === "flat" && c.flat_label ? flatName() : c.charged_minutes + " min"}</b>`;
  const gameRow = (adj = 0) => `<td>🎮 ${esc(c.station.name)} · ${c.bill_mode === "flat" && c.flat_label ? `${flatName()} (${mins(c.active_minutes)} played)` : c.charged_minutes + " min"} ${c.bill_mode === "flat" ? "" : c.by_rule.length > 1 || c.by_rule[0]?.rule !== "Standard" ? c.by_rule.map((r) => `<span class="pill ${r.rule === "Standard" ? "" : "warn"}">${esc(r.rule)} ${mins(r.minutes)}</span>`).join(" ") : ""}</td><td class="num"><b>${inr2(c.amount + adj)}</b></td>`;
  const flats = s.flat_opts || [], nightNow = (o) => { const t = new Date(Date.parse(s.start_at) + 5.5 * 36e5).toISOString().slice(11, 16); return o.night_amount != null && t >= (o.night_from || "00:00") && t < (o.night_to || "06:00"); };
  const happyNow = (o) => { if (o.happy_amount == null || nightNow(o)) return false; const d = new Date(Date.parse(s.start_at) + 5.5 * 36e5), t = d.toISOString().slice(11, 16);
    return t >= (o.happy_from || "00:00") && t < (o.happy_to || "23:59") && (!o.happy_days || o.happy_days.includes(d.getUTCDay())); };
  const flatRate = (o) => (nightNow(o) ? +o.night_amount : happyNow(o) ? +o.happy_amount : +o.amount);
  const flatQty = () => (c.bill_mode === "flat" ? c.bill_qty || 1 : 1), flatName = () => `${flatQty() > 1 ? flatQty() + " × " : ""}${esc(c.flat_label)}`;
  const suggestQty = (o) => (o.unit === "half-hour" ? Math.max(1, Math.ceil((c.played_minutes - 2) / 30)) : 1);
  const modeOf = () => c.bill_mode === "flat" && c.bill_flat ? "flat:" + c.bill_flat : c.bill_mode === "custom" ? "custom" : c.bill_mode === "played" ? "played" : c.bill_mode === "booked" ? "booked" : (c.charged_minutes > c.played_minutes && s.booked_minutes && c.charged_minutes === Math.max(s.booked_minutes, c.played_minutes) ? "booked" : "played");
  const memCover = () => { const o = mem.opts.find((x) => x.id === mem.id), b = o?.buckets[mem.bucket]; if (!b || !c.charged_minutes) return { min: 0, amt: 0 }; const min = Math.min(b.left, c.charged_minutes); return { min, amt: +(c.amount * min / c.charged_minutes).toFixed(2) }; };
  const m = openModal(`<div class="modal-head"><h2>🧾 Bill · ${esc(c.station.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin:0" id="g-hd">${headLine()}</p>
    <div class="field" style="margin-top:10px"><label>Charge for</label><div class="row" style="gap:8px;flex-wrap:wrap"><div class="chips" id="g-bt">${chips([["played", `Time played (${c.played_minutes} min)`], ...(s.booked_minutes ? [["booked", `Full booking (${mins(s.booked_minutes)})`]] : []), ...flats.map((o) => ["flat:" + o.key, `${esc(o.label)} · ${inr(flatRate(o))}${nightNow(o) ? " (night)" : happyNow(o) ? " (happy hour)" : ""}`]), ...(owner() ? [["custom", "Other minutes"]] : [])], [modeOf()])}</div>
      <span id="g-fqc" ${c.bill_mode === "flat" ? "" : "hidden"}>× <input id="g-fq" type="number" min="1" max="50" value="${flatQty()}" style="width:64px" aria-label="How many"></span>
      <span id="g-btc" ${c.bill_mode === "custom" ? "" : "hidden"}><input id="g-btm" type="number" min="0" max="1440" value="${c.bill_minutes ?? c.charged_minutes}" style="width:80px"> min <button class="btn sm" id="g-bts">Apply</button></span></div></div>
    ${owner() ? `<div id="g-own" class="small" style="margin-top:6px"></div>` : ""}
    ${s.is_lp ? "" : `<div id="g-mem"></div>`}
    ${needTail ? `<div class="gc-lp" style="margin-top:12px;font-size:14px"><b>🏆 Last LP game (${mins(c.tail.minutes)} · ${inr(c.tail.amount)}): who won and who pays?</b>
      <div class="chips" id="g-tw" style="margin-top:8px">${chips([...pl.map((p) => [p, p]), ["Draw", "Draw"]])}</div><div class="muted small" style="margin-top:8px">Put this time on:</div><div class="chips" id="g-tp">${chips(pl.map((p) => [p, p]))}</div>
      <div class="row" style="margin-top:8px;gap:8px;align-items:center"><span class="muted small">Charge for this frame ₹</span><input id="g-tpr" type="number" min="0" step="1" value="${Math.round(c.tail.amount)}" style="width:100px"><span class="muted small">timer price ${inr(c.tail.amount)}</span></div></div>` : ""}
    <div class="table-wrap" style="margin-top:12px"><table><tbody>
      <tr id="g-gr">${gameRow()}</tr><tr id="g-mr" hidden></tr>
      ${c.items.map((i) => `<tr><td>🍿 ${+i.qty}× ${esc(i.name)} ${i.assigned_to ? `<span class="pill acc">${esc(i.assigned_to)}</span>` : ""}</td><td class="num">${inr2(i.qty * i.price)}</td></tr>`).join("")}</tbody></table></div>
    ${ctx().canWrite ? `<div class="row" style="margin-top:8px"><button type="button" class="btn sm" id="g-snk">＋🍿 Add snacks</button><span class="muted small">opens the snack list, then comes back to this bill</span></div>` : ""}
    ${s.is_lp ? `<h3 style="margin-top:14px">Who pays what</h3><div id="g-lpb"></div>` : ""}
    <div class="fields" style="margin-top:10px"><div class="field"><label>Customer name</label><input id="g-cname" value="${esc(pre.name ?? s.customer_name ?? "")}"></div>
      <div class="field"><label>WhatsApp number</label>${phoneInput("g-cph", { value: pre.phone ?? s.customer_phone ?? "" })}</div>
      ${discField()}
      <div class="field" id="g-loy"></div></div>
    <table class="gc-tot" style="width:100%;margin-top:8px"><tbody id="g-tots"></tbody></table>
    <div id="g-pays" style="margin-top:8px"></div>
    <label class="check" style="margin-top:10px"><input type="checkbox" id="g-sendwa" ${G.board?.settings?.wa_bill !== false ? "checked" : ""}> Send the bill and feedback link on WhatsApp${hasWA() ? " (1 credit, from the Branditude number)" : ""}</label>
    <div class="modal-foot"><button class="btn" id="g-res">↺ Resume timer</button><button class="btn primary" id="g-go">✓ Create bill</button></div>`, { wide: true });
  const tail = { winner: null, payers: [], price: needTail ? Math.round(c.tail.amount) : 0 };
  const tailAdj = () => (needTail && tail.price !== Math.round(c.tail.amount) ? tail.price - c.tail.amount : 0);
  const sub = () => +(c.amount + tailAdj() - memCover().amt + c.items_total).toFixed(2);
  const kmOff = () => (s.source === "khelomore" ? Math.round(Math.max(0, c.amount + tailAdj() - memCover().amt) * 4) / 100 : 0);
  const disc = () => +(discOf(m, sub() - kmOff()) + kmOff()).toFixed(2);
  const shares = () => {
    const pp = { ...c.per_player }; if (needTail) tail.payers.forEach((p) => (pp[p] = (pp[p] || 0) + (c.tail.amount + tailAdj()) / tail.payers.length));
    const common = c.items.filter((i) => !i.assigned_to).reduce((t, i) => t + i.qty * i.price, 0);
    const rows = pl.map((p) => ({ player: p, game: pp[p] || 0, items: c.items.filter((i) => i.assigned_to === p).reduce((t, i) => t + i.qty * i.price, 0) + common / pl.length }));
    const T = totals(sub(), disc()).total; let acc = 0;
    rows.forEach((r, i) => { r.amount = i === rows.length - 1 ? T - acc : sub() > 0 ? Math.round((T * (r.game + r.items)) / sub()) : 0; acc += r.amount; }); return rows;
  };
  const draw = () => { const t = totals(sub(), disc()), mc = memCover(), mr = $("#g-mr", m), gr = $("#g-gr", m); if (gr && needTail) gr.innerHTML = gameRow(tailAdj());
    if (mr) { mr.hidden = !mc.min; mr.innerHTML = mc.min ? `<td>🎟️ Membership hours: ${mc.min} min used</td><td class="num">−${inr2(mc.amt)}</td>` : ""; }
    $("#g-tots", m).innerHTML = `<tr><td>Subtotal</td><td class="num">${inr2(sub())}</td></tr>${kmOff() ? `<tr><td>📱 KheloMore booking · 4% off table</td><td class="num">−${inr2(kmOff())}</td></tr>` : ""}${discRow(m, sub() - kmOff())}${t.t ? `<tr><td>GST ${t.t}%${t.incl ? " (included)" : ""}</td><td class="num">${inr2(t.tax)}</td></tr>` : ""}${Math.abs(t.round) >= 0.01 ? `<tr><td>Round off</td><td class="num">${inr2(t.round)}</td></tr>` : ""}<tr class="g"><td>Total</td><td class="num">${inr(t.total)}</td></tr>`;
    if (s.is_lp) $("#g-lpb", m).innerHTML = `<div class="table-wrap"><table><thead><tr><th>Player</th><th class="num">Game time</th><th class="num">Snacks</th><th class="num">Pays</th></tr></thead><tbody>${shares().map((r) => `<tr><td>${esc(r.player)}</td><td class="num">${inr2(r.game)}</td><td class="num">${inr2(r.items)}</td><td class="num"><b>${inr(r.amount)}</b></td></tr>`).join("")}</tbody></table></div>${needTail && !tail.payers.length ? `<p class="small" style="color:var(--warn)">Pick who pays for the last game above.</p>` : ""}`;
    m.syncPay && m.syncPay(); };
  const getPays = payBox(m, { players: pl, total: () => totals(sub(), disc()).total, shares });
  draw(); wireDisc(m, draw);
  const sk = $("#g-snk", m); if (sk) sk.onclick = () => { G.coPre = { sid, name: $("#g-cname", m).value, phone: readPhone("g-cph", m) || "" };
    closeModal(); snackModal(sid, null, () => checkout(sid)); };
  // charge for: time played, the full booking, or other minutes
  const applyCalc = (v) => { c = v.calc; $("#g-hd", m).innerHTML = headLine(); $("#g-gr", m).innerHTML = gameRow(); drawOwn(); drawMem(); draw(); };
  const setTime = (mode, minutes, flat, qty) => guard(null, async () => applyCalc(await rpc("gc_bill_time", { p_session: sid, p_mode: mode, p_minutes: minutes ?? null, p_flat: flat ?? null, p_qty: qty ?? 1 })));
  let flatKey = c.bill_mode === "flat" ? c.bill_flat : null;

  // owner only: change the gaming price on this bill (staff never see this)
  const drawOwn = () => { const el = $("#g-own", m); if (!el) return; const set = c.bill_amount != null;
    el.innerHTML = set ? `🔒 Price changed by owner: ${inr2(c.auto_amount)} → <b>${inr2(c.amount)}</b> <button type="button" class="btn sm ghost" id="g-pr0">Undo</button> <button type="button" class="btn sm ghost" id="g-pre">Change</button>`
      : `<button type="button" class="btn sm ghost" id="g-pre">🔒 Change gaming price (owner)</button>`;
    $("#g-pre", el).onclick = () => { el.innerHTML = `<div class="row" style="flex-wrap:nowrap;gap:6px">🔒 Gaming price ₹ <input id="g-pra" type="number" min="0" step="1" value="${Math.round(c.amount)}" style="width:100px"><button type="button" class="btn sm primary" id="g-prs">Apply</button><button type="button" class="btn sm ghost" id="g-prx">Cancel</button></div><span class="muted">Calculated: ${inr2(c.auto_amount)}. Only you see this option; the bill shows the new price.</span>`;
      $("#g-pra", el).focus(); $("#g-pra", el).select();
      $("#g-prs", el).onclick = () => guard($("#g-prs", el), async () => { const a = $("#g-pra", el).value; if (a === "" || +a < 0) throw new Error("Enter the price"); applyCalc(await rpc("gc_bill_price", { p_session: sid, p_amount: +a })); toast("Price changed"); });
      $("#g-pra", el).onkeydown = (e) => { if (e.key === "Enter") $("#g-prs", el).click(); };
      $("#g-prx", el).onclick = drawOwn; };
    const z = $("#g-pr0", el); if (z) z.onclick = () => guard(z, async () => applyCalc(await rpc("gc_bill_price", { p_session: sid, p_amount: null }))); };
  drawOwn();
  pick($("#g-bt", m), { onChange: (v) => { $("#g-btc", m).hidden = v[0] !== "custom"; const fl = (v[0] || "").startsWith("flat:");
    $("#g-fqc", m).hidden = !fl;
    if (fl) { flatKey = v[0].slice(5); const q = suggestQty(flats.find((o) => o.key === flatKey) || {}); $("#g-fq", m).value = q; return setTime("flat", null, flatKey, q); } flatKey = null;
    if (v[0] === "custom") $("#g-btm", m).focus(); else setTime(v[0]); } });
  $("#g-fq", m).onchange = () => { if (flatKey) setTime("flat", null, flatKey, Math.min(50, Math.max(1, Math.round(+$("#g-fq", m).value || 1)))); };
  if ($("#g-bts", m)) $("#g-bts", m).onclick = () => setTime("custom", Math.max(0, Math.round(+$("#g-btm", m).value || 0)));
  if ($("#g-btm", m)) $("#g-btm", m).onkeydown = (e) => { if (e.key === "Enter") $("#g-bts", m).click(); };
  // membership hours
  const drawMem = () => { const el = $("#g-mem", m); if (!el) return; if (!mem.opts.length) { el.innerHTML = ""; return; }
    el.innerHTML = `<div class="card" style="margin-top:10px;padding:10px 12px"><b>🎟️ Use membership hours</b><div class="chips" id="g-mo" style="margin-top:8px">${chips([["", "Don't use"], ...mem.opts.flatMap((o) => o.buckets.filter((b) => b.left > 0 && (!b.station_ids.length || b.station_ids.includes(c.station.id))).map((b) => [`${o.id}|${b.idx}`, `${o.plan_name} · ${b.name}: ${mins(b.left)} left (till ${o.expires_on.slice(8, 10)}/${o.expires_on.slice(5, 7)})`]))], [mem.id ? `${mem.id}|${mem.bucket}` : ""])}</div></div>`;
    pick($("#g-mo", el), { onChange: (v) => { const [id, b] = (v[0] || "").split("|"); mem.id = id || null; mem.bucket = +b || 0; draw(); } }); };
  const loadMem = (phone) => rpc("gc_member_options", { p_session: sid, p_phone: phone || null }).then((o) => { mem.opts = o || []; if (!mem.opts.some((x) => x.id === mem.id)) mem.id = null; drawMem(); draw(); }).catch(() => {});
  if (!s.is_lp) { loadMem(); $("#g-cph", m)?.addEventListener("change", () => loadMem(readPhone("g-cph", m))); }
  if (needTail) {
    pick($("#g-tw", m), { onChange: (w) => { tail.winner = w[0]; $$("#g-tp button", m).forEach((b) => b.setAttribute("aria-pressed", !!w[0] && w[0] !== "Draw" && b.dataset.v !== w[0])); tail.payers = picked($("#g-tp", m)); draw(); } });
    pick($("#g-tp", m), { multi: true, onChange: (p) => { tail.payers = p; draw(); } });
    $("#g-tpr", m).addEventListener("input", (e) => { tail.price = Math.max(0, Math.round(+e.target.value || 0)); draw(); });
  }
  // Loyalty card add-on: show the reward this visit earns, so staff can give it as a discount
  let usePts = null; // { n, cid } points to take away once the bill is saved
  if (A.hasMod("loyalty") && s.customer_phone) rpc("preview_visit", { p_business: BID(), p_phone: s.customer_phone, p_gross: sub(), p_coupon: null }).then((pv) => {
    if (!pv?.loyalty_enabled && !pv?.points_enabled) return; const el = $("#g-loy", m); if (!el) return;
    const canUse = pv.points_enabled && pv.customer && +pv.points_max_use > 0, ptsOff = canUse ? Math.round(pv.points_max_use * (+pv.point_value || 1)) : 0;
    el.innerHTML = `<label>Loyalty</label>${pv.loyalty_enabled ? `<div class="small">Visit ${pv.visit_no} of ${pv.loyalty_stamps}${pv.loyalty_reward ? ` · <b>reward: ${esc(pv.loyalty_reward.note || (pv.loyalty_reward.type === "percent" ? pv.loyalty_reward.value + "% off" : inr(pv.loyalty_reward.value) + " off"))}</b> <button type="button" class="btn sm" id="g-useloy">Give ${inr(pv.loyalty_reward.discount)} off</button>` : ""}</div>` : ""}
      ${pv.points_enabled && pv.customer ? `<div class="small" style="margin-top:4px">⭐ <b>${(+pv.points).toLocaleString("en-IN")} points</b> (worth ${inr(pv.points * (+pv.point_value || 1))})${canUse ? ` <button type="button" class="btn sm" id="g-usepts">Use ${pv.points_max_use} pts · ${inr(ptsOff)} off</button>` : +pv.points < +pv.points_min ? ` · usable from ${pv.points_min}` : ""}<span id="g-ptsnote"></span></div>` : ""}`;
    const u = $("#g-useloy", m); if (u && !canDisc()) u.remove(); else if (u) u.onclick = () => { $("#g-dt", m).value = "amt"; $("#g-disc", m).value = Math.round(pv.loyalty_reward.discount); draw(); };
    const up = $("#g-usepts", m); if (up && !canDisc()) up.remove(); else if (up) up.onclick = () => {
      $("#g-dt", m).value = "amt"; $("#g-disc", m).value = Math.round((+$("#g-disc", m).value || 0) + ptsOff); usePts = { n: +pv.points_max_use, cid: pv.customer.id }; up.remove();
      $("#g-ptsnote", m).innerHTML = ` · <b>${pv.points_max_use} pts will be used</b> when you save the bill`; draw(); };
  }).catch(() => {});
  $("#g-res", m).onclick = () => guard($("#g-res", m), async () => { await rpc("gc_action", { p_session: sid, p_action: "resume", p: {} }); closeModal(); toast("Timer resumed"); await refresh(); });
  $("#g-go", m).onclick = () => guard($("#g-go", m), async () => {
    if (needTail && !tail.payers.length) throw new Error("Pick who pays for the last LP game");
    const bl = await rpc("gc_checkout", { p_session: sid, p: { customer_name: $("#g-cname", m).value.trim(), customer_phone: readPhone("g-cph", m) || "", discount: +(disc() - kmOff()).toFixed(2), payments: getPays(),
      lp_final: needTail ? { winner: tail.winner, payers: tail.payers, price: tail.price !== Math.round(c.tail.amount) ? tail.price : null } : null, membership: mem.id ? { id: mem.id, bucket: mem.bucket } : null } });
    if (usePts) await rpc("adjust_points", { p_business: BID(), p_customer: usePts.cid, p_delta: -usePts.n, p_note: "Used on gaming bill" + (bl?.bill_no ? " #" + bl.bill_no : "") }).catch((e) => toast("Bill saved, but points weren't taken off: " + e.message, "error"));
    const wa = $("#g-sendwa", m).checked; closeModal(); billDone(bl, wa); refresh().catch(() => {});
  });
}
async function billDone(bl, sendNow) {
  const s = await site(), url = `${s}/g.html?t=${bl.token}`;
  let waNote = "";
  if (sendNow && bl.customer_phone && hasWA()) { const r = await viaAddon("bill", bl.id); waNote = r.ok ? `<span class="pill good">WhatsApp sent ✓</span>` : `<span class="pill warn">Not sent: ${esc(r.skipped || r.error || "")}</span>`; }
  const m = openModal(`<div style="text-align:center"><div style="font-size:44px">✅</div><h2>Bill ${esc(bl.number)}</h2><div class="gc-big" style="color:var(--ink)">${inr(bl.total)}</div>
    <p>${bl.due > 0 ? `<span class="pill warn">Pending ${inr(bl.due)}</span>` : `<span class="pill good">Paid</span>`} ${waNote}</p></div>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:8px"><a class="btn" target="_blank" href="${url}&print=thermal">🖨️ Print (thermal)</a><a class="btn" target="_blank" href="${url}">📄 Open bill</a>
      <button class="btn wa" id="g-wa">💬 ${waNote.includes("sent ✓") ? "Send again" : "Send on WhatsApp"}</button><button class="btn" id="g-cp">🔗 Copy link</button></div>
    ${!hasWA() ? `<p class="muted small" style="margin-top:12px">Tip: with the <b>WhatsApp bills</b> add-on, bills, payment follow-ups and a daily report go out automatically from Branditude's number. <a href="#plan">See add-ons</a></p>` : ""}
    <div class="modal-foot"><button class="btn primary" data-close>Done</button></div>`);
  $("#g-cp", m).onclick = () => copy(url, "Bill link copied");
  $("#g-wa", m).onclick = () => guard($("#g-wa", m), async () => {
    let ph = bl.customer_phone; if (!ph) { toast("Add the customer's number in the bill first", "error"); return; }
    if (sendNow && !waNote.includes("sent ✓") && !hasWA()) return waLink(ph, await billText(bl));
    await sendWA("bill", bl.id, ph, await billText(bl)); });
  if (sendNow && bl.customer_phone && !hasWA()) waLink(bl.customer_phone, await billText(bl));
}

// ---------- counter sale ----------
async function counterSale() {
  const prods = await products(true).catch((e) => (err(e), null)); if (!prods) return; const cart = new Map();
  if (!G.board) await loadBoard().catch(() => {});
  const m = openModal(`<div class="modal-head"><h2>🧾 Counter sale</h2><button class="btn ghost" data-close>Close</button></div>
    <input id="g-q" placeholder="Search snacks…">${catBar(prods, G.board?.settings)}<div class="gc-prods" id="g-pl"></div><h3 style="margin-top:12px">Cart</h3><div id="g-cart"></div>
    <div class="fields" style="margin-top:8px"><div class="field"><label>Customer name</label><input id="g-cname"></div><div class="field"><label>WhatsApp number</label>${phoneInput("g-cph")}</div>
    ${discField()}</div>
    <table class="gc-tot" style="width:100%;margin-top:8px"><tbody id="g-tots"></tbody></table><div id="g-pays"></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="g-go">✓ Create bill</button></div>`, { wide: true });
  const sub = () => [...cart.values()].reduce((t, x) => t + x.p.price * x.qty, 0), tot = () => totals(sub(), discOf(m, sub()));
  let cat = ""; const cb = $("#g-cat", m); if (cb) pick(cb, { onChange: (v) => { cat = v[0] || ""; list(); } });
  const list = () => { const t = $("#g-q", m).value.toLowerCase(); $("#g-pl", m).innerHTML = prods.filter((p) => p.name.toLowerCase().includes(t) && (!cat || p.category === cat)).map((p) => `<button data-p="${p.id}"><b>${esc(p.name)}</b><span class="muted small">${inr(p.price)}${p.track_stock ? " · " + p.stock + " left" : ""}</span></button>`).join("") || `<p class="muted">No items yet.</p>`; };
  const draw = () => { $("#g-cart", m).innerHTML = cart.size ? `<div class="table-wrap"><table><tbody>${[...cart.values()].map((x) => `<tr><td>${esc(x.p.name)}</td><td><button class="btn sm" data-d="${x.p.id}">−</button> <b>${x.qty}</b> <button class="btn sm" data-i="${x.p.id}">＋</button></td><td class="num">${inr(x.p.price * x.qty)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Tap items to add them.</p>`;
    const t = tot(); $("#g-tots", m).innerHTML = `<tr><td>Subtotal</td><td class="num">${inr2(sub())}</td></tr>${discRow(m, sub())}${t.t ? `<tr><td>GST ${t.t}%</td><td class="num">${inr2(t.tax)}</td></tr>` : ""}<tr class="g"><td>Total</td><td class="num">${inr(t.total)}</td></tr>`; m.syncPay && m.syncPay(); };
  list(); const getPays = payBox(m, { total: () => tot().total }); draw();
  $("#g-q", m).oninput = list; wireDisc(m, draw);
  m.addEventListener("click", (e) => { const p = e.target.closest("[data-p]"), i = e.target.closest("[data-i]"), d = e.target.closest("[data-d]");
    if (p) { const pr = prods.find((x) => x.id === p.dataset.p), x = cart.get(pr.id) || { p: pr, qty: 0 }; x.qty++; cart.set(pr.id, x); draw(); }
    if (i) { cart.get(i.dataset.i).qty++; draw(); } if (d) { const x = cart.get(d.dataset.d); if (--x.qty <= 0) cart.delete(x.p.id); draw(); } });
  $("#g-go", m).onclick = () => guard($("#g-go", m), async () => { if (!cart.size) throw new Error("The cart is empty");
    const bl = await rpc("gc_quick_sale", { p_business: BID(), p: { items: [...cart.values()].map((x) => ({ product_id: x.p.id, qty: x.qty })), customer_name: $("#g-cname", m).value.trim(), customer_phone: readPhone("g-cph", m) || "", discount: discOf(m, sub()), payments: getPays() } });
    closeModal(); G.products = null; billDone(bl, false); if (A.isRoute("gboard")) refresh(); });
}

// =====================================================================================
//  Bookings
// =====================================================================================
const BK = { pending: "warn", confirmed: "info", arrived: "good", cancelled: "bad", no_show: "bad" };
const bkSummary = (rows) => { if (!rows.length) return ""; const n = (st) => rows.filter((k) => st.includes(k.status)).length, live = rows.filter((k) => ["pending", "confirmed"].includes(k.status));
  const hrs = live.reduce((t, k) => t + k.minutes, 0) / 60, up = live.filter((k) => Date.parse(k.start_at) > Date.now()).sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at))[0];
  return `<div class="grid g4" style="margin-bottom:12px">${A.kpi("Bookings", rows.length - n(["cancelled"]), `${+hrs.toFixed(1)} hrs still to play`)}${A.kpi("Waiting for approval", n(["pending"]), n(["pending"]) ? "online requests" : "none")}
    ${A.kpi("Arrived", n(["arrived"]), `${n(["no_show"])} no-show · ${n(["cancelled"])} cancelled`)}${A.kpi("Next", up ? tm(up.start_at) : "—", up ? `${esc(up.customer_name)} · ${new Date(up.start_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : "nothing upcoming")}</div>`; };
// ---------- availability: summary per station + a day timeline ----------
const fmtH = (h) => { h = ((h % 24) + 24) % 24; return `${h % 12 || 12}${h < 12 ? "am" : "pm"}`; };
const dayStr = (d) => { const x = new Date(d + "T12:00:00"); return x.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); };
const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
async function drawAvail() {
  const el = $("#gk-av"); if (!el) return;
  const day = G.avDay = G.avDay || todayISO(), d0 = new Date(day + "T00:00:00+05:30").getTime(), isToday = day === todayISO();
  const [st, bks] = await Promise.all([q(sb.from("gc_stations").select("id,name,type,rate,sort").eq("business_id", BID()).eq("active", true).order("sort").order("name")),
    q(sb.from("gc_bookings").select("*").eq("business_id", BID()).in("status", ["pending", "confirmed", "arrived"]).gte("start_at", new Date(d0 - 6 * 36e5).toISOString()).lte("start_at", new Date(d0 + 30 * 36e5).toISOString()).order("start_at"))]).catch((e) => (err(e), [[], []]));
  if (isToday && !G.board) await loadBoard().catch(() => {});
  const now = Date.now(), sess = isToday ? (G.board?.sessions || []) : [];
  // blocks per station: live sessions (projected to their booked end) and bookings (arrived ones are shown as the live session)
  const blocks = {}, add = (k, b) => (blocks[k] = blocks[k] || []).push(b);
  sess.forEach((s) => { const a = Date.parse(s.start_at), end = s.booked_minutes ? now + Math.max(0, s.booked_minutes * 60000 - liveOf(s).active) : null;
    add(s.station_id, { kind: s.booked_minutes ? "play" : "open", a, z: Math.max(end || now + 30 * 60000, now + 5 * 60000), name: s.customer_name || "Walk-in", sub: s.booked_minutes ? `playing · until ${tm(new Date(Math.max(end, now)).toISOString())}` : "playing · open time", sid: s.id }); });
  const anyRows = {};
  bks.filter((k) => k.status !== "arrived").forEach((k) => { const a = Date.parse(k.start_at), z = a + k.minutes * 60000; if (z < d0 || a > d0 + 30 * 36e5) return;
    const key = k.station_id || ("type:" + (k.station_type || "Any")); if (!k.station_id) anyRows[key] = k.station_type || "Any";
    add(key, { kind: k.status === "pending" ? "pend" : "bk", a, z, name: k.customer_name, sub: `${tm(k.start_at)}–${tm(new Date(z).toISOString())}${k.status === "pending" ? " · to approve" : ""}`, bk: k }); });
  // time range: 9am to midnight, stretched to fit what's on the day (up to 6am next day)
  const all = Object.values(blocks).flat(), hrs = (t) => (t - d0) / 36e5;
  let h0 = Math.min(9, ...all.map((b) => Math.floor(hrs(Math.max(b.a, d0))))), h1 = Math.max(24, ...all.map((b) => Math.ceil(hrs(Math.min(b.z, d0 + 30 * 36e5)))));
  if (isToday) { h0 = Math.min(h0, Math.floor(hrs(now))); h1 = Math.max(h1, Math.ceil(hrs(now)) + 1); }
  h0 = Math.max(0, h0); h1 = Math.min(30, h1); const W = 60, x = (t) => Math.max(0, Math.min((h1 - h0) * W, (hrs(t) - h0) * W));
  const rowsDef = [...st.map((s) => ({ key: s.id, label: s.name, sub: s.type, st: s })), ...Object.entries(anyRows).map(([key, t]) => ({ key, label: "Any " + t, sub: "no station picked" }))];
  // summary per station
  const stat = (r) => { const bl = (blocks[r.key] || []).slice().sort((p, q2) => p.a - q2.a);
    if (!isToday) { const n = bl.length, h = bl.reduce((t, b) => t + (b.z - b.a), 0) / 36e5; return n ? ["soon", `${n} booking${n === 1 ? "" : "s"} · ${+h.toFixed(1)} hrs`, `first ${tm(new Date(bl[0].a).toISOString())}`] : ["free", "Free all day", ""]; }
    const cur = bl.find((b) => b.a <= now && b.z > now), next = bl.find((b) => b.a > now);
    if (cur) { let free = cur.z; for (const b of bl) if (b.a <= free && b.z > free) free = b.z; return ["busy", cur.kind === "open" ? "In use · open time" : `Busy until ${tm(new Date(free).toISOString())}`, next && next.a > cur.z ? `then free till ${tm(new Date(next.a).toISOString())}` : ""]; }
    if (next) { const m = Math.round((next.a - now) / 60000); return [m <= 60 ? "soon" : "free", `Free now · for ${mins(m)}`, `booked at ${tm(new Date(next.a).toISOString())} (${esc(next.name)})`]; }
    return ["free", "Free now", "nothing booked later today"]; };
  const S = rowsDef.filter((r) => r.st).map((r) => [r, stat(r)]), freeNow = S.filter(([, z]) => z[0] !== "busy").length;
  const openHrs = (h1 - h0) * st.length, bookedHrs = st.reduce((t, s) => t + (blocks[s.id] || []).reduce((u, b) => u + (Math.min(b.z, d0 + h1 * 36e5) - Math.max(b.a, d0 + h0 * 36e5)) / 36e5, 0), 0);
  let mode = G.avMode; if (!mode) { try { mode = localStorage.getItem("gc_av_mode"); } catch {} } const grid = (G.avMode = mode || "grid") === "grid";
  const wk0 = G.avWk && day >= G.avWk && day < addDays(G.avWk, 7) ? G.avWk : (G.avWk = day < todayISO() || day >= addDays(todayISO(), 7) ? day : todayISO());
  const HH = 88, y = (t) => Math.max(0, Math.min((h1 - h0) * HH, (hrs(t) - h0) * HH)), colW = 120;
  const vgHTML = () => `<div class="vg-wrap"><div class="vg" style="grid-template-columns:56px repeat(${rowsDef.length},minmax(${colW}px,1fr))">
      <div class="vg-h vg-c0"><small>${isToday ? "Tap free<br>to book" : "Tap to book"}</small></div>${rowsDef.map((r) => `<div class="vg-h"><b>${esc(r.label)}</b><small>${esc(r.sub)}</small></div>`).join("")}
      <div class="vg-t" style="height:${(h1 - h0) * HH}px">${Array.from({ length: h1 - h0 }, (_, i) => `<div style="height:${HH}px">${fmtH(h0 + i)}</div>`).join("")}</div>
      ${rowsDef.map((r) => `<div class="vg-col" data-vk="${r.st ? r.key : ""}" style="height:${(h1 - h0) * HH}px">${Array.from({ length: (h1 - h0) * 2 }, (_, i) => `<div class="hl ${i % 2 ? "half" : ""}" style="top:${i * HH / 2}px"></div>`).join("")}
        ${(blocks[r.key] || []).map((b, i) => `<div class="vg-b ${b.kind}" data-tb="${r.key}|${i}" style="top:${y(b.a) + 1}px;height:${Math.max(22, y(b.z) - y(b.a) - 2)}px" title="${esc(b.name)} · ${esc(b.sub)}"><b>${esc(b.name)}</b><small>${esc(b.sub)}</small></div>`).join("")}
        ${isToday && hrs(now) >= h0 && hrs(now) <= h1 ? `<div class="vg-now" style="top:${y(now)}px"></div>` : ""}</div>`).join("")}
    </div></div>`;
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px">
      <div><h2 style="margin:0">Availability</h2><span class="muted small">${isToday ? `${freeNow} of ${st.length} station${st.length === 1 ? "" : "s"} free right now · ` : ""}${+bookedHrs.toFixed(1)} of ${openHrs} station-hours booked (${openHrs ? Math.round((bookedHrs / openHrs) * 100) : 0}%)</span></div>
      <div class="row" style="gap:6px"><span class="seg" style="display:inline-flex;gap:2px"><button class="btn sm ${grid ? "primary" : ""}" data-avm="grid" title="Stations side by side, time going down">▦ Grid</button><button class="btn sm ${grid ? "" : "primary"}" data-avm="line" title="Stations as rows, time going across">☰ Timeline</button></span><button class="btn sm" id="av-p">‹</button><button class="btn sm ${isToday ? "primary" : ""}" id="av-t">Today</button><b style="min-width:110px;text-align:center">${dayStr(day)}</b><button class="btn sm" id="av-n">›</button></div></div>
    <div class="wk-strip">${Array.from({ length: 7 }, (_, i) => { const d = addDays(wk0, i), dt = new Date(d + "T12:00:00+05:30");
      return `<div class="wk-d ${d === day ? "on" : ""} ${d === todayISO() ? "td" : ""}" data-wk="${d}">${dt.toLocaleDateString("en-IN", { weekday: "short" })}<b>${dt.getDate()}</b></div>`; }).join("")}</div>
    ${st.length ? `<div class="av-grid" style="margin-bottom:12px">${S.map(([r, z]) => `<div class="av ${z[0]}" data-avs="${r.key}"><b>${esc(r.label)}</b><span>${z[1]}</span>${z[2] ? `<div class="muted small">${z[2]}</div>` : ""}</div>`).join("")}</div>` : `<p class="muted">Add stations first in Stations & pricing.</p>`}
    ${rowsDef.length && grid ? vgHTML() : ""}
    ${rowsDef.length && !grid ? `<div class="tl-wrap"><div class="tl">
      <div class="tl-row tl-head"><div class="tl-lab"><small>${isToday ? "Tap a free spot to book" : "Tap to book"}</small></div><div class="tl-track" style="width:${(h1 - h0) * W}px">${Array.from({ length: h1 - h0 }, (_, i) => `<span class="tl-hr" style="left:${i * W}px">${fmtH(h0 + i)}</span>`).join("")}</div></div>
      ${rowsDef.map((r, ri) => `<div class="tl-row"><div class="tl-lab"><b>${esc(r.label)}</b><small>${esc(r.sub)}</small></div><div class="tl-track" data-tk="${r.st ? r.key : ""}" style="width:${(h1 - h0) * W}px">
        ${(blocks[r.key] || []).map((b, i) => `<div class="tl-b ${b.kind}" data-tb="${r.key}|${i}" style="left:${x(b.a)}px;width:${Math.max(18, x(b.z) - x(b.a) - 2)}px" title="${esc(b.name)} · ${esc(b.sub)}">${esc(b.name)}<small>${esc(b.sub)}</small></div>`).join("")}
        ${isToday && hrs(now) >= h0 && hrs(now) <= h1 ? `<div class="tl-now ${ri ? "nl" : ""}" style="left:${x(now)}px"></div>` : ""}</div></div>`).join("")}
    </div></div>` : ""}
    ${rowsDef.length ? `<div class="tl-key"><span><i style="background:#2f9b62"></i>Playing now</span><span><i style="background:#1f3f8f"></i>Booked</span><span><i style="background:#d9902a"></i>Waiting for approval</span><span><i style="background:var(--card);border:1px solid var(--line)"></i>Free</span></div>` : ""}</div>`;
  $("#av-p", el).onclick = () => { G.avDay = addDays(day, -1); drawAvail(); }; $("#av-n", el).onclick = () => { G.avDay = addDays(day, 1); drawAvail(); }; $("#av-t", el).onclick = () => { G.avDay = todayISO(); drawAvail(); };
  const wrap = $(".tl-wrap", el); if (wrap && isToday) wrap.scrollLeft = Math.max(0, x(now) - 180);
  const vw = $(".vg-wrap", el); if (vw) vw.scrollTop = isToday ? Math.max(0, y(now) - 120) : Math.max(0, Math.min(...Object.values(blocks).flat().map((b) => y(b.a)), y(d0 + 14 * 36e5)) - 40);
  el.onclick = (e) => {
    const m = e.target.closest("[data-avm]"); if (m) { G.avMode = m.dataset.avm; try { localStorage.setItem("gc_av_mode", G.avMode); } catch {} return drawAvail(); }
    const wd = e.target.closest("[data-wk]"); if (wd) { G.avDay = wd.dataset.wk; return drawAvail(); }
    const b = e.target.closest("[data-tb]");
    if (b) { const [k, i] = b.dataset.tb.split("|"), bl = blocks[k][+i]; if (bl.bk) return bookingView({ ...bl.bk, station_name: st.find((s) => s.id === bl.bk.station_id)?.name }, drawBookings);
      location.hash = "#gboard"; return; }
    const vk = e.target.closest("[data-vk]"); if (vk && vk.dataset.vk && ctx().canWrite) {
      const r = vk.getBoundingClientRect(), h = h0 + (e.clientY - r.top) / HH, t = d0 + Math.floor(h * 2) / 2 * 36e5;
      const when = new Date(Math.max(t, isToday ? Math.ceil(now / 9e5) * 9e5 : t)), ist = new Date(when.getTime() + 5.5 * 36e5).toISOString();
      return bookingModal(() => { drawBookings(); }, { station_id: vk.dataset.vk, date: ist.slice(0, 10), time: ist.slice(11, 16) }); }
    const tk = e.target.closest("[data-tk]"); if (tk && tk.dataset.tk && ctx().canWrite) {
      const r = tk.getBoundingClientRect(), h = h0 + (e.clientX - r.left) / W, t = d0 + Math.round(h * 2) / 2 * 36e5;
      const when = new Date(Math.max(t, isToday ? Math.ceil(now / 9e5) * 9e5 : t)), ist = new Date(when.getTime() + 5.5 * 36e5).toISOString();
      return bookingModal(() => { drawBookings(); }, { station_id: tk.dataset.tk, date: ist.slice(0, 10), time: ist.slice(11, 16) }); }
    const av = e.target.closest("[data-avs]"); if (av) { const row = $(`[data-tk="${av.dataset.avs}"],[data-vk="${av.dataset.avs}"]`, el); row?.scrollIntoView({ block: "nearest" }); row?.animate?.([{ background: "rgba(59,111,216,.15)" }, { background: "transparent" }], 900); }
  };
}

async function drawBookings() {
  const el = $("#gk-view"); if (!el) return;
  const from = $("#gk-f")?.value || todayISO(), to = $("#gk-t")?.value || new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const rows = await q(sb.from("gc_bookings").select("*, gc_stations(name)").eq("business_id", BID()).gte("start_at", from + "T00:00:00+05:30").lte("start_at", to + "T23:59:59+05:30").order("start_at"));
  // Cancelled bookings are hidden from the list (the slot is already free); a small button shows them when needed
  const cx = rows.filter((k) => k.status === "cancelled").length, list = G.showCx ? rows : rows.filter((k) => k.status !== "cancelled");
  const link = `${await site()}/play.html?b=${biz().slug}`;
  el.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="row" style="flex-wrap:nowrap;gap:6px"><span class="muted small">List</span><input type="date" id="gk-f" value="${from}" style="width:auto"><span class="muted">to</span><input type="date" id="gk-t" value="${to}" style="width:auto"></div>
      <div class="row"><button class="btn" id="gk-link">🔗 Online booking link</button>${ctx().canWrite ? `<button class="btn primary" id="gk-new">＋ New booking</button>` : ""}</div></div>
    <div id="gk-av"></div>
    ${bkSummary(rows)}
    ${cx ? `<div style="text-align:right;margin:6px 0"><button class="btn sm ghost" id="gk-cx">${G.showCx ? "Hide cancelled" : `Show cancelled (${cx})`}</button></div>` : ""}
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Customer</th><th>Station</th><th>Time</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map((k, i) => `${i === 0 || new Date(list[i - 1].start_at).toDateString() !== new Date(k.start_at).toDateString() ? `<tr><td colspan="6" style="background:var(--soft,#f5f3ef);font-weight:700">${new Date(k.start_at).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })} · ${rows.filter((x) => new Date(x.start_at).toDateString() === new Date(k.start_at).toDateString() && !["cancelled", "no_show"].includes(x.status)).length} booking(s)</td></tr>` : ""}<tr><td><b>${tm(k.start_at)}</b><div class="muted small">to ${tm(new Date(Date.parse(k.start_at) + k.minutes * 60000).toISOString())}</div></td><td><a href="javascript:void 0" data-kv="${k.id}"><b>${esc(k.customer_name)}</b></a><div class="muted small">${esc(prettyPhone(k.customer_phone || ""))}${k.source === "online" ? " · 🌐 online" : ""}${k.notes ? " · " + esc(k.notes) : ""}</div></td>
      <td>${esc(k.gc_stations?.name || k.station_type || "Any")}</td><td>${mins(k.minutes)} · ${k.players}p</td><td><span class="pill ${BK[k.status]}">${k.status.replace("_", "-")}</span></td>
      <td style="text-align:right;white-space:nowrap">${ctx().canWrite && ["pending", "confirmed"].includes(k.status) ? `${k.status === "pending" ? `<button class="btn sm primary" data-k="confirmed" data-id="${k.id}">✓ Approve</button>` : ""}
        <button class="btn sm" data-ks="${k.id}">▶ Start</button><button class="btn sm" data-k="cancelled" data-id="${k.id}">Cancel</button><button class="btn sm" data-k="no_show" data-id="${k.id}">No-show</button><button class="btn sm" data-ke="${k.id}" title="Change date, time, station or minutes">✎ Edit</button>` : ""}
        ${k.customer_phone ? `<a class="btn sm wa" target="_blank" href="https://wa.me/${k.customer_phone}?text=${encodeURIComponent(`Hi ${k.customer_name.split(" ")[0]}, your booking at ${biz().name} on ${fmtDT(k.start_at)} is ${k.status === "pending" ? "received" : k.status}.`)}">💬</a>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="card empty">No bookings in these dates. Share your online booking link so customers can ask for a slot.</div>`}`;
  $("#gk-f").onchange = drawBookings; $("#gk-t").onchange = drawBookings;
  drawAvail();
  $("#gk-link").onclick = () => copy(link, "Booking link copied");
  const nb = $("#gk-new"); if (nb) nb.onclick = () => bookingModal(drawBookings);
  const cb = $("#gk-cx"); if (cb) cb.onclick = () => { G.showCx = !G.showCx; drawBookings(); };
  el.onclick = async (e) => {
    const a = e.target.closest("[data-k]"), st = e.target.closest("[data-ks]");
    if (a) guard(a, async () => { await rpc("gc_booking_save", { p_business: BID(), p: { id: a.dataset.id, status: a.dataset.k } });
      const r = ["confirmed", "cancelled"].includes(a.dataset.k) ? await viaAddon("booking", a.dataset.id) : {}; toast(r.ok ? "Updated · customer told on WhatsApp" : "Updated"); drawBookings(); });
    if (st) startBooking(rows.find((x) => x.id === st.dataset.ks));
    const ke = e.target.closest("[data-ke]"); if (ke) { const k = rows.find((x) => x.id === ke.dataset.ke), t = ist16(k.start_at);
      return bookingModal(drawBookings, { __start: k.start_at, __type: k.station_type || null, id: k.id, customer_name: k.customer_name, customer_phone: k.customer_phone || "", date: t.slice(0, 10), time: t.slice(11, 16), station_id: k.station_id || "", minutes: k.minutes, players: k.players, notes: k.notes || "" }); }
    const vw = e.target.closest("[data-kv]"); if (vw) { const k = rows.find((x) => x.id === vw.dataset.kv); bookingView({ ...k, station_name: k.gc_stations?.name }, drawBookings); }
  };
}
async function bookingModal(after, pre = {}) {
  const st = await q(sb.from("gc_stations").select("id,name,type").eq("business_id", BID()).eq("active", true).order("sort")).catch(() => []);
  const edit = !!pre.id;
  // A station whose game still has booked time left: the save stops and asks; "Book anyway" saves again with allow_running.
  let anyway = false;
  const gameOn = (msg) => { const old = m.querySelector("#gk-anyway"); if (old) old.remove(); if (!/has a game on until/.test(msg || "")) return;
    m.querySelector("#fm-err").insertAdjacentHTML("afterend", `<div class="row" id="gk-anyway" style="margin-top:6px"><span class="muted small">Book anyway if that game will be over before this booking starts.</span><button type="button" class="btn">Book anyway</button></div>`);
    m.querySelector("#gk-anyway button").onclick = () => { anyway = true; m.querySelector("#fm").requestSubmit(); }; };
  const m = formModal({ title: edit ? `✎ Edit booking · ${pre.customer_name}` : "📅 New booking", submitLabel: edit ? "Save changes" : "Save booking",
    fields: [{ key: "customer_name", label: "Customer name", required: true }, { key: "customer_phone", label: "WhatsApp number", type: "phone" },
      { key: "date", label: "Date", type: "date", required: true }, { key: "time", label: "Time", type: "time", required: true },
      { key: "station_id", label: "Station", type: "select", options: [["", "Any"], ...st.map((x) => [x.id, `${x.name} (${x.type})`])] },
      { key: "minutes", label: "Minutes", type: "number", min: 15 }, { key: "players", label: "Players", type: "number", min: 1 }, { key: "notes", label: "Notes" }],
    values: { date: todayISO(), minutes: 60, players: 1, ...pre },
    onSave: async (v) => { const s = st.find((x) => x.id === v.station_id); const allow = anyway; anyway = false;
      const k = await rpc("gc_booking_save", { p_business: BID(), p: { ...v, ...(edit ? { id: pre.id } : {}), ...(allow ? { allow_running: true } : {}), station_type: s?.type || (edit ? pre.__type : null), start_at: new Date(`${v.date}T${v.time}:00+05:30`).toISOString() } })
        .catch((e) => { gameOn(e.message); throw e; });
      const moved = !edit || Date.parse(k.start_at) !== Date.parse(pre.__start) || +k.minutes !== +pre.minutes;
      const r = k.customer_phone && moved ? await viaAddon("booking", k.id) : {}; toast(r.ok ? `Booking ${edit ? "updated" : "saved"} · ${edit ? "new time" : "confirmation"} sent on WhatsApp` : `Booking ${edit ? "updated" : "saved"}`); after ? after() : A.isRoute("gboard") && refresh(); } });
}

// =====================================================================================
//  Bills
// =====================================================================================
async function drawBills() {
  const el = $("#gi-view"); if (!el) return; const f = G.billQ;
  if (!G.board) await loadBoard().catch(() => {});
  f.from = $("#gi-f")?.value || f.from || new Date(Date.parse(bizToday() + "T12:00:00Z") - 6 * 864e5).toISOString().slice(0, 10); f.to = $("#gi-t")?.value || f.to || bizToday(); f.status = $("#gi-s")?.value ?? f.status; f.st = $("#gi-st")?.value ?? f.st ?? ""; f.pm = $("#gi-pm")?.value ?? f.pm ?? "";
  let qy = sb.from("gc_bills").select("*").eq("business_id", BID()).gte("created_at", dayStart(f.from)).lt("created_at", dayStart(nextDay(f.to))).order("created_at", { ascending: false }).limit(500);
  if (f.status === "due") qy = qy.in("status", ["partial", "unpaid"]); else if (f.status) qy = qy.eq("status", f.status);
  const stN = (r) => r.station_name || "", stOk = (r) => !f.st || (f.st === "~counter" ? !r.station_name : stN(r) === f.st || stN(r).startsWith(f.st + " ·"));
  const allRows = await q(qy);
  // how each bill was paid (cash / UPI / card), so the day can be tallied without opening bills
  const pm = {}; for (let i = 0; i < allRows.length; i += 150) { const ids = allRows.slice(i, i + 150).map((r) => r.id); if (!ids.length) break;
    (await q(sb.from("gc_payments").select("bill_id,mode,amount").in("bill_id", ids)).catch(() => [])).forEach((p) => { const o = (pm[p.bill_id] ||= { cash: 0, upi: 0, card: 0 }); o[p.mode] = (o[p.mode] || 0) + +p.amount; }); }
  const pOf = (r) => pm[r.id] || { cash: 0, upi: 0, card: 0 };
  const pmOk = (r) => { const o = pOf(r); return !f.pm || (f.pm === "mix" ? (o.cash > 0) + (o.upi > 0) + (o.card > 0) > 1 : f.pm === "none" ? !(o.cash || o.upi || o.card) : o[f.pm] > 0); };
  const rows = allRows.filter(stOk).filter(pmOk), live = rows.filter((r) => r.status !== "void");
  const sumM = (k) => live.reduce((t, r) => t + pOf(r)[k], 0), hasCard = live.some((r) => pOf(r).card > 0);
  const pmCell = (r, k) => (r.status === "void" ? "" : pOf(r)[k] ? inr(pOf(r)[k]) : '<span class="muted">—</span>');
  const stNames = [...new Set([...(G.board?.stations || []).map((x) => x.name), ...allRows.map((r) => (r.station_name || "").split(" ·")[0]).filter(Boolean)])];
  const pend = await q(sb.from("gc_bills").select("customer_id,customer_name,customer_phone,due").eq("business_id", BID()).gte("due", 0.01).in("status", ["partial", "unpaid"])).catch(() => []);
  el.innerHTML = `${owner() ? `<div class="row" style="justify-content:flex-end;margin-bottom:10px"><button class="btn" data-g="past">＋ Add past entry</button></div>` : ""}<div class="grid g4">${A.kpi("Bills", live.length, "in these dates")}${canSales() ? A.kpi("Sales", inr(live.reduce((t, r) => t + +r.total, 0)), rows.length > live.length ? `${rows.length - live.length} cancelled not counted (${inr(rows.filter((r) => r.status === "void").reduce((t, r) => t + +r.total, 0))})` : "") : ""}${A.kpi("Pending (all time)", inr(pend.reduce((t, r) => t + +r.due, 0)), `${new Set(pend.map((p) => p.customer_id)).size} customers`)}
      ${A.kpi("WhatsApp follow-ups", hasWA() ? (G.board?.settings?.wa_followup !== false ? "Automatic" : "Off") : "Add-on", hasWA() ? "every few days until paid" : `<a href="#gsetup?wa">Turn on</a>`)}</div>
    ${canSales() ? `<div class="grid g4" style="margin-top:10px">${A.kpi("💵 Cash", inr(sumM("cash")), "received on these bills")}${A.kpi("📱 UPI / online", inr(sumM("upi")), "received on these bills")}${hasCard ? A.kpi("💳 Card", inr(sumM("card")), "received on these bills") : ""}${A.kpi("Still pending", inr(live.reduce((t, r) => t + +r.due, 0)), "on these bills")}</div>` : ""}
    <div class="row" style="justify-content:space-between;margin:14px 0 10px"><div class="row"><input type="date" id="gi-f" value="${f.from}"><input type="date" id="gi-t" value="${f.to}">
      <select id="gi-s"><option value="">All</option><option value="due" ${f.status === "due" ? "selected" : ""}>Pending</option><option value="paid" ${f.status === "paid" ? "selected" : ""}>Paid</option><option value="void" ${f.status === "void" ? "selected" : ""}>Cancelled</option></select>
      <select id="gi-st"><option value="">All stations</option>${stNames.map((n) => `<option ${f.st === n ? "selected" : ""}>${esc(n)}</option>`).join("")}<option value="~counter" ${f.st === "~counter" ? "selected" : ""}>Counter (snacks only)</option></select>
      <select id="gi-pm">${[["", "Cash & UPI (all)"], ["cash", "💵 Cash only"], ["upi", "📱 UPI only"], ["card", "💳 Card"], ["mix", "Paid in a mix"], ["none", "Nothing paid yet"]].map(([v, t]) => `<option value="${v}" ${f.pm === v ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <button class="btn" id="gi-x">Download CSV</button></div>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Bill</th><th>When</th><th>Customer</th><th>Station</th><th class="num">Total</th><th class="num">💵 Cash</th><th class="num">📱 UPI</th>${hasCard ? '<th class="num">💳 Card</th>' : ""}<th class="num">Pending</th><th></th></tr></thead><tbody>
    ${rows.map((b) => `<tr data-bill="${b.id}" style="cursor:pointer${b.status === "void" ? ";opacity:.55" : ""}"><td><b>${esc(b.number)}</b>${b.lp ? ' <span class="pill acc">LP</span>' : ""}</td><td>${fmtDT(b.created_at)}</td><td>${esc(b.customer_name || "Walk-in")}<div class="muted small">${esc(prettyPhone(b.customer_phone || ""))}</div></td>
      <td>${esc(b.station_name || "Counter")}</td><td class="num">${b.status === "void" ? `<s>${inr(b.total)}</s><div class="muted small">not in sales</div>` : `<b>${inr(b.total)}</b>`}</td><td class="num">${pmCell(b, "cash")}</td><td class="num">${pmCell(b, "upi")}</td>${hasCard ? `<td class="num">${pmCell(b, "card")}</td>` : ""}<td class="num" style="${b.due > 0 ? "color:var(--bad);font-weight:700" : ""}">${b.due > 0 ? inr(b.due) : "—"}</td>
      <td><span class="pill ${{ paid: "good", partial: "warn", unpaid: "warn", void: "bad" }[b.status]}">${b.status === "void" ? "cancelled" : b.status}</span></td></tr>`).join("")}</tbody></table></div>` : `<div class="card empty">No bills in these dates${f.st ? " for this station" : ""}${f.pm ? " with this payment" : ""}.</div>`}`;
  ["#gi-f", "#gi-t", "#gi-s", "#gi-st", "#gi-pm"].forEach((x) => ($(x).onchange = drawBills));
  $("#gi-x").onclick = () => { const head = "Bill,Date,Customer,Phone,Station,Total,Cash,UPI,Card,Paid,Pending,Status\n";
    const csv = head + rows.map((b) => [b.number, fmtDT(b.created_at), b.customer_name, b.customer_phone, b.station_name || "Counter", b.total, pOf(b).cash, pOf(b).upi, pOf(b).card, b.paid, b.due, b.status].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" })); a.download = `bills_${f.from}_${f.to}${f.st ? "_" + f.st.replace(/\W+/g, "") : ""}.csv`; a.click(); };
  el.onclick = (e) => { const r = e.target.closest("[data-bill]"); if (r) billModal(rows.find((x) => x.id === r.dataset.bill)); };
}
async function billModal(b) {
  const pays = await q(sb.from("gc_payments").select("*").eq("bill_id", b.id).order("created_at")).catch(() => []);
  const undos = partOn() ? await q(sb.from("gc_payment_undos").select("*").eq("bill_id", b.id).order("undone_at")).catch(() => []) : [];
  const url = `${await site()}/g.html?t=${b.token}`;
  const m = openModal(`<div class="modal-head"><h2>${esc(b.number)} <span class="pill ${{ paid: "good", partial: "warn", unpaid: "warn", void: "bad" }[b.status]}">${b.status}</span></h2><button class="btn ghost" data-close>← Back</button></div>
    <p class="muted" style="margin-top:0">${fmtDT(b.created_at)} · ${esc(b.customer_name || "Walk-in")} ${esc(prettyPhone(b.customer_phone || ""))}</p>
    <div class="table-wrap"><table><tbody>${b.lines.map((l) => `<tr><td>${esc(l.desc)}</td><td class="num">${+l.qty}</td><td class="num">${inr2(l.amount)}</td></tr>`).join("")}</tbody></table></div>
    <table class="gc-tot" style="width:100%;min-width:0"><tbody><tr><td>Subtotal</td><td class="num">${inr2(b.subtotal)}</td></tr>${+b.discount ? `<tr><td>Discount</td><td class="num">−${inr2(b.discount)}</td></tr>` : ""}<tr><td>GST</td><td class="num">${inr2(b.tax)}</td></tr><tr class="g"><td>Total</td><td class="num">${inr(b.total)}</td></tr>
      <tr><td>Paid</td><td class="num">${inr2(b.paid)}</td></tr>${b.due > 0 ? `<tr><td style="color:var(--bad)">Pending</td><td class="num" style="color:var(--bad)"><b>${inr2(b.due)}</b></td></tr>` : ""}</tbody></table>
    ${b.lp ? `<h3>🏆 LP split</h3><div class="table-wrap"><table><tbody>${b.lp.players.map((p) => `<tr><td>${esc(p.player)}</td><td>${p.wins} win${p.wins === 1 ? "" : "s"}</td><td class="num"><b>${inr(p.payable)}</b></td></tr>`).join("")}</tbody></table></div>` : ""}
    ${undos.length ? `<p class="small muted" style="margin-bottom:0">${undos.map((u) => `<s>${fmtDT(u.paid_at)} · ${u.mode.toUpperCase()} ${inr2(u.amount)}${u.paid_by ? " by " + esc(u.paid_by) : ""}</s> · undone ${fmtDT(u.undone_at)}: ${esc(u.reason)}`).join("<br>")}</p>` : ""}
    ${pays.length ? `<p class="small muted">${pays.map((p) => `${fmtDT(p.created_at)} · ${p.mode.toUpperCase()} ${inr2(p.amount)}${p.paid_by ? " by " + esc(p.paid_by) : ""}${partOn() && owner() && b.status !== "void" ? ` <button class="btn sm ghost" data-undo="${p.id}" title="Undo this payment">↩ Undo</button>` : ""}`).join("<br>")}${b.status !== "void" && ctx().canWrite ? ` <button class="btn sm" id="g-pm">✎ Change cash / UPI</button>${bdayOf(b.created_at) === bizToday() ? ` <button class="btn sm" id="g-unp">↩ Mark unpaid</button>` : ""}` : ""}</p>` : ""}
    <div class="modal-foot" style="justify-content:flex-start;flex-wrap:wrap"><a class="btn" target="_blank" href="${url}">📄 Open</a><a class="btn" target="_blank" href="${url}&print=thermal">🖨️ Thermal</a>
      ${b.customer_phone ? `<button class="btn wa" id="g-wb">💬 Send bill</button>` : ""}${b.due > 0 && b.status !== "void" && b.customer_phone ? `<button class="btn wa" id="g-wd">💬 Payment reminder</button>` : ""}
      ${b.due > 0 && b.status !== "void" && ctx().canWrite && partOn() ? `<button class="btn" id="g-part">＋ Part payment</button>` : ""}${b.due > 0 && b.status !== "void" && ctx().canWrite ? `<button class="btn primary" id="g-pay">Collect ${inr(b.due)}</button>${canDisc() ? `<button class="btn" id="g-dsc">％ ${+b.discount > 0 ? "Change discount" : "Discount"}</button>` : ""}` : ""}${owner() && b.status !== "void" ? `<button class="btn danger" id="g-void">Cancel bill</button>` : ""}</div>`, { wide: true });
  const on = (id, fn) => { const x = $(id, m); if (x) x.onclick = () => guard(x, fn); };
  on("#g-pm", async () => payModeModal(b, pays));
  m.querySelectorAll("[data-undo]").forEach((x) => (x.onclick = () => { const p = pays.find((y) => String(y.id) === x.dataset.undo);
    formModal({ title: `Undo ${p.mode.toUpperCase()} ${inr2(p.amount)}?`, submitLabel: "↩ Undo payment", values: { reason: "" }, fields: [{ key: "reason", label: "Why? (kept on the bill)", required: true, full: true }],
      onSave: async (v) => { const nb = await rpc("gc_payment_undo", { p_payment: p.id, p_reason: v.reason }); toast(`Undone · ${inr(nb.due)} left on ${b.number}`); if (A.isRoute("gbills")) drawBills(); refreshDues(); billModal({ ...b, ...nb }); } }); }));
  on("#g-part", async () => partPayModal(b, async () => { if (A.isRoute("gbills")) drawBills(); refreshDues(); billModal((await q(sb.from("gc_bills").select("*").eq("id", b.id)))[0]); }));
  on("#g-unp", async () => {
    if (!(await confirmBox(`Mark ${b.number} unpaid?`, `The ${inr(b.paid)} received (${pays.map((p) => p.mode.toUpperCase() + " " + inr(p.amount)).join(" + ")}) will be removed and the bill goes back to Unpaid bills to collect later. A note is kept on the bill.`, "↩ Mark unpaid", { danger: true }))) return;
    await rpc("gc_bill_mark_unpaid", { p_bill: b.id }); toast(`${b.number} is unpaid again · ${inr(b.total)} to collect`);
    if (A.isRoute("gbills")) drawBills(); refreshDues(); billModal((await q(sb.from("gc_bills").select("*").eq("id", b.id)))[0]);
  });
  on("#g-wb", async () => sendWA("bill", b.id, b.customer_phone, await billText(b)));
  on("#g-wd", async () => sendWA("due", b.id, b.customer_phone, await dueText(b)));
  on("#g-pay", async () => payModal(b, () => { drawBills(); refreshDues(); }));
  on("#g-dsc", async () => billDiscModal(b));
  on("#g-void", async () => formModal({ title: `Cancel ${b.number}`, submitLabel: "Cancel bill", fields: [{ key: "reason", label: "Reason", required: true, full: true }],
    onSave: async (v) => { await rpc("gc_bill_void", { p_bill: b.id, p_reason: v.reason }); toast("Bill cancelled, stock returned"); drawBills(); refreshDues(); } }));
}

// =====================================================================================
//  Snacks & stock
// =====================================================================================
function newCatInForm(e) {
  const b = e.target.closest && e.target.closest("#gs-newcat"); if (!b) return; e.preventDefault();
  const name = (prompt("New category name") || "").trim(); if (!name) return;
  rpc("gc_category", { p_business: BID(), p_action: "add", p_name: name }).catch(() => null).finally(() => {
    const sel = $("#fm-category"); if (!sel) return;
    if (![...sel.options].some((o) => o.value === name)) sel.add(new Option(name, name)); sel.value = name; });
}
async function catModal() {
  const [all, cf] = await Promise.all([q(sb.from("gc_products").select("category").eq("business_id", BID())),
    q(sb.from("gc_settings").select("snack_categories").eq("business_id", BID()).maybeSingle()).catch(() => null)]).catch((e) => (err(e), []));
  if (!all) return; const cats = catList(all, cf), cnt = {}; all.forEach((p) => (cnt[p.category] = (cnt[p.category] || 0) + 1)); const n = (c) => cnt[c] || 0;
  const m = openModal(`<div class="modal-head"><h2>🗂️ Snack categories</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small" style="margin-top:-4px">Staff see these as tabs when adding snacks to a bill or making a counter sale.</p>
    <div class="row" style="margin:10px 0"><input id="gc-cn" placeholder="New category, e.g. Combos" style="flex:1"><button class="btn primary" id="gc-ca">＋ Add</button></div>
    <div class="list" id="gc-cl"></div>`);
  let list = [...cats];
  const draw = () => { $("#gc-cl", m).innerHTML = list.map((c) => `<div class="item"><div class="grow"><b>${esc(c)}</b><span class="muted small">${n(c)} item${n(c) === 1 ? "" : "s"}</span></div>
      <button class="btn sm" data-rn="${esc(c)}">Rename</button><button class="btn sm ghost" data-rm="${esc(c)}">Delete</button></div>`).join("") || `<p class="muted">No categories yet.</p>`; };
  const run = (a, name, nw) => guard(null, async () => { list = await rpc("gc_category", { p_business: BID(), p_action: a, p_name: name, p_new: nw || null }); G.products = null;
    if (a === "rename") { cnt[nw] = (cnt[nw] || 0) + n(name); delete cnt[name]; } draw(); });
  draw();
  $("#gc-ca", m).onclick = () => { const v = $("#gc-cn", m).value.trim(); if (v) run("add", v).then(() => ($("#gc-cn", m).value = "")); };
  $("#gc-cn", m).onkeydown = (e) => { if (e.key === "Enter") $("#gc-ca", m).click(); };
  $("#gc-cl", m).onclick = async (e) => { const rn = e.target.closest("[data-rn]"), rm = e.target.closest("[data-rm]");
    if (rn) { const v = (prompt(`Rename "${rn.dataset.rn}" to`, rn.dataset.rn) || "").trim(); if (v && v !== rn.dataset.rn) run("rename", rn.dataset.rn, v); }
    if (rm) { const c = rm.dataset.rm, k = n(c), to = list.find((x) => x !== c) || "Other";
      const ok = await confirmBox(`Delete ${c}?`, k ? `Its ${k} item${k === 1 ? "" : "s"} will move to ${to}. Nothing is deleted from your stock.` : "This category has no items.", "Delete", { danger: true });
      if (ok) { try { await rpc("gc_category", { p_business: BID(), p_action: "delete", p_name: c, p_new: to }); G.products = null; toast(`${c} deleted`); } catch (e2) { err(e2); } }
      catModal(); } };
  m.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) drawStock(); });
}

// ---------- daily opening / closing stock count ----------
const countCard = (ss) => { if (!ss || !+ss.products) return "";
  const done = (k) => (ss[k + "_at"] ? `<span class="pill good">✓ ${k === "opening" ? "Opening" : "Closing"} ${tm(ss[k + "_at"])}</span>` : `<span class="pill warn">${k === "opening" ? "Opening" : "Closing"} not counted</span>`);
  return `<div class="card" style="margin-bottom:12px;padding:12px 14px"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><div><b>📋 Daily stock count</b> <span class="muted small">${ss.products} item${+ss.products === 1 ? "" : "s"}</span><div class="row" style="gap:6px;margin-top:6px">${done("opening")}${done("closing")}${+ss.to_check ? `<span class="pill bad">⚠️ ${ss.to_check} difference${+ss.to_check === 1 ? "" : "s"} to check</span>` : ""}</div></div>
    <div class="row">${ctx().canWrite ? `<button class="btn ${ss.opening_at ? "" : "primary"}" data-cnt="opening">Count opening</button><button class="btn ${ss.opening_at && !ss.closing_at ? "primary" : ""}" data-cnt="closing">Count closing</button>` : ""}${owner() ? `<button class="btn ${+ss.to_check ? "danger" : ""}" data-cnt="review">${+ss.to_check ? "Review differences" : "Count history"}</button>` : ""}</div></div></div>`; };
function wireCountCard(el, after) { $$("[data-cnt]", el).forEach((b) => (b.onclick = () => (b.dataset.cnt === "review" ? countReview(after) : countModal(b.dataset.cnt, after)))); }
async function countModal(kind, after) {
  const prods = await q(sb.from("gc_products").select("id,name,category").eq("business_id", BID()).eq("daily_count", true).eq("active", true).order("category").order("name")).catch((e) => (err(e), null));
  if (!prods) return; if (!prods.length) return toast("No items are set for daily counting. Tick it on an item first.", "error");
  const m = openModal(`<div class="modal-head"><h2>📋 ${kind === "opening" ? "Opening" : "Closing"} stock count</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small" style="margin-top:-4px">Count what is on the shelf now and type it in. ${kind === "closing" ? "Do this at the end of the day, after the last bill." : "Do this before the first bill of the day."}</p>
    <div class="table-wrap"><table><tbody>${prods.map((p, i) => `<tr><td><b>${esc(p.name)}</b><div class="muted small">${esc(p.category)}</div></td><td style="width:130px"><input type="number" min="0" step="1" inputmode="numeric" data-ci="${p.id}" placeholder="Count" style="width:110px" ${i === 0 ? "autofocus" : ""}></td></tr>`).join("")}</tbody></table></div>
    <p class="err" id="ci-err"></p><div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ci-go">Save ${kind} count</button></div>`, { wide: true });
  $$("[data-ci]", m).forEach((x, i, all) => (x.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); (all[i + 1] || $("#ci-go", m)).focus(); } }));
  $("#ci-go", m).onclick = () => guard($("#ci-go", m), async () => {
    const counts = $$("[data-ci]", m).map((x) => ({ product_id: x.dataset.ci, counted: x.value === "" ? "" : Math.round(+x.value) }));
    const missing = counts.filter((c) => c.counted === "").length;
    if (missing && !(await new Promise((res) => { $("#ci-err", m).innerHTML = `${missing} item${missing === 1 ? " is" : "s are"} not counted. <button class="btn sm" id="ci-yes">Save the rest</button>`; $("#ci-yes", m).onclick = () => res(true); }))) return;
    const r = await rpc("gc_stock_count", { p_business: BID(), p_kind: kind, p_counts: counts });
    closeModal();
    if (owner() && r.mismatched) countReview(after);
    else openModal(`<div style="text-align:center"><div style="font-size:44px">${r.mismatched ? "⚠️" : "✅"}</div><h2>${r.mismatched ? `${r.mismatched} item${r.mismatched === 1 ? " doesn't" : "s don't"} match` : `All ${r.counted} items match`}</h2>
      <p class="muted">${r.mismatched ? "Your count is saved. The owner will check the difference." : "Thank you. The count is saved."}</p></div><div class="modal-foot"><button class="btn primary" data-close>Done</button></div>`);
    after && after(); });
}
async function countReview(after) {
  const rows = await q(sb.from("gc_stock_counts").select("*").eq("business_id", BID()).order("day", { ascending: false }).order("kind", { ascending: false }).order("product_name").limit(400)).catch((e) => (err(e), null));
  if (!rows) return; const open = rows.filter((r) => r.diff !== 0 && !r.ack_at);
  const sign = (n) => (n > 0 ? `+${n}` : String(n)), val = (r) => r.diff * r.price;
  const line = (r) => `<tr><td>${fmtDay(r.day)}<div class="muted small">${r.kind === "opening" ? "Opening" : "Closing"} · ${tm(r.created_at)}</div></td><td><b>${esc(r.product_name)}</b></td>
    <td class="num">${r.kind === "closing" && r.opening != null ? `${r.opening} − ${r.sold} sold → ` : ""}${r.expected}</td><td class="num">${r.counted}</td>
    <td class="num" style="${r.diff ? "color:var(--bad);font-weight:700" : ""}">${r.diff ? `${sign(r.diff)}<div class="small">${inr(val(r))}</div>` : "✓"}</td>
    <td>${r.diff ? (r.ack_at ? `<span class="pill good">Checked</span>${r.ack_note ? `<div class="muted small">${esc(r.ack_note)}</div>` : ""}` : `<label class="check"><input type="checkbox" data-ack="${r.id}" checked> Check</label>`) : ""}</td></tr>`;
  const m = openModal(`<div class="modal-head"><h2>📋 Stock counts</h2><button class="btn ghost" data-close>Close</button></div>
    ${open.length ? `<div class="card" style="border-color:var(--bad);padding:10px 12px"><b>⚠️ ${open.length} difference${open.length === 1 ? "" : "s"} to check</b> <span class="muted small">· worth ${inr(Math.abs(open.reduce((t, r) => t + val(r), 0)))} at selling price</span>
      <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>When</th><th>Item</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Difference</th><th></th></tr></thead><tbody>${open.map(line).join("")}</tbody></table></div>
      <div class="row" style="margin-top:8px;flex-wrap:nowrap"><input id="ck-note" placeholder="Note (optional), e.g. 2 Cokes given free to a regular" style="flex:1"><button class="btn primary" id="ck-go">✓ Acknowledge</button></div></div>`
      : `<p class="good" style="margin:0">✓ No differences to check.</p>`}
    <h3 style="margin-top:14px">History</h3>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Item</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Difference</th><th></th></tr></thead><tbody>${rows.filter((r) => !open.includes(r)).slice(0, 150).map(line).join("")}</tbody></table></div>` : `<p class="muted">No counts yet.</p>`}`, { wide: true });
  const go = $("#ck-go", m); if (go) go.onclick = () => guard(go, async () => { const ids = $$("[data-ack]:checked", m).map((x) => +x.dataset.ack); if (!ids.length) throw new Error("Tick at least one difference");
    await rpc("gc_stock_ack", { p_business: BID(), p_ids: ids, p_note: $("#ck-note", m).value }); toast("Checked"); countReview(after); after && after(); });
}

async function drawStock() {
  const el = $("#gs-view"); if (!el) return;
  const [all, cf] = await Promise.all([q(sb.from("gc_products").select("*").eq("business_id", BID()).order("category").order("name")),
    q(sb.from("gc_settings").select("snack_categories").eq("business_id", BID()).maybeSingle()).catch(() => null)]);
  const cats = catList(all, cf || { snack_categories: ["Snacks", "Drinks", "Food", "Accessories"] });
  if (G.stockCat && !cats.includes(G.stockCat)) G.stockCat = "";
  const rows = G.stockCat ? all.filter((p) => p.category === G.stockCat) : all, n = (c) => all.filter((p) => p.category === c).length;
  const ss = await rpc("gc_stock_status", { p_business: BID() }).catch(() => null); G.stockStat = ss;
  el.innerHTML = `${countCard(ss)}<div class="row" style="justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px"><span class="muted">${all.length} items</span><div class="row">${ctx().canWrite ? `<button class="btn" data-g="sale">🧾 Counter sale</button>` : ""}${canStock() ? `<button class="btn" id="gs-cats">🗂️ Categories</button><button class="btn primary" id="gs-new">＋ Item</button>` : ""}</div></div>
    ${all.length ? `<div class="chips" id="gs-cat" style="margin-bottom:12px">${chips([["", `All (${all.length})`], ...cats.map((c) => [c, `${c} (${n(c)})`])], [G.stockCat || ""])}</div>` : ""}
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Item</th><th>Category</th><th class="num">Price</th>${owner() ? `<th class="num">Cost</th>` : ""}<th class="num">Stock</th><th></th></tr></thead><tbody>
    ${rows.map((p) => `<tr><td><b>${esc(p.name)}</b> ${p.active ? "" : '<span class="pill bad">hidden</span>'}${p.daily_count ? ' <span class="pill info" title="Counted at opening and closing">📋 daily count</span>' : ""}</td><td>${esc(p.category)}</td><td class="num">${inr(p.price)}</td>${owner() ? `<td class="num muted">${inr(p.cost)}</td>` : ""}
      <td class="num" style="${p.track_stock && p.stock <= p.low_stock ? "color:var(--bad);font-weight:700" : ""}">${p.track_stock ? p.stock : "∞"}</td><td style="text-align:right">${canStock() ? `<button class="btn sm" data-sk="${p.id}">± Stock</button> <button class="btn sm" data-se="${p.id}">✎</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : all.length ? `<div class="card empty">No items in ${esc(G.stockCat)} yet.</div>` : `<div class="card empty">No snacks yet. Add drinks, snacks and accessories (extra controller, headset) so staff can put them on bills.</div>`}`;
  const cb = $("#gs-cat"); if (cb) pick(cb, { onChange: (v) => { G.stockCat = v[0] || ""; drawStock(); } });
  const cbtn = $("#gs-cats"); if (cbtn) cbtn.onclick = () => catModal();
  wireCountCard(el, drawStock);
  const edit = (p = {}) => formModal({ title: p.id ? "Edit item" : "New item", submitLabel: "Save",
    fields: [{ key: "name", label: "Name", required: true }, { key: "category", label: "Category", type: "select", options: [...new Set([...cats, ...(p.category ? [p.category] : [])])] }, { key: "price", label: "Selling price", type: "number", required: true, step: "0.01" }, { key: "cost", label: "Cost price", type: "number", step: "0.01" },
      ...(p.id ? [] : [{ key: "stock", label: "Opening stock", type: "number" }]), { key: "low_stock", label: "Warn when stock is at", type: "number" }, { key: "track_stock", label: "Track stock", type: "checkbox" }, { key: "daily_count", label: "Count opening & closing stock every day", type: "checkbox", full: true }, { key: "active", label: "Available to sell (untick to hide it from billing)", type: "checkbox", full: true }],
    extraFoot: `<button type="button" class="btn ghost" id="gs-newcat" style="margin-right:auto">＋ New category</button>`,
    values: { category: G.stockCat || cats[0] || "Snacks", low_stock: 5, track_stock: true, daily_count: false, active: true, stock: 0, cost: 0, ...p },
    onSave: async (v) => { if (p.id) await q(sb.from("gc_products").update(v).eq("id", p.id)); else await q(sb.from("gc_products").insert({ ...v, business_id: BID() })); G.products = null; drawStock(); } });
  const nb = $("#gs-new"); if (nb) nb.onclick = () => edit();
  document.addEventListener("click", newCatInForm);
  el.onclick = (e) => { const ed = e.target.closest("[data-se]"), sk = e.target.closest("[data-sk]");
    if (ed) edit(rows.find((x) => x.id === ed.dataset.se));
    if (sk) stockModal(rows.find((x) => x.id === sk.dataset.sk)); };
}
// Add or remove stock: tap ＋ Add or − Remove, then type how many (phone keypads have no minus key)
function stockModal(p) {
  const m = openModal(`<div class="modal-head"><h2>Stock · ${esc(p.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin-top:-4px">In stock now: <b>${p.stock}</b></p>
    <div class="row" style="gap:8px;margin:6px 0 12px"><button type="button" class="btn primary" data-dir="1" style="flex:1;font-size:1.05rem">＋ Add</button><button type="button" class="btn" data-dir="-1" style="flex:1;font-size:1.05rem">− Remove</button></div>
    <div class="field"><label id="sk-l">How many to add</label><input id="sk-n" type="number" inputmode="numeric" min="1" step="1" placeholder="0"></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">${[1, 6, 12, 24].map((k) => `<button type="button" class="btn sm" data-q="${k}">${k}</button>`).join("")}</div>
    <p style="margin:12px 0 0">New stock: <b id="sk-new" style="font-size:1.2rem">${p.stock}</b></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="sk-go">Update</button></div>`);
  let dir = 1; const inp = $("#sk-n", m);
  const draw = () => { const n = Math.max(0, Math.round(+inp.value || 0)), nw = p.stock + dir * n;
    $("#sk-l", m).textContent = dir > 0 ? "How many to add" : "How many to remove";
    m.querySelectorAll("[data-dir]").forEach((b) => b.classList.toggle("primary", +b.dataset.dir === dir));
    const el = $("#sk-new", m); el.textContent = nw; el.style.color = nw < 0 ? "var(--bad)" : ""; };
  m.querySelectorAll("[data-dir]").forEach((b) => (b.onclick = () => { dir = +b.dataset.dir; draw(); inp.focus(); }));
  m.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => { inp.value = b.dataset.q; draw(); }));
  inp.addEventListener("input", draw); setTimeout(() => inp.focus(), 50);
  const save = () => guard($("#sk-go", m), async () => { const n = Math.round(+inp.value || 0); if (!(n > 0)) throw new Error("Enter how many");
    const nw = p.stock + dir * n; if (nw < 0) throw new Error(`Only ${p.stock} in stock`);
    await q(sb.from("gc_products").update({ stock: nw }).eq("id", p.id)); closeModal(); toast(`${p.name}: ${dir > 0 ? "added" : "removed"} ${n} · now ${nw}`); G.products = null; drawStock(); });
  $("#sk-go", m).onclick = save; inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
}

// =====================================================================================
//  Memberships: hour packs per station or shared across stations, with an expiry date
// =====================================================================================
const fmtDay = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const hrs = (m) => { const h = Math.floor(m / 60), r = Math.round(m % 60); return h && r ? `${h}h ${r}m` : h ? `${h} hr${h === 1 ? "" : "s"}` : `${r} min`; };
const memState = (x) => { const today = new Date().toISOString().slice(0, 10), left = (x.buckets || []).reduce((t, b) => t + Math.max(0, b.minutes - (b.used || 0)), 0);
  if (x.status === "cancelled") return ["Cancelled", "bad"]; if (x.expires_on < today) return ["Expired", "bad"]; if (x.starts_on > today) return ["Starts " + fmtDay(x.starts_on), "info"];
  if (!left) return ["No hours left", "warn"]; const d = Math.round((new Date(x.expires_on + "T12:00:00") - new Date(today + "T12:00:00")) / 864e5) + 1; return [d <= 7 ? `${d} day${d === 1 ? "" : "s"} left` : "Active", d <= 7 ? "warn" : "good"]; };
const bucketLine = (b, st) => `${esc(b.name)}: <b>${hrs(Math.max(0, b.minutes - (b.used || 0)))}</b> of ${hrs(b.minutes)} left <span class="muted small">· ${b.station_ids?.length ? b.station_ids.map((id) => esc(st.find((x) => x.id === id)?.name || "?")).join(" or ") : "any station"}</span>`;
async function drawMembers() {
  const el = $("#gm-view"); if (!el) return; G.memTab = G.memTab || "members";
  const [plans, list, st] = await Promise.all([q(sb.from("gc_membership_plans").select("*").eq("business_id", BID()).order("price")),
    q(sb.from("gc_memberships").select("*").eq("business_id", BID()).order("created_at", { ascending: false }).limit(1000)), q(sb.from("gc_stations").select("id,name,type,sort").eq("business_id", BID()).order("sort").order("name"))]);
  const tabs = [["members", `Members (${list.filter((x) => memState(x)[1] !== "bad").length})`], ...(owner() ? [["plans", `Plans (${plans.length})`]] : [])];
  el.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px"><div class="tabs">${tabs.map(([k, l]) => `<button class="chip" data-mt="${k}" aria-pressed="${G.memTab === k}">${l}</button>`).join(" ")}</div>
    <div class="row">${ctx().canWrite ? `<button class="btn primary" id="gm-sell">＋ Sell membership</button>` : ""}${owner() ? `<button class="btn" id="gm-newplan">＋ Plan</button>` : ""}</div></div><div id="gm-body"></div>`;
  $$("[data-mt]", el).forEach((b) => (b.onclick = () => { G.memTab = b.dataset.mt; drawMembers(); }));
  const body = $("#gm-body", el);
  const planForm = (p = {}) => planModal(p, st);
  if ($("#gm-newplan", el)) $("#gm-newplan", el).onclick = () => planForm();
  if ($("#gm-sell", el)) $("#gm-sell", el).onclick = () => (plans.some((x) => x.active) ? sellModal(plans.filter((x) => x.active), st) : owner() ? planForm() : toast("Ask the owner to create a membership plan first", "error"));
  if (G.memTab === "plans") {
    body.innerHTML = plans.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${plans.map((p) => `<div class="card"><div class="card-head"><h3 style="margin:0">${esc(p.name)}</h3>${p.active ? '<span class="pill good">on sale</span>' : '<span class="pill">hidden</span>'}</div>
      <div class="gc-big" style="font-size:26px">${inr(p.price)}</div><p class="muted small" style="margin:2px 0 8px">Valid ${p.validity_days} days from the start date</p>
      ${p.buckets.map((b) => `<div class="small" style="margin:4px 0">⏱️ <b>${hrs(b.minutes)}</b> ${esc(b.name)} <span class="muted">· ${b.station_ids.length ? b.station_ids.map((id) => esc(st.find((x) => x.id === id)?.name || "?")).join(" or ") : "any station"}</span></div>`).join("")}
      ${p.notes ? `<p class="muted small">${esc(p.notes)}</p>` : ""}<div class="row" style="margin-top:10px"><button class="btn sm" data-pe="${p.id}">✎ Edit</button></div></div>`).join("")}</div>`
      : `<div class="card empty"><p><b>No membership plans yet.</b></p><p>Make hour packs customers pay for up front. For example: <b>Gold, ₹2,000 for 30 days</b> with 10 hours on PS5 #1 or PS5 #2, plus 5 hours on the pool table.</p><button class="btn primary" id="gm-first">＋ Create a plan</button></div>`;
    const f = $("#gm-first", body); if (f) f.onclick = () => planForm();
    body.onclick = (e) => { const b = e.target.closest("[data-pe]"); if (b) planForm(plans.find((x) => x.id === b.dataset.pe)); };
    return;
  }
  G.memQ = G.memQ ?? ""; G.memF = G.memF || "active";
  const flt = (x) => { const k = memState(x)[1]; return G.memF === "all" || (G.memF === "active" ? k !== "bad" : G.memF === "ending" ? k === "warn" : k === "bad"); };
  const rows = list.filter((x) => flt(x) && (!G.memQ || `${x.customer_name} ${x.customer_phone} ${x.plan_name}`.toLowerCase().includes(G.memQ.toLowerCase())));
  body.innerHTML = `<div class="row" style="gap:8px;margin-bottom:10px;flex-wrap:wrap"><input id="gm-q" placeholder="Search name, mobile or plan" value="${esc(G.memQ)}" style="flex:1;min-width:200px"><div class="chips" id="gm-f">${chips([["active", "Active"], ["ending", "Ending soon / low"], ["ended", "Expired / cancelled"], ["all", "All"]], [G.memF])}</div></div>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Customer</th><th>Plan</th><th>Hours left</th><th>Valid till</th><th></th></tr></thead><tbody>${rows.map((x) => { const [lab, k] = memState(x);
      return `<tr><td><b>${esc(x.customer_name || "Customer")}</b><br><span class="muted small">${esc(prettyPhone(x.customer_phone || ""))}</span></td><td>${esc(x.plan_name)}</td>
      <td class="small">${x.buckets.map((b) => `${esc(b.name)}: <b>${hrs(Math.max(0, b.minutes - (b.used || 0)))}</b>`).join("<br>")}</td><td>${fmtDay(x.expires_on)}<br><span class="pill ${k}">${lab}</span></td>
      <td style="text-align:right"><button class="btn sm" data-mv="${x.id}">View</button></td></tr>`; }).join("")}</tbody></table></div>`
      : `<div class="card empty">${list.length ? "No memberships match." : `No members yet.${plans.length ? " Tap <b>Sell membership</b> to add one." : owner() ? " Create a plan first, then sell it." : ""}`}</div>`}`;
  $("#gm-q", body).oninput = (e) => { G.memQ = e.target.value; clearTimeout(G.memT); G.memT = setTimeout(() => { drawMembers().then(() => { const i = $("#gm-q"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 300); };
  pick($("#gm-f", body), { onChange: (v) => { G.memF = v[0] || "active"; drawMembers(); } });
  body.onclick = (e) => { const b = e.target.closest("[data-mv]"); if (b) memberModal(list.find((x) => x.id === b.dataset.mv), st); };
}
function planModal(p, st) {
  let bk = (p.buckets || []).map((b) => ({ ...b })); if (!bk.length) bk = [{ name: "Gaming hours", minutes: 600, station_ids: [] }];
  const m = openModal(`<div class="modal-head"><h2>${p.id ? "Edit plan" : "New membership plan"}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="fields"><div class="field"><label>Plan name</label><input id="mp-n" value="${esc(p.name || "")}" placeholder="Gold monthly"></div><div class="field"><label>Price (₹)</label><input id="mp-p" type="number" min="0" step="0.01" value="${p.price ?? ""}"></div>
      <div class="field"><label>Valid for (days)</label><input id="mp-d" type="number" min="1" value="${p.validity_days ?? 30}"></div><label class="check" style="align-self:end"><input type="checkbox" id="mp-a" ${p.active === false ? "" : "checked"}> On sale</label>
      <div class="field" style="grid-column:1/-1"><label>Note on the plan (optional)</label><input id="mp-x" value="${esc(p.notes || "")}" placeholder="Weekdays only, not on tournaments"></div></div>
    <h3 style="margin:14px 0 4px">Hours in this plan</h3><p class="muted small" style="margin:0">Pick one station for hours on that station only, or several to share the hours between them (e.g. 2 hrs on A or B). Pick none for any station.</p>
    <div id="mp-b"></div><button class="btn" id="mp-add" style="margin-top:8px">＋ Add more hours</button><p class="err" id="mp-err"></p>
    <div class="modal-foot">${p.id ? `<button class="btn ghost danger" id="mp-del" style="margin-right:auto">Delete plan</button>` : ""}<button class="btn" data-close>Cancel</button><button class="btn primary" id="mp-save">Save plan</button></div>`, { wide: true });
  const draw = () => { $("#mp-b", m).innerHTML = bk.map((b, i) => `<div class="card" style="padding:10px;margin-top:8px" data-bi="${i}"><div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap">
      <div class="field" style="flex:1;min-width:140px"><label>Name</label><input data-k="name" value="${esc(b.name || "")}" placeholder="PS5 hours"></div><div class="field" style="width:110px"><label>Hours</label><input data-k="hours" type="number" min="0.25" step="0.25" value="${+(b.minutes / 60).toFixed(2)}"></div>
      ${bk.length > 1 ? `<button class="btn sm danger" data-bd="${i}">✕</button>` : ""}</div>
      <div class="chips" style="margin-top:8px" data-bs="${i}">${st.length ? st.map((x) => `<button type="button" class="chip" data-sid="${x.id}" aria-pressed="${(b.station_ids || []).includes(x.id)}">${esc(x.name)}</button>`).join("") : `<span class="muted small">Add stations first in Stations & pricing.</span>`}</div>
      <p class="muted small" style="margin:6px 0 0">${(b.station_ids || []).length ? `Usable on ${(b.station_ids || []).map((id) => esc(st.find((x) => x.id === id)?.name || "")).join(" or ")}` : "Usable on any station"}</p></div>`).join(""); };
  const read = () => $$("[data-bi]", m).forEach((el) => { const b = bk[+el.dataset.bi]; b.name = $("[data-k=name]", el).value.trim(); b.minutes = Math.round(+$("[data-k=hours]", el).value * 60); });
  draw();
  $("#mp-add", m).onclick = () => { read(); bk.push({ name: "", minutes: 120, station_ids: [] }); draw(); };
  $("#mp-b", m).onclick = (e) => { const d = e.target.closest("[data-bd]"), c = e.target.closest("[data-sid]");
    if (d) { read(); bk.splice(+d.dataset.bd, 1); draw(); }
    if (c) { read(); const b = bk[+c.closest("[data-bs]").dataset.bs], id = c.dataset.sid; b.station_ids = (b.station_ids || []).includes(id) ? b.station_ids.filter((x) => x !== id) : [...(b.station_ids || []), id]; draw(); } };
  $("#mp-save", m).onclick = () => guard($("#mp-save", m), async () => { read(); $("#mp-err", m).textContent = "";
    const row = { name: $("#mp-n", m).value.trim(), price: +$("#mp-p", m).value || 0, validity_days: Math.max(1, Math.round(+$("#mp-d", m).value || 30)), active: $("#mp-a", m).checked, notes: $("#mp-x", m).value.trim(),
      buckets: bk.map((b, i) => ({ name: b.name || `Hours ${i + 1}`, minutes: b.minutes, station_ids: b.station_ids || [] })) };
    if (!row.name) throw new Error("Give the plan a name"); if (bk.some((b) => !(b.minutes > 0))) throw new Error("Enter the hours for each line");
    if (p.id) await q(sb.from("gc_membership_plans").update(row).eq("id", p.id)); else await q(sb.from("gc_membership_plans").insert({ ...row, business_id: BID() }));
    closeModal(); toast("Plan saved"); G.memTab = "plans"; drawMembers(); });
  const del = $("#mp-del", m); if (del) del.onclick = async () => { if (await confirmBox(`Delete ${p.name}?`, "Members who already bought it keep their hours. You can also just hide it from sale.", "Delete", { danger: true }))
    guard(null, async () => { await q(sb.from("gc_membership_plans").delete().eq("id", p.id)); toast("Plan deleted"); drawMembers(); }); else planModal(p, st); };
}
function sellModal(plans, st) {
  let pl = plans[0];
  const m = openModal(`<div class="modal-head"><h2>🎟️ Sell membership</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="chips" id="ms-p">${chips(plans.map((p) => [p.id, `${p.name} · ${inr(p.price)}`]), [pl.id])}</div><div id="ms-sum" class="card" style="margin-top:10px;padding:10px 12px"></div>
    <div class="fields" style="margin-top:10px"><div class="field"><label>Customer name</label><input id="g-cname"></div><div class="field"><label>WhatsApp number</label>${phoneInput("g-cph", { required: true })}</div>
      <div class="field"><label>Starts on</label><input id="ms-d" type="date" value="${todayISO()}"></div>${discField()}</div>
    <table class="gc-tot" style="width:100%;margin-top:8px"><tbody id="g-tots"></tbody></table><div id="g-pays"></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ms-go">✓ Sell & make bill</button></div>`, { wide: true });
  const tot = () => totals(+pl.price, discOf(m, +pl.price));
  const draw = () => { const t = tot(), end = new Date($("#ms-d", m).value + "T12:00:00"); end.setDate(end.getDate() + pl.validity_days - 1);
    $("#ms-sum", m).innerHTML = `${pl.buckets.map((b) => `<div class="small">⏱️ <b>${hrs(b.minutes)}</b> ${esc(b.name)} <span class="muted">· ${b.station_ids.length ? b.station_ids.map((id) => esc(st.find((x) => x.id === id)?.name || "?")).join(" or ") : "any station"}</span></div>`).join("")}<div class="small" style="margin-top:4px">Valid till <b>${fmtDay(end.toISOString().slice(0, 10))}</b></div>`;
    $("#g-tots", m).innerHTML = `<tr><td>Price</td><td class="num">${inr2(pl.price)}</td></tr>${discRow(m, +pl.price)}${t.t ? `<tr><td>GST ${t.t}%${t.incl ? " (included)" : ""}</td><td class="num">${inr2(t.tax)}</td></tr>` : ""}<tr class="g"><td>Total</td><td class="num">${inr(t.total)}</td></tr>`; m.syncPay && m.syncPay(); };
  const getPays = payBox(m, { total: () => tot().total }); draw();
  pick($("#ms-p", m), { onChange: (v) => { pl = plans.find((x) => x.id === v[0]) || pl; draw(); } });
  $("#ms-d", m).addEventListener("input", draw); wireDisc(m, draw);
  $("#ms-go", m).onclick = () => guard($("#ms-go", m), async () => { const ph = readPhone("g-cph", m); if (!ph) throw new Error("Add the customer's mobile number");
    const r = await rpc("gc_membership_sell", { p_business: BID(), p: { plan_id: pl.id, customer_name: $("#g-cname", m).value.trim(), customer_phone: ph, starts_on: $("#ms-d", m).value, discount: discOf(m, +pl.price), payments: getPays() } });
    closeModal(); G.memTab = "members"; drawMembers(); billDone(r.bill, false); });
}
async function memberModal(x, st) {
  const uses = await q(sb.from("gc_membership_uses").select("*").eq("membership_id", x.id).order("created_at", { ascending: false }).limit(50)).catch(() => []);
  const [lab, k] = memState(x);
  const m = openModal(`<div class="modal-head"><h2>🎟️ ${esc(x.customer_name || "Member")}</h2><button class="btn ghost" data-close>Close</button></div>
    <p style="margin:0">${esc(x.plan_name)} · <span class="pill ${k}">${lab}</span></p><p class="muted small" style="margin:4px 0 10px">${esc(prettyPhone(x.customer_phone || ""))} · ${fmtDay(x.starts_on)} to <b>${fmtDay(x.expires_on)}</b> · paid ${inr(x.price)}</p>
    <div class="card" style="padding:10px 12px">${x.buckets.map((b) => `<div style="margin:4px 0">${bucketLine(b, st)}</div>`).join("")}</div>
    <h3 style="margin-top:14px">Hours used</h3>${uses.length ? `<div class="table-wrap"><table><tbody>${uses.map((u) => `<tr><td>${new Date(u.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td><td>${esc(u.station_name || "")}</td><td>${esc(x.buckets[u.bucket]?.name || "")}</td><td class="num">${hrs(u.minutes)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Not used yet. At billing, staff pick <b>Use membership hours</b>.</p>`}
    ${x.notes ? `<p class="muted small">${esc(x.notes)}</p>` : ""}
    <div class="modal-foot">${owner() && x.status === "active" ? `<button class="btn ghost danger" id="mm-c" style="margin-right:auto">Cancel membership</button><button class="btn" id="mm-a">Adjust hours</button><button class="btn" id="mm-e">Extend</button>` : owner() ? `<button class="btn" id="mm-e">Extend / restart</button>` : ""}<button class="btn primary" data-close>Done</button></div>`, { wide: true });
  const act = (a, p) => guard(null, async () => { const v = await rpc("gc_membership_update", { p_id: x.id, p_action: a, p }); toast("Saved"); drawMembers(); memberModal(v, st); });
  const e = $("#mm-e", m); if (e) e.onclick = () => formModal({ title: "Extend membership", submitLabel: "Extend", fields: [{ key: "days", label: "Add days", type: "number", required: true }], values: { days: 30 }, onSave: (v) => act("extend", { days: v.days }) });
  const c = $("#mm-c", m); if (c) c.onclick = () => formModal({ title: "Cancel membership", submitLabel: "Cancel membership", fields: [{ key: "reason", label: "Reason", required: true }], onSave: (v) => act("cancel", { reason: v.reason }) });
  const a = $("#mm-a", m); if (a) a.onclick = () => formModal({ title: "Adjust hours left", submitLabel: "Save",
    fields: x.buckets.map((b, i) => ({ key: "b" + i, label: `${b.name}: hours left (of ${+(b.minutes / 60).toFixed(2)})`, type: "number", step: "0.25" })),
    values: Object.fromEntries(x.buckets.map((b, i) => ["b" + i, +((b.minutes - (b.used || 0)) / 60).toFixed(2)])),
    onSave: (v) => act("adjust", { buckets: x.buckets.map((b, i) => { const left = Math.max(0, Math.round((+v["b" + i] || 0) * 60)), total = Math.max(b.minutes, left); return { ...b, minutes: total, used: total - left }; }) }) });
}

// =====================================================================================
//  Cash & day close: opening balance, expenses, cash ⇄ bank, count notes, close each day in order
// =====================================================================================
const NOTES = [500, 200, 100, 50, 20, 10];
const EXP_CATS = ["Snacks purchase", "Salary / advance", "Electricity", "Rent", "Repairs", "Cleaning", "Tea / food", "Other"];
const sgn = (n) => (+n > 0 ? "+" : +n < 0 ? "−" : "") + inr(Math.abs(+n));
async function drawCash() {
  const el = $("#gc-cash"); if (!el) return; if (!G.board) await loadBoard().catch(() => {});
  if (!owner()) {   // staff: add expenses for today and see what they added
    const ex = await q(sb.from("gc_expenses").select("*").eq("business_id", BID()).eq("day", bizToday()).order("created_at", { ascending: false }));
    el.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><span class="muted">Today · ${dayStr(bizToday())}</span><button class="btn primary" id="cx-add">＋ Expense</button></div>${expList(ex, false)}`;
    $("#cx-add", el).onclick = () => expModal(bizToday(), drawCash); return;
  }
  const st = await rpc("gc_cash_status", { p_business: BID(), p_day: G.cashDay || null });
  if (!st.set_up) {
    el.innerHTML = `<div class="card" style="max-width:560px"><h2 style="margin-top:0">💰 Start your cash book</h2><p class="muted">Enter the cash in hand and the money in the bank on the day you start. Each day after that opens with what you counted at the last close.</p>
      <div class="fields"><div class="field"><label>Start from</label><input id="cs-d" type="date" value="${bizToday()}" max="${bizToday()}"></div><div></div>
      <div class="field"><label>Cash in hand (₹)</label><input id="cs-c" type="number" min="0" step="1" placeholder="0"></div><div class="field"><label>Money in the bank (₹)</label><input id="cs-b" type="number" min="0" step="1" placeholder="0"></div></div>
      <p class="muted small">Business day ends at <b>${dayEnd() === "00:00" ? "midnight" : t12(dayEnd())}</b>. Change it in Stations & pricing → Bill & timer settings.</p>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="cs-go">Start cash book</button></div></div>`;
    $("#cs-go", el).onclick = () => guard($("#cs-go", el), async () => { await rpc("gc_cash_setup", { p_business: BID(), p_start: $("#cs-d", el).value, p_cash: +$("#cs-c", el).value || 0, p_bank: +$("#cs-b", el).value || 0 }); toast("Cash book started"); drawCash(); });
    return;
  }
  const f = st.figures, c = st.closed, d = st.day, ex = await q(sb.from("gc_expenses").select("*").eq("business_id", BID()).eq("day", d).order("created_at", { ascending: false }));
  const isNext = d === st.next_to_close, isToday = d === st.today, canClose = !c && isNext && d <= st.today;
  const line = (l, v, b) => `<tr${b ? ' style="font-weight:700;border-top:2px solid var(--line)"' : ""}><td>${l}</td><td class="num">${typeof v === "string" ? v : sgn(v)}</td></tr>`;
  el.innerHTML = `${st.pending.length ? `<div class="card" style="border-color:var(--warn);margin-bottom:12px;padding:10px 14px">📒 <b>${st.pending.length === 1 ? `${dayStr(st.pending[0])} isn't closed yet.` : `${st.pending.length} days aren't closed yet (from ${dayStr(st.pending[0])}).`}</b> Days close in order, so each one opens with the last count. ${d !== st.next_to_close ? `<button class="btn sm" data-cd="${st.next_to_close}">Open ${dayStr(st.next_to_close)}</button>` : ""}</div>` : ""}
    <div class="row" style="justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <div class="row" style="gap:6px"><button class="btn sm" data-cd="${addDays(d, -1)}">‹</button><b style="min-width:150px;text-align:center">${dayStr(d)}${isToday ? " (today)" : ""}</b><button class="btn sm" data-cd="${addDays(d, 1)}" ${d >= st.today ? "disabled" : ""}>›</button>
        ${c ? '<span class="pill good">✓ Closed</span>' : canClose ? '<span class="pill warn">Open</span>' : '<span class="pill">Not closed</span>'}</div>
      <div class="row">${!c ? `<button class="btn" id="cx-add">＋ Expense</button><button class="btn" id="cx-mv">⇄ Cash / bank</button>` : ""}${canClose ? `<button class="btn primary" id="cx-close">🧮 Close ${isToday ? "today" : dayStr(d)}</button>` : ""}</div></div>
    <p class="muted small" style="margin:-6px 0 12px">Counts sales from ${dayStr(d)} ${t12(dayEnd())} to ${dayStr(addDays(d, 1))} ${t12(dayEnd())}</p>
    <div class="grid g2">
      <div class="card"><h3 style="margin-top:0">💵 Cash in hand</h3><table class="gc-tot" style="width:100%;min-width:0"><tbody>
        ${line(`Opening <span class="muted small">(${f.opening_from === "start" ? "starting balance" : "counted " + dayStr(f.opening_from)})</span>`, inr(f.opening_cash))}${line("Cash collected", +f.cash_sales)}
        ${line("Expenses paid in cash", -f.exp_cash)}${+f.to_bank ? line("Deposited in bank", -f.to_bank) : ""}${+f.to_cash ? line("Taken out of bank", +f.to_cash) : ""}${line("Should be in hand", inr(f.expected_cash), 1)}
        ${c ? `${line("Counted", inr(c.counted_cash), 1)}<tr><td>Difference</td><td class="num" style="font-weight:700;color:${+c.diff_cash ? "var(--bad)" : "var(--good)"}">${+c.diff_cash ? sgn(c.diff_cash) : "✓ Tallied"}</td></tr>` : ""}</tbody></table></div>
      <div class="card"><h3 style="margin-top:0">🏦 Bank</h3><table class="gc-tot" style="width:100%;min-width:0"><tbody>
        ${line("Opening", inr(f.opening_bank))}${line("UPI collected", +f.upi_sales)}${line("Card collected", +f.card_sales)}${line("Expenses paid from bank", -f.exp_bank)}
        ${+f.to_bank ? line("Cash deposited", +f.to_bank) : ""}${+f.to_cash ? line("Cash taken out", -f.to_cash) : ""}${line("Should be in the bank", inr(f.expected_bank), 1)}
        ${c ? `${line("Bank balance", inr(c.counted_bank), 1)}<tr><td>Difference</td><td class="num" style="font-weight:700;color:${+c.diff_bank ? "var(--bad)" : "var(--good)"}">${+c.diff_bank ? sgn(c.diff_bank) : "✓ Tallied"}</td></tr>` : ""}</tbody></table></div></div>
    ${c ? `<div class="card" style="margin-top:12px;padding:10px 14px">🧮 <b>Closed</b> ${fmtDT(c.closed_at)}${Object.keys(c.denoms || {}).length ? ` · notes: ${Object.entries(c.denoms).filter(([, n]) => +n).map(([k, n]) => (k === "coins" ? `coins ${inr(n)}` : `₹${k}×${n}`)).join(", ")}` : ""}${c.note ? ` · ${esc(c.note)}` : ""}
      ${st.history[0]?.day === d ? ` <button class="btn sm ghost" id="cx-reopen">Reopen</button>` : ""}</div>` : ""}
    <h3 style="margin-top:16px">Expenses & moves · ${dayStr(d)}</h3>${expList(ex, !c)}
    <h3 style="margin-top:16px">Closed days</h3>${st.history.length ? `<div class="table-wrap"><table><thead><tr><th>Day</th><th class="num">Opening cash</th><th class="num">Cash in</th><th class="num">Out</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Cash diff</th><th class="num">Bank diff</th></tr></thead><tbody>
      ${st.history.map((h) => `<tr data-cd="${h.day}" style="cursor:pointer"><td><b>${dayStr(h.day)}</b></td><td class="num">${inr(h.opening_cash)}</td><td class="num">${inr(+h.cash_sales + +h.to_cash)}</td><td class="num">${inr(+h.exp_cash + +h.to_bank)}</td><td class="num">${inr(h.expected_cash)}</td><td class="num">${inr(h.counted_cash)}</td>
        <td class="num" style="color:${+h.diff_cash ? "var(--bad)" : "var(--good)"};font-weight:600">${+h.diff_cash ? sgn(h.diff_cash) : "✓"}</td><td class="num" style="color:${+h.diff_bank ? "var(--bad)" : "var(--good)"};font-weight:600">${+h.diff_bank ? sgn(h.diff_bank) : "✓"}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No days closed yet.</p>`}`;
  $$("[data-cd]", el).forEach((b) => (b.onclick = () => { G.cashDay = b.dataset.cd; drawCash(); }));
  const ad = $("#cx-add", el); if (ad) ad.onclick = () => expModal(d, drawCash);
  const mv = $("#cx-mv", el); if (mv) mv.onclick = () => moveModal(d, drawCash);
  const cl = $("#cx-close", el); if (cl) cl.onclick = () => closeModalDay(st, drawCash);
  const ro = $("#cx-reopen", el); if (ro) ro.onclick = async () => { if (await confirmBox(`Reopen ${dayStr(d)}?`, "You can then add or remove entries and close it again.", "Reopen")) guard(null, async () => { await rpc("gc_cash_reopen", { p_business: BID(), p_day: d }); toast("Reopened"); drawCash(); }); else drawCash(); };
  el.querySelectorAll("[data-xd]").forEach((b) => (b.onclick = () => guard(b, async () => { await rpc("gc_expense_save", { p_business: BID(), p: { delete: +b.dataset.xd } }); drawCash(); })));
}
const expList = (ex, canDel) => ex.length ? `<div class="table-wrap"><table><tbody>${ex.map((e) => `<tr><td>${tm(e.created_at)}</td><td><b>${esc(e.category)}</b>${e.note ? `<div class="muted small">${esc(e.note)}</div>` : ""}</td>
    <td>${e.kind === "expense" ? `<span class="pill">${e.paid_from === "bank" ? "🏦 bank" : "💵 cash"}</span>` : `<span class="pill info">${e.kind === "to_bank" ? "💵 → 🏦" : "🏦 → 💵"}</span>`}</td><td class="num"><b>${inr(e.amount)}</b></td>
    <td style="text-align:right">${canDel && owner() ? `<button class="btn sm ghost" data-xd="${e.id}" title="Delete">✕</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nothing yet.</p>`;
function expModal(day, after) {
  const m = openModal(`<div class="modal-head"><h2>＋ Expense · ${dayStr(day)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="chips" id="ex-c">${chips(EXP_CATS.map((x) => [x, x]), ["Other"])}</div>
    <div class="fields" style="margin-top:10px"><div class="field"><label>Amount (₹)</label><input id="ex-a" type="number" min="1" step="1" autofocus></div>
      <div class="field"><label>Paid from</label><div class="chips" id="ex-p">${chips([["cash", "💵 Cash"], ["bank", "🏦 Bank / UPI"]], ["cash"])}</div></div>
      <div class="field" style="grid-column:1/-1"><label>Note</label><input id="ex-n" placeholder="e.g. 2 crates Coke from Sharma Traders"></div></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ex-go">Save expense</button></div>`);
  let cat = "Other", from = "cash"; pick($("#ex-c", m), { onChange: (v) => (cat = v[0] || "Other") }); pick($("#ex-p", m), { onChange: (v) => (from = v[0] || "cash") });
  $("#ex-go", m).onclick = () => guard($("#ex-go", m), async () => { const a = +$("#ex-a", m).value; if (!(a > 0)) throw new Error("Enter the amount");
    await rpc("gc_expense_save", { p_business: BID(), p: { day, amount: a, category: cat, paid_from: from, note: $("#ex-n", m).value.trim() } }); closeModal(); toast("Expense saved"); after(); });
}
function moveModal(day, after) {
  const m = openModal(`<div class="modal-head"><h2>⇄ Move money · ${dayStr(day)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="chips" id="mv-k">${chips([["to_bank", "💵 Cash deposited in bank"], ["to_cash", "🏦 Cash taken out of bank"]], ["to_bank"])}</div>
    <div class="fields" style="margin-top:10px"><div class="field"><label>Amount (₹)</label><input id="mv-a" type="number" min="1" step="1"></div><div class="field"><label>Note</label><input id="mv-n" placeholder="optional"></div></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="mv-go">Save</button></div>`);
  let k = "to_bank"; pick($("#mv-k", m), { onChange: (v) => (k = v[0] || "to_bank") });
  $("#mv-go", m).onclick = () => guard($("#mv-go", m), async () => { const a = +$("#mv-a", m).value; if (!(a > 0)) throw new Error("Enter the amount");
    await rpc("gc_expense_save", { p_business: BID(), p: { day, kind: k, amount: a, note: $("#mv-n", m).value.trim() } }); closeModal(); toast("Saved"); after(); });
}
function closeModalDay(st, after) {
  const f = st.figures, d = st.day;
  const m = openModal(`<div class="modal-head"><h2>🧮 Close ${dayStr(d)}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small" style="margin-top:-4px">Count the cash in the drawer note by note, then enter the bank balance.</p>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:14px"><div><h3 style="margin:4px 0 8px">💵 Cash count</h3><table class="gc-tot" style="width:100%;min-width:0"><tbody>
      ${NOTES.map((n) => `<tr><td>₹${n} ×</td><td><input type="number" min="0" step="1" data-dn="${n}" placeholder="0" style="width:80px"></td><td class="num" data-dt="${n}">₹0</td></tr>`).join("")}
      <tr><td>Coins</td><td><input type="number" min="0" step="1" id="dn-coins" placeholder="₹" style="width:80px"></td><td class="num" id="dt-coins">₹0</td></tr>
      <tr class="g"><td>Counted</td><td></td><td class="num" id="dn-tot">₹0</td></tr><tr><td>Should be</td><td></td><td class="num">${inr(f.expected_cash)}</td></tr><tr><td><b>Difference</b></td><td></td><td class="num" id="dn-diff"></td></tr></tbody></table></div>
      <div><h3 style="margin:4px 0 8px">🏦 Bank</h3><div class="field"><label>Balance now (₹)</label><input id="cb-bank" type="number" min="0" step="1" value="${Math.round(f.expected_bank)}"></div>
        <p class="small">Should be <b>${inr(f.expected_bank)}</b> · Difference <b id="cb-diff">✓</b></p><div class="field"><label>Note</label><input id="cb-note" placeholder="e.g. ₹20 short, change given"></div></div></div>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cb-go">✓ Close the day</button></div>`, { wide: true });
  const count = () => NOTES.reduce((t, n) => t + n * (+$(`[data-dn="${n}"]`, m).value || 0), 0) + (+$("#dn-coins", m).value || 0);
  const dif = (v, e, el) => { const x = Math.round((v - e) * 100) / 100; el.textContent = x ? sgn(x) : "✓ Tallied"; el.style.color = x ? "var(--bad)" : "var(--good)"; };
  const draw = () => { NOTES.forEach((n) => ($(`[data-dt="${n}"]`, m).textContent = inr(n * (+$(`[data-dn="${n}"]`, m).value || 0)))); $("#dt-coins", m).textContent = inr(+$("#dn-coins", m).value || 0);
    $("#dn-tot", m).textContent = inr(count()); dif(count(), +f.expected_cash, $("#dn-diff", m)); dif(+$("#cb-bank", m).value || 0, +f.expected_bank, $("#cb-diff", m)); };
  m.addEventListener("input", draw); draw();
  $("#cb-go", m).onclick = () => guard($("#cb-go", m), async () => {
    const den = Object.fromEntries([...NOTES.map((n) => [n, +$(`[data-dn="${n}"]`, m).value || 0]), ["coins", +$("#dn-coins", m).value || 0]]);
    await rpc("gc_cash_close", { p_business: BID(), p_day: d, p_cash: count(), p_bank: +$("#cb-bank", m).value || 0, p_denoms: den, p_note: $("#cb-note", m).value.trim() });
    closeModal(); toast(`${dayStr(d)} closed`); G.cashDay = null; after(); });
}

// =====================================================================================
//  Reports (owner)
// =====================================================================================
function stationTable(r) {
  const rows = r.by_station, T = (k) => rows.reduce((t, x) => t + +x[k], 0), top = Math.max(1, ...rows.map((x) => +x.total));
  if (!rows.length) return `<p class="muted">No stations yet.</p>`;
  return `<div class="table-wrap" style="border:0"><table><thead><tr><th>Station</th><th class="num">Sessions</th><th class="num">Hours played</th><th class="num">Busy</th><th class="num">Gaming</th><th class="num">Snacks</th><th class="num">Total sales</th><th class="num">Avg per session</th>${T("member_minutes") ? `<th class="num">Membership hrs</th>` : ""}</tr></thead><tbody>
    ${rows.map((x) => `<tr><td><b>${esc(x.name)}</b> <span class="muted small">${esc(x.type)}</span><div class="gc-bar" style="height:6px;margin-top:4px;max-width:180px"><i style="width:${(+x.total / top) * 100}%"></i></div></td><td class="num">${x.sessions}</td><td class="num">${x.hours}</td><td class="num">${Math.round((x.hours / (r.range_hours || 1)) * 100)}%</td>
      <td class="num">${inr(x.gaming)}</td><td class="num">${inr(x.items)}</td><td class="num"><b>${inr(x.total)}</b></td><td class="num">${inr(x.avg_bill)}</td>${T("member_minutes") ? `<td class="num">${+(x.member_minutes / 60).toFixed(1)}</td>` : ""}</tr>`).join("")}
    <tr style="font-weight:700"><td>All stations</td><td class="num">${T("sessions")}</td><td class="num">${T("hours").toFixed(2)}</td><td></td><td class="num">${inr(T("gaming"))}</td><td class="num">${inr(T("items"))}</td><td class="num">${inr(T("total"))}</td><td class="num">${T("sessions") ? inr(T("total") / T("sessions")) : "–"}</td>${T("member_minutes") ? `<td class="num">${+(T("member_minutes") / 60).toFixed(1)}</td>` : ""}</tr></tbody></table></div>
    <p class="muted small" style="margin:6px 0 0">Gaming is after membership hours used. Counter sales without a station aren't in this table${r.memberships?.sold ? `; ${r.memberships.sold} membership${r.memberships.sold === 1 ? "" : "s"} sold for ${inr(r.memberships.amount)}` : ""}.</p>`;
}
async function drawReports() {
  const el = $("#gr-view"); if (!el) return;
  if (!G.board) await loadBoard().catch(() => {});
  G.repFrom = $("#gr-f")?.value || G.repFrom || new Date(Date.parse(bizToday() + "T12:00:00Z") - 6 * 864e5).toISOString().slice(0, 10); G.repTo = $("#gr-t")?.value || G.repTo || bizToday();
  const r = await rpc("gc_report", { p_business: BID(), p_from: G.repFrom, p_to: G.repTo }), s = r.summary;
  const days = []; for (let d = new Date(G.repFrom + "T12:00:00"); d <= new Date(G.repTo + "T12:00:00"); d.setDate(d.getDate() + 1)) days.push(d.toISOString().slice(0, 10));
  const byD = Object.fromEntries(r.daily.map((x) => [x.d, x])), mx = Math.max(1, ...r.daily.map((x) => +x.sales)), peak = Array.from({ length: 24 }, (_, h) => r.peak.find((p) => p.hour === h)?.sessions || 0), mp = Math.max(1, ...peak);
  const hb = (rows, k, v) => { const top = Math.max(1, ...rows.map((x) => +x[v])); return rows.length ? rows.map((x) => `<div class="row" style="flex-wrap:nowrap;margin:5px 0"><span class="small" style="width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x[k])}</span><div class="gc-bar" style="flex:1;height:10px"><i style="width:${(x[v] / top) * 100}%"></i></div><b class="small num" style="width:80px;text-align:right">${inr(x[v])}</b></div>`).join("") : `<p class="muted">No data</p>`; };
  el.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><div class="row"><input type="date" id="gr-f" value="${G.repFrom}"><input type="date" id="gr-t" value="${G.repTo}"></div><button class="btn" onclick="window.print()">🖨️ Print / PDF</button></div>
    <div class="grid g4">${A.kpi("Sales", inr(s.sales), `${s.bills} bills`)}${A.kpi("Collected", inr(s.collected), "cash + UPI + card")}${A.kpi("Gaming time", inr(s.gaming))}${A.kpi("Snacks", inr(s.items))}
      ${A.kpi("GST", inr(s.tax))}${A.kpi("Discounts", inr(s.discount))}${A.kpi("Pending (all time)", inr(s.outstanding))}${A.kpi("LP matches", s.lp_matches)}</div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));margin-top:14px">
      <div class="card"><h3>Daily sales</h3><div class="gc-bars">${days.map((d) => `<i style="height:${((+byD[d]?.sales || 0) / mx) * 100}%" title="${d}: ${inr(byD[d]?.sales || 0)}"></i>`).join("")}</div><div class="row muted small" style="justify-content:space-between"><span>${days[0]?.slice(5)}</span><span>${days.at(-1)?.slice(5)}</span></div></div>
      <div class="card"><h3>Busy hours</h3><div class="gc-bars">${peak.map((v, h) => `<i style="height:${(v / mp) * 100}%;background:var(--good)" title="${h}:00 · ${v} sessions"></i>`).join("")}</div><div class="row muted small" style="justify-content:space-between"><span>12 am</span><span>12 pm</span><span>11 pm</span></div></div>
      <div class="card"><h3>Cash, UPI, card</h3>${hb(r.by_mode.map((x) => ({ ...x, mode: x.mode.toUpperCase() })), "mode", "amount")}</div>
      <div class="card"><h3>By game type</h3>${hb(r.by_type, "type", "amount")}</div>
      ${(r.by_game || []).length ? `<div class="card"><h3>Solo, Duo & games</h3>${hb(r.by_game.map((x) => ({ ...x, label: `${x.station} · ${x.kind}` })), "label", "amount")}<p class="muted small" style="margin:6px 0 0">${r.by_game.map((x) => `${esc(x.station)} ${esc(x.kind)}: ${x.n} bill${x.n == 1 ? "" : "s"}, ${x.hours} hr`).join(" · ")}</p></div>` : ""}
      <div class="card" style="grid-column:1/-1"><div class="card-head"><h3 style="margin:0">Sales per station</h3><button class="btn sm" id="gr-csv">⬇︎ CSV</button></div>${stationTable(r)}</div>
      <div class="card"><h3>Top snacks</h3>${hb(r.items, "name", "revenue")}</div></div>
    <p class="muted small" style="margin-top:12px">Expenses, profit & loss and GST returns are in <a href="#accounts">Accounts & GST</a>${A.hasMod("accounting") ? "" : " (add-on)"}.</p>`;
  $("#gr-f").onchange = drawReports; $("#gr-t").onchange = drawReports;
  $("#gr-csv").onclick = () => { const head = ["Station", "Type", "Sessions", "Hours", "Gaming", "Snacks", "Total", "Avg per session", "Membership minutes"];
    const csv = [head, ...r.by_station.map((x) => [x.name, x.type, x.sessions, x.hours, x.gaming, x.items, x.total, x.avg_bill, x.member_minutes])].map((l) => l.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `station-sales-${G.repFrom}-to-${G.repTo}.csv`; a.click(); };
}

// =====================================================================================
//  Set-up (owner): stations, pricing rules, bills, WhatsApp add-on
// =====================================================================================
// ---------- station prices by time of day ----------
const t12 = (t) => { const [h, m] = String(t || "00:00").split(":").map(Number), hh = h % 12 || 12; return `${hh}${m ? ":" + String(m).padStart(2, "0") : ""}${h < 12 || h === 24 ? "am" : "pm"}`; };
const dayText = (d) => { const s = [...(d || [])].map(Number).sort().join(""); return !d?.length || s === "0123456" ? "" : s === "12345" ? " Mon–Fri" : s === "06" ? " Sat–Sun" : " " + d.map((x) => DAYS[x]).join(", "); };
const bandText = (st) => (st.time_rates || []).length ? st.time_rates.map((b) => `${esc(b.name ? b.name + " " : "")}${t12(b.from)}–${t12(b.to)}${dayText(b.days)} <b>${inr(b.rate)}</b>`).join("<br>") : `<span class="muted">Same all day</span>`;
function bandModal(st) {
  let rows = (st.time_rates || []).map((b) => ({ ...b, days: (b.days?.length ? b.days : [0, 1, 2, 3, 4, 5, 6]).map(Number) }));
  const m = openModal(`<div class="modal-head"><h2>⏰ ${esc(st.name)}: prices by time of day</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted small" style="margin-top:-4px">Optional. Example: 5am–12pm ₹80/hr, 12pm–6pm ₹100/hr, 6pm–2am ₹150/hr. Outside these times the normal price (${inr(st.rate)}/hr) applies. A session that crosses times is billed minute by minute at each price. Happy-hour rules still apply on top.</p>
    <div id="gb-rows"></div><button class="btn" id="gb-add" style="margin-top:8px">＋ Add a time</button><p class="err" id="gb-err"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="gb-save">Save prices</button></div>`, { wide: true });
  const draw = () => { $("#gb-rows", m).innerHTML = rows.map((b, i) => `<div class="card" style="padding:10px;margin-top:8px" data-i="${i}"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:flex-end">
      <div class="field" style="flex:1;min-width:120px"><label>Name (optional)</label><input data-k="name" value="${esc(b.name || "")}" placeholder="Morning"></div>
      <div class="field"><label>From</label><input type="time" data-k="from" value="${esc(b.from || "05:00")}"></div><div class="field"><label>To</label><input type="time" data-k="to" value="${esc(b.to === "24:00" ? "00:00" : b.to || "12:00")}"></div>
      <div class="field" style="width:110px"><label>₹ per hour</label><input type="number" min="0" step="0.01" data-k="rate" value="${b.rate ?? ""}"></div>
      <button class="btn sm danger" data-del="${i}" title="Remove">✕</button></div>
      <div class="chips" style="margin-top:8px" data-days="${i}">${DAYS.map((d, k) => `<button type="button" class="chip" data-d="${k}" aria-pressed="${b.days.includes(k)}">${d}</button>`).join("")}</div></div>`).join("") || `<p class="muted">Same price all day. Add a time to change that.</p>`; };
  const read = () => $$("[data-i]", m).forEach((el) => { const b = rows[+el.dataset.i]; $$("[data-k]", el).forEach((x) => (b[x.dataset.k] = x.dataset.k === "rate" ? (x.value === "" ? null : +x.value) : x.value)); });
  draw();
  $("#gb-add", m).onclick = () => { read(); const last = rows.at(-1); rows.push({ name: "", from: last?.to && last.to !== "24:00" ? last.to : "05:00", to: "12:00", rate: st.rate, days: [0, 1, 2, 3, 4, 5, 6] }); draw(); };
  $("#gb-rows", m).onclick = (e) => { const d = e.target.closest("[data-del]"), c = e.target.closest("[data-d]");
    if (d) { read(); rows.splice(+d.dataset.del, 1); draw(); }
    if (c) { read(); const b = rows[+c.closest("[data-days]").dataset.days], k = +c.dataset.d; b.days = b.days.includes(k) ? b.days.filter((x) => x !== k) : [...b.days, k].sort(); c.setAttribute("aria-pressed", b.days.includes(k)); } };
  $("#gb-save", m).onclick = () => guard($("#gb-save", m), async () => { read();
    for (const b of rows) { if (b.rate == null || b.rate < 0) throw new Error("Enter a price for every time"); if (!b.days.length) throw new Error("Pick at least one day for every time"); if (b.from === b.to) throw new Error("From and To can't be the same"); }
    const out = rows.map((b) => ({ name: (b.name || "").trim(), from: b.from, to: b.to === "00:00" ? "24:00" : b.to, rate: +b.rate, days: b.days }));
    await q(sb.from("gc_stations").update({ time_rates: out }).eq("id", st.id)); closeModal(); toast("Prices saved"); G.board = null; drawSetup(); });
}

// ---------- backups: the club's full history in one file (download any time; a copy saved + emailed every Monday) ----------
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function saveJSON(data, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
const backupName = (d) => `${String(d.business?.name || "club").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-backup-${new Date(Date.parse(d.exported_at) + 5.5 * 36e5).toISOString().slice(0, 10)}.json`;
async function drawBackups(body, cf) {
  if (!owner()) { body.innerHTML = `<div class="card empty">Only the owner can see backups.</div>`; return; }
  const list = await rpc("gc_backup_list", { p_business: BID() }).catch(() => []);
  const kindTxt = { weekly: "Weekly", manual: "Saved by you", before_restore: "Before a restore" };
  body.innerHTML = `<div class="card" style="max-width:760px"><h3 style="margin-top:0">💾 Backup of everything</h3>
      <p class="muted" style="margin-top:-4px">One file with your club's full history from the first day: bills, payments, games, LP matches, snacks and stock, bookings, memberships, customers, cash book and settings. Branditude can restore your club exactly to any backup.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn primary" id="bk-dl">⬇ Download backup now</button><button class="btn" id="bk-mail">📧 Save &amp; email a copy now</button></div>
      <div class="field" style="margin-top:14px;max-width:420px"><label>Email backups to</label><div class="row" style="flex-wrap:nowrap;gap:6px"><input id="bk-em" type="email" value="${esc(cf.backup_email || "")}" placeholder="Your login email" style="flex:1"><button class="btn" id="bk-ems">Save</button></div>
        <div class="muted small">Every Monday early morning a copy is saved here and emailed. Empty = your login email.</div></div></div>
    <h3 style="margin-top:18px">Saved backups</h3>
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Type</th><th class="num">Records</th><th class="num">Size</th><th>Email</th><th></th></tr></thead><tbody>${list.map((k) => `<tr><td>${fmtDT(k.created_at)}</td><td>${kindTxt[k.kind] || k.kind}</td><td class="num">${k.rows}</td><td class="num">${kb(k.bytes)}</td>
      <td class="small">${k.email_status === "sent" ? `✓ ${esc(k.emailed_to || "")}` : esc(k.email_status || "—")}</td><td style="text-align:right"><button class="btn sm" data-bkg="${k.id}">⬇ Download</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">The first weekly backup is saved next Monday. Tap “Save &amp; email a copy now” to make one today.</p>`}`;
  $("#bk-dl", body).onclick = () => guard($("#bk-dl", body), async () => { const d = await rpc("gc_backup", { p_business: BID() }); saveJSON(d, backupName(d)); toast(`Backup downloaded · ${d.rows} records`); });
  $("#bk-mail", body).onclick = () => guard($("#bk-mail", body), async () => { const r = await rpc("gc_backup_save", { p_business: BID(), p_email: true });
    toast(r.email === "sent" ? "Backup saved and emailed" : r.email === "no key" ? "Backup saved. Email isn't switched on yet: ask Branditude" : "Backup saved"); drawBackups(body, cf); });
  $("#bk-ems", body).onclick = () => guard($("#bk-ems", body), async () => { const v = $("#bk-em", body).value.trim(); if (v && !/^\S+@\S+\.\S+$/.test(v)) throw new Error("Check the email address");
    await q(sb.from("gc_settings").update({ backup_email: v || null }).eq("business_id", BID())); cf.backup_email = v; toast("Saved"); });
  body.querySelectorAll("[data-bkg]").forEach((b) => (b.onclick = () => guard(b, async () => { const d = await rpc("gc_backup_get", { p_id: +b.dataset.bkg }); saveJSON(d, backupName(d)); })));
}
async function drawSetup() {
  const el = $("#gu-view"); if (!el) return;
  if (location.hash.includes("?wa")) G.setupTab = "wa";
  const tabs = [["stations", "Stations"], ["rules", "Pricing rules"], ["bills", "Bill & timer settings"], ["wa", "WhatsApp bills"], ["backup", "💾 Backups"]];
  const cf = await rpc("gc_board", { p_business: BID() }).then((b) => b.settings).catch(() => ({}));
  el.innerHTML = `<div class="tabs" style="margin-bottom:14px">${tabs.map(([k, l]) => `<button class="chip" data-tab="${k}" aria-pressed="${G.setupTab === k}">${l}</button>`).join(" ")}</div><div id="gu-body">${spin}</div>`;
  $$("[data-tab]", el).forEach((b) => (b.onclick = () => { G.setupTab = b.dataset.tab; drawSetup(); }));
  const body = $("#gu-body");
  if (G.setupTab === "backup") return drawBackups(body, cf);
  if (G.setupTab === "stations") {
    const rows = await q(sb.from("gc_stations").select("*").eq("business_id", BID()).order("sort").order("name"));
    body.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:10px"><p class="muted" style="margin:0">Price per hour. Tap ⏰ to set different prices by time of day (optional). Happy hours and day offers go in <b>Pricing rules</b>.</p><button class="btn primary" id="gu-new">＋ Station</button></div>
      <div class="table-wrap"><table><thead><tr><th>Station</th><th>Type</th><th class="num">Per hour</th><th>By time of day</th><th class="num">Players included</th><th class="num">Extra player /hr</th><th></th><th></th></tr></thead><tbody>
      ${rows.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.type)}</td><td class="num">${inr(s.rate)}</td><td class="small">${bandText(s)}</td><td class="num">${s.included_players}</td><td class="num">${inr(s.extra_player_rate)}</td><td>${s.active ? '<span class="pill good">on</span>' : '<span class="pill">off</span>'}</td><td style="text-align:right;white-space:nowrap"><button class="btn sm" data-tp="${s.id}" title="Prices by time of day">⏰ Time prices</button> <button class="btn sm" data-e="${s.id}">✎ Edit</button></td></tr>`).join("") || `<tr><td colspan="8" class="muted">No stations yet</td></tr>`}</tbody></table></div>`;
    const ed = (s = {}) => formModal({ title: s.id ? "Edit station" : "New station", submitLabel: "Save",
      fields: [{ key: "name", label: "Name", required: true, placeholder: "PS5 #1" }, { key: "type", label: "Type", type: "select", options: TYPES.includes(s.type) || !s.type ? TYPES : [s.type, ...TYPES] },
        { key: "rate", label: "Price per hour (₹)", type: "number", required: true, step: "0.01" }, { key: "included_players", label: "Players included in the price", type: "number", min: 1 },
        { key: "extra_player_rate", label: "Each extra player, per hour (₹)", type: "number", step: "0.01", help: "Solo / Duo: price per hour = solo price, players included 1, extra player = duo minus solo (₹120 solo, ₹160 duo → 40)." },
        { key: "games_txt", label: "Games with their own price (optional)", full: true, placeholder: "GTA 6 = 160", help: "One per line or comma-separated: name = price per hour. Staff pick the game when starting. Set its night price in Pricing rules." },
        { key: "sort", label: "Order on the board", type: "number" }, { key: "active", label: "Show on the board", type: "checkbox" }],
      values: { type: "PS5", rate: 100, included_players: 1, extra_player_rate: 0, sort: rows.length + 1, active: true, ...s, games_txt: (s.games || []).map((g) => `${g.name} = ${+g.rate}`).join(", ") },
      onSave: async (v) => { const games = []; for (const part of String(v.games_txt || "").split(/[\n,]+/).map((x) => x.trim()).filter(Boolean)) {
          const mm = part.match(/^(.+?)\s*[=:-]\s*₹?\s*(\d+(?:\.\d+)?)$/); if (!mm) throw new Error(`Write each game as name = price, e.g. GTA 6 = 160 (check "${part}")`); const old = (s.games || []).find((g) => g.name.toLowerCase() === mm[1].trim().toLowerCase()); games.push({ ...(old || {}), name: mm[1].trim(), rate: +mm[2] }); }
        delete v.games_txt; v.games = games; if (s.id) await q(sb.from("gc_stations").update(v).eq("id", s.id)); else await q(sb.from("gc_stations").insert({ ...v, business_id: BID() })); drawSetup(); } });
    $("#gu-new").onclick = () => ed(); body.onclick = (e) => { const b = e.target.closest("[data-e]"), tp = e.target.closest("[data-tp]"); if (b) ed(rows.find((x) => x.id === b.dataset.e)); if (tp) bandModal(rows.find((x) => x.id === tp.dataset.tp)); };
  }
  if (G.setupTab === "rules") {
    const [rows, st] = await Promise.all([q(sb.from("gc_rules").select("*").eq("business_id", BID()).order("priority", { ascending: false })), q(sb.from("gc_stations").select("id,name,type,games").eq("business_id", BID()))]);
    const price = (r) => (r.mode === "fixed" ? `${inr(r.value)}/hr` : r.mode === "percent" ? `${+r.value}% off` : `+${inr(r.value)}/hr`) + (r.per_extra_player != null ? ` · +${inr(r.per_extra_player)} each extra player` : "");
    const hm = (t) => String(t || "").slice(0, 5).replace("00:00", "00:00");
    body.innerHTML = `<div class="card" style="margin-bottom:12px"><b>How it works</b><p class="muted" style="margin:6px 0 0">Every minute is priced with the matching rule that has the highest priority. A session from 3:30 pm into a 4 pm happy hour is billed at both rates. Use rules for happy hours, weekend or Sunday prices, late nights, or one station type.</p></div>
      <div class="row" style="justify-content:flex-end;margin-bottom:10px"><button class="btn primary" id="gu-new">＋ Pricing rule</button></div>
      <div class="table-wrap"><table><thead><tr><th>Rule</th><th>For</th><th>Days</th><th>Time</th><th>Price</th><th class="num">Priority</th><th></th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td><b>${esc(r.name)}</b></td><td>${r.station_type === "*" ? "All stations" : r.station_type.startsWith("game:") ? "🕹️ " + esc(r.station_type.slice(5)) : r.station_type.startsWith("#") ? esc(st.find((x) => "#" + x.id === r.station_type)?.name || "One station") : esc(r.station_type)}</td><td>${r.days.length === 7 ? "Every day" : r.days.map((d) => DAYS[d]).join(", ")}</td><td>${hm(r.start_time)}–${hm(r.end_time)}</td><td>${price(r)}</td><td class="num">${r.priority}</td><td>${r.active ? '<span class="pill good">on</span>' : '<span class="pill">off</span>'}</td><td style="text-align:right"><button class="btn sm" data-e="${r.id}">✎</button> <button class="btn sm danger" data-d="${r.id}">✕</button></td></tr>`).join("") || `<tr><td colspan="8" class="muted">No rules. Station prices apply all the time.</td></tr>`}</tbody></table></div>`;
    const types = [...new Set(st.map((x) => x.type))];
    const ed = (r = {}) => { const m = formModal({ title: r.id ? "Edit pricing rule" : "New pricing rule", submitLabel: "Save rule",
      fields: [{ key: "name", label: "Name", required: true, placeholder: "Happy hours / Sunday special" }, { key: "days", label: "Days", type: "multiselect", options: DAYS.map((d, i) => [String(i), d]), full: true },
        { key: "start_time", label: "From", type: "time", required: true }, { key: "end_time", label: "To (00:00 = midnight)", type: "time", required: true },
        { key: "station_type", label: "For", type: "select", options: [["*", "All stations"], ...types.map((t) => [t, "All " + t]), ...st.map((x) => ["#" + x.id, "Only " + x.name]), ...[...new Set(st.flatMap((x) => (x.games || []).map((g) => g.name)))].map((g) => ["game:" + g, "Only " + g + " (game)"])], help: "Rules for a station don't apply to its games (e.g. no happy hour on GTA 6). Make a rule for the game to give it a night price." },
        { key: "mode", label: "Price", type: "select", options: [["percent", "% off the station price"], ["fixed", "Fixed price per hour"], ["add", "Extra per hour"]] },
        { key: "value", label: "Value", type: "number", required: true, step: "0.01" },
        { key: "per_extra_player", label: "Each player after the first, per hour (optional)", type: "number", step: "0.01", help: "Leave empty to use the station's own extra-player price. Example: solo ₹150, duo ₹200 → ₹150 fixed + ₹50 here." }, { key: "priority", label: "Priority (higher wins)", type: "number" }, { key: "active", label: "On", type: "checkbox" }],
      values: { days: (r.days || [0, 1, 2, 3, 4, 5, 6]).map(String), start_time: hm(r.start_time) || "12:00", end_time: hm(r.end_time) === "24:00" ? "00:00" : hm(r.end_time) || "16:00", station_type: "*", mode: "percent", value: 20, priority: 1, active: true, ...r, ...(r.id ? { days: r.days.map(String), start_time: hm(r.start_time), end_time: hm(r.end_time) } : {}) },
      onSave: async (v) => { if (!v.days.length) throw new Error("Pick at least one day");
        const row = { ...v, days: v.days.map(Number), end_time: v.end_time === "00:00" ? "24:00" : v.end_time };
        if (r.id) await q(sb.from("gc_rules").update(row).eq("id", r.id)); else await q(sb.from("gc_rules").insert({ ...row, business_id: BID() })); drawSetup(); } });
      void m; };
    $("#gu-new").onclick = () => ed();
    body.onclick = async (e) => { const b = e.target.closest("[data-e]"), d = e.target.closest("[data-d]");
      if (b) ed(rows.find((x) => x.id === b.dataset.e));
      if (d && (await confirmBox("Delete this rule?", "Station prices will apply in that time instead.", "Delete", { danger: true }))) guard(null, async () => { await q(sb.from("gc_rules").delete().eq("id", d.dataset.d)); drawSetup(); }); };
  }
  if (G.setupTab === "bills") {
    body.innerHTML = `<div class="card" style="max-width:760px"><form id="gu-f"><div class="fields">
      <div class="field"><label>GST %</label><input id="u-tax" type="number" step="0.01" value="${cf.tax_percent}"></div><div class="field"><label>GSTIN (on bills)</label><input id="u-gstin" value="${esc(cf.gstin)}"></div>
      <label class="check" style="grid-column:1/-1"><input type="checkbox" id="u-incl" ${cf.tax_inclusive ? "checked" : ""}> My prices already include GST</label>
      <div class="field"><label>Bill number prefix</label><input id="u-pre" value="${esc(cf.bill_prefix)}"></div><div class="field"><label>UPI ID (pay link on bills)</label><input id="u-upi" value="${esc(cf.upi_id)}" placeholder="club@upi"></div>
      <div class="field" style="grid-column:1/-1"><label>Bill footer</label><input id="u-foot" value="${esc(cf.bill_footer)}"></div>
      <div class="field"><label>Round up time to every (min)</label><input id="u-round" type="number" min="1" max="60" value="${cf.round_minutes}"></div><div class="field"><label>Minimum charge (min)</label><input id="u-min" type="number" min="0" value="${cf.min_minutes}"></div>
      <div class="field"><label>"Time up" popup, minutes before the end</label><input id="u-rem" type="number" min="1" max="60" value="${cf.reminder_minutes}"></div>
      <div class="field"><label>Business day ends at</label><select id="u-de">${Array.from({ length: 13 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`).map((v) => `<option value="${v}" ${String(cf.day_end || "00:00").slice(0, 5) === v ? "selected" : ""}>${v === "00:00" ? "Midnight (12 am)" : `${t12(v)}: sales till then count for the day before`}</option>`).join("")}</select></div>
      <div class="field"><label>Round the bill total</label><select id="u-rto">${[["1u", "To the nearest ₹1"], ["5n", "To the nearest ₹5 (₹32 → ₹30, ₹33 → ₹35)"], ["5u", "Up to the next ₹5 (₹32 → ₹35)"], ["10n", "To the nearest ₹10 (₹34 → ₹30, ₹35 → ₹40)"], ["10u", "Up to the next ₹10 (₹32 → ₹40)"], ["2u", "Up to the next ₹2"]].map(([v, l]) => `<option value="${v}" ${`${+cf.round_to > 1 ? +cf.round_to : 1}${+cf.round_to > 1 && cf.round_mode === "nearest" ? "n" : "u"}` === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <label class="check" style="grid-column:1/-1"><input type="checkbox" id="u-book" ${cf.charge_booked ? "checked" : ""}> Charge the full booked time even if they stop early (the biller can still change it on each bill)</label></div>
      <p class="err" id="u-err"></p><div class="modal-foot"><button class="btn primary">Save</button></div></form></div>`;
    $("#gu-f").onsubmit = (e) => { e.preventDefault(); guard($("#gu-f button"), async () => {
      await q(sb.from("gc_settings").update({ tax_percent: +$("#u-tax").value, gstin: $("#u-gstin").value.trim(), tax_inclusive: $("#u-incl").checked, bill_prefix: $("#u-pre").value.trim() || "GC", upi_id: $("#u-upi").value.trim(),
        bill_footer: $("#u-foot").value, round_minutes: +$("#u-round").value, min_minutes: +$("#u-min").value, reminder_minutes: +$("#u-rem").value, charge_booked: $("#u-book").checked, round_to: parseInt($("#u-rto").value), round_mode: $("#u-rto").value.endsWith("n") ? "nearest" : "up", day_end: $("#u-de").value, updated_at: new Date().toISOString() }).eq("business_id", BID()));
      toast("Saved"); G.board = null; }); };
  }
  if (G.setupTab === "wa") {
    const D = ctx().D, mod = (D.mods || []).find((x) => x.key === "wa_billing"), yr = D.biz.billing === "yearly", on = hasWA();
    const pend = on ? [] : (await q(sb.from("payments").select("id,meta").eq("business_id", BID()).eq("kind", "module").eq("status", "pending")).catch(() => [])).filter((p) => p.meta?.module === "wa_billing");
    const log = on ? await q(sb.from("gc_wa_log").select("*").eq("business_id", BID()).order("created_at", { ascending: false }).limit(30)).catch(() => []) : [];
    const LBL = { bill: "Bill", due: "Payment reminder", reminder: "Time up", booking: "Booking", report: "Daily report", weekly: "Weekly report", monthly: "Monthly report", low_stock: "Low stock", dues: "Pending payments" };
    // [setting, title, when it goes]
    const CUST = [["wa_bill", "🧾 Bill + feedback link", "Right after every bill, with the bill link and your review page"],
      ["wa_time_reminder", "⏰ Time is ending", `${cf.reminder_minutes} minutes before booked time ends (also from the staff popup)`],
      ["wa_followup", "💸 Payment reminders", "For pending bills, 10 am–8 pm"], ["wa_booking", "📅 Booking confirmed / cancelled", "When staff approve or cancel a booking"]];
    const OWN = [["wa_daily_report", "📊 Daily sales report", "Sales, bills, collected, pending and the busiest station, every day"],
      ["report_weekly", "🗓️ Weekly report", "Every Monday, for the last 7 days"], ["report_monthly", "📅 Monthly report", "On the 1st, for the last month"],
      ["report_low_stock", "📦 Low-stock alert", "Items at or under their warning level (only when something is low)"],
      ["report_dues", "🔔 Pending payments", "Total pending and how many customers owe you (only when something is pending)"]];
    const sw = (k, t, d) => `<label class="check" style="align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--line)"><input type="checkbox" data-sw="${k}" ${cf[k] ? "checked" : ""} ${on ? "" : "disabled"}>
      <span style="flex:1"><b>${t}</b><br><span class="muted small">${d}</span>${k === "wa_followup" ? `<br><span class="small">Every <input id="w-fud" type="number" min="1" max="30" value="${cf.followup_days}" style="width:56px" ${on ? "" : "disabled"}> days, up to <input id="w-fut" type="number" min="0" max="10" value="${cf.followup_times}" style="width:56px" ${on ? "" : "disabled"}> times</span>` : ""}</span><span class="pill">1 credit</span></label>`;
    body.innerHTML = `${on ? "" : `<div class="card upsell" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">🧾 WhatsApp bills, follow-ups & reports</h2>
        <p style="margin:6px 0 0">Sent automatically from Branditude's verified WhatsApp number. You pick which ones below.<br>${mod && +mod.addon_price ? `<b>${inr(mod.addon_price * (yr ? 10 : 1))}/${yr ? "year" : "month"}</b> + ` : "<b>No monthly fee.</b> You pay "}<b>1 utility credit per message</b> (you have ${D.walletU}).</p></div>
        ${pend.length ? `<span class="pill warn">Payment waiting for confirmation</span>` : mod ? `<button class="btn primary" data-a="buy-module" data-id="${mod.id}">${+mod.addon_price ? `Add for ${inr(mod.addon_price * (yr ? 10 : 1))}${yr ? "/year" : "/month"}` : "Switch on (free)"}</button>` : ""}</div>
        <p class="muted small" style="margin:10px 0 0">Without the add-on you can still send any bill from your own phone with one tap.</p></div>`}
      ${on && !D.biz.wa_enabled ? `<div class="card" style="margin-bottom:14px;border-color:var(--warn)">WhatsApp is off for your account. Buy utility credits on the <a href="#whatsapp">WhatsApp</a> page to switch it on.</div>` : ""}
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr))">
        <div class="card"><h3 style="margin-top:0">Messages to customers</h3>${CUST.map((x) => sw(...x)).join("")}</div>
        <div class="card"><h3 style="margin-top:0">Reports to you</h3>${OWN.map((x) => sw(...x)).join("")}
          <div class="fields" style="margin-top:10px"><div class="field"><label>Send reports to (WhatsApp)</label><input id="w-rph" value="${esc(cf.report_phone)}" placeholder="Business number if empty" ${on ? "" : "disabled"}></div>
          <div class="field"><label>At</label><select id="w-rh" ${on ? "" : "disabled"}>${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === cf.report_hour ? "selected" : ""}>${h === 0 ? "12 am" : h < 12 ? h + " am" : h === 12 ? "12 pm" : h - 12 + " pm"}</option>`).join("")}</select></div></div></div></div>
      ${on ? `<div class="row" style="justify-content:space-between;margin-top:12px"><span class="muted">Utility credits left: <b>${D.walletU}</b> · <a href="#whatsapp">Buy credits</a></span><button class="btn primary" id="w-save">Save choices</button></div>
      <div class="card" style="margin-top:14px"><h3 style="margin-top:0">Recent messages</h3>${log.length ? `<div class="table-wrap"><table><tbody>${log.map((l) => `<tr><td>${fmtDT(l.created_at)}</td><td>${esc(LBL[l.kind] || l.kind)}</td><td>${esc(prettyPhone(l.phone))}</td><td><span class="pill ${l.status === "sent" ? "good" : l.status === "failed" ? "bad" : ""}">${l.status}</span> <span class="muted small">${esc(l.error || "")}</span></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">None yet.</p>`}</div>` : ""}`;
    const sv = $("#w-save"); if (sv) sv.onclick = () => guard(sv, async () => {
      const up = Object.fromEntries($$("[data-sw]", body).map((i) => [i.dataset.sw, i.checked]));
      await q(sb.from("gc_settings").update({ ...up, followup_days: +$("#w-fud").value || 2, followup_times: +$("#w-fut").value || 0,
        report_phone: $("#w-rph").value.replace(/\D/g, "").replace(/^(\d{10})$/, "91$1"), report_hour: +$("#w-rh").value, updated_at: new Date().toISOString() }).eq("business_id", BID()));
      toast("Saved. Only the ticked messages will be sent."); });
  }
}

// ---------- register with the portal ----------
const wrap = (id, fn) => async () => { const el = $("#" + id); if (!document.getElementById("gc-css")) document.head.insertAdjacentHTML("beforeend", styles); try { await fn(); } catch (e) { if (el) el.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; } };
export function registerGaming(api) {
  A = api;
  api.VIEWS.gboard = () => api.head("Live board", "Timers, LP matches and bills for every station") + `<div id="gb-view">${spin}</div>`;
  api.after.gboard = wrap("gb-view", async () => { const v = $("#gb-view"); if (v && !v.dataset.dues) { v.dataset.dues = 1; wireDues(v); } const [, ss] = await Promise.all([loadBoard(), rpc("gc_stock_status", { p_business: BID() }).catch(() => null)]); G.stockStat = ss; drawBoard(); startLive(); });
  const dash = api.after.dashboard;
  api.after.dashboard = async () => { if (dash) dash();
    const { D } = api.ctx(); if (!(D.mods || []).find((x) => x.key === "gaming")?.categories?.includes(D.biz?.categories?.slug)) return;
    const h = document.querySelector(".page-head"); if (!h || $("#gd-due")) return;
    h.insertAdjacentHTML("afterend", `<div id="gd-due" style="margin-bottom:14px"></div>`); wireDues($("#gd-due")); await refreshDues(); };
  api.VIEWS.gbookings = () => api.head("Bookings", "Slots booked by staff or online") + `<div id="gk-view">${spin}</div>`;
  api.after.gbookings = wrap("gk-view", drawBookings);
  api.VIEWS.gbills = () => api.head("Bills", "Every bill, pending amounts and payment reminders") + `<div id="gi-view">${spin}</div>`;
  api.after.gbills = wrap("gi-view", async () => { if (!G.board) await loadBoard().catch(() => {}); await drawBills(); });
  api.VIEWS.gstock = () => api.head("Snacks & stock", "Items staff can add to bills") + `<div id="gs-view">${spin}</div>`;
  api.after.gstock = wrap("gs-view", drawStock);
  api.VIEWS.greports = () => api.head("Gaming reports", "Sales, stations, busy hours and snacks") + `<div id="gr-view">${spin}</div>`;
  api.after.greports = wrap("gr-view", drawReports);
  api.VIEWS.gmembers = () => api.head("Memberships", "Hour packs customers pay for up front, with an expiry date") + `<div id="gm-view">${spin}</div>`;
  api.after.gmembers = wrap("gm-view", async () => { if (!G.board) await loadBoard().catch(() => {}); await drawMembers(); });
  api.VIEWS.gcash = () => api.head("Cash & day close", owner() ? "Cash in hand, bank, expenses and the day-end tally" : "Add today's expenses") + `<div id="gc-cash">${spin}</div>`;
  api.after.gcash = wrap("gc-cash", drawCash);
  api.VIEWS.gsetup = () => api.head("Stations & pricing", "Stations, happy hours, bill settings and WhatsApp bills") + `<div id="gu-view">${spin}</div>`;
  api.after.gsetup = wrap("gu-view", drawSetup);
}
