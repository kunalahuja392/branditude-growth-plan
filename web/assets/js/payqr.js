// Payment QR codes for POS bills: several UPI QRs, each with rules (bill range, max per day / month, order).
// The POS asks the server which QR should collect an amount (pos_pick_qr) and prints / shows it with the exact amount filled in.
import { sb, q } from "./sb.js";
import { esc, inr, toast, openModal, confirmBox } from "./ui.js";

// UPI link with the amount and a note filled in, keeping the QR's own fields (merchant code etc.)
export function upiFor(qr, amount, note = "") {
  const raw = String(qr.upi_uri || ""), i = raw.indexOf("?"), sp = new URLSearchParams(i >= 0 ? raw.slice(i + 1) : "");
  sp.set("am", (+amount).toFixed(2)); sp.set("cu", "INR"); if (note) sp.set("tn", note.slice(0, 50));
  if (!sp.get("pa")) sp.set("pa", qr.vpa);
  return "upi://pay?" + [...sp].map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, "@")}`).join("&");
}
// QR picture as a data URL (uses the qrcodejs script already on the page)
export function qrDataUrl(text, size = 220) {
  if (!window.QRCode) return "";
  const box = document.createElement("div");
  new QRCode(box, { text, width: size, height: size, colorDark: "#000000", colorLight: "#ffffff", correctLevel: QRCode.CorrectLevel.M });
  const c = box.querySelector("canvas"); return c ? c.toDataURL("image/png") : box.querySelector("img")?.src || "";
}
export const pickQr = (business, amount) => q(sb.rpc("pos_pick_qr", { p_business: business, p_amount: Math.round(+amount * 100) / 100 })).catch(() => null);

// read a UPI QR from a photo or screenshot: BarcodeDetector where the browser has it, otherwise jsQR
async function decodeImage(file) {
  const bmp = await createImageBitmap(file);
  if ("BarcodeDetector" in window) { try { const r = await new BarcodeDetector({ formats: ["qr_code"] }).detect(bmp); if (r[0]?.rawValue) return r[0].rawValue; } catch {} }
  const scale = Math.min(1, 1200 / Math.max(bmp.width, bmp.height)), cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
  const cx = cv.getContext("2d"); cx.drawImage(bmp, 0, 0, cv.width, cv.height);
  const m = await import("https://esm.sh/jsqr@1.4.0"), jsQR = m.default || m, d = cx.getImageData(0, 0, cv.width, cv.height), r = jsQR(d.data, d.width, d.height);
  return r?.data || "";
}
// "upi://pay?pa=..&pn=.." -> {upi_uri, vpa, payee}; also accepts a bare UPI ID
export function parseUpi(text) {
  const s = String(text || "").trim();
  if (/^[A-Za-z0-9._-]{2,200}@[A-Za-z0-9.-]{2,64}$/.test(s)) return { upi_uri: "upi://pay?pa=" + s, vpa: s, payee: "" };
  if (!/^upi:\/\/pay\?/i.test(s)) return null;
  const sp = new URLSearchParams(s.slice(s.indexOf("?") + 1)), vpa = (sp.get("pa") || "").trim();
  if (!/^[A-Za-z0-9._-]{2,200}@[A-Za-z0-9.-]{2,64}$/.test(vpa)) return null;
  ["am", "tn", "tr", "cu"].forEach((k) => k !== "cu" && sp.delete(k)); // the POS fills amount and note per bill
  return { upi_uri: "upi://pay?" + [...sp].map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, "@")}`).join("&"), vpa, payee: (sp.get("pn") || "").slice(0, 60) };
}
const rules = (r) => [r.min_bill ? `bills from ${inr(r.min_bill)}` : "", r.max_bill ? `bills up to ${inr(r.max_bill)}` : "", r.daily_cap ? `max ${inr(r.daily_cap)} a day` : "", r.monthly_cap ? `max ${inr(r.monthly_cap)} a month` : ""].filter(Boolean).join(" · ") || "Any bill, no limit";
const noPerm = (e) => (/row-level security|permission/i.test(e.message) ? "Only the owner, or someone with Settings access, can change payment QRs." : e.message);

// ---------- QR manager ----------
export async function qrManager(business, settings, onChange) {
  const md = openModal(`<div class="modal-head"><h2>Payment QR codes</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:0">Each QR can have a bill range and a daily / monthly limit (e.g. ₹40,000 a day on QR 1, ₹50,000 on QR 2). The QR on the bill and on screen already has the amount filled in.</p>
    <div class="field"><label>How the POS chooses a QR</label><div class="pq-modes">${[["order", "Fill in order", "QR 1 until its limit, then QR 2, …"], ["rotate", "Take turns", "Each UPI bill goes to the next QR"], ["spread", "Spread evenly", "The QR that has used the least of today's limit"]].map(([k, t, d]) => `<label class="pq-mode"><input type="radio" name="pq-mode" value="${k}" ${(settings.qr_mode || "order") === k ? "checked" : ""}><span><b>${t}</b><small>${d}</small></span></label>`).join("")}</div></div>
    <div id="pq-pin" class="small"></div>
    <label class="check" style="margin-bottom:12px"><input type="checkbox" id="pq-print" ${settings.bill_qr ? "checked" : ""}> Print the QR on bills (Print bill, and unpaid bills)</label>
    <div class="list" id="pq-list"><p class="muted small">Loading…</p></div>
    <div class="modal-foot"><button class="btn primary" id="pq-add">+ Add QR</button></div>`, { wide: true });
  let rows = [], used = {};
  const pinned = () => (settings.qr_pin && settings.qr_pin_until && Date.parse(settings.qr_pin_until) > Date.now() ? settings.qr_pin : null);
  const endOfDay = () => { const d = new Date(Date.now() + 5.5 * 36e5); d.setUTCHours(23, 59, 59, 0); return new Date(d.getTime() - 5.5 * 36e5).toISOString(); };
  const saveSet = async (patch, msg) => { await q(sb.from("menu_settings").upsert({ business_id: business, ...patch, updated_at: new Date().toISOString() })); Object.assign(settings, patch); toast(msg); onChange?.(); };
  const drawPin = () => { const p = pinned(), r = rows.find((x) => x.id === p); md.querySelector("#pq-pin").innerHTML = r ? `<div class="note" style="margin-bottom:10px">📌 <b>${esc(r.label)}</b> is in use for every UPI bill until midnight (its limits still apply). <button class="btn sm ghost" data-unpin="1">Go back to automatic</button></div>` : ""; };
  const today = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  const load = async () => {
    [rows, used] = await Promise.all([q(sb.from("pay_qrs").select("*").eq("business_id", business).order("sort").order("created_at")),
      q(sb.rpc("pos_qr_report", { p_business: business, p_from: today, p_to: today })).then((a) => Object.fromEntries((a || []).map((x) => [x.id, x]))).catch(() => ({}))]);
    const list = md.querySelector("#pq-list");
    list.innerHTML = rows.length ? rows.map((r, n) => { const u = used[r.id] || {}; return `<div class="item pq-row" style="${r.active ? "" : "opacity:.55"}"><span class="pq-n">${n + 1}</span>
      <div class="grow"><b>${esc(r.label)}</b>${r.active ? "" : ' <span class="pill">off</span>'}<span class="muted small">${esc(r.vpa)}${r.payee ? " · " + esc(r.payee) : ""}</span><span class="small">${esc(rules(r))}</span>
      <span class="small muted">Collected today ${inr(u.day || 0)}${r.daily_cap ? ` of ${inr(r.daily_cap)}` : ""} · this month ${inr(u.month || 0)}${r.monthly_cap ? ` of ${inr(r.monthly_cap)}` : ""}</span></div>
      <span class="row" style="gap:4px;flex-wrap:nowrap">${r.active ? (pinned() === r.id ? `<button class="btn sm primary" data-unpin="1" title="Stop using only this QR">✓ In use now</button>` : `<button class="btn sm" data-pin="${r.id}" title="Use this QR for every bill until the end of today (its limits still apply)">Use now</button>`) : ""}${n ? `<button class="btn sm ghost" data-up="${r.id}" aria-label="Move up">↑</button>` : ""}<button class="btn sm" data-ed="${r.id}">Edit</button></span></div>`; }).join("")
      : `<div class="empty small">No QR yet. Add your shop's UPI QR (PhonePe, Paytm, GPay, BharatPe or bank QR).</div>`;
    drawPin();
  };
  md.addEventListener("click", async (e) => {
    const up = e.target.closest("[data-up]"), ed = e.target.closest("[data-ed]"), pin = e.target.closest("[data-pin]"), unpin = e.target.closest("[data-unpin]");
    try {
      if (pin) { const r = rows.find((x) => x.id === pin.dataset.pin); await saveSet({ qr_pin: r.id, qr_pin_until: endOfDay() }, `${r.label} will be used until midnight`); return load(); }
      if (unpin) { await saveSet({ qr_pin: null, qr_pin_until: null }, "Back to automatic QR choice"); return load(); }
      const back = () => { onChange?.(); qrManager(business, settings, onChange); };
      if (e.target.id === "pq-add") return qrForm(business, null, rows.length, back);
      if (ed) return qrForm(business, rows.find((r) => r.id === ed.dataset.ed), rows.length, back);
      if (up) { const i = rows.findIndex((r) => r.id === up.dataset.up), a = rows[i - 1], b = rows[i];
        await Promise.all(rows.map((r, n) => q(sb.from("pay_qrs").update({ sort: r === b ? i - 1 : r === a ? i : n }).eq("id", r.id)))); await load(); }
    } catch (err) { toast(noPerm(err), "error"); }
  });
  md.querySelectorAll('input[name="pq-mode"]').forEach((r) => (r.onchange = async (e) => {
    try { await saveSet({ qr_mode: e.target.value }, { order: "QRs fill in order", rotate: "QRs take turns", spread: "Bills spread evenly across QRs" }[e.target.value]); }
    catch (err) { toast(/qr_mode|column/i.test(err.message) ? "This needs today's update on the server. Try again in a few minutes." : noPerm(err), "error"); }
  }));
  md.querySelector("#pq-print").onchange = async (e) => {
    try { await q(sb.from("menu_settings").upsert({ business_id: business, bill_qr: e.target.checked, updated_at: new Date().toISOString() })); settings.bill_qr = e.target.checked; toast(e.target.checked ? "QR will print on bills" : "QR won't print on bills"); onChange?.(); }
    catch (err) { e.target.checked = !e.target.checked; toast(noPerm(err), "error"); }
  };
  try { await load(); } catch (err) { md.querySelector("#pq-list").innerHTML = `<p class="err">${esc(err.message)}</p>`; }
}

function qrForm(business, r, count, done) {
  const v = r || { label: "", upi_uri: "", vpa: "", payee: "", min_bill: null, max_bill: null, daily_cap: null, monthly_cap: null, active: true };
  let got = r ? { upi_uri: r.upi_uri, vpa: r.vpa, payee: r.payee } : null;
  const num = (x) => (x == null ? "" : +x);
  const md = openModal(`<div class="modal-head"><h2>${r ? "Edit QR" : "Add payment QR"}</h2><button class="btn ghost" id="qf-back">← Back</button></div>
    <div class="field"><label>QR photo or screenshot</label><input type="file" id="qf-img" accept="image/*"><span class="muted small">We read the UPI ID from it. Nothing else is stored.</span></div>
    <div class="field"><label for="qf-vpa">UPI ID</label><input id="qf-vpa" value="${esc(v.vpa)}" placeholder="shopname@okaxis" autocomplete="off"><span class="small" id="qf-got"></span></div>
    <div class="field"><label for="qf-label">Name for this QR</label><input id="qf-label" value="${esc(v.label)}" placeholder="e.g. HDFC current account" maxlength="40"></div>
    <h3 style="margin:14px 0 6px;font-size:15px">Rules <span class="muted small">(leave blank for no limit)</span></h3>
    <div class="grid g2" style="gap:10px">
      <div class="field"><label for="qf-min">Use for bills from ₹</label><input id="qf-min" type="number" min="0" step="1" value="${num(v.min_bill)}" placeholder="Any"></div>
      <div class="field"><label for="qf-max">Use for bills up to ₹</label><input id="qf-max" type="number" min="1" step="1" value="${num(v.max_bill)}" placeholder="Any"></div>
      <div class="field"><label for="qf-day">Max collect a day ₹</label><input id="qf-day" type="number" min="1" step="1" value="${num(v.daily_cap)}" placeholder="No limit"></div>
      <div class="field"><label for="qf-month">Max collect a month ₹</label><input id="qf-month" type="number" min="1" step="1" value="${num(v.monthly_cap)}" placeholder="No limit"></div>
    </div>
    <label class="check"><input type="checkbox" id="qf-on" ${v.active ? "checked" : ""}> Use this QR</label>
    <p class="small muted">When this QR hits its limit, or the bill is outside its range, the POS moves to the next QR in the list.</p>
    <p class="err" id="qf-err"></p>
    <div class="modal-foot" style="justify-content:space-between">${r ? '<button class="btn ghost danger" id="qf-del">Delete</button>' : "<span></span>"}<button class="btn primary" id="qf-save">${r ? "Save" : "Add QR"}</button></div>`);
  md.querySelector("#qf-back").onclick = () => done();
  const err = (m) => (md.querySelector("#qf-err").textContent = m || "");
  const show = () => { md.querySelector("#qf-got").innerHTML = got ? `✓ Pays to <b>${esc(got.payee || got.vpa)}</b>` : ""; };
  show();
  md.querySelector("#qf-img").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return; err(""); md.querySelector("#qf-got").textContent = "Reading QR…";
    try { const t = await decodeImage(f), p = parseUpi(t);
      if (!p) { got = null; show(); return err(t ? "That QR isn't a UPI payment QR." : "Couldn't read a QR in that picture. Try a clearer photo, or type the UPI ID."); }
      got = p; md.querySelector("#qf-vpa").value = p.vpa; if (!md.querySelector("#qf-label").value) md.querySelector("#qf-label").value = (p.payee || p.vpa.split("@")[1] || "").slice(0, 40); show();
    } catch { err("Couldn't read that picture. Type the UPI ID instead."); show(); }
  };
  md.querySelector("#qf-vpa").oninput = (e) => { const vpa = e.target.value.trim(); if (!got || got.vpa !== vpa) { got = parseUpi(vpa); show(); } };
  md.querySelector("#qf-save").onclick = async (e) => {
    err(""); const val = (id) => md.querySelector(id).value.trim(), n = (id) => (val(id) === "" ? null : Math.max(0, +val(id)));
    if (!got) return err("Add the QR photo or a valid UPI ID (like shopname@okaxis).");
    const row = { ...got, label: val("#qf-label") || got.vpa, min_bill: n("#qf-min"), max_bill: n("#qf-max") || null, daily_cap: n("#qf-day") || null, monthly_cap: n("#qf-month") || null, active: md.querySelector("#qf-on").checked, updated_at: new Date().toISOString() };
    if (row.min_bill != null && row.max_bill != null && row.max_bill < row.min_bill) return err("'Bills up to' must be more than 'bills from'.");
    e.target.disabled = true;
    try { if (r) await q(sb.from("pay_qrs").update(row).eq("id", r.id)); else await q(sb.from("pay_qrs").insert({ ...row, business_id: business, sort: count }));
      toast(r ? "QR saved" : "QR added"); done(); }
    catch (x) { err(noPerm(x)); e.target.disabled = false; }
  };
  const del = md.querySelector("#qf-del");
  if (del) del.onclick = async () => { if (!(await confirmBox("Delete this QR?", `${r.label} (${r.vpa}) won't be used on new bills. Past bills keep their totals.`, "Delete", { danger: true }))) return qrForm(business, r, count, done);
    try { await q(sb.from("pay_qrs").delete().eq("id", r.id)); toast("QR deleted"); done(); } catch (x) { toast(noPerm(x), "error"); } };
}
