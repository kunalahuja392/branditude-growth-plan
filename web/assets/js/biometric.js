// Staff & attendance → Biometric (early access): connect a fingerprint / face machine.
// Devices get a push key (bio-push function); staff get their device user ID; logs exported from the machine's software can be imported.
import { sb, q } from "./sb.js";
import { SUPABASE_URL } from "./config.js";
import { $, $$, esc, toast, openModal, closeModal, confirmBox, formModal, copy, fmtDate } from "./ui.js";

const BRANDS = ["eSSL", "ZKTeco", "Realtime", "Mantra", "Matrix", "BioMax", "Secureye", "Other"];
const ENDPOINT = `${SUPABASE_URL}/functions/v1/bio-push`;
const rpc = (fn, a) => q(sb.rpc(fn, a));
const fmtT = (t) => new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
let ctx, B = {};

export const bioOn = (biz) => (biz?.early_access || []).includes("biometric");

export async function drawBio(el, context) {
  ctx = context; const BID = ctx.BID, owner = ctx.can("settings");
  el.innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
  const [devices, staff, punches] = await Promise.all([
    q(sb.from("bio_devices").select("id,name,brand,serial_no,software,key_hint,last_seen,punches,created_at").eq("business_id", BID).order("created_at")),
    q(sb.from("staff").select("id,name,designation,bio_code,active").eq("business_id", BID).eq("active", true).order("name")),
    q(sb.from("bio_punches").select("code,at,staff_id,source").eq("business_id", BID).order("at", { ascending: false }).limit(60))]);
  B = { devices, staff };
  const name = (id) => staff.find((s) => s.id === id)?.name;
  const unknown = [...new Set(punches.filter((p) => !p.staff_id).map((p) => p.code))];
  el.innerHTML = `<div class="card bio-hero"><div class="grow"><span class="pill warn">Early access</span><h3 style="margin:8px 0 4px">Connect your biometric machine</h3>
      <p class="muted" style="margin:0">Punches from your fingerprint or face machine come in as check-in (first punch of the day) and check-out (last punch). Late marks, half days and salary then work exactly like phone check-ins.</p></div>
      ${owner ? `<button class="btn primary" data-bio="add">+ Connect a machine</button>` : ""}</div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;margin-top:14px">
      <div class="card"><h3 style="margin-top:0">1 · Machines</h3>
        ${devices.length ? `<div class="list">${devices.map((d) => `<div class="item"><div class="grow"><b>${esc(d.name)}</b><span class="muted small">${esc([d.brand, d.serial_no && "SN " + d.serial_no, d.software].filter(Boolean).join(" · "))}</span>
          <span class="small ${d.last_seen ? "" : "muted"}">${d.last_seen ? `● Last data ${fmtT(d.last_seen)} · ${d.punches} punches` : "○ Waiting for first data"}</span></div>${owner ? `<button class="btn sm ghost" data-bio="del" data-id="${d.id}">Remove</button>` : ""}</div>`).join("")}</div>`
          : `<p class="muted small">No machine connected yet. Tap “Connect a machine”. Our team sets it up with you: it takes about 15 minutes on the school's computer.</p>`}</div>
      <div class="card"><div class="row" style="justify-content:space-between"><h3 style="margin:0">2 · Staff IDs on the machine</h3><button class="btn sm" data-bio="codes-save">Save</button></div>
        <p class="small muted">Type each person's user ID / employee code exactly as it is on the machine.</p>
        ${staff.length ? `<div class="list" id="bio-codes">${staff.map((s) => `<label class="item" style="gap:10px"><span class="grow"><b>${esc(s.name)}</b><span class="muted small">${esc(s.designation || "")}</span></span>
          <input data-s="${s.id}" value="${esc(s.bio_code || "")}" placeholder="e.g. 101" maxlength="20" style="width:110px" aria-label="Machine ID of ${esc(s.name)}"></label>`).join("")}</div>`
          : `<p class="muted small">Add staff first (Staff tab).</p>`}
        ${unknown.length ? `<p class="small" style="margin-top:8px"><b>IDs not matched yet:</b> ${unknown.map(esc).join(", ")}</p>` : ""}</div>
      <div class="card"><h3 style="margin-top:0">3 · Import a file</h3><p class="small muted">No internet on the machine? Export the attendance log from its software (eTimeTrackLite, BioTime, ZKTime…) or a USB download as CSV / TXT and upload it here.</p>
        <input type="file" id="bio-file" accept=".csv,.txt,.dat,text/csv,text/plain"><div id="bio-prev" class="small" style="margin-top:8px"></div></div>
    </div>
    <h3 style="margin:18px 0 8px">Latest punches</h3>
    ${punches.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Machine ID</th><th>Staff</th><th>From</th></tr></thead><tbody>${punches.map((p) => `<tr><td class="small">${fmtT(p.at)}</td><td class="num">${esc(p.code)}</td><td>${p.staff_id ? esc(name(p.staff_id) || "") : `<span class="pill warn">Not matched</span>`}</td><td class="small">${p.source === "import" ? "File" : "Machine"}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="card empty">No punches yet.</div>`}`;
  $("#bio-file").onchange = (e) => preview(e.target.files[0]);
}

// Reads device / software exports: "101<TAB>2026-12-16 09:04:12…", "101,16/12/2026,09:04", "101,16-Dec-2026 9:04 AM"…
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function parseLog(txt) {
  const out = [], pad = (n) => String(n).padStart(2, "0");
  for (const line of String(txt).split(/\r?\n/)) {
    const raw = line.trim(); if (!raw) continue;
    const f = raw.split(/\t|,|;/).map((x) => x.trim().replace(/^"|"$/g, ""));
    let d = null, t = null, code = null;
    const joined = f.join(" ");
    let m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(joined);
    if (m) d = [m[1], m[2], m[3]];
    else if ((m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(joined))) d = [m[3], m[2], m[1]];
    else if ((m = /\b(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4})\b/.exec(joined)) && MON[m[2].toLowerCase()]) d = [m[3], MON[m[2].toLowerCase()], m[1]];
    const tm = /\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/.exec(joined.replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/, " "));
    if (tm) { let h = +tm[1]; if (tm[4]) { const pm = /p/i.test(tm[4]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; } t = `${pad(h)}:${tm[2]}:${tm[3] || "00"}`; }
    code = f.find((x) => /^[A-Za-z0-9-]{1,20}$/.test(x) && !/^\d{1,2}:\d{2}/.test(x) && !/^\d{4}$/.test(x) && x.length <= 12);
    if (!d || !t || !code || /^(emp|id|user|code|pin|no|sr)/i.test(code)) continue;
    out.push({ code, at: `${d[0]}-${pad(d[1])}-${pad(d[2])}T${t}+05:30` });
  }
  return out;
}

async function preview(file) {
  const box = $("#bio-prev"); if (!file) return;
  if (file.size > 3e6) { box.textContent = "File is too big. Export a shorter date range."; return; }
  const p = parseLog(await file.text()), known = new Set(B.staff.map((s) => s.bio_code).filter(Boolean));
  if (!p.length) { box.innerHTML = `<span style="color:var(--bad)">No punches found in this file.</span> Send it to us on WhatsApp and we'll add support for its format.`; return; }
  const ids = [...new Set(p.map((x) => x.code))], miss = ids.filter((c) => !known.has(c));
  box.innerHTML = `<b>${p.length} punches</b> from ${fmtDate(p[0].at.slice(0, 10))} to ${fmtDate(p.at(-1).at.slice(0, 10))}, ${ids.length} people.${miss.length ? `<br><span style="color:var(--bad)">${miss.length} ID${miss.length === 1 ? "" : "s"} not matched: ${miss.slice(0, 12).map(esc).join(", ")}</span>. Add them in step 2 first, or import anyway and they count once matched.` : ""}
    <div style="margin-top:8px"><button class="btn primary sm" data-bio="import">Import ${p.length} punches</button></div>`;
  B.pending = p;
}

function addDevice() {
  formModal({ title: "Connect a biometric machine", submitLabel: "Create key", values: { brand: "eSSL" },
    fields: [{ key: "name", label: "Name", placeholder: "Main gate" }, { key: "brand", label: "Brand", type: "select", options: BRANDS },
      { key: "serial_no", label: "Serial number (optional)", placeholder: "On the back or in Menu → System info" }, { key: "software", label: "Software you use now (optional)", placeholder: "eTimeTrackLite, BioTime…" }],
    onSave: async (v) => { const r = await rpc("bio_device_add", { p_business: ctx.BID, p: v }); setTimeout(() => showKey(r.key, v), 50); } });
}
function showKey(key, v) {
  const json = `POST ${ENDPOINT}\n{ "key": "${key}", "punches": [ { "code": "101", "at": "2026-12-16T09:04:00+05:30" } ] }`;
  const m = openModal(`<div class="modal-head"><h2>Machine key</h2><button class="btn ghost" data-close>Done</button></div>
    <p><b>Copy this key now.</b> It is shown only once. Our team uses it to link ${esc(v.name || "your machine")} during setup.</p>
    <div class="row" style="gap:8px"><input readonly value="${esc(key)}" style="font-family:monospace;flex:1" aria-label="Machine key"><button class="btn" data-k="key">Copy</button></div>
    <h3 style="font-size:15px;margin:16px 0 6px">How it connects</h3>
    <ol class="small" style="line-height:1.7;padding-left:18px;margin:0">
      <li><b>${esc(v.brand)} machines with “Cloud / ADMS” in the menu:</b> the machine sends each punch live. We point it at our server during setup.</li>
      <li><b>Attendance software on a computer</b> (eTimeTrackLite, BioTime…): a small connector sends punches every few minutes.</li>
      <li><b>No network:</b> export the log and use “Import a file”.</li></ol>
    <details style="margin-top:10px"><summary class="small">For your IT person</summary><pre class="small" style="white-space:pre-wrap;background:var(--paper);padding:10px;border-radius:10px">${esc(json)}\n\nADMS / iclock: ${esc(ENDPOINT)}?key=${esc(key)}&SN=&lt;serial&gt;</pre><button class="btn sm" data-k="json">Copy details</button></details>`, { wide: true });
  m.querySelector('[data-k="key"]').onclick = () => copy(key, "Key");
  m.querySelector('[data-k="json"]').onclick = () => copy(`${json}\n\nADMS: ${ENDPOINT}?key=${key}&SN=<serial>`, "Details");
  m.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) ctx.reload?.(); });
}

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-bio]"); if (!el || !ctx) return; const a = el.dataset.bio;
  try {
    if (a === "add") addDevice();
    if (a === "del") { if (await confirmBox("Remove this machine?", "Its key stops working. Punches already received stay.", "Remove", { danger: true })) { await rpc("bio_device_del", { p_business: ctx.BID, p_device: el.dataset.id }); toast("Removed"); ctx.reload(); } }
    if (a === "codes-save") { el.disabled = true; const list = $$("#bio-codes input").map((i) => ({ id: i.dataset.s, code: i.value.trim() }));
      const dup = list.map((x) => x.code).filter((c, i, all) => c && all.indexOf(c) !== i); if (dup.length) { el.disabled = false; return toast(`ID ${dup[0]} is given to two people`, "error"); }
      await rpc("bio_set_codes", { p_business: ctx.BID, p: list }); toast("Machine IDs saved"); ctx.reload(); }
    if (a === "import") { el.disabled = true; const r = await rpc("bio_import", { p_business: ctx.BID, p: B.pending || [] });
      toast(`${r.new} new punches · ${r.attendance} added to attendance${r.unknown_codes?.length ? ` · ${r.unknown_codes.length} IDs not matched` : ""}`); B.pending = null; ctx.reload(); }
  } catch (x) { el.disabled = false; toast(x.message, "error"); }
});
