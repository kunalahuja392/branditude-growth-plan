// Loyalty card → "Add many cards" (31 Dec 2026): upload a list, check it line by line, then save.
// New customers only: a number that's already a customer is listed and left exactly as it is (stamps/points never lowered or overwritten).
// Sends nothing by itself. After saving: a list with each card link, to download, and Copy and open WhatsApp per customer.
import { sb, q } from "./sb.js";
import { esc, openModal, closeModal, toast, normPhone, prettyPhone } from "./ui.js";
import { loadXLSX } from "./staff.js";

const MAX_ROWS = 2000;
const csvCell = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function download(name, rows) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// Simple CSV/TSV reader that understands quotes
function parseText(text) {
  const out = []; for (const line of String(text).split(/\r?\n/)) { if (!line.trim()) { out.push([]); continue; }
    const sep = line.includes("\t") ? "\t" : ","; const cells = []; let cur = "", qd = false;
    for (let i = 0; i < line.length; i++) { const ch = line[i];
      if (qd) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') qd = false; else cur += ch; }
      else if (ch === '"') qd = true; else if (ch === sep) { cells.push(cur); cur = ""; } else cur += ch; }
    cells.push(cur); out.push(cells.map((c) => c.trim())); }
  return out;
}
function toDate(v) {
  if (v == null || v === "") return { ok: true, v: null };
  if (typeof v === "number" && v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + v * 864e5); return { ok: true, v: d.toISOString().slice(0, 10) }; }
  const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return okDate(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) return okDate(+m[3], +m[2], +m[1]);
  return { ok: false };
}
function okDate(y, mo, d) { const dt = new Date(Date.UTC(y, mo - 1, d)); return dt.getUTCMonth() === mo - 1 && y > 1900 && y <= new Date().getFullYear() ? { ok: true, v: dt.toISOString().slice(0, 10) } : { ok: false }; }
const num = (v) => (v == null || String(v).trim() === "" ? { ok: true, v: 0 } : /^\d+$/.test(String(v).trim()) ? { ok: true, v: +String(v).trim() } : { ok: false });

// X = { D, BID, reload, render, cardUrl, sendCardBtns, ptsOn, loyOn, canWrite }
export function bulkCardsModal(X) {
  const { D } = X, stampsOn = X.loyOn() && +D.prog?.stamps > 1, pointsOn = X.ptsOn();
  const cols = ["name", "mobile", "birthday", ...(stampsOn ? ["stamps"] : []), ...(pointsOn ? ["points"] : [])];
  const sample = [cols, ["Priya Sharma", "9876543210", "1990-11-10", ...(stampsOn ? [2] : []), ...(pointsOn ? [150] : [])], ["Rahul Verma", "9812345678", "", ...(stampsOn ? [0] : []), ...(pointsOn ? [0] : [])]];
  const m = openModal(`<div class="modal-head"><h2>Add many cards</h2><button class="btn ghost" data-close>Close</button></div>
    <div id="bk-body">
      <p style="margin-top:0">Give loyalty cards to many customers at once. <b>Step 1:</b> download the sample, fill in one customer per line, and save it. <b>Step 2:</b> choose the file. You'll see what will be added before anything is saved.</p>
      <p class="small muted">Columns: <b>${cols.join(", ")}</b>. Name and mobile are needed; the rest is optional.${stampsOn ? ` Stamps: the stamps they already have (0 to ${+D.prog.stamps - 1}).` : ""}${pointsOn ? " Points: the points they already have." : ""} Customers already in your list are not changed.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin:8px 0 14px"><button class="btn" id="bk-s-x">Download sample (Excel)</button><button class="btn" id="bk-s-c">Download sample (CSV)</button></div>
      <div class="field"><label for="bk-f">Your file (Excel or CSV)</label><input type="file" id="bk-f" accept=".xlsx,.xls,.csv,.txt"></div>
      <details style="margin-top:8px"><summary class="small">Or paste the lines</summary><textarea id="bk-t" style="min-height:120px;margin-top:6px" placeholder="Priya Sharma, 9876543210, 1990-11-10"></textarea><button class="btn sm" id="bk-tgo" style="margin-top:6px">Check these lines</button></details>
      <p class="err" id="bk-err"></p>
    </div>`, { wide: true });
  const err = (t) => (m.querySelector("#bk-err").textContent = t || "");
  m.querySelector("#bk-s-c").onclick = () => download("loyalty-cards-sample.csv", sample);
  m.querySelector("#bk-s-x").onclick = async () => { try { const XL = await loadXLSX(); const wb = XL.utils.book_new(); XL.utils.book_append_sheet(wb, XL.utils.aoa_to_sheet(sample), "Cards"); XL.writeFile(wb, "loyalty-cards-sample.xlsx"); } catch (e) { err("Couldn't make the Excel file. Use the CSV sample."); } };
  m.querySelector("#bk-f").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; err("");
    try { let rows;
      if (/\.xlsx?$/i.test(f.name)) { const XL = await loadXLSX(); const wb = XL.read(await f.arrayBuffer(), { type: "array" }); rows = XL.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" }); }
      else rows = parseText(await f.text());
      check(rows); } catch (x) { err("Couldn't read this file. Save it as Excel (.xlsx) or CSV and try again."); } };
  m.querySelector("#bk-tgo").onclick = () => check(parseText(m.querySelector("#bk-t").value));

  function check(raw) {
    let rows = raw.map((r, i) => ({ line: i + 1, cells: (r || []).map((c) => (typeof c === "string" ? c.trim() : c)) })).filter((r) => r.cells.some((c) => String(c ?? "").trim() !== ""));
    if (!rows.length) return err("The file is empty.");
    // Header row: use its column names; otherwise the sample order
    let idx = Object.fromEntries(cols.map((c, i) => [c, i]));
    const h = rows[0].cells.map((c) => String(c).toLowerCase());
    if (h.some((c) => /name|mobile|phone|number/.test(c))) {
      const find = (re) => h.findIndex((c) => re.test(c));
      idx = { name: find(/name/), mobile: find(/mobile|phone|number|whatsapp/), birthday: find(/birth|dob/), stamps: find(/stamp/), points: find(/point/) };
      rows = rows.slice(1);
      if (idx.name < 0 || idx.mobile < 0) return err("Couldn't find the name and mobile columns. Use the sample's first line.");
    }
    if (rows.length > MAX_ROWS) return err(`That's ${rows.length} lines. Upload up to ${MAX_ROWS} at a time.`);
    const have = new Map(D.customers.map((c) => [c.phone, c])), seen = new Set(), cc = D.biz.country_code || "91";
    const get = (r, k) => (idx[k] >= 0 && idx[k] != null ? r.cells[idx[k]] : "");
    const list = rows.map((r) => {
      const name = String(get(r, "name") ?? "").trim().slice(0, 80), rawPh = String(get(r, "mobile") ?? "").trim(), phone = normPhone(rawPh, cc);
      const bd = toDate(get(r, "birthday")), st = stampsOn ? num(get(r, "stamps")) : { ok: true, v: 0 }, pt = pointsOn ? num(get(r, "points")) : { ok: true, v: 0 };
      const o = { line: r.line, name, rawPh, phone, birthday: bd.v || null, stamps: st.v || 0, points: pt.v || 0 };
      if (!name) return { ...o, status: "bad", why: "Name is missing" };
      if (phone.length < 11 || phone.length > 15) return { ...o, status: "bad", why: "Mobile number looks wrong" };
      if (!bd.ok) return { ...o, status: "bad", why: "Birthday isn't a date (use 1990-11-10)" };
      if (!st.ok || (stampsOn && st.v >= +D.prog.stamps)) return { ...o, status: "bad", why: `Stamps must be a number from 0 to ${+D.prog.stamps - 1}` };
      if (!pt.ok || pt.v > 1000000) return { ...o, status: "bad", why: "Points must be a whole number" };
      if (have.has(phone)) return { ...o, status: "dup", why: "Already your customer: not changed", existing: have.get(phone) };
      if (seen.has(phone)) return { ...o, status: "dup", why: "Same number earlier in this file" };
      seen.add(phone); return { ...o, status: "add", why: "Will be added" };
    });
    const add = list.filter((x) => x.status === "add"), dup = list.filter((x) => x.status === "dup"), bad = list.filter((x) => x.status === "bad");
    const pill = { add: "good", dup: "", bad: "bad" };
    m.querySelector("#bk-body").innerHTML = `
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px"><span class="pill good">${add.length} will be added</span><span class="pill">${dup.length} duplicate${dup.length === 1 ? "" : "s"}, not changed</span><span class="pill ${bad.length ? "bad" : ""}">${bad.length} wrong, skipped</span></div>
      <p class="small muted" style="margin-top:0">Nothing is saved yet. Check the list, fix wrong lines in your file if you like and choose it again, or save the ${add.length} new card${add.length === 1 ? "" : "s"} now. No message is sent.</p>
      <div class="table-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>Line</th><th>Name</th><th>Mobile</th>${stampsOn ? "<th>Stamps</th>" : ""}${pointsOn ? "<th>Points</th>" : ""}<th>What happens</th></tr></thead><tbody>
      ${[...bad, ...dup, ...add].map((x) => `<tr><td class="num">${x.line}</td><td>${esc(x.name || "—")}</td><td>${esc(x.phone.length >= 11 ? prettyPhone(x.phone) : x.rawPh || "—")}</td>${stampsOn ? `<td class="num">${x.stamps}</td>` : ""}${pointsOn ? `<td class="num">${x.points}</td>` : ""}<td><span class="pill ${pill[x.status]}">${esc(x.why)}</span></td></tr>`).join("")}
      </tbody></table></div>
      <p class="err" id="bk-err"></p>
      <div class="modal-foot"><button class="btn" id="bk-again">Choose another file</button><button class="btn primary" id="bk-save" ${add.length && X.canWrite() ? "" : "disabled"}>Save ${add.length} new card${add.length === 1 ? "" : "s"}</button></div>`;
    m.querySelector("#bk-again").onclick = () => { closeModal(); bulkCardsModal(X); };
    m.querySelector("#bk-save").onclick = async (e) => { e.target.disabled = true; e.target.textContent = "Saving…"; err("");
      const today = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10), P = D.prog || {};
      const start = P.card_optin ? { card_started: today, card_expires: +P.card_days > 0 ? new Date(Date.parse(today) + +P.card_days * 864e5).toISOString().slice(0, 10) : null } : {};
      const saved = [];
      try {
        for (let i = 0; i < add.length; i += 200) {
          const chunk = add.slice(i, i + 200).map((x) => ({ business_id: X.BID, name: x.name, phone: x.phone, birthday: x.birthday, stamps: x.stamps, points: x.points, notes: "Added by upload", ...start }));
          // on conflict do nothing: a number added meanwhile is left untouched
          const got = await q(sb.from("customers").upsert(chunk, { onConflict: "business_id,phone", ignoreDuplicates: true }).select("id,name,phone,card_token,stamps,points"));
          saved.push(...(got || []));
        }
      } catch (x) { err(`${saved.length} saved, then it stopped: ${x.message}`); }
      await X.reload("customers"); X.render();
      done(saved, dup.filter((x) => x.existing), add.length - saved.length);
    };
  }
  function done(saved, existing, skipped) {
    const rowsOut = [["name", "mobile", "stamps", "points", "card link", "status"],
      ...saved.map((c) => [c.name, "+" + c.phone, c.stamps, c.points, X.cardUrl(c), "new card"]),
      ...existing.map((x) => [x.existing.name, "+" + x.existing.phone, x.existing.stamps, x.existing.points || 0, X.cardUrl(x.existing), "already a customer (not changed)"])];
    m.querySelector("#bk-body").innerHTML = `<p style="margin-top:0"><b>✅ ${saved.length} new card${saved.length === 1 ? "" : "s"} saved.</b>${skipped > 0 ? ` ${skipped} were added by someone else meanwhile and left as they were.` : ""} Nothing was sent. Send each customer their card with <b>Copy and open WhatsApp</b>, or download the list with every card link.</p>
      <div class="row" style="margin-bottom:10px"><button class="btn primary" id="bk-dl">Download the list (with card links)</button></div>
      <div class="list" style="max-height:360px;overflow:auto">${saved.map((c) => `<div class="item"><div class="grow"><b>${esc(c.name)}</b><span class="muted small">${prettyPhone(c.phone)}${c.stamps ? ` · ${c.stamps} stamps` : ""}${c.points ? ` · ${c.points} points` : ""}</span></div><div class="row" style="gap:6px;flex-wrap:wrap">${X.sendCardBtns(c)}</div></div>`).join("") || `<p class="muted small">No new cards.</p>`}</div>
      <div class="modal-foot"><button class="btn" data-close>Done</button></div>`;
    m.querySelector("#bk-dl").onclick = () => download(`loyalty-cards-${new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10)}.csv`, rowsOut);
    toast(`${saved.length} cards saved`);
  }
}
